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

    def test_publication_rejects_tag_bound_to_another_commit(self):
        repo = "han41858/deep-night"
        version = "20261207_092005"
        tag = f"v{version}"
        responses = {
            f"repos/{repo}/git/matching-refs/tags/{tag}": [{"ref": f"refs/tags/{tag}"}],
            f"repos/{repo}/commits/{tag}": {"sha": "b" * 40},
        }
        with patch.dict(os.environ, GITHUB_REPOSITORY=repo), \
             patch.object(release, "api", side_effect=responses.__getitem__), \
             patch.object(release, "post") as post:
            with self.assertRaisesRegex(ValueError, "태그가 다른 커밋"):
                release.record_publication("a" * 40, version)
            post.assert_not_called()

    def test_publication_reuses_existing_success_without_writes(self):
        repo = "han41858/deep-night"
        sha = "a" * 40
        version = "20261207_092005"
        tag = f"v{version}"
        prefix = f"repos/{repo}"
        responses = {
            f"{prefix}/git/matching-refs/tags/{tag}": [{"ref": f"refs/tags/{tag}"}],
            f"{prefix}/commits/{tag}": {"sha": sha},
            f"{prefix}/deployments?sha={sha}&environment=production": [
                {"id": 123, "sha": sha, "environment": "production"},
            ],
            f"{prefix}/deployments/123/statuses": [{"state": "success"}],
        }
        with patch.dict(os.environ, GITHUB_REPOSITORY=repo), \
             patch.object(release, "api", side_effect=responses.__getitem__), \
             patch.object(release, "summary"), patch.object(release, "post") as post:
            release.record_publication(sha, version)
            post.assert_not_called()

    def test_manual_selection_rejects_non_release_commit_on_main(self):
        repo = "han41858/deep-night"
        sha = "a" * 40
        with TemporaryDirectory() as temp:
            event = Path(temp) / "event.json"
            event.write_text("{}")
            env = {"GITHUB_REPOSITORY": repo, "GITHUB_EVENT_PATH": str(event),
                   "GITHUB_EVENT_NAME": "workflow_dispatch"}
            with patch.dict(os.environ, env), patch.object(release, "git", return_value=sha), \
                 patch.object(release.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)), \
                 patch.object(release, "api", return_value=[]) as api, patch.object(release, "output") as output:
                with self.assertRaisesRegex(ValueError, "릴리스 PR 머지 커밋"):
                    release.select_candidate(sha[:7])
                api.assert_called_once_with(f"repos/{repo}/commits/{sha}/pulls")
                output.assert_not_called()

    def test_older_github_release_does_not_replace_latest(self):
        repo = "han41858/deep-night"
        prefix = f"repos/{repo}"
        sha = "a" * 40
        version = "20261207_162334"
        older = {"id": 1, "tag_name": f"v{version}", "draft": False,
                 "prerelease": False, "html_url": "https://github.com/release"}
        latest = {"id": 2, "tag_name": "v20261209_022835", "draft": False, "prerelease": False}
        with patch.dict(os.environ, GITHUB_REPOSITORY=repo), \
             patch.object(release, "api", side_effect={f"{prefix}/commits/v{version}": {"sha": sha}}.__getitem__), \
             patch.object(release, "gh", return_value=json.dumps(latest)), \
             patch.object(release, "post", return_value=older) as post, patch.object(release, "summary"):
            release.update_release(sha, version, "123")
            self.assertEqual(post.call_args.kwargs["make_latest"], "false")

    def test_existing_latest_github_release_is_reused(self):
        repo = "han41858/deep-night"
        prefix = f"repos/{repo}"
        sha = "a" * 40
        version = "20261209_022835"
        existing = {"id": 1, "tag_name": f"v{version}", "draft": False,
                    "prerelease": False, "html_url": "https://github.com/release"}
        responses = {f"{prefix}/commits/v{version}": {"sha": sha},
                     f"{prefix}/releases/latest": existing, f"{prefix}/releases/1": existing}
        with patch.dict(os.environ, GITHUB_REPOSITORY=repo), \
             patch.object(release, "api", side_effect=responses.__getitem__), \
             patch.object(release, "gh", return_value=json.dumps(existing)) as gh, \
             patch.object(release, "post") as post, patch.object(release, "summary"):
            release.update_release(sha, version, "123")
            gh.assert_called_once()
            post.assert_not_called()

    def test_newer_github_release_is_published_as_latest(self):
        repo = "han41858/deep-night"
        prefix = f"repos/{repo}"
        sha = "a" * 40
        version = "20261209_022835"
        older = {"id": 1, "tag_name": "v20261207_162334", "draft": False, "prerelease": False}
        latest = {"id": 2, "tag_name": f"v{version}", "draft": False,
                  "prerelease": False, "html_url": "https://github.com/release"}
        responses = {f"{prefix}/commits/v{version}": {"sha": sha}, f"{prefix}/releases/latest": latest}
        with patch.dict(os.environ, GITHUB_REPOSITORY=repo), \
             patch.object(release, "api", side_effect=responses.__getitem__), \
             patch.object(release, "gh", return_value=json.dumps(older)), \
             patch.object(release, "post", return_value=latest) as post, patch.object(release, "summary"):
            release.update_release(sha, version, "123")
            self.assertEqual(post.call_args.kwargs["make_latest"], "true")
