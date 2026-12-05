# deepNight AI 개발 시범 운영

[ai-native 지침](https://github.com/han41858/ai-native/blob/39e7a7f1442fdef809cc8aca5f1c90cc8f065bde/docs/ai-automation.md)에 따라 작은 Issue 한 건에서 Codex 구현, 격리 검증, Claude 독립 리뷰, Draft PR 생성까지 수행합니다. 작업 기준과 PR 대상은 `main`입니다. GitHub 저장소 ID로 실행 대상을 확인하고, API와 PR 게시에는 실행 시점의 저장소 이름을 사용합니다. 머지, Issue 종료, 웹 배포와 Chrome 웹 스토어 게시의 기존 승인 절차를 사용합니다.

## 저장소에서 한 번 설정

1. GitHub **Settings → Environments**에서 `ai-development`를 만들고 배포 브랜치를 `main`으로 제한합니다. 보호 설정을 지원하는 경우 환경 승인자를 지정합니다. 후보 브랜치와 포크의 워크플로에 이 환경을 허용하지 않습니다.
2. 환경 시크릿으로 `AI_OPENAI_API_KEY`, `AI_ANTHROPIC_API_KEY`, `AI_GITHUB_TOKEN`을 설정합니다. 게시 토큰은 이 저장소만 접근하는 전용 봇의 자격 증명을 사용합니다. 코드 게시와 PR 작성에는 Contents 및 Pull requests 쓰기, 사전 검사에는 Issues와 협업자 권한 조회가 필요합니다. 모델 키나 게시 자격 증명을 저장소 파일이나 Issue에 붙여넣지 않습니다.
3. 환경 변수 `AI_OPENAI_MODEL`과 `AI_ANTHROPIC_MODEL`에 각각 사용할 Responses API 모델과 Claude Messages API 모델 ID를 지정합니다. 제공자가 지원하는 모델 ID와 사용량 한도를 확인합니다.
4. Issue 실행 승인용 `ai:approved`와 중단용 `ai:stop` 라벨을 만듭니다. 관리자만 라벨로 실행을 승인하고 워크플로를 시작하는 운영 절차를 사용합니다. 일반 Issue 작성만으로 실행하지 않습니다.

## 실행

- Issue에 기존 동작, 변경 범위, 완료 조건을 적습니다. 다른 Issue에 의존하거나 하위 Issue를 묶는 작업은 사람이 먼저 분리합니다.
- 관리자가 **Actions → AI 개발 시범 운영 → Run workflow**에서 `main`, 승인된 Issue 번호, 쉼표로 구분한 수정 승인 경로를 선택합니다. 예시는 `src/component/cloudSync/storage.mjs,test/cloudSync.test.mjs`입니다.
- 기존에 추적되는 `src/`·`docs/` 텍스트 파일과 `test/cloudSync.test.mjs` 중 최대 다섯 개를 수정할 수 있습니다. 새 파일, 이동·삭제, 권한과 매니페스트, 의존성, GitHub 설정 및 자동화 파일은 사람이 별도로 처리합니다.
- 실행당 모델별 호출 한 번과 워크플로 타임아웃을 둡니다. 모델 응답은 정해진 구조의 파일 편집 결과로만 사용합니다. 선택한 공개 저장소 소스와 공개 Issue가 모델 제공자에게 전달되므로, 승인 전에 Issue와 선택 파일에 포함된 데이터를 확인합니다.
- 후보 검증은 네트워크와 자격 증명이 없는 컨테이너에서 린트, 테스트, 저장 용량 측정표 및 빌드를 실행합니다. 테스트 변경 시 기준 테스트도 따로 실행합니다. 독립 리뷰에서 통과한 동일한 후보만 `ai/issue-<번호>`에 새 브랜치로 게시합니다. PR의 실제 CI 결과와 병합 여부를 사람이 확인합니다.

## 중단과 재실행

실행 중 승인 철회, Issue 수정, `main` 변경, 기존 작업 브랜치 발견, 실패한 검증 또는 리뷰는 Job Summary에 중단 단계로 남습니다. 게시 결과가 불확실하면 브랜치와 PR의 실제 상태를 먼저 확인합니다. 이미 게시된 수정안은 같은 PR에서 사람이 보완하고 새 HEAD를 다시 검증·리뷰합니다. 자동 수정 반복, 큐, 자동 머지 및 Issue 종료는 시범 범위에서 제외합니다.

로컬 검증은 `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py'`를 실행합니다. CI의 모의 테스트와 실제 환경의 상태는 구분합니다. 환경 보호, 토큰 권한, 모델 호출, Draft PR 이후 GitHub CI 이벤트까지 확인하는 첫 종단간 검증은 설정 후 작은 승인 Issue에서 진행합니다.
