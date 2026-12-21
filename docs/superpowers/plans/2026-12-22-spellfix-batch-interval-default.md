# 맞춤법 자동 수정 · 일괄 간격 분할 기본값 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 본문 정리에 오프라인 맞춤법 자동 수정(대사 속 말투 보호)을 추가하고, 일괄 변환의 '간격 분할 일괄 적용'을 기본 켜짐 + 마지막 선택 기억으로 바꾼다.

**Architecture:** 맞춤법은 `parser.js`의 순수 함수(`splitDialogueSpans`, `fixSpellingLine`)와 사전 상수 `SPELL_RULES`로 만들고, 기존 `applyTextCleanup`의 마지막 단계로 연결해 변환·일괄·미리보기·편집이 같은 경로를 탄다. 간격 분할 기본값은 `core.js` 초기 상태를 localStorage 선택값으로 읽게 바꾼다.

**Tech Stack:** Vanilla JS (ES Modules 금지, 전역 함수), Node 내장 vm 테스트 러너 `tests/run-tests.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-spellfix-batch-interval-default-design.md`

**Branch:** `feat/spellfix-interval-default` (기준선: main, `npm test` 통과 622 / 실패 0)

## Global Constraints

- ES Modules 금지 · 기존 id/class/data-action 보존 · 생략 없는 완결 코드
- 새 DOM 접근은 `?.` 또는 null 가드
- CSS 하드코딩 색·수치 금지 — 기존 클래스(`toggle-row`, `sw`, `sw-slider`, `inp`, `opt-subpanel`)만 사용, style.css 변경 없음
- 수정한 JS는 모두 `node --check` 통과, 마지막에 `npm test` 전체 통과
- 커밋 메시지는 한국어
- README/SUMMARY 갱신은 측정된 숫자로만 ("완벽", "100%" 표현 금지)

## Review Focus

1. 정상 문장 오탐 — '칠월께', '얼굴께', '선생님께', '몇일까?', '하지 않되', '금새가 비싸다' 같은 문장은 바뀌면 안 됨 → Task 1 테스트 `[맞춤법] 정상 문장 오탐 0`
2. 짝이 맞지 않는 따옴표 — 여는 따옴표만 있는 줄은 그 뒤를 대사로 보고 speech 규칙을 건너뜀 → Task 1 `[맞춤법] 닫히지 않은 따옴표 뒤는 대사`
3. 제목 보존 — 챕터 제목 `c[0]`에 '됬'이 있어도 바뀌지 않음(목차 동일) → Task 1 `[맞춤법] 챕터 제목은 그대로`
4. 옵션 꺼짐 — spellFix가 꺼져 있으면 `applyTextCleanup`이 원본 배열을 그대로 반환(기존 동작) → Task 1 `[맞춤법] 꺼짐이면 원본 그대로`
5. 대용량 — 10만 줄에서 사전 적용이 선형 시간 → Task 1 `[맞춤법] 10만 줄 1.5초 이내`

---

### Task 1: 맞춤법 엔진 (parser.js)

**Files:**
- Modify: `parser.js` (normalizeSymbolsLine 바로 아래에 맞춤법 블록 추가, `applyTextCleanup`에 단계 연결)
- Test: `tests/run-tests.js` (파일 끝 섹션 31 다음에 `// ── 32. 맞춤법 자동 수정 ──` 블록, `G()`로 parser.js 심볼 사용)

**Interfaces:**
- Produces:
  - `const SPELL_RULES` — `[{from:string, to:string, rx:RegExp(g), rep:string|Function, tier:'typo'|'speech'}]`
  - `splitDialogueSpans(line:string) -> [{text:string, dialogue:boolean}]` (조각을 이으면 원래 줄과 같음)
  - `fixSpellingLine(line:string, skip:Set<string>) -> {text:string, hits:string[]}` — hits는 적용된 규칙의 `from+'→'+to` 라벨(적용 횟수만큼)
  - `applyTextCleanup` 옵션 추가: `opts.spellFix:boolean`, `opts.spellSkip:string[]`(원래 표기 목록)
  - `stats.spell:number`(고친 곳 수), `stats.spellWords:{[label]:number}`

**사전 (스펙 값 — 이 목록 그대로, 표 안의 `\|`는 표 구분 이스케이프 — 실제 정규식은 `|`):**

