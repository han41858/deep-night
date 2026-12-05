import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

path = Path(__file__).with_name("ai-development.py")
spec = importlib.util.spec_from_file_location("pilot", path)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class PilotTests(unittest.TestCase):
    def test_protected_paths(self):
        for path in ("../src/foo.js", "src/../docs/foo.md", "/src/foo.js", ".github/workflows/a.yml",
                     "src/.hidden/keys.js", "package.json", "test/support/cloudSyncHistory.mjs",
                     "src/x.js\n", "src//x.js"):
            with self.subTest(path=path):
                self.assertFalse(pilot.allowed(path))
        for path in ("src/foo.js", "docs/foo.md", "test/cloudSync.test.mjs"):
            self.assertTrue(pilot.allowed(path))

    def test_edits_require_complete_status_and_approved_paths(self):
        valid = {"status": "completed", "files": {"src/a.js": "text"}}
        self.assertEqual(pilot.file_edits(valid, ["src/a.js"]), valid["files"])
        for candidate in (
            {**valid, "status": "needs_human"},
            {**valid, "files": {"src/b.js": "text"}},
            {**valid, "files": {"src/a.js": "\0"}},
            {**valid, "files": {"src/a.js": "a" * (pilot.MAX_SOURCE + 1)}},
        ):
            with self.assertRaises(pilot.PilotError):
                pilot.file_edits(candidate, ["src/a.js"])

    def test_changed_issue_and_base_stop_publication(self):
        request = {"title": "Title", "body": "Original"}
        state = {"issue": "1", "sha": "old", "issue_hash": pilot.fingerprint(request)}
        with patch.object(pilot, "current_base", return_value="new"):
            with self.assertRaisesRegex(pilot.PilotError, "changed"):
                pilot.check_request(state)
        with patch.object(pilot, "current_base", return_value="old"):
            with patch.object(pilot, "issue_body", return_value={**request, "body": "Edited"}):
                with self.assertRaisesRegex(pilot.PilotError, "changed"):
                    pilot.check_request(state)

    def test_unreviewed_or_tampered_candidate_stops_publication(self):
        state = {"candidate_hash": "a", "validated": "a", "reviewed": "b", "edits": []}
        with patch.object(pilot, "load_state", return_value=state):
            with patch.object(pilot, "attest"), patch.object(pilot, "current_base") as base:
                with self.assertRaisesRegex(pilot.PilotError, "independent review"):
                    pilot.publish()
                base.assert_not_called()
        with patch.object(pilot, "candidate_hash", return_value="b"):
            with self.assertRaisesRegex(pilot.PilotError, "modified"):
                pilot.attest(state)

    def test_stop_label_precedes_dependencies(self):
        issue = {"state": "open", "labels": [{"name": pilot.APPROVED}, {"name": pilot.STOP}]}
        with patch.object(pilot, "api", return_value=issue) as api:
            with self.assertRaisesRegex(pilot.PilotError, "stop label"):
                pilot.issue_body("1")
            api.assert_called_once()


if __name__ == "__main__":
    unittest.main()
