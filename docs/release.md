# Chrome 배포

[ai-gauge의 후보 검증 방식](https://github.com/han41858/ai-gauge/tree/dev/.github/workflows)을 참고합니다. 개발용 설치 ZIP과 Chrome 웹스토어에 제출하는 ZIP은 같은 파일입니다.

## 최초 설정

1. 자동화 PR을 `main`에 반영한 뒤 그 커밋에서 `dev`를 만들고 기본 브랜치를 `dev`로 변경합니다. 일반 기능과 AI 개발 PR은 `dev`로 보냅니다. 기존 `ai-development` 환경의 허용 브랜치도 `dev`로 옮깁니다.
2. `main`은 직접 푸시를 막고 승인과 **검증된 개발 ZIP 확인** 검사를 요구합니다. 릴리스 PR은 이 저장소의 `dev`에서 열고 **Create a merge commit**으로 머지합니다. 워크플로 소유자와 배포 담당자의 리뷰를 지정합니다.
3. GitHub 환경 `chrome-web-store`를 만들고 `main`에서만 사용할 수 있게 제한합니다. 변수 `CWS_PUBLISHER_ID`와 `CWS_EXTENSION_ID`에는 기존 스토어 항목의 게시자·확장 ID를 씁니다.
4. Chrome Web Store API v2를 사용하도록 Google Cloud 프로젝트를 설정하고, 해당 항목의 게시 권한과 `https://www.googleapis.com/auth/chromewebstore` 범위를 가진 OAuth 자격 증명을 준비합니다. 환경 시크릿 `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`에 등록합니다.
5. 배포 환경 접근 범위와 기존 스토어 항목을 확인한 뒤 저장소 변수 `CWS_DEPLOY_ENABLED`를 `true`로 설정합니다. 심사 제출마다 승인하려면 환경 검토자를 지정합니다.

## 릴리스 절차

- `dev`에 반영하면 테스트와 린트 후 설치 ZIP을 생성합니다. 최초 Actions 실행의 생성 시각을 KST 기준 `YYYYMMdd_HHmmss`로 고정해 ZIP 이름과 manifest 버전에 사용합니다. 설치 ZIP과 배포 후보 아티팩트는 90일간 보관됩니다.
- **개발 설치 ZIP** 실행의 요약에서 설치용 ZIP을 받아 설치를 확인합니다. 요약에 표시된 `Build artifact: <ID>` 한 줄을 `dev` → `main` PR 본문에 붙입니다.
- 릴리스 PR과 머지 후 배포에서 아티팩트 출처, 성공한 `dev` 실행, 커밋, 소스 트리와 ZIP의 SHA-256을 확인합니다. 머지 후에는 후보 ZIP을 내려받아 그대로 제출합니다.
- 웹스토어가 심사 대기 또는 게시 완료 상태를 반환하면 `🔖 deepNight …` 주석의 버전 태그와 `🚀 deepNight …` GitHub 릴리스를 공개합니다. 새 ZIP이 첨부된 것을 확인한 후 기존 형식의 설치 ZIP 릴리스만 정리합니다. 소스 태그는 버전 추적에 사용합니다.
- 더 최신인 스토어 버전, 진행 중인 심사, 버전을 확인할 수 없는 업로드를 감지하면 대시보드에서 상태를 확인해야 합니다. 업로드나 제출이 불분명한 실행은 재시도로 중복 제출되지 않도록 차단합니다. 웹스토어의 심사 승인과 실제 게시 시각은 대시보드에서 확인합니다.
