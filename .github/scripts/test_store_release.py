import hashlib
import importlib.util
import json
import os
import subprocess
import sys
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


class ReleaseCleanupTests(unittest.TestCase):
    repo = "han41858/deep-night"
    prefix = f"repos/{repo}"
    sha = "a" * 40

    @staticmethod
    def row(release_id, tag, author="github-actions[bot]", name=None, draft=False, prerelease=False):
        return {"id": release_id, "tag_name": tag, "draft": draft, "prerelease": prerelease,
                "author": author, "name": f"🚀 deepNight {tag[1:]}" if name is None else name}

    def cleanup(self, version, rows, tag_sha=None, fail=(), manual_tags=(),
                foreign_annotations=(), changed_tags=(), failed_lookups=()):
        """Run the cleanup against fake releases and return (deleted paths, summaries, error)."""
        deleted = []

        def gh(*args):
            if "DELETE" in args:
                if args[-1] in fail:
                    raise subprocess.CalledProcessError(1, "gh")
                deleted.append(args[-1])
                return ""
            return "\n".join(json.dumps(row) for row in rows)

        responses = {f"{self.prefix}/commits/v{version}": {"sha": tag_sha or self.sha}}
        for row in rows:
            name = row["tag_name"]
            object_sha = f"{row['id']:040x}"
            manual = name in manual_tags
            responses[f"{self.prefix}/git/matching-refs/tags/{name}"] = [
                {"ref": f"refs/tags/{name}", "object": {
                    "type": "commit" if manual else "tag", "sha": object_sha}},
            ]
            responses[f"{self.prefix}/git/tags/{object_sha}"] = {
                "sha": object_sha, "tag": name,
                "message": "manual annotation" if name in foreign_annotations else release.TAG_MARKER,
                "object": {"type": "commit", "sha": self.sha},
            }
        def api(path):
            for name in failed_lookups:
                if path == f"{self.prefix}/git/matching-refs/tags/{name}":
                    raise subprocess.CalledProcessError(1, "gh")
            for row in rows:
                name = row["tag_name"]
                if (name in changed_tags and path == f"{self.prefix}/git/matching-refs/tags/{name}"
                        and f"{self.prefix}/releases/{row['id']}" in deleted):
                    replacement_sha = "b" * 40
                    responses[f"{self.prefix}/git/tags/{replacement_sha}"] = {
                        "sha": replacement_sha, "tag": name, "message": release.TAG_MARKER,
                        "object": {"type": "commit", "sha": self.sha},
                    }
                    return [{"ref": f"refs/tags/{name}",
                             "object": {"type": "tag", "sha": replacement_sha}}]
            return responses[path]

        error = None
        with patch.dict(os.environ, GITHUB_REPOSITORY=self.repo), \
             patch.object(release, "api", side_effect=api), \
             patch.object(release, "gh", side_effect=gh), \
             patch.object(release, "post") as post, patch.object(release, "summary") as summary:
            try:
                release.cleanup_releases(self.sha, version)
            except ValueError as caught:
                error = str(caught)
            post.assert_not_called()
        return deleted, [call.args[0] for call in summary.call_args_list], error

    def paths(self, release_id, tag):
        return [f"{self.prefix}/releases/{release_id}", f"{self.prefix}/git/refs/tags/{tag}"]

    def test_cleanup_deletes_only_older_automation_releases_and_their_tags(self):
        rows = [
            self.row(5, "v20261211_101010"),
            self.row(4, "v20261210_155523"),
            self.row(3, "v20261209_195841"),
            # Same tag shape and title, but created by a person.
            self.row(2, "v20261209_022835", author="han41858"),
            # Created by the workflow token but renamed, or not a published Release.
            self.row(6, "v20261208_010101", name="직접 고친 제목"),
            self.row(7, "v20261208_020202", draft=True),
            self.row(8, "v20261208_030303", prerelease=True),
            # Upstream nightTab and hand-made tags never match the automation shape.
            self.row(9, "v7.5.0", name="🚀 deepNight 7.5.0"),
            self.row(10, "7.5.0"),
            self.row(11, "v20261207_1623"),
            self.row(12, "release-20261207_162334"),
        ]
        deleted, summaries, error = self.cleanup("20261211_101010", rows)
        self.assertIsNone(error)
        self.assertEqual(deleted, self.paths(3, "v20261209_195841") + self.paths(4, "v20261210_155523"))
        self.assertEqual(len(summaries), 1)
        self.assertIn("v20261209_195841", summaries[0])

    def test_cleanup_preserves_legacy_or_manual_tag_even_with_bot_release(self):
        old = "v20261209_195841"
        rows = [self.row(5, "v20261211_101010"), self.row(3, old)]
        deleted, summaries, error = self.cleanup("20261211_101010", rows, manual_tags=(old,))
        self.assertIsNone(error)
        self.assertEqual(deleted, [f"{self.prefix}/releases/3"])
        self.assertIn("Tag 보존", summaries[0])

    def test_cleanup_preserves_annotated_tag_with_foreign_marker(self):
        old = "v20261209_195841"
        rows = [self.row(5, "v20261211_101010"), self.row(3, old)]
        deleted, summaries, error = self.cleanup("20261211_101010", rows, foreign_annotations=(old,))
        self.assertIsNone(error)
        self.assertEqual(deleted, [f"{self.prefix}/releases/3"])
        self.assertIn("Tag 보존", summaries[0])

    def test_cleanup_preserves_tag_replaced_after_release_deletion(self):
        old = "v20261209_195841"
        rows = [self.row(5, "v20261211_101010"), self.row(3, old)]
        deleted, summaries, error = self.cleanup("20261211_101010", rows, changed_tags=(old,))
        self.assertIsNone(error)
        self.assertEqual(deleted, [f"{self.prefix}/releases/3"])
        self.assertIn("Tag 보존", summaries[0])

    def test_cleanup_lookup_failure_preserves_release_and_tag_and_continues(self):
        old = "v20261209_195841"
        other = "v20261210_155523"
        rows = [self.row(5, "v20261211_101010"), self.row(3, old), self.row(4, other)]
        deleted, summaries, error = self.cleanup("20261211_101010", rows, failed_lookups=(old,))
        self.assertEqual(deleted, self.paths(4, other))
        self.assertIn(f"Tag provenance {old}", error)
        self.assertIn(f"Tag provenance {old}", summaries[-1])

    def test_cleanup_keeps_tags_without_an_automation_release(self):
        # A tag with the automation shape but no Release is not listed, so nothing can target it.
        rows = [self.row(4, "v20261210_155523"), self.row(1, "v20261207_162334", author="han41858")]
        deleted, summaries, error = self.cleanup("20261210_155523", rows)
        self.assertEqual((deleted, summaries, error), ([], [], None))

    def test_older_run_removes_its_own_and_never_newer_releases(self):
        rows = [
            self.row(5, "v20261211_101010"),
            self.row(4, "v20261210_155523"),
            self.row(3, "v20261209_195841"),
        ]
        deleted, summaries, error = self.cleanup("20261210_155523", rows)
        self.assertIsNone(error)
        self.assertEqual(deleted, self.paths(3, "v20261209_195841") + self.paths(4, "v20261210_155523"))
        self.assertFalse(any("v20261211_101010" in path for path in deleted))
        self.assertIn("Deployment", summaries[-1])

    def test_older_run_keeps_its_own_release_when_only_a_manual_one_is_newer(self):
        rows = [self.row(5, "v20261211_101010", author="han41858"), self.row(4, "v20261210_155523"),
                self.row(3, "v20261209_195841")]
        deleted, _, error = self.cleanup("20261210_155523", rows)
        self.assertIsNone(error)
        self.assertEqual(deleted, self.paths(3, "v20261209_195841"))

    def test_older_run_keeps_its_own_manual_release(self):
        rows = [self.row(5, "v20261211_101010"), self.row(4, "v20261210_155523", author="han41858")]
        self.assertEqual(self.cleanup("20261210_155523", rows), ([], [], None))

    def test_rerun_for_the_latest_commit_deletes_nothing(self):
        rows = [self.row(4, "v20261210_155523"), self.row(2, "v20261209_022835", author="han41858")]
        self.assertEqual(self.cleanup("20261210_155523", rows), ([], [], None))

    def test_cleanup_aborts_when_tag_points_to_another_commit(self):
        rows = [self.row(4, "v20261210_155523"), self.row(3, "v20261209_195841")]
        deleted, summaries, error = self.cleanup("20261210_155523", rows, tag_sha="b" * 40)
        self.assertIn("태그가 다른 커밋", error)
        self.assertEqual((deleted, summaries), ([], []))

    def test_cleanup_aborts_without_a_published_release_for_this_version(self):
        for rows in ([self.row(3, "v20261209_195841")],
                     [self.row(4, "v20261210_155523", draft=True), self.row(3, "v20261209_195841")]):
            deleted, _, error = self.cleanup("20261210_155523", rows)
            self.assertIn("정리하지 않습니다", error)
            self.assertEqual(deleted, [])

    def test_superseded_version_gets_no_release_and_cleanup_still_prunes_older_ones(self):
        version = "20261210_155523"
        rows = [self.row(5, "v20261211_101010"), self.row(3, "v20261209_195841")]
        listing = "\n".join(json.dumps(row) for row in rows)
        with patch.dict(os.environ, GITHUB_REPOSITORY=self.repo), \
             patch.object(release, "api", side_effect={f"{self.prefix}/commits/v{version}": {"sha": self.sha}}.__getitem__), \
             patch.object(release, "gh", return_value=listing) as gh, \
             patch.object(release, "post") as post, patch.object(release, "summary") as summary:
            release.update_release(self.sha, version, "123")
            post.assert_not_called()
            gh.assert_called_once()
            self.assertIn("만들지 않았습니다", summary.call_args.args[0])
        # The run's own tag has no Release, so it stays; only the older automation Release goes.
        deleted, _, error = self.cleanup(version, rows)
        self.assertIsNone(error)
        self.assertEqual(deleted, self.paths(3, "v20261209_195841"))

    def test_version_newer_than_a_manual_release_still_gets_its_release(self):
        version = "20261210_155523"
        rows = [self.row(5, "v20261211_101010", author="han41858"), self.row(6, "v20261212_101010", draft=True)]
        created = {"id": 9, "tag_name": f"v{version}", "draft": False, "prerelease": False,
                   "html_url": "https://github.com/release"}
        with patch.dict(os.environ, GITHUB_REPOSITORY=self.repo), \
             patch.object(release, "api", side_effect={f"{self.prefix}/commits/v{version}": {"sha": self.sha}}.__getitem__), \
             patch.object(release, "gh", return_value="\n".join(json.dumps(row) for row in rows)), \
             patch.object(release, "post", return_value=created) as post, patch.object(release, "summary"):
            release.update_release(self.sha, version, "123")
            self.assertEqual(post.call_args.kwargs["make_latest"], "false")

    def test_release_listing_parses_raw_gh_output(self):
        raw = ('{"id":2,"tag_name":"v20261210_155523","name":"🚀 deepNight 20261210_155523",'
               '"draft":false,"prerelease":false,"author":"github-actions[bot]"}\n'
               # U+0085 inside a title must not split the row; a deleted account has no author.
               '{"id":1,"tag_name":"v20261209_195841","name":"a\u0085b","draft":false,'
               '"prerelease":false,"author":null}\n')
        with patch.dict(os.environ, GITHUB_REPOSITORY=self.repo), \
             patch.object(release, "gh", return_value=raw) as gh:
            rows = release.list_releases()
        self.assertIn(".[] | {id, tag_name, name, draft, prerelease, author: .author.login}", gh.call_args.args)
        self.assertEqual([row["id"] for row in rows], [2, 1])
        self.assertTrue(release.automation_release(rows[0]))
        self.assertFalse(release.automation_release(rows[1]))
        self.assertEqual(self.cleanup("20261210_155523", rows), ([], [], None))

    def test_command_line_reports_cleanup_failure_with_exit_status(self):
        result = subprocess.run([sys.executable, "-B", str(path), "cleanup-releases", "not-a-sha", "20261210_155523"],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("잘못된 Release 정리 입력", result.stderr)

    def test_cleanup_failure_is_reported_after_trying_every_target(self):
        rows = [self.row(4, "v20261210_155523"), self.row(3, "v20261209_195841"),
                self.row(2, "v20261209_022835"), self.row(1, "v20261207_162334")]
        fail = (f"{self.prefix}/releases/1", f"{self.prefix}/git/refs/tags/v20261209_022835")
        deleted, summaries, error = self.cleanup("20261210_155523", rows, fail=fail)
        # A Release that could not be deleted keeps its Tag; the remaining targets are still cleaned.
        self.assertEqual(deleted, [f"{self.prefix}/releases/2"] + self.paths(3, "v20261209_195841"))
        self.assertIn("Deployment 기록은 유지", error)
        self.assertIn("Release v20261207_162334", error)
        self.assertIn("Tag v20261209_022835", error)
        self.assertIn("v20261209_195841", summaries[0])
        self.assertIn("Deployment 기록은 유지", summaries[-1])

    def test_publication_recreates_a_cleaned_tag_and_reuses_the_deployment(self):
        version = "20261209_195841"
        tag = f"v{version}"
        responses = {
            f"{self.prefix}/git/matching-refs/tags/{tag}": [],
            f"{self.prefix}/deployments?sha={self.sha}&environment=production": [
                {"id": 123, "sha": self.sha, "environment": "production"},
            ],
            f"{self.prefix}/deployments/123/statuses": [{"state": "success"}],
        }
        with patch.dict(os.environ, GITHUB_REPOSITORY=self.repo), \
             patch.object(release, "api", side_effect=responses.__getitem__), \
             patch.object(release, "summary"), patch.object(release, "post", return_value={"sha": "b" * 40}) as post:
            release.record_publication(self.sha, version)
            self.assertEqual(post.call_count, 2)
            post.assert_any_call(f"{self.prefix}/git/tags", tag=tag, message=release.TAG_MARKER,
                                 object=self.sha, type="commit")
            post.assert_any_call(f"{self.prefix}/git/refs", ref=f"refs/tags/{tag}", sha="b" * 40)
