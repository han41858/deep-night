from base64 import b64decode
from datetime import datetime, timezone
import importlib.util
from http.client import IncompleteRead
from io import BytesIO
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

path = Path(__file__).with_name("ai-development.py")
spec = importlib.util.spec_from_file_location("pilot", path)
pilot = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pilot)


class PilotTests(unittest.TestCase):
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

        self.assertEqual(record(body), {
            "issue": 43, "runId": 1234, "attempt": 2, "status": "waiting_ci",
            "developer": "codex", "reviewer": "claude", "pullNumber": 50, "head": "a" * 40
        })
        self.assertIn("/actions/runs/1234/attempts/2", body)
        self.assertNotIn("pullNumber", record(local_review))
        self.assertNotIn("reviewInProgress", record(local_review))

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
