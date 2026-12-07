"""Build metadata, verify a pinned dev ZIP, and promote its exact bytes."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import ZipFile

VERSION = re.compile(r"[0-9]{8}_[0-9]{6}")
BUNDLE = Path("release-bundle")
INTENT = Path("release-intent/intent.json")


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


def select_candidate():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    target = os.environ["CHECKED_SHA"]
    if os.environ.get("GITHUB_EVENT_NAME") == "push":
        check(event["ref"] == "refs/heads/main" and event["after"] == target, "main의 푸시 커밋이 필요합니다")
        pulls = api(f"repos/{repo()}/commits/{target}/pulls")
        matches = [pr for pr in pulls if pr["merge_commit_sha"] == target and pr["head"]["ref"] == "dev"
                   and pr["base"]["ref"] == "main" and (pr["head"].get("repo") or {}).get("full_name") == repo()]
        if not matches:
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


def request(label, url, *, headers=None, body=None):
    try:
        with urlopen(Request(url, data=body, headers=headers or {}), timeout=60) as response:
            return json.load(response)
    except HTTPError as error:
        raise ValueError(f"{label}: HTTP {error.code}") from None
    except (URLError, TimeoutError, OSError, ValueError):
        raise ValueError(f"{label}: 응답을 확인할 수 없습니다") from None


def chrome_version(version):
    parts = version.split(".")
    check(1 <= len(parts) <= 4 and all(re.fullmatch(r"0|[1-9][0-9]{0,4}", part) and int(part) <= 65535
                                        for part in parts), "Chrome 버전 형식 오류")
    return tuple([int(part) for part in parts] + [0] * (4 - len(parts)))


def store_preflight(status, version):
    check(not status.get("takenDown") and not status.get("warned"), "웹스토어 정책 상태를 먼저 확인하세요")
    check(status.get("lastAsyncUploadState") not in ("IN_PROGRESS", "UPLOAD_IN_PROGRESS"),
          "이전 업로드가 진행 중입니다")
    for key in ("submittedItemRevisionStatus", "publishedItemRevisionStatus"):
        revision = status.get(key)
        if not revision:
            continue
        check(revision.get("state") not in ("PENDING_REVIEW", "STAGED"), "심사 중 또는 게시 대기 중인 버전이 있습니다")
        channels = revision.get("distributionChannels", [])
        if not channels and key == "submittedItemRevisionStatus" and revision.get("state") in ("REJECTED", "CANCELLED"):
            continue
        check(channels and all(chrome_version(channel["crxVersion"]) < chrome_version(version) for channel in channels),
              "웹스토어에 같거나 더 최신인 버전이 있습니다")


def store_session(token=None):
    publisher = os.environ["CWS_PUBLISHER_ID"]
    extension = os.environ["CWS_EXTENSION_ID"]
    check(re.fullmatch(r"[A-Za-z0-9_-]+", publisher) and re.fullmatch(r"[a-p]{32}", extension),
          "웹스토어 게시자 ID 또는 확장 ID를 확인하세요")
    if token is None:
        credentials = {key: os.environ[f"CWS_{key.upper()}"] for key in ("client_id", "client_secret", "refresh_token")}
        check(all(credentials.values()), "웹스토어 OAuth 설정이 필요합니다")
        token = request("OAuth", "https://oauth2.googleapis.com/token",
                        body=urlencode({**credentials, "grant_type": "refresh_token"}).encode())["access_token"]
    check(re.fullmatch(r"[A-Za-z0-9._~+/-]+={0,2}", token), "OAuth 응답의 토큰 형식 오류")
    print(f"::add-mask::{token}", flush=True)
    headers = {"Authorization": f"Bearer {token}"}
    resource = f"publishers/{publisher}/items/{extension}"
    origin = "https://chromewebstore.googleapis.com"

    def checked_request(label, endpoint, **kwargs):
        result = request(label, endpoint, **kwargs)
        check(result.get("name") == resource and result.get("itemId") == extension, "웹스토어 대상 불일치")
        return result

    url = f"{origin}/v2/{resource}"
    return checked_request, headers, resource, origin, url


def verify_main():
    check(api(f"repos/{repo()}/branches/main")["commit"]["sha"] == git("rev-parse", "HEAD"),
          "main이 갱신됐습니다. 최신 릴리스 후보를 확인하세요")


def submitted_state(status, version):
    for key, states in (
        ("publishedItemRevisionStatus", ("PUBLISHED", "PUBLISHED_TO_TESTERS")),
        ("submittedItemRevisionStatus", ("PENDING_REVIEW",)),
    ):
        revision = status.get(key) or {}
        channels = revision.get("distributionChannels") or []
        if (revision.get("state") in states and channels
                and all(chrome_version(channel["crxVersion"]) == chrome_version(version) for channel in channels)):
            return revision["state"]
    return None


def prepare_store(version, head, tree, artifact_id):
    _, record = read_bundle(version, head, tree)
    checkpoint = {**record, "artifact_id": artifact_id, "target": git("rev-parse", "HEAD"),
                  "publisher": os.environ["CWS_PUBLISHER_ID"], "extension": os.environ["CWS_EXTENSION_ID"]}
    run_id = os.environ["GITHUB_RUN_ID"]
    with TemporaryDirectory() as temp:
        artifacts = api(f"repos/{repo()}/actions/runs/{run_id}/artifacts?name=store-upload-intent")
        matches = [entry for entry in artifacts["artifacts"] if entry["name"] == "store-upload-intent"]
        check(len(matches) <= 1, "업로드 기록이 중복되었습니다")
        if matches:
            check(not matches[0]["expired"], "업로드 기록이 만료됐습니다. 대시보드를 확인하세요")
            gh("run", "download", run_id, "--repo", repo(), "--name", "store-upload-intent", "--dir", temp)
            saved = json.loads((Path(temp) / "intent.json").read_text())
            check(saved == checkpoint, "이전 실행 이후 승인된 배포 후보 또는 스토어 항목이 바뀌었습니다")

    checked_request, headers, _, _, url = store_session()
    status = checked_request("상태 조회", url + ":fetchStatus", headers=headers)
    number = version_number(version)
    if matches:
        state = submitted_state(status, number)
        check(state, "이전 업로드의 제출 상태를 확인할 수 없습니다. 대시보드를 확인하세요")
        output("state", state)
        summary(f"기존 Chrome 웹스토어 제출 확인: `{state}`")
        return

    verify_main()
    store_preflight(status, number)
    token_file = Path(os.environ["RUNNER_TEMP"]) / "deepnight-store-token"
    with os.fdopen(os.open(token_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        file.write(headers["Authorization"].removeprefix("Bearer "))
    INTENT.parent.mkdir()
    INTENT.write_text(json.dumps(checkpoint) + "\n")
    output("upload", "true")


def deploy(version, head, tree):
    path, record = read_bundle(version, head, tree)
    token_file = Path(os.environ["RUNNER_TEMP"]) / "deepnight-store-token"
    token = token_file.read_text()
    token_file.unlink()
    checked_request, headers, resource, origin, url = store_session(token)
    number = version_number(version)
    upload_headers = {**headers, "Content-Type": "application/zip"}
    blob = path.read_bytes()
    check(hashlib.sha256(blob).hexdigest() == record["sha256"], "업로드 ZIP의 SHA-256 불일치")
    upload = checked_request("ZIP 업로드", f"{origin}/upload/v2/{resource}:upload", headers=upload_headers, body=blob)
    check(upload.get("crxVersion") == number, "업로드 버전을 확인할 수 없습니다. 대시보드에서 결과를 확인하세요")
    upload_state = upload.get("uploadState")
    for _ in range(20):
        if upload_state not in ("IN_PROGRESS", "UPLOAD_IN_PROGRESS"):
            break
        time.sleep(5)
        status = checked_request("업로드 상태 조회", url + ":fetchStatus", headers=headers)
        upload_state = status.get("lastAsyncUploadState")
    check(upload_state == "SUCCEEDED", "업로드 완료 상태를 확인할 수 없습니다. 대시보드를 확인하세요")
    summary(f"ZIP 업로드 확인: `{number}` · SHA-256 `{record['sha256']}`")
    options = json.dumps({"publishType": "DEFAULT_PUBLISH", "skipReview": False, "blockOnWarnings": True}).encode()
    result = checked_request("심사 제출", url + ":publish",
                             headers={**headers, "Content-Type": "application/json"}, body=options)
    state = result.get("state")
    check(state in ("PENDING_REVIEW", "PUBLISHED", "PUBLISHED_TO_TESTERS"),
          "심사 제출 상태가 불명확합니다. 대시보드에서 확인하세요")
    summary(f"Chrome 웹스토어 상태: `{state}`")
    output("state", state)


def publish_release(version, head, tree, store_state):
    check(store_state == "PUBLISHED", "Chrome 웹스토어 공개 게시 확인이 필요합니다")
    path, _ = read_bundle(version, head, tree)
    number = version_number(version)
    tag = f"v{version}"
    refs = f"repos/{repo()}/git"
    commit = git("rev-parse", "HEAD")
    matches = [item for item in api(f"{refs}/matching-refs/tags/{tag}") if item["ref"] == f"refs/tags/{tag}"]
    if matches:
        obj = matches[0]["object"]
        if obj["type"] == "tag":
            obj = api(f"{refs}/tags/{obj['sha']}")["object"]
        check(obj["type"] == "commit" and obj["sha"] == commit, "같은 태그가 다른 커밋을 가리킵니다")
    else:
        tag_object = json.loads(gh("api", "--method", "POST", f"{refs}/tags",
                                   "-f", f"tag={tag}", "-f", f"message=🔖 deepNight {version}",
                                   "-f", f"object={commit}", "-f", "type=commit"))
        gh("api", "--method", "POST", f"{refs}/refs", "-f", f"ref=refs/tags/{tag}", "-f", f"sha={tag_object['sha']}")
    entries = json.loads(gh("release", "list", "--repo", repo(), "--limit", "100", "--json", "tagName,isDraft,isPrerelease"))
    check(not any(re.fullmatch(r"v[0-9]{8}_[0-9]{6}", entry["tagName"]) and entry["tagName"] > tag
                  and not entry["isDraft"] and not entry["isPrerelease"] for entry in entries),
          "더 최신 GitHub 릴리스가 있습니다")
    if not any(entry["tagName"] == tag for entry in entries):
        gh("release", "create", tag, "--repo", repo(), "--verify-tag", "--draft",
           "--title", f"🚀 deepNight {version}", "--notes", f"Chrome 웹스토어 {number} · {store_state}")
    current = json.loads(gh("release", "view", tag, "--repo", repo(), "--json", "assets,isDraft,isPrerelease"))
    check(not current["isPrerelease"], "같은 버전이 별도의 프리릴리스에 사용 중입니다")
    if not any(asset["name"] == path.name for asset in current["assets"]):
        check(current["isDraft"], "이미 공개된 릴리스에 검증된 ZIP이 없습니다")
        gh("release", "upload", tag, str(path), "--repo", repo())
    with TemporaryDirectory() as directory:
        gh("release", "download", tag, "--repo", repo(), "--pattern", path.name, "--dir", directory)
        check((Path(directory) / path.name).read_bytes() == path.read_bytes(), "GitHub에서 받은 ZIP이 원본과 다릅니다")
    if current["isDraft"]:
        gh("release", "edit", tag, "--repo", repo(), "--draft=false", "--latest")
    releases = json.loads(gh("release", "list", "--repo", repo(), "--limit", "100", "--json", "tagName,isDraft,isPrerelease"))
    for entry in releases:
        old = entry["tagName"]
        if not re.fullmatch(r"v[0-9]{8}_[0-9]{6}", old) or old >= tag or entry["isDraft"] or entry["isPrerelease"]:
            continue
        release = json.loads(gh("release", "view", old, "--repo", repo(), "--json", "assets"))
        if any(asset["name"] == f"deepNight_{old[1:]}.zip" for asset in release["assets"]):
            gh("release", "delete", old, "--repo", repo(), "--yes")
    summary(f"GitHub 릴리스: https://github.com/{repo()}/releases/tag/{tag}")


if __name__ == "__main__":
    try:
        command, *args = sys.argv[1:]
        commands = {"version": build_version, "bundle": build_bundle, "select": select_candidate,
                    "verify": read_bundle, "prepare-store": prepare_store, "deploy": deploy, "release": publish_release}
        commands[command](*args)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        if type(error) is ValueError:
            sys.exit(str(error))
        sys.exit("빌드 기록, 저장소 API 또는 로컬 파일 확인 실패")
