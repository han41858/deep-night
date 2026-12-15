# 자동화 연동 식별자

워크플로, Ruleset, 스크립트, 문서가 서로 이름이나 ID로 찾는 값의 목록입니다. 표시 이름처럼 보여도 다른 곳에서 문자열로 비교하므로 식별자로 다룹니다. 이 문서를 한 곳의 기준으로 삼고, 값이나 참조 위치를 바꾸면 같은 변경에서 표를 함께 갱신합니다.

## 일치 검사

- [test_identifiers.py](../.github/scripts/test_identifiers.py)가 아래 표를 읽어 워크플로 YAML, Ruleset JSON, 스크립트 상수, 문서와 대조합니다. 기존 CI의 `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py'` 단계에서 함께 실행됩니다.
- 표의 값이 실제 참조와 다르거나, 실제 참조가 표에 없으면 테스트가 실패합니다. `참조하는 곳`에 적은 파일은 모두 해당 값을 포함해야 합니다.
- 테스트는 저장소 파일끼리만 대조합니다. GitHub가 발급한 ID와 저장소 설정(라벨, 환경, 시크릿)이 실제 GitHub 상태와 같은지는 검사하지 않으므로, 설정을 바꾸면 사람이 확인합니다.

## 표 형식

- 표의 열 구성과 `종류` 열의 영문 키는 테스트가 읽는 형식이므로 유지합니다. 행을 추가할 때는 같은 종류의 표에 넣습니다.
- `값`은 백틱 안에 실제 문자열 그대로 적습니다. 접두사 식별자는 고정된 앞부분만 적습니다.
- `정의하는 곳`과 `참조하는 곳`의 저장소 파일은 백틱 안에 저장소 루트 기준 경로로 적습니다.
- `확인`은 값을 확인한 근거입니다. `코드`는 저장소 파일을 읽어 찾았고, `API`는 2026-12-10에 GitHub API 응답과도 대조했습니다.

## 워크플로 이름

`workflow_run`은 대상 워크플로를 `name`으로 찾고, 문서는 Actions 화면에서 찾을 이름으로 안내합니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `workflow-name` | `Cloud Sync 검증` | `.github/workflows/cloud-sync-checks.yml` | `.github/workflows/ai-completion.yml`, `docs/ai-development.md` | 코드, API |
| `workflow-name` | `AI 개발 & 리뷰` | `.github/workflows/ai-development.yml` | `AGENTS.md`, `docs/ai-development.md` | 코드, API |
| `workflow-name` | `AI 개발 머지 및 이슈 완료` | `.github/workflows/ai-completion.yml` | `docs/ai-development.md` | 코드, API |
| `workflow-name` | `개발 설치 ZIP` | `.github/workflows/dev-build.yml` | `docs/release.md` | 코드, API |
| `workflow-name` | `Chrome 웹스토어 게시 완료 기록` | `.github/workflows/record-store-publication.yml` | `docs/release.md` | 코드, API |
| `workflow-name` | `상위 이슈 완료 처리` | `.github/workflows/close-completed-parent.yml` | `docs/ai-development.md` | 코드 |
| `workflow-name` | `릴리스 후보 검증` | `.github/workflows/release-candidate.yml` | `docs/ai-development.md` | 코드 |
| `workflow-run-target` | `Cloud Sync 검증` | `.github/workflows/cloud-sync-checks.yml` | `.github/workflows/ai-completion.yml` | 코드 |

## 필수 검사 이름

Ruleset의 필수 상태 검사는 Job `name`과 같은 문자열을 `context`로 요구합니다. 이름이 어긋나면 검사가 끝나지 않은 것으로 남아 머지가 막힙니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `required-check` | `동기화 테스트 및 빌드` | `.github/workflows/cloud-sync-checks.yml` | `.github/rulesets/dev.json`, `.github/rulesets/main.json`, `docs/release.md` | 코드, API |
| `required-check` | `검증된 개발 ZIP 확인` | `.github/workflows/release-candidate.yml` | `.github/rulesets/main.json`, `docs/release.md` | 코드, API |

## 워크플로 파일 경로

스크립트가 GitHub API에서 워크플로를 파일 경로로 찾거나 실행 출처를 파일 경로로 확인합니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `workflow-path` | `cloud-sync-checks.yml` | `.github/workflows/cloud-sync-checks.yml` | `.github/scripts/ai-development.py` | 코드, API |
| `workflow-path` | `.github/workflows/dev-build.yml` | `.github/workflows/dev-build.yml` | `.github/scripts/store-release.py` | 코드, API |

## GitHub가 발급한 ID

저장소, 워크플로, 룰셋을 다시 만들면 값이 바뀝니다. 그때는 참조하는 곳과 이 표를 함께 고칩니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `repository-id` | `1483678334` | GitHub 발급 (han41858/deep-night 저장소 ID) | `.github/scripts/ai-development.py`, `.github/workflows/ai-completion.yml`, `.github/workflows/ai-development.yml`, `.github/workflows/close-completed-parent.yml`, `.github/workflows/dev-build.yml`, `.github/workflows/record-store-publication.yml`, `.github/workflows/release-candidate.yml`, `.github/workflows/store-release.yml`, `.github/workflows/check-ai-v2-environment.yml` | 코드, API |
| `workflow-id` | `441101019` | GitHub 발급 (`.github/workflows/cloud-sync-checks.yml`의 워크플로 ID) | `.github/scripts/ai-development.py` | 코드, API |
| `ruleset-id` | `28919187` | GitHub 발급 (`.github/rulesets/main.json`을 적용한 룰셋 ID) | `docs/release.md` | 코드, API |
| `ruleset-id` | `28919192` | GitHub 발급 (`.github/rulesets/dev.json`을 적용한 룰셋 ID) | `docs/release.md` | 코드, API |
| `bot-user-id` | `41898282` | GitHub 발급 (`github-actions[bot]` 사용자 ID) | `.github/scripts/ai-development.py` | 코드, API |
| `check-app-id` | `15368` | GitHub 발급 (GitHub Actions 앱 ID) | `.github/rulesets/dev.json`, `.github/rulesets/main.json` | 코드, API |

