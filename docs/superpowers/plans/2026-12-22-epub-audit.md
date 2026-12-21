# EPUB 검수 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** EPUB을 넣으면 맞춤법(고쳐서 새 EPUB)·목차·챕터·깨진 글자·구조를 검수한다 — EPUB편집 탭과 일괄 변환 모두.

**Architecture:** 새 파일 `epub-audit.js`에 DOM 비의존 엔진(EPUB 읽기 → 검수 모델 → 결과, XHTML 맞춤법 고치기)과 공용 카드 렌더러를 둔다. 맞춤법은 parser.js `fixSpellingLine`·`_resolveSpellSkip`, 구조는 epub-gen.js `validateEpubZip`, 번호 판정은 parser.js `buildTocReview`를 그대로 쓴다. 편집 탭(edit.js)과 일괄 변환(convert.js)은 엔진을 호출하고 카드만 붙인다.

**Tech Stack:** Vanilla JS(전역 함수, ES Modules 금지), JSZip 3.10.1, Node vm 테스트 러너 `tests/run-tests.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-epub-audit-design.md`

**Branch:** `feat/epub-audit` (기준선 main `1bd8777`)

## Global Constraints

- ES Modules 금지 · 기존 id/class/data-action 보존 · 생략 없는 완결 코드 · 새 DOM 접근은 `?.`/null 가드
- CSS 리터럴 색·수치 금지(기존 CSS 변수·유틸리티 클래스만) · 인라인 style 0 · 표시 전환은 `setShown`/hidden
- innerHTML은 고정 마크업만(`// safe-html:` 주석), 사용자·파일 문자열은 textContent
- 정규식 lookbehind 금지 (Safari 15)
- 수정한 JS 모두 `node --check` 통과 · 마지막에 `npm test` 전체 통과 · 커밋 메시지 한국어
- README/SUMMARY는 측정값만 ("완벽", "100%" 금지) · `npm run stamp`로 sw.js CACHE_VERSION 갱신

## Review Focus

1. 태그 사이에 낱말이 쪼개진 XHTML(`<span>됬</span>다`, `&amp;` 엔티티) — 깨진 마크업을 만들지 않아야 함 → Task 1 `[검수] 맞춤법 고친 XHTML은 XML 형식 유지 · 엔티티 보존`
2. 표지·삽화·간지만 있는 문서 — '목차에 없는 챕터'·'빈 챕터'로 세지 않아야 함 → Task 1 `[검수] 이미지만 있는 문서는 제외`
3. EPUB2(NCX만) 파일 — 구조 검사 EPUB3 전용 항목이 오류로 세지지 않아야 함 → Task 1 `[검수] EPUB2는 EPUB3 전용 항목 해당 없음`
4. nav 링크에 `#조각`·`../` 상대 경로·URL 인코딩(`%20`) — 같은 문서로 인식해야 함 → Task 1 `[검수] 목차 경로 정규화`
5. 대사가 여러 `<p>`에 걸친 문서 — 다음 문단의 '할께요'도 대사로 보호 → Task 1 `[검수] 문단을 넘는 대사 보호`

---

### Task 1: 검수 엔진 `epub-audit.js` (순수 함수)

**Files:**
- Create: `epub-audit.js`
- Modify: `index.html`(epub-gen.js 다음 `<script src="epub-audit.js" defer>`), `sw.js`(CORE_ASSETS에 `'./epub-audit.js'`), `tests/run-tests.js`(로드 목록 APP_JS 등 파일 목록 배열들에 추가 · 섹션 33)
- Test: `tests/run-tests.js` 섹션 `// ── 33. EPUB 검수 ──` — 픽스처는 테스트 안에서 JSZip으로 직접 만듦(`makeEpub({version, docs:[{path, body, title}], nav:[[title,href]], ncx:[[title,href]]})` 헬퍼)

