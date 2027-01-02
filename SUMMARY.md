# NovelEPUB 개발 세션 Summary

## 프로젝트 개요

**NovelEPUB** — TXT → EPUB3 변환기  
순수 프론트엔드 SPA. 서버 없이 브라우저에서 모든 처리 완료.  
총 코드량: **약 16,750줄** (JS·HTML·CSS 15개 파일 + 테스트)

---

## 세션별 작업 이력

### Phase 1 — 구조 안정화

#### 버그 수정
- `main.js` `showErrorBoundary` 고아 본문 (`Illegal return statement`) 제거
- `parser.js` 고아 문자열 연결 코드, `idbSet` try 블록 누락 catch 추가
- Optional Chaining 136곳 추가, 좌변 할당 복원
- `_chaptersCache` 무효화 정책: `파일명:크기:lastModified§패턴§설정해시` 조합 키
- `DataTypes.Integer` 대소문자 오류, `lagitude` 타입 수정

#### 아키텍처 수정
- `SettingsDB._dbPromise` 싱글톤 → 경합 조건 해결
- `fileToText` Promise 안전성: 30초 타임아웃 + done() 래퍼 + 이중 폴백
- `splitChaptersAsync` 2분 타임아웃 + 동기 폴백
- `handleTxt` 디바운스 + `optAutoPreview` null 가드
- `getParserWorker` 중복 if 데드코드 → `resetParserWorker()` 분리
- `StateManager.reset()` 대용량 배열 null 해제 → GC 유도
- `switchPage` contentVisibility='hidden' + `_tabRendered` 지연 렌더링
- `getCssVar` 헬퍼 추가, 하드코딩 색상 상쇄

### Phase 2 — UI/UX 시각 계층 고도화

#### 레이아웃 및 컴포넌트
- `meta-block` 설정 구조화 (기본정보 / 분할규칙 분리)
- `opt-card-layout` 2단 그리드 (좌측 옵션 1fr + 우측 미니리더 260px)
- `mini-reader` 실시간 스타일 적용 + 0.4초 flash 이펙트
- `#regexFeed` 동적 패널 추가 (감지 수, 경고문구, 5행 preview)
- `btm-status` 플로팅 스티키 액션 바 배치

#### 마이크로 인터랙션 (10종)
- 헤더 타이포 브랜딩 (`font-weight:900`, pill형 부제)
- 섹션 헤더 `border-left` 포인트 바 국소 적용
- 설정 카드 hover 인터랙션 (`translateY(-2px)`)
- 하단 변환 버튼 풀너비 확장 + 글라스모피즘 + `btmShimmer` 무브먼트
- 드롭존 3곳의 이모지를 파일 형상화 인라인 SVG로 리포밍 (다크모드 인지 보장)
- `_lastPageIndex` 기반 탭 스와이프 슬라이딩 방향성 애니메이션 (`slideFromRight` / `slideFromLeft`)
- 결과 연출 시퀀스 (Shimmer 0.7초 → Count-Up 600ms → 다운로드 버튼 Pulse)
- 배지 칩 형태의 현재 설정 요약 컴포넌트 (`updateSettingsSummary`)
- 컬러 테마 스킨 3종 기능화 및 `localStorage` 영속 세팅
- 모바일 가용 범주 확장을 위한 52px 임계값 수평 스와이프 제어 IIFE (`setupSwipe`)

### Phase 3 — 챕터 통계 엔진 (I 시리즈) 및 정밀 디버깅 (B 시리즈)

#### I 시리즈 통계 고도화 (10개)
- `tocItems.body` 및 `bodyLen` 파싱 시점 동시 보관 구조 수립 (드래그 정렬 시 유실 제로)
- 상단 대시보드 내 [총 글자 수 · 평균 글자 수 · 짧은 챕터 카운트] 트리플 배지 인터페이스 가동
- `4.5k`, `1.2만` 단위 축약 유틸 탑재
- `localStorage` 연동형 최소 글자 수 조절 슬라이더 (20~500자 스케일) 바인딩
- 짧은 챕터 경고 배지 클릭 시 해당 가상 스크롤 인덱스로 강제 타겟팅 포커스
- 글자 수 배지 마우스 오버 시 본문 선두 3개 라인을 팝오버 툴팁으로 실시간 바인딩
- `#tocMiniChart` 콘테이너 내 인라인 SVG 기반의 챕터별 용량 미니 막대그래프 동적 생성기 장착
- 3개 연속 미달 구역 탐지 시 이합 집산 알고리즘에 기초한 병합 권고 Toast 경고 연출 (6000ms 유지)
- 재추출 토글 시 직전 데이터와의 편차를 추적하여 증감 배지를 표출하는 delta 시스템 연동 (I9 스펙)
- 목차 메타데이터와 용량 지표를 일체화하여 하드카피하는 텍스트 파일 익스포터 구축 (`exportTocWithStats`)

#### B 시리즈 데이터 무결성 디버깅 (10개)
- `updateTocStat` 갱신부 내 미반영되었던 활성 노드 글자 수 누적 산식 전면 재조정
- 드래그 바인딩 시 정렬 슬라이스 상하 반전으로 인한 0글자 오매칭 버그 척결
- 반올림 오차로 소수점 버림 없이 정확한 k단위를 표기하는 `.toFixed(1)` 래퍼 가이딩
- 하드코딩되었던 의심 경계 수치를 전역 `SUSP_THRESHOLD` 상수로 일원 통제화
- 라스트 챕터 인덱스 자르기 시 발생하던 배열 오버슈트를 `body` 가상 메모리 다이렉트 바인딩으로 상쇄
- 비활성화 처리된 유저 배제 챕터를 통계 가동 합산에서 완전 무시하는 인터셉터 루틴 삽입 (`if(!t.enabled) return`)

### Phase 4 — 엔터프라이즈 프록시 허브 구축 및 플랫폼 어댑터 전면 수술

#### 1) core.js 인프라 레이어 신설
- **통합 인프라 수립**: 파편화되어 있던 다중 프록시 로직을 `core.js` 하단 레이어로 완전 강제 통합.
- **Failover 안전 백업망**: Cloudflare Workers 허브 거부 혹은 5xx 에러 발생 시 콘솔 경고 후 원본 URL로 안전하게 2차 직접 요청하는 복구 매커니즘 탑재.
- **보안 가드**: 도용 방지용 `X-NovelEPUB-Token` 커스텀 헤더 주입 및 비정상 스트림을 방어하는 MIME-Type 화이트리스트(`image/`, `application/json`, `text/`) 필터 세팅.
- **안정성 강화**: 구형 브라우저 호환성을 해치던 `AbortSignal.timeout()`을 적출하고 `AbortController + setTimeout` 구조로 전면 컴파일.

#### 2) cover-search.js 이미지 오염 차단 및 데드코드 숙청
- **Tainted Canvas 원천 봉쇄**: 외부 자원을 이미지 객체에 직접 바인딩하던 레거시를 파괴하고, 프록시 버퍼를 통해 샌드박스화된 로컬 `Blob`을 수집한 뒤 `URL.createObjectURL(blob)` 주입 구조로 대수술. 브라우저가 자사 도메인 자원으로 인지하게 하여 **`SecurityError`를 완벽하게 기술적으로 해결**.
- **ReferenceError (P0) 긴급 구제**: 네이버/카카오 표지 검색 모달 내 잔류하던 구형 `PROXIES` 전역 배열 참조 파편을 색출하여 신규 전역 상수 및 `typeof` 예외 가드로 긴급 대체.
- **데드코드 삭제 (P1)**: 프로젝트 내 호출부가 단 한 곳도 존재하지 않던 고립 함수 `proxyFetchRace` (13줄)를 완전 격리 및 안전 적출.
- **노벨피아 특이 규격 자산화**: 노벨피아 이미지 특유의 `_ori.file` 주소가 정규식 검사에서 드롭되는 문제를 막기 위해 `isValidImg` 내 특수 매칭 토큰을 확장하고, 상대경로 프로토콜 정규화 결합.

### Phase 5 — UI/UX 대개혁 및 런타임 안정화

#### 1) 렌더링 아키텍처 교정 — 실험적 속성 전면 제거

- **`content-visibility` / `contain-intrinsic-size` 속성 적출**: Phase 1에서 지연 렌더링 최적화를 목적으로 도입한 실험적 CSS 속성이 특정 브라우저 렌더링 엔진과 충돌하여 탭 전환 시 하단 UI 밀림(레이아웃 시프트), 콘텐츠 화이트아웃, 불규칙 Reflow 레이턴시를 야기함을 확인.
- **표준 `display` 토글 격리 방식 전환**: 모든 탭 패널의 가시성 제어를 `display: none !important` / `display: block !important` 쌍으로 재구성. 브라우저 렌더링 엔진의 레이아웃 트리에서 완전히 제거되었다가 복원되는 표준 격리 사이클을 확보함으로써 Reflow 레이턴시 0ms 달성.
- **뷰포트 스크롤 초기화 가드 주입**: `switchPage()` 내부의 탭 전환 루프 완료 직후 `window.scrollTo(0, 0)`을 삽입하여 이전 탭의 스크롤 오프셋이 신규 탭에 잔류하는 UX 오염 현상을 원천 차단.

#### 2) Folio 프리미엄 미니멀리즘 디자인 시스템 구축

##### 타이포그래피 시스템 재구성
- **CSS `clamp()` 유동 반응형 타이포그래피**: 뷰포트 너비에 비례하여 폰트 크기가 자연스럽게 증감하는 유동적 스케일 시스템으로 전환. 모바일부터 와이드 데스크톱까지 단일 선언으로 대응.
- **한국어 가독성 베이스라인 구축**: `word-break: keep-all`을 시스템 전역 기본값으로 정착시켜 한국어 어절 중간 강제 줄바꿈으로 인한 가독성 저하 문제를 전면 해소.

##### 테마 및 시각 계층 고도화
- **OLED 저전력 친화 `#0e0c0a` 심해 다크 브라운 테마 확장**: 기존 `#121212` 기반 다크 테마를 더 깊고 따뜻한 브라운 계열 최심도 컬러로 교체. OLED 패널 환경에서 배터리 소모를 낮추고 눈의 피로도를 감소.
- **프리미엄 글래스모피즘 계층 적용**: 카드, 모달, 헤더, 플로팅 바 등 주요 UI 요소에 `backdrop-filter: blur()` + 반투명 배경색 조합의 글래스모피즘 레이어를 도입. 콘텐츠 계층 구조를 시각적 깊이감으로 표현.

##### 마이크로 인터랙션 오케스트레이션 (신규 8종)

- **스프링 물리 슬라이딩 탭 인디케이터**: CSS 변수 `--tab-indicator-x`(위치)와 `--tab-indicator-w`(너비)를 `switchPage()` 함수와 JS-CSS 브릿지로 연동. `cubic-bezier(0.34, 1.56, 0.64, 1)` 스프링 물리 곡선을 적용하여 탭 전환 시 인디케이터 바가 유체적으로 미끄러지며 크기가 변형되는 연출 구현. `.page-tabs-wrap` 래퍼 마크업을 `index.html`에 추가하여 레이아웃 격리 보장.

- **스크롤 감지형 콤팩트 헤더 수축 시스템**: `ui-state.js`에 `_setupHeaderCompact()` 함수를 신설하여 `scroll` 이벤트를 감지. 스크롤 오프셋이 임계값을 초과하면 헤더에 `.compact` 클래스를 토글하고 CSS 트랜지션으로 높이와 요소 가시성이 부드럽게 전환. 스크롤을 최상단으로 되돌리면 원래 크기로 복원.

- **드롭존 네온 펄스 애니메이션 (`neonBorderPulse`)**: 파일 드래그 인(drag-over) 이벤트 발생 시 드롭존 테두리에 `neonBorderPulse` 키프레임 애니메이션을 활성화. 테두리 색상이 accent 컬러 → 투명 → accent 컬러로 맥동하며 직관적인 드롭 유도 피드백을 제공.

- **프로그레스 바 액체 그라디언트 모션 (`liquidFlow`)**: 변환 진행률 바 내부에 `liquidFlow` 키프레임을 적용하여 그라디언트 배경이 물처럼 좌우로 흐르는 애니메이션 구현. 변환 작업의 역동성을 시각화하여 사용자 체감 대기 시간을 심리적으로 단축.

- **토스트 스프링 물리 인/아웃 모션 (`toastSpringIn` / `toastSpringOut`)**: 토스트 메시지 출현 시 `toastSpringIn`, 소멸 시 `toastSpringOut` 키프레임이 각각 적용. 60% 지점에서 목표 크기를 10% 초과하는 오버슈팅 스프링 물리를 구사하여 탄성 있는 진입·퇴장 모션 연출. 기존 단순 페이드 방식을 전면 대체.

- **모달 3D 레이어 배경 침강 효과**: `MutationObserver`가 `document.body`를 감시하여 모달 오픈 시 자동으로 `body.modal-open` 클래스를 토글. 해당 클래스 활성 시 배경 콘텐츠에 `perspective` + `scale(0.96)` + `blur(2px)`를 적용하여 3D 공간감 있게 뒤로 가라앉는 몰입형 배경 침강 효과 연출. 모달 닫기 시 부드럽게 원위치 복원.

- **커스텀 테마 연동형 스크롤바 바인딩**: CSS 변수 `--accent`, `--bg2`, `--border`를 참조하는 `::-webkit-scrollbar` 및 표준 `scrollbar-color` 스타일링을 시스템 전역에 통일 적용. 사용자가 스킨을 변경할 때 스크롤바 색상도 자동 연동.

- **빈 상태 둥둥 효과 (`floatBob`)**: 목록 또는 히스토리가 비어 있는 empty state 화면에서 안내 아이콘 및 일러스트레이션이 `floatBob` 키프레임으로 부드럽게 위아래로 떠다니는 애니메이션 구현. 정적인 빈 화면 대신 시각적 생동감을 제공하여 신규 사용자의 진입 경험 향상.

#### 3) 인프라 제로 오버헤드 파비콘 전환

- **문제 진단**: 기존 `<link rel="icon">` 태그의 Data URI에 SVG 소스를 퍼센트(`%`) 인코딩 방식으로 삽입하던 구조에서, SVG 내부의 `#`, `<`, `>`, `"` 등 URL 예약 특수문자가 일부 브라우저 URL 파서와 충돌하여 SVG를 정상 파싱하지 못하고 브라우저 기본 이모지로 폴백하는 버그 확인.
- **Base64 인라인 주입 전환**: 파비콘 SVG 전체 소스를 `btoa()` 방식으로 Base64 바이너리 인코딩하여 `data:image/svg+xml;base64,...` 형식의 완전한 불투명 데이터 URI로 변환. 브라우저 파서가 내부 구조를 해석할 필요 없이 바이너리 블록 그대로 처리하므로 특수문자 충돌이 구조적으로 불가능해짐.
- **SVG 디자인 상세**: 배경 원, 이중 액센트 링, 펼쳐진 책 페이지를 상징하는 좌우 삼각형, 변환 신호를 나타내는 디지털 노드 점을 기하학적으로 조합한 커스텀 아이콘. 외부 파일(`favicon.ico`, `favicon.svg`) 의존성 없이 `index.html` 단일 파일 안에 완결.

### Phase 6 — 표준 준수 · 패턴 단일화 · 회귀 테스트 · 죽은 코드 정리

#### 1) EPUB3 표준 메타 보완 (`epub-gen.js`)
- `dcterms:modified` 추가 (EPUB3 필수), `dc:identifier`를 `urn:uuid:` 형식으로
- 설정 탭 `optPublisher`를 `dc:publisher`에 연결 (비우면 생략) — 이전엔 저장만 되고 `TXT2EPUB 변환기` 고정
- `container.xml` 네임스페이스 오타 수정(`urn:oasis:schemas:container` → OCF 표준) — epubcheck RSC-003
- 이미지가 없으면 빈 `Images/` 폴더 미생성 — epubcheck PKG-014
- **버그**: 목차 생성 전에 `chapters.length=0`으로 원문을 해제해 nav/ncx 챕터 제목이 전부 빈 문자열이던 문제 수정

#### 2) 패턴 정의 단일화 (`parser.js` ← `worker.js`, `convert.js`)
- `buildParserWorkerSource()`: PATS·KEYWORD_PATS·bestPat·splitChapters를 toString/RegExp 직렬화로 Worker에 이식
- 이전 인라인 Worker 복사본은 fpGuard·제목 정규화·ReDoS 가드가 빠져 있어 픽스처 13개 중 4개에서 메인 스레드와 결과가 달랐음
- **버그**: `_parserWorker`·`_workerCallbacks`·`_workerIdCounter` 미선언(strict 모드) → 10만 줄+ 변환과 "변환 중단"에서 ReferenceError
- 중단은 동기 루프 Worker에 ABORT 메시지가 닿지 않으므로 `terminateParserWorker()`로 즉시 종료

#### 3) 회귀 테스트 + CI (`tests/`, `.github/workflows/test.yml`)
- 골든 15 픽스처, Worker 동등성(40만 줄 포함), 시리즈·트리·파싱 단위, EPUB 구조 검사 — 154개
- CI에서 epubcheck 5.1.0으로 생성 EPUB 표준 검증

#### 4) 계층 목차 + 시리즈 메타
- `buildTocTree()`: `1권`/`제2부`/`Vol.3` 단독 제목 → 상위 노드, `1부 3화` → 합성 그룹, 그룹 2개 미만이면 평면 유지
- `parseSeriesFromName()`: 파일명 → 시리즈·권 번호 (변환 탭 자동 채우기, 일괄 변환 자동, 분할 EPUB은 원제목/파트 순번)
- 메타데이터 블록에 `📚 시리즈` + 권 번호 입력 추가

#### 5) 화면 요소가 없어 동작하지 않던 기능 연결
- `#patSection`(파일 로드 전 흐림), `#chipGroupToggle`(칩이 한 줄 넘칠 때만 '더 보기', ResizeObserver 재계산)
- 결과 카드 `#progressSparkline` / `#convertReport` — `style.display=''`가 CSS 기본 `display:none`으로 되돌아가던 문제 수정, 경고 수집기 `_collectConvertWarnings` 추가(화수 도약·짧은 챕터·패턴 미감지·삽화 매핑 실패)
- 일괄 변환 `#batchSettingSummary`, `#batchTitle`(표지 검색어 — 존재하지 않는 `S.batch` 참조를 `B.txtFiles` 기반으로 교체)
- 설정 여백 `#padAccordionToggle/Body` + 값 요약 `#cssPad*Val` (`syncPadSummary`, 중복 클릭 리스너 제거)
- EPUB 편집 `#directEditTocList` — 항목 클릭 선택 후 ▲▼ 이동(이전: 첫 체크 항목 기준이라 항상 1번만 이동), 새 EPUB 로드·초기화 시 이전 목록 폐기

#### 6) 파싱 문제 수정 (`parser.js`)
- 제목 표시: 정규화 문자열 대신 원문 사용 → `제1화 만남`·`[EP.1] 제목`·`1부 1화 전투` 공백·괄호 보존
- 전각 숫자: `_normalizeTitleStr`의 `[ ]` 누락 정규식 수정 + `preprocessLine`에서 반각 변환 → `제１화` 감지
- 번호 목록 가드 `_isListItemLine`: 위·아래 줄과 이어지는 `N.`/`N)` 목록은 챕터 제외 (splitChapters·미리보기 공통)
- 무패턴 TXT: 키워드 줄이 실제로 있을 때만 키워드 단독 rx 사용 → 페이지 분할 폴백 복구(이전엔 도달 불가 코드)
- 미리보기 매칭 `_matchHeading`: 변환과 같은 기준(정규화 또는 원문) — `[1화] 시작`이 미리보기에선 0개, 변환에선 감지되던 불일치 해소
- 텍스트 표지: 이름 없는 Blob에서 `file.name.split` TypeError로 자동 생성 표지가 EPUB에서 빠지던 문제 수정(MIME으로 확장자 판별)

#### 7) 죽은 코드·끊긴 연결 정리
- 클릭해도 무반응이던 버튼 4종 핸들러 연결: 스마트 패턴 `✅ 적용`, `✅ 선택한 패턴 적용`, 삽입 탭 `🔍 재확인`, 색상 `리셋`
- `_decodeFromAB` 폴백 경로의 스코프 밖 `file` 참조(ReferenceError) 수정
- `crypto.randomUUID` 직접 호출 → `genUID()` (http LAN 접속 등 비보안 컨텍스트에서 변환 실패하던 문제)
- 제거: `_T`, `_KOR_NUM_MAP`/`_decodeKorNum`, `_groupByVolume`, `toggleTocItem`, `tocTabActive`, `_tocDragSrcI`, `kwSearch`/`selectKwResult`/`debounceKwSearch`/`getManualIllTarget`, `renderBatchFileStatus`, `_validateContentType`, 메인 스레드 `xhtmlPage`, `triggerCoverSearch` 별칭, `_eSmartPatAbort`, `customFontFile`, 미사용 지역변수 다수, 트리거 없는 data-action 등록 8종, 사용처 없는 data-input-action 2종(`saveOptLang`·`saveCssSettings`)
- `edit.js` 목차 재생성 시 항목마다 전체 원문을 filter하던 미사용 계산 제거 (O(항목×줄))

### Phase 7 — 디자인 정리

#### 1) 결함 수정
- `.page-tabs`의 `position:sticky;top:49px` 뒤 `position:relative`가 덮어써 탭이 49px 밀림 → 헤더 아래 빈 띠 + 첫 섹션 제목 가림. sticky + `--hdr-h`(ResizeObserver·transitionend로 실제 헤더 높이 반영)로 해결
- 모바일 가로 넘침: 미니 리더(421px), CSS 설정 그리드(721px), 여백 그리드 잘림 → 1단 반응형 + `minmax(0,1fr)`
- 히스토리·설정 페이지가 `.wrap` 밖 → 카드가 화면 끝까지 붙던 문제
- 컬러 스킨: `setSkin`이 `data-skin`만 바꾸고 CSS가 없어 스와치가 보이지 않고 색도 안 바뀜 → 스와치·스킨 토큰(라이트/다크) 신설
- 표지 초기화가 `className='dz'`로 덮어써 새 클래스가 사라지던 문제 → `classList` 사용, 빈 썸네일 마크업을 상수로 단일화

