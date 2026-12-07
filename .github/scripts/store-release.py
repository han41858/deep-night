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
    pr = event["pull_request"]
    check(pr["head"]["ref"] == "dev" and pr["base"]["ref"] == "main"
          and pr["head"]["repo"]["full_name"] == repo() == pr["base"]["repo"]["full_name"],
          "이 저장소의 dev → main PR만 배포할 수 있습니다")
    target = os.environ["CHECKED_SHA"]
    if event["action"] == "closed":
        check(pr["merged"] and pr["merge_commit_sha"] == target, "머지된 릴리스 PR이 필요합니다")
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
        check(channels and all(chrome_version(channel["crxVersion"]) < chrome_version(version) for channel in channels),
              "웹스토어에 같거나 더 최신인 버전이 있습니다")


def deploy(version, head, tree):
    path, record = read_bundle(version, head, tree)
    # A rerun may follow an upload whose result was lost. Require dashboard
    # reconciliation instead of re-uploading or submitting an unknown package.
    check(os.environ.get("GITHUB_RUN_ATTEMPT") == "1", "재실행 전에 웹스토어 대시보드에서 업로드·제출 상태를 확인하세요")
    check(api(f"repos/{repo()}/branches/main")["commit"]["sha"] == git("rev-parse", "HEAD"),
          "main이 갱신됐습니다. 최신 릴리스 후보를 다시 확인하세요")
    publisher = os.environ["CWS_PUBLISHER_ID"]
    extension = os.environ["CWS_EXTENSION_ID"]
    check(re.fullmatch(r"[A-Za-z0-9_-]+", publisher) and re.fullmatch(r"[a-p]{32}", extension),
          "웹스토어 게시자 ID 또는 확장 ID를 확인하세요")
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
    status = checked_request("상태 조회", url + ":fetchStatus", headers=headers)
    number = version_number(version)
    store_preflight(status, number)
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


def publish_release(version, store_state):
    number = version_number(version)
    tag = f"v{version}"
    filename = f"deepNight_{version}.zip"
    refs = f"repos/{repo()}/git"
    commit = git("rev-parse", "HEAD")
    tag_object = json.loads(gh("api", "--method", "POST", f"{refs}/tags",
                               "-f", f"tag={tag}", "-f", f"message=🔖 deepNight {version}",
                               "-f", f"object={commit}", "-f", "type=commit"))
    gh("api", "--method", "POST", f"{refs}/refs", "-f", f"ref=refs/tags/{tag}", "-f", f"sha={tag_object['sha']}")
    gh("release", "create", tag, str(BUNDLE / filename), "--repo", repo(), "--verify-tag", "--latest",
       "--title", f"🚀 deepNight {version}", "--notes", f"Chrome 웹스토어 {number} · {store_state}")
    current = json.loads(gh("release", "view", tag, "--repo", repo(), "--json", "assets,isDraft"))
    check(not current["isDraft"] and any(
        asset["name"] == filename and asset["size"] == (BUNDLE / filename).stat().st_size
        for asset in current["assets"]), "새 릴리스 ZIP을 확인할 수 없습니다")
    with TemporaryDirectory() as directory:
        gh("release", "download", tag, "--repo", repo(), "--pattern", filename, "--dir", directory)
        check((Path(directory) / filename).read_bytes() == (BUNDLE / filename).read_bytes(),
              "GitHub에서 받은 ZIP이 원본과 다릅니다")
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
                    "verify": read_bundle, "deploy": deploy, "release": publish_release}
        commands[command](*args)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        if type(error) is ValueError:
            sys.exit(str(error))
        sys.exit("빌드 기록, 저장소 API 또는 로컬 파일 확인 실패")