**Interfaces:**
- Produces:
  - `readEpubModel(zip) -> Promise<{opfPath, opfBase, version:2|3, docs:[{path, id, html, text, len, hasImg, heading}], toc:{source:'nav'|'ncx'|null, items:[{title, path, frag}], navCount, ncxCount}}>` — docs는 spine 순서, nav 문서 제외. `heading`=첫 h1~h3 글자(없으면 첫 글줄). `len`=본문 글자 수(공백 제외)
  - `auditEpubModel(model, {threshold=50}) -> {spell:{count, words:{[label]:n}, samples:{[label]:[{doc, text}]}}, toc:{notInToc:[docIdx], order:[tocIdx], mismatch:[{tocIdx, docIdx, tocTitle, heading}], missing:[{from,to}], dups:[{num, count}], navNcxDiff:{nav,ncx}|null}, chapters:{empty:[docIdx], short:[docIdx], same:[[docIdx...]]}, broken:[{doc, count, sample}], issues:number}` — issues = 맞춤법 제외 모든 확인 항목 개수 합
  - `auditEpubZip(zip, head, opts) -> Promise<{model, result, structure}>` — structure는 `validateEpubZip` 결과에서 EPUB2면 EPUB3 전용 문제(`package version이 3.0`, `nav`, `dcterms:modified`)를 걸러 `na:true` 표시, 목차 문서의 깨진 참조는 `result.toc.broken`(문자열 배열)로 옮김. `result.issues`에 구조 실패 개수 포함
  - `fixSpellingXhtml(html, skip) -> {html, hits:[label]}`
  - `fixEpubSpelling(zip, {skip:string[]}) -> Promise<{zip, count, words}>` — 원본 zip 불변, 새 zip(mimetype 첫 항목 STORE)
  - `findBrokenChars(text) -> {count, sample}`
  - `epubAuditSummary(result, structure) -> string` 예: `'맞춤법 14곳 · 확인할 항목 5건'`, 문제 없으면 `'이상 없음'`(맞춤법 0) / `'맞춤법 3곳 · 확인할 항목 없음'`

- [ ] **Step 1: 실패하는 테스트 작성** (값은 스펙 그대로)

```js
check('[검수] 목차에 없는 챕터 · 이미지만 있는 문서는 제외', eq(r1.toc.notInToc, [2]));        // docs: 표지(img만)·1화·2화(목차 없음)·3화
check('[검수] 순서 다름', eq(rOrder.toc.order, [1]));                                       // 목차 1화,3화,2화 → 3화 다음 2화로 거꾸로
check('[검수] 제목 불일치 — 목차 15화 / 본문 16화', rMis.toc.mismatch.length === 1 && rMis.toc.mismatch[0].tocTitle === '15화');
check('[검수] 번호 없는 제목은 불일치로 세지 않음', rNoNum.toc.mismatch.length === 0);
check('[검수] 빠진 화수·중복', eq(rNum.toc.missing, [{from:3,to:4}]) && eq(rNum.toc.dups, [{num:6,count:2}]));
check('[검수] nav·NCX 항목 수 다름', eq(rDiff.toc.navNcxDiff, {nav:3, ncx:2}));
check('[검수] 빈·짧은 챕터 (설정 기준)', eq(rLen.chapters.empty, [1]) && eq(rLen.chapters.short, [2]));
check('[검수] 같은 본문 (200자 미만 제외)', eq(rSame.chapters.same, [[0,2]]));
check('[검수] 깨진 글자 — U+FFFD·UTF-8 오독', findBrokenChars('가나\uFFFD다').count === 1 && findBrokenChars('ì•ˆë…•').count > 0 && findBrokenChars('café résumé').count === 0);
check('[검수] 목차 경로 정규화 — #조각·../·%20', eq(rPath.toc.notInToc, []));
check('[검수] EPUB2는 EPUB3 전용 항목 해당 없음', s2.structure.checks.filter(c => !c.ok && !c.na).length === 0);
check('[검수] 맞춤법 집계 · 제목 제외', rSp.spell.count === 2 && rSp.spell.words['됬→됐'] === 2);   // <h1>1화 됬다</h1><p>됬다</p><p>"됬어"</p>
const fx = fixSpellingXhtml('<?xml version="1.0"?><html><head><title>됬</title></head><body><h1>됬</h1><p>그렇게 됬다 &amp; <em>할께</em>.</p><p>"내가 할께요</p><p>할께요."</p></body></html>', new Set());
check('[검수] 맞춤법 고친 XHTML은 XML 형식 유지 · 엔티티 보존', fx.html.includes('<title>됬</title>') && fx.html.includes('<h1>됬</h1>') && fx.html.includes('그렇게 됐다 &amp; <em>할게</em>.') && _xmlWellFormedLite(fx.html) == null);
check('[검수] 문단을 넘는 대사 보호', fx.html.includes('<p>할께요."</p>') && fx.html.includes('"내가 할께요</p>'));
const fe = await fixEpubSpelling(zSp, { skip: [] });
check('[검수] 고친 EPUB — 구조 검사 원본보다 나빠지지 않음 · mimetype 첫 항목', fe.count === 2 && (await validateEpubZip(fe.zip, headOf(await fe.zip.generateAsync({type:'nodebuffer'})))).passed >= base.passed);
check('[검수] 예외 표기 따름', (await fixEpubSpelling(zSp, { skip: ['됬'] })).count === 0);
check('[검수] 요약 문구', epubAuditSummary({spell:{count:0}, issues:0}, null) === '이상 없음' && epubAuditSummary({spell:{count:14}, issues:5}, null) === '맞춤법 14곳 · 확인할 항목 5건');
check('[검수] 1,000챕터 검수 2초 이내', ms < 2000, ms + 'ms');
```