#### 2) 통일
- UI 산세리프(`--font-ui`), 명조는 로고·리더 전용(`--font-serif`)
- 타입 스케일 고정 6단계, 반경 3단계 — CSS·HTML·JS 인라인의 px 글자 크기 308곳·반경 131곳을 토큰으로 치환 (EPUB 출력용 `epub-gen.js`는 제외, 테스트로 미유출 확인)
- 정적 UI 이모지 113곳 제거, 드롭존 아이콘 SVG 통일, 설정 요약 칩 중립화

#### 3) 덜어내기
- 고급 패턴 도구 `<details id="patAdvanced">` 접기 (감지 실패 시 `previewToc`가 자동 펼침)
- 표지 영역 압축, 하단 바 재구성(`btm-inner`), 파일 없을 때 `.is-idle`로 버튼만 비활성

#### 4) 정리
- 미사용 CSS 규칙 71개(클래스 58종)·키프레임 10개·토큰 4개·고아 주석 제거, 사용처 없던 `.page-tabs-wrap` 규칙 제거
- `convert.js` 항상 정의돼 있는 `_syncSplitBtn`의 폴백 분기, `parser.js`의 덮어써지는 `createVirtualScroll` 사본(53줄) 제거
- 설정 요약 `badge()`의 미사용 아이콘 인자 제거

### Phase 8 — 목차 인식 엔진 (TocEngine)

#### 1) 감지 단일화 · 내용 손실 제거
- `detectToc()` 하나로 미리보기(`previewToc`)·변환(`splitChapters`)·일괄 변환 목차 확인(`showBatchToc`)·EPUB 편집 목차 재생성(`previewEpubToc`)·Worker 통일
- 이전 미리보기는 단일 패턴만 써서 프롤로그·외전·에필로그가 빠지고, 첫 제목 앞 내용이 '서문'으로 묶여 EPUB spine에서 제외 → **프롤로그를 읽을 수 없던 버그** 수정 (서문도 spine·nav 포함, EPUB 분리 시 첫 파트에 보존)
- 본문 없는 제목('1권' 바로 다음 '1화') 보존 — `assembleChapters` 공용
- 일괄 변환 확인 패널이 자동 감지 정규식을 파일별 '지정 패턴'으로 저장해 변환 때 엔진을 우회하던 문제 제거
- TXT 초기화·새 파일 로드 시 이전 목차(`S.tocItems`)가 남아 다른 파일을 이전 목차로 자르던 문제 수정

#### 2) 정확도
- 형식 계열 13종 + 키워드·외전·권 후보 → 제목다움 가중치 → 화 번호 사슬 DP (복합 패턴 동시 탐지, 본문 숫자 줄·'N화' 언급 탈락)
- 파일명 화수 범위(`parseChapterRange`: '1-201 완결', '0-853 @작가' → 854) 보정 + 오차 5% 초과 시 변형 재탐색
- 실전형 샘플 5종: 오차 0~0.6%, 정밀도·재현율 100% (이전 −99%~+369%) · 4만 줄 38ms
- 목차 후보 바: 첫 칩 = 자동 감지 결과, 단일 패턴 후보에 파일명 화수 대비 오차 표시 (잘못된 넓은 패턴에 ⭐가 붙던 문제 해소)

#### 3) 형식 지원
- 두 줄 제목 결합, 반복 머리줄 제거, 장면 구분자 경계 페이지 분할, 여러 TXT 파일 경계(파일명 제목), 같은 화 분할 합치기(설정 `optMergeParts`)
- 전각 숫자 제목은 원문 표기 유지, 같은 번호라도 부제가 다르면 제목으로 인정

#### 4) 정리
- `extractTotalFromFilename`(0-853을 853으로 잘못 계산) → `parseChapterRange`로 대체 후 삭제
- 테스트 155 → 193개 (`tests/gen-realistic.js` 실전형 생성기 추가)

### Phase 9 — 배포 안정성 · 보안 · 단축키 정리

#### 1) Service Worker (`sw.js`, `main.js`)
- `main.js`의 `EXPECTED_CACHE`가 5월 값으로 고정 → 새로고침마다 `CHECK_CACHE`가 캐시 전체를 지우고 업데이트 배너를 띄우던 문제. 하드코딩 비교 경로를 없애고 브라우저 표준 `reg.update()`로 갱신 검사 (버전 문자열은 `sw.js` 한 곳)
- '지금 업데이트' 버튼이 이미 활성인 SW에 `SKIP_WAITING`을 보내 아무 일도 없던 문제 → 대기 중인 새 SW(`reg.waiting`)로 전송
- 첫 방문 시 `clients.claim()`의 controllerchange로 페이지가 한 번 저절로 새로고침되던 문제 제거
- `CORE_ASSETS`에 `main.js` 누락 → 추가
- 모든 외부 GET을 영구 Cache-first → 표지 검색(프록시 경유) 결과가 갱신되지 않고 캐시가 무한 증가. JSZip·웹폰트만 Cache-first, 나머지는 가로채지 않음

#### 2) 보안
- 목차 글자수 차트 툴팁이 챕터 제목을 `innerHTML`로 삽입 → TXT 제목 `<img src=x onerror=…>` 실행. `textContent`로 전환
- Toast·confirm의 HTML 경로가 script/iframe만 제거하고 `on*` 속성을 남김 → `_sanitizeHtml()`(core.js) 공용 정화
- 표지 URL 미리보기·일괄 목차 오류 메시지도 DOM 생성/이스케이프로 변경

#### 3) 단축키 · 재진입
- `main.js` §7과 `ui-state.js`가 같은 `document` keydown을 이중 등록(같은 대상이라 `stopPropagation`으로 못 막음) → Ctrl+Space 변환 2회, Ctrl+/ 도움말 즉시 닫힘. `ui-state.js` 단일 핸들러로 통합하고 Ctrl+Z(목차 Undo)를 이관, 입력란의 기본 Ctrl+Z는 유지
- `startConvert`/`startBatch` 재진입 방지 (변환 중 버튼 `disabled`·`aria-busy`)

#### 4) 글자수 차트 · 색상 토큰
- 막대 1px+간격 1px 고정이라 300px에 868화면 앞 ~150화만 표시 → 연속 화를 구간으로 묶고 소수 간격으로 폭 전체 사용, 구간 툴팁(범위·평균)
- 차트를 다시 그릴 때마다 툴팁 div가 body에 누적 → 전역 1개 재사용
- 하드코딩 색 정리: `--on-accent`, `--overlay(-strong)`, `--red`(정의 없이 쓰이던 변수), `--purple`, 스킨 견본 토큰 추가, 강조·초록·파랑 글로우 38곳을 `color-mix(var(--…))`로 바꿔 스킨 변경에 연동
- 남은 예외: canvas 표지 생성, 색상 입력란 기본값, 콘솔 스타일, 중립 흑백 음영

#### 5) 검증
- 테스트 193 → 200개 (배포·보안 정적 검사 7종 — 수정 전 코드에서는 7개 모두 실패함을 확인)
- 브라우저 E2E: SW 설치·새로고침 2회 캐시 유지·새 버전 배너→업데이트, 검색 응답 비캐시, 단축키 1회 실행, XSS 3경로 차단, 868화 차트, 변환 재진입 차단 후 EPUB 생성

### Phase 10 — 출력 정확성 · 목차 줄 범위 모델 · 알고리즘 최적화

#### 1) EPUB 본문 렌더링 (`parser.js`, `epub-gen.js`)
| 문제 | 수정 |
|------|------|
| Worker용 `renderBodyHtml`이 손으로 복사한 문자열 사본 — `\\u226a` 오타로 `2층 [창고]` 같은 줄이 시스템 메시지, `≪상태창≫`은 미적용 | parser.js 함수·정규식 상수를 `toString()`으로 Worker에 이식 (단일 소스, 테스트로 메인=Worker 보장) |
| 서로게이트 전체 삭제 → 이모지·확장 한자 소실 | 짝 없는 서로게이트만 제거 (lookbehind 없이 콜백 방식) |
| NBSP 삭제 → `단어 단어`가 붙음 | NBSP → 일반 공백 |
| 엔티티가 있으면 줄 전체 이스케이프 생략 → 같은 줄의 `<`가 XHTML을 깨뜨림 | `_decodeHtmlEntities` 후 `escHtml` 1회 |

#### 2) 목차 줄 범위 모델 (`parser.js` TocModel)
- `tocItems`는 본문 문자열 없이 줄 범위만 보관 (`_segs` 세그먼트) — 원문 메모리 1벌
- `assembleTocChapters`: **목차 순서대로 출력** (드래그 순서 변경 반영), 떨어진 항목 병합 = 두 범위만 결합, 비활성 항목 내용은 앞 챕터로, 같은 줄 중복 출력 방지
- `_recalcTocStats`: 줄별 글자수 누적합으로 bodyLen·짧은 챕터 일괄 계산 (권·키워드 제외 규칙 단일화)
- 🔓 분리: 원본 줄 번호(`src.line`)로 원래 위치에 복원 (이전: `item.line+순번`으로 줄을 지어냄)
- 병합 직후 제목 편집 영역 표시 (이전: 표시 코드가 없어 항상 숨김)
- '본문 짧음 전체 제거'가 짧은 항목 **자신**을 제거 (이전: 다음 화를 지움)
- 가상 스크롤 목록: 보이는 행만 DOM 생성, `[style*="display: none"]` 펼치기 제거, `tocScrollToIndex()` 공용 이동

#### 3) 변환 흐름 (`convert.js`, `settings.js`, `epub-gen.js`)
- **중단**: `AbortController` 하나로 파일 읽기·파싱·이미지·EPUB Worker 전 단계 즉시 중단
- **히스토리 저장**: 결과 표시를 막지 않음, `idbSet` `return await` + `onabort` (용량 초과 시 무한 대기·오류 표시 해결), 목록은 `count()`로 존재 확인
- **오류 분류**: EPUB 생성 실패는 오류 박스 (이전: 전부 RecoverableError → '계속 진행합니다' 경고만)
- **문단 정합** 옵션을 조립된 본문에 적용 (이전: 실제 변환에 전달되지 않음)
- **삽화 매핑**: 순번은 '서문' 제외, 화 번호는 감지 번호(`제2부 15화` → 15), 키워드는 원문 기준 — 챕터 3번째 요소 `meta {num, kind, pre}`
- 새 파일 로드 시 이전 EPUB 결과·다운로드 바·간격 분할 상태 해제
- 빈 작가명은 `dc:creator` 생략 (epubcheck RSC-005)

#### 4) 성능
| 항목 | 이전 | 이후 |
|------|------|------|
| 무패턴 30만 줄 감지(`bestPat`) | 8.5~11초 (패턴 79종 × 줄마다 전처리) | 0.9초 (전처리 1회 캐시) |
| EPUB 챕터 렌더링 | 2회 (삽화 키워드 검사용 사전 렌더) | 1회 + 삽화 매핑 Map |
| 이미지 압축 | DEFLATE 재압축 | STORE |
| 파일 디코딩 | 미리보기·재확인·변환마다 반복, 5MB+는 파일 2회 읽기 | LRU 캐시 + 버퍼 전달(1회 읽기) |
| 미리보기 감지(10만 줄+) | 메인 스레드 | 파싱 Worker `DETECT` |
| 목차 목록 | 전체 행 DOM | 보이는 행만 |
| 기타 | — | 후보 가중치 1회 계산, 줄 앞부분 사전 필터, 개수 세기 `indexOf` 루프, 사용자 정규식 150자 상한 |

#### 5) EPUB 편집 (`edit.js`)
- 재생성 EPUB의 `mimetype`을 첫 항목·STORE로 고정 (이전: DEFLATE → epubcheck PKG-007)
- 직접 편집 목차 재생성: spine `idref`를 manifest의 실제 id로 (이전: href로 지어낸 id → OPF-049·본문 미표시), 재감지 항목 → 챕터 파일 매핑을 챕터 시작 줄 표로 정확히

#### 6) 상태·구조·배포
- `StateManager.set`이 교체되는 배열을 비우지 않음 (prev·스냅샷 데이터 소실 방지)
- `window._autoSplitActive` 정의 1곳(parser.js, 값은 `_sStore`) — convert.js·main.js 중복 정의 제거
- JSZip SRI(`integrity`+`crossorigin`), SW는 CDN 자원을 CORS로 프리캐시(opaque 캐시를 CORS 요청에 반환하지 않음), `CACHE_VERSION` 갱신

#### 7) 검증
- 회귀 테스트 200 → 232개, epubcheck 0 오류(테스트 EPUB 6종 + E2E 산출물)
- 정적 연결 검사(ESLint no-undef·data-action/data-input-action 등록·inline 핸들러·getElementById 대상·미사용 최상위 선언): 미정의 참조 0, 등록 누락 0, 죽은 코드 0
- 브라우저 E2E(Chromium): 변환 탭 49 · 편집/일괄/히스토리/설정 19 · Service Worker 오프라인 7 — 전부 통과

### Phase 11 — 회귀 복구 · v3 기능 이식

#### 1) 회귀 원인
- 커밋 `917b27b`(목차 감지 v3 · 일괄 간격 분할)의 `convert.js`·`parser.js`가 **Phase 10 이전 계열**(0617 무렵 기반)에서 작업된 파일이었음
- Phase 8~10의 `detectToc`·`buildTocTree`·`parseChapterRange`·`assembleTocChapters`·`buildParserWorkerSource`·AbortController 중단·차트 툴팁 XSS 수정 등이 소실
- 다른 파일은 그대로 호출 → `epub-gen.js` `buildTocTree` / `edit.js` `detectToc` ReferenceError, `npm test`가 로드 단계에서 중단 (Phase 10 코드는 232/232 통과)

#### 2) 복구 방식
- 두 파일을 `1919194`(Phase 10)로 되돌린 뒤, v3 변경을 기능 단위로 대조해 **Phase 10 엔진 위에 재구현**
- v3의 BOM·조사 차단·키워드 경계·제N회·第N回·Episode·【第N章】·조밀 원고 처리는 TocEngine이 이미 동일하게 처리함을 확인 (탐침 21종)

#### 3) 이식한 기능
| 항목 | 내용 |
|------|------|
| 형식 계열 3종 | `[N] 제목`, `N - 제목`/`N: 제목`(구분 기호 뒤 숫자는 제외), `제N막` — 이전엔 bestPat 폴백이 본문 'N화를 봤다' 등 12줄 오탐 / 빈 줄 없는 원고는 감지 실패 → 30/30·오탐 0 (v3도 오탐 1~2) |
| 제목 표시 | 전각 공백(U+3000) → 일반 공백 (`제　1　화` → `제 1 화`) |
| 간격 분할 엔진 | `computeIntervalSplit`(DOM 비의존)로 분리 — 변환 탭 `autoSplitByInterval`·일괄 변환 공용. 첫 화 1줄 고정, TocEngine 제목 줄 앵커(수가 정확히 맞으면 전부 사용)·스냅 가산점, 단조 증가 보정, 결과는 TocModel 줄 범위 항목 |
| 화수 추정 | `estimateIntervalTotal`: 파일명 범위 → 감지 수(화당 1,500줄 이하) → 빈 줄 군집 → 300줄당 1화 |
| 일괄 간격 분할 | 전역 토글 + 제목 형식, 파일별 화수 지정·해제, 모드 배지, 미리보기(균등도·평균·첫 줄), 변환 분기 (`B.batchSplit`·`B.splitModes`, core.js 초기값) |
| 100% 일치 프리셋 | 자동 감지가 파일명 화수와 5% 넘게 어긋나면 화수가 정확히 같은 프리셋을 `detectToc` 기준으로 찾아 파일 패턴으로 채택, 배지·프리셋 목록 표시 |
| 프리셋 수정 | `[ 파일명.txt ]` 정규식이 `^\.`로 시작해 매칭 0 → `^\[` |
| 배포 | `sw.js` `CACHE_VERSION` 갱신 |

#### 4) 검증
- 테스트 232 → 248개 (v3 이식 16개) 전부 통과
- 정적 검사(ESLint no-undef, 로드 순서 결합): HEAD의 미정의 참조 27종 → 0 (typeof 가드·Worker 전용 심볼 제외)
- 브라우저 E2E(Chromium): `[N] 제목` 30화 변환(nav 30), 변환 탭 간격 분할 25화 EPUB, 일괄 변환 3파일(30·20·간격 12화) ZIP 결과·nav 수 일치, 전역 토글 배지, 100% 일치 프리셋 탐색, 콘솔 오류 0

### Phase 12 — 테스트 밖 경로 버그 수정 (폰트 · AI 패턴 · URL 표지 · 인코딩 · 편집)

#### 1) 커스텀 폰트 (`settings.js`, `ui-state.js`)
| 문제 | 수정 |
|------|------|
| 8192바이트(3의 배수 아님) 청크마다 `btoa` → 청크 끝 `=` 패딩이 중간에 끼어 base64 전체 손상, 8KB 넘는 모든 폰트 로드 실패 | `_bytesToBase64()` — 8190바이트(3의 배수) 청크, 표준 base64와 바이트 단위 일치 테스트 |
| `format("ttf")`·`format("otf")` — 표준 키워드가 아니라 src 전체 무시, MIME도 비표준 `font/truetype` | `_FONT_FORMATS` — `truetype`/`opentype`/`woff`/`woff2`, MIME `font/ttf` 등 RFC 8081 |
| 이전 버전이 IndexedDB에 저장한 손상 폰트가 계속 복원됨 | `_isValidFontFace()`로 복원 시 검사 → 지우고 재업로드 안내 |
| 폰트 파일명에 `"`가 있으면 CSS 깨짐 | `_safeFontName()` |

#### 2) Gemini 스마트 패턴 (`settings.js`)
- `gemini-2.0-flash`(2026-06-01 종료)·`1.5-flash`·`1.5-flash-8b` 전부 404 → 루프 끝에서 `quota_exceeded`를 던져 '할당량 초과'로 잘못 안내. `gemini-3.8-flash`·`gemini-3.5-flash-lite`·`gemini-3.6-flash`로 교체, 모두 404면 `models.list`로 사용 가능한 Flash 모델 탐색, 실패 사유별 메시지(`model_unavailable`)
- API 키를 URL `?key=` 대신 `x-goog-api-key` 헤더로 전송, 잘못된 키의 400 `API_KEY_INVALID`도 키 오류로 분류
- `AbortController`를 만들기만 하고 fetch에 넘기지 않던 문제 → signal 연결, 백오프 대기도 중단 가능, 오래된 응답은 화면에 쓰지 않음, 입력을 지울 때도 취소

#### 3) URL 표지 (`convert.js`, `ui-state.js`)
- `url+'?'+Date.now()` → 기존 쿼리가 있는 CDN 썸네일 URL이 깨짐. 원본 먼저 시도 후 `searchParams`로 캐시 우회
- 투명 PNG → JPEG 변환 시 배경이 검게 됨 → 흰 배경
- canvas가 막히면 바로 CORS 안내 → `_fetchImgBlob` 프록시 체인(weserv → Workers → 직접)을 거친 뒤 안내
- 안내창이 URL을 inline `onclick` 문자열에 이어붙임(따옴표로 스크립트 주입) → 정적 마크업 + `addEventListener`, `_parseHttpUrl()`로 http(s)만 허용, `noopener`
- 암묵 전역 `event.target` 의존 → 이벤트 위임이 버튼 요소를 인자로 전달

#### 4) 인코딩 (`convert.js`, `worker.js`)
- 감지 로직이 `worker.js`와 `convert.js`에 두 벌 → `worker.js` 복사본 제거(메인 스레드가 감지한 인코딩을 항상 전달)
- BOM 없는 UTF-16 미감지 → NUL 바이트 위치 분포(LE 홀수·BE 짝수) + U+FFFD 비율 검증 `_detectUtf16NoBom()`
- 파일 목록이 다시 그려질 때마다 파일 **전체**를 읽어 감지, `.catch` 없음, 캐시 미사용 → 앞 64KB만 읽고 `_encCache` 공유
- `readFileSlice`가 항상 UTF-8 → 5MB 넘는 EUC-KR·UTF-16 파일 샘플이 전부 깨짐. 인코딩별 경계 보정 `_sliceBounds()`(EUC-KR 줄 단위·UTF-16 짝수 오프셋)

#### 5) EPUB 출력·편집 (`epub-gen.js`, `edit.js`)
- 글자색만 지정 시 다크 모드에서 어두운 배경 + 어두운 글자 → 두 색 모두 미지정일 때만 다크 기본색
- OPF 경로를 `container.xml`의 rootfile로 통일(`_epubOpfPath`), container 없음·손상 EPUB은 원인 안내
- 편집 결과의 `dcterms:modified` 갱신(EPUB3만), 직접 편집 결과 Blob `mimeType` 지정
- CSS '덮어쓰기'는 EPUB 안의 모든 CSS를 지우므로 실행 전 확인
- `.EPUB` 대문자 확장자 허용

#### 6) 프록시 Worker (저장소 밖)
- 클라이언트의 `X-NovelEPUB-Token`은 공개 값이라 누구나 열린 프록시로 사용 가능 → Worker에 Origin 허용 목록, HTML은 검색 대상 호스트만, 이미지는 `image/*`·15MB 이하, 내부 주소·IP 리터럴 차단, 선택적 Rate Limiting 적용한 코드 제공 (Cloudflare 대시보드에 배포)

#### 7) 검증
- 테스트 248 → 277개 (Phase 12 29개) 전부 통과, 전 파일 `node --check` 통과
- 브라우저 E2E(Chromium): DejaVu TTF 업로드 → `FontFace.load()` 성공·EPUB `style.css`에 `format("truetype")` 포함, TXT → EPUB 변환, 편집 탭 CSS 추가·덮어쓰기 확인창, UTF-8·EUC-KR·BOM 없는 UTF-16LE 각각 26화 동일 감지, 콘솔 오류 0
- epubcheck 5.1.0: 테스트 EPUB 6종 + 폰트 임베딩 변환 결과 + 편집 결과 모두 0 오류

