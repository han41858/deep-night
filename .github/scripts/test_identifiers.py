"""Checks docs/automation-identifiers.md against the workflows, rulesets, scripts and docs that use those names."""
import ast
import json
import re
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs" / "automation-identifiers.md"
WORKFLOWS = ROOT / ".github" / "workflows"
RULESETS = ROOT / ".github" / "rulesets"
AI_SCRIPT = ".github/scripts/ai-development.py"
RELEASE_SCRIPT = ".github/scripts/store-release.py"
RELEASE_DOC = "docs/release.md"
HEADER = ["종류", "값", "정의하는 곳", "참조하는 곳", "확인"]
KINDS = {
    "workflow-name", "workflow-run-target", "required-check", "workflow-path",
    "repository-id", "workflow-id", "ruleset-id", "bot-user-id", "check-app-id",
    "label", "environment", "deployment-environment", "secret", "variable",
    "branch-prefix", "artifact-prefix", "artifact-name", "zip-prefix", "pr-body-marker",
}
LOCATED_BY_FILE = {"workflow-path", "workflow-id", "ruleset-id"}
PATH = re.compile(r"`((?:\.github|docs)/[^`]+|AGENTS\.md)`")


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def relative(path):
    return path.relative_to(ROOT).as_posix()


def document_rows(text):
    rows = []
    header_seen = False
    for line in text.splitlines():
        if not line.startswith("|"):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if cells == HEADER:
            header_seen = True
            continue
        if set("".join(cells)) <= set("-: "):
            continue
        if len(cells) != len(HEADER):
            raise ValueError(f"식별자 표의 열 수가 다릅니다: {line}")
        kind = re.fullmatch(r"`([a-z-]+)`", cells[0])
        value = re.fullmatch(r"`(.+)`", cells[1])
        if not kind or not value:
            raise ValueError(f"종류와 값은 백틱 안에 적습니다: {line}")
        rows.append({
            "kind": kind.group(1),
            "value": value.group(1),
            "defined": PATH.findall(cells[2]),
            "referenced": PATH.findall(cells[3]),
            "confirmed": cells[4],
        })
    if not header_seen or not rows:
        raise ValueError("식별자 표를 찾지 못했습니다.")
    return rows


def unquote(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def parse_workflow(text):
    """Reads only the keys this test compares; the workflows keep a two-space block style."""
    lines = text.splitlines()
    name = None
    targets = []
    jobs = {}
    environments = set()
    section = None
    job = None
    in_workflow_run = False
    in_target_list = False
    for line in lines:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        top = re.fullmatch(r"([A-Za-z_-]+):(.*)", line) if indent == 0 else None
        if top:
            section = top.group(1)
            in_workflow_run = False
            if section == "name":
                name = unquote(top.group(2))
            continue
        if section == "on":
            if indent == 2:
                in_workflow_run = line.strip() == "workflow_run:"
                in_target_list = False
            elif in_workflow_run and indent == 4:
                inline = re.fullmatch(r"\s+workflows:\s*\[(.*)\]\s*", line)
                in_target_list = bool(re.fullmatch(r"\s+workflows:\s*", line))
                if inline:
                    targets += [unquote(item) for item in inline.group(1).split(",") if item.strip()]
            elif in_workflow_run and in_target_list and line.strip().startswith("- "):
                targets.append(unquote(line.strip()[2:]))
        elif section == "jobs":
            if indent == 2:
                job = line.strip().rstrip(":")
                jobs[job] = None
            elif indent == 4 and line.strip().startswith("name:"):
                jobs[job] = unquote(line.strip()[len("name:"):])
            elif indent == 4 and line.strip().startswith("environment:"):
                environments.add(unquote(line.strip()[len("environment:"):]))
    return {"name": name, "targets": targets, "jobs": jobs, "environments": environments}


def constants(path):
    """Module-level literal assignments, read without executing the script."""
    found = {}
    for node in ast.parse(read(path)).body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                and isinstance(node.value, ast.Constant)):
            found[node.targets[0].id] = node.value.value
    return found


