import hashlib
import importlib.util
import json
import os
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
            event.write_text(json.dumps({"action": "closed", "pull_request": pr}))
            env = {"GITHUB_EVENT_PATH": str(event), "GITHUB_REPOSITORY": repo, "CHECKED_SHA": "merged"}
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