### Phase 13 — 변환 품질 (본문 정리 · 장면 구분선 · 검수 리포트 · 인코딩 직접 지정)

#### 1) 본문 정리 파이프라인 (`parser.js` `applyTextCleanup`)
| 단계 | 내용 |
|------|------|
| 잡음 줄 제외 | 프리셋 4종(작가의 말·후기 블록 / 선작·추천 부탁 / URL·출처 / 공지·휴재) + 사용자 정규식(150자·30개 상한). 작가의 말은 챕터 **뒤쪽 절반**의 머리줄부터 끝까지만 제거, 120자 넘는 본문 문장은 프리셋에서 제외 |
| 줄바꿈 병합 | `detectHardWrap()` — 95백분위 길이 W 부근에 줄의 35% 이상이 몰리고, 그 줄의 절반 이상이 문장 부호 없이 끝날 때만 고정 폭으로 판단(한 줄 한 문장 웹소설 오탐 방지). 정확히 W자인 줄이 85% 이상이면 글자 단위(공백 없이 결합), 아니면 단어 단위(공백 결합). 말줄임표로 끝나는 줄·문장 부호로 시작하는 줄은 이어 붙임 |
| 문단 정합 | 기존 `_mergeShortLineArray` 그대로 — 이제 일괄 변환에도 적용 (이전: 변환 탭에서만) |
| 기호 정리 | 말줄임표 통일(공백 보존, 숫자 목록·소수점 제외), 따옴표 둥근/곧은 통일, 영어 아포스트로피 유지 |
- 실전형 원고 4종 + 픽스처 15종에서 줄바꿈 오감지 0, 잡음 줄 오삭제 0 확인
- 변환 리포트에 정리 결과를 **정보(ℹ)** 로 표시 (경고 건수와 분리)

#### 2) 장면 구분선 (`parser.js` `renderBodyHtml`, `epub-gen.js`)
- `_RX_SCENE` — 기호만으로 된 줄(`* * *`, `◇◇◇`, `----`, `═══`) → `<hr class="scene"/>`, CSS `hr.scene::after{content:"\2042"}`
- 이전에는 `----`·`───` 줄이 회상 이탤릭 문단으로 렌더링됨. Worker 소스에 상수를 함께 이식 (메인=Worker 테스트)

#### 3) 변환 전 검수 리포트 (`parser.js` `buildTocReview` / `renderTocReview`)
- 누락 화수(비활성 항목은 누락으로 보지 않음), 중복 번호(분할 연재 part는 제외), 빈·짧은(마지막 제외)·5만 자 초과 챕터
- 목차 통계 아래 접이식 패널, 항목 클릭 → '감지된 목차' 탭 + `tocScrollToIndex` 강조

#### 4) 인코딩 직접 지정 (`convert.js`)
- 파일 목록 배지를 선택 상자로 — `자동 (EUC-KR)` / UTF-8 / EUC-KR / UTF-16LE / UTF-16BE
- `_encOverride`가 자동 감지·LRU 캐시보다 우선, 바꾸면 디코딩 캐시 삭제 후 목차 재감지
- 직접 지정한 UTF-8은 'U+FFFD가 많으면 EUC-KR로 재시도' 보정을 건너뜀(메인·Worker 모두 `strict`) — 이전 로직이면 선택이 무시됨

#### 5) 함께 고친 버그
- 변환 탭 파일 목록(`#txtFileList`)이 `hidden` 속성 + `[hidden]{display:none!important}` 때문에 `style.display='block'`이 무시되어 **한 번도 보이지 않음**(0530부터) → `hidden=false`로 해제. 순서 변경·개별 제거·정렬 버튼이 이제 보임

#### 6) 검증
- 테스트 277 → 306개 전부 통과 (`tests/out/13_scene_break.epub` 추가 → CI epubcheck)
- 브라우저 E2E(Chromium): 설정 저장·복원, 잡음 12줄 제외·32자 줄바꿈 55줄 병합·기호 42줄·장면 구분선이 들어간 EPUB(epubcheck 0 오류), 검수 리포트 '5~8화 없음' 클릭 이동, EUC-KR 파일 UTF-8 직접 지정(깨짐 확인) → 자동 복귀(25화), 콘솔 오류 0

### Phase 14 — EPUB 호환 (폰트 파일 · landmarks · 접근성 · 리더기 프로필 · 편집 결과 검증)

#### 1) 커스텀 폰트 파일 분리 (`epub-gen.js`)
- `_extractCustomFont()`가 `customFontFace`(미리보기용 data URI)에서 바이트를 꺼내 `OEBPS/Fonts/custom_font.{ttf,otf,woff,woff2}`로 저장, manifest `font/ttf` 등 등록
- EPUB의 `style.css`는 `buildCss({fontFace})`로 `url("Fonts/…")` 상대 경로만 — 이전에는 모든 챕터가 수 MB짜리 CSS를 파싱
- WOFF/WOFF2는 STORE, TTF/OTF는 DEFLATE

#### 2) landmarks · 접근성 메타 (`epub-gen.js` Worker)
- `nav.xhtml`에 `epub:type="landmarks"` (hidden) — 표지(`cover`), 본문 시작(`bodymatter`, '서문' 제외)
- 목차 landmark는 nav.xhtml이 spine 밖이라 epubcheck RSC-011 → 넣지 않음 (구현 중 epubcheck가 잡아냄)
- OPF에 `schema:accessMode`(textual / 이미지가 있으면 visual), `accessModeSufficient`, `accessibilityFeature`(structuralNavigation·tableOfContents·readingOrder), `accessibilityHazard`, `accessibilitySummary`

#### 3) 리더기 프로필 (`epub-gen.js` `READER_PROFILES`, 설정 탭 '출력 설정')
| 프로필 | 표지 최대 높이 | 다크 모드 기본색 CSS | 삽화 |
|------|------|------|------|
| 기본 | 1200px | 포함 | 설정 따름 |
| 리디북스 | 1600px | 제외 | 설정 따름 |
| Apple Books | 2400px | 제외 | 설정 따름 |
| Kobo | 1600px | 제외 | 항상 JPG |
| Kindle (Send to Kindle) | 2560px | 제외 | 항상 JPG |
| Google Play 북 | 1600px | 제외 | 설정 따름 |
- 표지는 최대 높이보다 클 때만 축소(확대 없음), 선택 즉시 설명 문구 갱신·저장

#### 4) 이미지 형식 (`convert.js` `convertImageFile`)
- 'JPG 변환' OFF여도 EPUB 3 핵심 형식(JPEG·PNG·GIF·WebP·SVG)이 아니면 항상 JPG — 이전엔 BMP·TIFF·AVIF를 그대로 넣어 epubcheck 오류·리더기 표시 실패
- 핵심 형식이 아닌데 변환에 실패하면 원본을 넣지 않고 건너뜀
- 편집 탭 삽화 삽입이 변환 실패(null)에서 구조 분해 TypeError로 **편집 전체가 중단**되던 문제 → 해당 이미지만 건너뜀

#### 5) 편집 결과 검증 (`edit.js` `buildInsertedEpub`)
- `startEditEpub`의 EPUB 생성부를 DOM 비의존 순수 함수로 분리 → 테스트가 직접 실행해 `tests/out/14_edited_insert.epub` 생성 → CI epubcheck
- 기준 챕터가 없으면 nav·ncx에서 맨 끝에 추가 (이전: 빈 파일명 정규식이 첫 navPoint에 매칭돼 앞쪽에 끼어듦)
- 삽입 챕터에도 '본문 정리'·장면 구분선 적용

#### 6) 검증
- 테스트 306 → 323개 전부 통과, epubcheck: 테스트 EPUB 10종 0 오류
- 브라우저 E2E(Chromium): Kindle 프로필 저장·복원, TTF 업로드 → EPUB `Fonts/custom_font.ttf`·manifest·CSS 상대 경로·다크 CSS 제외, BMP 삽화 → JPG(설정 OFF 상태), 그 EPUB에 TXT 8화 삽입(34챕터)·dcterms:modified 갱신 — 두 결과 모두 epubcheck 0 오류, 콘솔 오류 0

### Phase 15 — 성능 · 보안

#### 1) 스트리밍 저장 (`epub-gen.js`, `convert.js`)
- 설정 '저장 위치 먼저 고르기'(Chrome·Edge) — 변환 시작 직후(첫 await 전) `showSaveFilePicker`, Worker가 `generateInternalStream` 조각을 Transferable로 보내면 메인이 `FileSystemWritableFileStream`에 순서대로 기록
- 결과 Blob을 만들지 않음 → 대용량 원고의 메모리 피크 감소. 실패·중단 시 `writable.abort()`로 쓰다 만 파일 폐기, 기록에는 파일 없이 메타만
- 미지원 브라우저는 토글 비활성 + 안내

#### 2) JSZip 로컬 배포 + SW 원자적 캐시 (`lib/jszip.min.js`, `sw.js`, `tests/stamp-sw.js`)
- JSZip을 `lib/`에 함께 배포 (CDN 파일과 바이트 동일 → 기존 SRI 그대로). EPUB Worker도 로컬 URL로 `importScripts`
- `CACHE_VERSION` = 앱 자산 내용 해시 (`npm run stamp`). 회귀 테스트가 계산값과 비교 → 손으로 날짜를 바꾸지 않아도 되고, 잊으면 CI가 막음
- 설치는 `cache.addAll`(HTTP 캐시 우회 `cache:'reload'`) — 하나라도 실패하면 설치 실패, 기존 버전 유지
- 로컬 자원은 현재 버전 캐시에서만 응답 → 이전(파일별 SWR)처럼 새 index.html + 옛 JS가 섞이는 일 없음

#### 3) EPUB Worker 재사용 (`epub-gen.js`)
- 소스 문자열·Blob URL 1회 생성, 정상 완료 Worker는 30초 유휴 보관 후 재사용 (오류·중단은 종료). 일괄 변환에서 Worker·JSZip 파싱 반복 제거

#### 4) API 키 (`index.html`, `settings.js`)
- `type="password"` + 보기/숨기기, '이 기기에 API 키 저장'(기본 켬) — 끄면 `localStorage`에서 즉시 삭제
- 안내 문구 정정: Gemini 키는 '외부로 전송되지 않음'이 아니라 Google API 요청 헤더로만 전송

#### 5) CSP · 인라인 핸들러 (`_headers`, `index.html`, 전 모듈)
- HTML 6곳 + JS가 만드는 HTML 22곳의 `onclick`·`oninput`·`onchange` → `data-action`/`data-input-action` 이벤트 위임 (`ui-state.js`에 핸들러 23개 등록)
- `script-src 'self'`(unsafe-inline·unsafe-eval 없음), `worker-src 'self' blob:`, `object-src 'none'`, `frame-ancestors 'none'` + nosniff·X-Frame-Options·Referrer-Policy·Permissions-Policy
- GitHub Pages·로컬은 `<meta>` CSP로 같은 정책 (테스트가 헤더 = meta 확인)

#### 6) innerHTML 정적 검사 (`tests/run-tests.js`)
- 모든 `innerHTML`/`insertAdjacentHTML`의 동적 값 중 이스케이프되지 않은 것 22곳 → 2곳 실제 수정, 나머지는 검토 후 `// safe-html: 이유`
- 수정: 미니 리더·설정 요약 칩이 **커스텀 폰트 이름(파일명)** 을 그대로 innerHTML에 넣던 문제, 삽화 확장자 배지, 일괄 표지 썸네일(FileReader 결과) → DOM 생성

#### 7) 표지 플랫폼 주간 점검 (`tests/cover-health.js`, `cover-health.yml`)
- 리디·카카오페이지·네이버 시리즈·노벨피아·DuckDuckGo 검색 결과에 어댑터가 쓰는 표식(클래스·JSON 키)이 있는지 주 1회 확인 → 사이트 개편 시 워크플로 실패 알림 (러너 차단 403·429는 경고만)

#### 8) 검증
- 테스트 323 → 343개 전부 통과, 스트리밍 결과 EPUB epubcheck 0 오류
- 브라우저 E2E(Chromium, CSP 적용): SW 설치(자산 해시 캐시), 스킨·API 키 토글·저장 끄기, 스트리밍 저장 145조각 → epubcheck 0 오류, Worker 재사용 확인, 일괄 변환 2권, **오프라인 새로고침 후 JSZip 로드·변환 성공**, CDN 요청 0, CSP 위반 0, 콘솔 오류 0

### Phase 16 — UX · 유지보수

#### 1) 앱 설치 (`manifest.webmanifest`, `icons/`, `ui-state.js`)
- manifest(이름·standalone·테마색·아이콘 192/512/maskable/SVG) + `<link rel="manifest">`·theme-color·apple-touch-icon, SW 프리캐시에 포함
- `file_handlers`(.txt) + `launchQueue.setConsumer` — 설치한 앱으로 .txt를 열면 변환 탭에 바로 로드
- 아이콘은 기존 파비콘 SVG에서 생성 (maskable은 안전 영역 여백)

#### 2) 접근성 (`index.html`, `core.js`, `ui-state.js`)
- 글자 없는 아이콘 버튼 aria-label, 스킨 견본 `role="button"`+`tabindex`+Enter/Space, 진행률 `role="progressbar"`, 토스트 컨테이너 `role="status"`, 미리보기 모달 `role="dialog"`
- 모달 포커스: 열리면 첫 입력란/버튼, Tab 순환(모달 밖으로 안 나감), 닫으면 열기 전 위치로 복귀 — 전역 keydown 핸들러 1개 원칙 유지
- 버그: Esc가 입력란 포커스 상태에서 무시돼 **표지 검색 모달은 Esc로 닫히지 않던 문제**(열리자마자 검색창 포커스) → 입력란 거르기 전에 처리

#### 3) 작업 복원 (`convert.js`, `parser.js`)
- `SettingsDB`(IndexedDB)에 `session_v1` — TXT `File`·편집한 목차(편집했을 때만)·제목/작가/시리즈/패턴·표지, 0.8초 디바운스, 합계 300MB 초과는 건너뜀
- 시작 0.7초 후(launchQueue 우선) '이전 작업을 이어서 할까요? (N개 파일 · 목차 편집 포함 · N분 전)' → 파일 재로드 → 자동 감지 완료 대기 → 편집 목차·메타 덮어쓰기
- 변환 탭 초기화 시 삭제

#### 4) 기기별 미리보기 (`ui-state.js`, `style.css`)
- 미니 리더 위 세그먼트(기본·폰·태블릿·6″ 리더) — 화면 비율 프레임 안에서 줄 수 제한 해제, EPUB 여백 설정 반영, 전자잉크는 흑백. 선택은 브라우저에 기억

#### 5) StateManager 구독 (점진 전환 1단계)
- `S.txtFiles` 변경 → `updateBtmBar` 를 구독에서 호출 (호출 지점마다 직접 부르던 코드 제거)
- 제자리 `splice` 3곳(드래그·터치 이동, 개별 제거)을 새 배열 교체로 → 이전엔 구독이 알 수 없어 순서 변경·개별 제거 후 하단 바 정보가 갱신되지 않음
- 테스트: `S.txtFiles`의 제자리 변경 메서드 사용 금지

#### 6) 인라인 스타일 → 유틸리티 클래스 (점진 1단계)
- `index.html` 반복 패턴 19종 83곳 → `.u-fs-xs`·`.u-mt-8`·`.u-desc`·`.dz-icon` 등 (토큰 그대로). `display:none`(스크립트가 표시 전환)은 유지
- 변경 전후 5개 탭 전체 페이지 스크린샷(설정 탭은 접힌 패널 모두 펼침) **픽셀 차이 0** 확인

#### 7) 검증
- 테스트 343 → 358개 전부 통과
- 브라우저 E2E(Chromium, CSP 적용): manifest 파싱 오류 0(CDP), launchQueue로 .txt 열기 → 25화 감지, 목차 병합 후 새 탭에서 복원 제안 → 24화·제목 복원, 파일 추가·개별 제거 후 하단 바 갱신, 폰 프레임, 표지 검색 모달 포커스 진입·Tab 25회 순환 유지·검색창에서 Esc로 닫힘·여는 버튼으로 포커스 복귀, 스킨 견본 Enter, 콘솔 오류·CSP 위반 0

### Phase 17 — 상태 구독 · 스타일 정리 2단계

#### 1) StateManager 구독 2단계 (`core.js`, `convert.js`, `ui-state.js`)
- `S.converting` 추가 — 변환 중복 실행 방지용 모듈 변수 `_convertRunning`을 대체하는 단일 소스
- 변환 버튼 `disabled`·`aria-busy`는 `S.converting` 구독이 반영 (저장 위치 선택 대기 중에도 잠김)
- 다운로드 바: `S.epubBlob`이 생기면 표시, `null`이 되면 숨김 + 변환 탭이면 변환 바 복귀 — 변환 완료·초기화·새 파일 로드 경로에서 직접 부르던 코드 제거 (`_hideEpubDownloadBar` 신설)
- `S.epubName`을 `S.epubBlob`보다 먼저 설정 → 구독이 바를 띄울 때 새 파일명 사용 (이전 이름이 잠깐 보이는 문제 방지)
- 스트리밍 저장은 결과 Blob이 없으므로 다운로드 바가 뜨지 않음 (기존 동작 그대로)

#### 2) 인라인 스타일 정리 2단계 (`index.html`, `style.css`)
- 반복 패턴 18종 36곳 → 클래스 (`.note-blue`·`.inp-xs`·`.lbl-110`·`.code-accent`·`.hr-fill`·`.sep-top`·`.u-row-6` 등 14개 신설, `txt-meta-sm`·`opt-select`·`u-*` 재사용)
- id가 있는 요소의 1회성 style 27곳 → `style.css`의 `#id` 규칙 (값·토큰 그대로)
- `display:none`(스크립트가 표시 전환) 48곳과 id 없는 1회성 style은 유지 → 183 → 120
- 검증: 데스크톱 라이트·다크·모바일 390px × 5개 탭, 접힌 패널 펼침 + 숨김 패널 강제 표시 상태까지 변경 전후 **픽셀 차이 0** (1회 6px 차이는 재실행 시 사라진 타이밍 노이즈)

#### 3) 검증
- 테스트 358 → 371개 전부 통과 (실제 `StateManager`로 구독 순서 busy → 바 표시(새 이름) → busy 해제 → 숨김 확인 포함)
- 브라우저 E2E(Chromium, CSP 적용): 변환 중 샘플 25회 모두 버튼 disabled·aria-busy, 완료 후 다운로드 바 표시·파일명 `p17.epub`, 결과 초기화 시 바 숨김·변환 바 복귀, 스트리밍 저장 145조각·바 없음, 콘솔 오류·CSP 위반 0

### Phase 18 — 표시 전환 단일 경로 (hidden 속성)

#### 1) `setShown(el, on)` 헬퍼 (`core.js`)
- `el.hidden=!on` + 남아 있는 인라인 `display` 제거, 요소가 없으면 아무 일도 하지 않음 (`?.` 가드 대신 헬퍼가 null 처리)
- 숨김은 기존 `[hidden]{display:none!important}`, 보일 때의 display 값(flex·block·grid)과 나머지 선언은 `style.css` Phase 18 블록의 `#id` 규칙(38개)

#### 2) 전환 대상
- 처음에 숨어 있던 48개 요소(초기화 바·스마트 패턴 결과·목차 탭·분할 섹션·편집 섹션·하단 일괄/편집/다운로드 바·CSS 가져오기 등)의 인라인 `display:none` → `hidden` 속성
- 이 요소들을 `style.display`로 켜고 끄던 코드 약 90곳 → `setShown` (parser·settings·ui-state·convert·edit), 보임 판독(`style.display!=='none'`) → `!el.hidden`
- 같은 함수에서 함께 전환되는 `btmConvert`·`txtFileList`·`tb0`·`eTb0`·`editPanel_toc`도 같은 방식으로 통일
- `#btmDownload:not([style*="none"])` 선택자 → `:not([hidden])`
- 정리: `#txtInfo`는 Phase 13부터 의도적으로 숨김인데 `style.display='block'`을 쓰던 무효 코드 제거 (동작 변화 없음)

#### 3) 검증
- 이전/이후 동등성 (Chromium):
  - 53개 요소를 각각 보이게 했을 때 계산된 display 값 동일 (데스크톱·모바일)
  - 사용 흐름 23단계(TXT 로드·목차 탭·패턴 제안·스마트 패턴·잡음 필터·변환·편집 탭 EPUB 로드·하위 탭·삽입 TXT·초기화·일괄·탭 전환)마다 보임/숨김 상태 동일
  - 기본 상태 15개 화면(라이트·다크·모바일 × 5개 탭) + 모든 숨김 요소를 보이게 한 10개 화면 픽셀 차이 0
- 테스트 371 → 381개 전부 통과, Phase 16·17 E2E 재실행 정상, 콘솔 오류·CSP 위반 0

### Phase 19 — 인라인 style 4단계 (index.html style 속성 0)

#### 1) 변환 방식 (`index.html`, `style.css`)
- 남은 72곳은 모두 id 없는 요소의 1회성 style → 성격에 따라 둘로 나눔
  - 1~3개 선언 조합: 원자 유틸리티 45개 신설 (`u-gap-5/6/8/10`·`u-py-3/4/6/8`·`u-bb`·`u-flex`·`u-wrap`·`u-text2`·`u-fw-600`·`u-row-wrap-8/10` 등) + 기존 `u-*`·`txt-meta-sm` 재사용
  - 역할이 분명한 복합 스타일: 의미 클래스 16개 (`rx-guide`·`rx-guide-table`·`note-yellow`·`sec-caps`·`sub-head`·`sub-head-top`·`mini-head`·`item-title`·`card-flush`·`edit-tabs-bar`·`sec-split`·`btn-block-lg`·`divider-label`·`quick-sel-row` 등)