- [ ] **Step 2: 실패 확인** — `node tests/run-tests.js 2>&1 | grep "검수"` → `✗ [검수] …` (함수 미정의는 try/catch로 감싸 '[검수] 모듈 로드' 실패 1건으로 기록 — 섹션 26 방식)

- [ ] **Step 3: 구현** (`epub-audit.js`, 머리 주석에 의존성 `parser.js(fixSpellingLine·_resolveSpellSkip·buildTocReview) · epub-gen.js(validateEpubZip·_epubResolve·_xmlWellFormedLite) · JSZip`)
  - 텍스트 추출은 정규식(Worker·Node에서도 동작): `<body>` 안, `<script|style>` 제거, 태그 → 줄바꿈(블록)·없음(인라인), 엔티티 5종+숫자 디코드.
  - 이미지만 있는 문서: `len < 20 && hasImg` → 목차에 없는 챕터·빈 챕터 판정에서 제외. 목차에 없는 챕터는 추가로 `len >= threshold`일 때만.
  - 순서 다름: 목차 항목을 docIdx로 바꿔 직전 최댓값보다 작아지는 항목 idx.
  - 번호: `_auditTitleNum(t) -> {num, ns}` — edit.js `_parseTocTitle`과 같은 규칙(외전/특수/본편)을 이 파일에 둠(엔진은 edit.js에 의존하지 않음). 빠진 화수·중복은 `buildTocReview(items.map(t=>({title, num, kind: ns==='main'?'ch':ns, bodyLen})))` 결과 사용.
  - 같은 본문: 공백 제거 본문 → 문자열 키 Map (len ≥ 200).
  - 깨진 글자: `/\uFFFD/g` + UTF-8 오독 `/[ÃÂìëêíä][\u0080-\u00BF\u2018-\u203A\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u02C6\u02DC\u20AC\u2122]/g` 개수 합, sample은 첫 위치 앞뒤 10자.
  - `fixSpellingXhtml`: `<body>` 안을 `/(<[^>]+>)|([^<]+)/g`로 훑어 `<h1~6>`·`<script>`·`<style>` 안이 아닌 글 조각만 엔티티 디코드 → `fixSpellingLine(조각, skip, carry)` → 다시 `& < >` 이스케이프(바뀐 조각만 다시 씀, 안 바뀐 조각은 원문 그대로). `</p>`·`<br>` 등 블록 경계에서 carry는 유지(문단을 넘는 대사), 빈 문단(`<p></p>`·`<p>&#160;</p>`)에서 초기화 — `applyTextCleanup`의 빈 줄 초기화와 같은 규칙.
  - `fixEpubSpelling`: spine 본문 문서만, 바뀐 문서만 교체, EPUB3면 edit.js와 같은 방식으로 dcterms:modified 갱신(이 파일에 `_auditTouchModified` — edit.js `_touchOpfModified`와 동일 규칙).

