# Chrome 배포

[ai-gauge의 후보 검증 방식](https://github.com/han41858/ai-gauge/tree/dev/.github/workflows)을 참고합니다. 개발용 설치 ZIP과 Chrome 웹스토어에 제출하는 ZIP은 같은 파일입니다.

GitHub Actions에서 설치 ZIP을 생성하고 검증합니다. 웹스토어 업로드와 심사 제출은 개발자 대시보드에서 진행합니다.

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
- 릴리스 PR은 아티팩트 출처, 성공한 `dev` 실행, 커밋과 소스 트리를 확인하고, 후보 ZIP 구조와 SHA-256을 검증합니다. `main` 머지 후에는 릴리스 후보 출처와 소스 트리를 다시 확인합니다.
- 머지 후 PR에 연결한 **개발 설치 ZIP** 실행에서 검증한 ZIP을 내려받습니다. 업로드 전에 내려받은 ZIP의 SHA-256을 실행 요약에 표시된 값과 대조합니다. [Chrome 웹스토어 개발자 대시보드](https://chrome.google.com/webstore/devconsole)의 deepNight 항목에 업로드하고 심사에 제출합니다.
- 웹스토어 게시가 완료되면 GitHub **Actions → Chrome 웹스토어 게시 완료 기록 → Run workflow**에서 기본 브랜치를 선택하고, 해당 릴리스 PR의 `main` 머지 커밋 SHA를 입력합니다. 워크플로는 PR에 연결한 ZIP의 버전으로 `v<버전>` 태그와 `production` 배포 성공을 기록합니다. GitHub Release도 게시하고 가장 높은 게시 버전을 Latest로 표시합니다. 다시 실행하면 같은 태그·배포·Release를 재사용하며, 과거 버전을 실행해도 최신 버전이 바뀌지 않습니다. 실행 요약에서 태그, Deployment ID 및 Release 링크를 확인할 수 있습니다. 정리된 과거 버전은 Release 링크 대신 만들지 않은 사유가 표시됩니다.
- Release 게시에 성공하면 워크플로가 만든 이전 Release와 그 태그를 삭제해 가장 높은 버전 1개만 남깁니다. 정리 대상은 태그가 `v<버전>` 형식이고 제목이 `🚀 deepNight <버전>`이며 `github-actions[bot]`이 게시한 Release와 그 태그입니다. Tag는 자동화가 생성한 명시적 표식이 있는 annotated tag로 확인되고 정리 직전에도 동일 객체인 경우에만 삭제합니다. 기존 lightweight tag와 출처가 불확실한 태그는 자동 Release를 정리하더라도 보존합니다. 기존 태그를 재사용할 때 표식을 추가하지 않습니다. 직접 만든 Release와 태그, 원작(nightTab)의 태그, Release가 없는 태그, 초안·사전 릴리스는 삭제하지 않습니다. `production` Deployment 기록은 삭제하지 않습니다.
- 버전 순서로 최신을 판정하므로 과거 버전을 실행해도 자신보다 높은 버전의 Release와 태그는 삭제하지 않습니다. 더 높은 버전의 자동 Release가 있으면 과거 버전의 Release는 새로 만들지 않고 태그와 Deployment 기록만 남깁니다. 과거 버전의 자동 Release가 이미 있으면 그 Release를 삭제하고, 태그는 위의 표식 및 객체 대조 조건을 충족할 때만 삭제합니다.
- 정리에 실패하면 **이전 Release와 Tag 정리** 단계가 실패로 표시되고 남은 항목이 실행 요약에 표시됩니다. Deployment 기록과 삭제하지 못한 항목은 그대로 남으므로 워크플로를 다시 실행하거나 남은 항목을 직접 삭제합니다. Release만 삭제되고 남은 태그는 다시 실행해도 자동 정리되지 않습니다. 직접 삭제하기 전에 자동 생성 출처와 삭제 필요성을 확인합니다. 출처 미확인 또는 수동 생성 태그는 보존합니다.
- 게시 기록 워크플로는 빌드 생성 후 90일 보존 기간 내에 실행합니다. 아티팩트가 만료되거나 삭제되면 원본 ZIP 버전을 확인할 수 없어 기록에 실패합니다.
- GitHub에도 설치 ZIP을 공개하려면 워크플로가 게시한 Release에 검증한 ZIP을 첨부합니다. 새 Release의 노트에는 검증된 빌드 링크가 포함됩니다. 첨부한 ZIP은 다음 버전을 게시하면 Release와 함께 삭제됩니다.

## 검증 실패 시

- PR을 열어 둔 동안 `dev`가 바뀌면 최신 커밋의 성공한 **개발 설치 ZIP** 실행에서 후보 ID를 가져와 PR 본문의 `Build artifact:` 줄을 갱신합니다.
- 후보 아티팩트가 만료된 경우 `dev`에서 **개발 설치 ZIP**을 다시 실행하고 새 후보 ID로 릴리스 PR의 `Build artifact:` 줄을 갱신합니다.

## PR 설치 ZIP

`cloud-sync-checks.yml`은 같은 저장소에서 기본 브랜치로 제출한 `ai/issue-*` PR의 현재 HEAD를 체크아웃해 `deepNight-preview.zip`을 게시합니다. 개발 빌드와 동일한 패키징 절차를 사용합니다. 설치 링크는 해당 PR CI 실행의 Job Summary에서 확인할 수 있습니다. 릴리스 후보 선택은 기존에 검증된 dev 푸시 빌드를 사용합니다.

AI PR의 ZIP 작업이 실패하면 필수 검사 Job이 성공했어도 공통 엔진은 CI 실패로 처리합니다. 현재 HEAD의 `Cloud Sync 검증` 실행에서 `AI PR 설치 ZIP` 실패 원인을 확인하고 해당 실행을 다시 실행하세요.