- 변환 스크립트(`mig4.py`)가 요소마다 클래스 조합의 선언 = 원래 inline 선언(속성·값 완전 일치)인지, 같은 속성을 두 클래스가 지정하지 않는지 확인 — 유틸리티는 class 속성 순서가 아니라 CSS 정의 순서로 이기므로 충돌 자체를 금지
- 값·토큰 그대로 (하드코딩 색상 없음), index.html style 속성 72 → **0**

#### 2) 검증
- 계산된 스타일 비교: 72개 중 런타임에 존재하는 71개 요소(1개는 빠른 선택 칩 영역이 시작 시 다시 그려짐)의 546개 속성 전부 — 데스크톱 라이트·다크·모바일에서 차이 0
- 기본 상태 15개 화면 + 숨김 요소를 모두 보이게 한 10개 화면 픽셀 비교 동일 (일괄 탭 그라데이션의 3픽셀 1단계 차이는 렌더링 노이즈), Phase 18 사용 흐름 23단계 보임 상태 동일
- 테스트 381 → 386개 전부 통과 (유틸리티 속성 충돌 검사 포함), Phase 16·17 E2E 재실행 정상, 콘솔 오류·CSP 위반 0

#### 3) 남은 일
- JS가 innerHTML로 만드는 마크업에 `style="..."`이 약 165곳 남아 있어 CSP `style-src 'unsafe-inline'`은 아직 필요 (스크립트 실행 경로는 아님) → Phase 20에서 해결

### Phase 20 — CSP `style-src 'unsafe-inline'` 제거

#### 1) JS가 만드는 마크업의 style 속성 → 클래스 (`parser.js`·`convert.js`·`edit.js`·`ui-state.js`·`settings.js`·`cover-search.js`)
- 164곳 (정적 146 · 동적 18) — 정적 값은 변환 스크립트(`mig5.py`)가 자동 변환
  - 기존 유틸리티와 선언이 정확히 같으면 그 클래스, 큰 복합 스타일은 의미 클래스(+보충 유틸리티), 나머지는 단일 선언 유틸리티 조합
  - 요소마다 클래스 선언 합 = 원래 선언, 같은 속성을 두 클래스가 지정하지 않음을 검사 / 같은 태그의 기존 class 속성에 병합(문자열 조각이 나뉜 태그 33곳 포함)
- 동적 값: 색은 모두 고정 토큰이라 클래스로 (`u-green`·`u-accent`·`u-red`·`chip-blue/muted/accent`·`fill-yellow/blue/accent`·`preset-opt-good`), 단축키 표 `kbdStyle` → `.kbd-key`
- 템플릿에서 `display:none`으로 만들던 요소(목차 자동 선택·일괄 분할 배지·간격 분할 해제 버튼·편집 삽화 키워드 칸) → `hidden` 속성 + `setShown`
- 새 유틸리티 53개 + 의미 클래스 32개 (`modal-card`·`tip-card`·`info-box-blue`·`tag-xs`·`tone-*`·`stat-chip`·`report-list`·`report-item-info/warn`·`badge-*-line`·`preset-panel`·`preset-opt`·`inp-sm`·`kbd-key`·`spark-bar` 등), 값·토큰 그대로

#### 2) 인라인이 이기던 구체적인 규칙 (검증에서 발견)
- 클래스는 인라인과 달리 더 구체적인 선택자에 질 수 있음 → 문서 전체 계산된 스타일 비교로 3곳 발견, 범위 지정 규칙으로 이전 값 유지
  - `#toc-search{padding:4px 10px}` 위의 인라인 `padding:5px 8px` → `#toc-search.u-p-5-8`
  - `#shortcutHelp kbd{padding:2px 7px}` 위의 인라인 → `#shortcutHelp kbd.kbd-key`
  - `.mill-row input,select{background:var(--panel)}` 위의 인라인 `background:var(--bg)` → `.mill-row .inp-sm`

#### 3) CSP (`_headers`, `index.html` meta)
- `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` → `style-src 'self' https://fonts.googleapis.com`
- 동적 크기·위치(진행 막대 폭, 툴팁 위치, 미니 리더 글꼴 등)는 CSSOM `el.style.*`이라 CSP 대상 아님 — 그대로 동작

#### 4) 검증
- 사용 흐름 24단계(TXT 로드·재감지·목차 미리보기·다중 선택 병합·제목 일괄·짧은 챕터 토스트·간격 분할 입력·삽화 파일/수동 행/범위·변환 리포트·EPUB 미리보기·CORS 안내·단축키·분할 변환·일괄 목록/목차/패턴 패널·편집 EPUB/삽입/삽화 행/목차 재확인/직접 편집 삽화·설정 프리셋/기록·패턴 없는 TXT 안내)마다 **문서 전체 요소의 계산된 스타일**을 이전/이후 비교 → 위 3곳 수정 후 차이 0 (진행 시간 스파크라인 막대 높이·토스트 소멸 시점은 실행마다 달라지는 값)
- 엄격 CSP(`'unsafe-inline'` 없음)로 같은 24단계 → `securitypolicyviolation` 0건·페이지 오류 0, Phase 16·17 E2E 재실행 정상
- 테스트 386 → 394개 전부 통과 (이전 Phase 스타일 검사는 자기 블록 범위만 보도록 정리)

### Phase 21 — 사이트 접속 오류(ERR_FAILED) 수정 (`sw.js`, `tests/stamp-sw.js`)

#### 1) 원인
- Cloudflare Pages는 `/index.html` 요청을 `/`로 308 리디렉트 (pretty URL)
- SW 설치 때 `cache.addAll`이 `./index.html`을 리디렉트를 거친 응답(`redirected: true`)으로 저장 → 페이지 이동(navigate, redirect 모드 manual)에 이 응답을 돌려주면 Chrome이 네트워크 오류로 처리
- 결과: 첫 방문은 정상, SW 설치 뒤 두 번째 방문부터 '사이트에 연결할 수 없음 (ERR_FAILED)' — Phase 15 SW 재작성부터 잠재, Phase 20과 무관
- 같은 리디렉트를 하는 로컬 서버(`cfserve.py`)로 재현: 첫 방문 200 → 재방문 `net::ERR_FAILED`

#### 2) 수정
- `_plain(resp)`: 리디렉트를 거친 응답이면 본문·상태·헤더만 담은 새 응답으로 바꿈 — 프리캐시 저장 전, 페이지 이동 응답 직전(이전 버전이 남긴 캐시 대비), 로컬 자원 캐시 저장 전
- 설치: `addAll` 대신 자산마다 `cache:'reload'`로 받아 `_plain` 후 저장, 하나라도 실패하면 새 캐시를 지우고 설치 실패 (원자성 유지)
- 복구: 설치 시점에 열린 화면이 없으면(첫 설치, 또는 이전 SW 오류로 화면이 뜨지 못한 경우) 대기 없이 활성화 — 화면이 열려 있으면 기존처럼 업데이트 배너
- `CACHE_VERSION` 해시에 sw.js 자체 코드(CACHE_VERSION 줄 제외) 포함 → SW 로직만 바뀌어도 새 캐시 이름

#### 3) 검증 (Cloudflare 리디렉트 흉내 서버 + Chromium)
- 새 방문자: 1회차 네트워크 → 2·3회차 SW 응답 200, 오프라인 새로고침 200
- 고장 SW에 갇힌 브라우저: 새 sw.js 배포 후 1회는 이전 SW가 처리해 실패(이때 업데이트 확인), 다음 새로고침부터 정상
- 화면이 열린 상태의 일반 업데이트: 새 SW 대기 + 업데이트 배너 (즉시 교체 안 함)
- 테스트 394 → 398개 전부 통과 (`_plain` 실제 동작 포함)

### Phase 22 — 커스텀 폰트 서브셋 (HarfBuzz WebAssembly)

#### 1) 엔진 (`lib/harfbuzz-subset.wasm`, `lib/harfbuzz-LICENSE.txt`)
- HarfBuzz 공식 `harfbuzzjs` 1.6.3의 서브셋 전용 빌드 (667KB, 압축 전송 약 270KB, import 없음) — 비공식 `hb-subset-wasm` 0.5.0(744KB, 공개 며칠)보다 작고 공식 저장소 관리
- 커스텀 폰트로 변환할 때만 `fetch(..., {integrity: sha384})` → `WebAssembly.compile` (모듈 재사용, 호출마다 새 인스턴스로 메모리 해제), 한 번 받으면 SW 캐시로 오프라인에서도 동작
- CSP `script-src`에 `'wasm-unsafe-eval'` 추가 (WebAssembly 컴파일만 허용, JS `eval`·`new Function`은 계속 차단) — `_headers`·meta 동일

#### 2) 변환 흐름 (`epub-gen.js` `launchEpubWorker`)
- Worker에 폰트를 보내기 직전 `_subsetCustomFont`: 글자 집합 = 제목·작가·시리즈·챕터 제목·본문 + EPUB 템플릿 고정 문구(Worker 소스의 비ASCII 문자) + CSS가 만드는 문자 + ASCII 출력 문자 — 실제 표시 글자의 상위 집합
- 글자 수집은 BMP 비트맵(Uint8Array 64K) + 보조 평면 Set — 8.6MB 원고 14ms
- TTF·OTF만 (WOFF·WOFF2·TTC는 원본 그대로), OS/2 fsType '서브셋 금지(0x0100)'면 원본, '임베딩 제한(0x0002)'이면 경고
- 엔진을 못 받거나·CSP가 막거나·오류가 나면 원본 그대로 넣고 리포트에 이유 — 폰트 때문에 변환이 실패하지 않음
- 서브셋한 폰트는 CSS `@font-face` 앞에 `/* novelepub:font-subset */` 표식
- 변환 리포트(ℹ): '폰트: 책에 쓰인 글자 N자만 남겨 A → B로 줄였어요' 또는 원본 그대로 넣은 이유
- 설정 > 커스텀 폰트 '쓰인 글자만 포함 (서브셋)' 토글 (기본 켜짐, 저장·복원) — 일괄 변환·분할 변환도 같은 경로

#### 3) 편집 탭 (`refreshEpubFontSubset`)
- 표식이 있는 EPUB을 편집(TXT 삽입·목차·삽화·CSS)하면 결과 EPUB의 글자로 다시 서브셋 — 설정에 같은 이름의 원본 폰트가 있을 때
- 원본이 없으면 '편집으로 새로 생긴 글자 중 폰트에 없는 것'의 수를 알림 (편집 전 EPUB과 비교 — 원래부터 없던 이모지·드문 한자는 세지 않음), 표식 없는 폰트(다른 도구가 만든 EPUB)는 건드리지 않음
- 삽입 챕터는 시스템 글꼴을 !important로 강제하므로(기존 동작) 글자 집계에서 제외

#### 4) 검증
- Node: 실제 HarfBuzz로 TTF·OTF 픽스처(Noto Sans CJK KR 일부, OFL — `tests/fixtures/fonts/`) 서브셋 → 쓰인 글자 모두 cmap에 남음·용량 감소, 제외·실패 경로, EPUB `tests/out/22_font_subset.epub`(epubcheck 0 오류) 문서 글자 ⊂ 폰트, 편집 탭 재서브셋·누락 글자 — 테스트 398 → 413개 통과
- Chromium: 원본·서브셋 폰트로 같은 문장을 그린 캔버스 픽셀 차이 0 (글자 픽셀 23,031개), 앱 흐름 184KB → 38KB·리포트·토글 끄면 원본, `'wasm-unsafe-eval'` 없는 CSP에서 원본+안내, 오프라인 재변환 서브셋 동작, 엄격 CSP 24단계 위반 0, Phase 16·17 E2E 정상
- 실측: Noto Sans CJK KR 15.7MB → 359KB (8.6MB 장편, 2,484자, 서브셋 0.17초)

### Phase 23 — 실제 변환 결과에서 발견한 문제 (사용자 EPUB 비교)

#### 1) 비교한 두 EPUB (천하제일인은 스트리머로 전직했다 0-620, 622개 문서)
| | 4,748KB (2026-07-09, 이전 버전) | 5,360KB (Phase 22) |
|---|---|---|
| 폰트 파일 | 없음 | custom_font.ttf 1,481KB (압축 593KB) — 교보손글씨2024박서우 12.5MB 서브셋 |
| body 글꼴 | 'Noto Sans KR' | 'Noto Sans KR' ← 폰트를 넣고도 쓰지 않음 (버그) |
| epubcheck | 오류 2 (dcterms:modified 없음, 표지 형식 불일치) | 오류 1 (표지 형식 불일치) |
- 용량 차이 612KB = 폰트 파일 — '기존 방식(원본 12.5MB 포함)'이었다면 폰트만 압축 후 약 5MB로 추정
- 손글씨 폰트는 글리프 외곽선이 복잡(중앙값 154점, 글자당 약 815바이트) → 1,828자에 1.4MB, 책에 쓰인 2,446자 중 618자는 원래 폰트에 없음(리더기 기본 글꼴로 표시)

#### 2) 수정
- **글꼴 목록 재생성** (`settings.js buildFontDropdown`): `innerHTML` 교체로 `#customFontOpt`가 사라지고 저장 선택이 지워지던 문제 → 커스텀 옵션 다시 추가 + 현재·저장 선택 유지 (일반 글꼴 선택도 새로고침 후 유지)
- **로드 경합** (`ui-state.js`): 커스텀 폰트가 비동기로 복원된 뒤 저장 선택이 커스텀이면 다시 선택
- **미사용 폰트** (`epub-gen.js`): 커스텀 폰트를 쓰는 CSS 규칙(본문 글꼴·추가 CSS)이 없으면 EPUB에 넣지 않고 경고 — '설정 > 글꼴에서 📁 이름을 고르세요'
- **표지 형식** (`convert.js _sniffImageExt`): 이름 대신 바이트 시그니처(PNG·JPEG·WebP·GIF·BMP·TIFF·AVIF·HEIC)로 판별 → 표지 검색의 'cover.jpg'(실제 PNG)도 JPG로 변환

#### 3) 검증
- Chromium: 폰트 업로드 → 선택 = 커스텀, 새로고침 후에도 유지, 변환 시 body = 커스텀 폰트 + 서브셋(184KB → 38KB), 다른 글꼴 선택 시 폰트 미포함 + 경고, 'cover.jpg' 이름의 PNG 표지 → EPUB 표지 JPEG(FF D8 FF), 두 결과 epubcheck 0 오류, 일반 글꼴 선택 새로고침 유지, Phase 16·17 E2E 정상
- 테스트 413 → 419개 통과

### Phase 24 — 표지 온라인 검색 복구 (플랫폼 개편 대응)

#### 1) 진단 (실서비스에서 어댑터별 실측, 검색어 '전지적 독자 시점')
| 어댑터 | 수정 전 | 원인 |
|---|---|---|
| 리디 | 0건 | Next.js 개편 — `.thumbnail_wrapper` 마크업 소멸, 데이터는 `__NEXT_DATA__` JSON |
| 카카오페이지 | 0건 | 검색 페이지가 완전 CSR(빈 HTML) — 결과는 bff 검색 API로만 옴 |
| 네이버 시리즈 | 2건 (79×119) | 썸네일 접미사가 `type=m79`로 바뀌어 고해상도 치환 무효 |
| 노벨피아 | 6건 **전부 가짜** | 결과를 AJAX로 그려 HTML엔 메뉴·배너뿐 → `none_user.png`·메뉴 SVG를 표지로 반환 |
| 웹 폴백 | 실행 안 됨 | 노벨피아 가짜 6건 때문에 '결과 3건 이상'으로 집계 |
- 프록시(Workers)·CSP는 정상 — 모든 플랫폼 HTML이 200으로 도착

#### 2) 수정 (`cover-search.js`)
- **리디**: `__NEXT_DATA__`에서 `{ title, thumbnail: { xxlarge } }` 객체 수집 (경로 변경에 둔감한 트리 탐색), `#1` 해시 제거 → 480×680
- **카카오**: bff 검색 API(`/api/gateway/api/v2/search/series`) JSON 파싱, 웹소설 우선, `filename=o1` 원본(720×970) — ⚠️ Workers 경유 시 bff가 403 → Worker가 `Referer: https://page.kakao.com/`을 보내도록 고치면 동작
- **네이버 시리즈**: `?type=` 제거 → 원본 700×1000, 제목은 img alt
- **노벨피아**: 사이트 검색 모달이 쓰는 `POST /proc/novelsearch/{검색어}` JSON, `/imagebox/cover/` 표지만 채택 (`_proxyPostJson` 헬퍼 추가)
- **병렬 조회**: 4개 플랫폼 `Promise.allSettled` — 한 곳이 느려도 전체가 순차 지연되지 않음, 플랫폼별 건수 콘솔 기록
- `tests/cover-health.js` 표식 갱신 (리디 `__NEXT_DATA__`, 카카오 bff, 노벨피아 POST JSON)

#### 3) 검증
- 실서비스 페이지에서 새 어댑터 실행: '전지적 독자 시점' 리디 6·네이버 2·노벨피아 6, '나 혼자만 레벨업' 6·5·6, '재벌집 막내아들' 6·6·0 (노벨피아에 없는 작품)
- 표지 이미지 weserv 경유 로드 확인 (리디 480×679, 네이버 700×1000, 노벨피아 400×600)
- 테스트 419개 통과, `node --check` 통과

### Phase 25 — CR 단독 줄바꿈 TXT 화 감지 실패

#### 1) 증상·원인
- 사용자 파일(10.9MB, 1-788화 완결): 줄바꿈 148,221개가 전부 `\r`(구형 Mac 방식), `\n` 0개
- `fileToText`·`readFileSlice`가 디코딩 결과를 그대로 반환 → 분석 패널·변환이 `text.split('\n')` → **1줄** → `detectToc` 0건
- `splitChapters`는 내부에서 CR을 정규화해(parser.js 172행) 단독 호출 시엔 정상이라 테스트가 놓침

#### 2) 수정 (`convert.js`)
- `_normalizeEOL()` 추가 — `\r\n?` → `\n`, `\r`이 없으면 원문 그대로(복사 0)
- 적용 지점: `fileToText` 공통 출구(메인 스레드·Worker 디코딩 모두, 캐시에도 정규화본) + `readFileSlice`(5MB+ 샘플링, 폴백 포함)
- `_sliceBounds` EUC-KR 줄 동기화가 `0x0A`만 찾던 것 → `0x0D`도 줄 경계 (`_nextEolByte`·`_prevEolByte`, O(n) 순회)

#### 3) 검증
| | 줄 수 | `detectToc` 결과 |
|---|---|---|
| 수정 전 | 1 | 0개 |
| 수정 후 | 148,222 | 771개 (1화 여기가 독일 제국이라니?! … 786화 + 외전 2) |
- 테스트 419 → 425개 통과 (CR 단독·CRLF·혼합·LF 원문 유지·출구 정규화·CR 단독 EUC-KR 슬라이스)

### Phase 26 — '이전 작업을 이어서 할까요?' 끄기 옵션

- **설정 > 작업 복원 > 이전 작업 이어서 하기 묻기** (`#optSessionRestore`, 기본 켜짐 = 기존 동작)
- 끄면: 시작 시 확인 팝업 없음 + 작업 자동 저장(IndexedDB, 최대 300MB) 중단 + 저장돼 있던 작업 삭제
- 다시 켜면: 현재 작업을 바로 저장, 다음 방문부터 다시 물어봄
- 구현: `convert.js` `_sessionRestoreEnabled()`·`onSessionRestoreToggle()` (`scheduleSessionSave`·`offerSessionRestore` 앞단 검사), `settings.js` `sessionRestore` 저장·복원, `ui-state.js` `saveSessionRestore` 액션
- 검증 (Chromium): 기본 → 팝업 표시 / 끔 → 저장값 false·저장 작업 삭제·새로고침 후 팝업 없음·저장된 작업 남아 있어도 정리 / 다시 켬 → 팝업 표시, 페이지 오류 0
- 테스트 425 → 429개 통과

### Phase 27 — 변환 화면에서 폰트 선택

- **변환 탭 > 변환 옵션 · 스타일 > 폰트** (`#convFont`) — 설정 화면에 가지 않고 본문 폰트 선택
- 기준 값은 계속 설정 > CSS 커스터마이징의 `#cssFont` 하나 (epub-gen·미리보기·저장이 모두 이 값을 읽음)
  - `syncConvFont()`: `#cssFont` 옵션(커스텀 폰트 '📁 이름' 포함)을 복제, id 제거, 선택 값 동기화 — 요약 갱신·글꼴 목록 재생성·커스텀 폰트 복원 때 호출
  - `pickConvFont()`: 고른 값 → `#cssFont` → 설정에서 바꾼 것과 같은 저장(`saveUserPrefs`·`saveCssSettings`)·미리보기 경로
- 커스텀 폰트 **업로드는 설정에만** (변환 화면엔 선택만) — 올리면 변환 화면 목록에도 바로 나타나고 선택됨
- 커스텀 폰트 미사용 리포트 안내를 변환 화면 기준으로 변경, 요약 배지가 '📁'만 보이던 문제 수정(이름 표시)
- 검증 (Chromium): 변환 화면 선택 → `#cssFont`·저장값·미니 리더 반영 → 새로고침 유지 / 설정에서 변경 → 변환 화면 따라감 / 커스텀 폰트 업로드 → 변환 화면에 '📁 이름' 선택됨 → 새로고침 유지, 중복 id 없음, 페이지 오류 0
- 테스트 429 → 434개 통과

### Phase 28 — 전체 기능 점검 후 버그 수정 · 간격 분할 목차 제목 선택

#### 1) 점검 (Headless Chrome으로 실제 앱 조작 + 회귀 테스트 434개)
- 변환·분할·일괄·편집(목차·CSS·삽화·TXT 이어붙이기)·히스토리·작업 복원·폰트·프리셋·오프라인·모바일 정상, CSP 위반 0
- 발견: 설정 초기화 무효, 이미지 추출에서 표지 누락, (사용자 제보) 일괄 변환 패턴 다중 선택 불가, 화수 입력창 표시 오류