- `repository-id`: 스크립트의 `REPOSITORY_ID`와 워크플로 Job 조건의 `github.repository_id` 비교에 씁니다. `store-release.py`에는 저장소 ID 상수가 없습니다.
- `workflow-id`: 스크립트의 `CI_WORKFLOW_ID`입니다. 완료 워크플로를 깨운 `workflow_run`이 `workflow-run-target`의 워크플로인지 확인합니다.
- `bot-user-id`: 스크립트의 `ACTIONS_BOT_ID`입니다. 워크플로 토큰으로 남긴 상태 댓글의 작성자를 확인합니다.
- `check-app-id`: Ruleset 필수 검사의 `integration_id`입니다. GitHub Actions가 보고한 검사만 인정합니다.

## 라벨, 환경, 시크릿

GitHub 저장소 설정에 같은 이름으로 있어야 합니다. 의미와 설정 방법은 [운영 지침](ai-development.md)과 [릴리스 절차](release.md)를 따릅니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `label` | `ai:develop` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드, API |
| `label` | `ai:develop:claude` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드, API |
| `label` | `ai:sequential` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드, API |
| `label` | `ai:stop` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `docs/ai-development.md` | 코드, API |
| `label` | `ai:manual-merge` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `docs/ai-development.md` | 코드, API |
| `label` | `preview` | GitHub 저장소 라벨 | `.github/scripts/ai-development.py`, `.github/workflows/ai-completion.yml`, `docs/ai-development.md` | 코드, API |
| `environment` | `ai-development` | GitHub 저장소 환경 | `.github/workflows/ai-completion.yml`, `.github/workflows/ai-development.yml`, `docs/ai-development.md`, `.github/workflows/check-ai-v2-environment.yml` | 코드 |
| `deployment-environment` | `production` | `.github/scripts/store-release.py` | `docs/release.md` | 코드 |
| `secret` | `AI_GITHUB_TOKEN` | `ai-development` 환경 시크릿 | `.github/workflows/ai-completion.yml`, `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `AI_OPENAI_API_KEY` | `ai-development` 환경 시크릿 | `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `AI_ANTHROPIC_API_KEY` | `ai-development` 환경 시크릿 | `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드 |
| `variable` | `AI_OPENAI_MODEL` | `ai-development` 환경 변수 | `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드 |
| `variable` | `AI_ANTHROPIC_MODEL` | `ai-development` 환경 변수 | `.github/workflows/ai-development.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `AI_STATE_KEY` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `AI_PUBLISH_TOKEN` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `AI_MERGE_TOKEN` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `OPENAI_API_KEY` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `secret` | `ANTHROPIC_API_KEY` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `variable` | `AI_CODEX_MODEL` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |
| `variable` | `AI_CLAUDE_MODEL` | `ai-development` 환경 설정 | `.github/workflows/check-ai-v2-environment.yml`, `docs/ai-development.md` | 코드 |

## 브랜치, 아티팩트, PR 본문 형식

한쪽이 만든 이름을 다른 쪽이 접두사나 정규식으로 찾습니다. `값`은 고정된 앞부분입니다.

| 종류 | 값 | 정의하는 곳 | 참조하는 곳 | 확인 |
| --- | --- | --- | --- | --- |
| `branch-prefix` | `ai/issue-` | `.github/scripts/ai-development.py` | `.github/workflows/ai-completion.yml` | 코드 |
| `artifact-prefix` | `release-bundle-` | `.github/workflows/dev-build.yml` | `.github/scripts/store-release.py` | 코드 |
| `artifact-name` | `deepNight-preview.zip` | `.github/workflows/cloud-sync-checks.yml` | `docs/release.md` | 코드, API |
| `zip-prefix` | `deepNight_` | `.github/scripts/store-release.py` | `.github/workflows/dev-build.yml` | 코드 |
| `pr-body-marker` | `Build artifact:` | `.github/workflows/dev-build.yml` | `.github/scripts/store-release.py`, `docs/release.md` | 코드 |

- `branch-prefix`: 스크립트가 `ai/issue-<이슈 번호>` 브랜치로 PR을 게시하고, 완료 워크플로가 같은 접두사의 CI 실행에만 반응합니다.
- `artifact-prefix`: 개발 빌드가 `release-bundle-<버전>` 아티팩트를 올리고, 릴리스 검증이 같은 이름 형식만 후보로 인정합니다.
- `zip-prefix`: 스크립트가 `deepNight_<버전>.zip`을 만들고, 개발 빌드가 같은 파일명으로 설치 ZIP을 보관합니다.
- `pr-body-marker`: 개발 빌드 요약이 안내한 `Build artifact: <ID>` 줄을 릴리스 PR 본문에서 찾습니다.

## 누적 실행 예약 식별자

- `AI_BUDGET_TOKEN`: 개발 및 완료 워크플로에서 `github.token`을 예약 기록에 전달하는 내부 환경 변수입니다. 별도 저장소 시크릿이 아닙니다.
- `deepnight-ai-budget:v1`: `.github/scripts/ai-development.py`의 예약 댓글 고정 표식입니다. 기존 `deep-night-ai-state` 상태 마커와 구분합니다.
- `approve_extra_attempt`, `APPROVE_EXTRA_ATTEMPT`, `REQUESTED_ISSUE`: 개발 워크플로의 명시적 추가 실행 승인 입력과 전달 변수입니다.
