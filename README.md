# NovelEPUB — TXT → EPUB3 변환기

> 소설 TXT 파일을 EPUB3 전자책으로 변환하는 **순수 프론트엔드 SPA**.  
> 파일이 서버로 전송되지 않으며, 모든 처리가 브라우저 안에서 완결됩니다.

🌐 **데모**: [novel2epub.pages.dev](https://novel2epub.pages.dev)

---

## ✨ 주요 기능

### 📖 TXT → EPUB3 변환
- 단일/다중 TXT 파일 드래그&드롭 업로드
- **79종 챕터 패턴 + 18종 키워드 자동 감지** (제N화, Chapter N, 〈N화〉, [EP.N], 숫자만 등) — 패턴 정의는 `parser.js` 단일 소유
- **권 > 화 2단계 계층 목차**: `1권`·`제2부`·`Vol.3` 제목 또는 `1부 3화` 형식을 감지해 nav.xhtml / toc.ncx를 자동 중첩
- **시리즈 메타데이터**: 파일명 `작품 3권.txt`에서 시리즈·권 번호 자동 추출 → EPUB3 `belongs-to-collection` + `calibre:series` 기록 (리더기 서재에서 권별로 묶임)
- **EPUB3 표준 준수**: `dcterms:modified`, OCF 표준 `container.xml`, 출판사 설정 반영 — 테스트 EPUB 전부 **epubcheck 0 오류**
- **유사 목차 후보 즉시 검색**: TXT를 넣는 즉시 목차 자동 감지 후, 패턴 프리셋 전체를 점수화(빈 줄 감싸기·번호 연속성)해 상위 후보 칩 표시 — 클릭 한 번으로 전환
- **이미지 표지 자동 매칭**: TXT와 이미지를 함께 선택·드롭·붙여넣기하면 파일명 유사도(바이그램 Dice + 포함 관계)로 가장 비슷한 이미지를 표지로 연결 (직접 지정한 표지는 보호)
- **원문 그대로의 챕터 제목**: 매칭은 정규화 문자열로, 표시는 원문으로 (`제1화 만남`·`[EP.1] 제목` 보존), 전각 숫자(`제１화`) 인식
- **본문 번호 목록 오탐 방지**: `1. 검` / `2. 방패`처럼 이어지는 목록 줄은 챕터로 잡지 않음
- **패턴 없는 TXT 페이지 분할**: 챕터 패턴·키워드가 하나도 없으면 200~500줄 단위 페이지로 자동 분할
- **변환 리포트**: 결과 카드에 단계별 소요시간 스파크라인 + 화수 도약·짧은 챕터·패턴 미감지·삽화 매핑 실패 경고
- **변환 결과 신뢰 (Phase 34)**
  - **EPUB 구조 검사**: 변환 직후 만든 파일을 다시 열어 mimetype·container·OPF 메타·manifest·media-type·spine·nav·XML 형식·내부 참조 9항목 확인 (EPUBCheck 전체 검사는 아님 — CI가 담당)
  - **실제 미리보기**: 변환 후 미리보기는 EPUB 안 XHTML·CSS·이미지·글꼴을 그대로 iframe에 (스크립트 실행 없음), 기기 틀 4종
  - **본문 정리 전후 비교**: 설정 탭에서 켠 정리 옵션이 불러온 파일의 어느 줄을 어떻게 바꾸는지 챕터별로
- **본문 정리 (Phase 13)** — 설정 탭, 변환·일괄 변환·챕터 미리보기 공통 적용
  - **줄바꿈 병합**: 일정 글자 수마다 끊긴 텍본을 문단으로 복원 (고정 폭이 감지될 때만, 글자/단어 단위 자동 구분, 말줄임표 경계 처리)
  - **기호 정리**: `...`·`. . .`·`‥` → `…`, 따옴표 스타일 통일(둥근 “ ” / 곧은 " · 「」『』 포함)
  - **맞춤법 자동 수정 (Phase 41)**: 내장 사전 25개 규칙으로 확실한 표기 실수만 고침(`됬→됐` · `몇일→며칠` · `역활→역할` · `금새→금세` · `왠일→웬일` · `곰곰히→곰곰이` 등). 외부 검사기·AI 호출 없음
    - 말투로 일부러 쓸 수 있는 `할께→할게` · `어떻해→어떡해` · `내노라→내로라`(무협 고어)는 **서술에서만** 고치고 대사는 그대로 — 대사 = 따옴표(`“” ‘’ 「」 『』 " '`)·채팅/시스템 창(`[]` `【】`) 안, 여러 줄에 걸친 대사 포함 · 챕터 제목은 바꾸지 않음
    - 정상 문장(`칠월께` · `선생님께` · `라울께 보고` · `몇일까?` · `하지는 않되` · `지역활동` · `금새가 비싸다`)은 건드리지 않음 · '고치지 않을 표기' 입력란(쉼표·공백 구분, `할께`처럼 원문 표기로 적어도 됨) · 전후 비교 머리줄에 `맞춤법 N곳 (됬→됐 12 · …)`
  - **장면 구분선**: `* * *`·`◇◇◇`·`----` 줄 → EPUB `<hr class="scene"/>` (⁂ 표시)
  - **잡음 줄 제외**: 작가의 말·후기(챕터 뒤쪽 절반부터 끝까지), 선작·추천 부탁, URL·출처, 공지·휴재 안내 + 사용자 정규식
- **UX (Phase 16)**
  - **앱 설치**: 브라우저 주소창의 설치 버튼으로 앱처럼 설치 — 설치 후 .txt 파일을 NovelEPUB으로 바로 열기(Chrome·Edge 데스크톱)
  - **작업 복원**: TXT·편집한 목차·제목/작가·표지를 자동 저장, 새로고침·탭 닫힘 후 다시 열면 이어서 할지 확인
  - **기기별 미리보기**: 미니 리더를 폰·태블릿·6인치 전자잉크 화면 비율로 전환 (EPUB 여백 반영)
  - **접근성**: 아이콘 버튼 이름, 진행률 progressbar, 알림 status, 모달 포커스 이동·Tab 순환·Esc·닫으면 원래 위치로, 스킨 견본 키보드 조작
- **커스텀 폰트 서브셋 (Phase 22)**: 책에 쓰인 글자만 남겨 폰트 용량을 줄임 — 예) Noto Sans CJK KR 15.7MB → 359KB (8.6MB 장편, 2,484자, 약 0.2초). HarfBuzz WebAssembly(`lib/harfbuzz-subset.wasm`)를 커스텀 폰트를 쓸 때만 받아옴. TTF·OTF만, WOFF·WOFF2와 '서브셋 금지' 폰트는 원본 그대로, 실패해도 원본으로 변환 계속. 설정 '쓰인 글자만 포함'(기본 켜짐), 편집 탭은 원본 폰트로 다시 서브셋
- **EPUB 호환 (Phase 14)**
  - **커스텀 폰트 파일 분리**: `style.css`의 수 MB짜리 data URI 대신 `OEBPS/Fonts/custom_font.*` + manifest(`font/ttf` 등) 등록
  - **landmarks**: 리더기의 '표지로'·'처음부터 읽기' 위치 (`epub:type="cover"`·`bodymatter`, '서문' 제외)
  - **접근성 메타데이터**: `schema:accessMode`·`accessModeSufficient`·`accessibilityFeature`·`accessibilityHazard`·`accessibilitySummary`
  - **리더기 프로필**: 기본·리디북스·Apple Books·Kobo·Kindle·Google Play 북 — 표지 최대 높이, 다크 모드 기본색 CSS 포함 여부, 삽화 JPG 강제
  - BMP·TIFF·AVIF·HEIC 삽화는 'JPG 변환' 설정과 무관하게 항상 JPG로 변환 (EPUB 3 핵심 이미지 형식만 포함)
- **변환 전 검수 리포트 (Phase 13)**: 목차 위에 누락 화수·중복 번호·빈/짧은/긴 챕터를 모아 표시, 항목을 누르면 해당 목차로 이동
- **인코딩 직접 지정 (Phase 13)**: 파일 목록의 인코딩 선택 상자에서 자동 감지 결과를 UTF-8·EUC-KR·UTF-16LE/BE로 바꿔 다시 읽기 (직접 지정 시 자동 보정 생략)
- 커스텀 정규식 직접 입력 및 복수 패턴 OR 결합
- **간격 분할 v2 (Phase 40)** — 경계를 하나씩 정하지 않고 전체를 한 번에 맞춤 (변환 탭·일괄 변환 공용 엔진)
  - 위치 기준이 줄 수 → **글자 수** (대사가 많은 화는 줄이 많아 줄 수로 나누면 시작점부터 어긋남)
  - 후보 줄 가운데 '경계 점수 합 − 화 길이가 평균에서 벗어난 정도'가 가장 큰 조합을 **동적 계획법**으로 고름 — 앞의 오차가 뒤로 쌓이지 않음
  - 정규식 목록 밖 제목을 **파일 안에서 찾음**: 같은 모양으로 1, 2, 3…이 흐르는 줄(`◈ 7 ◈`) · 화수만큼 고르게 반복되는 구분선·작품명 머리줄 · 이 파일에서 드문 길이의 빈 줄 · 프롤로그·외전·작가의 말·공지·N권. 본문 속 `1화` 언급·번호 목록·장면 전환 `***`은 제외
  - 정규식 제목 줄 수가 화수와 정확히 맞으면 이전처럼 그 줄들을 그대로 씀
- **간격 분할 목차 패널 (Phase 28)**: `간격 분할` 후 목차 위에 패널 — 화마다 **시작 줄 번호(N줄)와 그 줄 내용**을 보여 주고, 목차 제목을 **본문 줄 그대로 ↔ N화로 바꾸기**(`{N}화`·`제{N}화`·`Chapter {N}`·직접 입력) 중에서 선택. 선택은 저장돼 다음 분할에도 적용, Undo 가능, 미리보기 줄을 누르면 목차의 그 화로 이동
- **스마트 패턴 변환**: Gemini AI 또는 로컬 로직으로 자연어 → 정규식 자동 변환
- **고도화된 표지 검색 엔진**: 네이버, 카카오, 리디북스, 노벨피아, 구글, 덕덕고 API 통합 검색 및 실시간 캔버스 크롭 가공
- 이탤릭 회상 대사, 들여쓰기, 폰트·줄간격·여백 CSS 설정
- 변환 중단 버튼, 단계별 진행 표시

### 📚 일괄 변환 (Batch)
- 여러 소설 파일을 한 번에 변환
- **한 화면 (Phase 38)** — 파일을 넣으면 드롭존은 한 줄로, 표지·공통 설정은 접힘(접힌 줄에 `표지 0/7 · 정규식 자동 · 이탤릭 켬` 요약). 진행 막대는 변환이 시작된 항목에만, 목록 위 '확인 필요만' 보기, 하단 바에 `준비 5 · 확인 필요 2` · `7개 변환 시작`
- **편의 (Phase 39)** — 변환 제목은 파일명 그대로(`… 1-325 완결` — 몇 화까지인지·완결 여부 유지)이고 표지 검색어에서만 범위·완결·연재중 표기를 뺌 · 제목·작가를 목록에서 바로 고침 · '표지 없는 N개 찾기'로 파일 제목마다 표지 검색 창을 차례로 열어 고르면 그 파일 표지로 · 변환이 끝나면 '실패한 N개 다시'(성공한 결과는 그대로) · 탭이 뒤에 있으면 완료 알림
  - 고친 버그: 일괄 변환 탭의 표지 검색 결과가 실제 변환에 쓰이지 않던 문제(받는 함수가 없어 다른 곳에 저장), 공통 표지 검색어가 `제목 @작가.txt`에서 작가 이름이 되던 문제
- **자동 사전 분석 (Phase 35)** — 파일을 넣으면 '목차 확인'을 누르지 않아도 파일마다 감지 배지(`201/201화` 준비 · 확인 필요 · 감지 실패)와 목록 요약(`파일 7개 · 준비 5 · 확인 필요 2`). '확인 필요한 파일 보기'를 누를 때마다 다음 문제 파일의 확인 패널을 펼침
  - 판정은 '목차 확인'과 같은 함수(`analyzeBatchText`) — 배지 = 확인 패널 = 실제 변환. 파일명 화수와 정확히 같은 프리셋이 있으면 자동 채택(배지 설명에 표시)
  - 공통 정규식을 바꾸면 직접 고른 패턴이 없는 파일만 다시 분석, 일괄 변환을 시작하면 남은 분석은 중단
  - **원인 한 줄 (Phase 36)** — 배지 아래에 이유를 바로 표시: `누락 의심 2화 (47·210화)` · `번호 중복 1건 (88화)` · 파일명 범위의 앞·뒤 빈 구간(`41~100화`) · 감지 실패면 다음 행동(`패턴을 고르거나 간격 분할(120화)을 쓰세요`). 준비 판정이어도 누락이 있으면 알려 줌
  - **확인할 줄 · 줄을 눌러 패턴 만들기 (Phase 37)** — '목차 확인' 패널이 앞뒤 5줄보다 문제 있는 줄을 먼저 보여 줌: 놓친 줄 후보(`47편` — 47화 자리) · 제목 후보(감지 실패 시 같은 모양으로 반복되는 줄, 번호 목록·카운트다운 제외) · 본문일 수 있는 줄(60자 넘음·문장처럼 끝남). 줄을 누르면 그 모양으로 정규식을 만들어 **좋아질 때만** 적용 — 놓친 줄은 지금 패턴에 더하기(본편 화수가 늘 때), 제목 후보는 바꾸기(판정이 나아질 때)
- 파일을 **순서대로 1개씩** 변환 (파일별 오류는 해당 항목만 실패 표시, 나머지는 계속)
- 결과 ZIP은 무압축(STORE) 묶음 — EPUB은 이미 압축 파일이라 재압축하지 않음
- 파일별 진행률·성공/실패 상태 카드
- TXT 드롭존에 표지 이미지를 섞어 넣어도 파일명 유사도로 자동 매핑
- 표지 검색어 입력란(비우면 첫 TXT 제목) · 설정 탭과 공유되는 현재 스타일 요약
- **간격 분할(N화)** — 패턴이 없는 원고도 화수만큼 균등 분할
  - 전역 토글(모든 파일) 또는 파일별 지정(목차 확인 → 패턴 변경 · 간격 분할), 파일별 설정이 우선
  - **전역 토글 기본 켜짐 (Phase 41)** — 끄면 그 선택을 기억(`novelepub_batch_split_on`). 켜져 있어도 **목차 감지가 '준비'(파일명 화수와 오차 5% 이내)인 파일은 감지된 목차 그대로** 변환(프롤로그·외전·원래 제목 보존, 상태 `완료 · 34화 (감지된 목차)`), 감지가 어긋나거나 실패한 파일만 간격 분할 · 파일별로 화수를 지정한 간격 분할은 항상 간격 분할
  - 화수: 파일별 입력 → 파일명 범위 → 감지된 목차 수 → 빈 줄 군집 → 300줄당 1화
  - 목차 제목: **N화 형식**(`{N}화` 템플릿) 또는 **본문 줄 그대로** 선택 (Phase 28), 목차 줄이 있으면 그 줄에서 분할, 파일별 미리보기(균등도·평균 글자수·화마다 시작 줄 번호와 내용)
- **패턴 여러 개 선택 (Phase 28)**: 파일별 '패턴 변경'에서 체크한 프리셋을 모두 OR 결합(예: `N화` + `Chapter N` + `프롤로그`), 다시 열어도 체크 유지 · 직접 입력칸에 타이핑하면 그 정규식이 우선
- 자동 감지가 파일명 화수와 5% 넘게 어긋나면 화수가 **정확히 같은 프리셋**을 찾아 그 파일 패턴으로 자동 채택 (`파일명 화수 100% 일치` 배지)

### ✏️ EPUB 편집
- 기존 EPUB 파일을 불러와 목차·CSS 수정 후 재생성
- 연속 챕터 삽입(TXT 파일로 목차 보강)
- 재생성 EPUB은 `mimetype`을 첫 항목·무압축으로 고정, spine은 manifest의 실제 item id로 연결 (epubcheck 통과)

### 🗂 변환 히스토리
- IndexedDB에 변환 이력(제목·작가·챕터수·크기·날짜) 저장
- 기존 EPUB Blob 재다운로드 및 표지 캐싱 데이터 가드

---

## 🌐 엔터프라이즈 프록시 및 보안 인프라

네트워크 외부 자원(표지 및 이미지) 수집 시 브라우저 샌드박스의 CORS 제한 및 `Tainted Canvas` 에러를 원천 차단하기 위해 독립적인 고성능 프록시 레이어를 운영합니다.

- **Cloudflare Workers 프록시 허브**: 단일 전역 상수를 통해 전용 엣지 워커(`icy-frog-a6c0`) 인프라와 결합.
- **Failover 자동 재시도**: 프록시 통신 실패(5xx) 및 시간 초과 시, 클라이언트 단에서 원본 서버로 즉시 직접(Direct) 재시도하는 안전 백업망 가동.
- **8초 독립 타임아웃 가드**: `AbortController`와 인라인 인터벌 타이머를 연동하여 타깃 서버의 응답 지연으로 인한 메인 스레드 락 전면 차단.
- **식별 토큰**: 프록시 요청 헤더에 `X-NovelEPUB-Token`을 넣습니다. 클라이언트 코드에 공개된 값이라 인증 수단은 아니며, 실제 접근 제어는 Worker 쪽이 담당합니다.
- **Worker 접근 제어 (Phase 12)**: Origin 허용 목록(배포 도메인·Pages 미리보기·localhost), HTML은 표지 검색 대상 호스트만, 이미지는 `image/*`·15MB 이하만 중계, IP 리터럴·내부 호스트·비표준 포트 거부, 선택적 Rate Limiting 바인딩. Worker 코드는 저장소 밖(Cloudflare 대시보드)에서 관리합니다.
- **이진 데이터 무결성 보장**: `response.arrayBuffer()` 청크 버퍼 조합 구조를 통해 다량의 레이아웃 처리 중 이미지 데이터 유실 및 화질 열화 원천 차단.
- **MIME-Type 화이트리스트 검증**: `image/*`, `application/json`, `text/*` 접두사 가드를 신설하여 무결하지 않은 스크림 패킷 필터링.
- **주소 정규화 유틸**: `_safeEncodeUrl` 매커니즘을 적용하여 기 인코딩된 특수기호의 이중 인코딩 버그 전면 해결.
- **특이 확장자 대응 가드**: 노벨피아 등 외부 플랫폼의 특이 규격 이미지(`.file` 확장자)를 정당한 자원으로 통과시키고 가공 체인 내에서 안전하게 JPEG 바이너리로 변환 처리.

---

## 🎨 UI/UX 개선 사항

### Phase 1–4 기반 기능 (레이아웃 시스템)

#### 1. 시각 계층 강화 — `meta-block` 섹션 분리
설정 폼을 `📖 기본 정보`와 `⚙️ 장/화 분할 규칙` 두 블록으로 분리합니다. 각 블록은 구분선과 대문자 레이블(`meta-block-title`)로 명확히 구획됩니다.

#### 2. 메타데이터 영역 분리 — `opt-card-layout` 2단 그리드
옵션 패널을 **좌측 설정 컬럼(1fr)** + **우측 미니 리더 컬럼(260px)** 2단 그리드로 나누어, 설정과 미리보기를 한 화면에서 동시에 확인할 수 있습니다.

#### 3. 미니 리더 미리보기 — `mini-reader`
EPUB 스타일 설정(폰트·줄간격·배경색·글자색) 변경 시 **0.4초 플래시 애니메이션**과 함께 우측 미니 리더에 실시간으로 반영됩니다.

#### 4. 실시간 피드백 피드 — `regex-feed`
패턴 칩 선택 또는 정규식 입력 후 목차 갱신 시 `#regexFeed` 패널이 노출됩니다. 감지 수 배지, 짧은 챕터 경고, 실제 매칭 줄 5개 미리보기를 표시합니다.

#### 5. 스티키 변환 바 — `btm-status` 플로팅 바
하단에 항상 고정된 플로팅 액션 바입니다. 파일 선택 여부에 따라 활성 상태가 전환됩니다.

#### 6. 헤더 타이포그래피 강화
`.hdr-title`에 `font-weight:900`, `letter-spacing:.04em`, `text-shadow` 적용. 부제(`.hdr-sub`)는 반투명 pill 형태로 표시됩니다.

#### 7. 섹션 헤더 액센트 바
`.sec-title`에 `border-left:4px solid var(--accent)`, `padding-left:10px` 적용. 모든 섹션 제목에 자동 적용됩니다.

#### 8. 카드 hover 상승
`.card:hover { transform:translateY(-2px) }` 적용. 모든 설정 카드에 인터랙티브 피드백이 제공됩니다.

#### 9. 하단 변환 버튼 풀 너비
`.btm .btn-accent { width:100%; max-width:500px; height:48px }`. 글라스모피즘 배경 + `btmShimmer` 애니메이션으로 준비 상태를 시각적으로 강조합니다.

#### 10. 드롭존 SVG 아이콘
모든 TXT 드롭존(변환/일괄변환/삽입)의 이모지를 파일 모양 인라인 SVG로 교체. CSS 변수 `color:var(--text3)`으로 다크모드 자동 대응합니다.

#### 11. 탭 방향성 전환 애니메이션
`_lastPageIndex` 추적 → 우측 탭 `slideFromRight`, 좌측 탭 `slideFromLeft` 키프레임 적용.

#### 12. 결과 카드 연출
변환 완료 시 ① shimmer 효과(0.7초), ② count-up 애니메이션(0→목표값 600ms), ③ 다운로드 버튼 pulseOnce 1회.

#### 13. 설정 요약 배지 바
`updateSettingsSummary()`가 chip 배지 방식(`opt-badge`)으로 현재 설정을 한눈에 요약합니다.

#### 14. 컬러 테마 스킨 3종
`[data-skin=indigo]`, `[data-skin=forest]` CSS 변수 오버라이드 방식. `setSkin()` / `initSkin()` 함수로 localStorage 영속 저장.

#### 15. 모바일 스와이프 탭 전환
`setupSwipe()` IIFE로 touchstart/move/end 이벤트 등록. 52px 이상 수평 스와이프 시 탭 전환. 기존 드래그 정렬과 충돌 없음.

---

### Phase 7 — 디자인 정리 (줄이고 통일하기)

| 항목 | 이전 | 이후 |
|------|------|------|
| 헤더~탭 빈 띠 | 49px (sticky 규칙 충돌) | 0px, 탭이 헤더 아래 sticky |
| 모바일(390px) 페이지 폭 | 421px (가로 스크롤) | 390px (전 탭) |
| 변환 탭 글자 크기 종류 / 최소 크기 | 8종 / 9px | 4종 / 11px |
| 모서리 둥글기 종류 | 7종 | 5종 (토큰 3단계 + pill·원) |
| 변환 탭 이모지 | 32개 | 0개 (선 아이콘 SVG로 통일) |
| UI 글꼴 | Noto Serif KR(명조) | 산세리프 (명조는 로고·리더 전용) |

- 헤더: 주황 그라디언트 → 중립 글래스 배경 + 로고만 강조색, 아이콘 버튼 `aria-label`
- 하단 고정 바: 상태 한 줄 · 변환 버튼 · (데스크톱) 단축키 — 콘텐츠 폭에 정렬
- 설정 요약 칩·힌트 박스·보조 버튼 중립 톤 (강조색은 주요 동작·선택·오류 전용)
- 패턴 예시 입력·빠른 선택 칩·정규식 도움말을 `패턴 직접 지정` 접기로 이동 (감지 실패 시 자동 펼침)
- 표지 영역: 4단 구성 → 썸네일 + 한 줄 드롭존 + 검색·URL 한 줄
- 파일 로드 전에는 영역 전체를 흐리게 하지 않고 `목차 확인`·`간격 분할` 버튼만 비활성
- 히스토리·설정 탭이 `.wrap` 밖에 있던 마크업 오류 수정, 컬러 스킨 CSS(스와치·`[data-skin]` 토큰) 신설

### Phase 5 신규 추가 — Folio 프리미엄 미니멀리즘 대개혁

#### 16. 유동적 반응형 타이포그래피
정적 `px` 크기를 전면 배제하고 CSS `clamp()`를 기반으로 뷰포트에 비례하는 유동적 타이포그래피를 구현합니다. 한국어 가독성을 위한 `word-break: keep-all` 베이스 최적화를 시스템 전역에 적용합니다.

#### 17. OLED 친화 심해 다크 브라운 테마 및 글래스모피즘 계층
OLED 저전력 특성을 고려한 `#0e0c0a` 심해 다크 브라운 기반 테마를 확장하고, UI 요소 전반에 `backdrop-filter` 기반 프리미엄 글래스모피즘(Glassmorphism) 계층을 적용합니다.

#### 18. 스프링 물리 슬라이딩 탭 인디케이터
CSS 변수(`--tab-indicator-x`, `--tab-indicator-w`)와 `switchPage()` 함수를 JS-CSS 브릿지로 연동하고, `cubic-bezier` 스프링 물리 곡선 기반 인디케이터 바가 탭 전환 시 유체적으로 슬라이딩합니다. `.page-tabs-wrap` 래퍼 마크업을 추가하여 레이아웃 격리를 보장합니다.

#### 19. 스크롤 감지형 콤팩트 헤더 수축 시스템
`_setupHeaderCompact()` 함수가 스크롤 이벤트를 감지하여 헤더를 자동으로 컴팩트 모드로 전환합니다. 사용자의 스크롤 위치에 따라 헤더 높이와 콘텐츠 가시성이 부드럽게 전환됩니다.

#### 20. 드롭존 네온 펄스 애니메이션
파일 드래그 인(drag-over) 상태에서 드롭존 테두리에 `neonBorderPulse` 키프레임 애니메이션이 활성화되어 직관적인 드롭 유도 피드백을 제공합니다.

#### 21. 프로그레스 바 액체 그라디언트 모션
변환 진행률 표시 바에 `liquidFlow` 키프레임 기반 그라디언트 시프트 애니메이션을 적용합니다. 변환 작업의 역동성을 시각화하여 사용자 체감 대기 시간을 단축합니다.

#### 22. 토스트 스프링 물리 인/아웃 모션
토스트 메시지 출현 시 `toastSpringIn`, 소멸 시 `toastSpringOut` 키프레임이 각각 60% 오버슈팅 스프링 물리 곡선을 구사하여 탄성 있는 진입·퇴장 연출을 구현합니다.

#### 23. 모달 3D 레이어 배경 침강 효과
모달 오픈 시 `MutationObserver` 기반 `body.modal-open` 클래스 토글로 뒷 배경 콘텐츠가 원근 축소 및 블러를 통해 3D적으로 뒤로 가라앉는 몰입형 레이어 효과를 연출합니다.

#### 24. 커스텀 테마 연동형 스크롤바 및 빈 상태 연출
시스템 전반의 스크롤바 스타일을 CSS 변수 기반 커스텀 스킨으로 통일합니다. 목록이 비어 있는 상태(`empty state`)에서 콘텐츠가 `floatBob` 키프레임으로 둥실 떠오르는 시각적 힌트를 제공합니다.

#### 25. 탭 전환 뷰포트 스크롤 초기화 가드
`switchPage()` 탭 전환 루프 직후 `window.scrollTo(0, 0)` 방어 코드를 주입하여, 탭 이동 시 이전 탭의 스크롤 오프셋이 잔류하는 UX 오염 문제를 원천 차단합니다.

#### 26. 인라인 Base64 SVG 파비콘
기존 퍼센트(`%`) 인코딩 방식의 Data URI가 브라우저 파서와 충돌하여 이모지로 폴백되던 버그를 근본 해결합니다. 배경 원, 이중 액센트 링, 펼쳐진 책 페이지, 디지털 변환 신호 노드가 기하학적으로 설계된 순수 SVG를 `data:image/svg+xml;base64,...` 형식의 100% 무결한 바이너리 Base64 데이터 URI로 인라인 주입합니다. 외부 파일 의존성 없이 렌더링을 보장합니다.

---

## 📊 챕터 통계 (I 시리즈)

| # | 항목 | 구현 |
|---|------|------|
| I1 | `tocItems.body` 직접 저장 | 파싱 시점에 bodyText/bodyLen 저장 → 드래그 재정렬 후에도 정확한 글자수 |
| I2 | 통계 칩 배지 | 총 X만자 · 평균 Xk · ⚠짧은챕터 N |
| I3 | 글자수 포맷 | `4.5k`, `1.2만` 단위 표시 |
| I4 | 짧은 챕터 기준 슬라이더 | 20~500자 범위, `getSuspThreshold()` + localStorage |
| I5 | 짧은 챕터 칩 클릭 → 스크롤 | previewToc 완료 후 이벤트 바인딩 |
| I6 | 글자수 배지 hover → 팝오버 | charBadge mouseover → 본문 앞 3줄 미리보기 |
| I7 | 챕터별 SVG 미니 막대 차트 | `renderTocMiniChart()` + `#tocMiniChart` div |
| I8 | 연속 짧은 챕터 병합 제안 | 3개 이상 연속 시 Toast.warn 자동 감지 (duration 6000ms) |
| I9 | 재감지 delta 표시 | 이전 대비 +N챕터 / ±M만자 Toast.info (HTML 배지 렌더링) |
| I10 | 목차 TXT 내보내기 | `exportTocWithStats()` + 글자수 포함 내보내기 버튼 |

---

## 🐛 버그 수정 (B 시리즈)

| # | 원인 | 수정 |
|---|------|------|
| B1 | `updateTocStat` 글자수 집계 코드 없음 | 활성 챕터의 `totalChars`, `avgChars` 집계 추가 |
| B2 | 드래그 재정렬 시 slice 역전 → 0자 오인식 | `found.push` 시점에 `body`, `bodyLen` 저장 |
| B3 | `Math.round(4500/1000)=5` → "5k자" 올림 표시 | `toFixed(1)+'k'` 방식으로 "4.5k" 정확 표시 |
| B4 | 기준값 50이 두 곳에 하드코딩 | `const SUSP_THRESHOLD` 전역 상수 통일 |
| B5 | `updateTocStat` 글자수 계산에 `item.body` 미사용 | `item.bodyLen` 직접 참조로 교체 |
| B6 | 마지막 챕터 `_fullRawLines.length+1` 슬라이스 오버슈트 | `body` 직접 저장으로 슬라이스 의존 제거 |
| B7 | 툴팁 "50자"가 리터럴 | `SUSP_THRESHOLD+'자 미만이에요'` 상수 참조 |
| B8 | 병합 후 `bodyLen`이 첫 챕터 값만 유지 | 병합 시 모든 body 합산 → `mergedBody`, `mergedBodyLen` 재계산 |
| B9 | `_fullRawLines` 없을 때 빈 `<span>` DOM 잔류 | `_bLen > 0` 조건 체크 후 렌더링 |
| B10 | 비활성 챕터도 총 글자수에 포함 | `if(!t.enabled) return` 조건으로 활성 챕터만 집계 |

---

## 🏗 아키텍처

```
index.html      — 단일 페이지 SPA 마크업 (1,302줄)
├── style.css   — 디자인 토큰(글꼴·타입 스케일·반경·색), 키프레임 (1,315줄)
├── core.js     — StateManager, Toast, SettingsDB, EventBus, Cloudflare 프록시 (848줄)
├── convert.js  — 변환 탭 로직: 파일 I/O, 인코딩·디코딩 캐시, 이미지, 삽화, 표지 자동 매칭, 파싱 Worker 관리 (2,892줄)
├── parser.js   — 텍스트 파싱 엔진(패턴 단일 소유), 본문 렌더링 단일 소스, 목차 줄 범위 모델·가상 목록, 계층 목차, 시리즈 메타, Worker 소스 생성 (3,755줄)
├── ui-state.js — 테마, CSS 미리보기, 탭/칩/피드/스와이프, 이벤트 위임 등록 (1,317줄)
├── settings.js — CSS/폰트/프리셋/스킨, 스마트 패턴, 히스토리, Gemini API (1,373줄)
├── edit.js     — EPUB 편집 탭: OPF 파싱, 챕터 수정, 재생성 (1,632줄)
├── cover-search.js — 표지 검색 모달, 플랫폼 링크, 이미지 크롭 및 .file 가드 (924줄)
├── epub-gen.js — EPUB3 생성 엔진, Blob Worker 격리(parser.js 렌더링 함수 toString 이식), 계층 nav/ncx (564줄)
├── main.js     — 부트스트랩: JSZip 로드 가드, 필수 심볼 점검, SW 등록·업데이트 배너
├── theme-boot.js — 저장된 테마·스킨을 첫 화면 전에 적용 (<head> 동기, 나머지 스크립트는 모두 defer) — Phase 31
├── worker.js   — 5MB+ 파일 인코딩 감지·디코딩 전담 Web Worker (129줄, 챕터 파싱 없음)
├── sw.js       — Service Worker: 버전 단위 원자적 캐시 (CACHE_VERSION = 자산 해시, `npm run stamp`)
├── lib/jszip.min.js — JSZip 3.10.1 로컬 배포 (CDN 파일과 동일, SRI 고정) — Phase 15
├── lib/harfbuzz-subset.wasm — HarfBuzz 폰트 서브셋 엔진 (harfbuzzjs 1.6.3, MIT·Old MIT, SRI 고정, 커스텀 폰트 사용 시에만 로드) + lib/harfbuzz-LICENSE.txt — Phase 22
├── _headers    — Cloudflare Pages 보안 헤더 (CSP·nosniff·frame 차단) — Phase 15
├── manifest.webmanifest + icons/ — 앱 설치(PWA)·.txt 파일 열기(file_handlers) — Phase 16
└── tests/      — 회귀 테스트·stamp-sw.js(캐시 버전 기록)·cover-health.js(표지 플랫폼 주간 점검)·measure-design/runtime/ia.js(디자인·런타임·정보 구조 측정) (개발 전용)
    ├── run-tests.js  — Node vm 기반 러너
    ├── fixtures/     — 형식별 샘플 TXT 15종
    └── golden.json   — 기대 챕터 목록·감지 패턴·계층 형태
```

> **총 코드량: 약 18,600줄** | 구문 오류 0개 | 미정의 참조 0개 | 등록 안 된 data-action 0개 | 인라인 핸들러 0개 | 회귀 테스트 419개 통과 | epubcheck 0 오류

### 상태 관리 (StateManager + Proxy)

| 스토어 | 역할 |
|--------|------|
| `convert` | 변환 탭: txtFiles, coverFile, illFiles, tocItems(줄 범위만 — 본문 문자열 없음), epubBlob, `_autoSplitActive`(간격 분할 모드 — `window._autoSplitActive` 접근자 백킹) |
| `batch`   | 일괄변환 탭: txtFiles, coverMap, patterns, results |
| `edit`    | EPUB편집 탭: epubFile, chapters, spineOrder |
| `editIll` | 편집 삽화: files, manualRows |

### 데이터 저장소

| 저장소 | 용도 |
|--------|------|
| `IndexedDB` — `novelepub_hist` | 변환 히스토리 + EPUB Blob |
| `IndexedDB` — `novelepub_settings` | 폰트 데이터, 사용자 칩, 설정 프리셋 |
| `localStorage` | 테마, 스킨, CSS 설정, 변환 옵션, 짧은챕터 기준값 |

---

## 🔤 챕터 패턴 인식 (TocEngine — Phase 8)

`parser.js`의 `detectToc()` 하나가 **미리보기·변환·일괄 변환·EPUB 편집·Worker** 모두에서 목차를 감지합니다. 미리보기에 보이는 목차가 그대로 EPUB 목차가 됩니다.

```
① 후보 수집   줄마다 제목 형식 계열 판별 — N화 · 제N화 · <N화>/【N화】/[N화] · 소설명 N화 · N장 · 第N章 ·
              Chapter/EP.N · N. 제목 · 숫자만 · #N · -N- · 키워드(프롤로그 등) · 외전 · N권/N부 ·
              [N] 제목 · N - 제목/N: 제목 · 제N막 (v3 이식 — 'N화를 봤다'·'12 - 3 = 9' 같은 본문 줄은 제외)
② 제목다움    문장 종결('…다.')·대사 따옴표·길이·앞뒤 빈 줄·번호 목록·카운트다운('3','2','1')으로 가중치
③ 번호 사슬   화 번호가 줄 순서대로 자연스럽게 이어지는 최대 가중 경로(DP)
              → 형식이 바뀌어도 번호가 이어지면 한 목차 (복합 패턴 동시 탐지)
              → 흐름에 안 맞는 숫자 줄(본문 '3년이 지났다', 대사 속 '1화' 언급)은 탈락
              → 분할 연재('120화 (1)/(2)')·삭제된 화(번호 누락)·권별 1화 재시작 허용
④ 화수 보정   파일명 범위('1-201 완결', '0-853 @작가')가 있으면 범위 밖 번호 제거,
              오차 5% 초과 시 매개변수를 바꿔 재탐색 후 오차가 가장 작은 결과 채택
⑤ 후처리     키워드·외전·권 추가 · 두 줄 제목 결합 · 반복 머리줄 제거 · 같은 화 분할 합치기(설정) ·
              여러 TXT의 파일 경계 · 패턴이 없으면 장면 구분자(***) 경계 페이지 분할
```

| 실전형 샘플 (복합 형식 + 잡음) | 파일명 화수 | 감지 본편 | 오차 | 정밀도/재현율 |
|---|---|---|---|---|
| 재활만 했는데 드래곤의 힘을 얻었다 1-201 완결 | 201 | 201 | 0.0% | 100 / 100 |
| 퇴사 후 미국 여행 갔다가 벼락 부자됨 1-325 완결 | 325 | 323 (2화 삭제) | −0.6% | 100 / 100 |
| 청년 가장이 재물을 부르는 신의 손이 됨 1-200 연재중 | 200 | 200 | 0.0% | 100 / 100 |
| 최강_신이라 불리는 사나이 1-868 연재중 | 868 | 868 | 0.0% | 100 / 100 |
| 작은 시골 마을에는 즐길 것이 없다 0-853 @오븐치킨 | 854 | 854 | 0.0% | 100 / 100 |

> 샘플은 `tests/gen-realistic.js`가 결정적으로 생성합니다 (이전 단일 패턴 방식은 같은 샘플에서 −99%~+369% 오차).
> 번호 없는 특수 형식(`【제목】` 등)만 있는 파일은 기존 단일 패턴 방식(`bestPat`, PATS 79종)으로 자동 폴백합니다.
> 대용량(10만 줄+) 파싱 Worker는 `buildParserWorkerSource()`가 위 함수들을 그대로 직렬화해 생성합니다 (메인 스레드와 결과 동일 — 테스트로 보장).

### 🧪 선택한 정규식 3단계 파이프라인 (Phase 29)

패턴 칩을 여러 개 고르거나 정규식을 직접 넣으면 자동 감지(번호 사슬) 대신 `runTocPipeline()`이 목차를 만듭니다. 결합 정규식(`^(?:(?:A$)|(?:B$))`)은 `_splitCombinedPattern()`이 개별 정규식으로 되돌려 각각 검사합니다.

```
① 후보 추출   줄 단위(원본 lineIndex 보존) · 선택 정규식 중 하나라도 맞으면(OR) 후보
              여러 정규식에 겹쳐 맞아도 lineIndex 기준 1번만 수집 · 150자 넘는 줄은 검사하지 않음(ReDoS 방어)
② 오탐 필터   45자 초과 · 따옴표(" ' “ ” ‘ ’)로 시작/끝 (「」『』 낫표는 허용) ·
              서술 종결어미 '다.' '요.' '까?' '지!' '네.' '군.' '구나.' · 번호 목록('1. 사과'+'2. 배') ·
              장식 줄 속 문장('【레벨이 올랐습니다】')·종결 표식('-끝-' '[완]')
③ 문맥 검증   A. 앞뒤 빈 줄 (엄격 모드) — 일반 제목은 한쪽 이상, 숫자만·단서 없는 장식 줄은 위아래 모두
                 문서 첫 줄 위·마지막 줄 아래는 빈 줄로 간주
              B. 숫자만 제목 번호 흐름 (항상) — 직전 확정 번호보다 크고 +5 이내, 첫 목차는 1~20
                 '2026'·'500'처럼 튀는 숫자 제외 · 부/권/Part/Book/외전/특외 뒤에는 다시 1부터
                 파일명 범위('101-200')가 있으면 기준점 100에서 시작
```

| 핵심 5종 프리셋 (`core.js` · 칩 탭 '핵심 5종') | 예시 | 매칭하지 않는 본문 |
|---|---|---|
| 한국어 회차/장 | `제1장 시작` `12화. 각성` `제 3 부` `2권 - 귀환` | `10장의 카드를 뽑았다.` `3부작이었다` |
| 영문 챕터 | `Chapter 1` `Part 2: The End` `CHAPTER TWO` `Ch.3` | `Part of the plan` `Chapters 3` |
| 프롤로그/외전/특외 | `프롤로그` `특별 외전 1` `특외. 그 후의 이야기` `외전 2 - 일상` | `프롤로그는 끝났다` `후기를 남겼다` |
| 장식 기호 챕터 | `<제1장. 부활>` `[특외] 평화로운 일상` `*** 3화 ***` | `그는 [검]을 들었다` |
| 숫자 단독/부제 | `01` `1. 붉은 달` `12 - 재회` | `2026년 여름` `12,000원` `1.5배` |

- 모든 꼬리 허용자는 `{0,40}`처럼 상한 고정, 중첩 수량자 없음 (로마자 표기는 제외)
- **엄격한 문맥 검증** 토글: `패턴 직접 지정` 안 — 상태값 `S.tocStrictContext`(StateManager convert 스토어)가 단일 기준, 체크박스는 구독으로 동기화, `epub_extra.strictTocCtx`에 저장. 빈 줄 없이 붙어 있는 원고는 끄세요 (번호 흐름 검사는 계속 적용). 목차를 편집하지 않았으면 바꾸는 즉시 재감지
- 미리보기 상단 요약: `입력 패턴 3개: 본편 120화 — 후보 131줄 중 제외 문장형 6 · 빈 줄 3 · 번호 흐름 2`
- 변환·일괄 변환·미리보기·Worker 모두 같은 옵션(`strictContext`) 사용 — 미리보기 목차 = 변환 결과

---

## 🖼 삽화 처리

### 자동 매핑 규칙 (C-07 강화)

```
16.jpg       → 16번째 챕터 앞에 삽입 ('서문'=첫 제목 앞 내용은 순번에서 제외)
16_1.jpg     → 16번째 챕터의 1번째 삽화 (16_2.jpg는 2번째)
수동 행(화 번호) → 감지된 화 번호(제2부 15화 → 15) 기준 첫 챕터
수동 행(키워드) → 원문에 키워드가 처음 나오는 챕터
표지          → TXT와 함께 넣은 이미지 중 파일명이 가장 비슷한 것 자동 연결
```

---

## 🔧 파일명 메타 인식

**지원 구분자 (8종)**

```
[작가] 제목      → 작가: 작가, 제목: 제목
제목@작가        → 제목: 제목, 작가: 작가
제목 - 작가      → 하이픈 with 공백
제목(작가)       → 괄호
제목[작가]       → 대괄호
제목 by 작가     → 영문 소설
작가의 제목      → '의' 키워드
제목_작가        → 언더스코어 (작가명이 인명 형식일 때만)
```

---

## 🧩 빠른 선택 칩 (A 시리즈)

| 기능 | 설명 |
|------|------|
| **카테고리 접이식** | 화/장번호·챕터/파트·특수형식 3그룹, ▾/▸ 토글 |
| **실시간 카운터** | 클릭 즉시 현재 파일에서 매칭 수를 `<sup>` 배지로 표시 |
| **hover 팝오버** | 400ms 딜레이 후 실제 매칭 줄 5개 미리보기 |
| **충돌 감지** | 2개 이상 선택 시 교집합 50% 초과 → 경고 배너 |
| **사용자 정의 칩** | 직접 입력 패턴 저장·재사용 (IndexedDB) |

---

## 🤖 스마트 패턴 변환

`settings.js`의 `smartPatConvert()` 함수가 자연어 예시 → 정규식 변환을 지원합니다.

| 모드 | 설명 |
|------|------|
| **로컬 로직** | `guessPatternFromExample()` — API 키 없이 즉시 변환 |
| **Gemini API** | `_askGeminiForPattern()` — `gemini-3.8-flash` → `gemini-3.5-flash-lite` → `gemini-3.6-flash` 순서, 모두 404면 `models.list`에서 사용 가능한 Flash 모델 자동 탐색. 키는 `x-goog-api-key` 헤더로 전송, 지수 백오프 |
| **요청 취소** | 입력이 바뀌면 진행 중인 요청을 `AbortSignal`로 즉시 취소 — 늦게 온 옛 응답이 새 결과를 덮어쓰지 않음 |
| **디바운스** | 입력 후 600ms 대기 → 자동 실행 |
| **적용 버튼** | 변환 결과를 패턴 입력창에 즉시 반영 |

---

## ⚡ 성능 최적화

| 항목 | 방식 |
|------|------|
| EPUB 압축 | Blob Worker 격리 (JSZip importScripts) — 메인 스레드 비블로킹 · 챕터당 렌더링 1회 · 이미지 STORE |
| 텍스트 디코딩 | 5MB 이상 파일 → `worker.js`에 이미 읽은 버퍼·인코딩을 Transferable로 전달 (파일 1회 읽기) |
| 디코딩 캐시 | 파일명·크기·수정시간 키 LRU(약 48M자) — 미리보기·재확인·변환이 같은 파일을 다시 디코딩하지 않음 |
| 목차 감지 | 무패턴 폴백 `bestPat` 전처리 1회 캐시 (30만 줄 8.5초 → 0.9초) · 후보 가중치 1회 계산 · 줄 앞부분 사전 필터 |
| 미리보기 감지 | 10만 줄 이상은 파싱 Worker `DETECT` (메인 스레드 멈춤 없음) |
| 챕터 파싱 | `splitChaptersAsync` 2분 타임아웃 → Worker 종료 후 동기 폴백 |
| 이미지 변환 | Promise.all 4개 배치 병렬 + file_idx 정렬로 순서 보장 |
| 목차 편집 목록 | 가상 스크롤 — 보이는 행(약 40개)만 DOM 생성, 2만 화도 즉시 렌더 |
| 원문 미리보기 | 가상 스크롤 (ResizeObserver + rAF, lastStart+lastEnd 추적) |
| 챕터 캐시 | `파일명:크기:lastModified§패턴§설정해시` 키 — 내용 변경 시 자동 무효화 |
| 메모리 관리 | `StateManager.reset()` 시 null 참조 해제 → GC 유도 |
| 정규식 | 루프 외부 사전 컴파일 (`RX_AUTO_PAGE`, `RX_CHAPTER_N` 등) |
| 탭 렌더링 격리 | `display: none !important` / `display: block !important` 표준 토글 — content-visibility 실험적 속성 전면 제거 |

---

## 🎨 디자인 시스템

### 테마
- **라이트**: `radial-gradient` 배경 미세 그라데이션
- **다크**: OLED 친화 `#0e0c0a` 심해 다크 브라운 기반, warm-slate 텍스트, `backdrop-filter` 글래스모피즘 계층
- 디자인 토큰 61개 + 키프레임 애니메이션 24개 (Phase 7에서 미사용 토큰·키프레임 정리)
- JS `initTheme()` 우선, OS `prefers-color-scheme` 폴백
- `word-break: keep-all` 한국어 최적화

### 타이포그래피 · 형태 토큰 (Phase 7)
| 토큰 | 값 | 용도 |
|------|----|------|
| `--font-ui` | Pretendard → Apple SD Gothic Neo → Noto Sans KR | 모든 UI 텍스트 |
| `--font-serif` | Noto Serif KR → 나눔명조 | 로고 · 리더 미리보기 |
| `--fs-xs/sm/base/md/lg/xl` | 11 / 12 / 14 / 15 / 17 / 21px | 고정 6단계 (이전 clamp는 모바일 9px까지 축소) |
| `--radius-xs/sm/(기본)` | 6 / 10 / 14px | 3단계 (pill은 99px) |
| `--hdr-h` | JS가 실제 헤더 높이로 갱신 | 탭 바 sticky 위치 |
| `--content-max` | 900px | 본문·헤더·탭·하단 바 시작선 정렬 |

### 컬러 스킨 3종
| 스킨 | 액센트 | 적용 |
|------|--------|------|
| 테라코타 (기본) | `#c8503c` | 기본값, `data-skin` 없음 |
| 인디고 블루 | `#4855a8` | `[data-skin=indigo]` |
| 포레스트 그린 | `#2a7a4a` | `[data-skin=forest]` |

---

## ⌨️ 키보드 단축키

실제 동작은 `ui-state.js`의 `SHORTCUTS` 표 하나가 정합니다. 화면의 버튼 title·`aria-keyshortcuts`·하단 `<kbd>` 힌트·도움말(`Ctrl+?`)도 이 표에서 만들어요. macOS에서는 `Ctrl` 대신 `⌘`.

| 단축키 | 기능 |
|--------|------|
| `Ctrl+Space` | 변환 시작 |
| `Ctrl+S` | EPUB 다운로드 |
| `Ctrl+?` | 단축키 도움말 열기/닫기 |
| `Ctrl+Z` | 목차 편집 되돌리기 (목차 패널이 열려 있을 때) |
| `Ctrl+클릭` | 목차 다중 선택 (병합용) |
| `Shift+클릭` | 목차 범위 선택 |
| `Esc` | 모달 닫기 |

> 이전 문서의 `Ctrl+Enter`·`Ctrl+P`·`Ctrl+Shift+P`·`Ctrl+D`는 코드에 바인딩이 없던 표기였습니다 (Phase 30에서 정정).

---

## 🔒 보안 & 프라이버시

- **서버 업로드 없음**: 모든 파일 처리가 브라우저 내에서 완료
- **XSS 방지**: Toast confirm/prompt 모두 DOM API (`textContent`) 사용. Toast 메시지는 내부 생성 HTML(I9 delta 배지)에만 `innerHTML` 허용하며 외부 입력은 textContent로 처리
- **입력 이스케이프**: `escHtml()`, `escAttr()`, `sanitizeLine()` 적용
- **Content Security Policy**: `script-src 'self' 'wasm-unsafe-eval'`·`style-src 'self'`(+Google Fonts) — 인라인 스크립트·`on*` 속성·`style` 속성 모두 없음 (Phase 15: 이벤트 위임, Phase 19~20: style 속성 → 클래스, 동적 값은 CSSOM `el.style.*`). Cloudflare `_headers`와 `<meta>`가 같은 정책 · `'wasm-unsafe-eval'`은 폰트 서브셋 WebAssembly 컴파일용(Phase 22) — JS `eval`·`new Function`은 계속 차단
- **JSZip SRI**: `lib/jszip.min.js`(Phase 15부터 로컬 배포)에 `integrity`(sha512) — 회귀 테스트가 파일 해시 = SRI 일치 확인
- **HarfBuzz SRI**: `lib/harfbuzz-subset.wasm`을 `fetch(..., {integrity: sha384})`로 받음 — 변조된 파일은 실행되지 않고 원본 폰트로 변환 (회귀 테스트가 파일 해시 = 코드 상수 확인)
- **CSP (Phase 15)**: `script-src 'self'` — 인라인 스크립트·`on*` 속성 0개(전부 이벤트 위임), Blob Worker는 `worker-src blob:`. Cloudflare `_headers`와 `index.html` meta가 같은 정책
- **innerHTML 정적 검사 (Phase 15)**: 동적 값은 `escHtml` 등으로 이스케이프하거나 검토 후 `// safe-html: 이유` 주석 — 회귀 테스트가 강제
- **API 키 (Phase 15)**: 입력란 마스킹(보기 토글), '이 기기에 API 키 저장'을 끄면 즉시 삭제
- **프록시 토큰 주의**: `X-NovelEPUB-Token`은 클라이언트 코드에 노출되는 값 — 실제 보호는 Cloudflare Worker 쪽 허용 호스트 목록·Origin 검사로 해야 함
- **정규식 안전화**: `buildCombinedPat` `^`/`$`/`|` 포함 패턴 안전 그룹화, 백트래킹 최적화

---

## 📋 브라우저 지원

| 기능 | 최소 버전 |
|------|----------|
| Web Worker | Chrome 4+, Firefox 3.5+ |
| Service Worker | Chrome 40+, Firefox 44+ |
| IndexedDB | Chrome 24+, Firefox 16+ |
| Transferable ArrayBuffer | Chrome 17+, Firefox 18+ |
| `navigator.hardwareConcurrency` | Chrome 37+, Firefox 48+ |
| CSS `clamp()` | Chrome 79+, Firefox 75+ |
| `backdrop-filter` | Chrome 76+, Firefox 103+, Safari 9+ |

> **권장**: Chrome 90+ / Firefox 90+ / Safari 15+ / Edge 90+

---

## 🧪 테스트 & CI

```bash
npm install          # 개발 의존성(jszip)만 설치 — 사이트 런타임에는 영향 없음
npm run stamp        # 앱 파일을 고친 뒤 sw.js CACHE_VERSION(자산 해시) 갱신 — 안 하면 회귀 테스트가 실패
npm test             # 회귀 테스트 전체 실행
npm run test:update  # 패턴 감지를 '의도적으로' 바꿨을 때만 golden.json 재생성
```

| 검사 | 내용 |
|------|------|
| 골든 (15 픽스처 × 4) | 챕터 제목 전체·개수·감지 패턴·계층 목차 형태가 `golden.json`과 일치 |
| 실전형 정확도 (5종) | 파일명 화수 대비 오차 ≤ 5%, 제목 줄 정밀도·재현율 ≥ 98%, 파일명 없이도 동일, 4만 줄 Worker 동등성 |
| 형식 12종 | 긴 제목·숫자 시작 본문·두 줄 제목·빈 줄 없음·반복 머리줄·본문 속 'N화'·장면 구분자·분할 연재·분할 합치기·키워드 미리보기·서문 보존·파일 경계 |
| Worker 동등성 | `buildParserWorkerSource()` Worker 결과 === 메인 스레드 `splitChapters` (40만 줄 대용량·사용자 패턴 포함) |
| 단위 | `parseSeriesFromName` 7케이스, `buildTocTree` 7케이스, 제목 매칭·번호 목록·제목 공백 보존 5케이스 |
| EPUB 구조 | `container.xml` 네임스페이스, `dcterms:modified`, 출판사·시리즈 메타, nav/ncx 중첩·빈 제목 없음·playOrder, 표지·삽화 |
| 배포·보안 정적 검사 | SW 프리캐시가 `index.html`의 로컬 자원 전부 포함, 캐시 버전은 `sw.js` 한 곳, 외부 Cache-first는 정적 자원만, 전역 단축키 핸들러 1개, 제목이 들어가는 툴팁·Toast의 HTML 정화 |
| v3 이식 (16) | `[N] 제목`·`N - 제목`·`N: 제목`·`제N막` × 빈 줄 유무 30화 + 본문 잡음 오탐 0, 전각 공백 제목, 간격 분할(제목 줄 정렬·템플릿·Zero-Loss·첫 화 1줄·단조 증가·경계 케이스·화수 추정) |
| Phase 41 (30) | 맞춤법 자동 수정 — typo는 서술·대사 모두, speech는 서술만(대사 속 말투 보호), 정상 문장 오탐 0(18문장), 닫히지 않은 따옴표, 여러 줄 대사·줄 앞 닫는 따옴표, 채팅·시스템 괄호, 대사 조각 복원, 예외 표기(원문 표기·공백 구분), 실제로 바뀐 곳만 횟수, 제목 그대로, 통계, 꺼짐이면 원본, 10만 줄 1.5초 이내, 앱 JS에 정규식 lookbehind 없음(Safari 15) · 설정 UI·저장·전후 비교·위임 연결 · 일괄 간격 분할 기본 켜짐·선택 기억·초기화·감지 '준비'면 감지 목차(프롤로그+30화+외전 3 → 34개) |
| Phase 40 (12) | 간격 분할 v2 — 정답을 아는 합성 원고(제목 그대로·낯선 제목·제목 없음 × 원본·들쭉날쭉) 정확도 하한·화수·이전 방식 이상, 번호 흐름 가족·첫 줄 처리, 같은 번호 반복 제외, 장면 전환 구분선 제외, 머리줄 가산, 번호 목록 감점, 키워드 제목, 연결(정확한 제목 줄·legacy·실패 시 이전 방식) |
| Phase 39 (8) | 일괄 변환 편의 — 변환 제목은 파일명 그대로·검색어만 정리·'제목 @작가', 본제목 숫자·괄호 부제·'[완결]' 보존 8케이스, 검색어 연결, ZIP 같은 이름·결과 문구, 표지 검색 결과 → 변환 표지, 표지 없는 파일 차례로(검색어·창 제목·공통 검색 해제·첫 파일 제목), 실패한 파일만 다시, 제목·작가 입력·알림 |
| Phase 38 (6) | 일괄 변환 한 화면 — 하단 바 상태·버튼 문구, 접힌 설정 요약(간격 분할 우선), 마크업(details·필터 aria-pressed·하단 바 aria-live), 한 줄 드롭존·처음 한 번만 접기·초기화 시 펼침, data-issue 필터·자동 해제, 진행 막대·드롭존 CSS |
| Phase 37 (8) | 확인 패널 — 줄 → 정규식 8케이스(본문 같은 줄은 만들지 않음), 감지 실패 형식 → 제목 후보 → 30/30화, 한 화만 다른 형식 → 놓친 줄 후보(47화 자리) → 더하면 60/60화, 실전형 5종 잡음 0, 본문일 수 있는 줄, 빈 입력 안전, 바꾸기 적용 조건, 연결 |
| Phase 36 (10) | 일괄 변환 원인 표시 — 실전형 누락 47·210화 메모·누락 없는 4종은 메모 없음, 뒤쪽 빈 구간, 앞·가운데 구간 순서, 3구간 + 외 N구간, 번호 중복(같은 화 분할·키워드 제외), 범위 없음·빈 목록 안전, 감지 실패 다음 행동, 메모 줄 표시 조건, 마크업·aria-label·토큰 |
| Phase 35 (21) | 일괄 변환 사전 분석 — 실전형 5종 판정 '준비'·변환과 같은 본편 화수, 확인 필요(문구 = 확인 패널)·감지 실패·화수 정보 없음·경계값, 정확한 프리셋 자동 채택(autoPat·이유 표시), 요약 문구, 대기열(순서·새 목록이면 이전 결과 버림·중단 시 idle·패턴 채택 버림·변환 중 예약 안 함), 연결(파일 넣기·표지 다시 그리기·변환 시작·초기화·확인 패널 단일 경로·요약 마크업·위임·배지 토큰) |
| Phase 34 (17) | 신뢰 기능 — 구조 검사기 로드·경로 해석·가벼운 XML 검사(정상 3·오류 7), 생성 EPUB 전부 9/9 통과, 망가뜨린 EPUB 11종이 각각 의도한 항목만 실패, 변환 직후 검사·새 변환 시 이전 결과 버림, 결과 문구 escHtml·범위 표시, 미리보기 iframe sandbox(allow-scripts 없음)·adoptedStyleSheets·CSSOM·script/on* 제거·blob:/data:, blob URL 해제·문서 단위 이동·기기 상태 공유, 정리 정렬(여러 줄→한 줄·삭제·고침), 바뀐 가운데 구간, 전후 비교(끔 0·해당 챕터만·30개 제한), 전후 비교 UI 연결 |
| Phase 33 (14) | UI 정제 4단계(정보 구조) — 감지 결과가 분할 규칙보다 위·처음부터 자리, 분할 규칙·목차 편집·삽화는 접힌 details 안, 표지·글꼴·미리보기 한 묶음(모바일 순서), 사용자 클릭·항목 이동·감지 실패만 목차 패널 펼침(자동 감지는 접힌 채), `openTocEditor()` 동작(펼침+다시 그리기 1회·중복 무동작·요소 없음 안전), summary 직접 펼침 다시 그리기, 되돌리기 단축키는 펼쳤을 때만, 파일 1개면 정렬 단추 숨김, 1100px 이상 2단·고정 열, 머리·탭·하단 바 `--chrome-max`, 레이아웃 이동 방지 5종 |
| Phase 32 (16) | UI 정제 3단계(디자인 축소) — CSS 규칙 안 색상·반경·그림자 리터럴 0, 무한 애니메이션 ≤1, 화면 이모지 0, `.style` 대입 ≤80·cssText ≤10, SVG 스프라이트 1개·`icon()` 이름표 = 심볼 = 사용처, `icon()` aria-hidden·모르는 이름 빈 문자열, Toast 아이콘, 테마 아이콘 `_setThemeIcon` 단일 경로, JS가 붙이는 `js-` 클래스 = CSS 정의, `style.display` 대입 0(setShown), 처음 숨김 영역 마크업 hidden, 상태 스타일 클래스·속성화(패턴 검사·선택 모드·간격 분할·hover), 흐림 대신 text3(요약 칩 OFF·간격 분할) |
| Phase 31 (12) | UI 정제 2단계(성능) — 스크립트 순서 유지·`theme-boot.js` 외 전부 defer, `theme-boot.js`는 `<head>`·프리캐시·다크/포레스트만 적용·이상값/저장소 오류 무시, 목차 확인 래퍼(감지 중 표시 → 다음 화면 → 실행 → finally 해제), `_afterNextPaint` 숨겨진 탭에서도 진행, 결과 계산과 렌더링 사이 양보·최신 요청 확인, 유사 후보 전처리 1만 줄마다 양보, 감지 Worker 기준 2만 줄, 첫 화면부터 패턴 버튼 비활성 |
| Phase 30 (19) | UI 정제 1단계 — `index.html` 클래스 전부 `style.css`에 정의, 토큰 명도 대비 4.5:1 이상(라이트·다크 × 기본·인디고·포레스트 스킨), 마크업에 단축키 문자열 하드코딩 없음·keydown은 `SHORTCUTS` 표로 판별·표기 요소가 표 참조, `<main>` 랜드마크, 드롭존 이름 = 보이는 글자, 설정 입력·선택 상자 이름, 라벨 for, 스크롤 영역 키보드 접근, 프리셋 목록 listitem·키보드 실행, 표지 썸네일 img alt 7곳, 비활성 패턴 버튼 `disabled`(setPatIdle 단일 경로), 슬라이더·작은 선택 상자 24px |
| Phase 29 (27) | 핵심 5종 프리셋 컴파일·ReDoS 가드·예시 감지/본문 불일치, 결합 정규식 분리 = buildCombinedPat 역변환(매칭 동일)·쪼개지 않는 경우, 엄격 모드 대사·서술문·상태창·종결 표식·번호 목록·연도·금액 제외, 부 리셋 후 1 재인식, 붙은 숫자 줄 빈 줄 검사, 엄격 끔 = 빈 줄만 해제, 종류 분류(kw·vol·side), lineIndex 중복 제거·통계·요약 문구, 숫자 시퀀스(첫 1~20·+5)·파일명 범위 기준점, Worker 동등성(엄격 켬/끔), 상태·토글·구독·저장·호출부 옵션 |
| Phase 28 (17) | 설정 초기화 범위(시작 시 복원 원본·스킨·커스텀 폰트, 기록·프리셋·API 키 유지), 이미지 추출 표지 포함·manifest 속성 순서 무관, 일괄 패턴 4개 결합 정규식 유효·감지·오탐 0(두 경로)·체크/직접 입력 구분·깨진 결합 제거, 간격 분할 lineTitle·splitText 보관·모드 무관 경계·패널 유지·캐시 무효화·일괄 공용 옵션·화수 입력창 기본값·CSS 변수 |
| Phase 27 (5) | 변환 화면 폰트 선택 상자, 커스텀 폰트 업로드는 설정에만, `#cssFont` 목록 복제·id 제거·값 동기화, 선택 → `#cssFont` 반영·저장, 목록 재생성·요약 갱신 때 동기화 |
| Phase 26 (4) | '이전 작업 이어서 하기 묻기' 설정 토글(기본 켜짐)·저장/복원, 끄면 확인 팝업·자동 저장 생략 + 저장 작업 삭제, 토글 액션 연결 |
| Phase 25 (6) | 줄바꿈 정규화 — CR 단독·CRLF·혼합 → LF, LF 원문 유지, `fileToText`·`readFileSlice` 출구 정규화, CR 단독 EUC-KR 슬라이스 줄 동기화 |
| Phase 24 | 표지 검색 어댑터 실측 — 리디 `__NEXT_DATA__`·카카오 bff API·네이버 원본 해상도·노벨피아 POST JSON, 병렬 조회 (`tests/cover-health.js` 주간 점검) |
| Phase 23 (6) | 이미지 형식 바이트 판별(PNG·JPEG·WebP·GIF·AVIF)·실제 형식 우선, 글꼴 목록 재생성 시 커스텀 옵션·선택 유지, 로드 경합 복원, 미사용 커스텀 폰트 미포함·경고 문구 |
| Phase 22 (15) | wasm SRI = 파일 해시, 형식·fsType 판별, cmap(4·12) 읽기, 글자 수집(서로게이트·제어 문자·템플릿 문구), **HarfBuzz 실제 서브셋(TTF·OTF) 쓰인 글자 유지·용량 감소**, 엔진 1회 로드, 서브셋 금지·WOFF2·엔진 실패 → 원본, 리포트 문구, EPUB(`tests/out/22_font_subset.epub`) 문서 글자 ⊂ 폰트, 편집 탭 재서브셋·누락 글자, 연결·설정·CSP |
| Phase 21 (4) | SW `_plain` 실제 동작(리디렉트 응답 → 새 응답·헤더 유지), 프리캐시·페이지 이동·로컬 저장 모두 `_plain`, 화면 없을 때만 즉시 활성화, CACHE_VERSION 해시에 sw.js 코드 포함 |
| Phase 20 (8) | JS 마크업 style 속성 0·setAttribute('style')·페이지용 <style> 없음, CSP style-src 'self'+Google Fonts(헤더 = meta, unsafe 없음), Phase 20 클래스 정의 1회·사용 중·하드코딩 색상 없음, 구체적 기존 규칙 위 인라인 값 유지, JS 템플릿 유틸리티 충돌 없음, 템플릿 숨김 요소 hidden+setShown |
| Phase 19 (5) | index.html 인라인 style 0, Phase 19 클래스 사용·정의 1회·하드코딩 색상 없음, 한 요소의 유틸리티끼리 같은 속성 충돌 없음, class 속성 중복 없음 |
| Phase 18 (10) | setShown 동작(hidden 토글·인라인 display 정리·null 안전), 인라인 display:none 0·style ≤72, hidden 요소의 style.display 직접 전환 없음, setShown 대상 id 존재, 판독도 hidden 기준, 탭형 전환, 보일 때 display 규칙·하드코딩 색상 없음, [style*=] 선택자 제거 |
| Phase 17 (13) | S.converting 단일 소스(_convertRunning 제거)·버튼 disabled/aria-busy 구독, 다운로드 바 표시·숨김은 S.epubBlob 구독에서만·파일명 먼저 설정, 실제 StateManager 구독 순서, 인라인 style ≤120·id 1회성 style 잔여 0·새 클래스 사용/정의 1회·#id 대상 존재·하드코딩 색상 없음 |
| Phase 16 (15) | manifest 필수 항목·아이콘 실제 크기·file_handlers·launchQueue·SW 프리캐시, 아이콘 버튼 aria-label·div 액션 role/tabindex·progressbar·status·dialog·포커스 트랩, 작업 복원 저장·복원 제안, 기기 프레임, S.txtFiles 구독·제자리 변경 금지, 인라인 style 감소·class 중복 없음 |
| Phase 15 (20) | SW 캐시 버전 = 자산 해시·원자적 설치·JSZip 로컬 SRI, 스트리밍 저장(조각 → 정상 EPUB, `tests/out/15_streamed.epub`), Worker 재사용, API 키 마스킹·저장 끄기, 인라인 핸들러 0·data-action 등록, CSP(헤더 = meta, unsafe 없음), innerHTML 정적 검사 |
| Phase 14 (17) | 폰트 data URI → Fonts/ 파일·manifest·CSS 상대 경로, landmarks(표지·본문 시작, spine 밖 nav 미참조), 접근성 메타(이미지 유무별), 리더기 프로필(다크 CSS·표지 높이·JPG 강제), 비핵심 이미지 형식 변환, TXT 삽입 편집 EPUB(`buildInsertedEpub`) spine·nav·ncx 순서·끝에 추가 → `tests/out/14_*.epub` CI epubcheck |
| Phase 13 (29) | 잡음 줄 프리셋·사용자 정규식·작가의 말 블록, 글자/단어 단위 줄바꿈 병합 = 원래 문단·말줄임표 경계·일반 원고 미감지, 기호 정리, 장면 구분선(메인=Worker·EPUB), 검수 리포트(누락·중복·분할 연재·짧은/빈/긴), 인코딩 직접 지정 strict, 파일 목록 표시 |
| Phase 12 회귀 (29) | 커스텀 폰트 base64 = 표준 인코딩(0~100KB)·손상 데이터 감지·format 키워드, BOM 없는 UTF-16 LE/BE·EUC-KR 감지, 슬라이스 경계(EUC-KR 줄 단위·UTF-16 짝수·UTF-8), URL 표지 쿼리 보존·http(s) 검증·onclick 주입 제거, Gemini 종료 모델·헤더 키·AbortSignal, 다크 모드 CSS, 편집 OPF 경로·dcterms:modified·mimeType |
| Phase 10 회귀 | 본문 렌더링 메인=Worker·이모지/NBSP/엔티티 혼재, 목차 줄 범위 모델(순서 변경·떨어진 병합·비활성·중복 줄·통계), 문단 정합, Worker `DETECT`, 무패턴 20만 줄 성능, 삽화 매핑(서문 제외 순번·화 번호·키워드), 이미지 STORE, xml:lang, StateManager·IDB·SRI·SW CORS·전역 정의 단일화 정적 검사 |
| epubcheck (CI) | `tests/out/*.epub`을 W3C epubcheck 5.1.0으로 표준 검증 |

GitHub Actions(`.github/workflows/test.yml`)가 `main` push와 PR마다 위 검사를 실행합니다. 실패하면 Cloudflare Pages 배포 전에 머지하지 마세요.

> 픽스처를 추가하려면 `tests/fixtures/`에 TXT를 넣고 결과를 눈으로 확인한 뒤 `npm run test:update`로 골든을 갱신하세요.

---

## 🧪 코드 품질 지표

| 항목 | 수치 |
|------|------|
| 총 줄수 | JS 16,562줄 (+ HTML/CSS 3,052줄) — Phase 30 기준 |
| 회귀 테스트 | 622개 통과 (Phase 40 기준) + CI epubcheck |
| 접근성 (axe-core, WCAG 2.2 AA 규칙) | 위반 0 — 5개 탭 × 라이트/다크 × 스킨 3종, 변환 완료 상태 (`tests/measure-runtime.js`) · 이전 기준선 라이트 64·다크 56 |
| 명도 대비 | 토큰 조합 전부 4.5:1 이상 — 라이트/다크 × 스킨 3종 (`tests/measure-design.js`) |
| 첫 화면 (Lighthouse 모바일, 로컬·구글 폰트 차단, 3회) | 성능 95~96 · FCP 약 2.25s — Phase 30은 63~68 · 5.1~6.0s (Phase 31: 스크립트 defer) |
| 목차 확인 반응 (2,000화, INP 근사 5회 중앙값) | CPU 1배 40ms · CPU 4배 104ms (Phase 32 측정) — 기준선 200ms · 584ms, Phase 31 88ms · 144ms (같은 세션) |
| 죽은 코드 | ESLint `no-unused-vars`/`no-undef` + 연결 검사 스크립트로 전수 정리 (Phase 6), 미사용 CSS 규칙 71·키프레임 10·토큰 4 제거 (Phase 7) |
| 구문 오류 | 0개 (`node --check` 전 파일 통과) |
| 중복 ID | 0개 |
| 하드코딩 색상·반경·그림자 | 규칙 안 리터럴 0 — 모두 토큰 (`tests/measure-design.js`, Phase 32) · 보정 계산 기준선 색 18종/22회 · 반경 4종 · 그림자 33종 |
| 움직임 | 무한 반복 애니메이션 1개(진행 막대 광택) — 기준선 11개 (Phase 32) |
| 화면 아이콘 | 이모지 0 → SVG 스프라이트 18종(`index.html` 첫머리, `icon()` in core.js) — 기준선 화면 이모지 218자 (Phase 32) |
| JS 인라인 스타일 | `.style` 대입 66곳(진행률·좌표·사용자 글꼴/색·일시 상태만) — 기준선 242곳 (Phase 32) |
| 변환 탭 정보 구조 (`tests/measure-ia.js`, 200화 파일 넣은 뒤) | 보이는 조작 요소 24개 · 변환 버튼까지 Tab 33번 · 문서 높이 데스크톱 1.4화면/모바일 2.45화면 — Phase 32는 120개 · 400번+ · 2.85/3.44화면 (Phase 33) |
| 일괄 변환 상태 파악 (`tests/measure-batch.js`, 모바일, 파일 7개) | 클릭 0번 · 파일을 넣고 0.36~0.40초 뒤 7개 모두 배지 — Phase 34는 파일마다 '목차 확인' 7번 (처리 시간만 합쳐 2.0초) (Phase 35) · 클릭 없이 원인이 보이는 파일 3개(누락 화 번호·다음 행동) — Phase 35는 0개 (Phase 36) · 자동 감지가 못 잡는 형식(`◈ N ◈`)·한 화만 다른 형식(`47편`)을 '목차 확인' + 줄 1번 = 2번 눌러 준비로 — Phase 36은 정규식 직접 입력 (Phase 37) · 파일 7개를 넣은 첫 화면에 통째로 보이는 파일 3개(첫 행 466px · 행 79px) — Phase 37은 0개(첫 행 932px · 행 97px) (Phase 38) · 변환 제목에서 범위·완결 표기가 사라진 파일 0/6 · 표지 검색어에는 표기 없음 · 1개 실패를 되살리는 데 그 파일 1개만 0.28초 (이전 7개 전체 1.06~1.14초) · 표지 검색 결과가 변환 표지로 들어감 (이전 0) (Phase 39) |
| 간격 분할 경계 정확도 (`tests/measure-interval.js`, 합성 원고 30개) | 제목 그대로 98.1→**100%** · 낯선 제목 2.7→**99.8%** · 제목 없음 4.1→**87.7%** (Phase 40) |
| 변환 결과 신뢰 (Phase 34) | 변환 직후 EPUB 구조 검사 9항목(2,000화 0.8초 · CPU 4배 3.1초) · 실제 XHTML·CSS 미리보기(기기 틀 4종) · 본문 정리 전후 비교 — 구조 검사는 EPUBCheck 전체를 대신하지 않음 |
| 네트워크 회복력 | 프록시 실패 시 Direct Fetch 자동 폴백 구조 |
| 캔버스 무결성 | 외부 표지를 Blob → Object URL로 받아 캔버스에 그림 (Tainted Canvas `SecurityError` 회피 구조) |
| 타임아웃 보호 | fileToText 30초, splitChapters 2분, 프록시 네트워크 8초 제한 |
| 탭 렌더링 안정성 | Reflow 레이턴시 0ms (display 표준 토글 격리 전환 완료) |
| 파비콘 렌더링 | Base64 SVG 인라인 주입 — 퍼센트 인코딩 충돌 버그 0건 |

---

## 📝 아키텍처 진화

```
단순 FileReader + 동기 ZIP 생성
↓
Web Worker 격리 + Transferable ArrayBuffer
↓
StateManager(Proxy) + EventBus + 탭별 상태 격리
↓
Service Worker 캐시 + IndexedDB 영속화 + 병렬 처리
↓
meta-block 계층 분리 + opt-card 2단 레이아웃
mini-reader 실시간 미리보기 + regex-feed 피드백 패널
btm-status 스티키 변환 바
↓
컬러 스킨 3종 + 모바일 스와이프 탭 + 챕터 통계 (I 시리즈)
B 시리즈 버그 수정 10개 + Toast HTML 지원 (I9 delta)
드롭존 전면 SVG 교체 (일괄변환·삽입 포함)
↓
파일 분리 리팩토링: main.js → core/convert/ui-state/settings/edit/cover-search
스마트 패턴 변환 (Gemini API + 로컬 로직)
표지 검색 모달 (플랫폼 링크 스트립)
settings.js 구문 오류 수정 (고아 코드 블록 제거)
↓
[ Layer 4: Infrastructure / Core Proxy Utility ]
├── window.proxyGet / proxyGetBlob (8s Timeout / ArrayBuffer Chunk)
├── Failover Recovery (Fallback to Direct Fetch)
└── Security Protection (X-NovelEPUB-Token & MIME Filter)
↓
[ Layer 5: Business Adapter / cover-search.js ]
├── Same-Origin Sandbox Image Loading (URL.createObjectURL)
└── Platform Cover Fetchers (Kakao, Naver, Ridi, Novelpia with .file Guard)
↓
[ Phase 5: 표준 display 토글 격리 및 물리 마이크로 인터랙션 오케스트레이션 ]
├── display: none/block 표준 탭 격리 (content-visibility 실험적 속성 전면 제거)
│   └── switchPage() 후 window.scrollTo(0, 0) 뷰포트 스크롤 리셋 가드 주입
├── Folio 프리미엄 미니멀리즘 디자인 시스템
│   ├── CSS clamp() 유동 반응형 타이포그래피 + word-break: keep-all
│   ├── #0e0c0a OLED 심해 다크 브라운 테마 + backdrop-filter 글래스모피즘
│   ├── --tab-indicator-x/w 연동 cubic-bezier 스프링 슬라이딩 탭 인디케이터
│   ├── _setupHeaderCompact() 스크롤 감지형 헤더 수축 시스템
│   ├── neonBorderPulse / liquidFlow / toastSpringIn,Out 키프레임 오케스트레이션
│   ├── MutationObserver body.modal-open 3D 레이어 배경 침강 효과
│   └── 커스텀 스크롤바 테마 바인딩 + floatBob 빈 상태 연출
└── 인프라 제로 오버헤드 파비콘
    └── SVG → Base64 Data URI 인라인 주입 (퍼센트 인코딩 충돌 버그 근본 해결)
↓
[ Phase 6: 표준 준수 · 단일 진실의 원천 · 회귀 안전망 ]
├── 패턴 정의 3중 복사본 → parser.js 단일 소유 (Worker 소스는 toString 직렬화로 생성)
├── worker.js 미사용 파싱 경로(PARSE_CHAPTERS/PROCESS_FILES 등) 제거 → 인코딩 전담
├── EPUB3: dcterms:modified · OCF container 네임스페이스 · 출판사 설정 · urn:uuid
├── 권 > 화 계층 목차 (buildTocTree) + 시리즈 메타 (belongs-to-collection / calibre:series)
├── tests/ 골든·Worker 동등성·EPUB 구조 테스트 + GitHub Actions epubcheck
├── 마크업이 없어 동작하지 않던 UI 9종 연결 (변환 리포트·스파크라인·목차 직접 편집·여백 아코디언 등)
├── 파싱: 제목 원문 보존·전각 숫자·번호 목록 가드·무패턴 페이지 분할·미리보기=변환 매칭 일치
└── 죽은 코드·끊긴 연결 전수 정리 (ESLint + data-action/id 연결 검사)
↓
[ Phase 9: 배포 안정성 · 보안 · 단축키 ]
├── SW: main.js 프리캐시 누락 수정, 하드코딩 버전 비교(CHECK_CACHE) 제거 → 표준 reg.update() 갱신
├── SW: '지금 업데이트'가 대기 중인 새 SW에 SKIP_WAITING 전송, 첫 방문 자동 새로고침 제거
├── SW: 외부 Cache-first를 JSZip·웹폰트로 한정 (표지 검색 결과 고착·캐시 무한 증가 해소)
├── 보안: 목차 차트 툴팁 textContent 전환, Toast/confirm `_sanitizeHtml` (on* 속성·javascript: URL 제거)
├── 단축키: 중복 keydown 핸들러 제거 (Ctrl+Space 변환 2회·Ctrl+/ 무반응), 변환·일괄 변환 재진입 방지
├── 글자수 차트: 화수가 많으면 구간 묶음 + 폭 전체 사용, 툴팁 요소 1개 재사용
└── 색상 토큰: --on-accent·--overlay·--red·--purple·스킨 견본 토큰, 강조색 글로우는 color-mix(var(--accent))로 스킨 연동
↓
[ Phase 10: 출력 정확성 · 목차 모델 · 알고리즘 최적화 ]
├── 본문 렌더링 단일 소스: EPUB Worker 손 복사본 폐지 (sysmsg 오분류·이모지/확장 한자 삭제·NBSP 붙음·엔티티 혼재 XHTML 깨짐 해결)
├── 목차 줄 범위 모델: 드래그 순서·떨어진 병합·분리·비활성이 EPUB 출력과 일치, 원문 메모리 1벌
├── 목차 가상 스크롤 · 병합 후 제목 편집 영역 · 짧은 챕터 '전체 제거'가 짧은 항목 자신을 제거
├── 변환 흐름: AbortController 중단(모든 단계), 히스토리 저장 비차단(IDB onabort), 실패는 오류 박스, 문단 정합 반영, 삽화 매핑 보정
├── 성능: bestPat 9배·디코딩 캐시·파일 1회 읽기·이중 렌더 제거·이미지 STORE·미리보기 감지 Worker
├── EPUB 편집: mimetype STORE 첫 항목, 직접 편집 spine id = manifest id, 챕터 시작 줄 표 기반 매핑
└── 상태·배포: StateManager.set 배열 비우기 제거, window._autoSplitActive 정의 1곳, JSZip SRI + SW CORS 캐시
↓
[ Phase 11: 회귀 복구 · v3 기능 이식 ]
├── 917b27b가 Phase 10 이전 계열의 convert.js·parser.js로 덮어써 detectToc·buildTocTree 등 소실 → EPUB 생성·편집 ReferenceError
├── Phase 10 코드로 복구 후 v3 기능만 재적용 (테스트 232 → 248, 미정의 참조 HEAD 27종 → 0)
├── TocEngine 형식 계열: [N] 제목 · N - 제목/N: 제목 · 제N막, 전각 공백 제목 정규화
├── 간격 분할 엔진 computeIntervalSplit 분리 (변환 탭·일괄 변환 공용): 첫 화 1줄 고정·제목 줄 앵커/가산점·단조 증가
└── 일괄 변환 간격 분할(N화) UI · 100% 일치 프리셋 자동 채택 · '[ 파일명.txt ]' 프리셋 정규식 수정
↓
[ Phase 12: 테스트 밖 경로 버그 수정 ]
├── 커스텀 폰트: base64 청크(8192 → 3의 배수) 손상·format("ttf") 무시로 폰트가 한 번도 적용되지 않던 문제, 저장된 손상 폰트 감지·재업로드 안내
├── Gemini: 종료 모델(2.0/1.5) 교체 + models.list 자동 탐색, '할당량 초과' 오안내 제거, 키 헤더 전송, AbortSignal 연결
├── URL 표지: 캐시 우회 쿼리가 기존 쿼리를 깨던 문제, 투명 PNG 검은 배경, 프록시 체인 경유, onclick URL 주입 제거, 암묵 전역 event 제거
├── 인코딩: 감지 단일 소스(worker.js 복사본 제거), BOM 없는 UTF-16, 앞 64KB만 읽기·캐시, EUC-KR·UTF-16 대용량 샘플 슬라이스
├── EPUB CSS: 글자색·배경색 중 하나만 지정 시 다크 모드에서 읽을 수 없던 문제
└── EPUB 편집: OPF 경로 container.xml 기준, dcterms:modified 갱신, 결과 mimeType, CSS 덮어쓰기 확인, 손상 EPUB 안내
↓
[ Phase 13: 변환 품질 ]
├── 본문 정리 파이프라인 applyTextCleanup (잡음 줄 → 줄바꿈 병합 → 문단 정합 → 기호 정리) — 변환·일괄 변환·미리보기 공용
├── 장면 구분선 <hr class="scene"/> (renderBodyHtml 단일 소스, EPUB Worker 동일)
├── 변환 전 검수 리포트: 누락 화수·중복·빈/짧은/긴 챕터 → 클릭 시 목차 이동
├── 인코딩 직접 지정: 파일 목록 선택 상자, 직접 지정 시 UTF-8→EUC-KR 자동 보정 생략
└── 버그: 변환 탭 파일 목록이 hidden 속성에 막혀 보이지 않던 문제, 일괄 변환에 문단 정합이 적용되지 않던 문제
↓
[ Phase 14: EPUB 호환 ]
├── 커스텀 폰트 OEBPS/Fonts/ 파일 + manifest (data URI 제거)
├── nav landmarks(cover·bodymatter) + 접근성 메타데이터(schema:access*)
├── 리더기 프로필 6종: 표지 최대 높이·다크 모드 CSS·삽화 JPG 강제
├── 비핵심 이미지(BMP·TIFF·AVIF·HEIC) 항상 JPG, 변환 실패 이미지는 건너뜀(이전: 편집 탭 전체 중단)
└── TXT 삽입 편집을 순수 함수 buildInsertedEpub로 분리 → 편집 결과 EPUB도 CI epubcheck, 본문 정리·장면 구분선 적용
↓
[ Phase 15: 성능 · 보안 ]
├── 스트리밍 저장: 저장 위치를 먼저 고르면 Worker가 ZIP 조각을 파일에 바로 기록 (메모리에 결과 Blob 없음)
├── JSZip 로컬 배포 + SW 버전 단위 원자적 캐시 (CACHE_VERSION = 자산 해시, npm run stamp, 테스트가 일치 검사)
├── EPUB Worker 재사용 (소스·Blob URL 1회, 유휴 30초)
├── API 키 마스킹·기기 저장 선택, 인라인 on* 핸들러 0 → CSP script-src 'self' (_headers + meta)
├── innerHTML 정적 검사(escHtml 또는 safe-html 주석), 미니 리더·설정 칩 폰트 이름 XSS 수정
└── 표지 검색 플랫폼 주간 점검 워크플로 (tests/cover-health.js)
↓
[ Phase 16: UX · 유지보수 ]
├── 앱 설치: manifest + 아이콘 + file_handlers/launchQueue (.txt 파일을 앱으로 열기)
├── 작업 복원: TXT·편집 목차·메타·표지를 SettingsDB에 자동 저장 → 다시 열면 복원 제안
├── 미니 리더 기기 프레임(폰·태블릿·6″ 리더), 접근성(aria·포커스 트랩·Esc·포커스 복귀·키보드)
├── StateManager 구독: S.txtFiles 변경 → 하단 바 (제자리 splice 제거 → 순서 변경·개별 제거 후 갱신 누락 해결)
└── 인라인 style 266 → 183 (반복 패턴 19종 유틸리티 클래스, 5개 탭 스크린샷 픽셀 동일 확인)
↓
[ Phase 17: 상태 구독 · 스타일 정리 2단계 ]
├── S.converting(StateManager) 단일 소스 → 변환 버튼 disabled·aria-busy를 구독이 반영 (모듈 변수 _convertRunning 제거)
├── S.epubBlob 구독 → 다운로드 바 표시·숨김 (변환 완료·초기화·새 파일 경로의 직접 호출 제거, 파일명 먼저 설정)
└── 인라인 style 183 → 120 (반복 패턴 18종 클래스 + id 요소 1회성 style 27곳 → #id 규칙, 3개 화면 × 5개 탭 · 숨김 패널 강제 표시까지 픽셀 동일)
↓
[ Phase 18: 표시 전환 단일 경로 ]
├── setShown(el,on) (core.js) — hidden 속성으로 숨김, 보일 때의 display(flex·block·grid)는 style.css #id 규칙
├── 인라인 display:none 48곳 → hidden 속성, 해당 요소의 style.display 토글·판독 약 90곳 → setShown / el.hidden (6개 파일)
└── 인라인 style 120 → 72, 이전/이후 동등성: 계산된 display 53개 요소 · 사용 흐름 23단계 보임 상태 · 25개 화면 픽셀 모두 동일
↓
[ Phase 19: 인라인 style 0 ]
├── id 없는 1회성 style 72곳 → 원자 유틸리티 45개(u-gap-8·u-py-4·u-bb 등) + 의미 클래스 16개(rx-guide·note-yellow·sec-caps·edit-tabs-bar 등)
├── 변환 스크립트가 클래스 조합 = 원래 선언(속성·값)인지, 같은 속성을 두 클래스가 지정하지 않는지 요소마다 검사
└── index.html style 속성 72 → 0, 계산된 스타일 546개 속성 × 71개 요소 × 3개 화면 모드 동일 · 25개 화면 픽셀 동일
↓
[ Phase 20: CSP style-src 'unsafe-inline' 제거 ]
├── JS 템플릿 style 속성 164곳 → 클래스 (정적 143곳 자동 변환·선언 일치 검사, 동적 색 → 고정 토큰 클래스, 숨김 → hidden + setShown)
├── 새 유틸리티 53개 + 의미 클래스 32개 (modal-card·tag-xs·tone-*·stat-chip·chip-*·preset-opt·inp-sm·kbd-key·spark-bar 등)
├── 인라인이 이기던 더 구체적인 기존 규칙 3곳(#toc-search·#shortcutHelp kbd·.mill-row input)은 범위 지정 규칙으로 이전 값 유지
└── 사용 흐름 24단계 × 문서 전체 요소 계산된 스타일 이전 = 이후, 엄격 CSP에서 위반 0 → _headers·meta의 style-src에서 'unsafe-inline' 제거
↓
[ Phase 28: 전체 기능 점검 후 수정 · 간격 분할 목차 제목 선택 ]
├── 설정 초기화가 글꼴·줄간격·스킨·커스텀 폰트를 실제로 기본값으로 (novelepub_prefs가 다시 복원하던 문제)
├── EPUB 편집 '이미지 추출'에 표지 포함 (본문 챕터만 훑어 표지를 못 찾던 문제)
├── 일괄 변환 패턴 여러 개 선택 (두 번째 선택부터 무시 + 결합 정규식 괄호 깨짐)
├── 간격 분할 목차 패널: 시작 줄 번호·내용 표시, 제목 '본문 줄 그대로 ↔ N화' 선택 (변환 탭·일괄 변환)
└── 화수 입력창: '<br>'가 글자로 보이던 문제 + 추천 화수가 빈칸으로 들어가던 문제
↓
[ Phase 29: 선택 정규식 3단계 파이프라인 ]
├── 결합 정규식 → 개별 정규식(_splitCombinedPattern) → OR 매칭 · lineIndex 중복 제거
├── 오탐 필터: 45자 · 대사 · 서술 종결어미 · 번호 목록 · 장식 줄 속 문장/종결 표식
├── 문맥 검증: 앞뒤 빈 줄 차등(엄격 토글) + 숫자만 제목 번호 흐름(첫 1~20 · +5 · 부/권/외전 리셋)
└── 핵심 5종 프리셋(한국어 회차/장 · 영문 챕터 · 프롤로그/외전/특외 · 장식 기호 · 숫자 단독/부제)
```

---

## 🔧 Troubleshooting

### 칩을 골랐더니 본문 문장·연도·대사까지 목차가 됨 (해결됨 — Phase 29)
**증상**: `숫자만`·`N. 제목` 같은 칩을 고르면 `2026`, `3 명의 병사가 달려왔다.`, `"1화 봤어?"`가 챕터로 잡힘.  
**원인**: 선택 정규식을 하나로 합쳐 매칭만 하고 번호 목록만 제외.  
**해결**: 3단계 파이프라인(후보 추출 → 오탐 필터 → 문맥·번호 연속성). 빈 줄 없이 붙어 있는 원고라 제목이 빠지면 `패턴 직접 지정`의 **엄격한 문맥 검증**을 끄세요.

### '설정 초기화'를 눌러도 글꼴·스킨이 그대로 (해결됨 — Phase 28)
**증상**: 초기화 후 새로고침해도 고른 글꼴·줄간격·여백·스킨·커스텀 폰트가 남아 있음.  
**원인**: `epub_css`·`epub_extra`만 지웠는데, 시작 시 `loadUserPrefs()`가 설정 사본 `novelepub_prefs`에서 다시 복원. 스킨·커스텀 폰트(IndexedDB)는 지우지 않음.  
**해결**: 설정 관련 키 전체 + 커스텀 폰트 삭제 후 새로고침. 변환 기록·저장한 프리셋·API 키·다크 모드는 유지.

### 일괄 변환에서 패턴을 여러 개 체크해도 하나만 적용됨 (해결됨 — Phase 28)
**증상**: 두 번째 체크부터 반영되지 않고, 적용하면 첫 패턴으로만 목차 감지.  
**원인**: 첫 체크 때 그 패턴이 '직접 입력'칸에 자동으로 채워지고, 이후엔 '직접 입력 우선' 규칙이 체크박스를 무시. 결합 시 각 패턴의 바깥 괄호를 떼어 `(?:chapter|part|ch)…` 같은 패턴이 깨진 정규식이 됨.  
**해결**: 마지막으로 손댄 쪽(체크박스 / 직접 입력)을 기준으로 결합, 각 패턴을 그룹으로 감싸 OR 결합, 패널을 다시 열면 체크 상태 복원.

### 특정 TXT만 화가 하나도 감지되지 않음 (해결됨 — Phase 25)
**증상**: 다른 파일은 정상인데 어떤 파일은 분석 결과 0화, 미리보기에서 본문이 한 덩어리.  
**원인**: 줄바꿈이 CR(`\r`)만 있는 파일(구형 Mac·일부 변환기 출력). 앱이 `\n` 기준으로 줄을 나눠 파일 전체가 1줄로 읽힘.  
**해결**: 파일을 읽을 때 CR·CRLF를 LF로 통일. 메모장 등에서 다시 저장할 필요 없음.

### 표지 온라인 검색 결과가 없거나 엉뚱한 그림만 나옴 (해결됨 — Phase 24)
**증상**: 리디·카카오 결과 0건, 네이버 표지가 작음, 노벨피아 결과가 메뉴 아이콘·기본 프로필 그림.  
**원인**: 플랫폼 개편 — 리디는 Next.js JSON, 카카오·노벨피아는 결과를 브라우저에서 그림(HTML에 없음), 네이버는 썸네일 접미사 변경. 노벨피아 가짜 결과가 웹 폴백까지 막음.  
**해결**: 리디 `__NEXT_DATA__`, 카카오 bff 검색 API, 노벨피아 `POST /proc/novelsearch/` JSON, 네이버 `?type=` 제거. 카카오는 Worker가 bff 요청에 `Referer: https://page.kakao.com/`을 보내야 동작(현재 403 → 빈 결과).

### 커스텀 폰트를 올려도 EPUB 본문에 적용되지 않음 (해결됨 — Phase 23)
**증상**: 폰트 파일은 EPUB에 들어가는데 `body{font-family}`가 'Noto Sans KR' — 용량만 늘고 리더기에서 커스텀 폰트가 보이지 않음. 새로고침하면 고른 글꼴이 첫 항목으로 돌아감.  
**원인**: `buildFontDropdown()`이 글꼴 목록을 `innerHTML`로 다시 만들며 커스텀 폰트 옵션(`#customFontOpt`)을 지우고, 먼저 복원한 저장 선택도 지움.  
**해결**: 목록을 다시 만들 때 커스텀 옵션·현재/저장 선택 유지, 비동기 복원 뒤 저장 선택 재적용. 커스텀 폰트를 쓰는 규칙이 없으면 EPUB에 넣지 않고 변환 리포트에 경고.

### 표지가 PNG인데 image/jpeg로 들어감 (해결됨 — Phase 23)
**증상**: epubcheck `OPF-029` (img_0000.jpg가 image/jpeg와 맞지 않음). 표지 검색으로 고른 표지에서 발생.  
**원인**: 표지 검색 결과를 실제 형식과 관계없이 `cover.jpg`로 저장, 변환 시 파일 이름만 보고 형식 판단.  
**해결**: 파일 앞부분 바이트로 실제 형식 판별 → PNG 표지는 의도대로 JPG 변환.


### 두 번째 방문부터 '사이트에 연결할 수 없음 (ERR_FAILED)' (해결됨 — Phase 21)
**증상**: 첫 방문은 정상, 서비스 워커가 설치된 뒤 다시 열면 `net::ERR_FAILED`.  
**원인**: Cloudflare Pages가 `/index.html`을 `/`로 308 리디렉트(pretty URL) → SW가 프리캐시한 `./index.html`이 '리디렉트를 거친 응답'이 되고, 이를 페이지 이동 응답으로 돌려주면 Chrome이 네트워크 오류로 처리. Phase 15의 SW 재작성부터 있던 문제.  
**해결**: 캐시에 넣기 전·응답 직전에 리디렉트 흔적을 지운 새 응답으로 교체(`_plain`), 화면이 하나도 열리지 못한 상태면 새 SW가 바로 활성화. 배포 후 한두 번 새로고침하면 복구되며, 바로 열려면 `Ctrl+Shift+R`(SW 우회) 또는 개발자 도구 → Application → Service Workers → Unregister.


### `content-visibility` 탭 렌더링 버그 (해결됨)
**증상**: 탭 전환 시 하단 UI 밀림, 콘텐츠 화이트아웃(white-out) 발생, Reflow 레이턴시 불규칙.  
**원인**: `content-visibility: hidden` 및 `contain-intrinsic-size` 실험적 CSS 속성이 브라우저 렌더링 엔진과 충돌하여 탭 패널의 레이아웃 재계산 타이밍이 어긋남.  
**해결**: 해당 실험적 속성을 전면 제거하고, `display: none !important` / `display: block !important` 표준 토글 격리 방식으로 교체. `switchPage()` 완료 시점에 `window.scrollTo(0, 0)` 방어 코드를 추가 주입하여 뷰포트 잔류 스크롤 문제 병행 해소.

### 파비콘 이모지 폴백 버그 (해결됨)
**증상**: `<link rel="icon">` Data URI 설정 시 브라우저가 SVG를 파싱하지 못하고 기본 이모지로 폴백.  
**원인**: SVG 소스 내 `#`, `<`, `>`, `"` 등의 특수문자를 퍼센트(`%`) 인코딩하여 Data URI로 삽입하면 일부 브라우저의 URL 파서가 올바르게 처리하지 못함.  
**해결**: SVG 소스 전체를 `btoa()` 방식으로 Base64 인코딩하여 `data:image/svg+xml;base64,...` 형식으로 변환. 바이너리 레벨의 불투명한 데이터 블록으로 전달하므로 파서 충돌 원천 차단.

---

## 📄 라이선스

MIT License

---

*NovelEPUB — 소설을 전자책으로, 빠르고 안전하게.*