#### 2) 수정
| 문제 | 원인 | 수정 |
|---|---|---|
| 설정 초기화 후에도 글꼴·줄간격·스킨·커스텀 폰트 유지 | `epub_css`·`epub_extra`만 삭제, 시작 시 `novelepub_prefs`에서 재복원 | `SETTINGS_RESET_KEYS` 전체 + `SettingsDB` 커스텀 폰트 삭제 (기록·프리셋·API 키·테마 유지) |
| 이미지 추출: 표지 있는 EPUB도 "이미지를 찾지 못했어요" | 본문 챕터의 `<img>`만 훑음 (표지는 cover.xhtml) | OPF `cover-image`/`<meta name="cover">` 표지를 `표지.jpg`로 추가, manifest 속성 순서 무관 파싱 |
| 일괄 변환 패턴 여러 개 선택 불가 | 체크 1개 → 직접 입력칸 자동 채움 → 이후 '직접 입력 우선'으로 체크 무시, 바깥 괄호 제거 결합이 정규식을 깨뜨림 | 입력 출처(체크박스/직접 입력) 구분, `buildCombinedPat`로 그룹 결합, 고른 목록 기억(`_batchPresetChecks`), 일치 줄 수 미리보기, 정규식 오류 표시 |
| 간격 분할 화수 입력창에 `<br>`·`<b>`가 글자로 보임, 확인만 누르면 오류 | `Toast.prompt`가 textContent 사용 + 추천값이 placeholder 자리로 전달 | confirm과 같은 정화 HTML 렌더링, 추천 화수를 입력값으로 |

#### 3) 기능 — 간격 분할 목차 제목 선택
- `computeIntervalSplit` 항목에 `lineTitle`(경계 주변 제목 줄)·`splitText`(그 화가 시작하는 줄 내용) 보관 — 모드와 무관하게 경계는 같음
- **변환 탭**: 분할 후 목차 위 패널 `_buildIntervalTitleBar()` — 화별 `제목 · N줄 · 「시작 줄」` 미리보기(앞 3 + 뒤 2, 누르면 이동), **본문 줄 그대로 / N화로 바꾸기** 세그먼트, 형식 칩(`{N}화`·`제{N}화`·`Chapter {N}`)·직접 입력
  - 선택은 `novelepub_autosplit_titlemode`·`_tpl`에 저장 → 다음 분할에 바로 적용, 화수 입력창에 현재 방식 표시
  - `renderTocItems`가 간격 분할 중이면 패널을 다시 붙임 (이전 템플릿 바는 목차를 다시 그리면 사라짐), 변경은 Undo 스냅샷 + `_tocTouch()`로 챕터 캐시 무효화
  - 목차 행의 'N줄'에 시작 줄 내용 툴팁
- **일괄 변환**: '간격 분할 일괄 적용' 아래 **목차 제목** 선택(N화 형식/본문 줄 그대로) — 미리보기·변환 공용 `_batchSplitOpts()`, 파일별 미리보기에 시작 줄 번호·내용

#### 4) 검증
- Chromium: 초기화 → Noto Sans KR·1.9·terracotta·커스텀 폰트 없음, 프리셋 유지 / 표지만 있는 EPUB → `표지.jpg`, 삽화 추가본 → `표지.jpg`+`삽화.jpg` / 일괄 `N화`+`Chapter N`+`프롤로그` 결합 → 11챕터, 다시 열어도 체크 3개 유지 / 변환 탭 12화 분할 → 패널 표시 → N화 → 제{N}화 → EPUB 목차 `제1화…제12화` → 본문 줄 복귀 → Undo / 일괄 간격 분할 '본문 줄 그대로'·'제{N}화' 각각 EPUB 반영, 페이지 오류·CSP 위반 0
- 테스트 434 → 452개 통과

### Phase 29 — 선택 정규식 3단계 목차 파이프라인 · 핵심 5종 프리셋

#### 1) 문제
- 칩 여러 개·직접 입력 정규식은 `buildCombinedPat` 결합 정규식 하나로 매칭 + 번호 목록만 제외 → 본문 서술문(`3 명의 병사가 달려왔다.`)·연도(`2026`)·대사(`"1화 봤어?"`)·상태창(`【레벨이 올랐습니다】`)·`-끝-`이 목차로 들어옴

#### 2) 파이프라인 (`parser.js` 🧪 Module: TocPipeline — Worker 이식)
| 단계 | 함수 | 내용 |
|---|---|---|
| 분리 | `_splitCombinedPattern` | `^(?:(?:A$)\|(?:B$))` → 개별 정규식 (최상위 대안만, 이스케이프·문자 클래스 무시 / 감싸지 않음·빈 대안·역참조·문법 오류면 원문 1개) |
| ① 후보 추출 | `runTocPipeline` | 원본 lineIndex 보존, OR 매칭, `Map` 키 = lineIndex로 중복 제거, 패턴별 매칭 수 집계, 150자 초과 줄 미검사 |
| ② 오탐 필터 | `_tocPipelineRules` | 45자 초과(`[ 파일명.txt ]` 예외) · 따옴표 시작/끝(낫표 허용) · 서술 종결어미+부호 · 번호 목록 · 장식 줄 안쪽 서술형/종결 표식 |
| ③-A 빈 줄 | 엄격 모드 | `trim().length===0`, 문서 처음/끝 예외 — 일반 한쪽 이상 / 숫자만·단서 없는 장식 줄 위아래 모두 |
| ③-B 번호 흐름 | 항상 | 숫자만 제목: `prevNum < n ≤ prevNum+5`, 첫 목차 1~20, 부·권·Part·Book·외전·특외 확정 후 `prevNum=null`, 파일명 범위 시작값으로 기준점 |
| 확정 | `_tocLineInfo`·`_tocPipelineNum` | 종류 분류(kw·vol·side·ch), 번호 추출(`Chapter Two`→2, `<제1장. 부활>`→1) |

- `detectToc(lines,{customPat|customPats, strictContext})` — 사용자 패턴 분기 교체, `stats.pipeline`(후보·단계별 제외 수) 추가, `describeTocDetection` 요약에 표시
- `getTocStrictContext()` — `S.tocStrictContext` → 저장값 → 기본 true (메인 스레드 전용, Worker에는 값만 전달)

#### 3) 핵심 5종 프리셋 (`core.js` `PAT_PRESETS` cat `core`, 칩 기본 탭)
한국어 회차/장 · 영문 챕터 · 프롤로그/외전/특외 · 장식 기호 챕터 · 숫자 단독/부제 — 요청 정규식을 기반으로 꼬리 상한 고정(ReDoS), `[특외] 평화로운 일상`처럼 괄호 뒤 제목 허용, `10장의 카드`·`1.5배`·`Part of` 불일치, 로마자 제외

#### 4) UI · 상태
- `index.html` `#patAdvanced`에 **엄격한 문맥 검증** 토글(`#optStrictTocCtx`, `data-input-action="toggleStrictTocCtx"`, 인라인 style 없음), 칩 탭 `핵심 5종` 추가·기본 선택
- `core.js` `_sStore.tocStrictContext:true` · `ui-state.js` 핸들러(상태 변경 → 저장 → 캐시 무효화 → 편집 없으면 재감지, 편집 있으면 안내) + `_sStore.subscribe`로 체크박스 동기화 · 초기 칩 탭 = 마크업 `on` 탭
- `settings.js` `epub_extra.strictTocCtx` 저장/복원 · `convert.js` 변환·일괄(미리보기·정확 프리셋·변환) 호출부와 `getCachedChapters` 캐시 키에 같은 옵션

#### 5) 검증
- 테스트 452 → 479개 통과 (Phase 29 27개 추가), 골든·실전형 정확도 5종 변화 없음(자동 감지 경로 무변경), `npm run stamp`로 SW 캐시 버전 갱신
- 브라우저 실조작 검증은 이번 세션에서 실행하지 못함 — 배포 전 변환 탭에서 칩 선택 → 목차 확인 → 토글 끔/켬 확인 권장

### Phase 30 — UI 정제 1단계: 측정으로 찾은 접근성·표기 버그 수정

> 계획: `docs/baseline.md` (기준 커밋 `dfd847b`). 수치는 모두 같은 측정 스크립트로 전후 비교.

#### 1) 미정의 클래스 12종 → 0
- `index.html`이 쓰지만 `style.css`에 없던 `cell-key/val/code`·`danger`·`error-boundary-detail`·`progress-sparkline`·`radio-lbl`·`sec-divider`·`sw-track/thumb`·`txt-hint-sm`·`txt-label-bold` 정의
- 알림 토글(`sw-track`)은 스위치 모양이 아예 없었음 → `sw-slider`와 같은 모양, 스위치 키보드 포커스 표시 추가

#### 2) 단축키 단일 출처 (`ui-state.js` `SHORTCUTS`)
- 실제 바인딩은 `Ctrl+Space`·`Ctrl+S`인데 목차 힌트는 `Ctrl+Enter`·`Ctrl+D`, 다운로드 버튼 aria-label은 `Ctrl+D`, README는 `Ctrl+P` 등 없는 키까지 표기
- keydown 판별·버튼 title·`aria-keyshortcuts`·하단 `<kbd>`·도움말 표를 표 하나에서 생성 (`applyShortcutLabels`), macOS는 `⌘` 표기
- 늦게 채워지는 `<kbd>`로 변환 버튼이 밀리던 레이아웃 이동은 `.btm-hint[data-shortcut-kbd]{min-width:7rem}`로 자리 확보 (CLS 0 유지)

#### 3) 명도 대비 (토큰만 변경)
| 토큰 | 이전 → 이후 | 이전 대비 → 이후 |
|---|---|---|
| 라이트 `--text2` | `#7a6a60` → `#564b44` | 4.02 → 6.57 (on `--bg-sunken`) |
| 라이트 `--text3` | `#b0a098` → `#726058` | 1.96 → 4.63 (on `--bg-sunken`) |
| 라이트 `--accent` / `--accent2` | `#c8503c`/`#e0714a` → `#aa4130`/`#c84d22` | 흰 글자 4.49 → 5.99 / 4.63 |
| 다크 `--text2`·`--text3` | `#9a8880`·`#5a4e48` → `#ad9e97`·`#94837a` | `--text3` 2.28 → 5.03 (on 카드) |
| 다크 `--accent`·`--blue`·`--green` | 밝게 조정 | 강조 배경 위 3.79·4.27·4.34 → 4.6 이상 |
| 다크 `--on-accent` | `#ffffff` → `#140e0b` | 밝아진 강조색 위 흰 글자는 4.5 불가 → 다크 테마 채운 버튼은 어두운 글자 |
| 포레스트 스킨 | `#2a7a4a`/`#3a9460` → `#277145`/`#338355` | 4.10 / 3.76 → 4.6 이상 |

#### 4) axe 나머지 위반
- `<div class="wrap">` → `<main class="wrap">` (랜드마크), 드롭존 aria-label 제거(보이는 글자가 이름), `#regexFeedList` 키보드 스크롤
- 설정 슬라이더·숫자 입력·선택 상자 이름, 라벨 `for` 연결, 히스토리 정렬 이름
- 프리셋 목록 자식 `listitem` + 프리셋 이름 키보드 실행(이전: 마우스로만 적용 가능)
- 표지 썸네일 img 7곳 alt
- 슬라이더 누르는 영역 5px → 24px (트랙은 의사요소로 5px 유지), 작은 선택 상자 24px
- 파일 없을 때 흐리게만 보이던 `목차 확인`·`간격 분할` → 실제 `disabled` (`setPatIdle` 단일 경로, 이전엔 키보드로 눌림)

#### 5) 측정 (기준선 → Phase 30, 같은 세션·같은 스크립트)
| 지표 | 기준선 | Phase 30 |
|---|---|---|
| axe 위반 노드 (테라코타 라이트 / 다크) | 64 / 56 | **0 / 0** |
| axe 위반 노드 (인디고·포레스트 라이트 / 다크) | 53 / 45 | **0 / 0** |
| 토큰 대비 4.5:1 미달 조합 | 라이트 6 · 다크 9 (기본 스킨) | **0** (라이트·다크 × 스킨 3종) |
| style.css 미정의 클래스 | 12 | **0** |
| Lighthouse 접근성 (모바일 / 데스크톱) | 95 / 95 | **100 / 100** |
| INP 근사 CPU 1배 (5회 중앙값, 범위) | 200ms (200~208) | 176ms (168~208) — 범위 겹침, 변화 없음으로 판단 |
| INP 근사 CPU 4배 (5회 중앙값, 범위) | 584ms (544~656) | 568ms (520~568) — 범위 겹침, 변화 없음 |
| CLS | 0 | 0 |
| Lighthouse 모바일 성능 (반복 측정 범위) | 60~69 | 59~68 — 변화 없음 (Phase 2 대상) |
| 회귀 테스트 | 479 | **498** (Phase 30 19개 추가 — 이전 코드에서는 19개 모두 실패 확인) |

- 성능·INP는 이번 단계 목표가 아니며, 측정 결과도 잡음 범위 안이다
- 측정기 보강: `measure-design.js` 스킨별 대비 표, `measure-runtime.js` 스킨 3종 axe·`--runs N` 중앙값 보고 (1회 값은 같은 코드에서도 192~360ms로 흔들림)
- EPUBCheck: 출력 생성 코드(`epub-gen.js`)는 변경 없음 — CI 결과로 확인

### Phase 31 — UI 정제 2단계: 목차 확인 반응 · 첫 화면 로딩

> 원인은 프로파일로 먼저 특정 (`docs/baseline.md` §9). 수치는 Phase 30 코드와 같은 세션에서 나란히 측정.

#### 1) 목차 확인 클릭 (2,000화 · CPU 4배)
- 프로파일: 클릭 → 다음 화면 약 680ms. 그중 566ms가 텍스트 로드 → 감지(`detectToc` 약 190ms) → 목차 렌더링 → 유사 후보 전처리(8.6만 줄)가 **클릭과 같은 작업 안에서** 이어진 시간 — 그동안 버튼을 눌렀는지도 보이지 않음
- `previewToc` = 얇은 래퍼: `aria-busy` 표시 → `_afterNextPaint()` → `_previewTocRun()`(기존 본문) → `finally` 해제
- '감지 중…'은 CSS가 원래 글자 위에 덧그림 (글자를 바꾸면 버튼 폭이 달라져 옆 버튼이 밀림)
- 감지 Worker 기준 10만 → 2만 줄 (`DETECT_WORKER_MIN_LINES`), 결과 계산과 렌더링 사이 `yieldToMain`, `rankTocCandidates` 전처리 1만 줄마다 양보
- 클릭 뒤 가장 긴 작업: 612ms → 227ms

#### 2) 첫 화면
- Lighthouse 렌더 차단: `parser.js`(221KB)·`style.css`·`settings.js`·`epub-gen.js`·`core.js`·`jszip.min.js`·`cover-search.js` + 구글 폰트 CSS
- 스크립트 10개 전부 `defer` (순서 그대로, DOMContentLoaded 직전 실행) — `main.js`의 `readyState` 분기는 이미 양쪽을 처리
- 부작용 차단: 첫 화면이 JS보다 먼저 그려지므로 ① 저장된 다크·스킨이 늦게 적용되는 깜빡임 → `theme-boot.js`(<head> 동기, CSP상 별도 파일) ② 패턴 버튼이 잠깐 활성으로 보임 → 마크업 초기값을 `is-idle`·`disabled`로
- 구글 폰트 CSS는 손대지 않음 — 이 측정 환경에서 구글 폰트가 차단돼 변경 효과(글꼴 교체에 따른 레이아웃 이동 포함)를 잴 수 없음. 배포 사이트 Lighthouse로 따로 확인 필요

#### 3) 측정 (Phase 30 → Phase 31)
| 지표 | Phase 30 | Phase 31 | 목표 |
|---|---|---|---|
| INP 근사 CPU 1배 (5회 중앙값, 범위) | 176ms (168~208) | 104ms (80~136) | — |
| INP 근사 CPU 4배 (5회 중앙값, 범위) | 568ms (520~568) | **152ms (128~168)** | 200ms 미만 ✅ |
| Lighthouse 모바일 성능 (3회) | 63 · 63 · 68 | **96 · 95 · 96** | 80 이상 ✅ |
| 모바일 FCP (3회) | 6.0 · 6.0 · 5.1s | **2.25 · 2.25 · 2.26s** | 3.0s 미만 ✅ |
| 모바일 TBT (3회) | 32 · 42 · 31ms | 53 · 111 · 52ms | 늘었지만 200ms 기준 안 |
| Lighthouse 데스크톱 성능 / FCP | 92 / 1.32s | 100 / 0.52s | — |
| Lighthouse 접근성 · 권장사항 | 100 · 100 | 100 · 100 | 유지 ✅ |
| axe 위반 (6개 테마×스킨) | 0 | 0 | 유지 ✅ |
| CLS (5회 최대) | 0 | 0.001 — 원인은 기존 결과 카드 숫자 카운트업(`.result-stat-card`, Phase 30 코드에서도 같은 이동 측정) | < 0.1 ✅ |
| 회귀 테스트 | 498 | **510** (Phase 31 12개 — Phase 30 코드에서는 12개 모두 실패 확인) | 전부 통과 ✅ |

- 모든 Lighthouse 수치는 로컬 서버·구글 폰트 차단 상태. 실제 배포 사이트는 폰트 CSS 왕복이 더해지므로 이보다 낮을 수 있음
- TBT 증가: 스크립트 실행이 첫 화면 뒤로 옮겨지며 측정 구간 안에 들어온 것으로 추정 (실행 코드 자체는 바꾸지 않음 — 원인 미검증)


### Phase 32 — UI 정제 3단계: 디자인 축소 (토큰·아이콘·인라인 스타일)

> 수치는 Phase 31 코드(`4f3c5e1`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §10). 측정 도구 보정으로 기준선 숫자가 §5와 다름 — §10 첫 표 참고.

#### 1) CSS 축소 (32a)
- 그림자 토큰 3단계(`--shadow-sm/md/lg`) + 테두리 링 5종(`--ring-accent` `-soft` `-strong` `-subtle` `-ok`), 반경 토큰에 `--radius-pill` `--radius-round` 추가 → 규칙 안 색상·반경·그림자 리터럴 **0**
- 무한 애니메이션 11 → **1** (진행 막대 광택만): `neonBorderPulse` `liquidFlow` `floatBob` `stepBlink` `progPulse` `btmDlPulse` `pulse` `spin` 제거
- 카드 평면(배경+테두리), 본문 방사 그라디언트·hover 들썩임·hover 그림자 제거, 강조 버튼 단색
- 드롭존 성공 상태는 중립 테두리 + 초록 글자, 하단 바·다운로드 바 글래스+윗선만

#### 2) 아이콘 (32a·32b)
- `index.html` 첫머리 SVG 스프라이트 18종(선형, Lucide 계열 경로 · ISC), JS는 `icon(name)` (core.js) — 장식용 `aria-hidden`
- 화면 이모지 HTML 31 · JS 185 → **0**: Toast 종류(info·check-circle·x-circle·alert), 테마 버튼(`_setThemeIcon` 한 곳), 진행 단계 점, 빈 상태, 다운로드·경고 배지
- 정규식 안 기호(❰❱ ♤♧♡♢ ♡♥)·⌘ 표기·주석은 화면 문자가 아니라 그대로

#### 3) JS 인라인 스타일 → 클래스 (32c)
- 고정 `cssText` 65곳 → 클래스 60개(`js-파일-변수`, 인라인과 같은 우선순위를 위해 클래스 두 번 겹침 · 값은 원래 문자열 그대로)
- 표시 전환 `style.display` 39곳 → `setShown`(hidden 속성) — 처음 숨김 영역(`#convertReport` `#progressSparkline`)은 마크업 `hidden`
- 상태 스타일 → 클래스·속성: 정규식 결과 상자 `.is-empty`, 패턴 칸 `data-check`, 선택 모드 `.is-on`, 간격 분할 `data-split`, 미리보기 제목 `data-title-style`, hover 테두리·색은 CSS `:hover`
- 남은 66곳은 실행 중에 정해지는 값 — 진행률·좌표 29 · 사용자 글꼴/색 15 · 일시 상태 8 · 스크롤 잠금 6 · 값이 섞인 cssText 8

#### 4) 측정으로 드러난 것
- 배경을 평면으로 바꾸자 axe가 이전에 판정 못 하던 대비 미달 2곳 검출(그라디언트 위에서는 `incomplete`) — 요약 칩 OFF `opacity:.6`(2.2~3.4:1), 간격 분할 버튼 `opacity:.55`(2.7:1) → `--text3` 색으로 바꿔 0
- `#toc-stat`은 ID 규칙이 클래스를 이겨 `gap`이 바뀌므로 선택자를 `#toc-stat.js-parser-stat`으로 올림

#### 5) 측정 (Phase 31 → Phase 32)
| 지표 | Phase 31 | Phase 32 | 목표 |
|---|---|---|---|
| 규칙 안 색상 / 반경 / 그림자 리터럴 | 22회 / 4종 / 33종 | **0 / 0 / 0** | 0 ✅ |
| 무한 반복 animation | 11 | **1** | 1 ✅ |
| 화면 이모지 (HTML / JS) | 31 / 185 | **0 / 0** | 0 ✅ |
| JS `.style` 대입 (cssText) | 242 (73) | **66 (8)** | 동적 값만 |
| INP 근사 CPU 1배 / 4배 (5회 중앙값) | 88ms / 144ms | 40ms / 104ms | 4배 200ms 미만 ✅ |
| axe 위반 (스킨 3 × 테마 2 × 탭 5) | 0 | 0 | 유지 ✅ |
| Lighthouse 모바일 성능 · FCP (3회) | 96 · 2.25s | 96 · 2.25s | 유지 ✅ |
| Lighthouse 데스크톱 성능 · 접근성 · 권장사항 | 100 · 100 · 100 | 100 · 100 · 100 | 유지 ✅ |
| CLS (5회 최대) | 0.001 | 0.001 | < 0.1 ✅ |
| 앱 파일 합계 (gzip -9) | 307,851 B | 308,677 B (+0.3%) | — |
| 회귀 테스트 | 510 | **526** (Phase 32 16개 — Phase 31 코드에서는 16개 모두 실패 확인) | 전부 통과 ✅ |

