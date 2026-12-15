from base64 import b64decode
from contextlib import ExitStack
from datetime import datetime, timezone
import importlib.util
from http.client import IncompleteRead
from io import BytesIO
import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, Mock, patch

path = Path(__file__).with_name("ai-development.py")
spec = importlib.util.spec_from_file_location("pilot", path)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class PilotTests(unittest.TestCase):
    def test_prepare_reports_missing_publishing_token(self):
        repo = "han41858/deep-night"
        env = {"GITHUB_REF": "refs/heads/dev", "GITHUB_ACTOR": "maintainer",
               "GITHUB_TRIGGERING_ACTOR": "", "AI_PREPARE_PUBLISH_TOKEN": ""}
        with patch.dict(os.environ, env), patch.object(pilot, "BASE", "dev"), \
             patch.object(pilot, "repository", return_value=repo), \
             patch.object(pilot, "api", return_value={"permission": "admin"}) as api:
            with self.assertRaises(pilot.PublishingTokenError) as failure:
                pilot.prepare()
            self.assertEqual(failure.exception.code, "ai_github_token_missing")
            api.assert_called_once_with(f"repos/{repo}/collaborators/maintainer/permission")

    def test_prepare_checks_publishing_access_with_the_dedicated_token(self):
        repo = "han41858/deep-night"
        env = {"GITHUB_REF": "refs/heads/dev", "GITHUB_ACTOR": "maintainer",
               "GITHUB_TRIGGERING_ACTOR": "", "AI_PREPARE_PUBLISH_TOKEN": "publishing-test-token"}
        with patch.dict(os.environ, env), patch.object(pilot, "BASE", "dev"), \
             patch.object(pilot, "repository", return_value=repo), \
             patch.object(pilot, "api", side_effect=[
                 {"permission": "admin"}, pilot.PilotError("GitHub API read failed (HTTP 401)."),
             ]) as api:
            with self.assertRaises(pilot.PublishingTokenError) as failure:
                pilot.prepare()
            self.assertEqual(failure.exception.code, "ai_github_token_access")
            self.assertNotIn(env["AI_PREPARE_PUBLISH_TOKEN"], str(failure.exception))
            api.assert_called_with(f"repos/{repo}", token=env["AI_PREPARE_PUBLISH_TOKEN"])

    def test_publishing_token_without_write_access_is_rejected(self):
        with patch.object(pilot, "repository", return_value="han41858/deep-night"), \
             patch.object(pilot, "BASE", "dev"), patch.object(pilot, "api", return_value={
                 "id": pilot.REPOSITORY_ID, "default_branch": "dev", "permissions": {"push": False},
             }):
            with self.assertRaises(pilot.PublishingTokenError) as failure:
                pilot.check_publishing_token("publishing-test-token")
            self.assertEqual(failure.exception.code, "ai_github_token_write")

    def test_candidate_push_failure_does_not_expose_subprocess_output(self):
        token = "publishing-test-token"
        error = subprocess.CalledProcessError(1, ["git", "push"], stderr=token)
        with patch.object(pilot, "push_candidate", side_effect=error) as push:
            with self.assertRaises(pilot.PublishingTokenError) as failure:
                pilot.check_candidate_push("ai/issue-98", token)
            push.assert_called_once_with("ai/issue-98", dry_run=True, token=token)
            self.assertEqual(failure.exception.code, "ai_github_token_push")
            self.assertNotIn(token, str(failure.exception))

    def test_completion_rejects_invalid_publishing_token_before_issue_access(self):
        env = {"GITHUB_REF": "refs/heads/dev", "GH_TOKEN": "publishing-test-token"}
        with patch.dict(os.environ, env), patch.object(pilot, "BASE", "dev"), \
             patch.object(pilot, "repository", return_value="han41858/deep-night"), \
             patch.object(pilot, "api", side_effect=pilot.PilotError("GitHub API read failed (HTTP 401).")), \
             patch.object(pilot, "completion_candidate") as candidate:
            with self.assertRaises(pilot.PublishingTokenError) as failure:
                pilot.complete_issues()
            self.assertEqual(failure.exception.code, "ai_github_token_access")
            candidate.assert_not_called()

    def test_result_summary_prioritizes_outcome_and_keeps_previous_details(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "summary.md"
            path.write_text("검증 상세\n", encoding="utf-8")
            env = {"GITHUB_STEP_SUMMARY": str(path), "GITHUB_RUN_ID": "1234", "GITHUB_RUN_ATTEMPT": "2"}
            with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="han41858/deep-night"):
                pilot.result_summary("PR 게시 완료 · 필수 CI 대기", "publish", state={"issue": "78"}, pull_number=81)
            result = path.read_text(encoding="utf-8")
            self.assertTrue(result.startswith("## 실행 결과"))
            for link in ("/issues/78", "/pull/81", "/actions/runs/1234/attempts/2"):
                self.assertIn(link, result)
            self.assertNotIn("다음 조치", result)
            self.assertTrue(result.endswith("검증 상세\n"))

    def test_publish_writes_the_verified_pull_to_the_step_summary(self):
        state = {"issue": "78", "branch": "ai/issue-78", "edits": ["src/a.js"],
                 "sha": "base", "candidate_hash": "candidate", "validated": "candidate",
                 "reviewed": "candidate", "review_count": 0,
                 "request": {"title": "파비콘 개선", "developer": "codex"}}
        pull = {"state": "open", "draft": False, "head": {"sha": "head"}, "number": 81}
        with TemporaryDirectory() as directory, ExitStack() as stack:
            path = Path(directory) / "summary.md"
            env = {"GITHUB_STEP_SUMMARY": str(path), "GITHUB_RUN_ID": "1234", "GITHUB_RUN_ATTEMPT": "2"}
            stack.enter_context(patch.dict(os.environ, env))
            for name in ("attest", "check_request", "push_candidate", "record_agentopia"):
                stack.enter_context(patch.object(pilot, name))
            stack.enter_context(patch.object(pilot, "repository", return_value="han41858/deep-night"))
            stack.enter_context(patch.object(pilot, "load_state", return_value=state))
            stack.enter_context(patch.object(pilot, "remote_branch", return_value=""))
            stack.enter_context(patch.object(pilot, "remote_prs", side_effect=[[], [pull]]))
            stack.enter_context(patch.object(pilot, "api", return_value={"login": "bot", "id": 1}))
            stack.enter_context(patch.object(pilot, "run", return_value=Mock(stdout="head", returncode=0)))
            pilot.publish()
            result = path.read_text(encoding="utf-8")
        self.assertTrue(result.startswith("## 실행 결과 · PR 게시 완료"))
        for expected in ("검증한 HEAD `head`", "/issues/78", "/pull/81", "/actions/runs/1234/attempts/2"):
            self.assertIn(expected, result)
        self.assertNotIn("다음 조치", result)

    def test_publish_reconciles_lost_write_responses_without_repeating_them(self):
        head = "a" * 40
        state = {"issue": "78", "branch": "ai/issue-78", "edits": ["src/a.js"],
                 "sha": "b" * 40, "candidate_hash": "candidate", "validated": "candidate",
                 "reviewed": "candidate", "review_count": 0,
                 "request": {"title": "파비콘 개선", "developer": "codex"}}
        expected = {"state": "open", "draft": False, "head": {"sha": head}, "number": 81,
                    "user": {"id": 1}, "title": "🔧 변경: 파비콘 개선", "body": "expected body"}
        for ref, pulls, message in (
            (f"{head}\trefs/heads/ai/issue-78", [expected], None),
            ("", [expected], "브랜치"),
            (f"{head}\trefs/heads/ai/issue-78", [], "Could not verify"),
            (f"{head}\trefs/heads/ai/issue-78", [{**expected, "head": {"sha": "c" * 40}}], "Could not verify"),
            (f"{head}\trefs/heads/ai/issue-78", [{**expected, "user": {"id": 2}}], "일치하지"),
            (f"{head}\trefs/heads/ai/issue-78", [{**expected, "body": "other run"}], "일치하지"),
            (f"{head}\trefs/heads/ai/issue-78", [{**expected, "title": "다른 제목"}], "일치하지"),
            (f"{head}\trefs/heads/ai/issue-78", [{**expected, "body": None}], "일치하지"),
        ):
            with self.subTest(ref=ref, pulls=pulls), ExitStack() as stack:
                for name in ("attest", "check_request", "summary", "result_summary"):
                    stack.enter_context(patch.object(pilot, name))
                record = stack.enter_context(patch.object(pilot, "record_agentopia"))
                stack.enter_context(patch.object(pilot, "repository", return_value="han41858/deep-night"))
                stack.enter_context(patch.object(pilot, "load_state", return_value=state))
                stack.enter_context(patch.object(pilot, "remote_branch", side_effect=["", ref]))
                stack.enter_context(patch.object(pilot, "remote_prs", side_effect=[[], pulls]))
                stack.enter_context(patch.object(pilot, "api", return_value={"login": "bot", "id": 1}))
                stack.enter_context(patch.object(pilot, "published_pr_body", return_value="expected body"))
                push = stack.enter_context(patch.object(
                    pilot, "push_candidate", side_effect=subprocess.CalledProcessError(1, ["git", "push"])))
                command = stack.enter_context(patch.object(
                    pilot, "run", side_effect=[Mock(), Mock(stdout=head), Mock(returncode=1)]))
                if message:
                    with self.assertRaisesRegex(pilot.PilotError, message):
                        pilot.publish()
                    record.assert_not_called()
                else:
                    pilot.publish()
                    record.assert_called_once_with(state, "waiting_ci", pull_number=81, head=head)
                push.assert_called_once_with(state["branch"], cwd=pilot.WORK)
                self.assertEqual(sum(call.args[:3] == ("gh", "pr", "create")
                                     for call in command.call_args_list), int(bool(ref)))

    def test_generated_pull_keeps_issue_open_and_distinguishes_verification(self):
        state = {"issue": "78", "edits": ["src/component/bookmarkTile/favicon.mjs"],
                 "sha": "base", "review_count": 0, "request": {"title": "파비콘 개선 <예시>"}}
        env = {"GITHUB_RUN_ID": "1234", "GITHUB_RUN_ATTEMPT": "2"}
        with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="han41858/deep-night"):
            body = pilot.published_pr_body(state, "head", "Codex")
        for expected in ("Refs #78", "파비콘 개선 &lt;예시&gt;", state["edits"][0], "/attempts/2", "통과:", "대기:", "미실행:", "head"):
            self.assertIn(expected, body)
        self.assertNotIn("Closes", body)
        self.assertTrue(body.rstrip().endswith("Generated by Codex"))

    def test_agentopia_comment_matches_current_run_and_verified_pull(self):
        state = {"issue": "43", "request": {"developer": "codex"}}
        with patch.object(pilot, "repository", return_value="han41858/deep-night"):
            body = pilot.agentopia_comment(state, "waiting_ci", 1234, 2, pull_number=50, head="a" * 40)
            local_review = pilot.agentopia_comment(state, "reviewing", 1234, 2)

        def record(comment):
            marker = comment.splitlines()[-1]
            self.assertTrue(marker.startswith("<!-- deep-night-ai-state:"))
            self.assertTrue(marker.endswith(" -->"))
            return json.loads(b64decode(marker.removeprefix("<!-- deep-night-ai-state:").removesuffix(" -->")))

        published = record(body)
        published.pop("common")
        self.assertEqual(published, {
            "issue": 43, "runId": 1234, "attempt": 2, "status": "waiting_ci",
            "developer": "codex", "reviewer": "claude", "pullNumber": 50, "head": "a" * 40,
            "budgetVersion": 1
        })
        self.assertIn("/actions/runs/1234/attempts/2", body)
        self.assertNotIn("pullNumber", record(local_review))
        self.assertNotIn("reviewInProgress", record(local_review))

    def agentopia_record(self, state, status, **options):
        with patch.object(pilot, "repository", return_value="han41858/deep-night"):
            body = pilot.agentopia_comment(state, status, 1234, 2, **options)
        markers = pilot.re.findall(r"^<!-- deep-night-ai-state:([A-Za-z0-9+/=]+) -->$", body, pilot.re.M)
        self.assertEqual(len(markers), 1)
        return json.loads(b64decode(markers[0], validate=True))

    def test_agentopia_marker_adds_common_fields_and_keeps_engine_fields(self):
        state = {"issue": "43", "sha": "b" * 40, "issue_hash": "c" * 64, "request": {"developer": "codex"}}
        utc = datetime(2026, 12, 10, 11, 0, 7, 123456, tzinfo=timezone.utc)
        with patch.object(pilot, "datetime") as clock:
            clock.now.return_value = utc
            record = self.agentopia_record(state, "waiting_ci", pull_number=50, head="a" * 40)
        common = record.pop("common")
        self.assertEqual(record, {
            "issue": 43, "runId": 1234, "attempt": 2, "status": "waiting_ci",
            "developer": "codex", "reviewer": "claude", "budgetVersion": 1,
            "pullNumber": 50, "head": "a" * 40, "base": "b" * 40, "issueHash": "c" * 64
        })
        self.assertEqual(common, {
            "version": 1, "issue": 43, "status": "waiting_ci", "runId": 1234, "attempt": 2,
            "updatedAt": "2026-12-10T11:00:07Z", "pullNumber": 50, "base": "b" * 40, "head": "a" * 40,
            "phase": "ci", "developer": "codex", "reviewer": "claude"
        })

    def test_agentopia_common_maps_project_statuses_and_phases(self):
        state = {"issue": "43", "sha": "b" * 40, "request": {"developer": "claude"}}
        cases = [
            ("developing", {}, "developing", "development"),
            ("revising", {}, "developing", "development"),
            ("revising", {"phase": "revision"}, "developing", "revision"),
            ("queued", {}, "developing", "validation"),
            ("queued", {"phase": "publication"}, "developing", "publication"),
            ("reviewing", {}, "reviewing", "review"),
            ("waiting_ci", {"pull_number": 50, "head": "a" * 40}, "waiting_ci", "ci"),
            ("needs_human", {"phase": "review", "reason_code": "review_blocked"}, "needs_human", "review"),
            ("failed", {}, "failed", None),
        ]
        self.assertEqual({case[0] for case in cases}, set(pilot.STATUS_TEXT))
        for status, options, expected, phase in cases:
            with self.subTest(status=status, options=options):
                record = self.agentopia_record(state, status, **options)
                common = record["common"]
                self.assertEqual(record["status"], status)
                self.assertEqual(common["status"], expected)
                self.assertEqual(common.get("phase"), phase)
                self.assertEqual("phase" in common, phase is not None)
                for key in ("version", "issue", "runId", "attempt"):
                    self.assertIs(type(common[key]), int)
                    self.assertGreater(common[key], 0)
                self.assertRegex(common["updatedAt"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
                for key in ("status", "phase", "reasonCode"):
                    if key in common:
                        self.assertRegex(common[key], r"^[a-z_]+$")
                self.assertEqual((common["developer"], common["reviewer"]), ("claude", "codex"))
                self.assertEqual("reasonCode" in common, expected in {"needs_human", "failed"})
        for phase in pilot.STAGE_PHASE.values():
            self.assertRegex(phase, r"^[a-z_]+$")

    def test_agentopia_common_omits_unknown_conditional_fields(self):
        state = {"issue": "43", "request": {"developer": "codex"}}
        common = self.agentopia_record(state, "reviewing")["common"]
        self.assertEqual(set(common), {"version", "issue", "status", "runId", "attempt", "updatedAt",
                                       "phase", "developer", "reviewer"})
        failed = self.agentopia_record({**state, "sha": "base"}, "failed")["common"]
        self.assertEqual(failed["reasonCode"], pilot.UNSPECIFIED_FAILURE)
        for key in ("pullNumber", "base", "head", "phase", "model", "reason", "resumable"):
            self.assertNotIn(key, failed)
        stopped = self.agentopia_record(state, "needs_human", phase="development",
                                        reason_code="unsafe_change",
                                        reason=pilot.NEEDS_HUMAN_REASONS["unsafe_change"])["common"]
        self.assertEqual(stopped["reasonCode"], "unsafe_change")
        self.assertEqual(stopped["reason"], pilot.NEEDS_HUMAN_REASONS["unsafe_change"])
        for record in (common, failed, stopped):
            self.assertTrue(all(value is not None and value != "" for value in record.values()))

    def test_agentopia_failure_passes_reason_and_phase_to_the_record(self):
        state = {"issue": "43", "request": {"developer": "codex"}, "agentopia": {"status": "reviewing"}}
        with TemporaryDirectory() as folder, patch.object(pilot, "STATE_FILE", Path(folder) / "state.json"), \
                patch.dict(os.environ, {"AI_STATUS_TOKEN": "actions-test-token"}), \
                patch.object(pilot, "record_agentopia") as record:
            pilot.save_state(state)
            pilot.record_agentopia_failure("needs_human", phase="review", reason_code="review_blocked",
                                           reason="사유")
            record.assert_called_once_with(state, "needs_human", diagnostics=(), phase="review",
                                           reason_code="review_blocked", reason="사유")

    def test_agentopia_record_posts_phase_and_reason_in_utc(self):
        state = {"issue": "43", "sha": "b" * 40, "request": {"developer": "codex"}}
        posted = []

        def run(command, **_options):
            posted.append(command)
            return Mock(stdout='{"id": 7}')

        with TemporaryDirectory() as folder, patch.object(pilot, "STATE_FILE", Path(folder) / "state.json"), \
                patch.dict(os.environ, {"AI_STATUS_TOKEN": "actions-test-token", "GITHUB_RUN_ID": "1234",
                                        "GITHUB_RUN_ATTEMPT": "2", "GITHUB_REPOSITORY": "han41858/deep-night"}), \
                patch.object(pilot, "repository", return_value="han41858/deep-night"), \
                patch.object(pilot.subprocess, "run", side_effect=run), \
                patch.object(pilot, "datetime", wraps=datetime) as clock:
            pilot.record_agentopia(state, "needs_human", phase="revision", reason_code="review_blocked",
                                   reason="사유")
            clock.now.assert_any_call(timezone.utc)
        body = posted[0][-1]
        marker = pilot.re.search(r"<!-- deep-night-ai-state:([A-Za-z0-9+/=]+) -->", body)[1]
        common = json.loads(b64decode(marker))["common"]
        self.assertEqual((common["status"], common["phase"], common["reasonCode"], common["reason"]),
                         ("needs_human", "revision", "review_blocked", "사유"))
        self.assertRegex(common["updatedAt"], r"Z$")

    def test_stage_failure_records_phase_and_reason_code(self):
        cases = [
            ("validate", pilot.PilotError("검증 실패"), ("failed",),
             {"phase": "validation", "reason_code": pilot.PilotError.code}),
            ("develop", self.needs_human_error(), ("needs_human",),
             {"phase": "development", "reason_code": "unsafe_change",
              "reason": pilot.NEEDS_HUMAN_REASONS["unsafe_change"]}),
        ]
        for stage, error, arguments, options in cases:
            with self.subTest(stage=stage), patch.object(pilot, "record_agentopia_failure") as record:
                self.assertEqual(pilot.record_stage_failure(stage, error), ())
                record.assert_called_once_with(*arguments, **options)
        # Stages without a state record, such as route and complete, write nothing.
        with patch.object(pilot, "record_agentopia_failure") as record:
            pilot.record_stage_failure("complete", pilot.PilotError("중단"))
            record.assert_not_called()

    def needs_human_error(self):
        error = pilot.PilotError("사람 확인 필요")
        error.code = "unsafe_change"
        return error

    def test_cancelled_run_is_recorded_as_stopped(self):
        state = {"issue": "43", "request": {"developer": "codex"}}
        cancelled = self.agentopia_record(state, "failed", reason_code=pilot.RUN_CANCELLED)
        self.assertEqual(cancelled["status"], "failed")
        self.assertEqual((cancelled["common"]["status"], cancelled["common"]["reasonCode"]),
                         ("stopped", "run_cancelled"))
        for job_status, reason_code in (("cancelled", pilot.RUN_CANCELLED), ("failure", None)):
            with self.subTest(job_status=job_status), TemporaryDirectory() as folder, \
                    patch.object(pilot, "STATE_FILE", Path(folder) / "state.json"), \
                    patch.dict(os.environ, {"AI_JOB_STATUS": job_status}), \
                    patch.object(pilot, "record_agentopia_failure") as record:
                pilot.record_failure()
                record.assert_called_once_with(reason_code=reason_code)
        workflow = (Path(pilot.__file__).parents[1] / "workflows" / "ai-development.yml").read_text(encoding="utf-8")
        self.assertIn("AI_JOB_STATUS: ${{ job.status }}", workflow)

    def test_agentopia_updates_one_comment_per_attempt_using_actions_token(self):
        state = {"issue": "43", "request": {"developer": "claude"}}
        env = {"AI_STATUS_TOKEN": "actions-test-token", "GH_TOKEN": "publisher-test-token", "GITHUB_RUN_ID": "1234"}
        with patch.object(pilot, "repository", return_value="han41858/deep-night"), \
                patch.object(pilot, "save_state"), patch.object(pilot.subprocess, "run") as call, \
                patch.dict(os.environ, env):
            call.return_value.stdout = '{"id": 77}'
            with patch.dict(os.environ, {"GITHUB_RUN_ATTEMPT": "1"}):
                pilot.record_agentopia(state, "developing")
                pilot.record_agentopia(state, "reviewing")
            with patch.dict(os.environ, {"GITHUB_RUN_ATTEMPT": "2"}):
                pilot.record_agentopia(state, "developing")
        requests = call.call_args_list
        self.assertEqual([request.args[0][3] for request in requests], ["POST", "PATCH", "POST"])
        self.assertTrue(requests[1].args[0][4].endswith("/issues/comments/77"))
        self.assertTrue(all(request.kwargs["env"]["GH_TOKEN"] == "actions-test-token" for request in requests))

    def test_automation_records_use_kst_across_the_utc_day_boundary(self):
        utc = datetime(2026, 12, 6, 16, 5, 7, tzinfo=timezone.utc)
        stamp = "2026-12-07 01:05:07 KST"
        with TemporaryDirectory() as folder, patch.object(pilot, "datetime") as clock:
            clock.now.return_value = utc
            summary_file = Path(folder) / "summary.md"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary_file)}):
                pilot.summary("- 검증 완료")
            self.assertEqual(summary_file.read_text(encoding="utf-8"), f"- [{stamp}] 검증 완료\n")
            with patch.object(pilot, "run") as run:
                self.assertEqual(pilot.write_plan(40, 99, {"order": [41]}, "개발 중"), 99)
            body = run.call_args.args[-1].removeprefix("body=")
            first_line = body.splitlines()[0]
            self.assertEqual(first_line, pilot.PLAN_PREFIX + '{"order":[41]}' + pilot.PLAN_SUFFIX)
            self.assertIn(f"갱신 일시: {stamp}", body)

    def setUp(self):
        base = patch.object(pilot, "BASE", "main")
        base.start()
        self.addCleanup(base.stop)
        context = patch.dict(os.environ, {
            "GITHUB_REPOSITORY": "han41858/deep-night",
            "GITHUB_REPOSITORY_ID": pilot.REPOSITORY_ID,
        })
        context.start()
        self.addCleanup(context.stop)

    def test_repository_rename_preserves_identity(self):
        for name in ("han41858/nightTab-sync", "han41858/deep-night"):
            with self.subTest(name=name), patch.dict(os.environ, {"GITHUB_REPOSITORY": name}):
                self.assertEqual(pilot.repository(), name)
                with patch.object(pilot, "api") as api:
                    pilot.remote_prs("ai/issue-42")
                    api.assert_called_once_with(f"repos/{name}/pulls?state=all&head=han41858:ai/issue-42&base=main")

    def test_github_api_failure_reports_status_without_raw_output(self):
        with patch.object(pilot, "run", return_value=pilot.subprocess.CompletedProcess(
            [], 1, "", "gh: private response body (HTTP 403)"
        )):
            with self.assertRaisesRegex(pilot.PilotError, r"^GitHub API read failed \(HTTP 403\)\."):
                pilot.api("user")

    def test_github_api_parses_json_after_response_headers(self):
        response = "HTTP/2.0 200 OK\nX-Ratelimit-Remaining: 0\n\n{\"id\": 1}"
        with patch.object(pilot, "run", return_value=subprocess.CompletedProcess([], 0, response, "")):
            self.assertEqual(pilot.api("user"), {"id": 1})

    def test_github_api_handles_crlf_from_the_cli(self):
        response = b'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"id": 1}'
        run_process = subprocess.run

        def emit_response(args, **kwargs):
            self.assertEqual(args, ("gh", "api", "--include", "user"))
            return run_process(
                [sys.executable, "-c", f"import sys; sys.stdout.buffer.write({response!r})"], **kwargs
            )

        with patch.object(pilot.subprocess, "run", side_effect=emit_response):
            self.assertEqual(pilot.api("user"), {"id": 1})

    def test_github_api_distinguishes_rate_limits_from_access_failures(self):
        for status, headers, limited in (
            (403, "X-RateLimit-Remaining: 0", True),
            (403, "Retry-After: 30", True),
            (403, "X-RateLimit-Remaining: 5", False),
            (403, "Retry-After: private", False),
            (429, "", True),
            (401, "X-RateLimit-Remaining: 0", False),
        ):
            with self.subTest(status=status, headers=headers):
                response = f"HTTP/2.0 {status} Error\n{headers}\n\nprivate body"
                command = subprocess.CompletedProcess([], 1, response, "private stderr")
                with patch.object(pilot, "run", return_value=command) as run:
                    with self.assertRaises(pilot.PilotError) as failure:
                        pilot.api("user", token="private token")
                self.assertEqual(isinstance(failure.exception, pilot.GitHubRateLimitError), limited)
                self.assertNotIn("private", str(failure.exception))
                run.assert_called_once_with("gh", "api", "--include", "user", verify=False, token="private token")

    def test_paginated_reads_every_page_through_the_classified_reader(self):
        full = [{"id": number + 1} for number in range(pilot.PAGE_SIZE)]
        with patch.object(pilot, "api", side_effect=[full, [{"id": pilot.PAGE_SIZE + 1}]]) as api:
            items = pilot.paginated("repos/han41858/deep-night/issues/1/comments?per_page=100")
        self.assertEqual(items, [*full, {"id": pilot.PAGE_SIZE + 1}])
        self.assertEqual([call.args[0] for call in api.call_args_list], [
            "repos/han41858/deep-night/issues/1/comments?per_page=100&page=1",
            "repos/han41858/deep-night/issues/1/comments?per_page=100&page=2",
        ])
        with patch.object(pilot, "api", side_effect=[full, []]) as api:
            self.assertEqual(pilot.paginated("repos/han41858/deep-night/pulls?state=open&per_page=100"), full)
        self.assertEqual(api.call_count, 2)

    def test_paginated_stops_on_a_repeated_page_or_missing_id(self):
        path = "repos/han41858/deep-night/issues/1/comments?per_page=100"
        full = [{"id": number + 1} for number in range(pilot.PAGE_SIZE)]
        for next_page in (full, [{}]):
            with self.subTest(next_page_size=len(next_page)), \
                    patch.object(pilot, "api", side_effect=[full, next_page]) as api:
                with self.assertRaisesRegex(pilot.PilotError, "양의 정수 ID"):
                    pilot.paginated(path)
                self.assertEqual(api.call_count, 2)

    def test_paginated_preserves_the_rate_limit_code_on_any_page(self):
        full = [{"id": number + 1} for number in range(pilot.PAGE_SIZE)]
        response = "HTTP/2.0 403 Forbidden\nX-RateLimit-Remaining: 0\n\nprivate body"
        limited = subprocess.CompletedProcess([], 1, response, "private stderr")
        first = subprocess.CompletedProcess([], 0, "HTTP/2.0 200 OK\n\n" + json.dumps(full), "")
        with patch.object(pilot, "run", side_effect=[first, limited]):
            with self.assertRaises(pilot.GitHubRateLimitError) as failure:
                pilot.paginated("repos/han41858/deep-night/issues/1/events?per_page=100")
        self.assertEqual(failure.exception.code, "github_api_rate_limited")
        self.assertNotIn("private", str(failure.exception))

    def test_paginated_rejects_paths_and_responses_it_cannot_page(self):
        with patch.object(pilot, "api") as api:
            with self.assertRaises(ValueError):
                pilot.paginated("repos/han41858/deep-night/pulls?per_page=30")
        api.assert_not_called()
        with patch.object(pilot, "api", return_value={"message": "not a list"}):
            with self.assertRaises(ValueError):
                pilot.paginated("repos/han41858/deep-night/pulls?per_page=100")

    def test_sequence_plan_read_preserves_the_rate_limit_code(self):
        response = "HTTP/2.0 429 Too Many Requests\n\nprivate body"
        limited = subprocess.CompletedProcess([], 1, response, "private stderr")
        with patch.object(pilot, "repository", return_value="han41858/deep-night"), \
                patch.object(pilot, "run", return_value=limited) as run:
            with self.assertRaises(pilot.GitHubRateLimitError) as failure:
                pilot.read_plan(7, 1)
        self.assertEqual(failure.exception.code, "github_api_rate_limited")
        self.assertNotIn("private", str(failure.exception))
        run.assert_called_once_with(
            "gh", "api", "--include", "repos/han41858/deep-night/issues/7/comments?per_page=100&page=1",
            verify=False, token=None)
        plan = {"order": [8], "dependencies": {"8": []}, "active": 8}
        marker = pilot.PLAN_PREFIX + json.dumps(plan, separators=(",", ":")) + pilot.PLAN_SUFFIX
        comments = [{"id": 5, "user": {"id": 2}, "body": marker}, {"id": 6, "user": {"id": 1}, "body": marker}]
        with patch.object(pilot, "repository", return_value="han41858/deep-night"), \
                patch.object(pilot, "paginated", return_value=comments):
            self.assertEqual(pilot.read_plan(7, 1), (6, plan))

    def test_publishing_preflight_preserves_the_rate_limit_code(self):
        error = pilot.GitHubRateLimitError("API limit")
        with patch.object(pilot, "repository", return_value="han41858/deep-night"), \
             patch.object(pilot, "api", side_effect=error):
            with self.assertRaises(pilot.GitHubRateLimitError) as failure:
                pilot.check_publishing_token("publishing-test-token")
        self.assertEqual(failure.exception.code, "github_api_rate_limited")

    def test_different_repository_id_stops_execution(self):
        with patch.dict(os.environ, {"GITHUB_REPOSITORY_ID": "1"}):
            with self.assertRaisesRegex(pilot.PilotError, "deepNight"):
                pilot.repository()

    def test_protected_paths(self):
        for path in ("../src/foo.js", "src/../docs/foo.md", "/src/foo.js", ".github/workflows/a.yml",
                     "src/.hidden/keys.js", "package.json", "test/support/cloudSyncHistory.mjs",
                     "src/x.js\n", "src//x.js"):
            with self.subTest(path=path):
                self.assertFalse(pilot.allowed(path))
        for path in ("src/foo.js", "docs/foo.md", "test/cloudSync.test.mjs"):
            self.assertTrue(pilot.allowed(path))

    def test_new_module_and_translation_require_explicit_approval(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            existing = "src/locale/ko/messages.json"
            (root / existing).parent.mkdir(parents=True)
            (root / existing).write_text("{}")
            with patch.object(pilot, "ROOT", root), patch.object(pilot, "run", return_value=Mock(stdout=existing)):
                new = "src/component/data/backup.mjs"
                self.assertEqual(pilot.approved_paths(existing, new), ([existing], [new]))
                for forbidden in (existing, "src/manifest.json", ".github/workflows/new.yml",
                                  "test/support/setup.mjs", "src/component/../secret.mjs"):
                    with self.subTest(forbidden=forbidden), self.assertRaises(pilot.PilotError):
                        pilot.approved_paths(existing, forbidden)

    def test_file_creation_and_translation_validation(self):
        new = "src/component/data/backup.mjs"
        locale = "src/locale/en_GB/messages.json"
        creation = {"path": new, "before": "", "after": "export const version = 1;\n"}
        payload = {"status": "completed", "edits": [creation]}
        self.assertEqual(pilot.file_edits(payload, {}, [new]), {new: creation["after"]})
        with self.assertRaises(pilot.EditError):
            pilot.file_edits(payload, {})
        with self.assertRaises(pilot.EditError):
            pilot.file_edits({**payload, "edits": [creation, creation]}, {}, [new])
        translation = {"path": locale, "before": "{}", "after": "[]"}
        with self.assertRaisesRegex(pilot.EditError, "JSON object"):
            pilot.file_edits({**payload, "edits": [translation]}, {locale: "{}"})

    def test_new_candidate_file_is_visible_to_git_and_hash_validation(self):
        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            pilot.run("git", "init", "-q", cwd=root)
            original = root / "tracked.mjs"
            original.write_text("old\n")
            pilot.run("git", "add", ".", cwd=root)
            pilot.run("git", "-c", "user.name=Test", "-c", "user.email=test@example.org",
                      "commit", "-qm", "base", cwd=root)
            original.write_text("updated\n")
            created = "new.mjs"
            (root / created).write_text("new\n")
            pilot.run("git", "add", "--intent-to-add", "--", created, cwd=root)
            with patch.object(pilot, "WORK", root):
                paths = [created, original.name]
                digest = pilot.candidate_hash(paths, [created])
                with self.assertRaises(pilot.PilotError):
                    pilot.candidate_hash(paths)
                (root / created).write_text("tampered\n")
                self.assertNotEqual(pilot.candidate_hash(paths, [created]), digest)

    def test_transient_http_failure_retries_once_but_auth_failure_does_not(self):
        for code, expected_calls in ((503, 2), (401, 1)):
            fault = pilot.HTTPError("https://example.org", code, "error", {}, None)
            with patch.object(pilot, "urlopen", side_effect=fault) as fetch, patch.object(pilot.time, "sleep"):
                with self.assertRaises(pilot.ModelAPIError) as error:
                    pilot.invoke("https://example.org", {}, {}, "development")
                self.assertEqual(fetch.call_count, expected_calls)
                self.assertEqual(error.exception.retryable, code == 503)

    def test_claude_requests_json_schema_without_forced_tools(self):
        for model in ("claude-opus-5-5", "claude-opus-4-8"):
            for role, expected in [
                ("review", {"decision": "approve", "findings": []}),
                ("development", {"status": "inspect", "requests": [{"path": "src/a.js", "op": "read", "start": 1}]}),
                ("development correction", {"status": "completed", "edits": [{"path": "src/a.js", "before": "a", "after": "b"}]}),
            ]:
                response = {"stop_reason": "end_turn", "content": [
                    {"type": "thinking", "thinking": "private reasoning"},
                    {"type": "text", "text": json.dumps(expected)},
                ]}
                with self.subTest(model=model, role=role), patch.dict(os.environ, {
                    "ANTHROPIC_API_KEY": "fake-key", "ANTHROPIC_MODEL": model,
                }), patch.object(pilot, "invoke", return_value=response) as invoke:
                    self.assertEqual(pilot.ask_model("claude", role, "Instructions", {"issue": 16}, 80), expected)
                    payload = invoke.call_args.args[2]
                    self.assertEqual(payload["model"], model)
                    self.assertNotIn("tool_choice", payload)
                    self.assertNotIn("tools", payload)
                    output = payload["output_config"]["format"]
                    self.assertEqual(output["type"], "json_schema")
                    schema = output["schema"]["properties"]
                    self.assertIn("requests", schema)
                    self.assertIn("findings" if role == "review" else "edits", schema)

    def test_claude_rejects_incomplete_or_invalid_json_without_leaking_text(self):
        valid = {"type": "text", "text": '{"decision": "approve"}'}
        for stop, blocks in [
            ("max_tokens", [valid]),
            ("refusal", [valid]),
            ("tool_use", [valid]),
            ("end_turn", []),
            ("end_turn", [{"type": "text", "text": "private content"}]),
            ("end_turn", [{"type": "text", "text": "[]"}]),
            ("private content", [valid]),
        ]:
            with self.subTest(stop=stop), self.assertRaises(pilot.PilotError) as error:
                pilot.claude_result({"stop_reason": stop, "content": blocks}, "Claude review")
            self.assertIn("text blocks:", str(error.exception))
            self.assertNotIn("private content", str(error.exception))

    def test_exact_edits_preserve_large_file_and_report_failures_without_writing(self):
        path = "src/component/menuContent/headerSetting/index.js"
        text = (pilot.ROOT / path).read_bytes().decode("utf-8")
        self.assertGreater(len(text.encode("utf-8")), 24_000)
        anchor = "headerSetting.date = (parent) => {"
        edit = {"path": path, "before": anchor, "after": anchor + "\n  // Test only"}
        proposal = {"status": "completed", "edits": [edit]}
        self.assertEqual(pilot.file_edits(proposal, {path: text})[path], text.replace(anchor, edit["after"]))
        self.assertEqual((pilot.ROOT / path).read_bytes().decode("utf-8"), text)

        failures = [
            edit,
            {**edit, "before": "not found"},
            {**edit, "before": "headerSetting"},
            {**edit, "path": ".github/workflows/ai-development.yml"},
            {**edit},
        ]
        with self.assertRaisesRegex(pilot.EditError, "not found.*more than once.*not approved.*overlaps"):
            pilot.file_edits({**proposal, "edits": failures}, {path: text})
        with self.assertRaises(pilot.PilotError):
            pilot.file_edits({"status": "needs_human"}, {path: text})

    def test_incomplete_development_publishes_only_allowed_status_and_reason_codes(self):
        free_text = "See [docs](https://example.com) `const secret = 1;` user@example.com\n::warning::x"
        cases = [
            ({"status": "needs_human", "reason": "outside_approved_paths"},
             "status: needs_human; reason: outside_approved_paths (The change needs files outside"),
            ({"status": "needs_human", "reason": free_text}, "status: needs_human; reason: unrecognized"),
            ({"status": "needs_human"}, "status: needs_human; reason: unrecognized or missing reason code"),
            ({"edits": []}, "status: missing;"),
            ({"status": "done", "reason": ["unsafe_change"]}, "status: unexpected; reason: unrecognized"),
            ({"status": ["needs_human"]}, "status: unexpected;"),
            ({"status": {"value": "needs_human"}, "reason": {"code": "unsafe_change"}}, "status: unexpected;"),
        ]
        for result, expected in cases:
            with self.subTest(result=result), self.assertRaises(pilot.PilotError) as error:
                pilot.file_edits(result, {"src/a.js": "a"})
            message = str(error.exception)
            self.assertIn(expected, message)
            for leaked in ("https://", "](", "`", "secret", "@example.com", "::", "\n"):
                self.assertNotIn(leaked, message)

    def test_development_requests_a_reason_and_excludes_manual_checks_from_needs_human(self):
        schema = pilot.claude_result_schema("development")
        self.assertEqual(schema["properties"]["reason"]["enum"], sorted(pilot.NEEDS_HUMAN_REASONS))
        self.assertFalse(schema["additionalProperties"])
        self.assertNotIn("reason", pilot.claude_result_schema("review")["properties"])
        files = {"src/a.js": "a\n"}
        completed = {"status": "completed", "edits": [{"path": "src/a.js", "before": "a", "after": "b"}]}
        with patch.object(pilot, "ask_model", return_value=completed) as ask:
            pilot.explore("codex", "development", "Rules.", {}, files, 100, Mock())
        with patch.object(pilot, "ask_model", side_effect=[
            {"status": "inspect", "requests": [{"path": "src/a.js", "op": "read", "start": 1}]},
            {"status": "inspect", "requests": [{"path": "src/a.js", "op": "read", "start": 1}]},
            completed,
        ]) as ask:
            pilot.explore("codex", "development", "Rules.", {}, files, 100, Mock())
            final = ask.call_args.args[2]
            self.assertIn("Submit the final result now", final)
            self.assertNotIn("Return the final result or request human review", final)

    def test_bounded_inspection_search_and_read_are_limited_to_approved_text(self):
        path = "src/source.js"
        files = {path: "start\n" + "other\n" * 1000 + "tail\nlast\n"}
        queries = [
            {"op": "search", "path": path, "text": "tail"},
            {"op": "read", "path": path, "start": 1002, "end": 2000},
            {"op": "read", "path": ".git/config", "start": 1},
        ]
        results = pilot.inspect_sources(queries, files, 5)
        self.assertEqual(results[0]["matches"], [1002])
        self.assertEqual(results[1]["lines"], ["tail"])
        self.assertEqual(results[1]["next"], 1003)
        self.assertTrue(results[1]["limited"])
        self.assertIn("error", results[2])

    def test_inspection_reports_an_oversized_line_and_can_continue_after_it(self):
        path = "src/source.js"
        files = {path: "begin\n" + "한" * pilot.INSPECTION_BYTES + "\nend\n"}
        results = pilot.inspect_sources([
            {"op": "read", "path": path, "start": 1},
            {"op": "read", "path": path, "start": 3},
        ], files, pilot.INSPECTION_BYTES)
        self.assertEqual(results[0]["lines"], ["begin"])
        self.assertEqual(results[0]["skipped_line"], 2)
        self.assertEqual(results[0]["next"], 3)
        self.assertTrue(results[0]["limited"])
        self.assertEqual(results[1]["lines"], ["end"])

    def test_inspection_reserves_a_final_response_and_returns_evidence_for_repair(self):
        files = {"src/a.js": "let first = 1;\n"}
        inspect = {"status": "inspect", "requests": [{"path": "src/a.js", "op": "read", "start": 1}]}
        completed = {"status": "completed", "edits": []}
        with patch.object(pilot, "ask_model", side_effect=[inspect, inspect, completed]) as ask:
            check = Mock()
            result, context = pilot.explore("codex", "development", "Finish.", {}, files, 100, check)
            self.assertEqual(check.call_count, 3)
            self.assertEqual(result, completed)
            self.assertEqual(ask.call_count, 3)
            self.assertIn("Inspection is finished", ask.call_args.args[2])
            self.assertEqual(context["file_line_counts"], {"src/a.js": 1})
            self.assertEqual(context["inspection_results"][0]["lines"], ["let first = 1;"])

    def approve_context_fixture(self, context, files):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for path, contents in files.items():
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(contents, encoding="utf-8")
            with patch.object(pilot, "ROOT", root):
                return pilot.approved_context(context, list(files))

    def test_issue_context_rejects_ranges_past_the_end_of_the_approved_file(self):
        files = {"src/a.js": "first\nsecond\n"}
        for context in ("AI context: `src/a.js:3-4`", "AI context: `src/a.js:2-3`"):
            with self.subTest(context=context), self.assertRaisesRegex(pilot.PilotError, "line count"):
                self.approve_context_fixture(context, files)

    def test_issue_context_preloads_only_approved_ranges_before_the_first_call(self):
        path = "src/component/bookmark/index.css"
        small = "src/utility/small.mjs"
        files = {path: "\n".join(f"line {number}" for number in range(1, 301)), small: "export const small = 1;\n"}
        ranges = self.approve_context_fixture(f"AI context: `{path}:298-299`", files)
        initial = pilot.initial_inspection(files, ranges)
        with patch.object(pilot, "ask_model", return_value={"status": "completed"}) as ask:
            pilot.explore("codex", "development", "Rules.", {}, files, 100, Mock(),
                          initial_evidence=initial)
        evidence = ask.call_args.args[3]["inspection_results"]
        self.assertEqual(evidence[0]["lines"], ["line 298", "line 299"])
        self.assertEqual(evidence[1]["lines"], ["export const small = 1;"])
        self.assertEqual(ask.call_count, 1)

    def test_issue_context_rejects_protected_paths_and_excessive_ranges(self):
        for context in ("AI context: `.github/workflows/ci.yml:1-2`",
                        "AI context: `src/a.js:1-81`",
                        "AI context: `src/a.js:9-8`"):
            with self.subTest(context=context), self.assertRaises(pilot.PilotError):
                pilot.approved_context(context, ["src/a.js"])

    def test_initial_context_budget_counts_utf8_and_skips_large_unpinned_files(self):
        pinned = "src/a.js"
        files = {pinned: ("한" * 100 + "\n") * 80, "src/b.js": "keep\n", "src/c.js": "other\n" * 81}
        requests = self.approve_context_fixture(f"AI context: `{pinned}:1-80`", files)
        evidence = pilot.initial_inspection(files, requests)
        self.assertLessEqual(sum(len(line.encode()) + 1 for result in evidence for line in result.get("lines", [])),
                             pilot.INSPECTION_BYTES)
        self.assertTrue(evidence[0]["limited"])
        self.assertNotIn("src/c.js", [result["path"] for result in evidence])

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

    def test_review_stop_diagnostics_use_validated_codes_only(self):
        path = "src/a.js"
        finding = {"path": path, "line": 1, "blocking": True, "category": "regression",
                   "code": "behavior-change", "reason": "unpublished model text"}
        cases = [
            ("changes_requested", [finding], "review_blocked", "needs_human", "리뷰 지적 확인 필요"),
            ("needs_human", [], "review_needs_human", "needs_human", "리뷰 지적 확인 필요"),
            ("approve", [{**finding, "code": "missing-test"}], "review_invalid_result", "failed", "재실행 가능"),
            ("approve", [{**finding, "line": 2}], "review_invalid_result", "failed", "재실행 가능"),
            ("bad-decision", [], "review_invalid_result", "failed", "재실행 가능"),
        ]
        for decision, findings, code, terminal, action in cases:
            with self.subTest(decision=decision, findings=findings), self.assertRaises(pilot.ReviewError) as caught:
                pilot.validate_review_result({"decision": decision, "findings": findings}, {path: 1})
            error = caught.exception
            self.assertEqual(error.code, code)
            self.assertEqual(error.terminal, terminal)
            self.assertIn(action, error.next_action())
            with patch.object(pilot, "repository", return_value="han41858/deep-night"):
                body = pilot.agentopia_comment({"issue": "78", "request": {"developer": "codex"}},
                                             terminal, 1234, 1, diagnostics=error.diagnostic_lines())
            self.assertIn(code, body)
            self.assertNotIn("unpublished model text", body)
            if code == "review_blocked":
                self.assertIn("regression/behavior-change", body)
                self.assertIn("src/a.js:1", body)
        self.assertIn("code가 category", str(self.review_invalid_code(finding, path)))

    def review_invalid_code(self, finding, path):
        with self.assertRaises(pilot.ReviewError) as caught:
            pilot.validate_review_result({"decision": "approve", "findings": [{**finding, "code": "missing-test"}]},
                                         {path: 1})
        return caught.exception

    def test_input_limit_stops_review_without_marking_candidate_reviewed(self):
        state = {"candidate_hash": "current", "validated": "current", "edits": ["src/a.js"], "new_paths": [],
                 "request": {"developer": "codex"}}
        with patch.object(pilot, "load_state", return_value=state), patch.object(pilot, "check_request"), \
             patch.object(pilot, "attest"), patch.object(Path, "read_text", side_effect=["x" * 48_001, "old"]), \
             patch.object(pilot, "explore") as explore, self.assertRaises(pilot.ReviewError) as caught:
            pilot.review()
        self.assertEqual(caught.exception.code, "review_input_limit")
        self.assertEqual(caught.exception.terminal, "failed")
        self.assertNotIn("reviewed", state)
        explore.assert_not_called()
        with patch.object(pilot, "load_state", return_value=state), patch.object(pilot, "attest"):
            with self.assertRaisesRegex(pilot.PilotError, "needs validation and independent review"):
                pilot.publish()

    def test_only_validated_product_blockers_request_one_repair(self):
        path = "src/a.js"
        finding = {"path": path, "line": 1, "blocking": True, "category": "requirements",
                   "code": "requirement-partial", "reason": "private reviewer evidence"}
        for attempted, category, code, allowed in (
                (False, "requirements", "requirement-partial", True),
                (True, "requirements", "requirement-partial", False),
                (False, "security", "permission-change", False)):
            with self.subTest(attempted=attempted, category=category), ExitStack() as stack:
                state = {"candidate_hash": "current", "validated": "current", "edits": [path], "new_paths": [],
                         "repair_attempted": attempted, "request": {"developer": "codex"}}
                result = {"decision": "changes_requested", "findings": [{**finding, "category": category, "code": code}]}
                stack.enter_context(patch.dict(os.environ, AI_ALLOW_REVIEW_REPAIR="true"))
                for name in ("check_request", "attest", "record_agentopia", "save_state"):
                    stack.enter_context(patch.object(pilot, name))
                stack.enter_context(patch.object(pilot, "load_state", return_value=state))
                stack.enter_context(patch.object(Path, "read_text", return_value="candidate"))
                stack.enter_context(patch.object(pilot, "explore", return_value=(result, {})))
                out = stack.enter_context(patch.object(pilot, "outputs"))
                summary = stack.enter_context(patch.object(pilot, "summary"))
                if allowed:
                    pilot.review()
                    out.assert_called_once_with(repair="true")
                    self.assertEqual(state["pending_repair"]["hash"], "current")
                    self.assertNotIn(finding["reason"], str(summary.call_args_list))
                else:
                    with self.assertRaisesRegex(pilot.ReviewError, "차단 의견|차단 지적"):
                        pilot.review()
                    out.assert_not_called()
                self.assertNotIn("reviewed", state)

    def test_repair_invalidates_old_proof_and_edits_only_the_candidate(self):
        with TemporaryDirectory() as folder, ExitStack() as stack:
            root = Path(folder)
            work = root / "candidate"
            work.mkdir()
            path = "a.js"
            (root / "AGENTS.md").write_text("policy")
            (root / path).write_text("base")
            (work / path).write_text("candidate")
            state = {"candidate_hash": "old", "validated": "old", "edits": [path], "new_paths": [],
                     "request": {"developer": "codex"}, "pending_repair": {"hash": "old", "findings": [
                         {"path": path, "line": 1, "category": "requirements", "code": "requirement-partial",
                          "reason": "private reviewer evidence"},
                     ]}}
            for name in ("check_request", "attest", "record_agentopia", "save_state", "summary"):
                stack.enter_context(patch.object(pilot, name))
            stack.enter_context(patch.object(pilot, "load_state", return_value=state))
            stack.enter_context(patch.object(pilot, "ROOT", root))
            stack.enter_context(patch.object(pilot, "WORK", work))
            stack.enter_context(patch.object(pilot, "candidate_hash", return_value="new"))
            result = {"status": "completed", "edits": [{"path": path, "before": "candidate", "after": "corrected"}]}
            stack.enter_context(patch.object(pilot, "explore", return_value=(result, {})))
            pilot.repair_review()
            self.assertEqual((work / path).read_text(), "corrected")
            self.assertEqual((root / path).read_text(), "base")
            self.assertEqual(state["candidate_hash"], "new")
            self.assertTrue(state["repair_attempted"])
            self.assertNotIn("validated", state)
            self.assertNotIn("pending_repair", state)
            with self.assertRaisesRegex(pilot.PilotError, "independent review"):
                pilot.publish()
            with self.assertRaisesRegex(pilot.PilotError, "eligible"):
                pilot.repair_review()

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
        issue = {"state": "open", "labels": [{"name": pilot.DEVELOP}, {"name": pilot.STOP}]}
        with patch.object(pilot, "api", return_value=issue) as api:
            with self.assertRaisesRegex(pilot.PilotError, "stop or sequential label"):
                pilot.issue_body("1")
            api.assert_called_once()


    def test_label_selects_independent_provider_and_stop_wins(self):
        self.assertEqual(pilot.developer_for({pilot.DEVELOP}), "codex")
        self.assertEqual(pilot.developer_for({pilot.CLAUDE_DEVELOP}), "claude")
        self.assertEqual(pilot.developer_for({pilot.DEVELOP, pilot.CLAUDE_DEVELOP}), "claude")
        self.assertIsNone(pilot.developer_for({pilot.DEVELOP, pilot.STOP}))
        self.assertIsNone(pilot.developer_for({pilot.CLAUDE_DEVELOP, pilot.SEQUENTIAL}))
        with self.assertRaises(pilot.PilotError):
            pilot.issue_paths("AI paths: `src/a.js`\nAI paths: `src/b.js`")
        self.assertEqual(pilot.issue_paths("text\nAI paths: `src/a.js`"), "src/a.js")

    def test_missing_issue_paths_uses_automatic_scope(self):
        self.assertEqual(pilot.issue_paths("Remove the bookmark arrow-key handler."), "")
        self.assertEqual(pilot.approved_paths("", allow_empty=True), ([], []))
        self.assertEqual(pilot.issue_paths("AI paths are optional."), "")
        for name in ("AI paths", "AI new paths", "AI context"):
            for line in (
                f"- {name}: `src/a.js`", f"**{name}:** `src/a.js`",
                f"  {name}: `src/a.js`", f"{name.lower()}: `src/a.js`", f"{name}: src/a.js",
            ):
                with self.subTest(line=line), self.assertRaises(pilot.PilotError):
                    pilot.issue_directive(line, name)

    def test_automatic_scope_accepts_only_eligible_tracked_files(self):
        path = "src/component/bookmarkTile/index.js"
        request = {"developer": "codex", "body": "Remove bookmark arrow-key movement."}
        state = {"request": request, "context_ranges": [], "new_paths": []}
        with patch.object(pilot, "ask_model", return_value={"paths": [path]}) as ask:
            self.assertEqual(pilot.select_edit_paths(state), [path])
            catalog = ask.call_args.args[3]["eligible_paths"]
            self.assertIn(path, catalog)
            self.assertNotIn(".github/workflows/ai-development.yml", catalog)
            self.assertNotIn("src/manifest.json", catalog)
        with patch.object(pilot, "ask_model", return_value={"paths": [".github/workflows/ai-development.yml"]}):
            with self.assertRaises(pilot.ModelResultError):
                pilot.select_edit_paths(state)
        with patch.object(pilot, "ask_model", return_value={"paths": [path, path]}):
            with self.assertRaises(pilot.PilotError):
                pilot.select_edit_paths(state)

    def test_scope_search_finds_bookmark_callers_before_path_selection(self):
        path = "src/component/bookmarkTile/index.js"
        state = {"request": {"developer": "codex"}, "context_ranges": [], "new_paths": []}
        with patch.object(pilot, "check_request") as check, patch.object(
            pilot, "ask_model", side_effect=[{"search_terms": ["bookmark-drag-handle"]}, {"paths": [path]}]
        ) as ask:
            self.assertEqual(pilot.select_edit_paths(state), [path])
        check.assert_called_once_with(state)
        hits = ask.call_args.args[3]["search_results"]["bookmark-drag-handle"]
        self.assertIn(path, [hit["path"] for hit in hits])
        self.assertTrue(state["scope_ranges"])
        self.assertTrue(all(item["path"] == path for item in state["scope_ranges"]))

    def test_development_can_request_one_last_lookup_without_overriding_human_review(self):
        path = "src/example.js"
        files = {path: "first\nneeded\nlast"}
        inspect = {"status": "inspect", "requests": [{"path": path, "op": "read", "start": 1, "end": 1}]}
        pending = {"status": "in_progress", "requests": [{"path": path, "op": "read", "start": 2, "end": 2}]}
        complete = {"status": "completed", "edits": []}
        human = {"status": "needs_human", "reason": "insufficient_context"}
        for last, result, calls in [(pending, complete, 4), (human, human, 3)]:
            with self.subTest(last=last), patch.object(
                pilot, "ask_model", side_effect=[inspect, inspect, last, complete]
            ) as ask:
                submitted, context = pilot.explore("codex", "development", "", {}, files, 100, Mock())
                self.assertEqual(submitted, result)
                self.assertEqual(ask.call_count, calls)
                if calls == 4:
                    self.assertIn(["needed"], [item["lines"] for item in context["inspection_results"]])

    def test_final_development_search_returns_source_instead_of_only_a_line_number(self):
        path = "src/example.js"
        files = {path: "top\nuseful anchor\nend\n"}
        repeated = {"status": "inspect", "requests": [{"path": path, "op": "read", "start": 1, "end": 1}]}
        final_search = {"status": "inspect", "requests": [{"path": path, "op": "search", "text": "useful anchor"}]}
        complete = {"status": "completed", "edits": []}
        with patch.object(pilot, "ask_model", side_effect=[repeated, repeated, final_search, complete]) as ask:
            result, context = pilot.explore("claude", "development", "Rules.", {}, files, 100, Mock())
        self.assertEqual(result, complete)
        self.assertEqual(ask.call_count, 4)
        self.assertEqual(len(context["inspection_results"]), 2)
        self.assertEqual(context["inspection_results"][-1]["matches"], [2])
        self.assertIn("useful anchor", context["inspection_results"][-1]["lines"])

    def test_development_retries_only_invalid_json_once(self):
        files = {"src/a.js": "anchor"}
        complete = {"status": "completed", "edits": []}
        invalid = pilot.ModelResultError("Invalid JSON.", code="model_invalid_json")
        with patch.object(pilot, "ask_model", side_effect=[invalid, complete]) as ask:
            recheck = Mock()
            self.assertEqual(pilot.explore("claude", "development", "Rules.", {}, files, 100, recheck)[0], complete)
            self.assertEqual(recheck.call_count, 2)
            self.assertIn("short, unique anchors", ask.call_args.args[2])
        for error, calls in (
                (pilot.ModelResultError("Refused.", code="model_incomplete"), 1),
                (pilot.ModelResultError("Too long.", code="model_output_limit"), 1),
                (invalid, 2)):
            with self.subTest(code=error.code), patch.object(pilot, "ask_model", side_effect=error) as ask:
                with self.assertRaises(pilot.ModelResultError):
                    pilot.explore("claude", "development", "Rules.", {}, files, 100, Mock())
                self.assertEqual(ask.call_count, calls)

    def test_unique_search_context_uses_the_same_byte_budget(self):
        files = {"src/a.js": "12345\nneedle\nend"}
        queries = [{"path": "src/a.js", "op": "search", "text": "needle"},
                   {"path": ".github/workflows/ci.yml", "op": "search", "text": "needle"}]
        first, protected = pilot.inspect_sources(queries, files, 13, search_context=True)
        self.assertEqual(first["matches"], [2])
        self.assertEqual(first["lines"], ["12345", "needle"])
        self.assertTrue(first["limited"])
        self.assertIn("error", protected)

    def test_development_search_provides_bounded_excerpts_for_repeated_symbols(self):
        path = "src/a.js"
        hits = [5, 8, 45, 70, 95]
        files = {path: "\n".join("needle" if i in hits else "x" for i in range(1, 101))}
        query = {"path": path, "op": "search", "text": "needle"}
        results = pilot.inspect_sources([query], files, 100, search_context=True)
        self.assertEqual([entry["start"] for entry in results], [1, 37, 62])
        self.assertEqual(results[0]["matches"], hits)
        self.assertLessEqual(sum(len(line.encode()) + 1 for entry in results for line in entry["lines"]), 100)
        self.assertTrue(results[-1]["limited"])
        self.assertEqual(pilot.inspect_sources([query], files, 100), [
            {"path": path, "matches": hits, "more": False},
        ])

    def test_explicit_read_has_priority_over_broad_search_excerpts(self):
        source = "src/large.js"
        target = "src/target.js"
        target_lines = ["requested line"] * 20
        files = {source: ("needle " + "x" * 100 + "\n") * 600, target: "\n".join(target_lines)}
        requests = [
            {"op": "search", "path": source, "text": "needle"},
            {"op": "read", "path": target, "start": 1, "end": 20},
        ]
        results = pilot.inspect_sources(requests, files, pilot.INSPECTION_BYTES, search_context=True)
        explicit = next(result for result in results if result["path"] == target)
        self.assertEqual(explicit["lines"], target_lines)
        self.assertLessEqual(sum(len(line.encode()) + 1 for item in results for line in item["lines"]),
                             pilot.INSPECTION_BYTES)

    def test_final_targeted_lookup_can_recover_a_repeated_symbol(self):
        path = "src/a.js"
        files = {path: "needle\n" + "x\n" * 30 + "needle\n"}
        inspect = {"status": "inspect", "requests": [{"op": "read", "path": path, "start": 17, "end": 17}]}
        targeted = {"status": "in_progress", "requests": [{"op": "search", "path": path, "text": "needle"}]}
        completed = {"status": "completed", "edits": []}
        with patch.object(pilot, "ask_model", side_effect=[inspect, inspect, targeted, completed]) as ask:
            result, context = pilot.explore("codex", "development", "Rules.", {}, files, 100, Mock())
        self.assertEqual(result, completed)
        self.assertEqual(ask.call_count, 4)
        self.assertEqual(sum("needle" in item["lines"] for item in context["inspection_results"]), 2)

    def test_isolated_check_exposes_only_fixed_diagnostics(self):
        command = [sys.executable, "-c", "print('private candidate output: ERR_ASSERTION'); raise SystemExit(1)"]
        self.assertEqual(pilot.isolated_check(command), (1, "test assertion failed"))

    def test_approval_and_true_merge_gate_the_next_child(self):
        plan = {"order": [41, 42], "proofs": {}, "active": None}
        current = {"41": {"state": "open", "labels": []},
                   "42": {"state": "open", "labels": [{"name": pilot.CLAUDE_DEVELOP}]}}
        with self.assertRaisesRegex(pilot.Waiting, "#41"):
            pilot.next_in_order(plan, current, lambda *_: True)
        current["41"]["state"] = "closed"
        with self.assertRaisesRegex(pilot.PilotError, "#41"):
            pilot.next_in_order(plan, current, lambda *_: True)
        current["41"]["state"] = "open"
        plan["proofs"]["41"] = {"head": "sha", "pr": 1}
        with self.assertRaisesRegex(pilot.Waiting, "#41"):
            pilot.next_in_order(plan, current, lambda *_: False)
        self.assertEqual(pilot.next_in_order(plan, current, lambda *_: True), "42")
        current["41"]["labels"] = [{"name": pilot.STOP}]
        with self.assertRaisesRegex(pilot.Waiting, "중단"):
            pilot.next_in_order(plan, current, lambda *_: True)

    @staticmethod
    def predecessor_fixture():
        proof = {"head": "reviewed", "pr": 8}
        pr = {"base": {"ref": "main"}, "head": {"ref": "ai/issue-41", "repo": {"id": 1483678334},
              "sha": "reviewed"}, "merged": True, "state": "closed", "created_at": "2026-12-05T15:00:00Z"}
        run = {"status": "completed", "head_sha": "reviewed", "conclusion": "success",
               "head_branch": "ai/issue-41", "head_repository": {"id": 1483678334},
               "event": "pull_request", "created_at": "2026-12-05T15:01:00Z", "pull_requests": []}
        return proof, pr, run

    def test_merged_predecessor_can_advance_after_github_clears_pr_associations(self):
        proof, pr, run = self.predecessor_fixture()
        plan = {"order": [41, 42], "proofs": {"41": proof}, "active": None}
        items = {"41": {"state": "closed", "labels": []},
                 "42": {"state": "open", "labels": [{"name": pilot.DEVELOP}]}}
        with patch.object(pilot, "api", side_effect=[pr, {"workflow_runs": [run]}]):
            self.assertEqual(pilot.next_in_order(plan, items, pilot.predecessor_complete), "42")

    def test_predecessor_rejects_unrelated_pending_or_failed_runs(self):
        proof, pr, run = self.predecessor_fixture()
        changes = (
            {"head_sha": "old"},
            {"head_branch": "unrelated"},
            {"head_repository": {"id": 1}},
            {"head_repository": None},
            {"event": "push"},
            {"created_at": "2026-12-05T14:59:59Z"},
            {"pull_requests": [{"number": 9, "base": {"ref": "main"}}]},
            {"pull_requests": [{"number": 8, "base": {"ref": "dev"}}]},
            {"status": "in_progress", "conclusion": None},
            {"conclusion": "failure"},
        )
        for change in changes:
            with self.subTest(change=change), patch.object(pilot, "api",
                    side_effect=[pr, {"workflow_runs": [{**run, **change}]}]):
                with self.assertRaisesRegex(pilot.PilotError, "필수 CI"):
                    pilot.predecessor_complete(41, proof)
        with patch.object(pilot, "api", return_value={**pr, "head": {**pr["head"], "sha": "edited"}}):
            with self.assertRaisesRegex(pilot.PilotError, "HEAD"):
                pilot.predecessor_complete(41, proof)

    def test_open_predecessor_needs_explicit_pr_association_and_still_waits_to_merge(self):
        proof, pr, run = self.predecessor_fixture()
        pr.update(merged=False, state="open")
        self.assertFalse(pilot.ci_matches_predecessor(run, pr, proof))
        run["pull_requests"] = [{"number": 8, "base": {"ref": "main"}}]
        self.assertTrue(pilot.ci_matches_predecessor(run, pr, proof))
        with patch.object(pilot, "api", side_effect=[pr, {"workflow_runs": [run]}]):
            self.assertFalse(pilot.predecessor_complete(41, proof))

    def test_publishing_author_uses_the_authenticated_account(self):
        self.assertEqual(pilot.publishing_author({"id": 25, "login": "deepnight-bot"}),
                         "25+deepnight-bot@users.noreply.github.com")
        with self.assertRaisesRegex(pilot.PilotError, "publishing account"):
            pilot.publishing_author({"id": None, "login": "deepnight-bot"})

    def test_plan_rejects_nested_and_out_of_order_dependencies(self):
        items = [{"number": number, "repository_url": "https://api.github.com/repos/han41858/deep-night"}
                 for number in (41, 42)]
        with patch.object(pilot, "api", side_effect=[items, [{"number": 43}]]):
            with self.assertRaisesRegex(pilot.PilotError, "Nested"):
                pilot.sequence_topology(40)
        with patch.object(pilot, "api", side_effect=[items, []]), patch.object(pilot, "blocked_by", return_value=[42]):
            with self.assertRaisesRegex(pilot.PilotError, "predecessor"):
                pilot.sequence_topology(40)

    def test_sequence_rechecks_predecessor_plan_after_preparation(self):
        context = {"parent": 40, "comment": 99, "bot": 100,
                   "order": [41, 42], "dependencies": {"41": [], "42": [41]}}
        state = {"issue": "42", "sequence": context}
        plan = {"active": "42", "order": context["order"], "dependencies": context["dependencies"]}
        with patch.object(pilot, "sequence_parent"), patch.object(pilot, "read_plan", return_value=(99, plan)):
            with patch.object(pilot, "sequence_topology", return_value=([41, 42], context["dependencies"], {})):
                self.assertEqual(pilot.check_sequence(state), plan)
            with patch.object(pilot, "sequence_topology", return_value=([41, 42], {"41": [], "42": []}, {})):
                with self.assertRaisesRegex(pilot.PilotError, "plan changed"):
                    pilot.check_sequence(state)

    def test_child_routes_to_the_parent_concurrency_key(self):
        with patch.dict(os.environ, {"GITHUB_EVENT_NAME": "issues", "ISSUE_NUMBER": "42"}):
            with patch.object(pilot, "issue_parent", return_value=40), patch.object(pilot, "issue_metadata",
                    side_effect=[{"labels": [{"name": pilot.DEVELOP}]}, {"labels": [{"name": pilot.SEQUENTIAL}]}]):
                with patch.object(pilot, "outputs") as outputs:
                    pilot.route()
                    outputs.assert_called_once_with(run="true", issue="42", parent=40, key=40)

    def test_completion_accepts_only_review_proof_for_current_head_from_actions(self):
        pr = {"number": 91, "head": {"sha": "a" * 40}}
        marker = {"status": "waiting_ci", "issue": 90, "pullNumber": 91,
                  "head": "a" * 40, "base": "b" * 40, "issueHash": "c" * 64, "developer": "codex"}
        body = "<!-- deep-night-ai-state:" + pilot.b64encode(json.dumps(marker).encode()).decode() + " -->"
        with patch.object(pilot, "repository", return_value="owner/repo"):
            with patch.object(pilot, "paginated", return_value=[{"user": {"id": 1}, "body": body}]):
                with self.assertRaises(pilot.Waiting):
                    pilot.completion_proof(90, pr)
            with patch.object(pilot, "paginated", return_value=[{
                "user": {"id": pilot.ACTIONS_BOT_ID}, "body": body
            }]):
                recorded = marker
                self.assertEqual(pilot.completion_proof(90, pr), recorded)
                moved = {"number": 91, "head": {"sha": "d" * 40}}
                with self.assertRaises(pilot.Waiting):
                    pilot.completion_proof(90, moved)
                # The caller verifies a head that only merged dev into the reviewed commit.
                self.assertEqual(pilot.completion_proof(90, moved, True), recorded)
                with self.assertRaises(pilot.Waiting):
                    pilot.completion_proof(90, {"number": 92, "head": {"sha": "d" * 40}}, True)

    def test_completion_reads_markers_with_and_without_common(self):
        pr = {"number": 91, "head": {"sha": "a" * 40}}
        legacy = {"issue": 90, "runId": 1234, "attempt": 2, "status": "waiting_ci",
                  "developer": "codex", "reviewer": "claude", "pullNumber": 91, "head": "a" * 40,
                  "base": "b" * 40, "issueHash": "c" * 64}
        state = {"issue": "90", "sha": "b" * 40, "issue_hash": "c" * 64, "request": {"developer": "codex"}}
        with patch.object(pilot, "repository", return_value="owner/repo"):
            current = pilot.agentopia_comment(state, "waiting_ci", 1234, 2, pull_number=91, head="a" * 40)
            old = "<!-- deep-night-ai-state:" + pilot.b64encode(
                json.dumps(legacy, separators=(",", ":")).encode()).decode() + " -->"
            for name, body in (("legacy", old), ("common", current)):
                with self.subTest(marker=name), patch.object(pilot, "paginated", return_value=[{
                    "user": {"id": pilot.ACTIONS_BOT_ID}, "body": body
                }]):
                    proof = pilot.completion_proof(90, pr)
                    self.assertEqual("common" in proof, name == "common")
                    proof.pop("common", None)
                    # Only current markers carry the field that keeps them out of the legacy run count.
                    self.assertEqual(proof.pop("budgetVersion", None), 1 if name == "common" else None)
                    self.assertEqual(proof, legacy)
            # Completion reads the engine fields; a common object alone is not a proof.
            only_common = pilot.agentopia_comment(state, "reviewing", 1234, 2)
            with patch.object(pilot, "paginated", return_value=[{
                "user": {"id": pilot.ACTIONS_BOT_ID}, "body": only_common
            }]), self.assertRaises(pilot.Waiting):
                pilot.completion_proof(90, pr)

    def test_synced_head_is_accepted_only_when_it_adds_dev_to_the_reviewed_commit(self):
        reviewed, head, dev = "a" * 40, "b" * 40, "c" * 40
        files = [{"filename": "src/a.css", "status": "modified", "sha": "1" * 40}]
        original = {"parents": [{"sha": "d" * 40}], "files": files}
        merge = {"parents": [{"sha": reviewed}, {"sha": dev}]}
        ahead = {"status": "ahead", "files": []}
        same = {"status": "ahead", "files": [dict(files[0], patch="@@")]}
        with patch.object(pilot, "repository", return_value="owner/repo"):
            with patch.object(pilot, "api", side_effect=[original, merge, ahead, same]) as api:
                self.assertEqual(pilot.synced_base(reviewed, head), dev)
                self.assertIn(f"compare/{reviewed}...{head}", api.call_args_list[2].args[0])
                self.assertIn(f"compare/{dev}...{head}", api.call_args_list[3].args[0])
            rejected = (
                [original, {"parents": [{"sha": reviewed}]}],
                [original, merge, {"status": "diverged", "files": []}, same],
                [original, merge, ahead, {"status": "ahead", "files": [dict(files[0], sha="2" * 40)]}],
                [original, merge, ahead, {"status": "ahead", "files": files + [
                    {"filename": "src/b.css", "status": "added", "sha": "3" * 40}]}],
            )
            for responses in rejected:
                with self.subTest(responses=len(responses)), patch.object(pilot, "api", side_effect=responses):
                    with self.assertRaises(pilot.Waiting):
                        pilot.synced_base(reviewed, head)

    def test_completion_uses_only_the_current_development_label_from_maintainer(self):
        item = {"labels": [{"name": pilot.DEVELOP}]}
        event = {"event": "labeled", "label": {"name": pilot.DEVELOP}, "actor": {"login": "maintainer"}}
        with patch.object(pilot, "repository", return_value="owner/repo"):
            with patch.object(pilot, "paginated", return_value=[event]):
                with patch.object(pilot, "api", return_value={"permission": "maintain"}):
                    pilot.completion_approval(90, item)
                with patch.object(pilot, "api", return_value={"permission": "triage"}):
                    with self.assertRaises(pilot.Waiting):
                        pilot.completion_approval(90, item)
            item["labels"].append({"name": pilot.CLAUDE_DEVELOP})
            claude_event = dict(event, label={"name": pilot.CLAUDE_DEVELOP})
            with patch.object(pilot, "paginated", return_value=[event]):
                with self.assertRaises(pilot.Waiting):
                    pilot.completion_approval(90, item)
            with patch.object(pilot, "paginated", return_value=[event, claude_event]):
                with patch.object(pilot, "api", return_value={"permission": "admin"}):
                    pilot.completion_approval(90, item)
            item["labels"].append({"name": pilot.STOP})
            with self.assertRaises(pilot.Waiting):
                pilot.completion_approval(90, item)

    def test_change_title_preserves_the_subject_and_removes_issue_links(self):
        self.assertEqual(pilot.change_title("✨ 탭 그룹: 순서 변경"), "✨ 탭 그룹: 순서 변경")
        self.assertEqual(
            pilot.change_title("미리보기  갱신 refs #107 https://github.com/owner/repo/issues/108"),
            "🔧 변경: 미리보기 갱신 refs ＃107",
        )

    def test_manual_merge_label_preserves_development_and_holds_auto_merge(self):
        item = {"labels": [{"name": pilot.DEVELOP}, {"name": pilot.MANUAL_MERGE}]}
        self.assertEqual(pilot.developer_for(pilot.labels_for(item)), "codex")
        with self.assertRaisesRegex(pilot.Waiting, "수동 머지"):
            pilot.require_auto_merge(item)
        pilot.require_auto_merge({"labels": [{"name": pilot.DEVELOP}]})

    def test_preview_label_holds_the_merge_until_a_maintainer_removes_it(self):
        added = {"event": "labeled", "label": {"name": pilot.PREVIEW}, "actor": {"login": "maintainer"},
                 "created_at": "2026-12-08T01:00:00Z"}
        removed = dict(added, event="unlabeled", created_at="2026-12-08T03:00:00Z")
        other = {"event": "unlabeled", "label": {"name": "bug"}, "actor": {"login": "visitor"}}
        with patch.object(pilot, "repository", return_value="owner/repo"):
            with patch.object(pilot, "paginated") as events, patch.object(pilot, "api") as api:
                with self.assertRaisesRegex(pilot.Waiting, "프리뷰 확인"):
                    pilot.completion_preview(90, {"labels": [{"name": pilot.DEVELOP}, {"name": pilot.PREVIEW}]})
                events.assert_not_called()
                api.assert_not_called()
                # A maintainer's manual confirmation proceeds with the label still attached.
                pilot.completion_preview(90, {"labels": [{"name": pilot.PREVIEW}]}, True)
                events.assert_not_called()
            item = {"labels": [{"name": pilot.DEVELOP}]}
            with patch.object(pilot, "paginated", return_value=[other]), patch.object(pilot, "api") as api:
                pilot.completion_preview(90, item)
                api.assert_not_called()
            with patch.object(pilot, "paginated", return_value=[added, removed, other]):
                with patch.object(pilot, "api", return_value={"permission": "admin"}) as api:
                    pilot.completion_preview(90, item, False, "2026-12-08T02:00:00Z")
                    # A removal made before this PR existed does not confirm it.
                    for published in ("2026-12-08T03:00:00Z", "2026-12-08T04:00:00Z"):
                        with self.assertRaisesRegex(pilot.Waiting, "생성 전"):
                            pilot.completion_preview(90, item, False, published)
                    api.assert_called_once()
                with patch.object(pilot, "api", return_value={"permission": "triage"}):
                    with self.assertRaisesRegex(pilot.Waiting, "프리뷰 라벨"):
                        pilot.completion_preview(90, item, False, "2026-12-08T02:00:00Z")

    def test_preview_label_removal_selects_the_open_pilot_pr_of_that_issue(self):
        payload = {"action": "unlabeled", "label": {"name": pilot.PREVIEW}, "issue": {"number": 90}}
        opened, closed = {"number": 91, "state": "open"}, {"number": 80, "state": "closed"}
        with patch.object(pilot, "repository", return_value="owner/repo"):
            with patch.object(pilot, "remote_prs", return_value=[closed, opened]) as prs:
                self.assertEqual(pilot.completion_candidate("issues", payload), (91, None))
                prs.assert_called_once_with("ai/issue-90")
            with patch.object(pilot, "remote_prs", return_value=[closed]):
                self.assertIsNone(pilot.completion_candidate("issues", payload))
            with patch.object(pilot, "remote_prs") as prs:
                self.assertIsNone(pilot.completion_candidate("issues", dict(payload, action="labeled")))
                self.assertIsNone(pilot.completion_candidate("issues", dict(payload, label={"name": pilot.STOP})))
                prs.assert_not_called()

    def test_only_a_manual_run_with_the_confirmation_input_overrides_the_preview_hold(self):
        for event, value, attempt, expected in (
                ("workflow_dispatch", "true", "1", True), ("workflow_dispatch", "true", "2", False),
                ("workflow_dispatch", "false", "1", False), ("workflow_dispatch", "", "1", False),
                ("workflow_run", "true", "1", False), ("issues", "true", "1", False)):
            with self.subTest(event=event, value=value, attempt=attempt), \
                    TemporaryDirectory() as directory, ExitStack() as stack:
                path = Path(directory) / "event.json"
                path.write_text("{}", encoding="utf-8")
                stack.enter_context(patch.dict(os.environ, {
                    "GITHUB_REF": "refs/heads/dev", "GITHUB_EVENT_NAME": event,
                    "GITHUB_EVENT_PATH": str(path), "PREVIEW_CONFIRMED": value,
                    "GITHUB_RUN_ATTEMPT": attempt}))
                stack.enter_context(patch.object(pilot, "BASE", "dev"))
                stack.enter_context(patch.object(pilot, "repository", return_value="owner/repo"))
                stack.enter_context(patch.object(pilot, "check_publishing_token"))
                stack.enter_context(patch.object(pilot, "completion_candidate", return_value=(91, None)))
                stack.enter_context(patch.object(pilot, "api", return_value={
                    "number": 91, "state": "open", "draft": False, "merged": False, "base": {"ref": "dev"},
                    "created_at": "2026-12-08T01:00:00Z",
                    "head": {"sha": "b" * 40, "ref": "ai/issue-90", "repo": {"id": int(pilot.REPOSITORY_ID)}}}))
                stack.enter_context(patch.object(pilot, "issue_metadata", return_value={"state": "open", "labels": []}))
                stack.enter_context(patch.object(pilot, "completion_approval"))
                stack.enter_context(patch.object(pilot, "completion_proof", return_value={
                    "head": "b" * 40, "base": "a" * 40, "issueHash": pilot.fingerprint({}), "developer": "codex"}))
                stack.enter_context(patch.object(pilot, "issue_body", return_value={}))
                stack.enter_context(patch.object(pilot, "ci_matches_predecessor", return_value=True))
                stack.enter_context(patch.object(pilot, "result_summary"))
                # Stop at the hold so the test observes only the flag handed to it.
                preview = stack.enter_context(patch.object(pilot, "completion_preview", side_effect=pilot.Waiting("hold")))
                stack.enter_context(patch.object(pilot, "run"))
                pilot.api.return_value = dict(pilot.api.return_value, workflow_runs=[{
                    "status": "completed", "conclusion": "success",
                    "pull_requests": [{"number": number, "base": {"sha": "a" * 40}} for number in (91, 92)]}])
                # Another open pilot PR is checked in the same run and must never inherit the confirmation.
                stack.enter_context(patch.object(pilot, "completion_targets", return_value=[92]))
                notice = stack.enter_context(patch.object(pilot, "completion_notice"))
                pilot.complete_issues()
                self.assertEqual([call.args[0] for call in notice.call_args_list], ["notice", "notice"])
                self.assertEqual([call.args[2] for call in preview.call_args_list], [expected, False])
                self.assertEqual(preview.call_args_list[0].args[3], "2026-12-08T01:00:00Z")

    def completion_sweep(self, stack, *, event="workflow_run", candidate=(91, "b" * 40), targets=(), env=None):
        path = Path(stack.enter_context(TemporaryDirectory())) / "event.json"
        path.write_text("{}", encoding="utf-8")
        stack.enter_context(patch.dict(os.environ, {
            "GITHUB_REF": "refs/heads/dev", "GITHUB_EVENT_NAME": event, "GITHUB_EVENT_PATH": str(path),
            "PREVIEW_CONFIRMED": "", "GITHUB_RUN_ATTEMPT": "1", **(env or {})}))
        stack.enter_context(patch.object(pilot, "BASE", "dev"))
        stack.enter_context(patch.object(pilot, "repository", return_value="owner/repo"))
        stack.enter_context(patch.object(pilot, "check_publishing_token"))
        stack.enter_context(patch.object(pilot, "completion_candidate", return_value=candidate))
        listing = stack.enter_context(patch.object(pilot, "completion_targets", return_value=list(targets)))
        summary = stack.enter_context(patch.object(pilot, "result_summary"))
        notice = stack.enter_context(patch.object(pilot, "completion_notice"))
        return listing, summary, notice

    def test_completion_lists_only_open_same_repository_pilot_prs_on_the_base(self):
        def pull(number, ref, *, base="dev", repo=int(pilot.REPOSITORY_ID), draft=False):
            return {"number": number, "draft": draft, "base": {"ref": base},
                    "head": {"ref": ref, "repo": {"id": repo} if repo else None}}
        pulls = [pull(95, "ai/issue-94"), pull(91, "ai/issue-90"), pull(93, "ai/issue-92"),
                 pull(96, "feature/issue-1"), pull(97, "ai/issue-96x"), pull(98, "ai/issue-97", base="main"),
                 pull(99, "ai/issue-98", repo=1), pull(100, "ai/issue-99", repo=None),
                 pull(101, "ai/issue-100", draft=True)]
        with patch.object(pilot, "repository", return_value="owner/repo"), patch.object(pilot, "BASE", "dev"), \
                patch.object(pilot, "paginated", return_value=pulls) as listed:
            self.assertEqual(pilot.completion_targets(), [91, 93, 95])
            self.assertEqual(pilot.completion_targets(93), [91, 95])
            listed.assert_called_with("repos/owner/repo/pulls?state=open&base=dev&per_page=100")

    def test_one_run_completes_every_pilot_pr_whose_ci_finished_back_to_back(self):
        head = "b" * 40
        # The run for PR 93 was replaced in the pending slot, so only the event of PR 91 arrives.
        with ExitStack() as stack:
            listing, _, notice = self.completion_sweep(stack, candidate=(91, head), targets=[93, 95])
            complete = stack.enter_context(patch.object(pilot, "complete_issue"))
            pilot.complete_issues()
            # The event's PR goes first with its head; the rest follow one at a time from the repository state.
            self.assertEqual([call.args for call in complete.call_args_list], [(91, head, False), (93,), (95,)])
            listing.assert_called_once_with(91)
            notice.assert_not_called()
        # An event that names no PR still checks every open pilot PR.
        with ExitStack() as stack:
            listing, _, _ = self.completion_sweep(stack, event="issues", candidate=None, targets=[91, 93])
            complete = stack.enter_context(patch.object(pilot, "complete_issue"))
            pilot.complete_issues()
            self.assertEqual([call.args for call in complete.call_args_list], [(91,), (93,)])
            listing.assert_called_once_with(None)

    def test_a_held_or_failed_pr_does_not_block_the_others_and_failures_still_fail_the_run(self):
        outcomes = {91: pilot.Waiting("프리뷰 확인을 기다립니다."), 93: pilot.PilotError("GitHub가 머지 요청을 거부했습니다."),
                    95: subprocess.CalledProcessError(1, ["gh", "api"], stderr="secret-output")}

        def process(number, *_):
            if number in outcomes:
                raise outcomes[number]

        with ExitStack() as stack:
            _, summary, notice = self.completion_sweep(stack, candidate=(91, "b" * 40), targets=[93, 95, 97])
            complete = stack.enter_context(patch.object(pilot, "complete_issue", side_effect=process))
            with self.assertRaisesRegex(pilot.PilotError, "완료 처리 실패: PR #93, PR #95") as failure:
                pilot.complete_issues()
            self.assertNotIsInstance(failure.exception, pilot.Waiting)
            self.assertEqual([call.args[0] for call in complete.call_args_list], [91, 93, 95, 97])
            self.assertEqual([call.args for call in notice.call_args_list], [
                ("notice", "자동 완료 대기", "PR #91: 프리뷰 확인을 기다립니다."),
                ("error", "자동 완료 실패", "PR #93: GitHub가 머지 요청을 거부했습니다."),
                ("error", "자동 완료 실패", "PR #95: command_or_config")])
            self.assertEqual([(call.args[0], call.kwargs["pull_number"]) for call in summary.call_args_list],
                             [("대기", 91), ("실패", 93), ("실패", 95)])
        # Holds alone leave the run green, as before.
        with ExitStack() as stack:
            self.completion_sweep(stack, candidate=(91, "b" * 40), targets=[93])
            stack.enter_context(patch.object(pilot, "complete_issue", side_effect=pilot.Waiting("대기")))
            pilot.complete_issues()

    def test_a_rate_limited_pr_ends_the_run_before_any_further_read(self):
        limited = pilot.GitHubRateLimitError("API limit")
        # The event's PR hits the limit: neither the listing nor another PR is read with the same token.
        with ExitStack() as stack:
            listing, summary, notice = self.completion_sweep(stack, candidate=(91, "b" * 40), targets=[93, 95])
            complete = stack.enter_context(patch.object(pilot, "complete_issue", side_effect=limited))
            with self.assertRaises(pilot.GitHubRateLimitError) as failure:
                pilot.complete_issues()
            self.assertIs(failure.exception, limited)
            complete.assert_called_once_with(91, "b" * 40, False)
            listing.assert_not_called()
            summary.assert_not_called()
            notice.assert_called_once_with("error", "자동 완료 실패", "PR #91: API limit")
        # A listed PR hits the limit: the PRs after it are not started.
        with ExitStack() as stack:
            self.completion_sweep(stack, candidate=None, targets=[91, 93, 95])
            complete = stack.enter_context(patch.object(pilot, "complete_issue", side_effect=[None, limited]))
            with self.assertRaises(pilot.GitHubRateLimitError):
                pilot.complete_issues()
            self.assertEqual([call.args for call in complete.call_args_list], [(91,), (93,)])

    def test_event_confirmation_and_head_apply_only_to_the_pr_the_event_names(self):
        env = {"PREVIEW_CONFIRMED": "true"}
        with ExitStack() as stack:
            self.completion_sweep(stack, event="workflow_dispatch", candidate=(91, None), targets=[93, 95], env=env)
            complete = stack.enter_context(patch.object(pilot, "complete_issue"))
            pilot.complete_issues()
            self.assertEqual([call.args for call in complete.call_args_list], [(91, None, True), (93,), (95,)])
        # A rejected manual run touches no PR at all.
        with ExitStack() as stack:
            listing, _, _ = self.completion_sweep(stack, event="workflow_dispatch", env=env)
            pilot.completion_candidate.side_effect = pilot.PilotError("관리자 또는 유지보수자가 실행해야 합니다.")
            complete = stack.enter_context(patch.object(pilot, "complete_issue"))
            with self.assertRaises(pilot.PilotError):
                pilot.complete_issues()
            complete.assert_not_called()
            listing.assert_not_called()

    def test_completion_stops_starting_prs_at_the_time_budget_and_reports_the_rest(self):
        with ExitStack() as stack:
            self.completion_sweep(stack, candidate=None, targets=[91, 93, 95])
            stack.enter_context(patch.object(pilot.time, "monotonic", side_effect=[0, 1, pilot.COMPLETION_BUDGET]))
            complete = stack.enter_context(patch.object(pilot, "complete_issue"))
            with self.assertRaisesRegex(pilot.PilotError, "확인하지 못함: PR #93, PR #95"):
                pilot.complete_issues()
            complete.assert_called_once_with(91)

    def completion_run(self, stack, *, pr, proof, request, api, current, synced=None):
        path = Path(stack.enter_context(TemporaryDirectory())) / "event.json"
        path.write_text("{}", encoding="utf-8")
        stack.enter_context(patch.dict(os.environ, {
            "GITHUB_REF": "refs/heads/dev", "GITHUB_EVENT_NAME": "workflow_run", "GITHUB_EVENT_PATH": str(path)}))
        stack.enter_context(patch.object(pilot, "BASE", "dev"))
        stack.enter_context(patch.object(pilot, "repository", return_value="owner/repo"))
        stack.enter_context(patch.object(pilot, "check_publishing_token"))
        stack.enter_context(patch.object(pilot, "completion_candidate", return_value=(91, pr["head"]["sha"])))
        stack.enter_context(patch.object(pilot, "completion_proof", return_value=proof))
        stack.enter_context(patch.object(pilot, "reserve_budget"))
        stack.enter_context(patch.object(pilot, "completion_approval"))
        stack.enter_context(patch.object(pilot, "completion_preview"))
        stack.enter_context(patch.object(pilot, "completion_sequence"))
        stack.enter_context(patch.object(pilot, "paginated", return_value=[]))
        stack.enter_context(patch.object(pilot, "issue_body", return_value=request))
        stack.enter_context(patch.object(pilot, "base_enforced", return_value=True))
        stack.enter_context(patch.object(pilot, "result_summary"))
        stack.enter_context(patch.object(pilot, "current_base", side_effect=current))
        stack.enter_context(patch.object(pilot, "api", side_effect=api))
        if synced:
            stack.enter_context(patch.object(pilot, "synced_base", return_value=synced))
        return stack.enter_context(patch.object(pilot, "run"))

    def test_head_that_merged_dev_waits_for_its_own_review_record(self):
        base, reviewed, dev, head, newer = "a" * 40, "b" * 40, "d" * 40, "e" * 40, "f" * 40
        opened = {"number": 91, "state": "open", "draft": False, "merged": False, "mergeable_state": "clean",
                  "created_at": "2026-12-08T01:00:00Z", "base": {"ref": "dev"},
                  "head": {"sha": head, "ref": "ai/issue-90", "repo": {"id": int(pilot.REPOSITORY_ID)}}}
        request = {"title": "🎨 북마크: 아이콘 정렬 개선", "body": "", "developer": "codex"}
        proof = {"head": reviewed, "base": base, "issueHash": pilot.fingerprint(request), "developer": "codex"}
        merge = {"parents": [{"sha": reviewed}, {"sha": dev}]}
        single = {"parents": [{"sha": base}]}
        cases = (
            # dev is unchanged since the sync: nothing to do until the new head is reviewed.
            ([dev], [opened], "독립 리뷰 기록", 0),
            # dev moved again: bring it in once more, still without merging.
            ([newer], [opened, merge, single], "반영 요청을 접수했습니다", 1),
            # The branch already took dev twice.
            ([newer], [opened, merge, merge], "상한", 0),
        )
        for current, responses, error, calls in cases:
            with self.subTest(error=error), ExitStack() as stack:
                stack.enter_context(patch.object(pilot, "issue_metadata", return_value={"state": "open", "labels": []}))
                commands = self.completion_run(stack, pr=opened, proof=proof, request=request,
                                               current=current, synced=dev, api=responses)
                commands.return_value.returncode = 0
                with self.assertRaisesRegex(pilot.Waiting, error):
                    pilot.complete_issue(91, head)
                pilot.synced_base.assert_called_once_with(reviewed, head)
                self.assertEqual(commands.call_count, calls)
                self.assertFalse(any("merge" in str(call.args) and "/merge" in call.args[4]
                                     for call in commands.call_args_list))

    def test_held_pr_is_not_synced_with_dev(self):
        base, reviewed, dev, head, newer = "a" * 40, "b" * 40, "d" * 40, "e" * 40, "f" * 40
        repo_id = int(pilot.REPOSITORY_ID)

        def opened(sha):
            return {"number": 91, "state": "open", "draft": False, "merged": False, "mergeable_state": "clean",
                    "created_at": "2026-12-08T01:00:00Z", "base": {"ref": "dev"},
                    "head": {"sha": sha, "ref": "ai/issue-90", "repo": {"id": repo_id}}}

        request = {"title": "🎨 북마크: 아이콘 정렬 개선", "body": "", "developer": "codex"}
        changes = [{"user": {"id": 1}, "state": "CHANGES_REQUESTED"}]
        ci = {"head_sha": reviewed, "head_branch": "ai/issue-90", "head_repository": {"id": repo_id},
              "event": "pull_request", "created_at": "2026-12-08T02:00:00Z", "status": "completed",
              "conclusion": "success", "pull_requests": [{"number": 91, "base": {"ref": "dev", "sha": base}}]}
        single = {"parents": [{"sha": base}], "files": []}
        cases = (
            # Reviewed head, dev moved by another PR: a change request keeps the branch untouched.
            ("변경 요청", reviewed, reviewed, [opened(reviewed), {"workflow_runs": [ci]}, single], changes, None),
            # Head that already merged dev once, dev moved again: both holds are checked before the second sync.
            ("변경 요청", head, reviewed, [opened(head)], changes, None),
            ("프리뷰", head, reviewed, [opened(head)], [], pilot.Waiting("프리뷰 확인을 기다립니다.")),
        )
        for error, current_head, proof_head, responses, reviews, preview in cases:
            with self.subTest(error=error, head=current_head), ExitStack() as stack:
                stack.enter_context(patch.object(pilot, "issue_metadata", return_value={"state": "open", "labels": []}))
                proof = {"head": proof_head, "base": base, "issueHash": pilot.fingerprint(request), "developer": "codex"}
                commands = self.completion_run(stack, pr=opened(current_head), proof=proof, request=request,
                                               current=[newer], synced=dev, api=responses)
                stack.enter_context(patch.object(pilot, "paginated", return_value=reviews))
                if preview and current_head == head:
                    pilot.completion_preview.side_effect = preview
                with self.assertRaisesRegex(pilot.Waiting, error):
                    pilot.complete_issue(91)
                commands.assert_not_called()

    def test_open_pr_of_a_closed_issue_waits_instead_of_failing(self):
        pr = {"number": 91, "state": "open", "draft": False, "merged": False, "base": {"ref": "dev"},
              "head": {"sha": "a" * 40, "ref": "ai/issue-90", "repo": {"id": int(pilot.REPOSITORY_ID)}}}
        with patch.object(pilot, "repository", return_value="owner/repo"), patch.object(pilot, "BASE", "dev"), \
                patch.object(pilot, "api", return_value=pr), patch.object(pilot, "run") as commands, \
                patch.object(pilot, "issue_metadata", return_value={"state": "closed", "state_reason": "not_planned"}):
            with self.assertRaisesRegex(pilot.Waiting, "이슈가 닫혀"):
                pilot.complete_issue(91)
            commands.assert_not_called()

    def test_sweep_reports_an_unexpected_response_shape_and_continues(self):
        with ExitStack() as stack:
            self.completion_sweep(stack, candidate=(91, "b" * 40), targets=[93])
            stack.enter_context(patch.object(pilot, "complete_issue", side_effect=[IndexError("parents"), None]))
            with self.assertRaisesRegex(pilot.PilotError, "PR #91"):
                pilot.complete_issues()
            self.assertEqual(pilot.complete_issue.call_count, 2)

    def test_refused_merge_syncs_the_branch_when_dev_moved_during_the_request(self):
        base, head, newer = "a" * 40, "b" * 40, "c" * 40
        repo_id = int(pilot.REPOSITORY_ID)
        opened = {"number": 91, "state": "open", "draft": False, "merged": False, "mergeable_state": "clean",
                  "created_at": "2026-12-08T01:00:00Z", "base": {"ref": "dev"},
                  "head": {"sha": head, "ref": "ai/issue-90", "repo": {"id": repo_id}}}
        request = {"title": "🎨 북마크: 아이콘 정렬 개선", "body": "", "developer": "codex"}
        proof = {"head": head, "base": base, "issueHash": pilot.fingerprint(request), "developer": "codex"}
        ci = {"head_sha": head, "head_branch": "ai/issue-90", "head_repository": {"id": repo_id},
              "event": "pull_request", "created_at": "2026-12-08T02:00:00Z", "status": "completed",
              "conclusion": "success", "pull_requests": [{"number": 91, "base": {"ref": "dev", "sha": base}}]}
        commit = {"parents": [{"sha": base}], "files": []}
        for moved, error in ((True, "반영 요청을 접수했습니다"), (False, "거부")):
            with self.subTest(moved=moved), ExitStack() as stack:
                stack.enter_context(patch.object(pilot, "issue_metadata", return_value={"state": "open", "labels": []}))
                commands = self.completion_run(
                    stack, pr=opened, proof=proof, request=request,
                    current=[base, base, newer if moved else base],
                    api=[opened, {"workflow_runs": [ci]}, commit, opened, commit])
                refused, synced = MagicMock(returncode=1), MagicMock(returncode=0)
                commands.side_effect = [refused, synced]
                with self.assertRaisesRegex(pilot.PilotError, error):
                    pilot.complete_issue(91, head)
                paths = [call.args[4] for call in commands.call_args_list]
                self.assertEqual(paths, ["repos/owner/repo/pulls/91/merge"] + (
                    ["repos/owner/repo/pulls/91/update-branch"] if moved else []))

        merged = {**opened, "state": "closed", "merged": True, "merge_commit_sha": newer}
        for result, merge_parent, error in (
            (merged, base, None),
            (merged, newer, "머지 커밋의 기준"),
            ({**opened, "head": {**opened["head"], "sha": newer}}, base, "HEAD가 변경"),
        ):
            with self.subTest(result=result, merge_parent=merge_parent), ExitStack() as stack:
                stack.enter_context(patch.object(pilot, "issue_metadata", side_effect=[
                    {"state": "open", "labels": []},
                    {"state": "open", "labels": []},
                    {"state": "open", "labels": []},
                    {"state": "closed", "state_reason": "completed"},
                ]))
                commands = self.completion_run(
                    stack, pr=opened, proof=proof, request=request, current=[base, base],
                    api=[opened, {"workflow_runs": [ci]}, commit, result, {"parents": [{"sha": merge_parent}]}])
                commands.side_effect = [MagicMock(returncode=1), MagicMock(returncode=1)]
                if error:
                    with self.assertRaisesRegex(pilot.Waiting, error):
                        pilot.complete_issue(91, head)
                else:
                    pilot.complete_issue(91, head)
                paths = [call.args[4] for call in commands.call_args_list]
                self.assertEqual(paths, ["repos/owner/repo/pulls/91/merge"]
                                 + ([] if error else ["repos/owner/repo/issues/90"]))

    def test_durable_budget_counts_failed_attempts_across_runs_and_heads(self):
        records = []
        head = "a" * 40

        def write(*args, **kwargs):
            marker = next(arg for arg in args if arg.startswith("body=")).splitlines()[-1]
            fields = marker.removeprefix(pilot.BUDGET_PREFIX).removesuffix(" -->").split()
            records.append((fields[0], *map(int, fields[1:5]), fields[5], int(fields[6])))
            return MagicMock(returncode=1)  # Lost response, but the record exists remotely.

        env = {"AI_BUDGET_TOKEN": "mock", "GITHUB_RUN_ID": "10", "GITHUB_RUN_ATTEMPT": "1",
               "GITHUB_EVENT_NAME": "workflow_run", "COMPLETION_PR": ""}
        with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "budget_history", side_effect=lambda issue: (list(records), set())), \
                patch.object(pilot, "run", side_effect=write) as command, patch.object(pilot, "summary"):
            pilot.reserve_budget("base_sync", 90, 91, head, 2)
            with self.assertRaisesRegex(pilot.Waiting, "이미"):
                pilot.reserve_budget("base_sync", 90, 91, head, 2)
            os.environ["GITHUB_RUN_ID"] = "11"
            with self.assertRaisesRegex(pilot.Waiting, "수동"):
                pilot.reserve_budget("base_sync", 90, 91, head, 2)
            os.environ.update(GITHUB_EVENT_NAME="workflow_dispatch", COMPLETION_PR="92")
            with self.assertRaisesRegex(pilot.Waiting, "수동"):
                pilot.reserve_budget("base_sync", 90, 91, head, 2)
            os.environ["COMPLETION_PR"] = "91"
            pilot.reserve_budget("base_sync", 90, 91, head, 2)
            os.environ["GITHUB_RUN_ID"] = "12"
            with self.assertRaisesRegex(pilot.Waiting, "누적 상한"):
                pilot.reserve_budget("base_sync", 90, 91, "b" * 40, 2)
            self.assertEqual(command.call_count, 2)

    def test_development_budget_counts_legacy_and_allows_only_explicit_extra_attempt(self):
        records = []
        legacy = {(7, 1), (8, 1)}
        head = "a" * 40

        def write(*args, **kwargs):
            fields = next(arg for arg in args if arg.startswith("body=")).splitlines()[-1]
            fields = fields.removeprefix(pilot.BUDGET_PREFIX).removesuffix(" -->").split()
            records.append((fields[0], *map(int, fields[1:5]), fields[5], int(fields[6])))
            return MagicMock(returncode=0)

        env = {"AI_BUDGET_TOKEN": "mock", "GITHUB_RUN_ID": "10", "GITHUB_RUN_ATTEMPT": "1",
               "GITHUB_EVENT_NAME": "workflow_dispatch", "REQUESTED_ISSUE": "90",
               "APPROVE_EXTRA_ATTEMPT": "false"}
        with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "budget_history", side_effect=lambda issue: (list(records), legacy)), \
                patch.object(pilot, "run", side_effect=write) as command, patch.object(pilot, "summary"):
            pilot.reserve_budget("development", 90, 0, head, 3)
            legacy.add((10, 1))  # Status of a reserved run must not be counted again.
            os.environ["GITHUB_RUN_ID"] = "11"
            with self.assertRaisesRegex(pilot.Waiting, "누적 상한"):
                pilot.reserve_budget("development", 90, 0, head, 3)
            os.environ.update(APPROVE_EXTRA_ATTEMPT="true", REQUESTED_ISSUE="91")
            with self.assertRaisesRegex(pilot.Waiting, "누적 상한"):
                pilot.reserve_budget("development", 90, 0, head, 3)
            os.environ.update(REQUESTED_ISSUE="90", GITHUB_RUN_ATTEMPT="2")
            with self.assertRaisesRegex(pilot.Waiting, "누적 상한"):
                pilot.reserve_budget("development", 90, 0, head, 3)
            os.environ["GITHUB_RUN_ATTEMPT"] = "1"
            pilot.reserve_budget("development", 90, 0, head, 3)
            self.assertEqual(command.call_count, 2)

    def test_development_reserves_before_model_and_not_for_missing_settings(self):
        state = {"issue": "90", "sha": "a" * 40, "branch": "ai/issue-90",
                 "request": {"developer": "codex"}}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "", "OPENAI_MODEL": ""}), \
                patch.object(pilot, "reserve_budget") as reserve:
            with self.assertRaises(pilot.ProviderConfigError):
                pilot.reserve_development(state)
            reserve.assert_not_called()
        with patch.dict(os.environ, {"OPENAI_API_KEY": "mock", "OPENAI_MODEL": "mock"}), \
                patch.object(pilot, "load_state", return_value=state), \
                patch.object(pilot, "check_request"), patch.object(pilot, "remote_branch", return_value=""), \
                patch.object(pilot, "remote_prs", return_value=[]), \
                patch.object(pilot, "reserve_budget", side_effect=pilot.Waiting("limit")) as reserve, \
                patch.object(pilot, "record_agentopia") as record:
            with self.assertRaisesRegex(pilot.Waiting, "limit"):
                pilot.develop()
            reserve.assert_called_once_with("development", 90, 0, state["sha"], 3)
            record.assert_not_called()

    def test_durable_budget_does_not_execute_without_confirmed_bot_record(self):
        env = {"AI_BUDGET_TOKEN": "mock", "GITHUB_RUN_ID": "10", "GITHUB_RUN_ATTEMPT": "1",
               "GITHUB_EVENT_NAME": "workflow_dispatch"}
        with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "budget_history", return_value=([], set())), \
                patch.object(pilot, "run", return_value=MagicMock(returncode=1)) as command:
            with self.assertRaisesRegex(pilot.PilotError, "기록을 확인하지 못했습니다"):
                pilot.reserve_budget("development", 90, 0, "a" * 40, 2)
            command.assert_called_once()

    def test_budget_history_ignores_user_markers_and_counts_legacy_bot_runs(self):
        marker = f"{pilot.BUDGET_PREFIX}development 90 0 10 1 {'a' * 40} 0 -->"
        legacy = pilot.b64encode(json.dumps({"issue": 90, "runId": 9, "attempt": 1}).encode()).decode()
        comments = [{"user": {"id": 1}, "body": marker},
                    {"user": {"id": pilot.ACTIONS_BOT_ID}, "body": marker},
                    {"user": {"id": pilot.ACTIONS_BOT_ID}, "body": f"<!-- deep-night-ai-state:{legacy} -->"}]
        with patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "paginated", return_value=comments):
            records, legacy_runs = pilot.budget_history(90)
        self.assertEqual(records, [("development", 90, 0, 10, 1, "a" * 40, 0)])
        self.assertEqual(legacy_runs, {(9, 1)})

    def test_blocked_runs_do_not_consume_development_budget(self):
        head = "a" * 40
        state = {"issue": "90", "sha": head, "request": {"developer": "codex"}}
        bot = {"id": pilot.ACTIONS_BOT_ID}
        comments = [{"user": bot, "body":
                     f"{pilot.BUDGET_PREFIX}development 90 0 10 1 {head} 0 -->"}]
        env = {"AI_BUDGET_TOKEN": "mock", "GITHUB_RUN_ID": "13", "GITHUB_RUN_ATTEMPT": "1",
               "GITHUB_EVENT_NAME": "workflow_dispatch", "REQUESTED_ISSUE": "90",
               "APPROVE_EXTRA_ATTEMPT": "false"}

        def write(*args, **kwargs):
            body = next(arg.removeprefix("body=") for arg in args if arg.startswith("body="))
            comments.append({"user": bot, "body": body})
            return MagicMock(returncode=0)

        with patch.dict(os.environ, env), patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "paginated", side_effect=lambda path: list(comments)), \
                patch.object(pilot, "run", side_effect=write) as command, patch.object(pilot, "summary"):
            # Real status serialization is used for a reserved failure and two blocked
            # executions (no reservation), as produced by record_agentopia_failure.
            for run_id in (10, 11, 12):
                comments.append({"user": bot, "body":
                                 pilot.agentopia_comment(state, "failed", run_id, 1)})
            records, legacy = pilot.budget_history(90)
            self.assertEqual(len(records), 1)
            self.assertEqual(legacy, set())
            pilot.reserve_budget("development", 90, 0, head, 3)
            self.assertIn("2/3", command.call_args.args[-1])
            os.environ["GITHUB_RUN_ID"] = "14"
            pilot.reserve_budget("development", 90, 0, head, 3)
            self.assertIn("3/3", command.call_args.args[-1])
            os.environ["GITHUB_RUN_ID"] = "15"
            with self.assertRaisesRegex(pilot.Waiting, "누적 상한"):
                pilot.reserve_budget("development", 90, 0, head, 3)
            self.assertEqual(command.call_count, 2)

    def test_sync_reports_a_conflict_and_base_enforcement_reads_the_ruleset(self):
        with patch.object(pilot, "run", return_value=MagicMock(returncode=1)), \
                patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot, "reserve_budget") as reserve, \
                patch.object(pilot, "api", side_effect=[
                    {"parents": [{"sha": "b" * 40}]}, {"head": {"sha": "a" * 40}},
                ]):
            with self.assertRaisesRegex(pilot.Waiting, "충돌"):
                pilot.sync_with_base("repos/owner/repo/pulls/91", "a" * 40, 90)
            reserve.assert_called_once_with("base_sync", 90, 91, "a" * 40, pilot.SYNC_LIMIT, 0)
        rule = {"type": "required_status_checks", "parameters": {"strict_required_status_checks_policy": True}}
        with patch.object(pilot, "repository", return_value="owner/repo"), patch.object(pilot, "BASE", "dev"):
            with patch.object(pilot, "api", return_value=[{"type": "deletion"}, rule]) as api:
                self.assertTrue(pilot.base_enforced())
                api.assert_called_once_with("repos/owner/repo/rules/branches/dev")
            rule["parameters"]["strict_required_status_checks_policy"] = False
            with patch.object(pilot, "api", return_value=[rule]):
                self.assertFalse(pilot.base_enforced())

    def test_completion_merges_then_closes_and_can_resume_after_merge(self):
        base, head, merged = "a" * 40, "b" * 40, "c" * 40
        repo_id = int(pilot.REPOSITORY_ID)
        opened = {"number": 91, "title": "AI change", "state": "open", "draft": False,
                  "merged": False, "mergeable_state": "clean", "created_at": "2026-12-08T01:00:00Z",
                  "base": {"ref": "dev"}, "head": {"sha": head, "ref": "ai/issue-90", "repo": {"id": repo_id}}}
        closed_pr = dict(opened, state="closed", merged=True, merge_commit_sha=merged)
        request = {"title": "🎨 북마크: 아이콘 정렬 개선", "body": "", "developer": "codex"}
        proof = {"head": head, "base": base, "issueHash": pilot.fingerprint(request), "developer": "codex"}
        ci = {"head_sha": head, "head_branch": "ai/issue-90", "head_repository": {"id": repo_id},
              "event": "pull_request", "created_at": "2026-12-08T02:00:00Z", "status": "completed",
              "conclusion": "success", "pull_requests": [{"number": 91, "base": {"ref": "dev", "sha": base}}]}
        for already_merged, stale, ci_failed, enforced, manual_hold in (
            (False, False, False, True, None), (True, False, False, True, None), (False, True, False, True, None),
            (False, False, True, True, None), (False, False, False, False, None), (False, True, False, False, None),
            (False, False, False, True, 0), (False, False, False, True, 1), (True, False, False, True, 0)
        ):
            with self.subTest(already_merged=already_merged, stale=stale, ci_failed=ci_failed, enforced=enforced,
                              manual_hold=manual_hold):
                with TemporaryDirectory() as directory, ExitStack() as stack:
                    path = Path(directory) / "event.json"
                    path.write_text("{}", encoding="utf-8")
                    stack.enter_context(patch.dict(os.environ, {
                        "GITHUB_REF": "refs/heads/dev", "GITHUB_EVENT_NAME": "workflow_dispatch",
                        "GITHUB_EVENT_PATH": str(path),
                    }))
                    stack.enter_context(patch.object(pilot, "BASE", "dev"))
                    stack.enter_context(patch.object(pilot, "repository", return_value="owner/repo"))
                    stack.enter_context(patch.object(pilot, "check_publishing_token"))
                    stack.enter_context(patch.object(pilot, "completion_candidate", return_value=(91, head)))
                    stack.enter_context(patch.object(pilot, "completion_proof", return_value=proof))
                    reserve = stack.enter_context(patch.object(pilot, "reserve_budget"))
                    stack.enter_context(patch.object(pilot, "completion_approval"))
                    preview = stack.enter_context(patch.object(pilot, "completion_preview"))
                    stack.enter_context(patch.object(pilot, "completion_sequence"))
                    stack.enter_context(patch.object(pilot, "paginated", return_value=[]))
                    stack.enter_context(patch.object(pilot, "issue_body", return_value=request))
                    stack.enter_context(patch.object(pilot, "current_base", return_value=merged if stale else base))
                    stack.enter_context(patch.object(pilot, "base_enforced", return_value=enforced))
                    stack.enter_context(patch.object(pilot, "result_summary"))
                    snapshots = [{"state": "open", "labels": []}, {"state": "open", "labels": []}, {"state": "closed", "state_reason": "completed"}]
                    if not already_merged:
                        snapshots.insert(1, {"state": "open", "labels": []})
                    if manual_hold is not None:
                        snapshots[manual_hold]["labels"].append({"name": pilot.MANUAL_MERGE})
                    stack.enter_context(patch.object(pilot, "issue_metadata", side_effect=snapshots))
                    responses = [closed_pr if already_merged else opened, {
                        "workflow_runs": [dict(ci, conclusion="failure") if ci_failed else ci]
                    }]
                    if not already_merged and not ci_failed:
                        responses.extend([{"parents": [{"sha": base}], "files": [{"filename": "src/bookmark.css"}]}, closed_pr])
                    if stale and enforced:
                        # The sync first reads the head commit to count earlier syncs.
                        responses[2:] = [{"parents": [{"sha": base}], "files": []}]
                    responses.append({"parents": [{"sha": base}]})
                    stack.enter_context(patch.object(pilot, "api", side_effect=responses))
                    commands = stack.enter_context(patch.object(pilot, "run"))
                    commands.return_value.returncode = 0
                    if manual_hold is not None and not already_merged:
                        with self.assertRaisesRegex(pilot.Waiting, "수동 머지"):
                            pilot.complete_issue(91, head)
                        commands.assert_not_called()
                        self.assertEqual(preview.call_count, manual_hold)
                    elif stale and enforced:
                        # A newer dev is merged into the work branch; the merge is retried after its CI.
                        with self.assertRaisesRegex(pilot.Waiting, "반영 요청을 접수했습니다"):
                            pilot.complete_issue(91, head)
                        commands.assert_called_once()
                        self.assertIn("repos/owner/repo/pulls/91/update-branch", commands.call_args.args)
                        self.assertIn(f"expected_head_sha={head}", commands.call_args.args)
                    elif ci_failed or not enforced:
                        with self.assertRaises(pilot.Waiting):
                            pilot.complete_issue(91, head)
                        commands.assert_not_called()
                    else:
                        pilot.complete_issue(91, head)
                        methods = [call.args[3] for call in commands.call_args_list]
                        self.assertEqual(methods, ["PATCH"] if already_merged else ["PUT", "PATCH"])
                        # The hold is checked on entry and again right before the merge request.
                        self.assertEqual(preview.call_count, 0 if already_merged else 2)
                        self.assertTrue(all(call.args[2] is False for call in preview.call_args_list))
                        if not already_merged:
                            merge_args = commands.call_args_list[0].args
                            self.assertIn(f"sha={head}", merge_args)
                            self.assertIn("commit_title=🎨 북마크: 아이콘 정렬 개선 (#91)", merge_args)
                            message = next(arg for arg in merge_args if arg.startswith("commit_message="))
                            self.assertIn("src/bookmark.css", message)
                            self.assertIn("Refs #90", message)
                            self.assertIn("Co-authored-by: Codex <noreply@openai.com>", message)
                        self.assertIn("state_reason=completed", commands.call_args_list[-1].args)
                        expected = [] if already_merged else [
                            ("merge", 90, 91, head, pilot.COMPLETION_WRITE_LIMIT)]
                        expected.append(("issue_close", 90, 91, head, pilot.COMPLETION_WRITE_LIMIT))
                        self.assertEqual([call.args for call in reserve.call_args_list], expected)

    def test_mergeability_refresh_retries_and_stops_if_head_changes(self):
        pr = {"head": {"sha": "reviewed"}, "base": {"ref": "dev"}, "state": "open",
              "draft": False, "mergeable_state": "unknown"}
        with patch.object(pilot, "BASE", "dev"), patch.object(pilot.time, "sleep") as sleep:
            with patch.object(pilot, "api", side_effect=[
                dict(pr, mergeable_state="blocked"), dict(pr, mergeable_state="clean")
            ]):
                pilot.wait_for_mergeability("pulls/91", pr, "reviewed")
            self.assertEqual([call.args[0] for call in sleep.call_args_list], [2, 4])
            with patch.object(pilot, "api", return_value=dict(pr, head={"sha": "new"}, mergeable_state="clean")):
                with self.assertRaisesRegex(pilot.Waiting, "PR이 변경"):
                    pilot.wait_for_mergeability("pulls/91", pr, "reviewed")
    def test_default_branch_push_routes_only_the_merge_commit_of_a_same_repository_pilot_pr(self):
        sha, other = "a" * 40, "b" * 40
        repo_id = int(pilot.REPOSITORY_ID)

        def merged(branch="ai/issue-42", base="dev", merge_sha=sha, merged_at="2026-12-09T00:00:00Z", repo=repo_id):
            return {"merged_at": merged_at, "merge_commit_sha": merge_sha, "base": {"ref": base},
                    "head": {"ref": branch, "repo": {"id": repo} if repo else None}}

        env = {"GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/dev", "GITHUB_SHA": sha}
        for prs, expected in (
            ([merged()], True),
            ([merged(branch="fix/bookmark")], False),
            ([merged(branch="dev", base="main")], False),
            ([merged(base="main")], False),
            ([merged(merged_at=None)], False),
            ([merged(merge_sha=other)], False),
            ([merged(repo=repo_id + 1)], False),
            ([merged(repo=None)], False),
            ([merged(), merged(branch="ai/issue-43")], False),
            ([], False),
        ):
            with self.subTest(prs=prs), patch.dict(os.environ, env), patch.object(pilot, "BASE", "dev"), \
                    patch.object(pilot, "repository", return_value="owner/repo"), \
                    patch.object(pilot.time, "sleep"), patch.object(pilot, "api", return_value=prs), \
                    patch.object(pilot, "issue_parent", return_value=40) as parent, \
                    patch.object(pilot, "issue_metadata", side_effect=[
                        {"labels": []}, {"labels": [{"name": pilot.SEQUENTIAL}]}]), \
                    patch.object(pilot, "outputs") as output:
                pilot.route()
                if expected:
                    parent.assert_called_once_with("42")
                    output.assert_called_once_with(run="true", issue="", parent=40, key=40)
                else:
                    parent.assert_not_called()
                    output.assert_called_once_with(run="false")

    def test_default_branch_push_waits_for_the_merged_pr_listing_and_rejects_other_refs(self):
        sha = "a" * 40
        listed = [{"merged_at": "2026-12-09T00:00:00Z", "merge_commit_sha": sha, "base": {"ref": "dev"},
                   "head": {"ref": "ai/issue-42", "repo": {"id": int(pilot.REPOSITORY_ID)}}}]
        env = {"GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/dev", "GITHUB_SHA": sha}
        with patch.dict(os.environ, env), patch.object(pilot, "BASE", "dev"), \
                patch.object(pilot, "repository", return_value="owner/repo"), \
                patch.object(pilot.time, "sleep") as sleep, \
                patch.object(pilot, "api", side_effect=[[], listed]) as api, \
                patch.object(pilot, "issue_parent", return_value=None), \
                patch.object(pilot, "issue_metadata", return_value={"labels": []}), \
                patch.object(pilot, "outputs") as output:
            pilot.route()
            self.assertEqual(api.call_count, 2)
            sleep.assert_called_once()
            # A merged pilot PR outside a sequence has no follow-up work.
            output.assert_called_once_with(run="false")
        for ref, commit in (("refs/heads/main", sha), ("refs/heads/dev", "not-a-sha")):
            with patch.dict(os.environ, {**env, "GITHUB_REF": ref, "GITHUB_SHA": commit}), \
                    patch.object(pilot, "BASE", "dev"), patch.object(pilot, "api") as api:
                with self.assertRaises(pilot.PilotError):
                    pilot.route()
                api.assert_not_called()

    def test_openai_json_mode_always_has_an_explicit_json_instruction(self):
        response = {"status": "completed", "output": [{"type": "message", "content": [
            {"type": "output_text", "text": '{"decision":"approve"}'},
        ]}]}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "mock", "OPENAI_MODEL": "codex"}):
            with patch.object(pilot, "invoke", return_value=response) as invoke:
                pilot.ask_model("codex", "review", "Submit one result object.", {}, 80)
                payload = invoke.call_args.args[2]
                self.assertEqual(payload["text"]["format"]["type"], "json_object")
                self.assertIn("JSON object", payload["instructions"])

    def test_openai_incomplete_reason_does_not_leak_response_text(self):
        response = {
            "status": "incomplete",
            "incomplete_details": {"reason": "max_output_tokens"},
            "output": [{"type": "message", "content": [{"type": "output_text", "text": "private response"}]}],
        }
        with patch.object(pilot, "model_diagnostic") as diagnostic:
            with self.assertRaisesRegex(pilot.PilotError, "reason: max_output_tokens") as error:
                pilot.codex_result(response, "Codex development")
            message = diagnostic.call_args.args[0]
        self.assertIn("max_output_tokens", message)
        self.assertNotIn("private response", message + str(error.exception))

    def test_model_transport_errors_report_category_without_private_details(self):
        errors = [
            (pilot.HTTPError("https://example.com/private", 429, "private HTTP body", {}, None), "HTTP 429"),
            (pilot.URLError(TimeoutError("private cause")), "socket timeout"),
            (pilot.URLError("private cause"), "connection failure"),
            (ValueError("private body"), "invalid response JSON"),
        ]
        for error, category in errors:
            with self.subTest(category=category), patch.object(pilot, "urlopen", side_effect=error):
                with patch.object(pilot, "model_diagnostic") as diagnostic:
                    with self.assertRaisesRegex(pilot.PilotError, category) as caught:
                        pilot.invoke("https://example.com/private", {"Authorization": "private token"},
                                     {"max_output_tokens": 80}, "Codex development")
                    self.assertIn("80", diagnostic.call_args_list[0].args[0])
                    self.assertNotIn("private", diagnostic.call_args.args[0] + str(caught.exception))

    def test_usage_log_reads_nested_cache_counts_and_keeps_missing_ones_unknown(self):
        cases = [
            # Responses API: cache reads and writes sit inside input_tokens_details.
            ({"input_tokens": 15000, "output_tokens": 900, "total_tokens": 15900,
              "input_tokens_details": {"cached_tokens": 12000, "cache_write_tokens": 3000}},
             "input_tokens=15000, output_tokens=900, total_tokens=15900, cached_tokens=12000, cache_write_tokens=3000"),
            ({"input_tokens": 10, "input_tokens_details": {"cached_tokens": 0}},
             "input_tokens=10, cached_tokens=0, cache_write_tokens=미확인"),
            ({"input_tokens": 10, "input_tokens_details": {"cached_tokens": True, "cache_write_tokens": "3"}},
             "input_tokens=10, cached_tokens=미확인, cache_write_tokens=미확인"),
            ({"input_tokens": 10, "input_tokens_details": None},
             "input_tokens=10, cached_tokens=미확인, cache_write_tokens=미확인"),
            # Messages API: top-level cache fields, no nested block to report.
            ({"input_tokens": 7, "output_tokens": 3, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 5},
             "input_tokens=7, output_tokens=3, cache_creation_input_tokens=0, cache_read_input_tokens=5"),
            ({"input_tokens": 7, "output_tokens_details": {"reasoning_tokens": 2}, "private": "원문"},
             "input_tokens=7, reasoning_tokens=2"),
            ({"output_tokens_details": {"reasoning_tokens": True}}, "reasoning_tokens=미확인"),
            ({"output_tokens_details": None}, "reasoning_tokens=미확인"),
            ({}, ""), (None, ""), (["input_tokens"], ""),
        ]
        for usage, expected in cases:
            with self.subTest(usage=usage):
                self.assertEqual(pilot.usage_counters(usage), expected)

    def test_model_call_logs_cache_usage_to_the_log_and_job_summary(self):
        usage = {"input_tokens": 15000, "output_tokens": 900,
                 "input_tokens_details": {"cached_tokens": 12000, "cache_write_tokens": 3000}}
        for body, expected in (
            ({"model": "gpt-test", "usage": usage}, "cached_tokens=12000, cache_write_tokens=3000"),
            ({"model": "gpt-test", "usage": {"input_tokens": 5, "input_tokens_details": {}}},
             "cached_tokens=미확인, cache_write_tokens=미확인"),
            ({"model": "gpt-test"}, "사용량 미확인"),
        ):
            with self.subTest(expected=expected), \
                    patch.object(pilot, "urlopen", return_value=BytesIO(json.dumps(body).encode())), \
                    patch.object(pilot, "summary") as summary, patch("builtins.print"):
                pilot.invoke("https://example.com", {}, {"max_output_tokens": 80}, "Codex development")
                self.assertIn(expected, summary.call_args.args[0])
                self.assertIn("Codex development: 모델 `gpt-test`", summary.call_args.args[0])

    def test_missing_response_model_is_distinguished_from_requested_model(self):
        with patch.object(pilot, "urlopen", return_value=BytesIO(b'{}')), \
                patch.object(pilot, "model_diagnostic") as diagnostic:
            pilot.invoke("https://example.com", {}, {"model": "gpt-requested"}, "Codex review")
        self.assertIn("요청 모델 `gpt-requested` (응답 모델 미확인)", diagnostic.call_args.args[0])

    def test_provider_preflight_reports_missing_setting_names_only(self):
        with patch.dict(os.environ, {"AI_OPENAI_API_KEY": "secret value", "AI_OPENAI_MODEL": "codex"}, clear=True):
            with self.assertRaises(pilot.ProviderConfigError) as caught:
                pilot.check_model_settings()
        self.assertEqual(caught.exception.code, "provider_config")
        self.assertIn("AI_ANTHROPIC_API_KEY, AI_ANTHROPIC_MODEL", str(caught.exception))
        self.assertNotIn("secret value", str(caught.exception))

    def test_rate_limit_uses_retry_after_and_quota_has_no_retry(self):
        for code, retry_after, delays in (
            ("rate_limit_exceeded", "6", [6]),
            ("rate_limit_exceeded", "120", []),
            ("rate_limit_exceeded", "untrusted header", []),
            ("insufficient_quota", "6", []),
        ):
            with self.subTest(code=code, retry_after=retry_after):
                def fail(*args, **kwargs):
                    response = BytesIO(json.dumps({"error": {"code": code, "message": "private body"}}).encode())
                    raise pilot.HTTPError("https://example.org", 429, "private status", {"Retry-After": retry_after}, response)

                with patch.object(pilot, "urlopen", side_effect=fail) as fetch, patch.object(pilot.time, "sleep") as sleep:
                    with patch.object(pilot, "model_diagnostic") as diagnostic, self.assertRaises(pilot.ModelAPIError) as caught:
                        pilot.invoke("https://example.org", {}, {}, "Codex review")
                logs = " ".join(call.args[0] for call in diagnostic.call_args_list)
                if code == "rate_limit_exceeded" and not delays:
                    self.assertIn("자동 재시도 생략", logs)
                self.assertNotIn("untrusted header", logs)
                self.assertEqual(fetch.call_count, 1 + len(delays))
                self.assertEqual([call.args[0] for call in sleep.call_args_list], delays)
                self.assertEqual(caught.exception.detail, f"Codex review · HTTP 429 ({code})")
                self.assertNotIn("private", str(caught.exception))
                self.assertEqual(caught.exception.retryable, code != "insufficient_quota")

    def test_model_body_read_errors_keep_network_failure_diagnostics(self):
        for error in (IncompleteRead(b"private response"), ConnectionResetError("private response")):
            with self.subTest(error=type(error).__name__):
                with patch.object(pilot, "urlopen") as urlopen, patch.object(pilot, "model_diagnostic"):
                    urlopen.return_value.__enter__.return_value.read.side_effect = error
                    with self.assertRaisesRegex(pilot.PilotError, "connection failure") as caught:
                        pilot.invoke("https://example.com", {}, {"max_output_tokens": 80}, "Codex development")
                    self.assertNotIn("private response", str(caught.exception))

    def test_claude_development_and_review_reach_http_and_log_the_output_limit(self):
        for role, result in (("development", {"status": "completed"}), ("review", {"decision": "approve"})):
            response = {"stop_reason": "end_turn", "content": [{"type": "text", "text": json.dumps(result)}]}
            with self.subTest(role=role), patch.dict(os.environ, {"ANTHROPIC_API_KEY": "mock", "ANTHROPIC_MODEL": "claude"}):
                with patch.object(pilot, "urlopen", return_value=BytesIO(json.dumps(response).encode())) as urlopen:
                    with patch.object(pilot, "model_diagnostic") as diagnostic:
                        self.assertEqual(pilot.ask_model("claude", role, "request", {}, 80), result)
                    self.assertEqual(json.loads(urlopen.call_args.args[0].data)["max_tokens"], 80)
                    self.assertIn("80 토큰", diagnostic.call_args_list[0].args[0])

    def test_provider_response_directions(self):
        codex = {"status": "completed", "output": [{"type": "message", "content": [
            {"type": "output_text", "text": '{"decision":"approve"}'},
        ]}]}
        claude = {"stop_reason": "end_turn", "content": [
            {"type": "text", "text": '{"status":"completed"}'},
        ]}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "mock", "OPENAI_MODEL": "codex",
                                     "ANTHROPIC_API_KEY": "mock", "ANTHROPIC_MODEL": "claude"}):
            with patch.object(pilot, "invoke", side_effect=[claude, codex]) as invoke:
                self.assertEqual(pilot.ask_model("claude", "development", "request", {}, 100)["status"], "completed")
                self.assertEqual(pilot.ask_model("codex", "review", "request", {}, 100)["decision"], "approve")
                self.assertIn("anthropic.com", invoke.call_args_list[0].args[0])
                self.assertIn("openai.com", invoke.call_args_list[1].args[0])


if __name__ == "__main__":
    unittest.main()