| tier | from → to | 정규식 조건 |
|------|-----------|-------------|
| typo | 됬→됐 | `/됬/g` |
| typo | 몇일→며칠 | `/몇일(?![까지])/g` |
| typo | 역활→역할 | `/역활/g` |
| typo | 오랫만→오랜만 | `/오랫만/g` |
| typo | 왠일→웬일 | `/왠일/g` |
| typo | 왠만→웬만 | `/왠만/g` |
| typo | 웬지→왠지 | `/웬지/g` |
| typo | 금새→금세 | `/(?<![가-힣])금새(?![가-힣])/g` |
| typo | 설겆이→설거지 | `/설겆이/g` |
| typo | 어의없→어이없 | `/어의없/g` |
| typo | 내노라→내로라 | `/내노라/g` |
| typo | 짜집기→짜깁기 | `/짜집기/g` |
| typo | 곰곰히→곰곰이 · 깨끗히→깨끗이 · 일일히→일일이 · 틈틈히→틈틈이 · 번번히→번번이 · 따뜻히→따뜻이 | 각각 리터럴 `/…/g` |
| typo | 뒤치닥거리→뒤치다꺼리 | `/뒤치닥거리/g` |
| typo | 넓직→널찍 | `/넓직/g` |
| typo | 않돼→안 돼 | `/않돼/g` |
| typo | 않되→안 되 | `/(?<!지\s?)않되/g` |
| typo | 되요→돼요 | `/되요/g` |
| speech | ㄹ께→ㄹ게 | `/([할갈볼줄올될잘살알놀쓸둘울을])께(?=요\|[\s.,!?…~"”'’」』)]\|$)/g` → `'$1게'` |
| speech | 어떻해→어떡해 | `/어떻해/g` |

- [ ] **Step 1: Write the failing tests** (섹션 32, `const fix=G('fixSpellingLine'), spans=G('splitDialogueSpans'), clean=G('applyTextCleanup'), none=new Set()`)

```js
check('[맞춤법] typo는 서술·대사 모두', fix('그렇게 됬다. "몇일 걸려? 금새 돼?"', none).text === '그렇게 됐다. "며칠 걸려? 금세 돼?"');
check('[맞춤법] speech는 서술만 — 대사 속 말투 보호', fix('내가 할께. “내가 할께요!” 어떻해야 할지 몰랐다.', none).text === '내가 할게. “내가 할께요!” 어떡해야 할지 몰랐다.');
check('[맞춤법] 정상 문장 오탐 0', ['칠월께 돌아온다.', '얼굴께로 손이 갔다.', '선생님께 드렸다.', '그게 몇일까?', '먹지 않되 마신다.', '금새가 비싸다.', '왠지 이상했다.', '웬일이야.'].every(s => fix(s, none).text === s));
check('[맞춤법] 닫히지 않은 따옴표 뒤는 대사', fix('그가 말했다. "내가 할께', none).text === '그가 말했다. "내가 할께');
check('[맞춤법] 대사 판정 조각을 이으면 원래 줄', spans('a「b」c『d』e"f"g').map(s => s.text).join('') === 'a「b」c『d』e"f"g' && spans('a“b”c').map(s => s.dialogue).join() === 'false,true,false');
check('[맞춤법] 예외 단어는 고치지 않음', fix('됬다 몇일', new Set(['됬'])).text === '됬다 며칠');
const sc = clean([['1화 됬다', '그렇게 됬다.\n역활을 맡았다.']], { spellFix: true });
check('[맞춤법] 챕터 제목은 그대로', sc.chapters[0][0] === '1화 됬다' && sc.chapters[0][1] === '그렇게 됐다.\n역할을 맡았다.');
check('[맞춤법] 통계 spell·spellWords', sc.stats.spell === 2 && sc.stats.spellWords['됬→됐'] === 1 && sc.stats.spellWords['역활→역할'] === 1);
const off2 = [['1화', '됬다']];
check('[맞춤법] 꺼짐이면 원본 그대로', clean(off2, { spellFix: false }).chapters === off2);
const big = [['1화', Array.from({ length: 100000 }, (_, i) => i % 7 ? '그는 천천히 걸어갔다. "이제 됬어."' : '평범한 문장이다.').join('\n')]];
const t0 = Date.now(); clean(big, { spellFix: true }); check('[맞춤법] 10만 줄 1.5초 이내', Date.now() - t0 < 1500, (Date.now() - t0) + 'ms');
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node tests/run-tests.js 2>&1 | grep "맞춤법" | head`
Expected: `✗ [맞춤법] …` 실패 (fixSpellingLine 미정의 → G가 throw하면 섹션을 `typeof Gs('fixSpellingLine')==='function'` 가드로 감싸 실패로 기록 — 섹션 25의 `has3` 패턴과 동일)

