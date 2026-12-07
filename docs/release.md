# Chrome 배포

[ai-gauge의 후보 검증 방식](https://github.com/han41858/ai-gauge/tree/dev/.github/workflows)을 참고합니다. 개발용 설치 ZIP과 Chrome 웹스토어에 제출하는 ZIP은 같은 파일입니다.

Chrome 웹스토어 제출은 워크플로의 `store` 잡에서 일시 중지했습니다. `main` 머지 후 릴리스 후보 확인은 실행됩니다. 실제 제출을 재개할 때는 해당 잡의 `false &&` 조건을 제거하고 배포 변수를 확인합니다.

## 최초 설정

1. 자동화 PR을 `main`에 반영한 뒤 그 커밋에서 `dev`를 만들고 기본 브랜치를 `dev`로 변경합니다. 일반 기능과 AI 개발 PR은 `dev`로 보냅니다. 기존 `ai-development` 환경의 허용 브랜치도 `dev`로 옮깁니다.
2. 아래 [브랜치 보호 설정](#브랜치-보호-설정)에 따라 `main`과 `dev`에 PR과 **동기화 테스트 및 빌드**를 요구합니다. `main`에는 **검증된 개발 ZIP 확인**도 필수입니다. 두 브랜치 모두 필수 승인 수는 0명입니다.
3. 자동화 PR 머지 후 첫 `main` push에서 **머지된 릴리스 후보 확인** 잡이 시작되는지 확인합니다. 이 첫 실행은 트리거만 확인합니다. dev 전환 후 배포 토글을 켜기 전에 실제 dev → main 머지로 후보 검증까지 시험합니다.
4. GitHub 환경 `chrome-web-store`를 만들고 `main`에서만 사용할 수 있게 제한합니다. 변수 `CWS_PUBLISHER_ID`와 `CWS_EXTENSION_ID`에는 기존 스토어 항목의 게시자·확장 ID를 씁니다.
5. Chrome Web Store API v2를 사용하도록 Google Cloud 프로젝트를 설정하고, 해당 항목의 게시 권한과 `https://www.googleapis.com/auth/chromewebstore` 범위를 가진 OAuth 자격 증명을 준비합니다. 환경 시크릿 `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`에 등록합니다.
6. 배포 환경 접근 범위와 기존 스토어 항목을 확인한 뒤 저장소 변수 `CWS_DEPLOY_ENABLED`를 `true`로 설정합니다. 심사 제출마다 승인하려면 환경 검토자를 지정합니다.

## 브랜치 보호 설정

- `main`은 활성 룰셋(ID `28919187`)에 [main.json](../.github/rulesets/main.json)을, `dev`는 활성 룰셋(ID `28919192`)에 [dev.json](../.github/rulesets/dev.json)을 적용합니다. 파일을 바꾼 뒤에는 저장소 관리자 권한으로 아래 명령을 실행해 같은 룰셋을 갱신합니다.
- 룰셋을 새로 만들어야 하면 **Settings → Rules → Rulesets → New ruleset → Import a ruleset**에서 해당 JSON을 가져온 뒤, 이 문서의 룰셋 ID를 새 ID로 바꿉니다.
- 두 브랜치 모두 PR, 리뷰 스레드 해결, **동기화 테스트 및 빌드** 통과가 필수입니다. 단독 유지보수를 위해 필수 승인 수는 0명이며 우회 주체는 지정하지 않습니다.
- `main`은 **검증된 개발 ZIP 확인** 통과를 추가로 요구합니다. 릴리스 PR은 이 저장소의 `dev`에서 열고 **Create a merge commit**으로 머지합니다. `dev`의 일반 작업 PR은 squash로, `main` → `dev`처럼 장기 브랜치 간 이력을 연결할 때는 merge commit으로 머지합니다.

```sh
gh api --method PUT repos/han41858/deep-night/rulesets/28919187 \
  --input .github/rulesets/main.json
gh api --method PUT repos/han41858/deep-night/rulesets/28919192 \
  --input .github/rulesets/dev.json
```

적용 후 Rulesets 화면에서 두 룰셋이 활성 상태이며 대상 브랜치와 필수 검사 이름이 파일과 일치하는지 확인합니다.

## 릴리스 절차

- `dev`에 반영하면 테스트와 린트 후 설치 ZIP을 생성합니다. 최초 Actions 실행의 생성 시각을 KST 기준 `YYYYMMdd_HHmmss`로 고정해 ZIP 이름과 manifest 버전에 사용합니다. 설치 ZIP과 배포 후보 아티팩트는 90일간 보관됩니다.
- **개발 설치 ZIP** 실행의 요약에서 설치용 ZIP을 받아 설치를 확인합니다. 요약에 표시된 `Build artifact: <ID>` 한 줄을 `dev` → `main` PR 본문에 붙입니다.
- 릴리스 PR과 머지 후 배포에서 아티팩트 출처, 성공한 `dev` 실행, 커밋, 소스 트리와 ZIP의 SHA-256을 확인합니다. 머지 후에는 후보 ZIP을 내려받아 그대로 제출합니다.
- 웹스토어가 공개 게시(`PUBLISHED`)를 확인한 뒤 `🔖 deepNight …` 주석의 버전 태그와 `🚀 deepNight …` GitHub 릴리스를 공개합니다. 심사 대기나 테스터 전용 게시 중에는 기존 공개 설치 ZIP을 유지합니다. 새 ZIP을 다시 내려받아 원본과 일치한 경우 이전 공개 설치 릴리스만 정리합니다.

## 실패와 재개

- OAuth 또는 사전 상태 확인에서 실패하면 원인을 해결하고 **Re-run failed jobs**로 다시 실행합니다. 이 시점에는 업로드 시도 기록이 없으므로 같은 검증 ZIP을 사용할 수 있습니다.
- 업로드 직전에 이 실행의 후보·대상·체크섬을 기록합니다. 기록이 있다면 Chrome이 같은 버전의 심사 대기 또는 게시를 확인할 때만 이어서 처리합니다. 제출 상태가 불분명하면 대시보드에서 직접 확인합니다. 업로드되지 않았음을 확인한 경우 운영자가 같은 후보의 ZIP과 SHA-256을 대조한 뒤 대시보드에서 수동 제출하고 기존 Actions 실행을 재실행할 수 있습니다.
- Chrome 심사가 끝나면 같은 실행의 **Re-run all jobs**로 게시 상태를 확인합니다. 기존 제출을 다시 보내지 않으며 공개 게시가 확인되면 GitHub 릴리스를 만듭니다. Actions 재실행 기간이 지나면 운영자가 대시보드와 원본 ZIP을 직접 대조합니다. 첫 운영 전 웹스토어에 접근하지 않는 시험에서 테스트 파일을 아티팩트로 올리고, 같은 run의 재실행에서 이전 시도 파일을 조회할 수 있는지 확인합니다. 단계적 출시로 채널 버전이 다르면 자동 공개는 보류됩니다. 여러 릴리스 PR은 한 건씩 머지합니다.
- GitHub 릴리스 단계만 실패하면 **Re-run failed jobs**로 재개합니다. 태그가 같은 커밋을 가리키고 ZIP의 바이트가 일치하면 기존 결과를 사용합니다.
- API 요청 및 응답 필드는 [Chrome Web Store API v2 공개 Discovery 스키마](https://github.com/googleapis/google-api-go-client/blob/main/chromewebstore/v2/chromewebstore-api.json)와 대조했습니다.