def mentions(row, text):
    """True when the text holds the value itself, not a longer name that merely contains it."""
    value = re.escape(row["value"])
    if row["kind"] not in {"label", "environment", "deployment-environment", "secret", "variable"}:
        return row["value"] in text
    return re.search(rf"(?<![A-Za-z0-9_:/-]){value}(?![A-Za-z0-9_:-]|\.(?:ya?ml|py|md|json)\b)", text) is not None


def required_checks(ruleset):
    return [
        check
        for rule in ruleset["rules"] if rule["type"] == "required_status_checks"
        for check in rule["parameters"]["required_status_checks"]
    ]


class IdentifierListTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = document_rows(DOCUMENT.read_text(encoding="utf-8"))
        cls.workflow_text = {relative(path): path.read_text(encoding="utf-8")
                             for path in sorted(WORKFLOWS.glob("*.yml"))}
        cls.workflows = {path: parse_workflow(text) for path, text in cls.workflow_text.items()}
        cls.rulesets = {relative(path): json.loads(path.read_text(encoding="utf-8"))
                        for path in sorted(RULESETS.glob("*.json"))}
        cls.ai = constants(AI_SCRIPT)

    def of(self, kind):
        return [row for row in self.rows if row["kind"] == kind]

    def values(self, kind):
        return {row["value"] for row in self.of(kind)}

    def only(self, kind):
        rows = self.of(kind)
        self.assertEqual(len(rows), 1, f"{kind} 행은 하나여야 합니다.")
        return rows[0]

    def references(self, kind, suffixes=None):
        """Maps each listed value to the files the document says refer to it."""
        return {
            row["value"]: {path for path in row["referenced"] if not suffixes or path.endswith(suffixes)}
            for row in self.of(kind)
        }

    def test_parsers_read_the_repository(self):
        self.assertTrue(self.workflows and self.rulesets)
        for path, workflow in self.workflows.items():
            self.assertTrue(workflow["name"], path)
            self.assertTrue(workflow["jobs"], path)
            self.assertTrue(all(workflow["jobs"].values()), f"{path}: Job name이 없습니다.")

    def test_rows_are_known_unique_and_point_to_existing_files(self):
        seen = set()
        for row in self.rows:
            key = (row["kind"], row["value"])
            self.assertIn(row["kind"], KINDS)
            self.assertNotIn(key, seen, "같은 식별자를 두 번 적었습니다.")
            seen.add(key)
            self.assertTrue(row["referenced"], f"{key}: 참조하는 곳이 없습니다.")
            self.assertTrue(row["confirmed"], f"{key}: 확인 근거가 없습니다.")
            for path in row["defined"] + row["referenced"]:
                self.assertTrue((ROOT / path).is_file(), f"{key}: {path} 파일이 없습니다.")
        self.assertEqual({row["kind"] for row in self.rows}, KINDS, "목록에서 빠진 종류가 있습니다.")

    def test_every_listed_reference_contains_the_value(self):
        for row in self.rows:
            # For these kinds the defining file is the workflow or ruleset the value belongs to, not its text.
            paths = row["referenced"] + ([] if row["kind"] in LOCATED_BY_FILE else row["defined"])
            for path in paths:
                self.assertTrue(mentions(row, read(path)), f"{path}에 {row['value']}가 없습니다.")

    def test_a_longer_name_does_not_count_as_the_listed_value(self):
        label = {"kind": "label", "value": "ai:develop"}
        self.assertTrue(mentions(label, "라벨 `ai:develop`을 붙입니다."))
        self.assertFalse(mentions(label, "라벨 `ai:develop:claude`를 붙입니다."))
        environment = {"kind": "environment", "value": "ai-development"}
        self.assertTrue(mentions(environment, "    environment: ai-development\n"))
        self.assertFalse(mentions(environment, "python3 .github/scripts/ai-development.py route"))
        self.assertTrue(mentions({"kind": "branch-prefix", "value": "ai/issue-"}, "ai/issue-12"))

    def test_workflow_names(self):
        for row in self.of("workflow-name"):
            self.assertEqual(len(row["defined"]), 1, row["value"])
            self.assertEqual(self.workflows[row["defined"][0]]["name"], row["value"])
        names = [workflow["name"] for workflow in self.workflows.values()]
        self.assertEqual(len(names), len(set(names)), "워크플로 이름이 겹칩니다.")
        # A document that tells people to find a workflow by name depends on that name too.
        listed = self.references("workflow-name", ".md")
        guides = [relative(path) for path in sorted((ROOT / "docs").glob("*.md")) if path != DOCUMENT]
        for guide in guides + ["AGENTS.md"]:
            text = read(guide)
            for name in names:
                if f"**{name}**" in text:
                    self.assertIn(guide, listed.get(name, set()),
                                  f"{guide}가 안내하는 워크플로 이름 {name}이 목록에 없습니다.")

    def test_workflow_run_targets(self):
        actual = {}
        for path, workflow in self.workflows.items():
            for target in workflow["targets"]:
                actual.setdefault(target, set()).add(path)
        self.assertTrue(actual)
        self.assertEqual(self.references("workflow-run-target"), actual)
        names = {row["value"]: row["defined"] for row in self.of("workflow-name")}
        for row in self.of("workflow-run-target"):
            self.assertEqual(names.get(row["value"]), row["defined"],
                             "workflow_run 대상은 같은 파일의 workflow-name 행이 있어야 합니다.")

    def test_required_checks(self):
        actual = {}
        for path, ruleset in self.rulesets.items():
            for check in required_checks(ruleset):
                actual.setdefault(check["context"], set()).add(path)
        self.assertTrue(actual)
        self.assertEqual(self.references("required-check", ".json"), actual)
        job_names = [name for workflow in self.workflows.values() for name in workflow["jobs"].values()]
        for row in self.of("required-check"):
            self.assertEqual(len(row["defined"]), 1, row["value"])
            self.assertIn(row["value"], self.workflows[row["defined"][0]]["jobs"].values())
            self.assertEqual(job_names.count(row["value"]), 1, "필수 검사와 같은 이름의 Job이 여러 개입니다.")

    def test_check_app_id(self):
        row = self.only("check-app-id")
        actual = {
            path: {str(check["integration_id"]) for check in required_checks(ruleset)}
            for path, ruleset in self.rulesets.items()
        }
        self.assertEqual(actual, {path: {row["value"]} for path in row["referenced"]})

    def test_repository_id(self):
        row = self.only("repository-id")
        self.assertEqual(self.ai["REPOSITORY_ID"], row["value"])
        actual = {AI_SCRIPT}
        for path, text in self.workflow_text.items():
            literals = re.findall(r"repository_id\s*==\s*'([^']*)'", text)
            if literals:
                actual.add(path)
                self.assertEqual(set(literals), {row["value"]}, path)
        self.assertEqual(set(row["referenced"]), actual)

    def test_workflow_id_and_paths(self):
        row = self.only("workflow-id")
        self.assertEqual(str(self.ai["CI_WORKFLOW_ID"]), row["value"])
        self.assertEqual(row["referenced"], [AI_SCRIPT])
        targets = [target["defined"] for target in self.of("workflow-run-target")]
        self.assertIn(row["defined"], targets,
                      "CI_WORKFLOW_ID는 workflow_run 대상 워크플로의 ID여야 합니다.")
        actual = {}
        for script in (AI_SCRIPT, RELEASE_SCRIPT):
            source = read(script)
            for path in re.findall(r"actions/workflows/([A-Za-z0-9._-]+\.ya?ml)", source):
                actual.setdefault(path, set()).add(script)
            for path in re.findall(r"\.github/workflows/[A-Za-z0-9._-]+\.ya?ml", source):
                actual.setdefault(path, set()).add(script)
        self.assertEqual(self.references("workflow-path"), actual)
        for path_row in self.of("workflow-path"):
            self.assertEqual(len(path_row["defined"]), 1, path_row["value"])
            self.assertTrue(path_row["defined"][0].endswith(path_row["value"]))
        queried = {path_row["defined"][0] for path_row in self.of("workflow-path")
                   if AI_SCRIPT in path_row["referenced"]}
        self.assertEqual(queried, set(row["defined"]),
                         "스크립트가 조회하는 CI 워크플로와 CI_WORKFLOW_ID의 워크플로가 다릅니다.")

    def test_ruleset_ids(self):
        text = read(RELEASE_DOC)
        commands = re.findall(r"rulesets/([0-9]+)\s*\\\s*--input\s+(\S+)", text)
        self.assertTrue(commands)
        listed = {row["value"]: row["defined"] for row in self.of("ruleset-id")}
        self.assertEqual(listed, {number: [path] for number, path in commands})
        self.assertEqual(set(re.findall(r"룰셋\(ID `([0-9]+)`\)", text)), set(listed))
        self.assertEqual({path for paths in listed.values() for path in paths}, set(self.rulesets))

    def test_bot_user_id(self):
        row = self.only("bot-user-id")
        self.assertEqual(str(self.ai["ACTIONS_BOT_ID"]), row["value"])
        self.assertEqual(row["referenced"], [AI_SCRIPT])

    def test_labels(self):
        script = {value for value in self.ai.values() if isinstance(value, str) and value.startswith("ai:")}
        script.add(self.ai["PREVIEW"])
        self.assertEqual(self.values("label"), script)
        actual = {}
        for path, text in self.workflow_text.items():
            names = re.findall(r"label\.name\s*==\s*'([^']*)'", text)
            for group in re.findall(r"fromJSON\('(\[[^']*\])'\),\s*github\.event\.label\.name", text):
                names += json.loads(group)
            for name in names:
                actual.setdefault(name, set()).add(path)
        self.assertTrue(actual)
        listed = {value: paths for value, paths in self.references("label", ".yml").items() if paths}
        self.assertEqual(listed, actual)
        for row in self.of("label"):
            self.assertIn(AI_SCRIPT, row["referenced"], row["value"])

    def test_environments_secrets_and_variables(self):
        environments, secrets, variables = {}, {}, {}
        for path, workflow in self.workflows.items():
            for name in workflow["environments"]:
                environments.setdefault(name, set()).add(path)
            text = self.workflow_text[path]
            for name in re.findall(r"\bsecrets\.([A-Za-z0-9_]+)", text):
                secrets.setdefault(name, set()).add(path)
            for name in re.findall(r"\bvars\.([A-Za-z0-9_]+)", text):
                variables.setdefault(name, set()).add(path)
        self.assertEqual(self.references("environment", ".yml"), environments)
        self.assertEqual(self.references("secret", ".yml"), secrets)
        self.assertEqual(self.references("variable", ".yml"), variables)
        deployment = self.only("deployment-environment")
        self.assertEqual(deployment["defined"], [RELEASE_SCRIPT])
        self.assertIn(f'environment="{deployment["value"]}"', read(RELEASE_SCRIPT))

    def test_prefixes_and_markers(self):
        release = read(RELEASE_SCRIPT)
        build = self.workflow_text[".github/workflows/dev-build.yml"]
        completion = self.workflow_text[".github/workflows/ai-completion.yml"]
        branch = self.only("branch-prefix")["value"]
        self.assertIn(f'f"{branch}{{issue}}"', read(AI_SCRIPT))
        self.assertIn(f"head_branch, '{branch}')", completion)
        artifact = self.only("artifact-prefix")["value"]
        self.assertIn(f"name: {artifact}${{{{", build)
        self.assertIn(f'r"{artifact}(', release)
        archive = self.only("zip-prefix")["value"]
        self.assertIn(f'f"{archive}{{version}}.zip"', release)
        self.assertIn(f"/{archive}${{{{", build)
        marker = self.only("pr-body-marker")["value"]
        self.assertIn(f'r"^{marker} (', release)
        self.assertIn(f"`{marker} %s`", build)


if __name__ == "__main__":
    unittest.main()
