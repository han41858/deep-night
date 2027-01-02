# deepNight AI 자동 개발

현재 호출부는 [공통 엔진 v3](https://github.com/han41858/ai-dev-workflows/tree/81cbdb8d935892f7d87a18806422a94eb80a1d64e86dd64b17ec24d0799588c7)를 사용합니다. 기본 브랜치는 `dev`이며, 검증 이미지, 편집 허용·보호 경로, CI, ZIP과 운영 한도는 `.github/ai-development.json`에서 관리합니다.

- 신규 개발 승인에는 `ai:develop`을 사용합니다. 모델 프로필을 생략하면 신규 승인은 `adaptive`로 기록되고 OpenAI 키를 사용합니다. GitHub의 `ai-development` 환경에서 상태 기록에는 `AI_STATE_KEY`, 게시·머지에는 `AI_GITHUB_TOKEN`, 신규 OpenAI 호출에는 `OPENAI_API_KEY`를 사용합니다. 복귀에 필요한 이전 시크릿·변수는 보존합니다.
- **AI 자동 개발**은 개발·독립 리뷰, 기준 확인·머지, 머지 결과 대조·기준 갱신을 순서대로 실행합니다. `preview`는 현재 HEAD의 설치 ZIP 확인을, `ai:manual-merge`는 수동 머지를 기다립니다. `ai:stop`은 중단에 사용하고, 순차 작업은 `ai:sequential`과 각 하위 이슈의 승인을 따릅니다.
- **AI 후속 작업 대조**는 이슈 변경과 `ai:stop` 제거, 보호된 `dev` 갱신, 개발·필수 CI 완료, 저장소 신호 및 수동 실행을 처리합니다. 서명된 상태, 필수 CI, Ruleset과 유지보수자의 승인 조건을 확인합니다. 운영 사용법과 재개 입력은 [v3 운영 지침](https://github.com/han41858/ai-dev-workflows/blob/81cbdb8d935892f7d87a18806422a94eb80a1d64e86dd64b17ec24d0799588c7/docs/operations.md)과 [문제 해결](https://github.com/han41858/ai-dev-workflows/blob/81cbdb8d935892f7d87a18806422a94eb80a1d64e86dd64b17ec24d0799588c7/docs/troubleshooting.md)을 따릅니다.
- 독립 리뷰는 `test/cloudSyncStorageBench.mjs`를 읽을 수 있습니다. 편집 보호, **Cloud Sync 검증**과 확장 빌드, `dev` 검증과 `main` 배포 분리는 유지합니다.

### 적용과 복귀

반영 직전에 진행 중인 동작, 대기열, 열린 AI PR과 미게시 체크포인트를 확인합니다. 구형 승인 작업이 남아 있으면 기존 호출부에서 먼저 마무리합니다. 복귀가 필요하면 진행 중인 인계를 먼저 정리하고 전환 PR의 세 호출부와 엔진 SHA를 함께 복원합니다. 설정까지 함께 바꾼 후속 작업이 있다면 같은 시점으로 복원하고 해당 버전의 호환성 검사를 실행합니다. 환경의 기존 키와 모델 변수, 서명 기록은 유지합니다. [공통 엔진 전환·복귀 지침](https://github.com/han41858/ai-dev-workflows/blob/81cbdb8d935892f7d87a18806422a94eb80a1d64e86dd64b17ec24d0799588c7/docs/updates.md)

이전 실행기·키·복구 정보는 [자동 개발 운영 기록](ai-development-history.md)과 [v2 전환 기록](ai-v2-cutover.md)에 보관합니다.
