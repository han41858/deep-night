# deepNight AI 개발 시범 운영

[ai-native 지침](https://github.com/han41858/ai-native/blob/39e7a7f1442fdef809cc8aca5f1c90cc8f065bde/docs/ai-automation.md)에 따라 승인된 Issue를 구현하고, 격리 검증과 독립 리뷰를 거쳐 Draft PR을 엽니다. 작업 기준과 PR 대상은 `main`입니다. GitHub 저장소 ID로 실행 대상을 확인하고 API와 PR 게시에는 실행 시점의 저장소 이름을 사용합니다. 머지, Issue 종료, 웹 배포와 Chrome 웹 스토어 게시에는 기존 승인 절차가 적용됩니다.

## 저장소 설정

1. GitHub **Settings → Environments**에서 `ai-development`를 만들고 배포 브랜치를 `main`으로 제한합니다. 보호 설정을 지원하는 경우 환경 승인자를 지정합니다. 후보 브랜치와 포크의 워크플로에 이 환경을 허용하지 않습니다.
2. 환경 시크릿에 `AI_OPENAI_API_KEY`, `AI_ANTHROPIC_API_KEY`, `AI_GITHUB_TOKEN`을 설정합니다. 게시 토큰은 이 저장소로 범위를 제한한 전용 봇 계정의 자격 증명을 사용합니다. Contents 및 Pull requests 쓰기, 순차 상태 기록을 위한 Issues 쓰기, CI와 협업자 권한 조회 권한이 필요합니다. 조율 댓글과 커밋 작성자 정보에는 이 토큰의 GitHub 사용자 계정을 사용하므로 같은 전용 계정을 유지합니다.
3. 환경 변수 `AI_OPENAI_MODEL`과 `AI_ANTHROPIC_MODEL`에 각각 Responses API 모델과 Claude Messages API 모델 ID를 지정합니다.

## 라벨과 실행 범위

| 라벨 | 동작 |
| --- | --- |
| `ai:develop` | 개발을 승인합니다. Codex가 개발하고 Claude가 리뷰합니다. |
| `ai:develop:claude` | 개발을 승인합니다. Claude가 개발하고 Codex가 리뷰합니다. 두 개발 라벨이 함께 있으면 Claude를 개발자로 사용합니다. |
| `ai:stop` | 실행을 막습니다. 실행 중 추가하면 다음 승인 확인 단계에서 멈춥니다. |
| `ai:sequential` | 상위 Issue에서 네이티브 하위 Issue를 순서대로 조율합니다. 개발 승인과 머지 권한은 하위 작업별로 확인합니다. |

Issue에 기존 동작, 변경 범위, 완료 조건과 수정 승인 파일을 적습니다. 경로는 다음과 같이 백틱으로 감싼 한 줄에 적습니다.

```text
AI paths: `src/component/cloudSync/storage.mjs,test/cloudSync.test.mjs`
```

관리자 또는 관리 권한이 있는 유지보수 담당자가 개발 라벨을 추가하면 실행됩니다. Claude를 개발자로 쓰려면 첫 승인에 `ai:develop:claude`를 사용합니다. 관리자는 **Actions → AI 개발 시범 운영 → Run workflow**에서 `main`과 Issue 번호를 입력해 수동으로도 실행할 수 있습니다. 수동으로 하위 Issue를 지정할 때는 수정 승인 경로를 직접 입력할 수 있습니다.

기존에 추적되는 `src/`·`docs/` 텍스트 파일과 `test/cloudSync.test.mjs` 중 최대 다섯 개를 수정할 수 있습니다. 새 파일, 이동·삭제, 확장 권한과 매니페스트, 의존성, GitHub 설정 및 자동화 파일은 사람이 별도로 처리합니다. 선택한 소스와 Issue는 모델 제공자에게 전달됩니다. 비밀이나 개인정보를 Issue에 붙여넣지 않습니다. 외부 작성자의 Issue는 실행 승인 전에 의도와 수정 범위를 확인하고, 생성된 Draft PR의 코드는 머지 전에 사람이 검토합니다.

## 순차 실행

1. 상위 Issue에는 `ai:sequential`만 부여하고, GitHub의 **Sub-issues**로 등록한 직접 하위 Issue를 순서대로 놓습니다. 각 하위 Issue는 자체 개발 승인 라벨과 수정 경로를 갖습니다. 본문의 링크, 중첩 하위 Issue, 저장소 밖 선행 작업은 이 흐름으로 처리하지 않습니다.
2. 전용 봇의 상위 댓글 하나에 확정한 하위 순서와 선행 관계, 진행 상태, 각 PR의 독립 리뷰 대상 HEAD를 기록합니다. 다음 이슈가 미승인·중단 상태이면 대기합니다. 순서에 맞지 않는 명시적 선행 관계나 계획 변경은 사람이 확인합니다.
3. 선행 PR의 **해당 HEAD 독립 리뷰와 Cloud Sync CI 통과, `main` 실제 머지**가 확인된 뒤 다음 작업을 시작합니다. 선행 Issue가 닫히기만 했거나 리뷰 이후 HEAD가 바뀌면 다음 작업을 진행하지 않습니다. 동일 저장소의 작업 PR 머지 이벤트에서 다음 차례를 확인합니다.
4. 승인된 순서나 선행 관계가 바뀌면 관리자가 상위 Issue를 대상으로 워크플로를 수동 실행하고 `confirm_plan`을 선택합니다. 작업 브랜치가 남은 상태에서 게시가 중단됐으면 기존 PR과 작업 브랜치를 먼저 확인합니다. 모든 하위 PR의 머지를 확인한 뒤 상위 완료 조건과 Issue 종료는 사람이 확인합니다.

## 검증 및 복구

실행당 모델별 호출 한 번과 워크플로 타임아웃을 둡니다. 수정안은 네트워크와 자격 증명이 없는 컨테이너에서 린트, 테스트, 저장 용량 측정표 및 빌드를 검증합니다. 테스트 변경 시 기준 테스트도 따로 실행합니다. 독립 리뷰에서 통과한 동일한 후보만 `ai/issue-<번호>` 브랜치에 게시합니다.

실행 중 승인 철회, Issue 수정, `main` 변경, 기존 작업 브랜치 발견, 실패한 검증 또는 리뷰는 Job Summary에서 확인할 수 있습니다. 게시 결과가 불확실하면 브랜치와 PR의 실제 상태를 먼저 확인합니다. 이미 게시된 수정안은 같은 PR에서 보완하고 새 HEAD를 다시 검증·리뷰합니다. 현재 시범 워크플로는 변경된 HEAD의 리뷰를 자동 갱신하지 않으므로 순차 진행에 사람 확인이 필요합니다.

로컬 검증은 `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py'`로 실행합니다. 환경 보호, 토큰 권한, 모델 호출, Draft PR 이후 PR CI와 순차 재개는 환경 설정 후 작은 승인 작업에서 종단간 확인합니다.