- INP 감소는 애니메이션·그림자·블러 감소와 시기가 겹치지만 원인을 따로 프로파일하지 않음
- 화면 비교: 라이트·다크 × 목차·토스트·확인 대화상자·단축키 도움말·변환 완료·설정 탭 — 의도한 변화(아이콘·평면 카드·드롭존) 외 차이 없음 확인, 콘솔 오류 0


### Phase 33 — UI 정제 4단계: 정보 구조 (기본 경로만 펼치기 · 데스크톱 2단)

> 수치는 Phase 32 코드(`9137205`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §11). 정보 구조 지표는 새 측정기 `tests/measure-ia.js`(결정적).

#### 1) 기본 경로만 펼침
- 변환 탭 순서: 파일 → 제목·작가 → **챕터 감지 결과** → 표지·글꼴·미리보기 → 변환 버튼
- 접은 것 (`<details>` — 상태는 DOM 그대로, 기존 id·data-action 유지)
  - `#patRuleBox` 분할 규칙 바꾸기: 정규식 입력·목차 확인·간격 분할·패턴 직접 지정(`#patAdvanced` 그대로 안쪽)·엄격한 문맥 검증
  - `#tocEditBox` 목차 편집·검수: 목차 패널 전체. 머리에 검수 요약(`#tocReviewBadge` — `renderTocReview`가 갱신)
  - `#illBox` 삽화 설정: 섹션 머리(`.sec-fold > summary.sec-hdr`)가 접기 단추
- 펼치는 경로 = `openTocEditor()`(parser.js, 펼침 + 가상 목록 다시 그리기): EventDelegate `previewToc`(사용자 클릭) · `tocScrollToIndex` · 감지 실패 분기(분할 규칙·패턴 직접 지정도 함께). 파일 로드 자동 감지(convert.js)는 펼치지 않음
- 파일이 1개면 정렬 단추 숨김(`.file-list-wrap.is-single`), 파일을 넣은 뒤 드롭존은 한 줄

#### 2) 데스크톱 2단 (1100px 이상)
- `#page-convert` 그리드: 왼쪽 `minmax(0,1fr)` · 오른쪽 `--side-w`(360px) 고정 열 `#convertSide`(표지 + 변환 옵션·스타일, sticky)
- DOM 순서는 모바일 읽기 순서 그대로 — 오른쪽 열은 CSS `grid-column:2; grid-row:1 / span 12`로만 이동
- 머리·탭 줄·하단 바는 `--chrome-max`(데스크톱 1240px 고정) — 탭을 바꿔도 로고·탭이 움직이지 않음. 본문은 변환 탭만 `--content-max-wide`, 다른 탭은 900px 한 단

#### 3) 레이아웃 이동 — 첫 화면 안으로 올라온 영역의 늦은 변화
- 처음 구현에서 측정 CLS 0.111(Phase 32 같은 조건 0.045) → 요소별 layout-shift 출처로 원인 5개 확인 후 **0.030**
- 설정 요약 칩 자리 확보 · 파일 전 목차 상자 숨김 · 감지 결과 상자 파일 전부터 빈 안내로 자리 · 드롭존 높이 즉시 전환 · 감지 목록 높이 고정 · 빈 미리보기 줄 자리

#### 4) 측정 (Phase 32 → Phase 33)
| 지표 | Phase 32 | Phase 33 |
|---|---|---|
| 보이는 조작 요소 — 파일 넣은 뒤 (데스크톱 · 모바일) | 120 · 120 | **24 · 24** |
| Tab 횟수 → 'EPUB 변환 시작' | 400+ | **33** |
| 문서 높이 데스크톱 · 모바일 | 2,569 · 2,901px | **1,259 · 2,072px** |
| '챕터 감지 결과' 위치 y (데스크톱 · 모바일) | 989 · 1,061px (첫 화면 밖) | **644 · 641px** (첫 화면 안) |
| INP 근사 CPU 1배 / 4배 (5회 중앙값) | 32 / 96ms | 32 / 96ms |
| CLS 흐름 (5회 최대, CPU 4배) | 0.001 | 0.007 (기준 0.1 안) |
| axe · Lighthouse 접근성 · 데스크톱 CLS | 0 · 100 · 0 | 0 · 100 · 0 |
| Lighthouse 모바일 성능 (3회) | 96 · 96 · 96 | 96 · 96 · 96 |
| 회귀 테스트 | 526 | **540** (Phase 33 14개 — Phase 32 코드에서는 14개 모두 실패 확인) |

- Tab 횟수 감소는 목차 행이 접힌 패널 안으로 들어가 Tab 순서에서 빠진 몫. 펼치면 이전과 같음
- 사용성 시험(접힌 기능을 찾을 수 있는지)은 하지 않음 — 감지 실패 시 자동 펼침만 테스트로 보장


### Phase 70 — 장르에서 판매용 태그 빼기

- 직접 만든 EPUB 2,994권의 장르에 리디의 판매용 태그가 섞여 있었음: `리다무` 113권 · `대여` · `전권대여` · `2020년대_출간` · `2만원초과` 등
- `isSaleTag`(epub-audit.js): 찾은 정보(`parseGenres`)와 기억해 둔 기록(`cleanBookMemo`)에서 뺌. `작가`는 소재 태그라 그대로
- 이미 들어 있는 EPUB: 정보가 다 있어도 태그가 있으면 저장 대상으로 올리고(`clean`), 저장할 때 그 태그만 지움. '변환 시작'(맞춤법)에서도 지움
- `912` · `_172` · `1_394` · `.원` · `287000`처럼 생긴 작가 이름은 실제 필명(사이트에서 확인) — 모양만 보고 걸러 내지 않음
- 회귀 테스트 862 → **865**

### Phase 69 — 장르 칸의 배포자 표시

- 받은 EPUB 6,714권의 `dc:subject`를 모아 보니 `@thing` 1,192권 · `ꕥ` · `🐬` · `@JL` · `made` · `공금ⓗ` 등. 앱은 빈 칸만 채우므로 이런 책에는 찾은 장르가 들어가지 않았음
- `isGenreMark`(epub-audit.js): `@`로 시작 · 공금/개인소장/공유금지 · 기호·숫자·자음을 빼면 남는 글자가 없거나 영문 한 자 · `thing`/`made`/`미완` 등 정해 둔 표시. 모르는 낱말(`FATI` 등)은 장르로 남김
- 찾은 장르가 있을 때만 표시를 지우고 바꿈. 표시와 진짜 장르가 함께 있는 책은 그대로(조사한 책에는 없었음)
- 브라우저에 기억해 둔 기록(Phase 62)에도 표시가 남아 있어 읽을 때 걷어 냄 — EPUB에서 온 장르가 표시뿐이면 그 기록은 버리고 다시 찾음
- 회귀 테스트 859 → **862**

### Phase 68 — EPUB 2,974권 전수 조사로 찾은 맞춤법 규칙

- 이미 맞춤법을 고친 EPUB 2,974권(67.6억 자)의 낱말을 모두 세어 남아 있던 표기를 찾음 (`spell.js` `_SPELL_P68`)
  - 예 — `장학금을 받으로 가야`→`받으러` · `콧방귀를 꼈다`→`뀌었다` · `숨을 들이킨`→`들이켠` · `발을 딛은`→`디딘` · `그럴 수 밖에.`→`수밖에` · `한참 진행되고`→`한창` · `친구에요`→`친구예요` · `백 년을 이르다`→`백 년은` · `매커니즘`→`메커니즘`
- 규칙을 2,974권 전체에 두 번 적용하며 규칙마다 바뀐 낱말과 앞뒤 말을 확인하고 오탐을 뺌 — `언재`(자) · `벨브로크`·`올르프`(이름) · `신속이`·`은밀이`(능력치+조사) · `꾹 눌러 붙잡았다` · `저택 안밖에 없었다` · `반드시요` · `햇님이`(별명)
- 넣지 않음 — `어디에요·여기에요`(‘어디에’+‘요’일 수 있음) · `한참 싸우던`(오래/한창 둘 다 가능) · `뻐금`(표준어) · `스팩`(기업인수목적회사) · `당연이`(이름) · 대사 속 인터넷 말투

| 측정 | 이전 | Phase 68 |
|---|---|---|
| 맞춤법 규칙 수 | 1,153 | 1,471 |
| EPUB 2,974권에서 새 규칙이 고치는 곳 | — | 75,045 |
| 회귀 테스트 | 857 | **859** |

- 75,045곳을 하나씩 모두 읽은 것은 아님. 낱말만 보는 규칙은 바뀐 낱말 꼴의 많은 것부터, 문맥을 보는 규칙은 무작위로 뽑은 문장으로 확인했음. 드문 오탐이 남아 있을 수 있음

### Phase 67 — 배포 직후 버전이 섞여 굳는 문제 · '19 제목'

- 증상: 확장을 설치했는데도 19금 책을 못 찾음. 크롬의 앱 캐시에 새 `convert.js`와 **이전 `cover-search.js`**가 함께 저장돼 있었음(같은 시각 13:21:34에 받음). 캐시 이름은 새 버전이라 새로고침해도 그대로
- 원인: Cloudflare Pages 배포가 퍼지는 몇 초 사이에 Service Worker가 설치됨. Phase 15는 '모두 받았는지'만 보고 내용은 확인하지 않았음
- 수정: `sw.js`에 js·css 내용 해시(`CODE_HASH`, `npm run stamp`가 기록)를 두고 받은 파일로 다시 계산 → 다르면 5·10·20초 뒤 다시 받고, 끝내 다르면 설치하지 않고 이전 버전 유지. `index.html`은 호스팅이 내용을 덧붙일 수 있어 비교하지 않음
- `19_제목` · `19 제목`처럼 괄호 없이 붙은 성인 표시를 검색어에서 뺌(`19금 …` · `19 세기 …`는 본제목)
- 실제 사이트 확인(설치된 확장, 로그인한 크롬): 노벨피아 19금 2권 검색됨, 조아라는 뒤쪽 탭에서 읽힘(1.7~3.2초)
- 회귀 테스트 854 → **857**

### Phase 66 — 조아라 · 노벨피아 19금 (크롬 확장)

- 노벨피아 19금은 로그인·성인인증한 계정의 검색에만 나오고, 조아라 검색 결과는 브라우저에서 그려져 CORS 프록시로는 둘 다 얻을 수 없음 → `extension/`(Manifest V3). Cloudflare Worker는 바꾸지 않음
- 노벨피아: 이 브라우저의 로그인 상태로 검색 목록 요청(502·504가 가끔 나와 3초 뒤 한 번 더). 조아라: 뒤쪽 탭에 검색 화면을 열어 DOM을 읽음(0건일 때의 추천 작품은 제외). 조아라 내부 API는 웹사이트용 키가 필요해 쓰지 않음
- 다른 다섯 사이트에서 못 찾은 책만 묻고, 사이트마다 한 번에 하나씩 1.5초 이상 간격. 설치 전에 '못 찾음'으로 기록된 책은 확장으로만 다시 찾음. 조아라 패러디는 원작과 제목이 같은 일이 많아 작가를 알 때만 자동
- 앱의 노벨피아 검색을 사이트 화면이 쓰는 목록 주소로 교체 — 작가·태그·소개가 한 번에 옴(작품 페이지를 따로 읽지 않음), 실패하면 이전 주소. 이전 주소는 측정 중 한 번 24초가 걸려 앱 대기 시간(9초)을 넘긴 일이 있음(평소 1~2초)
- 검증: Chromium에 확장을 설치하고 모의 사이트로 로그인 전후(SameSite Lax·Strict 쿠키)·502 재시도·0건·패러디·탭 닫힘·잇따른 장애 확인, 권당 약 3.5초. 실제 사이트는 Phase 67에서 확인
- 회귀 테스트 846 → **854**

### Phase 65 — EPUB 일괄 수정을 여러 Worker로

- EPUB 약 3,000권 수정에 2시간 2분 걸림(사용자 보고). 계산이 모두 화면 스레드에서 한 권씩 돌고, 압축 진행률마다 긴 목록을 다시 그렸음 (목록 12줄 355ms → 3,000줄 719ms/권)
- `epub-batch.js` (새 파일) — 읽기·맞춤법·책 정보·압축·저장 전 검사를 Worker 최대 4개(코어 수 − 1)가 나눠 처리. 동시에 다루는 원본은 합 300MB까지, 더 큰 파일은 혼자
- 원본 저장은 그대로 화면에서 한 권씩: 변경 확인 → 백업 → 쓰기 → 크기 확인. Worker를 못 만들거나 도중에 죽으면 그 파일부터 화면에서 처리
- 목록 줄은 시작·끝에만 갱신, 파일마다 `setTimeout`으로 기다리던 것 제거 (뒤로 간 탭에서 늘어날 수 있는 대기)
- Worker에는 DOMParser가 없어 간이 XML 검사를 씀 → 쓸 수 없는 글자·참조, 본문 `]]>`, 주석 안 `--`도 잡게 보강. 네임스페이스 오류는 못 잡음 — 새로 쓴 패키지 문서는 화면에서 DOMParser로 한 번 더
- 사전 검수가 이미 변환한 줄의 결과 문구를 덮어쓰던 문제 수정 (변환 중에는 멈추고 끝나면 이어서)

| 측정 | 이전 | 이후 |
|------|------|------|
| 합성 EPUB(63문서·1.3MB급), 목록 3,000줄, Chromium 2코어 12권 (2회) | 635 · 677ms/권 | Worker 2개 325 · 376ms/권 |
| 실제 책 120권 계산만 (Node, 사용자 PC의 4코어 VM) | Worker 1개 283ms/권 | 2개 163 · 3개 124 · 4개 110ms/권 |

- 실제 책 120권: 오류 0 · 저장 전 검사에 막힘 0. 실제 Chrome에서 3,000권 전체를 돌린 시간은 측정 안 함
- 브라우저에서 이전 코드와 대조 (폴더·파일 × Worker 3개·Worker 불가·도중 종료): 결과 내용·백업·상태 문구·실패 목록 같음
- 회귀 테스트 836 → **846**

### Phase 64 — 큰 EPUB을 열 때 화면 멈춤

- 원인: 자동 검수의 맞춤법 집계가 전체 문서를 한 번에 처리 (프로파일: 가장 긴 작업 758ms 중 684ms) → `_audSpellScanner`로 분리해 12ms마다 화면에 양보. 집계 결과는 이전과 같음
- 원문 추출은 '목차 확인'·'원본 텍스트' 탭에서 처음 쓸 때 한 번만 (이전: 열 때마다 전체 추출). 다른 EPUB을 열거나 초기화하면 이전 책의 원문을 버림
- '원본 텍스트' 탭은 보이는 줄만 그림 (변환 탭과 같은 `createVirtualScroll`). '목차 확인' 때 보이지 않는 원문까지 그리던 것도 제거
- 추출이 끝나기 전에 '목차 확인'을 누르면 'EPUB 파일을 먼저 불러와주세요'가 나오던 문제 수정 → 추출을 기다린 뒤 감지

| 1,000챕터·10만 줄 합성 EPUB (리눅스 Chromium, 5회 중앙값 · 범위) | 이전 | 이후 |
|------|------|------|
| 여는 동안 가장 긴 작업 — CPU 1배 | 900ms (849~1,373) | 90ms (76~101) |
| 여는 동안 가장 긴 작업 — CPU 4배 | 4,253ms (4,099~4,850) | 400ms (386~435) |
| 검수 완료까지 — CPU 1배 | 3,031ms (2,893~3,754) | 2,609ms (2,520~3,000) |
| '원본 텍스트' 탭 열기 — CPU 1배 | 2,232ms (2,123~2,800) | 48ms (39~50) |
| '목차 확인' 처음 — CPU 1배 | 224ms (216~328) | **581ms (562~588) — 느려짐** (추출이 이때로 옮겨짐) |
| '목차 확인' 다시 — CPU 1배 | 212ms (203~245) | 166ms (158~213) |

- 이전 = Phase 63 코드. 검수 결과·감지된 목차·챕터 시작 줄이 이전과 같음을 대조. CPU 4배에서는 아직 50ms를 넘는 작업이 남음
- 회귀 테스트 830 → **836**

### Phase 63 — EPUB 저장 시 바뀌지 않은 파일은 다시 압축하지 않음

- EPUB 편집·맞춤법 고치기·책 정보 저장은 한 파일만 바뀌어도 모든 파일을 풀었다가 다시 압축했음 → 바뀌지 않은 파일은 압축된 그대로 옮김 (`epub-audit.js` `_audCopyZip`). `edit.js` `_cloneEpubZip`도 같은 함수를 쓰도록 복제 코드를 한 곳으로 합침
- 무압축으로 든 이미지는 무압축 유지. 설정의 압축 수준은 새로 쓰거나 바뀐 파일에만 적용됨

| 1,000챕터 + 1MB 이미지 20장, 24.1MB (Node 22, 5회 중앙값 · 범위) | 이전 | 이후 |
|------|------|------|
| 편집 탭 복제 → OPF만 바꿔 저장 | 1,045ms (1,022~1,115) | 24ms (15~29) |
| 검수·책 정보 복제 → OPF만 바꿔 저장 | 1,031ms (1,023~1,040) | 14ms (13~15) |

- 복제·압축 구간만 잰 값 — 파일 읽기·검사·디스크 쓰기는 제외, 브라우저에서는 측정 안 함. 맞춤법처럼 많은 챕터가 바뀌면 그만큼 다시 압축하므로 차이가 줄어듦
- 결과 EPUB의 파일 1,022개를 원본과 대조 — 바꾼 OPF 외 내용 차이 0
- 회귀 테스트 827 → **830**

### Phase 62 — 찾은 책 정보 저장해 두기

- 폴더를 열 때마다 모든 책을 사이트에 다시 물었고, 저장 전에 탭을 닫으면 찾은 정보가 사라졌음 → IndexedDB `novelepub_books`에 '제목|작가'별로 저장. 응답하지 않은 사이트가 있어 못 찾은 것, 작품 페이지를 못 읽은 것은 저장하지 않음
- EPUB에 이미 있는 값도 '경로·크기·수정 시각'으로 기억해 바뀌지 않은 파일은 열지 않음
- 고르기 창은 비슷한 제목만(포함하거나 두 글자 조각이 절반 넘게 겹침) 먼저 표시
- 회귀 테스트 821 → **827**

### Phase 61 — 직접 고르기에는 언제나 구글

- 구글 단추가 작가를 모르는 책의 줄에만 있어, 작가가 적힌 책과 고르기 창에서는 애매한 후보만 보였음 → 못 찾은 모든 책의 줄과 고르기 창에 표시
- 고르기 창 아래에 '작가만 넣기' · '건너뛰기' (이전: 맞는 후보가 없으면 창을 닫고 다시 시작해야 했음)
- 회귀 테스트 818 → **821**

### Phase 60 — 못 찾은 책은 작가라도

- 노벨피아 19세 작품처럼 다섯 사이트에서 못 찾는 책 → 파일명의 작가를 자동으로, 없으면 구글 검색 단추와 작가 칸(EPUB 목록)
- 구글 결과 자동 수집은 하지 않음: Custom Search JSON API는 신규 사용 불가이고 2027-01-01 종료
- 회귀 테스트 814 → **818**

### Phase 59 — 책 정보 '직접 고를 것만 보기'

- 책이 수천 권이면 직접 고를 책이 목록에 흩어져 찾기 어려웠음 → 못 찾았거나 애매한 책만 남기는 단추(TXT·EPUB 목록 각각)
- 노벨피아 19세 작품: 비로그인 검색 응답의 `novel_age`가 0·15뿐. 공개 Worker에 계정 로그인을 넣으면 주소를 아는 누구나 그 계정으로 검색할 수 있어 넣지 않음
- 회귀 테스트 812 → **814**

### Phase 58 — EPUB 책 정보 한꺼번에 찾기

- EPUB 폴더를 열면 책 정보 단추가 없었음(TXT 목록에만 있었음) → EPUB 목록에도 찾기·직접 고르기·저장
- `readOpfBook`/`writeOpfBook`: OPF의 dc:creator·subject·description 가운데 비어 있는 것만 채움. 소설 EPUB 2,977권의 OPF에 메모리에서 적용 — 이미 있던 값과 다른 부분이 바뀐 것 0, XML 오류 0 (장르가 있던 것 2권, 작가가 비었거나 '작자 미상'류인 것 1,687권)
- 저장은 기존 폴더 덮어쓰기 경로(구조 검사 → 백업 → 쓰기) 그대로. 책 정보만 저장할 때는 맞춤법을 고치지 않음
- 모든 사이트가 잇따라 4번 응답하지 않을 때만 멈춤(일부 사이트만 응답하지 않은 것은 세지 않음) · 직접 고르기는 마지막으로 본 파일 다음부터
- 회귀 테스트 804 → **812**

### Phase 57 — 일괄 변환 책 정보 · 검색어 정리

- 일괄 변환은 표지 없는 파일의 표지를 고를 때만 책 정보가 들어갔고, 표지가 있는 파일은 방법이 없었음 → '책 정보 N개 찾기'(두 파일씩, 멈추기 가능)와 '직접 고르기' 추가. 목록에 출처·장르·소개 한 줄
- 모든 사이트가 잇따라 4번 응답하지 않으면 그만둠. 응답하지 않은 파일은 '없음'으로 단정하지 않고 다시 찾기 대상으로 둠
- 검색어 정리(`cleanBatchTitle`): 범위와 완결만 빼던 것을 `325화` · `3권` · `225 완` · `-168` · 뒤 꼬리표까지. 실제 파일명 2,977개에 적용해 범위 표기가 평범하지 않은 704개의 결과를 읽고 맞춤
- 단일 변환의 책 정보·표지 검색도 같은 규칙. `[공금]` · `[무협소설]` · `[19]`는 작가로 보지 않음
- 리디 웹툰(그림 작가)은 책 정보에서 빼고, 판매용 태그(`평점4점이상` · `10%할인`)와 출판사 이름은 장르에서 뺌. 제목 비교에서 `[독점]` · `[단행본]` 같은 판매 표시는 무시
- 회귀 테스트 795 → **804**