- [ ] **Step 3: Implement in `parser.js`**

  - `SPELL_RULES`: 위 표 그대로. 라벨은 `from+'→'+to` (ㄹ께 규칙만 라벨 `'ㄹ께→ㄹ게'`).
  - `_SPELL_ANY_RX`: 모든 규칙의 핵심 글자(`됬|몇일|역활|…|께|어떻해`)를 합친 한 개 정규식 — 이 검사에 걸리지 않는 줄은 바로 통과 (선형 시간 보장).
  - `splitDialogueSpans`: 여는/닫는 쌍 `“”` `‘’` `「」` `『』`, 곧은 `"`·`'`는 같은 문자가 닫음. 대사 구간은 따옴표 문자를 포함. 닫는 짝이 없으면 여는 따옴표부터 줄 끝까지 dialogue.
  - `fixSpellingLine`: `_SPELL_ANY_RX` 불일치면 `{text:line,hits:[]}`. 아니면 조각별로 규칙 적용 — `typo`는 모든 조각, `speech`는 `dialogue:false` 조각만. `skip.has(rule.from)`인 규칙은 건너뜀. 정규식 `lastIndex`는 replace 콜백으로 세어 hits에 추가.
  - `applyTextCleanup`: `anyOn`에 `opts.spellFix` 추가. 기호 단계 다음에 `opts.spellFix`면 `const skip=new Set((opts.spellSkip||[]).map(s=>String(s).trim()).filter(Boolean))`로 본문 줄마다 `fixSpellingLine` 적용, `stats.spell`·`stats.spellWords` 누적. 초기 stats 객체에 `spell:0, spellWords:{}` 추가. 제목 `c[0]`은 건드리지 않음.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --check parser.js && node tests/run-tests.js 2>&1 | tail -3`
Expected: `통과 632 / 실패 0`

- [ ] **Step 5: Commit**

```bash
git add parser.js tests/run-tests.js
git commit -m "feat: 맞춤법 자동 수정 엔진 — 내장 사전 · 대사 속 말투 보호"
```

### Task 2: 설정 UI · 저장 · 전후 비교 연결

**Files:**
- Modify: `index.html` (optNormalizeSymbols 행 바로 다음, optQuoteStyle 행 앞)
- Modify: `parser.js` (`getTextCleanupOpts`)
- Modify: `settings.js` (`_CLEANUP_CHECKS`, `_readCleanupSettings`, `_applyCleanupSettings`, `renderCleanupDiff`, 새 `_syncSpellPanel`)
- Modify: `ui-state.js` (EventDelegate에 `saveCleanupSpell`)
- Test: `tests/run-tests.js` 섹션 32에 연결 검사 추가

**Interfaces:**
- Consumes: Task 1의 `opts.spellFix`, `opts.spellSkip`, `stats.spell`, `stats.spellWords`
- Produces: DOM `#optSpellFix`(checkbox), `#optSpellPanel`(hidden 서브패널), `#optSpellSkip`(text input), 함수 `_syncSpellPanel()`

- [ ] **Step 1: Write the failing tests**

```js
const html = read('index.html'), st = read('settings.js'), ui = read('ui-state.js'), ps = read('parser.js');
check('[맞춤법] 설정 토글·예외 입력', /id="optSpellFix" data-input-action="saveCleanupSpell"/.test(html) && /<div id="optSpellPanel" class="opt-subpanel" hidden>/.test(html) && /id="optSpellSkip"[^>]*data-input-action="saveExtraSettings"/.test(html));
check('[맞춤법] 옵션 읽기', /spellFix:\s*el\('optSpellFix'\)\?\.checked===true/.test(ps) && /spellSkip:\s*\(el\('optSpellSkip'\)\?\.value\|\|''\)\.split\(','\)/.test(ps));
check('[맞춤법] 저장·복원', /'optSpellFix'/.test(st.match(/const _CLEANUP_CHECKS=\[[^\]]*\]/)[0]) && /o\.optSpellSkip=/.test(st) && /optSpellSkip/.test(st.match(/function _applyCleanupSettings[\s\S]*?\n\}/)[0]));
check('[맞춤법] 전후 비교 머리줄', /d\.stats\.spell\) parts\.push\('맞춤법 '/.test(st));
check('[맞춤법] EventDelegate', /saveCleanupSpell:/.test(ui) && /_syncSpellPanel/.test(ui));
```

- [ ] **Step 2: Run to verify fail** — `node tests/run-tests.js 2>&1 | grep "✗ \[맞춤법\]"` → 위 5개 실패

