import re
from pathlib import Path
import unittest

WORKFLOWS = Path(__file__).resolve().parents[1] / "workflows"


def workflow_text(name):
    return (WORKFLOWS / name).read_text(encoding="utf-8")


def jobs(text):
    """Return {job id: job block} for the two-space indented entries under `jobs:`."""
    body = text.split("\njobs:\n", 1)[1]
    blocks = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.M)
    found = dict(zip(blocks[1::2], blocks[2::2]))
    # A quoted key or a trailing comment would fold a job into the previous block unnoticed.
    entries = re.findall(r"^  (?! )(?!#)\S.*$", body, re.M)
    assert len(entries) == len(found), f"해석하지 못한 Job 선언: {entries}"
    return found


class WorkflowPolicyTests(unittest.TestCase):
    def test_workflows_use_one_file_extension(self):
        # Every check here and in the identifier test reads *.yml only.
        self.assertEqual(list(WORKFLOWS.glob("*.yaml")), [])

    def test_every_runner_job_has_a_time_limit(self):
        checked = 0
        for workflow in sorted(WORKFLOWS.glob("*.yml")):
            for job, block in jobs(workflow.read_text(encoding="utf-8")).items():
                if not re.search(r"^    runs-on: ", block, re.M):
                    # A job that calls a reusable workflow cannot set this key.
                    self.assertRegex(block, r"(?m)^    uses: ", f"{workflow.name}: {job}")
                    continue
                checked += 1
                limit = re.search(r"^    timeout-minutes: ([1-9][0-9]*)$", block, re.M)
                self.assertIsNotNone(limit, f"{workflow.name}: {job}")
                self.assertLessEqual(int(limit[1]), 60, f"{workflow.name}: {job}")
        self.assertGreater(checked, 0)

    def test_pull_request_checks_replace_the_previous_run_of_the_same_pr(self):
        for name in ("cloud-sync-checks.yml", "release-candidate.yml"):
            with self.subTest(workflow=name):
                text = workflow_text(name)
                triggers = text.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
                self.assertEqual(re.findall(r"^  ([a-z_]+):", triggers, re.M), ["pull_request"])
                filters = re.findall(r"(?m)^    ((?:branches|paths)(?:-ignore)?:[^\n]*)", triggers)
                self.assertEqual(filters, ["branches: [main]"] if name == "release-candidate.yml" else [])
                match = re.search(r"^concurrency:\n  group: (.+)\n  cancel-in-progress: true$", text, re.M)
                self.assertIsNotNone(match)
                self.assertTrue(match.group(1).endswith("-pr-${{ github.event.pull_request.number }}"))

    def test_the_two_checks_never_cancel_each_other(self):
        groups = [re.search(r"^concurrency:\n  group: (.+)$", workflow_text(name), re.M).group(1)
                  for name in ("cloud-sync-checks.yml", "release-candidate.yml")]
        self.assertEqual(len(set(groups)), 2)

    def test_a_cancelled_check_does_not_start_completion(self):
        text = re.sub(r"\s+#.*$", "", workflow_text("ai-completion.yml"), flags=re.M)
        self.assertIn("workflows: [Cloud Sync 검증]", text)
        condition = jobs(text)["complete"].split("    runs-on:", 1)[0]
        branch = condition.split("github.event_name == 'workflow_run'", 1)[1]
        self.assertIn("github.event.workflow_run.conclusion == 'success'", branch)
        self.assertNotIn("||", branch)


if __name__ == "__main__":
    unittest.main()
