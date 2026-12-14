"""Build release metadata and verify the pinned development ZIP."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile

VERSION = re.compile(r"[0-9]{8}_[0-9]{6}")
RELEASE_TAG = re.compile(r"v[0-9]{8}_[0-9]{6}")
RELEASE_AUTHOR = "github-actions[bot]"
TAG_MARKER = "deepNight automated store publication v1"
BUNDLE = Path("release-bundle")


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True).strip()


def api(path):
    return json.loads(gh("api", path))


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a") as file:
        print(f"{name}={value}", file=file)


def summary(text):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as file:
        print(text, file=file)


def repo():
    return os.environ["GITHUB_REPOSITORY"]


def version_number(version):
    check(VERSION.fullmatch(version), "잘못된 릴리스 버전")
    return ".".join(str(int(part)) for part in (version[:4], version[4:8], version[9:13], version[13:]))


def build_version():
    run = api(f"repos/{repo()}/actions/runs/{os.environ['GITHUB_RUN_ID']}")
    date = datetime.fromisoformat(run["created_at"].replace("Z", "+00:00"))
    version = date.astimezone(timezone(timedelta(hours=9))).strftime("%Y%m%d_%H%M%S")
    path = Path("src/manifest.json")
    manifest = json.loads(path.read_text())
    manifest.update(version=version_number(version), version_name=version)
    path.write_text(json.dumps(manifest, indent=2) + "\n")
    output("version", version)


def verify_zip(path, version):
    with ZipFile(path) as zip_file:
        files = zip_file.namelist()
        check(files.count("manifest.json") == 1 and zip_file.testzip() is None, "ZIP 루트 manifest 또는 무결성 오류")
        manifest = json.loads(zip_file.read("manifest.json"))
        check(manifest["manifest_version"] == 3 and manifest["version_name"] == version
              and manifest["version"] == version_number(version), "ZIP 버전이 후보와 일치하지 않음")
        required = [manifest["chrome_url_overrides"]["newtab"],
                    f"_locales/{manifest['default_locale']}/messages.json", *manifest["icons"].values()]
        check(all(files.count(entry) == 1 for entry in required), "ZIP 진입점, 언어 또는 아이콘 누락")


def build_bundle(version):
    filename = f"deepNight_{version}.zip"
    source = Path("dist/extension") / filename
    verify_zip(source, version)
    BUNDLE.mkdir()
    blob = source.read_bytes()
    (BUNDLE / filename).write_bytes(blob)
    record = {"version": version, "head": git("rev-parse", "HEAD"),
              "tree": git("rev-parse", "HEAD^{tree}"), "sha256": hashlib.sha256(blob).hexdigest()}
    (BUNDLE / "build.json").write_text(json.dumps(record) + "\n")
    output("sha256", record["sha256"])


def artifact_pin(body):
    matches = re.findall(r"^Build artifact: ([1-9][0-9]{0,17})[ \t]*\r?$", body or "", re.MULTILINE)
    check(len(matches) == 1, "릴리스 PR에 Build artifact: <ID> 한 줄을 지정하세요")
    return matches[0]


def select_candidate(revision=None):
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    if revision is None:
        target = os.environ["CHECKED_SHA"]
    else:
        check(re.fullmatch(r"[0-9a-fA-F]{7,40}", revision), "커밋 SHA를 지정하세요")
        target = git("rev-parse", "--verify", f"{revision}^{{commit}}")
        check(subprocess.run(["git", "merge-base", "--is-ancestor", target, "origin/main"]).returncode == 0,
              "main 브랜치 이력의 커밋을 지정하세요")
    if revision is not None or os.environ.get("GITHUB_EVENT_NAME") == "push":
        if revision is None:
            check(event["ref"] == "refs/heads/main" and event["after"] == target, "main의 푸시 커밋이 필요합니다")
        pulls = api(f"repos/{repo()}/commits/{target}/pulls")
        matches = [pr for pr in pulls if pr["merge_commit_sha"] == target and pr["head"]["ref"] == "dev"
                   and pr["base"]["ref"] == "main" and (pr["head"].get("repo") or {}).get("full_name") == repo()]
        if not matches:
            check(revision is None, "dev → main 릴리스 PR 머지 커밋이 필요합니다")
            summary("이 푸시는 dev → main 릴리스 PR 머지에서 발생하지 않았습니다.")
            output("eligible", "false")
            return
        check(len(matches) == 1, "릴리스 PR을 하나로 확인할 수 없습니다")
        pr = api(f"repos/{repo()}/pulls/{matches[0]['number']}")
        # The raw commit contains parent IDs even in a depth-one checkout.
        headers = git("cat-file", "commit", target).split("\n\n", 1)[0]
        parents = [line.removeprefix("parent ") for line in headers.splitlines() if line.startswith("parent ")]
        check(pr["merged"] and pr["merge_commit_sha"] == target
              and len(parents) == 2 and parents[1] == pr["head"]["sha"],
              "dev → main의 두 부모를 가진 머지 커밋이 필요합니다")
    else:
        pr = event["pull_request"]
        if os.environ.get("REQUIRE_DEV_RELEASE") != "true" and pr["head"]["ref"] != "dev":
            summary("dev 전환 전의 준비 PR입니다.")
            output("eligible", "false")
            return
    check(pr["head"]["ref"] == "dev" and pr["base"]["ref"] == "main"
          and pr["head"]["repo"]["full_name"] == repo() == pr["base"]["repo"]["full_name"],
          "이 저장소의 dev → main PR만 배포할 수 있습니다")
    artifact_id = artifact_pin(pr["body"])
    prefix = f"repos/{repo()}/actions"
    artifact = api(f"{prefix}/artifacts/{artifact_id}")
    match = re.fullmatch(r"release-bundle-([0-9]{8}_[0-9]{6})", artifact["name"])
    check(match and not artifact["expired"], "아티팩트가 만료됐거나 배포 후보가 아닙니다")
    run_id = artifact["workflow_run"]["id"]
    run = api(f"{prefix}/runs/{run_id}")
    workflow = api(f"{prefix}/workflows/{run['workflow_id']}")
    head = pr["head"]["sha"]
    check(run["conclusion"] == "success" and run["head_sha"] == head and run["head_branch"] == "dev"
          and run["event"] in ("push", "workflow_dispatch")
          and run["head_repository"]["full_name"] == repo()
          and workflow["path"] == ".github/workflows/dev-build.yml",
          "현재 dev 커밋에서 성공한 개발 빌드만 사용할 수 있습니다")
    tree = api(f"repos/{repo()}/git/commits/{head}")["tree"]["sha"]
    check(tree == git("rev-parse", f"{target}^{{tree}}"), "머지 결과와 검증한 dev 소스 트리가 다릅니다")
    if revision is not None:
        output("published-sha", target)
    output("eligible", "true")
    output("run-id", run_id)
    output("artifact-id", artifact_id)
    output("version", match[1])
    output("head", head)
    output("tree", tree)


def read_bundle(version, head, tree):
    filename = f"deepNight_{version}.zip"
    record = json.loads((BUNDLE / "build.json").read_text())
    check(set(record) == {"version", "head", "tree", "sha256"} and record["version"] == version
          and record["head"] == head and record["tree"] == tree, "빌드 기록과 후보가 일치하지 않습니다")
    path = BUNDLE / filename
    blob = path.read_bytes()
    check(hashlib.sha256(blob).hexdigest() == record["sha256"], "ZIP SHA-256 불일치")
    verify_zip(path, version)
    return path, record


def post(path, **fields):
    return json.loads(subprocess.check_output(
        ["gh", "api", "--method", "POST", path, "--input", "-"],
        input=json.dumps(fields), text=True,
    ))


def record_publication(sha, version):
    check(re.fullmatch(r"[0-9a-f]{40}", sha) and VERSION.fullmatch(version), "잘못된 게시 기록 입력")
    prefix = f"repos/{repo()}"
    tag = f"v{version}"
    ref = f"refs/tags/{tag}"
    tags = api(f"{prefix}/git/matching-refs/tags/{tag}")
    if any(item["ref"] == ref for item in tags):
        check(api(f"{prefix}/commits/{tag}")["sha"] == sha, f"{tag} 태그가 다른 커밋을 가리킵니다")
    else:
        annotated = post(f"{prefix}/git/tags", tag=tag, message=TAG_MARKER,
                         object=sha, type="commit")
        post(f"{prefix}/git/refs", ref=ref, sha=annotated["sha"])

    deployments = api(f"{prefix}/deployments?sha={sha}&environment=production")
    description = f"deepNight {version} published to the Chrome Web Store"
    deployment = deployments[0] if deployments else post(
        f"{prefix}/deployments", ref=sha, environment="production",
        production_environment=True, auto_merge=False, required_contexts=[], description=description,
    )
    check(deployment["sha"] == sha and deployment["environment"] == "production",
          "배포 기록이 요청한 커밋 또는 환경과 일치하지 않습니다")
    status_path = f"{prefix}/deployments/{deployment['id']}/statuses"
    statuses = api(status_path)
    if not statuses or statuses[0]["state"] != "success":
        post(status_path, state="success", environment="production", auto_inactive=False,
             description=description)
    check(api(status_path)[0]["state"] == "success", "배포 성공 상태를 확인하지 못했습니다")
    summary(f"Chrome 웹스토어 게시 기록 · `{sha}` · `{tag}` · Deployment `{deployment['id']}` · `production / success`")


def release_name(version):
    return f"🚀 deepNight {version}"


def list_releases():
    rows = gh("api", "--paginate", f"repos/{repo()}/releases?per_page=100",
              "--jq", ".[] | {id, tag_name, name, draft, prerelease, author: .author.login}")
    # Split on line feeds only: a Release title may contain other Unicode line breaks.
    return [json.loads(row) for row in rows.split("\n") if row]


def published(release):
    return not release["draft"] and not release["prerelease"]


def automation_release(release):
    # Only a published Release that this workflow created itself may be cleaned up.
    tag = release["tag_name"]
    return bool(
        RELEASE_TAG.fullmatch(tag)
        and published(release)
        and release.get("author") == RELEASE_AUTHOR
        and release.get("name") == release_name(tag[1:])
    )


def update_release(sha, version, run_id):
    check(re.fullmatch(r"[0-9a-f]{40}", sha) and VERSION.fullmatch(version)
          and re.fullmatch(r"[0-9]+", run_id), "잘못된 GitHub Release 입력")
    prefix = f"repos/{repo()}"
    tag = f"v{version}"
    check(api(f"{prefix}/commits/{tag}")["sha"] == sha, f"{tag} 태그가 다른 커밋을 가리킵니다")
    releases = list_releases()
    latest = not any(
        RELEASE_TAG.fullmatch(release["tag_name"]) and release["tag_name"] > tag
        for release in releases if published(release)
    )
    existing = next((release for release in releases if release["tag_name"] == tag), None)
    if existing is None and newer_automation_release(releases, tag):
        # Cleanup would delete it straight away, so a superseded version gets no Release at all.
        summary(f"더 최신 자동 Release가 있어 `{tag}`의 Release는 만들지 않았습니다. "
                "태그와 Deployment 기록은 유지됩니다.")
        return
    if existing is None:
        release = post(
            f"{prefix}/releases", tag_name=tag, name=release_name(version),
            body=(f"Chrome 웹스토어에 게시된 deepNight {version}입니다.\n\n"
                  f"[검증된 설치 ZIP 빌드](https://github.com/{repo()}/actions/runs/{run_id})"),
            make_latest="true" if latest else "false",
        )
    else:
        if existing["draft"] or existing["prerelease"] or (
            latest and api(f"{prefix}/releases/latest")["id"] != existing["id"]
        ):
            gh("api", "--method", "PATCH", f"{prefix}/releases/{existing['id']}",
               "-F", "draft=false", "-F", "prerelease=false",
               "-f", f"make_latest={'true' if latest else 'false'}")
        release = api(f"{prefix}/releases/{existing['id']}")
    check(release["tag_name"] == tag and not release["draft"] and not release["prerelease"],
          "GitHub Release 게시 상태를 확인하지 못했습니다")
    if latest:
        check(api(f"{prefix}/releases/latest")["id"] == release["id"],
              "GitHub Latest Release를 확인하지 못했습니다")
    summary(f"GitHub Release · [{tag}]({release['html_url']})"
            + (" · Latest" if latest else ""))


def newer_automation_release(releases, tag):
    return any(automation_release(release) and release["tag_name"] > tag for release in releases)


def delete(path):
    gh("api", "--method", "DELETE", path)


def automated_tag_object(prefix, name):
    """Legacy lightweight tags and unrecognized annotations have no deletion proof."""
    refs = api(f"{prefix}/git/matching-refs/tags/{name}")
    ref = next((item for item in refs if item["ref"] == f"refs/tags/{name}"), None)
    if not ref or ref.get("object", {}).get("type") != "tag":
        return None
    object_sha = ref["object"]["sha"]
    annotation = api(f"{prefix}/git/tags/{object_sha}")
    if (annotation.get("sha") == object_sha and annotation.get("tag") == name
            and annotation.get("message", "").rstrip("\n") == TAG_MARKER
            and annotation.get("object", {}).get("type") == "commit"):
        return object_sha
    return None


def cleanup_releases(sha, version):
    check(re.fullmatch(r"[0-9a-f]{40}", sha) and VERSION.fullmatch(version), "잘못된 Release 정리 입력")
    prefix = f"repos/{repo()}"
    tag = f"v{version}"
    check(api(f"{prefix}/commits/{tag}")["sha"] == sha, f"{tag} 태그가 다른 커밋을 가리킵니다")
    releases = list_releases()
    # A superseded version has no Release of its own; the newer one proves publication went through.
    check(any(release["tag_name"] == tag and published(release) for release in releases)
          or newer_automation_release(releases, tag),
          f"게시된 {tag} Release를 확인하지 못해 정리하지 않습니다")
    automated = [release for release in releases if automation_release(release)]
    # Fixed-width KST versions sort in request order, so the highest tag is the one to keep.
    newest = max(release["tag_name"] for release in automated) if automated else None
    # A run never touches anything newer than its own version.
    targets = sorted(
        (release for release in automated if release["tag_name"] <= tag and release["tag_name"] != newest),
        key=lambda release: release["tag_name"],
    )
    removed = []
    preserved = []
    failed = []
    for release in targets:
        name = release["tag_name"]
        try:
            tag_object = automated_tag_object(prefix, name)
        except (KeyError, ValueError, subprocess.CalledProcessError):
            # Failed provenance lookup must not lead to a destructive write.
            failed.append(f"Tag provenance {name}")
            continue
        try:
            delete(f"{prefix}/releases/{release['id']}")
        except subprocess.CalledProcessError:
            failed.append(f"Release {name}")
            continue
        if not tag_object:
            preserved.append(name)
            continue
        try:
            if automated_tag_object(prefix, name) != tag_object:
                preserved.append(name)
                continue
            delete(f"{prefix}/git/refs/tags/{name}")
        except (KeyError, ValueError, subprocess.CalledProcessError):
            failed.append(f"Tag {name}")
            continue
        removed.append(name)
    if removed:
        summary("정리한 Release와 Tag · " + ", ".join(f"`{name}`" for name in removed))
    if preserved:
        summary("Release만 정리하고 출처 미확인 Tag 보존 · " + ", ".join(f"`{name}`" for name in preserved))
    if tag in removed:
        summary(f"더 최신 Release `{newest}`가 있어 `{tag}`의 Release와 Tag는 남기지 않았습니다. "
                "Deployment 기록은 유지됩니다.")
    if failed:
        message = "Deployment 기록은 유지했지만 다음 항목을 정리하지 못했습니다: " + ", ".join(failed)
        summary(message + ". 워크플로를 다시 실행하거나 남은 항목을 직접 삭제하세요.")
        raise ValueError(message)


if __name__ == "__main__":
    try:
        command, *args = sys.argv[1:]
        commands = {"version": build_version, "bundle": build_bundle, "select": select_candidate,
                    "verify": read_bundle, "record-publication": record_publication,
                    "update-release": update_release, "cleanup-releases": cleanup_releases}
        commands[command](*args)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        if type(error) is ValueError:
            sys.exit(str(error))
        sys.exit("빌드 기록, 저장소 API 또는 로컬 파일 확인 실패")
