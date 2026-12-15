# COSCO 부산 → 함부르크

GitHub Actions에서 COSCO의 Excel 원본을 받고 노션 ‘선사 스캐쥴’ DB에 첨부합니다.
정상 첨부한 날에는 서울 날짜로 한 행을 저장합니다. 같은 날 다시 성공하면 그 행의 첨부 파일을 교체합니다.

## 설치 및 수동 확인

1. ZIP을 풀어 `cosco-schedule.mjs`와 `.github/workflows/cosco-schedule.yml`을 비공개 저장소의 기본 브랜치에 추가합니다. 숨김 폴더인 `.github`도 포함해야 합니다.
2. 노션의 내부 연동에 해당 DB를 연결합니다. 연동에는 콘텐츠 읽기, 삽입, 업데이트 권한이 필요합니다. GitHub 저장소의 Settings → Secrets and variables → Actions → Secrets에 `NOTION_TOKEN`을 등록합니다.
3. Actions → COSCO 부산 → 함부르크 → Run workflow에서 `check-notion`으로 DB 접근을 확인하고, `download-only`로 COSCO Excel 다운로드를 검사합니다.
4. 두 검사에 성공하면 `full`로 실행하고 노션의 ‘파일과 미디어’ 열에 원본이 첨부됐는지 확인합니다. 그다음 같은 GitHub 설정의 Variables에 `COSCO_SCHEDULE_ENABLED`를 `true`로 추가합니다. 예약 실행은 매일 오전 9시 10분(한국시간)입니다.

## COSCO 사이트 확인

사용자가 제공한 글로벌 결과 URL을 기본값으로 사용합니다. 해당 페이지는 확인 당시 사이트 오류를 반환했습니다. 검색 입력창, 도시 선택 항목, 다운로드 버튼의 기본 선택자는 가정이며 실제 페이지에서 검증이 필요합니다. 입력창이 다른 페이지에 있으면 실제 검색 화면 URL을 `COSCO_URL`로 지정합니다. 필요한 항목만 Actions의 Variables로 지정할 수 있습니다.

| 변수 | 지정할 요소 |
| --- | --- |
| `COSCO_ORIGIN_INPUT` | 출발지 입력창 |
| `COSCO_DESTINATION_INPUT` | 도착지 입력창 |
| `COSCO_ORIGIN_OPTION` | 부산 자동완성 항목 |
| `COSCO_DESTINATION_OPTION` | 함부르크 자동완성 항목 |
| `COSCO_SEARCH_BUTTON` | 항로 조회 버튼 |
| `COSCO_EXPORT_BUTTON` | 조회 결과의 엑셀 다운로드 버튼 |

각 선택자는 Playwright locator 문자열입니다. 실제 페이지에서 항로 선택, 조회 기간 기본값, 다운로드 파일을 확인한 후 예약을 켭니다. 사이트 오류 또는 다운로드 실패 시 해당 실행은 실패로 표시됩니다.