- [ ] **Step 4: 통과 확인** — `node --check epub-audit.js && node tests/run-tests.js 2>&1 | tail -3` → `실패 0`
- [ ] **Step 5: 커밋** — `git add epub-audit.js index.html sw.js tests/run-tests.js && git commit -m "feat: EPUB 검수 엔진 — 목차·챕터·깨진 글자·구조 검사 · 맞춤법 고친 EPUB"`

### Task 2: EPUB편집 탭 검수 카드

**Files:**
- Modify: `index.html`(`epubDirectEditSec` 바로 앞에 `<div class="sec" id="epubAuditSec" hidden>` — 머리 'EPUB 검수', 본문 `<div id="epubAuditHost"></div>`), `epub-audit.js`(화면 섹션: `renderEpubAuditCard`), `edit.js`(`loadEpub` 끝에서 검수 시작, 받기), `ui-state.js`(EventDelegate), `style.css`(`epub-audit-*` 클래스 — 기존 `toc-review` 토큰만), `convert.js`(`resetEditEpub`에서 카드 비움)
- Test: 섹션 33에 정적 검사 추가

**Interfaces:**
- Consumes: Task 1 전부
- Produces:
  - `renderEpubAuditCard(host:Element, audit:{result, structure, model}|null, opts:{pending?:bool, fixed?:{count}, fixAction:string, key:string}) -> void` — `<details class="toc-review epub-audit">`(문제 있으면 `has-issues`), summary=`'EPUB 검수 — '+epubAuditSummary(...)`, 그룹: 맞춤법(단어 버튼 `data-action="epubAuditWord"` → 같은 카드 안 `.epub-audit-preview`에 문장 최대 5개) · 목차 · 챕터 · 깨진 글자 · 구조(통과 n/m, EPUB2 해당 없음 표시). 항목 버튼 `data-action="epubAuditShow" data-key data-kind data-i` → 미리보기 영역에 챕터 제목 + 앞뒤 문장. 맞춤법 count>0이면 버튼 `data-action=opts.fixAction data-key` '고쳐서 새 EPUB 받기'.
  - 카드 데이터 보관: `window._epubAudits = {[key]: audit}` (편집 탭 key `'edit'`, 일괄 `'b'+i`)
  - edit.js: `runEditEpubAudit() -> Promise<void>`, `fixEditEpubSpelling() -> Promise<void>`(다운로드 `원래이름_맞춤법.epub`, 카드 요약 '맞춤법 수정 완료 — N곳')
- [ ] **Step 1: 실패 테스트** — `id="epubAuditSec"`가 `epubDirectEditSec` 앞 · `loadEpub`이 `runEditEpubAudit()`을 기다리지 않고 호출(`/runEditEpubAudit\(\);/`) · 검수 시퀀스 번호로 이전 파일 결과 버림(`_epubAuditSeq`) · EventDelegate에 `epubAuditWord`·`epubAuditShow`·`fixEditEpubSpelling` · `renderEpubAuditCard`에 innerHTML 사용 0 · 기존 미정의 클래스·인라인 style·CSS 리터럴 검사 통과
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — 검수 중 자리표시 '검수 중…'(구조 검사와 같은 높이 규칙), `Object.URL` revoke, 시퀀스 가드(파일 바꾸면 이전 결과 폐기)
- [ ] **Step 4: 통과 확인** — `node --check epub-audit.js edit.js ui-state.js convert.js && npm test`
- [ ] **Step 5: 커밋** — `feat: EPUB편집 탭 검수 카드 · 맞춤법 고쳐서 새 EPUB 받기`

