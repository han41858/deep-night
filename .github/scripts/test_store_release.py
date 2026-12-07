import hashlib
import importlib.util
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

path = Path(__file__).with_name("store-release.py")
spec = importlib.util.spec_from_file_location("store_release", path)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def test_version_and_artifact_pin(self):
        self.assertEqual(release.version_number("20261207_092005"), "2026.1207.920.5")
        self.assertEqual(release.artifact_pin("배포\r\nBuild artifact: 123\r\n"), "123")
        with self.assertRaises(ValueError):
            release.artifact_pin("Build artifact: 123\nBuild artifact: 321")

    def test_verified_zip_binding_and_tampering(self):
        version = "20261207_092005"
        with TemporaryDirectory() as temp:
            root = Path(temp)
            with patch.object(release, "BUNDLE", root):
                zip_path = root / f"deepNight_{version}.zip"
                manifest = {
                    "manifest_version": 3, "version": "2026.1207.920.5", "version_name": version,
                    "chrome_url_overrides": {"newtab": "index.html"}, "default_locale": "en_GB",
                    "icons": {"16": "icon.png"},
                }
                with ZipFile(zip_path, "w") as archive:
                    archive.writestr("manifest.json", json.dumps(manifest))
                    for name in ("index.html", "_locales/en_GB/messages.json", "icon.png"):
                        archive.writestr(name, "")
                record = {"version": version, "head": "dev", "tree": "tree",
                          "sha256": hashlib.sha256(zip_path.read_bytes()).hexdigest()}
                (root / "build.json").write_text(json.dumps(record))
                self.assertEqual(release.read_bundle(version, "dev", "tree"), (zip_path, record))
                with self.assertRaisesRegex(ValueError, "후보"):
                    release.read_bundle(version, "dev", "wrong tree")
                zip_path.write_bytes(zip_path.read_bytes() + b"tampered")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    release.read_bundle(version, "dev", "tree")

    def test_pending_and_same_or_later_versions_prevent_upload(self):
        revision = {"distributionChannels": [{"crxVersion": "2026.1207.920.4"}]}
        release.store_preflight({"publishedItemRevisionStatus": {**revision, "state": "PUBLISHED"}}, "2026.1207.920.5")
        with self.assertRaisesRegex(ValueError, "심사"):
            release.store_preflight({"submittedItemRevisionStatus": {**revision, "state": "PENDING_REVIEW"}}, "2026.1207.920.5")
        with self.assertRaisesRegex(ValueError, "최신"):
            release.store_preflight({"publishedItemRevisionStatus": {**revision, "state": "PUBLISHED"}}, "2026.1207.920.4")

    def test_candidate_must_come_from_successful_dev_workflow_and_match_merge_tree(self):
        repo = "han41858/deep-night"
        pr = {"body": "Build artifact: 10", "merged": True, "merge_commit_sha": "merged",
              "head": {"ref": "dev", "sha": "dev-head", "repo": {"full_name": repo}},
              "base": {"ref": "main", "repo": {"full_name": repo}}}
        prefix = f"repos/{repo}/actions"
        responses = {
            f"{prefix}/artifacts/10": {"name": "release-bundle-20261207_092005", "expired": False,
                                      "workflow_run": {"id": 12}},
            f"{prefix}/runs/12": {"conclusion": "success", "head_sha": "dev-head", "head_branch": "dev",
                                 "event": "push", "head_repository": {"full_name": repo}, "workflow_id": 20},
            f"{prefix}/workflows/20": {"path": ".github/workflows/dev-build.yml"},
            f"repos/{repo}/git/commits/dev-head": {"tree": {"sha": "same-tree"}},
        }
        with TemporaryDirectory() as temp:
            event = Path(temp) / "event.json"
            event.write_text(json.dumps({"action": "opened", "pull_request": pr}))
            env = {"GITHUB_EVENT_PATH": str(event), "GITHUB_REPOSITORY": repo, "CHECKED_SHA": "merged",
                   "GITHUB_EVENT_NAME": "pull_request"}
            with patch.dict(os.environ, env), patch.object(release, "api", side_effect=responses.__getitem__):
                with patch.object(release, "git", return_value="same-tree") as git, patch.object(release, "output") as output:
                    release.select_candidate()
                    output.assert_any_call("artifact-id", "10")
                    git.return_value = "wrong-tree"
                    with self.assertRaisesRegex(ValueError, "소스 트리"):
                        release.select_candidate()
                    git.return_value = "same-tree"
                    responses[f"{prefix}/workflows/20"]["path"] = ".github/workflows/other.yml"
                    with self.assertRaisesRegex(ValueError, "개발 빌드"):
                        release.select_candidate()

    def test_push_ignores_unrelated_main_updates_and_rejects_non_dev_merge_parent(self):
        repo = "han41858/deep-night"
        pr = {"number": 9, "merge_commit_sha": "merged", "merged": True,
              "head": {"ref": "dev", "sha": "dev-head", "repo": {"full_name": repo}},
              "base": {"ref": "main", "repo": {"full_name": repo}}}
        with TemporaryDirectory() as temp:
            event = Path(temp) / "event.json"
            event.write_text(json.dumps({"ref": "refs/heads/main", "after": "merged"}))
            env = {"GITHUB_EVENT_PATH": str(event), "GITHUB_REPOSITORY": repo,
                   "CHECKED_SHA": "merged", "GITHUB_EVENT_NAME": "push"}
            with patch.dict(os.environ, env), patch.object(release, "output") as output:
                with patch.object(release, "api", return_value=[]), patch.object(release, "summary"):
                    release.select_candidate()
                    output.assert_called_once_with("eligible", "false")
                with patch.object(release, "api", side_effect=[[pr], pr]), patch.object(release, "git", return_value="other"):
                    with self.assertRaisesRegex(ValueError, "두 부모"):
                        release.select_candidate()

    def test_known_submission_can_resume_but_ambiguous_upload_cannot(self):
        version = "20261207_092005"
        record = {"version": version, "head": "dev", "tree": "tree", "sha256": "checksum"}
        env = {"CWS_PUBLISHER_ID": "publisher", "CWS_EXTENSION_ID": "extension", "GITHUB_RUN_ID": "42",
               "GITHUB_REPOSITORY": "han41858/deep-night"}
        checkpoint = {**record, "artifact_id": "25", "target": "merged",
                      "publisher": "publisher", "extension": "extension"}

        def download(*args):
            (Path(args[-1]) / "intent.json").write_text(json.dumps(checkpoint))

        with patch.dict(os.environ, env), patch.object(release, "read_bundle", return_value=(None, record)):
            with patch.object(release, "git", return_value="merged"), patch.object(release, "gh", side_effect=download):
                with patch.object(release, "api", return_value={"artifacts": [
                    {"name": "store-upload-intent", "expired": False},
                ]}), patch.object(release, "summary"), patch.object(release, "output") as output:
                    with patch.object(release, "store_session", return_value=(lambda *a, **kw: {}, {}, None, None, "url")):
                        with self.assertRaisesRegex(ValueError, "이전 업로드"):
                            release.prepare_store(version, "dev", "tree", "25")
                    status = {"publishedItemRevisionStatus": {"state": "PUBLISHED",
                              "distributionChannels": [{"crxVersion": "2026.1207.920.5"}]}}
                    with patch.object(release, "store_session", return_value=(lambda *a, **kw: status, {}, None, None, "url")):
                        release.prepare_store(version, "dev", "tree", "25")
                        output.assert_called_once_with("state", "PUBLISHED")

    def test_existing_tag_and_verified_zip_allow_release_job_retry(self):
        version = "20261207_092005"
        tag = f"v{version}"
        entry = {"tagName": tag, "isDraft": False, "isPrerelease": False}
        with TemporaryDirectory() as temp:
            asset = Path(temp) / f"deepNight_{version}.zip"
            asset.write_bytes(b"verified archive")

            def run_gh(*args):
                command = args[:2]
                if command == ("release", "list"):
                    return json.dumps([entry])
                if command == ("release", "view"):
                    return json.dumps({**entry, "assets": [{"name": asset.name}]})
                if command == ("release", "download"):
                    (Path(args[-1]) / asset.name).write_bytes(asset.read_bytes())
                    return ""
                self.fail(f"Unexpected write: {command}")

            env = {"GITHUB_REPOSITORY": "han41858/deep-night"}
            match = {"ref": f"refs/tags/{tag}", "object": {"type": "commit", "sha": "merged"}}
            with patch.dict(os.environ, env), patch.object(release, "read_bundle", return_value=(asset, {})):
                with patch.object(release, "api", return_value=[match]), patch.object(release, "git", return_value="merged"):
                    with patch.object(release, "summary"), patch.object(release, "gh", side_effect=run_gh):
                        release.publish_release(version, "dev", "tree", "PUBLISHED")
                        with self.assertRaisesRegex(ValueError, "공개 게시"):
                            release.publish_release(version, "dev", "tree", "PENDING_REVIEW")

    def test_push_accepts_exact_dev_merge_in_a_depth_one_checkout(self):
        repo = "han41858/deep-night"
        with TemporaryDirectory() as temp:
            path = Path(temp)
            source = path / "source"
            shallow = path / "shallow"

            def git_at(directory, *args):
                return subprocess.check_output(["git", "-C", str(directory), *args], text=True).strip()

            source.mkdir()
            git_at(source, "init", "-b", "main", "-q")
            git_at(source, "config", "user.name", "Release test")
            git_at(source, "config", "user.email", "release@example.invalid")
            git_at(source, "commit", "--allow-empty", "-qm", "Base")
            git_at(source, "switch", "-qc", "dev")
            (source / "app.txt").write_text("candidate")
            git_at(source, "add", "app.txt")
            git_at(source, "commit", "-qm", "Candidate")
            dev = git_at(source, "rev-parse", "HEAD")
            tree = git_at(source, "rev-parse", "HEAD^{tree}")
            git_at(source, "switch", "-q", "main")
            git_at(source, "merge", "--no-ff", "-qm", "Release", "dev")
            merged = git_at(source, "rev-parse", "HEAD")
            git_at(path, "clone", "-q", "--depth", "1", source.as_uri(), str(shallow))
            self.assertEqual(git_at(shallow, "rev-parse", "--is-shallow-repository"), "true")
            parent_check = subprocess.run(["git", "-C", str(shallow), "cat-file", "-e", "HEAD^2"],
                                          capture_output=True, check=False)
            self.assertNotEqual(parent_check.returncode, 0)

            pr = {"number": 9, "body": "Build artifact: 10", "merge_commit_sha": merged, "merged": True,
                  "head": {"ref": "dev", "sha": dev, "repo": {"full_name": repo}},
                  "base": {"ref": "main", "repo": {"full_name": repo}}}
            prefix = f"repos/{repo}"
            responses = {
                f"{prefix}/commits/{merged}/pulls": [pr],
                f"{prefix}/pulls/9": pr,
                f"{prefix}/actions/artifacts/10": {"name": "release-bundle-20261207_092005", "expired": False,
                                                  "workflow_run": {"id": 12}},
                f"{prefix}/actions/runs/12": {"conclusion": "success", "head_sha": dev, "head_branch": "dev",
                                             "event": "push", "head_repository": {"full_name": repo}, "workflow_id": 20},
                f"{prefix}/actions/workflows/20": {"path": ".github/workflows/dev-build.yml"},
                f"{prefix}/git/commits/{dev}": {"tree": {"sha": tree}},
            }
            event = path / "event.json"
            event.write_text(json.dumps({"ref": "refs/heads/main", "after": merged}))
            env = {"GITHUB_EVENT_PATH": str(event), "GITHUB_REPOSITORY": repo,
                   "CHECKED_SHA": merged, "GITHUB_EVENT_NAME": "push"}
            with patch.dict(os.environ, env), patch.object(release, "api", side_effect=responses.__getitem__):
                with patch.object(release, "git", side_effect=lambda *args: git_at(shallow, *args)):
                    with patch.object(release, "output") as output:
                        release.select_candidate()
                        output.assert_any_call("eligible", "true")
                        output.assert_any_call("artifact-id", "10")