### Phase 56 — TXT→EPUB 맞춤법 기본 켜짐

- 이전: 단일 변환은 설정 탭에서 켜야만 맞춤법을 고쳤고(기본 꺼짐), 켜도 결과에 표시되지 않아 일괄 변환에만 있는 기능처럼 보였음
- 기본 켜짐 · 변환 화면에 스위치(설정 탭과 같은 값) · 결과 카드에 고친 수, 변환 정보에 많이 고친 표기 5개
- 예전 저장값의 '꺼짐'은 직접 끈 것인지 기본값인지 구분할 수 없어 한 번 켜짐으로 바꿈. 이후에 끈 선택은 기억
- 회귀 테스트 791 → **795**

### Phase 55-2 — 책 정보 검색에 카카오페이지 · 네이버시리즈 추가

| 사이트 | 검색 결과 | 고른 뒤 작품 정보 |
|---|---|---|
| 카카오페이지 | 작가 · 장르 · 표지 | `bff-page.kakao.com/…/content/about` JSON — 전체 소개 · 키워드 |
| 네이버시리즈 | 작가 · 표지 · 잘린 소개 | `novel/detail.series` 페이지 — 전체 소개 · 장르 |

- 카카오페이지 웹툰은 작가가 달라 표지로만 쓰고 책 정보에는 넣지 않음
- Worker는 v9 그대로 (두 사이트 모두 이미 허용)
- PR 미리보기에서 배포된 Worker v9로 '나 혼자만 레벨업' 실제 검색: 다섯 사이트 모두 작가·장르·전체 소개 확인 (문피아 포함)
- 회귀 테스트 787 → **791**

### Phase 55 — 책 정보 검색 (문피아 · 노벨피아 · 리디)

| 사이트 | 읽는 곳 | 얻는 것 |
|---|---|---|
| 문피아 | `GET www.munpia.com/api/v1/main/search` JSON | 작가 · 장르 · 태그 · 소개 · 표지 (Worker v9 필요) |
| 노벨피아 | `POST /proc/novelsearch/` JSON + 작품 페이지 | 작가 · 표지 / 고른 뒤 소개 · 태그 |
| 리디 | `GET ridibooks.com/apps/search/search` JSON | 작가 · 장르 · 태그 · 소개 · 표지 |

- **리디 표지 검색 복구**: 검색 페이지에서 `__NEXT_DATA__`가 없어져(2027-01-02 확인) 결과가 0건이 되던 어댑터를 검색 JSON으로 교체. 주간 점검은 러너가 403이라 이 변화를 알리지 못했음
- **표지 검색에 문피아 추가**, 결과 카드에 작가 · 장르 · 출처 표시
- 응답 형식은 실제 사이트에서 확인하고, 동작은 같은 모양의 가짜 응답으로 크롬에서 확인(단일 · 일괄 변환, 1280px · 390px). PR 미리보기 사이트에서 배포된 Worker를 거쳐 노벨피아(작품 페이지 포함)·리디 실제 검색 확인. 문피아는 Worker v9 배포 전이라 403
- 회귀 테스트 770 → **787**

### Phase 54 — 소설 2,977권 전체 적용 · 사전의 틀린 표기

- Phase 52·53 규칙을 소설 EPUB 2,977권에 적용해 바뀐 4,256곳을 모두 읽음. 잘못 바뀌거나 단정할 수 없는 103곳을 예외로 돌림
  - 같은 자리에 다른 말이 잘못 적힌 것: `세입도 들어날`(늘어날) · `문을 열고 들어나면`(들어가면) · `고개를 들어날 보고`(들어 날)
  - 뜻이 다른 것: `꽃받침대를 드러냈다` · `길게 병력을 늘여` · `나쁜 꿈을 쫓는 주문` · `핏발 선 눈으로 쫓아왔다` · `미소를 배어 물다`
- 표준국어대사전이 '틀린 말 → 바른 말'로 밝힌 표제어의 빈도를 같은 소설에서 세고, 표기가 확실히 틀린 것만 규칙으로 추가
  - 넣지 않은 것: 이름과 겹침(까망이·하북·십월·귀절), 낱말을 바꾸는 것(테이블→탁자), 뒤 조사까지 바뀌는 것(컨셉이→콘셉트가)

| 측정 | Phase 53 | Phase 54 |
|---|---|---|
| 맞춤법 규칙 수 | 1,041 | 1,153 |
| 회귀 테스트 | 768 | **770** |
| 2,977권에서 고친 곳 (Phase 52·53 규칙) | 4,256 | 4,153 |
| 2,977권에서 고친 곳 (Phase 54 낱말) | — | 39,427 |

- Phase 54 낱말은 걸린 어절을 종류별로 모두 확인함 (39,427곳의 문장을 하나씩 읽은 것은 아님)
- 사전 자료는 저장소에 넣지 않음

### Phase 53 — 국립국어원 사전으로 찾은 맞춤법 예외

- 표준국어대사전·한국어기초사전(국립국어원, CC BY-SA 2.0 KR · 2026년 6월 내려받은 판)의 용례와 표제어에 모든 규칙을 돌려, 바뀌는 것을 모두 읽고 예외를 정함
- 사전 예외표 `_SPELL_KEEP` (`spell.js`) — 예 `현수막이 뒤쳐지다` · `상투를 쫒다` · `밑둥치` · `의안을 채결하다` · `생선을 간간히 조리다` · `재정신청` · `페하 7`
- 규칙에서 뺌 — `산듯하다` · `억죄다` · `열약하다` · `아우러지다` (모두 표제어)
- 추가 — 눈이 따라가는 것은 `눈으로 좇다`, `뜻·의견·관례를 좇다`
- 사전 자료 자체는 저장소에 넣지 않음 (용례 가운데 출판물 인용은 자유 이용이 아님)

| 측정 | Phase 52 | Phase 53 |
|---|---|---|
| 맞춤법 규칙 수 | 1,046 | 1,041 |
| 사전 용례 914,321개 중 바뀐 용례 | 379 | 313 |
| 회귀 테스트 | 766 | **768** |

- 남은 313개는 대부분 사전 용례의 오타(`거에요` · `떄`)나 인용문의 옛 표기라 그대로 고침
- `쥐어 주다`는 두 사전 용례 29곳에도 나오지만, `쥐이다` 항목의 용례가 `쪽지를 쥐여 주었다`라서 고치는 것을 유지

---

### Phase 52 — 목적어 명사로 갈리는 맞춤법 짝

- 동사만 보면 둘 다 맞지만 '무엇을' 하느냐로 표기가 정해지는 짝을, 앞에 오는 명사 목록으로 가름 (`spell.js` `_SPELL_P52`)
  - 예 — `모습을 들어내다`→`드러내다` · `꼬리를 빚다`→`빗다` · `약을 다리다`→`달이다` · `임무를 띄다`→`띠다` · `분노를 삭히다`→`삭이다` · `허리를 피다`→`펴다` · `등에 엎다`→`업다` · `라면을 끌이다`→`끓이다`
- 목록에 없는 명사는 고치지 않음. 흙·반죽으로 `꼬리를 빚는` 문장, `아이를 엎어 놓다` · `고기를 쓸어 담다` · 비유로 쓴 `사슴을 좇다`는 그대로

| 측정 | Phase 51 | Phase 52 |
|---|---|---|
| 맞춤법 규칙 수 | 1,016 | 1,046 |
| 회귀 테스트 | 764 | **766** |

- 소설 한 권(2,553만 자)에만 적용해 바뀐 곳을 모두 읽음. 소설 전체 확인은 Phase 54에서 함

---

### Phase 51 — 소설 2,953권 전수 조사로 찾은 맞춤법 규칙

- 표본이 아니라 소설 2,953권(64억 자)의 어절을 모두 세어, 사전에 없으면서 흔한 말과 자모 하나만 다른 표기를 찾음 (`spell.js` `_SPELL_P51`)
  - 예 — `굽이지 않는`→`굽히지` · `모양이였다`→`이었다` · `먹을려고`→`먹으려고` · `황급이`→`황급히` · `만난지 3년`→`만난 지 3년` · `미소를 띠우며`→`띠며` · `맴버`→`멤버` · `낚시줄`→`낚싯줄`
- 규칙을 만든 뒤 2,953권 전체에 네 번 적용하며 바뀌는 곳을 낱말 꼴과 앞뒤 말로 묶어 확인하고 오탐을 고침
- 넣지 않음 — `감질맛`(감질나다) · `당연이·천천이·단단이`(이름) · `적당이`(적의 무리) · `결과를 받아들었다`(손에 들다) · `재들이`(타고 남은 재) · `길이였다`(길이) · `갈려고`(갈다)

| 측정 | Phase 50 | Phase 51 |
|---|---|---|
| 맞춤법 규칙 수 | 556 | 1,016 |
| 소설 2,953권에서 새 규칙이 고친 곳 | — | 115,470 (2,819권) |
| 문서 689만 자 처리 시간 (Node) | 0.42초 | 0.52초 |
| 회귀 테스트 | 762 | **764** |

- 115,470곳을 문장마다 하나씩 읽은 것은 아님. 어느 낱말에서나 똑같이 틀린 표기는 앞뒤에 붙은 글자별로, 문맥을 보는 규칙은 앞뒤 말과 함께 묶어서 확인했고, 많은 규칙은 목록의 뒷부분을 다 보지 못함. 드문 오탐이 남아 있을 수 있음

---

### Phase 50 — 문장 단서로 가르는 맞춤법 규칙

- 둘 다 맞는 낱말이라 앞뒤 한두 단어로는 못 가르던 짝을, 그 낱말이 든 문장 전체에서 단서를 찾아 고침 (`spell.js` `_SPELL_CTX` · `_ctxRep` · `_sentenceAt`)
  - 한쪽이 확실할 때만 고치고, 단서가 없거나 엇갈리면 그대로 둠. 다른 문장의 단서는 보지 않음
  - 예 — `감기가 다 낳았다`→`나았다` · `마트에 들려`→`들러` · `가방을 매다`→`메다` · `일을 벌리다`→`벌이다` · `땀이 베다`→`배다` · `쥐어 주다`→`쥐여 주다` · `지긋이 바라보다`→`지그시`
- 규칙은 소설 3,300권에서 뽑은 문장으로 만들고, 나머지 2,379권에 돌려 표본을 읽으며 오탐을 고침
- 넣지 않음 — `잊다/잃다` · `비추다/비치다` · `곤욕스럽다` · 단서 없는 `더 낳다`(아이를 더 낳다) · `등을 바치다`(금·은 등을)

| 측정 | Phase 49 | Phase 50 |
|---|---|---|
| 맞춤법 규칙 수 | 475 | 556 |
| 규칙을 만들 때 보지 않은 소설 1,389권(28억 자)에서 더 고친 곳 | — | 15,892 |
| 본문 5,465만 자 처리 시간 (소설 30권, Node) | 4.2초 | 5.3초 |
| 회귀 테스트 | 758 | **762** |

- 15,892곳은 전부 읽은 것이 아니라 규칙별 표본만 확인. 표본에서 나온 오탐(`둘은 더 낳을 거래` · `김철수가 업는`)은 그 뒤 고쳤고, 고친 뒤 1,389권을 다시 돌리지는 않음

---

### Phase 49 — 소설 115권에 남아 있던 맞춤법 표기 추가

- 이전 규칙으로 이미 고친 소설 115권(본문 약 1억 9천만 자)에서 남은 표기를 찾아 추가 (`spell.js`)
  - 그대로 바꾸는 표기 — `뒤쳐지다`·`바스라지다`·`길다란`·`산산히`·사이시옷(`날개짓`·`머리속`·`낚시대`) 등
  - 앞뒤 말이 확실할 때만 — `미소를 띄다`→`띠다` · `눈에 띠다`→`띄다` · `할만큼` · `떠난지 오래` · `할수 있다` · `들이키더니`
  - 외래어 8개 — `패널티`·`헐리우드`·`제스쳐`·`라이센스`·`캡쳐`·`헤프닝`·`쇼파`·`비지니스`. `컨셉`·`타겟`은 널리 쓰여 넣지 않음
- 검증: 규칙마다 바뀌는 문장을 뽑아 확인 (많이 나오는 규칙은 일부만)

| 측정 | Phase 47 | Phase 49 |
|---|---|---|
| 맞춤법 규칙 수 | 361 | 475 |
| 소설 115권에서 더 고친 곳 | — | 3,620 |
| 확인한 문장 중 오탐 | — | 0 |
| 115권 전체 처리 시간 (Node 22) | 10.7초 | 14.3초 |

---

### Phase 48 — 맞춤법을 spell.js로 분리

- `parser.js`의 맞춤법 사전·엔진·대사 판정 약 275줄을 `spell.js`로 옮김 — 코드 내용은 그대로, 동작 변화 없음
- `index.html`(parser.js 앞에서 로드) · `sw.js` 프리캐시 · 테스트 파일 목록 갱신. 줄바꿈·기호 정리(`applyTextCleanup`)는 `parser.js`에 그대로

---

### Phase 47 — 소설 6권에서 놓쳤던 맞춤법 표기 추가

- 소설 6권(본문 약 2,150만 자)에 돌려 새로 바뀐 곳을 모두 확인하며 규칙 추가 (`parser.js`)
  - 그대로 바꾸는 표기 — `멀찍히`·`수북히`·`높히다`·`덮히다`·`단언컨데`·`인삿말`·`싯가`·`뒷태`·`승락`·`흉칙` 등
  - 앞뒤 말이 확실할 때만 — `~던 말던` · `되었던 간에` · `뿌리채 뽑다` · (숨·술을) `들이키다` · (목·화살이) `날라가다` · `일부로 저러다` · `~기를 바랬다` · (목적어) `~함으로서` · (분위기를) `돋구다`
  - 건드리지 않음 — `예산의 일부로` · `짐을 날라 오다` · `빛이 바랬다` · `이인임으로서` · `도수를 돋구다` · `뿌리채소`

| 측정 | Phase 46 | Phase 47 |
|---|---|---|
| 맞춤법 규칙 수 | 308 | 361 |
| 소설 6권에서 고친 곳 | 1,420 | 1,730 |
| 새로 고친 곳에서 확인된 오탐 | — | 0 |
| 회귀 테스트 | 753 | **755** |

---

### Phase 46 — 실제 소설로 확인한 맞춤법 오탐 수정

- 소설 3권(본문 약 1,160만 자)의 고치기 전·후 EPUB을 비교해 찾은 오탐 16곳의 규칙을 수정 (`parser.js`)
  - `~만이`(작가만이) · `머무릅니다` · `길이였다`(길이+였다) · `없으시대` · 단위·지명 `헤메`·`알헤메시`는 고치지 않음 · `수근수근`은 `수군수군`으로 함께 고침
- 놓치던 표기 추가 — `깊숙히`·`나지막히`·`간간히`·`걸맞는`·`알맞는`·`어쨋`·`치루다`·`건들이다`·`모자르다`·`갈갈이 찢다`·`겉잡을 수 없다` 등
- 이미 잘못 고친 EPUB은 다시 돌려도 되돌아오지 않음 — 고치기 전 원본(`_backup`)에서 다시 변환해야 함

| 측정 | Phase 45 | Phase 46 |
|---|---|---|
| 맞춤법 규칙 수 | 288 | 308 |
| 소설 3권에서 고친 곳 | 1,351 | 1,503 |
| 그중 확인된 오탐 16곳 | 16 | 0 |
| 회귀 테스트 | 751 | **753** |

---

### Phase 45 — 맞춤법 규칙 확장 · 폴더째 덮어쓰기 · 백업 · 저장 전 검사 · 목차 구조 보존

- 맞춤법 (`parser.js`) — `SPELL_RULES` 25 → 288개, 규칙마다 `basis`(한글 맞춤법·표준어 규정 조항, 외래어 표기법, 표준국어대사전) · 첫 글자 표(`_spellCandidates`)로 줄에 있는 글자의 규칙만 실행 · 문맥이 필요한 5가지는 `SPELL_REVIEW`로 확인만
  - 규칙 후보를 측정으로 거름: 한국어 맞춤법 사전(hunspell `dictionary-ko`) 낱말 9만 9,701개 + 영화평 20만 줄(NSMC). 이때 걸러 낸 오탐 — `우뢰매` · `꼴깍은` · `어의(御醫) 없이` · `등쳐먹다` · `송희안`(이름) · `금새`(물건값)
  - 참고로 받은 국립국어원 「2025년 분야별 용어 정비」는 전문 용어 목록 정비 보고서라 맞춤법 규칙의 근거로 쓰지 않음(적용 규범이 한글 맞춤법·외래어 표기법인 점, `출생율→출생률` 사례만 참고)
- `epub-folder.js` (새 파일) — `overwriteFolderEpub`(확인 → 검사 → 백업 → 쓰기 → 크기 확인) · `checkEpubResult`/`compareEpubStructure`(원본보다 늘어난 문제만) · `keepOriginalBackup`(IndexedDB 최근 5개)
- 목차 (`edit.js`) — `parseNavTree`·`parseNcxTree` → `mergeTocTree` → `replaceNavToc`·`replaceNcxToc`: nav는 목차 `<ol>`, NCX는 `<navMap>`만 교체. nav가 다른 폴더에 있을 때 링크가 깨지던 문제도 상대 경로로 해결

| 측정 | 이전 | Phase 45 |
|---|---|---|
| 맞춤법 규칙 수 | 25 | 288 |
| 영화평 20만 줄에서 고친 곳 | 1,413 | 4,925 |
| 그중 무작위 200곳 직접 확인 | — | 199곳 맞음 (틀린 1곳: 작품명 '비틀쥬스') |
| 헌법·법안 6만 5,555자에서 고친 곳 | — | 0 |
| 10만 줄 맞춤법 수정 (Node 22, `npm test`) | 273~302ms (Phase 41·43 기록) | 395~420ms |
| 회귀 테스트 | 723 | **751** |

- 영화평은 소설이 아니므로 실제 소설에서의 정확도는 다를 수 있음

---

### Phase 44 — 고친 EPUB을 원래 파일명으로 저장 · 덮어쓰기

- `epubSaveName` — 꼬리표(`_맞춤법`·`_편집`·`_목차수정`·`_삽화추가`·`_CSS추가`) 제거 · `saveEpubBlob`(convert.js) — `showSaveFilePicker`에 원래 이름, 미지원이면 다운로드
- `_saveEditResult`(edit.js) — 저장한 결과를 다시 불러와 다음 편집의 기준으로. 이름이 같아졌으므로 뒤 저장이 앞 수정을 지우지 않게
- `rebuildSpine`(edit.js) — 목차 재생성이 `<spine>`을 목차에 남긴 화만으로 새로 만들어 표지와 체크를 끈 화가 책에서 빠지던 문제 수정. 목록에 없는 문서와 `<spine>` 속성은 그대로
- 일괄 변환 — 원본을 덮어쓰면 처음 넣은 File을 브라우저가 읽지 못함 → 저장한 내용으로 교체, 앱 밖에서 바뀐 파일은 '다시 넣어 주세요'
- 회귀 테스트 709 → **723**

---

### Phase 43 — 일괄 변환 맞춤법 자동 수정 · 목차 자동 분석 복구

- 맞춤법 — 엔진(Phase 41)은 일괄 변환에도 연결돼 있었지만 설정 탭 토글(기본 꺼짐)을 따라가 TXT에는 적용되지 않았음 → 일괄 변환 탭 토글 `batchSpellFix`(`B.spellFix` · 초기값 `_batchSpellPref()` 기본 켜짐). `batchCleanupOpts`가 설정 탭 옵션에서 맞춤법만 바꿔 `applyTextCleanup`에 넘김
- 목차 — Phase 41에서 전역 간격 분할이 기본 켜짐이 되면서 Phase 35 자동 사전 분석이 건너뛰어졌음 → `_batchStateOf`·`_drainBatchAnalysis`는 **파일별로 지정한** 간격 분할만 건너뜀. `batchModeBadgeText`가 판정으로 실제 변환 방식(`pickBatchChapterMode`)을 미리 표시
- 결과 — 파일별 `맞춤법 N곳 고침`, 완료 카드에 TXT·EPUB 합계

| 측정 | 이전 | Phase 43 |
|---|---|---|
| 회귀 테스트 (`npm test`) | 697 | **709** |
| Chrome 시험: TXT 3개 + 표지 1개, 서술의 `됬다고` 492곳 중 고친 곳 | — | 492 (켬) · 0 (끔) |

---

### Phase 42 — EPUB 검수 (편집 탭 · 일괄 변환)

> 설계 `docs/superpowers/specs/2026-12-22-epub-audit-design.md` · 계획 `docs/superpowers/plans/2026-12-22-epub-audit.md`