- [ ] **Step 3: Implement**
  - `index.html`: `toggle-row` — 라벨 「맞춤법 자동 수정」, 설명 `<small>됬→됐 · 몇일→며칠처럼 확실한 표기 실수만 고쳐요 · 대사 속 말투(할께요 등)는 그대로</small>`, 스위치 `<input type="checkbox" id="optSpellFix" data-input-action="saveCleanupSpell">`. 그 아래 `<div id="optSpellPanel" class="opt-subpanel" hidden>` 안에 `<label for="optSpellSkip" class="opt-sub-label">고치지 않을 표기 — 쉼표로 구분</label><input class="inp u-fs-sm" id="optSpellSkip" spellcheck="false" placeholder="예: 금새, 웬지" data-input-action="saveExtraSettings">`.
  - `getTextCleanupOpts`: `spellFix`, `spellSkip`(쉼표 분리·trim·빈 값 제거) 추가.
  - `settings.js`: `_CLEANUP_CHECKS`에 `'optSpellFix'`; read는 `o.optSpellSkip=(…value||'').slice(0,500)`, apply는 문자열이면 값 복원 후 `_syncSpellPanel()`. `_syncSpellPanel()`은 `_syncNoisePanel`과 같은 모양(`setShown(#optSpellPanel, #optSpellFix?.checked===true)`). `renderCleanupDiff`: `if(d.stats.spell) parts.push('맞춤법 '+d.stats.spell+'곳 ('+상위 3개 라벨 'from→to n'을 ' · '로+')')`.
  - `ui-state.js`: `saveCleanupSpell: () => { typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof _syncSpellPanel==='function'&&_syncSpellPanel(); },` (saveCleanupNoise 바로 아래)

- [ ] **Step 4: Verify** — `node --check parser.js settings.js ui-state.js && node tests/run-tests.js 2>&1 | tail -1` → `통과 637 / 실패 0` (기존 CSP·인라인 style·미정의 클래스 검사 포함 통과)

- [ ] **Step 5: Commit** — `git add index.html parser.js settings.js ui-state.js tests/run-tests.js && git commit -m "feat: 설정 탭 맞춤법 자동 수정 토글 · 예외 표기 · 전후 비교 표시"`

### Task 3: 일괄 변환 간격 분할 기본 켜짐 + 선택 기억 · 문서

**Files:**
- Modify: `core.js` (batchSplit 초기값, 새 `_batchSplitPref`)
- Modify: `convert.js` (토글 change 핸들러 저장, `resetBatchAll`)
- Modify: `README.md`, `SUMMARY.md`, `sw.js`(`npm run stamp`)
- Test: `tests/run-tests.js` 섹션 32

**Interfaces:**
- Produces: `_batchSplitPref() -> boolean` (core.js 전역, localStorage 키 `novelepub_batch_split_on`, 값 `'0'`일 때만 false, 읽기 실패 시 true)

- [ ] **Step 1: Write the failing tests**

```js
const co = read('core.js'), cv = read('convert.js');
check('[간격기본] 초기값은 저장된 선택(기본 켜짐)', /function _batchSplitPref\(\)\{ try\{ return localStorage\.getItem\('novelepub_batch_split_on'\)!=='0'; \}catch\(e\)\{ return true; \} \}/.test(co) && /batchSplit:\{enabled:_batchSplitPref\(\), template:'\{N\}화'\}/.test(co));
check('[간격기본] 토글을 바꾸면 기억', /localStorage\.setItem\('novelepub_batch_split_on', g\.enabled\?'1':'0'\)/.test(cv));
check('[간격기본] 전체 초기화도 마지막 선택', /_bStore\.set\(\{batchSplit:\{enabled:_batchSplitPref\(\),template:'\{N\}화'\}\}\)/.test(cv) && !/batchSplit:\{enabled:false/.test(cv + co));
```

- [ ] **Step 2: Run to verify fail** — 3개 `✗ [간격기본]`
- [ ] **Step 3: Implement** — core.js 상태 정의 위에 `_batchSplitPref` 한 줄 함수; 초기 상태 교체. convert.js 토글 핸들러에 `try{ localStorage.setItem(...) }catch(e){}`; `resetBatchAll`의 리셋을 `_batchSplitPref()`로. 기존 Toast 문구는 유지.
- [ ] **Step 4: 문서·캐시** — `npm run stamp`(sw.js CACHE_VERSION), README.md·SUMMARY.md에 "맞춤법 자동 수정(사전 N개 규칙 · typo/speech 등급)"과 "일괄 간격 분할 기본 켜짐" 추가, 숫자는 Task 1 측정값(10만 줄 처리 ms, 테스트 통과 수)만 사용.
- [ ] **Step 5: Verify** — `node --check core.js convert.js sw.js && node tests/run-tests.js 2>&1 | tail -1` → `통과 640 / 실패 0`
- [ ] **Step 6: Commit** — `git add core.js convert.js sw.js README.md SUMMARY.md tests/run-tests.js docs/superpowers && git commit -m "feat: 일괄 변환 간격 분할 기본 켜짐 · 마지막 선택 기억"`
