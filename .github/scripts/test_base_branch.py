import importlib.util
import os
import re
import subprocess
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("ai-development.py")
WORKFLOWS = Path(__file__).resolve().parents[1] / "workflows"


def load_engine():
    spec = importlib.util.spec_from_file_location("pilot_base_branch", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BaseBranchTests(unittest.TestCase):
    def test_missing_setting_has_no_fallback_branch(self):
        environment = {key: value for key, value in os.environ.items() if key != "AI_BASE_BRANCH"}
        with patch.dict(os.environ, environment, clear=True):
            self.assertEqual(load_engine().BASE, "")

    def test_empty_setting_stops_with_a_named_reason(self):
        engine = load_engine()
        for value in ("", "  "):
            with self.subTest(value=value), patch.object(engine, "BASE", value):
                with self.assertRaises(engine.BaseBranchError) as failure:
                    engine.require_base()
                self.assertEqual(failure.exception.code, "ai_base_branch_missing")
                self.assertIn("AI_BASE_BRANCH", str(failure.exception))

    def test_configured_setting_is_accepted(self):
        engine = load_engine()
        with patch.object(engine, "BASE", "dev"):
            engine.require_base()

    def test_every_stage_stops_before_running_without_the_setting(self):
        environment = {key: value for key, value in os.environ.items()
                       if key not in {"AI_BASE_BRANCH", "GITHUB_STEP_SUMMARY", "GITHUB_OUTPUT"}}
        stages = ("route", "prepare", "check-model-settings", "develop", "validate", "review",
                  "repair-review", "publish", "record-failure", "complete")
        for stage, value in [(stage, None) for stage in stages] + [("complete", ""), ("route", "  ")]:
            with self.subTest(stage=stage, value=value):
                env = dict(environment)
                if value is not None:
                    env["AI_BASE_BRANCH"] = value
                result = subprocess.run([sys.executable, "-B", str(SCRIPT), stage], env=env,
                                        capture_output=True, text=True, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"{stage} / ai_base_branch_missing", result.stdout)
                self.assertIn("AI_BASE_BRANCH", result.stderr)

    def test_workflows_pass_the_setting_to_every_engine_step(self):
        files = 0
        for workflow in sorted(WORKFLOWS.glob("*.yml")):
            text = workflow.read_text(encoding="utf-8")
            if "ai-development.py" not in text:
                continue
            files += 1
            callers = 0
            # A workflow-level env block applies to every step of the file.
            shared = re.search(r"^env:\n(?:  .*\n)*?  AI_BASE_BRANCH: \S", text, re.M)
            for step in re.split(r"^      - ", text, flags=re.M)[1:]:
                if "ai-development.py" not in step:
                    continue
                callers += 1
                passed = shared or re.search(r"^          AI_BASE_BRANCH: \S", step, re.M)
                self.assertTrue(passed, f"{workflow.name}: {step.splitlines()[0]}")
            # A file that mentions the engine but yields no step means the layout assumption broke.
            self.assertGreater(callers, 0, workflow.name)
        self.assertEqual(files, 0, "Python 엔진은 복구에만 사용합니다.")


if __name__ == "__main__":
    unittest.main()