- 새 파일 `epub-audit.js` — DOM 비의존 엔진(`readEpubModel` → `auditEpubModel` · `auditEpubZip`) · `fixSpellingXhtml` / `fixEpubSpelling` · 카드 그룹·문구(`epubAuditGroups` · `epubAuditDetail`) · `renderEpubAuditCard`(편집 탭·일괄 공용, DOM API만)
- 재사용: 맞춤법 `fixSpellingLine`·`_resolveSpellSkip`(parser.js) · 빠진 화수·중복 `buildTocReview`(parser.js) · 구조 `validateEpubZip`·`_epubResolve`(epub-gen.js)
- 맞춤법 고치기 — `<body>` 안 태그 사이 글자 조각만 엔진에 넣고 바뀐 조각만 다시 이스케이프 · 대사 따옴표 상태는 문단을 넘어 이어지고 빈 문단에서 초기화 · 검수 숫자와 고친 숫자는 같은 경로로 셈
- 목차 — EPUB3 nav 우선, 없으면 NCX · 화 번호는 `16화`·`Chapter 3`처럼 표지가 있는 숫자만(`1권 16화` → 16, 숫자가 여럿인데 표지가 없으면 판단 안 함)
- EPUB2 — 구조 검사의 EPUB3 전용 문구(package 3.0·nav·dcterms:modified)를 '해당 없음'으로
- 편집 탭 `#epubAuditSec` — 파일을 넣으면 기다리지 않고 검수(`_epubAuditSeq`로 이전 파일 결과 버림) · 고친 EPUB은 Object URL 해제
- 일괄 변환 — `B.epubFiles`·`B.epubAudit`·`B.failedEpubIdx` (TXT 목록의 파일 번호 기준 상태와 분리) · `batchBottomStatus(s, epubCount)` · `batchEpubResultName`
- 브라우저 확인(Chrome, 데모 EPUB 5챕터 + 앱이 만든 EPUB + TXT 1개)에서 찾은 버그: 일괄 변환 TXT 반복이 TXT+EPUB 개수만큼 돌아 EPUB만 넣으면 멈춤 → 수정·테스트 추가
- 최종 검토 반영: 이름 있는 엔티티(`&ldquo;` `&hellip;` 등)를 풀어 대사 따옴표로 인식하고 모르는 엔티티는 원문 그대로 되돌림(이전: `&amp;ldquo;`로 깨지고 대사 속 말투까지 고침) · 권·부 묶음 목차 항목(`1권`·`2권`)은 화 번호 판단에서 제외(이전: 2권 5화 EPUB에서 거짓 항목 4건) · 제목 태그가 없는 문서의 첫 줄은 화 표지가 있을 때만 비교 · EPUB만 넣고 고칠 곳이 없으면 빈 ZIP 버튼 대신 문구

| 측정 (Node 22, `npm test`) | Phase 42 |
|---|---|
| 1,000챕터 EPUB 검수 (맞춤법 3만 곳 집계 포함) | 236~244ms |
| 1,000챕터 맞춤법 고치기 (3만 곳) | 173~177ms |
| 앱이 만든 EPUB(`01_je_n_hwa`) 목차·구조 확인할 항목 | 0 (픽스처 원문의 24화 중복·짧은 서문은 그대로 보고) |
| 회귀 테스트 | 652 → **697** |

---

### Phase 41 — 맞춤법 자동 수정 · 일괄 간격 분할 기본 켜짐

> 설계 `docs/superpowers/specs/2026-12-22-spellfix-batch-interval-default-design.md` · 계획 `docs/superpowers/plans/2026-12-22-spellfix-batch-interval-default.md`

- `SPELL_RULES` (parser.js) — 내장 사전 25개 규칙: typo 22개(서술·대사 모두) · speech 3개(`ㄹ께→ㄹ게` · `어떻해→어떡해` · `내노라→내로라`, 서술에서만)
- `_dialogueScan` / `splitDialogueSpans` — `“” ‘’ 「」 『』 " '`와 채팅·시스템 창 `[]` `【】`를 대사로, 닫는 짝이 없으면 다음 줄까지 이어서(빈 줄에서 초기화), 줄 앞쪽 짝 없는 닫는 따옴표 앞도 대사
- 정규식 lookbehind 미사용 — Safari 16.4 미만에서 parser.js 전체가 구문 오류가 되므로 (README 권장 Safari 15+), 테스트로 막음
- `fixSpellingLine` — 사전 글자가 없는 줄은 정규식 묶음을 건너뜀(`_SPELL_ANY_RX`) · `applyTextCleanup` 마지막 단계(`opts.spellFix` · `opts.spellSkip`) → 변환·일괄·미리보기·편집 공통, 제목은 그대로
- 설정 탭 `optSpellFix` · `optSpellSkip`(고치지 않을 표기) · 전후 비교 `맞춤법 N곳`
- 일괄 변환 `batchSplit.enabled` 초기값 = `_batchSplitPref()`(기본 켜짐, 끄면 기억) · 전체 초기화도 같은 값
- `pickBatchChapterMode` (convert.js) — 전역 간격 분할이라도 `analyzeBatchText` 판정이 '준비'면 감지 목차 그대로 (간격 분할은 화수를 맞추느라 프롤로그·외전을 이웃 화에 합치고 제목을 N화로 바꿈 — 최종 검토에서 발견)
- 제외: `일부로→일부러` — '전체의 일부로 편입' 같은 정상 문장과 구별 불가

| 측정 (Node 22, `npm test`) | 이전 | Phase 41 |
|---|---|---|
| 10만 줄 맞춤법 수정 (8만 5,714곳) | — | 273~276ms |
| 정상 문장 오탐 (시험 18문장) | — | 0 |
| 프롤로그 + 1~30화 + 외전 3화 (일괄 기본값) | 34개 (패턴) | 34개 (감지 목차 우선) |
| 회귀 테스트 | 622 | **652** |

---

### Phase 40 — 간격 분할 v2 (글자 수 기준 · 전체 최적화 · 파일 안 제목 찾기)

> 수치는 main(`c87a878`)과 같은 측정기·같은 입력으로 나란히 측정 (`docs/baseline.md` §18).

- `_intervalFeatures` — 후보 줄 점수: 번호 흐름 가족 · 고르게 반복되는 구분선·머리줄·꼬리줄 · 파일 기준 드문 빈 줄 · 키워드 제목 · 목록 감점 · 정규식 제목(화수와 맞을 때만 크게)
- `_intervalStartsDP` — 누적 글자 수 위에서 '점수 합 − 화 길이 비용(+번호 흐름)' 최대 조합을 DP로, 화 개수는 λ 이분 탐색 + 점수 기준 넣고 빼기. 후보는 화수×8개 안팎으로 덜어 냄
- `computeIntervalSplit` — 제목 줄 수가 정확히 맞으면 이전처럼, 아니면 v2 (`opts.engine==='legacy'`·실패 시 이전 방식)
- 측정기 `tests/measure-interval.js` + 생성기 `vary`(화 길이 0.3~3배·문체 들쭉날쭉, 기존 SPECS 결과는 그대로)

| 경계 정확도 (30개 원고 · 4,910개) | main | v2 |
|---|---|---|
| 제목 그대로 | 98.1% | **100%** |
| 낯선 제목 `◈ N ◈` | 2.7% | **99.8%** |
| 제목 없음 | 4.1% | **87.7%** |
| 회귀 테스트 | 609 | **621** |

- 한계: 빈 줄 없는 압축 원고 + 제목 없음은 5~9% · 계산 2~5배(가장 큰 파일 Chrome 0.38초)

---

### Phase 39 — 일괄 변환 편의 (제목 정리 · 표지 차례로 찾기 · 실패만 다시 · 알림)

> 수치는 Phase 38 코드(`cb98580`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §17).

- `batchMetaFromName`·`cleanBatchTitle` + `B.meta`(목록에서 고친 제목·작가) → `_batchMetaFor` · `batchEpubName`(ZIP 같은 이름)
  - **수정 (이후)**: 변환 제목(EPUB 메타데이터·파일 이름)은 파일명 그대로 — 범위·완결·연재중을 지우면 몇 화까지인지·완결 여부를 알 수 없어서. `cleanBatchTitle`은 표지 검색어(`searchTitle`)에만. `[완결] 제목`은 제목에 그대로 남김
- `findMissingBatchCovers` → `openCoverSearchModal('batch', {query, label})` → `window.setBatchSelectedCover`(새로 정의 — 이전엔 없어서 검색 표지가 변환에 안 쓰였음)
- `startBatch(onlyIdx)` + `B.failedIdx` → `retryFailedBatch` · `_sendBatchNotif`

| 지표 | Phase 38 | Phase 39 |
|---|---|---|
| 제목 표기 잡음 (7개 중) | 6 | **0** |
| 표지 검색 결과가 변환 표지로 | 0 | **적용** |
| 1개 실패 되살리기 | 7개 다시 · 1.1초 | **1개 · 0.28초** |
| 회귀 테스트 | 602 | **609** |

---

### Phase 38 — 일괄 변환 한 화면

> 수치는 Phase 37 코드(`e74f286`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §16).

- 한 줄 드롭존(`dz-slim`) · 표지·공통 설정 `<details id="batchOptions">`(처음 한 번 자동 접기 + 요약 `batchOptionsInfoText`) · 진행 막대는 변환 시작 후 · '확인 필요만'(`data-issue` + `.batch-list-issues`) · 하단 바 `batchBottomStatus`

| 지표 | Phase 37 | Phase 38 |
|---|---|---|
| 첫 화면에 보이는 파일 행 (7개 중) | 0 | **3** |
| 첫 파일 행 위치 · 행 높이 | 932 · 97px | 466 · 79px |
| 탭 문서 높이 | 1,802px | 1,196px |
| 회귀 테스트 | 596 | **602** |

---

### Phase 37 — 확인 패널: 문제 있는 줄 먼저 · 줄을 눌러 패턴 만들기

> 수치는 Phase 36 코드(`121f1f9`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §15).

- `findBatchLineIssues` — 놓친 줄 후보(누락 구간 안 그 번호의 짧은 줄) · 제목 후보(실패·확인 필요일 때, 같은 모양 3번 이상 · 목록·카운트다운·감지된 모양 제외) · 본문일 수 있는 줄(정보만)
- `patternFromLine` = `guessPatternFromExample` → 없으면 `patternFromLineShape`(번호 앞뒤 모양). `batchLinePattern`이 시험 감지 후 좋아질 때만 적용 — 더하기: 본편 화수 증가 · 바꾸기: `batchVerdictImproves`
- 적용은 `confirmBatchPreset` 경로(직접 입력 칸에 넣고 typed=1) — 패턴 저장·간격 분할 해제·패널·배지 갱신이 체크 상자 적용과 같음
- 같이 고침: 확인 패널 감지 목록 스크롤 영역 키보드 접근(axe 1 → 0)

| 지표 | Phase 36 | Phase 37 |
|---|---|---|
| `◈ N ◈` 형식 (자동 감지 실패) | 정규식 직접 입력 | 2번 눌러 30/30화 |
| 한 화만 `47편` (59/60화) | 정규식 직접 입력 | 2번 눌러 60/60화 |
| 실전형 5종 잡음 (후보 강제) | — | 0 |
| 회귀 테스트 | 588 | **596** |

---

### Phase 36 — 일괄 변환 원인 표시 (배지 아래 한 줄)

> 수치는 Phase 35 코드(`3143464`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §14).

- `collectBatchNotes`(누락 구간 가운데·앞·뒤 · 번호 중복) → `formatBatchNotes` → 판정 설명과 배지 아래 `#bnote_N`에 표시. 기준은 변환 탭 검수 리포트 `buildTocReview`와 같음
- 준비 판정이어도 누락·중복이 있으면 표시, 감지 실패에는 다음 행동(패턴 · 간격 분할 화수). 메모가 보이면 배지 aria-label은 상태만(같은 문장을 두 번 읽지 않게)

| 지표 | Phase 35 | Phase 36 |
|---|---|---|
| 클릭 없이 원인이 보이는 파일 (7개 중) | 0 | **3** (누락 47·210화 · 41~100화 · 감지 실패 다음 행동) |
| 상태 파악 시간 · 가장 긴 작업 | 380~389 · 174~178ms | 383~399 · 173~179ms |
| 회귀 테스트 | 578 | **588** |

- '누락 의심'은 번호가 비었다는 뜻 — 원문에 실제로 없는지까지 확인하지는 않음

---

### Phase 35 — 일괄 변환 자동 사전 분석 (목차 확인 없이 파일별 감지 배지)

> 수치는 Phase 34 코드(`be42c0f`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §13).

#### 1) 무엇을 바꿨나 (convert.js · index.html · style.css · ui-state.js)
- 파일을 넣으면 `queueBatchAnalysis` → 파일마다 `analyzeBatchText`(= '목차 확인'과 같은 판정) → 배지 `#bchk_N` + 요약 `#batchSummary`
- 상태는 `_bStore`의 `analysis` (`pending·running·ok·warn·fail·error·split·idle`) — 표지 추가로 목록을 다시 그려도 유지
- 대기열은 실행 루프 1개, `seq`로 새 목록·중단 시 진행 중 결과 버림. 일괄 변환 시작(`cancelBatchAnalysis`)·목록 초기화 때 중단, 변환 중에는 예약하지 않음
- '목차 확인'(`showBatchToc`)도 같은 함수로 바꿔 감지 코드 한 벌. 실패 문구 = 배지 설명
- 공통 정규식 변경 → 직접 고른 패턴이 없는 파일만 재분석 (자동 채택 프리셋은 내려놓음)

#### 2) 측정
| 지표 | Phase 34 | Phase 35 |
|---|---|---|
| 7개 파일 상태 파악 클릭 | 7번 | **0번** |
| 상태 파악 시간 (모바일, 3회) | 1.99~2.04초 (처리만 합산) | 0.36~0.40초 |
| 가장 긴 메인 스레드 작업 | 168~186ms | 169~188ms |
| axe 위반 (일괄 변환 탭, 라이트·다크) | — | 0 |
| 회귀 테스트 | 557 | **578** (Phase 35 21개) |

- 감지 자체는 빨라지지 않음 — 시간 차이는 패널 그리기 몫. 큰 파일은 '목차 확인'과 똑같이 메인 스레드에서 감지
- 정확한 프리셋 자동 채택이 '목차 확인'을 누르지 않은 파일에도 적용되는 동작 변화가 있음 (배지 설명에 표시)

---

### Phase 34 — 신뢰 기능 3종 (구조 검사 · 실제 미리보기 · 정리 전후 비교)

> 수치는 Phase 33 코드(`827a940`)와 같은 세션에서 나란히 측정 (`docs/baseline.md` §12).

#### 1) EPUB 구조 검사 — `validateEpubZip` / `validateEpubBlob` (epub-gen.js)
- 변환 직후 만든 EPUB을 다시 열어 9개 항목 확인 → 결과 카드 `#epubCheckReport`에 `구조 검사 9/9 통과 · 문서 N개 · 파일 N개 · 초`
- 항목: mimetype · container.xml · OPF 필수 메타 · manifest와 실제 파일 · media-type · spine · nav·cover-image · XML 형식 · 내부 참조(이미지·링크·CSS url·목차 조각 id)
- DOM 비의존(XML 형식은 브라우저 DOMParser, Node 테스트는 `_xmlWellFormedLite`) — 테스트가 생성 EPUB 12개 통과 + 망가뜨린 EPUB 11종이 각각 의도한 항목만 실패함을 확인
- 결과를 기다리지 않음(스트리밍 저장은 생략), 25문서마다 양보, 새 변환이 시작되면 이전 결과 버림. EPUBCheck 전체를 대신하지 않는다고 화면에 표시

#### 2) 실제 EPUB 미리보기 (convert.js `_pvOpen` · `previewShowDoc`)
- 변환 후 미리보기 = EPUB 안 XHTML·CSS·이미지·글꼴 그대로 iframe에. 문서 고르기 · 이전/다음(문서 단위) · 기기 틀(기본·폰·태블릿·6″ 리더)은 미니 리더와 같은 `setReaderDevice` 상태
- `sandbox="allow-same-origin"`(allow-scripts 없음) · script·on* 제거 · CSP 그대로(CSS는 adoptedStyleSheets, style 속성은 CSSOM, 이미지 blob:, 글꼴 data:) · 결과 초기화 때 blob: URL 해제
- 변환 전 미리보기(텍스트)는 그대로

#### 3) 본문 정리 전후 비교 (parser.js `alignCleanupLines` · `buildCleanupDiff`, settings.js `renderCleanupDiff`)
- 설정 탭 '본문 정리' 아래 `#cleanupDiffBox` — 펼쳤을 때만 계산, 옵션·목차가 바뀌면 250ms 뒤 다시
- 챕터별 바뀐 줄(앞뒤 1줄 맥락) · `del`/`ins` · 한 줄 고침은 바뀐 부분 `mark` · 처음 30챕터만, 나머지는 개수

#### 4) 측정
| 지표 | Phase 33 | Phase 34 |
|---|---|---|
| 구조 검사 2,000화 (CPU 1배 / 4배) | — | 0.8~0.9초 / 3.1~3.3초 (검사 중 50ms 넘는 작업 1개) |
| 미리보기 첫 문서 (1배 / 4배) | — | 134~159 / 336~370ms |
| 정리 전후 비교 2,000챕터 (1배 / 4배) | — | 78~97 / 200~264ms |
| INP 근사 CPU 4배 (5회 중앙값) | 104ms | 104ms |
| CLS 흐름 (1배 / 4배) | 0 / 0.007 | 0 / 0.007 |
| axe · Lighthouse 접근성 | 0 · 100 | 0 · 100 |
| Lighthouse 모바일 성능 · FCP — 무압축 / gzip 서버 | 96 · 2.25s / 100 · 1.54s | 95 · 2.40s / 100 · 1.54s |
| 회귀 테스트 | 540 | **557** (Phase 34 17개 — Phase 33 코드에서 실행되는 13개 모두 실패) |

- 무압축 FCP +0.15초는 HTML·CSS +6KB로 모의 4G 왕복이 하나 늘어난 것으로 보임 — gzip 서버에선 차이 없음. 배포 사이트는 측정 안 함
- 처음 구현의 CLS(1배) 0.003 — '구조 검사 중…' 자리 표시를 결과와 같은 높이로 맞춰 0

---

## 개선 30개 적용 결과 (Phase 13~16)

| 카테고리 | 적용 | 비고 |
|------|------|------|
| 변환 품질 | 5/5 | Phase 13 |
| EPUB 호환 | 5/5 | Phase 14 + Phase 22(폰트 서브셋 — HarfBuzz WebAssembly 도입으로 원칙 변경) |
| 성능·안정성 | 5/5 | Phase 12(64KB 감지) + Phase 15 |
| UX/UI | 5/5 | Phase 16 + Phase 12(프록시 자동 재시도) |
| 보안·인프라 | 5/5 | Phase 12(Worker 허용 목록) + Phase 15 |
| 유지보수 | 3/5 + 부분 | 인코딩 단일화·테스트 확장 완료, StateManager는 점진 2단계(Phase 17), 인라인 스타일은 Phase 20까지 완료(HTML·JS 마크업 style 속성 0, CSP style-src 'unsafe-inline' 제거), `@ts-check`는 외부 도구 미사용 결정으로 제외 (ESLint는 자체 정적 검사로 대체) |

---

## 파일별 역할 요약

| 파일 | 줄수(Phase 10) | 역할 | Phase 5 변경 |
|------|------|------|--------------|
| `convert.js` | 2,892 | 변환 탭: 파일 I/O, 인코딩 감지, 이미지 처리, 삽화 자동/수동 | 없음 |
| `parser.js` | 3,756 | 챕터 파싱, 목차 렌더링, 가상 스크롤, 통계, 캐시 | 없음 |
| `edit.js` | 1,632 | EPUB 편집 탭: OPF 파싱, 챕터 수정, 재생성, 연속 삽입 | 없음 |
| `style.css` | 1,315 | 테마, 컴포넌트, 애니메이션, 스킨 시스템 | Phase 7: 글꼴·타입·반경 토큰 통일, 스킨 CSS 신설, 미사용 규칙 정리 |
| `index.html` | 1,303 | SPA 마크업, 탭 구조, SVG 드롭존 | **✅ 업데이트** — .page-tabs-wrap 래퍼 추가, Base64 SVG 파비콘 인라인 교체 |
| `settings.js` | 1,373 | CSS 설정, 폰트, 프리셋, 스마트 패턴, 히스토리, Gemini API 교류부 | 없음 |
| `core.js` | 848 | 아키텍처 코어, 상태 프록시, Cloudflare Workers 보안 프록시 인프라 허브 | 없음 |
| `cover-search.js` | 924 | 표지 검색 모달, 플랫폼별 어댑터(Naver, Kakao, Ridi, Novelpia), .file 확장자 필터 우회 가드, 크롭 처리 | 없음 |
| `ui-state.js` | 1,317 | UI 상호작용, 모달 제어, 가시성 레이아웃, 이벤트 버스 핸들러 | **✅ 업데이트** — display 표준 토글 전환, scrollTo 가드, _setupHeaderCompact, MutationObserver 모달 침강, 탭 인디케이터 JS-CSS 브릿지 |
| `epub-gen.js` | 564 | 이펍 빌드, JSZip 브릿징, 워커 격리 쓰레딩 | 없음 |
| `epub-audit.js` | 518 | EPUB 검수 엔진·맞춤법 고친 EPUB·검수 카드 (Phase 42) | 신규 |
| `worker.js` | 129 | 5MB+ 파일 인코딩 감지·디코딩 전담 (챕터 파싱은 parser.js 단일 소유) | Phase 6: 미사용 파싱 경로 제거 |
| `sw.js` | 218 | PWA 지원 오프라인 캐싱 매니저 | 없음 |

#### 🧪 크로스 가드 오디팅 결과
- `convert.js` 내의 `applyCoverUrl` 정합성 대조 결과: `.file` 수용 시 추출 확장자가 유효 리스트에 없으면 자동으로 안전값인 `'jpg'` 폴백 가드가 발동함을 확인하여 런타임 무결성 100% 충족 보장.
- Phase 5 `display` 토글 전환 이후 전 탭(변환/일괄변환/편집) 렌더링 격리 정상 동작 확인. 탭 전환 시 하단 밀림 및 화이트아웃 재현 불가 판정.
- `.page-tabs-wrap` 마크업 추가 후 기존 `[data-tab]` EventDelegate 바인딩 및 `switchPage()` 내 querySelector 경로 정상 해석 확인.
- `toastSpringIn` / `toastSpringOut` 키프레임 적용 후 기존 Toast 큐잉 로직(`core.js`) 영향 없음 확인 — 순수 CSS 레이어 변경이므로 JS 로직 비간섭.