### Task 3: 일괄 변환 — EPUB 검수 목록

**Files:**
- Modify: `core.js`(`_bStore` 초기값 `epubFiles:[], epubAudit:{}`), `index.html`(드롭존 accept에 `.epub`, 문구 'TXT·EPUB 파일 여러 개…', dz-sub에 'EPUB은 검수 후 맞춤법을 고친 EPUB으로', `batchListSec` 카드 안 `batchList` 다음 `<div id="batchEpubSec" hidden><div class="sub-head">EPUB 검수</div><div id="batchEpubList"></div></div>`, 초기화 바에 `✕ EPUB 파일 초기화` `data-action="resetBatchEpub"`), `convert.js`, `ui-state.js`
- Test: 섹션 33

**Interfaces:**
- Consumes: Task 1, Task 2 `renderEpubAuditCard`
- Produces (convert.js):
  - `handleBatchTxt(files)` — `.epub`은 `handleBatchEpub`로 넘기고, TXT가 없으면 TXT 목록은 그대로
  - `handleBatchEpub(files) -> void` — `B.epubFiles` 교체(이름 정렬), `B.epubAudit={}`, 목록 그림, 차례로 검수(`queueBatchEpubAudit`, 한 번에 1개 · `yieldToMain`)
  - `renderBatchEpubList() -> void` — 행 `id="be_'+i"`: 파일명 · 배지 `id="bechk_'+i"`(`batch-check` 재사용, data-state ok/warn) · 상태 `id="best_'+i"` · `<div id="beaud_'+i'">` 카드(접힘)
  - `startBatch`: TXT 없어도 EPUB 있으면 진행. TXT 루프 다음 EPUB 루프 — 맞춤법 0곳이면 '고칠 곳 없음'(결과 미포함), 있으면 `B.results.push({name: stem+'_맞춤법.epub', blob, idx:'e'+i})`. 실패는 `B.failedEpubIdx`. `retryFailedBatch`는 둘 다 다시. 진행 막대 total = TXT+EPUB. 완료 문구·`batchResultText`는 전체 파일 수 기준
  - `resetBatchEpub()`, `resetBatchAll`이 EPUB도 비움, `resetBatchTxt`는 TXT만
- [ ] **Step 1: 실패 테스트** — 정적: accept `.epub`, `handleBatchTxt`가 `.epub` 분기, `startBatch` 첫 가드가 `!B.txtFiles.length&&!B.epubFiles?.length`, EPUB 결과 이름 `_맞춤법.epub`, `resetBatchAll`→`resetBatchEpub`. 동작: sandbox로 `batchEpubResultName('작품.EPUB', results)` → `'작품_맞춤법.epub'`(같은 이름이면 기존 `batchEpubName` 규칙처럼 ` (2)`)
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현** — 하단 바·요약(`_renderBatchSummary`)은 TXT 기준 그대로 두고 EPUB 섹션 머리에 'EPUB n개 · 확인할 항목 있는 파일 k개' 한 줄
- [ ] **Step 4: 통과 확인** — `node --check core.js convert.js ui-state.js && npm test`
- [ ] **Step 5: 커밋** — `feat: 일괄 변환에 EPUB 검수 — EPUB은 검수 후 맞춤법 고친 EPUB으로`

### Task 4: 측정 · 문서 · 캐시

**Files:** `README.md`, `SUMMARY.md`, `docs/baseline.md`, `sw.js`(`npm run stamp`)
- [ ] **Step 1:** 측정 — 1,000챕터 합성 EPUB 검수 시간·맞춤법 고치기 시간(테스트 출력), 실제 생성 EPUB(tests/out) 검수 결과 '이상 없음' 확인
- [ ] **Step 2:** README 기능 표·SUMMARY Phase 41 항목(측정값만) · `npm run stamp`
- [ ] **Step 3:** `npm test` 전체 통과 확인 → 커밋 `docs: EPUB 검수 문서·캐시 버전 갱신`
