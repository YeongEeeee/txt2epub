#!/usr/bin/env node
/**
 * NovelEPUB 회귀 테스트 러너 — 빌드 도구 없이 Node 내장 vm으로 브라우저 스크립트를 그대로 로드
 *
 *   npm test              → 전체 검사
 *   npm run test:update   → tests/golden.json 재생성 (패턴 감지 결과를 의도적으로 바꿨을 때만)
 *
 * 검사 항목
 *   1. 골든: fixtures/*.txt → splitChapters 결과(챕터 제목 전체)·감지 패턴·계층 목차 형태가 golden.json과 일치
 *   2. Worker 동등성: buildParserWorkerSource()로 만든 파싱 Worker 결과 === 메인 스레드 splitChapters 결과
 *   3. parseSeriesFromName / buildTocTree 단위 케이스
 *   4. EPUB 빌드: epub-gen.js Worker 소스를 실제 실행 → OPF 필수 메타·시리즈·nav/ncx 계층·빈 목차 제목 검사
 *      생성된 EPUB은 tests/out/ 에 저장 → CI에서 epubcheck로 표준 검증
 *   7. Phase 12: 커스텀 폰트 base64·인코딩 감지(UTF-16 무BOM)·슬라이스 경계·URL 표지·Gemini·EPUB 편집 메타
 *   8. Phase 13: 본문 정리(잡음 줄·줄바꿈 병합·기호)·장면 구분선·검수 리포트·인코딩 직접 지정
 *   9. Phase 14: 폰트 파일 분리·landmarks·접근성 메타·리더기 프로필·TXT 삽입 편집 EPUB(→ CI epubcheck)
 *  10. Phase 15: 스트리밍 저장 출력·Worker 재사용·API 키·인라인 핸들러 제거·CSP·innerHTML 정적 검사
 *  11. Phase 16: 앱 설치(manifest·아이콘·파일 열기)·접근성·작업 복원·기기 미리보기·StateManager 구독·유틸리티 클래스
 *  12. Phase 17: StateManager 구독 2단계(변환 진행·결과 → 버튼·다운로드 바)·인라인 style 2단계
 *  13. Phase 18: 표시 전환 = hidden 속성 단일 경로(setShown) — 인라인 display:none 제거
 *  14. Phase 19: index.html 인라인 style 0 — 원자 유틸리티·의미 클래스, 유틸리티 속성 충돌 검사
 *  15. Phase 20: JS 마크업 style 속성 0 → CSP style-src 'unsafe-inline' 제거
 *  16. Phase 21: SW 페이지 이동 ERR_FAILED 수정 — 리디렉트 응답 정리(_plain)·고장 SW 복구·SW 코드 포함 해시
 *  17. Phase 22: 커스텀 폰트 서브셋 — HarfBuzz WebAssembly 실제 실행(TTF·OTF), 제외·실패 경로, EPUB(22_font_subset.epub), 편집 탭 갱신
 *  18. Phase 23: 이미지 형식 바이트 판별(.jpg 이름의 PNG 표지), 커스텀 폰트 선택 복원 경합·미사용 폰트 미포함
 *  19. Phase 28: 설정 초기화 범위·이미지 추출 표지·일괄 패턴 다중 선택·간격 분할 목차 제목 방식
 *  20. Phase 29: 선택 정규식 3단계 파이프라인(후보 추출·오탐 필터·문맥/번호 연속성)·핵심 5종 프리셋·엄격 검증 토글
 *  21. Phase 30 (UI 정제 1단계): 미정의 클래스 0 · 단축키 단일 출처 · 토큰 대비 4.5:1 · 라벨·이름·랜드마크·표지 alt
 *  22. Phase 31 (UI 정제 2단계 — 성능): 스크립트 defer·순서 · 테마 선적용(theme-boot.js) · 목차 확인 화면 선반영 · 감지 Worker 기준 · 첫 화면 비활성 상태
 *  23. Phase 32 (UI 정제 3단계 — 디자인 축소): CSS 리터럴 0 · 무한 애니메이션 1 · 화면 이모지 0 → SVG 아이콘 · JS 인라인 스타일 → 클래스·hidden
 *  24. Phase 33 (UI 정제 4단계 — 정보 구조): 기본 경로만 펼침(분할 규칙·목차 편집·삽화 접기) · 데스크톱 2단 · 레이아웃 이동 방지
 *  25. Phase 34 (신뢰 기능): EPUB 구조 검사(생성 EPUB 통과 · 일부러 망가뜨린 11종 검출) · 실제 XHTML·CSS 미리보기 · 본문 정리 전후 비교
 *  36. 맞춤법 규칙 확장(어문 규범 근거 · 오탐 · 확인할 표현) · 목차 구조 보존 · 폴더 덮어쓰기(백업·검사·복원)
 *  34. 일괄 변환 맞춤법 토글(기본 켜짐·선택 기억) · 간격 분할이 켜져 있어도 목차 자동 분석
 *  33. EPUB 검수: 목차에 없는 챕터·순서·제목 불일치·화수·nav/NCX·빈/짧은·같은 본문·깨진 글자·EPUB2 구조 · 맞춤법 고친 EPUB
 *  31. Phase 40 (간격 분할 v2): 글자 수 기준 · 전체 최적화 · 파일 안 제목 찾기(번호 흐름·반복 구분선·머리줄·드문 빈 줄) — 정답을 아는 합성 원고로 정확도 하한
 *  30. Phase 39 (일괄 변환 편의): 제목 그대로·검색어만 정리·직접 고치기 · 표지 검색 결과가 실제 변환 표지로 · 표지 없는 파일 차례로 · 실패한 파일만 다시 · 완료 알림
 *  29. Phase 38 (일괄 변환 한 화면): 한 줄 드롭존 · 표지·공통 설정 접기(요약 줄) · 진행 막대는 변환 시작 후 · '확인 필요만' · 하단 바 상태
 *  28. Phase 37 (확인 패널): 놓친 줄 후보·제목 후보(목록·카운트다운 제외)·본문일 수 있는 줄 · 줄 → 정규식 · 좋아질 때만 적용
 *  27. Phase 36 (일괄 변환 원인 표시): 누락 의심 구간(가운데·앞·뒤)·번호 중복·문구·배지 아래 메모 줄
 *  26. Phase 35 (일괄 변환 사전 분석): 파일을 넣으면 목차 확인 없이 파일별 감지 배지 · 요약 · 대기열(중단·새 목록) · 확인 패널과 같은 판정
 */
'use strict';
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const ROOT    = path.resolve(__dirname, '..');
const FIX_DIR = path.join(__dirname, 'fixtures');
const GOLDEN  = path.join(__dirname, 'golden.json');
const OUT_DIR = path.join(__dirname, 'out');
const UPDATE  = process.argv.includes('--update');

let passed = 0;
const failures = [];
function check(name, cond, detail){
  if(cond) passed++;
  else failures.push(name + (detail ? '\n      ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── 브라우저 전역 최소 스텁 + 앱 스크립트 로드 ──
function makeAppContext(){
  const noop = () => {};
  const toasts = [];
  const ctx = {
    console, setTimeout, clearTimeout, setImmediate, TextDecoder, TextEncoder, Blob, URL, structuredClone,
    Toast: { info: m => toasts.push(['info', m]), warn: m => toasts.push(['warn', m]),
             success: m => toasts.push(['success', m]), error: m => toasts.push(['error', m]) },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                createElement: () => ({ style: {}, appendChild: noop, setAttribute: noop }),
                addEventListener: noop, body: { appendChild: noop } },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    navigator: { hardwareConcurrency: 4 },
    requestAnimationFrame: f => setTimeout(f, 0),
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  ctx.__toasts = toasts;
  return ctx;
}
function loadScript(ctx, file){
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
}

// ── Worker 소스를 별도 컨텍스트에서 실행하고 메시지 1회 왕복 ──
// extra: 추가 전역 객체 또는 (wctx) => 추가 전역 객체 (importScripts처럼 컨텍스트 참조가 필요한 경우)
function runWorker(src, message, extra = {}){
  return new Promise((resolve, reject) => {
    const msgs = [];
    const wctx = {
      console, setTimeout, clearTimeout, setImmediate, TextDecoder, TextEncoder, Blob, URL,
      postMessage(m){
        msgs.push(m);
        if(['DONE', 'done', 'ERROR', 'error'].includes(m.type)) resolve({ last: m, msgs });
      },
    };
    Object.assign(wctx, typeof extra === 'function' ? extra(wctx) : extra);
    wctx.self = wctx;
    vm.createContext(wctx);
    try{
      vm.runInContext(src, wctx, { filename: 'worker-src.js' });
      // 브라우저 postMessage처럼 ArrayBuffer를 Worker 렐름 객체로 복사 (JSZip의 instanceof 검사 통과용)
      const WAB = vm.runInContext('ArrayBuffer', wctx), WU8 = vm.runInContext('Uint8Array', wctx);
      const toRealm = v => {
        if(v instanceof ArrayBuffer){ const ab = new WAB(v.byteLength); new WU8(ab).set(new Uint8Array(v)); return ab; }
        if(Array.isArray(v)) return v.map(toRealm);
        if(v && typeof v === 'object'){ const o = {}; for(const k of Object.keys(v)) o[k] = toRealm(v[k]); return o; }
        return v;
      };
      Promise.resolve(wctx.onmessage({ data: toRealm(message) })).catch(reject);
    }catch(e){ reject(e); }
  });
}

async function main(){
  const app = makeAppContext();
  loadScript(app, 'spell.js');
  loadScript(app, 'parser.js');
  loadScript(app, 'epub-gen.js');
  const G = expr => vm.runInContext(expr, app);
  const splitChapters  = G('splitChapters');
  const bestPat        = G('bestPat');
  const buildTocTree   = G('buildTocTree');
  const parseSeries    = G('parseSeriesFromName');
  const workerSrc      = G('buildParserWorkerSource()');

  const fixtures = fs.readdirSync(FIX_DIR).filter(f => f.endsWith('.txt')).sort();
  const golden = UPDATE ? {} : JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  const treeShape = tree => tree.filter(n => n.children.length).map(n => n.label + ':' + n.children.length);

  // ═══ 1. 골든 + 2. Worker 동등성 ═══
  for(const f of fixtures){
    const raw = fs.readFileSync(path.join(FIX_DIR, f), 'utf8');
    const chapters = splitChapters(raw, '');
    const headings = chapters.map(c => c[0]);
    const tree = buildTocTree(headings.filter(h => h !== '서문').map(h => ({ label: h, heading: h, href: '#' })));
    const actual = { pattern: bestPat(raw).name || '', count: chapters.length, headings, tree: treeShape(tree) };

    if(UPDATE){ golden[f] = actual; }
    else{
      const exp = golden[f];
      check(`[골든] ${f} 등록 여부`, !!exp, 'golden.json에 없음 — npm run test:update 필요');
      if(exp){
        check(`[골든] ${f} 챕터 수`, exp.count === actual.count, `기대 ${exp.count} / 실제 ${actual.count}`);
        check(`[골든] ${f} 챕터 제목`, eq(exp.headings, actual.headings),
          `첫 차이: ${exp.headings.find((h, i) => h !== actual.headings[i]) ?? '(길이 차이)'}`);
        check(`[골든] ${f} 감지 패턴`, exp.pattern === actual.pattern, `기대 ${exp.pattern} / 실제 ${actual.pattern}`);
        check(`[골든] ${f} 계층 목차`, eq(exp.tree, actual.tree), `기대 ${exp.tree} / 실제 ${actual.tree}`);
      }
    }

    const w = await runWorker(workerSrc, { type: 'SPLIT', id: 1, payload: { raw, customPat: '' } });
    check(`[Worker] ${f} 응답 타입`, w.last.type === 'DONE', w.last.error);
    check(`[Worker] ${f} 결과 = 메인 스레드`, eq(w.last.result, chapters));
  }

  // 대용량(10만 줄+) — 실제 splitChaptersAsync 경로에 해당
  {
    const big = fixtures.slice(0, 4).map(f => fs.readFileSync(path.join(FIX_DIR, f), 'utf8')).join('\n').repeat(260);
    const lines = (big.match(/\n/g) || []).length;
    const t0 = Date.now();
    const main = splitChapters(big, '');
    const t1 = Date.now();
    const w = await runWorker(workerSrc, { type: 'SPLIT', id: 9, payload: { raw: big, customPat: '' } });
    check(`[Worker] 대용량 ${lines.toLocaleString()}줄 결과 = 메인 스레드`, w.last.type === 'DONE' && eq(w.last.result, main));
    check('[Worker] 대용량 진행률 메시지 발송', w.msgs.some(m => m.type === 'PROGRESS'));
    console.log(`  · 대용량 파싱 ${lines.toLocaleString()}줄 / ${main.length}챕터 / 메인 ${t1 - t0}ms`);
  }

  // 사용자 정의 패턴 경로
  {
    const raw = fs.readFileSync(path.join(FIX_DIR, '02_n_hwa_keywords.txt'), 'utf8');
    const pat = '^\\d+화$';
    const w = await runWorker(workerSrc, { type: 'SPLIT', id: 2, payload: { raw, customPat: pat } });
    check('[Worker] 사용자 패턴 결과 = 메인 스레드', eq(w.last.result, splitChapters(raw, pat)));
  }

  // ═══ 3. 단위 케이스 ═══
  const seriesCases = [
    ['전지적 독자 시점 3권.txt',               { series: '전지적 독자 시점', index: 3 }],
    ['[홍길동] 나 혼자 레벨업 제2권 각성.txt',  { series: '나 혼자 레벨업', index: 2 }],
    ['괴담 수집가_12권.txt',                   { series: '괴담 수집가', index: 12 }],
    ['Overlord Vol.4.txt',                     { series: 'Overlord', index: 4 }],
    ['검술명가 막내아들 @작가 5권.txt',         null],  // @작가 뒤 '5권'은 작가 쪽 → 제목엔 권 없음
    ['소설 1-3권 합본.txt',                    null],
    ['단편집.txt',                              null],
  ];
  for(const [name, exp] of seriesCases){
    const got = parseSeries(name);
    check(`[시리즈] ${name}`, eq(got, exp), `기대 ${JSON.stringify(exp)} / 실제 ${JSON.stringify(got)}`);
  }

  const T = hs => treeShape(buildTocTree(hs.map(h => ({ label: h, heading: h, href: '#' }))));
  check('[트리] 평면 목차 유지', eq(T(['1화', '2화', '3화']), []));
  check('[트리] 권 > 화', eq(T(['프롤로그', '1권', '1화', '2화', '2권', '3화']), ['1권:2', '2권:1']));
  check('[트리] N부 N화 합성 그룹', eq(T(['1부 1화', '1부 2화', '2부 1화']), ['1부:2', '2부:1']));
  check('[트리] 권만 나열(자식 없음) → 평면', eq(T(['1권', '2권', '3권']), []));
  check('[트리] 그룹 1개뿐 → 평면', eq(T(['1권', '1화', '2화']), []));
  check('[트리] Vol. 영문', eq(T(['Vol.1', 'Chapter 1', 'Vol.2', 'Chapter 2']), ['Vol.1:1', 'Vol.2:1']));
  check('[트리] 프롤로그는 최상위', buildTocTree([{label:'프롤로그',href:'#'},{label:'1권',href:'#'},{label:'1화',href:'#'},{label:'2권',href:'#'},{label:'2화',href:'#'}])[0].children.length === 0);

  // 파싱 보조 판별
  const matchHeading = G('_matchHeading'), isListItem = G('_isListItemLine');
  check('[파싱] 미리보기 매칭: 대괄호 제목 [1화]', matchHeading(/^\d+화(?:\s*.+)?$/i, '[1화] 시작'));
  check('[파싱] 미리보기 매칭: 전각 숫자 제１화', matchHeading(/^제\s*\d+\s*화(?:\s*.+)?$/, '제１화 시작'));
  check('[파싱] 번호 목록 연속 줄은 목록', isListItem(['준비물', '1. 검', '2. 방패'], 1));
  check('[파싱] 단독 번호 제목은 목록 아님', !isListItem(['', '1. 서막', ''], 1));
  check('[파싱] 제목 공백 보존', splitChapters('\n제1화 만남\n\n본문\n본문\n\n제2화 이별\n\n본문\n본문\n\n제3화 끝\n\n본문\n', '').some(c => c[0] === '제1화 만남'));

  // ═══ 3-2. 실전형 정확도 (사용자 예시 파일명 5종 — 복합 패턴·잡음) ═══
  //  기준: 파일명 화수 대비 본편 화수 오차 ≤ 5%, 제목 줄 정밀도·재현율 ≥ 98%
  {
    const { generate, SPECS } = require('./gen-realistic.js');
    const detectToc = G('detectToc'), parseRange = G('parseChapterRange');
    for(const spec of SPECS){
      const g = generate(spec);
      const lines = g.text.split('\n');
      const range = parseRange(g.fileName);
      const t0 = Date.now();
      const det = detectToc(lines, { range });
      const ms = Date.now() - t0;
      const truth = new Set(g.truth.map(t => t.line)), got = new Set(det.items.map(i => i.line));
      const tp = [...got].filter(l => truth.has(l)).length;
      const precision = tp / Math.max(1, got.size), recall = tp / Math.max(1, truth.size);
      const err = Math.abs(det.stats.errorRate);
      const short = spec.name.slice(0, 14);
      check(`[실전] ${short} 화수 범위 해석`, range && range.total === spec.range[1] - spec.range[0] + 1, JSON.stringify(range));
      check(`[실전] ${short} 오차 ≤ 5%`, err <= 0.05, `감지 ${det.stats.main} / 파일명 ${range.total} (${(det.stats.errorRate*100).toFixed(1)}%)`);
      check(`[실전] ${short} 정밀도 ≥ 98%`, precision >= 0.98, (precision*100).toFixed(1)+'%');
      check(`[실전] ${short} 재현율 ≥ 98%`, recall >= 0.98, (recall*100).toFixed(1)+'%');
      // 화수 정보가 없어도(파일명 범위 없이) 같은 품질
      const noRange = detectToc(lines, {});
      check(`[실전] ${short} 파일명 없이도 동일`, noRange.items.length === det.items.length);
      console.log(`  · ${short.padEnd(14)} 본편 ${det.stats.main}/${range.total} (${(det.stats.errorRate*100).toFixed(1)}%) · 정밀도 ${(precision*100).toFixed(1)}% · 재현율 ${(recall*100).toFixed(1)}% · ${ms}ms · ${det.name}`);
    }
    // 실전형 최대 파일(4만 줄)로 Worker 동등성 + 범위 옵션 전달
    const g = generate(SPECS[3]);
    const opts = { range: parseRange(g.fileName) };
    const w = await runWorker(workerSrc, { type: 'SPLIT', id: 7, payload: { raw: g.text, customPat: '', opts } });
    check('[실전] Worker 결과 = 메인 스레드 (범위 옵션 포함)', w.last.type === 'DONE' && eq(w.last.result, splitChapters(g.text, '', opts)));
  }

  // ═══ 3-3. 이전에 실패하던 형식 9종 ═══
  {
    const B = ['그는 걸었다.', '', '바람이 불었다.', '', '"괜찮아?"', '', '그녀가 물었다.'];
    const mk = (hs, body = B) => hs.map(h => h + '\n\n' + body.join('\n')).join('\n\n');
    const H = raw => splitChapters(raw, '').map(c => c[0]);
    const long = H(mk(['제1화 회귀한 마법사는 오늘도 도서관 지하에서 금서를 읽는다', '제2화 회귀한 마법사는 오늘도 도서관 지하에서 금서를 찾는다', '제3화 회귀한 마법사는 오늘도 도서관 지하에서 금서를 태운다', '제4화 짧은 제목']));
    check('[형식] 30자 넘는 긴 제목', long.length === 4, long.join(' / '));
    const digit = H(mk(['1화', '2화', '3화', '4화'], ['3년이 지났다.', '', '100명의 병사가 몰려왔다.', '', '2층으로 올라갔다.']));
    check('[형식] 숫자로 시작하는 본문 줄 무시', eq(digit, ['1화', '2화', '3화', '4화']), digit.join(' / '));
    const two = H(mk(['1화\n시작의 날', '2화\n두 번째 만남', '3화\n결전', '4화\n끝']));
    check('[형식] 두 줄 제목 결합', eq(two, ['1화 시작의 날', '2화 두 번째 만남', '3화 결전', '4화 끝']), two.join(' / '));
    const compact = H(['1화', '그는 걸었다.', '바람이 불었다.', '2화', '그는 걸었다.', '3화', '그녀가 물었다.', '4화', '끝이었다.'].join('\n'));
    check('[형식] 빈 줄 없는 TXT', compact.length === 4, compact.join(' / '));
    const hdrRaw = ['작품명', '', '1화 시작', '', ...B, '', '작품명', '', '2화 만남', '', ...B, '', '작품명', '', '3화 끝', '', ...B, '', '작품명', '', '4화 재회', '', ...B, '', '작품명', '', '5화 이별', '', ...B].join('\n');
    const hdr = splitChapters(hdrRaw, '');
    check('[형식] 반복 머리줄 제거', hdr.length === 5 && hdr.every(([, b]) => !b.includes('작품명')), hdr.map(c => c[0]).join(' / '));
    const mention = H(mk(['제1화 시작', '제2화 만남', '제3화 이별', '제4화 재회'], ['그는 말했다.', '', '1화', '', '라는 단어가 떠올랐다.']));
    check('[형식] 본문 속 \'1화\' 언급 무시', eq(mention, ['제1화 시작', '제2화 만남', '제3화 이별', '제4화 재회']), mention.join(' / '));
    const scenes = splitChapters(Array.from({ length: 30 }, () => Array(40).fill('그는 걸었다.').join('\n') + '\n\n***\n').join('\n'), '');
    check('[형식] 장면 구분자 경계 페이지 분할', scenes.length > 1 && scenes.every(([, b]) => !b.startsWith('***')), scenes.length + '페이지');
    const partsRaw = mk(['120화 (1)', '120화 (2)', '121화 (1)', '121화 (2)']);
    check('[형식] 같은 화 분할 인식', H(partsRaw).length === 4);
    const merged = splitChapters(partsRaw, '', { mergeParts: true }).map(c => c[0]);
    check('[형식] 같은 화 분할 합치기 옵션', eq(merged, ['120화', '121화']), merged.join(' / '));
    const kwRaw = ['프롤로그', '', ...B, '', '1화', '', ...B, '', '2화', '', ...B, '', '3화', '', ...B, '', '외전 1', '', ...B, '', '에필로그', '', ...B].join('\n');
    const detK = G('detectToc')(kwRaw.split('\n'), {});
    check('[형식] 미리보기에도 프롤로그·외전·에필로그', eq(detK.items.map(i => i.title), ['프롤로그', '1화', '2화', '3화', '외전 1', '에필로그']), detK.items.map(i => i.title).join(' / '));
    // 서문·본문 없는 제목 보존 (buildChaptersFromTocItems 경로)
    const lines2 = ['작품 소개', '', '1권', '1화', '본문', '', '2화', '본문'];
    const built = G('buildChaptersFromTocItems')(lines2, [{ line: 3, title: '1권', enabled: true }, { line: 4, title: '1화', enabled: true }, { line: 7, title: '2화', enabled: true }], null);
    check('[형식] 서문·본문 없는 제목 보존', eq(built.map(c => c[0]), ['서문', '1권', '1화', '2화']), built.map(c => c[0]).join(' / '));
    // 여러 파일: 파일 시작에 제목이 없으면 파일명이 제목
    const { text, fileBreaks } = G('joinTextsWithBreaks')(['본문 가', '본문 나', '본문 다'], ['001_시작.txt', '002_전개.txt', '003_결말.txt']);
    const fb = G('detectToc')(text.split('\n'), { fileBreaks });
    check('[형식] 파일 경계 → 파일명 제목', eq(fb.items.map(i => i.title), ['001_시작', '002_전개', '003_결말']), fb.items.map(i => i.title).join(' / '));
  }

  // ═══ 3-4. v3 이식 (917b27b → Phase 10 엔진) — 형식 3종 · 간격 분할 엔진 · 일괄 프리셋 ═══
  {
    const para = n => Array.from({ length: 6 }, (_, j) => `그는 ${n}번째 장면 ${j}에서 천천히 걸어갔다.`).join('\n');
    const noise = ['3장이 남았다', '10화를 봤다', '5회째 실패', '2막이 올랐다', '1: 0으로 끝났다', '12 - 3 = 9', '7장의 카드'];
    const mkN = (head, blank) => { let s = ''; for(let i = 1; i <= 30; i++){ const g = blank ? '\n\n' : '\n'; s += head(i) + g + para(i) + g + noise[i % noise.length] + g + para(i) + g; } return s; };
    const H = raw => splitChapters(raw, '').map(c => c[0]).filter(h => h !== '서문');
    for(const [label, head] of [['[N] 제목', i => `[${i}] 그날`], ['N - 제목', i => `${i} - 그날`], ['N: 제목', i => `${i}: 그날`], ['제N막', i => `제${i}막`]]){
      for(const blank of [true, false]){
        const h = H(mkN(head, blank));
        check(`[v3] ${label}${blank ? '' : ' (빈 줄 없음)'} 30화 · 본문 오탐 0`, h.length === 30 && !h.some(t => noise.includes(t)), h.length + '개: ' + h.filter(t => noise.includes(t)).join(', '));
      }
    }
    const ideo = H(Array.from({ length: 5 }, (_, i) => `제　${i + 1}　화\n\n${para(i)}`).join('\n\n'));
    check('[v3] 전각 공백 제목 → 일반 공백', ideo[0] === '제 1 화' && ideo.length === 5, ideo.join(' / '));

    // 간격 분할 엔진
    const computeIntervalSplit = G('computeIntervalSplit'), toCh = G('intervalItemsToChapters'), est = G('estimateIntervalTotal');
    const L = [], heads = [];
    for(let i = 1; i <= 40; i++){ heads.push(L.length); L.push(`${i}화`, ''); for(let k = 0; k < 20 + (i * 37) % 180; k++) L.push(`문장 ${i}-${k}이다.`); L.push(''); }
    const items = computeIntervalSplit(L, 40, { titleMode: 'number', titleTemplate: '제{N}화' });
    const starts = items.map(t => t.line - 1);
    check('[간격] 화수 = 제목 줄 수면 모든 경계가 제목 줄', items.length === 40 && starts.every((s, k) => s === heads[k]), starts.filter((s, k) => s !== heads[k]).length + '개 어긋남');
    check('[간격] 제목 템플릿', items[0].title === '제1화' && items[39].title === '제40화');
    const outCh = toCh(L, items);
    const nb = a => a.filter(l => String(l).trim()).length;
    check('[간격] Zero-Loss (원문 비공백 줄 = 출력)', nb(L) === outCh.reduce((s, c) => s + nb(c[1].split('\n')), 0) && outCh[0][0] === '제1화');
    const P = []; for(let i = 0; i < 3000; i++){ P.push(`문장 ${i}입니다.`); if(i % 7 === 6) P.push(''); }
    const pit = computeIntervalSplit(P, 25, { titleMode: 'number' });
    check('[간격] 제목 없는 원고 — 첫 화 1줄·단조 증가·화수', pit.length === 25 && pit[0].line === 1 && pit.every((t, k) => !k || t.line > pit[k - 1].line));
    check('[간격] 줄 수보다 큰 화수·빈 원문', computeIntervalSplit(['a', 'b', 'c'], 10).length === 3 && computeIntervalSplit([], 5).length === 0);
    check('[간격] 화수 추정: 파일명 범위 우선', est(P, '소설_1-277.txt') === 277);
    check('[간격] 화수 추정: 감지된 목차 수', est(L, '') === 40);
  }

  // ═══ 4. EPUB 빌드 ═══
  const JSZip = require('jszip');
  const jszipSrc = fs.readFileSync(require.resolve('jszip/dist/jszip.min.js'), 'utf8');
  const epubSrc = G("_buildWorkerSrc('jszip')");
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1×1 PNG (zlib로 즉석 생성 — 바이너리 픽스처 없이 표지·삽화 경로 검사)
  function tinyPng(){
    const zlib = require('zlib');
    const crc = buf => { let c, t = []; for(let n = 0; n < 256; n++){ c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
      let x = 0xFFFFFFFF; for(const b of buf) x = t[(x ^ b) & 0xFF] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.from([0,0,0,1, 0,0,0,1, 8, 2, 0, 0, 0]);
    const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(Buffer.from([0, 200, 100, 50]))), chunk('IEND', Buffer.alloc(0))]);
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.length);
  }

  async function buildEpubFor(fixture, meta){
    const raw = fs.readFileSync(path.join(FIX_DIR, fixture), 'utf8');
    const chapters = splitChapters(raw, '');
    const params = {
      // runWorker가 메시지를 Worker 렐름으로 복제하므로 Worker의 chapters.length=0 해제가 원본에 영향 없음
      title: meta.title, author: '테스트 작가', chapters, illMapMeta: [], useItalic: true, showChTitle: true,
      compressionLevel: 6, lang: 'ko', uid: 'urn:uuid:00000000-0000-4000-8000-000000000000',
      today: '2026-10-17', modified: '2026-10-17T00:00:00Z',
      publisher: meta.publisher || '', series: meta.series || '', seriesIndex: meta.seriesIndex || 0,
      description: meta.description || '', subjects: meta.subjects || [],
      removeBlankLines: false,
    };
    const imageData = meta.withImages
      ? { cover: { ab: tinyPng(), ext: 'png', mt: 'image/png' }, ills: [{ ab: tinyPng(), ext: 'png', mt: 'image/png', file_idx: 0 }] }
      : { cover: null, ills: [] };
    if(meta.withImages) params.illMapMeta = [{ idx: 2, pos: 'before', file_idx: 0 }];
    const w = await runWorker(epubSrc, { params, imageData, cssText: 'p{text-indent:1em}' },
      wctx => ({ importScripts(){ vm.runInContext(jszipSrc, wctx); } }));
    if(w.last.type !== 'done') throw new Error('EPUB Worker 실패: ' + w.last.message);
    const buf = Buffer.from(await w.last.blob.arrayBuffer());
    fs.writeFileSync(path.join(OUT_DIR, fixture.replace(/\.txt$/, '.epub')), buf);
    const zip = await JSZip.loadAsync(buf);
    const read = p => zip.file(p).async('string');
    return { zip, buf, opf: await read('OEBPS/content.opf'), nav: await read('OEBPS/nav.xhtml'), ncx: await read('OEBPS/toc.ncx'), chapters };
  }

  // 4-1. 기본 + 출판사 + 시리즈 + 계층 목차
  {
    const e = await buildEpubFor('08_volume_hier.txt', { title: '계층 테스트', publisher: '테스트 출판', series: '테스트 시리즈', seriesIndex: 2, description: '첫 줄 <b> & "따옴표"\n둘째 줄\u0008', subjects: ['판타지', '회귀 & 빙의'] });
    check('[EPUB] mimetype 첫 항목·무압축', e.buf.slice(30, 38).toString() === 'mimetype' && e.buf.readUInt16LE(8) === 0);
    check('[EPUB] container.xml OCF 네임스페이스', (await e.zip.file('META-INF/container.xml').async('string')).includes('xmlns="urn:oasis:names:tc:opendocument:xmlns:container"'));
    check('[EPUB] dcterms:modified 존재', /<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/.test(e.opf));
    check('[EPUB] dc:publisher 설정값 반영', e.opf.includes('<dc:publisher>테스트 출판</dc:publisher>'));
    check('[EPUB] 책 소개 dc:description — 줄바꿈 유지·XML 이스케이프·제어문자 제거', e.opf.includes('<dc:description>첫 줄 &lt;b&gt; &amp; &quot;따옴표&quot;\n둘째 줄</dc:description>'), (e.opf.match(/<dc:description>[\s\S]*?<\/dc:description>/) || [''])[0]);
    check('[EPUB] 장르 dc:subject 여러 개', e.opf.includes('<dc:subject>판타지</dc:subject>\n<dc:subject>회귀 &amp; 빙의</dc:subject>'));
    check('[EPUB] belongs-to-collection', e.opf.includes('<meta property="belongs-to-collection" id="series">테스트 시리즈</meta>'));
    check('[EPUB] group-position', e.opf.includes('<meta refines="#series" property="group-position">2</meta>'));
    check('[EPUB] calibre:series(_index)', e.opf.includes('<meta name="calibre:series" content="테스트 시리즈"/>') && e.opf.includes('<meta name="calibre:series_index" content="2"/>'));
    check('[EPUB] dc:identifier urn:uuid', e.opf.includes('<dc:identifier id="uid">urn:uuid:'));
    const navLabels = [...e.nav.matchAll(/<a href="[^"]+">([^<]*)<\/a>/g)].map(m => m[1]);
    const ncxLabels = [...e.ncx.matchAll(/<text>([^<]*)<\/text>/g)].map(m => m[1]).slice(1); // [0]=docTitle
    check('[EPUB] nav 목차 제목이 비어있지 않음', navLabels.length > 0 && navLabels.every(Boolean), `빈 제목 ${navLabels.filter(l => !l).length}개`);
    check('[EPUB] ncx 목차 제목이 비어있지 않음', ncxLabels.length > 0 && ncxLabels.every(Boolean));
    const tocNav = e.nav.split('epub:type="landmarks"')[0];   // ★ Phase 14: landmarks nav의 ol 제외
    check('[EPUB] nav 2단계 중첩 ol', (tocNav.match(/<ol>/g) || []).length === 4, `ol ${(tocNav.match(/<ol>/g) || []).length}개 (기대 4 = 최상위 1 + 권 3)`);
    check('[EPUB] ncx dtb:depth=2', e.ncx.includes('<meta name="dtb:depth" content="2"/>'));
    const orders = [...e.ncx.matchAll(/playOrder="(\d+)"/g)].map(m => +m[1]);
    check('[EPUB] ncx playOrder 1..N 연속', orders.every((o, i) => o === i + 1), orders.join(','));
    check('[EPUB] nav 항목 수 = 서문 제외 챕터 수', navLabels.length === e.chapters.filter(c => c[0] !== '서문').length);
  }
  // 4-2. 출판사·시리즈 미입력 → 태그 생략, 평면 목차
  {
    const e = await buildEpubFor('01_je_n_hwa.txt', { title: '평면 테스트' });
    check('[EPUB] 출판사 비우면 dc:publisher 생략', !e.opf.includes('<dc:publisher>'));
    check('[EPUB] 소개·장르 비우면 태그 생략', !e.opf.includes('dc:description') && !e.opf.includes('dc:subject'));
    check('[EPUB] 시리즈 비우면 컬렉션 메타 생략', !e.opf.includes('belongs-to-collection') && !e.opf.includes('calibre:series'));
    check('[EPUB] 평면 목차 ol 1개', (e.nav.split('epub:type="landmarks"')[0].match(/<ol>/g) || []).length === 1);
    check('[EPUB] 평면 ncx dtb:depth=1', e.ncx.includes('<meta name="dtb:depth" content="1"/>'));
    check('[EPUB] 서문도 읽기 순서·목차에 포함', />서문</.test(e.nav) && /<itemref idref="ch_0000"\/>/.test(e.opf));
    // 앱 UI용 CSS 토큰(var(--…))이 EPUB 본문·스타일로 새어 나가지 않았는지 (리더기는 앱 변수를 모름)
    const texts = await Promise.all(Object.keys(e.zip.files).filter(n => /\.(xhtml|css|opf|ncx)$/.test(n)).map(n => e.zip.file(n).async('string')));
    check('[EPUB] 앱 CSS 변수 미유출', texts.every(t => !t.includes('var(--')));
  }
  // 4-3. 표지 + 삽화
  {
    const e = await buildEpubFor('03_angle_hwa.txt', { title: '이미지 테스트', withImages: true });
    check('[EPUB] 표지 cover-image 속성', /<item id="cover_img" href="Images\/img_0000\.png" media-type="image\/png" properties="cover-image"\/>/.test(e.opf));
    check('[EPUB] 표지 페이지 스파인 첫 항목', /<spine toc="ncx">\n<itemref idref="cover_xhtml"\/>/.test(e.opf));
    check('[EPUB] 삽화 페이지 생성', !!e.zip.file('OEBPS/Text/ill_0000.xhtml'));
    check('[EPUB] 삽화는 목차에 미포함', !/삽화<\/a>/.test(e.nav) || /〈3화〉[^<]*삽화<\/a>/.test(e.nav));
  }
  // 4-4. 나머지 픽스처도 EPUB 생성 (CI epubcheck 대상)
  for(const f of ['02_n_hwa_keywords.txt', '09_part_hwa.txt', '11_no_pattern.txt']){
    const e = await buildEpubFor(f, { title: f });
    check(`[EPUB] ${f} 생성`, e.buf.length > 0);
    if(f === '09_part_hwa.txt'){
      // 합성 그룹 노드는 첫 자식과 같은 문서 → 같은 playOrder (NCX 규칙)
      const pts = [...e.ncx.matchAll(/playOrder="(\d+)"><navLabel><text>[^<]*<\/text><\/navLabel><content src="([^"]+)"/g)];
      const byHref = {};
      check('[EPUB] 같은 문서 navPoint는 같은 playOrder', pts.every(([, po, href]) => (byHref[href] ??= po) === po));
    }
  }

  // ── 5. 배포·보안 정적 검사 (Phase 9) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const html = read('index.html'), sw = read('sw.js'), mainJs = read('main.js'), ui = read('ui-state.js');
    // 5-1. index.html이 읽는 로컬 스크립트·스타일과 worker.js가 모두 SW 프리캐시 목록에 있어야 오프라인 동작
    const coreBlock = (sw.match(/const CORE_ASSETS = \[([\s\S]*?)\];/) || [])[1] || '';
    const cached = new Set([...coreBlock.matchAll(/'([^']+)'/g)].map(m => m[1].replace(/^\.\//, '')));
    const needed = [...html.matchAll(/<script src="([^"]+)"/g), ...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)]
      .map(m => m[1]).filter(u => !/^https?:/.test(u)).concat(['worker.js']);
    const missing = needed.filter(u => !cached.has(u));
    check('[배포] SW CORE_ASSETS가 index.html 로컬 자원을 모두 포함', missing.length === 0, missing.join(', '));
    // 5-2. 캐시 버전 문자열은 sw.js 한 곳에만 (main.js 하드코딩 금지)
    check('[배포] main.js에 캐시 버전 하드코딩 없음', !/novelepub-\d{4}-/.test(mainJs));
    check('[배포] sw.js에 캐시 전체 삭제 CHECK_CACHE 경로 없음', !/e\.data\.type === 'CHECK_CACHE'/.test(sw));
    // 5-3. 표지 검색 등 동적 외부 요청은 Cache-first 대상이 아님
    check('[배포] 외부 요청 Cache-first는 정적 자원 한정', /if \(_isStaticExternal\(url\)\) e\.respondWith/.test(sw));
    // 5-4. 전역 단축키 keydown 핸들러는 1개
    const kd = (mainJs.match(/document\.addEventListener\(\s*'keydown'/g) || []).length
             + (ui.match(/document\.addEventListener\(\s*'keydown'/g) || []).length;
    check('[UI] 전역 단축키 핸들러 단일화', kd === 1, `document keydown ${kd}개`);
    // 5-5. 챕터 제목이 들어가는 차트 툴팁은 innerHTML 미사용
    check('[보안] 목차 차트 툴팁 innerHTML 미사용', !/_tipEl\.innerHTML|Tip\w*\.innerHTML/.test(read('convert.js')));
    check('[보안] Toast/confirm은 _sanitizeHtml 경유', !/parseFromString\(msg/.test(read('core.js')) && /function _sanitizeHtml/.test(read('core.js')));
  }

  // ── 6. Phase 10 회귀 (본문 렌더링·목차 줄 범위 모델·삽화 매핑·성능·Worker 감지) ──
  {
    // 6-1. 본문 렌더링: 메인 스레드 = EPUB Worker (단일 소스) + 손실·오분류 없음
    const renderMain = G('renderBodyHtml');
    const wctx = { console }; wctx.self = wctx; vm.createContext(wctx);
    vm.runInContext(epubSrc.replace(/^importScripts\(.*\);$/m, ''), wctx);
    const cases = ['2층 [창고]', '6시 방향 [적]', '≪상태창≫', '【스킬】 화염', '[퀘스트 완료]', '웃음😀 𠀀한자', '단어 단어',
      'HP &amp; MP <강화>', '&lt;시스템&gt; 알림', '&#128512; ok', 'bad &#0; &#xD800;', '\uD800짝없음', '— 회상', 'a​b'];
    check('[렌더] 메인 스레드 = EPUB Worker', cases.every(c => renderMain(c) === wctx.renderBodyHtml(c)));
    const R = c => renderMain(c).trim();
    check('[렌더] 숫자로 시작해 ]로 끝나는 본문은 일반 문단', R('2층 [창고]') === '<p>2층 [창고]</p>' && R('6시 방향 [적]') === '<p>6시 방향 [적]</p>');
    check('[렌더] ≪≫ 상태창은 sysmsg', R('≪상태창≫').includes('sysmsg'));
    check('[렌더] 이모지·확장 한자 보존', R('웃음😀 𠀀한자') === '<p>웃음😀 𠀀한자</p>');
    check('[렌더] NBSP는 공백', R('단어 단어') === '<p>단어 단어</p>');
    check('[렌더] 엔티티+날것 < 혼재 → 모두 이스케이프', R('HP &amp; MP <강화>') === '<p>HP &amp; MP &lt;강화&gt;</p>');
    check('[렌더] 짝 없는 서로게이트 제거', R('\uD800짝없음') === '<p>짝없음</p>');
    check('[렌더] 무효 숫자 엔티티는 문자열로 안전 처리', R('bad &#0; &#xD800;') === '<p>bad &amp;#0; &amp;#xD800;</p>');
    // XHTML 파싱 가능 여부 (날것 <, & 없음)
    const xh = cases.map(R).join('');
    check('[렌더] 출력에 날것 < 또는 미이스케이프 & 없음', !/<(?!\/?(p|em)\b)/.test(xh) && !/&(?!(amp|lt|gt|quot|#\d+|#39);)/.test(xh));

    // 6-2. 목차 줄 범위 모델 — 순서 변경·떨어진 병합·분리·비활성·통계
    const L = ['머리말', '', '1화', 'A1', 'A2', '', '2화', 'B1', '', '3화', 'C1', 'C2', 'C3', '', '4화', 'D1'];
    const mk = () => [{ line: 3, title: '1화', enabled: true, num: 1, kind: 'ch' }, { line: 7, title: '2화', enabled: true, num: 2, kind: 'ch' },
                      { line: 10, title: '3화', enabled: true, num: 3, kind: 'ch' }, { line: 15, title: '4화', enabled: true, num: 4, kind: 'ch' }];
    const build = G('buildChaptersFromTocItems');
    app.S = { tocItems: mk() };
    let out = build(L, app.S.tocItems, null);
    check('[목차] 기본 조립 + 서문 meta', eq(out.map(c => c[0]), ['서문', '1화', '2화', '3화', '4화']) && out[0][2]?.pre === true && out[1][2]?.num === 1);
    const moved = mk(); moved.unshift(moved.splice(2, 1)[0]);   // 3화를 맨 앞으로
    out = build(L, moved, null);
    check('[목차] 드래그 순서 변경이 출력에 반영', eq(out.map(c => c[0]), ['서문', '3화', '1화', '2화', '4화']) && out[1][1] === 'C1\nC2\nC3');
    app.S = { tocItems: mk() };
    const res = G('_tocMergeItems')([0, 2]);   // 1화 + 3화 (떨어진 항목)
    out = build(L, app.S.tocItems, null);
    check('[목차] 떨어진 항목 병합 = 두 범위만 결합', res && eq(out.map(c => c[0]), ['서문', '1화 + 3화', '2화', '4화']) &&
      out[1][1] === 'A1\nA2\n\n3화\nC1\nC2\nC3' && out[2][1] === 'B1', JSON.stringify(out));
    check('[목차] 병합 원본 줄 번호 보존(분리용)', eq(app.S.tocItems[0]._mergedSources.map(s => s.line), [3, 10]));
    const stats = G('_recalcTocStats')(mk(), L, 50);
    check('[목차] 글자수 통계 = 줄 범위', eq(stats.map(t => t.bodyLen), [4, 2, 6, 2]), stats.map(t => t.bodyLen).join(','));
    check('[목차] 짧은 챕터 판정(마지막 제외)', eq(stats.map(t => t.suspicious), [true, true, true, false]));
    const dis = mk(); dis[1].enabled = false;
    out = build(L, dis, null);
    check('[목차] 비활성 항목 내용은 앞 챕터에 이어짐', out.find(c => c[0] === '1화')[1].includes('2화\nB1'));
    const dup = mk(); dup.push({ line: 7, title: '2화 중복', enabled: true });
    out = build(L, dup, null);
    check('[목차] 같은 줄 항목 중복 출력 없음', out.filter(c => c[1] === 'B1').length === 1);
    // 문단 정합 옵션은 조립 후 본문에 적용 (목차 줄 번호 무관)
    const pm = G('applyParagraphMerge')([['1화', '짧은 줄\n또 짧은 줄\n\n' + '긴 줄 '.repeat(10), { num: 1 }]]);
    check('[목차] 문단 정합 적용 + meta 유지', pm[0][1].startsWith('짧은 줄 또 짧은 줄') && pm[0][2]?.num === 1);

    // 6-3. Worker 미리보기 감지(DETECT) = 메인 스레드 detectToc
    const raw = fs.readFileSync(path.join(FIX_DIR, '02_n_hwa_keywords.txt'), 'utf8');
    const wd = await runWorker(workerSrc, { type: 'DETECT', id: 11, payload: { raw, opts: {} } });
    const md = G('detectToc')(raw.split('\n'), {});
    check('[Worker] DETECT 결과 = 메인 스레드', wd.last.type === 'DONE' && eq(wd.last.result.items, md.items) && eq(wd.last.result.dropLines, md.dropLines));

    // 6-4. 성능: 패턴 없는 대용량 TXT (이전 8~11초)
    const big = Array.from({ length: 200000 }, (_, i) => i % 7 ? '그는 천천히 고개를 들어 하늘을 바라보았다. 바람이 불었다 ' + (i % 13) : '').join('\n');
    const t0 = Date.now(); splitChapters(big, ''); const ms = Date.now() - t0;
    check('[성능] 패턴 없는 20만 줄 감지 < 4초', ms < 4000, ms + 'ms');
    console.log(`  · 패턴 없는 20만 줄 감지 ${ms}ms`);

    // 6-5. EPUB 삽화 매핑: 순번은 서문 제외 · 화 번호는 감지 번호(meta.num) · 키워드는 원문 기준
    const chs = [['서문', '소개글', { pre: true }], ['제1부 1화', '첫 화 & 시작', { num: 1 }], ['제2부 15화', '열다섯', { num: 15 }], ['외전', '외전 본문', { num: null }]];
    const params = { title: '삽화', author: 'a', chapters: chs, useItalic: true, showChTitle: true, compressionLevel: 1, lang: 'ko',
      uid: 'urn:uuid:00000000-0000-4000-8000-000000000001', today: '2026-10-17', modified: '2026-10-17T00:00:00Z',
      illMapMeta: [{ idx: 0, pos: 'before', file_idx: 0 }, { ch: 15, pos: 'after', file_idx: 1 }, { kw: '& 시작', pos: 'after', file_idx: 2 }] };
    const imageData = { cover: null, ills: [0, 1, 2].map(i => ({ ab: tinyPng(), ext: 'png', mt: 'image/png', file_idx: i })) };
    const we = await runWorker(epubSrc, { params, imageData, cssText: '' }, w => ({ importScripts(){ vm.runInContext(jszipSrc, w); } }));
    check('[EPUB] 삽화 Worker 성공', we.last.type === 'done', we.last.message);
    if(we.last.type === 'done'){
      const z = await JSZip.loadAsync(Buffer.from(await we.last.blob.arrayBuffer()));
      const opf = await z.file('OEBPS/content.opf').async('string');
      const spine = [...opf.matchAll(/<itemref idref="([^"]+)"\/>/g)].map(m => m[1]);
      check('[EPUB] 01.jpg → 서문이 아닌 첫 챕터 앞', eq(spine, ['ch_0000', 'ill_0000', 'ch_0001', 'ill_0001', 'ch_0002', 'ill_0002', 'ch_0003']) ||
        eq(spine.slice(0, 3), ['ch_0000', 'ill_0000', 'ch_0001']), spine.join(','));
      const ill1 = await z.file('OEBPS/Text/ill_0001.xhtml').async('string');
      const ill2 = await z.file('OEBPS/Text/ill_0002.xhtml').async('string');
      check('[EPUB] 화 번호 15 → \'제2부 15화\' (첫 숫자 2가 아님)', ill1.includes('<title>제1부 1화 삽화</title>') ? ill2.includes('제2부 15화') : ill1.includes('제2부 15화'));
      check('[EPUB] 키워드 매칭은 원문 기준(& 포함)', spine.indexOf('ch_0001') >= 0 && spine[spine.indexOf('ch_0001') + 1] && spine[spine.indexOf('ch_0001') + 1].startsWith('ill_'));
      // 중앙 디렉터리에서 이미지 항목의 압축 방식(0=STORE) 확인
      const zbuf = Buffer.from(await we.last.blob.arrayBuffer());
      const methods = {};
      for(let o = zbuf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); o >= 0; o = zbuf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), o + 4)){
        const nameLen = zbuf.readUInt16LE(o + 28);
        methods[zbuf.slice(o + 46, o + 46 + nameLen).toString()] = zbuf.readUInt16LE(o + 10);
      }
      const imgs = Object.keys(methods).filter(n => n.startsWith('OEBPS/Images/') && !n.endsWith('/'));
      check('[EPUB] 이미지는 재압축 없이 STORE', imgs.length === 3 && imgs.every(n => methods[n] === 0), JSON.stringify(methods));
      check('[EPUB] 본문은 DEFLATE', methods['OEBPS/Text/chapter_0001.xhtml'] === 8);
      const ch1 = await z.file('OEBPS/Text/chapter_0001.xhtml').async('string');
      check('[EPUB] XHTML xml:lang', ch1.includes('xml:lang="ko"'));
    }

    // 6-6. 정적 검사 — 상태·저장·배포
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const core = read('core.js'), settings = read('settings.js'), html = read('index.html'), sw = read('sw.js');
    const setBody = ((core.match(/function set\(patch\) \{([\s\S]*?)\n    \}/) || [])[1] || '').replace(/\/\/.*$/gm, '');
    check('[상태] StateManager.set이 기존 배열을 비우지 않음', setBody && !/\.length\s*=\s*0/.test(setBody));
    check('[저장] idbSet은 await + onabort 처리', /async function idbSet[\s\S]*?await new Promise[\s\S]*?tx\.onabort/.test(settings));
    check('[보안] JSZip SRI integrity', /jszip\.min\.js" integrity="sha512-[A-Za-z0-9+/=]+" crossorigin="anonymous"/.test(html));
    // ★ Phase 15: JSZip 로컬 배포 + 버전 단위 원자적 캐시 (이전 검사: CDN JSZip CORS 프리캐시)
    const { assetHash, currentVersion } = require('./stamp-sw.js');
    check('[배포] SW CACHE_VERSION = 앱 자산 해시 (다르면 npm run stamp)', currentVersion(sw) === assetHash(sw), `sw.js ${currentVersion(sw)} / 계산 ${assetHash(sw)}`);
    // ★ Phase 21: addAll 대신 직접 받아 리디렉트 흔적을 지운 뒤 저장 — 하나라도 실패하면 새 캐시 삭제 후 설치 실패 (원자성 유지)
    check('[배포] SW 설치는 전체 성공 시에만 (Promise.all + cache:reload, 실패 시 새 캐시 삭제)', /await Promise\.all\(CORE_ASSETS\.map\(async u => \{/.test(sw) && /new Request\(u, \{ cache: 'reload' \}\)/.test(sw) &&
      /if \(!resp\.ok\) throw new Error/.test(sw) && /catch \(err\) \{\s*await caches\.delete\(CACHE_NAME\);\s*throw err;/.test(sw) && !/allSettled/.test(sw));
    check('[배포] 로컬 자원은 버전 캐시에서만 응답 (파일별 재검증 없음)', /_cacheFirstLocal/.test(sw) && !/_conditionalSWR|_revalidate/.test(sw));
    const libJs = fs.readFileSync(path.join(ROOT, 'lib/jszip.min.js'));
    const sri = 'sha512-' + require('crypto').createHash('sha512').update(libJs).digest('base64');
    check('[배포] JSZip 로컬 파일 = index.html SRI 해시', html.includes('src="lib/jszip.min.js" integrity="' + sri + '"'));
    const swAssets = (sw.match(/const CORE_ASSETS = \[([\s\S]*?)\];/) || [])[1] || '';
    check('[배포] JSZip CDN 의존 제거 (index.html 스크립트·SW 프리캐시·EPUB Worker)', !/<script src="https?:\/\/[^"]*jszip/.test(html) && !/https?:/.test(swAssets) && /const jszipUrl  = new URL\('lib\/jszip\.min\.js', document\.baseURI\)\.href;/.test(read('epub-gen.js')));
    const defs = ['parser.js', 'convert.js', 'main.js'].map(f => (read(f).match(/defineProperty\(window,\s*'_autoSplitActive'/g) || []).length);
    check('[구조] window._autoSplitActive 정의 1곳', defs.reduce((a, b) => a + b, 0) === 1, defs.join('/'));
  }

  const readRoot = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  // 스타일 블록 범위: 표식부터 다음 '★ Phase' 블록 주석 전까지 (이후 Phase 규칙이 섞이지 않도록)
  const cssBlock = (css, tag) => { const st = css.indexOf(tag); if(st < 0) return ''; const nx = css.indexOf('/* ★ Phase', st + tag.length); return css.slice(st, nx < 0 ? css.length : nx); };
  // 앱 파일에서 최상위 function/const 선언 하나를 원문 그대로 잘라냄 (DOM 의존 파일을 통째로 로드하지 않기 위함)
  const extract = (src, name) => {
    const m = new RegExp('(?:^|\\n)((?:async\\s+)?function\\s+' + name + '\\s*\\(|const\\s+' + name + '\\s*=)').exec(src);
    if(!m) throw new Error('선언을 찾지 못함: ' + name);
    const start = m.index + (m[0].startsWith('\n') ? 1 : 0);
    const body = start + m[1].length;
    // 한 줄짜리 const (객체·배열 리터럴이 아님) → 줄 끝까지
    if(m[1].startsWith('const') && !/^\s*[{[]/.test(src.slice(body, body + 8))) return src.slice(start, src.indexOf('\n', start));
    // 함수는 매개변수 기본값(opts={})의 중괄호를 건너뛰고 ') {' 뒤 본문부터
    const pm = m[1].startsWith('const') ? null : /\)\s*\{/.exec(src.slice(body));
    let i = pm ? body + pm.index + pm[0].length - 1 : src.indexOf('{', body), depth = 0;
    for(; i < src.length; i++){ if(src[i] === '{') depth++; else if(src[i] === '}' && --depth === 0) break; }
    return src.slice(start, i + 1) + (m[1].startsWith('const') ? ';' : '');
  };
  const sandbox = (file, names, extra = {}) => {
    const c = Object.assign({ console, TextDecoder, URL, btoa, Buffer }, extra);
    vm.createContext(c);
    const src = readRoot(file);
    vm.runInContext(names.map(n => extract(src, n)).join('\n'), c, { filename: file + ':extract' });
    return c;
  };


  // ── 7. Phase 12 회귀 (테스트 밖 경로에서 발견된 버그: 폰트·인코딩·URL 표지·Gemini·편집) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    // 7-1. 커스텀 폰트 — base64가 표준 인코딩과 바이트 단위로 일치 (이전: 8192바이트 청크마다 중간 '=' 패딩)
    const S1 = sandbox('settings.js', ['_FONT_FORMATS', '_B64_CHUNK', '_bytesToBase64', '_isValidFontFace', '_safeFontName']);
    const lens = [0, 1, 2, 3, 8189, 8190, 8191, 8192, 20000, 100003];
    const b64ok = lens.every(n => { const b = new Uint8Array(n).map((_, i) => (i * 131 + 7) & 255);
      return vm.runInContext('_bytesToBase64', S1)(b) === Buffer.from(b).toString('base64'); });
    check('[폰트] base64 청크 인코딩 = 표준 base64 (0~100KB)', b64ok);
    const face = fmt => '@font-face{font-family:"X";src:url("data:font/ttf;base64,' + Buffer.from(new Uint8Array(30000).fill(9)).toString('base64') + '") format("' + fmt + '");}\n';
    const isValid = vm.runInContext('_isValidFontFace', S1);
    let broken = ''; for(let i = 0; i < 30000; i += 8192) broken += Buffer.from(new Uint8Array(Math.min(8192, 30000 - i)).fill(9)).toString('base64');
    check('[폰트] 정상 @font-face 검증 통과', isValid(face('truetype')) && isValid(face('woff2')));
    check('[폰트] 이전 버전 손상 데이터·format("ttf") 감지', !isValid(face('ttf')) &&
      !isValid('@font-face{font-family:"X";src:url("data:font/truetype;base64,' + broken + '") format("truetype");}'));
    check('[폰트] 폰트 이름의 따옴표·역슬래시 제거', vm.runInContext('_safeFontName', S1)('나눔"명조\\체') === '나눔명조체');
    check('[폰트] format()은 표준 키워드 사용', !/format\("'\+ext\+'"\)/.test(read('settings.js')) && /format\("'\+fontInfo\.fmt\+'"\)/.test(read('settings.js')));

    // 7-2. 인코딩 감지 (단일 소스) — UTF-16 무BOM·UTF-8·EUC-KR
    const C1 = sandbox('convert.js', ['_countChar', '_detectUtf16NoBom', '_detectEncodingFromAB', '_sliceBounds', '_nextEolByte', '_prevEolByte', '_normalizeEOL', '_withCacheBust', '_parseHttpUrl']);
    const det = buf => vm.runInContext('_detectEncodingFromAB', C1)(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const ko = ('제1화 시작\n그는 문을 열었다. "누구세요?" 대답이 없었다.\n' ).repeat(80);
    const le = Buffer.from(ko, 'utf16le');
    const be = Buffer.from(le); be.swap16();
    // EUC-KR 바이트: 가(B0A1) 나(B3AA) 다(B4D9) + 공백·줄바꿈
    const euc = Buffer.from(Array.from({ length: 600 }, (_, i) => i % 7 === 6 ? [0x0A] : i % 4 === 3 ? [0x20] : [[0xB0,0xA1],[0xB3,0xAA],[0xB4,0xD9]][i % 3]).flat());
    check('[인코딩] BOM 없는 UTF-16LE 감지', det(le) === 'utf-16le');
    check('[인코딩] BOM 없는 UTF-16BE 감지', det(be) === 'utf-16be');
    check('[인코딩] UTF-8 한글은 UTF-8', det(Buffer.from(ko, 'utf8')) === 'utf-8');
    check('[인코딩] EUC-KR 바이트는 euc-kr', det(euc) === 'euc-kr');
    check('[인코딩] worker.js 감지 복사본 제거', !/function detectEncoding/.test(read('worker.js')));
    check('[인코딩] 파일 목록 감지는 앞 64KB만 읽음', /fileToAB\(file\.slice\(0,65536\)\)/.test(read('convert.js')));

    // 7-3. 슬라이스 경계 — EUC-KR은 줄 단위, UTF-16은 짝수 오프셋, UTF-8은 문자 시작
    const bounds = vm.runInContext('_sliceBounds', C1);
    const [es, ee] = bounds(euc, 5, 200, 0, 10000, 'euc-kr', 4);
    const eucTxt = new TextDecoder('euc-kr').decode(euc.subarray(es, ee));
    check('[슬라이스] EUC-KR 중간 시작도 깨진 글자 없음', es > 0 && euc[es - 1] === 0x0A && !eucTxt.includes('\ufffd'));
    const [us] = bounds(le, 3, 101, 0, 10000, 'utf-16le', 4);
    check('[슬라이스] UTF-16 짝수 오프셋 정렬', us % 2 === 0);
    const u8 = Buffer.from('가나다라마바사', 'utf8');
    const [s8, e8] = bounds(u8, 1, 8, 0, u8.length, 'utf-8', 4);
    check('[슬라이스] UTF-8 연속 바이트 건너뜀', !new TextDecoder().decode(u8.subarray(s8, e8)).includes('\ufffd'));

    // 7-3b. ★ Phase 25: 줄바꿈 정규화 — CR 단독(구형 Mac)·CRLF·혼합 → LF
    const eol = vm.runInContext('_normalizeEOL', C1);
    check('[줄바꿈] CR 단독 → LF', eol('1화 시작\r\r본문\r2화 다음') === '1화 시작\n\n본문\n2화 다음');
    check('[줄바꿈] CRLF → LF (CR 중복 없음)', eol('1화\r\n\r\n본문\r\n') === '1화\n\n본문\n');
    check('[줄바꿈] 혼합 줄바꿈 통일', eol('a\r\nb\rc\nd') === 'a\nb\nc\nd');
    const lfOnly = '1화\n본문\n';
    check('[줄바꿈] LF 전용은 그대로 (같은 문자열)', eol(lfOnly) === lfOnly);
    check('[줄바꿈] fileToText·readFileSlice 출구에서 정규화',
      /text = _normalizeEOL\(text\);\s*_textCacheSet\(file, text\);/.test(read('convert.js')) &&
      /res\(_normalizeEOL\(text\)\)/.test(read('convert.js')));
    const eucCr = Buffer.from(Array.from(euc).map(b => b === 0x0A ? 0x0D : b));
    const [cs, ce] = bounds(eucCr, 5, 200, 0, 10000, 'euc-kr', 4);
    const eucCrTxt = new TextDecoder('euc-kr').decode(eucCr.subarray(cs, ce));
    check('[슬라이스] CR 단독 EUC-KR도 줄 단위 동기화', cs > 0 && eucCr[cs - 1] === 0x0D && !eucCrTxt.includes('\ufffd'));

    // 7-3c. ★ Phase 26: 이전 작업 복원 확인 끄기 옵션
    const htmlSR = read('index.html'), convSR = read('convert.js'), setSR = read('settings.js'), uiSR = read('ui-state.js');
    check('[작업복원] 설정 토글 존재·기본 켜짐', /id="optSessionRestore" data-input-action="saveSessionRestore" checked/.test(htmlSR));
    check('[작업복원] 저장·복원 (저장값 없으면 켜짐)', /sessionRestore:document\.getElementById\('optSessionRestore'\)\?\.checked!==false/.test(setSR) && /sr\.checked=s\.sessionRestore!==false/.test(setSR));
    check('[작업복원] 끄면 확인 팝업·자동 저장 생략', /if\(!_sessionRestoreEnabled\(\)\)\{ SettingsDB\.remove\(_SESSION_KEY\)/.test(convSR) && /if\(!_sessionRestoreEnabled\(\)\) return;/.test(convSR));
    check('[작업복원] 토글 액션 연결', /saveSessionRestore: \(\) => \{ typeof onSessionRestoreToggle==='function'&&onSessionRestoreToggle\(\); \}/.test(uiSR) && /function onSessionRestoreToggle\(\)/.test(convSR));

    // 7-3d. ★ Phase 27: 변환 화면 폰트 선택 — #cssFont 거울
    const htmlCF = read('index.html'), uiCF = read('ui-state.js'), setCF = read('settings.js');
    check('[변환폰트] 변환 화면 선택 상자 존재', /<select id="convFont" class="opt-select u-flex-1" data-input-action="pickConvFont"><\/select>/.test(htmlCF) && htmlCF.indexOf('id="convFont"') < htmlCF.indexOf('id="page-settings"'));
    check('[변환폰트] 커스텀 폰트 업로드는 설정에만', (htmlCF.match(/id="fontDrop"/g) || []).length === 1 && htmlCF.indexOf('id="fontDrop"') > htmlCF.indexOf('id="page-settings"'));
    check('[변환폰트] 목록 복제·id 제거·값 동기화', /function syncConvFont\(\)/.test(uiCF) && /removeAttribute\?\.\('id'\)/.test(uiCF) && /dst\.value=src\.value;/.test(uiCF));
    check('[변환폰트] 선택 → #cssFont 반영 + 저장', /src\.value=el\.value;[\s\S]{0,200}saveUserPrefs\(\)[\s\S]{0,120}saveCssSettings\(\)/.test(uiCF) && /pickConvFont: \(el\) =>/.test(uiCF));
    check('[변환폰트] 목록 재생성·요약 갱신 때 동기화', /typeof syncConvFont==='function'&&syncConvFont\(\);\n\}/.test(setCF) && /typeof syncConvFont==='function'&&syncConvFont\(\);\n  updateMiniReader/.test(uiCF));

    // 7-4. URL 표지 — 기존 쿼리 보존·http(s)만 허용·inline onclick 주입 제거
    const bust = vm.runInContext('_withCacheBust', C1)('https://img.cdn.com/a.jpg?type=w500');
    check('[URL표지] 캐시 우회 쿼리가 기존 쿼리를 깨지 않음', bust.split('?').length === 2 && bust.includes('type=w500') && /[&]_nvt=\d+/.test(bust));
    const P = vm.runInContext('_parseHttpUrl', C1);
    check('[URL표지] http(s)만 허용', !P('javascript:alert(1)') && !P('httpx://a.com') && !!P("https://a.com/x'y.jpg"));
    const conv = read('convert.js');
    check('[URL표지] URL을 inline onclick에 넣지 않음', !/window\.open\('\$\{url\}'/.test(conv) && !/url\+'\?'\+\(Date\.now\(\)\)/.test(conv));
    check('[URL표지] 암묵 전역 event 미사용 + 버튼 전달', !/const btn=event\.target;/.test(conv) && /applyCoverUrl\(el\.dataset\.inp,el\.dataset\.thumb,el\.dataset\.name,el\.dataset\.mode,el\)/.test(read('ui-state.js')));
    check('[URL표지] canvas 실패 시 이미지 프록시 체인 경유', /typeof _fetchImgBlob==='function'/.test(conv));

    // 7-5. Gemini — 종료 모델 제거·키는 헤더로·요청 취소 연결
    const st = read('settings.js');
    const models = (st.match(/const GEMINI_MODELS = \[([\s\S]*?)\];/) || [])[1] || '';
    check('[Gemini] 서비스 종료 모델 미사용', models && !/gemini-(2\.0|1\.5)-/.test(models));
    check('[Gemini] API 키는 URL이 아닌 헤더', !/generateContent\?key=/.test(st) && /'x-goog-api-key':apiKey/.test(st));
    check('[Gemini] fetch에 AbortSignal 연결', /body,signal\}\)/.test(st) && /_askGeminiForPattern\(apiKey, include, exclude, abortCtrl\.signal\)/.test(st));
    check('[Gemini] 모델 없음은 할당량 초과와 구분', /'model_unavailable'/.test(st));

    // 7-6. EPUB CSS 다크 모드 — 글자색만 지정하면 다크 배경을 강제하지 않음
    const cssWith = vals => {
      const c = makeAppContext();
      c.document.getElementById = id => (id in vals ? { value: vals[id], checked: false } : null);
      vm.runInContext(read('epub-gen.js'), c, { filename: 'epub-gen.js' });
      return vm.runInContext('buildCss()', c);
    };
    check('[CSS] 색 미지정 시 다크 모드 기본색 유지', /prefers-color-scheme:dark\)\{body\{background-color:#1a1208;color:#e8d8c4;\}\}/.test(cssWith({})));
    check('[CSS] 글자색만 지정하면 다크 모드 배경 강제 안 함', !/prefers-color-scheme/.test(cssWith({ cssTextColor: '#333333' })));

    // 7-7. EPUB 편집 — OPF 경로(container.xml)·dcterms:modified 갱신·mimeType
    const ed = read('edit.js');
    const EC = sandbox('edit.js', ['_epubOpfPath', '_touchOpfModified']);
    const opf3 = '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata><meta property="dcterms:modified">2020-01-01T00:00:00Z</meta></metadata></package>';
    const opf3n = opf3.replace(/<meta property[^/]+\/meta>/, '');
    const opf2 = '<package version="2.0"><metadata></metadata></package>';
    const z = new JSZip();
    z.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>');
    z.file('OPS/book.opf', opf3); z.file('OPS/x.opf', opf2); z.file('OPS/n.opf', opf3n);
    check('[편집] OPF 경로는 container.xml rootfile', await vm.runInContext('_epubOpfPath', EC)(z) === 'OPS/book.opf');
    const touch = vm.runInContext('_touchOpfModified', EC);
    await touch(z, 'OPS/book.opf'); await touch(z, 'OPS/x.opf'); await touch(z, 'OPS/n.opf');
    const t3 = await z.file('OPS/book.opf').async('string'), t2 = await z.file('OPS/x.opf').async('string'), tn = await z.file('OPS/n.opf').async('string');
    check('[편집] dcterms:modified 갱신 (EPUB3)', !t3.includes('2020-01-01') && /dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ</.test(t3));
    check('[편집] dcterms:modified 없으면 추가, EPUB2는 그대로', /dcterms:modified">\d{4}-/.test(tn) && t2 === opf2);
    check('[편집] EPUB 결과 Blob mimeType 지정', (ed.match(/newZip\.generateAsync\(\{type:'blob',(?!mimeType)/g) || []).length === 0);
  }

  // ── 8. Phase 13 — 본문 정리 · 장면 구분선 · 검수 리포트 · 인코딩 직접 지정 ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const clean = G('applyTextCleanup'), hw = G('detectHardWrap'), sym = G('normalizeSymbolsLine'), review = G('buildTocReview');
    const body = (...ls) => ls.join('\n');

    // 8-1. 잡음 줄 제외
    const story = '그는 친구에게 이 식당을 추천했다. 오래된 집이었지만 음식 맛만큼은 누구에게나 자신 있게 권할 수 있었다. 그날도 사람이 많았다.';
    const ch = [['1화', body('작가의 말', '첫 줄', story, '선작과 추천 부탁드립니다!', 'https://example.com/novel/123', '[공지] 다음 주는 휴재합니다', '※ 무단 전재 금지', '중간 줄', '마지막 본문', '', '작가의 말', '감사합니다 여러분', '다음 화도 기대해 주세요')]];
    const r1 = clean(ch, { noise: true, noisePresets: ['author', 'promo', 'url', 'notice'], noiseCustom: '^※' }).chapters[0][1].split('\n');
    check('[정리] 잡음 줄(선작 부탁·URL·공지·사용자 정규식) 제거', !r1.some(l => /선작과|example\.com|\[공지\]|※/.test(l)));
    check('[정리] 뒤쪽 절반 작가의 말부터 끝까지 제거, 앞쪽 머리줄·본문 속 추천 문장은 유지', !r1.includes('감사합니다 여러분') && r1[0] === '작가의 말' && r1.includes(story) && r1.includes('마지막 본문'));
    const off = [['1화', 'a']];
    check('[정리] 옵션이 모두 꺼져 있으면 원본 그대로', clean(off, {}).chapters === off);

    // 8-2. 줄바꿈 병합 — 글자 수 고정(30자) / 단어 경계 줄바꿈 / 일반 원고 미감지
    const words = ['오래된', '골목을', '지나', '낡은', '서점', '앞에서', '그는', '잠시', '멈춰', '섰다가', '조용히', '문을', '밀고', '들어갔고', '먼지', '냄새가', '코끝을', '스쳤다'];
    const paras = Array.from({ length: 40 }, (_, i) => '그날 밤 ' + (i + 1) + '번째 ' + Array.from({ length: 12 + (i % 5) }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(' ') + '.');
    const charWrap = paras.map(p => p.match(/.{1,30}/g).join('\n')).join('\n\n');
    const w1 = hw([charWrap.split('\n')]);
    const m1 = clean([['1화', charWrap]], { hardWrap: true });
    check('[정리] 30자 고정 줄바꿈 감지(글자 단위)', w1 && w1.width === 30 && w1.charWrap === true);
    check('[정리] 글자 단위 줄바꿈 병합 = 원래 문단', m1.chapters[0][1].split('\n').filter(Boolean).join('|') === paras.join('|'));
    const wordWrap = paras.map(p => { const out = []; let cur = ''; for(const w of p.split(' ')){ if((cur + ' ' + w).trim().length > 30){ out.push(cur.trim()); cur = w; } else cur += ' ' + w; } out.push(cur.trim()); return out.join('\n'); }).join('\n\n');
    const m2 = clean([['1화', wordWrap]], { hardWrap: true });
    check('[정리] 단어 경계 줄바꿈 병합 = 원래 문단 (공백 복원)', m2.stats.wrapInfo && m2.stats.wrapInfo.charWrap === false && m2.chapters[0][1].split('\n').filter(Boolean).join('|') === paras.join('|'));
    const mergeHW = G('_mergeHardWrapLines'), famsHW = G('_tocFamilies()');
    const ell = mergeHW(['그는 한참 동안 아무 말도 하지 않고 창밖만 바라보았다.', '.. 그리고 고개를 저었다.', '', '오래 기다린 끝에 마침내 그녀가 입을 열었다 하지만...', '그 말은 끝내 이어지지 않았다.'], { width: 30, charWrap: true }, famsHW)[0];
    check('[정리] 말줄임표가 줄 끝·줄 앞에서 잘려도 한 문단으로', ell[0] === '그는 한참 동안 아무 말도 하지 않고 창밖만 바라보았다... 그리고 고개를 저었다.' && ell[2] === '오래 기다린 끝에 마침내 그녀가 입을 열었다 하지만...그 말은 끝내 이어지지 않았다.');
    const normal = fs.readFileSync(path.join(FIX_DIR, '01_je_n_hwa.txt'), 'utf8');
    check('[정리] 일반 원고는 고정 폭 줄바꿈으로 감지하지 않음', hw([normal.split('\n')]) === null);

    // 8-3. 기호 정리
    check('[정리] 말줄임표 통일 (공백 보존)', sym('그래... 알았어') === '그래… 알았어' && sym('음. . .') === '음…' && sym('......') === '……' && sym('‥') === '…');
    check('[정리] 둥근 따옴표·「」 변환, 영어 아포스트로피 유지', sym('"안녕" 그가 말했다', 'curly') === '“안녕” 그가 말했다' && sym('「네」', 'curly') === '“네”' && sym("don't", 'curly') === "don't");
    check('[정리] 곧은 따옴표 변환', sym('“네” 『책』', 'straight') === '"네" \'책\'');
    check('[정리] 숫자 목록·소수점은 그대로', sym('1. 2. 3.') === '1. 2. 3.' && sym('3.14') === '3.14');

    // 8-4. 장면 구분선 (메인 = EPUB Worker)
    const renderMain = G('renderBodyHtml');
    const wctx2 = { console }; wctx2.self = wctx2; vm.createContext(wctx2);
    vm.runInContext(epubSrc.replace(/^importScripts\(.*\);$/m, ''), wctx2);
    const sceneSrc = body('앞 장면', '* * *', '◇◇◇', '----', '═══', '***강조***', '뒤 장면');
    const hrs = (renderMain(sceneSrc, { sceneBreak: true }).match(/<hr class="scene"\/>/g) || []).length;
    check('[장면] 기호만으로 된 줄 4개 → <hr class="scene"/>, 글자가 섞인 줄은 문단', hrs === 4 && renderMain(sceneSrc, { sceneBreak: true }).includes('<p>***강조***</p>'));
    check('[장면] 옵션 꺼짐 = 기존 렌더링', !renderMain(sceneSrc).includes('<hr'));
    check('[장면] 메인 스레드 = EPUB Worker', renderMain(sceneSrc, { sceneBreak: true }) === wctx2.renderBodyHtml(sceneSrc, { sceneBreak: true }));
    const sceneEpub = await (async () => {
      const chapters = [['1화', body('첫 장면 문장.', '* * *', '둘째 장면 문장.')], ['2화', body('본문', '◇◇◇', '끝')]];
      const params = { title: '장면 구분', author: '테스트', chapters, illMapMeta: [], useItalic: true, showChTitle: true, compressionLevel: 6, lang: 'ko',
        uid: 'urn:uuid:00000000-0000-4000-8000-000000000013', today: '2026-11-03', modified: '2026-11-03T00:00:00Z', sceneBreak: true };
      const w = await runWorker(epubSrc, { params, imageData: { cover: null, ills: [] }, cssText: read('epub-gen.js').includes('hr.scene') ? 'hr.scene{border:0}' : '' },
        wctx => ({ importScripts(){ vm.runInContext(jszipSrc, wctx); } }));
      const buf = Buffer.from(await w.last.blob.arrayBuffer());
      fs.writeFileSync(path.join(OUT_DIR, '13_scene_break.epub'), buf);
      return (await JSZip.loadAsync(buf)).file('OEBPS/Text/chapter_0000.xhtml').async('string');
    })();
    check('[장면] EPUB 본문에 <hr class="scene"/> (tests/out/13_scene_break.epub → CI epubcheck)', sceneEpub.includes('<hr class="scene"/>'));
    check('[장면] EPUB CSS에 hr.scene 스타일', /hr\.scene\{/.test(read('epub-gen.js')) && /'const _RX_SCENE='\+rx\(_RX_SCENE\)/.test(read('epub-gen.js')));

    // 8-5. 검수 리포트
    const it = (num, len, extra = {}) => ({ num, bodyLen: len, enabled: true, kind: 'ch', title: num + '화', ...extra });
    const rv = review([it(1, 3000), it(2, 3000), it(3, 10), it(5, 3000), it(6, 3000), it(6, 2900), it(8, 0), it(9, 60000), it(10, 5, { enabled: false }), it(11, 20)], 50);
    check('[검수] 누락 화수 4·7', JSON.stringify(rv.missing.map(m => [m.from, m.to])) === '[[4,4],[7,7]]');
    check('[검수] 중복 6화', rv.dups.length === 1 && rv.dups[0].num === 6 && rv.dups[0].idxs.join() === '4,5');
    check('[검수] 짧은 챕터(마지막 제외)·빈 챕터·긴 챕터·비활성 제외', rv.short.join() === '2' && rv.empty.join() === '6' && rv.long.join() === '7');
    check('[검수] 분할 연재(같은 번호·다른 part)는 중복 아님', review([it(3, 900, { part: 1 }), it(3, 900, { part: 2 })], 50).dups.length === 0);

    // 8-6. 연결 — 변환·일괄 변환·미리보기가 같은 정리 함수 사용, 설정 저장, 인코딩 직접 지정
    const conv = read('convert.js'), html = read('index.html'), parser = read('parser.js'), st = read('settings.js'), ui = read('ui-state.js');
    check('[연결] 변환·일괄 변환·미리보기 모두 applyTextCleanup', (conv.match(/applyTextCleanup\(/g) || []).length >= 2 && (parser.match(/applyTextCleanup\(chs, cleanOpts\)/g) || []).length === 2);
    const ids = ['optHardWrap', 'optNormalizeSymbols', 'optQuoteStyle', 'optSceneBreak', 'optNoiseFilter', 'optNoise_author', 'optNoise_promo', 'optNoise_url', 'optNoise_notice', 'optNoiseCustom', 'tocReview'];
    check('[연결] 본문 정리·검수 리포트 화면 요소', ids.every(id => html.includes('id="' + id + '"')));
    check('[연결] 본문 정리 옵션 저장·복원', /cleanup:_readCleanupSettings\(\)/.test(st) && /_applyCleanupSettings\(s\.cleanup\)/.test(st));
    check('[연결] data-action/data-input-action 등록', /tocReviewJump:/.test(ui) && /saveCleanupNoise:/.test(ui));
    const D = sandbox('convert.js', ['_countChar', '_decodeFromAB'], { setTimeout, clearTimeout });
    const eucBuf = Buffer.from(Array.from({ length: 400 }, (_, i) => i % 5 === 4 ? [0x20] : [[0xB0,0xA1],[0xB3,0xAA],[0xB4,0xD9]][i % 3]).flat());
    const eucAB = eucBuf.buffer.slice(eucBuf.byteOffset, eucBuf.byteOffset + eucBuf.length);
    const dec = vm.runInContext('_decodeFromAB', D);
    check('[인코딩] 직접 지정(strict)은 UTF-8 자동 보정을 건너뜀', (await dec(eucAB, 'utf-8', true)).includes('\ufffd') && (await dec(eucAB, 'utf-8', false)).startsWith('가나다'));
    check('[인코딩] Worker 디코딩도 strict 전달', /decodeViaWorker\(ab, enc, _encOverride\.has\(key\)\)/.test(conv) && /decodeText\(payload\.buffer, enc2, payload\.strict===true\)/.test(read('worker.js')));
    check('[UI] 파일 목록 hidden 속성 해제 (이전: [hidden]{display:none!important}로 목록이 보이지 않음)', /setShown\(listWrap,true\);/.test(conv));   // ★ Phase 18: hidden 속성 해제는 setShown 단일 경로
    check('[인코딩] 직접 지정이 자동 감지보다 우선', /let enc = _encOverride\.get\(key\) \|\| _encCacheGet\(file\);/.test(conv) && /function setTxtEncoding\(file, enc\)/.test(conv) && /const ov=_encOverride\.get\(_fileKey\(file\)\);\n  if\(ov\) return ov;/.test(conv));
  }

  // ── 9. Phase 14 — EPUB 호환 ──
  {
    const read = readRoot;
    const eg = read('epub-gen.js'), conv = read('convert.js'), html = read('index.html'), st = read('settings.js'), ui = read('ui-state.js');
    app.atob = atob;
    // 9-1. 커스텀 폰트 → OEBPS/Fonts/ 파일 + manifest, CSS는 상대 경로
    const fakeFont = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 37 + 11) & 255));
    const face = '@font-face{font-family:"테스트체";src:url("data:font/ttf;base64,' + fakeFont.toString('base64') + '") format("truetype");}\n';
    const font = G('_extractCustomFont')(face);
    check('[폰트] data URI → 바이트·이름·형식 추출', font && font.name === 'custom_font.ttf' && font.mt === 'font/ttf' && font.fmt === 'truetype' && Buffer.from(font.ab).equals(fakeFont));
    check('[폰트] 손상·비지원 데이터는 추출하지 않음', G('_extractCustomFont')(face.replace('font/ttf', 'font/truetype')) === null && G('_extractCustomFont')('') === null);
    const epubCss = G('buildCss')({ fontFace: G('_fontFaceForEpub')(font) });
    check('[폰트] EPUB CSS는 Fonts/ 상대 경로 (data URI 없음)', epubCss.includes('url("Fonts/custom_font.ttf") format("truetype")') && !epubCss.includes('data:font'));
    const buildWith = async (name, params, imageData, fontData) => {
      const base = { title: '호환 테스트', author: '테스트', illMapMeta: [], useItalic: true, showChTitle: true, compressionLevel: 6, lang: 'ko',
        uid: 'urn:uuid:00000000-0000-4000-8000-000000000014', today: '2026-11-03', modified: '2026-11-03T00:00:00Z' };
      const w = await runWorker(epubSrc, { params: { ...base, ...params }, imageData, cssText: fontData ? epubCss : G('buildCss')({ fontFace: '' }), fontData },
        wctx => ({ importScripts(){ vm.runInContext(jszipSrc, wctx); } }));
      if(w.last.type !== 'done') throw new Error('EPUB Worker 실패: ' + w.last.message);
      const buf = Buffer.from(await w.last.blob.arrayBuffer());
      fs.writeFileSync(path.join(OUT_DIR, name), buf);
      const zip = await JSZip.loadAsync(buf);
      return { zip, buf, opf: await zip.file('OEBPS/content.opf').async('string'), nav: await zip.file('OEBPS/nav.xhtml').async('string') };
    };
    const chs = [['서문', '머리말'], ['1화', '본문 하나'], ['2화', '본문 둘']];
    const fe = await buildWith('14_font_file.epub', { chapters: chs }, { cover: { ab: tinyPng(), ext: 'png', mt: 'image/png' }, ills: [] },
      { name: font.name, mt: font.mt, ab: new Uint8Array(font.ab).slice().buffer });   // app 렐름 → 메인 렐름 ArrayBuffer (runWorker 복제용)
    check('[폰트] EPUB에 Fonts/custom_font.ttf + manifest font/ttf (tests/out/14_font_file.epub)',
      !!fe.zip.file('OEBPS/Fonts/custom_font.ttf') && fe.opf.includes('<item id="font_custom" href="Fonts/custom_font.ttf" media-type="font/ttf"/>'));
    // 9-2. landmarks — 표지·본문 시작('서문' 제외), 목차 landmark 없음(nav는 spine 밖)
    check('[landmarks] 표지·본문 시작', /epub:type="landmarks"/.test(fe.nav) && fe.nav.includes('epub:type="cover" href="Text/cover.xhtml"') && fe.nav.includes('epub:type="bodymatter" href="Text/chapter_0001.xhtml"'));
    check('[landmarks] spine 밖 nav.xhtml을 가리키지 않음 (RSC-011)', !/landmarks[\s\S]*href="nav\.xhtml"/.test(fe.nav));
    // 9-3. 접근성 메타
    check('[접근성] accessMode·Feature·Hazard·Summary', ['schema:accessMode">textual', 'schema:accessMode">visual', 'schema:accessModeSufficient">textual', 'structuralNavigation', 'tableOfContents', 'schema:accessibilityHazard">none', 'schema:accessibilitySummary'].every(s => fe.opf.includes(s)));
    const ne = await buildWith('14_no_images.epub', { chapters: chs.slice(1) }, { cover: null, ills: [] }, null);
    check('[접근성] 이미지가 없으면 visual 없음, landmarks에 표지 없음', !ne.opf.includes('accessMode">visual') && !ne.nav.includes('epub:type="cover"') && !ne.opf.includes('font_custom'));
    // 9-4. 리더기 프로필
    const cssFor = profile => {
      const c = makeAppContext();
      c.document.getElementById = id => (id === 'optReaderProfile' ? { value: profile } : null);
      vm.runInContext(eg, c, { filename: 'epub-gen.js' });
      return { css: vm.runInContext('buildCss()', c), prof: vm.runInContext('getReaderProfile()', c) };
    };
    check('[프로필] 기본은 다크 모드 기본색 포함, 리더 앱 프로필은 제외', /prefers-color-scheme/.test(cssFor('default').css) && !/prefers-color-scheme/.test(cssFor('ridi').css) && !/prefers-color-scheme/.test(cssFor('kindle').css));
    check('[프로필] Kindle 표지 2560px·JPG 강제, 알 수 없는 값은 기본', cssFor('kindle').prof.coverMaxH === 2560 && cssFor('kindle').prof.forceJpg === true && cssFor('xyz').prof.key === 'default' && cssFor('xyz').prof.coverMaxH === 1200);
    check('[프로필] 표지 축소·삽화 변환이 프로필을 따름', /const MAX_H=getReaderProfile\(\)\.coverMaxH;/.test(eg) && /getReaderProfile\(\)\.forceJpg/.test(conv));
    check('[프로필] 화면 요소·저장·복원·핸들러', html.includes('id="optReaderProfile"') && /readerProfile:document\.getElementById\('optReaderProfile'\)/.test(st) && /saveReaderProfile:/.test(ui));
    check('[이미지] EPUB 핵심 형식이 아니면 항상 JPG 변환 (BMP·TIFF·AVIF·HEIC)', /const nonCore=!\['png','gif','webp','svg'\]\.includes\(ext\);/.test(conv) && /if\(nonCore\) throw new Error/.test(conv));
    // 9-5. TXT 삽입 편집 (edit.js buildInsertedEpub — startEditEpub에서 분리한 순수 함수) → CI epubcheck
    app.JSZip = JSZip;
    const edSrc = read('edit.js');
    vm.runInContext(extract(read('epub-audit.js'), '_audCopyZip'), app, { filename: 'epub-audit.js:extract' });
    vm.runInContext(['_epubOpfPath', '_touchOpfModified', '_cloneEpubZip', 'findMainNcx', 'findNavXhtml', 'buildInsertedEpub'].map(n => extract(edSrc, n)).join('\n'), app, { filename: 'edit.js:extract' });
    const src = await JSZip.loadAsync(fs.readFileSync(path.join(OUT_DIR, '01_je_n_hwa.epub')));
    const ins = [['삽입 1화', '삽입한 첫 본문.\n* * *\n장면 전환 뒤.'], ['삽입 2화', '삽입한 둘째 본문.']];
    const res = await G('buildInsertedEpub')(src, ins, { selHref: 'OEBPS/Text/chapter_0005.xhtml', insPos: 'after', sceneBreak: true });
    await G('_touchOpfModified')(res.newZip, res.opfPath);
    const edBuf = Buffer.from(await res.newZip.generateAsync({ type: 'nodebuffer', mimeType: 'application/epub+zip', compression: 'DEFLATE' }));
    fs.writeFileSync(path.join(OUT_DIR, '14_edited_insert.epub'), edBuf);
    const ed = await JSZip.loadAsync(edBuf);
    const edOpf = await ed.file('OEBPS/content.opf').async('string'), edNav = await ed.file('OEBPS/nav.xhtml').async('string');
    const spine = [...edOpf.matchAll(/<itemref idref="([^"]+)"/g)].map(m => m[1]);
    const at = spine.indexOf('ch_0005');
    check('[편집] 선택 챕터 뒤에 삽입 (spine 순서)', at >= 0 && spine[at + 1] && /^ins_ch_/.test(spine[at + 1]) && /^ins_ch_/.test(spine[at + 2]) && spine[at + 3] === 'ch_0006');
    check('[편집] nav·ncx에 삽입 챕터 (선택 위치 다음)', /chapter_0005\.xhtml[^]*?삽입 1화[^]*?삽입 2화[^]*?chapter_0006\.xhtml/.test(edNav) && (await ed.file('OEBPS/toc.ncx').async('string')).includes('삽입 2화'));
    const insFile = Object.keys(ed.files).find(f => /Text\/chapter_\d+\.xhtml$/.test(f) && !src.file(f));
    check('[편집] 삽입 본문에 장면 구분선·mimetype 첫 항목 (tests/out/14_edited_insert.epub)', insFile && (await ed.file(insFile).async('string')).includes('<hr class="scene"/>') && edBuf.slice(30, 38).toString() === 'mimetype');
    const res2 = await G('buildInsertedEpub')(src, ins, { selHref: '' });
    const nav2 = await res2.newZip.file('OEBPS/nav.xhtml').async('string');
    check('[편집] 기준 챕터가 없으면 맨 끝에 추가 (이전: 첫 navPoint 기준으로 끼어듦)', nav2.indexOf('삽입 1화') > nav2.lastIndexOf('chapter_0025.xhtml') && nav2.indexOf('삽입 1화') < nav2.indexOf('epub:type="landmarks"'));
  }

  // ── 10. Phase 15 — 성능·보안 ──
  {
    const read = readRoot;
    const APP_JS = ['spell.js', 'parser.js', 'epub-gen.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js'];
    const srcs = Object.fromEntries(APP_JS.map(f => [f, read(f)]));
    const html = read('index.html'), eg = srcs['epub-gen.js'], conv = srcs['convert.js'], ui = srcs['ui-state.js'], st = srcs['settings.js'];

    // 10-1. 스트리밍 저장 — Worker가 조각(chunk)만 보내고 Blob을 만들지 않음, 조각을 이으면 정상 EPUB
    const chs = splitChapters(fs.readFileSync(path.join(FIX_DIR, '01_je_n_hwa.txt'), 'utf8'), '');
    const sp = { title: '스트리밍', author: '테스트', chapters: chs, illMapMeta: [], useItalic: true, showChTitle: true, compressionLevel: 6, lang: 'ko',
      uid: 'urn:uuid:00000000-0000-4000-8000-000000000015', today: '2026-11-03', modified: '2026-11-03T00:00:00Z', stream: true };
    const sw15 = await runWorker(epubSrc, { params: sp, imageData: { cover: null, ills: [] }, cssText: 'p{margin:0}' },
      wctx => ({ importScripts(){ vm.runInContext(jszipSrc, wctx); } }));
    const parts = sw15.msgs.filter(m => m.type === 'chunk').map(m => Buffer.from(m.data));
    const streamedBuf = Buffer.concat(parts);
    fs.writeFileSync(path.join(OUT_DIR, '15_streamed.epub'), streamedBuf);
    const sz = await JSZip.loadAsync(streamedBuf);
    check('[스트리밍] 조각 여러 개 + done(streamed, size) · Blob 없음', parts.length > 1 && sw15.last.type === 'done' && sw15.last.streamed === true && !sw15.last.blob && sw15.last.size === streamedBuf.length);
    check('[스트리밍] 이어 붙인 결과가 정상 EPUB (mimetype 첫 항목·챕터 수) → tests/out/15_streamed.epub', streamedBuf.slice(30, 38).toString() === 'mimetype' && Object.keys(sz.files).filter(f => /Text\/chapter_/.test(f)).length === chs.length);
    check('[스트리밍] 메인: 저장 위치 선택은 첫 await 전·실패/중단 시 파일 폐기', /const streamTarget=await _pickStreamTarget\(/.test(conv) && /streamTarget\.writable\?\.abort\?\.\(\)/.test(conv) && /writable\.abort\?\.\(\)/.test(eg) && /stream: !!writable/.test(eg));
    check('[스트리밍] 설정 화면·미지원 브라우저 비활성', html.includes('id="optStreamSave"') && /ss\.disabled=!ok;/.test(st) && /streamSave:document\.getElementById\('optStreamSave'\)/.test(st));

    // 10-2. EPUB Worker 재사용
    check('[Worker] 소스·Blob URL 1회 생성 + 유휴 Worker 재사용', /function _acquireEpubWorker\(jszipUrl\)/.test(eg) && /worker = _acquireEpubWorker\(jszipUrl\);/.test(eg) && !/const workerSrc  = _buildWorkerSrc\(jszipUrl\);/.test(eg));
    check('[Worker] 정상 완료만 재사용, 오류·중단은 종료', /_releaseEpubWorker\(worker, fn===resolve\);/.test(eg) && /if\(!healthy\|\|p\.idle\)\{ worker\.terminate\(\); return; \}/.test(eg));

    // 10-3. API 키
    check('[보안] API 키 입력란 password + 보기 토글', /id="geminiApiKey" type="password"/.test(html) && /id="naverClientSecret" type="password"/.test(html) && (html.match(/data-action="toggleSecret"/g) || []).length === 2 && /toggleSecret:/.test(ui));
    check('[보안] 이 기기에 키 저장 끄면 즉시 삭제', /if\(!remember\)\{ localStorage\.removeItem\('novelepub_api'\); return; \}/.test(st) && html.includes('id="optRememberApiKeys"'));

    // 10-4. 인라인 이벤트 핸들러 0 (HTML 마크업·JS가 만드는 HTML 문자열)
    const inlineRx = /\son(?:click|change|input|error|load|submit|keydown|keyup|focus|blur|mouseover|mouseout|drag\w*|drop)=\\?["']/g;
    const inline = [['index.html', html], ...Object.entries(srcs)].flatMap(([f, t]) => (t.match(inlineRx) || []).map(m => f + ':' + m.trim()));
    check('[CSP] 인라인 on* 핸들러 없음', inline.length === 0, inline.slice(0, 5).join(', '));
    const regKeys = new Set([...ui.matchAll(/^\s{2,6}([A-Za-z_]\w*)\s*:\s*(?:async\s*)?\(/gm)].map(m => m[1]));
    Object.values(srcs).forEach(t => [...t.matchAll(/EventDelegate\.register\(\s*'([^']+)'/g)].forEach(m => regKeys.add(m[1])));
    const used = name => [...new Set([html, ...Object.values(srcs)].map(t => t.replace(/^\s*\/\/.*$/gm, '')).flatMap(t => [...t.matchAll(new RegExp(name + '="([A-Za-z_]\\w*)"', 'g'))].map(m => m[1])))];
    const missAct = used('data-action').filter(a => !regKeys.has(a));
    const missInp = used('data-input-action').filter(a => !regKeys.has(a));
    check('[CSP] data-action·data-input-action 전부 등록', !missAct.length && !missInp.length, [...missAct, ...missInp].join(', '));

    // 10-5. CSP — Cloudflare _headers와 index.html meta가 같은 정책, 'unsafe-inline'·'unsafe-eval' 없는 script-src
    const headers = read('_headers');
    const hdrCsp = (headers.match(/Content-Security-Policy: (.+)/) || [])[1] || '';
    const metaCsp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    // ★ Phase 22: 'wasm-unsafe-eval'만 추가 허용 (폰트 서브셋 WebAssembly 컴파일) — 'unsafe-inline'·'unsafe-eval'은 계속 금지
    check('[CSP] script-src \'self\' \'wasm-unsafe-eval\' (unsafe-inline·unsafe-eval 없음) + Blob Worker 허용', /script-src 'self' 'wasm-unsafe-eval';/.test(hdrCsp) && !/script-src[^;]*'unsafe-/.test(hdrCsp) && /worker-src 'self' blob:/.test(hdrCsp));
    check('[CSP] meta = 헤더 정책 (frame-ancestors 제외)', metaCsp && metaCsp === hdrCsp.replace(/; frame-ancestors 'none'$/, ''));
    check('[CSP] 인라인 <script> 없음 · eval/new Function 없음', !/<script(?![^>]*\bsrc=)[^>]*>/.test(html) && !Object.values(srcs).some(t => /\beval\(|new Function\(/.test(t)));
    check('[보안] 응답 헤더 nosniff·frame 차단·Referrer-Policy', /X-Content-Type-Options: nosniff/.test(headers) && /frame-ancestors 'none'/.test(headers) && /Referrer-Policy:/.test(headers));

    // 10-6. innerHTML 정적 검사 — 동적 값은 escHtml 등으로 이스케이프하거나, 검토 후 '// safe-html: 이유' 주석
    const SAFE = /^(?:escHtml|escAttr|_escAttr|_esc\w*|Number|parseInt|parseFloat|Math\.\w+|encodeURIComponent)\(|\.toFixed\(|\.toLocaleString\(|\.length$|^[A-Z0-9_]+$|^(?:i|j|k|n|idx|id|ci|fi|pct|total|active|count|len|num|cnt|w|h|W|H|x|y)$/;
    const offenders = [];
    for(const [f, src] of Object.entries(srcs)){
      const rx = /\.innerHTML\s*\+?=\s*|insertAdjacentHTML\(\s*['"][a-z]+['"]\s*,\s*/g; let m;
      while((m = rx.exec(src))){
        const lineStart = src.lastIndexOf('\n', m.index) + 1, lineEnd = src.indexOf('\n', m.index);
        if(/safe-html:/.test(src.slice(lineStart, lineEnd))) continue;
        const start = m.index + m[0].length; let end = src.indexOf(';\n', start); if(end < 0) end = src.length;
        const rhs = src.slice(start, end);
        const dyn = [...[...rhs.matchAll(/\$\{([^}]*)\}/g)].map(t => t[1].trim()), ...[...rhs.matchAll(/['"`]\s*\+\s*([^'"`+]+?)\s*\+\s*['"`]/g)].map(t => t[1].trim())];
        if(/^[A-Za-z_$][\w$.]*\s*$/.test(rhs.trim())) dyn.push(rhs.trim());
        const bad = dyn.filter(d => !SAFE.test(d));
        if(bad.length) offenders.push(f + ':' + src.slice(0, m.index).split('\n').length + ' ' + bad[0]);
      }
    }
    check('[보안] innerHTML 동적 값은 이스케이프 또는 safe-html 검토 주석', offenders.length === 0, offenders.slice(0, 6).join(' / '));
    check('[보안] 미니 리더·설정 요약 칩의 폰트 이름 이스케이프', /폰트 <strong>\$\{escHtml\(fontName\)\}<\/strong>/.test(ui) && /\$\{escHtml\(String\(val\)\)\}/.test(ui));
  }

  // ── 11. Phase 16 — UX · 유지보수 ──
  {
    const read = readRoot;
    const html = read('index.html'), sw = read('sw.js'), ui = read('ui-state.js'), conv = read('convert.js'), parser = read('parser.js'), core = read('core.js'), css = read('style.css');
    // 11-1. 앱 설치 — manifest·아이콘·.txt 파일 열기
    let mf = null; try{ mf = JSON.parse(read('manifest.webmanifest')); }catch(e){}
    const pngSize = f => { const b = fs.readFileSync(path.join(ROOT, f)); return b.slice(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
    check('[설치] manifest 필수 항목 (name·start_url·display·아이콘 192/512·maskable)', !!mf && mf.name && mf.start_url && mf.display === 'standalone' &&
      mf.icons.every(i => fs.existsSync(path.join(ROOT, i.src))) &&
      mf.icons.some(i => i.sizes === '192x192' && String(pngSize(i.src)) === '192,192') &&
      mf.icons.some(i => i.sizes === '512x512' && i.purpose === 'any' && String(pngSize(i.src)) === '512,512') &&
      mf.icons.some(i => i.purpose === 'maskable'));
    check('[설치] .txt 파일 열기 (file_handlers + launchQueue)', !!mf && mf.file_handlers?.[0]?.accept?.['text/plain']?.includes('.txt') && /window\.launchQueue\.setConsumer\(/.test(ui) && /_setupLaunchQueue\(\);/.test(ui));
    check('[설치] manifest 링크·theme-color·SW 프리캐시', html.includes('<link rel="manifest" href="manifest.webmanifest">') && /name="theme-color"/.test(html) &&
      ['./manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/icon.svg'].every(a => sw.includes(`'${a}'`)));
    // 11-2. 접근성
    const iconOnly = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].filter(([, a, t]) => !/aria-label=/.test(a) && !/[A-Za-z0-9가-힣]/.test(t.replace(/<[^>]+>/g, '')));
    check('[접근성] 글자 없는 아이콘 버튼은 모두 aria-label', iconOnly.length === 0, iconOnly.map(m => m[0].slice(0, 60)).join(' / '));
    const divActs = [...html.matchAll(/<(?:div|span)\b([^>]*\bdata-action="[^"]*"[^>]*)>/g)].filter(m => !/role="button"/.test(m[1]) || !/tabindex="0"/.test(m[1]));
    check('[접근성] data-action이 달린 div·span은 role="button" + tabindex', divActs.length === 0, divActs.map(m => m[0].slice(0, 60)).join(' / '));
    check('[접근성] 진행률 progressbar·토스트 status·미리보기 dialog', /id="progBar" role="progressbar"/.test(html) && /_container\.setAttribute\('role', 'status'\)/.test(core) && /id="previewModal"[\s\S]{0,80}role="dialog" aria-modal="true"/.test(html));
    check('[접근성] 모달 포커스 이동·Tab 순환·닫으면 복귀 (전역 keydown 핸들러 1개 유지)', /function _trapModalTab\(e\)/.test(ui) && /if\(e\.key==='Tab'&&_trapModalTab\(e\)\) return;/.test(ui) && /prev\.focus\?\.\(\)/.test(ui));
    // 11-3. 작업 복원
    check('[복원] TXT·목차 편집·메타·표지 자동 저장 (SettingsDB, 300MB 상한)', /const _SESSION_KEY='session_v1';/.test(conv) && /files:\[\.\.\.S\.txtFiles\]/.test(conv) && /_SESSION_MAX_BYTES=300\*1024\*1024/.test(conv));
    check('[복원] 목차 편집·파일 목록·표지 변경 시 저장 예약', /scheduleSessionSave\(\{tocEdited:true\}\)/.test(parser) && (conv.match(/scheduleSessionSave\(\);/g) || []).length >= 3);
    check('[복원] 시작 시 복원 제안 (.txt로 실행했으면 생략)·초기화하면 삭제', /async function offerSessionRestore\(\)/.test(conv) && /if\(window\.__launchedWithFiles\|\|S\.txtFiles\.length\) return;/.test(conv) && /SettingsDB\.remove\(_SESSION_KEY\)\.catch/.test(conv) && /setupSessionAutosave\(\)/.test(ui));
    // 11-4. 기기 미리보기
    check('[미리보기] 폰·태블릿·6인치 리더 프레임', /function setReaderDevice\(dev\)/.test(ui) && /setReaderDevice:/.test(ui) && ['phone', 'tablet', 'eink'].every(d => html.includes(`data-device="${d}"`) && css.includes(`.mini-reader.dev-${d}{`)));
    // 11-5. StateManager 구독 — 파일 목록 → 하단 바
    check('[상태] 하단 바는 S.txtFiles 구독으로 갱신 (직접 호출 없음)', /if \(state\.txtFiles !== prev\?\.txtFiles\) updateBtmBar\(state\.txtFiles\);/.test(ui) && !/updateBtmBar\(S\.txtFiles\)|updateBtmBar\(\[\]\)/.test(conv));
    check('[상태] S.txtFiles 제자리 변경(splice·push) 없음 → 항상 새 배열로 교체', ![conv, ui, parser, read('settings.js'), read('edit.js')].some(t => /S\.txtFiles\.(?:splice|push|pop|shift|unshift|sort|reverse)\(/.test(t)));
    // 11-6. 인라인 스타일 → 유틸리티 클래스
    const styleAttrs = (html.match(/\sstyle="/g) || []).length;
    check('[스타일] 반복 인라인 style을 유틸리티 클래스로 (266 → 183 이하, 화면 픽셀 동일 확인)', styleAttrs <= 183 && /\.u-fs-xs\{font-size:var\(--fs-xs\)\}/.test(css), `style 속성 ${styleAttrs}개`);
    check('[스타일] 한 태그에 class 속성 중복 없음', !/<[a-z][^>]*\sclass="[^"]*"[^>]*\sclass="/i.test(html));
  }

  // ── 12. Phase 17 — StateManager 구독 2단계 · 인라인 style 2단계 ──
  {
    const read = readRoot;
    const html = read('index.html'), ui = read('ui-state.js'), conv = read('convert.js'), core = read('core.js'), css = read('style.css');
    const allJs = ['spell.js', 'parser.js', 'epub-gen.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js', 'worker.js'].map(read).join('\n');
    // 12-1. 변환 진행 상태 — S.converting 단일 소스
    check('[상태] S 초기 상태에 converting:false', /converting:false,/.test(core));
    check('[상태] 모듈 변수 _convertRunning 제거 → S.converting 사용', !/_convertRunning/.test(allJs) && /if\(S\.converting\)\{Toast\.info/.test(conv) && (conv.match(/S\.converting=false;/g) || []).length >= 2);
    check('[상태] 변환 버튼 disabled·aria-busy는 S.converting 구독이 반영', /if \(state\.converting !== prev\?\.converting\)/.test(ui) && /btn\.disabled = !!state\.converting;/.test(ui) && !/convertBtn'\)[^;\n]*\.disabled\s*=/.test(conv));
    // 12-2. 변환 결과 → 다운로드 바
    check('[상태] 다운로드 바 표시·숨김은 S.epubBlob 구독에서만 호출', /if \(state\.epubBlob !== prev\?\.epubBlob\)/.test(ui) &&
      (allJs.match(/_showEpubDownloadBar\(/g) || []).length === 2 && (allJs.match(/_hideEpubDownloadBar\(/g) || []).length === 2 && /function _hideEpubDownloadBar\(\)/.test(conv));
    const iName = conv.indexOf('S.epubName=streamed?'), iBlob = conv.indexOf('S.epubBlob=blob;');
    check('[상태] 파일명(S.epubName)을 먼저 정한 뒤 S.epubBlob 설정', iName > 0 && iBlob > iName && iBlob - iName < 300);
    check('[상태] 결과 초기화는 S.epubBlob=null 한 곳에서 (바 직접 조작 없음)', /function _resetConvertResultUi\(\)\{[\s\S]{0,140}S\.epubBlob=null; S\.epubName='';/.test(conv) &&
      !/btmDownload|btmConvert/.test(extract(conv, '_resetConvertResultUi')));
    // 구독 동작 — 실제 StateManager로 epubBlob·converting 변화 → 콜백 순서 확인
    {
      const calls = [];
      // IIFE 선언이라 extract 대신 'const StateManager = (() => {' ~ '})();' 구간을 잘라 실행
      const smStart = core.indexOf('const StateManager = (() => {'), smEnd = core.indexOf('\n})();', smStart) + 6;
      const SM = vm.createContext({ EventBus: { emit(){} } });
      vm.runInContext(core.slice(smStart, smEnd) + '\nthis.StateManager = StateManager;', SM);
      const store = SM.StateManager.create('p17test', { epubBlob: null, epubName: '', converting: false });
      store.subscribe((s, p) => { if(s.epubBlob !== p?.epubBlob) calls.push(s.epubBlob ? 'show:' + s.epubName : 'hide'); if(s.converting !== p?.converting) calls.push('busy:' + s.converting); });
      store.set({converting: true}); store.set({epubName: 'a.epub'}); store.set({epubBlob: {size: 1}}); store.set({converting: false}); store.set({epubBlob: null, epubName: ''});
      check('[상태] 구독 순서: busy → 다운로드 바(새 이름) → busy 해제 → 숨김', calls.join(',') === 'busy:true,show:a.epub,busy:false,hide', calls.join(','));
    }
    // 12-3. 인라인 style 2단계
    const styleTags = [...html.matchAll(/<[a-zA-Z][a-zA-Z0-9]*\b[^<>]*\sstyle="([^"]*)"[^<>]*>/g)];
    check('[스타일] 인라인 style 2단계 (183 → 120 이하, 화면 픽셀 동일 확인)', styleTags.length <= 120 && /★ Phase 17: 인라인 style 2단계/.test(css), `style 속성 ${styleTags.length}개`);
    const cnt = {}; styleTags.forEach(m => { cnt[m[1]] = (cnt[m[1]] || 0) + 1; });
    const leftover = styleTags.filter(m => !/display:\s*none/.test(m[1]) && /\sid="[A-Za-z][\w-]*"/.test(m[0]) && cnt[m[1]] === 1);
    check('[스타일] id가 있는 요소의 1회성 style은 모두 #id 규칙으로 (display:none 토글 제외)', leftover.length === 0, leftover.map(m => m[0].slice(0, 60)).join(' / '));
    const p17 = cssBlock(css, '★ Phase 17: 인라인 style 2단계');
    const used = new Set([...html.matchAll(/\sclass="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/)));
    const newCls = [...p17.matchAll(/^\.([\w-]+)\{/gm)].map(m => m[1]);
    check('[스타일] Phase 17 새 클래스는 모두 사용 중·정의 1회', newCls.length >= 10 && newCls.every(c => used.has(c)) &&
      newCls.every(c => (css.match(new RegExp('(^|[\\s,}])\\.' + c + '\\{', 'g')) || []).length === 1), newCls.filter(c => !used.has(c)).join(','));
    const p17Ids = [...p17.matchAll(/^#([\w-]+)\{/gm)].map(m => m[1]);
    check('[스타일] Phase 17 #id 규칙의 id는 모두 index.html에 1개씩 존재', p17Ids.length > 0 && p17Ids.every(id => (html.match(new RegExp('\\sid="' + id + '"', 'g')) || []).length === 1));
    check('[스타일] Phase 17 블록에 하드코딩 색상 없음 (CSS 변수만)', !/#[0-9a-fA-F]{3,8}\b(?![\w-]*\{)|rgba?\(|hsla?\(/.test(p17.replace(/^#[\w-]+\{/gm, '{')));
    check('[스타일] 한 태그에 class 속성 중복 없음 (2단계 후)', !/<[a-z][^>]*\sclass="[^"]*"[^>]*\sclass="/i.test(html));
  }

  // ── 13. Phase 18 — 표시 전환 = hidden 속성 (setShown) ──
  {
    const read = readRoot;
    const html = read('index.html'), core = read('core.js'), css = read('style.css');
    const jsFiles = ['spell.js', 'parser.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js'];
    const allJs = jsFiles.map(read).join('\n');
    // 13-1. 헬퍼 동작 — hidden 토글 + 남은 인라인 display 정리 + 요소 없음 안전
    const H = sandbox('core.js', ['setShown']);
    const mk = disp => { const st = { display: disp, removeProperty(k){ if(k === 'display') this.display = ''; } }; return { hidden: false, style: st }; };
    const e1 = mk('flex'); const r1 = H.setShown(e1, false);
    const e2 = mk(''); e2.hidden = true; const r2 = H.setShown(e2, 1);
    check('[표시] setShown: hidden 토글·인라인 display 제거·반환값·null 안전', r1 === false && e1.hidden === true && e1.style.display === '' &&
      r2 === true && e2.hidden === false && H.setShown(null, true) === false && H.setShown(undefined, false) === false);
    // 13-2. 마크업 — 인라인 display:none 없음, 숨김은 hidden 속성
    const styleTags = [...html.matchAll(/<[a-zA-Z][a-zA-Z0-9]*\b[^<>]*\sstyle="([^"]*)"[^<>]*>/g)];
    check('[표시] index.html 인라인 display:none 0개 (style 속성 120 → 72 이하)', !styleTags.some(m => /display:\s*none/.test(m[1])) && styleTags.length <= 72, `style 속성 ${styleTags.length}개`);
    const hiddenIds = [...html.matchAll(/<[a-zA-Z][^<>]*\sid="([\w-]+)"[^<>]*\shidden[\s>/]/g)].map(m => m[1]);
    check('[표시] 처음에 숨는 요소 48곳 이상이 hidden 속성', hiddenIds.length >= 48, `hidden ${hiddenIds.length}개`);
    // 13-3. JS — hidden 요소를 style.display로 직접 전환하지 않음
    const direct = hiddenIds.filter(id => new RegExp(`getElementById\\(['"]${id}['"]\\)[^;\\n]{0,40}\\.style\\.display`).test(allJs));
    check('[표시] hidden 요소를 getElementById(...).style.display로 전환하는 코드 없음', direct.length === 0, direct.join(','));
    const dynIds = [...allJs.matchAll(/setShown\(document\.getElementById\('([\w-]+)'\)/g)].map(m => m[1]);
    check('[표시] setShown(getElementById(id))의 id는 모두 index.html에 존재', dynIds.length >= 15 && dynIds.every(id => html.includes(`id="${id}"`)), dynIds.filter(id => !html.includes(`id="${id}"`)).join(','));
    check('[표시] 보임 여부 판독도 hidden 기준 (편집 패널·원본 텍스트 탭)', /!document\.getElementById\('editPanel_'\+t\)\?\.hidden/.test(allJs) && /getElementById\('eTb1'\)\?\.hidden===false/.test(allJs) && !/style\.display(?:!==|===)'none'/.test(read('edit.js')));
    check('[표시] 탭형 전환(목차 탭·편집 목차 탭·편집 하위 탭·하단 바)도 setShown', /setShown\(document\.getElementById\('tb'\+i\), i===n\)/.test(allJs) && /setShown\(el,i===n\);/.test(read('edit.js')) &&
      /setShown\(panel,active\);/.test(read('edit.js')) && /setShown\(document\.getElementById\('btmBatch'\), name==='batch'\);/.test(read('ui-state.js')));
    // 13-4. CSS — 보일 때의 display 값과 선택자 정리
    const p18 = cssBlock(css, '★ Phase 18:');
    check('[표시] [hidden]{display:none!important} 유지 + Phase 18 #id 규칙(보일 때 flex·block·grid)', /\[hidden\]\{display:none!important\}/.test(css) && css.includes('★ Phase 18:') &&
      ['#btmDownload{display:flex', '#convertResetBar{display:flex', '#cssImportClasses{display:grid', '#splitSec{display:block', '#txtFileList{display:block'].every(r => p18.includes(r)));
    const p18Ids = [...p18.matchAll(/^#([\w-]+)\{/gm)].map(m => m[1]);
    check('[표시] Phase 18 #id 규칙 대상은 모두 1개씩 존재·하드코딩 색상 없음', p18Ids.length >= 35 && p18Ids.every(id => (html.match(new RegExp(`\\sid="${id}"`, 'g')) || []).length === 1) &&
      !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(p18.replace(/^#[\w-]+\{/gm, '{')));
    check('[표시] 인라인 style 값에 의존하던 선택자([style*="none"]) 제거', !/\[style\*=/.test(css));
  }

  // ── 14. Phase 19 — 인라인 style 4단계 (index.html style 속성 0) ──
  {
    const read = readRoot;
    const html = read('index.html'), css = read('style.css');
    const styleAttrs = (html.match(/\sstyle="/g) || []).length;
    check('[스타일] index.html 인라인 style 속성 0개 (266 → 183 → 120 → 72 → 0, 계산된 스타일·화면 픽셀 동일 확인)', styleAttrs === 0, `style 속성 ${styleAttrs}개`);
    const p19 = cssBlock(css, '★ Phase 19:');
    const defs = [...p19.matchAll(/^\.([\w-]+)\{([^}]*)\}/gm)];
    const used = new Set([...html.matchAll(/\sclass="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/)));
    check('[스타일] Phase 19 클래스는 모두 사용 중·정의 1회', css.includes('★ Phase 19:') && defs.length >= 50 && defs.every(m => used.has(m[1])) &&
      defs.every(m => (css.match(new RegExp('(^|[\\s,}])\\.' + m[1] + '\\{', 'g')) || []).length === 1), defs.filter(m => !used.has(m[1])).map(m => m[1]).join(','));
    check('[스타일] Phase 19 블록에 하드코딩 색상 없음 (CSS 변수만)', !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(p19));
    // 한 요소에 붙은 유틸리티들이 같은 속성을 동시에 지정하지 않음 (선언 순서가 아니라 CSS 정의 순서로 이기는 문제 방지)
    const utilDecl = {};
    for (const m of css.matchAll(/(?:^|\n)\.(u-[\w-]+|txt-meta-sm)\{([^}]*)\}/g)) utilDecl[m[1]] = m[2].split(';').filter(Boolean).map(d => d.split(':')[0].trim());
    const clash = [];
    for (const m of html.matchAll(/\sclass="([^"]*)"/g)) {
      const seen = {};
      for (const c of m[1].split(/\s+/)) for (const prop of (utilDecl[c] || [])) { if (seen[prop] && seen[prop] !== c) clash.push(`${seen[prop]}+${c}(${prop})`); seen[prop] = c; }
    }
    check('[스타일] 한 요소의 유틸리티 클래스끼리 같은 속성 충돌 없음', clash.length === 0, [...new Set(clash)].slice(0, 6).join(' / '));
    check('[스타일] 한 태그에 class 속성 중복 없음 (4단계 후)', !/<[a-z][^>]*\sclass="[^"]*"[^>]*\sclass="/i.test(html));
  }

  // ── 15. Phase 20 — JS 마크업 style 속성 0 → CSP style-src 'unsafe-inline' 제거 ──
  {
    const read = readRoot;
    const html = read('index.html'), css = read('style.css'), hdr = read('_headers');
    const pageJs = ['spell.js', 'parser.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'convert.js', 'edit.js', 'ui-state.js', 'settings.js', 'cover-search.js', 'core.js', 'main.js'];
    const src = Object.fromEntries(pageJs.map(f => [f, read(f)]));
    const allJs = Object.values(src).join('\n');
    // 15-1. 화면에 들어가는 마크업에 style 속성 없음 (EPUB 파일 내용의 <style>은 페이지가 아니라 ZIP에 기록 — 대상 아님)
    const styleAttr = pageJs.flatMap(f => [...src[f].matchAll(/\sstyle=\\?["']/g)].map(m => f + ':' + src[f].slice(0, m.index).split('\n').length));
    check('[CSP] JS가 만드는 마크업에 style 속성 0개 (164 → 0)', styleAttr.length === 0, styleAttr.slice(0, 6).join(' / '));
    check('[CSP] style 속성을 만드는 다른 경로 없음 (setAttribute(\'style\')·페이지용 <style> 요소)', !/setAttribute\(\s*['"]style['"]/.test(allJs) && !/createElement\(\s*['"]style['"]\s*\)/.test(allJs));
    // 15-2. CSP — 헤더와 meta가 같고 style-src에 'unsafe-inline' 없음
    const hdrCsp = (hdr.match(/Content-Security-Policy:\s*([^\n]+)/) || [])[1] || '';
    const metaCsp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    const styleSrc = c => (c.match(/style-src ([^;]+)/) || [])[1] || '';
    check('[CSP] style-src \'self\' + Google Fonts만 (unsafe-inline 없음, 헤더 = meta)', styleSrc(hdrCsp) === "'self' https://fonts.googleapis.com" && styleSrc(metaCsp) === styleSrc(hdrCsp) && !/'unsafe-/.test(hdrCsp) && !/'unsafe-/.test(metaCsp));
    // 15-3. Phase 20 클래스 — 정의 1회·사용 중·하드코딩 색상 없음
    const p20 = cssBlock(css, '★ Phase 20:');
    const defs = [...p20.matchAll(/^\.([\w-]+)\{/gm)].map(m => m[1]);
    const usedIn = c => allJs.includes(c) || html.includes(c) || (/^chip-/.test(c) && allJs.includes(`, '${c.slice(5)}')`));   // chip(txt,'blue') → chip-blue
    check('[CSP] Phase 20 클래스 정의 1회·모두 사용 중', defs.length >= 80 && defs.every(c => (css.match(new RegExp('(^|\\n)\\.' + c + '\\{', 'g')) || []).length === 1) && defs.every(usedIn),
      defs.filter(c => !usedIn(c)).join(','));
    check('[CSP] Phase 20 블록에 하드코딩 색상 없음 (CSS 변수만)', !/#[0-9a-fA-F]{3,8}\b(?![\w-]*[.{ ])|rgba?\(|hsla?\(/.test(p20.replace(/#[\w-]+(?=[.{ \s])/g, '')));
    // 15-4. 이전 인라인이 이기던 구체적 규칙과의 관계 유지 (검색창·단축키·삽화 행 입력)
    check('[CSP] 더 구체적인 기존 규칙 위로 이전 인라인 값 유지', ['#toc-search.u-p-5-8{', '#shortcutHelp kbd.kbd-key{', '.mill-row .inp-sm,.mill-row-top .inp-sm{'].every(r => p20.includes(r)));
    // 15-5. JS 템플릿의 정적 class 조합에서도 유틸리티끼리 같은 속성 충돌 없음
    const utilDecl = {};
    for (const m of css.matchAll(/(?:^|\n)\.(u-[\w-]+|txt-meta-sm)\{([^}]*)\}/g)) utilDecl[m[1]] = m[2].split(';').filter(Boolean).map(d => d.split(':')[0].trim());
    const clash = [];
    for (const m of allJs.matchAll(/\sclass=\\?"([^"$']*)/g)) { const seen = {};
      for (const c of m[1].split(/\s+/)) for (const prop of (utilDecl[c] || [])) { if (seen[prop] && seen[prop] !== c) clash.push(`${seen[prop]}+${c}(${prop})`); seen[prop] = c; } }
    check('[CSP] JS 템플릿 class 조합의 유틸리티 속성 충돌 없음', clash.length === 0, [...new Set(clash)].slice(0, 6).join(' / '));
    // 15-6. 템플릿에서 숨김으로 만들던 요소는 hidden + setShown
    check('[CSP] 템플릿의 처음 숨김 요소는 hidden 속성 + setShown 전환', /id="toc-auto-sel-susp"[^>]*\shidden>/.test(src['parser.js']) && /setShown\(autoSelBtn, suspCount>0&&!_tocFilterQ\);/.test(src['parser.js']) &&
      /id="bmode_'\+i\+'" class="badge-blue-line" hidden>/.test(src['convert.js']) && /\$\{active\?'':' hidden'\}>/.test(src['convert.js']) && /setShown\(document\.getElementById\('eik_'\+id\), m==='keyword'\|\|m==='title'\);/.test(src['edit.js']));
  }

  // ── 16. Phase 21 — SW 페이지 이동 ERR_FAILED (Cloudflare /index.html → / 리디렉트) ──
  {
    const read = readRoot;
    const sw = read('sw.js');
    // 16-1. 리디렉트를 거친 응답을 새 응답으로 바꾸는 _plain — 실제 동작 (Node 18+ 내장 Response)
    const P = sandbox('sw.js', ['_plain'], { Response, Blob });
    const plainOk = await (async () => {
      const body = '<!doctype html><title>x</title>';
      const red = new Response(body, { status: 200, headers: { 'Content-Type': 'text/html;charset=utf-8', 'X-T': '1' } });
      Object.defineProperty(red, 'redirected', { value: true });
      const out = await P._plain(red);
      const same = new Response('a'); const out2 = await P._plain(same);
      return out !== red && out.redirected === false && out.status === 200 && out.headers.get('X-T') === '1' && (await out.text()) === body && out2 === same && (await P._plain(null)) === null;
    })();
    check('[SW] _plain: 리디렉트 응답 → 본문·상태·헤더 같은 새 응답, 일반 응답·null은 그대로', plainOk);
    check('[SW] 프리캐시 저장 전·페이지 이동 응답 전·로컬 자원 저장 전 모두 _plain', /await cache\.put\(u, await _plain\(resp\)\);/.test(sw) && /if \(cached\) return _plain\(cached\);/.test(sw) && /_plain\(resp\.clone\(\)\)\.then\(r => cache\.put\(request, r\)\)/.test(sw) && !/cache\.addAll\(/.test(sw));
    check('[SW] 열린 화면이 없을 때만 대기 없이 활성화 (고장 난 이전 SW에서 복구, 화면이 있으면 업데이트 배너)', /const wins = await self\.clients\.matchAll\(\{ type: 'window', includeUncontrolled: true \}\);\s*if \(!wins\.length\) await self\.skipWaiting\(\);/.test(sw) && /e\.data\.type === 'SKIP_WAITING'\) self\.skipWaiting\(\)/.test(sw));
    // 16-2. CACHE_VERSION 해시에 sw.js 자체 코드 포함 — SW 로직만 바뀌어도 새 캐시 이름 (같은 이름 캐시를 실패 시 지우는 사고 방지)
    const { assetHash } = require('./stamp-sw.js');
    const swAlt = sw.replace("async function _plain(resp){", "async function _plain(resp){ /* 변경 */");
    check('[SW] CACHE_VERSION 해시에 sw.js 코드 포함 (CACHE_VERSION 줄 자체는 제외)', assetHash(sw) !== assetHash(swAlt) && assetHash(sw) === assetHash(sw.replace(/const CACHE_VERSION = '[^']+';/, "const CACHE_VERSION = 'x';")));
  }

  // ── 17. Phase 22 — 커스텀 폰트 서브셋 (HarfBuzz WebAssembly) ──
  {
    const read = readRoot;
    const eg = read('epub-gen.js'), conv = read('convert.js'), ed = read('edit.js'), st = read('settings.js'), html = read('index.html'), hdr = read('_headers');
    const wasmBuf = fs.readFileSync(path.join(ROOT, 'lib', 'harfbuzz-subset.wasm'));
    const FONT_DIR = path.join(FIX_DIR, 'fonts');
    const ttf = fs.readFileSync(path.join(FONT_DIR, 'fixture-kr.ttf')), otf = fs.readFileSync(path.join(FONT_DIR, 'fixture-kr.otf'));
    // 17-1. 엔진 파일 무결성 — epub-gen.js의 SRI = 실제 파일 sha384
    const sri = 'sha384-' + require('crypto').createHash('sha384').update(wasmBuf).digest('base64');
    check('[서브셋] lib/harfbuzz-subset.wasm 무결성 해시(SRI) = 코드의 HB_SUBSET_SRI', G('HB_SUBSET_SRI') === sri && fs.existsSync(path.join(ROOT, 'lib', 'harfbuzz-LICENSE.txt')), G('HB_SUBSET_SRI') + ' / ' + sri);
    // fetch 흉내 (요청 옵션 기록) — 브라우저에선 integrity로 변조 차단
    const fetchLog = [];
    let fetchMode = 'ok';
    app.fetch = async (url, init) => { fetchLog.push({ url: String(url), integrity: init && init.integrity });
      return fetchMode === 'ok' ? { ok: true, status: 200, arrayBuffer: async () => wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength) } : { ok: false, status: 404 }; };
    const ab = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    const fontOf = (buf, ext) => ({ family: '시험체', fmt: ext === 'ttf' ? 'truetype' : 'opentype', mt: 'font/' + ext, name: 'custom_font.' + ext, ab: ab(buf) });
    // 17-2. 형식·fsType 판별, cmap 읽기
    const info = G('_fontFileInfo');
    check('[서브셋] 형식 판별 (TTF·OTF·WOFF·WOFF2·TTC) + fsType 읽기', info(new Uint8Array(ttf)).kind === 'ttf' && info(new Uint8Array(otf)).kind === 'otf' &&
      info(new Uint8Array(Buffer.from('wOFF00000000'))).kind === 'woff' && info(new Uint8Array(Buffer.from('wOF200000000'))).kind === 'woff2' && info(new Uint8Array(Buffer.from('ttcf00000000'))).kind === 'ttc' &&
      info(new Uint8Array(ttf)).fsType === 0);
    const cmapOf = b => G('_fontCmapCodepoints')(new Uint8Array(b));
    const fullCmap = cmapOf(ttf);
    check('[서브셋] cmap(format 4·12) 읽기 — 픽스처 폰트 글자 수', fullCmap.size >= 700 && fullCmap.has(0xAC00 + 0) === fullCmap.has(0xAC00) && fullCmap.has(0x41) && cmapOf(otf).size === fullCmap.size, `cmap ${fullCmap.size}자`);
    // 17-3. 코드포인트 수집 — 서로게이트 쌍·제어 문자·ASCII 기본 포함
    const cps = G('_collectFontCodepoints')(['가나\n\t다', '😀', '\u0007']);
    check('[서브셋] 글자 수집: 서로게이트 결합·제어 문자 제외·ASCII 출력 문자 기본 포함', cps.has(0xAC00) && cps.has(0xB098) && cps.has(0xB2E4) && cps.has(0x1F600) && !cps.has(0xD83D) && !cps.has(0x0A) && !cps.has(0x07) && cps.has(0x41) && cps.has(0x7E));
    check('[서브셋] EPUB 템플릿 고정 문구(목차 등)도 글자 집합에 포함', /목차/.test(G('_epubTemplateText()')) && !/[\x00-\x7f]/.test(G('_epubTemplateText()')));
    // 17-4. 실제 서브셋 — TTF·OTF 모두, 쓰인 글자 전부 남고 용량 감소
    const bookText = fs.readFileSync(path.join(FIX_DIR, '01_je_n_hwa.txt'), 'utf8');
    const want = [...G('_collectFontCodepoints')([bookText])].filter(c => fullCmap.has(c));
    for (const [buf, ext] of [[ttf, 'ttf'], [otf, 'otf']]) {
      const sub = await G('_subsetCustomFont')(fontOf(buf, ext), [bookText]);
      const rep = G('takeFontSubsetReport()');
      const got = sub && sub.subset ? cmapOf(Buffer.from(sub.ab)) : new Set();
      check(`[서브셋] ${ext.toUpperCase()} 실제 서브셋: 쓰인 글자 모두 유지·용량 감소·리포트`, !!(sub && sub.subset) && want.every(c => got.has(c)) && got.size < fullCmap.size &&
        rep && rep.to < rep.from && rep.to === sub.ab.byteLength && G('_fontFileInfo')(new Uint8Array(sub.ab)).kind === ext,
        rep ? `${rep.from} → ${rep.to} bytes · 글자 ${got.size}/${fullCmap.size}` : '리포트 없음');
    }
    check('[서브셋] 엔진은 무결성 해시와 함께 한 번만 받아옴 (모듈 재사용)', fetchLog.length === 1 && fetchLog[0].integrity === sri && /lib\/harfbuzz-subset\.wasm$/.test(fetchLog[0].url));
    // 17-5. 제외·실패 경로 — 원본 그대로, 변환은 계속
    const os2 = buf => { const b = Buffer.from(buf); const n = b.readUInt16BE(4); for (let i = 0; i < n; i++) { const r = 12 + i * 16; if (b.toString('latin1', r, r + 4) === 'OS/2') { b.writeUInt16BE(0x0100, b.readUInt32BE(r + 8) + 8); return b; } } return b; };
    const noSub = fontOf(os2(ttf), 'ttf');
    const r1 = await G('_subsetCustomFont')(noSub, [bookText]); const rep1 = G('takeFontSubsetReport()');
    const woff2 = fontOf(Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60)]), 'woff2');
    const r2 = await G('_subsetCustomFont')(woff2, [bookText]); const rep2 = G('takeFontSubsetReport()');
    vm.runInContext('_hbModulePromise=null', app); fetchMode = 'fail';
    const r3 = await G('_subsetCustomFont')(fontOf(ttf, 'ttf'), [bookText]); const rep3 = G('takeFontSubsetReport()');
    fetchMode = 'ok';
    const r4 = await G('_subsetCustomFont')(fontOf(ttf, 'ttf'), [bookText]); G('takeFontSubsetReport()');
    check('[서브셋] 서브셋 금지(fsType 0x0100)·WOFF2·엔진 실패는 원본 그대로 + 이유 리포트, 실패 뒤 다시 시도', r1 === noSub && rep1.skipped === 'license' && r2 === woff2 && rep2.skipped === 'format' &&
      !r3.subset && rep3.skipped === 'error' && r4.subset === true);
    const desc = G('describeFontSubsetReport');
    check('[서브셋] 리포트 문구 — 결과는 정보(폰트:), 라이선스 제한은 경고', /^폰트: 책에 쓰인 글자 2,100자만 남겨 3\.8MB → 293KB로 줄였어요/.test(desc({ from: 4e6, to: 3e5, chars: 2100 })[0]) && /^폰트: WOFF2 형식은/.test(desc(rep2)[0]) &&
      desc({ from: 1, to: 1, restricted: true, skipped: 'nochange' }).some(t => /^폰트 라이선스/.test(t)) && /\^\(\?:본문 정리\|폰트\):/.test(conv) &&
      /^폰트: 브라우저 보안 정책\(CSP\)이 WebAssembly 실행을 막았어요 — 원본 그대로/.test(desc({ from: 2e5, skipped: 'error', error: "WebAssembly.compile(): ... 'unsafe-eval' is not an allowed source ..." })[0]) &&
      /^폰트: 서브셋 엔진 파일을 받지 못했어요/.test(desc(rep3)[0]));
    // 17-6. EPUB 생성 — 서브셋 폰트 + 표식 CSS → tests/out/22_font_subset.epub (CI epubcheck)
    const chs = [['1화 시작', bookText.slice(0, 1500)], ['2화 이어서', bookText.slice(1500, 3000)]];
    // launchEpubWorker와 같은 글자 집합: 제목·작가·시리즈·CSS·템플릿 고정 문구·챕터
    const sub = await G('_subsetCustomFont')(fontOf(ttf, 'ttf'), ['서브셋 시험', '테스트', '', G('buildCss')({ fontFace: '' }), G('_epubTemplateText()'), ...chs.flat()]); G('takeFontSubsetReport()');
    const css = G('buildCss')({ fontFace: G('_fontFaceForEpub')(sub) });
    const base = { title: '서브셋 시험', author: '테스트', illMapMeta: [], useItalic: true, showChTitle: true, compressionLevel: 6, lang: 'ko',
      uid: 'urn:uuid:00000000-0000-4000-8000-000000000022', today: '2026-11-05', modified: '2026-11-05T00:00:00Z', chapters: chs };
    const w = await runWorker(epubSrc, { params: base, imageData: { cover: null, ills: [] }, cssText: css, fontData: { name: sub.name, mt: sub.mt, ab: new Uint8Array(sub.ab).slice().buffer } },
      wctx => ({ importScripts(){ vm.runInContext(jszipSrc, wctx); } }));
    const epubBuf = Buffer.from(await w.last.blob.arrayBuffer());
    fs.writeFileSync(path.join(OUT_DIR, '22_font_subset.epub'), epubBuf);
    // 편집 탭 함수는 앱 렐름에서 ArrayBuffer를 넘기므로 같은 렐름의 JSZip으로 연다 (브라우저는 한 렐름)
    //   (앞 섹션이 app.JSZip에 메인 렐름 JSZip을 넣어 두었을 수 있음 → 앱 렐름 JSZip을 따로 만들고 원래 값 복원)
    const prevZip = app.JSZip; delete app.JSZip;
    vm.runInContext(jszipSrc, app);
    const AppJSZip = app.JSZip; app.JSZip = prevZip;
    const AppU8 = G('Uint8Array');
    const appZip = buf => AppJSZip.loadAsync(new AppU8(buf));
    const ez = await appZip(epubBuf);
    const fontIn = Buffer.from(await ez.file('OEBPS/Fonts/custom_font.ttf').async('uint8array'));
    const docText = (await Promise.all(Object.keys(ez.files).filter(p => /\.(xhtml|ncx)$/.test(p)).map(p => ez.file(p).async('string')))).join('');
    const usedInDocs = [...G('_collectFontCodepoints')([docText.replace(/<[^>]+>/g, '')])].filter(c => fullCmap.has(c));
    const inFont = cmapOf(fontIn);
    check('[서브셋] EPUB 폰트 = 서브셋 결과, 문서에 보이는 글자 모두 폰트에 있음 (tests/out/22_font_subset.epub)', fontIn.length === sub.ab.byteLength && fontIn.length < ttf.length &&
      usedInDocs.every(c => inFont.has(c)) && (await ez.file('OEBPS/Styles/style.css')?.async('string') || css).includes('/* novelepub:font-subset */@font-face{font-family:"시험체"'),
      `폰트 ${ttf.length} → ${fontIn.length} bytes, 문서 글자 ${usedInDocs.length}`);
    // 17-7. 편집 탭 — 새 글자가 생기면 원본으로 다시 서브셋 / 원본이 없으면 누락 글자 수
    const newChar = [...fullCmap].find(c => c > 0xAC00 && !inFont.has(c));
    const chapPath = Object.keys(ez.files).find(p => /Text\/chapter_0001\.xhtml$/.test(p));
    ez.file(chapPath, (await ez.file(chapPath).async('string')).replace('</body>', '<p>' + String.fromCodePoint(newChar) + '</p></body>'));
    app.customFontFace = '@font-face{font-family:"시험체";src:url("data:font/ttf;base64,' + ttf.toString('base64') + '") format("truetype");}\n';
    const fr1 = await G('refreshEpubFontSubset')(ez);
    const afterFont = Buffer.from(await ez.file('OEBPS/Fonts/custom_font.ttf').async('uint8array'));
    const zipB = await appZip(epubBuf);
    zipB.file(chapPath, (await zipB.file(chapPath).async('string')).replace('</body>', '<p>' + String.fromCodePoint(newChar) + '</p></body>'));
    app.customFontFace = '';
    const fr2 = await G('refreshEpubFontSubset')(zipB, await appZip(epubBuf));   // 편집 전 EPUB 기준 — 원래부터 없던 글자는 세지 않음
    const fr3 = await G('refreshEpubFontSubset')(await appZip(fs.readFileSync(path.join(OUT_DIR, '14_font_file.epub'))));
    check('[서브셋] 편집 탭: 원본 폰트가 있으면 다시 서브셋(새 글자 포함), 없으면 누락 글자 수, 표식 없는 폰트는 건드리지 않음',
      fr1 && fr1.resubset === true && cmapOf(afterFont).has(newChar) && fr2 && fr2.resubset === false && fr2.missing === 1 && fr3 === null,
      JSON.stringify({ fr1, fr2, fr3, newChar: newChar && newChar.toString(16), has: cmapOf(afterFont).has(newChar) }));
    // 17-8. 연결 — 변환 경로·설정·CSP
    check('[서브셋] launchEpubWorker가 폰트를 Worker에 보내기 전에 서브셋 (설정 끄면 생략)', /fontData = await _subsetCustomFont\(fontData, fontTexts\(\)\);/.test(eg) && /document\.getElementById\?\.\('optFontSubset'\)\?\.checked!==false/.test(eg) &&
      eg.indexOf('_subsetCustomFont(fontData, fontTexts())') < eg.indexOf("const cssText   = buildCss({fontFace:_fontFaceForEpub(fontData)});"));
    check('[서브셋] 설정 토글(기본 켜짐)·저장·복원, 편집 두 경로에서 갱신', /id="optFontSubset" data-input-action="saveExtraSettings" checked>/.test(html) && /fontSubset:document\.getElementById\('optFontSubset'\)\?\.checked!==false/.test(st) &&
      /fsub\.checked=s\.fontSubset!==false;/.test(st) && (ed.match(/await refreshEpubFontSubset\(newZip, E\.epubZip\)\.catch\(\(\)=>null\)/g) || []).length === 2);
    const hdrPolicy = (hdr.match(/Content-Security-Policy:\s*([^\n]+)/) || [])[1] || '', metaPolicy = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    check('[서브셋] CSP는 \'wasm-unsafe-eval\'만 추가 (헤더 = meta)', /script-src 'self' 'wasm-unsafe-eval';/.test(hdrPolicy) && /script-src 'self' 'wasm-unsafe-eval';/.test(metaPolicy) && !/'unsafe-(?:eval|inline)'/.test(hdrPolicy + metaPolicy));
  }

  // ── 18. Phase 23 — 실제 변환 결과에서 발견한 문제 (표지 형식·커스텀 폰트 미적용) ──
  {
    const read = readRoot;
    const conv = read('convert.js'), ui = read('ui-state.js'), eg = read('epub-gen.js');
    // 18-1. 이미지 형식은 바이트 시그니처로 — 'cover.jpg'(image/jpeg)로 저장된 PNG 표지
    const SN = sandbox('convert.js', ['_sniffImageExt'], { Blob });
    const blobOf = bytes => new Blob([Uint8Array.from(bytes)]);
    const webp = [0x52,0x49,0x46,0x46,1,2,3,4,0x57,0x45,0x42,0x50,0x56,0x50,0x38,0x20];
    const kinds = await Promise.all([
      SN._sniffImageExt(blobOf([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A, ...Array(8).fill(0)])),
      SN._sniffImageExt(blobOf([0xFF,0xD8,0xFF,0xE0, ...Array(12).fill(0)])),
      SN._sniffImageExt(blobOf(webp)),
      SN._sniffImageExt(blobOf([0x47,0x49,0x46,0x38,0x39,0x61, ...Array(10).fill(0)])),
      SN._sniffImageExt(blobOf([0,0,0,0x1C,0x66,0x74,0x79,0x70,0x61,0x76,0x69,0x66, 0,0,0,0])),
      SN._sniffImageExt(blobOf([0x3C,0x73,0x76,0x67, ...Array(12).fill(0x20)])),
    ]);
    check('[표지] 이미지 형식 바이트 판별 (PNG·JPEG·WebP·GIF·AVIF, 모르면 null)', kinds.join(',') === 'png,jpg,webp,gif,avif,', kinds.join(','));
    check('[표지] convertImageFile은 실제 형식 우선 → 이름이 .jpg인 PNG 표지도 JPG로 변환', /const ext=\(\(await _sniffImageExt\(file\)\)\|\|\(_name\.includes\('\.'\)/.test(conv) &&
      conv.indexOf('await _sniffImageExt(file)') < conv.indexOf("if(supportedAsIs.includes(ext)) return {blob:file, ext:'jpg', mt:'image/jpeg'};"));
    // 18-2. 커스텀 폰트 — 저장된 선택 복원 경합, 쓰는 규칙이 없으면 넣지 않음
    const stg = read('settings.js');
    check('[폰트] 글꼴 목록을 다시 만들어도 커스텀 폰트 옵션·현재/저장 선택 유지 (이전: #customFontOpt 삭제 + 새로고침마다 첫 항목)',
      /opt\.id='customFontOpt';/.test(stg) && /const want=\[prev, sel\.id==='cssFont'\?savedFont:''\]\.find/.test(stg) && /if\(want\) sel\.value=want;/.test(stg));
    check('[폰트] 페이지 로드 시 커스텀 폰트 옵션 값이 정해진 뒤 저장된 선택 복원', /if\(sel&&saved\.font===opt\.value&&sel\.value!==opt\.value\)\{ sel\.value=opt\.value;/.test(ui));
    check('[폰트] 커스텀 폰트를 쓰는 CSS 규칙이 없으면 EPUB에 넣지 않음 + 경고', /if\(fontData&&!cssProbe\.includes\(fontData\.family\)\)\{\s*_lastFontSubsetReport=\{skipped:'unused'/.test(eg) &&
      eg.indexOf("skipped:'unused'") < eg.indexOf('fontData = await _subsetCustomFont(fontData, fontTexts());'));
    const msg = G('describeFontSubsetReport')({ skipped: 'unused', family: '교보손글씨', from: 12.5 * 1024 * 1024, to: 0 });
    check('[폰트] 미사용 안내는 경고(⚠)로 표시 — \'폰트:\'로 시작하지 않음, 고를 메뉴 안내', msg.length === 1 && /^커스텀 폰트 "교보손글씨"를 쓰는 글꼴 설정이 없어 EPUB에 넣지 않았어요 \(12\.5MB\) — 변환 탭 '변환 옵션 · 스타일'의 폰트/.test(msg[0]) && !/^폰트:/.test(msg[0]));
  }

  // ── 19. Phase 28 — 설정 초기화·이미지 추출 표지·일괄 패턴 다중 선택·간격 분할 목차 제목 ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const st = read('settings.js'), ed = read('edit.js'), conv = read('convert.js'), ui = read('ui-state.js'), parser = read('parser.js'), css = read('style.css');
    // 19-1. 설정 초기화 — novelepub_prefs(시작 시 복원 원본)·스킨·커스텀 폰트까지
    const keys = (st.match(/const SETTINGS_RESET_KEYS=\[([\s\S]*?)\];/) || [])[1] || '';
    check('[설정초기화] 시작 시 복원 원본(novelepub_prefs)·스킨·리더 기기까지 삭제',
      ['epub_css', 'epub_extra', 'novelepub_prefs', 'novelepub_skin', 'novelepub_reader_device'].every(k => keys.includes("'" + k + "'")));
    check('[설정초기화] 기록·프리셋·API 키는 유지', !/epub_history|novelepub_css_presets|novelepub_api/.test(keys));
    check('[설정초기화] 커스텀 폰트(IndexedDB) 삭제 후 새로고침',
      /SettingsDB\.remove\('customFontFace'\), SettingsDB\.remove\('customFontName'\)[\s\S]{0,40}\n  location\.reload\(\);/.test(st));
    // 19-2. 이미지 추출 — 표지 포함, manifest 속성 순서 무관
    check('[이미지추출] 표지(cover-image / meta cover)도 추출', /properties\\s\*=\\s\*\["'\]\[\^"'\]\*\\bcover-image/.test(ed) && /chapterImages\.unshift\(\{chTitle:'표지'/.test(ed));
    check('[이미지추출] manifest 속성 순서와 무관하게 파싱', /for\(const m of opfText\.matchAll\(\/<item\\b\[\^>\]\*>\/gi\)\)/.test(ed));
    // 19-3. 일괄 변환 패턴 여러 개 — 결합 정규식이 유효하고 각 패턴을 모두 잡음
    const presets = ['^#?(?:제\\s*)?\\d+\\s*화(?:\\s*.+)?$', '^(?:chapter|part|ch)\\.?\\s*\\d+(?:\\s*.+)?$', '^\\d+$', '^\\[\\s*.+\\.txt\\s*\\]\\s*$'];
    const cU = sandbox('ui-state.js', ['buildCombinedPat']);
    vm.runInContext(extract(conv, '_combineBatchPresets'), cU);
    const cF = sandbox('convert.js', ['_combineBatchPresets']);   // buildCombinedPat 없는 경우의 대체 경로
    for(const [label, ctx] of [['buildCombinedPat', cU], ['대체 경로', cF]]){
      const comb = vm.runInContext('_combineBatchPresets', ctx)(presets);
      let rx = null; try{ rx = new RegExp(comb, 'i'); }catch(e){}
      const hits = ['제3화 시작', 'Chapter 12 The Start', '15', '[ 0001_제목.txt ]'].every(l => rx && rx.test(l));
      const miss = ['그는 15층에 살았다.', '오늘은 3월 15일이다.', 'chapter와 상관없는 문장'].every(l => rx && !rx.test(l));
      check('[일괄패턴] 4개 결합 정규식 유효·모두 감지·본문 오탐 없음 (' + label + ')', rx && hits && miss, comb);
    }
    check('[일괄패턴] 1개면 그대로, 0개면 빈 값', vm.runInContext('_combineBatchPresets', cU)([presets[2]]) === presets[2] && vm.runInContext('_combineBatchPresets', cU)([]) === '');
    check('[일괄패턴] 체크박스·직접 입력 구분 (이전: 자동으로 채운 직접 입력값이 두 번째 선택부터 우선)',
      /applyBatchPreset\(parseInt\(el\.dataset\.idx,10\), el\)/.test(ui) && /if\(srcEl&&srcEl===directEl\)\{/.test(conv) && !/\} else if\(direct&&checks\.length\)\{/.test(conv));
    check('[일괄패턴] 바깥 괄호를 떼는 깨진 결합 제거', !/\.replace\(\/\^\\\(\\\?:\/,''\)\.replace\(\/\\\)\$\/,''\)/.test(conv));
    // 19-4. 간격 분할 — 두 제목 후보·분할 줄 보관, 제목 방식 선택
    const cis = G('computeIntervalSplit');
    const L = []; for(let i = 0; i < 600; i++){ L.push(i % 50 === 0 ? '' : `문장 ${i}입니다.`); }
    const num = cis(L, 6, { titleMode: 'number', titleTemplate: '제{N}화' }), near = cis(L, 6, { titleMode: 'nearby' });
    check('[간격목차] N화 모드도 본문 줄 제목(lineTitle)·분할 줄(splitText) 보관',
      num.length === 6 && num.every(t => t.lineTitle && typeof t.splitText === 'string') && num[2].title === '제3화');
    check('[간격목차] 본문 줄 모드 제목 = lineTitle, 경계는 모드와 무관',
      near.every((t, k) => t.title === t.lineTitle && t.line === num[k].line));
    check('[간격목차] splitText = 그 화가 시작하는 첫 비어 있지 않은 줄',
      num.every(t => t.splitText === (L.slice(t.line - 1).find(l => l.trim()) || '').trim()));
    check('[간격목차] 패널: 제목 방식 저장·목차 다시 그릴 때 유지',
      /const _SPLIT_TITLE_MODE_KEY='novelepub_autosplit_titlemode';/.test(parser) && /if\(_getAutoSplitActive\(\)\)\{\n    try\{ const bar=_buildIntervalTitleBar\(\);/.test(parser) &&
      /titleMode:titlePref\.mode==='number'\?'number':'nearby'/.test(parser));
    check('[간격목차] 제목 일괄 변경 시 챕터 캐시 무효화 (_tocTouch)', /t\.originalTitle=t\.title;\n  \}\);\n  _saveSplitTitlePrefs\(mode, tpl\);[\s\S]{0,160}_tocTouch\(\);/.test(parser));
    check('[간격목차] 일괄 변환도 제목 방식 선택 (미리보기·변환 공용 옵션)',
      (conv.match(/computeIntervalSplit\(lines, [a-z]+, _batchSplitOpts\(split\)\)/g) || []).length === 2 && /id='batchIntervalTitleMode'/.test(conv));
    check('[간격목차] 화수 입력창: 추천값이 입력칸에 채워짐·서식 태그 렌더링',
      /Toast\.prompt\(promptMsg, '화수', String\(suggestVal\)\)/.test(parser) && /function prompt\(msg, placeholder = '', defaultVal = ''\)[\s\S]{0,1500}p\.innerHTML = _sanitizeHtml\(msg\);/.test(read('core.js')));
    check('[간격목차] 패널 스타일은 CSS 변수만 사용', /\.split-title-bar\{/.test(css) && !/\.split-title-[a-z-]+\{[^}]*#[0-9a-fA-F]{3,6}/.test(css));
  }

  // ── 20. Phase 29 — 선택 정규식 3단계 파이프라인 (후보 추출 → 오탐 필터 → 문맥·번호 연속성) · 핵심 5종 프리셋 · 엄격 검증 토글 ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const coreSrc = read('core.js'), ui = read('ui-state.js'), conv = read('convert.js'), parser = read('parser.js'), html = read('index.html'), st = read('settings.js');
    const detect = G('detectToc'), splitPat = G('_splitCombinedPattern'), pcp = G('parseCustomPattern'), describe = G('describeTocDetection');
    // 20-1. 핵심 5종 프리셋: 컴파일·ReDoS 가드 통과·예시 매칭·본문 불일치
    const pc = { console }; vm.createContext(pc);
    const ps = coreSrc.indexOf('const PAT_PRESETS = [');
    vm.runInContext(coreSrc.slice(ps, coreSrc.indexOf('\n];', ps) + 3) + '\nthis.P=PAT_PRESETS;', pc);
    const core = pc.P.filter(x => x.cat === 'core');
    check('[파이프라인] 핵심 5종 프리셋 (core 카테고리)', core.length === 5, core.map(x => x.label).join(','));
    const ex = {
      '한국어 회차/장': [['제1장 시작', '12화. 각성', '제 3 부', '2권 - 귀환'], ['10장의 카드를 뽑았다.', '3부작이었다', '제1화는']],
      '영문 챕터': [['Chapter 1', 'Part 2: The End', 'CHAPTER TWO', 'Ch.3'], ['Part of the plan', 'Chapters 3']],
      '프롤로그/외전/특외': [['프롤로그', '특별 외전 1', '특외. 그 후의 이야기', '외전 2 - 일상'], ['프롤로그는 끝났다', '후기를 남겼다']],
      '장식 기호 챕터': [['<제1장. 부활>', '[특외] 평화로운 일상', '*** 3화 ***'], ['그는 [검]을 들었다']],
      '숫자 단독/부제': [['01', '1. 붉은 달', '12 - 재회'], ['2026년 여름', '12,000원', '1.5배']],
    };
    for(const c of core){
      const r = pcp(c.val, '제1화\n본문');
      const [hit, miss] = ex[c.label] || [[], []];
      check(`[파이프라인] 프리셋 '${c.label}' 유효·가드 통과·예시 감지·본문 불일치`,
        !!r.rx && hit.every(h => r.rx.test(h)) && miss.every(m => !r.rx.test(m)), r.error || '');
    }
    // 20-2. 결합 정규식 분리 = buildCombinedPat 역변환 (OR 의미 보존)
    const cU = sandbox('ui-state.js', ['buildCombinedPat']);
    const comb = vm.runInContext('buildCombinedPat', cU)(new Set(core.map(c => c.val)));
    const parts = splitPat(comb);
    const probe = ['제1장 시작', 'Chapter 1', '프롤로그', '<제1장. 부활>', '01', '그는 걸었다.', '2026년'];
    const rxAll = new RegExp(comb, 'i'), rxParts = parts.map(x => new RegExp(x, 'i'));
    check('[파이프라인] 결합 정규식 → 개별 5개 분리, 매칭 결과 동일', parts.length === 5 && probe.every(l => rxAll.test(l) === rxParts.some(r => r.test(l))), JSON.stringify(parts));
    check('[파이프라인] 감싸지 않은 정규식·빈 대안·역참조는 쪼개지 않음',
      splitPat('^(소설명 \\d+|\\d+화|\\d+$)').length === 1 && splitPat('^(?:a|)').length === 1 && splitPat('^(?:(a)\\1|b)').length === 1 && splitPat('').length === 0);
    // 20-3. 3단계 필터 — 소설 본문 노이즈
    const novel = [
      '프롤로그', '', '본문 시작이다.', '',
      '1', '', '그는 걸었다.', '2026', '그 해 겨울이었다.', '',
      '2', '', '"1화 봤어?"', '3 명의 병사가 달려왔다.', '', '【레벨이 올랐습니다】', '', '-끝-', '',
      '3', '', '본문.', '1. 사과', '2. 배', '',
      '500', '', '본문 노이즈.', '',
      '제2부', '', '1', '', '다시 시작했다.', '',
      '2', '본문이 바로 붙음', '',
      '<제3장. 부활>', '', '본문', '',
      '[특외] 평화로운 일상', '본문 바로', '',
      '*** 3화 ***', '', '본문', '',
    ];
    const pats = core.map(c => c.val);
    const on = detect(novel, { customPats: pats }), off = detect(novel, { customPats: pats, strictContext: false });
    const titles = d => d.items.map(it => it.title);
    const T_ON = titles(on);
    check('[파이프라인] 엄격 모드: 대사·서술문·상태창·종결 표식·번호 목록·연도·금액 제외',
      !T_ON.some(t => ['"1화 봤어?"', '3 명의 병사가 달려왔다.', '【레벨이 올랐습니다】', '-끝-', '1. 사과', '2. 배', '2026', '500'].includes(t)), T_ON.join(' | '));
    check('[파이프라인] 엄격 모드: 프롤로그·숫자 1~3·제2부·부 리셋 후 1·장식 챕터 확정',
      ['프롤로그', '1', '2', '3', '제2부', '<제3장. 부활>', '[특외] 평화로운 일상', '*** 3화 ***'].every(t => T_ON.includes(t)) &&
      on.items.filter(it => it.title === '1').length === 2, T_ON.join(' | '));
    check('[파이프라인] 엄격 모드: 아래가 본문으로 붙은 숫자만 줄은 제외 (위아래 모두 빈 줄 필요)', !on.items.some(it => it.line === 36) && novel[35] === '2');
    check('[파이프라인] 엄격 끄면 빈 줄 검사만 해제 — 붙은 숫자 줄 인정, 연도·금액은 번호 흐름으로 계속 제외',
      off.items.some(it => it.line === 36 && it.title === '2') && !titles(off).includes('2026') && !titles(off).includes('500'));
    check('[파이프라인] 종류 분류: 프롤로그=kw · 제2부=vol · 특외=side', on.items.find(it => it.title === '프롤로그')?.kind === 'kw' &&
      on.items.find(it => it.title === '제2부')?.kind === 'vol' && on.items.find(it => it.title === '[특외] 평화로운 일상')?.kind === 'side');
    const pp = on.stats.pipeline;
    check('[파이프라인] 통계: 패턴별 매칭 합 ≥ 후보(lineIndex 중복 제거) · 단계별 제외 사유',
      pp && pp.patterns === 5 && pp.perPattern.reduce((a, b) => a + b, 0) >= pp.candidates && pp.rejected.sequence >= 1 && pp.rejected.ending >= 1 && pp.rejected.blank >= 1, JSON.stringify(pp));
    check('[파이프라인] 요약 문구에 후보·제외 사유 표시', /^입력 패턴 5개: 본편 \d+화.* — 후보 \d+줄 중 제외 .*번호 흐름/.test(describe(on)) && /빈 줄 검사 끔$/.test(describe(off)), describe(on));
    // 20-4. 번호 연속성 — 첫 목차 1~20, 큰 숫자 시작 제외, 파일명 범위로 기준점
    const seq = ['', '2026', '', '본문', '', '1', '', '본문', '', '2', '', '본문', '', '9', '', '본문', '', '3', '', '본문', ''];
    const sq = detect(seq, { customPat: '^\\d+$' }).items.map(it => it.title);
    check('[파이프라인] 숫자만: 2026 시작 제외 · +5 초과 점프(9) 제외 · 1→2→3 확정', JSON.stringify(sq) === JSON.stringify(['1', '2', '3']), JSON.stringify(sq));
    const r2 = detect(['', '101', '', '본문', '', '102', '', '본문', ''], { customPat: '^\\d+$', range: { start: 101, end: 200, total: 100 } });
    check('[파이프라인] 파일명 범위(101-200)면 101부터 인정', r2.items.length === 2, JSON.stringify(r2.items));
    // 20-5. 같은 줄이 여러 정규식에 맞아도 1번만 수집
    const dup = detect(['', '제1화 시작', '', '본문', '', '제2화 끝', '', '본문'], { customPats: ['^제\\s*\\d+화', '^.*\\d+화.*$', pats[0]] });
    check('[파이프라인] 중복 매칭 줄은 lineIndex 기준 1회', dup.items.length === 2 && dup.stats.pipeline.perPattern.every(n => n === 2) && dup.stats.pipeline.candidates === 2);
    // 20-6. Worker 동등성 (결합 패턴 문자열 + 엄격 옵션 — 직렬화된 파이프라인 함수 동일 동작)
    {
      const raw = novel.join('\n');
      for(const strictContext of [true, false]){
        const w = await runWorker(workerSrc, { type: 'SPLIT', id: 29, payload: { raw, customPat: comb, opts: { strictContext } } });
        check(`[파이프라인] Worker 결과 = 메인 스레드 (엄격 ${strictContext ? '켬' : '끔'})`, w.last.type === 'DONE' && eq(w.last.result, splitChapters(raw, comb, { strictContext })));
      }
    }
    // 20-7. UI·상태 연결 (StateManager 단일 기준)
    check('[파이프라인] 상태값 tocStrictContext (convert 스토어 기본 true)', /tocStrictContext:true\s+\/\/ ★ 선택 정규식 파이프라인/.test(coreSrc));
    check('[파이프라인] 토글 마크업: 체크박스·data-input-action·인라인 스타일 없음',
      /<input type="checkbox" id="optStrictTocCtx" checked data-input-action="toggleStrictTocCtx">/.test(html) && !/optStrictTocCtx[^>]*style=/.test(html));
    check('[파이프라인] 핵심 5종 탭이 기본 탭 · 초기 렌더가 마크업 탭을 따름',
      /<button class="pat-cat-tab on" data-cat="core">핵심 5종<\/button>/.test(html) && /renderChips\(_activeCat\);/.test(ui) && !/renderChips\('popular'\);/.test(ui));
    check('[파이프라인] 토글 핸들러: 상태 변경·저장·편집 보호 후 재감지', /toggleStrictTocCtx: \(el\) => \{[\s\S]{0,400}S\.tocStrictContext=next;[\s\S]{0,700}if\(edited\)\{[\s\S]{0,300}previewToc\(\);/.test(ui));
    check('[파이프라인] 상태 → 체크박스 구독 동기화', /state\.tocStrictContext !== prev\?\.tocStrictContext/.test(ui));
    check('[파이프라인] 저장·복원 (epub_extra.strictTocCtx)', /strictTocCtx:\(typeof S!=='undefined'/.test(st) && /S\.tocStrictContext=s\.strictTocCtx;/.test(st));
    check('[파이프라인] 변환·일괄·미리보기·캐시 키 모두 같은 옵션',
      (conv.match(/strictContext/g) || []).length >= 5 && /strictContext:getTocStrictContext\(\),\n  \};/.test(parser) && /\$\{getTocStrictContext\(\)\}:\$\{JSON\.stringify\(cleanOpts\)\}/.test(parser));
  }

  // ── 21. Phase 30 (UI 정제 1단계) — 측정으로 확인한 접근성·표기 버그 회귀 방지 (docs/baseline.md §7) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const html = read('index.html'), css = read('style.css'), ui = read('ui-state.js'), conv = read('convert.js'), st = read('settings.js'), cs = read('cover-search.js');
    // 21-1. 디자인 지표 측정기 결과 재사용 (같은 계산을 테스트에 복제하지 않음)
    const design = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'measure-design.js'), '--json'], { encoding: 'utf8' }));
    check('[정제1] index.html 클래스는 모두 style.css에 정의', design.html.undefinedClasses.length === 0, design.html.undefinedClasses.join(' '));
    for(const [theme, rows] of Object.entries(design.contrast)){
      const bad = rows.filter(r => r.ratio !== null && r.ratio < 4.5);
      check(`[정제1] 토큰 대비 4.5:1 이상 (${theme})`, bad.length === 0, bad.map(r => `${r.label} ${r.ratio}`).join(', '));
    }
    // 21-2. 단축키: 표 하나가 keydown·표기를 모두 만든다 (예전 'Ctrl+D'·'Ctrl+Enter' 오표기 재발 방지)
    check('[정제1] 마크업에 단축키 문자열 하드코딩 없음', !/Ctrl\s*\+\s*(D|Enter|Space|S)\b/.test(html.replace(/<!--[\s\S]*?-->/g, '')));
    check('[정제1] keydown은 SHORTCUTS 표로 판별', /const sc=SHORTCUTS\.find\(s=>s\.match\(e\)\);/.test(ui) && !/e\.key==='s'\|\|e\.key==='S'\)\{\s*e\.preventDefault\(\);\s*typeof downloadEpub/.test(ui));
    check('[정제1] 표기 요소가 표를 참조 (convert·download)',
      /id="convertBtn"[^>]*data-shortcut="convert"/.test(html) && /id="btmDlBtn"[^>]*data-shortcut="download"/.test(html)
      && (html.match(/data-shortcut-kbd="(convert|download)"/g) || []).length === 2 && /applyShortcutLabels\(\);/.test(ui));
    // 21-3. 이름·라벨·랜드마크
    check('[정제1] <main> 랜드마크 1개', (html.match(/<main\b/g) || []).length === 1 && /<main class="wrap">/.test(html));
    check('[정제1] 드롭존 이름 = 보이는 글자 (aria-label 없음)', /<div class="dz" id="txtDz" tabindex="0" role="button">/.test(html));
    const needName = ['histSortSel', 'cssLine', 'cssFontSize', 'cssLineSlider', 'cssFontSizeSlider', 'cssIndentSlider',
      'cssPadTopSlider', 'cssPadTop', 'cssPadBottomSlider', 'cssPadBottom', 'cssPadLeftSlider', 'cssPadLeft', 'cssPadRightSlider', 'cssPadRight'];
    const unnamed = needName.filter(id => !new RegExp(`id="${id}"[^>]*aria-label="[^"]+"`).test(html));
    check('[정제1] 설정 입력·선택 상자 이름 있음', unnamed.length === 0, unnamed.join(' '));
    check('[정제1] 라벨 for 연결 (폰트·JPG 품질)', /<label for="cssFont">/.test(html) && /<label for="optImgQuality">/.test(html));
    check('[정제1] 스크롤 영역 키보드 접근 (#regexFeedList)', /id="regexFeedList" tabindex="0" role="region" aria-label="[^"]+"/.test(html));
    check('[정제1] 프리셋 목록 자식 listitem · 이름 키보드 실행', /chip\.setAttribute\('role','listitem'\)/.test(st) && /role="listitem">저장된 프리셋 없음/.test(st) && /nameEl\?\.addEventListener\('keydown'/.test(st));
    // 21-4. 표지 썸네일 img alt (axe image-alt)
    const altSites = [
      /img=document\.createElement\('img'\); img\.alt='표지 미리보기';/.test(ui),
      /shown\.alt='표지 미리보기'/.test(conv),
      /img\.src=dataUrl; img\.alt='표지 미리보기';/.test(conv),
      /img\.src=objUrl; img\.alt='표지 미리보기'; img\.dataset\.blobUrl=objUrl;/.test(conv),
      /<img id="bthumb_'\+i\+'" src="" alt="표지">/.test(conv),
      /img\.alt='표지';img\.classList\.add\('js-convert-img'\)/.test(conv),   // Phase 32: cssText → 클래스
      /img\.alt = '표지 미리보기';\n\s*img\.dataset\.blobUrl = objUrl;/.test(cs),
    ];
    check('[정제1] 표지 썸네일 img 7곳 alt', altSites.every(Boolean), JSON.stringify(altSites));
    // 21-5. 비활성 패턴 버튼은 실제 disabled (흐림만 하던 이전 방식 금지)
    check('[정제1] setPatIdle 단일 경로 · 버튼 disabled', /function setPatIdle\(idle\)\{[\s\S]{0,300}b\.disabled=!!idle;/.test(conv)
      && !/classList\.(add|remove)\('is-idle'\)/.test(conv + ui) && /#patSection\.is-idle \.pat-actions\{pointer-events:none\}/.test(css));
    // 21-6. 터치 영역 24px
    check('[정제1] 슬라이더·작은 선택 상자 24px', /\.css-slider\{[^}]*height:24px/.test(css) && /\.pad-slider\{[^}]*height:24px/.test(css) && /\.inp-xs\{[^}]*min-height:24px/.test(css));
  }

  // ── 22. Phase 31 (UI 정제 2단계 — 성능) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const html = read('index.html'), parser = read('parser.js'), conv = read('convert.js'), sw = read('sw.js');
    const bootExists = fs.existsSync(path.join(ROOT, 'theme-boot.js'));
    const boot = bootExists ? read('theme-boot.js') : '';
    check('[정제2] theme-boot.js 파일 있음', bootExists);
    // 22-1. 스크립트: theme-boot.js만 동기(head), 나머지는 defer + 원래 실행 순서 유지
    const tags = [...html.matchAll(/<script src="([^"]+)"([^>]*)><\/script>/g)].map(m => ({ src: m[1], attrs: m[2] }));
    const order = tags.map(t => t.src);
    check('[정제2] 스크립트 순서 유지', JSON.stringify(order) === JSON.stringify(['theme-boot.js', 'lib/jszip.min.js', 'spell.js', 'parser.js', 'epub-gen.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js']), order.join(','));
    check('[정제2] theme-boot.js 외 전부 defer', tags.filter(t => t.src !== 'theme-boot.js').every(t => /\bdefer\b/.test(t.attrs)) && !/\bdefer\b/.test(tags[0].attrs));
    const head = html.slice(0, html.indexOf('</head>'));
    check('[정제2] theme-boot.js는 <head>, style.css 뒤', head.indexOf('<script src="theme-boot.js">') > head.indexOf('href="style.css"') && head.includes('<script src="theme-boot.js">'));
    check('[정제2] theme-boot.js SW 프리캐시', /'\.\/theme-boot\.js'/.test(sw));
    // 22-2. theme-boot 동작: 허용값만 적용, 저장소 오류에도 예외 없음
    const runBoot = store => {
      if (!bootExists) return {};
      const attrs = {};
      const ctx = { document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
        localStorage: { getItem: k => { if (store === 'throw') throw new Error('denied'); return store[k] ?? null; } } };
      vm.runInNewContext(boot, ctx);
      return attrs;
    };
    const a1 = runBoot({ novelepub_theme: 'dark', novelepub_skin: 'forest' });
    const a2 = runBoot({ novelepub_theme: '<x>', novelepub_skin: 'terracotta' });
    let threw = false; try { runBoot('throw'); } catch (e) { threw = true; }
    check('[정제2] theme-boot: 다크·포레스트 적용 / 이상값·기본 스킨 무시 / 저장소 오류 무시',
      a1['data-theme'] === 'dark' && a1['data-skin'] === 'forest' && !('data-theme' in a2) && !('data-skin' in a2) && !threw, JSON.stringify({ a1, a2, threw }));
    // 22-3. 목차 확인: 감지 중 표시 → 다음 화면 → 감지 (finally로 표시 해제)
    check('[정제2] previewToc 래퍼: 표시 → 다음 화면 → 실행 → 해제',
      /async function previewToc\(\)\{[\s\S]{0,200}return _previewTocRun\(\);\s*_setTocBusy\(true\);\s*try\{\s*await _afterNextPaint\(\);\s*return await _previewTocRun\(\);\s*\}finally\{\s*_setTocBusy\(false\);/.test(parser)
      && /async function _previewTocRun\(\)\{/.test(parser));
    // _afterNextPaint: rAF가 없거나 탭이 숨겨져도 반드시 끝남
    const anpSrc = (parser.match(/function _afterNextPaint\(\)\{[\s\S]*?\n\}/) || [''])[0];
    const anpCtx = { document: { hidden: true }, setTimeout, Promise };
    let anpDone = false;
    if (anpSrc) {
      vm.runInNewContext(anpSrc + '\nthis.f=_afterNextPaint;', anpCtx);
      anpDone = await Promise.race([anpCtx.f().then(() => true), new Promise(r => setTimeout(() => r(false), 500))]);
    }
    check('[정제2] _afterNextPaint: 숨겨진 탭·rAF 없음에서도 진행', anpSrc.length > 0 && anpDone === true);
    check('[정제2] 감지 결과 계산과 목차 렌더링 사이 양보 + 최신 요청 확인',
      /await yieldToMain\(\);\s*if\(seq!==_previewTocSeq\) return;\s*S\.tocItems=found;\s*renderTocItems\(\);/.test(parser));
    check('[정제2] 유사 목차 후보: 시작 전·1만 줄마다 양보', /if\(canYield\) await yieldToMain\(\);\s*for\(let i=0;i<n;i\+\+\)\{[\s\S]{0,260}if\(canYield&&i%10000===9999\) await yieldToMain\(\);/.test(parser));
    check('[정제2] 감지 Worker 기준 2만 줄', /const DETECT_WORKER_MIN_LINES=20000;/.test(conv) && /lines\.length<DETECT_WORKER_MIN_LINES/.test(conv) && !/lines\.length<100000\|\|typeof Worker/.test(conv));
    // 22-4. 스크립트 실행 전 첫 화면 = 초기화 후 상태 (파일 없음 → 패턴 버튼 비활성)
    check('[정제2] 첫 화면부터 패턴 버튼 비활성', /<div class="meta-block is-idle" id="patSection">/.test(html)
      && /data-action="previewToc" disabled>목차 확인<\/button><button class="btn btn-ghost btn-sm" data-action="autoSplitByInterval" disabled>/.test(html));
  }


  // ── 23. Phase 32 (UI 정제 3단계 — 디자인 축소) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const html = read('index.html'), css = read('style.css'), core = read('core.js'), ui = read('ui-state.js'), parser = read('parser.js');
    const jsFiles = ['spell.js', 'parser.js', 'epub-gen.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js'];
    const allJs = jsFiles.map(read).join('\n');
    // 23-1. 정적 지표 — tests/measure-design.js와 같은 계산 (기준선 dfd847b: 색 22회·반경 4종·그림자 33종·무한 11·화면 이모지 218·cssText 73)
    let m = null;
    try { m = JSON.parse(require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'tests/measure-design.js'), '--json'], { encoding: 'utf8' })); } catch (e) { m = null; }
    const js = m ? Object.values(m.js) : [];
    const sum = k => js.reduce((a, v) => a + (v[k] || 0), 0);
    check('[정제3] CSS 규칙 안 색상·반경·그림자 리터럴 0 (토큰만)', !!m && m.css.colorLiteralOccurrencesInRules === 0 && m.css.uniqueRadiusLiterals.length === 0 && m.css.uniqueShadowLiterals === 0,
      m ? `색 ${m.css.colorLiteralOccurrencesInRules} · 반경 ${m.css.uniqueRadiusLiterals.join(',')} · 그림자 ${m.css.uniqueShadowLiterals}` : '측정 실패');
    check('[정제3] 무한 반복 애니메이션 1개 이하 (진행 막대 광택만)', !!m && m.css.infiniteAnimationDecls <= 1, m ? m.css.infiniteAnimations.join(' / ') : '');
    check('[정제3] 화면에 보이는 이모지 0 (HTML·JS)', !!m && m.html.emojiCharsUi === 0 && sum('emojiUi') === 0, m ? `HTML ${m.html.emojiCharsUi} · JS ${sum('emojiUi')}` : '');
    check('[정제3] JS 인라인 스타일 대입 80곳 이하 · cssText 10곳 이하 (동적 값만)', !!m && sum('styleAssign') <= 80 && sum('styleCssText') <= 10, m ? `${sum('styleAssign')} · cssText ${sum('styleCssText')}` : '');
    // 23-2. 아이콘: 스프라이트 정의 = icon() 이름표 = 실제 사용처
    const symbols = new Set([...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map(x => x[1]));
    const names = new Set(((core.match(/const ICON_NAMES=new Set\(\[([^\]]*)\]\)/) || ['', ''])[1].match(/'([\w-]+)'/g) || []).map(x => x.slice(1, -1)));
    check('[정제3] SVG 스프라이트 1개 (body 첫 자식, 숨김)', /<body[^>]*>\s*(?:<!--[^]*?-->\s*)?<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" class="ico-sprite" hidden aria-hidden="true">/.test(html) && (html.match(/class="ico-sprite"/g) || []).length === 1);
    check('[정제3] icon() 이름표 = 스프라이트 심볼', names.size >= 10 && [...names].every(n => symbols.has(n)) && [...symbols].every(n => names.has(n)), [...names].filter(n => !symbols.has(n)).join(','));
    const usedHtml = [...html.matchAll(/<use href="#i-([\w-]+)"/g)].map(x => x[1]);
    const usedJs = [...allJs.matchAll(/\bicon\('([\w-]+)'/g)].map(x => x[1]);
    check('[정제3] 사용 중인 아이콘이 모두 정의됨', usedHtml.length > 0 && usedJs.length > 0 && [...usedHtml, ...usedJs].every(n => symbols.has(n)), [...usedHtml, ...usedJs].filter(n => !symbols.has(n)).join(','));
    // icon() 동작: 장식용(aria-hidden) · 모르는 이름은 빈 문자열
    const iconSrc = (core.match(/const ICON_NAMES=[^\n]*\nfunction icon\([\s\S]*?\n\}/) || [''])[0];
    const ictx = {};
    if (iconSrc) vm.runInNewContext(iconSrc + '\nthis.icon=icon;', ictx);
    check('[정제3] icon(): aria-hidden SVG · 모르는 이름은 빈 문자열', !!ictx.icon && /^<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-alert"\/><\/svg>$/.test(ictx.icon('alert')) && ictx.icon('nope') === '' && /class="ico big"/.test(ictx.icon('book', 'big')));
    check('[정제3] Toast 종류별 아이콘이 모두 정의됨', /const icons = \{ info:'info', success:'check-circle', error:'x-circle', warn:'alert' \}/.test(core) && ['info', 'check-circle', 'x-circle', 'alert'].every(n => symbols.has(n)));
    check('[정제3] 테마 버튼 아이콘은 _setThemeIcon 한 곳에서', /function _setThemeIcon\(btn, ?theme\)/.test(ui) && (ui.match(/_setThemeIcon\(/g) || []).length >= 4 && !/ibtn-icon[^\n]*textContent\s*=/.test(allJs));
    // 23-3. JS 인라인 스타일 → 클래스: 추가하는 js- 클래스는 CSS에 정의, 정의한 js- 클래스는 사용
    const addedJs = new Set([...allJs.matchAll(/classList\.add\('(js-[\w-]+)'\)/g)].map(x => x[1]));
    const definedJs = new Set([...css.matchAll(/\.(js-[\w-]+)\.\1\{|#[\w-]+\.(js-[\w-]+)\{/g)].map(x => x[1] || x[2]));
    check('[정제3] JS가 붙이는 js- 클래스 = CSS 정의', addedJs.size >= 50 && [...addedJs].every(c => definedJs.has(c)) && [...definedJs].every(c => addedJs.has(c)),
      [...addedJs].filter(c => !definedJs.has(c)).concat([...definedJs].filter(c => !addedJs.has(c)).map(c => '미사용 ' + c)).slice(0, 6).join(','));
    check('[정제3] 표시 전환은 setShown(hidden) — style.display 대입 0', !/\.style\.display\s*=(?!=)/.test(allJs));
    check('[정제3] 처음 숨김인 영역은 마크업 hidden + 보일 때 display는 CSS', /<div id="progressSparkline" class="progress-sparkline" hidden>/.test(html) && /<div id="convertReport" role="status" aria-live="polite" hidden>/.test(html)
      && /#convertReport\{display:block;/.test(css) && /\.progress-sparkline\{display:block;/.test(css));
    check('[정제3] 상태 스타일은 클래스·속성으로 (패턴 검사·선택 모드·간격 분할·hover)',
      /#pattern\[data-check="ok"\]\{border-color:var\(--green\)\}/.test(css) && /#toc-select-mode-btn\.is-on\{/.test(css) && /\.btn\[data-split="patternFound"\]:not\(:disabled\)\{color:var\(--text3\)\}/.test(css)
      && !/addEventListener\('mouse(enter|leave)',\s*\(\)\s*=>\s*\{\s*\w+\.style\./.test(allJs));
    // 23-4. 흐림(opacity)으로 글자를 낮추면 대비 4.5:1 미달 — 평면 배경에서 axe가 잡아낸 2곳
    const ssb = (parser.match(/function _syncSplitBtn\(state\)\{[\s\S]*?\n\}/) || [''])[0];
    check('[정제3] 간격 분할 버튼: 인라인 opacity 없음', ssb.length > 0 && !/style\.opacity/.test(ssb) && /btn\.dataset\.split=/.test(ssb));
    check('[정제3] 요약 칩 OFF: opacity 대신 text3', /\.opt-badge\.off\{color:var\(--text3\)\}/.test(css) && !/\.opt-badge\.off\{[^}]*opacity/.test(css));
  }

  // ── 24. Phase 33 (UI 정제 4단계 — 정보 구조) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const html = read('index.html'), css = read('style.css'), parser = read('parser.js'), ui = read('ui-state.js'), conv = read('convert.js');
    const conv0 = html.slice(html.indexOf('<div id="page-convert"'), html.indexOf('<!-- /page-convert -->'));
    const pos = s => conv0.indexOf(s);
    const between = (a, b, x) => { const i = pos(a), j = conv0.indexOf(b, i), k = conv0.indexOf(x, i); return i >= 0 && j > i && k > i && k < j; };
    // 24-1. 기본 경로만 펼침: 파일 → 제목·작가 → 감지 결과 → (표지·글꼴) — 나머지는 접힌 details
    check('[정제4] 감지 결과(#regexFeed)는 처음부터 자리 잡음 · 분할 규칙보다 위', /<div class="regex-feed" id="regexFeed">/.test(html) && pos('id="regexFeed"') > 0 && pos('id="regexFeed"') < pos('id="patRuleBox"'));
    check('[정제4] 정규식 입력·목차 확인·간격 분할·패턴 직접 지정은 #patRuleBox 안 (기본 접힘)',
      /<details class="adv-box" id="patRuleBox">/.test(html) && ['id="pattern"', 'data-action="autoSplitByInterval"', 'id="patAdvanced"', 'id="optStrictTocCtx"'].every(x => between('id="patRuleBox"', '<!-- /장화 분할 규칙 블록 -->', x)));
    check('[정제4] 목차 편집 패널은 #tocEditBox 안 (기본 접힘) · 머리에 검수 요약',
      /<details class="adv-box toc-edit-box" id="tocEditBox">/.test(html) && between('id="tocEditBox"', '</details>', 'id="tocPanel"') && /id="tocReviewBadge" class="toc-review-badge" hidden/.test(html)
      && /badge\.textContent=total\?\('확인할 항목 '\+total\+'건'\):'검수 이상 없음'/.test(parser));
    check('[정제4] 삽화는 접히는 섹션(#illBox) — 섹션 머리가 summary', /<details class="sec sec-fold" id="illBox">\s*<summary class="sec-hdr">/.test(html) && between('id="illBox"', '</details>', 'id="illDz"'));
    check('[정제4] 표지·글꼴·미리보기는 #convertSide 한 묶음 — 장/화 뒤, 삽화 앞 (모바일 순서)',
      ['id="coverThumb"', 'id="coverUrlInp"', 'id="convFont"', 'id="miniReaderPreview"'].every(x => between('id="convertSide"', '<!-- /cv-side -->', x))
      && pos('id="patSection"') < pos('id="convertSide"') && pos('id="convertSide"') < pos('id="illBox"') && !/id="coverThumb"[\s\S]*id="txtDz"/.test(conv0));
    // 24-2. 펼치는 경로: 사용자가 목차를 보려 할 때만 — 자동 감지는 접힌 채
    check('[정제4] previewToc 클릭(EventDelegate)만 목차 패널을 펼침 · 파일 로드 자동 감지는 펼치지 않음',
      /previewToc:\s*\(\)\s*=>\s*\{\s*typeof openTocEditor==='function'&&openTocEditor\(\);/.test(ui) && !/openTocEditor/.test(conv));
    check('[정제4] 목차 항목으로 이동·감지 실패도 펼침', /function tocScrollToIndex\(i\)\{\n  if\(!_tocVS\|\|i==null\|\|!S\.tocItems\[i\]\) return;\n  openTocEditor\(\);/.test(parser)
      && /getElementById\('patRuleBox'\)\?\.setAttribute\('open',''\);\n    document\.getElementById\('patAdvanced'\)\?\.setAttribute\('open',''\);\n    openTocEditor\(\);/.test(parser));
    // openTocEditor 동작: 접혀 있으면 펼치고 가상 목록을 한 번 다시 그림 · 이미 열려 있으면 아무것도 안 함 · 요소 없으면 안전
    const oteSrc = (parser.match(/function openTocEditor\(\)\{[\s\S]*?\n\}/) || [''])[0];
    let oteOk = false;
    if (oteSrc) {
      const box = { open: false }; let refreshed = 0; let present = true;
      const ctx = { document: { getElementById: id => (present && id === 'tocEditBox') ? box : null }, _tocVS: { refresh: () => refreshed++ } };
      vm.runInNewContext(oteSrc + '\nthis.f=openTocEditor;', ctx);
      ctx.f(); const a = box.open === true && refreshed === 1;
      ctx.f(); const b = refreshed === 1;
      present = false; let c = true; try { ctx.f(); } catch (e) { c = false; }
      oteOk = a && b && c;
    }
    check('[정제4] openTocEditor(): 펼침 + 목록 다시 그리기 1회 · 이미 열림이면 무동작 · 요소 없으면 안전', oteOk);
    check('[정제4] summary로 직접 펼쳐도 목록 다시 그림 (테스트 VM 안전 가드)', /if\(typeof document!=='undefined'\) document\.getElementById\('tocEditBox'\)\?\.addEventListener\('toggle',e=>\{ if\(e\.target\?\.open\) _tocVS\?\.refresh\?\.\(\); \}\);/.test(parser));
    check('[정제4] 목차 되돌리기 단축키는 패널이 펼쳐져 있을 때만', /id:'undoToc'[\s\S]{0,300}getElementById\('tocEditBox'\)\?\.open!==false/.test(ui));
    check('[정제4] 파일 1개면 정렬 단추 숨김', /listWrap\?\.classList\.toggle\('is-single',files\.length<2\)/.test(conv)
      && /\.file-list-wrap\.is-single \[data-action="sortTxtAuto"\],\.file-list-wrap\.is-single \[data-action="sortTxtAlpha"\]\{display:none\}/.test(css));
    // 24-3. 데스크톱 2단 — 머리·탭·하단 바는 넓은 폭 고정, 본문은 변환 탭만 넓힘
    const mq = (css.match(/@media \(min-width:1100px\)\{[\s\S]*?\n\}/) || [''])[0];
    check('[정제4] 1100px 이상: 변환 탭 2단 그리드 · 오른쪽 열 고정(sticky)',
      /#page-convert\.page\.on\{display:grid;grid-template-columns:minmax\(0,1fr\) var\(--side-w\)/.test(mq) && /#page-convert > \.cv-side\{grid-column:2;[^}]*position:sticky/.test(mq) && /\.wrap:has\(> #page-convert\.on\)\{max-width:var\(--content-max-wide\)\}/.test(mq));
    check('[정제4] 머리·탭 줄·하단 바는 --chrome-max (탭을 바꿔도 위치 고정)', (css.match(/calc\(\(100% - var\(--chrome-max\)\)\/2 \+ 16px\)/g) || []).length === 2
      && /\.btm-inner\{flex:1;max-width:var\(--chrome-max\)/.test(css) && /:root\{--chrome-max:var\(--content-max-wide\)\}/.test(mq));
    // 24-4. 레이아웃 이동 방지 (첫 화면 안으로 올라온 영역들)
    check('[정제4] 레이아웃 이동 방지: 감지 목록 높이 고정 · 파일 전 목차 상자 숨김 · 요약 칩 자리 · 드롭존 높이 즉시 · 빈 미리보기 줄 자리',
      /\.regex-feed-list\{max-height:220px;min-height:var\(--feed-min-h\)/.test(css) && /#patSection\.is-idle ~ \.toc-edit-box\{display:none\}/.test(css)
      && /\.cv-side \.opt-summary-grid\{min-height:var\(--summary-min-h\)/.test(mq) && /\.dz\.ok\{[^}]*transition:border-color var\(--dur-fast\),background var\(--dur-fast\)\}/.test(css)
      && /<div class="feed-item-preview">\$\{prevSafe\?prevSafe\+'…':'&nbsp;'\}<\/div>/.test(ui));
  }

  // ── 25. Phase 34 (신뢰 기능) ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const eg = read('epub-gen.js'), conv = read('convert.js'), html = read('index.html'), css = read('style.css'), ui = read('ui-state.js'), st = read('settings.js'), parser = read('parser.js');
    // 25-1. 구조 검사기 — epub-gen.js의 검사 부분만 따로 실행 (DOM 없음 → 가벼운 XML 검사 사용)
    const VC = vm.createContext({ console, JSZip, Uint8Array, decodeURIComponent, Date, Promise, Set, Map, String, Object, JSON, RegExp, Array, Number, Math });
    const vStart = eg.indexOf('// 가벼운 XML 형식 검사');
    let validate = null, wf = null, resolve = null;
    try { vm.runInContext(eg.slice(vStart), VC); validate = VC.validateEpubZip; wf = VC._xmlWellFormedLite; resolve = VC._epubResolve; } catch (e) { validate = null; }
    check('[신뢰] 구조 검사기 로드 (epub-gen.js validateEpubZip)', vStart > 0 && typeof validate === 'function');
    if (typeof validate === 'function') {
      check('[신뢰] 경로 해석: 상대·../·%인코딩·#조각', resolve('OEBPS/Text/a.xhtml', '../Images/%ED%91%9C.jpg#x') === 'OEBPS/Images/표.jpg' && resolve('OEBPS/content.opf', 'Text/a.xhtml') === 'OEBPS/Text/a.xhtml');
      const wfCases = [['<a><b/></a>', true], ['<a x="1" y=\'2\'>t &amp; &#44; &#x41;</a>', true], ['<?xml version="1.0"?><!DOCTYPE html><a><!-- c --><![CDATA[<x>]]></a>', true],
        ['<a><b></a>', false], ['<a>&nbsp;</a>', false], ['<a x=1></a>', false], ['<a></a><b></b>', false], ['<a x="1" x="2"></a>', false], ['<a>1 < 2</a>', false], ['<a>', false]];
      check('[신뢰] 가벼운 XML 형식 검사: 정상 3 · 오류 7', wfCases.every(([t, ok]) => (wf(t) === null) === ok), wfCases.filter(([t, ok]) => (wf(t) === null) !== ok).map(x => x[0]).join(' | '));
      // 이 테스트가 만든 EPUB 전부 — 9개 항목 모두 통과해야 함
      const outs = fs.readdirSync(OUT_DIR).filter(f => f.endsWith('.epub'));
      const bad = [];
      for (const f of outs) {
        const buf = fs.readFileSync(path.join(OUT_DIR, f));
        const r = await validate(await JSZip.loadAsync(buf), new Uint8Array(buf.slice(0, 128)));
        if (r.passed !== r.total) bad.push(f + ': ' + r.checks.filter(c => !c.ok).map(c => c.id + ' ' + c.issues[0]).join('; '));
      }
      check(`[신뢰] 생성한 EPUB ${outs.length}개 모두 구조 검사 9/9 통과`, outs.length >= 10 && !bad.length, bad.slice(0, 3).join(' / '));
      // 일부러 망가뜨린 EPUB — 각각 의도한 검사 항목만 실패해야 함
      const base = fs.readFileSync(path.join(OUT_DIR, '14_edited_insert.epub'));
      const opfP = 'OEBPS/content.opf';
      const firstText = z => Object.keys(z.files).find(k => /Text\/.*\.xhtml$/.test(k) && !/cover/.test(k));
      const muts = [
        ['mimetype 압축', ['mimetype'], async () => { const z = await JSZip.loadAsync(base), n = new JSZip(); for (const k of Object.keys(z.files)) { if (!z.files[k].dir) n.file(k, await z.file(k).async('uint8array'), { compression: 'DEFLATE' }); } return [n, true]; }],
        ['mimetype 첫 항목 아님', ['mimetype'], async () => { const z = await JSZip.loadAsync(base), n = new JSZip(); for (const k of Object.keys(z.files)) { if (!z.files[k].dir && k !== 'mimetype') n.file(k, await z.file(k).async('uint8array')); } n.file('mimetype', 'application/epub+zip', { compression: 'STORE' }); return [n, true]; }],
        ['본문 파일 삭제', ['manifest', 'refs'], async z => { z.remove('OEBPS/Text/chapter_0005.xhtml'); return [z]; }],
        ['manifest 밖 파일', ['manifest'], async z => { z.file('OEBPS/extra.txt', 'x'); return [z]; }],
        ['XHTML 태그 짝 오류', ['xml'], async z => { const k = firstText(z); z.file(k, (await z.file(k).async('string')).replace('</p>', '</q>')); return [z]; }],
        ['정의 안 된 엔티티', ['xml'], async z => { const k = firstText(z); z.file(k, (await z.file(k).async('string')).replace('</body>', '<p>a &nbsp; b</p></body>')); return [z]; }],
        ['media-type 불일치', ['mediatype'], async z => { z.file(opfP, (await z.file(opfP).async('string')).replace('media-type="text/css"', 'media-type="text/plain"')); return [z]; }],
        ['spine idref 없음', ['spine'], async z => { z.file(opfP, (await z.file(opfP).async('string')).replace('<spine toc="ncx">', '<spine toc="ncx"><itemref idref="nope"/>')); return [z]; }],
        ['dc:language 없음', ['opf'], async z => { z.file(opfP, (await z.file(opfP).async('string')).replace(/<dc:language>[^<]*<\/dc:language>/, '')); return [z]; }],
        ['이미지 참조 끊김', ['refs'], async z => { const k = firstText(z); z.file(k, (await z.file(k).async('string')).replace('</body>', '<img src="../Images/none.jpg" alt=""/></body>')); return [z]; }],
        ['목차 조각 id 없음', ['refs'], async z => { const k = 'OEBPS/nav.xhtml'; z.file(k, (await z.file(k).async('string')).replace(/href="(Text\/[^"#]+)"/, 'href="$1#nope"')); return [z]; }],
      ];
      const mutBad = [];
      for (const [name, expect, fn] of muts) {
        const [z, keepMime] = await fn(await JSZip.loadAsync(base));
        if (!keepMime) z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
        const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        const r = await validate(await JSZip.loadAsync(buf), new Uint8Array(buf.slice(0, 128)));
        const failed = r.checks.filter(c => !c.ok).map(c => c.id).sort().join(',');
        if (failed !== expect.slice().sort().join(',')) mutBad.push(`${name}: 실패 항목 [${failed}] (기대 [${expect.join(',')}])`);
      }
      check(`[신뢰] 일부러 망가뜨린 EPUB ${muts.length}종 — 각각 의도한 항목만 실패`, !mutBad.length, mutBad.slice(0, 3).join(' / '));
    }
    check('[신뢰] 변환 직후 구조 검사 (스트리밍 저장은 생략) · 새 변환이면 이전 결과 버림',
      /_runEpubCheck\(streamed\?null:blob\);/.test(conv) && /if\(seq!==_epubCheckSeq\) return;/.test(conv) && /_epubCheckSeq\+\+;   \/\/ ★ Phase 34/.test(conv) && /<div id="epubCheckReport" role="status" aria-live="polite" hidden><\/div>/.test(html));
    check('[신뢰] 구조 검사 결과 문구는 escHtml · EPUBCheck 전체가 아님을 표시', /r\.checks\.map\(c=>`<li class="\$\{c\.ok\?'is-ok':'is-bad'\}">\$\{icon\(c\.ok\?'check':'x-circle'\)\}<span>\$\{escHtml\(c\.label\)\}/.test(conv) && /c\.issues\.map\(escHtml\)/.test(conv) && /EPUBCheck 전체 검사를 대신하지는 않아요/.test(conv));
    // 25-2. 실제 미리보기 — 스크립트 실행 없는 iframe · CSP 안에서 CSS 적용
    check('[신뢰] 미리보기 iframe: sandbox="allow-same-origin"만 (allow-scripts 없음)', /<iframe id="previewFrame" sandbox="allow-same-origin" title="[^"]+"><\/iframe>/.test(html) && !/<iframe[^>]*allow-scripts/.test(html));
    check('[신뢰] 미리보기: 생성 스타일시트(adoptedStyleSheets) · style 속성은 CSSOM · script·on* 제거 · 이미지 blob: · 글꼴 data:',
      /fdoc\.adoptedStyleSheets=cssList\.map/.test(conv) && /new fwin\.CSSStyleSheet\(\)/.test(conv) && /el\.style\.cssText=inlineStyles\[k\]/.test(conv)
      && /x\.querySelectorAll\('script'\)\.forEach\(n=>n\.remove\(\)\)/.test(conv) && /if\(\/\^on\/i\.test\(a\.name\)\) el\.removeAttribute/.test(conv)
      && /url='data:'\+mt\+';base64,'/.test(conv) && /URL\.createObjectURL\(new Blob\(\[await f\.async\('uint8array'\)\]/.test(conv) && /\/\\\.\(\?:ttf\|otf\|woff2\?\)\$\/i\.test\(p\)/.test(conv));
    check('[신뢰] 미리보기 정리: 결과 초기화 때 blob: URL 해제 · 이전/다음은 문서 단위 · 기기 단추는 미니 리더와 같은 상태',
      /_pvRelease\(\);      \/\/ ★ Phase 34/.test(conv) && /if\(_pv&&!document\.getElementById\('previewStage'\)\?\.hidden\)\{ previewShowDoc\(_pv\.idx\+\(dir<0\?-1:1\)\); return; \}/.test(conv)
      && /const pvDev=document\.getElementById\('previewDevice'\);/.test(ui) && (html.match(/data-action="setReaderDevice"/g) || []).length === 8
      && /previewPickDoc: \(el\) => \{ typeof previewShowDoc==='function'&&previewShowDoc/.test(ui));
    // 25-3. 본문 정리 전후 비교
    const Gs = e => { try { return G(e); } catch (x) { return null; } };   // 이전 코드에서는 없음 → 실패로 기록 (중단하지 않음)
    const has3 = ['alignCleanupLines', 'buildCleanupDiff', 'cleanupChangedSpan'].every(n => typeof Gs(n) === 'function');
    const align = has3 ? G('alignCleanupLines') : () => null, cdiff = has3 ? G('buildCleanupDiff') : () => ({ changed: -1, hunks: [], total: 0, truncated: 0 }), span = has3 ? G('cleanupChangedSpan') : () => null;
    const j = x => JSON.stringify(x);
    check('[신뢰] 정렬: 여러 줄→한 줄 · 지운 줄', j(align(['가나다', '다라마바', '사아', '후기'], ['가나다', '다라마바 사아'])) === j([{ t: '=', a: '가나다', b: '가나다' }, { t: '~', a: ['다라마바', '사아'], b: '다라마바 사아' }, { t: '-', a: '후기' }]));
    check('[신뢰] 정렬: 한 줄 고침 · 중간 삭제', j(align(['"안녕..."', '둘'], ['“안녕…”', '둘'])) === j([{ t: '~', a: ['"안녕..."'], b: '“안녕…”' }, { t: '=', a: '둘', b: '둘' }])
      && j(align(['a', 'x', 'b'], ['a', 'b'])) === j([{ t: '=', a: 'a', b: 'a' }, { t: '-', a: 'x' }, { t: '=', a: 'b', b: 'b' }]));
    check('[신뢰] 바뀐 가운데 구간', j(span('그는 "안녕..." 했다', '그는 “안녕…” 했다')) === j([3, 10, 8]));
    const wrapLine = '가나다라마바사아자차카타파하'.repeat(3);
    const chs = [['1화', ['가나다라마바사아자차카타파하가나다라마바사', '아자차카타파하가나다라마바사아자차카타파하', '끝.', '', '정말이야...'].join('\n')], ['2화', '바뀌지 않는 줄\n둘째 줄'], ['3화', '보통 문장\n작가의 말\n선작 부탁드려요']];
    const dOff = cdiff(chs, { noise: false, hardWrap: false, symbols: false, mergeShort: false });
    const dOn = cdiff(chs, { noise: true, noisePresets: [], noiseCustom: '^작가의 말$', hardWrap: false, symbols: true, mergeShort: false, quoteStyle: 'keep' });
    check('[신뢰] 전후 비교: 옵션 끔 → 바뀐 챕터 0', dOff.changed === 0 && dOff.hunks.length === 0 && dOff.total === 3, j(dOff).slice(0, 120));
    check('[신뢰] 전후 비교: 기호 정리·잡음 줄 → 해당 챕터만, 지운 줄은 -, 고친 줄은 + (짝 있음)',
      dOn.changed === 2 && dOn.hunks.map(h => h.title).join() === '1화,3화'
      && dOn.hunks[0].rows.some(r => r.t === '+' && r.text === '정말이야…' && r.pair === '정말이야...')
      && dOn.hunks[1].rows.some(r => r.t === '-' && r.text === '작가의 말'), j(dOn.hunks.map(h => h.rows)).slice(0, 300));
    const many = Array.from({ length: 50 }, (_, i) => [`${i + 1}화`, '그는...']);
    const dMany = cdiff(many, { symbols: true, quoteStyle: 'keep' }, { limit: 30 });
    check('[신뢰] 전후 비교: 표시 30개 제한 · 나머지는 개수', dMany.hunks.length === 30 && dMany.truncated === 20 && dMany.changed === 50);
    check('[신뢰] 전후 비교 UI: 펼쳤을 때만 계산 · 옵션·목차가 바뀌면 다시 · 본문은 escHtml · del/ins 요소',
      /<details class="adv-box" id="cleanupDiffBox">/.test(html) && /if\(!document\.getElementById\('cleanupDiffBox'\)\?\.open\) return;/.test(st) && /scheduleCleanupDiff\(\);   \/\/ ★ Phase 34/.test(st)
      && /typeof scheduleCleanupDiff==='function'&&scheduleCleanupDiff\(\);/.test(ui) && /<del class="cdiff-row is-del">/.test(st) && /<ins class="cdiff-row is-add">/.test(st)
      && !/\$\{t\}|\$\{cut\}|\$\{r\.text\}/.test(st) && /function getRawChaptersForCleanupDiff\(\)\{\n  if\(!S\.txtFiles\?\.length\|\|!S\.tocItems\?\.length\) return null;/.test(parser));
  }
  // ── 26. Phase 35 (일괄 변환 자동 사전 분석) ──
  //   이전 코드에는 사전 분석 함수가 없음 → 중단하지 않고 실패 1건으로 기록
  try {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const conv = read('convert.js'), html = read('index.html'), ui = read('ui-state.js'), css = read('style.css');
    const { generate, SPECS } = require('./gen-realistic.js');
    // _BATCH_PRESETS는 배열 리터럴(문자열 안 중괄호) → extract 대신 선언 구간을 그대로 평가해 주입
    const presetSrc = (conv.match(/const _BATCH_PRESETS = (\[[\s\S]*?\n\]);/) || [])[1] || '[]';
    const _BATCH_PRESETS = vm.runInNewContext(presetSrc);
    const pure = ['_findExactPreset', 'collectBatchNotes', 'formatBatchNotes', 'classifyBatchDetection', 'analyzeBatchText', 'summarizeBatchAnalysis', 'batchSummaryText', 'batchNoteText'];
    const cA = sandbox('convert.js', pure, { _BATCH_PRESETS, detectToc: G('detectToc'), parseChapterRange: G('parseChapterRange'), buildTocReview: G('buildTocReview') });
    const A = vm.runInContext('analyzeBatchText', cA), CL = vm.runInContext('classifyBatchDetection', cA);
    const SUM = vm.runInContext('summarizeBatchAnalysis', cA), TXT = vm.runInContext('batchSummaryText', cA);
    // 26-1. 실전형 5종 — 자동 분석 = 실제 변환과 같은 detectToc 결과 · 모두 '준비'
    const parseRange = G('parseChapterRange'), detectToc = G('detectToc');
    const rows = [];
    for (const spec of SPECS) {
      const g = generate(spec);
      const t0 = Date.now();
      const r = A(g.text, g.fileName, '', { mergeParts: false, strictContext: true });
      const ms = Date.now() - t0;
      const ref = detectToc(g.text.split('\n'), { customPat: '', range: parseRange(g.fileName), mergeParts: false, strictContext: true });
      rows.push(`${spec.name.slice(0, 12)} ${r.verdict.label} ${ms}ms`);
      check(`[사전분석] ${spec.name.slice(0, 14)} 판정 '준비' · 변환과 같은 본편 화수`,
        r.verdict.state === 'ok' && r.mainCnt === ref.stats.main && r.verdict.label === `${ref.stats.main}/${parseRange(g.fileName).total}화`, JSON.stringify(r.verdict));
    }
    console.log('  · 사전 분석 ' + rows.join(' · '));
    // 26-2. 판정 3종 — 기준은 이전 '목차 확인' 성공 조건(3개 이상 · 오차 5% 이내) 그대로
    const mk = n => Array.from({ length: n }, (_, i) => `제${i + 1}화\n\n그는 걸었다.\n\n바람이 불었다.\n`).join('\n');
    const warn = A(mk(40), '어떤 소설 1-100 완결.txt', '', {});
    check('[사전분석] 파일명 화수와 5% 넘게 다름 → 확인 필요 (문구 = 확인 패널)', warn.verdict.state === 'warn' && /본편 40화 감지 \(파일명 100화 기준 40\.0% — 오차 5% 초과\)/.test(warn.verdict.reason), JSON.stringify(warn.verdict));
    const fail = A('그는 걸었다.\n바람이 불었다.\n끝.\n', '단편.txt', '', {});
    check('[사전분석] 챕터 3개 미만 → 감지 실패', fail.verdict.state === 'fail' && fail.verdict.reason === '챕터를 감지하지 못했어요.', JSON.stringify(fail.verdict));
    const noRange = A(mk(12), '제목만.txt', '', {});
    check('[사전분석] 파일명 화수 없음 → 개수만으로 준비', noRange.verdict.state === 'ok' && noRange.verdict.label === '12화' && /화수 정보가 없어/.test(noRange.verdict.reason), JSON.stringify(noRange.verdict));
    check('[사전분석] 경계값: 오차 정확히 5%는 준비, 3개 미만은 실패', CL({ count: 95, main: 95, total: 100, isGood: true }).state === 'ok' && CL({ count: 2, main: 2, total: 2, isGood: true }).state === 'fail');
    // 26-3. 파일명 화수와 정확히 같은 프리셋 채택 → 배지에 '자동 적용' 표시 · 채택한 패턴(autoPat)을 기록
    const cM = sandbox('convert.js', pure, { _BATCH_PRESETS,
      parseChapterRange: () => ({ total: 100 }),
      detectToc: (lines, o) => { const main = o.customPat ? 100 : 50; return { items: Array.from({ length: main }, (_, i) => ({ line: i + 1, title: String(i + 1) })), stats: { main, mode: o.customPat ? 'custom' : 'auto' }, name: o.customPat ? '사용자' : '자동' }; },
    });
    const ex = vm.runInContext('analyzeBatchText', cM)(Array.from({ length: 100 }, (_, i) => String(i + 1)).join('\n'), 'x 1-100.txt', '', {});
    check('[사전분석] 화수가 정확한 프리셋 채택 → 준비 · autoPat · 이유에 자동 적용', ex.exactPreset?.label === '숫자만' && ex.verdict.state === 'ok' && ex.verdict.autoPat === '^\\d+$' && /'숫자만' 패턴 자동 적용/.test(ex.verdict.reason), JSON.stringify(ex.verdict));
    // 26-4. 요약 문구
    check('[사전분석] 요약: 분석 중·준비·확인 필요 집계 (간격 분할은 준비)', TXT(SUM(['ok', 'split', 'warn', 'fail', 'running', 'pending'])) === '파일 6개 · 분석 중 2 · 준비 2 · 확인 필요 2');
    check('[사전분석] 요약: 모두 준비 · 빈 목록은 빈 문자열', TXT(SUM(['ok', 'ok', 'split'])) === '파일 3개 · 모두 준비됐어요' && TXT(SUM([])) === '');
    // 26-5. 대기열 — 순서대로 분석 · 새 목록(reset)이면 이전 결과 버림 · 중단하면 대기 중이던 파일은 idle, 패턴은 그대로
    const qNames = ['_batchQ', '_batchStateOf', 'batchModeBadgeText', '_renderBatchModeBadge', '_setBatchAnalysis', 'queueBatchAnalysis', 'cancelBatchAnalysis', '_drainBatchAnalysis', '_batchPatternFor', '_batchDetectOpts', '_renderBatchCheck', '_renderBatchSummary', '_bindBatchPatternChange', ...pure];
    const mkQ = () => {
      const Bst = { txtFiles: [], patterns: {}, analysis: {} };
      const order = [];
      let gate = null;
      const c = sandbox('convert.js', qNames, {
        _BATCH_PRESETS, detectToc: G('detectToc'), parseChapterRange: G('parseChapterRange'), buildTocReview: G('buildTocReview'),
        B: Bst, _bStore: { set: p => Object.assign(Bst, p), get: () => Bst },
        _batchRunning: false, _batchIssueCursor: -1, _batchPatternBound: true,
        _resolveBatchSplit: () => null, setShown: () => {}, icon: () => '', escHtml: x => x, getTocStrictContext: () => true,
        document: { getElementById: () => null, querySelector: () => null },
        yieldToMain: () => new Promise(r => setImmediate(r)),
        fileToText: async f => { order.push(f.name); if (gate && f.name === gate.name) await gate.p; return f.text; },
      });
      return { c, Bst, order, setGate: g => { gate = g; } };
    };
    const until = async (fn, n = 400) => { for (let k = 0; k < n && !fn(); k++) await new Promise(r => setImmediate(r)); return fn(); };
    {
      const { c, Bst, order } = mkQ();
      Bst.txtFiles = [{ name: 'a 1-12.txt', text: mk(12) }, { name: 'b.txt', text: '본문만\n' }, { name: 'c 1-100.txt', text: mk(40) }];
      vm.runInContext('queueBatchAnalysis([0,1,2],{reset:true})', c);
      const pendingFirst = Object.values(Bst.analysis).every(a => a.state === 'pending' || a.state === 'running');
      const done = await until(() => !vm.runInContext('_batchQ', c).running);
      check('[사전분석] 대기열: 넣자마자 대기 표시 → 순서대로 분석 → 준비·실패·확인 필요',
        pendingFirst && done && order.join() === 'a 1-12.txt,b.txt,c 1-100.txt' && ['ok', 'fail', 'warn'].every((st, i) => Bst.analysis[i].state === st), JSON.stringify(Bst.analysis));
    }
    {
      const { c, Bst, setGate } = mkQ();
      let release; const p = new Promise(r => { release = r; });
      Bst.txtFiles = [{ name: 'old 1-12.txt', text: mk(12) }];
      setGate({ name: 'old 1-12.txt', p });
      vm.runInContext('queueBatchAnalysis([0],{reset:true})', c);
      await until(() => Bst.analysis[0]?.state === 'running');
      Bst.txtFiles = [{ name: 'new.txt', text: '본문만\n' }];   // 분석 도중 새 목록
      Bst.analysis = {};
      vm.runInContext('queueBatchAnalysis([0],{reset:true})', c);
      release();
      await until(() => !vm.runInContext('_batchQ', c).running);
      check('[사전분석] 분석 도중 새 목록 → 이전 파일 결과가 새 목록에 섞이지 않음', Bst.analysis[0]?.state === 'fail', JSON.stringify(Bst.analysis));
    }
    {
      const { c, Bst, setGate } = mkQ();
      let release; const p = new Promise(r => { release = r; });
      Bst.txtFiles = [{ name: 'x 1-100.txt', text: mk(40) }, { name: 'y 1-12.txt', text: mk(12) }];
      setGate({ name: 'x 1-100.txt', p });
      vm.runInContext('queueBatchAnalysis([0,1],{reset:true})', c);
      await until(() => Bst.analysis[0]?.state === 'running');
      vm.runInContext('cancelBatchAnalysis()', c);   // 일괄 변환 시작
      release();
      await until(() => !vm.runInContext('_batchQ', c).running);
      check('[사전분석] 중단 → 대기·분석 중 파일은 idle, 진행 중 결과·패턴 채택은 버림', Bst.analysis[0].state === 'idle' && Bst.analysis[1].state === 'idle' && !Object.keys(Bst.patterns).length, JSON.stringify(Bst.analysis));
    }
    {
      const { c, Bst } = mkQ();
      c._batchRunning = true;
      Bst.txtFiles = [{ name: 'z.txt', text: mk(5) }];
      vm.runInContext('queueBatchAnalysis([0])', c);
      check('[사전분석] 일괄 변환 중에는 예약하지 않음', !Bst.analysis[0] && !vm.runInContext('_batchQ', c).queue.length);
    }
    // 26-6. 연결 — 파일 넣기·변환·초기화·확인 패널·요약 마크업
    check('[사전분석] 파일을 넣으면 전체 예약(reset) · 표지 추가로 다시 그려도 배지 유지',
      /B\.analysis=\{\};[\s\S]{0,1200}queueBatchAnalysis\(B\.txtFiles\.map\(\(_,i\)=>i\), \{reset:true\}\);\n\}/.test(conv) && /_syncBatchModeBadge\(i\);\n  \}\);\n  _renderBatchSummary\(\);/.test(conv) && /_renderBatchCheck\(i\);\n  _renderBatchSummary\(\);\n\}/.test(conv));
    check('[사전분석] 변환 시작·목록 초기화 → 분석 중단 · 분석 상태도 초기화',
      /_batchRunning=true;\n  cancelBatchAnalysis\(\);/.test(conv) && /cancelBatchAnalysis\(\);   \/\/ ★ Phase 35\n  _bStore\.set\(\{txtFiles:\[\],patterns:\{\},sampleTexts:\{\},totalChs:\{\},splitModes:\{\},analysis:\{\}(?:,meta:\{\},failedIdx:\[\])?\}\);/.test(conv));
    check('[사전분석] 확인 패널도 analyzeBatchText 단일 경로 · 판정을 배지에 반영 · 이전 인라인 감지 제거',
      /const r=analyzeBatchText\(text, file\.name, pat, _batchDetectOpts\(\)\);/.test(conv) && /_setBatchAnalysis\(idx, keepAuto\?/.test(conv) && (conv.match(/_findExactPreset\(allLines, totalCh\)/g) || []).length === 1 && /const failMsg=r\.verdict\.reason;/.test(conv));
    check('[사전분석] 요약 마크업(index.html) · 상태 문구 aria-live · 버튼은 이벤트 위임',
      /<div id="batchSummary" class="batch-summary" hidden>\s*<span id="batchSummaryText" class="batch-summary-text" role="status" aria-live="polite"><\/span>[\s\S]{0,400}<button type="button" id="batchIssueBtn" class="btn btn-ghost btn-sm" data-action="focusBatchIssue" hidden>/.test(html)
      && /focusBatchIssue:     \(\) => typeof focusBatchIssue==='function'&&focusBatchIssue\(\),/.test(ui));
    check('[사전분석] 배지: 상태 글자 + 아이콘(장식) · 색은 토큰만', /'<span id="bchk_'\+i\+'" class="batch-check" hidden><\/span>'/.test(conv)
      && /\.batch-check\[data-state="warn"\]\{background:var\(--yellow-bg\);color:var\(--yellow\);border-color:var\(--yellow\)\}/.test(css) && /el\.setAttribute\('aria-label'/.test(conv));
    // ── 27. Phase 36 — 원인(누락·중복)을 배지 아래 한 줄로 ──
    {
      const CN = vm.runInContext('collectBatchNotes', cA), FN = vm.runInContext('formatBatchNotes', cA), NT = vm.runInContext('batchNoteText', cA);
      const it = (nums, extra = {}) => nums.map((n, k) => ({ line: k + 1, title: n + '화', num: n, kind: 'ch', part: null, ...extra }));
      const g1 = generate(SPECS[1]);   // 퇴사 후 … 1-325 — 생성기가 47·210화를 일부러 삭제
      const r1 = A(g1.text, g1.fileName, '', {});
      check('[원인] 실전형: 준비 판정이어도 누락 의심 47·210화를 메모로', r1.verdict.state === 'ok' && JSON.stringify(r1.verdict.notes) === JSON.stringify(['누락 의심 2화 (47·210화)']) && /누락 의심 2화 \(47·210화\)/.test(r1.verdict.reason), JSON.stringify(r1.verdict));
      const clean = SPECS.filter((_, k) => k !== 1).map(sp => { const g = generate(sp); return A(g.text, g.fileName, '', {}).verdict; });
      check('[원인] 누락 없는 실전형 4종 → 메모 없음', clean.every(v => v.state === 'ok' && !v.notes), JSON.stringify(clean.map(v => v.notes || null)));
      const w = A(mk(40), '어떤 소설 1-100 완결.txt', '', {});
      check('[원인] 화수 어긋남 → 뒤쪽 빈 구간 41~100화', w.verdict.state === 'warn' && /· 누락 의심 60화 \(41~100화\)$/.test(w.verdict.reason), w.verdict.reason);
      check('[원인] 앞쪽 빈 구간 · 가운데 빈 구간 순서대로', JSON.stringify(FN(CN(it([5, 6, 7, 9, 10]), { start: 1, end: 10, total: 10 }))) === JSON.stringify(['누락 의심 5화 (1~4·8화)']));
      check('[원인] 구간 4개 이상은 3개 + 외 N구간', FN(CN(it([1, 3, 5, 7, 9]), null))[0] === '누락 의심 4화 (2·4·6화 외 1구간)');
      check('[원인] 번호 중복 (같은 화 분할은 중복 아님) · 키워드 항목은 무시',
        JSON.stringify(FN(CN([...it([1, 2, 3, 3, 4]), { line: 99, title: '에필로그', num: null, kind: 'kw' }], null))) === JSON.stringify(['번호 중복 1건 (3화)'])
        && FN(CN([...it([1, 2]), { line: 9, title: '3화 (1)', num: 3, kind: 'ch', part: 1 }, { line: 10, title: '3화 (2)', num: 3, kind: 'ch', part: 2 }], null)).length === 0);
      check('[원인] 범위 정보 없으면 앞·뒤 구간은 따지지 않음 · 빈 목록 안전', FN(CN(it([5, 6, 7]), null)).length === 0 && FN(CN([], { start: 1, end: 9, total: 9 })).length === 0 && FN(CN(null, null)).length === 0);
      const f = CL({ count: 0, main: 0, total: 120 });
      check('[원인] 감지 실패 → 다음 행동(패턴 · 간격 분할 화수)', NT('fail', f) === '챕터를 감지하지 못했어요. — 패턴을 고르거나 간격 분할(120화)을 쓰세요');
      check('[원인] 메모 줄: 준비는 누락·중복 있을 때만 · 확인 필요는 판정 설명 · 대기 중은 없음',
        NT('ok', { reason: 'x' }) === '' && NT('ok', { notes: ['a', 'b'] }) === 'a · b' && NT('warn', { reason: 'r' }) === 'r' && NT('pending', { reason: 'r' }) === '');
      check('[원인] 메모 줄 마크업 · 보이면 배지 aria-label은 상태만 · 색은 토큰',
        /'<div class="batch-check-note" id="bnote_'\+i\+'" hidden><\/div>'/.test(conv) && /el\.setAttribute\('aria-label', note\|\|!a\.reason\?label:label\+' — '\+a\.reason\);/.test(conv)
        && /\.batch-check-note\{font-size:var\(--fs-xs\);color:var\(--text2\)/.test(css) && /noteEl\.textContent=note;/.test(conv));
    }
    // ── 28. Phase 37 — 문제 있는 줄 먼저 · 줄을 눌러 패턴 만들기 ──
    {
      const stSrc = read('settings.js');
      const gm = stSrc.match(/function guessPatternFromExample\(ex\)\{[\s\S]*?\n\}\n/);
      const names37 = ['_findExactPreset', 'collectBatchNotes', 'formatBatchNotes', 'classifyBatchDetection', 'analyzeBatchText', '_SENT_END_RX', 'findBatchLineIssues', 'patternFromLine', 'patternFromLineShape', 'batchVerdictImproves'];
      const c7 = sandbox('convert.js', names37, { _BATCH_PRESETS, detectToc: G('detectToc'), parseChapterRange: G('parseChapterRange'), buildTocReview: G('buildTocReview') });
      if (gm) vm.runInContext(gm[0], c7);
      const R = n => vm.runInContext(n, c7);
      const A7 = R('analyzeBatchText'), FI = R('findBatchLineIssues'), PL = R('patternFromLine'), IMP = R('batchVerdictImproves');
      const body = '그는 걸었다.\n\n바람이 불었다.\n\n"괜찮아?"\n\n그녀가 물었다.';
      const mk7 = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1) + '\n\n' + body).join('\n\n');
      // 28-1. 줄 → 정규식
      const cases = [['◈ 7 ◈', '^◈\\s*\\d+\\s*◈\\s*$'], ['S#7 만남', '^S#\\s*\\d+\\s+.+$'], ['47편', '^\\d+\\s*편\\s*$'], ['7 시작의 장', '^\\d+\\s+.+$'], ['47화.', '^#?(?:제\\s*)?\\d+\\s*화(?:\\s*.+)?$'], ['3년이 지났다.', null], ['어느 날 7번째', null], ['', null]];
      const bad = cases.filter(([l, e]) => PL(l) !== e).map(([l, e]) => `${l}: ${PL(l)} (기대 ${e})`);
      check('[줄패턴] 예시 줄 → 정규식 (자주 쓰는 형식은 기존 추론 · 그 밖은 번호 앞뒤 모양) · 본문 같은 줄은 만들지 않음', !bad.length, bad.join(' / '));
      // 28-2. 감지 실패 형식 → 제목 후보 1개 → 그 모양으로 바꾸면 준비
      const t1 = mk7(30, n => `◈ ${n} ◈`), r1 = A7(t1, '기호 1-30 완결.txt', '', {});
      const i1 = FI(r1.lines, r1.det, r1.det.stats.range, { candidates: !r1.isGood });
      const r1b = i1.candidates[0] ? A7(t1, '기호 1-30 완결.txt', PL(i1.candidates[0].text), {}) : null;
      check('[줄패턴] 감지 실패 → 제목 후보(같은 모양 30줄) → 바꾸면 30/30화',
        r1.verdict.state === 'fail' && i1.candidates.length === 1 && i1.candidates[0].why === '같은 모양 30줄' && r1b?.verdict.label === '30/30화' && IMP('fail', r1b.verdict.state, r1b.chapters.length), JSON.stringify(i1));
      // 28-3. 한 화만 다른 형식 → 놓친 줄 후보(그 화 자리) → 지금 패턴에 더하면 60/60화
      const t2 = mk7(60, n => n === 47 ? '47편' : `제${n}화 제목`), r2 = A7(t2, '한 화 1-60 완결.txt', '', {});
      const i2 = FI(r2.lines, r2.det, r2.det.stats.range, { candidates: !r2.isGood });
      const m2 = i2.misses[0];
      const r2b = m2 ? A7(t2, '한 화 1-60 완결.txt', '(?:' + r2.det.rx.source + '|' + PL(m2.text) + ')', {}) : null;
      check('[줄패턴] 누락 의심 47화 → 놓친 줄 후보 \'47편\'(47화 자리) → 더하면 60/60화',
        r2.verdict.label === '59/60화' && i2.misses.length === 1 && m2.text === '47편' && m2.why === '47화 자리' && r2.lines[m2.line - 1] === '47편' && r2b?.verdict.label === '60/60화', JSON.stringify(i2));
      // 28-4. 실전형 5종 — 후보를 강제로 켜도 잡음 0 (번호 목록·카운트다운·본문 속 'N화' 제외)
      const noise = SPECS.map(sp => { const g = generate(sp); const r = A7(g.text, g.fileName, '', {}); const x = FI(r.lines, r.det, r.det.stats.range, { candidates: true }); return x.suspects.length + x.misses.length + x.candidates.length; });
      check('[줄패턴] 실전형 5종: 후보 계산을 켜도 확인할 줄 0 (목록·카운트다운·본문 언급 제외, 지워진 47·210화는 줄이 없으므로 후보 없음)', noise.every(n => n === 0), noise.join(','));
      // 28-5. 본문일 수 있는 줄 · 상한
      const longT = '제12화 ' + '가'.repeat(70);
      const i5 = FI([], { items: [{ line: 3, title: longT, num: 12, kind: 'ch' }, { line: 9, title: '제13화 그는 결국 문을 열고 들어갔다.', num: 13, kind: 'ch' }, { line: 12, title: '프롤로그', num: null, kind: 'kw' }] }, null, {});
      check('[줄패턴] 본문일 수 있는 줄: 60자 넘는 제목 · 문장처럼 끝남 (키워드 항목 제외)', i5.suspects.length === 2 && i5.suspects[0].why.startsWith('긴 제목') && i5.suspects[1].why === '문장처럼 끝남', JSON.stringify(i5.suspects));
      check('[줄패턴] 빈 입력 안전', JSON.stringify(FI(null, null, null, { candidates: true })) === JSON.stringify({ suspects: [], misses: [], candidates: [] }));
      // 28-6. 적용 조건
      check('[줄패턴] 바꾸기는 판정이 나아질 때만 (3개 미만·준비→확인 필요는 거절)', IMP('fail', 'warn', 5) && IMP('warn', 'ok', 30) && IMP('ok', 'ok', 30) && !IMP('ok', 'warn', 30) && !IMP('fail', 'ok', 2) && !IMP('warn', 'warn', 40));
      check('[줄패턴] 연결: 패널은 확인할 줄을 목록보다 먼저 · 더하기는 본편 화수가 늘 때만 · 체크 상자 적용과 같은 경로 · 위임 · 문구 textContent',
        /const issues=findBatchLineIssues\(r\.lines, r\.det,/.test(conv) && /if\(issueSec\) panel\.insertBefore\(issueSec, panel\.children\[1\]\|\|null\);/.test(conv) && /if\(issueSec\) panel\.appendChild\(issueSec\);\n\n      const list=/.test(conv)
        && /if\(mode==='add'&&!\(r\.mainCnt>\(ctx\.main\|\|0\)\)\)/.test(conv) && /directEl\.dataset\.typed='1';[^\n]*\n    await confirmBatchPreset\(idx\);/.test(conv)
        && /batchLinePattern:    \(el\) => typeof batchLinePattern==='function'&&batchLinePattern\(parseInt\(el\.dataset\.idx,10\), parseInt\(el\.dataset\.line,10\), el\.dataset\.mode\),/.test(ui)
        && /txt\.textContent=r\.text;/.test(conv) && /\.batch-line-tag\{flex-shrink:0;color:var\(--text2\)/.test(css));
    }
    // ── 29. Phase 38 — 한 화면 ──
    {
      const c8 = sandbox('convert.js', ['batchBottomStatus', 'batchOptionsInfoText'], {});
      const BS = vm.runInContext('batchBottomStatus', c8), OI = vm.runInContext('batchOptionsInfoText', c8);
      check('[한화면] 하단 바: 파일 없음 · 분석 중 · 준비/확인 필요 · 버튼에 파일 수',
        JSON.stringify(BS({ total: 0 })) === JSON.stringify({ text: '파일 없음', tone: 'none', btn: '일괄 변환 시작' })
        && JSON.stringify(BS({ total: 7, ready: 3, issue: 1, pending: 3 })) === JSON.stringify({ text: '분석 중 3 · 준비 3 · 확인 필요 1', tone: '', btn: '7개 변환 시작' })
        && JSON.stringify(BS({ total: 2, ready: 2, issue: 0, pending: 0 })) === JSON.stringify({ text: '준비 2', tone: 'ok', btn: '2개 변환 시작' }));
      check('[한화면] 접힌 설정 줄 요약: 표지 수 · 정규식(간격 분할 우선) · 이탤릭',
        OI({ files: 7, covers: 3, pattern: '', italic: true }) === '표지 3/7 · 정규식 자동 · 이탤릭 켬'
        && OI({ files: 2, covers: 0, pattern: '^x', italic: false, split: true }) === '표지 0/2 · 목차 자동(안 맞으면 간격 분할) · 이탤릭 끔' && OI({}) === '정규식 자동 · 이탤릭 켬');
      check('[한화면] 마크업: 표지·공통 설정 <details open> + 요약 줄 · 필터 버튼 aria-pressed · 하단 바 상태(aria-live) · 시작 버튼 id',
        /<details class="settings-details batch-options" id="batchOptions" open>\s*<summary class="settings-summary"><span>표지 · 공통 설정<\/span><span id="batchOptionsInfo" class="batch-options-info"><\/span><\/summary>/.test(html)
        && /id="batchFilterBtn" class="btn btn-ghost btn-sm" data-action="toggleBatchIssueFilter" aria-pressed="false" aria-controls="batchList" hidden>확인 필요만</.test(html)
        && /<div class="btm-status" aria-live="polite">\s*<span class="btm-status-val none" id="btmBatchStatus">파일 없음<\/span>\s*<\/div>\s*<button class="btn btn-accent" id="batchStartBtn" data-action="startBatch">/.test(html)
        && /toggleBatchIssueFilter: \(\) => typeof toggleBatchIssueFilter==='function'&&toggleBatchIssueFilter\(\),/.test(ui));
      check('[한화면] 파일을 넣으면 한 줄 드롭존 · 설정은 처음 한 번만 접음 · 초기화하면 다시 펼침·필터 해제',
        /dz\.classList\.add\('ok','dz-slim'\);/.test(conv) && /if\(opt&&!_batchOptionsAutoClosed\)\{ opt\.open=false; _batchOptionsAutoClosed=true; \}/.test(conv)
        && /if\(opt\)\{ opt\.open=true; _batchOptionsAutoClosed=false; \}\n  _setBatchIssueFilter\(false\);/.test(conv));
      check('[한화면] 필터는 data-issue로 (className은 변환 상태용) · 문제와 준비가 섞일 때만 · 문제가 없어지면 해제',
        /item\.dataset\.issue=\['warn','fail','error'\]\.includes\(st\)\?'1':'0';/.test(conv) && /const canFilter=s\.issue>0&&s\.ready>0;\n  if\(!canFilter&&_batchIssueFilter\) _setBatchIssueFilter\(false\);/.test(conv)
        && /\.batch-list-issues \.batch-item:not\(\[data-issue="1"\]\)\{display:none\}/.test(css));
      check('[한화면] 진행 막대는 변환이 시작된 항목에만 · 한 줄 드롭존은 아이콘·설명 숨김',
        /\.batch-item:not\(\.running\):not\(\.done\):not\(\.error\) \.batch-prog\{display:none\}/.test(css) && /\.dz\.dz-slim \.dz-icon,\.dz\.dz-slim \.dz-sub\{display:none\}/.test(css));
    }
    // ── 30. Phase 39 — 편의 ──
    {
      const c9 = sandbox('convert.js', ['cleanBatchTitle', 'batchMetaFromName', 'batchEpubName', 'batchResultText'], {});
      const MF = vm.runInContext('batchMetaFromName', c9), EN = vm.runInContext('batchEpubName', c9), RT = vm.runInContext('batchResultText', c9);
      const CT = vm.runInContext('cleanBatchTitle', c9);
      const metas = SPECS.map(sp => [generate(sp).fileName, MF(generate(sp).fileName)]);
      check('[편의] 변환 제목은 파일명 그대로(범위·완결·연재중 유지) · 표지 검색어만 표기 제거 · \'제목 @작가\'는 작가로',
        metas.every(([fn, m]) => fn.replace(/\.txt$/i, '').startsWith(m.title) && !/\d+\s*[-~]\s*\d+|완결|연재중|_/.test(m.searchTitle))
        && metas.some(([, m]) => /\d+\s*[-~]\s*\d+|완결|연재중/.test(m.title))
        && JSON.stringify(MF('작은 시골 마을에는 즐길 것이 없다 0-853 @오븐치킨.txt')) === JSON.stringify({ title: '작은 시골 마을에는 즐길 것이 없다 0-853', author: '오븐치킨', searchTitle: '작은 시골 마을에는 즐길 것이 없다' }),
        metas.map(([, m]) => m.title + ' → ' + m.searchTitle).join(' | '));
      const keep = [['[작가] 제목 (1~200화).txt', '제목 (1~200화)', '작가', '제목'], ['[완결] 어떤 소설 1-100.txt', '[완결] 어떤 소설 1-100', '', '어떤 소설'], ['제목@연재중.txt', '제목@연재중', '', '제목@연재중'],
        ['소설 2-3반 이야기.txt', '소설 2-3반 이야기', '', '소설 2-3반 이야기'], ['18-19세기 소설.txt', '18-19세기 소설', '', '18-19세기 소설'], ['나 혼자만 레벨업 (외전 포함).txt', '나 혼자만 레벨업 (외전 포함)', '', '나 혼자만 레벨업'], ['러브 (부제).txt', '러브 (부제)', '', '러브 (부제)'], ['[공금][필명] 어떤 소설 1-9권.txt', '[공금][필명] 어떤 소설 1-9권', '', '어떤 소설'],
        ['완.txt', '완', '', '완'], ['제목_1-50_완결.txt', '제목_1-50_완결', '', '제목']];
      const bad9 = keep.filter(([n, t, a, q]) => { const m = MF(n); return m.title !== t || m.author !== a || m.searchTitle !== q; }).map(([n]) => n + '→' + JSON.stringify(MF(n)));
      check('[편의] 검색어 정리는 표기만 — 본제목 숫자 범위·괄호 부제는 그대로 · \'[완결]\'은 작가 아님(제목에 남김) · 다 지워지면 원래 값', !bad9.length, bad9.join(' / '));
      check('[편의] 표지 검색어는 searchTitle · 변환은 title (고친 제목에도 검색어 정리)',
        /const title=_batchMetaFor\(i\)\.searchTitle;/.test(conv) && /_batchMetaFor\(0\)\.searchTitle/.test(read('cover-search.js'))
        && /return \{title, author:o\.author!=null\?String\(o\.author\)\.trim\(\):d\.author, searchTitle:cleanBatchTitle\(title\)\};/.test(conv) && CT('신작 1-50 완결') === '신작');
      check('[편의] ZIP 안 같은 이름은 (2)·(3) · 자기 자신은 제외 · 결과 문구', EN('a', 2, [{ name: 'a.epub', idx: 0 }, { name: 'a (2).epub', idx: 1 }]) === 'a (3).epub' && EN('a/b', 0, [{ name: 'a_b.epub', idx: 0 }]) === 'a_b.epub'
        && RT(6, 1, 7) === '6개 epub 생성 · 실패 1개 (파일 7개)' && RT(7, 0, 7) === '7개 epub 생성 완료');
      const cs = read('cover-search.js'), stt = read('settings.js');
      check('[편의] 표지 검색 결과 → 실제 변환 표지 (window.setBatchSelectedCover 정의 — 이전엔 없어서 S.batch에만 저장)',
        /window\.setBatchSelectedCover=function\(fileObj\)\{/.test(conv) && /map\[f\.name\.replace\(\/\\\.txt\$\/i,''\)\]=fileObj;\n    _bStore\.set\(\{coverMap:map\}\);/.test(conv) && /B\.urlCoverFile=fileObj;/.test(conv)
        && /if\(typeof window\.setBatchSelectedCover === 'function'\) \{\n\s*window\.setBatchSelectedCover\(fileObj, imgUrl\);/.test(cs));
      check('[편의] 표지 없는 파일 차례로: 파일 제목으로 검색 · 창 제목에 순서 · 공통 검색이면 대상 해제 · 첫 파일 제목은 목록 규칙',
        /openCoverSearchModal\('batch', \{query:title, label:`표지 찾기 \$\{pos\}\/\$\{_batchCoverTotal\}`\}\);/.test(conv) && /function openCoverSearchModal\(mode='convert', opts=\{\}\) \{/.test(cs)
        && /if\(!opts\?\.query && typeof window\.clearBatchCoverTarget === 'function'\) window\.clearBatchCoverTarget\(\);/.test(cs)
        && /data-action="findMissingBatchCovers" hidden>/.test(html) && /findMissingBatchCovers: \(\) =>/.test(ui));
      check('[편의] 실패한 파일만 다시: 성공 결과 유지 · 그 파일들만 · 실패 목록 갱신 · 버튼(index.html) · 위임',
        /async function startBatch\(onlyIdx, onlyEpubIdx, opts=\{\}\)\{/.test(conv) && /B\.results=retry\?\(B\.results\|\|\[\]\)\.filter\(r=>!idxs\.includes\(r\.idx\)&&!eKeys\.includes\(r\.idx\)\):\[\];/.test(conv)
        && /failed\.push\(i\);/.test(conv) && /const failAll=B\.failedIdx\.length\+\(B\.failedEpubIdx\|\|\[\]\)\.length;/.test(conv) && /setShown\(retryBtn, failAll>0\);/.test(conv) && /id="batchRetryBtn" data-action="retryFailedBatch" hidden>/.test(html) && /retryFailedBatch:       \(\) =>/.test(ui));
      check('[편의] 제목·작가 직접 고치기: 입력칸(data-input-action) · 변환은 고친 값 우선 · 완료 알림',
        /data-input-action="setBatchMeta" data-idx="'\+i\+'" data-field="title"/.test(conv) && /const \{title,author\}=_batchMetaFor\(i\);/.test(conv) && /setBatchMeta:         \(el\) =>/.test(ui)
        && /function _sendBatchNotif\(ok, total\)\{/.test(stt) && /_sendBatchNotif\(okNow, total\);/.test(conv));
    }
  } catch (e) {
    check('[사전분석] 사전 분석 모듈 로드', false, String(e && e.message || e).slice(0, 160));
  }
  // ── 31. Phase 40 — 간격 분할 v2 ──
  {
    const { generate, SPECS } = require('./gen-realistic.js');
    const CIS = G('computeIntervalSplit');
    const SEP = /^(?:[=\-─━*＊~·.]{3,})$/;
    const mkCase = (spec, vary, mode) => {
      const g = generate(vary ? { ...spec, vary: true } : spec);
      const lines = g.text.split('\n');
      const heads = new Set(g.truth.map(t => t.line - 1));
      const tgt = new Map(g.truth.filter(t => t.kind === 'ch' && t.num != null).map(t => [t.line - 1, t.num]));
      const out = [], gold = [];
      for (let i = 0; i < lines.length; i++) {
        if (heads.has(i)) gold.push(out.length);
        if (mode !== 'keep' && tgt.has(i)) { if (mode === 'odd') out.push(`◈ ${tgt.get(i)} ◈`); continue; }
        out.push(lines[i]);
      }
      const ign = t => { const x = String(t || '').trim(); return !x || SEP.test(x) || (spec.header && x === spec.header); };
      return { lines: out, gold, ign };
    };
    const acc = (c, starts) => {
      const pre = [0]; for (const l of c.lines) pre.push(pre[pre.length - 1] + (c.ign(l) ? 0 : 1));
      const sp = starts.slice().sort((a, b) => a - b);
      let ok = 0;
      for (let k = 1; k < c.gold.length; k++) {
        const q = c.gold[k];
        const d = Math.min(...sp.map(p => Math.abs(pre[Math.max(p, q)] - pre[Math.min(p, q)])));
        if (d === 0) ok++;
      }
      return ok / (c.gold.length - 1);
    };
    const run = (c, opts = {}) => CIS(c.lines, c.gold.length, { titleMode: 'number', ...opts }).map(it => it.line - 1);
    const sp0 = SPECS[0];
    const rows = [];
    for (const [mode, vary, min] of [['keep', false, 1], ['odd', false, 0.98], ['odd', true, 0.95], ['none', false, 0.75], ['none', true, 0.65]]) {
      const c = mkCase(sp0, vary, mode);
      const t0 = Date.now(); const st = run(c); const ms = Date.now() - t0;
      const a = acc(c, st), aOld = acc(c, run(c, { engine: 'legacy' }));
      rows.push(`${mode}${vary ? '·들쭉' : ''} ${(aOld * 100).toFixed(1)}→${(a * 100).toFixed(1)}% ${ms}ms`);
      check(`[간격v2] ${sp0.title.slice(0, 8)} ${mode}${vary ? '·들쭉' : ''}: 정확 경계 ${(min * 100).toFixed(0)}% 이상 · 화수 그대로 · 이전 방식 이상`, a >= min && st.length === c.gold.length && a >= aOld, `${(a * 100).toFixed(1)}% (이전 ${(aOld * 100).toFixed(1)}%)`);
    }
    console.log('  · 간격 분할 v2 (재활만 했는데…, 이전→v2) ' + rows.join(' · '));
    // 31-2. 파일 안 제목 찾기 — 번호 흐름 · 같은 번호만 반복되는 언급 제외 · 구분선은 간격이 고를 때만 · 목록 감점
    const FEAT = G('_intervalFeatures');
    const mkLines = (n, head, extra = () => []) => { const L = []; for (let k = 1; k <= n; k++) { L.push(head(k), ''); for (let j = 0; j < 6; j++) L.push(`그는 ${k}번째 날에도 걸었다.`, ''); L.push(...extra(k)); } return L; };
    const f1 = FEAT(mkLines(30, k => `◈ ${k} ◈`), 30, null, null);
    const fam1 = f1.cands.filter(c => c.num != null);
    check('[간격v2] 번호 흐름: 같은 모양으로 1,2,3…이 화수만큼 → 번호 가족(첫 줄은 1화의 시작이라 경계 후보에서 뺌)', fam1.length === 29 && fam1[0].num === 2 && f1.firstNum === 1, JSON.stringify(fam1.slice(0, 3).map(c => c.num)));
    const f2 = FEAT(mkLines(30, () => '1화'), 30, null, null);
    check('[간격v2] 같은 번호만 반복(본문 속 \'1화\' 언급)은 번호 가족 아님', f2.cands.every(c => c.num == null));
    const f3L = mkLines(30, k => `◈ ${k} ◈`, k => (k % 2 ? ['***', '', '다음 장면이 이어졌다.', ''] : []));
    const f3 = FEAT(f3L, 30, null, null);
    const afterSep = f3.cands.filter(c => { let j = c.i - 1; while (j > 0 && !f3L[j].trim()) j--; return f3L[j] === '***'; });
    check('[간격v2] 장면 전환 구분선(\'***\' — 화수보다 적음)은 화 경계로 보지 않음 (다음 줄 가산 없음)', afterSep.length > 0 && afterSep.every(c => c.s < 150), JSON.stringify(afterSep.slice(0, 3)));
    const f4L = mkLines(30, () => '작품명 머리줄');
    const f4 = FEAT(f4L, 30, null, null);
    const hdr = f4.cands.filter(c => f4L[c.i] === '작품명 머리줄');
    check('[간격v2] 화마다 맨 앞에 되풀이되는 같은 줄(작품명 머리줄) → 화 시작 후보로 크게 가산', hdr.length === 29 && hdr.every(c => c.s >= 220), JSON.stringify(hdr.slice(0, 2)));
    const f5L = ['서문', '', '준비물은 다음과 같았다.', '', '1. 검', '2. 방패', '3. 지도', '', ...mkLines(10, k => `◆ ${k} ◆`)];
    const f5 = FEAT(f5L, 10, null, null);
    check('[간격v2] 번호 목록(\'1. 검\' \'2. 방패\')은 경계 후보에서 감점', f5.cands.filter(c => /^\d\. /.test(f5L[c.i])).every(c => c.s < 0));
    const KW = G('_IV_KW_RX');
    check('[간격v2] 키워드 제목(프롤로그·에필로그·외전·작가의 말·공지·N권)은 감지와 무관하게 제목 · 문장은 아님',
      ['에필로그', '외전 1화', '작가의 말', '공지) 연재 주기 안내', '2권', '[프롤로그]'].every(t => KW.test(t)) && !['후기가 남았다.', '외전이었다'].some(t => KW.test(t)));
    // 31-3. 연결 — 제목 줄 수가 화수와 정확히 맞으면 이전처럼 그 줄들 · 아니면 v2 · 실패/legacy면 이전 방식
    const ps = fs.readFileSync(path.join(ROOT, 'parser.js'), 'utf8');
    check('[간격v2] 연결: 정확한 제목 줄 → 그대로 · 그 밖 v2 · opts.engine===\'legacy\' 또는 실패 시 이전 방식',
      /const exactHeads=anchors&&anchors\.length===n-1;\n  const v2=\(!exactHeads&&opts\.engine!=='legacy'\)\?\(\(\)=>\{ try\{ return _intervalStartsDP\(lines, n, headSet, kwSet\); \}catch\(e\)\{ return null; \} \}\)\(\):null;\n  if\(v2\) starts=v2;/.test(ps)
      && /for\(let ch=\(exactAnchors\|\|v2\)\?n:1;ch<n;ch\+\+\)\{/.test(ps) && G('_intervalStartsDP')(['a', 'b'], 1, null, null) === null);
  }
  // ── 32. 맞춤법 자동 수정 (내장 사전 · 대사 속 말투 보호) · 일괄 간격 분할 기본값 ──
  {
    const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const Gs = e => { try { return G(e); } catch (x) { return null; } };   // 이전 코드에서는 없음 → 실패로 기록 (중단하지 않음)
    const hasSp = ['fixSpellingLine', 'splitDialogueSpans'].every(n => typeof Gs(n) === 'function');
    const fix = hasSp ? G('fixSpellingLine') : s => ({ text: null, hits: [] });
    const spans = hasSp ? G('splitDialogueSpans') : () => [];
    const clean = G('applyTextCleanup'), none = new Set();
    // 32-1. 엔진
    check('[맞춤법] typo는 서술·대사 모두', fix('그렇게 됬다. "몇일 걸려? 금새 돼?"', none).text === '그렇게 됐다. "며칠 걸려? 금세 돼?"');
    check('[맞춤법] speech는 서술만 — 대사 속 말투 보호', fix('내가 할께. “내가 할께요!” 어떻해야 할지 몰랐다.', none).text === '내가 할게. “내가 할께요!” 어떡해야 할지 몰랐다.');
    const okLines = ['칠월께 돌아온다.', '얼굴께로 손이 갔다.', '선생님께 드렸다.', '그게 몇일까?', '먹지 않되 마신다.', '금새가 비싸다.', '왠지 이상했다.', '웬일이야.'];
    check('[맞춤법] 정상 문장 오탐 0', okLines.every(s => fix(s, none).text === s), JSON.stringify(okLines.map(s => fix(s, none).text).filter((t, i) => t !== okLines[i])));
    check('[맞춤법] 닫히지 않은 따옴표 뒤는 대사', fix('그가 말했다. "내가 할께', none).text === '그가 말했다. "내가 할께');
    check('[맞춤법] 대사 판정 조각을 이으면 원래 줄', spans('a「b」c『d』e"f"g').map(s => s.text).join('') === 'a「b」c『d』e"f"g' && spans('a“b”c').map(s => s.dialogue).join() === 'false,true,false');
    check('[맞춤법] 예외 단어는 고치지 않음', fix('됬다 몇일', new Set(['됬'])).text === '됬다 며칠');
    const sc = clean([['1화 됬다', '그렇게 됬다.\n역활을 맡았다.']], { spellFix: true });
    check('[맞춤법] 챕터 제목은 그대로', sc.chapters[0][0] === '1화 됬다' && sc.chapters[0][1] === '그렇게 됐다.\n역할을 맡았다.');
    check('[맞춤법] 통계 spell·spellWords', sc.stats.spell === 2 && sc.stats.spellWords?.['됬→됐'] === 1 && sc.stats.spellWords?.['역활→역할'] === 1);
    const off2 = [['1화', '됬다']];
    check('[맞춤법] 꺼짐이면 원본 그대로', clean(off2, { spellFix: false }).chapters === off2);
    const big = [['1화', Array.from({ length: 100000 }, (_, i) => i % 7 ? '그는 천천히 걸어갔다. "이제 됬어."' : '평범한 문장이다.').join('\n')]];
    const t0 = Date.now(); const bigRes = clean(big, { spellFix: true }); const bigMs = Date.now() - t0;
    check('[맞춤법] 10만 줄 1.5초 이내', bigMs < 1500 && bigRes.stats.spell > 80000, bigMs + 'ms');
    console.log(`  · 맞춤법 10만 줄 ${bigMs}ms (고친 곳 ${bigRes.stats.spell})`);
    // ★ Phase 48: 맞춤법은 spell.js 한 곳 — parser.js에 사본이 없고, 먼저 불러오며, 오프라인에서도 쓸 수 있음
    const spSrc = fs.existsSync(path.join(ROOT, 'spell.js')) ? read('spell.js') : '', htmlSp = read('index.html');
    check('[맞춤법] spell.js 단일 소유 · parser.js 앞에서 로드 · SW 프리캐시', /const SPELL_RULES=\[/.test(spSrc) && !/SPELL_RULES=|function fixSpellingLine/.test(read('parser.js'))
      && htmlSp.indexOf('src="spell.js"') > 0 && htmlSp.indexOf('src="spell.js"') < htmlSp.indexOf('src="parser.js"') && /'\.\/spell\.js'/.test(read('sw.js')) && !/\bdocument\b|\bwindow\b/.test(spSrc));
    // 32-2. 설정 UI · 저장 · 전후 비교 연결
    const html = read('index.html'), st = read('settings.js'), ui = read('ui-state.js'), ps = read('parser.js');
    check('[맞춤법] 설정 토글·예외 입력', /id="optSpellFix" data-input-action="saveCleanupSpell"/.test(html) && /<div id="optSpellPanel" class="opt-subpanel" hidden>/.test(html) && /id="optSpellSkip"[^>]*data-input-action="saveExtraSettings"/.test(html));
    check('[맞춤법] 옵션 읽기', /spellFix:\s*el\('optSpellFix'\)\?\.checked===true/.test(ps) && /spellSkip:\s*\(el\('optSpellSkip'\)\?\.value\|\|''\)\.split\(\/\[,\\s、，\]\+\/\)/.test(ps));
    check('[맞춤법] 저장·복원', /'optSpellFix'/.test((st.match(/const _CLEANUP_CHECKS=\[[^\]]*\]/) || [''])[0]) && /o\.optSpellSkip=/.test(st) && /optSpellSkip/.test((st.match(/function _applyCleanupSettings[\s\S]*?\n\}/) || [''])[0]));
    check('[맞춤법] 전후 비교 머리줄', /d\.stats\.spell\) parts\.push\('맞춤법 '/.test(st));
    check('[맞춤법] EventDelegate', /saveCleanupSpell:/.test(ui) && /_syncSpellPanel/.test(ui));
    // 32-3. 일괄 변환 간격 분할 기본 켜짐 · 마지막 선택 기억
    const co = read('core.js'), cv = read('convert.js');
    check('[간격기본] 초기값은 저장된 선택(기본 켜짐)', /function _batchSplitPref\(\)\{ try\{ return localStorage\.getItem\('novelepub_batch_split_on'\)!=='0'; \}catch\(e\)\{ return true; \} \}/.test(co) && /batchSplit:\{enabled:_batchSplitPref\(\), template:'\{N\}화'\}/.test(co));
    check('[간격기본] 토글을 바꾸면 기억', /localStorage\.setItem\('novelepub_batch_split_on', g\.enabled\?'1':'0'\)/.test(cv));
    check('[간격기본] 전체 초기화도 마지막 선택', /_bStore\.set\(\{batchSplit:\{enabled:_batchSplitPref\(\),template:'\{N\}화'\}\}\)/.test(cv) && !/batchSplit:\{enabled:false/.test(cv + co));
    // 32-4. 최종 검토 수정
    const ps0 = () => read('parser.js');
    const appJs = ['spell.js', 'parser.js', 'epub-gen.js', 'epub-audit.js', 'epub-folder.js', 'epub-batch.js', 'core.js', 'settings.js', 'cover-search.js', 'convert.js', 'edit.js', 'ui-state.js', 'main.js', 'worker.js'];
    const lb = appJs.filter(f => /\(\?<[=!]/.test(read(f)));
    check('[맞춤법] Safari 15 — 앱 JS에 정규식 lookbehind 없음 (16.4 미만은 그 파일 전체 구문 오류)', lb.length === 0, lb.join(','));
    const fp2 = ['지역활동에 참여했다.', '무역활동이 활발했다.', '지역활성화 정책.', '죽이지는 않되, 고통은 주어라.', '먹지도 않되 마시지도 않는다.', '하진 않되 지켜보거라.', '라울께 보고했다.', '가을께 돌아오겠다.', '마을께 다다랐다.', '열 살께 일이다.'];
    check('[맞춤법] 정상 문장 오탐 0 — 역활 합성어·지는/지도/진 않되·이름/때 뒤 께', fp2.every(t => fix(t, none).text === t), JSON.stringify(fp2.map(t => fix(t, none).text).filter((t, k) => t !== fp2[k])));
    check('[맞춤법] 고치지 않은 곳은 횟수에 넣지 않음', fix('먹지 않되 마신다.', none).hits.length === 0 && fix('그건 않되.', none).text === '그건 안 돼.');
    const ml = clean([['1화', '"오늘은 내가\n할께요." 그가 말했다.\n내가 할께.\n\n할께. 마지막 줄.']], { spellFix: true }).chapters[0][1];
    check('[맞춤법] 여러 줄 대사 — 앞 줄에서 열린 따옴표가 닫힐 때까지 대사 (빈 줄에서 초기화)', ml === '"오늘은 내가\n할께요." 그가 말했다.\n내가 할게.\n\n할게. 마지막 줄.', JSON.stringify(ml));
    check('[맞춤법] 줄 앞쪽 짝 없는 닫는 따옴표 앞은 대사', fix('할께요.” 그가 웃었다. 내가 할께.', none).text === '할께요.” 그가 웃었다. 내가 할게.');
    check('[맞춤법] 채팅·시스템 괄호 [] 【】 안도 대사', fix('[민수: 제가 할께요] 【할께요】 내가 할께.', none).text === '[민수: 제가 할께요] 【할께요】 내가 할게.');
    check('[맞춤법] 무협 고어 \'내노라\'는 대사에서 그대로', fix('"목숨을 내노라!" 내노라하는 고수.', none).text === '"목숨을 내노라!" 내로라하는 고수.');
    const sk2 = clean([['1화', '내가 할께. 금새 됬다.']], { spellFix: true, spellSkip: ['할께', '금새'] }).chapters[0][1];
    check('[맞춤법] 예외 표기는 쓴 그대로(할께)도 인식', sk2 === '내가 할께. 금새 됐다.', sk2);
    check('[맞춤법] 예외 표기 구분 — 쉼표·공백·、', /\.split\(\/\[,\\s、，\]\+\/\)/.test(ps0()));
    // 간격 분할(전역 자동)이라도 목차 감지가 '준비'면 감지 목차 그대로 — 프롤로그·외전·제목 보존
    let PICK = () => null;
    try { PICK = vm.runInContext('pickBatchChapterMode', sandbox('convert.js', ['pickBatchChapterMode'])); } catch (x) {}   // 이전 코드에는 없음 → 실패로 기록
    const gS = { total: 0, source: 'global' }, fS = { total: 30, source: 'file' };
    check('[간격기본] 전역 자동 + 감지 준비 → 감지 목차 · 그 밖 → 간격 분할 · 파일별 지정은 항상 간격 분할',
      PICK(gS, { state: 'ok' }) === 'pattern' && PICK(gS, { state: 'warn' }) === 'interval' && PICK(gS, { state: 'fail' }) === 'interval' && PICK(fS, { state: 'ok' }) === 'interval' && PICK(null, null) === 'pattern');
    const exLines = ['프롤로그', '', '시작 이야기.', ''];
    for (let k = 1; k <= 30; k++) exLines.push(`${k}화`, '', `${k}화 본문이다. 그는 길을 걸었다.`, '');
    for (let k = 1; k <= 3; k++) exLines.push(`외전 ${k}화`, '', `외전 ${k} 본문.`, '');
    const exTxt = exLines.join('\n');
    const cB = sandbox('convert.js', ['_findExactPreset', 'collectBatchNotes', 'formatBatchNotes', 'classifyBatchDetection', 'analyzeBatchText'], { _BATCH_PRESETS: [], detectToc: G('detectToc'), parseChapterRange: G('parseChapterRange'), buildTocReview: G('buildTocReview') });
    const exV = vm.runInContext('analyzeBatchText', cB)(exTxt, '작품 1-30 완결.txt', '', {}).verdict;
    const exCh = G('splitChapters')(exTxt, '', { range: G('parseChapterRange')('작품 1-30 완결.txt') });
    check('[간격기본] 프롤로그 + 1~30화 + 외전 3화(파일명 1-30) → 감지 목차 34개 그대로', PICK(gS, exV) === 'pattern' && exCh.length === 34 && exCh[0][0] === '프롤로그' && exCh[33][0] === '외전 3화', exV.state + ' ' + exCh.length);
    check('[간격기본] 일괄 변환 루프가 pickBatchChapterMode로 결정 (전역 정규식도 감지에 사용)',
      /const an=analyzeBatchText\(rawN, f\.name, B\.patterns\[i\]\|\|globalPat, _batchDetectOpts\(\)\);/.test(cv) && /if\(pickBatchChapterMode\(split, an\.verdict\)==='pattern'\)\{ split=null; autoPat=an\.verdict\.autoPat\|\|''; usedDetect=true; \}/.test(cv));
  }
  // ── 33. EPUB 검수 (epub-audit.js) — 목차·챕터·깨진 글자·구조 · 맞춤법 고친 EPUB ──
  try {
    app.JSZip = JSZip;
    loadScript(app, 'epub-audit.js');
    const A = n => G(n);
    const headOf = buf => new Uint8Array(buf.slice(0, 128));
    // 테스트용 EPUB 만들기 — docs: [{name, body, title}] · nav/ncx: [[제목, href(OPF 기준)]] · images: 파일명
    const makeEpub = ({ version = 3, docs, nav = null, ncx = null, images = [], navPath = 'nav.xhtml' }) => {
      const z = new JSZip();
      z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
      z.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
      const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      const man = [], spine = [];
      docs.forEach((d, i) => {
        z.file('OEBPS/Text/' + d.name, '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + esc(d.title || d.name) + '</title></head><body>' + d.body + '</body></html>');
        man.push('<item id="d' + i + '" href="Text/' + esc(encodeURI(d.name)) + '" media-type="application/xhtml+xml"/>');
        spine.push('<itemref idref="d' + i + '"/>');
      });
      images.forEach((f, i) => { z.file('OEBPS/Images/' + f, new Uint8Array([0xff, 0xd8, 0xff, 0xd9])); man.push('<item id="im' + i + '" href="Images/' + f + '" media-type="image/jpeg"/>'); });
      if (nav) {
        const rel = navPath.includes('/') ? '../' : '';
        z.file('OEBPS/' + navPath, '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>목차</title></head><body><nav epub:type="toc"><ol>' +
          nav.map(([t, h]) => '<li><a href="' + esc(rel + h) + '">' + esc(t) + '</a></li>').join('') + '</ol></nav></body></html>');
        man.push('<item id="nav" href="' + navPath + '" media-type="application/xhtml+xml" properties="nav"/>');
      }
      if (ncx) {
        z.file('OEBPS/toc.ncx', '<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="x"/></head><docTitle><text>t</text></docTitle><navMap>' +
          ncx.map(([t, h], i) => '<navPoint id="n' + i + '" playOrder="' + (i + 1) + '"><navLabel><text>' + esc(t) + '</text></navLabel><content src="' + esc(h) + '"/></navPoint>').join('') + '</navMap></ncx>');
        man.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
      }
      z.file('OEBPS/content.opf', '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="' + (version === 3 ? '3.0' : '2.0') + '" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:1</dc:identifier><dc:title>테스트</dc:title><dc:language>ko</dc:language>' +
        (version === 3 ? '<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>' : '') + '</metadata><manifest>' + man.join('') + '</manifest><spine' + (ncx ? ' toc="ncx"' : '') + '>' + spine.join('') + '</spine></package>');
      return z;
    };
    const P = s => '<p>' + s + '</p>';
    const long = k => P(k + ' 본문이다. 그는 천천히 길을 걸어가며 지난 일을 떠올렸다. 바람이 불었다. 하늘은 맑았다. 오늘도 하루가 시작되었다.');
    const ch = (n, extra = '') => ({ name: 'c' + n + '.xhtml', body: '<h1>' + n + '화</h1>' + long(n + '화') + extra });
    const audit = async (o, opts = {}) => {
      const z = makeEpub(o); const buf = await z.generateAsync({ type: 'nodebuffer' });
      return A('auditEpubZip')(await JSZip.loadAsync(buf), headOf(buf), opts);
    };
    const r1 = (await audit({ docs: [{ name: 'cover.xhtml', body: '<img src="../Images/c.jpg" alt=""/>' }, ch(1), ch(2), ch(3)], images: ['c.jpg'], nav: [['1화', 'Text/c1.xhtml'], ['3화', 'Text/c3.xhtml']] })).result;
    check('[검수] 목차에 없는 챕터 · 이미지만 있는 문서는 제외', eq(r1.toc.notInToc, [2]), JSON.stringify(r1.toc.notInToc));
    const rOrder = (await audit({ docs: [ch(1), ch(2), ch(3)], nav: [['1화', 'Text/c1.xhtml'], ['3화', 'Text/c3.xhtml'], ['2화', 'Text/c2.xhtml']] })).result;
    check('[검수] 순서 다름 — 3화 다음 2화', eq(rOrder.toc.order, [2]), JSON.stringify(rOrder.toc.order));
    const rMis = (await audit({ docs: [ch(14), ch(16)], nav: [['14화', 'Text/c14.xhtml'], ['15화', 'Text/c16.xhtml']] })).result;
    check('[검수] 제목 불일치 — 목차 15화 / 본문 16화', rMis.toc.mismatch.length === 1 && rMis.toc.mismatch[0].tocTitle === '15화' && rMis.toc.mismatch[0].heading === '16화', JSON.stringify(rMis.toc.mismatch));
    const rNoNum = (await audit({ docs: [{ name: 'a.xhtml', body: '<h1>첫 이야기</h1>' + long('a') }], nav: [['시작', 'Text/a.xhtml']] })).result;
    check('[검수] 번호 없는 제목은 불일치로 세지 않음', rNoNum.toc.mismatch.length === 0);
    const rNum = (await audit({ docs: [ch(1), ch(2), ch(5), ch(6), { name: 'c6b.xhtml', body: '<h1>6화</h1>' + long('6화 다시') }], nav: [['1화', 'Text/c1.xhtml'], ['2화', 'Text/c2.xhtml'], ['5화', 'Text/c5.xhtml'], ['6화', 'Text/c6.xhtml'], ['6화', 'Text/c6b.xhtml']] })).result;
    check('[검수] 빠진 화수·중복 번호', eq(rNum.toc.missing, [{ from: 3, to: 4 }]) && eq(rNum.toc.dups, [{ num: 6, count: 2 }]), JSON.stringify([rNum.toc.missing, rNum.toc.dups]));
    const rDiff = (await audit({ docs: [ch(1), ch(2), ch(3)], nav: [['1화', 'Text/c1.xhtml'], ['2화', 'Text/c2.xhtml'], ['3화', 'Text/c3.xhtml']], ncx: [['1화', 'Text/c1.xhtml'], ['2화', 'Text/c2.xhtml']] })).result;
    check('[검수] nav·NCX 항목 수 다름', eq(rDiff.toc.navNcxDiff, { nav: 3, ncx: 2 }) && rDiff.toc.notInToc.length === 0, JSON.stringify(rDiff.toc.navNcxDiff));
    const rLen = (await audit({ docs: [ch(1), { name: 'c2.xhtml', body: '<h1>2화</h1>' }, { name: 'c3.xhtml', body: '<h1>3화</h1>' + P('짧은 본문이다.') }, ch(4)], nav: [1, 2, 3, 4].map(n => [n + '화', 'Text/c' + n + '.xhtml']) }, { threshold: 50 })).result;
    check('[검수] 빈·짧은 챕터 (설정 기준 · 제목 글자는 세지 않음)', eq(rLen.chapters.empty, [1]) && eq(rLen.chapters.short, [2]), JSON.stringify(rLen.chapters));
    const same = P('같은 내용이 반복된다. '.repeat(25));
    const rSame = (await audit({ docs: [{ name: 'a.xhtml', body: '<h1>1화</h1>' + same }, ch(2), { name: 'b.xhtml', body: '<h1>3화</h1>' + same }, { name: 'x.xhtml', body: '<h1>4화</h1>' + P('짧다') }, { name: 'y.xhtml', body: '<h1>5화</h1>' + P('짧다') }], nav: [['1화', 'Text/a.xhtml'], ['2화', 'Text/c2.xhtml'], ['3화', 'Text/b.xhtml'], ['4화', 'Text/x.xhtml'], ['5화', 'Text/y.xhtml']] })).result;
    check('[검수] 같은 본문 (200자 미만 제외 · 제목 달라도 본문이 같으면)', eq(rSame.chapters.same, [[0, 2]]), JSON.stringify(rSame.chapters.same));
    const fb = A('findBrokenChars');
    check('[검수] 깨진 글자 — U+FFFD·UTF-8 오독 · 정상 라틴 문자는 아님', fb('가나\uFFFD다').count === 1 && fb('ì•ˆë…•').count > 0 && fb('café résumé naïve').count === 0, JSON.stringify([fb('ì•ˆë…•'), fb('café résumé naïve')]));
    const rBr = (await audit({ docs: [ch(1, P('깨진 \uFFFD\uFFFD 글자')), ch(2)], nav: [['1화', 'Text/c1.xhtml'], ['2화', 'Text/c2.xhtml']] })).result;
    check('[검수] 깨진 글자 챕터별 집계', rBr.broken.length === 1 && rBr.broken[0].doc === 0 && rBr.broken[0].count === 2, JSON.stringify(rBr.broken));
    const rPath = (await audit({ docs: [{ name: 'ch 1.xhtml', body: '<h1>1화</h1>' + long('1') }, ch(2)], navPath: 'Nav/nav.xhtml', nav: [['1화', 'Text/ch%201.xhtml#p1'], ['2화', 'Text/c2.xhtml']] })).result;
    check('[검수] 목차 경로 정규화 — #조각·../·%20', eq(rPath.toc.notInToc, []) && rPath.toc.order.length === 0, JSON.stringify(rPath.toc));
    const s2 = await audit({ version: 2, docs: [ch(1), ch(2)], ncx: [['1화', 'Text/c1.xhtml'], ['2화', 'Text/c2.xhtml']] });
    check('[검수] EPUB2는 EPUB3 전용 항목 해당 없음 (오류 0 · 해당 없음 표시)', s2.model.version === 2 && s2.model.toc.source === 'ncx' && s2.structure.checks.filter(c => !c.ok && !c.na).length === 0 && s2.structure.checks.some(c => c.na), JSON.stringify(s2.structure.checks.filter(c => !c.ok || c.na).map(c => [c.id, c.issues])));
    const spDocs = [{ name: 'c1.xhtml', body: '<h1>1화 됬다</h1>' + P('그렇게 됬다.') + P('"이제 됬어."') + long('1') }];
    const rSp = (await audit({ docs: spDocs, nav: [['1화 됬다', 'Text/c1.xhtml']] })).result;
    check('[검수] 맞춤법 집계 · 챕터 제목 제외 · 예시 문장', rSp.spell.count === 2 && rSp.spell.words['됬→됐'] === 2 && rSp.spell.samples['됬→됐'].length === 2 && rSp.spell.samples['됬→됐'][0].doc === 0, JSON.stringify(rSp.spell));
    const fx = A('fixSpellingXhtml')('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>됬</title></head><body><h1>됬</h1><p>그렇게 됬다 &amp; <em>할께</em>.</p><p>"내가 할께요</p><p>할께요." 그가 말했다.</p><p></p><p>내가 할께.</p></body></html>', new Set());
    const wfOk = G('_xmlWellFormedLite')(fx.html) == null;
    check('[검수] 맞춤법 고친 XHTML은 XML 형식 유지 · 엔티티 보존 · 제목·head 제외', fx.html.includes('<title>됬</title>') && fx.html.includes('<h1>됬</h1>') && fx.html.includes('<p>그렇게 됐다 &amp; <em>할게</em>.</p>') && wfOk, fx.html);
    check('[검수] 문단을 넘는 대사 보호 · 빈 문단에서 초기화', fx.html.includes('<p>"내가 할께요</p><p>할께요." 그가 말했다.</p>') && fx.html.includes('<p>내가 할게.</p>') && fx.hits.length === 3, JSON.stringify(fx.hits));
    const spBuf = await makeEpub({ docs: spDocs, nav: [['1화 됬다', 'Text/c1.xhtml']] }).generateAsync({ type: 'nodebuffer' });
    const zSp = await JSZip.loadAsync(spBuf);
    const vz = G('validateEpubZip');
    const baseV = await vz(zSp, headOf(spBuf));
    const fe = await A('fixEpubSpelling')(zSp, { skip: [] });
    const feBuf = await fe.zip.generateAsync({ type: 'nodebuffer' });
    const feV = await vz(await JSZip.loadAsync(feBuf), headOf(feBuf));
    const feTxt = await (await JSZip.loadAsync(feBuf)).file('OEBPS/Text/c1.xhtml').async('string');
    check('[검수] 고친 EPUB — 2곳 · 구조 검사 원본 이상 · mimetype 첫 항목 · 원본 불변', fe.count === 2 && fe.words['됬→됐'] === 2 && feV.passed >= baseV.passed && feBuf.slice(30, 38).toString() === 'mimetype' && feTxt.includes('<h1>1화 됬다</h1>') && feTxt.includes('그렇게 됐다.') && (await zSp.file('OEBPS/Text/c1.xhtml').async('string')).includes('그렇게 됬다.'), JSON.stringify([fe.count, feV.passed, baseV.passed]));
    // Phase 63: 바뀌지 않은 파일은 압축된 그대로 옮김 — 내용·원본 불변, 무압축 이미지는 무압축 유지
    {
      const sz = new JSZip(), img = Buffer.alloc(5000, 7);
      sz.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
      sz.file('a.xhtml', '가나다'.repeat(500)); sz.file('b.xhtml', '원본'); sz.file('i.jpg', img, { compression: 'STORE' });
      const gen = z => z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
      const from = await JSZip.loadAsync(await sz.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } }));
      const copy = await A('_audCopyZip')(from, new Map([['b.xhtml', '바뀜']]));
      const reused = copy.files['a.xhtml']._data === from.files['a.xhtml']._data;
      copy.file('a.xhtml', '덮어씀'); const over = await copy.file('a.xhtml').async('string');
      const buf = await gen(await A('_audCopyZip')(from, new Map([['b.xhtml', '바뀜']]))), back = await JSZip.loadAsync(buf, { checkCRC32: true });
      check('[복제] 바뀌지 않은 파일은 다시 압축하지 않음 · 바뀐 파일만 교체', reused && await back.file('a.xhtml').async('string') === '가나다'.repeat(500) && await back.file('b.xhtml').async('string') === '바뀜');
      check('[복제] 무압축 이미지는 무압축 유지 · mimetype 첫 항목 무압축', back.files['i.jpg']._data.compression.magic === '\x00\x00' && (await back.file('i.jpg').async('nodebuffer')).equals(img) && buf.slice(30, 38).toString() === 'mimetype' && buf.readUInt16LE(8) === 0);
      check('[복제] 새 zip을 덮어써도 원본 zip은 그대로', over === '덮어씀' && await from.file('a.xhtml').async('string') === '가나다'.repeat(500) && await from.file('b.xhtml').async('string') === '원본' && from.files['i.jpg'].options.compression !== 'STORE');
    }
    check('[검수] 예외 표기 따름', (await A('fixEpubSpelling')(zSp, { skip: ['됬'] })).count === 0);
    const sum = A('epubAuditSummary');
    check('[검수] 요약 문구', sum({ spell: { count: 0 }, issues: 0 }) === '이상 없음' && sum({ spell: { count: 14 }, issues: 5 }) === '맞춤법 14곳 · 확인할 항목 5건' && sum({ spell: { count: 3 }, issues: 0 }) === '맞춤법 3곳 · 확인할 항목 없음' && sum({ spell: { count: 0 }, issues: 2 }) === '확인할 항목 2건');
    const bigDocs = Array.from({ length: 1000 }, (_, i) => ({ name: 'c' + i + '.xhtml', body: '<h1>' + (i + 1) + '화</h1>' + Array.from({ length: 30 }, (_, k) => P('그는 천천히 걸어갔다. "이제 됬어." ' + k)).join('') }));
    const bigBuf = await makeEpub({ docs: bigDocs, nav: bigDocs.map((d, i) => [(i + 1) + '화', 'Text/' + d.name]) }).generateAsync({ type: 'nodebuffer' });
    const bigZ = await JSZip.loadAsync(bigBuf);
    const t0 = Date.now(); const big = await A('auditEpubZip')(bigZ, headOf(bigBuf), {}); const ms = Date.now() - t0;
    console.log('  [측정] 1,000챕터 EPUB 검수 ' + ms + 'ms');
    check('[검수] 1,000챕터 검수 3초 이내 · 맞춤법 30,000곳', ms < 3000 && big.result.spell.count === 30000, ms + 'ms / ' + big.result.spell.count);
    // Phase 64: 맞춤법 집계를 나눠 돌려도 한 번에 센 결과와 같음 · 사이에 다른 작업이 끼어들 수 있음
    {
      const m = await A('readEpubModel')(bigZ), once = A('auditEpubModel')(m, {});
      check('[검수] 나눠 센 맞춤법 = 한 번에 센 맞춤법', eq(once.spell, big.result.spell) && eq(once.review, big.result.review) && once.issues === big.result.issues);
      const au = readRoot('epub-audit.js'), ed = readRoot('edit.js');
      check('[검수] 집계 중 화면에 양보 (걸린 시간 기준)', /spellScan\.scan\(model\.docs\[i\], i\);\s*if\([^\n]*Date\.now\(\)-t>12\)\{ await yieldToMain\(\)/.test(au));
      const load = ed.slice(ed.indexOf('async function loadEpub('), ed.indexOf('async function runEditEpubAudit('));
      check('[편집] EPUB 원문은 필요할 때 추출 (열 때는 비우기만)', !/extractEpubRawText\(/.test(load) && /clearEpubRawText\(\)/.test(load) && /clearEpubRawText\(\)/.test(readRoot('convert.js')));
    }
    // 원문 추출 — 같은 EPUB은 한 번만 · 기다리는 사이 다른 EPUB으로 바뀌면 이전 책의 원문을 남기지 않음
    {
      const ed = readRoot('edit.js');
      const c = { E: {}, document: { getElementById: () => null }, DOMParser: class { parseFromString(h) { return { body: { textContent: h.replace(/<[^>]+>/g, '') } }; } } };
      vm.createContext(c);
      vm.runInContext("let _epubRawText='',_epubRawLines=[],_epubChapterStarts=[],_epubRawJob=null,_vsInstETb1=null;" + ['clearEpubRawText', 'ensureEpubRawText', 'extractEpubRawText'].map(n => extract(ed, n)).join('\n'), c);
      const book = (...t) => { let reads = 0; return { zip: { file: h => ({ async: async () => { reads++; return '<p>' + h + '</p>'; } }) }, chapters: t.map(href => ({ href })), reads: () => reads }; };
      const use = b => { c.E.epubZip = b?.zip || null; c.E.chapters = b?.chapters || []; };
      const a1 = book('가1', '가2'), b1 = book('나1');
      use(a1); const both = await Promise.all([c.ensureEpubRawText(), c.ensureEpubRawText()]);
      check('[편집] 원문 추출은 같은 EPUB에서 한 번만', both.every(Boolean) && a1.reads() === 2 && vm.runInContext('_epubRawText', c) === '가1\n\n가2' && eq(vm.runInContext('_epubChapterStarts', c), [0, 2]));
      vm.runInContext('clearEpubRawText()', c); use(a1); const late = c.ensureEpubRawText(); use(b1); vm.runInContext('clearEpubRawText()', c);
      const okB = await c.ensureEpubRawText(), okA = await late;
      check('[편집] 추출 중 다른 EPUB을 열면 이전 책 원문은 버림', okA === false && okB === true && vm.runInContext('_epubRawText', c) === '나1');
      use(null); check('[편집] EPUB이 없으면 추출하지 않음', await c.ensureEpubRawText() === false);
    }
    const t1 = Date.now(); const bigFix = await A('fixEpubSpelling')(bigZ, { skip: [] }); console.log('  [측정] 1,000챕터 맞춤법 고치기 ' + (Date.now() - t1) + 'ms');
    check('[검수] 1,000챕터 맞춤법 고치기 30,000곳', bigFix.count === 30000);
    // 33-2. 검수 카드 (편집 탭) — 그룹·문구·미리보기는 순수 함수, 화면은 renderEpubAuditCard
    const a1 = await audit({ docs: [{ name: 'cover.xhtml', body: '<img src="../Images/c.jpg" alt=""/>' }, ch(1), ch(2), ch(3)], images: ['c.jpg'], nav: [['1화', 'Text/c1.xhtml'], ['3화', 'Text/c3.xhtml']] });
    const groups = A('epubAuditGroups')(a1);
    check('[검수카드] 그룹 5개 순서 · 목차에 없는 챕터 문구', groups.map(g => g.id).join() === 'spell,toc,chapters,broken,structure' && groups[1].entries.some(e => e.text === '목차에 없음 — 2화' && e.kind === 'notInToc' && e.i === 2), JSON.stringify(groups.map(g => [g.id, g.entries.map(e => e.text)])));
    const det = A('epubAuditDetail')(a1, 'notInToc', 2);
    check('[검수카드] 항목 미리보기 — 챕터 제목 + 본문 앞부분', det.title === '2화' && det.lines[0].startsWith('2화 본문이다'), JSON.stringify(det));
    const aSp = await audit({ docs: spDocs, nav: [['1화 됬다', 'Text/c1.xhtml']] });
    const gSp = A('epubAuditGroups')(aSp)[0];
    check('[검수카드] 맞춤법 단어 버튼 · 미리보기 문장 2개', gSp.entries.length === 1 && gSp.entries[0].text === '됬→됐 2' && gSp.entries[0].kind === 'word' && A('epubAuditDetail')(aSp, 'word', '됬→됐').lines.length === 2);
    const gMis = A('epubAuditGroups')(await audit({ docs: [ch(14), ch(16)], nav: [['14화', 'Text/c14.xhtml'], ['15화', 'Text/c16.xhtml']] }))[1];
    check('[검수카드] 제목 불일치 문구', gMis.entries.some(e => e.text === '목차 15화 · 본문 16화' && e.kind === 'mismatch'), JSON.stringify(gMis.entries));
    check('[저장이름] 원래 파일명 그대로 (대문자 확장자 포함)', A('epubSaveName')('작품 1-30 완결.EPUB') === '작품 1-30 완결.EPUB' && A('epubSaveName')('작품') === '작품.epub' && A('epubSaveName')('') === 'book.epub');
    const au = readRoot('epub-audit.js'), edJs = readRoot('edit.js'), uiJs = readRoot('ui-state.js'), cvJs = readRoot('convert.js'), hx = readRoot('index.html');
    check('[검수카드] 편집 탭 자리 — EPUB 불러오기 아래 · 직접 편집 위', /<div class="sec" id="epubAuditSec" hidden>[\s\S]*?<div id="epubAuditHost"[^>]*><\/div>[\s\S]*?<div class="sec" id="epubDirectEditSec" hidden>/.test(hx));
    check('[검수카드] EPUB을 넣으면 검수 시작 (기다리지 않음) · 이전 파일 결과 버림', /\n  runEditEpubAudit\(\);/.test(edJs) && /if\(seq!==_epubAuditSeq\) return;/.test(edJs) && /function clearEditEpubAudit\(\)/.test(edJs) && /clearEditEpubAudit\(\)/.test(cvJs));
    check('[검수카드] 이벤트 연결', /epubAuditWord:/.test(uiJs) && /epubAuditShow:/.test(uiJs) && /fixEditEpubSpelling:/.test(uiJs));
    check('[검수카드] 카드 마크업은 DOM API만 (innerHTML 0)', !/innerHTML/.test(au));
    check('[저장이름] 편집 탭 저장 3곳은 같은 경로 · 꼬리표 없음', (edJs.match(/_saveEditResult\(/g) || []).length === 4 && !/_편집\.epub|_목차수정|_삽화추가|_CSS추가|_맞춤법\.epub/.test(edJs + cvJs + au));
    // 33-3. 일괄 변환 — EPUB은 'EPUB 검수' 목록 → 변환하면 맞춤법 고친 EPUB (고칠 곳 없으면 결과에 넣지 않음)
    {
      const cvB = readRoot('convert.js'), coB = readRoot('core.js'), hB = readRoot('index.html'), uB = readRoot('ui-state.js');
      let BS = null, EN = null;
      try {
        const cE = sandbox('convert.js', ['batchBottomStatus', 'batchEpubResultName'], { epubSaveName: A('epubSaveName') });
        BS = vm.runInContext('batchBottomStatus', cE); EN = vm.runInContext('batchEpubResultName', cE);
      } catch (x) { BS = null; }
      check('[일괄EPUB] 하단 바 — EPUB만 있어도 변환 가능 · 개수 합산', !!BS && eq(BS({ total: 0 }, 2), { text: 'EPUB 검수 2', tone: 'ok', btn: '2개 변환 시작' }) && BS({ total: 3, ready: 3 }, 2).text === '준비 3 · EPUB 검수 2' && BS({ total: 3, ready: 3 }, 2).btn === '5개 변환 시작' && eq(BS({ total: 0 }), { text: '파일 없음', tone: 'none', btn: '일괄 변환 시작' }), BS ? JSON.stringify(BS({ total: 0 }, 2)) : 'load');
      check('[일괄EPUB] 결과 이름 — 원래 파일명 그대로 · 결과끼리 겹칠 때만 (2)', !!EN && EN('작품.EPUB', 'e0', []) === '작품.EPUB' && EN('작품.epub', 'e1', [{ name: '작품.epub', idx: 0 }]) === '작품 (2).epub');
      check('[일괄EPUB] 드롭존이 EPUB도 받음 · 문구', /id="batchTxtIn" accept="\.txt,\.epub,/.test(hB) && /<div class="dz-text">TXT·EPUB 파일 여러 개 드래그하거나 클릭<\/div>/.test(hB));
      check('[일괄EPUB] 목록 자리 · 초기화 버튼', /<div id="batchEpubSec" hidden>[\s\S]*?<div id="batchEpubList"><\/div>/.test(hB) && /data-action="resetBatchEpub"/.test(hB) && /resetBatchEpub:/.test(uB));
      check('[일괄EPUB] 상태 초기값', /epubFiles:\[\], epubAudit:\{\}, failedEpubIdx:\[\]/.test(coB));
      check('[일괄EPUB] TXT 드롭 경로가 EPUB을 나눠 받음 · TXT 목록은 그대로', /const epubs=_all\.filter\(f=>\/\\\.epub\$\/i\.test\(f\?\.name\|\|''\)\);\n  if\(epubs\.length\) handleBatchEpub\(epubs\);/.test(cvB));
      check('[일괄EPUB] TXT 없이 EPUB만 있어도 시작 · EPUB 루프는 맞춤법 고치기', /if\(!B\.txtFiles\.length&&!\(B\.epubFiles\|\|\[\]\)\.length\)/.test(cvB) && /const r=await pool\.run\(f, \{\.\.\.fixOpts,/.test(cvB) && /skip:epubAuditOptions\(\)\.skip/.test(cvB) && /const r=opts\.bookOnly\?\{zip:src, count:0\}:await fixEpubSpelling\(src,/.test(readRoot('epub-batch.js')) && /name:batchEpubResultName\(f\.name, 'e'\+i, B\.results\)/.test(cvB));
      check('[일괄EPUB] 실패한 EPUB도 다시 · 전체 초기화는 EPUB도', /startBatch\(list, elist, \{bookOnly:_batchBookOnly\}\)/.test(cvB) && /resetBatchTxt\(\);resetBatchCover\(\);resetBatchEpub\(\);/.test(cvB));
      check('[일괄EPUB] TXT 반복은 TXT 개수만 (전체 개수 = TXT+EPUB로 돌면 EPUB만 있을 때 멈춤)', /\n    for\(let k=0;k<idxs\.length;k\+\+\)\{\n      const i=idxs\[k\];\n      const f=B\.txtFiles\[i\];/.test(cvB) && !/for\(let k=0;k<total;k\+\+\)/.test(cvB));
      check('[일괄EPUB] 목록이 바뀌면 진행 중 검수 버림', /if\(seq!==_batchEpubSeq\) return;/.test(cvB));
    }
    // 33-4. 최종 검토 반영 — 이름 있는 엔티티 · 권 묶음 목차 · 본문 첫 줄의 숫자
    {
      const fe2 = A('fixSpellingXhtml')('<html><body><p>&ldquo;내가 할께요&rdquo; 그는 됬다&hellip; &mdash; &foo; 끝.</p></body></html>', new Set());
      check('[검수] 이름 있는 엔티티 — 따옴표 인식(대사 보호) · 모르는 엔티티는 그대로', fe2.html.includes('“내가 할께요” 그는 됐다… — &foo; 끝.') && !fe2.html.includes('&amp;') && fe2.hits.length === 1, fe2.html + ' ' + JSON.stringify(fe2.hits));
      const volDocs = [], volNav = [];
      for (let n = 1; n <= 10; n++) {
        volDocs.push({ name: 'c' + n + '.xhtml', body: '<h1>' + (n <= 5 ? '1권' : '2권') + ' ' + n + '화</h1>' + long(n + '화') });
        if (n === 1) volNav.push(['1권', 'Text/c1.xhtml']);
        if (n === 6) volNav.push(['2권', 'Text/c6.xhtml']);
        volNav.push([n + '화', 'Text/c' + n + '.xhtml']);
      }
      const rVol = (await audit({ docs: volDocs, nav: volNav })).result;
      check('[검수] 권 묶음 목차(1권·2권)는 화 번호 판단에서 제외', rVol.toc.mismatch.length === 0 && rVol.toc.missing.length === 0 && rVol.toc.dups.length === 0 && rVol.issues === 0, JSON.stringify([rVol.toc, rVol.issues]));
      const rFirst = (await audit({ docs: [{ name: 'a.xhtml', body: P('그는 3년 전 떠났다. 그리고 돌아오지 않았다. 바람이 불었다. 오늘도 하루가 시작되었다.') }], nav: [['15화', 'Text/a.xhtml']] })).result;
      check('[검수] 제목 태그가 없으면 본문 첫 줄은 화 표지(화·장·Chapter)가 있을 때만 비교', rFirst.toc.mismatch.length === 0, JSON.stringify(rFirst.toc.mismatch));
      const cvM = readRoot('convert.js'), hM = readRoot('index.html');
      check('[일괄EPUB] 새로 만든 EPUB이 없으면 ZIP 다운로드 버튼 숨김 · 문구', /id="batchZipBtn" data-action="downloadBatchZip"/.test(hM) && /setShown\(document\.getElementById\('batchZipBtn'\), B\.results\.length>0\);/.test(cvM) && /맞춤법 고칠 곳이 없어 새로 만든 EPUB이 없어요/.test(cvM));
    }
    // 앱이 실제로 만든 EPUB은 검수 '이상 없음'(맞춤법 제외)
    const real = fs.readFileSync(path.join(OUT_DIR, '01_je_n_hwa.epub'));
    const ra = await A('auditEpubZip')(await JSZip.loadAsync(real), headOf(real), {});
    check('[검수] 앱이 만든 EPUB은 목차·구조 확인할 항목 없음', ra.result.toc.notInToc.length === 0 && ra.result.toc.order.length === 0 && ra.result.toc.mismatch.length === 0 && ra.structure.passed === ra.structure.total, JSON.stringify([ra.result.toc, ra.structure.passed, ra.structure.total]));
  } catch (e) {
    check('[검수] EPUB 검수 모듈 로드·실행', false, String(e && e.stack || e).slice(0, 300));
  }
  // ── 34. 일괄 변환 — 맞춤법 수정 토글 · 간격 분할이 켜져 있어도 목차 자동 분석 (Phase 43) ──
  try {
    const cv = readRoot('convert.js'), co = readRoot('core.js'), ui = readRoot('ui-state.js'), html = readRoot('index.html');
    const make = (names, globals) => { try { return sandbox('convert.js', names, globals || {}); } catch (e) { return null; } };
    const get = (c, n) => c ? vm.runInContext(n, c) : null;

    const c1 = make(['batchCleanupOpts', 'batchSpellText', 'batchModeBadgeText']);
    const OPT = get(c1, 'batchCleanupOpts'), TXT = get(c1, 'batchSpellText'), BADGE = get(c1, 'batchModeBadgeText');
    const base = { noise: true, spellFix: false, spellSkip: ['금새'] };
    const on = OPT && OPT(base, true), off = OPT && OPT({ ...base, spellFix: true }, false);
    check('[일괄맞춤법] 맞춤법은 일괄 변환 토글이 결정 · 다른 정리 옵션·예외 표기는 설정 탭 그대로 · 원본 옵션 불변',
      !!on && on.spellFix === true && on.noise === true && on.spellSkip.join() === '금새' && off.spellFix === false && base.spellFix === false);
    const cleaned = on && G('applyTextCleanup')([['1화 됬다', '그렇게 됬다. "내가 할께요." 금새 갔다.']], on);
    check('[일괄맞춤법] 제목·대사 말투·예외 표기는 그대로, 본문만 수정', !!cleaned && cleaned.chapters[0][0] === '1화 됬다' && cleaned.chapters[0][1] === '그렇게 됐다. "내가 할께요." 금새 갔다.' && cleaned.stats.spell === 1);
    check('[일괄맞춤법] 완료 문구 — 켜짐 N곳 / 고칠 곳 없음 / 꺼짐이면 표시 안 함', !!TXT && TXT(true, 1234) === ' · 맞춤법 1,234곳 고침' && TXT(true, 0) === ' · 맞춤법 고칠 곳 없음' && TXT(false, 0) === '');
    check('[일괄맞춤법] 마크업 · 위임 · 초기 동기화', /id="batchSpellFix" checked data-input-action="saveBatchSpell"/.test(html) && /saveBatchSpell:/.test(ui) && /_syncBatchSpellControl\(\);/.test(ui));
    check('[일괄맞춤법] 실제 변환에 연결', /applyTextCleanup\(chapters, cleanOpts\)/.test((cv.match(/async function startBatch[\s\S]*?\n\}/) || [''])[0]) && /batchCleanupOpts\(getTextCleanupOpts\(\), spellOn\)/.test(cv));
    const prefSrc = (co.match(/function _batchSpellPref\(\)\{.*\}/) || [''])[0];
    const pref = v => prefSrc ? vm.runInNewContext(prefSrc + ';_batchSpellPref()', { localStorage: { getItem: () => v } }) : null;
    check('[일괄맞춤법] 기본 켜짐 · 끈 선택 기억 · 저장소가 막혀도 켜짐', pref(null) === true && pref('1') === true && pref('0') === false && !!prefSrc && vm.runInNewContext(prefSrc + ';_batchSpellPref()', {}) === true);
    check('[일괄맞춤법] 상태는 _bStore 초기값', /spellFix:_batchSpellPref\(\)/.test(co));

    const g = { source: 'global', total: 0 }, f = { source: 'file', total: 30 };
    check('[일괄목차] 배지 — 준비면 감지된 목차, 어긋남·실패만 간격 분할, 분석 전에는 단정하지 않음',
      !!BADGE && BADGE(g, 'ok') === '감지된 목차' && BADGE(g, 'warn') === '간격 분할(자동)' && BADGE(g, 'fail') === '간격 분할(자동)' && BADGE(g, 'pending') === '' && BADGE(f, 'split') === '간격 30화' && BADGE(null, 'ok') === '');
    const stOf = split => { const c = make(['_batchStateOf'], { B: { analysis: { 0: { state: 'warn' } } }, _resolveBatchSplit: () => split }); return c && get(c, '_batchStateOf')(0); };
    check('[일괄목차] 전역 간격 분할은 감지 상태를 숨기지 않음 · 파일별 지정만 split', stOf(g) === 'warn' && stOf(f) === 'split' && stOf(null) === 'warn');
    const drain = (cv.match(/async function _drainBatchAnalysis[\s\S]*?\n\}/) || [''])[0];
    check('[일괄목차] 전역 간격 분할이어도 자동 분석을 건너뛰지 않음', /if\(_resolveBatchSplit\(i\)\?\.source==='file'\)/.test(drain));
    const NOTE = get(make(['batchNoteText']), 'batchNoteText');
    check('[일괄목차] 어긋난 파일은 그대로 두면 간격 분할로 변환된다고 안내',
      NOTE('warn', { reason: '어긋남' }, true) === '어긋남 — 그대로 두면 간격 분할로 변환돼요' && NOTE('fail', { reason: '감지 못함', hint: '패턴을 고르세요' }, true) === '감지 못함 — 그대로 두면 간격 분할로 변환돼요' && NOTE('fail', { reason: '감지 못함', hint: '패턴을 고르세요' }) === '감지 못함 — 패턴을 고르세요' && NOTE('error', { reason: '읽기 실패' }, true) === '읽기 실패');
    const OI = get(make(['batchOptionsInfoText']), 'batchOptionsInfoText');
    check('[일괄맞춤법] 접힌 설정 줄에 켬/끔 표시', OI({ files: 2, covers: 1, split: true, spell: true }) === '표지 1/2 · 목차 자동(안 맞으면 간격 분할) · 이탤릭 켬 · 맞춤법 켬' && OI({ spell: false }).endsWith('맞춤법 끔'), OI({ files: 2, covers: 1, split: true, spell: true }));
  } catch (e) {
    check('[일괄맞춤법] 실행', false, String(e && e.stack || e).slice(0, 400));
  }
  // ── 35. 고친 EPUB 저장 — 원래 파일명 · 덮어쓰기 · 이어서 편집 (Phase 44) ──
  try {
    const mk = o => {
      const log = [];
      const win = o.picker ? { showSaveFilePicker: async opt => { log.push('pick:' + opt.suggestedName); if (o.picker !== 'ok' && o.picker !== 'writeFail') { const e = new Error('x'); e.name = o.picker; throw e; }
        return { name: opt.suggestedName, createWritable: async () => { if (o.picker === 'writeFail') throw new Error('사용 중'); return { write: async b => log.push('write:' + b), close: async () => log.push('close') }; } }; } } : {};
      const c = sandbox('convert.js', ['_streamSaveAvailable', 'saveEpubBlob'], { window: win, console: { warn() {} }, escHtml: x => x, setTimeout: f => f(),
        navigator: { userActivation: { isActive: o.active !== false } }, Toast: { confirm: async () => { log.push('confirm'); return o.yes !== false; }, error: () => log.push('error') },
        URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => log.push('revoke') }, document: { createElement: () => ({ click() { log.push('download:' + this.download); } }) } });
      return vm.runInContext('saveEpubBlob', c)('B', '작품.epub').then(r => ({ r, log: log.join() }));
    };
    const a1 = await mk({ picker: 'ok' }), a2 = await mk({ picker: 'AbortError' }), a3 = await mk({}), a4 = await mk({ picker: 'writeFail' }), a5 = await mk({ picker: 'ok', active: false }), a6 = await mk({ picker: 'SecurityError' }), a7 = await mk({ picker: 'ok', active: false, yes: false });
    check('[저장] 저장 창에 원래 파일명 → 고른 파일에 기록', a1.r.status === 'saved' && a1.log === 'pick:작품.epub,write:B,close', a1.log);
    check('[저장] 취소하면 아무것도 저장하지 않음', a2.r.status === 'cancel' && a2.log === 'pick:작품.epub' && a7.r.status === 'cancel' && a7.log === 'confirm', a2.log);
    check('[저장] 미지원 브라우저·저장 창 오류는 같은 이름으로 다운로드 (URL 해제)', a3.log === 'download:작품.epub,revoke' && a6.r.status === 'download' && a6.log === 'pick:작품.epub,download:작품.epub,revoke', a3.log);
    check('[저장] 파일에 쓰지 못하면 내용을 잃지 않게 다운로드', a4.r.status === 'download' && a4.log === 'pick:작품.epub,error,download:작품.epub,revoke', a4.log);
    check('[저장] 압축이 길어 클릭 효력이 끝나면 확인 뒤 저장 창', a5.r.status === 'saved' && a5.log === 'confirm,pick:작품.epub,write:B,close', a5.log);
    // 이어서 편집
    const mkE = () => {
      const log = [], E = { epubZip: 'Z0' };
      const c = sandbox('edit.js', ['_saveEditResult'], { _savedEditBlob: null, E, _editOrigin: { name: '작품.epub', ab: 'AB', kept: false }, _epubHeadOf: new WeakMap(), _streamSaveAvailable: () => true, epubProblemText: x => x.map(v => v.label).join(),
        checkEpubResult: async b => { if (c.bad) return [{ label: '본문 줄음' }]; return []; }, _backupBeforeSave: async (n, read) => { log.push('backup:' + n + ':' + await read()); return c.noBackup !== true; }, File: class { constructor(p, n) { this.name = n; } }, escHtml: x => x,
        Toast: { confirm: async () => { log.push('confirm'); return c.yes; }, info() {}, success() {} }, saveEpubBlob: async (b, n) => { log.push('save:' + b); return { status: c.cancel ? 'cancel' : 'saved', name: n }; },
        loadEpub: async f => { log.push('load:' + f.name); E.epubZip = 'Z' + log.length; }, _clearAppliedEditInputs: k => log.push('clear:' + k) });
      c.yes = false;
      return { c, E, log, save: vm.runInContext('_saveEditResult', c) };
    };
    const e1 = mkE(), rA = { blob: 'A', name: '작품.epub', base: 'Z0', kind: 'toc' }, rB = { blob: 'B', name: '작품.epub', base: 'Z0', kind: 'css' };
    await e1.save(rA);
    check('[저장] 저장한 EPUB을 다시 불러와 다음 편집의 기준으로 · 적용한 입력은 비움', e1.log.join() === 'backup:작품.epub:AB,save:A,load:작품.epub,clear:toc' && e1.E.epubZip !== 'Z0', e1.log.join());
    await e1.save(rA);
    check('[저장] 같은 결과를 다시 저장하면 묻지 않고 다시 불러오지도 않음', e1.log.join() === 'backup:작품.epub:AB,save:A,load:작품.epub,clear:toc,save:A', e1.log.join());
    const okB = await e1.save(rB);
    check('[저장] 앞서 저장한 편집이 빠진 결과로 덮어쓰기 전에 확인', okB === false && e1.log[e1.log.length - 1] === 'confirm', e1.log.join());
    const e2 = mkE(); e2.c.cancel = true;
    check('[저장] 저장을 취소하면 편집 중인 EPUB은 그대로', await e2.save(rA) === false && e2.E.epubZip === 'Z0' && e2.log.join() === 'backup:작품.epub:AB,save:A', e2.log.join());
    const e3 = mkE(); e3.c.bad = true;
    check('[저장] 저장 전 검사에서 나빠졌으면 먼저 묻고, 취소하면 백업·저장 없음', await e3.save({ ...rA, checked: false }) === false && e3.log.join() === 'confirm', e3.log.join());
    const e4 = mkE(); e4.c.noBackup = true;
    check('[저장] 원본을 보관하지 못하고 계속하지 않으면 저장하지 않음', await e4.save({ ...rA }) === false && !e4.log.some(x => x.startsWith('save')), e4.log.join());
    const RS = vm.runInContext('rebuildSpine', sandbox('edit.js', ['rebuildSpine']));
    const opf = '<package><manifest/><spine toc="toc1" page-progression-direction="ltr"><itemref idref="cov" linear="no"/><itemref idref="a"/><itemref idref="b"></itemref><itemref idref="c"/><itemref idref="nav"/></spine></package>';
    const order = x => [...x.matchAll(/idref="([^"]+)"/g)].map(m => m[1]).join();
    check('[저장] 목차 순서를 바꿔도 표지·목차 페이지는 제자리 · spine 속성 유지', order(RS(opf, ['c', 'a', 'b'])) === 'cov,c,a,b,nav' && /<spine toc="toc1" page-progression-direction="ltr">/.test(RS(opf, ['c', 'a', 'b'])) && /idref="cov" linear="no"/.test(RS(opf, ['c', 'a', 'b'])));
    check('[저장] 순서를 안 바꾸면 읽기 순서 그대로 · 연결된 화가 없으면 null', order(RS(opf, ['a', 'b', 'c'])) === 'cov,a,b,c,nav' && RS(opf, ['x']) === null);
    const edS = readRoot('edit.js');
    check('[저장] 체크를 끈 화는 목차에서만 빠짐 (읽기 순서는 편집 목록 전체로)', /: _directEditTocItems  /.test(edS) && /rebuildSpine\(opfXml, spineIds\)/.test(edS));
    check('[저장] 일괄: 원본을 덮어쓴 뒤 목록의 파일을 저장한 내용으로 교체', /list\[i\]=new File\(\[B\.results\[0\]\.blob\]/.test(readRoot('convert.js')) && /NotReadableError/.test(readRoot('convert.js')));
    check('[저장] 다른 EPUB을 불러오면 이전 결과·다시 감지한 목차 폐기', /if\(!continued\) clearEditResults\(\);/.test(edS) && /\n  _eTocItems=\[\];/.test(edS));
  } catch (e) {
    check('[저장] 실행', false, String(e && e.stack || e).slice(0, 400));
  }
  // ── 36. 맞춤법 규칙 확장 · 목차 구조 보존 · 폴더 덮어쓰기 (Phase 45) ──
  try {
    const R = G('SPELL_RULES'), fixS = G('fixSpellingLine'), RV = G('reviewSpellingLine'), none = new Set();
    const f = t => fixS(t, none).text;
    check('[맞춤법+] 모든 규칙에 근거(어문 규범 조항·사전) · 이름 중복 없음', R.length >= 280 && R.every(r => /한글 맞춤법 제\d+항|표준어 규정 제\d+항|외래어 표기법|표준국어대사전/.test(r.basis)) && new Set(R.map(r => r.from)).size === R.length, R.length + '');
    const selfOk = R.filter(r => !/[-ㄱ-ㅎ·]/.test(r.from) && f(r.to) !== r.to).map(r => r.label);
    check('[맞춤법+] 고친 표기는 다시 고쳐지지 않음 (규칙끼리 되돌리기·연쇄 없음)', selfOk.length === 0, selfOk.join());
    const gateMiss = R.filter(r => { r.rx.lastIndex = 0; const src = r.from; const m = src.match(r.rx); return m && !r.gate.some(g => src.includes(g)); }).map(r => r.from);
    check('[맞춤법+] 빠른 거르기가 규칙을 놓치지 않음', gateMiss.length === 0, gateMiss.join());
    const yes = [['일이 잘 안되서 돌아섰다.', '일이 잘 안돼서 돌아섰다.'], ['말도 안돼는 소리였다.', '말도 안되는 소리였다.'], ['않되서 울었다.', '안 돼서 울었다.'], ['않됬다.', '안 됐다.'], ['기다릴 수 밖에 없었다.', '기다릴 수밖에 없었다.'],
      ['생각치도 못했다.', '생각지도 못했다.'], ['성공율이 높다.', '성공률이 높다.'], ['뒷통수를 쳤다.', '뒤통수를 쳤다.'], ['윗층으로 올라갔다.', '위층으로 올라갔다.'], ['그는 문을 잠궜다.', '그는 문을 잠갔다.'], ['대가를 치뤘다.', '대가를 치렀다.'],
      ['적을 쫒아갔다.', '적을 쫓아갔다.'], ['무릅을 꿇었다.', '무릎을 꿇었다.'], ['위험을 무릎쓰고', '위험을 무릅쓰고'], ['실체가 들어났다.', '실체가 드러났다.'], ['그 사람이였다.', '그 사람이었다.'], ['구지 갈 필요는 없다.', '굳이 갈 필요는 없다.'], ['그가 말한데로 했다.', '그가 말한 대로 했다.'],
      ['환골탈퇴를 이뤘다.', '환골탈태를 이뤘다.'], ['잔을 건냈다.', '잔을 건넸다.'], ['사람들이 수근거렸다.', '사람들이 수군거렸다.'], ['몇 일이 지났다.', '며칠이 지났다.'], ['몇 일을 굶었다.', '며칠을 굶었다.'], ['나이만 쳐먹었다.', '나이만 처먹었다.'], ['할꺼야.', '할 거야.'], ['왠 노인이 서 있었다.', '웬 노인이 서 있었다.']];
    const bad = yes.filter(([a, b]) => f(a) !== b).map(([a, b]) => a + '→' + f(a));
    check('[맞춤법+] 웹소설에 흔한 유형 26문장', bad.length === 0, bad.join(' | '));
    const keep = ['우뢰매를 봤다.', '꼴깍은 침 삼키는 소리다.', '궁에 어의 없이 병이 돌았다.', '남의 등쳐먹는 놈.', '나라를 망쳐먹었다.', '마음을 고쳐먹었다.', '송희안이 웃었다.', '금새가 비싸다.', '홍수 밖에 없었다.', '돼지고기를 먹었다.', '되도 않는 소리.', '목을 베게 하라.', '사건내용을 적었다.', '가는 데로 따라가자.', '길동이였다.', '김현중이였다.', '몇 일꾼이 왔다.', '몇 일이 겹쳤다.', '댓가지가 흔들렸다.', '일이 들어나 보였다.', '불을꺼야 한다.', '손깍지를 끼었다.', '자율과 규율.', '이수근대표가 왔다.', '무릅쓰고 갔다.', '쌀을 받쳐 넣었다.', '줄려고 산 옷이 줄었다.', '어디에요?'];
    const moved = keep.filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법+] 정상 문장 오탐 0 (28문장)', moved.length === 0, moved.join(' | '));
    check('[맞춤법+] 말투 표기는 대사에서 그대로', f('“할꺼야. 바꼈어. 화이팅!”') === '“할꺼야. 바꼈어. 화이팅!”' && f('모습이 바꼈다.') === '모습이 바뀌었다.');
    check('[맞춤법+] 확인할 표현은 세기만 하고 고치지 않음 · 예외 표기로 뺄 수 있음', f('먹던지 자던지.') === '먹던지 자던지.' && RV('먹던지 자던지.').map(x => x.key).join() === '-던지' && RV('길을 가르키다').length === 1 && RV('길을 가르키다', new Set(['가르키다'])).length === 0 && RV('평범한 문장이다.').length === 0);
    // ★ Phase 46: 실제 소설 3권(1,160만 자)에서 나온 오탐과 누락
    const realKeep = ['도시 알헤메시와 카르카이셴트.', '최소 1 헤메(Jeme) 크기.', '1헤메가 되지 않는 생선.', '그건 작가만이 알겠지.', '시가만이 낼 수 있는 맛.', '제단에 머무릅니다!', '위험을 무릅 쓴 이유.', '필요한 것은 없으시대?', '한참을 웃돈 길이였으니.', '앞으로 벌어질 사건들이다.', '낡은 물건들이다.', '선비로서 부끄럽다.', '첫눈쌀쌀한 날.', '돼고기.'];
    const rk = realKeep.filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법+] 실제 소설에서 나온 오탐 0 (지명·단위·~만이·머무릅니다·길이였다 등 14문장)', rk.length === 0, rk.join(' | '));
    const realYes = [['길을 헤메고 있었다.', '길을 헤매고 있었다.'], ['수근수근거리는 소리.', '수군수군거리는 소리.'], ['사람들이 수근거렸다.', '사람들이 수군거렸다.'], ['허리를 깊숙히 숙였다.', '허리를 깊숙이 숙였다.'], ['그에 걸맞는 대우.', '그에 걸맞은 대우.'], ['어쨋든 가자.', '어쨌든 가자.'], ['전투를 치루고 있다.', '전투를 치르고 있다.'], ['갈갈이 찢어버렸다.', '갈가리 찢어버렸다.'], ['겉잡을 수 없이 커졌다.', '걷잡을 수 없이 커졌다.'], ['한참 모자르다.', '한참 모자라다.'], ['함부로 건들이지 마.', '함부로 건드리지 마.'], ['나를 건들인 놈.', '나를 건드린 놈.'], ['무릅을 꿇었다.', '무릎을 꿇었다.']];
    const ry = realYes.filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법+] 실제 소설에서 놓쳤던 표기 13문장', ry.length === 0, ry.join(' | '));
    // ★ Phase 47: 소설 6권(2,150만 자)에서 놓쳤던 표기 — 같은 글자의 정상 낱말은 그대로
    const p47Keep = ['예산의 일부로 편입했다.', '제 몸의 일부로 그러안았다.', '사업의 일부로 인정한다.', '뿌리채소를 심었다.', '짐을 날라 왔다.', '하인이 날라온 음식.', '물을 날라다 주었다.', '교토까지 날라와서 먹는다.', '빛이 바랬다.', '색이 바래서 버렸다.', '이인임으로서는 골치 아픈 일이다.', '청년들의 모임으로서 무장했다.', '군주의 마음으로서 말한다.', '알븐하임으로서 큰 손실이다.', '도수를 돋구었다.', '의자를 안쪽으로 들이키고 앉았다.', '사람을 놀랬다.', '눈이 부셔 버렸다.', '먹던 밥이다.', '하지 말던 일이다.', '존댓말을 했다.', '빼곡히 적었다.', '왕비로서 품위를 지켰다.', '시가를 피웠다.'];
    const k47 = p47Keep.filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법+] 새 규칙이 건드리지 않아야 할 정상 문장 24개', k47.length === 0, k47.join(' | '));
    const p47Yes = [['내가 보던 말던 웃었다.', '내가 보든 말든 웃었다.'], ['믿던지 말던지 하라.', '믿든지 말든지 하라.'], ['어찌 됐던 간에 가자.', '어찌 됐든 간에 가자.'], ['기둥이 뿌리채 뽑혔다.', '기둥이 뿌리째 뽑혔다.'], ['헛바람을 들이키는 소리.', '헛바람을 들이켜는 소리.'], ['숨을 들이키려 했지만 숨을 들이킬 수가 없다.', '숨을 들이켜려 했지만 숨을 들이켤 수가 없다.'], ['물을 쭉 들이킨 뒤.', '물을 쭉 들이켠 뒤.'], ['모가지가 댕겅 날라갔다.', '모가지가 댕겅 날아갔다.'], ['일부로 저러는 거다.', '일부러 저러는 거다.'], ['편지가 수북히 쌓였다.', '편지가 수북이 쌓였다.'], ['언성을 높히며 말했다.', '언성을 높이며 말했다.'], ['바다에 뒤덮힌 도시.', '바다에 뒤덮인 도시.'], ['끝나기를 바랬다.', '끝나기를 바랐다.'], ['단언컨데 없다.', '단언컨대 없다.'], ['싯가로 쳤다.', '시가로 쳤다.'], ['멋적게 웃었다.', '멋쩍게 웃었다.'], ['고개를 숙임으로서 답했다.', '고개를 숙임으로써 답했다.'], ['분위기를 한층 돋구는 음악.', '분위기를 한층 돋우는 음악.'], ['말을 되뇌이고 있었다.', '말을 되뇌고 있었다.'], ['회계 책임자로써 말한다.', '회계 책임자로서 말한다.']];
    const y47 = p47Yes.filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법+] 소설 6권에서 놓쳤던 표기 20문장', y47.length === 0, y47.join(' | '));
    // ★ Phase 49: 소설 115권(1억 9천만 자)에 남아 있던 표기 — 같은 글자의 정상 문장은 그대로
    const k49 = ['간격을 띄고 앉았다.', '눈에 살기를 띠고 있었다.', '허리에 띠를 둘렀다.', '미소를 띄워 보냈다.', '본인만큼은 알았다.', '제 역할만큼은 했다.', '얼마나 중요한지 얼마나 아는가.', '주간지 31개만 남았다.', '친한지 모르겠다.', '살수 있는 곳.', '갈수록 태산이다.', '알수록 좋다.', '당신은 뉘였소?', '말을 잇었다.', '제작년도를 적었다.', '낚시대회가 열렸다.', '종이장갑을 꼈다.', '그 버스래.', '똑똑이가 왔다.', '기사단이 나섰다.', '컨셉은 좋았다.', '껄껄 웃었다.', '일이 뺐기에 가능했다.'].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법+] 115권 규칙이 건드리지 않아야 할 정상 문장 23개', k49.length === 0, k49.join(' | '));
    const y49 = [['미소를 띄며 말했다.', '미소를 띠며 말했다.'], ['붉은빛을 띈 머리.', '붉은빛을 띤 머리.'], ['눈에 확 띄였다.', '눈에 확 띄었다.'], ['눈에 띠는 것이 있었다.', '눈에 띄는 것이 있었다.'], ['떠난지 오래였다.', '떠난 지 오래였다.'], ['입사한지 이제 두 달.', '입사한 지 이제 두 달.'], ['할만큼 했다.', '할 만큼 했다.'], ['견딜 수 없을만큼 아팠다.', '견딜 수 없을 만큼 아팠다.'], ['상상할수 없는 일.', '상상할 수 없는 일.'], ['알수없는 힘.', '알 수 없는 힘.'], ['숨을 들이키더니 말했다.', '숨을 들이켜더니 말했다.'], ['물을 벌컥벌컥 들이킨다.', '물을 벌컥벌컥 들이켠다.'], ['날개짓을 했다.', '날갯짓을 했다.'], ['낚시대를 던졌다.', '낚싯대를 던졌다.'], ['얼굴이 종이장처럼 하얬다.', '얼굴이 종잇장처럼 하얬다.'], ['남들에 뒤쳐졌다.', '남들에 뒤처졌다.'], ['산산히 부서졌다.', '산산이 부서졌다.'], ['갑작스래 나타났다.', '갑작스레 나타났다.'], ['시간을 떼웠다.', '시간을 때웠다.'], ['몸을 푹 뉘였다.', '몸을 푹 뉘었다.'], ['감정을 내비췄다.', '감정을 내비쳤다.'], ['무릎이 꺽였다.', '무릎이 꺾였다.'], ['새로 만드려고 했다.', '새로 만들려고 했다.'], ['패널티를 받았다.', '페널티를 받았다.'], ['헐리우드의 쇼파.', '할리우드의 소파.']].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법+] 115권에 남아 있던 표기 25문장', y49.length === 0, y49.join(' | '));
    // ★ Phase 50: 문장 단서로 가르는 표기 — 소설 5,679권에서 뽑은 쓰임을 바탕으로 만든 예문
    const y50 = [
      // 일부러/일부로
      ['그는 일부로 문을 닫았다.', '그는 일부러 문을 닫았다.'], ['일부로 천천히 걸었다.', '일부러 천천히 걸었다.'], ['“너 일부로 그랬지?”', '“너 일부러 그랬지?”'], ['관심을 끌려고, 일부로 소리를 냈다.', '관심을 끌려고, 일부러 소리를 냈다.'],
      // 가리키다/가르치다
      ['손가락으로 문을 가르켰다.', '손가락으로 문을 가리켰다.'], ['시곗바늘이 정오를 가르키고 있었다.', '시곗바늘이 정오를 가리키고 있었다.'], ['그가 가르킨 곳에 산이 있었다.', '그가 가리킨 곳에 산이 있었다.'], ['선생님이 수학을 가르켰다.', '선생님이 수학을 가르쳤다.'], ['스승이 검술을 가르켜 주었다.', '스승이 검술을 가르쳐 주었다.'],
      // 낫다/낳다
      ['감기가 다 낳았다.', '감기가 다 나았다.'], ['상처가 낳고 나서 길을 떠났다.', '상처가 낫고 나서 길을 떠났다.'], ['차라리 포기하는 게 낳겠다.', '차라리 포기하는 게 낫겠다.'], ['그 방법이 더 낳습니다.', '그 방법이 더 낫습니다.'], ['그러는 편이 더 낳을 것 같아요.', '그러는 편이 더 나을 것 같아요.'],
      // 맞히다/맞추다 · 벌이다/벌리다
      ['정답을 맞췄다.', '정답을 맞혔다.'], ['과녁을 맞추는 시합.', '과녁을 맞히는 시합.'], ['수수께끼를 못 맞춘 사람.', '수수께끼를 못 맞힌 사람.'], ['일을 크게 벌렸다.', '일을 크게 벌였다.'], ['사업을 벌리는 사람.', '사업을 벌이는 사람.'], ['술판을 벌린 용병들.', '술판을 벌인 용병들.'], ['재빨리 거리를 벌였다.', '재빨리 거리를 벌렸다.'], ['입을 크게 벌인 채 굳었다.', '입을 크게 벌린 채 굳었다.'],
      // 배다/베다 · 메다/매다 · 목메다
      ['식은땀이 베어 나왔다.', '식은땀이 배어 나왔다.'], ['몸에 베인 습관이다.', '몸에 밴 습관이다.'], ['옷에 담배 냄새가 베었다.', '옷에 담배 냄새가 배었다.'], ['배낭을 매고 떠났다.', '배낭을 메고 떠났다.'], ['가방을 맨 아이.', '가방을 멘 아이.'], ['소총을 어깨에 맸다.', '소총을 어깨에 멨다.'], ['내가 총대를 맬게.', '내가 총대를 멜게.'], ['안전벨트를 메고 출발했다.', '안전벨트를 매고 출발했다.'], ['넥타이를 고쳐 멨다.', '넥타이를 고쳐 맸다.'], ['목이 매여 말이 나오지 않았다.', '목이 메어 말이 나오지 않았다.'], ['그는 목이 메인 목소리로 말했다.', '그는 목이 멘 목소리로 말했다.'],
      // 짚다/집다 · 받치다/바치다 · 썩이다/썩히다 · 안치다/앉히다 · 식히다/시키다 · 붙이다/부치다
      ['한숨을 쉬며 이마를 집었다.', '한숨을 쉬며 이마를 짚었다.'], ['중요한 대목을 집고 넘어갔다.', '중요한 대목을 짚고 넘어갔다.'], ['목발을 집고 걸었다.', '목발을 짚고 걸었다.'], ['나라에 목숨을 받쳤다.', '나라에 목숨을 바쳤다.'], ['턱을 바친 채 하품했다.', '턱을 받친 채 하품했다.'], ['부모 속을 썩혔다.', '부모 속을 썩였다.'], ['골머리를 썩히는 일.', '골머리를 썩이는 일.'], ['재능을 썩이고 있다.', '재능을 썩히고 있다.'], ['밥을 앉히고 국을 끓였다.', '밥을 안치고 국을 끓였다.'], ['그를 의자에 앉쳤다.', '그를 의자에 앉혔다.'], ['그늘에서 땀을 시켰다.', '그늘에서 땀을 식혔다.'], ['적을 거세게 밀어부쳤다.', '적을 거세게 밀어붙였다.'], ['고향에 편지를 붙였다.', '고향에 편지를 부쳤다.'], ['괜히 시비를 부치지 마.', '괜히 시비를 붙이지 마.'], ['종이를 벽에 붙혔다.', '종이를 벽에 붙였다.'],
      // 쫓다 · 돼 · 해지다/헤어지다 · 덮다 · 들르다 · 찧다 · 쥐여 주다
      ['도망자를 쫒았다.', '도망자를 쫓았다.'], ['그렇게 하면 안되.', '그렇게 하면 안돼.'], ['“이제 가도 되?”', '“이제 가도 돼?”'], ['헤어진 옷을 기워 입었다.', '해어진 옷을 기워 입었다.'], ['친구와 해어진 뒤였다.', '친구와 헤어진 뒤였다.'], ['이불을 덥고 잤다.', '이불을 덮고 잤다.'], ['편의점에 들려 물을 샀다.', '편의점에 들러 물을 샀다.'], ['잠시 병원에 들렸다가 갔다.', '잠시 병원에 들렀다가 갔다.'], ['마트에 들린 김에 샀다.', '마트에 들른 김에 샀다.'], ['엉덩방아를 찢었다.', '엉덩방아를 찧었다.'], ['손에 동전을 쥐어 주었다.', '손에 동전을 쥐여 주었다.'], ['칼을 쥐어줬다.', '칼을 쥐여줬다.'],
      // 로서 · 맡다 · 반드시 · 졸이다 · 한창/한참 · 체/채
      ['선배로써 조언했다.', '선배로서 조언했다.'], ['나로써는 알 수 없다.', '나로서는 알 수 없다.'], ['낯선 냄새를 맞았다.', '낯선 냄새를 맡았다.'], ['중요한 임무를 맞았다.', '중요한 임무를 맡았다.'], ['둘이 반듯이 함께 가야 한다.', '둘이 반드시 함께 가야 한다.'], ['가슴을 조리며 기다렸다.', '가슴을 졸이며 기다렸다.'], ['회의가 한참 진행 중이었다.', '회의가 한창 진행 중이었다.'], ['한창 동안 바라보았다.', '한참 동안 바라보았다.'], ['그는 못 본 채했다.', '그는 못 본 체했다.'], ['눈을 감은 체 말했다.', '눈을 감은 채 말했다.'],
      // 결제/결재 · 지그시 · 걷히다 · 젓다/젖다 · 빗다/빚다 · 짓다/짖다
      ['신용카드로 결재했다.', '신용카드로 결제했다.'], ['서류를 결제하고 퇴근했다.', '서류를 결재하고 퇴근했다.'], ['그를 지긋이 바라보았다.', '그를 지그시 바라보았다.'], ['안개가 거치자 산이 보였다.', '안개가 걷히자 산이 보였다.'], ['고개를 절레절레 젖었다.', '고개를 절레절레 저었다.'], ['땀에 젓은 옷.', '땀에 젖은 옷.'], ['머리를 빚고 나갔다.', '머리를 빗고 나갔다.'], ['물의를 빗은 사람.', '물의를 빚은 사람.'], ['미소를 짖었다.', '미소를 지었다.'], ['개가 짓는 소리.', '개가 짖는 소리.'],
      // 든/던 · 않/안 · 너머 · 새우다 · 피우다
      ['뭐라고 하던 간에 간다.', '뭐라고 하든 간에 간다.'], ['누가 오던 상관없다.', '누가 오든 상관없다.'], ['언제던지 불러라.', '언제든지 불러라.'], ['어찌나 놀랐든지 말도 못 했다.', '어찌나 놀랐던지 말도 못 했다.'], ['하지 안았다.', '하지 않았다.'], ['그럴 수 업다.', '그럴 수 없다.'], ['창문 넘어로 보였다.', '창문 너머로 보였다.'], ['밤을 세워 일했다.', '밤을 새워 일했다.'], ['그는 담배를 피며 웃었다.', '그는 담배를 피우며 웃었다.'], ['그는 바람을 폈다.', '그는 바람을 피웠다.'],
      // 통째 · 빌리다 · 꽃봉오리 · 홑몸 · 유례 · 애먼 · 염두 · 곤욕 · 안절부절못하다
      ['통채로 삼켰다.', '통째로 삼켰다.'], ['이 자리를 빌어 감사드린다.', '이 자리를 빌려 감사드린다.'], ['꽃봉우리가 맺혔다.', '꽃봉오리가 맺혔다.'], ['임신해서 홀몸도 아닌데 쉬어라.', '임신해서 홑몸도 아닌데 쉬어라.'], ['유래를 찾아볼 수 없는 일.', '유례를 찾아볼 수 없는 일.'], ['역사상 유래없는 호황.', '역사상 유례없는 호황.'], ['엄한 사람 잡지 마라.', '애먼 사람 잡지 마라.'], ['최악을 염두하고 움직였다.', '최악을 염두에 두고 움직였다.'], ['최악을 염두해 두었다.', '최악을 염두에 두었다.'], ['큰 곤혹을 치렀다.', '큰 곤욕을 치렀다.'], ['그는 안절부절했다.', '그는 안절부절못했다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 문맥] 문장 단서가 확실하면 고침', y50.length === 0, y50.join(' | '));
    const k50 = ['전체의 일부로 편입되었다.', '금일부로 해임한다.', '내 신체 일부로 여겼다.', '그중 일부로 가게를 열었다.', '그것을 일부로 삼았다.', '도시가 제국의 일부로 남았다.', '아군 일부로 하여금 막게 했다.', '화면 일부로 비쳤다.',
      '신 가르키소스가 나타났다.', '아이를 가르켰다.', '아이를 낳았다.', '동생을 하나 더 낳을 거야.', '상처가 낳은 비극이다.', '왜 나를 이렇게 낳았어.', '네모낳게 만들었다.', '정답을 맞춰 보았다.', '시간을 맞췄다.', '과녁에 화살을 맞추기 어렵다.', '입을 벌렸다.', '돈을 벌려고 일한다.', '과일을 벌려 놓았다.', '짓거리를 벌였다.', '손을 잡고 벌인 일.', '잔치를 벌였다.',
      '적의 목을 베었다.', '몸에 베인 상처가 있다.', '피부가 베이며 피가 흘렀다.', '홈베이스를 밟았다.', '가방을 맨 앞에 두었다.', '가방을 매일 든다.', '배낭끈을 고쳐 맸다.', '운동화 끈을 맸다.', '벨트를 어깨에 멘 사내.', '밧줄에 목이 매여 죽었다.', '빚에 목이 매인 사람.', '주머니에 손을 집어넣었다.', '지팡이를 집어 들었다.', '바닥에 집어 던졌다.', '두 팔로 몸을 받쳤다.', '금과 은 등을 바쳤다.', '한 몸 바쳐 싸웠다.', '거름을 썩혔다.', '아이를 무릎에 앉혔다.', '커피를 시켰다.', '엔진 예열을 시켰다.', '벽에 편지를 붙였다.',
      '사실은 맞되 다르다.', '여왕이 이르되.', '하지만 안 되…….', '연인과 헤어진 날.', '날씨가 덥고 습했다.', '마을에 종소리가 들려왔다.', '집에 들려 보냈다.', '귀신에 들린 사람.', '병원에 들리는 소문.', '머리를 찢는 통증.', '손을 쥐어 주먹을 만들었다.', '그로써 끝났다.', '말로써 갚는다.', '생일을 맞았다.', '방향을 맞은편으로 틀었다.', '침대에 반듯이 누웠다.', '간장에 조리면 맛있다.', '한참 때리다가 지쳤다.', '한참 나이가 많다.', '한창 뒤에서 싸우고 있다.', '한창 뒤풀이 중이다.', '입을 벌린 채 하늘을 보았다.', '장비를 갖춘 채하진이 왔다.', '선체 아래로 내려갔다.', '죽은 체했다.',
      '결재 서류를 올렸다.', '카드로 결제했다.', '나이가 지긋이 들었다.', '먼지가 거칠게 일었다.', '안개 속에 거친 숨소리가 들렸다.', '고개를 젖혔다.', '머리가 젖었다.', '술을 빚었다.', '녀석이 무슨 짓을 했다.', '번개가 짓누르듯 쳤다.', '개 짓거리 하지 마라.', '예전에 살던 곳이다.', '얼마나 힘든지 모른다.', '세 가지 안을 냈다.', '케이지 안은 조용했다.', '아이를 업고 달렸다.', '산 넘어 산이다.', '날을 세웠다.', '밤에 계획을 세웠다.', '비바람을 피하지 못했다.', '꽃이 피고 졌다.', '담배 필요해?', '유통채널을 넓혔다.', '빌어먹을 놈.', '손을 빌어댔다.', '홀몸으로 적진에 갔다.', '이제 홀몸이 아니라 가족이 있다.', '이름의 유래를 찾을 수 없다.', '근엄한 사람이다.', '제자에게 엄한 사람이었다.', '염두에 두었다.', '안절부절못했다.', '사장 자리를 바랐다.',
      // 실제 소설에서 나온 오탐
      '그의 연약한 몸을 받쳐 주었다.', '자극적인 제목이 메인 뉴스에 떴다.', '빛이 뭉쳐 용의 머리를 빚어냈다.', '그럴 거면 차라리 낳지 말지 그랬냐.', '발전소를 몇 개 짓는다고 한다.', '제한창을 만났다.', '안절부절 하지 못했다.',
      '그의 손을 한 번 꼭 쥐어 주었다.', '어깨를 으스러지도록 한 번 꽉 쥐어 주었다.', '멱살을 움켜쥐어 주었다.', '볼을 꼬집고 넘어갔다.', '눈을 까뒤집고 넘어갔다.', '다친 동생을 재빨리 업었다.', '이 몸에 어울리는 업이로다.', '몸을 밀착한 채 하는 말.', '중전이 공주를 더 낳겠지만.', '앞으로 몇 명은 더 낳을 텐데.', '그 모순은 누가 낳은 것이더냐.', '더 낳지 못하리란 법도 없다.', '세계를 구성하는 일부로 여겨졌다.', '스스로를 구성하는 일부로 그를 꼽았다.', '세계의 큰 틀에서 일부로써 기능한다.', '고함을 쳐도 마을에 들리지 않을 거리.', '깔개와 해어진 이불뿐이었다.', '인생을 받치고 있는 두 기둥.',
      '더 낳을 거예요?', '둘 정도는 더 낳을 거래.', '아직 더 낳겠지.', '김철수가 업는 사람.',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 문맥] 단서가 없거나 반대쪽이면 그대로', k50.length === 0, k50.join(' | '));
    check('[맞춤법 문맥] 다른 문장의 단서는 보지 않음', f('시계를 보았다. 아이를 가르켰다.') === '시계를 보았다. 아이를 가르켰다.', f('시계를 보았다. 아이를 가르켰다.'));
    check('[맞춤법 문맥] 말투로 흔한 것은 대사에서 그대로', f('“담배 피는 중이야.”') === '“담배 피는 중이야.”' && f('“엄한 놈 잡지 마.”') === '“엄한 놈 잡지 마.”');
    // ★ Phase 51: 소설 2,953권(64억 자)의 어절을 전부 세어 찾은 표기 — 사전에 없으면서 흔한 말과 자모 하나만 다른 것
    const y51 = [
      ['꺾이되 굽이지 않는 자였다.', '꺾이되 굽히지 않는 자였다.'], ['뜻을 굽이지 못했다.', '뜻을 굽히지 못했다.'],
      ['몸을 웅크리는 모양이였다.', '몸을 웅크리는 모양이었다.'], ['오랜만이예요.', '오랜만이에요.'], ['그럴 법이였다.', '그럴 법이었다.'], ['다행이여서 웃었다.', '다행이어서 웃었다.'],
      ['무엇을 할려면 지금이다.', '무엇을 하려면 지금이다.'], ['밥을 먹을려고 했다.', '밥을 먹으려고 했다.'], ['그럴려면 일찍 가라.', '그러려면 일찍 가라.'], ['문이 될려나.', '문이 되려나.'], ['적을 죽일려고 했다.', '적을 죽이려고 했다.'],
      ['고개를 깊히 숙였다.', '고개를 깊이 숙였다.'], ['꿋꿋히 버텼다.', '꿋꿋이 버텼다.'], ['빳빳히 세웠다.', '빳빳이 세웠다.'], ['끈을 단단이 묶었다.', '끈을 단단히 묶었다.'], ['비스듬이 기댔다.', '비스듬히 기댔다.'], ['다행이 그는 살았다.', '다행히 그는 살았다.'], ['황급이 뛰었다.', '황급히 뛰었다.'], ['그를 유심이 살폈다.', '그를 유심히 살폈다.'], ['달이 유난이 밝았다.', '달이 유난히 밝았다.'], ['한 자리수로 줄었다.', '한 자릿수로 줄었다.'], ['정말 좋은 왕이였다.', '정말 좋은 왕이었다.'],
      ['멧돼지 대신 맷돼지가 나왔다.', '멧돼지 대신 멧돼지가 나왔다.'], ['페하께서 오셨다.', '폐하께서 오셨다.'], ['포트에 표효했다.', '포트에 포효했다.'], ['해꼬지를 했다.', '해코지를 했다.'], ['휼륭한 솜씨다.', '훌륭한 솜씨다.'], ['오래동안 기다렸다.', '오랫동안 기다렸다.'], ['바지를 내제된 힘으로.', '바지를 내재된 힘으로.'], ['은혜를 배풀었다.', '은혜를 베풀었다.'], ['사기를 복돋았다.', '사기를 북돋았다.'], ['꺠달았다.', '깨달았다.'], ['뺴앗겼다.', '빼앗겼다.'], ['책을 흝어보았다.', '책을 훑어보았다.'], ['눈에 짓궃은 빛.', '눈에 짓궂은 빛.'],
      ['칼이 꽃혔다.', '칼이 꽂혔다.'], ['화살이 꽃힌 자리.', '화살이 꽂힌 자리.'], ['열쇠를 꽃아 넣었다.', '열쇠를 꽂아 넣었다.'], ['일에 쇄기를 박았다.', '일에 쐐기를 박았다.'], ['허공에 지도를 띠웠다.', '허공에 지도를 띄웠다.'], ['입가에 미소를 띠우며 말했다.', '입가에 미소를 띠며 말했다.'], ['얼굴에 홍조를 띠운 소녀.', '얼굴에 홍조를 띤 소녀.'], ['옅은 미소를 띠웠다.', '옅은 미소를 띠었다.'], ['볼을 부비며 웃었다.', '볼을 비비며 웃었다.'], ['뭉게진 얼굴.', '뭉개진 얼굴.'], ['베게를 베고 누웠다.', '베개를 베고 누웠다.'], ['줄에 메달린 사람.', '줄에 매달린 사람.'],
      ['그 애기하지 마라.', '그 얘기하지 마라.'], ['그를 대려왔다.', '그를 데려왔다.'], ['빈자리를 매우고 앉았다.', '빈자리를 메우고 앉았다.'], ['바닥에 눌러붙었다.', '바닥에 눌어붙었다.'], ['동전을 줏어 들었다.', '동전을 주워 들었다.'], ['우뢰와 같은 박수.', '우레와 같은 박수.'], ['계획이 파토가 났다.', '계획이 파투가 났다.'], ['말이 안돼지.', '말이 안되지.'], ['가버려도 되버렸다.', '가버려도 돼버렸다.'],
      ['주먹이 날라왔다.', '주먹이 날아왔다.'], ['만난지 3년이 됐다.', '만난 지 3년이 됐다.'], ['인간으로써의 의무.', '인간으로서의 의무.'], ['제안을 순순히 받아들었다.', '제안을 순순히 받아들였다.'],
      ['고개짓을 했다.', '고갯짓을 했다.'], ['낚시줄을 던졌다.', '낚싯줄을 던졌다.'], ['화제거리였다.', '화젯거리였다.'], ['시계바늘이 돌았다.', '시곗바늘이 돌았다.'], ['노란 노랑색 옷.', '노란 노란색 옷.'],
      ['엘레베이터를 탔다.', '엘리베이터를 탔다.'], ['자켓을 벗었다.', '재킷을 벗었다.'], ['케익을 먹었다.', '케이크를 먹었다.'], ['케잌이 맛있다.', '케이크가 맛있다.'], ['구렛나루를 길렀다.', '구레나룻을 길렀다.'], ['트랜드를 읽었다.', '트렌드를 읽었다.'], ['타올로 닦았다.', '타월로 닦았다.'],
      ['그건 거짓말인지 알어 봤다.', '그건 거짓말인지 알아 봤다.'], ['머리를 짤랐다.', '머리를 잘랐다.'],
      ['구름이 흝어졌다.', '구름이 흩어졌다.'], ['흝탕물이 튀었다.', '흙탕물이 튀었다.'], ['부비적부비적 뺨을 댔다.', '비비적비비적 뺨을 댔다.'], ['그에게 기회가 주워졌다.', '그에게 기회가 주어졌다.'], ['일곱 난장이들.', '일곱 난쟁이들.'], ['촬영 스테프들이 모였다.', '촬영 스태프들이 모였다.'], ['샤워타올을 둘렀다.', '샤워타월을 둘렀다.'], ['입을 행구고 나왔다.', '입을 헹구고 나왔다.'], ['얼마 전이였다.', '얼마 전이었다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 전수] 소설 2,953권에서 찾은 표기', y51.length === 0, y51.join(' | '));
    const k51 = ['굽이진 산길을 걸었다.', '굽이굽이 흐르는 강.', '길이 굽이지지 않았다.', '말발굽이 지축을 울렸다.', '길동이였다.', '고양이였다.', '어린이였다.', '태식이예요.', '나무가 불에 잘려 나갔다.', '그를 살려고 했다.', '문을 열려고 했다.', '돈을 벌려고 한다.', '노을려는 이름이다.',
      '정말 다행이 아닐 수 없다.', '간신이 왕을 속였다.', '메달리스트가 왔다.', '뭉게구름이 떴다.', '목을 베게 하라.', '몸에 배게 두어라.', '염색체가 다르다.', '재패니즈 위스키.', '분쇄기를 돌렸다.', '꽃은 피었다.', '꽃이 피었다.', '미소를 띠고 있었다.', '부비부비 춤을 췄다.', '애기한테 우유를 주었다.', '손을 대려다 말았다.', '맛이 매우 좋다.', '타올랐다.', '불길이 타올라 번졌다.', '임마누엘 칸트.', '우뢰성을 지켰다.', '파토스를 느꼈다.', '멧돼지가 안 왔다.', '하인이 음식을 날라왔다.', '중요한지 모르겠다.', '도구로써의 가치.', '잔을 받아 들었다.', '편지를 받아들었다.', '머리수건을 썼다.', '호수가 넓다.', '염두에 두었다.', '되먹임 현상.', '전리품을 나르다.', '꺽쇠 표시.', '짜르의 군대.', '“알어, 안다고.”', '“임마, 이리 와.”', '재미있는 얘기를 했다.', '인재들이 모였다.', '주워 담았다.', '군중이 열광할 만했다.', '이곳을 관광할 때.', '포트랜드에 갔다.', '현타올 때가 있다.', '몬타올이 웃었다.', '불타올 듯했다.', '뻔하잖은가.', '당연하잖은가?', '난장이 벌어졌다.', '그야말로 난장이었다.', '서큐버스 엠프리스가 웃었다.', '도배풀을 발랐다.', '검은 재들이 흩날렸다.', '불타는 존재들이 왔다.', '나는 그렇게속삭였다.', '컴플렉스트로 음악.', '도르레스가 웃었다.', '온리팬스민 계정.', '올해의 팬스초이스.', '셀러드린은 활을 들었다.', '샌달우드 향이 났다.', '어떻게 참어른이 되나.', '참어촌 마을.', '업드래프트가 불었다.', '김치국수를 먹었다.', '만두국수를 먹었다.', '하루밤낮을 달렸다.', '거리에서 주워진 아이.', '스승에게 주워졌다.', '감질맛 나게 굴지 마라.', '스테프니에 갔다.', '스테프너가 웃었다.', '헤이 스테프, 잘했다.', '왕자를 페하고 새로 세웠다.', '야간 행군을 했다.', '긴 행군 끝에 도착했다.', '당연이 웃었다.', '천천이 고개를 끄덕였다.', '단단이 웃으며 말했다.', '1차분이 도착했다.', '색소 침착이 생겼다.', '한영대주 공손이 말했다.', '결과를 받아들었다.', '순순히 식기를 받아들었다.', '사과를 받아들었다.', '완안씨는 대려와 싸웠다.', '군항은 상항의 기능도 했다.', '놀라운 경이였다.', '용돈 벌이였다.', '공간 전이였다.', '바둑이였다.', '아픈지 하루 종일 누워 있다.', '아닌지 구분이 안 됐다.', '어쩐지 오래 걸렸다.', '얼마든지 오래 있어라.', '누군지 며칠 고민했다.', '왜 그런지 오래 생각했다.', '이 일을 하는 건지 이 주변을 살폈다.', '오렌지 3개월.', '식민지 10년.', '얼마나 중요한지 한 시간 떠들었다.', '단지 3년 만의 일이다.', '파토가 나서며 말했다.', '풀을 베게 두었다.', '불꽃아 버텨라.', '애기한텐 이르다.', '아기 불꽃아버지.', '적당이 성을 포위했다.', '선불 유심이 꽂혀 있었다.', '스트리머 덤덤이 웃었다.', '우리는 부지런이 언제 보냐.', '그 녀석들의 유난이 끝도 없다.', '정말 유난이 맞다.', '승리의 확실이 섰다.', '이게 다행이 맞나?', '그게 다행이 아닙니다.', '바로, 왕이였다.', '온니 팬스를 봤다.', '엠프로틴이 웃었다.', '에릭 엠프로스가 왔다.', '타석에는 메이트랜드가 섰다.', '셀러드라가 웃었다.', '차를 타올 사람.', '상을 타올 거다.', '드디어 시작하는 자리수다.', '머리수도승이 왔다.', '일자리수가 늘었다.', '함께라서 가능한 자리수다.', '강현지 3년째 팬이다.', '대단한지 오래 봐야 안다.',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 전수] 같은 글자의 정상 문장은 그대로', k51.length === 0, k51.join(' | '));
    // ★ Phase 52: 목적어 명사로 갈리는 짝 — 같은 동사라도 무엇을 하느냐로 표기가 정해짐
    const y52 = [
      ['모습을 들어낼 때가 됐다.', '모습을 드러낼 때가 됐다.'], ['본색을 들어냈다.', '본색을 드러냈다.'], ['이빨을 훤히 들어내며 웃었다.', '이빨을 훤히 드러내며 웃었다.'], ['이를 들어내며 으르렁거렸다.', '이를 드러내며 으르렁거렸다.'], ['정체가 들어날 것이다.', '정체가 드러날 것이다.'], ['마차에서 짐을 드러냈다.', '마차에서 짐을 들어냈다.'],
      ['꼬리를 빚다.', '꼬리를 빗다.'], ['꼬리를 빚어 주었다.', '꼬리를 빗어 주었다.'], ['머리를 빚다 말았다.', '머리를 빗다 말았다.'], ['고양이 털을 빚고 있었다.', '고양이 털을 빗고 있었다.'], ['갈기를 빚겨 주었다.', '갈기를 빗겨 주었다.'], ['반죽을 빗었다.', '반죽을 빚었다.'], ['참사를 빗은 원인.', '참사를 빚은 원인.'],
      ['약을 다리는 냄새.', '약을 달이는 냄새.'], ['셔츠를 달여 입었다.', '셔츠를 다려 입었다.'], ['고등어를 졸였다.', '고등어를 조렸다.'], ['배추를 저렸다.', '배추를 절였다.'], ['라면을 끌였다.', '라면을 끓였다.'],
      ['임무를 띄고 왔다.', '임무를 띠고 왔다.'], ['분노를 삭히며 앉았다.', '분노를 삭이며 앉았다.'], ['화를 돋구었다.', '화를 돋우었다.'], ['눈을 잠시 부쳤다.', '눈을 잠시 붙였다.'], ['파전을 붙였다.', '파전을 부쳤다.'], ['부채를 붙이며 앉았다.', '부채를 부치며 앉았다.'],
      ['허리를 피고 앉았다.', '허리를 펴고 앉았다.'], ['가슴을 쫙 피며 말했다.', '가슴을 쫙 펴며 말했다.'], ['담배를 펴고 있었다.', '담배를 피우고 있었다.'],
      ['아이를 등에 엎고 뛰었다.', '아이를 등에 업고 뛰었다.'], ['아기를 엎고 달렸다.', '아기를 업고 달렸다.'], ['밥상을 업었다.', '밥상을 엎었다.'],
      ['빚을 갑았다.', '빚을 갚았다.'], ['무릎을 꿀었다.', '무릎을 꿇었다.'], ['수명을 늘이는 약.', '수명을 늘리는 약.'], ['꿈을 쫓아 떠났다.', '꿈을 좇아 떠났다.'], ['범인을 좇아 달렸다.', '범인을 쫓아 달렸다.'], ['스테이크를 쓸었다.', '스테이크를 썰었다.'], ['마당을 썰었다.', '마당을 쓸었다.'], ['사과를 배어 물었다.', '사과를 베어 물었다.'], ['목을 배었다.', '목을 베었다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 목적어] 명사를 보고 고치는 짝', y52.length === 0, y52.join(' | '));
    const k52 = ['짐을 들어냈다.', '장기를 들어내는 수술.', '이를 들어내고 새로 깔았다.', '통 안의 얼음을 들어냈다.', '바닥을 드러냈다.', '본색을 드러냈다.', '고개를 들어 나를 봤다.', '가방을 들어 내게 건넸다.', '얼굴을 들어 내 쪽을 봤다.',
      '흙으로 여우 꼬리를 빚었다.', '진흙으로 머리를 빚고 몸통을 붙였다.', '용의 꼬리를 빚어냈다.', '만두를 빚었다.', '술을 빚다.', '머리를 빗었다.', '비가 빗겨 내렸다.', '꼬리를 물고 빚이 늘었다.',
      '약을 다리에 발랐다.', '셔츠를 다리는 아내.', '옷을 달라고 했다.', '배추를 저리 치워라.', '마음을 졸였다.', '물을 끌어왔다.', '말을 끌고 갔다.',
      '배를 띄고 나갔다.', '홍어를 삭혔다.', '안경 도수를 돋구다.', '눈을 붙였다.', '종이를 전봇대에 붙였다.', '부채를 펼쳤다.',
      '손가락을 피로 물들였다.', '담배를 피우고 있었다.', '꽃이 피고 졌다.', '다리를 피가 적셨다.', '눈을 부친 쪽으로 돌렸다.', '눈을 부친에게 돌렸다.', '아픈 목을 배려해 낮은 베개를 골랐다.', '돈을 갑으로 받았다.', '주먹을 피했다.', '아이가 등에 엎어졌다.', '기회를 쓸고 갔다.', '천하의 사슴을 좇는 군웅들.', '꿈을 쫓아다녔다.',
      '아이를 엎어 놓고 때렸다.', '등에 업고 뛰었다.', '물을 엎질렀다.', '아이를 업었다.', '꿈을 쫓아냈다.', '범인을 쫓았다.', '이 이상을 쫓아가지 못했다.', '고기를 쓸어 담았다.', '머리를 쓸어 넘겼다.', '땀이 배어 나왔다.', '아이를 배었다.', '고무줄을 늘였다.', '엿가락을 늘이듯 했다.', '계약서의 갑을 관계.', '꿀을 먹었다.', '무릎을 굽혔다.',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 목적어] 다른 뜻이거나 단서가 없으면 그대로', k52.length === 0, k52.join(' | '));
    // ★ Phase 53: 표준국어대사전·한국어기초사전 용례 914,321개와 표제어에 규칙을 돌려 찾은 예외 — 사전에 바른 말로 실린 것
    const k53 = ['화투짝이 뒤쳐지다.', '현수막이 바람에 뒤쳐졌다.', '상투를 쫒다.', '나무 밑둥치를 베었다.', '꼴지게를 내려놓았다.', '시장 금새를 알아보았다.', '유래를 찾기 힘들다.', '헐수할수없이 돌아섰다.', '간간히 조린 생선.', '음식은 간간히 조리해야 맛이 난다.', '논바닥을 번번히 골랐다.', '막배를 놓치고 해매 안 포구에서 묵었다.',
      '산듯한 바람이 불었다.', '슬픔이 가슴을 억죄었다.', '자금력이 열약한 회사.', '유채꽃과 바다가 아우러져 장관이다.', '봉우리가 올올히 솟아 있다.', '의안이 채결되었다.', '수정안을 채결했다.', '떼울음이 터졌다.', '딴생각을 하다 기둥에 닥달린 것이다.', '짤라뱅이 빗자루.', '잔뜩 올라붙었던 간에서 피가 났다.', '존안 성책을 올려 보내노라 하였다.', '남은 일부로 머리끈을 만들었다.',
      '뱃지게를 지고 내렸다.', '외부억제와 내부억제.', '검사에게 재정신청을 했다.', '용액은 페하 7이었다.', '페하시험지를 담갔다.', '시조 싯가락을 읊었다.', '애기하늘지기라는 풀.', '눈으로 범인을 좇았다.', '아이들이 피곤한지 하루해가 다 가도록 잤다.',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 사전] 표준국어대사전에 바른 말로 실린 것은 그대로', k53.length === 0, k53.join(' | '));
    const y53 = [['친구보다 뒤쳐졌다.', '친구보다 뒤처졌다.'], ['개에게 쫒겼다.', '개에게 쫓겼다.'], ['나무 밑둥을 찼다.', '나무 밑동을 찼다.'], ['간간히 소식을 들었다.', '간간이 소식을 들었다.'], ['번번히 실패했다.', '번번이 실패했다.'], ['길을 해매 다녔다.', '길을 헤매 다녔다.'], ['계약을 채결했다.', '계약을 체결했다.'], ['일부로 그랬다.', '일부러 그랬다.'], ['내노라하는 고수.', '내로라하는 고수.'], ['유래없는 가뭄.', '유례없는 가뭄.'], ['아버지의 뜻을 쫓아 가업을 이었다.', '아버지의 뜻을 좇아 가업을 이었다.'], ['눈으로 그를 쫓았다.', '눈으로 그를 좇았다.'], ['관례를 쫓아 처리했다.', '관례를 좇아 처리했다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 사전] 예외를 둔 뒤에도 틀린 표기는 고침', y53.length === 0, y53.join(' | '));
    // ★ Phase 54: 소설 2,977권 전체 적용에서 나온 오탐 · 사전의 틀린 표기 가운데 소설에 실제로 나오는 것
    const k54 = ['튤립이 꽃받침대를 여실히 드러냈다.', '표지가 들썩거리면서 스스로 책장을 드러내려 했다.', '다시 고개를 들어날 보고는 웃었다.', '건물의 문을 열고 들어나면 사람이 있다.', '자연스레 세입도 들어날 것이며.', '업무만 잔뜩 들어나기 때문이다.', '뜨끈한 국물이 들어나기 속이 풀렸다.', '손이 하나 더 들어나더니 완급을 조절했다.',
      '강변을 따라 길게 병력을 늘여 세웠다.', '기다랗게 병력을 늘여 둔 방진.', '스스로 날카로운 꼬리를 빚어 살갗을 파고든다.', '나쁜 꿈을 쫓는 주문을 외웠다.', '숨겨둔 돈을 쫓는 사람.', '검찰은 1년 동안 돈을 쫓았다.', '다시 날아가는 돈을 쫓았다.', '입가에 진한 미소를 배어 물었다.', '빙글거리는 웃음을 배어 물었다.',
      '핏발 선 눈으로 그를 쫓아왔다.', '번뜩이는 눈으로 쫓아오던 그치들.', '충혈된 눈으로 핏자국을 쫓아 달려갈 뿐이었다.', '맨날 눈으로 너 쫓아다니길래.', '눈으로 보고 쫓아가면 늦는다.', '눈들이 사냥감을 좇았다.', '눈은 이미 거대한 사냥감을 좇고 있었다.',
      '심볼리 루돌프가 달렸다.', '꼬깔콘을 먹었다.', '폐염전을 지났다.', '살이 찌게 된다.', '패인을 분석했다.', '패이는 고개를 끄덕였다.', '담배를 문듯 보였다.', '“깡소주나 마시자.”', '노를 저으기 시작했다.', '우루루카가 웃었다.', '십월의 두 손이 움직였다.', '육월방주가 나섰다.', '명검 귀절을 뽑았다.', '공장에서 나오는 폐염을 사용했다.', '장농도전공사를 세웠다.', '레인알콜님이 후원했다.', '알콜맨이 왔다.', '복실복실드레이모가 말했다.', '나 오똑케.', '덩쿨린은 웃었다.', '심볼릭 링크를 걸었다.',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 전체 적용] 2,977권에서 나온 오탐은 그대로', k54.length === 0, k54.join(' | '));
    const y54 = [['침대를 들어 옮기려고 침대를 드러냈다.', '침대를 들어 옮기려고 침대를 들어냈다.'], ['정체가 들어날 만큼.', '정체가 드러날 만큼.'], ['병력을 늘여 밀어붙였다.', '병력을 늘려 밀어붙였다.'], ['햄버거를 한 입 배어 물었다.', '햄버거를 한 입 베어 물었다.'], ['눈으로 쫓아갈 수 없는 속도.', '눈으로 좇아갈 수 없는 속도.'], ['맹수처럼 사냥감을 좇았다.', '맹수처럼 사냥감을 쫓았다.'], ['그는 돈을 쫓는 사람이다.', '그는 돈을 좇는 사람이다.'],
      ['땀이 송글송글 맺혔다.', '땀이 송골송골 맺혔다.'], ['혀를 낼름거렸다.', '혀를 날름거렸다.'], ['사람들이 우루루 몰려갔다.', '사람들이 우르르 몰려갔다.'], ['눈물이 주루룩 흘렀다.', '눈물이 주르륵 흘렀다.'], ['이불이 부시럭거렸다.', '이불이 부스럭거렸다.'], ['둘이 소근거렸다.', '둘이 소곤거렸다.'], ['콧날이 오똑한 여인.', '콧날이 오뚝한 여인.'], ['복실복실한 꼬리.', '복슬복슬한 꼬리.'],
      ['덩쿨이 벽을 덮었다.', '덩굴이 벽을 덮었다.'], ['손벽을 쳤다.', '손뼉을 쳤다.'], ['너댓 명이 왔다.', '네댓 명이 왔다.'], ['“우리 딸래미가 왔네.”', '“우리 딸내미가 왔네.”'], ['깡소주를 마셨다.', '강소주를 마셨다.'], ['움푹 패인 땅.', '움푹 파인 땅.'], ['깊게 패여 있었다.', '깊게 파여 있었다.'], ['괴물이라 불리우는 사내.', '괴물이라 불리는 사내.'], ['영웅이라 불리웠다.', '영웅이라 불렸다.'], ['길을 헤매이던 그.', '길을 헤매던 그.'], ['말을 되뇌이며 걸었다.', '말을 되뇌며 걸었다.'], ['두루뭉실하게 답했다.', '두루뭉술하게 답했다.'], ['문을 열어제꼈다.', '문을 열어젖혔다.'], ['코끝을 간지르는 향기.', '코끝을 간질이는 향기.'],
      ['나레이션이 흘렀다.', '내레이션이 흘렀다.'], ['알콜 냄새가 났다.', '알코올 냄새가 났다.'], ['먼지털이개를 들었다.', '먼지떨이를 들었다.'], ['무알콜 맥주였다.', '무알코올 맥주였다.'], ['혈중알콜농도를 쟀다.', '혈중알코올농도를 쟀다.'], ['가시덩쿨이 자랐다.', '가시덩굴이 자랐다.'], ['가문의 심볼이 보였다.', '가문의 심벌이 보였다.'], ['레포트를 냈다.', '리포트를 냈다.'], ['미이라가 누워 있었다.', '미라가 누워 있었다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 전체 적용] 예외를 둔 뒤에도 고침 · 새 낱말', y54.length === 0, y54.join(' | '));
    // ★ Phase 68: EPUB 2,974권(67.6억 자)에 규칙을 적용하고도 남아 있던 표기
    const y68 = [
      ['장학금을 받으로 가야 할 시간이다.', '장학금을 받으러 가야 할 시간이다.'], ['표창을 받으로 왔다.', '표창을 받으러 왔다.'], ['삥을 뜯으로 온다고?', '삥을 뜯으러 온다고?'], ['얻으로 가볼까.', '얻으러 가볼까.'], ['고기 잡으로 갑시다.', '고기 잡으러 갑시다.'], ['왕관을 되찾으로 왔습니다.', '왕관을 되찾으러 왔습니다.'], ['밥 먹으로 가자.', '밥 먹으러 가자.'], ['그를 만나로 가는 길.', '그를 만나러 가는 길.'], ['나를 데리로 왔다.', '나를 데리러 왔다.'], ['친구 집에 놀로 갔다.', '친구 집에 놀러 갔다.'],
      ['눈을 꿈뻑였다.', '눈을 끔뻑였다.'], ['베시시 웃었다.', '배시시 웃었다.'], ['물건을 건낸 뒤.', '물건을 건넨 뒤.'], ['철썩같이 믿었다.', '철석같이 믿었다.'], ['흐믓한 얼굴.', '흐뭇한 얼굴.'], ['땅에 발을 딛을 때.', '땅에 발을 디딜 때.'], ['발을 내딛은 순간.', '발을 내디딘 순간.'], ['글씨가 씌여 있다.', '글씨가 씌어 있다.'], ['누명을 뒤집어씌였다.', '누명을 뒤집어씌웠다.'], ['가지를 꺽어 들었다.', '가지를 꺾어 들었다.'],
      ['베게에 얼굴을 묻었다.', '베개에 얼굴을 묻었다.'], ['무릎배게를 했다.', '무릎베개를 했다.'], ['김치 찌게를 끓였다.', '김치 찌개를 끓였다.'], ['한낯 인간 따위가.', '한낱 인간 따위가.'], ['한낯의 더위.', '한낮의 더위.'], ['극으로 치닿고 있다.', '극으로 치닫고 있다.'], ['정답을 알아맞출 수 있다.', '정답을 알아맞힐 수 있다.'], ['막내동생이 왔다.', '막냇동생이 왔다.'], ['옷이 축축히 젖었다.', '옷이 축축이 젖었다.'], ['친절이 설명했다.', '친절히 설명했다.'],
      ['그럴 수 밖에.', '그럴 수밖에.'], ['기다리는 수 밖에는 없다.', '기다리는 수밖에는 없다.'], ['인정할 수박에 없었다.', '인정할 수밖에 없었다.'],
      ['콧방귀를 꼈다.', '콧방귀를 뀌었다.'], ['콧방귀를 끼며 말했다.', '콧방귀를 뀌며 말했다.'], ['그를 지긋이 보다가 웃었다.', '그를 지그시 보다가 웃었다.'], ['팔짱을 낀 체 서 있었다.', '팔짱을 낀 채 서 있었다.'], ['회의가 한참 진행되고 있었다.', '회의가 한창 진행되고 있었다.'], ['고개를 처들었다.', '고개를 쳐들었다.'], ['적이 처들어왔다.', '적이 쳐들어왔다.'], ['잘못을 순수히 인정했다.', '잘못을 순순히 인정했다.'], ['얼굴을 뭉게버렸다.', '얼굴을 뭉개버렸다.'], ['그 점을 염두하고 움직였다.', '그 점을 염두에 두고 움직였다.'],
      ['그러던가 말던가.', '그러든가 말든가.'], ['몸과 마음을 받쳐 충성했다.', '몸과 마음을 바쳐 충성했다.'], ['그게 누구던 상관없다.', '그게 누구든 상관없다.'], ['이런저런 애기를 나누었다.', '이런저런 얘기를 나누었다.'], ['빛쟁이가 찾아왔다.', '빚쟁이가 찾아왔다.'], ['큰 빛을 졌다.', '큰 빚을 졌다.'], ['숨을 들이킨 그가 말했다.', '숨을 들이켠 그가 말했다.'], ['포션을 들이키며 웃었다.', '포션을 들이켜며 웃었다.'],
      ['백 년을 이르다, 인간.', '백 년은 이르다, 인간.'], ['수전이 주를 이르고 있었다.', '수전이 주를 이루고 있었다.'], ['눈에 피발이 섰다.', '눈에 핏발이 섰다.'], ['째째하게 굴지 마라.', '쩨쩨하게 굴지 마라.'],
      ['저에요.', '저예요.'], ['우린 친구에요.', '우린 친구예요.'], ['둘이 아는 사이에요?', '둘이 아는 사이예요?'], ['이게 누구에요?', '이게 누구예요?'],
      ['크리쳐가 나타났다.', '크리처가 나타났다.'], ['매커니즘을 안다.', '메커니즘을 안다.'], ['스테미너가 바닥났다.', '스태미나가 바닥났다.'], ['카지노에서 배팅했다.', '카지노에서 베팅했다.'], ['고개를 절래절래 저었다.', '고개를 절레절레 저었다.'], ['뗄래야 뗄 수 없다.', '떼려야 뗄 수 없다.'],
    ].filter(([a, b]) => f(a) !== b).map(([a]) => a + '→' + f(a));
    check('[맞춤법 EPUB 전체] 2,974권에 남아 있던 표기', y68.length === 0, y68.join(' | '));
    const k68 = ['N잡으로 온갖 일을 했다.', '교통 혼잡으로 찾아올 불운.', '주먹으로 내려쳤다.', '주먹으로 온 힘을 다해 쳤다.', '먹으로 그린 그림.', '지하로 내려갔다.', '대타로 나온 선수.', '회사로 갔다.', '스타로 올라섰다.', '그는 먹으로 온통 칠했다.',
      '성현제가 왔다.', '5현제 시대의 로마.', '플레이어께 드립니다.', '살이 찌게 된다.', '몸에 배게 했다.', '목을 베게 했다.', '나이가 지긋이 든 노인.', '몸을 안으로 들이키며 피했다.', '다리를 들이키고 앉았다.', '그 물건 어디에요?', '친구에게요.', '너 때문에요.', '빛을 지켰다.', '빛을 지우고 사라졌다.', '빛더미가 사라졌다.',
      '안개가 거칠게 일었다.', '한참 진행된 뒤였다.', '한참 젊은 사내.', '모르는 체했다.', '잠든 체했다.', '감정에 순수히 기뻐했다.', '말을 안 처들어 가지고.', '약을 다리에 발랐다.', '차를 다리 앞에 세웠다.', '종이를 눌러 붙였다.', '뭉게구름이 떴다.', '야구장에서 배팅 연습을 했다.', '애기한테 물어봐.', '아름다운 애기를 안았다.', '홍수 밖에 없었다.', '식탁의 수박에 손을 뻗었다.', '찔꺽이는 소리.', '꿀꺽였다.', '위안밖에 없다.', '뒤짐이 시작됐다.', '감 다 뒤짐 진짜.', '그의 친절이 고마웠다.', '졸립니다.', '선배란다.', '사세삼공의 명문.', '택시요.', '잠시요.', '담배개비를 물었다.',
      // 전체 적용에서 나온 오탐
      '머리를 꾹 눌러 붙잡았다.', '언재가 소신에게 말했다.', '이 저택 안밖에 없었다.', '신속이 20 상승하였습니다.', '은밀이 감소합니다.', '줄곳을 찾다가 공을 놓쳤다.', '하나만 마저 베게.', '실레가 안타까이 말했다.', '반드시요.', '딸-깍이었다.', '짝궁둥이를 걷어찼다.', '벨브로크가 웃었다.', '올르프가 왔다.', '참새가 째째짹 울었다.', '피발톱이 달려들었다.', '햇님이가 웃었다.', '천 년을 이르는 말.', '그에게 할 일을 일러 주었다.', '첫째, 세삼, 세이.',
      '“밍기적대지 마.”', '“어따 대고 반말이야.”',
    ].filter(t => f(t) !== t).map(t => t + '→' + f(t));
    check('[맞춤법 EPUB 전체] 이름·다른 뜻은 그대로', k68.length === 0, k68.join(' | '));
    check('[맞춤법+] 근거 조회', /제35항/.test(G('spellBasis')('됬→됐')) && G('spellBasis')('없는→규칙') === '');

    // 목차 구조 보존
    const escHtml = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cT = sandbox('edit.js', ['_TOC_NAV_RX', '_tocText', '_tocNode', 'parseNavTree', 'parseNcxTree', 'mergeTocTree', '_relHref', 'replaceNavToc', 'replaceNcxToc'].filter(n => n !== '_TOC_NAV_RX' && n !== '_tocText'), {
      escHtml, _epubResolve: G('_epubResolve'), _TOC_NAV_RX: /<nav\b[^>]*epub:type="[^"]*\btoc\b[^"]*"[^>]*>[\s\S]*?<\/nav>/, _tocText: t => String(t).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() });
    const T = n => vm.runInContext(n, cT);
    const nav = '<html><head><link href="s.css"/></head><body><nav epub:type="toc" id="toc"><h1>차례</h1><ol class="x"><li><a href="c1.xhtml">1권</a><ol><li><a href="c1.xhtml">1화</a></li><li><a href="c2.xhtml#a">2화</a></li></ol></li><li><span>2권</span><ol><li><a href="c3.xhtml">3화</a></li><li><a href="c4.xhtml">4화</a></li></ol></li><li><a href="ex.xhtml">외전</a></li></ol></nav><nav epub:type="landmarks" hidden=""><ol><li><a epub:type="cover" href="cover.xhtml">표지</a></li></ol></nav></body></html>';
    const tree = T('parseNavTree')(nav, 'OEBPS/Text/nav.xhtml');
    const show = t => t.map(n => n.label + (n.children.length ? '[' + show(n.children) + ']' : '')).join(',');
    check('[목차구조] nav 읽기 — 권 묶음·경로·위치', show(tree) === '1권[1화,2화],2권[3화,4화],외전' && tree[0].children[1].path === 'OEBPS/Text/c2.xhtml' && tree[0].children[1].frag === 'a', show(tree));
    const it = (...a) => a.map(([p, t, e = true]) => ({ path: 'OEBPS/Text/' + p + '.xhtml', title: t, enabled: e }));
    const M = items => T('mergeTocTree')(tree, items);
    const m1 = M(it(['c1', '1화 시작'], ['c2', '2화'], ['c3', '3화'], ['c4', '4화', false], ['ex', '외전']));
    check('[목차구조] 제목을 고치고 하나 빼도 권 묶음 유지', show(m1) === '1권[1화 시작,2화],2권[3화],외전', show(m1));
    const m2 = M(it(['c1', '1화'], ['c4', '4화'], ['c2', '2화'], ['c3', '3화'], ['ex', '외전']));
    check('[목차구조] 다른 권 사이로 옮기면 그 권에 들어감 (같은 권이 두 번 나오지 않음)', show(m2) === '1권[1화,4화,2화],2권[3화],외전', show(m2));
    const nn = T('replaceNavToc')(nav, 'OEBPS/Text/nav.xhtml', m1);
    check('[목차구조] nav는 목차만 바뀌고 바로가기·제목·스타일은 그대로', nn.includes('<nav epub:type="landmarks" hidden=""><ol><li><a epub:type="cover" href="cover.xhtml">표지</a></li></ol></nav>') && nn.includes('<h1>차례</h1><ol class="x">') && nn.includes('<a href="c2.xhtml#a">2화</a>') && nn.includes('<span>2권</span>') && nn.includes('<a href="c1.xhtml">1권</a>') && !nn.includes('4화') && show(T('parseNavTree')(nn, 'OEBPS/Text/nav.xhtml')) === show(m1), nn);
    const ncx = '<ncx><head><meta name="dtb:uid" content="urn:1"/><meta name="dtb:depth" content="1"/></head><docTitle><text>책</text></docTitle><navMap><navPoint id="a" playOrder="1"><navLabel><text>옛</text></navLabel><content src="Text/c1.xhtml"/></navPoint></navMap></ncx>';
    const nx = T('replaceNcxToc')(ncx, 'OEBPS/toc.ncx', m1, '');
    check('[목차구조] NCX — dtb:uid·책 제목 유지, 깊이·번호 갱신, 링크 없는 묶음은 첫 화로', /content="urn:1"/.test(nx) && /<docTitle><text>책</.test(nx) && /dtb:depth" content="2"/.test(nx) && show(T('parseNcxTree')(nx, 'OEBPS/toc.ncx')) === show(m1) && [...nx.matchAll(/playOrder="(\d+)"/g)].map(m => m[1]).join() === '1,2,3,4,5,6' && /2권<\/text><\/navLabel><content src="Text\/c3\.xhtml"/.test(nx), nx);
    check('[목차구조] 상대 경로 — 다른 폴더·한글', T('_relHref')('OEBPS/nav.xhtml', 'OEBPS/Text/1화.xhtml', '') === 'Text/' + encodeURI('1화') + '.xhtml' && T('_relHref')('OEBPS/nav/nav.xhtml', 'OEBPS/Text/a.xhtml', 'b') === '../Text/a.xhtml#b');
    check('[목차구조] 목차를 못 찾으면 null (망가뜨리지 않음)', T('replaceNavToc')('<html/>', 'a', m1) === null && T('replaceNcxToc')('<ncx/>', 'a', m1, '') === null);

    // 저장 전 검사 · 폴더 덮어쓰기
    loadScript(app, 'epub-folder.js');
    const Cmp = G('compareEpubStructure'), chk = (id, count, issues = []) => ({ id, label: id, ok: !count, count, issues });
    check('[저장검사] 원래 있던 문제는 막지 않고 늘어난 것만 문제로', Cmp({ checks: [chk('refs', 2, ['a', 'b']), chk('nav', 1, ['n'])] }, { checks: [chk('refs', 3, ['a', 'b', 'c']), chk('nav', 1, ['n']), chk('opf', 0)] }).map(x => x.label + ':' + x.issue).join() === 'refs:c');
    const src = fs.readFileSync(path.join(OUT_DIR, '01_je_n_hwa.epub'));
    const ab = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
    const mkBlob = b => ({ size: b.length, slice: (x, y) => ({ arrayBuffer: async () => new Uint8Array(b.subarray(x, y)).buffer }), buf: b });
    const loadJs = JSZip.loadAsync; const load = b => loadJs.call(JSZip, b && b.buf ? b.buf : b);
    app.JSZip = Object.assign(function () { return new JSZip(); }, { loadAsync: load });
    const repack = async fn => { const z = await JSZip.loadAsync(src); const o = new JSZip(); o.file('mimetype', 'application/epub+zip', { compression: 'STORE' }); for (const n of Object.keys(z.files)) if (n !== 'mimetype' && !z.files[n].dir) o.file(n, await z.file(n).async('uint8array')); await fn(o); return o.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }); };
    const good = await repack(async o => { const n = Object.keys(o.files).find(x => /chapter_0001/.test(x)); o.file(n, (await o.file(n).async('string')).replace('</body>', '<p>끝.</p></body>')); });
    const cut = await repack(async o => { const n = Object.keys(o.files).find(x => /\.opf$/.test(x)); o.file(n, (await o.file(n).async('string')).replace(/<itemref[^>]*>/, '')); });
    const gone = await repack(async o => { o.remove(Object.keys(o.files).find(x => /chapter_0002/.test(x))); });
    const srcZip = await JSZip.loadAsync(src), CK = G('checkEpubResult'), head = new Uint8Array(ab.slice(0, 128));
    const c1 = await CK(mkBlob(good), srcZip, head), c2 = await CK(mkBlob(cut), srcZip, head), c3 = await CK(mkBlob(gone), srcZip, head), c4 = await CK(mkBlob(Buffer.from('zz')), srcZip, head);
    check('[저장검사] 정상 결과는 통과 · 본문 줄음·파일 빠짐·깨진 ZIP은 잡음', c1.length === 0 && /본문 문서가 줄었음/.test(JSON.stringify(c2)) && c3.length > 0 && /열 수 없음/.test(JSON.stringify(c4)), JSON.stringify([c1, c2, c3, c4]).slice(0, 300));

    // 가짜 파일 시스템 — createWritable은 close에서만 반영 (실제 API와 같음)
    const mkFs = () => {
      const log = [], opt = {};
      const size = d => d.byteLength ?? d.size ?? d.length;
      const file = (p, data, mt = 1) => { const h = { kind: 'file', name: p.split('/').pop(), data, mt, getFile: async () => ({ name: h.name, size: size(h.data), lastModified: h.mt, data: h.data }),
        createWritable: async () => { let buf; if (opt.failWrite && opt.failWrite.test(p)) throw new Error('사용 중'); return { write: async d => { if (opt.failMid && opt.failMid.test(p)) throw new Error('디스크 꽉 참'); buf = d; }, close: async () => { h.data = opt.truncate && opt.truncate.test(p) && !opt.done ? (opt.done = true, Buffer.from('x')) : buf; h.mt++; log.push('write:' + p); }, abort: async () => log.push('abort:' + p) }; } }; return h; };
      const dir = (p, kids = new Map()) => ({ kind: 'directory', name: p, kids, entries: () => (async function* () { yield* kids; })(),
        getDirectoryHandle: async n => { if (!kids.has(n)) kids.set(n, dir(p + n + '/')); return kids.get(n); }, getFileHandle: async n => { if (!kids.has(n)) kids.set(n, file(p + n, Buffer.alloc(0))); return kids.get(n); } });
      return { log, opt, file, dir };
    };
    const setup = async () => { const F = mkFs(); const root = F.dir(''); const sub = await root.getDirectoryHandle('필펜'); sub.kids.set('작품.epub', F.file('필펜/작품.epub', src)); root.kids.set('a.EPUB', F.file('a.EPUB', src)); root.kids.set('메모.txt', F.file('메모.txt', Buffer.from('1')));
      const bk = await root.getDirectoryHandle('_backup'); bk.kids.set('옛.epub', F.file('_backup/옛.epub', src));
      const list = await G('collectFolderEpubs')(root); const e = list.find(x => x.path === '필펜/작품.epub'); const f0 = await e.handle.getFile(); G('_epubEntryOf').set(f0, { ...e, root }); return { F, root, list, e, f0, backup: async st => (await (await root.getDirectoryHandle('_backup')).getDirectoryHandle(st)) }; };
    const OW = G('overwriteFolderEpub');
    const s1 = await setup();
    check('[폴더] 하위 폴더까지 EPUB만 · 백업 폴더 제외', s1.list.map(x => x.path).sort().join() === 'a.EPUB,필펜/작품.epub', s1.list.map(x => x.path).join());
    const saved = await OW(s1.f0, mkBlob(good), ab, srcZip, 'S');
    const bkFile = (await (await s1.backup('S')).getDirectoryHandle('필펜')).kids.get('작품.epub');
    check('[폴더] 백업을 먼저 쓰고 원본 자리에 저장 · 백업은 원본과 같은 바이트 · 새 File로 다시 변환 가능', s1.F.log.join() === 'write:_backup/S/필펜/작품.epub,write:필펜/작품.epub' && Buffer.compare(Buffer.from(bkFile.data), src) === 0 && s1.e.handle.data.buf === good && G('epubFolderEntry')(saved)?.path === '필펜/작품.epub', s1.F.log.join());
    const fails = async prep => { const s = await setup(); const blob = prep(s) || mkBlob(good); let msg = ''; try { await OW(s.f0, blob, ab, srcZip, 'S'); } catch (x) { msg = x.message; } const d = s.e.handle.data; return { msg, same: Buffer.compare(Buffer.from(d.buf || d), src) === 0, log: s.F.log }; };
    const x1 = await fails(() => mkBlob(cut)), x2 = await fails(s => { s.F.opt.failWrite = /_backup/; }), x3 = await fails(s => { s.F.opt.failMid = /^필펜/; }), x4 = await fails(s => { s.e.handle.mt = 9; }), x5 = await fails(s => { s.F.opt.truncate = /^필펜/; });
    check('[폴더] 검사에서 막히면 백업도 저장도 하지 않음', /저장 전 검사/.test(x1.msg) && x1.same && !x1.log.length, x1.msg);
    check('[폴더] 백업을 못 하면 원본을 건드리지 않음', /백업하지 못해/.test(x2.msg) && x2.same && !x2.log.some(l => l === 'write:필펜/작품.epub'), x2.msg);
    check('[폴더] 쓰는 도중 실패하면 원본 그대로 (임시 파일 취소)', /꽉 참/.test(x3.msg) && x3.same && x3.log.includes('abort:필펜/작품.epub'), x3.msg + x3.log.join());
    check('[폴더] 그사이 다른 프로그램이 바꾼 파일은 덮어쓰지 않음', /그사이 바뀌어/.test(x4.msg) && !x4.log.length, x4.msg);
    check('[폴더] 저장한 크기가 다르면 원본으로 되돌림', /되돌렸어요/.test(x5.msg) && x5.same, x5.msg);
    // ── Phase 65 — EPUB 일괄 수정을 여러 Worker로 ──
    {
      let m6 = ''; const s6 = await setup(); try { await OW(s6.f0, mkBlob(good), ab, null, 'S', [{ label: '본문 문서가 줄었음', issue: '' }]); } catch (x) { m6 = x.message; }
      check('[일괄Worker] Worker 검사에서 걸린 결과는 백업·저장하지 않음', /저장 전 검사/.test(m6) && !s6.F.log.length, m6);
      loadScript(app, 'epub-batch.js');
      const PS = G('epubPoolSize'), CP = G('createEpubPool');
      check('[일괄Worker] Worker 수 — 코어 1개 남김 · 최대 4 · 파일 수 이하 · 메모리 적으면 2', eq([PS(3000, 16, 8), PS(3000, 4, 8), PS(3000, 2), PS(3000, 1), PS(2, 16), PS(3000, 16, 2), PS(0, 0)], [4, 3, 1, 1, 2, 2, 1]));
      const tick = (n = 1) => new Promise(r => setTimeout(r, n));
      // 가짜 Worker — behave(opts)가 결과·오류·죽음을 정함
      const stat = { made: 0, now: 0, max: 0, ended: 0 };
      const mk = behave => () => { stat.made++; const w = { terminate() { stat.ended++; }, postMessage(m) { stat.now++; stat.max = Math.max(stat.max, stat.now); setTimeout(() => { stat.now--; const b = behave(m.file); if (b === 'die') w.onerror?.({ message: '죽음' }); else w.onmessage?.({ data: b instanceof Error ? { id: m.id, error: { name: b.name, message: b.message } } : { id: m.id, result: 'W' + m.file.name } }); }, 2); } }; return w; };
      const files = Array.from({ length: 9 }, (_, i) => ({ name: 'f' + i, size: 10 }));
      const all = async (pool, list) => { let n = 0; const out = []; await Promise.all(Array.from({ length: pool.size }, async () => { while (n < list.length) { const i = n++; out[i] = await pool.run(list[i], {}).catch(e => e.name + ':' + e.message); } })); pool.close(); return out; };
      const main = []; const compute = async f => { main.push(f.name); await tick(); return 'M' + f.name; };
      const bad = Object.assign(new Error('깨진 ZIP'), { name: 'ZipError' });
      const r1 = await all(CP(9, { size: 3, compute, makeWorker: mk(f => f.name === 'f4' ? bad : 1) }), files);
      check('[일괄Worker] Worker 3개 재사용 · 깨진 파일만 실패하고 나머지는 계속 · 끝나면 모두 종료', r1[4] === 'ZipError:깨진 ZIP' && r1.filter(x => /^Wf/.test(x)).length === 8 && stat.made === 3 && stat.max === 3 && stat.ended === 3 && !main.length, JSON.stringify([r1, stat]));
      const r2 = await all(CP(9, { size: 2, compute, makeWorker: mk(f => f.name === 'f0' ? 'die' : 1) }), files);
      check('[일괄Worker] Worker가 죽으면 그 파일부터 화면에서 다시 — 빠지는 파일 없음', r2[0] === 'Mf0' && r2.every((x, i) => x === 'Wf' + i || x === 'Mf' + i), JSON.stringify(r2));
      main.length = 0; const r3 = await all(CP(9, { size: 3, compute, makeWorker: () => { throw new Error('막힘'); } }), files);
      check('[일괄Worker] Worker를 만들 수 없으면 전부 화면에서', r3.every((x, i) => x === 'Mf' + i) && main.length === 9);
      Object.assign(stat, { now: 0, max: 0 });
      const r4 = await all(CP(4, { size: 4, limit: 100, compute, makeWorker: mk(() => 1) }), [60, 60, 500, 30].map((size, i) => ({ name: 'f' + i, size })));
      check('[일괄Worker] 큰 파일이 겹치지 않게 크기 합 제한 · 한도보다 큰 파일도 혼자 처리', r4.every((x, i) => x === 'Wf' + i) && stat.max < 4, JSON.stringify([r4, stat]));
      // 실제 계산 — 맞춤법·책 정보·바뀐 것 없음
      const FX = G('computeEpubFix'), asFile = b => ({ name: 'x.epub', size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) });
      const gen0 = JSZip.prototype.generateAsync;
      JSZip.prototype.generateAsync = function (o, cb) { return o.type === 'blob' ? gen0.call(this, { ...o, type: 'nodebuffer' }, cb).then(mkBlob) : gen0.call(this, o, cb); };
      try {
        const sp = await repack(async o => { const n = Object.keys(o.files).find(x => /chapter_0001/.test(x)); o.file(n, (await o.file(n).async('string')).replace('</body>', '<p>그렇게 됬다.</p></body>')); });
        const a1 = await FX(asFile(sp), { info: { author: '김 & 작가', genres: ['무협'], desc: '소개 <1>' } });
        const z1 = await JSZip.loadAsync(a1.blob.buf), t1 = await z1.file(Object.keys(z1.files).find(x => /chapter_0001/.test(x))).async('string');
        check('[일괄Worker] 계산 결과 — 맞춤법 고침·검사 통과·원본 바이트 그대로 돌려줌', a1.count === 1 && !a1.problems.length && t1.includes('그렇게 됐다.') && Buffer.compare(Buffer.from(a1.bytes), sp) === 0 && a1.opf === await z1.file('OEBPS/content.opf').async('string'), JSON.stringify([a1.count, a1.added, a1.problems]));
        const a2 = await FX(asFile(sp), { bookOnly: true });
        check('[일괄Worker] 바꿀 것이 없으면 새 EPUB을 만들지 않음 · 책 정보만 저장이면 맞춤법은 그대로', a2.blob === null && a2.count === 0);
      } finally { JSZip.prototype.generateAsync = gen0; }
      const LX = G('_xmlWellFormedLite'), w = b => '<a>' + b + '</a>';
      check('[저장검사] 간이 XML 검사 — 쓸 수 없는 글자·참조, 본문 ]]>, 주석 안 --', ['x\u0001', 'x\uFFFE', '&#0;', ']]>', '<!-- a -- b -->'].every(b => LX(w(b)) !== null) && LX(w('a &amp; b &#10; <!-- c --> <![CDATA[ x ]]>')) === null);
      const cvW = readRoot('convert.js');
      check('[일괄Worker] 저장은 한 권씩 · 새 패키지 문서는 브라우저 검사기로 · 사전 검수는 멈췄다 이어서', /saveInTurn\(\(\)=>overwriteFolderEpub\(/.test(cvW) && /_xmlParseErrorDefault\(r\.opf\)/.test(cvW) && /_batchEpubSeq\+\+; {9}\/\/ ★ Phase 65/.test(cvW) && /const st=ended\?null:/.test(cvW));
    }
    const TR = G('trimEpubBackups'), bk = (at, size) => ({ at, blob: { size } });
    check('[백업] 최근 5개 · 용량 안에서 · 방금 것은 항상 남김', TR([1, 2, 3, 4, 5, 6].map(n => bk(n, 1))).map(x => x.at).join() === '6,5,4,3,2' && TR([bk(1, 60), bk(2, 60), bk(3, 500)], 5, 100).map(x => x.at).join() === '3');
    const cvF = readRoot('convert.js'), hF = readRoot('index.html'), uF = readRoot('ui-state.js');
    check('[폴더] 연결 — 시작 전 확인·권한 · 원본 자리 저장 · ZIP 결과도 검사 · 버튼·백업 목록', /await ensureFolderPermission\(inFolder\)/.test(cvF) && /overwriteFolderEpub\(f, r\.blob, r\.bytes, null, backupStamp, problems\)/.test(cvF) && /if\(problems\.length\) throw new Error\('저장 전 검사에서 막았어요/.test(cvF) && /const problems=await checkEpubResult\(blob, src,/.test(readRoot('epub-batch.js')) && /id="batchFolderRow" hidden/.test(hF) && /id="epubBackupBox" hidden/.test(hF) && ['openEpubFolder', 'restoreEpubBackup', 'clearEpubBackups'].every(n => uF.includes(n + ':')));
    // ── Phase 58 — EPUB 책 정보: 비어 있는 작가·장르·소개만 채움 ──
    {
      const RO = G('readOpfBook'), WO = G('writeOpfBook'), info = { author: '새<작가>', genres: ['판타지', 'R&B'], desc: '소개 $& 글\n둘째 줄' };
      const opf = m => `<package version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>책</dc:title>${m}<meta property="dcterms:modified">2020-01-01T00:00:00Z</meta></metadata><manifest/></package>`;
      const blanks = ['', '<dc:creator>작자 미상</dc:creator>', '<dc:creator id="a">Unknown</dc:creator><meta refines="#a" property="file-as">Unknown</meta>', '<dc:creator/>', '<dc:creator>19금</dc:creator>', '<dc:creator> 알 수 없음 </dc:creator><dc:description></dc:description><dc:subject/>'];
      const w = blanks.map(b => WO(opf(b), info));
      check('[EPUB책정보] 없음·작자 미상·Unknown·빈 태그는 빈 칸으로 보고 채움 · 특수문자 안전 · 태그는 하나씩',
        blanks.every(b => RO(opf(b)).author === '') && w.every(x => { const r = RO(x.opf); return x.added.join() === 'author,genres,desc' && r.author === '새<작가>' && r.genres.join() === '판타지,R&B' && r.desc === info.desc && (x.opf.match(/<dc:creator/g) || []).length === 1 && (x.opf.match(/<dc:description/g) || []).length === 1 && !/Unknown|미상/.test(x.opf) && /<dc:title>책</.test(x.opf); }), w.map(x => x.opf).join('\n').slice(0, 900));
      // ★ Phase 69: 장르 칸의 배포자 표시
      {
        const marks = ['@thing', '\u200b@thing', 'thing', '@JL̆̈', 'ꕥ', 'ꕥ미완', '🐬', '👻미완', '🐈\u200d⬛', '୨୧', '꒰ °J ꒱', 'made', '공금🅗', '공금ⓗ개인소장', '공유금지ⓗ개인소장', '- My Ebook', '19', '19금', 'r15', '수정중', 'ꕥㅌㅂㅍ', '(∩^o^)⊃━☆'];
        const real = ['로판', '로맨스소설', 'RomanticFantasy', 'Romance', '여공남수', '영지', 'BL', 'GL', 'SF', 'TS', '무협 판타지', '로맨스판타지,19세미만구독불가', '#판타지물#서양풍', '완벽남', '금단의 관계', '먼치킨', '펫'];
        const sub = l => l.map(g => `<dc:subject>${g}</dc:subject>`).join(''), gen = l => RO(opf(sub(l))).genres;
        const badM = marks.filter(t => gen([t]).length), badR = real.filter(t => gen([t]).length !== 1);
        check('[EPUB책정보] 장르 칸의 배포자 표시(@thing · ꕥ · 공금ⓗ …)는 빈 칸으로 · 진짜 장르는 그대로', !badM.length && !badR.length, JSON.stringify([badM, badR]));
        const a = WO(opf(sub(['@thing', 'ꕥ'])), info), b = WO(opf(sub(['@thing'])), { author: '가', genres: [], desc: '' }), d = WO(opf(sub(['@thing', '무협'])), info);
        check('[EPUB책정보] 표시를 찾은 장르로 바꿈 · 찾은 장르가 없으면 그대로 둠 · 진짜 장르가 함께 있으면 바꾸지 않음', RO(a.opf).genres.join() === '판타지,R&B' && !/@thing|ꕥ/.test(a.opf) && b.opf.includes('<dc:subject>@thing</dc:subject>') && !b.added.includes('genres') && d.opf.includes('<dc:subject>무협</dc:subject>') && !d.added.includes('genres'), [a.opf, b.opf, d.opf].join('\n').slice(0, 900));
        const x = sandbox('cover-search.js', ['cleanBookMemo'], { isGenreMark: G('isGenreMark') }), CM = vm.runInContext('cleanBookMemo', x), J = JSON.stringify;
        const m = [{ cur: { author: '가', genres: ['@thing'], desc: '있음' } }, { info: { source: 'EPUB', author: '가', genres: ['ꕥ'], desc: 'd' } }, { info: { source: '리디', author: '가', genres: ['무협'], desc: 'd' }, at: 1 }, { info: { source: '직접 입력', author: '가', genres: [], desc: '' } }, { state: 'none', at: 1 }].map(v => CM(v));
        check('[책정보 저장] 기억해 둔 배포자 표시도 빈 칸으로 · EPUB에서 온 표시뿐인 기록은 버리고 다시 찾음 · 나머지 기록은 그대로', J(m) === J([{ cur: { author: '가', genres: [], desc: '있음' } }, null, { info: { source: '리디', author: '가', genres: ['무협'], desc: 'd' }, at: 1 }, { info: { source: '직접 입력', author: '가', genres: [], desc: '' } }, { state: 'none', at: 1 }]), J(m));
      }
      // ★ Phase 70: 판매용 태그
      {
        const sale = ['리다무', '대여', '전권대여', '이벤트중', '신작오픈', 'RIDI_ONLY', '전체화수', '2020년대_출간', '2010년대_출간', '기다리면무료', '기다리면무료_로판', '2만원초과', '1만원~2만원', '5000~1만원', '3000원이하', '15000~20000원', '평점4점이상', '10%할인'];
        const real = ['작가', '작가물', '6성가챠', '1차세계대전', '3인칭시점', '경영', '운명', '회사원', '만원 지하철', '로또', '투자', '무료함', '소유욕/독점욕/질투'];
        const ST = G('isSaleTag'), sub = l => l.map((g, i) => `<dc:subject id="s${i}">${g}</dc:subject><meta refines="#s${i}" property="term">x</meta>`).join('');
        const badS = sale.filter(t => !ST(t)), badR = real.filter(t => ST(t));
        check('[책정보] 판매용 태그(리다무 · 대여 · 가격 · 출간 연대)만 가려냄 · 장르는 그대로', !badS.length && !badR.length, JSON.stringify([badS, badR]));
        const full = opf('<dc:creator>912</dc:creator><dc:description>글</dc:description>' + sub(['무협', '리다무', '퓨전', '2만원초과'])), r0 = RO(full), w1 = WO(full, {}), w2 = WO(w1.opf, {});
        check('[EPUB책정보] 저장할 때 판매용 태그만 지움(가리키던 메타도) · 작가·소개·진짜 장르는 그대로 · 다시 저장하면 바뀌지 않음', r0.sale === true && r0.genres.join() === '무협,퓨전' && w1.added.join() === 'sale' && !/리다무|2만원|#s1"|#s3"/.test(w1.opf) && /#s0"/.test(w1.opf) && RO(w1.opf).author === '912' && RO(w1.opf).desc === '글' && !RO(w1.opf).sale && !w2.added.length && w2.opf === w1.opf, w1.opf);
        const pg = vm.runInContext('parseGenres', sandbox('cover-search.js', ['parseGenres'], { isSaleTag: ST }));
        const cm = vm.runInContext('cleanBookMemo', sandbox('cover-search.js', ['cleanBookMemo'], { isGenreMark: G('isGenreMark'), isSaleTag: ST }));
        const mc = sandbox('convert.js', ['mergeBatchBook']), MB = vm.runInContext('mergeBatchBook', mc), cur = { author: '가', genres: ['무협'], desc: '글' };
        check('[책정보] 찾은 장르·기억해 둔 기록에서도 뺌 · 태그만 남은 책도 저장 대상', pg(['무협', '리다무', '대여', '작가']).join() === '무협,작가' && JSON.stringify(cm({ cur: { author: '가', genres: ['무협', '리다무'], desc: '있음' } })) === JSON.stringify({ cur: { author: '가', genres: ['무협'], desc: '있음', sale: true } }) && MB({ cur: { ...cur, sale: true } }, '', { source: '판매용 태그 빼기' }).book.state === 'ok' && MB({ cur }, '', { source: 'x' }).book.state === 'same' && /cur\.sale\?\{state:'clean'/.test(readRoot('convert.js')) && /addEpubBook\(r\.zip, opts\.info\|\|\{\}/.test(readRoot('epub-batch.js')));
      }
      const kept = opf('<dc:creator opf:role="aut">원래 작가</dc:creator><dc:subject>무협</dc:subject>'), k = WO(kept, info);
      check('[EPUB책정보] 이미 있는 값은 그대로 · 모두 있으면 바꾸지 않음', k.added.join() === 'desc' && k.opf.includes('<dc:creator opf:role="aut">원래 작가</dc:creator>') && RO(k.opf).genres.join() === '무협' && WO(k.opf, info).opf === k.opf && !WO(k.opf, info).added.length && !WO('<package/>', info).added.length);
      const pz = WO('<opf:package><opf:metadata xmlns:dc="x"><dc:title>a</dc:title></opf:metadata></opf:package>', { author: '가', genres: [], desc: '' });
      check('[EPUB책정보] opf: 접두어 · 찾은 값이 없는 칸은 비워 둠', pz.added.join() === 'author' && /<dc:creator>가<\/dc:creator>\s*<\/opf:metadata>/.test(pz.opf), pz.opf);
      const r = await G('addEpubBook')(srcZip, info), out = await r.zip.generateAsync({ type: 'nodebuffer' }), rz = await JSZip.loadAsync(out);
      const names = Object.keys(srcZip.files).filter(n => !srcZip.files[n].dir), opfN = names.find(n => /\.opf$/.test(n));
      const diff = []; for (const n of names) if (Buffer.compare(await srcZip.file(n).async('nodebuffer'), await rz.file(n).async('nodebuffer'))) diff.push(n);
      check('[EPUB책정보] 실제 EPUB: OPF만 바뀜(본문·표지·목차 바이트 동일) · 구조 검사 통과 · 원본 zip 그대로', r.added.length >= 2 && diff.join() === opfN && (await CK(mkBlob(out), srcZip, head)).length === 0 && !(await srcZip.file(opfN).async('string')).includes('둘째 줄') && Object.keys(rz.files)[0] === 'mimetype', diff.join());

      const c = sandbox('convert.js', ['mergeBatchBook', 'batchBookLine', 'batchBookCounts']);
      const M = vm.runInContext('mergeBatchBook', c), L = vm.runInContext('batchBookLine', c), N = vm.runInContext('batchBookCounts', c);
      const e1 = M({ cur: { author: '원래', genres: [], desc: '' } }, '원래', { source: '리디', author: '다른', genres: ['무협'], desc: '글' });
      check('[EPUB책정보] 목록 줄: 작가를 채울 때만 작가 표시 · 저장됨 · 이미 있음', e1.author === undefined && L(e1) === '리디 · 무협 · 소개 글' && /^리디 · 작가 나 ·/.test(L(M({ cur: { author: '', genres: [], desc: '' } }, '', { source: '리디', author: '나', genres: ['무협'], desc: '' }) ) + ' ·') && /^저장됨 · /.test(L({ ...e1, book: { ...e1.book, state: 'saved' } })) && /이미/.test(L({ book: { state: 'full' } })), L(e1));
      check('[EPUB책정보] 저장됨·이미 있음·읽기 실패는 다시 찾지 않음 · 저장 대상은 찾은 것만', JSON.stringify(N(['ok', 'saved', 'full', 'bad', 'pick', 'error'].map(state => ({ book: { state } })))) === JSON.stringify({ auto: [5], pick: [4], ok: [0] }));
      const QR = vm.runInContext('resumeQueue', sandbox('convert.js', ['resumeQueue']));
      check('[EPUB책정보] 직접 고르기는 마지막으로 본 다음부터', QR([1, 4, 7], 4).join() === '7,1,4' && QR([1, 4, 7], -1).join() === '1,4,7');
      check('[EPUB책정보] 화면·연결: 단추 셋 · 저장은 맞춤법 없이 · 변환하면 함께', ['findEpubBookInfo', 'pickEpubBooks', 'saveEpubBookInfo'].every(n => new RegExp('data-action="' + n + '" hidden').test(hF) && uF.includes(n + ': ()')) && /pickEpubBook: \(el\)/.test(uF) && /bookOnly:true/.test(cvF) && /addEpubBook\(/.test(readRoot('epub-batch.js')) && /info:hasBook\?\{author:own\.author/.test(cvF));
    }
    app.JSZip = JSZip;
  } catch (e) {
    check('[Phase45] 실행', false, String(e && e.stack || e).slice(0, 500));
  }
  // ── Phase 62 — 찾은 책 정보 저장해 두기 · 제목이 다른 후보 숨기기 ──
  try {
    const c = sandbox('cover-search.js', ['bookTitleKey', 'bookMemoKey', 'findBookMemo', 'bookFileKey', 'isSimilarTitle', 'BOOK_MEMO_RETRY_MS']);
    const K = vm.runInContext('bookMemoKey', c), FM = vm.runInContext('findBookMemo', c), SIM = vm.runInContext('isSimilarTitle', c), FK = vm.runInContext('bookFileKey', c);
    const day = 864e5, now = 1e12, m = new Map(), info = (author, source = '리디') => ({ source, author, genres: ['판타지'], desc: 'd' });
    m.set(K('달빛 탑', ''), { info: info('가'), at: 0 }); m.set(K('별탑', '나'), { info: info('나'), at: 0 }); m.set(K('없는탑', ''), { state: 'pick', at: now - 10 * day }); m.set(K('옛탑', ''), { state: 'none', at: now - 40 * day });
    const g = (t, a) => { const r = FM(m, t, a, now); return r ? r.info?.author || r.state : null; };
    check('[책정보 저장] 띄어쓰기만 다른 제목도 · EPUB에 작가를 채운 뒤에도 · 못 찾은 기록은 30일만 · 작가가 다르거나 모르면 쓰지 않음',
      [g('달빛탑', ''), g('달빛탑', '가'), g('달빛탑', '다른이'), g('별탑', '나'), g('별탑', ''), g('없는탑', ''), g('옛탑', ''), g('', '')].join() === '가,가,,나,,pick,,', [g('달빛탑', ''), g('달빛탑', '가'), g('달빛탑', '다른이'), g('별탑', '나'), g('별탑', ''), g('없는탑', ''), g('옛탑', ''), g('', '')].join());
    check('[책정보 저장] 파일 구분: 경로·크기·수정 시각', FK('a/b.epub', { size: 10, lastModified: 5 }) === 'f:a/b.epub|10|5');
    const yes = [['달빛 탑', '달빛탑'], ['달빛 탑', '달빛 탑 외전'], ['달빛 탑', '달빛 탑 [개정판]'], ['회귀한 대마법사의 탑', '회귀한 대마법사의 탑은'], ['아카데미의 검술 강사가 되었다', '아카데미 검술강사가 되었다']];
    const no = [['불임 치료 센터', '마법 센터 관리인'], ['삼국지 여포전', '대체역사 조조'], ['AI 대마법사', 'AI 수선'], ['달빛 탑', '탑'], ['전 그냥 내 집 마련이 꿈인데요', '꿈'], ['달빛 탑', '']];
    check('[후보] 비슷한 제목만 · 크게 다른 제목은 숨김', yes.every(([a, b]) => SIM(a, b)) && !no.some(([a, b]) => SIM(a, b)), JSON.stringify([yes.filter(([a, b]) => !SIM(a, b)), no.filter(([a, b]) => SIM(a, b))]));
    const L = async (memo, live, au = '') => { const puts = []; let calls = 0; const x = sandbox('cover-search.js', ['lookupBook'], { bookExtReady: () => false, getBookMemo: async () => memo, putBookMemo: async (...z) => puts.push(z), findExactBook: async () => { calls++; return live; }, _BOOK_DETAIL_PARSERS: { 네이버시리즈: 1 } }); const r = await vm.runInContext('lookupBook', x)('t', au); return [r.state, !!r.memo, calls, puts.length].join(); };
    check('[책정보 저장] 기록이 있으면 사이트에 묻지 않음 · 응답 없음·덜 읽은 정보는 기록하지 않음',
      [await L({ info: info('가') }, null), await L({ state: 'pick' }, null), await L(null, { state: 'ok', hit: info('가') }), await L(null, { state: 'pick' }), await L(null, { state: 'error' }), await L(null, { state: 'none', partial: true }), await L(null, { state: 'ok', hit: info('가', '네이버시리즈') }), await L(null, { state: 'ok', hit: { ...info('가', '네이버시리즈'), _loaded: true } })].join(' ') === 'ok,true,0,0 pick,true,0,0 ok,false,1,1 pick,false,1,1 error,false,1,0 none,false,1,0 ok,false,1,0 ok,false,1,1');
    const MB = vm.runInContext('mergeBatchBook', sandbox('convert.js', ['mergeBatchBook'])), same = MB({ cur: { author: '가', genres: ['무협'], desc: '' } }, '', { source: '리디', author: '가', genres: ['무협'], desc: '' });
    const BC = vm.runInContext('batchBookCounts', sandbox('convert.js', ['batchBookCounts']));
    check('[책정보 저장] 더 채울 것이 없는 EPUB은 저장 대상에서 뺌', same.book.state === 'same' && JSON.stringify(BC([same])) === '{"auto":[],"pick":[],"ok":[]}');
    const h = readRoot('index.html'), ui = readRoot('ui-state.js'), cv = readRoot('convert.js'), cs = readRoot('cover-search.js');
    check('[책정보 저장] 연결: 일괄 찾기·직접 고르기·작가 입력이 기록을 쓰고, 설정에서 지우기', /r=await lookupBook\(/.test(cv) && /_rememberPick\(/.test(cv) && /data-action="clearBookMemo"/.test(h) && /clearBookMemo: \(\)/.test(ui) && /제목이 다른 후보/.test(cs));
  } catch (e) { check('[책정보 저장] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 61 — 직접 고르기에는 언제나 구글 · 고르기 창에서 작가만 넣기·건너뛰기 ──
  try {
    const c = sandbox('convert.js', ['bookRowTools', 'pickBarState']);
    const T = vm.runInContext('bookRowTools', c), P = vm.runInContext('pickBarState', c);
    const J = (k, st, a, src) => JSON.stringify(T(k, st, a, src));
    check('[직접 고르기] 줄: 못 찾은 책은 작가가 있어도 구글 · 작가 칸은 EPUB에 작가가 없을 때만 · 찾은 책은 없음',
      J('epub', 'pick', '있음', '') === '{"google":true,"input":false}' && J('epub', 'none', '', '') === '{"google":true,"input":true}' && J('epub', 'ok', '', '직접 입력') === '{"google":true,"input":true}' && J('txt', 'pick', '있음', '') === '{"google":true,"input":false}' && J('epub', 'ok', '', '리디') === '{"google":false,"input":false}' && J('epub', 'saved', '', '파일명') === '{"google":false,"input":false}' && J('epub', 'busy', '', '') === '{"google":false,"input":false}');
    const p1 = P('', 3), p2 = P('가상작가', 0);
    check('[직접 고르기] 창 아래 줄: 작가를 모르면 입력 칸, 알면 적힌 작가 표시 · 남은 책이 있을 때만 건너뛰기', p1.input === true && p1.skip === true && p2.input === false && p2.skip === false && /가상작가/.test(p2.text), JSON.stringify([p1, p2]));
    const h = readRoot('index.html'), ui = readRoot('ui-state.js'), cs = readRoot('cover-search.js');
    check('[직접 고르기] 연결: 구글 단추는 모든 모드에서 보이고 책 정보에서는 작가 검색', /id="bookPickBar"[^>]*hidden/.test(h) && /data-action="pickAuthorOnly"/.test(h) && /data-action="skipBatchBook"/.test(h) && /pickAuthorOnly: \(\)/.test(ui) && /skipBatchBook: \(\)/.test(ui) && /_isInfoMode\(\)\s*\?\s*authorSearchUrl\(/.test(cs) && !/setShown\(document\.getElementById\('coverGoogleBtn'\), !_isInfoMode/.test(cs));
  } catch (e) { check('[직접 고르기] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 60 — 못 찾은 책은 작가라도: 파일명의 작가 · 직접 입력 · 구글 검색 ──
  try {
    const c = sandbox('convert.js', ['cleanBatchTitle', 'batchMetaFromName', 'fileNameAuthor', 'withAuthor', 'mergeBatchBook', 'batchBookLine', 'authorSearchUrl']);
    const F = vm.runInContext('fileNameAuthor', c), W = vm.runInContext('withAuthor', c), L = vm.runInContext('batchBookLine', c), U = vm.runInContext('authorSearchUrl', c), M = vm.runInContext('mergeBatchBook', c);
    const yes = [['달빛탑 1-262 완 [가상작가]', '가상작가'], ['달빛탑 1-225 完[가상작가]', '가상작가'], ['달빛탑 1-354 완결 [가상작가] ', '가상작가'], ['[가상작가] 달빛탑 1-10', '가상작가'], ['달빛탑 1-10 完 @가상작가', '가상작가']];
    const no = ['달빛탑 1-374 완 [19]', '달빛탑 1-325 완[19N]', '달빛탑 1-200 [完]', '달빛탑 1-200 완 [합본]', '달빛탑 1-201완[후기포함]', '달빛탑 0-447 완[19＋／edit]', '달빛탑 1-150 완 [287000]', '달빛탑 1-200화 (完) [현판]', '달빛탑 [개정판] 1-10', '달빛탑~468 [직]', '달빛탑 1-10 完[EP에피]'.replace('EP에피', '외전포함')];
    const bad = yes.filter(([n, w]) => F(n) !== w).map(([n]) => n + '→' + F(n)).concat(no.filter(n => F(n)).map(n => n + '→' + F(n)));
    check('[작가] 파일명 앞·뒤의 작가는 읽고 꼬리표(19·합본·후기포함·장르)는 작가로 보지 않음', !bad.length, bad.join(' / '));
    const own = { cur: { author: '', genres: [], desc: '' }, book: { state: 'pick', source: '' } }, w = W(own, ' 김가상 ', '직접 입력');
    check('[작가] 작가만 넣으면 저장 대상 · 지우면 다시 직접 고르기 · 나중에 작품을 고르면 그 작가로', w.author === '김가상' && w.book.state === 'ok' && L(w) === '직접 입력 · 작가 김가상' && W(w, '', '직접 입력').book.state === 'pick' && W(w, '', '직접 입력').author === undefined && M(w, '', { source: '리디', author: '나', genres: ['무협'], desc: 'd' }).author === '나' && own.book.state === 'pick');
    check('[작가] 구글 검색 주소 — 회차를 뺀 제목 · 특수문자 안전', U('A&B 탑') === 'https://www.google.com/search?q=' + encodeURIComponent('"A&B 탑" 웹소설 작가'));
    const ui = readRoot('ui-state.js'), cv = readRoot('convert.js');
    check('[작가] 연결: 입력 칸·구글 단추 위임 · 새 탭은 opener 없이', /setEpubAuthor: \(el, e\) => e\?\.type==='change'/.test(ui) && /googleBookAuthor: \(el\)/.test(ui) && /window\.open\(authorSearchUrl\([^\n]*'noopener,noreferrer'\)/.test(cv) && /inputAction='setEpubAuthor'/.test(cv));
  } catch (e) { check('[작가] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 59 — '직접 고르기'만 모아보기 ──
  try {
    const els = {}, mk = id => (els[id] = els[id] || { id, hidden: false, textContent: '', attrs: {}, cls: new Set(), dataset: {}, setAttribute(k, v) { this.attrs[k] = v; }, classList: { toggle: (c, on) => on ? els[id].cls.add(c) : els[id].cls.delete(c) } });
    const own = st => ({ book: { state: st } }), B = { txtFiles: [], meta: {}, epubFiles: [1, 2, 3], epubMeta: { 0: own('ok'), 1: own('pick'), 2: own('none') } };
    const src = readRoot('convert.js'), c = { B, document: { getElementById: mk }, setShown: (e, on) => { if (e) e.hidden = !on; }, _batchBookRun: null }; vm.createContext(c);
    const cut = (a, b) => { const i = src.indexOf(a); return i < 0 ? '' : src.slice(i, src.indexOf(b, i) + b.length); };
    vm.runInContext([cut('const _BOOK_LISTS={', '\n};'), cut('function _bookOwns(', '\n'), cut('function batchBookCounts(', '\n}\n'), cut('const _bookPickOnly=', '\n'), cut('function _setBookPickOnly(', '\n}\n'), cut('function toggleBookPickOnly(', '\n'), cut('function _renderBatchBookButtons(', '\n}\n')].join('\n'), c);
    const R = () => vm.runInContext('_renderBatchBookButtons()', c), T = () => vm.runInContext("toggleBookPickOnly('epub')", c);
    R(); const b = mk('epubBookOnlyBtn'), list = mk('batchEpubList');
    const s0 = [b.hidden, b.textContent, list.cls.size].join();
    T(); const s1 = [b.textContent, b.attrs['aria-pressed'], list.cls.has('batch-list-pick'), mk('batchList').cls.size].join();
    B.epubMeta[1] = own('ok'); R(); const s2 = list.cls.has('batch-list-pick');
    B.epubMeta[2] = own('ok'); R(); const s3 = [b.hidden, list.cls.size].join();
    check('[모아보기] 직접 고를 것만 보기 ↔ 모두 보기 · 다른 목록은 그대로 · 모두 고르면 저절로 풀림', s0 === 'false,직접 고를 2개만 보기,0' && s1 === '모두 보기,true,true,0' && s2 === true && s3 === 'true,0', [s0, s1, s2, s3].join(' / '));
    const h = readRoot('index.html'), ui = readRoot('ui-state.js'), css = readRoot('style.css');
    check('[모아보기] 단추 둘 · 위임 · 줄 표시 · 숨김 규칙', /id="batchBookOnlyBtn"[^>]*data-action="toggleTxtPickOnly" aria-pressed="false" aria-controls="batchList" hidden/.test(h) && /id="epubBookOnlyBtn"[^>]*data-action="toggleEpubPickOnly" aria-pressed="false" aria-controls="batchEpubList" hidden/.test(h) && /toggleTxtPickOnly: \(\)/.test(ui) && /toggleEpubPickOnly: \(\)/.test(ui) && /item\.dataset\.book=/.test(src) && /\.batch-list-pick \.batch-item:not\(\[data-book="pick"\]\)\{display:none\}/.test(css));
  } catch (e) { check('[모아보기] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 57 — 일괄 변환 책 정보 한꺼번에 찾기 · 검색어에서 회차·권수 제거 ──
  try {
    const CT = vm.runInContext('cleanBatchTitle', sandbox('convert.js', ['cleanBatchTitle']));
    const strip = { 달빛탑: ['달빛탑 325화', '달빛탑 3권 완결', '달빛탑 전5권', '달빛탑 제3권', '달빛탑 1-5권', '달빛탑 1화-325화', '달빛탑 1–325', '달빛탑1-200 완결', '달빛탑-168', '달빛탑~402 [完]', '달빛탑 225 완', '달빛탑 199(完, 후기 포함)', '달빛탑 1299', '달빛탑 1677 외 완', '달빛탑完',
      '달빛탑 1-200화 (完) [현판] 2026.03.26', '달빛탑 1-325 외전 1-10 完', '달빛탑 0-447 완[19＋／edit]', '달빛탑 1-225 1부 완결', '달빛탑 1-226회 完', '달빛탑 (완)', '달빛탑 [합본]', '달빛탑 1부', '[19][필명] 달빛탑 001-189 完', 'E-달빛탑 1-550화 완결', '달빛탑 1-325 완결 @가상작가', '달빛탑 218화 완 ai번역)'] };
    const badS = strip.달빛탑.filter(t => CT(t) !== '달빛탑').map(t => t + '→' + CT(t));
    check('[검색어] 회차·권수·완결·꼬리표 27가지 모양 제거', !badS.length, badS.join(' / '));
    const same = ['소설 2-3반 이야기', '18-19세기 소설', '가상기계 1991', '사이버도시 2077', '회귀 3회차', '100층의 1인', 'F-22 이야기', '24-7 근무', '제목 3권 이야기', 'E-스포츠의 신', '[1-325]', '완', '1987', '달빛탑 2부', '달빛탑 [개정판]', '멸망한 왕국 ~300년 후의 인생'];
    const badK = same.filter(t => CT(t) !== t).map(t => t + '→' + CT(t));
    check('[검색어] 본제목의 숫자·부제·연도·2부는 그대로', !badK.length && CT('가상기계 1991 1-227 완결') === '가상기계 1991' && CT('이-탑은-높습니다-1-342화-완결') === '이 탑은 높습니다', badK.join(' / '));
    // ★ Phase 67: 앞의 '19' 꼬리표
    const pre = { '대뜸 사생아로 착각받았다': ['19_대뜸_사생아로_착각받았다_0-188_완결', '19 대뜸 사생아로 착각받았다 0-188 완결', '19 [필명] 대뜸 사생아로 착각받았다 완'], '19금 동인지의 주인공': ['19금 동인지의 주인공 1-180화'], '19 세기의 마법사': ['19 세기의 마법사 1-10 완'], '19 살 헌터': ['19 살 헌터'], '19': ['19 1-100 완'] };
    const badP = Object.entries(pre).flatMap(([want, ts]) => ts.filter(t => CT(t) !== want).map(t => t + '→' + CT(t)));
    check("[검색어] 앞에 붙은 '19' 꼬리표 제거 · '19금'·'19 세기'로 시작하는 본제목은 그대로", !badP.length, badP.join(' / '));
    // ★ Phase 67: 배포가 퍼지는 중 이전 파일이 섞이면 새 버전으로 저장하지 않음
    {
      const st = require('./stamp-sw.js'), src = readRoot('sw.js');
      const install = async pick => {
        const on = {}, store = new Map(); let round = 0, deleted = 0;
        const cache = { put: async (u, r) => { store.set(u, r); }, match: async u => store.get(u)?.clone() };
        const x = vm.createContext({ self: { addEventListener: (t, f) => { on[t] = f; }, location: { origin: 'https://x' }, clients: { matchAll: async () => [1] }, skipWaiting: async () => {} },
          caches: { open: async () => cache, delete: async () => { deleted++; store.clear(); } }, Request: class { constructor(u) { this.url = u; } }, Response, Blob, URL, TextEncoder, crypto: require('crypto').webcrypto, console: { warn() {} },
          setTimeout: f => { round++; setImmediate(f); }, fetch: async r => { const f = r.url === './' ? './index.html' : r.url, b = fs.readFileSync(path.join(ROOT, f)); return new Response(pick(f, round) ? Buffer.concat([Buffer.from('/*이전*/'), b]) : b); } });
        vm.runInContext(src, x); let p; on.install({ waitUntil: v => { p = v; } });
        const ok = await p.then(() => true, () => false); return [ok, round, deleted, store.size > 0].join();
      };
      const I = [await install(() => false), await install((f, n) => f === './cover-search.js' && n < 2), await install(f => f === './cover-search.js'), await install(f => f === './index.html')];
      check('[SW] 파일이 섞이면 기다렸다 다시 받고 · 끝내 안 맞으면 이전 버전 유지 · 호스팅이 HTML에 덧붙인 것은 허용', I[0] === 'true,0,0,true' && I[1] === 'true,2,0,true' && /^false,\d,1,false$/.test(I[2]) && I[3] === 'true,0,0,true', I.join(' | '));
      check('[SW] CODE_HASH = js·css 내용 해시 (다르면 npm run stamp)', typeof st.codeHash === 'function' && (src.match(/const CODE_HASH = '([^']+)'/) || [])[1] === st.codeHash(src));
    }

    const c = sandbox('convert.js', ['mergeBatchBook', 'batchBookLine', 'batchBookCounts']);
    const M = vm.runInContext('mergeBatchBook', c), L = vm.runInContext('batchBookLine', c), N = vm.runInContext('batchBookCounts', c);
    const info = { source: '리디', author: '가', genres: ['판타지', '회귀'], desc: '소개\n글' };
    const a1 = M({ title: 'T' }, '', info), a2 = M(a1, '가', { source: '문피아', author: '나', genres: [], desc: '' }), a3 = M({}, '원래', info);
    check('[일괄 책정보] 빈 작가만 채움 · 다시 고르면 자동으로 넣은 값만 교체(없는 값은 비움) · 적혀 있던 작가는 그대로', a1.title === 'T' && a1.author === '가' && a1.desc === '소개\n글' && a1.book.state === 'ok' && a2.author === '나' && a2.desc === '' && a2.genres.length === 0 && a3.author === undefined && a3.genres.length === 2, JSON.stringify([a1, a2, a3]));
    check('[일괄 책정보] 목록 줄: 출처·장르·소개 / 직접 고르기 / 없음 / 응답 없음', L(a1) === '리디 · 판타지, 회귀 · 소개 글' && /직접/.test(L({ book: { state: 'pick' } })) && /못 찾/.test(L({ book: { state: 'none' } })) && /응답/.test(L({ book: { state: 'error' } })) && L({}) === '');
    check('[일괄 책정보] 개수: 아직·응답 없음은 자동 대상, 애매·없음은 직접 대상', JSON.stringify(N([{}, undefined, { book: { state: 'error' } }, { book: { state: 'ok' } }, { book: { state: 'pick' } }, { book: { state: 'none' } }])) === JSON.stringify({ auto: [0, 1, 2], pick: [4, 5], ok: [3] }));

    const mk = (title, author) => ({ title, author, source: '리디', desc: 'd', genres: [] });
    const run = async (items, miss, t, au) => { const x = sandbox('cover-search.js', ['bookTitleKey', 'sortBookItems', 'pickExactBook', 'isSimilarTitle', 'findExactBook', 'findExtBook', '_BOOK_SOURCE_ORDER'], { bookExtReady: () => false, _collectBooks: async () => ({ items, miss }), loadBookInfo: async it => it }); const r = await vm.runInContext('findExactBook', x)(t, au); return r.state + (r.hit ? ':' + r.hit.author : ''); };
    const got = [await run([mk('달빛탑', '가')], [], '달빛탑', ''), await run([mk('달빛탑', '가'), mk('달빛탑', '나')], [], '달빛탑', ''), await run([mk('달빛탑', '가'), mk('달빛탑', '나')], [], '달빛탑', '나'), await run([mk('달빛탑 외전', '가')], [], '달빛탑', ''), await run([], [], '달빛탑', ''), await run([], ['리디'], '달빛탑', ''), await run([mk('엉뚱한 작품', '가')], ['리디'], '달빛탑', '')];
    check('[일괄 책정보] 제목·작가가 확실할 때만 자동 · 애매하면 직접 · 사이트가 응답하지 않으면 없음으로 단정하지 않음', got.join() === 'ok:가,pick,ok:나,pick,none,error,none', got.join());
    // ── Phase 66 — 확장 프로그램(노벨피아 로그인 검색 · 조아라) ──
    {
      const px = sandbox('cover-search.js', ['_BOOK_DESC_MAX', '_stripHtml', 'cleanBookDesc', 'parseGenres', 'bookTitleKey', '_BOOK_SOURCE_ORDER', '_JOARA_CATEGORY', 'parseNovelpiaList', 'parseJoaraCards', 'sortBookItems', 'pickExactBook']), P = n => vm.runInContext(n, px);
      const nl = P('parseNovelpiaList')({ list: [{ novel_name: '달빛탑', writer_nick: '가', novel_genre: '["현대","하렘"]', novel_story: '소개\r\n둘째', novel_age: '19', novel_thumb_all: '/imagebox/cover/a.file' }, { novel_name: '둘', writer_nick: '나', novel_genre: '깨짐', novel_age: 0, novel_thumb_all: '/img/menu.png' }] });
      check('[확장] 노벨피아 목록 — 작가·태그·소개 한 번에 · 19금 표시 · 깨진 태그·메뉴 그림 무시', nl[0].author === '가' && nl[0].genres.join() === '현대,하렘' && nl[0].desc === '소개\n둘째' && nl[0].adult && nl[0]._loaded && !nl[1].adult && !nl[1].genres.length && nl[1].image === '', JSON.stringify(nl));
      const jl = P('parseJoaraCards')({ list: [{ title: '달빛탑', author: '다', category: '로판', keywords: ['짝사랑'], desc: 'ㅅ', image: 'https://evil.example/a.png' }, { title: '원작', author: '팬', category: '패러디', keywords: [] }] });
      check('[확장] 조아라 카드 — 줄인 분류 풀기 · 조아라 그림만', jl[0].genres.join() === '로맨스판타지,짝사랑' && jl[0].image === '' && jl[1].parody, JSON.stringify(jl));
      check('[확장] 조아라 패러디는 작가를 알 때만 자동', P('pickExactBook')(jl, '원작', '') === null && P('pickExactBook')(jl, '원작', '팬')?.author === '팬');
      check('[확장] 모르는 응답이면 빈 목록', [null, {}, { list: 3 }, { list: [null] }].every(x => !P('parseNovelpiaList')(x).length && !P('parseJoaraCards')(x).length));
      // 묻는 순서와 기록 — 다른 사이트에서 못 찾은 책만, 확장 설치 전 기록은 확장으로만 다시
      const look = async ({ base = [], miss = [], ext = [], extMiss = [], on = true, memo = null }, t = '달빛탑', au = '') => {
        const calls = []; let put = null;
        const x = sandbox('cover-search.js', ['bookTitleKey', 'sortBookItems', 'pickExactBook', 'isSimilarTitle', 'findExactBook', 'findExtBook', 'lookupBook', '_BOOK_SOURCE_ORDER'], { bookExtReady: () => on, loadBookInfo: async it => it, _BOOK_DETAIL_PARSERS: {},
          _collectBooks: async () => { calls.push('base'); return { items: base, miss }; }, collectExtBooks: async () => { calls.push('ext'); return { items: ext, miss: extMiss }; }, getBookMemo: async () => memo, putBookMemo: async (a, b, v) => { put = v; } });
        const r = await vm.runInContext('lookupBook', x)(t, au); return [calls.join('+'), r.state, r.hit?.author || '', put ? (put.info ? 'info' : put.state) + (put.ext ? '/ext' : '') : '-'].join(' ');
      };
      const L6 = [await look({ base: [mk('달빛탑', '가')] }), await look({ base: [], ext: [mk('달빛탑', '나')] }), await look({ base: [mk('달빛탑', '가'), mk('달빛탑', '나')] }), await look({}), await look({ extMiss: ['조아라'] }), await look({ on: false }),
        await look({ memo: { state: 'none' }, ext: [mk('달빛탑', '나')] }), await look({ memo: { state: 'none', ext: true } }), await look({ memo: { state: 'pick' } }), await look({ memo: { state: 'none' }, on: false }), await look({ memo: { state: 'none' }, extMiss: ['노벨피아'] })];
      check('[확장] 다른 사이트에서 못 찾은 책만 묻고 · 답을 다 받았을 때만 기록 · 설치 전 기록은 확장으로만 다시', eq(L6, ['base ok 가 info', 'base+ext ok 나 info', 'base pick  pick', 'base+ext none  none/ext', 'base+ext none  none', 'base none  none', 'ext ok 나 info', ' none  -', 'ext pick  pick/ext', ' none  -', 'ext none  -']), JSON.stringify(L6));
      const mf = JSON.parse(readRoot('extension/manifest.json')), bg = readRoot('extension/background.js'), br = readRoot('extension/bridge.js');
      check('[확장] 권한은 두 사이트와 화면 읽기뿐 · 앱 주소에서만 동작 (쿠키·기록·모든 사이트 권한 없음)', eq(mf.permissions, ['scripting']) && eq(mf.host_permissions, ['https://novelpia.com/*', 'https://www.joara.com/*']) && eq(mf.content_scripts.map(x => x.matches), [['https://novel2epub.pages.dev/*']]) && /sender\.origin !== APP_ORIGIN/.test(bg) && /e\.source !== window \|\| e\.origin !== location\.origin/.test(br) && !/chrome\.cookies|document\.cookie/.test(bg + br));
      for (const [n, code] of [['background.js', bg], ['bridge.js', br]]) { let ok = true; try { new vm.Script(code); } catch (e) { ok = false; } check('[확장] ' + n + ' 문법', ok); }
    }
    const h = readRoot('index.html'), ui = readRoot('ui-state.js'), cs = readRoot('cover-search.js');
    check('[일괄 책정보] 단추·위임·고르기 창', /id="batchBookBtn"[^>]*data-action="findBatchBookInfo" hidden/.test(h) && /id="batchBookPickBtn"[^>]*data-action="pickBatchBooks" hidden/.test(h) && /findBatchBookInfo: \(\)/.test(ui) && /pickBatchBooks: \(\)/.test(ui) && /pickBatchBook: \(el\)/.test(ui) && /batchinfo/.test(cs));
    const cr = sandbox('cover-search.js', ['_stripHtml', 'cleanBookDesc', 'parseGenres', 'parseRidiSearch', 'bookTitleKey', '_BOOK_TAG_SKIP', '_BOOK_DESC_MAX']);
    const rd = vm.runInContext('parseRidiSearch', cr)({ books: [{ title: '달빛탑', author: '그림', category_name: '판타지', parent_category_name: '웹툰' }, { title: '달빛탑', author: '글', category_name: '신무협', parent_category_name: '판타지 e북', publisher: '㈜가상사', tags_info: ['성장물', '평점4점이상', '10%할인', '30%', '~100화', '세트', '가상사', '20권이상'].map(tag_name => ({ tag_name })) }] });
    check('[책정보] 리디 웹툰은 그림 작가라 책 정보에서 제외 · 판매용 태그·출판사는 장르 아님', rd[0].comic === true && rd[0].author === '' && !rd[1].comic && rd[1].genres.join() === '신무협,성장물', JSON.stringify(rd));
    const BK = vm.runInContext('bookTitleKey', cr);
    check('[책정보] 판매 표시([독점]·[단행본]·(이용권)·[D])만 무시하고 같은 제목으로', ['A.I. 닥터 [독점]', 'A.I. 닥터 [단행본]', '(이용권) A.I. 닥터', 'A.I. 닥터 [D]'].every(t => BK(t) === BK('AI닥터')) && BK('달빛탑 [개정판]') !== BK('달빛탑') && BK('달빛탑 외전') !== BK('달빛탑'));
  } catch (e) { check('[일괄 책정보] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 56 — TXT→EPUB 맞춤법: 기본 켜짐 · 변환 화면 스위치 · 결과 표시 ──
  try {
    const els = {}, mk = id => (els[id] = els[id] || { id, checked: id === 'optSpellFix', value: '', hidden: false });
    const c = sandbox('settings.js', ['_CLEANUP_CHECKS', '_readCleanupSettings', '_applyCleanupSettings', '_syncSpellPanel', '_syncNoisePanel'].filter(n => n !== '_CLEANUP_CHECKS'),
      { document: { getElementById: mk }, setShown: (e, on) => { e.hidden = !on; }, _CLEANUP_CHECKS: ['optHardWrap', 'optSpellFix'] });
    const ap = vm.runInContext('_applyCleanupSettings', c), rd = vm.runInContext('_readCleanupSettings', c);
    ap({ optSpellFix: false, optHardWrap: true });
    check('[맞춤법 기본값] 예전 저장값의 꺼짐은 기본값이라 켜짐으로 · 다른 옵션은 그대로 · 두 스위치와 예외 칸 맞춤', els.optSpellFix.checked === true && els.optHardWrap.checked === true && els.convSpellFix.checked === true && els.optSpellPanel.hidden === false);
    els.optSpellFix.checked = false; const saved = JSON.parse(JSON.stringify(rd())); els.optSpellFix.checked = true; ap(saved);
    check('[맞춤법 기본값] 직접 끈 선택은 기억', els.optSpellFix.checked === false && els.convSpellFix.checked === false && els.optSpellPanel.hidden === true);
    const DS = vm.runInContext('_describeCleanStats', sandbox('convert.js', ['_describeCleanStats']));
    const on = DS({ spell: 1234, spellWords: { 'a→b': 1, '됬→됐': 1200, 'c→d': 33 } }, { spellFix: true });
    check('[맞춤법 결과] 고친 수와 많이 고친 표기 · 없으면 없다고 · 끄면 표시 안 함', on.length === 1 && on[0] === '본문 정리: 맞춤법 1,234곳을 고쳤어요 (됬→됐 1200 · c→d 33 · a→b 1).' && /고칠 곳이 없/.test(DS({ spell: 0 }, { spellFix: true })[0]) && DS({ spell: 0 }, {}).length === 0, on.join());
    const h = readRoot('index.html'), cv = readRoot('convert.js'), ui = readRoot('ui-state.js');
    check('[맞춤법 화면] 기본 켜짐 · 변환 화면 스위치 · 결과 칸', /id="optSpellFix" data-input-action="saveCleanupSpell" checked/.test(h) && /id="convSpellFix" checked data-input-action="saveConvSpell"/.test(h) && /saveConvSpell: *\(el\)/.test(ui) && /label:'맞춤법 고침'/.test(cv));
  } catch (e) { check('[맞춤법 기본값] 실행', false, String(e && e.stack || e).slice(0, 300)); }
  // ── Phase 55 — 책 정보 검색 (문피아 · 노벨피아 · 리디) ──
  try {
    const c = sandbox('cover-search.js', ['_BOOK_DESC_MAX', '_BOOK_SOURCE_ORDER', '_BOOK_TAG_SKIP', '_stripHtml', 'cleanBookDesc', 'parseGenres', 'bookTitleKey', 'parseMunpiaSearch', 'parseRidiSearch', 'parseNovelpiaSearch', 'parseNovelpiaDetail', 'parseKakaoSearch', 'parseKakaoDetail', 'parseNaverSearch', 'parseNaverDetail', 'sortBookItems', 'pickExactBook', 'planBookFields']);
    const F = n => vm.runInContext(n, c), J = x => JSON.stringify(x);
    const mun = F('parseMunpiaSearch')({ code: 'M000_00000', result: { searchNovelTabDtos: [
      { title: '전지적 독자 시점', author: '싱숑', mainGenre: '현대판타지', subGenre: '판타지', novelId: 104753, coverUrl: 'https://cdn1.munpia.com/v2/files/cover/a', story: '오직 나만이,\r\n이 세계의 결말을 알고 있다.', tag: ['성좌', '판타지'], itemType: 'NOVEL' },
      { title: '전지적 독자 시점[개정판]', author: 'over91', mainGenre: '팬픽·패러디', subGenre: '', novelId: 1, coverUrl: '', story: '', tag: null },
      { itemType: 'AD' } ] } });
    check('[책정보] 문피아 JSON — 작가·장르(태그 중복 제거)·소개·표지', mun.length === 2 && mun[0].author === '싱숑' && J(mun[0].genres) === J(['현대판타지', '판타지', '성좌']) && mun[0].desc === '오직 나만이,\n이 세계의 결말을 알고 있다.' && mun[0].image.startsWith('https://cdn1.munpia.com') && mun[0].source === '문피아' && mun[1].image === '', J(mun));
    const ridi = F('parseRidiSearch')({ books: [{ b_id: '2351054927', title: '전지적 투자 시점', author: '필로스', publisher: 'Arete', category_name: '현대 판타지', tags_info: [{ tag_name: '현대판타지' }, { tag_name: '경영물' }, { tag_name: 'e북' }, { tag_name: '20권이상' }, { tag_name: '연재완결' }], cover: { small: 's', xxlarge: 'https://img.ridicdn.net/cover/2351054927/xxlarge#1' }, desc: '<b>&lt;책소개&gt;</b>\n\n병원에서 내린 선고,<br>시한부 &amp; 인생.' }] });
    check('[책정보] 리디 JSON — 판매용 태그 제외 · <책소개> 머리글 제거 · 표지 해시 제거', ridi[0].image === 'https://img.ridicdn.net/cover/2351054927/xxlarge' && J(ridi[0].genres) === J(['현대 판타지', '경영물']) && ridi[0].desc === '병원에서 내린 선고,\n시한부 & 인생.' && ridi[0].author === '필로스', J(ridi));
    const np = F('parseNovelpiaSearch')({ data: { search_result: [{ novel_no: '455733', novel_name: '판타지에 지구 요리를 풀었다', mem_nick: '미연시깎는노인', novel_thumb: '', novel_thumb_all: '/imagebox/cover/x_ori.file' }, { novel_no: '7', novel_name: '표지 없음', mem_nick: 'a', novel_thumb: '/img/none_user.png' }] } });
    check('[책정보] 노벨피아 검색 JSON — 작가·상세 번호 · 표지 없는 작품은 image 비움', np.length === 2 && np[0].author === '미연시깎는노인' && np[0].detail === 'https://novelpia.com/novel/455733' && /cover/.test(np[0].image) && np[1].image === '', J(np));
    const nd = F('parseNovelpiaDetail')('<div class="synopsis active"><div class="synopsis-story">\n   "제우스?"<br>\n"북벌 &amp; 직전"<br><br>그거, 다 고증인데.\n</div></div><p class="writer-tag"><span class="tag">#판타지</span>\n<span class="tag">#하렘</span><span class="tag">+나만의태그</span></p><p class="writer-tag"><span class="tag">#다른작품</span></p>');
    check('[책정보] 노벨피아 작품 페이지 — 소개 줄바꿈 · 첫 태그 묶음만', nd.desc === '"제우스?"\n"북벌 & 직전"\n\n그거, 다 고증인데.' && J(nd.genres) === J(['판타지', '하렘']), J(nd));
    const kk = F('parseKakaoSearch')({ result: { list: [{ series_id: 50866481, title: '나 혼자만 레벨업', thumbnail: 'w', category_uid: 10, sub_category: '판타지', authors: '현군,장성락,추공' }, { series_id: 48787313, title: '나 혼자만 레벨업', thumbnail: 'a/b', category_uid: 11, sub_category: '판타지', authors: '추공' }, null] } });
    check('[책정보] 카카오페이지 JSON — 웹소설 먼저 · 웹툰은 표지만(작가가 달라 책 정보로 쓰지 않음)', kk.length === 2 && kk[0].author === '추공' && J(kk[0].genres) === J(['판타지']) && /content\/about\?series_id=48787313$/.test(kk[0].detail) && /kid=a\/b&/.test(kk[0].image) && kk[1].author === '' && kk[1].detail === '' && kk[1].comic === true, J(kk));
    const kd = F('parseKakaoDetail')({ result: { description: '첫 줄\r\n둘째 줄', theme_keyword_list: [{ title: '차원이동' }, { title: '헌터' }] } });
    check('[책정보] 카카오페이지 작품 정보 — 소개·키워드', kd.desc === '첫 줄\n둘째 줄' && J(kd.genres) === J(['차원이동', '헌터']));
    const nv = F('parseNaverSearch')('<ul class="lst_list"><li><a href="/novel/detail.series?productNo=3713204" class="pic"><img src="https://comicthumb-phinf.pstatic.net/a/image.JPEG?type=m79" alt="나 혼자만 레벨업"></a><div class="cont"><h3><a href="/novel/detail.series?productNo=3713204">나 혼자만 레벨업 (총 270화/완결)</a></h3><p class="info"><em>9.7</em><span class="author">추공</span></p><p class="dsc">「패왕을 보았다」의 작가 &amp; 추공..</p></div></li><li><a href="/novel/detail.series?productNo=9"><img src="https://ssl.pstatic.net/static/nstore/thumb/noimg_book_79x119.gif" alt="표지 없음"></a></li></ul><ul><li><a href="/other">x</a></li></ul>');
    check('[책정보] 네이버시리즈 검색 — 제목·작가·소개 · 원본 크기 표지 · 기본 그림 제외', nv.length === 2 && nv[0].title === '나 혼자만 레벨업' && nv[0].author === '추공' && nv[0].image === 'https://comicthumb-phinf.pstatic.net/a/image.JPEG' && nv[0].desc === '「패왕을 보았다」의 작가 & 추공..' && /productNo=3713204$/.test(nv[0].detail) && nv[1].image === '', J(nv));
    const nvd = F('parseNaverDetail')('<a href="/novel/categoryProductList.series?categoryTypeCode=genre&genreCode=201">로맨스</a><li class="info_lst"><ul><li><span>완결</span></li><li><span><a href="/novel/x.series?genreCode=202">판타지</a></span></li><li><span>글</span><a>추공</a></li></ul></li><div class="_synopsis">짧은.. <span class="al_r"><a>더보기</a></span></div><div class="_synopsis" style="display:none">전체 소개<br>둘째 줄 <span class="al_r"><a>접기</a></span></div>');
    check('[책정보] 네이버시리즈 작품 페이지 — 전체 소개(더보기·접기 제외) · 이 작품의 장르만', nvd.desc === '전체 소개\n둘째 줄' && J(nvd.genres) === J(['판타지']), J(nvd));
    check('[책정보] 모르는 응답이면 빈 목록 (예외 없음)', [null, {}, { result: null }, { books: 3 }, []].every(x => F('parseMunpiaSearch')(x).length === 0 && F('parseRidiSearch')(x).length === 0 && F('parseNovelpiaSearch')(x).length === 0 && F('parseKakaoSearch')(x).length === 0) && F('parseNaverSearch')('').length === 0 && F('parseNaverDetail')('').desc === '' && F('parseKakaoDetail')(null).desc === '' && F('parseNovelpiaDetail')('').desc === '');
    check('[책정보] 장르 입력 나누기 — 쉼표·#·줄바꿈, 중복·빈 값 제거', J(F('parseGenres')(' 판타지, #회귀 #빙의,,판타지\n대체 역사 ')) === J(['판타지', '회귀', '빙의', '대체 역사']));
    const q = '전지적 독자시점';
    const mixed = [{ title: '전지적 투자 시점', source: '리디' }, { title: '전지적 독자 시점', source: '리디' }, { title: '전지적 독자 시점[개정판]', source: '문피아' }, { title: '전지적 독자 시점', source: '문피아', author: '싱숑' }];
    check('[책정보] 제목이 같은 것 먼저 · 같은 순위는 문피아→노벨피아→리디', J(F('sortBookItems')(mixed, q).map(x => x.source + x.title)) === J(['문피아전지적 독자 시점', '리디전지적 독자 시점', '문피아전지적 독자 시점[개정판]', '리디전지적 투자 시점']));
    const P = (it, t, a) => F('pickExactBook')(it, t, a);
    check('[책정보] 자동 채우기 — 제목이 같을 때만 · 작가를 알면 작가도 같아야 · 작가가 갈리면 안 함',
      P(mixed, q, '')?.source === '문피아' && P(mixed, '전지적', '') === null && P([{ title: '귀환', author: '가', source: '문피아' }, { title: '귀환', author: '나', source: '리디' }], '귀환', '') === null
      && P([{ title: '귀환', author: '가', source: '문피아' }, { title: '귀환', author: '나', source: '리디' }], '귀환', '나')?.source === '리디' && P([{ title: '귀환', author: '가', source: '문피아' }], '귀환', '다') === null);
    const info = { author: '싱숑', genres: ['판타지'], desc: '소개' };
    check('[책정보] 직접 입력한 값은 덮어쓰지 않음 · 앞서 자동으로 넣은 값은 바꿈',
      J(F('planBookFields')({ author: '', genre: '', desc: '' }, {}, info)) === J({ author: '싱숑', genre: '판타지', desc: '소개' })
      && J(F('planBookFields')({ author: '내 작가', genre: '내 장르', desc: '' }, {}, info)) === J({ desc: '소개' })
      && J(F('planBookFields')({ author: '옛', genre: '고침', desc: '옛 소개' }, { author: '옛', genre: '옛 장르', desc: '옛 소개' }, info)) === J({ author: '싱숑', desc: '소개' }));
    const html = readRoot('index.html'), conv = readRoot('convert.js'), cs = readRoot('cover-search.js'), gen = readRoot('epub-gen.js');
    check('[책정보] 화면 — 찾기 버튼·장르·소개 칸(레이블 연결)', /data-action="openCoverModal" data-mode="info"/.test(html) && /for="bookGenre"/.test(html) && /id="bookGenre"/.test(html) && /for="bookDesc"/.test(html) && /<textarea[^>]*id="bookDesc"/.test(html));
    check('[책정보] 초기화·작업 저장·복원에 장르·소개 포함', (conv.match(/\['title','author','series','seriesIdx','bookGenre','bookDesc','pattern'\]/g) || []).length === 4 && /bookGenre:val\('bookGenre'\), bookDesc:val\('bookDesc'\)/.test(conv));
    check('[책정보] 단일·분할·일괄 변환 모두 소개·장르 전달', (conv.match(/description:\(/g) || []).length === 3 && (conv.match(/subjects:/g) || []).length === 3 && /description: *String\(description/.test(gen));
    check('[책정보] 리디는 새 검색 주소 · 문피아 추가 (표지 검색에도)', /ridibooks\.com\/apps\/search\/search\?/.test(cs) && /www\.munpia\.com\/api\/v1\/main\/search\?/.test(cs) && /\['munpia', +fetchMunpiaCover\]/.test(cs) && !/getElementById\('__NEXT_DATA__'\)/.test(cs));
    const wk = readRoot('Claude outputs/cors-proxy-worker-v9.js');
    check('[책정보] Worker v9 — 문피아 검색·표지 허용', /'www\.munpia\.com'/.test(wk) && /'cdn1\.munpia\.com'/.test(wk) && /Worker v9/.test(wk.split('\n')[0]));
  } catch (e) {
    console.error(e); check('[책정보] 모듈 로드', false, String(e && e.stack || e).slice(0, 300));
  }
  if(UPDATE){
    fs.writeFileSync(GOLDEN, JSON.stringify(golden, null, 2) + '\n', 'utf8');
    console.log(`golden.json 갱신: ${fixtures.length}개 픽스처`);
  }
  console.log(`\n통과 ${passed} / 실패 ${failures.length}`);
  failures.forEach(f => console.log('  ✗ ' + f));
  process.exit(failures.length ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
