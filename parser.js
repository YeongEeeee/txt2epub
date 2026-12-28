// ════════════════════════════════════════════════
// parser.js — 텍스트 파싱 및 목차 추출 모듈
// NovelEPUB | TXT → EPUB3
// 
// 의존성: (없음, 순수 함수)
// 내보내는 심볼:
//   escHtml, escAttr, sanitizeLine, renderBodyHtml
//   sortKey, smartSortFiles, extractFileNum
//   PATS, checkTitleWaPattern, checkNDotPattern, bestPat
//   splitChapters, extractChNum
//   detectToc, runTocPipeline, getTocStrictContext (사용자 선택 정규식 3단계 파이프라인)
//   buildChaptersFromTocItems, getCachedChapters
//   previewToc, showSuspiciousToast, autoSplitByInterval
// ════════════════════════════════════════════════

/* global S, Toast, yieldToMain,
   _chaptersCache, _chaptersCacheKey, _fullRawLines,
   renderTocItems, tocTab, fileToText, sampleLines */

'use strict';

// ════════════════════════════════════════════════════════
// ★ 간격 분할 상태 접근자 — window 단일 소유권 보장
// convert.js가 window._autoSplitActive를 먼저 정의하고,
// parser.js는 동일한 window 프로퍼티를 읽고 씁니다.
// ★ 절대로 로컬 let 변수로 섀도잉하지 마세요.
// ════════════════════════════════════════════════════════
// _autoSplitActive 접근 헬퍼 (read/write 모두 window 경유)
function _getAutoSplitActive(){ return window._autoSplitActive===true; }
function _setAutoSplitActive(v){ window._autoSplitActive=!!v; }
// ★ Phase 10: window._autoSplitActive 단일 정의 — 값은 StateManager('convert' 스토어 _autoSplitActive)에 보관
//   core.js(StateManager)는 이 파일 뒤에 로드되지만 접근은 런타임에만 일어나므로 지연 참조로 충분
//   (스토어 생성 전 접근 시 false / 쓰기는 무시)
if(!Object.getOwnPropertyDescriptor(window,'_autoSplitActive')){
  Object.defineProperty(window,'_autoSplitActive',{
    get(){ return typeof _sStore!=='undefined'&&_sStore.get()._autoSplitActive===true; },
    set(v){ if(typeof _sStore!=='undefined') _sStore.set({_autoSplitActive:!!v}); },
    configurable:true,
  });
}

// _autoSplitLines: parser.js 소유, window에도 미러
// (convert.js에서 읽어야 하는 경우 window._autoSplitLines 참조)
// _fullRawLines:   parser.js 소유, window에도 미러

// ★ FIX-07: SUSP_THRESHOLD는 상수 대신 함수로만 사용 — 설정 변경이 즉시 반영됨
// ★ B4/I4: 짧은 챕터 기준 — localStorage + DOM 슬라이더 실시간 반영 (기본값 50자)
function getSuspThreshold(){
  // 1순위: DOM 슬라이더 (설정 페이지에서 드래그 중인 값)
  const slider = typeof document !== 'undefined' && document.getElementById('suspThresholdSlider');
  if(slider) { const v = parseInt(slider.value); if(!isNaN(v) && v > 0) return v; }
  // 2순위: localStorage
  try{ const v = parseInt(localStorage.getItem('novelepub_susp_threshold')||'50',10); return v||50; }catch(e){ return 50; }
}
// ════════════════════════════════════════════════════════════
// ★ HTML 특수문자 이스케이프 유틸리티
//
// 설계 원칙 (#1~#10 전체 반영):
//   #1  Strict Escaping: & → &amp; 1순위 (#2 이중치환 방지)
//   #2  앰퍼샌드 1순위 처리: &amp;lt; 오염 원천 차단
//   #4  웹소설 특수 괄호(【】〔〕≪≫❰❱ 등) 내부 <> 동일 처리
//   #7  정규식 사전 컴파일 (루프 외부 — GC 부하 차단)
//   #8  유령 공백 정규화와 결합 (sanitizeLine에서 처리)
//   #9  목차 타이틀·본문 모두 동일 함수 사용
// ════════════════════════════════════════════════════════════

// ★ #7: 루프 외부 정규식 사전 컴파일
const _RX_AMP  = /&/g;
const _RX_LT   = /</g;
const _RX_GT   = />/g;
const _RX_QUOT = /"/g;
const _RX_APOS = /'/g;

// ★ #5: DOM 기반 안전 이스케이프 백업 폴백
function _escHtmlViaDOM(s){
  try{
    const d=document.createElement('div');
    d.textContent=String(s);
    return d.innerHTML;
  }catch(e){ return String(s); }
}

// ★ escHtml — 주 함수
// 처리 순서: & → &amp; (1순위) → < → &lt; → > → &gt; → " → &quot; → ' → &#39;
// #9: 글로벌 플래그(g)로 한 줄에 여러 번 등장해도 전부 치환 (#9 요구사항)
function escHtml(s){
  if(typeof s!=='string') return '';
  try{
    return s
      .replace(_RX_AMP,  '&amp;')   // #2: 반드시 1순위 — &lt; 재오염 방지
      .replace(_RX_LT,   '&lt;')    // #1: < → &lt;
      .replace(_RX_GT,   '&gt;')    // #1: > → &gt;
      .replace(_RX_QUOT, '&quot;')  // #4: " → &quot;
      .replace(_RX_APOS, '&#39;');  // #4: ' → &#39; (XML 속성 파괴 방지)
  }catch(e){
    // #10: 예외 시 DOM 폴백
    return _escHtmlViaDOM(s);
  }
}
// ── 공통 본문 HTML 변환 함수 (bodyToHtml · bToHtml 통합) ──
// useItalic: 대화/회상 이탤릭 여부 · maxBlank: 연속 빈줄 최대 허용 수
// ════════════════════════════════════════════════════════════
// ★ sanitizeLine — 텍스트 라인 정규화
//
// #8  유령 공백(\r, U+200B, U+FEFF 등) 제거
// #3  태그 오인 방지: <...> 형태는 escHtml이 처리하므로 여기선 XML 제어문자만 제거
// #6  잘못된 엔티티(&undefined; 등) 사전 제거
// #8  EUC-KR 디코딩 후 특수문자 주변 제로너비 공백 제거
// ════════════════════════════════════════════════════════════
// ★ Phase 10: 제거 대상 한 번에 처리 — 제로너비 문자·XML 비허용 제어문자·U+FFFE/FFFF·짝 없는 서로게이트
//   (이전: [\uD800-\uDFFF] 전체 삭제 → 정상 서로게이트 쌍인 이모지·확장 한자까지 사라짐)
//   첫 분기([고위][저위])가 정상 쌍을 먼저 소비하므로 콜백에서 길이 2는 보존, 나머지는 삭제
//   (lookbehind 미사용 — Safari 16.4 미만 구문 오류 방지)
const _RX_SANITIZE=/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\u200B\u200C\u200D\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF\uD800-\uDFFF]/g;
function sanitizeLine(s){
  if(typeof s!=='string') return '';
  // U+00AD soft hyphen → em dash (대화 표시)
  s=s.replace(/\u00ad/g,'\u2014');
  // ★ Phase 10: NBSP(U+00A0)는 '공백'이므로 일반 공백으로 (이전: 삭제 → '단어 단어'가 '단어단어'로 붙음)
  s=s.replace(/\u00A0/g,' ');
  // ★ B-FIX-10: 제로너비 문자는 '' 로 제거 (예: "스킬이름<ZWS>표시" → "스킬이름표시")
  // XML 1.0 비허용 제어문자 · U+FFFE/FFFF · 짝 없는 서로게이트 제거 (정상 쌍은 보존)
  s=s.replace(_RX_SANITIZE, m=>m.length===2?m:'');
  // 후행 공백 제거
  return s.trimEnd();
}

// ★ Phase 10: 웹에서 긁어온 TXT의 HTML 엔티티(&amp; &lt; &#39; &nbsp; …)를 문자로 되돌린 뒤 escHtml 1회 적용
//   (이전: 엔티티가 하나라도 있으면 줄 전체 이스케이프를 건너뜀 → 같은 줄의 날것 '<'가 XHTML에 그대로 들어가
//    리더기에서 챕터 전체가 파싱 오류)
const _RX_ENTITY=/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/g;
const _NAMED_ENTITY={amp:'&',lt:'<',gt:'>',quot:'"',apos:'\'',nbsp:' '};
function _decodeHtmlEntities(s){
  if(typeof s!=='string'||s.indexOf('&')<0) return s;
  return s.replace(_RX_ENTITY,(m,dec,hex,name)=>{
    if(name) return _NAMED_ENTITY[name];
    const cp=dec!=null?parseInt(dec,10):parseInt(hex,16);
    // 무효 코드포인트(0·서로게이트·범위 밖)는 원문 유지 → escHtml이 &amp;로 안전 처리
    if(!cp||cp>0x10FFFF||(cp>=0xD800&&cp<=0xDFFF)) return m;
    return String.fromCodePoint(cp);
  });
}

// ════════════════════════════════════════════════════════════
// ★ renderBodyHtml — 본문 텍스트 → XHTML body HTML 변환
//
// 파이프라인: sanitizeLine → escHtml → <p> 래핑
// #1  escHtml이 모든 < > & " ' 를 이스케이프 — 순서 보장
// #5  이중 이스케이프 방지: 엔티티(&lt; 등)를 먼저 문자로 복원한 뒤 escHtml 1회 (Phase 10)
// #8  charCount(글자수)는 이스케이프 전 원본 기준 계산 (독립성 유지)
// #10 예외 격리: 챕터 전체 깨짐 방지 try-catch
// ════════════════════════════════════════════════════════════

// ★ Phase 10: renderBodyHtml은 메인 스레드·EPUB Worker 공용 단일 소스
//   epub-gen.js _buildWorkerSrc()가 toString()으로 Worker에 이식 — 외부 심볼은
//   escHtml·_escHtmlViaDOM·sanitizeLine·_decodeHtmlEntities와 _RX_* 상수만 참조할 것
//   (이전: Worker에 손으로 복사한 문자열 사본이 있었고, 그 사본의 정규식 오타(\\u226a)로
//    '2층 [창고]'처럼 숫자로 시작해 ]로 끝나는 본문 줄이 시스템 메시지 스타일이 됨)
const _RX_SYSMSG_OPEN  = /^(?:【|〔|\[|≪|❰)/;
const _RX_SYSMSG_CLOSE = /(?:】|〕|\]|≫|❱)\s*$/;
const _RX_FLASHBACK    = /^[-\u2014\u2012\u2013─]/;
// ★ Phase 13: 장면 구분선 — '* * *', '***', '◇◇◇', '----', '═══', '~~~' 같은 줄 (기호만으로 된 줄)
//   이전: '----'·'───'은 _RX_FLASHBACK에 걸려 회상 이탤릭 문단이 됨
const _RX_SCENE        = /^(?:(?:[*＊◇◆○●☆★◈※♤♧♡♢]\s*){1,7}|(?:[-=─━═~_·•]\s*){3,})$/;

function renderBodyHtml(body, {useItalic=true, maxBlank=2, removeBlankLines=false, sceneBreak=false}={}){
  // #10: 예외 격리 — 이 함수가 실패해도 원본 텍스트로 폴백
  try{
    // ★ Phase 10: 문자열 += 대신 배열 join (긴 챕터에서 중간 문자열 생성 감소)
    const out=[];
    let blankRun=0;
    // CRLF → LF 정규화
    const rawLines=body.replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n');

    // ★ Part2: 본문 공백 최적화 전처리
    // removeBlankLines=true: 3줄+ 연속 빈줄 → maxBlank줄로 압축
    // 정규식 치환 대신 라인 배열 순회로 구현 — Backtracking 부하 없음
    let lines;
    if(removeBlankLines){
      lines=[];
      let blankCount=0;
      // maxBlank가 1이면 연속 빈줄을 최대 1줄로, 2이면 최대 2줄로 압축
      const blankLimit = Math.max(1, maxBlank-1); // 실제 허용 연속 빈줄 수
      for(const l of rawLines){
        const isEmpty=!l.trim();
        if(isEmpty){
          blankCount++;
          // blankLimit 초과분은 버림 (연속 빈줄 압축)
          if(blankCount<=blankLimit) lines.push(l);
        } else {
          blankCount=0;
          lines.push(l);
        }
      }
      // ★ Part2 GC: 원본 배열 참조 해제 (대용량 소설 메모리 정체 방지)
      rawLines.length=0;
    } else {
      lines=rawLines;
    }

    for(const line of lines){
      // #8: 엔티티 복원 → sanitizeLine(유령 공백·제어문자 제거) → escHtml 1회 (이중 이스케이프·날것 '<' 모두 방지)
      const t=sanitizeLine(_decodeHtmlEntities(line)).trim();

      if(!t){
        blankRun++;
        if(blankRun < maxBlank) out.push('<p>&#160;</p>\n');
        continue;
      }
      blankRun=0;

      // ★ Phase 13: 장면 구분선 → <hr class="scene"/> (리더기에서 여백·기호로 표시, CSS는 buildCss)
      if(sceneBreak&&_RX_SCENE.test(t)){
        out.push('<hr class="scene"/>\n');
        continue;
      }

      const escaped = escHtml(t);

      if(useItalic&&_RX_FLASHBACK.test(t)){
        // 회상/대사 이탤릭 — 전체 이스케이프 후 em 태그 래핑
        out.push('<p class="noindent"><em class="flashback">'+escaped+'</em></p>\n');
      } else if(_RX_SYSMSG_OPEN.test(t)&&_RX_SYSMSG_CLOSE.test(t)){
        // ★ #4: 웹소설 상태창/스킬창 — 시스템 메시지 스타일
        // 여는·닫는 특수 괄호 쌍이 모두 있을 때만 sysmsg 처리
        out.push('<p class="noindent sysmsg"><em>'+escaped+'</em></p>\n');
      } else {
        out.push('<p>'+escaped+'</p>\n');
      }
    }
    return out.join('');
  }catch(err){
    // #10: 예외 격리 폴백 — 원본을 escHtml만 적용해서 반환
    console.warn('[renderBodyHtml] 예외 발생, 안전 폴백 적용:', err);
    try{
      return String(body||'').split('\n').map(l=>{
        const t=sanitizeLine(_decodeHtmlEntities(l)).trim();
        return t ? '<p>'+escHtml(t)+'</p>\n' : '';
      }).join('');
    }catch(e2){
      // 최후 폴백: 원본 텍스트를 escHtml 처리 후 단일 p로 반환
      return '<p>'+escHtml(String(body||''))+'</p>\n';
    }
  }
}
// handleCustomFont → settings.js (customFontName/customFontFace 전역 상태 소유)

// showResultStats → convert.js에 정의됨 (result-stat-card 클래스 사용, 중복 제거)

// ── 스마트 파일 정렬 키 ──
// 연재 소설 특성: 001화, 1화, 1-2화, EP.001, Chapter 1 등 다양한 번호 패턴
function sortKey(name){
  const stem=name.replace(/\.[^.]+$/,'');
  // 숫자 추출: 파일명에서 첫 번째 등장하는 숫자 블록을 주 정렬 키로
  const parts=stem.split(/(\d+)/);
  return parts.map((p,i)=>{
    if(isNaN(p)||p==='') return p.toLowerCase();
    // 숫자는 zero-pad 10자리로 비교 (자연 정렬)
    return '\uffff'+parseInt(p).toString().padStart(10,'0');
  });
}

// 소설 연재 특화 스마트 정렬
// 우선순위: ① 화번호(숫자) → ② 파일명 사전순
function smartSortFiles(files){
  return [...files].sort((a,b)=>{
    // 파일명에서 첫 번째 숫자 추출
    const numA=extractFileNum(a.name);
    const numB=extractFileNum(b.name);
    // 둘 다 숫자 있으면 숫자 비교
    if(numA!==null&&numB!==null) return numA-numB;
    // 숫자 없으면 sortKey 기준 사전순
    const ka=sortKey(a.name), kb=sortKey(b.name);
    return ka<kb?-1:ka>kb?1:0;
  });
}

// 파일명에서 대표 번호 추출
// "001화_제목.txt" → 1, "EP.023_제목.txt" → 23, "제목_123.txt" → 123
function extractFileNum(name){
  const stem=name.replace(/\.txt$/i,'');
  // 화번호 패턴 우선
  let m=stem.match(/^(\d+)화/)||stem.match(/^(\d+)\s*[-._]/)||
         stem.match(/(?:EP|Ch|Chapter|화)[\.\s]*(\d+)/i)||
         stem.match(/^(\d+)/)||stem.match(/(\d+)/);
  return m?parseInt(m[1]):null;
}

// ══════════════════════════════════════════
// 🖥️ Module: VirtualScroll
// 대용량 텍스트를 스크롤 위치 기반으로 가변 렌더링
// main.js보다 먼저 로드되어도 독립 동작 보장
// ══════════════════════════════════════════
/* createVirtualScroll — ui-state.js 단일 정의 (★ 이전 parser.js 폴백 사본은 ui-state.js 로드 시 항상 덮어써져 실행되지 않는 코드였음) */


// ════════════════════════════════════════════════════════════════════════
// 📌 PATS — 챕터 감지 정규식 패턴 집합
//
// ⚠️ ReDoS 방어 설계 원칙 (전 패턴 공통 적용)
//   1. 줄 앞에 반드시 ^ 앵커 — 전체 줄 미매칭 시 O(1)로 즉시 실패(fail-fast)
//   2. .*/.+ 수량자를 독립 그룹 끝 꼬리 위치에만 허용 — 절대 중첩 금지
//      ✅ 안전: /^키워드(?:\s*.+)?$/  (꼬리 단 한 곳에만 .+)
//      ❌ 위험: /^(.+화)+.+$/        (중첩 수량자 → 지수 백트래킹)
//   3. 문자 클래스 [一-龥]처럼 범위가 큰 것은 필요한 목록으로 명시
//   4. 숫자 파트: \d+ 는 단독 사용 — (\d+)+ 형태 금지
//   5. 꼬리 제목 허용자 (?:\s*[^\r\n]{0,80})? 를 .* 대신 사용
//      — 최대 80자로 상한을 고정해 백트래킹 폭발 원천 차단
//
// 📐 구성 규칙
//   • 기존 48종 패턴은 원래 순서·내용 그대로 100% 유지 (★ 기존 표시)
//   • 신규 패턴은 각 그룹 끝에 추가 (★ 신규 표시)
//   • 꼬리 허용자는 (?:\s*[^\r\n]{0,80})? 를 각 정규식에 직접 기입 (ReDoS-safe tail)
// ════════════════════════════════════════════════════════════════════════

const PATS=[
  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 1: 최우선 — 명확한 형식
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: [EP.001] / [EP.1] — 대괄호+EP+점+숫자 형식
  // 예) "[EP.001] 새벽의 검사"
  [/^\[(?:EP|Ep|ep)\.\d+\](?:\s*.+)?$/,               '[EP.N] 형식'],

  // ★ 기존: [Prologue] / [프롤로그] 등 특수 키워드 대괄호 형식
  // 예) "[Prologue] 시작"  "[외전] 번외편"
  [/^\[(?:Prologue|Epilogue|Side|Extra|프롤로그|에필로그|외전)(?:\s*.+)?\](?:\s*.+)?$/i, '[Prologue] 형식'],

  // ★ 기존: [ 파일명.txt ] — 다중 파일 병합 시 삽입되는 파일명 구분자
  // 예) "[ 0001_어떤소설.txt ]"
  [/^\[\s*.+\.txt\s*\]\s*$/i,                         '[ 파일명.txt ] 형식'],

  // ★ 기존: 001  제목 (영어 zero-pad + 2칸 이상 공백 + 제목)
  // 예) "001  서막"  "0023  제목"
  [/^\d{3,6}\s{2,}.+$/,                               'NNN  제목 형식 (zero-pad)'],

  // ★ 기존: 〈N화〉 / <N화> 꺽쇠 형식
  // 예) "〈1화〉 어둠의 서막"  "<12화>"
  [/^[〈<]\s*\d+\s*화\s*[〉>](?:\s*.+)?$/i,           '〈N화〉 꺽쇠 형식'],

  // ★ 신규: 【N화】 전각 대괄호 꺽쇠 형식 (문피아 등에서 자주 등장)
  // 예) "【1화】" "【001화】어둠의 서막"
  [/^【\s*\d+\s*화\s*】(?:\s*[^\r\n]{0,80})?$/,       '【N화】 전각 대괄호 형식'],

  // ★ 신규: ◆ N화 / ● N화 등 특수문자+숫자+화 조합 (시리즈·카카오페이지 일부)
  // 예) "◆ 1화" "● 12화 타이틀"
  [/^[◆●◇○■□▶▷►◀◁★☆♠♦♣♥]\s*\d+\s*화(?:\s*[^\r\n]{0,80})?$/, '특수문자+N화 형식'],

  // ★ 신규: (N화) / (N장) 소괄호 형식
  // 예) "(1화)" "(제12화) 어둠의 서막"
  [/^\(\s*제?\s*\d+\s*[화장]\s*\)(?:\s*[^\r\n]{0,80})?$/, '(N화) 소괄호 형식'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 2: 화/장 번호 계열 (핵심)
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: 제N화 / 제 N 화 (공백 유연)
  // 예) "제1화" "제 12 화 - 타이틀"
  [/^제\s*\d+\s*화(?:\s*.+)?$/,                       '제N화 형식'],

  // ★ 기존: 제N장 / 제 N 장
  // 예) "제1장" "제 3 장 어둠"
  [/^제\s*\d+\s*장(?:\s*.+)?$/,                       '제N장 형식'],

  // ★ 기존: 제一화 / 第一章 등 한자 숫자 혼용
  // 예) "제一화" "第三章 서막"
  [/^제\s*[一二三四五六七八九十百千\d]+\s*[화장話章](?:\s*.+)?$/, '제N화/장 (한자 번호)'],

  // ★ 기존: N화 단독
  // 예) "1화" "120화 어둠의 기사"
  [/^\d+화(?:\s*.+)?$/,                               'N화 형식'],

  // ★ 기존: N장 단독
  // 예) "1장" "5장 결말"
  [/^\d+장(?:\s*.+)?$/,                               'N장 형식'],

  // ★ 기존: [N화] / [제N화] 대괄호 형식
  // 예) "[1화]" "[제12화] 제목"
  [/^\[\s*제?\s*\d+\s*화\s*\](?:\s*.+)?$/,            '[N화] 대괄호 형식'],

  // ★ 기존: [N장] / [제N장] 대괄호 형식
  // 예) "[1장]" "[제3장]"
  [/^\[\s*제?\s*\d+\s*장\s*\](?:\s*.+)?$/,            '[N장] 대괄호 형식'],

  // ★ 기존: #N화 / N화 통합 (#해시태그 포함)
  // 예) "#1화" "제3화" "1화 - 서막"
  [/^#?(?:제\s*)?\d+\s*화(?:\s*.+)?$/i,               '화 번호 (#N화 포함)'],

  // ★ 기존: N화. 제목 (리디북스 스타일)
  // 예) "1화. 어둠의 시작"
  [/^\d+화\.\s*.+$/,                                  '화. 제목 (리디북스형)'],

  // ★ 기존: === [제N화] === 구분선 스타일
  // 예) "==[제1화]==" "====[제12화]"
  [/^={2,}\s*\[제\s*\d+\s*화\]\s*={0,}$/i,            '=== [제N화] ==='],

  // ★ 신규: N화 앞에 0-패딩 허용 (001화, 0001화 등) — 노벨피아·조아라
  // 예) "001화" "0023화 제목" (기존 \d+화 패턴에서 이미 처리되나,
  //     zero-pad 명시적 패턴으로 가중치 우선화)
  [/^0+\d+화(?:\s*[^\r\n]{0,80})?$/,                  '001화 zero-pad 형식'],

  // ★ 신규: N화-N화 연속 범위 형식 (연재분 묶음)
  // 예) "1화~3화" "11화 - 13화" "001-003화"
  [/^\d+화?\s*[-~]\s*\d+화(?:\s*[^\r\n]{0,80})?$/,    'N화~N화 범위 형식'],

  // ★ 신규: 시즌N N화 / S2 1화 (시즌제 웹소설 — 시리즈·카카오)
  // 예) "시즌2 1화" "S2 12화 서막"
  [/^(?:시즌\s*\d+|S\d+)\s+\d+화(?:\s*[^\r\n]{0,80})?$/, '시즌N N화 형식'],

  // ★ 신규: 제N편 (편 단위 분류 — 단행본·문학 계열)
  // 예) "제1편" "제 3 편 결말부"
  [/^제\s*\d+\s*편(?:\s*[^\r\n]{0,80})?$/,            '제N편 형식'],

  // ★ 신규: N편 단독
  // 예) "1편" "3편 어둠"
  [/^\d+편(?:\s*[^\r\n]{0,80})?$/,                    'N편 형식'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 3: 챕터/파트 계열
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: Chapter N / Part N / Ch.N 영문 챕터
  // 예) "Chapter 1" "Part 12 The Dark" "Ch.3"
  [/^(?:chapter|part|ch)\.?\s*\d+(?:\s*.+)?$/i,       'Chapter/Part'],

  // ★ 기존: EP.N / Ch.N / Scene N / Act N
  // 예) "EP.001" "Scene 3" "Act IV"
  [/^(?:EP|Ch|Scene|Act)\.?\s*\d+(?:\s*.+)?$/i,       'EP/Ch/Scene N'],

  // ★ 기존: N부 M화 / N부 프롤로그
  // 예) "1부 1화" "2부 프롤로그"
  [/^[1-9]부\s+(?:\d+화|프롤로그)(?:\s*.+)?$/,         'N부 M화'],

  // ★ 기존: S1E01 TV 에피소드 형식
  // 예) "S1E01" "S2E12 제목"
  [/^S\d+E\d+(?:\s*.+)?$/i,                           'S1E01 형식'],

  // ★ 신규: CHAPTER ONE / PART TWO — 영문 문자 서수 (대/소문자 통합)
  // 예) "CHAPTER ONE" "Chapter Two - The Darkness" "chapter three"
  // ReDoS 방어: 문자 서수를 고정 목록으로 제한 (.*없이 대체자만)
  [/^(?:chapter|part|ch)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*[^\r\n]{0,60})?$/i, 'Chapter One 문자 서수'],

  // ★ 신규: Chap.N / CHAP.N / chap N (약어 변형 대응)
  // 예) "Chap.1" "CHAP.12 - The Start"
  [/^chap\.?\s*\d+(?:\s*[^\r\n]{0,80})?$/i,           'Chap.N 약어 형식'],

  // ★ 신규: Book N / Book One — 단행본 권/편 구분
  // 예) "Book 1" "Book One: The Beginning"
  [/^book\s+(?:\d+|One|Two|Three|Four|Five)(?:\s*[^\r\n]{0,80})?$/i, 'Book N 형식'],

  // ★ 신규: Nst/Nd/Rd/Th Story — 영문 서수 이야기 형식
  // 예) "1st Story" "2nd Episode" "3rd Chapter"
  [/^\d+(?:st|nd|rd|th)\s+(?:story|episode|chapter|part|tale)(?:\s*[^\r\n]{0,80})?$/i, 'Nst Story 서수 형식'],

  // ★ 신규: Volume N / Vol.N — 단행본 볼륨 형식
  // 예) "Volume 1" "Vol.12" "Vol. 3 - 어둠의 계곡"
  [/^vol(?:ume)?\.?\s*\d+(?:\s*[^\r\n]{0,80})?$/i,    'Volume N 형식'],

  // ★ 신규: Part I / Part II / Part III — 로마 숫자 파트 (단행본·해외 번역)
  // ReDoS 방어: 로마 숫자 최대 39(XXXIX)까지만 허용하는 유한 목록 사용
  [/^(?:part|section|book)\s+(?:I{1,3}|IV|VI{0,3}|IX|X{1,3}|XI{0,3}|XIV|XV|XVI{0,3}|XIX|XX{0,3}|XXX(?:I{0,3}|V|VI{0,3}|IX)?)(?:\s*[^\r\n]{0,80})?$/i, 'Part I 로마 숫자 형식'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 4: 특수 키워드 (비숫자 예외 챕터)
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: 서장 (소설 첫 장)
  [/^서장(?:\s*.+)?$/,                                 '서장'],
  // ★ 기존: 종장 (소설 마지막 장)
  [/^종장(?:\s*.+)?$/,                                 '종장'],
  // ★ 기존: 서문
  [/^서문(?:\s*.+)?$/,                                 '서문'],
  // ★ 기존: 서론
  [/^서론(?:\s*.+)?$/,                                 '서론'],
  // ★ 기존: 프롤로그 / 프롤
  [/^(?:프롤로그|프롤)(?:\s*.+)?$/i,                   '프롤로그'],
  // ★ 기존: 에필로그 / 에필
  [/^(?:에필로그|에필)(?:\s*.+)?$/i,                   '에필로그'],
  // ★ 기존: 외전
  [/^외전(?:\s*.+)?$/,                                 '외전'],
  // ★ 기존: 번외
  [/^번외(?:\s*.+)?$/,                                 '번외'],
  // ★ 기존: 후기
  [/^후기(?:\s*.+)?$/,                                 '후기'],
  // ★ 기존: 작가 후기
  [/^작가\s*후기(?:\s*.+)?$/,                          '작가 후기'],
  // ★ 기존: 작가의 말
  [/^작가의\s*말(?:\s*.+)?$/,                          '작가의 말'],
  // ★ 기존: 작가 노트
  [/^작가\s*노트(?:\s*.+)?$/,                          '작가 노트'],
  // ★ 기존: prologue/epilogue/afterword/author's note 영문
  [/^(?:prologue|epilogue|afterword|author.?s?\s*note)(?:\s*.+)?$/i, '영문 특수 키워드'],

  // ★ 신규: 막간 (챕터 사이 짧은 삽화)
  // 예) "막간" "막간 - 두 사람의 이야기"
  [/^막간(?:\s*[^\r\n]{0,80})?$/,                      '막간'],

  // ★ 신규: 인터루드 / Interlude (영문 막간)
  // 예) "인터루드" "Interlude 1" "Interlude - 그날의 기억"
  [/^(?:인터루드|interlude)(?:\s*[^\r\n]{0,80})?$/i,   '인터루드/Interlude'],

  // ★ 신규: 간주 / 幕間 (일본어 번역 소설에서 막간 표기)
  // 예) "간주" "幕間" "幕間 - 그녀의 선택"
  [/^(?:간주|幕間)(?:\s*[^\r\n]{0,80})?$/,             '간주/幕間'],

  // ★ 신규: 공지 / 안내 / 작가의 글 (플랫폼 공지 구분)
  // 예) "공지" "공지사항" "작가의 글"
  [/^(?:공지|공지사항|작가의\s*글|작가\s*공지)(?:\s*[^\r\n]{0,80})?$/, '공지/작가의 글'],

  // ★ 신규: 설정집 / 일러스트 / 캐릭터 소개 (부록류)
  // 예) "설정집" "일러스트" "캐릭터 소개"
  [/^(?:설정집|일러스트|캐릭터\s*소개|등장인물|세계관\s*설정)(?:\s*[^\r\n]{0,80})?$/, '설정집/일러스트 부록'],

  // ★ 신규: 특별편 / 스페셜 / 단편 (단독 단편·특집)
  // 예) "특별편" "스페셜" "단편 - 그날의 기억"
  [/^(?:특별편|스페셜|단편|외전\s*\d*)(?:\s*[^\r\n]{0,80})?$/, '특별편/스페셜/단편'],

  // ★ 신규: Side Story N / Extra N 영문 외전 형식
  // 예) "Side Story 1" "Extra Chapter" "Bonus Episode"
  [/^(?:side\s*story|extra\s*(?:chapter|episode)?|bonus\s*(?:chapter|episode)?)(?:\s*\d*)?(?:\s*[^\r\n]{0,80})?$/i, 'Side Story/Extra 영문 외전'],

  // ★ 신규: 첫 번째 이야기 / 두 번째 장 — 한국어 서수 표현
  // 예) "첫 번째 이야기" "두 번째 장"
  // ReDoS 방어: 서수 목록을 고정 교체자로 열거 (.*없이 bounded)
  [/^(?:첫|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*번째\s*(?:이야기|장|화|편|챕터)(?:\s*[^\r\n]{0,60})?$/, '첫 번째 이야기 서수형'],

  // ★ 신규: 제 일 장 / 제 이 화 — 한자 문자 서수 한글 표기
  // 예) "제 일 장" "제이화"
  // ReDoS 방어: 문자 숫자 고정 목록
  [/^제\s*(?:일|이|삼|사|오|육|칠|팔|구|십)\s*[화장편](?:\s*[^\r\n]{0,60})?$/, '제 일/이/삼 화 한글 서수'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 5: 숫자+점 형식
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: N. 제목 (긴 번호용)
  // 예) "1. 서막" "12. 어둠의 계곡"
  [/^\d+\.\s+.{1,60}$/,                               'N. 제목'],

  // ★ 기존: #N. 제목
  // 예) "#1. 서막"
  [/^#\d+\.\s+.{1,60}$/,                              '#N. 제목'],

  // ★ 신규: N) 제목 — 소괄호 닫음+공백+제목 형식 (일부 단행본)
  // 예) "1) 서막" "12) 어둠의 시작"
  [/^\d+\)\s+[^\r\n]{1,60}$/,                         'N) 제목 형식'],

  // ★ 신규: 01. 제목 / 001. 제목 — zero-pad 점 형식
  // 예) "01. 서막" "001. 어둠"
  [/^0+\d+\.\s+[^\r\n]{1,60}$/,                       '01. zero-pad 점 형식'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 6: 제목 형식 (장식·기호형)
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: 소설제목(숫자) — 소설 이름 + 괄호 숫자
  // 예) "어둠의 기사(1)" "드래곤 헌터(123)"
  [/^.{1,60}\s*\(\d+\)\s*$/,                          '소설제목(숫자)'],

  // ★ 기존: 제N장 / 第N章 한자 장 번호
  // 예) "第1章 서막"
  [/^(?:제\s*\d+\s*장|第\s*\d+\s*章)(?:\s*.+)?$/,     '장 번호'],

  // ★ 기존: 【제목】 타이틀 형식
  // 예) "【서막】" "【어둠의 기사】"
  [/^【.+】.*$/,                                       '타이틀【】'],

  // ★ 기존: # 제목 (Markdown H1/H2/H3)
  // 예) "# 1장" "## Chapter 1"
  [/^#{1,3}\s*.+$/,                                   '# 제목 (Markdown)'],

  // ★ 기존: 특수문자 시작 제목 (■▶◆● 등)
  // 예) "■ 1화" "★ 서막"
  [/^[■▶◆●►▷◇★☆]\s*.{2,40}$/,                        '특수문자 제목'],

  // ★ 기존: 第N章/話 한자 장/화 형식
  // 예) "第1章" "第三話" "第12話 서막"
  [/^第\s*[\d一二三四五六七八九十百千]+\s*[章話话](?:\s*.+)?$/, '한자 장/화 형식'],

  // ★ 신규: 第N幕 / 第N節 — 한자 막/절 형식 (희곡·단행본 번역)
  // 예) "第1幕" "第三節 어둠의 시작"
  [/^第\s*[\d一二三四五六七八九十百千]+\s*[幕節](?:\s*[^\r\n]{0,80})?$/, '第N幕/節 한자 막/절'],

  // ★ 신규: ≪N화≫ / 《N화》 — 겹낫표 형식 (일부 번역 소설)
  // 예) "≪1화≫" "《12화》 어둠의 서막"
  [/^[≪《]\s*\d+\s*화\s*[≫》](?:\s*[^\r\n]{0,80})?$/, '≪N화≫ 겹낫표 형식'],

  // ★ 신규: 「N화」 / 『N화』 — 일본식 낫표 형식 (번역 웹소설)
  // 예) "「1화」" "『12화』 서막"
  [/^[「『]\s*\d+\s*화\s*[」』](?:\s*[^\r\n]{0,80})?$/, '「N화」 낫표 형식'],


  // ════════════════════════════════════════════════════════════════
  // ★ 기존 그룹 7: 기타 형식
  // ════════════════════════════════════════════════════════════════

  // ★ 기존: EP./Chapter/Scene 등으로 시작하는 줄
  // 예) "EP.001" "Chapter12"
  [/^(?:EP|제|Chapter|Ch|디|Scene|Prologue)\.?\s*\d+/i,'EP/Ch/Scene N 시작'],

  // ★ 기존: N. 제목 (짧은 번호 1~3자리)
  [/^\d{1,3}\.\s*.+$/,                                'N. 제목 (짧은 번호)'],

  // ★ 기존: N권 형식
  // 예) "1권" "12권 어둠의 시대"
  [/^\d+권(?:\s*.+)?$/,                               'N권 형식'],

  // ★ 기존: 제목+구분선 (=== 또는 ---로 끝나는 형식)
  // 예) "서막===" "어둠---"
  [/^.*[=\-]{3,}$/,                                   '제목+구분선(===,--)'],

  // ★ 기존: * N * / --- N --- 구분자 사이 숫자
  // 예) "*** 1화 ***" "--- 12 ---"
  [/^[\*\-─]+\s*\d+화?\s*[\*\-─]+$/,                 '* N * 구분자'],

  // ★ 기존: 시즌 N화 (기존 버전)
  // 예) "시즌1 1화" "1화"
  [/^(?:시즌\s*\d+\s+)?\d+화(?:\s*.+)?$/,             '시즌 N화'],

  // ★ 기존: (외전) / (번외) / (특별편) / (side) / (bonus)
  // 예) "(외전)" "(side)"
  [/^\((?:외전|번외|특별편|side|bonus)\)/i,            '(외전/번외) 형식'],

  // ★ 기존: 〈N화〉 / EP.N / N화 / N 줄 시작 통합 (꺽쇠/EP/숫자)
  // 예) "〈1화〉..." "EP.001..." "1화..." "12..."
  [/^(?:\s?〈\s?\d+화\s?〉|EP\.\d+|(?=\d+화)\d+화|\d+).*/, '줄 시작 통합 (꺽쇠/EP/숫자)'],

  // ★ 신규: - N - / — N — 대시 사이 숫자 구분자 (단행본 챕터 구분)
  // 예) "- 1 -" "— 12 —"
  // ReDoS 방어: 대시 구체적 문자 클래스로 고정
  [/^[-─—]{1,3}\s*\d+\s*[-─—]{1,3}$/,               '- N - 대시 구분자'],

  // ★ 신규: ─── 제목 ─── 구분선+제목 샌드위치 형식
  // 예) "─── 서막 ───"  "=== 어둠의 시작 ==="
  // ReDoS 방어: 제목 부분 최대 60자 고정 (.{1,60})
  [/^[-─=]{2,}\s*[^\r\n]{1,60}\s*[-─=]{2,}$/,        '─── 제목 ─── 샌드위치'],

  // ★ 신규: <N> / [N] / {N} — 괄호 단독 숫자 (단순 번호 구분자)
  // 예) "<1>" "[12]" "{3}"
  // ReDoS 방어: \d{1,6}으로 숫자 길이 고정
  [/^(?:<\d{1,6}>|\[\d{1,6}\]|\{\d{1,6}\})$/,        '<N> 괄호 단독 숫자'],
];

// N. 제목 패턴: 줄 간격 필터 포함 (본문 내 번호 목록과 구별)
// 앞뒤 줄 간격이 모두 minGap 이상인 것만 챕터로 인정
function checkTitleWaPattern(lines, minGap=50){
  const rx=/^.{2,15}\s+\d+화$/;
  const matched=[];
  const positions=[];
  lines.forEach((l,i)=>{if(l.trim()&&rx.test(l.trim())){matched.push({i,t:l.trim()});positions.push(i);}});
  if(matched.length<3) return {cnt:0,rx:null};
  const real=matched.filter(({i},j)=>{
    const pg=i-((positions[j-1]!=null?positions[j-1]:-999));
    const ng=((positions[j+1]!=null?positions[j+1]:i+999))-i;
    return Math.min(pg,ng)>=minGap;
  });
  if(real.length<3) return {cnt:0,rx:null};
  return {cnt:real.length, rx:/^.{2,15}\s+\d+화$/};
}

function checkNDotPattern(lines, minGap=50){
  const rx=/^\d+\.\s+.{1,60}$/;
  const matched=[];
  const positions=[];
  lines.forEach((l,i)=>{if(l.trim()&&rx.test(l.trim())){matched.push({i,t:l.trim()});positions.push(i);}});
  if(matched.length<3) return {cnt:0,rx:null};
  const real=matched.filter(({i},j)=>{
    const pg=i-((positions[j-1]!=null?positions[j-1]:-999));
    const ng=((positions[j+1]!=null?positions[j+1]:i+999))-i;
    return Math.min(pg,ng)>=minGap;
  });
  if(real.length<3) return {cnt:0,rx:null};
  const firstNum=parseInt(real[0].t.match(/^(\d+)\./)[1]);
  if(firstNum>5) return {cnt:0,rx:null};
  return {cnt:real.length, rx:/^\d+\.\s+.{1,60}$/};
}

// ─────────────────────────────────────────
// 특수 키워드 우선순위 그룹 (별도 관리)
// 에필로그·외전·작가 후기 등은 패턴 감지 여부와 무관하게 항상 목차로 인식
// splitChapters에서 bestPat 결과와 OR 결합되어 최종 rx에 항상 포함됨
// ─────────────────────────────────────────
const KEYWORD_PATS=[
  // ★ 기존: 프롤로그/프롤
  /^(?:프롤로그|프롤)(?:\s*.+)?$/i,
  // ★ 기존: 에필로그/에필
  /^(?:에필로그|에필)(?:\s*.+)?$/i,
  // ★ 기존: 외전
  /^외전(?:\s*.+)?$/,
  // ★ 기존: 번외
  /^번외(?:\s*.+)?$/,
  // ★ 기존: 후기
  /^후기(?:\s*.+)?$/,
  // ★ 기존: 작가 후기
  /^작가\s*후기(?:\s*.+)?$/,
  // ★ 기존: 작가의 말
  /^작가의\s*말(?:\s*.+)?$/,
  // ★ 기존: 작가 노트
  /^작가\s*노트(?:\s*.+)?$/,
  // ★ 기존: side story / side episode / special episode (영문)
  /^(?:side\s*story|side\s*episode|special\s*episode)(?:\s*.+)?$/i,
  // ★ 기존: prologue / epilogue / afterword / author's note (영문)
  /^(?:prologue|epilogue|afterword|author.?s?\s*note)(?:\s*.+)?$/i,
  // ★ 기존: 서장
  /^서장(?:\s*.+)?$/,
  // ★ 기존: 종장
  /^종장(?:\s*.+)?$/,
  // ★ 기존: 서문
  /^서문(?:\s*.+)?$/,

  // ★ 신규: 막간 / 인터루드 — 챕터 사이 짧은 삽화 (항상 인식)
  // 예) "막간" "인터루드" "Interlude"
  /^(?:막간|인터루드|interlude)(?:\s*[^\r\n]{0,80})?$/i,

  // ★ 신규: 공지 / 공지사항 — 플랫폼 공지를 챕터로 인식
  // 예) "공지" "공지사항 - 연재 일정 변경"
  /^(?:공지|공지사항)(?:\s*[^\r\n]{0,80})?$/,

  // ★ 신규: 설정집 / 일러스트 / 캐릭터 소개 (부록류 항상 인식)
  /^(?:설정집|일러스트|캐릭터\s*소개|등장인물|세계관\s*설정)(?:\s*[^\r\n]{0,80})?$/,

  // ★ 신규: 특별편 / 스페셜 / 단편
  /^(?:특별편|스페셜|단편)(?:\s*[^\r\n]{0,80})?$/,

  // ★ 신규: extra / bonus chapter 영문 — 항상 인식
  /^(?:extra|bonus)(?:\s*(?:chapter|episode|story))?(?:\s*[^\r\n]{0,60})?$/i,
];

/**
 * bestPat — 고도화된 패턴 선택 엔진
 * 
 * 개선 사항:
 * 1. 패턴 지배도 검사: 한 패턴이 전체의 75% 이상이면 단독 우선 선택
 * 2. 위치 기반 가중치: 하위 10% 구간의 짧은 숫자 매칭은 가중치 0
 * 3. 키워드 우선순위 그룹: 에필로그·외전 등은 수량 무관 항상 포함
 * 4. 지배 패턴이 없으면 혼합(OR) 결합
 */
// ─────────────────────────────────────────────────
// 전처리: 줄 앞뒤 특수문자·과도한 공백 제거 후 정규식 검사
// ─────────────────────────────────────────────────
function preprocessLine(raw){
  return raw
    .trim()
    // 전각 숫자(１２３) → 반각 — 패턴 감지(bestPat)와 매칭이 같은 기준으로 동작하도록
    .replace(/[\uFF10-\uFF19]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFF10+0x30))
    // 앞뒤 대괄호 [ ] ( ) 제거 (내용은 보존)
    .replace(/^[\[\(\-\s]+/, '')
    .replace(/[\]\)\-\s]+$/, '')
    // 내부 연속 공백 정규화
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ─────────────────────────────────────────────────
// 연속성 체크: 숫자 시퀀스 가중치
// matched = [{line, num}] 배열에서 n→n+1 연속성 비율 계산
// ─────────────────────────────────────────────────
function calcSequenceWeight(matchedNums){
  if(matchedNums.length<2) return 0;
  let consecutive=0;
  for(let i=1;i<matchedNums.length;i++){
    const prev=matchedNums[i-1], cur=matchedNums[i];
    if(prev!=null&&cur!=null&&(cur===prev+1||cur===prev)) consecutive++;
  }
  return consecutive/(matchedNums.length-1); // 0.0~1.0
}

// ══════════════════════════════════════════════════════════════
// ★ 파싱 유틸리티 레이어 — 신규 (#3/#5/#7)
// ══════════════════════════════════════════════════════════════

// ─── #3: False Positive Guard ───
// 제목 후보 줄이 실제로 챕터 제목인지 판별
// 조건: (a) 30자 이하, (b) 위아래 공백 밀도 ≥ blankThreshold
function _isLikelyChapterTitle(lines, idx, blankThreshold=0.3){
  const line=lines[idx]||'';
  const t=line.trim();
  // (a) 글자수 가드: 30자 초과이면 제목이 아닐 가능성 높음
  if(t.length>30) return false;
  // (b) 상하 공백 밀도 체크 (window=5줄)
  const win=5;
  const start=Math.max(0,idx-win);
  const end  =Math.min(lines.length-1,idx+win);
  let blank=0, total=0;
  for(let i=start;i<=end;i++){
    if(i===idx) continue;
    total++;
    if(!(lines[i]||'').trim()) blank++;
  }
  const density=total>0?blank/total:0;
  return density>=blankThreshold;
}

// ─── #5: 인덱스 도약 보정 ───
// [{title, num}] 배열에서 도약(갭>3)이나 중복 감지 → 경고 배열 반환
// 호출자는 이 정보를 Toast 경고 등에 활용
function _checkIndexJump(chapters){
  const result={jumps:[],dups:[]};
  const nums=chapters.map(([h])=>{
    const m=(h||'').match(/(\d+)/);
    return m?parseInt(m[1]):null;
  }).filter(n=>n!==null);
  for(let i=1;i<nums.length;i++){
    const gap=nums[i]-nums[i-1];
    if(gap>3)    result.jumps.push({from:nums[i-1],to:nums[i],gap});
    if(gap===0)  result.dups.push(nums[i]);
  }
  return result;
}

// ─── #4: 본문 번호 목록 가드 ───
// '1. 검' / '2) 방패'처럼 번호 목록 줄이 바로 위·아래 줄과 연속되면 챕터 제목이 아니라 본문 목록으로 판단
// (실제 챕터 제목은 번호 목록 형식의 다른 줄과 빈 줄 없이 붙어 있지 않음)
const _LIST_ITEM_RX=/^\s*\d{1,3}\s*[.)]\s+\S/;
function _isListItemLine(lines, idx){
  if(!_LIST_ITEM_RX.test(lines[idx]||'')) return false;
  return _LIST_ITEM_RX.test(lines[idx-1]||'') || _LIST_ITEM_RX.test(lines[idx+1]||'');
}

// ─── 제목 줄 매칭 (목차 미리보기용) ───
// splitChapters와 같은 기준: 전처리·정규화 문자열 또는 원문 중 하나라도 매칭
// (이전 previewToc는 원문만 검사 → '[1화] 시작'처럼 bestPat이 찾은 패턴이 미리보기에선 0개로 보이고
//  실제 변환에서는 잡히는 불일치)
function _matchHeading(rx, line){
  const raw=String(line||'').trim();
  if(!raw||!rx) return false;
  const t=_normalizeTitleStr(preprocessLine(raw));
  return (!!t&&rx.test(t))||rx.test(raw);
}

// ─── #7: ReDoS 타임아웃 가드 ───
// 커스텀 정규식을 제한 시간(ms) 내에 테스트
// 초과 시 null 반환 (호출자가 패턴을 폐기)
function _safeRegexTest(rx, str, timeoutMs=200){
  if(!rx) return false;
  try{
    const start=Date.now();
    // 짧은 샘플(최대 2000자)로 타임아웃 사전 감지
    const sample=str.slice(0,2000);
    const result=rx.test(sample);
    if(Date.now()-start>timeoutMs){
      console.warn('[parser] ReDoS 의심 패턴 감지 — 타임아웃:',rx.source);
      return null; // null = 타임아웃 신호
    }
    return result;
  }catch(e){
    return false;
  }
}

/**
 * parseCustomPattern — 커스텀 정규식 컴파일 + ReDoS 사전 검사 (#7/#9)
 * @param {string} pat 사용자 입력 패턴 문자열
 * @param {string} [sample] ReDoS 검사용 샘플 텍스트 (없으면 짧은 테스트)
 * @returns {{ rx: RegExp|null, error: string|null, reDosSuspect: boolean }}
 */
function parseCustomPattern(pat, sample=''){
  if(!pat||!pat.trim()) return {rx:null,error:'빈 패턴',reDosSuspect:false};
  let rx;
  try{ rx=new RegExp(pat.trim(),'i'); }
  catch(e){ return {rx:null,error:e.message,reDosSuspect:false}; }
  // ReDoS 사전 감지: 중첩 수량자 패턴 정적 검사
  const reDosSigns=[/\(\.\*\)\+/,/\(\.\+\)\*/,/(\+|\*)\{/,/\[.*\]\+\[.*\]\*/];
  const reDosSuspect=reDosSigns.some(s=>s.test(pat));
  if(reDosSuspect){
    return {rx:null,error:'ReDoS 의심 패턴 (중첩 수량자)',reDosSuspect:true};
  }
  // 런타임 타임아웃 테스트
  const testStr=sample||'제1화 서막\n제2화 어둠\n1화\n2화\n'.repeat(10);
  const timedOut=_safeRegexTest(rx,testStr,200)===null;
  if(timedOut){
    return {rx:null,error:'실행 시간 초과 — 너무 복잡한 패턴',reDosSuspect:true};
  }
  return {rx,error:null,reDosSuspect:false};
}

// ─── #8/#10: 공백 관용·유사 기호 보정용 정규화 ───
// '제 1 화' → '제1화', '화ʼ(우측 쉼표형 어퍼스트로피) → '화' 등
function _normalizeTitleStr(s){
  return s
    .replace(/\u2019|\u02bc|\u0060/g,'\'')   // 유사 어퍼스트로피 정규화
    .replace(/[\uFF10-\uFF19]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFF10+0x30)) // 전각숫자 → 반각 (★ 이전: [] 누락으로 미동작)
    .replace(/\u3007/g,'0')                   // 〇 → 0
    .replace(/\s*([화장편막권])\s*/g,'$1')     // 화/장 앞뒤 공백 제거
    .replace(/제\s+/g,'제')                   // '제 1화' → '제1화'
    .trim();
}

function bestPat(raw){
  const lines=raw.split('\n');
  const totalLines=lines.length;
  const tailStart=Math.floor(totalLines*0.90);
  let best=null,bestScore=0,bestName='';
  const mixed=[];

  // 빈 줄에 둘러싸인 줄 집합
  const blankWrapped=new Set();
  for(let i=1;i<lines.length-1;i++){
    const prevB=!lines[i-1].trim(), nextB=!lines[i+1].trim();
    const prev2B=i>=2&&!lines[i-2].trim(), next2B=i+2<lines.length&&!lines[i+2].trim();
    if(lines[i].trim()&&(prevB||prev2B)&&(nextB||next2B)) blankWrapped.add(i);
  }

  // ★ Phase 10: 전처리 1회 캐시 — 이전엔 패턴 79종마다 모든 줄을 다시 preprocessLine(정규식 5회)
  //   → 패턴 없는 30만 줄 TXT 감지 8.5초 → 0.9초
  const pre=new Array(lines.length);
  for(let i=0;i<lines.length;i++) pre[i]=preprocessLine(lines[i]);
  for(const[rx,name]of PATS){
    const matchedIdxs=[];
    const matchedNums=[];
    for(let i=0;i<lines.length;i++){
      // ★ 전처리 후 패턴 검사
      const t=pre[i];
      if(!t) continue;
      if(rx.test(t)){
        matchedIdxs.push(i);
        // ★ 숫자 추출 (연속성 체크용)
        const nm=t.match(/\d+/);
        matchedNums.push(nm?parseInt(nm[0]):null);
      }
    }
    const cnt=matchedIdxs.length;
    if(cnt<3) continue;

    const isNumOnly=rx.source==='^\\d+$';
    let score=matchedIdxs.reduce((acc,i)=>{
      if(i>=tailStart&&isNumOnly) return acc;
      const w=blankWrapped.has(i)?3:1;
      return acc+w;
    },0);
    if(score===0) continue;

    // ★ 연속성 가중치: n→n+1 비율이 0.6 이상이면 점수 50% 보너스
    const seqW=calcSequenceWeight(matchedNums);
    if(seqW>=0.6) score=Math.round(score*(1+seqW*0.5));

    mixed.push({rx,name,cnt,score,seqW});
    if(score>bestScore){bestScore=score;best=rx;bestName=name;}
  }

  const dynGap=Math.max(30,Math.min(200,Math.floor(totalLines/50)));

  const nDot=checkNDotPattern(lines,dynGap);
  if(nDot.cnt>0&&nDot.cnt*3>=bestScore){
    if(nDot.cnt*3>bestScore){bestScore=nDot.cnt*3;best=nDot.rx;bestName='N. 제목';}
    mixed.push({rx:nDot.rx,name:'N. 제목',cnt:nDot.cnt,score:nDot.cnt*3});
  }
  const titleWa=checkTitleWaPattern(lines,dynGap);
  if(titleWa.cnt>0&&titleWa.cnt*3>=bestScore){
    if(titleWa.cnt*3>bestScore){bestScore=titleWa.cnt*3;best=titleWa.rx;bestName='소설명+N화';}
    mixed.push({rx:titleWa.rx,name:'소설명+N화',cnt:titleWa.cnt,score:titleWa.cnt*3});
  }
  if(bestScore<3){
    const fb=/^\d+$/;
    let validCnt=0; for(let i=0;i<tailStart;i++){ if(pre[i]&&fb.test(pre[i])) validCnt++; }
    if(validCnt>=3){bestScore=validCnt;best=fb;bestName='숫자만';}
  }

  // 패턴 지배도 검사 — 75% 이상이면 단독 선택
  if(mixed.length>1){
    const totalMatches=mixed.reduce((s,m)=>s+m.cnt,0);
    const dominant=mixed.find(m=>m.cnt/totalMatches>=0.75);
    if(dominant){
      return {rx:dominant.rx,name:dominant.name+'[지배적]',cnt:dominant.cnt,dominance:true};
    }
  }

  // 혼합 패턴 결합
  const seen=new Set();
  const uniq=mixed.filter(m=>{
    if(seen.has(m.rx.source)) return false;
    seen.add(m.rx.source); return true;
  });
  if(uniq.length>1){
    const combined=new RegExp('(?:'+uniq.map(m=>m.rx.source).join('|')+')','i');
    const uniqueMatches=[...new Set(pre.filter(t=>t&&combined.test(t)))];
    if(uniqueMatches.length>bestScore){
      return {rx:combined,name:'혼합('+uniq.map(m=>m.name).join('+')+')[자동]',cnt:uniqueMatches.length,isMixed:true,mixedParts:uniq};
    }
  }
  return {rx:best,name:bestName,cnt:bestScore};
}

// ══════════════════════════════════════════
// 🧭 Module: TocEngine (복합 패턴 통합 목차 감지)
// ══════════════════════════════════════════
// 패턴 '하나'를 고르던 방식(bestPat)의 한계 — 형식이 섞인 연재본에서 숫자로 시작하는 본문 줄까지 잡거나(오탐),
// 반대로 한 형식만 잡아 나머지를 놓침 — 을 해결하기 위한 다단계 엔진:
//   ① 후보 수집  : 줄마다 제목 형식 계열(N화·제N화·<N화>·소설명 N화·N. 제목·숫자만·Chapter·키워드·외전·권)을 판별
//   ② 제목다움   : 문장 종결·대사·길이·앞뒤 빈 줄·번호 목록·카운트다운으로 가중치 산정 (0 이하 = 본문)
//   ③ 번호 사슬  : 화 번호가 앞에서 뒤로 자연스럽게 이어지는 최대 가중 경로를 DP로 선택
//                 (형식이 바뀌어도 번호가 이어지면 한 사슬 → 복합 패턴 동시 탐지 / 흐름에 안 맞는 숫자 줄은 탈락)
//   ④ 화수 보정  : 파일명 범위('1-201 완결', '0-853')가 있으면 범위 밖 번호 제거 + 오차가 5%를 넘으면 매개변수 변형 재탐색
//   ⑤ 후처리     : 키워드·외전·권 추가, 두 줄 제목 결합, 반복 머리줄 제거, 같은 화 분할 합치기(옵션), 파일 경계
// ★ 모든 함수는 외부 DOM 의존 없음 — buildParserWorkerSource()로 Worker에 그대로 이식됨

// 파일명 화수 범위: '소설 1-201 완결' → {start:1,end:201,total:201} / '0-853' → total 854 / '…200화' → 1..200
function parseChapterRange(name){
  const stem=String(name||'').replace(/\.[a-z0-9]{2,4}$/i,'');
  const re=/(?:^|[^\d])(\d{1,5})\s*[-~]\s*(\d{1,5})(?!\d)(?!\s*권)/g;
  let m, last=null;
  while((m=re.exec(stem))) last=m;
  if(last){
    const s=parseInt(last[1],10), e=parseInt(last[2],10);
    if(e>=s && e-s<20000) return {start:s, end:e, total:e-s+1};
  }
  const m2=stem.match(/(\d{2,5})\s*화/);
  if(m2){ const e=parseInt(m2[1],10); return {start:1, end:e, total:e}; }
  return null;
}

// 숫자 토큰 → 정수 (아라비아·전각·한자·한글 수사)
function _parseNumToken(tok){
  if(tok==null) return null;
  const s=String(tok).replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFF10+0x30));
  if(/^\d+$/.test(s)) return parseInt(s,10);
  const MAP={'일':1,'이':2,'삼':3,'사':4,'오':5,'육':6,'칠':7,'팔':8,'구':9,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  const UNIT={'십':10,'十':10,'백':100,'百':100,'천':1000,'千':1000};
  let total=0, cur=0, ok=false;
  for(const ch of s){
    if(MAP[ch]!=null){ cur=MAP[ch]; ok=true; }
    else if(UNIT[ch]!=null){ total+=(cur||1)*UNIT[ch]; cur=0; ok=true; }
    else return null;
  }
  return ok?total+cur:null;
}

// 화 번호 제목 형식 계열: [이름, 정규식(번호 캡처), 기본 가중치]
function _tocFamilies(){
  const E='(?=$|[\\s.:,)\\]\\-–—~!?(』」》〉>])';
  return [
    ['괄호N화', new RegExp('^[<〈《≪【\\[「『(]\\s*(?:제\\s*)?(\\d{1,5})\\s*(?:화|話|회)\\s*(?:\\(\\d{1,2}\\))?\\s*[>〉》≫】\\]」』)]'), 3],
    ['제N화',   new RegExp('^제\\s*(\\d{1,5})\\s*(?:화|話|회)'+E), 3],
    ['N화',     new RegExp('^(\\d{1,5})\\s*(?:화|話|회)'+E), 3],
    ['N장',     new RegExp('^(?:제\\s*)?(\\d{1,4})\\s*(?:장|章)'+E), 2.5],
    // ★ v3 이식: 제N막 / N막 — 희곡·무대형 구성 ('2막이 올랐다'는 E 경계로 탈락)
    ['N막',     new RegExp('^(?:제\\s*)?(\\d{1,4})\\s*(?:막|幕)'+E), 2.5],
    ['第N章',   /^第\s*([\d一二三四五六七八九十百千]+)\s*[章話话回幕節]/, 3],
    ['제일화',  /^제\s*([일이삼사오육칠팔구십백]+)\s*(?:화|장)(?=$|[\s.:,)\]\-–—~!?(])/, 2.5],
    ['Chapter', new RegExp('^(?:chapter|chap\\.?|ch\\.?|episode|ep\\.?|part|scene)\\s*(\\d{1,5})'+E,'i'), 3],
    ['소설명N화', /^(.{2,40}?)\s+(\d{1,5})\s*(?:화|話|회)(?:\s*\(\d{1,2}\))?\s*$/, 3],
    ['#N',      new RegExp('^#\\s*(\\d{1,5})'+E), 2],
    ['-N-',     /^[-=*─━~·]{1,6}\s*(\d{1,5})\s*(?:화)?\s*[-=*─━~·]{1,6}$/, 2],
    ['(N)',     /^[<\[(〈【{]\s*(\d{1,5})\s*[>\])〉】}]$/, 2],
    // ★ v3 이식: '[N] 제목' — 대괄호 번호 + 제목 (이전: 계열이 없어 bestPat 폴백이 본문 'N화를 봤다'까지 잡음)
    ['[N]제목', /^\[\s*(\d{1,5})\s*\]\s*(?=\S)/, 2],
    // ★ v3 이식: 'N - 제목' / 'N: 제목' — 구분 기호 뒤가 숫자이면 제외 ('12 - 3 = 9', '1: 0으로', '10:30')
    ['N-제목',  /^(\d{1,4})\s*(?:[-–—]|[:：])\s*(?![\d\s])(?=\S)/, 1.5],
    ['N.제목',  /^(\d{1,4})\s*[.)]\s*(?=\S)/, 1.5],
    ['숫자만',  /^(\d{1,5})$/, 1.2],
  ];
}

// 한 줄의 제목 후보 정보 → {s, kind:'ch'|'kw'|'side'|'vol', fam, num, base, bare, part} | null
function _tocLineInfo(raw, fams){
  let s=String(raw||'').trim();
  if(!s||s.length>90) return null;
  const orig=s.replace(/\u3000/g,' ').replace(/\s{2,}/g,' ');   // 표시용 원문 (전각 숫자 등 원래 글자 유지 · ★ v3: 전각 공백은 일반 공백)
  s=s.replace(/[０-９]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFF10+0x30)).replace(/\s{2,}/g,' ');
  // 빠른 거르기: 숫자·한자/한글 수사·키워드 시작이 없으면 제목 후보 아님
  // ★ Phase 10: 모든 형식 계열은 줄 앞부분(괄호·'제'·'Chapter' 등 접두 포함 24자 이내)에 번호가 오고,
  //   예외인 '소설명 N화'는 줄 끝이 'N화'로 끝남 → 숫자가 문장 중간에만 있는 본문 줄은 정규식 13종 검사 없이 탈락
  if(!/[\d一二三四五六七八九十百千]/.test(s.slice(0,24)) &&
     !/\d\s*(?:화|話|회)(?:\s*\(\d{1,2}\))?\s*$/.test(s) &&
     !/^[\s[(<〈《【「『]*제\s*[일이삼사오육칠팔구십백]/.test(s) &&
     !/^[\s[(<〈《【「『]*(?:프롤|에필|서장|종장|서문|서론|후기|작가|막간|인터|공지|외전|번외|특별편|스페셜|prolog|epilog|interlude|afterword|author|side|extra)/i.test(s)) return null;
  const inner=s.replace(/^[[(<〈《【「『]\s*/,'');
  if(/^(?:프롤로그|프롤|에필로그|에필|서장|종장|서문|서론|후기|작가\s*후기|작가의\s*말|작가\s*노트|작가\s*공지|막간|인터루드|공지사항|공지|prologue|epilogue|interlude|afterword|author'?s?\s*note)(?=$|[\s.:)\]\-–—~,!』」】>〉])/i.test(inner))
    return {s, orig, kind:'kw', fam:'키워드', num:null, base:2.5, bare:false, part:null};
  let m=inner.match(/^(?:외전|번외|특별편|스페셜|side\s*story|extra\s*(?:story|episode)?)\s*(?:(\d{1,4})\s*(?:화|편|話|회)?)?(?=$|[\s.:)\]\-–—~,!(』」】>〉])/i);
  if(m) return {s, orig, kind:'side', fam:'외전', num:m[1]?parseInt(m[1],10):null, base:2.5, bare:false, part:null};
  m=inner.match(/^(?:제\s*)?(\d{1,3})\s*(?:권|부)(?=$|[\s.:)\]\-–—~,』」】>〉])/)||inner.match(/^(?:vol(?:ume)?|book)\.?\s*(\d{1,3})(?=$|[\s.:)\]\-–—~,])/i);
  if(m && !/\d\s*(?:화|話|회|장)/.test(inner.slice(m[0].length))) return {s, orig, kind:'vol', fam:'권', num:parseInt(m[1],10), base:2.5, bare:false, part:null};
  for(const cand of (inner===s?[s]:[s,inner])){
    for(const [fam,rx,base] of fams){
      const mm=cand.match(rx);
      if(!mm) continue;
      const num=_parseNumToken(fam==='소설명N화'?mm[2]:mm[1]);
      if(num==null) continue;
      const rest=cand.slice(mm[0].length).trim();
      // 분할 표기 '(1)'·'(2)': 제목 뒤(rest) 또는 괄호 안('<120화 (1)>')
      const pm=rest.match(/\((\d{1,2})\)\s*$/)||(fam==='괄호N화'?mm[0].match(/\((\d{1,2})\)\s*[>〉》≫】\]」』)]\s*$/):null);
      return {s, orig, kind:'ch', fam, num, base, bare:!rest||/^\(\d{1,2}\)$/.test(rest), part:pm?parseInt(pm[1],10):null};
    }
  }
  return null;
}

// 제목다움 가중치 — 0 이하이면 본문으로 간주
function _tocWeight(lines, i, info){
  const blank=k=>k<0||k>=lines.length||!String(lines[k]).trim();
  const s=info.s;
  let w=info.base;
  if(/^["“”'‘’「『]/.test(s)&&info.kind==='ch'&&info.fam!=='괄호N화') w-=5;              // 대사
  if(/[가-힣][.。]["”'’」』]?$/.test(s)) w-=4;                                             // 한국어 문장 종결 '…다.'
  else if(/[.。]$/.test(s)&&info.fam!=='N.제목') w-=1.5;
  else if(/[가-힣][!?]["”'’」』]?$/.test(s)&&s.length>18) w-=1;                           // 긴 감탄·의문 문장
  if(s.length>60) w-=1.5; else if(s.length>40) w-=0.5;
  const pb=blank(i-1)||/^[-=*─━~·#◆◇■□★☆]{3,}\s*$/.test(String(lines[i-1]||'').trim());
  const nb=blank(i+1)||/^[-=*─━~·#◆◇■□★☆]{3,}\s*$/.test(String(lines[i+1]||'').trim());
  // 두 줄 제목('1화' 다음 줄 부제, 그 뒤 빈 줄)도 '뒤가 비어 있음'으로 취급
  const nl=String(lines[i+1]||'').trim();
  const nbSub=!nb&&info.bare&&nl.length<=40&&!/[.。]["”'’」』]?$/.test(nl)&&!/^["“”'‘’「『]/.test(nl)&&blank(i+2);
  if(pb) w+=0.5;
  if(nb||nbSub) w+=0.5;
  if(info.fam==='N.제목' && _isListItemLine(lines,i)) w-=4;
  if(info.fam==='숫자만'||info.fam==='(N)'){
    // 카운트다운·나열('3' '2' '1'): 가까운 줄에 다른 숫자만 줄이 있으면 본문
    for(const d of [-3,-2,-1,1,2,3]){
      const t=String(lines[i+d]||'').trim();
      if(/^\d{1,5}$/.test(t)&&Math.abs(parseInt(t,10)-info.num)<=1){ w-=3; break; }   // 1씩 변하는 이웃 숫자 = 카운트다운
    }
    if(!pb||!nb) w-=1;
  }
  return w;
}

// 화 번호 사슬 DP — 줄 순서대로 번호가 같거나(분할 연재) 조금씩 커지는(누락 허용) 최대 가중 경로
function _tocChain(cands, p, volLines){
  const n=cands.length, score=new Array(n).fill(-Infinity), prev=new Array(n).fill(-1);
  const bestByNum=new Map();
  let bestIdx=-1, vi=0, lastVol=-1;
  const vols=volLines||[];
  for(let k=0;k<n;k++){
    const c=cands[k];
    while(vi<vols.length&&vols[vi]<c.i) lastVol=vols[vi++];
    if(c.w<=p.minW) continue;
    let sc=c.w-(p.start!=null?Math.min(4,Math.abs(c.num-p.start)*0.5):0), pv=-1;
    for(let d=0; d<=p.maxGap; d++){
      const j=bestByNum.get(c.num-d);
      if(j===undefined) continue;
      let t=score[j]+c.w+(cands[j].fam===c.fam?0.3:-0.2);
      // 같은 번호 반복: 분할 표기('(1)·(2)')면 정상 / 부제가 붙은 제목이면 소폭 감점 /
      //   번호만 있는 줄('1화')이면 점수가 늘지 않게 — 본문 속 'N화' 언급이 사슬을 장악하는 것 차단
      if(d===0) t-=(c.part||cands[j].part)?0.1:(c.info.bare?c.w+0.5:1.0);
      else if(d>1) t-=(d-1)*0.35;
      if(t>sc){ sc=t; pv=j; }
    }
    // 권·부마다 1화부터 다시 시작: 사이에 'N권/N부' 제목이 있으면 싸게, 없으면 비싸게(다음 화들이 이어져야 이득)
    if(c.num<=1 && bestIdx>=0){
      const volBetween=lastVol>cands[bestIdx].i;
      const t=score[bestIdx]+c.w-(volBetween?0.5:4);
      if(t>sc){ sc=t; pv=bestIdx; }
    }
    score[k]=sc; prev[k]=pv;
    const cur=bestByNum.get(c.num);
    if(cur===undefined||score[cur]<sc) bestByNum.set(c.num,k);   // 동점이면 앞선 줄 유지 (뒤의 본문 속 언급보다 실제 제목 우선)
    if(bestIdx<0||sc>score[bestIdx]) bestIdx=k;
  }
  const out=[];
  for(let k=bestIdx;k>=0;k=prev[k]) out.push(cands[k]);
  return out.reverse();
}

// 후보(화 제목 줄)와 권 줄 — 매개변수와 무관하므로 detectToc에서 1회만 계산해 변형 재탐색에 재사용
function _tocCandidates(lines, infos){
  const cands=[], vols=[];
  for(const [i,info] of infos){
    if(info.kind==='ch') cands.push({i, num:info.num, fam:info.fam, part:info.part, w:_tocWeight(lines,i,info), info});
    else if(info.kind==='vol') vols.push(i);
  }
  return {cands, vols};
}

function _detectAuto(lines, infos, p, pre){
  // ★ Phase 10: 가중치는 변형(완화·엄격·간격 축소)마다 다시 계산하지 않음 (이전: 최대 4회 중복 계산)
  const {cands, vols}=pre||_tocCandidates(lines, infos);
  let chain=_tocChain(cands, p, vols);
  // 화수 범위 밖 번호 제거 (파일명 범위가 있을 때)
  if(p.range){
    const slack=Math.max(3, Math.round(p.range.total*0.05));
    chain=chain.filter(c=>c.num>=p.range.start-1 && c.num<=p.range.end+slack);
  }
  // 사슬 안에서 비중이 아주 작은 형식 계열 제거 (엄격 모드)
  if(p.familyMinShare){
    const cnt={}; chain.forEach(c=>{cnt[c.fam]=(cnt[c.fam]||0)+1;});
    chain=chain.filter(c=>cnt[c.fam]/chain.length>=p.familyMinShare||c.w>=3);
  }
  return chain;
}

// ══════════════════════════════════════════
// 🧪 Module: TocPipeline — 선택한 정규식(사용자 패턴) 3단계 목차 추출
// ══════════════════════════════════════════
// 자동 감지(번호 사슬 DP)와 달리 사용자가 칩으로 고르거나 직접 입력한 정규식을 쓰는 경로.
// 정규식만 믿으면 본문 속 '3 명의 병사가 달려왔다.', '2026', '"1화 봤어?"', '【레벨이 올랐습니다】'까지 목차가 됨 →
//   ① 후보 추출 : 줄 단위(원본 lineIndex 보존) · 선택 정규식 중 하나라도 맞으면(OR) 후보 · 같은 줄은 1번만 수집
//   ② 오탐 필터 : 45자 초과 · 따옴표 대사 · 서술 종결어미('다.' '요.' '까?') · 번호 목록 · 장식 줄 속 문장/종결 표식('-끝-')
//   ③ 문맥 검증 : 앞뒤 빈 줄 차등 검사(엄격 모드) + 숫자만 제목의 번호 연속성(prevNum) 검사(항상)
// ★ DOM 의존 없음 — buildParserWorkerSource()로 Worker에 이식 (상수는 함수 안에 두어 직렬화 문제 없음)

// 결합 정규식 → 개별 정규식 배열 (buildCombinedPat · _combineBatchPresets의 역변환)
//   '^(?:(?:A$)|(?:B$))' → ['^(?:(?:A$))', '^(?:(?:B$))']  — 최상위 대안 분리는 OR 의미를 그대로 보존
//   전체를 감싸는 (?: … ) 가 아니거나, 역참조·빈 대안·문법 오류가 있으면 쪼개지 않고 원문 1개로 반환
function _splitCombinedPattern(src){
  const s=String(src||'').trim();
  if(!s) return [];
  if(/\\[1-9]|\\k</.test(s)) return [s];
  const anchored=s.charAt(0)==='^';
  const body=anchored?s.slice(1):s;
  if(body.slice(0,3)!=='(?:'||body.charAt(body.length-1)!==')') return [s];
  const parts=[];
  let depth=0, inClass=false, start=3;
  for(let i=0;i<body.length;i++){
    const ch=body[i];
    if(ch==='\\'){ i++; continue; }
    if(inClass){ if(ch===']') inClass=false; continue; }
    if(ch==='['){ inClass=true; continue; }
    if(ch==='('){ depth++; continue; }
    if(ch===')'){
      depth--;
      if(depth===0&&i!==body.length-1) return [s];   // 바깥 그룹이 중간에 닫힘 → 전체를 감싸지 않음
      continue;
    }
    if(ch==='|'&&depth===1){ parts.push(body.slice(start,i)); start=i+1; }
  }
  if(depth!==0||inClass) return [s];
  parts.push(body.slice(start, body.length-1));
  if(parts.length<2) return [s];
  const out=[];
  for(const part of parts){
    if(!part.trim()) return [s];   // 빈 대안('A||B')은 모든 줄과 맞음 → 원래 의미 유지
    const one=(anchored?'^':'')+'(?:'+part+')';
    try{ new RegExp(one,'i'); }catch(e){ return [s]; }
    out.push(one);
  }
  return out;
}

// 파이프라인 규칙 (Worker 이식을 위해 함수 안에서 생성)
function _tocPipelineRules(){
  const ENG_NUM={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
  return {
    maxLen:45,                                  // ② 공백 포함 45자 초과 = 본문 문장
    firstMax:20,                                // ③-B 첫 '숫자만' 목차 허용 범위 1~20
    maxStep:5,                                  // ③-B 직전 번호 대비 허용 증가폭
    // 다중 TXT 병합 구분자 '[ 0001_제목.txt ]' — 기계가 넣은 줄이라 길이 제한 예외
    fileSep:/^\[\s*[^\]]+\.txt\s*\]$/i,
    // 대사·인용: 따옴표로 시작하거나 끝남 (「」『』⌜⌟ 등 챕터 장식용 낫표는 허용 — 목록에 없음)
    quote:/^["'“”‘’]|["'“”‘’]$/,
    // 서술·대사 종결어미 + 문장부호: '…했다.' '그래요.' '정말일까?' '하지!' '좋네.' '그렇군.' '그렇구나.'
    ending:/(?:다|요|까|지|네|군|구나|죠|니|냐)\s*(?:[.!?。！？…~]|\.{2,})+\s*$/,
    // 장식 기호로 시작하는 줄 (<…> […] 【…】 『…』 「…」 *** ### === --- 등)
    decorOpen:/^[<\[(【『「〈《≪*#=~─━·\-]/,
    decorStrip:/^[\s<\[(【『「〈《≪*#=~─━·\-]+|[\s>\])】』」〉》≫*#=~─━·\-]+$/g,
    // 장식 안쪽이 서술형으로 끝남 → 상태창·시스템 메시지 ('【레벨이 올랐습니다】')
    decorEnding:/(?:다|요|까|죠|네|군)$/,
    // 장식 안쪽이 종결 표식 → 챕터 끝 표시 ('-끝-' '[완]' '*to be continued*')
    endMark:/^(?:끝|완|완결|fin|end|the\s*end|계속|to\s*be\s*continued|다음\s*화에\s*계속)$/i,
    // 장식 안쪽의 챕터 단서 (숫자·한자 수사·특수 챕터 키워드)
    cue:/\d|[一二三四五六七八九十]|프롤로그|에필로그|인터미션|인터루드|막간|외전|특외|번외|작가의\s*말|후기|서장|종장|prologue|epilogue|intermission|interlude|chapter|part|book|episode/i,
    pureNum:/^\d{1,5}$/,
    // 시퀀스 리셋 키워드 — 부·권·Part·Book·외전·특외가 든 목차 다음은 다시 1부터 허용
    reset:/\d\s*(?:부|권)(?![가-힣])|^[\s<\[(【『「〈《]*(?:제\s*)?[일이삼사오육칠팔구십]\s*(?:부|권)(?![가-힣])|^[\s<\[(【『「〈《]*(?:part|book|vol(?:ume)?)(?![a-z])|외전|특외|번외|side\s*story/i,
    engNumRx:/^[\s<\[(【『「〈《]*(?:chapter|chap\.?|part|section|book|episode|ep\.?)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![a-z])/i,
    engNum:ENG_NUM,
    // 번호 없는 외전 계열 ('[특외] 평화로운 일상' '특별 외전') → kind 'side' (_tocLineInfo가 모르는 '특외' 포함)
    sideHead:/^(?:(?:특별|단편)\s*)?외전|^특외|^번외/,
  };
}

// 후보 형태: 'num'(숫자만) | 'decor'(장식 기호 시작) | 'text'(일반 텍스트 혼합)
function _tocPipelineShape(t, R){
  if(R.pureNum.test(t)) return 'num';
  if(R.decorOpen.test(t)) return 'decor';
  return 'text';
}

// 목차 줄 → 번호 (제3장 → 3 · Chapter Two → 2 · <제1장. 부활> → 1 · 3 → 3)
function _tocPipelineNum(t, info, R){
  if(info&&info.num!=null) return info.num;
  const m=t.match(R.engNumRx);
  if(m) return R.engNum[m[1].toLowerCase()]||null;
  const d=t.replace(R.decorStrip,'').match(/^(?:제\s*)?(\d{1,5})(?!\d)/);
  return d?parseInt(d[1],10):null;
}

/**
 * runTocPipeline — 사용자 선택 정규식 3단계 목차 추출
 * @param {string[]} lines 원문 줄 배열 (인덱스 = 원본 lineIndex)
 * @param {RegExp[]} rxs 선택한 정규식들 (OR 조건)
 * @param {{strict?:boolean, range?:{start,end,total}|null, fams?:Array}} opts
 *   strict(기본 true): ③-A 앞뒤 빈 줄 검사. 끄면 빈 줄 없이 붙은 원고도 통과 (③-B 번호 연속성은 항상 적용)
 *   range: 파일명 화수 범위('101-200') — 있으면 번호 기준점을 range.start-1로 시작
 * @returns {{items:{line,title,num,kind,fam}[], stats:object}}
 */
function runTocPipeline(lines, rxs, opts={}){
  const R=_tocPipelineRules();
  const fams=opts.fams||_tocFamilies();
  const strict=opts.strict!==false;
  const list=(Array.isArray(rxs)?rxs:[]).filter(Boolean);
  const total=lines.length;
  const stats={
    patterns:list.length, perPattern:list.map(()=>0), candidates:0, filtered:0, strict,
    rejected:{length:0, quote:0, ending:0, list:0, decor:0, blank:0, sequence:0},
  };

  // ── ① 후보 추출: lineIndex 키 Map — 여러 정규식에 겹쳐 맞아도 한 번만 수집 (삽입 순서 = 줄 순서)
  const cands=new Map();
  for(let i=0;i<total;i++){
    const raw=String(lines[i]==null?'':lines[i]);
    // 제목은 짧음 — 150자 넘는 본문 줄은 사용자 정규식에 넣지 않음 (실행 후 시간을 재는 가드로는 폭주를 못 끊으므로 길이 상한이 실질적 ReDoS 방어)
    if(raw.length>150) continue;
    const t=raw.trim();
    if(!t) continue;
    for(let k=0;k<list.length;k++){
      if(!_matchHeading(list[k], raw)) continue;
      stats.perPattern[k]++;
      const c=cands.get(i);
      if(c) c.by.push(k);
      else cands.set(i, {lineIndex:i, text:t.replace(/　/g,' ').replace(/\s{2,}/g,' '), by:[k]});
    }
  }
  stats.candidates=cands.size;

  // ── ② 소설 특화 오탐 방지 필터 (Negative Filter)
  const passed=[];
  for(const c of cands.values()){
    const t=c.text;
    const shape=_tocPipelineShape(t, R);
    if(t.length>R.maxLen&&!R.fileSep.test(t)){ stats.rejected.length++; continue; }
    if(R.quote.test(t)){ stats.rejected.quote++; continue; }
    if(R.ending.test(t)){ stats.rejected.ending++; continue; }
    if(_isListItemLine(lines, c.lineIndex)){ stats.rejected.list++; continue; }
    let hasCue=true;
    if(shape==='decor'){
      const inner=t.replace(R.decorStrip,'');
      hasCue=R.cue.test(inner);
      if(!inner||R.endMark.test(inner)||R.decorEnding.test(inner)){ stats.rejected.decor++; continue; }
    }
    passed.push({lineIndex:c.lineIndex, text:t, shape, hasCue});
  }
  stats.filtered=passed.length;

  // ── ③ 문맥(Context) 및 번호 연속성 검증
  // 빈 줄 = 공백 제거 후 길이 0 / 문서 첫 줄 위·마지막 줄 아래는 빈 줄로 간주(예외 허용)
  const blank=k=>k<0||k>=total||String(lines[k]==null?'':lines[k]).trim().length===0;
  const items=[];
  let prevNum=opts.range&&Number.isFinite(opts.range.start)&&opts.range.start>1?opts.range.start-1:null;
  for(const c of passed){
    const i=c.lineIndex;
    // A. 앞뒤 여백 차등 검증 — 숫자만·단서 없는 장식 줄은 위아래 모두 빈 줄, 그 외는 최소 한쪽
    if(strict){
      const up=blank(i-1), down=blank(i+1);
      const needBoth=c.shape==='num'||(c.shape==='decor'&&!c.hasCue);
      if(needBoth?!(up&&down):!(up||down)){ stats.rejected.blank++; continue; }
    }
    // B. 숫자만 제목의 번호 연속성 — 직전 확정 번호보다 크고 +5 이내 / 첫 목차는 1~20
    if(c.shape==='num'){
      const n=parseInt(c.text,10);
      const ok=prevNum==null?(n>=1&&n<=R.firstMax):(n>prevNum&&n-prevNum<=R.maxStep);
      if(!ok){ stats.rejected.sequence++; continue; }
    }
    // 확정 — 종류·번호 기록 후 시퀀스 기준(prevNum) 갱신
    const info=_tocLineInfo(c.text, fams);
    let kind=info&&info.kind!=='ch'?info.kind:'ch';
    let num=kind==='ch'?_tocPipelineNum(c.text, info, R):(info?info.num:null);
    if(kind==='ch'&&R.sideHead.test(c.text.replace(R.decorStrip,''))){ kind='side'; const sm=c.text.match(/(\d{1,4})/); num=sm?parseInt(sm[1],10):null; }
    items.push({line:i+1, title:c.text, num:num!=null?num:null, kind, fam:'입력'});
    if(kind==='vol'||kind==='side'||R.reset.test(c.text)) prevNum=null;   // 부·권·외전 다음은 다시 1부터
    else if(kind==='ch'&&num!=null) prevNum=num;
  }
  return {items, stats};
}

/**
 * detectToc — 줄 배열에서 목차 감지 (미리보기·변환·Worker 공통 단일 진입점)
 * @param {string[]} lines
 * @param {{customPat?:string, customPats?:string[], strictContext?:boolean, range?:{start,end,total}, fileBreaks?:{line:number,name:string}[], mergeParts?:boolean}} opts
 *   customPat     결합 정규식 문자열 — 최상위 대안은 개별 정규식으로 분리(_splitCombinedPattern)해 3단계 파이프라인 적용
 *   customPats    개별 정규식 배열 (있으면 customPat보다 우선)
 *   strictContext 사용자 패턴 경로의 앞뒤 빈 줄 검사 (기본 true — 설정: getTocStrictContext)
 * @returns {{items:{line,title,num,kind,fam,autoSplit?}[], dropLines:number[], rx:RegExp|null, name:string, stats:object}}
 *   items.line은 1-based, dropLines는 본문에서 뺄 0-based 줄(두 줄 제목의 부제·반복 머리줄·합친 분할 제목)
 */
function detectToc(lines, opts={}){
  const range=opts.range||null;
  const fams=_tocFamilies();
  const infos=[];
  for(let i=0;i<lines.length;i++){ const info=_tocLineInfo(lines[i], fams); if(info) infos.push([i,info]); }
  const drop=new Set();
  let items=[], mode='auto', chain=[], customRx=null, pipeStats=null;

  // ── 사용자 정의 패턴 (칩 복수 선택·직접 입력): 3단계 파이프라인 (후보 추출 → 오탐 필터 → 문맥·번호 연속성)
  //   이전: 결합 정규식 하나로 매칭 + 번호 목록만 제외 → '3 명의 병사가…다.', 연도 '2026', 대사 줄까지 목차로 들어옴
  const patSrcs=Array.isArray(opts.customPats)&&opts.customPats.length
    ? opts.customPats.map(p=>String(p==null?'':p).trim()).filter(Boolean)
    : (opts.customPat&&String(opts.customPat).trim()?_splitCombinedPattern(String(opts.customPat).trim()):[]);
  if(patSrcs.length){
    const sample=lines.slice(0,500).join('\n');
    const rxs=[];
    for(const src of patSrcs){ const {rx}=parseCustomPattern(src, sample); if(rx) rxs.push(rx); }
    if(rxs.length){
      mode='custom';
      if(rxs.length===1) customRx=rxs[0];
      else{ try{ customRx=new RegExp(rxs.map(r=>'(?:'+r.source+')').join('|'),'i'); }catch(e){ customRx=rxs[0]; } }
      const pipe=runTocPipeline(lines, rxs, {strict:opts.strictContext!==false, range, fams});
      items=pipe.items;
      pipeStats=pipe.stats;
    }
  }
  if(mode==='auto'){
    const base={maxGap:30, minW:0, start:range?range.start:null, range};
    const pre=_tocCandidates(lines, infos);
    chain=_detectAuto(lines, infos, base, pre);
    let usedVariant='기본';
    // ★ 파일명 화수 대비 오차가 5%를 넘으면 매개변수를 바꿔 재탐색 — 오차가 가장 작은 결과 채택
    if(range){
      const err=ch=>Math.abs(new Set(ch.map(c=>c.num)).size-range.total)/range.total;
      if(err(chain)>0.05){
        const variants=[
          ['완화', {...base, maxGap:80, minW:-0.75}],
          ['엄격', {...base, minW:1.5, familyMinShare:0.03}],
          ['간격 축소', {...base, maxGap:8}],
        ];
        for(const [label,v] of variants){
          const alt=_detectAuto(lines, infos, v, pre);
          if(err(alt)<err(chain)){ chain=alt; usedVariant=label; }
        }
      }
    }
    chain._variant=usedVariant;
    // ── 같은 화 분할 합치기(옵션): '120화 (1)'·'120화 (2)' → 하나로
    let mainChain=chain;
    if(opts.mergeParts){
      mainChain=[];
      for(const c of chain){
        const last=mainChain[mainChain.length-1];
        if(last&&last.num===c.num&&(c.part||last.part)){ drop.add(c.i); continue; }
        mainChain.push(c);
      }
    }
    items=mainChain.map(c=>({line:c.i+1, title:c.info.orig, num:c.num, kind:'ch', fam:c.fam, bare:c.info.bare, part:c.part}));
    if(opts.mergeParts) items.forEach(it=>{ if(it.part) it.title=it.title.replace(/\s*\(\d{1,2}\)(\s*[>〉》≫】\]」』)])?\s*$/,'$1'); });
    // ── 키워드·외전·권: 제목다운 것만, 같은 문구가 3번 이상 반복되면(매 화 '작가의 말' 등) 본문으로 둠
    const kwCount={};
    infos.forEach(([,info])=>{ if(info.kind==='kw') kwCount[info.s]=(kwCount[info.s]||0)+1; });
    const chainLines=new Set(chain.map(c=>c.i));
    for(const [i,info] of infos){
      if(info.kind==='ch'||chainLines.has(i)) continue;
      if(info.kind==='kw'&&kwCount[info.s]>=3) continue;
      const w=_tocWeight(lines,i,info);
      if(w<=0||info.s.length>40) continue;
      items.push({line:i+1, title:info.orig, num:info.num, kind:info.kind, fam:info.fam});
    }
    items.sort((a,b)=>a.line-b.line);
    // 감지가 거의 없으면 기존 단일 패턴 방식(bestPat)으로 폴백 — 번호 없는 특수 형식('【제목】' 등) 보존
    if(chain.length<3){   // (분할 합치기 전 사슬 기준 — 합친 뒤 개수로 판단하면 폴백이 잘못 발동)
      const legacy=bestPat(lines.join('\n'));
      if(legacy.rx){
        const leg=[];
        for(let i=0;i<lines.length;i++){
          const t=_normalizeTitleStr(preprocessLine(String(lines[i])));
          if(t&&(legacy.rx.test(t)||legacy.rx.test(String(lines[i]).trim()))&&_isLikelyChapterTitle(lines,i,0.2)&&!_isListItemLine(lines,i))
            leg.push({line:i+1, title:String(lines[i]).trim().replace(/\s{2,}/g,' '), num:null, kind:'ch', fam:legacy.name});
        }
        if(leg.length>=3){ items=leg; mode='legacy'; customRx=legacy.rx; }
      }
    }
  }

  // ── 두 줄 제목: 번호만 있는 제목 다음 줄의 짧은 부제를 결합 (같은 계열에서 30% 이상 반복될 때만)
  const bare=items.filter(it=>it.kind==='ch'&&it.bare);
  const subOf=it=>{
    let j=it.line; while(j<lines.length&&j<it.line+2&&!String(lines[j]).trim()) j++;
    const t=String(lines[j]||'').trim();
    if(!t||j>=lines.length||t.length>40||_tocLineInfo(t,fams)) return null;
    if(/^["“”'‘’「『(]/.test(t)||/[.。]["”'’」』]?$/.test(t)||/^[-=*─━~·#◆◇■□★☆]{3,}/.test(t)) return null;
    const after=String(lines[j+1]||'').trim();
    if(after&&after.length<t.length) return null;   // 부제 뒤에 더 짧은 줄이 이어지면 본문 시작으로 판단
    return {j,t};
  };
  if(bare.length>=3){
    const subs=bare.map(subOf);
    if(subs.filter(Boolean).length>=bare.length*0.3){
      bare.forEach((it,k)=>{ const s=subs[k]; if(s){ it.title=it.title+' '+s.t; drop.add(s.j); } });
    }
  }

  // ── 반복 머리줄: 여러 제목 바로 위·아래에 같은 줄이 반복(작품명·사이트명) → 본문에서 제거
  const heads=items.filter(it=>it.kind==='ch');
  if(heads.length>=5){
    const near=new Map();
    for(const it of heads){
      const seen=new Set();
      for(let d=-4; d<=3; d++){
        if(d===0) continue;
        const k=it.line-1+d, t=String(lines[k]||'').trim();
        if(!t||t.length>40||seen.has(t)) continue;
        seen.add(t);
        if(!near.has(t)) near.set(t,[]);
        near.get(t).push(k);
      }
    }
    for(const [t,ks] of near){
      if(ks.length>=Math.max(3,heads.length*0.3)&&!_tocLineInfo(t,fams)&&!/^[-=*─━~·#◆◇■□★☆]{3,}\s*$/.test(t)) ks.forEach(k=>drop.add(k));
    }
  }

  // ── 파일 경계: 여러 TXT를 합칠 때 파일 시작 근처에 제목이 없으면 파일명을 제목으로 (본문은 그 줄부터 포함)
  const fb=Array.isArray(opts.fileBreaks)?opts.fileBreaks:[];
  if(fb.length>=3){
    for(const b of fb){
      let k=b.line-1; while(k<lines.length&&!String(lines[k]).trim()) k++;
      if(k>=lines.length) continue;
      const hasHead=items.some(it=>it.line-1>=k&&it.line-1<=k+5);
      if(!hasHead) items.push({line:k+1, title:String(b.name||'').replace(/\.[^.]+$/,''), num:null, kind:'file', fam:'파일', autoSplit:true});
    }
    items.sort((a,b)=>a.line-b.line);
  }

  // ── 요약
  const main=items.filter(it=>it.kind==='ch');
  const famCnt={}; main.forEach(it=>{famCnt[it.fam]=(famCnt[it.fam]||0)+1;});
  const mainDistinct=new Set(main.filter(it=>it.num!=null).map(it=>it.num)).size||main.length;
  const extra=items.length-main.length;
  const famStr=Object.entries(famCnt).sort((a,b)=>b[1]-a[1]).map(([f,c])=>f+' '+c).join(' · ');
  const err=range?(mainDistinct-range.total)/range.total:null;
  let rx=customRx;
  if(!rx&&mode==='auto'){
    const used=new Set(Object.keys(famCnt));
    const srcs=fams.filter(([f])=>used.has(f)).map(([,r])=>r.source);
    if(items.some(it=>it.kind==='kw')) srcs.push('^(?:프롤로그|에필로그|서장|종장|후기|작가의\\s*말|공지)');
    if(items.some(it=>it.kind==='side')) srcs.push('^(?:외전|번외)');
    try{ rx=srcs.length?new RegExp('(?:'+srcs.join('|')+')','i'):null; }catch(e){ rx=null; }
  }
  const name=mode==='custom'?'입력 패턴':mode==='legacy'?(main[0]?.fam||'패턴'):
    (Object.keys(famCnt).length>1?'복합('+famStr+')':(famStr||'감지 없음'));
  return {
    items, dropLines:[...drop].sort((a,b)=>a-b), rx, name,
    stats:{mode, main:mainDistinct, extra, families:famCnt, range, errorRate:err, variant:chain._variant||null, pipeline:pipeStats},
  };
}

// 감지 요약 문구 (미리보기 상단)
function describeTocDetection(det){
  const s=det.stats;
  let t=(s.mode==='custom'?'입력 패턴':'자동 감지')+': '+det.name+' — 본편 '+s.main+'화'+(s.extra?' + 기타 '+s.extra+'개':'');
  // 사용자 패턴 파이프라인: 후보 수·단계별 제외 사유 ('입력 패턴 3개: 본편 120화 — 후보 131줄 중 제외 문장형 6 · 빈 줄 3 · 번호 흐름 2')
  if(s.mode==='custom'&&s.pipeline){
    const p=s.pipeline;
    const LABEL={length:'45자 초과', quote:'대사', ending:'문장형', list:'번호 목록', decor:'장식 문장', blank:'빈 줄', sequence:'번호 흐름'};
    const rej=Object.keys(LABEL).filter(k=>p.rejected[k]>0).map(k=>LABEL[k]+' '+p.rejected[k]).join(' · ');
    t='입력 패턴'+(p.patterns>1?' '+p.patterns+'개':'')+': 본편 '+s.main+'화'+(s.extra?' + 기타 '+s.extra+'개':'')+
      ' — 후보 '+p.candidates+'줄'+(rej?' 중 제외 '+rej:'')+(p.strict?'':' · 빈 줄 검사 끔');
  }
  if(s.range){
    const pct=(s.errorRate*100);
    t+=' · 파일명 기준 '+s.range.total+'화 대비 '+(pct>=0?'+':'')+pct.toFixed(1)+'%';
  }
  return t;
}

// 여러 TXT를 '\n\n'으로 합치며 각 파일 시작 줄(1-based) 기록
function joinTextsWithBreaks(raws, names){
  const breaks=[]; let offset=0;
  raws.forEach((r,k)=>{ breaks.push({line:offset+1, name:(names&&names[k])||''}); offset+=String(r).split('\n').length+1; });
  return {text:raws.join('\n\n'), fileBreaks:breaks};
}

// 여러 파일의 화수 범위 합산 (모두 범위를 가질 때만)
function rangeForFiles(names){
  const rs=(names||[]).map(parseChapterRange);
  if(!rs.length||rs.some(r=>!r)) return rs.length===1?rs[0]:null;
  if(rs.length===1) return rs[0];
  return {start:Math.min(...rs.map(r=>r.start)), end:Math.max(...rs.map(r=>r.end)), total:rs.reduce((a,r)=>a+r.total,0)};
}

// 감지 결과 → [[제목, 본문], ...]  (splitChapters·buildChaptersFromTocItems 공용)
//  - 첫 제목 앞 내용은 '서문'으로 보존 (★ 이전: EPUB spine에서 제외돼 읽을 수 없었음)
//  - 본문 없는 제목도 보존 ('1권'처럼 바로 다음 줄에 '1화'가 오는 경우 — 계층 목차용)
//  - autoSplit 항목은 제목 줄도 본문에 포함 (간격 분할·파일 경계)
function assembleChapters(lines, items, dropLines, {dedupe=true}={}){
  const drop=dropLines instanceof Set?dropLines:new Set(dropLines||[]);
  const sepRx=/^[-=*─━~·.‒—]{3,}\s*$|^[─━═]{2,}$/;
  const total=lines.length;
  const sorted=[...items].filter(it=>it.line>=1&&it.line<=total).sort((a,b)=>a.line-b.line);
  const chapters=[], seen=new Map();
  const bodyOf=(a,b)=>{
    const out=[];
    for(let k=a;k<b;k++) if(!drop.has(k)) out.push(lines[k]);
    while(out.length&&(sepRx.test(String(out[0]).trim())||!String(out[0]).trim())) out.shift();
    while(out.length&&(sepRx.test(String(out[out.length-1]).trim())||!String(out[out.length-1]).trim())) out.pop();
    return out.join('\n').trim();
  };
  if(!sorted.length) return chapters;
  const pre=bodyOf(0, sorted[0].line-1);
  // ★ Phase 10: 3번째 요소 meta — 서문 표시·감지된 화 번호 (EPUB 삽화 매핑용, 기존 [제목, 본문] 구조분해와 호환)
  if(pre) chapters.push(['서문', pre, {pre:true}]);
  sorted.forEach((it,k)=>{
    const head=it.line-1;
    const next=k+1<sorted.length?sorted[k+1].line-1:total;
    const body=bodyOf(it.autoSplit?head:head+1, next);
    let title=it.title;
    if(dedupe){
      const key=_normalizeTitleStr(preprocessLine(title));
      const c=seen.get(key)||0; seen.set(key,c+1);
      if(c) title=title+' ('+(c+1)+')';
    }
    chapters.push([title, body, {num:it.num!=null?it.num:null, kind:it.kind||null}]);
  });
  return chapters;
}

// 패턴이 전혀 없을 때: 장면 구분자(***) 경계에서 200~500줄 단위 페이지로, 구분자도 없으면 고정 줄 수로
function fallbackPageSplit(lines){
  const total=lines.length;
  const PAGE=Math.max(200,Math.min(500,Math.floor(total/20)));
  const sepRx=/^\s*(?:[*＊◇◆○●□■☆★#=~\-─━·]\s*){3,}$/;
  const seps=[];
  lines.forEach((l,i)=>{ if(sepRx.test(String(l))) seps.push(i); });
  const cuts=[0];
  if(seps.length>=3){
    let last=0;
    for(const s of seps){ if(s-last>=PAGE){ cuts.push(s+1); last=s+1; } }
  }else{
    for(let i=PAGE;i<total;i+=PAGE) cuts.push(i);
  }
  const pages=[];
  for(let k=0;k<cuts.length;k++){
    const body=lines.slice(cuts[k], k+1<cuts.length?cuts[k+1]:total).join('\n').trim();
    if(body) pages.push(body);
  }
  if(pages.length<=1) return [['본문', lines.join('\n').trim()]];
  return pages.map((b,k)=>['('+(k+1)+'/'+pages.length+')', b]);
}

// ── 문단 정합: 30자 미만 짧은 줄이 이어지면 한 줄(문단)로 합침 — 제목 후보·구분선 줄은 유지 ──
// ★ Phase 10: 루프 밖에서 만든 형식 계열(fams) 재사용 (이전: 짧은 줄마다 정규식 13개 재생성)
function _mergeShortLineArray(rawLines, fams){
  const merged=[];
  let buf='';
  for(let i=0;i<rawLines.length;i++){
    const t=rawLines[i];
    const tt=t.trim();
    if(tt&&tt.length<30&&!/^[-=*─]{3,}$/.test(tt)&&!_tocLineInfo(t,fams)){
      buf+=(buf?' ':'')+tt;
      const nx=rawLines[i+1];
      if(!(nx&&nx.trim())||nx.trim().length>=30){ merged.push(buf); buf=''; }
    } else {
      if(buf){merged.push(buf);buf='';}
      merged.push(t);
    }
  }
  if(buf) merged.push(buf);
  return merged;
}

// ★ Phase 10: '문단 정합' 옵션을 조립된 챕터 본문에 적용 — 목차 줄 번호에 영향 없음
//   (이전: getCachedChapters 경로에서만 원문 전체에 적용되고 실제 변환(startConvert)에는 전달되지 않아 옵션이 무시됨)
function applyParagraphMerge(chapters){
  if(!Array.isArray(chapters)) return chapters;
  const fams=_tocFamilies();
  return chapters.map(c=>{
    const o=[c[0], _mergeShortLineArray(String(c[1]||'').split('\n'), fams).join('\n')];
    if(c.length>2) o.push(c[2]);
    return o;
  });
}

// ════════════════════════════════════════════════════════════
// ★ Phase 13: 본문 정리 파이프라인 (설정 탭 '본문 정리' — 변환·일괄 변환·챕터 미리보기 공용)
//   순서: 잡음 줄 제거 → 줄바꿈 병합 → 문단 정합(기존 옵션) → 기호 정리
//   챕터 본문(c[1])만 바꾸고 제목(c[0])·메타(c[2])는 그대로 — 목차 줄 번호·삽화 매핑에 영향 없음
//   DOM 비의존 순수 함수 (getTextCleanupOpts만 DOM을 읽음) → tests/run-tests.js에서 직접 검사
// ════════════════════════════════════════════════════════════

// 잡음 줄 프리셋 — line: 한 줄 단위 제거 / block: 챕터 뒤쪽 절반에서 머리줄부터 챕터 끝까지 제거
const NOISE_PRESETS={
  author:{label:'작가의 말·후기', block:true,
    rx:/^[\[\(【<〈《「『\-=*\s]*(?:작가의\s*말|작가\s*후기|작가\s*코멘트|작가의\s*한\s*마디|후기|author'?s?\s*note)[\]\)】>〉》」』\-=*\s]*[:：]?\s*$/i},
  promo:{label:'선작·추천 부탁', maxLen:120,
    rx:/(?:선작|선호작|추천|댓글|코멘트|좋아요|구독|후원|쿠폰|별점)[^\n]{0,20}?(?:부탁|해\s*주세요|해\s*주시면|눌러\s*주|감사합니다|감사해요)/},
  url:{label:'URL·출처 표기', maxLen:160,
    rx:/(?:https?:\/\/|www\.)\S+|^.{0,20}(?:텍본|txt\s*파일|다운로드|출처)\s*[:：]/i},
  notice:{label:'공지·연재 안내', maxLen:120,
    rx:/^[\[\(【<〈《]\s*(?:공지|안내|알림|휴재|연재\s*공지|연재\s*안내|연재\s*주기)\s*[\]\)】>〉》]/},
};

// 사용자 정규식(한 줄에 하나) → RegExp 배열 (150자 상한·잘못된 식은 건너뜀)
function _compileNoiseCustom(text){
  const out=[];
  String(text||'').split('\n').map(s=>s.trim()).filter(Boolean).slice(0,30).forEach(p=>{
    if(p.length>150) return;
    try{ out.push(new RegExp(p)); }catch(e){}
  });
  return out;
}

function _isNoiseLine(t, presets, customRxs){
  for(const k of presets){
    const p=NOISE_PRESETS[k];
    if(!p||p.block) continue;
    if(p.maxLen&&t.length>p.maxLen) continue;
    if(p.rx.test(t)){
      // URL은 줄의 대부분이 주소일 때만 (본문 속 주소 언급은 유지)
      if(k==='url'){
        const urls=t.match(/(?:https?:\/\/|www\.)\S+/g)||[];
        const urlLen=urls.reduce((s,u)=>s+u.length,0);
        if(urls.length&&urlLen<t.length*0.4&&t.length>60) continue;
      }
      return true;
    }
  }
  for(const rx of customRxs){ if(rx.test(t)) return true; }
  return false;
}

// 잡음 줄 제거 — 반환 [줄 배열, 제거한 줄 수]
function _filterNoiseLines(lines, presets, customRxs){
  let end=lines.length;
  if(presets.includes('author')){
    const rx=NOISE_PRESETS.author.rx;
    for(let i=Math.floor(lines.length/2);i<lines.length;i++){
      const t=lines[i].trim();
      if(t&&t.length<=40&&rx.test(t)){ end=i; break; }
    }
  }
  const out=[];
  let removed=lines.length-end;
  for(let i=0;i<end;i++){
    const t=lines[i].trim();
    if(t&&_isNoiseLine(t, presets, customRxs)){ removed++; continue; }
    out.push(lines[i]);
  }
  return [out, removed];
}

// 고정 폭 줄바꿈 감지 — 대부분의 줄이 비슷한 최대 길이에서 끊겨 있으면 {width, charWrap}
//   일반 원고는 문단 길이가 제각각이라 최대 길이 부근에 몰리는 줄 비율이 낮음
function detectHardWrap(lineArrays){
  const lens=[];
  for(const lines of lineArrays){
    for(const l of lines){ const n=l.trim().length; if(n>=8) lens.push(n); }
  }
  if(lens.length<30) return null;
  lens.sort((a,b)=>a-b);
  const W=lens[Math.floor(lens.length*0.95)];
  if(W<20||W>200) return null;
  let band=0, exact=0, over=0, open=0;
  for(const lines of lineArrays){
    for(const l of lines){
      const t=l.trim(), n=t.length;
      if(n<8) continue;
      if(n>W*1.1) over++;
      else if(n>=W*0.85){
        band++;
        if(n===W||n===W-1) exact++;
        if(!_RX_SENT_END.test(t)) open++;
      }
    }
  }
  // 한 줄에 한 문장씩 쓰는 웹소설도 길이가 비슷하게 몰릴 수 있음 → 최대 길이 부근 줄의 절반 이상이
  // 문장 부호 없이 끝나야(문장 중간에서 잘림) 고정 폭 줄바꿈으로 판단
  if(band/lens.length<0.35||over/lens.length>0.02||open/band<0.5) return null;
  // 글자 단위 줄바꿈은 마지막 줄을 뺀 거의 모든 줄이 정확히 W자 — 단어 경계 줄바꿈은 길이가 W-몇 자로 흩어짐
  return {width:W, charWrap:exact/band>=0.85};
}

const _RX_SENT_END=/[.!?…。！？~♡♥★☆)\]」』"”'’>》〉:;]$/;
const _RX_LINE_OPEN=/^["“'‘「『(\[<《〈【\-—―*#]/;

// 줄바꿈 병합 — 거의 꽉 찬 줄이 문장 부호 없이 끝나고 다음 줄이 이어지면 한 문단으로 합침
//   반환 [줄 배열, 합친 줄 수]
function _mergeHardWrapLines(lines, wrap, fams){
  const out=[];
  let cur=null, lastLen=0, lastEndsSpace=false, merged=0;
  const flush=()=>{ if(cur!==null){ out.push(cur); cur=null; } };
  for(const raw of lines){
    const t=raw.trim();
    if(!t){ flush(); out.push(raw); lastLen=0; continue; }
    // 문장 부호로 시작하는 줄('.. 그랬다', ', 그리고')은 앞 줄의 연속 — 줄 길이와 무관하게 이어 붙임
    const contPunct=cur!==null&&/^[.,!?…‥)\]」』’”~:;]/.test(t);
    // 말줄임표로 끝난 줄은 문장 끝으로 보지 않음 ('...' 뒤에서 잘린 문단이 흔함)
    const endsSentence=cur!==null&&_RX_SENT_END.test(cur)&&!/(?:\.\.|…|‥)$/.test(cur);
    const canJoin=contPunct||(cur!==null&&lastLen>=wrap.width*0.85&&!endsSentence&&
      !_RX_LINE_OPEN.test(t)&&!_tocLineInfo(t, fams));
    if(canJoin){
      // 글자 단위로 잘린 원고는 그대로 붙이되, 잘린 자리가 공백이었으면(앞 줄 끝·이 줄 앞 공백) 공백 복원
      const sp=!contPunct&&(!wrap.charWrap||lastEndsSpace||/^\s/.test(raw));
      cur+=(sp?' ':'')+t;
      merged++;
    }else{
      flush();
      cur=t;
    }
    lastLen=t.length;
    lastEndsSpace=/\s$/.test(raw);
  }
  flush();
  return [out, merged];
}

// 기호 정리 (한 줄) — 말줄임표 통일 + 따옴표 스타일
function normalizeSymbolsLine(s, quoteStyle='keep'){
  let t=s
    .replace(/\.(?:\s?\.){2,}/g, m=>m.replace(/\s/g,'').length>=6?'……':'…')
    .replace(/‥{2,}/g,'……').replace(/‥/g,'…')
    .replace(/[。·ㆍ]{3,}/g,'…');
  if(quoteStyle==='curly'){
    t=t.replace(/"/g,(m,off,str)=>{ const p=str[off-1]; return (!p||/[\s(\[{「『<《〈—\-]/.test(p))?'“':'”'; })
       .replace(/(^|[\s(\[「『<《〈—\-])'(?=\S)/g,'$1‘')
       .replace(/(\S)'(?=$|[\s.,!?…)\]」』>》〉])/g,'$1’')
       .replace(/「/g,'“').replace(/」/g,'”').replace(/『/g,'‘').replace(/』/g,'’');
  }else if(quoteStyle==='straight'){
    t=t.replace(/[“”„‟「」]/g,'"').replace(/[‘’『』]/g,"'");
  }
  return t;
}

// ════════════════════════════════════════════════════════════
// ★ 맞춤법 자동 수정 — 오프라인 내장 사전 (확실한 표기 실수만 · 서버·외부 검사기 호출 없음)
//   기준(basis): 한글 맞춤법·표준어 규정(문화체육관광부 고시) 조항 · 외래어 표기법 · 표준국어대사전 표제어
//   tier 'typo'   : 말투로 쓸 일이 없는 철자 실수 → 서술·대사 모두 고침
//   tier 'speech' : 캐릭터 말투로 일부러 쓸 수 있는 것 → 서술에서만 고침 (따옴표 안 대사는 그대로)
//   문맥을 봐야 아는 것(던지/든지 · 가르키다 등)은 고치지 않고 SPELL_REVIEW로 '확인할 표현'만 알림
//   일부로→일부러 — '전체의 일부로 편입'은 정상이라 '일부로 저러는'처럼 뒷말로 확실한 자리만
//   챕터 제목은 applyTextCleanup이 넘기지 않으므로 목차는 바뀌지 않음
//   DOM 비의존 순수 함수 → tests/run-tests.js 섹션 32·36
// ════════════════════════════════════════════════════════════
const _SB={
  a5:'한글 맞춤법 제5항 (된소리)', a6:'한글 맞춤법 제6항 (구개음화)', a11:'한글 맞춤법 제11항 (률·율)', a18:'한글 맞춤법 제18항 (용언의 활용)', a21:'한글 맞춤법 제21항 (겹받침 파생어)', a25:'한글 맞춤법 제25항 (-이 부사)', a27:'한글 맞춤법 제27항 (며칠)',
  a30:'한글 맞춤법 제30항 (사이시옷)', a35:'한글 맞춤법 제35항 (되어→돼 · 뵈어→봬)', a36:'한글 맞춤법 제36항 (ㅣ+어 준말)',
  a40:'한글 맞춤법 제40항 (-하- 준말)', a41:'한글 맞춤법 제41항 (조사 붙여쓰기)', a42:'한글 맞춤법 제42항 (의존 명사)', a51:'한글 맞춤법 제51항 (-이·-히)',
  a53:'한글 맞춤법 제53항 (-ㄹ게·-ㄹ걸)', a56:'한글 맞춤법 제56항 (-던·-든)', a57:'한글 맞춤법 제57항 (구별하여 적는 말)', s9:'표준어 규정 제9항 (ㅣ 역행 동화)', s10:'표준어 규정 제10항 (단모음)', s16:'표준어 규정 제16항 (준말)', s12:'표준어 규정 제12항 (윗-·위-)', loan:'외래어 표기법', dic:'표준국어대사전 표제어',
};
// 낱말 목록 — '틀린표기>맞는표기' · 앞 '^': 낱말 첫머리에서만 (앞 글자가 한글이면 다른 낱말)
//   ★ 정규식 lookbehind 금지 — Safari 16.4 미만에서 parser.js 전체가 구문 오류 (README 권장 Safari 15+)
function _spellWords(tier, basis, list){
  return list.trim().split(/\s+/).map(p=>{
    const head=p[0]==='^';
    const [from,to]=(head?p.slice(1):p).split('>').map(x=>x.replace(/_/g,' '));
    return head
      ?[tier,from,to,basis,new RegExp('(^|[^가-힣])'+from,'g'),(m,b)=>b+to]
      :[tier,from,to,basis,new RegExp(from,'g')];
  });
}
// 규칙마다 '이 글자가 없으면 볼 필요 없음' — 정규식에서 묶음·선택을 뺀 가장 긴 한글 토막 (한 글자뿐이면 _SPELL_GATE로 지정)
const _SPELL_GATE={'이였다':['이였','이예요'],'거에요':['거에요','꺼에요','뭐에요'],'않됐':['않됬','않됐'],'-ㄹ런지':['런지','른지'],'했읍니다':['읍니다'],'건내다':['건내','건냈'],'건들이다':['건들'],'수근거리다':['수근'],'모자르다':['모자르'],'쳐먹다·쳐박다·쳐넣다':['쳐먹','쳐박','쳐넣'],'삼가하다':['삼가하','삼가해'],'-던 말던':['말던'],'되었던 간에':['되었던','됐던'],'들이키다':['들이키','들이킨','들이킬'],'날라가다':['날라'],'-함으로서':['으로서'],'흥미를 돋구다':['돋구','돋궈','돋궜'],'부셔버리다':['부셔'],'깜짝 놀랬':['놀랬'],'-기를 바랬':['바랬'],'-기를 바래야':['바래야']};
function _spellGate(from, rx){
  if(_SPELL_GATE[from]) return _SPELL_GATE[from];
  let s=rx.source.replace(/\[[^\]]*\]/g,'|');
  for(let p='';p!==s;){ p=s; s=s.replace(/\([^()]*\)[?*]?/g,'|'); }
  const lit=(s.match(/[가-힣]+(?: [가-힣]+)*/g)||[]).sort((a,b)=>b.length-a.length)[0];
  return [lit||from];
}
const SPELL_RULES=[
  // '않'은 '-지' 뒤에서만 — 아래 '되서·되요' 규칙보다 먼저 (않되서 → 안 되서 → 안 돼서)
  ['typo','않됐','안 됐',_SB.a35,/않[됬됐]/g],
  ['typo','않돼','안 돼',_SB.a35,/않돼/g],
  // '-지(는·도·만) 않되'·'-진 않되'는 정상 연결 어미 — 앞부분을 함께 잡아 그대로 돌려줌
  ['typo','않되','안 되',_SB.a35,/(지[는도만]?\s*|진\s*)?않되/g,(m,p)=>p?m:'안 되'],
  // 제35항 — '되어'로 풀리는 자리만 '돼' ('되도 않는 소리'·'돼지'는 정상이라 넣지 않음)
  ..._spellWords('typo',_SB.a35,'됬>됐 되서>돼서 되야>돼야 되요>돼요 되있>돼_있 돼는>되는 돼면>되면 돼며>되며 돼니>되니 돼네>되네 돼겠>되겠 돼었>되었 돼어>되어 돼도록>되도록 됀>된 됄>될 됌>됨 뵈요>봬요'),
  // 제27항 붙임 2 — '몇 일'도 '며칠' ('몇일까'·'몇 일꾼'은 정상)
  ['typo','몇일','며칠',_SB.a27,/몇일(?![까지])/g],
  ['typo','몇 일','며칠',_SB.a27,/몇 일(?=[을간째]|이\s?(?:지[나났난]|흘[러렀]|걸[리렸]|남)|\s?동안|\s?(?:전|후|뒤)(?![가-힣])|[.,?!…])/g],
  // 제11항 — 모음·ㄴ 받침 뒤는 '율', 그 밖은 '률' (이름과 겹치지 않게 낱말로만)
  ..._spellWords('typo',_SB.a11,'출생율>출생률 성공율>성공률 합격율>합격률 경쟁율>경쟁률 명중율>명중률 적중율>적중률 취업율>취업률 사망율>사망률 시청율>시청률 수익율>수익률 실업율>실업률 가입율>가입률 활용율>활용률 이용율>이용률 ^확율>확률 ^승율>승률 비률>비율 환률>환율 백분률>백분율 생존률>생존율 할인률>할인율 치사률>치사율 실패률>실패율 증가률>증가율 감소률>감소율 투표률>투표율 점유률>점유율'),
  // 제40항 붙임 — 'ㄱ·ㅂ·ㅅ 받침+하'가 통째로 줄면 '-지'
  ['typo','생각치','생각지',_SB.a40,/생각치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','익숙치','익숙지',_SB.a40,/익숙치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','넉넉치','넉넉지',_SB.a40,/넉넉치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','깨끗치','깨끗지',_SB.a40,/깨끗치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','섭섭치','섭섭지',_SB.a40,/섭섭치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','탐탁치','탐탁지',_SB.a40,/탐탁치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','떳떳치','떳떳지',_SB.a40,/떳떳치(?=\s?(?:않|못|도|는|만))/g],
  ['typo','녹록치','녹록지',_SB.a40,/녹록치(?=\s?(?:않|못|도|는|만))/g],
  ..._spellWords('typo',_SB.a40,'생각컨대>생각건대 서슴치>서슴지'),
  // 제51항
  ..._spellWords('typo',_SB.a51,'곰곰히>곰곰이 깨끗히>깨끗이 일일히>일일이 틈틈히>틈틈이 번번히>번번이 따뜻히>따뜻이 가까히>가까이 느긋히>느긋이 버젓히>버젓이 산뜻히>산뜻이 의젓히>의젓이 반듯히>반듯이 빠듯히>빠듯이 뚜렷히>뚜렷이 또렷히>또렷이 꼿꼿히>꼿꼿이 샅샅히>샅샅이 겹겹히>겹겹이 낱낱히>낱낱이 헛되히>헛되이 ^솔직이>솔직히 ^가만이>가만히  ^꼼꼼이>꼼꼼히 ^촘촘이>촘촘히 깊숙히>깊숙이 나지막히>나지막이 나즈막히>나지막이 ^간간히>간간이 빽빽히>빽빽이'),
  // 제30항 — 한자어끼리·된소리와 거센소리 앞에는 사이시옷을 적지 않음
  ..._spellWords('typo',_SB.a30,'촛점>초점 ^헛점>허점 ^잇점>이점 ^갯수>개수 소숫점>소수점 뒷처리>뒤처리 뒷통수>뒤통수 뒷편>뒤편 뒷쪽>뒤쪽 뒷꿈치>뒤꿈치 뒷꽁무니>뒤꽁무니 뒷풀이>뒤풀이'),
  ['typo','댓가','대가',_SB.a30,/(^|[^가-힣])댓가(?!지)/g,(m,b)=>b+'대가'],
  ..._spellWords('typo',_SB.s12,'윗층>위층 윗쪽>위쪽 아랫층>아래층 아랫쪽>아래쪽 윗턱>위턱'),
  // 제18항 — 'ㅡ' 탈락·'르' 활용
  ..._spellWords('typo',_SB.a18,'잠궈>잠가 잠궜>잠갔 담궈>담가 담궜>담갔 치뤄>치러 치뤘>치렀 치룬>치른 치룰>치를 추스려>추슬러 추스렸>추슬렀 추스리>추스르 날으는>나는 거칠은>거친 낯설은>낯선'),
  ..._spellWords('typo',_SB.a5,'덥썩>덥석 싹뚝>싹둑 깍뚜기>깍두기 법썩>법석 몹씨>몹시 갑짜기>갑자기 납짝>납작 시끌벅쩍>시끌벅적 북쩍>북적'),
  ..._spellWords('typo',_SB.a21,'넓찍>널찍 넓다랗>널따랗 짧막>짤막 짧다랗>짤따랗 얇팍>얄팍'),
  ..._spellWords('typo',_SB.a25,'일찌기>일찍이'),
  ..._spellWords('typo',_SB.s9,'가랭이>가랑이 지푸래기>지푸라기 아지랭이>아지랑이'),
  ..._spellWords('typo',_SB.s10,'^으례>으레 괴퍅>괴팍'),
  // 표준어 규정 제16항 — 준말에는 모음 어미를 붙이지 않음
  ..._spellWords('typo',_SB.s16,'머물어>머물러 머물었>머물렀 서둘어>서둘러 서둘었>서둘렀 서툴어>서툴러 서툴었>서툴렀 내딛어>내디뎌 내딛었>내디뎠'),
  // 준말·서술격 조사
  ..._spellWords('typo',_SB.dic,'아니예요>아니에요 아니여서>아니어서 아니였>아니었 십시요>십시오'),
  // '이였·이예요' — '길동이였다'(이름+이)는 정상이라, 이름일 수 없는 명사 뒤에서만 ('길이였다'는 길이+였다로 정상)
  ['typo','이였다','이었다',_SB.dic,/((?:것|뿐|곳|때문|편|시간|사람|상황|모습|생각|순간|마음|얼굴|표정|눈빛|느낌|이름|수준|기분|죽음|웃음|소문|인간|정답|최악|대박|기적|목적|감동적)|(?:^|[^가-힣])(?:중|일|말|날|밤|놈|집|힘|몸|방|문|손|적))이(였|예요)/g,(m,a,b)=>a+'이'+(b==='였'?'었':'에요')],
  ['typo','했읍니다','했습니다',_SB.dic,/([있없했였었았겠됐갔왔])읍니다/g,(m,p)=>p+'습니다'],
  ['typo','사람으로써','사람으로서',_SB.dic,/(사람|인간|남자|여자|부모|아버지|어머니|스승|제자|학생|친구|가족|자식|기사|황제|국왕|군인|의사|작가|팬|책임자|경영자|지도자|식구|신하|백성|동료)(으?)로써/g,(m,a,b)=>a+b+'로서'],
  ['typo','예상한데로','예상한 대로',_SB.a42,/((?:예상|말|생각|약속|명령|지시|원|바라|시키|듣던|하던|평소)[한하]?[는]?)\s?데로/g,(m,p)=>/[한는던]$/.test(p)?p+' 대로':m],
  ['typo','구지','굳이',_SB.a6,/(^|[^가-힣])구지(?=\s[가-힣])/g,(m,b)=>b+'굳이'],
  // '머무릅니다'·'무릅 쓰고'는 건드리지 않음
  ['typo','무릅','무릎',_SB.dic,/(^|[^가-힣])무릅(?!니|\s?[쓰써썼쓴쓸씀])/g,(m,b)=>b+'무릎'],
  // 낱말 첫머리만 — '등쳐먹다·망쳐먹다·고쳐먹다'는 정상
  ['typo','쳐먹다·쳐박다·쳐넣다','처먹다·처박다·처넣다',_SB.dic,/(^|[^가-힣])쳐(?=먹|박[아았은는고히힌혀혔]|넣)/g,(m,b)=>b+'처'],
  ['typo','건내다','건네다',_SB.dic,/(^|[^가-힣])건(내(?=[주는고며자려]|준|줬|줄)|냈)/g,(m,b,c)=>b+'건'+(c==='냈'?'넸':'네')],
  ['typo','수근거리다','수군거리다',_SB.dic,/수근수근|수근(?=거[리린렸려]|댔|대[는며고])/g,m=>m.length>2?'수군수군':'수군'],
  ['typo','거에요','거예요',_SB.dic,/([거꺼뭐])에요/g,(m,p)=>p+'예요'],
  // 제41항 — '밖에'는 조사. ㄹ 받침 뒤의 '수'만 ('홍수 밖에'는 정상)
  ['typo','수 밖에','수밖에',_SB.a41,/([가-힣])( ?)수 밖에(?=\s?(?:없|안))/g,(m,a,s)=>(a.charCodeAt(0)-0xAC00)%28===8?a+' 수밖에':m],
  // 역활 뒤에 조사·문장부호가 올 때만 ('지역활동'·'무역활동'·'지역활성화'는 정상 합성어)
  ['typo','역활','역할',_SB.dic,/역활(?=[을이은의도과와에만로]|[^가-힣]|$)/g],
  ['typo','나란이','나란히',_SB.a51,/(^|[^가-힣])나란이(?=\s|$)/g,(m,b)=>b+'나란히'],
  // '어의 없이'(御醫, 궁중 의원)는 사극·로판에 나오는 정상 표현 — 붙여 쓴 것만
  ['typo','어의없','어이없',_SB.dic,/어의없/g],
  ['typo','왠 ','웬 ',_SB.dic,/(^|[^가-힣])왠(?=\s[가-힣])/g,(m,b)=>b+'웬'],
  // '금새'(물건값)는 '금새가 비싸다'처럼 조사가 붙음 — 홀로 쓴 부사만
  ['typo','금새','금세',_SB.dic,/(^|[^가-힣])금새(?![가-힣])/g,(m,p)=>p+'금세'],
  // 이름·단위와 겹치지 않게 활용 어미가 올 때만 ('알헤메시'(도시)·'1헤메가'(길이 단위)는 정상)
  ['typo','헤메다','헤매다',_SB.dic,/(^|[^가-힣0-9])헤메(?=[고는다며던지질기인일었였어니네])/g,(m,b)=>b+'헤매'],
  ['typo','눈쌀','눈살',_SB.dic,/눈쌀(?!쌀)/g],
  ['typo','돼고','되고',_SB.a35,/돼고(?!기)/g],
  // '사건들이다·물건들이다'는 정상 — 낱말 첫머리만
  ['typo','건들이다','건드리다',_SB.dic,/(^|[^가-힣])건들(?:이(?=[는고며지면자기다려])|인(?![가-힣])|여(?=[서도야라]|\s)|였)/g,(m,b)=>b+'건드'+({이:'리',인:'린',여:'려',였:'렸'})[m[m.length-1]]],
  ['typo','치루다','치르다',_SB.a18,/(^|[^가-힣])치루(?=[고며지기자]|는[\s데]|면[서\s])/g,(m,b)=>b+'치르'],
  ['typo','모자르다','모자라다',_SB.dic,/모자르(?=[고는며지면자기다])/g,'모자라'],
  ['typo','갈갈이 찢다','갈가리 찢다',_SB.dic,/갈갈이(?=\s?찢)/g,'갈가리'],
  ['typo','겉잡을 수 없다','걷잡을 수 없다',_SB.a57,/겉잡을(?=\s?수\s?(?:없|조차|도))/g,'걷잡을'],
  // '송희안'(이름)은 정상 — '희안하다'만
  ['typo','희안하다','희한하다',_SB.dic,/(^|[^가-힣])희안(?=[한하해했])/g,(m,b)=>b+'희한'],
  ['typo','깍다','깎다',_SB.dic,/(^|[^꼴딸재째깍짤찰철덜])깍(?=[아았는은을던고여였])/g,(m,b)=>b+'깎'],
  ['typo','움추리다','움츠리다',_SB.dic,/움추(?=[리려려린렸릴])/g,'움츠'],
  ['typo','삼가하다','삼가다',_SB.dic,/삼가(하(?=[고는며지세시십라던]|$)|해(?=\s?주))/g,'삼가'],
  ['typo','-ㄹ런지','-ㄹ는지',_SB.dic,/([할될갈올볼있을])[런른]지/g,(m,p)=>p+'는지'],
  ['typo','찌게','찌개',_SB.dic,/((?:김치|된장|부대|두부|동태|참치|청국장)\s?)찌게/g,(m,p)=>p+'찌개'],
  ['typo','들어나다','드러나다',_SB.dic,/(^|[^가-힣])들어(?=났|난(?![가-힣])|나는|나자|나지)/g,(m,b)=>b+'드러'],
  ..._spellWords('typo',_SB.dic,'오랫만>오랜만 왠일>웬일 왠만>웬만 왠걸>웬걸 웬지>왠지 설겆이>설거지 짜집기>짜깁기 뒤치닥거리>뒤치다꺼리 넓직>널찍 ^닥달>닦달 파해치>파헤치 파해쳐>파헤쳐 뒤덮히>뒤덮이 ^해메>헤매 ^해매>헤매 내팽겨>내팽개 눈꼽>눈곱 널부러>널브러 어줍잖>어쭙잖 오지랍>오지랖 얼키고설키>얽히고설키 부시시>부스스 ^으시대>으스대 ^으시시>으스스 무릎쓰>무릅쓰 무릎써>무릅써 무릎썼>무릅썼 부딛치>부딪치 부딛쳐>부딪쳐 부딛쳤>부딪쳤 부딛히>부딪히 부딛혀>부딪혀 부딛혔>부딪혔 꺼꾸로>거꾸로 통채로>통째로 송두리채>송두리째 하마트면>하마터면 어물쩡>어물쩍 흐리멍텅>흐리멍덩 마음데로>마음대로 제멋데로>제멋대로 맘데로>맘대로 ^그데로>그대로 ^이데로>이대로 ^궂이>굳이 뇌졸증>뇌졸중 육계장>육개장 ^요컨데>요컨대 옴싹달싹>옴짝달싹 안절부절하>안절부절못하 쭈꾸미>주꾸미 졸립다>졸리다 걸맞는>걸맞은 알맞는>알맞은 어쨋>어쨌 아둥바둥>아등바등 ^비로서>비로소 짖궂>짓궂 ^배낀>베낀 단촐>단출 빈털털이>빈털터리 쫒>쫓 웅큼>움큼 곱배기>곱빼기 꼭둑각시>꼭두각시 구비구비>굽이굽이 핼쓱>핼쑥 핼슥>핼쑥 쑥맥>숙맥 새벽녁>새벽녘 동녁>동녘 부억>부엌 엉겹결>엉겁결 재털이>재떨이 허구헌>허구한 들여마시>들이마시 들여마셨>들이마셨 처다보>쳐다보 뱉아>뱉어 뱉았>뱉었 홀홀단신>혈혈단신 절대절명>절체절명 풍지박산>풍비박산 야밤도주>야반도주 유도심문>유도신문 포복졸도>포복절도 환골탈퇴>환골탈태 일사분란>일사불란 희희낙낙>희희낙락 중구남방>중구난방'),
  // ── Phase 47: 소설 6권에서 놓쳤던 표기 — 같은 글자의 정상 낱말이 있으면 앞뒤 말로 확실한 자리만 ──
  // '~하던 말던'·'어찌 되었던 간에' — 고르는 뜻
  ['typo','-던 말던','-든 말든',_SB.a56,/([가-힣])던(지?)(\s?)말던(지?)(?![가-힣])/g,(m,a,b,c,d)=>a+'든'+b+c+'말든'+d],
  ['typo','되었던 간에','되었든 간에',_SB.a56,/(되었|됐)던(지?)(?=\s간에)/g,(m,a,b)=>a+'든'+b],
  // '뿌리채소'는 정상
  ['typo','뿌리채','뿌리째',_SB.dic,/뿌리채(?=로?\s?(?:뽑|흔들))/g],
  // '안쪽으로 들이키다'(옮기다)는 정상 — 마시는 것·숨 뒤에서만
  ['typo','들이키다','들이켜다',_SB.dic,/((?:숨|바람|술|잔|병|물|국|죽|맥주|와인|커피|모금|꿀꺽|벌컥|쭉)(?:을|를|만|도)?\s(?:[가-힣]+\s){0,3}?)들이(키(?=[고는며려던면지기자다시])|킨(?![가-힣])|킬(?=\s))/g,(m,a,b)=>a+'들이'+({키:'켜',킨:'켠',킬:'켤'})[b]],
  // '짐을 날라 오다'·'하인이 날라온 음식'은 정상 — 날아다니는 것 뒤에서만
  ['typo','날라가다','날아가다',_SB.dic,/((?:^|[^가-힣])(?:목|모가지|목숨|칼|화살|포탄|포격|총알|탄환|문자|주먹|뚝배기|파편)(?:이|가|은|는|도)?\s(?:(?:진작에|댕겅|바로|벌써|휙|훅)\s)?|댕겅\s)날라(?=[가간갔갈오온올왔와])/g,(m,a)=>a+'날아'],
  ['typo','일부로 그러다','일부러 그러다',_SB.dic,/(^|[^가-힣\s]\s?|[^의\s]\s)일부로(?=\s(?:저러|그러|그랬|이러|모른\s?척|못\s?본\s?척))/g,(m,a)=>a+'일부러'],
  ['typo','-라고 일부로','-라고 일부러',_SB.dic,/([가-힣]라고\s)일부로(?=\s)/g,(m,a)=>a+'일부러'],
  ..._spellWords('typo',_SB.a51,'멀찍히>멀찍이 수북히>수북이 두둑히>두둑이 수두룩히>수두룩이 일찍히>일찍이'),
  ..._spellWords('typo',_SB.dic,'높히>높이 높혀>높여 높혔>높였 높힌>높인 높힐>높일 덮히>덮이 덮혀>덮여 덮혔>덮였 덮힌>덮인 덮힐>덮일'),
  // '빛이 바랬다'는 정상 — '~하길·~하기를' 뒤에서만
  ['typo','-기를 바랬','-기를 바랐',_SB.dic,/((?:[가-힣]길|[가-힣]기를|[가-힣]기만을?)\s)바랬/g,(m,a)=>a+'바랐'],
  ['speech','-기를 바래야','-기를 바라야',_SB.dic,/((?:[가-힣]길|[가-힣]기를|[가-힣]기만을?)\s)바래야/g,(m,a)=>a+'바라야'],
  ..._spellWords('typo',_SB.dic,'예상컨데>예상컨대 단언컨데>단언컨대 맹세컨데>맹세컨대 장담컨데>장담컨대 짐작컨데>짐작건대'),
  ..._spellWords('typo',_SB.a30,'^싯가>시가 인삿말>인사말 ^뒷태>뒤태'),
  ['typo','멋적다','멋쩍다',_SB.dic,/(^|[^가-힣])멋적(?=[게은기어었다])/g,(m,b)=>b+'멋쩍'],
  // '이인임으로서'(이름)·'모임으로서'(자격)는 정상 — 목적어나 '-지 않음·못함' 뒤의 명사형에서만
  ['typo','-함으로서','-함으로써',_SB.a57,/([을를]\s(?!마음|모임|선임|책임|이인임)[가-힣]+[함줌임음김짐침]|지\s(?:않음|못함))으로서/g,(m,a)=>a+'으로써'],
  // '안경 도수를 돋구다'는 정상
  ['typo','흥미를 돋구다','흥미를 돋우다',_SB.dic,/((?:흥미|분위기|흥|입맛|식욕|사기|용기|긴장감|기운|양기)(?:를|을)\s(?:[가-힣]+\s)?)돋(구|궈|궜)/g,(m,a,b)=>a+'돋'+({구:'우',궈:'워',궜:'웠'})[b]],
  ['typo','되뇌이다','되뇌다',_SB.dic,/되뇌이(?=[는고며면지기던자])/g,'되뇌'],
  ['speech','설레이다','설레다',_SB.dic,/설레이(?=[는고며면지기던])/g,'설레'],
  ['typo','깜짝 놀랬','깜짝 놀랐',_SB.dic,/((?:화들짝|깜짝|얼마나)\s)놀랬/g,(m,a)=>a+'놀랐'],
  // '눈이 부셔'는 정상
  ['typo','부셔버리다','부숴버리다',_SB.dic,/(눈이?\s|[가-힣])?부셔(?=\s?버[려렸리린릴])/g,(m,a)=>a?m:'부숴'],
  ..._spellWords('typo',_SB.dic,'부숴지>부서지 부숴져>부서져 부숴졌>부서졌 부셔져>부서져 부셔졌>부서졌 부셔지>부서지 ^금새라도>금세라도 ^모자른>모자란 깡총깡총>깡충깡충 승락>승낙 흉칙>흉측 거짓말장이>거짓말쟁이 잠구는>잠그는 잠구고>잠그고'),
  // 외래어 — 조사가 달라지지 않는 것만
  ..._spellWords('typo',_SB.loan,'메세지>메시지 컨텐츠>콘텐츠 악세사리>액세서리 소세지>소시지 초콜렛>초콜릿 스케쥴>스케줄 텔레비젼>텔레비전 카톨릭>가톨릭 바베큐>바비큐 ^부페>뷔페 리더쉽>리더십 멤버쉽>멤버십 스킨쉽>스킨십 쥬스>주스'),
  // ㄹ께 → ㄹ게: 미래·의지 어미 — 뒤에 '요'나 문장부호가 올 때만 ('라울께 보고'·'가을께 돌아'·'열 살께 일'은 높임·때 '께')
  ['speech','ㄹ께','ㄹ게',_SB.a53,/([할갈볼줄올될잘살알놀쓸둘울을릴낼킬칠뺄켤뛸])께(?=요|[.,!?…~"”'’」』)\]】]|$)/g,(m,p1)=>p1+'게'],
  ['speech','ㄹ껄','ㄹ걸',_SB.a53,/([할갈볼줄올될잘살알놀쓸둘울을릴낼])껄(?=요|[.,!?…~"”'’」』)\]】]|\s|$)/g,(m,p1)=>p1+'걸'],
  ..._spellWords('speech',_SB.a18,'어떻해>어떡해'),
  // 무협 고어 '내노라'(내놓아라)는 대사에 나옴 — 서술의 '내노라하는'만 '내로라'로
  ..._spellWords('speech',_SB.dic,'내노라>내로라 할려고>하려고 될려고>되려고 볼려고>보려고 설레임>설렘 궁시렁>구시렁 응큼>엉큼 괜시리>괜스레 애시당초>애당초 주구장창>주야장천 화이팅>파이팅'),
  ['speech','하는 바램','하는 바람',_SB.dic,/((?:하|라|다)는|싶은|간절한|작은)(\s?)바램/g,(m,a,b)=>a+b+'바람'],
  ['speech','할꺼야','할 거야',_SB.a42,/([할갈볼올될줄]|[있없않같]을)꺼(?=[야예에다니면고라])/g,(m,p)=>p+' 거'],
  ..._spellWords('speech',_SB.a36,'바꼈>바뀌었 바껴>바뀌어 사겼>사귀었 ^사겨>사귀어'),
].map(([tier,from,to,basis,rx,rep])=>({tier, from, to, basis, rx, rep:rep||to, label:from+'→'+to, gate:_spellGate(from,rx)}));
// 문맥을 봐야 맞고 틀림을 아는 표현 — 고치지 않고 EPUB 검수에서 '확인할 표현'으로만 보여 줌
const SPELL_REVIEW=[
  ['-던지','지난 일이면 -던지, 고르는 뜻이면 -든지','한글 맞춤법 제56항 (-던·-든)',/[가-힣]던지[^.!?…"”\n]{0,12}[가-힣]던지/g],
  ['가르키다','방향이면 가리키다, 지식이면 가르치다','한글 맞춤법 제57항 (구별하여 적는 말)',/가르[키킨킬켜켰]/g],
  ['보다 낳다','더 좋다는 뜻이면 낫다 (나은 · 나아)',_SB.dic,/보다 (?:더 )?낳[은다아겠]/g],
  ['되도','되어도로 풀리면 돼도',_SB.a35,/되도(?=[,\s])(?!\s?(?:않|못))/g],
  ['이였 · 이예요','받침 있는 말 뒤는 이었 · 이에요 (이름 뒤 길동이였다는 정상)',_SB.dic,/[가-힣]이(?:였|예요)/g],
].map(([key,hint,basis,rx])=>({key, hint, basis, rx}));
// 빠른 거르기 — 사전 글자가 하나도 없는 줄은 정규식 묶음을 돌리지 않음 (줄 수에 선형)
const _SPELL_ANY_RX=new RegExp([...new Set(SPELL_RULES.flatMap(r=>r.gate))].join('|'));
// 줄에 있는 글자로 돌릴 규칙만 고름 — 첫 글자 표로 찾아 규칙 수가 늘어도 줄 길이에만 비례
const _SPELL_BY_CHAR=new Map();
SPELL_RULES.forEach((r,i)=>r.gate.forEach(g=>{ const c=g[0]; if(!_SPELL_BY_CHAR.has(c)) _SPELL_BY_CHAR.set(c,[]); _SPELL_BY_CHAR.get(c).push([g,i]); }));
function _spellCandidates(s){
  const ids=new Set();
  for(let k=0;k<s.length;k++){
    const list=_SPELL_BY_CHAR.get(s[k]);
    if(list) for(const [g,i] of list) if(!ids.has(i)&&s.startsWith(g,k)) ids.add(i);
  }
  return [...ids].sort((a,b)=>a-b).map(i=>SPELL_RULES[i]);
}
const _SPELL_BASIS=new Map(SPELL_RULES.map(r=>[r.label,r.basis]));
// 고친 표기의 근거 (라벨 '됬→됐' → '한글 맞춤법 제35항 …') — 검수 카드·전후 비교에서 보여 줌
function spellBasis(label){ return _SPELL_BASIS.get(label)||''; }
// 고치지 않고 확인만 권하는 표현 → [{key, text}] (예외 표기에 key를 적으면 빼 줌)
function reviewSpellingLine(line, skipKeys){
  const s=String(line??''), out=[];
  for(const r of SPELL_REVIEW){
    if(skipKeys?.has?.(r.key)) continue;
    r.rx.lastIndex=0;
    let m;
    while((m=r.rx.exec(s))) out.push({key:r.key, text:m[0]});
  }
  return out;
}

// 사용자가 적은 예외 표기 → 건너뛸 규칙 키(from) — '할께'처럼 규칙이 고칠 실제 표기를 적어도 인식
function _resolveSpellSkip(entries){
  const out=new Set();
  const list=(entries||[]).map(x=>String(x).trim()).filter(Boolean);
  if(!list.length) return out;
  for(const r of SPELL_RULES){
    const rx=new RegExp(r.rx.source);
    if(list.some(e=>e===r.from||rx.test(e))) out.add(r.from);
  }
  return out;
}

// 대사 구간 — 여는 글자 → 닫는 글자. [] 【】는 채팅·시스템 창 대사
const _DLG_PAIRS={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'",'[':']','【':'】'};
const _DLG_CLOSE_ONLY=new Set(['”','’','」','』',']','】']);
const _DLG_ANY_RX=/["'“‘「『\[【”’」』\]】]/;
// 한 줄 대사 구간 나누기 + 다음 줄로 이어지는 열린 따옴표(carry: 기다리는 닫는 글자, 없으면 '')
//   · carry가 있으면 그 닫는 글자까지 대사 (없으면 줄 전체가 대사, carry 유지)
//   · carry가 없는데 여는 글자보다 짝 없는 닫는 글자(” 」 』 ] 】 ’)가 먼저 나오면 거기까지 앞 줄에서 이어진 대사
//   · 닫히지 않은 여는 글자는 줄 끝까지 대사이고 다음 줄로 carry
function _dialogueScan(line, carry){
  const s=String(line??'');
  const out=[];
  let i=0, start=0, wait=carry||'';
  if(wait){
    const end=s.indexOf(wait);
    if(end<0) return {spans:s?[{text:s, dialogue:true}]:[], carry:wait};
    out.push({text:s.slice(0,end+1), dialogue:true});
    i=start=end+1; wait='';
  }else{
    for(let k=0;k<s.length;k++){
      const ch=s[k];
      if(_DLG_PAIRS[ch]!==undefined) break;
      if(_DLG_CLOSE_ONLY.has(ch)){ out.push({text:s.slice(0,k+1), dialogue:true}); i=start=k+1; break; }
    }
  }
  while(i<s.length){
    const close=_DLG_PAIRS[s[i]];
    if(close===undefined){ i++; continue; }
    if(i>start) out.push({text:s.slice(start,i), dialogue:false});
    const end=s.indexOf(close, i+1);
    if(end<0){ out.push({text:s.slice(i), dialogue:true}); return {spans:out, carry:close}; }
    out.push({text:s.slice(i,end+1), dialogue:true});
    i=start=end+1;
  }
  if(start<s.length) out.push({text:s.slice(start), dialogue:false});
  return {spans:out, carry:''};
}
// 대사 구간 나누기 (한 줄 단독) — 조각을 이으면 원래 줄과 같음
function splitDialogueSpans(line){
  return _dialogueScan(line, '').spans;
}

// 한 줄 고치기 → {text, hits:[라벨...], carry} · skip: 건너뛸 규칙 키(Set, 예: '금새', 'ㄹ께')
//   carry: 앞 줄에서 닫히지 않은 따옴표의 닫는 글자 (applyTextCleanup이 챕터 안에서 이어 줌)
function fixSpellingLine(line, skip, carry=''){
  const s=String(line??'');
  const hits=[];
  const nextCarry=()=>(carry||_DLG_ANY_RX.test(s))?_dialogueScan(s, carry).carry:'';
  if(!_SPELL_ANY_RX.test(s)) return {text:s, hits, carry:nextCarry()};
  const sk=(skip&&typeof skip.has==='function')?skip:new Set();   // instanceof 대신 — 다른 실행 영역(Worker·테스트 vm)의 Set도 허용
  // 실제로 바뀐 곳만 횟수에 넣음 (않되처럼 앞부분을 잡아 그대로 돌려주는 규칙)
  const run=(t,r)=>t.replace(r.rx,(...a)=>{
    const m=a[0];
    const out=typeof r.rep==='function'?r.rep(...a):r.rep;
    if(out!==m) hits.push(r.label);
    return out;
  });
  let t=s;
  const cand=_spellCandidates(s).filter(r=>!sk.has(r.from));
  for(const r of cand) if(r.tier==='typo') t=run(t,r);
  const scan=(carry||_DLG_ANY_RX.test(t))?_dialogueScan(t, carry):{spans:[{text:t, dialogue:false}], carry:''};
  const speech=cand.filter(r=>r.tier==='speech');
  if(speech.length){
    t=scan.spans.map(sp=>sp.dialogue?sp.text:speech.reduce((acc,r)=>run(acc,r), sp.text)).join('');
  }
  return {text:t, hits, carry:scan.carry};
}

// 설정 탭 '본문 정리' 옵션 읽기 (UI 전용)
function getTextCleanupOpts(){
  const el=id=>document.getElementById(id);
  return {
    noise:        el('optNoiseFilter')?.checked===true,
    noisePresets: Object.keys(NOISE_PRESETS).filter(k=>el('optNoise_'+k)?.checked===true),
    noiseCustom:  el('optNoiseCustom')?.value||'',
    hardWrap:     el('optHardWrap')?.checked===true,
    mergeShort:   el('optMergeShortLines')?.checked===true,
    symbols:      el('optNormalizeSymbols')?.checked===true,
    quoteStyle:   el('optQuoteStyle')?.value||'keep',
    spellFix:     el('optSpellFix')?.checked===true,
    spellSkip:    (el('optSpellSkip')?.value||'').split(/[,\s、，]+/).map(s=>s.trim()).filter(Boolean),
  };
}

// 챕터 배열에 정리 단계 적용 → {chapters, stats:{noise, wrap, symbols, wrapInfo}}
function applyTextCleanup(chapters, opts={}){
  const stats={noise:0, wrap:0, symbols:0, wrapInfo:null, spell:0, spellWords:{}};
  if(!Array.isArray(chapters)||!chapters.length) return {chapters, stats};
  const anyOn=(opts.noise&&(opts.noisePresets?.length||String(opts.noiseCustom||'').trim()))||
    opts.hardWrap||opts.mergeShort||opts.symbols||opts.spellFix;
  if(!anyOn) return {chapters, stats};
  const fams=_tocFamilies();
  const presets=opts.noise?(opts.noisePresets||[]):[];
  const customRxs=opts.noise?_compileNoiseCustom(opts.noiseCustom):[];
  let bodies=chapters.map(c=>String(c[1]||'').replace(/\r\n?/g,'\n').split('\n'));
  if(presets.length||customRxs.length){
    bodies=bodies.map(lines=>{ const [o,n]=_filterNoiseLines(lines, presets, customRxs); stats.noise+=n; return o; });
  }
  if(opts.hardWrap){
    const wrap=detectHardWrap(bodies);
    stats.wrapInfo=wrap;
    if(wrap) bodies=bodies.map(lines=>{ const [o,n]=_mergeHardWrapLines(lines, wrap, fams); stats.wrap+=n; return o; });
  }
  if(opts.mergeShort) bodies=bodies.map(lines=>_mergeShortLineArray(lines, fams));
  if(opts.symbols){
    const qs=opts.quoteStyle||'keep';
    bodies=bodies.map(lines=>lines.map(l=>{ const n=normalizeSymbolsLine(l, qs); if(n!==l) stats.symbols++; return n; }));
  }
  // ★ 맞춤법 자동 수정 — 본문 줄만 (제목 c[0]은 그대로), 대사 속 말투는 fixSpellingLine이 보호
  if(opts.spellFix){
    const skip=_resolveSpellSkip(opts.spellSkip);
    bodies=bodies.map(lines=>{
      let carry='';   // 여러 줄 대사 — 열린 따옴표를 다음 줄로 (빈 줄에서 초기화: 닫는 짝 없는 따옴표가 챕터 끝까지 번지지 않게)
      return lines.map(l=>{
        if(!l.trim()){ carry=''; return l; }
        const r=fixSpellingLine(l, skip, carry);
        carry=r.carry;
        if(r.hits.length){ stats.spell+=r.hits.length; for(const h of r.hits) stats.spellWords[h]=(stats.spellWords[h]||0)+1; }
        return r.text;
      });
    });
  }
  const out=chapters.map((c,k)=>{
    const o=[c[0], bodies[k].join('\n')];
    if(c.length>2) o.push(c[2]);
    return o;
  });
  return {chapters:out, stats};
}

// ════════════════════════════════════════════════════════════
// ★ Phase 34: 본문 정리 전후 비교 — 정리 단계가 '무엇을' 바꿨는지 줄 단위로 보여 줌
//   정리는 줄을 지우거나(잡음) · 여러 줄을 한 줄로 잇거나(줄바꿈 병합·문단 정합) · 한 줄을 고치는(기호) 일만 하므로
//   일반 LCS 대신 이 세 가지를 가정한 정렬을 쓴다 — O(줄 수 × 창 크기), 긴 챕터에서도 메모리 일정
//   DOM 비의존 순수 함수 → tests/run-tests.js에서 직접 검사
// ════════════════════════════════════════════════════════════
const _CD_WIN=40;
function _cdNorm(t){ return String(t).replace(/\s+/g,''); }
// a(정리 전 줄들) → b(정리 후 줄들) : [{t:'=',a,b} | {t:'-',a} | {t:'+',b} | {t:'~',a:[...], b}] (~: 여러 줄→한 줄 또는 고침)
function alignCleanupLines(a, b){
  const out=[]; let i=0, j=0;
  while(i<a.length||j<b.length){
    if(i<a.length&&j<b.length&&a[i]===b[j]){ out.push({t:'=',a:a[i],b:b[j]}); i++; j++; continue; }
    if(j>=b.length){ out.push({t:'-',a:a[i++]}); continue; }
    if(i>=a.length){ out.push({t:'+',b:b[j++]}); continue; }
    // ① 여러 줄 → 한 줄 (공백 무시 이어 붙이기)
    const nb=_cdNorm(b[j]);
    if(nb){
      let acc='', k=i, hit=-1;
      while(k<a.length&&k<i+_CD_WIN&&acc.length<nb.length){ acc+=_cdNorm(a[k]); k++; if(acc===nb){ hit=k; break; } }
      if(hit>i+1){ out.push({t:'~',a:a.slice(i,hit),b:b[j]}); i=hit; j++; continue; }
    }
    // ② 지워진 줄 — b[j]가 조금 뒤 a에 그대로 있으면 그 사이는 삭제
    let del=-1;
    for(let k=i+1;k<a.length&&k<i+_CD_WIN;k++) if(a[k]===b[j]){ del=k; break; }
    if(del>0){ while(i<del) out.push({t:'-',a:a[i++]}); continue; }
    // ③ 정리 단계가 빈 줄 등을 넣은 경우 — a[i]가 조금 뒤 b에 그대로 있으면 그 사이는 추가
    let ins=-1;
    for(let k=j+1;k<b.length&&k<j+_CD_WIN;k++) if(b[k]===a[i]){ ins=k; break; }
    if(ins>0){ while(j<ins) out.push({t:'+',b:b[j++]}); continue; }
    // ④ 한 줄 고침 (기호 정리 등)
    out.push({t:'~',a:[a[i]],b:b[j]}); i++; j++;
  }
  return out;
}
// 챕터 배열 → {stats, chapters, changed, hunks:[{ch,title,rows:[{t:' '|'-'|'+',text}]}], truncated}
//   변경 앞뒤로 ctx줄씩 맥락, 전체 표시 묶음은 limit개까지 (나머지는 개수만)
function buildCleanupDiff(chapters, opts={}, {limit=30, ctx=1}={}){
  const res=applyTextCleanup(chapters, opts);
  const hunks=[]; let changed=0, truncated=0, removed=0, added=0, edited=0;
  const after=res.chapters;
  for(let k=0;k<chapters.length;k++){
    const A=String(chapters[k][1]||'').replace(/\r\n?/g,'\n'), B=String(after[k]?.[1]||'');
    if(A===B) continue;
    changed++;
    const ops=alignCleanupLines(A.split('\n'), B.split('\n'));
    const rows=[]; const keep=new Set();
    ops.forEach((o,x)=>{ if(o.t!=='='){ for(let d=-ctx;d<=ctx;d++) keep.add(x+d); } });
    let last=-2;
    ops.forEach((o,x)=>{
      if(!keep.has(x)) return;
      if(last>=0&&x>last+1) rows.push({t:'gap'});
      last=x;
      if(o.t==='=') rows.push({t:' ',text:o.a});
      else if(o.t==='-'){ rows.push({t:'-',text:o.a}); removed++; }
      else if(o.t==='+'){ rows.push({t:'+',text:o.b}); added++; }
      else { o.a.forEach(l=>rows.push({t:'-',text:l})); rows.push({t:'+',text:o.b, pair:o.a.length===1?o.a[0]:null}); edited++; }
    });
    if(hunks.length<limit) hunks.push({ch:k, title:chapters[k][0], rows});
    else truncated++;
  }
  return {stats:res.stats, total:chapters.length, changed, removed, added, edited, hunks, truncated};
}
// 한 줄 고침의 바뀐 부분 — 공통 앞·뒤를 뺀 가운데 [start, endA, endB]
function cleanupChangedSpan(a, b){
  a=String(a); b=String(b);
  let s=0; while(s<a.length&&s<b.length&&a[s]===b[s]) s++;
  let ea=a.length, eb=b.length;
  while(ea>s&&eb>s&&a[ea-1]===b[eb-1]){ ea--; eb--; }
  return [s, ea, eb];
}

// ════════════════════════════════════════════════════════════
// ★ Phase 13: 변환 전 검수 리포트 — 목차 항목(S.tocItems)에서 누락 화수·중복·짧은/빈/긴 챕터 수집
//   DOM 비의존 순수 함수 (renderTocReview가 화면에 그림)
// ════════════════════════════════════════════════════════════
function buildTocReview(items, threshold=50){
  const r={missing:[], dups:[], short:[], empty:[], long:[]};
  const list=Array.isArray(items)?items:[];
  const act=list.map((t,i)=>({t,i})).filter(({t})=>t&&t.enabled!==false);
  // 화 번호 사슬 — 본편(kind 'ch' 또는 미지정)이고 번호가 있는 항목만
  const isCh=({t})=>(t.kind==null||t.kind==='ch')&&Number.isFinite(t.num);
  const chain=act.filter(isCh);
  // 누락은 비활성 항목까지 포함한 사슬로 판단 — 사용자가 끈 항목(내용은 앞 챕터로 이어짐)은 누락이 아님
  const all=list.map((t,i)=>({t,i})).filter(({t})=>t).filter(isCh);
  for(let k=1;k<all.length;k++){
    const a=all[k-1].t.num, b=all[k].t.num;
    if(b>a+1&&b-a<=500) r.missing.push({from:a+1, to:b-1, idx:all[k].i});
  }
  const byNum=new Map();
  chain.forEach(({t,i})=>{
    const key=t.num+'|'+(t.part!=null?t.part:'');
    if(!byNum.has(key)) byNum.set(key,[]);
    byNum.get(key).push(i);
  });
  for(const [key,idxs] of byNum){ if(idxs.length>1) r.dups.push({num:parseInt(key,10), idxs}); }
  act.forEach(({t,i},k)=>{
    const len=t.bodyLen||0;
    if(len===0) r.empty.push(i);
    else if(len<threshold&&k<act.length-1) r.short.push(i);
    if(len>50000) r.long.push(i);
  });
  return r;
}

let _tocReviewOpen=false;
function renderTocReview(){
  const host=document.getElementById('tocReview');
  if(!host) return;
  const items=S.tocItems||[];
  const badge=document.getElementById('tocReviewBadge');   // ★ Phase 33: 패널이 접혀 있어도 검수 결과는 머리에 보이게
  if(!items.length){ host.replaceChildren(); setShown(host,false); setShown(badge,false); return; }
  const prev=host.querySelector('details');
  if(prev) _tocReviewOpen=prev.open;
  const rv=buildTocReview(items, getSuspThreshold());
  const total=rv.missing.length+rv.dups.length+rv.short.length+rv.empty.length+rv.long.length;
  setShown(host,true);
  if(badge){
    badge.textContent=total?('확인할 항목 '+total+'건'):'검수 이상 없음';
    badge.classList.toggle('has-issues',total>0);
    setShown(badge,true);
  }
  const det=document.createElement('details');
  det.className='toc-review'+(total?' has-issues':'');
  det.open=_tocReviewOpen&&total>0;
  det.addEventListener('toggle',()=>{ _tocReviewOpen=det.open; });
  const sum=document.createElement('summary');
  sum.textContent=total?('변환 전 검수 — 확인할 항목 '+total+'건'):'변환 전 검수 — 누락·중복·짧은 챕터 없음';
  det.appendChild(sum);
  const title=i=>String(items[i]?.title||'').slice(0,40);
  const group=(label, entries)=>{
    if(!entries.length) return;
    const g=document.createElement('div'); g.className='toc-review-group';
    const h=document.createElement('div'); h.className='toc-review-label'; h.textContent=label+' '+entries.length;
    g.appendChild(h);
    const wrap=document.createElement('div'); wrap.className='toc-review-items';
    entries.slice(0,30).forEach(([text, idx])=>{
      const b=document.createElement('button');
      b.type='button'; b.className='toc-review-item';
      b.dataset.action='tocReviewJump'; b.dataset.idx=String(idx);
      b.textContent=text; b.title='목차에서 이 위치로 이동';
      wrap.appendChild(b);
    });
    if(entries.length>30){ const m=document.createElement('span'); m.className='toc-review-more'; m.textContent='외 '+(entries.length-30)+'건'; wrap.appendChild(m); }
    g.appendChild(wrap);
    det.appendChild(g);
  };
  group('누락 의심', rv.missing.map(m=>[(m.from===m.to?m.from+'화':m.from+'~'+m.to+'화')+' 없음', m.idx]));
  group('중복 번호', rv.dups.map(d=>[d.num+'화 ×'+d.idxs.length, d.idxs[1]]));
  group('빈 챕터', rv.empty.map(i=>[title(i), i]));
  group('짧은 챕터', rv.short.map(i=>[title(i)+' ('+(items[i].bodyLen||0)+'자)', i]));
  group('긴 챕터 (5만 자 초과)', rv.long.map(i=>[title(i), i]));
  host.replaceChildren(det);
}

// ★ 엄격한 문맥 검증(사용자 패턴 파이프라인 ③-A 앞뒤 빈 줄 검사) 현재 값
//   단일 기준 = StateManager convert 스토어(S.tocStrictContext) · 체크박스(#optStrictTocCtx)는 구독으로 동기화
//   스토어가 아직 없을 때(초기화 전·테스트)만 저장값(epub_extra.strictTocCtx) → 기본 true
// ★ 메인 스레드 전용 — Worker에는 값만 opts.strictContext로 전달
function getTocStrictContext(){
  try{ if(typeof S!=='undefined'&&S&&typeof S.tocStrictContext==='boolean') return S.tocStrictContext; }catch(e){}
  try{
    const s=JSON.parse(localStorage.getItem('epub_extra')||'{}');
    if(typeof s.strictTocCtx==='boolean') return s.strictTocCtx;
  }catch(e){}
  return true;
}

// splitChapters: 동기 함수. 대용량은 splitChaptersAsync(Worker) 권장
// ★ Phase 8: 패턴 하나(bestPat)로 줄을 자르던 방식 → detectToc(복합 패턴·번호 사슬·화수 보정) + assembleChapters
//   미리보기(previewToc)와 같은 감지 함수를 쓰므로 "미리보기에 보이는 목차 = 변환 결과"
// opts: {mergeShortLines, onProgress, range, fileBreaks, mergeParts, strictContext}
function splitChapters(raw, customPat, opts={}){
  const {mergeShortLines=false, onProgress=null}=opts;

  // ── 입력 텍스트 정규화 ──
  raw=String(raw||'')
    .replace(/\r\n/g,'\n')
    .replace(/\r/g,'\n')
    .replace(/\xad/g,'—')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'')
    .replace(/[￾￿]/g,'');

  // ★ 지능형 문단 정합: 짧은 줄(30자 미만)이 연속되면 합산
  if(mergeShortLines){
    raw=_mergeShortLineArray(raw.split('\n'), _tocFamilies()).join('\n');
  }

  onProgress&&onProgress(15,'② 목차 감지 중...');
  const lines=raw.split('\n');
  raw=null; // ★ 메모리 정리
  const det=detectToc(lines,{customPat, range:opts.range||null, fileBreaks:opts.fileBreaks||null, mergeParts:!!opts.mergeParts, strictContext:opts.strictContext!==false});
  if(customPat&&det.stats.mode!=='custom'&&typeof Toast!=='undefined') Toast.warn('정규식 오류 — 자동 감지로 진행해요');
  onProgress&&onProgress(70,'② 챕터 조립 중... ('+det.items.length+'개)');
  const chapters=det.items.length?assembleChapters(lines, det.items, det.dropLines):fallbackPageSplit(lines);
  onProgress&&onProgress(92,'② 챕터 분리 완료');

  // ★ #5: 인덱스 도약 보정 경고
  _warnIndexJump(chapters);
  return chapters.length?chapters:[['본문','']];
}

// ★ #5: 화수 도약 경고 — splitChapters(메인) / splitChaptersAsync(Worker 결과 수신 후) 공용
// Worker 안에서는 Toast가 없으므로 자동으로 건너뜀
function _warnIndexJump(chapters){
  if(!Array.isArray(chapters)||chapters.length<=2) return;
  const jump=_checkIndexJump(chapters);
  if(jump.jumps.length>0&&typeof Toast!=='undefined'){
    const warn=jump.jumps.slice(0,3).map(j=>`${j.from}→${j.to}(+${j.gap})`).join(', ');
    Toast.warn(`화수 도약 감지: ${warn} — 중간에 누락된 화가 있을 수 있어요.`,5000);
  }
}

function extractChNum(h){
  // [ 0002_1화. 제목.txt ] 형태 — 대괄호 안 숫자 추출
  let m=h.match(/^\[\s*\d*_?(\d+)\s*화/i);if(m)return parseInt(m[1]);
  m=h.match(/\((\d+)\)/);if(m)return parseInt(m[1]);
  m=h.match(/(\d+)\s*화/);if(m)return parseInt(m[1]);
  m=h.match(/^(\d+)$/);if(m)return parseInt(m[1]);
  m=h.match(/(?:chapter|part|ch)\s*(\d+)/i);if(m)return parseInt(m[1]);
  // [ 0002_제목.txt ] — 앞자리 0 패딩 숫자
  m=h.match(/^\[\s*0*(\d+)[_\s]/);if(m)return parseInt(m[1]);
  return null;
}

// ══════════════════════════════════════════
// 📚 Module: SeriesMeta (파일명 → 시리즈명·권 번호)
// ══════════════════════════════════════════
// '전지적 독자 시점 3권'            → {series:'전지적 독자 시점', index:3}
// '[작가] 나 혼자 레벨업 제2권 각성' → {series:'나 혼자 레벨업', index:2}
// 'Overlord Vol.4'                  → {series:'Overlord', index:4}
// '소설 1-3권'(합본 범위)·권 표기 없음 → null
function parseSeriesFromName(name){
  let s=String(name||'').replace(/\.(?:txt|epub)$/i,'').trim();
  // [작가] 제목 / 제목 @ 작가 → 제목만 (handleTxt 메타 자동 채우기 규칙과 동일)
  let m=s.match(/^\[(.+?)\]\s*(.+)$/);
  if(m) s=m[2].trim();
  else{ m=s.match(/^(.+?)\s*@\s*(.+)$/); if(m) s=m[1].trim(); }
  if(/\d\s*[-~]\s*\d+\s*권/.test(s)) return null; // 합본 범위 표기는 단일 권이 아님
  const rxs=[
    /^(.+?)[\s_\-]*(?:제\s*)?(\d{1,3})\s*권(?=$|[\s_\-.(\[])/,
    /^(.+?)[\s_\-]*(?:vol(?:ume)?|book)\.?\s*(\d{1,3})(?=$|[\s_\-.(\[])/i,
  ];
  for(const rx of rxs){
    const mm=s.match(rx);
    if(!mm) continue;
    const series=mm[1].replace(/[\s_\-·:]+$/,'').trim();
    const index=parseInt(mm[2],10);
    if(series&&index>0) return {series, index};
  }
  return null;
}

// ══════════════════════════════════════════
// 🌲 Module: TocTree (평면 목차 → 권/부 2단계 목차)
// ══════════════════════════════════════════
// items: [{label, href, heading}]  heading=원문 챕터 제목, label=목차 표시명
// 반환: [{label, href, children:[{label, href, children:[]}]}]
// 규칙:
//   ① '1권' '제2부' 'Vol.3' 'Book 4'처럼 권/부만 있는 제목 → 상위 노드 (자기 페이지 링크)
//   ② '1부 3화'처럼 권/부 + 화 표지가 함께 있는 제목 → 같은 권/부 그룹의 자식
//      (앞에 그 권/부 제목 페이지가 없으면 '1부' 그룹 노드를 합성, 링크는 첫 자식)
//   ③ 그 외 제목 → 직전 권/부 그룹의 자식, 첫 그룹 이전이면 최상위
//   권/부 그룹이 2개 미만이거나 중첩된 자식이 없으면 기존과 같은 평면 목차를 반환
// ★ epub-gen.js EPUB Worker에 toString()으로 이식됨 — 외부 심볼 참조 금지
function buildTocTree(items){
  const VOL_RX=/^(?:제\s*)?(\d{1,4}|[일이삼사오육칠팔구십]{1,3}|[一二三四五六七八九十]{1,3})\s*(권|부)(?=$|[\s.:·\-–—)\]】」』>,])/;
  const VOL_EN_RX=/^(vol(?:ume)?|book)\.?\s*(\d{1,4}|[ivxlc]{1,6})(?=$|[\s.:\-–—)\]])/i;
  const CH_MARK_RX=/(?:\d+|[일이삼사오육칠팔구십백]+)\s*(?:화|장|話|章|편)|chapter|ch\.\s*\d|ep\.?\s*\d|episode|프롤로그|에필로그|외전|번외|막간/i;
  const list=Array.isArray(items)?items:[];
  const flat=list.map(it=>({label:it.label, href:it.href, children:[]}));
  const volInfo=h=>{
    const t=String(h||'').trim();
    let m=t.match(VOL_RX);
    if(m) return {key:m[2]+':'+m[1], label:m[0].trim(), rest:t.slice(m[0].length)};
    m=t.match(VOL_EN_RX);
    if(m) return {key:'v:'+m[2].toLowerCase(), label:m[0].trim(), rest:t.slice(m[0].length)};
    return null;
  };
  const nodes=[];
  let cur=null, groups=0, nested=0;
  for(const it of list){
    const v=volInfo(it.heading!=null?it.heading:it.label);
    const leaf={label:it.label, href:it.href, children:[]};
    if(v&&!CH_MARK_RX.test(v.rest)){
      cur={label:it.label, href:it.href, key:v.key, children:[]};
      nodes.push(cur); groups++;
      continue;
    }
    if(v){
      if(!cur||cur.key!==v.key){
        cur={label:v.label, href:it.href, key:v.key, children:[]};
        nodes.push(cur); groups++;
      }
      cur.children.push(leaf); nested++;
      continue;
    }
    if(cur){ cur.children.push(leaf); nested++; }
    else nodes.push(leaf);
  }
  if(groups<2||nested===0) return flat;
  nodes.forEach(n=>{ delete n.key; });
  return nodes;
}

// ══════════════════════════════════════════
// ⚡ Module: ParserWorkerSource (대용량 파싱 Worker 소스 — 단일 진실의 원천)
// ══════════════════════════════════════════
// PATS·KEYWORD_PATS·bestPat·splitChapters를 Function.prototype.toString / RegExp 직렬화로 그대로 이식
// → 메인 스레드 splitChapters와 Worker 파싱 결과가 항상 동일 (별도 복사본 없음)
// convert.js createParserWorker가 이 소스로 Blob Worker를 생성
function buildParserWorkerSource(){
  const fns=[
    preprocessLine, calcSequenceWeight, checkTitleWaPattern, checkNDotPattern, bestPat,
    _normalizeTitleStr, _isLikelyChapterTitle, _isListItemLine, _matchHeading, _checkIndexJump, _warnIndexJump,
    _safeRegexTest, parseCustomPattern,
    // TocEngine (Phase 8)
    _parseNumToken, _tocFamilies, _tocLineInfo, _tocWeight, _tocChain, _tocCandidates, _detectAuto, detectToc,
    // TocPipeline (사용자 선택 정규식 3단계)
    _splitCombinedPattern, _tocPipelineRules, _tocPipelineShape, _tocPipelineNum, runTocPipeline,
    _mergeShortLineArray, assembleChapters, fallbackPageSplit, splitChapters,
  ];
  const rxLit=rx=>'new RegExp('+JSON.stringify(rx.source)+','+JSON.stringify(rx.flags)+')';
  const patsSrc='const PATS=[\n'+PATS.map(([rx,name])=>'['+rxLit(rx)+','+JSON.stringify(name)+']').join(',\n')+'\n];';
  const kwSrc='const KEYWORD_PATS=[\n'+KEYWORD_PATS.map(rxLit).join(',\n')+'\n];';
  const constsSrc='const _LIST_ITEM_RX='+_LIST_ITEM_RX.toString()+';';
  const handler=[
    'self.onmessage=function(e){',
    '  const d=e.data||{};',
    '  const id=d.id;',
    // ★ Phase 10: DETECT — 미리보기 목차 감지(detectToc)만 Worker에서 (대용량 TXT 미리보기 중 화면 멈춤 방지)
    "  if(d.type==='DETECT'){",
    '    try{',
    '      const p=d.payload||{};',
    "      const det=detectToc(String(p.raw||'').split('\\n'), p.opts||{});",
    "      self.postMessage({type:'DONE',id:id,result:det});",
    "    }catch(err){ self.postMessage({type:'ERROR',id:id,error:(err&&err.message)||String(err)}); }",
    '    return;',
    '  }',
    "  if(d.type!=='SPLIT') return;",
    '  try{',
    '    const p=d.payload||{};',
    '    let last=-1;',
    '    const result=splitChapters(p.raw, p.customPat, Object.assign({}, p.opts||{}, {',
    "      onProgress:function(pct,msg){ if(pct!==last){ last=pct; self.postMessage({type:'PROGRESS',id:id,pct:pct,msg:msg}); } }",
    '    }));',
    "    self.postMessage({type:'DONE',id:id,result:result});",
    '  }catch(err){',
    "    self.postMessage({type:'ERROR',id:id,error:(err&&err.message)||String(err)});",
    '  }',
    '};',
  ].join('\n');
  return ["'use strict';", patsSrc, kwSrc, constsSrc, ...fns.map(f=>f.toString()), handler].join('\n\n');
}

// ══════════════════════════════════════════
function escAttr(s){return s.replace(/'/g,"\\'").replace(/"/g,'&quot;');}

// ─── 챕터 캐시 ───
let _chaptersCache=null, _chaptersCacheKey='';
// 감지 단계에서 본문에서 뺄 줄 (0-based, _fullRawLines 기준) — previewToc가 갱신
let _tocDropLines=[];
// ─── 간격 분할 원문 줄 배열 (parser.js 소유) ───
let _autoSplitLines=null;
// ★ B-FIX-04(치명): window 미러 재정의 레이스 가드
// 동일 파일을 두 번 실행하거나 SW 업데이트 후 eval 경로에서
// defineProperty가 두 번 호출되면 TypeError 발생 → 1회만 정의
if(!Object.getOwnPropertyDescriptor(window,'_autoSplitLines')){
  Object.defineProperty(window,'_autoSplitLines',{
    get(){ return _autoSplitLines; },
    set(v){ _autoSplitLines=v; },
    configurable:true,
  });
}
// ★ L-09: 동시 다중 호출 방지 — 계산 중인 Promise 재사용
let _chaptersComputePromise=null;
// 목차 항목(미리보기·편집 결과) → [[제목, 본문], ...]
// ★ Phase 8: assembleChapters 공용 — 이전엔 본문 없는 제목을 버려 '1권' 같은 상위 제목이 사라짐
//   dropLines: 감지 단계에서 본문에서 뺄 줄(두 줄 제목의 부제·반복 머리줄) — 같은 원문 배열일 때만 적용
// ★ Phase 10: 줄 범위 모델(assembleTocChapters) — 병합 세그먼트·목차 순서(드래그 이동)를 출력에 반영
// ★ Phase 34: 정리 전 챕터 (전후 비교용) — 목차가 있을 때만, 없으면 null
function getRawChaptersForCleanupDiff(){
  if(!S.txtFiles?.length||!S.tocItems?.length) return null;
  const src=_tocSourceLines();
  return src?buildChaptersFromTocItems(src, S.tocItems):null;
}
function buildChaptersFromTocItems(lines, tocItems, dropLines=(lines===_fullRawLines?_tocDropLines:null)){
  const enabled=(tocItems||[]).filter(t=>t.enabled&&t.line!=null&&t.line>=1&&t.line<=lines.length);
  if(!enabled.length) return [['본문', lines.join('\n').trim()]];
  // 사용자가 편집한 제목은 그대로 (중복 접미사 미부여)
  return assembleTocChapters(lines, enabled, dropLines);
}

// ══════════════════════════════════════════
// 🧩 Module: TocModel (목차 항목 ↔ 원문 줄 범위) — Phase 10
// ══════════════════════════════════════════
// 목차 항목(S.tocItems)은 본문 문자열을 들고 있지 않고 '원문 줄 범위'만 가리킴 → 미리보기·통계·EPUB 출력이 같은 기준
//   (이전: 감지 시 항목마다 body 문자열을 복사해 원문이 메모리에 2벌, 병합은 body 문자열만 이어 붙여
//    떨어진 항목끼리 병합하거나 드래그로 순서를 바꾸면 미리보기와 실제 EPUB이 달랐음)
//   · 세그먼트: {line(1-based 제목 줄), autoSplit} — 기본은 항목 자신 1개, 병합 항목은 원본 세그먼트를 순서대로 보유(_segs)
//   · 세그먼트 본문: 제목 다음 줄(간격 분할·파일 경계·병합된 두 번째 이후 세그먼트는 제목 줄 포함) ~ 다음 경계 직전
//   · 출력 경계: '활성' 항목의 세그먼트 줄 — 비활성 항목의 내용은 줄 순서상 앞 챕터에 이어짐(기존 동작 유지)
//   · 통계 경계: 활성·비활성 모든 항목 — 항목 각자의 글자수
//   · 출력 순서: 목차 순서 (드래그 순서 변경 반영) · 첫 경계 앞 내용은 '서문'
function _tocSegs(it){
  if(it&&Array.isArray(it._segs)&&it._segs.length) return it._segs;
  return [{line:it?it.line:0, autoSplit:!!(it&&it.autoSplit)}];
}
function _tocBoundaries(items, total){
  const set=new Set();
  for(const it of items){ for(const s of _tocSegs(it)) if(s.line>=1&&s.line<=total) set.add(s.line); }
  return Float64Array.from(set).sort();
}
// 경계 배열에서 line보다 큰 첫 경계 (없으면 total+1)
function _tocNextBoundary(bounds, line, total){
  let lo=0, hi=bounds.length;
  while(lo<hi){ const mid=(lo+hi)>>1; if(bounds[mid]<=line) lo=mid+1; else hi=mid; }
  return lo<bounds.length?bounds[lo]:total+1;
}
// 세그먼트 → 0-based [from, to)
function _tocSegRange(seg, segIdx, bounds, total){
  const head=seg.line-1;
  const from=(seg.autoSplit||segIdx>0)?head:head+1;
  const to=_tocNextBoundary(bounds, seg.line, total)-1;
  return [from, Math.max(from, to)];
}
// [a,b) 줄 → 본문 (dropLines 제외, 앞뒤 빈 줄·구분선 정리 — assembleChapters와 같은 규칙)
const _TOC_SEP_RX=/^[-=*─━~·.‒—]{3,}\s*$|^[─━═]{2,}$/;
function _tocBodyOf(lines, a, b, drop){
  let s=a, e=b;
  const skip=k=>drop&&drop.has(k);
  const edge=k=>{ const t=String(lines[k]==null?'':lines[k]).trim(); return !t||_TOC_SEP_RX.test(t); };
  while(s<e&&(skip(s)||edge(s))) s++;
  while(e>s&&(skip(e-1)||edge(e-1))) e--;
  const out=[];
  for(let k=s;k<e;k++) if(!skip(k)) out.push(lines[k]);
  return out.join('\n').trim();
}
// 현재 목차가 가리키는 원문 줄 배열 (간격 분할 활성 시 그 원문)
function _tocSourceLines(){
  if(_getAutoSplitActive()&&_autoSplitLines&&_autoSplitLines.length) return _autoSplitLines;
  return (_fullRawLines&&_fullRawLines.length)?_fullRawLines:null;
}
function _tocDropSetFor(lines){
  return (lines&&lines===_fullRawLines&&_tocDropLines&&_tocDropLines.length)?new Set(_tocDropLines):null;
}

/**
 * assembleTocChapters — 편집된 목차(S.tocItems) → [[제목, 본문, meta], ...]
 * meta: {num, kind} / 서문은 {pre:true} — EPUB Worker가 삽화를 화 번호·순번으로 매핑할 때 사용
 */
function assembleTocChapters(lines, items, dropLines){
  const total=lines.length;
  const drop=dropLines instanceof Set?dropLines:(dropLines&&dropLines.length?new Set(dropLines):null);
  const enabled=(items||[]).filter(t=>t&&t.enabled&&t.line!=null&&t.line>=1&&t.line<=total);
  if(!enabled.length) return [];
  const bounds=_tocBoundaries(enabled, total);
  const out=[];
  const pre=_tocBodyOf(lines, 0, bounds[0]-1, drop);
  if(pre) out.push(['서문', pre, {pre:true}]);
  const used=new Set();   // 같은 줄을 가리키는 세그먼트가 여러 개면 첫 항목만 본문을 가짐 (중복 출력 방지)
  for(const it of enabled){
    const parts=[];
    _tocSegs(it).forEach((seg,si)=>{
      if(seg.line<1||seg.line>total||used.has(seg.line)) return;
      used.add(seg.line);
      const [a,b]=_tocSegRange(seg, si, bounds, total);
      const t=_tocBodyOf(lines, a, b, drop);
      if(t) parts.push(t);
    });
    out.push([it.title, parts.join('\n\n'), {num:it.num!=null?it.num:null, kind:it.kind||null}]);
  }
  return out;
}

// 줄별 '공백 제외 글자수' 누적합 (원문 배열·dropLines가 같으면 재사용)
let _tocPrefixCache={lines:null, dropKey:'', pre:null};
function _tocCharPrefix(lines, drop){
  const dropKey=drop?drop.size+':'+(_tocDropLines[0]||0)+':'+(_tocDropLines[_tocDropLines.length-1]||0):'';
  if(_tocPrefixCache.lines===lines&&_tocPrefixCache.pre&&_tocPrefixCache.pre.length===lines.length+1&&_tocPrefixCache.dropKey===dropKey) return _tocPrefixCache.pre;
  const pre=new Float64Array(lines.length+1);
  for(let i=0;i<lines.length;i++){
    const l=lines[i];
    pre[i+1]=pre[i]+((drop&&drop.has(i))||!l?0:String(l).replace(/\s+/g,'').length);
  }
  _tocPrefixCache={lines, dropKey, pre};
  return pre;
}

/**
 * _recalcTocStats — 항목별 bodyLen(공백 제외 글자수)·suspicious(짧은 챕터) 계산 — O(줄 수 + 항목 log 항목)
 *   권·키워드 제목('1권', '작가의 말')과 마지막 항목은 짧아도 경고하지 않음
 */
function _recalcTocStats(items, lines=_tocSourceLines(), thr=getSuspThreshold()){
  if(!Array.isArray(items)||!items.length) return items;
  if(!lines||!lines.length){ items.forEach(t=>{ if(typeof t.bodyLen!=='number') t.bodyLen=0; }); return items; }
  const total=lines.length;
  const drop=_tocDropSetFor(lines);
  const pre=_tocCharPrefix(lines, drop);
  const bounds=_tocBoundaries(items, total);
  items.forEach((it,idx)=>{
    let len=0;
    _tocSegs(it).forEach((seg,si)=>{
      if(seg.line<1||seg.line>total) return;
      const [a,b]=_tocSegRange(seg, si, bounds, total);
      len+=pre[b]-pre[a];
    });
    it.bodyLen=len;
    it.suspicious=len<thr&&idx<items.length-1&&it.kind!=='vol'&&it.kind!=='kw';
  });
  return items;
}

// 항목 본문 앞부분 (툴팁·미리보기용) — 전체 본문을 만들지 않고 필요한 글자 수만 읽음
function _tocItemText(item, maxChars=Infinity){
  const lines=_tocSourceLines();
  if(!item||!lines) return '';
  const total=lines.length;
  const bounds=_tocBoundaries(S.tocItems.length?S.tocItems:[item], total);
  const drop=_tocDropSetFor(lines);
  const out=[]; let n=0;
  const segs=_tocSegs(item);
  for(let si=0;si<segs.length&&n<maxChars;si++){
    const seg=segs[si];
    if(seg.line<1||seg.line>total) continue;
    const [a,b]=_tocSegRange(seg, si, bounds, total);
    for(let k=a;k<b&&n<maxChars;k++){
      if(drop&&drop.has(k)) continue;
      const l=String(lines[k]==null?'':lines[k]);
      if(!out.length&&!l.trim()) continue;
      out.push(l); n+=l.length+1;
    }
  }
  const s=out.join('\n').trim();
  return Number.isFinite(maxChars)?s.slice(0,maxChars):s;
}

/**
 * _tocMergeItems — idxs 항목을 하나로 병합 (가장 앞 위치에 남김)
 *   세그먼트는 목차 순서대로 이어 붙이고, 원본 항목 정보(_mergedSources)는 평탄화해 보관 → 🔓 분리로 정확히 복원
 * @returns {{merged, index}|null}
 */
function _tocMergeItems(idxs, title){
  const list=S.tocItems;
  const sorted=[...new Set(idxs)].filter(i=>list[i]).sort((a,b)=>a-b);
  if(sorted.length<2) return null;
  const items=sorted.map(i=>list[i]);
  const first=items[0];
  const segs=[], sources=[];
  for(const it of items){
    _tocSegs(it).forEach(s=>segs.push({line:s.line, autoSplit:!!s.autoSplit}));
    if(it._isMerged&&Array.isArray(it._mergedSources)) sources.push(...it._mergedSources.map(s=>({...s})));
    else sources.push({line:it.line, title:it.title, autoSplit:!!it.autoSplit, num:it.num!=null?it.num:null,
      kind:it.kind||'ch', originalTitle:it.originalTitle||it.title, enabled:it.enabled!==false});
  }
  const merged={
    ...first,
    title:         title||items.map(t=>t.title).join(' + '),
    enabled:       true,
    suspicious:    false,
    originalTitle: first.originalTitle||first.title,
    _isMerged:     true,          // ★ 개선 04: 분리 버튼 표시용 플래그
    _segs:         segs,
    _mergedSources:sources,       // ★ 개선 04: 원본 정보
  };
  for(let k=sorted.length-1;k>=1;k--) list.splice(sorted[k],1);
  list[sorted[0]]=merged;
  _recalcTocStats(list);
  return {merged, index:sorted[0]};
}

// 목차 데이터만 바뀜(제목·체크) — 캐시 무효화 + 상태 구독자(regexFeed·미니 리더) 알림
function _tocTouch(){
  _chaptersCache=null; _chaptersCacheKey='';
  if(typeof _sStore!=='undefined') _sStore.set({tocItems:S.tocItems});
  // ★ Phase 16: 편집한 목차를 작업 복원용으로 저장
  typeof scheduleSessionSave==='function'&&scheduleSessionSave({tocEdited:true});
}
// 목차 구조가 바뀜(병합·분리·이동·Undo) — 통계 재계산 + 다시 그리기
function _tocCommit(){
  _tocTouch();
  renderTocItems();
  typeof updateTocEditBanner==='function'&&updateTocEditBanner();
}

async function getCachedChapters(){
  if(!S.txtFiles.length) return [];

  // ★ tocItems가 있으면 항상 tocItems 기반 챕터 조립 (_autoSplitActive 무관)
  // ★ window._autoSplitActive: 간격 분할 원문 참조
  // ★ Phase 13: 문단 정합 포함 '본문 정리' 옵션 전체를 미리보기에도 적용 (미리보기 = 변환 결과)
  const cleanOpts = getTextCleanupOpts();
  const optMerge  = cleanOpts.mergeShort;
  if(S.tocItems.length>0){
    const sourceLines=_tocSourceLines();
    if(sourceLines){
      const chs=buildChaptersFromTocItems(sourceLines, S.tocItems);
      return applyTextCleanup(chs, cleanOpts).chapters;
    }
  }

  // tocItems 없거나 sourceLines 없음 → 원본 텍스트 파싱 (캐시 사용)
  // ★ 캐시 키 정교화: 파일명+크기+최종수정시간+패턴+설정 해시
  const pat=document.getElementById('pattern')?.value.trim()||'';
  const optItalic = document.getElementById('optItalic')?.checked??true;
  const settingHash = `${optItalic}:${optMerge}:${document.getElementById('optMergeParts')?.checked===true}:${getTocStrictContext()}:${JSON.stringify(cleanOpts)}`;
  const fileHash = S.txtFiles
    .map(f=>`${f.name}:${f.size}:${f.lastModified||0}`)
    .join('|');
  // ★ B-FIX-09: 캐시 키 정교화 — tocItems 편집(병합/드래그) 후 캐시 무효화 보장
  // 이전: 패턴 문자열만 → tocItems 변경 후에도 캐시 히트 → 이전 병합 전 챕터로 변환
  // 수정: tocItems 개수 + 첫 번째 line 값을 키에 포함 → 편집 후 자동 무효화
  const tocChecksum = S.tocItems.length > 0
    ? `${S.tocItems.length}:${S.tocItems[0]?.line||0}:${S.tocItems[S.tocItems.length-1]?.line||0}`
    : '0';
  const cacheKey = `${fileHash}§${pat}§${settingHash}§${tocChecksum}`;

  if(_chaptersCache && _chaptersCacheKey===cacheKey) return _chaptersCache;

  // ★ L-09 FIX: 동시 다중 호출 시 동일 Promise 재사용 → 중복 fileToText 방지
  if(_chaptersComputePromise) return _chaptersComputePromise;

  _chaptersComputePromise = (async()=>{
    try{
      const sorted=[...S.txtFiles];
      const raws=await Promise.all(sorted.map(fileToText));
      const {text:raw, fileBreaks}=joinTextsWithBreaks(raws, sorted.map(f=>f.name));
      await yieldToMain();
      const chs=splitChapters(raw,pat,{
        fileBreaks,
        range:rangeForFiles(sorted.map(f=>f.name)),
        mergeParts:document.getElementById('optMergeParts')?.checked===true,
        strictContext:getTocStrictContext(),
      });
      _chaptersCache=applyTextCleanup(chs, cleanOpts).chapters;
      _chaptersCacheKey=cacheKey;
    }catch(e){
      _chaptersCache=[];
    }
    return _chaptersCache||[];
  })().finally(()=>{ _chaptersComputePromise=null; });

  return _chaptersComputePromise;
}


// ══════════════════════════════════════════
// 📋 Module: TocPreview (목차 감지·미리보기·드래그)
// ══════════════════════════════════════════
let _previewTocSeq=0;
// ★ Phase 31: 목차 확인 — 클릭 직후 '감지 중' 표시를 먼저 그린 뒤 감지 시작 (INP)
//   측정(2,000화·CPU 4배): 클릭 → 다음 화면까지 약 680ms. 그중 566ms가 텍스트 로드·감지·목차 렌더링이
//   클릭과 같은 작업 안에서 이어진 시간이라, 그동안 버튼을 눌렀는지조차 화면에 보이지 않았음
let _tocBusyCount=0;
function _setTocBusy(on){
  _tocBusyCount=Math.max(0,_tocBusyCount+(on?1:-1));
  const busy=_tocBusyCount>0;
  // 글자는 바꾸지 않고 aria-busy만 — '감지 중…' 표시는 style.css가 버튼 폭 그대로 덧그림
  //   (글자를 바꾸면 버튼 폭이 달라져 감지가 끝날 때 옆 버튼이 밀림 → 측정: CLS 0.001)
  document.querySelectorAll('button[data-action="previewToc"]')?.forEach(b=>{
    if(busy) b.setAttribute('aria-busy','true');
    else b.removeAttribute('aria-busy');
  });
}
// 다음 화면이 실제로 그려진 뒤 이어서 실행 — 탭이 숨겨져 rAF가 멈춰도 100ms 뒤에는 진행
function _afterNextPaint(){
  return new Promise(resolve=>{
    let done=false;
    const go=()=>{ if(!done){ done=true; resolve(); } };
    setTimeout(go,100);
    if(typeof requestAnimationFrame==='function'&&!document.hidden) requestAnimationFrame(()=>setTimeout(go,0));
    else setTimeout(go,0);
  });
}
async function previewToc(){
  // 파일 없음·간격 분할 모드는 즉시 끝나므로 바로 실행
  if(!S.txtFiles.length||_getAutoSplitActive()) return _previewTocRun();
  _setTocBusy(true);
  try{
    await _afterNextPaint();
    return await _previewTocRun();
  }finally{
    _setTocBusy(false);
  }
}

async function _previewTocRun(){
  if(!S.txtFiles.length){Toast.warn('TXT 파일을 먼저 선택해주세요.');return;}
  // ★ Phase 10: 연속 호출(패턴 칩 연타 등) 시 늦게 끝난 이전 감지 결과가 최신 결과를 덮어쓰지 않도록
  const seq=++_previewTocSeq;

  // ════════════════════════════════════════════════════════
  // ★ 최우선 가드: 간격 분할 활성 상태면 패턴 분석 완전 우회
  // — 어떤 경우에도 간격 분할 결과를 덮어쓰지 않음
  // ════════════════════════════════════════════════════════
  if(_getAutoSplitActive()){
    // 기존 tocItems가 간격 분할 결과임 — 그대로 렌더링만 갱신
    renderTocItems();
    updateTocStat&&updateTocStat();
    document.getElementById('tocPanel')?.classList.add('show');
    tocTab(0);
    // 원문 가상 스크롤 유지 (이미 _fullRawLines가 설정되어 있음)
    const tb2=document.getElementById('tb2');
    if(tb2&&_fullRawLines.length>0&&!tb2.querySelector('.vs-container,pre')){
      tb2.innerHTML='';
      if(typeof createVirtualScroll==='function'){
        _vsInstTb2?.destroy(); _vsInstTb2=null;
        _vsInstTb2=createVirtualScroll(tb2,_fullRawLines);
      }
    }
    // ★ 간격 분할 활성 상태 — 재분할 버튼 표시
    _syncSplitBtn('active');
    Toast.info('간격 분할 모드 활성 — 패턴 감지를 건너뜁니다.', 2500);
    return; // ← 여기서 완전 종료, 아래 패턴 분석 코드 실행 안 됨
  }

  // ★ 패턴 입력이 있으면 간격 분할 모드 해제
  const _patInput=(document.getElementById('pattern')?.value||'').trim();
  if(_patInput){
    // ★ #7/#9: ReDoS 가드 + 실시간 유효성 검사
    if(_patInput){
      const sample=(_fullRawLines.slice(0,50).join('\n'))||_patInput;
      const {error,reDosSuspect}=parseCustomPattern(_patInput, sample);
      if(reDosSuspect||error){
        // #10: 입력 칸 흔들기 애니메이션
        const patEl=document.getElementById('pattern');
        if(patEl){
          patEl.classList.remove('is-shake'); void patEl.offsetWidth;   // 연속 오류에도 다시 흔들리도록 재시작
          patEl.classList.add('is-shake');
          setTimeout(()=>patEl.classList.remove('is-shake'),500);
        }
        Toast.warn('정규식 오류: '+(error||'패턴 불가'));
        return;
      }
    }
    _setAutoSplitActive(false);
    _autoSplitLines=null;
  }

  // 전체 파일 텍스트 로드 (다중 파일 모두 합산)
  let text, fileBreaks=[];
  try{
    const sorted=[...S.txtFiles];
    const raws=await Promise.all(sorted.map(f=>fileToText(f).catch(()=>sampleLines(f))));
    ({text, fileBreaks}=joinTextsWithBreaks(raws, sorted.map(f=>f.name)));
  }catch(e){
    text=await sampleLines(S.txtFiles[0]).catch(()=>'');
  }
  if(seq!==_previewTocSeq) return;
  const lines=text.split('\n');

  const pat=_patInput;
  let found=[],patLabel='';
  // ★ Phase 8: splitChapters와 같은 detectToc 사용 — 미리보기 목차 = 변환 결과
  //   (이전: 미리보기는 bestPat 단일 패턴만 써서 프롤로그·외전·에필로그가 빠지고, 첫 제목 앞 내용은 '서문'으로 묶여 EPUB에서 읽을 수 없었음)
  // ★ Phase 10: 10만 줄 이상은 Worker에서 감지 (detectTocAsync — convert.js)
  if(lines.length>=100000) Toast.info('대용량 파일 — 목차를 감지하는 중이에요...',2000);
  const detOpts={
    customPat:pat, fileBreaks,
    range:rangeForFiles(S.txtFiles.map(f=>f.name)),
    mergeParts:document.getElementById('optMergeParts')?.checked===true,
    strictContext:getTocStrictContext(),
  };
  const det=typeof detectTocAsync==='function'?await detectTocAsync(lines, text, detOpts):detectToc(lines, detOpts);
  if(!det||seq!==_previewTocSeq) return;
  text=null;
  _fullRawLines=lines;
  if(pat&&det.stats.mode!=='custom') Toast.warn('정규식 오류 — 자동 감지 결과를 보여드려요');
  S._detectedPat=det.rx; S._detectedName=det.rx?det.name:'';
  _tocDropLines=det.dropLines;
  found=det.items.map(it=>({line:it.line, title:it.title, num:it.num, kind:it.kind, autoSplit:!!it.autoSplit}));
  patLabel=describeTocDetection(det);
  // 파일명 화수와 5% 넘게 다르면 안내
  if(det.stats.range&&Math.abs(det.stats.errorRate)>0.05)
    Toast.warn(`파일명 기준 ${det.stats.range.total}화와 감지 결과(${det.stats.main}화)가 ${(Math.abs(det.stats.errorRate)*100).toFixed(1)}% 달라요. 목차를 확인해 주세요.`,6000);

  // ★ Phase 10: 항목은 원문 줄 범위만 가리킴 (본문 문자열 복사 없음 → 원문 메모리 1벌)
  //   글자수(bodyLen)·짧은 챕터(suspicious)는 _recalcTocStats가 줄 범위에서 계산 — 출력(assembleTocChapters)과 같은 기준
  //   (이전: 감지 직후 항목마다 body를 slice해 저장 — dropLines·파일 경계 규칙이 빠져 통계와 출력이 달랐음)
  found = found.map(f => ({ ...f, enabled:true, originalTitle:f.title }));
  _recalcTocStats(found, _fullRawLines);

  // ★ I9: 재감지 전 통계 저장 (delta 비교용)
  const _prevTotal = S.tocItems.length;
  const _prevChars = S.tocItems.reduce((s,t)=>s+(t.bodyLen||0),0);

  // ★ Phase 31: 결과 계산과 목차 화면 갱신을 서로 다른 작업으로 나눔 (긴 작업 하나 → 둘, 사이에 입력 처리)
  if(typeof yieldToMain==='function') await yieldToMain();
  if(seq!==_previewTocSeq) return;

  S.tocItems=found;
  renderTocItems();
  updateTocStat&&updateTocStat();
  updateTocEditBanner&&updateTocEditBanner();

  // ★ I9: delta 표시 (이전 목차가 있었을 때만)
  if(_prevTotal > 0 && (found.length !== _prevTotal || Math.abs(_prevChars - found.reduce((s,t)=>s+t.bodyLen,0)) > 100)){
    const newChars = found.reduce((s,t)=>s+t.bodyLen,0);
    const dN = found.length - _prevTotal;
    const dC = ((newChars - _prevChars)/10000).toFixed(1);
    const dNStr = (dN>0?'+':'')+dN+'챕터';
    const dCStr = (parseFloat(dC)>0?'+':'')+dC+'만자';
    const colCls = dN>=0?'u-green':'u-accent';   // ★ Phase 20: 색은 고정 토큰 클래스 (CSP: style 속성 없음)
    Toast.info(`재감지 완료 — <span class="u-fw-600 ${colCls}">${dNStr}</span>, <span class="u-fw-600 ${colCls}">${dCStr}</span>`, 4000);
  }

  // ★ I8: 연속 짧은 챕터 자동 병합 제안
  const _suspItems = found.filter(t=>t.suspicious);
  if(_suspItems.length >= 3){
    const _suspIdxs = found.reduce((arr,t,i)=>{if(t.suspicious)arr.push(i);return arr;},[]);
    let maxRun=1, run=1;
    for(let k=1;k<_suspIdxs.length;k++){
      if(_suspIdxs[k]===_suspIdxs[k-1]+1) run++;
      else run=1;
      maxRun=Math.max(maxRun,run);
    }
    if(maxRun>=3){
      Toast.warn(
        `짧은 챕터 ${_suspItems.length}개 중 ${maxRun}개가 연속돼 있어요. 이전 챕터에 병합하거나 전체 제거를 권장해요.`,
        6000
      );
    }
  }

  // ★ I5: updateTocStat의 짧은챕터 칩 클릭 → 첫 짧은 챕터로 스크롤 (가상 목록 — 화면 밖 행도 이동)
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    document.querySelectorAll('#toc-stat [data-filter-short]').forEach(btn=>{
      btn.addEventListener('click',()=>{
        const i=S.tocItems.findIndex(t=>t.suspicious);
        if(i>=0) tocScrollToIndex(i);
      });
    });
  }));

  // 감지 실패 시 안내 메시지
  if(!found.length){
    // ★ 접혀 있던 고급 패턴 도구(#patAdvanced)를 자동으로 펼쳐 바로 지정할 수 있게
    //   Phase 33: 바깥 '분할 규칙 바꾸기'(#patRuleBox)와 목차 패널(안내 문구 표시)도 함께 펼침
    document.getElementById('patRuleBox')?.setAttribute('open','');
    document.getElementById('patAdvanced')?.setAttribute('open','');
    openTocEditor();
    const c=document.getElementById('tb0');
    c?.insertAdjacentHTML('beforeend',
      '<div class="info-box-blue">'+
      '<div class="u-fs-sm u-fw-600 u-blue u-mb-6">챕터 패턴을 감지하지 못했어요</div>'+
      '<div class="u-fs-xs u-text2 u-lh-17">'+
        '하지만 <b>텍스트 전체는 그대로 EPUB에 포함</b>돼요.<br>'+
        '목차 없이 변환하면 일정 줄 수 단위로 자동 페이지 분할해 저장해요.<br>'+
        '목차 이동이 필요하면 아래에서 패턴을 직접 입력하거나 간격 분할을 사용하세요.'+
      '</div>'+
      '<div class="u-flex u-gap-8 u-mt-8">'+
        '<button class="btn btn-ghost btn-sm" data-action="tocTab" data-idx="3">패턴 직접 입력</button>'+
        '<button class="btn btn-blue btn-sm" data-action="autoSplitByInterval">간격 분할</button>'+
      '</div>'+
      '</div>'
    );
  }

  // ★ 가상 스크롤 — 이전 인스턴스 destroy 후 재생성
  const tb2=document.getElementById('tb2');
  if(tb2){
    _vsInstTb2?.destroy(); _vsInstTb2=null;
    tb2.innerHTML='';
    if(typeof createVirtualScroll==='function'){
      _vsInstTb2=createVirtualScroll(tb2, _fullRawLines);
    } else {
      const pre=document.createElement('pre');
      pre.className='toc-raw';
      pre.textContent=_fullRawLines.slice(0,2000).map((l,i)=>String(i+1).padStart(5,' ')+' │ '+l).join('\n');
      tb2.appendChild(pre);
      if(_fullRawLines.length>2000){
        const btn=document.createElement('button');
        btn.className='btn btn-ghost btn-sm';
        btn.classList.add('js-parser-btn');
        btn.textContent=`▼ 나머지 ${(_fullRawLines.length-2000).toLocaleString()}줄 더 보기`;
        btn.onclick=()=>{
          pre.textContent=_fullRawLines.map((l,i)=>String(i+1).padStart(5,' ')+' │ '+l).join('\n');
          btn.remove();
        };
        tb2.appendChild(btn);
      }
    }
  }
  const patEditEl=document.getElementById('patEdit');
  if(patEditEl&&patEditEl.value!==undefined) patEditEl.value=pat;
  S._rawTextFull=_fullRawLines;
  document.getElementById('tocPanel')?.classList.add('show');
  tocTab(0);
  document.getElementById('tb0')?.insertAdjacentHTML('afterbegin',
    '<div id="tocDetectLabel" class="u-fs-xs u-text2 u-mb-8 u-p-0-4">'+escHtml(patLabel)+'</div>');
  refreshDetectedChip();

  // ★ 유사 목차 후보 검색 — PAT_PRESETS 전체 점수화 (yield 포함 비동기, 메인 스레드 블로킹 방지)
  if(typeof renderTocSuggest==='function') renderTocSuggest(found).catch(()=>{});

  // ★ splitBtn 상태 동기화 — _syncSplitBtn으로 단일 관리
  // ★ 핵심: found.length > 0이어도 disabled 설정하지 않음 (교착 방지)
  if(found.length>0){
    _syncSplitBtn('patternFound');
    _renderHybridSuggestBtn(found.length);
    // ★ #9: 매칭률 스코어 Toast
    const matchRate=_fullRawLines.length>0
      ? Math.round(found.length/_fullRawLines.length*100*10)/10
      : 0;
    const safeLevel = matchRate>=5?'안전':matchRate>=1?'보통':'주의';
    const safeColorCls = matchRate>=5?'u-green':matchRate>=1?'u-accent':'u-red';   // ★ Phase 20: 색은 고정 토큰 클래스
    Toast.info(
      `매칭률 <b class="${safeColorCls}">${matchRate}%</b> — `+
      `<b class="${safeColorCls}">${safeLevel}</b> · ${found.length}개 목차 감지`,
      3500
    );
  } else {
    _syncSplitBtn('patternMissing');
  }

  // ── 본문 짧음 감지 Toast 알림 ──
  const suspCount=found.filter(t=>t.suspicious).length;
  if(suspCount>0) showSuspiciousToast(suspCount);
}

// ★ B5/L1: 감지 성공 후 하이브리드 보완 버튼 렌더
// 감지 챕터 수가 적거나(10개 미만) 의심스러울 때 "간격 분할로 보완" 버튼 제안
function _renderHybridSuggestBtn(foundCount){
  // 기존 버튼 제거 (중복 방지)
  document.getElementById('hybrid-suggest-btn')?.remove();
  // ★ L8: 감지 결과가 충분하지 않을 때만 보완 버튼 표시 (10개 미만 또는 suspicious 50% 이상)
  const suspRatio = foundCount > 0
    ? S.tocItems.filter(t=>t.suspicious).length / foundCount
    : 0;
  if(foundCount >= 10 && suspRatio < 0.5) return;
  const btn=document.createElement('button');
  btn.id='hybrid-suggest-btn';
  btn.className='btn btn-blue btn-sm';
  btn.classList.add('js-parser-btn2');
  btn.textContent='간격 분할로 보완하기';
  btn.title='감지 결과가 부족한 구간을 간격 분할로 자동 채웁니다 (하이브리드 모드)';
  btn.addEventListener('click', ()=>autoSplitByInterval(true));
  document.getElementById('tb0')?.insertAdjacentElement('beforebegin', btn);
}

// ══════════════════════════════════════════
// 🔎 Module: TocSuggest (가장 유사한 목차 후보 검색)
// ══════════════════════════════════════════
// TXT 로드 → previewToc(bestPat 자동 적용) 직후 실행
// PAT_PRESETS 전체를 원문과 대조해 '목차다운' 정도를 bestPat과 같은 척도로 점수화:
//   점수 = Σ(빈 줄에 감싸인 줄 3점 / 일반 줄 1점) × (1 + 연속성×0.5, 연속성 ≥ 0.6일 때)
// 오탐 방지:
//   - 120자 초과 줄은 본문으로 간주해 검사 제외 (목차 줄은 짧음)
//   - 매칭이 비어있지 않은 줄의 20% 초과면 본문 패턴으로 보고 제외
//   - 같은 줄 집합을 잡는 후보는 최고점 1개만 유지
// ★ parser.js 핵심 감지 로직(bestPat/PATS)은 건드리지 않는 읽기 전용 보조 레이어
let _tocSuggestSeq=0;

async function rankTocCandidates(lines, topN=4){
  if(!Array.isArray(lines)||!lines.length||typeof PAT_PRESETS==='undefined') return [];
  const n=lines.length;
  const pre=new Array(n), blank=new Array(n);
  let nonEmpty=0;
  // ★ Phase 31: 목차 화면이 먼저 그려지도록 시작 전 양보 + 줄 전처리도 1만 줄마다 양보
  //   (이전: 8.6만 줄 전처리가 목차 렌더링과 같은 긴 작업 안에서 실행됨)
  const canYield=typeof yieldToMain==='function';
  if(canYield) await yieldToMain();
  for(let i=0;i<n;i++){
    const raw=lines[i]||'';
    blank[i]=!raw.trim();
    if(!blank[i]) nonEmpty++;
    pre[i]=(!blank[i]&&raw.length<=120)?preprocessLine(raw):'';
    if(canYield&&i%10000===9999) await yieldToMain();
  }
  const isWrapped=i=>(blank[i-1]===true||blank[i-2]===true)&&(blank[i+1]===true||blank[i+2]===true);

  const out=[];
  for(let pi=0;pi<PAT_PRESETS.length;pi++){
    const p=PAT_PRESETS[pi];
    let rx;
    try{ rx=new RegExp(p.val,'i'); }catch(e){ continue; }
    let cnt=0, score=0, first=-1, last=-1;
    const nums=[];
    for(let i=0;i<n;i++){
      const t=pre[i];
      if(!t||!rx.test(t)) continue;
      cnt++;
      if(first<0) first=i;
      last=i;
      score+=isWrapped(i)?3:1;
      const nm=t.match(/\d+/);
      nums.push(nm?parseInt(nm[0],10):null);
    }
    if(cnt>=3&&cnt<=nonEmpty*0.2){
      const seqW=calcSequenceWeight(nums);
      if(seqW>=0.6) score=Math.round(score*(1+seqW*0.5));
      out.push({label:p.label, val:p.val, desc:p.desc||'', cnt, score, seqW, first, last});
    }
    // 4개 패턴마다 메인 스레드 양보 (대용량 TXT 대응)
    if(pi%4===3&&typeof yieldToMain==='function') await yieldToMain();
  }

  out.sort((a,b)=>b.score-a.score||b.seqW-a.seqW);
  const seen=new Set();
  const uniq=out.filter(c=>{
    const sig=c.cnt+':'+c.first+':'+c.last;
    if(seen.has(sig)) return false;
    seen.add(sig); return true;
  });
  return uniq.slice(0, topN);
}

async function renderTocSuggest(found){
  const seq=++_tocSuggestSeq;
  const lines=_fullRawLines;
  if(!document.getElementById('tb0')||!lines?.length) return;
  const cands=await rankTocCandidates(lines, 4);
  // 그 사이 새 목차 확인이 시작됐으면 오래된 결과 폐기
  if(seq!==_tocSuggestSeq) return;
  const host=document.getElementById('tb0');
  if(!host) return;
  document.getElementById('tocSuggestBar')?.remove();

  const curPat=(document.getElementById('pattern')?.value||'').trim();
  const range=rangeForFiles((S.txtFiles||[]).map(f=>f.name));
  // ★ Phase 8: 파일명 화수 대비 오차 표시 — 단일 패턴 후보는 복합 형식 소설에서 크게 어긋나므로 판단 근거 제공
  const dev=cnt=>range?((cnt-range.total)/range.total*100):null;
  const devStr=cnt=>{ const d=dev(cnt); return d==null?'':' ('+(d>=0?'+':'')+d.toFixed(0)+'%)'; };
  // 본편 화수 = 서로 다른 화 번호 수 (분할 연재 '(1)·(2)'는 한 화로) — 감지 요약 문구와 같은 기준
  const mainCh=Array.isArray(found)?found.filter(f=>f.kind==='ch'):[];
  const mainCnt=new Set(mainCh.filter(f=>f.num!=null).map(f=>f.num)).size||mainCh.length;

  const bar=document.createElement('div');
  bar.id='tocSuggestBar';
  bar.className='toc-suggest-bar';
  const head=document.createElement('span');
  head.className='toc-suggest-head';
  head.textContent='목차 후보';
  bar.appendChild(head);

  // 첫 칩: 자동 감지(복합 엔진) 결과 — 패턴 입력이 비어 있으면 적용 중
  const autoChip=document.createElement('button');
  autoChip.type='button';
  autoChip.className='pat-chip toc-suggest-chip'+(curPat?'':' detected');
  autoChip.textContent='자동 감지 · 본편 '+mainCnt+'개'+devStr(mainCnt);
  autoChip.title='여러 제목 형식을 함께 찾고 화 번호 흐름으로 걸러낸 결과';
  autoChip.addEventListener('click',()=>applyTocSuggestion(''));
  bar.appendChild(autoChip);

  cands.forEach(c=>{
    const isApplied=curPat===c.val;
    const chip=document.createElement('button');
    chip.type='button';
    chip.className='pat-chip toc-suggest-chip'+(isApplied?' detected':'');
    chip.textContent=c.label+' · '+c.cnt+'개'+devStr(c.cnt);
    const sample=String(lines[c.first]||'').trim().slice(0,40);
    chip.title=(c.desc?c.desc+' — ':'')+'단일 패턴 · 연속성 '+Math.round(c.seqW*100)+'% · 첫 매칭 '+(c.first+1)+'행: '+sample;
    chip.addEventListener('click',()=>applyTocSuggestion(c.val));
    bar.appendChild(chip);
  });
  host.insertAdjacentElement('afterbegin', bar);
}

// 후보 칩 클릭 → 챕터 정규식 입력에 반영 후 목차 재확인
function applyTocSuggestion(val){
  const inp=document.getElementById('pattern');
  if(!inp) return;
  inp.value=val||'';   // 빈 값 = 자동 감지로 되돌리기
  const clr=document.getElementById('patternClearBtn');
  setShown(clr,!!val);
  typeof previewToc==='function'&&previewToc();
}

// ════════════════════════════════════════════════════════
// ★ _syncSplitBtn — splitBtn 상태 단일 관리 유틸
//
// ★ 핵심 규칙: 텍스트 데이터가 존재하는 한 disabled는 절대 설정하지 않음
//   - 'nofile'        → disabled (파일 없음, 유일한 disabled 허용 케이스)
//   - 'active'        → 활성 + "재분할" (간격 분할 완료 상태)
//   - 'patternFound'  → 활성 + opacity 낮춤 (패턴 감지 성공, but 클릭 허용)
//   - 'patternMissing'→ 강조 활성 (패턴 감지 실패)
//   - 'reset'         → 기본 활성 (파일 초기화 후)
// ════════════════════════════════════════════════════════
function _syncSplitBtn(state){
  const btn=document.querySelector('button[data-action="autoSplitByInterval"]');
  if(!btn) return;
  // ★ Phase 32: 상태별 흐림·색을 인라인 style 대신 data-split 속성 + style.css 규칙으로 표현
  //   (이전 opacity .55는 대비 2.7:1 — 흐림 대신 text3 색으로 낮춤)
  btn.style?.removeProperty?.('opacity');
  btn.style?.removeProperty?.('pointer-events');
  btn.style?.removeProperty?.('color');
  switch(state){
    case 'nofile':
      btn.disabled=true;
      btn.dataset.split='nofile';
      btn.textContent='간격 분할';
      btn.title='';
      break;
    case 'active':
      btn.disabled=false;
      btn.dataset.split='active';
      btn.textContent='재분할';
      btn.title='간격 분할 활성 — 클릭해서 재분할';
      break;
    case 'patternFound':
      // ★ disabled 절대 금지 — 패턴이 감지돼도 사용자는 간격 분할 선택 가능
      btn.disabled=false;
      btn.dataset.split='patternFound';
      btn.textContent='간격 분할';
      btn.title='패턴 감지 성공 — 원하면 간격 분할도 사용 가능합니다';
      break;
    case 'patternMissing':
      btn.disabled=false;
      btn.dataset.split='patternMissing';
      btn.textContent='간격 분할';
      btn.title='패턴 감지 실패 — 줄 간격으로 자동 분할';
      break;
    case 'reset':
    default:
      btn.disabled=false;
      btn.dataset.split='reset';
      btn.textContent='간격 분할';
      btn.title='';
      break;
  }
}

// ─── 파일 로드 직후 splitBtn 즉시 활성화 (convert.js handleTxt에서 호출) ───
// previewToc 실행 전에 버튼이 먼저 열려있어야 교착 상태 방지
function _activateSplitBtnOnFileLoad(){
  const btn=document.querySelector('button[data-action="autoSplitByInterval"]');
  if(!btn) return;
  if(btn.disabled){
    // 일단 활성화 — previewToc 완료 후 patternFound/patternMissing으로 재조정됨
    btn.disabled=false;
    btn.dataset.split='loaded';   // ★ Phase 32: 인라인 opacity .8 → 속성 (style.css)
  }
}

// 본문 짧음 Toast 알림 (목차 확인 완료 후 호출)
function showSuspiciousToast(count){
  // 기존 suspicious toast 제거
  document.getElementById('susp-toast')?.remove();

  const el=document.createElement('div');
  el.id='susp-toast';
  el.classList.add('js-parser-el');
  el.innerHTML=
    '<span class="u-fs-lg u-shrink-0">'+icon('alert')+'</span>'+
    '<div class="u-flex-1 u-minw-0">'+
      '<div class="u-fs-sm u-fw-700 u-text u-mb-3">'+
        '본문 짧음 챕터 <span id="susp-toast-count">'+count+'</span>개 감지</div>'+
      '<div class="u-fs-xs u-text2 u-lh-15">'+
        '병합 버튼으로 다음 챕터와 합치거나 전체 제거할 수 있어요.'+
      '</div>'+
    '</div>'+
    '<div class="u-col-5 u-shrink-0">'+
      '<button id="susp-remove-all-btn" class="btn-pill-accent btn btn-sm" '+
        '>'+
        '전체 병합</button>'+
      '<button id="susp-toast-close" class="u-fs-xs u-r-xs u-pad-btn-xs btn btn-ghost btn-sm" '+
        '>'+
        '닫기</button>'+
    '</div>';

  document.body.appendChild(el);

  // 전체 병합 버튼 — suspicious 항목을 각각 다음 챕터와 병합
  el.querySelector('#susp-remove-all-btn').addEventListener('click', ()=>{
    _saveTocSnapshot();
    let mergedCount=0;
    // 뒤에서부터 순회해야 인덱스 밀림 없음 — 각 짧은 챕터를 다음 챕터와 병합 (제목은 짧은 챕터 유지)
    //   (판정은 시작 시점 기준 — 병합 결과로 다시 계산된 suspicious에 연쇄 반응하지 않음)
    const targets=S.tocItems.map((t,i)=>t.suspicious&&i+1<S.tocItems.length?i:-1).filter(i=>i>=0);
    for(let k=targets.length-1;k>=0;k--){
      const i=targets[k];
      if(_tocMergeItems([i,i+1], S.tocItems[i].title)) mergedCount++;
    }
    _tocCommit();
    el.remove();
    Toast.success('짧은 챕터 '+mergedCount+'개를 다음 챕터와 병합했어요.');
  });

  // 닫기
  el.querySelector('#susp-toast-close').addEventListener('click', ()=>el.remove());

  // 10초 후 자동 닫기
  setTimeout(()=>el?.remove(), 10000);
}

// ── 목차 Undo 스택 (최대 10개 스냅샷) ──
const _tocUndoStack=[];
const _TOC_UNDO_MAX=10;
// ★ L-06: tocExportBtn 중복 생성 방지 플래그
let _tocExportBtnCreated=false;

// ★ B-FIX-06: _selectedIdxs를 모듈 스코프로 분리
// 이전: renderTocItems() 내부 const → 매 재렌더마다 초기화되어 선택 상태 증발
// 수정: 모듈 스코프 유지 → renderTocItems 재호출 후에도 선택 상태 보존
let _tocSelectedIdxs = new Set();
let _tocLastClickedIdx = null;
let _tocSelectModeOn = false;
// ★ B-FIX-07: dragSrcI도 모듈 스코프로 분리 (클로저 경합 방지)
let _tocDragSrc = null;
// ★ Phase 10: 가상 스크롤 인스턴스 · 검색어(재렌더 후에도 유지) · 병합 직후 제목 편집 대상
let _tocVS = null;
let _tocFilterQ = '';
let _tocPendingTitleIdx = null;

// ★ B-FIX-08: getSuspThreshold 캐싱 — renderTocItems 내 수천 회 DOM 쿼리 방지
// renderTocItems 진입 시 한 번만 평가하고 내부에서 재사용
let _suspThresholdCached = 50;
function _refreshSuspThreshold(){
  _suspThresholdCached = getSuspThreshold();
}

function _saveTocSnapshot(){
  // ★ L-20 FIX: 항목은 본문 문자열을 갖지 않음(Phase 10 줄 범위 모델) → 얕은 복사로 충분
  //   ★ Phase 10: 병합 세그먼트·원본 정보·화 번호도 보존 (이전: 누락 → Undo 후 병합 분리 불가, 출력 경계 손실)
  const slim=(S.tocItems||[]).map(t=>({
    ...t,
    _segs:          Array.isArray(t._segs)?t._segs.map(s=>({...s})):undefined,
    _mergedSources: Array.isArray(t._mergedSources)?t._mergedSources.map(s=>({...s})):undefined,
  }));
  _tocUndoStack.push(slim);
  if(_tocUndoStack.length>_TOC_UNDO_MAX) _tocUndoStack.shift();
}
function undoToc(){
  if(_tocUndoStack.length===0){Toast.warn('되돌릴 내역이 없어요.');return;}
  const snap=_tocUndoStack.pop();
  S.tocItems=snap;
  _tocSelectedIdxs.clear(); _tocPendingTitleIdx=null;
  _tocCommit();
  Toast.success('되돌리기 완료 (남은 스냅샷: '+_tocUndoStack.length+'개)');
}

function renderTocItems(){
  // ══════════════════════════════════════════════════════════
  // 🗂 renderTocItems — 목차 편집 목록 (Phase 10: 가상 스크롤)
  // ★ Phase 10: 화면에 보이는 행(약 40개)만 DOM으로 생성
  //   이전: 2만 화면 2만 행(행마다 리스너 10개+)을 display:none으로 모두 만들고, 체크 하나에도 전체 재생성
  //   → 접기/펼치기 버튼 제거 (펼치기가 [style*="display: none"] 선택자로 병합 툴바·검색 필터 행까지 드러내던 문제 해소)
  // ★ B-FIX-06: 선택 상태는 모듈 스코프 (재렌더 시 보존)
  // ★ B-FIX-08: getSuspThreshold 진입 시 1회 캐싱
  // ══════════════════════════════════════════════════════════
  _refreshSuspThreshold();
  const c=document.getElementById('tb0');
  if(!c) return;
  _tocVS?.destroy(); _tocVS=null;
  // ★ PERF-GC: innerHTML='' 대신 replaceChildren() 사용
  c.replaceChildren();
  // ★ L-06: 전체 재렌더 시 내보내기 버튼 플래그 초기화 (updateTocStat에서 재생성)
  _tocExportBtnCreated=false;
  if(!S.tocItems.length){c.innerHTML='<div class="toc-empty">챕터가 감지되지 않았습니다.</div>';return;}
  // 글자수·짧은 챕터 표시는 원문 줄 범위로 다시 계산 (병합·분리·Undo 후에도 출력과 같은 기준)
  _recalcTocStats(S.tocItems);
  // ★ Phase 28: 간격 분할 중이면 분할 목차 패널(제목 방식 선택·분할 지점 미리보기)을 매번 다시 붙임
  if(_getAutoSplitActive()){
    try{ const bar=_buildIntervalTitleBar(); if(bar) c.appendChild(bar); }catch(e){ console.warn('[autoSplit] 패널 생성 실패:', e); }
  }

  const _selectedIdxs = _tocSelectedIdxs;   // 참조 공유 (동일 Set 객체)

  // ══ 검색/필터 바 ══
  const filterBar=document.createElement('div');
  filterBar.classList.add('js-parser-filterBar');
  filterBar.innerHTML=
    '<input id="toc-search" class="u-flex-1 u-minw-120 u-fs-xs u-p-5-8 inp" placeholder="제목 검색...">'+
    // ★ 개선 01: 선택 모드 토글 버튼 (항상 노출)
    '<button class="u-fs-xs u-nowrap btn btn-ghost btn-sm" id="toc-select-mode-btn" title="클릭으로 다중 선택 모드 전환 (터치·모바일 친화)">선택 모드</button>'+
    // ★ 개선 06: 짧은챕터 자동 선택
    '<button class="btn btn-ghost btn-sm u-fs-xs u-nowrap" id="toc-auto-sel-susp" title="짧은챕터 항목 전체 선택" hidden>자동 선택</button>'+
    '<button class="u-fs-xs btn btn-ghost btn-sm" data-action="undoToc" title="되돌리기 (최대 10단계)">Undo</button>';
  c.appendChild(filterBar);

  const searchInp=filterBar.querySelector('#toc-search');
  if(searchInp) searchInp.value=_tocFilterQ;
  searchInp?.addEventListener('input',e=>{
    _tocFilterQ=e.target.value.toLowerCase().trim();
    vs.setFilter(_tocFilterQ);
    // 검색 중 자동선택 버튼 숨김
    updateAutoSelBtn();
  });

  // ★ 개선 01: 선택 모드 토글
  const selectModeBtn=filterBar.querySelector('#toc-select-mode-btn');
  const paintSelectMode=()=>{
    if(!selectModeBtn) return;
    selectModeBtn.classList.toggle('is-on',!!_tocSelectModeOn);   // ★ Phase 32: 인라인 3속성 → #toc-select-mode-btn.is-on
    selectModeBtn.title=_tocSelectModeOn?'선택 모드 ON — 클릭만으로 선택됩니다 (다시 클릭해서 해제)':'선택 모드 OFF';
  };
  paintSelectMode();
  selectModeBtn?.addEventListener('click',()=>{
    _tocSelectModeOn=!_tocSelectModeOn;
    paintSelectMode();
    // 선택 모드 해제 시 선택 초기화
    if(!_tocSelectModeOn){
      _selectedIdxs.clear();
      vs.refresh();
      updateMergeBar();
    }
  });

  // ★ 개선 06: 짧은챕터 자동 선택 버튼
  const autoSelBtn=filterBar.querySelector('#toc-auto-sel-susp');
  function updateAutoSelBtn(){
    const suspCount=S.tocItems.filter(t=>t.suspicious).length;
    setShown(autoSelBtn, suspCount>0&&!_tocFilterQ);
  }
  updateAutoSelBtn();
  autoSelBtn?.addEventListener('click',()=>{
    let first=-1;
    S.tocItems.forEach((t,i)=>{ if(t.suspicious){ _selectedIdxs.add(i); if(first<0) first=i; } });
    vs.refresh();
    updateMergeBar();
    // 첫 번째 선택 항목으로 스크롤
    if(first>=0) tocScrollToIndex(first);
    Toast.info('짧은챕터 '+_selectedIdxs.size+'개를 선택했어요. 병합 또는 제거를 선택하세요.',3000);
  });

  // ══ 병합 툴바 (★ 개선 03·05·07 포함) ══
  const toolbar=document.createElement('div');
  toolbar.id='toc-merge-bar';
  toolbar.classList.add('js-parser-toolbar');
  toolbar.hidden=true;   // ★ Phase 32: 처음엔 숨김 — updateMergeBar가 setShown으로 전환

  // 상단 행: 카운트 + 액션 버튼들
  const toolbarTop=document.createElement('div');
  toolbarTop.classList.add('js-parser-toolbarTop');
  toolbarTop.innerHTML=
    '<span id="toc-sel-count" class="u-fs-xs u-blue u-fw-600">0개 선택됨</span>'+
    '<button class="btn-blue-fill u-p-3-10 u-bd-none btn btn-sm" id="toc-merge-btn">병합</button>'+
    '<button class="btn-blue-line u-pad-btn-xxs btn btn-sm" id="toc-sel-clear">✕ 해제</button>'+
    // ★ 개선 05: 첫 번째 선택 항목으로 스크롤
    '<button class="btn-blue-line u-p-3-7 btn btn-sm" id="toc-scroll-sel" title="선택한 첫 항목으로 스크롤">위치</button>';
  toolbar.appendChild(toolbarTop);

  // ★ 개선 05: 미니맵 — 선택된 인덱스 나열
  const minimap=document.createElement('div');
  minimap.id='toc-sel-minimap';
  minimap.classList.add('js-parser-minimap');
  toolbar.appendChild(minimap);

  // ★ 개선 07: 병합 미리보기 패널
  const previewPanel=document.createElement('div');
  previewPanel.id='toc-merge-preview';
  previewPanel.classList.add('js-parser-previewPanel');
  toolbar.appendChild(previewPanel);

  // ★ 개선 03: 제목 편집 영역 — 병합 직후 표시 (Phase 10: 이전엔 표시하는 코드가 없어 항상 숨겨져 있었음)
  const titleEditArea=document.createElement('div');
  titleEditArea.id='toc-merge-title-edit';
  titleEditArea.classList.add('js-parser-titleEditArea');
  titleEditArea.hidden=true;
  titleEditArea.innerHTML=
    '<span class="u-fs-xs u-blue u-fw-600 u-shrink-0">제목:</span>'+
    '<input id="toc-merge-title-inp" class="u-flex-1 u-minw-120 u-fs-xs u-p-3-7 inp">'+
    '<div class="u-flex u-gap-4 u-shrink-0">'+
      '<button class="u-fs-xs u-p-2-6 btn btn-sm" id="toc-mtitle-first" title="첫 챕터 제목 사용">첫 제목</button>'+
      '<button class="u-fs-xs u-p-2-6 btn btn-sm" id="toc-mtitle-range" title="범위 표기 (1~N화)">범위</button>'+
      '<button class="u-fs-xs u-p-2-6 btn btn-sm" id="toc-mtitle-join" title="이어붙이기">이어붙이기</button>'+
      '<button class="btn-blue-fill u-p-2-8 btn btn-sm" id="toc-mtitle-apply">✓ 적용</button>'+
      '<button class="u-fs-xs u-p-2-6 btn btn-sm" id="toc-mtitle-close" title="닫기">✕</button>'+
    '</div>';
  toolbar.appendChild(titleEditArea);

  c.appendChild(toolbar);

  // ══ 병합 실행 함수 ══
  async function execMerge(){
    const idxs=[..._selectedIdxs].sort((a,b)=>a-b);
    if(idxs.length<2) return;

    // ★ 개선 08: 검색 필터 중 병합 안전 확인
    if(_tocFilterQ){
      const ok=await Toast.confirm(
        '검색 필터가 활성 상태예요.<br>'+
        '필터된 화면에서 선택된 '+idxs.length+'개를 병합할까요?<br>'+
        '<span class="txt-meta-sm">숨겨진 항목은 영향을 받지 않아요.</span>'
      );
      if(!ok) return;
    }

    // ★ 개선 10: 대량(20개+) 병합 시 로딩 표시
    const mergeBtn=toolbar.querySelector('#toc-merge-btn');
    if(idxs.length>20&&mergeBtn){
      mergeBtn.textContent='병합 중...';
      mergeBtn.disabled=true;
      await yieldToMain();
    }

    _saveTocSnapshot();
    // ★ Phase 10: 병합 = 원문 줄 범위(세그먼트)를 한 챕터로 묶기 → 떨어진 항목끼리 병합해도 EPUB 출력과 일치
    const res=_tocMergeItems(idxs);
    _selectedIdxs.clear();
    if(!res) return;
    _tocPendingTitleIdx=res.index;   // ★ 개선 03: 병합 직후 제목 편집 영역 표시
    _tocCommit();

    // ★ 개선 10: 완료 토스트
    const len=res.merged.bodyLen||0;
    const totalWan=len>=10000?(len/10000).toFixed(1)+'만자':len.toLocaleString()+'자';
    Toast.success(idxs.length+'개 챕터를 1개로 병합했어요 (총 '+totalWan+')',3000);
  }

  // ══ 병합 버튼 이벤트 ══
  toolbarTop.querySelector('#toc-merge-btn')?.addEventListener('click', execMerge);

  toolbarTop.querySelector('#toc-sel-clear')?.addEventListener('click',()=>{
    _selectedIdxs.clear();
    _tocLastClickedIdx=null;
    vs.refresh();
    updateMergeBar();
  });

  // ★ 개선 05: 선택 위치로 스크롤
  toolbarTop.querySelector('#toc-scroll-sel')?.addEventListener('click',()=>{
    const firstIdx=[..._selectedIdxs].sort((a,b)=>a-b)[0];
    if(firstIdx!=null) tocScrollToIndex(firstIdx);
  });

  // ★ 개선 03: 제목 프리셋 버튼 — 방금 병합한 항목의 원본 제목 기준
  const pendingSources=()=>{
    const it=_tocPendingTitleIdx!=null?S.tocItems[_tocPendingTitleIdx]:null;
    return (it&&Array.isArray(it._mergedSources))?it._mergedSources:[];
  };
  const titleInpEl=titleEditArea.querySelector('#toc-merge-title-inp');
  titleEditArea.querySelector('#toc-mtitle-first')?.addEventListener('click',()=>{
    const src=pendingSources(); if(titleInpEl&&src.length) titleInpEl.value=src[0].title||'';
  });
  titleEditArea.querySelector('#toc-mtitle-range')?.addEventListener('click',()=>{
    const src=pendingSources(); if(titleInpEl&&src.length>1) titleInpEl.value=(src[0].title||'')+' ~ '+(src[src.length-1].title||'');
  });
  titleEditArea.querySelector('#toc-mtitle-join')?.addEventListener('click',()=>{
    const src=pendingSources(); if(titleInpEl) titleInpEl.value=src.map(s=>s.title||'').join(' + ');
  });
  titleEditArea.querySelector('#toc-mtitle-close')?.addEventListener('click',()=>{
    _tocPendingTitleIdx=null; updateMergeBar();
  });

  // ★ 개선 03: 제목 적용 버튼
  titleEditArea.querySelector('#toc-mtitle-apply')?.addEventListener('click',()=>{
    const newTitle=(titleInpEl?.value||'').trim();
    const it=_tocPendingTitleIdx!=null?S.tocItems[_tocPendingTitleIdx]:null;
    if(!newTitle||!it) return;
    it.title=newTitle;
    _tocPendingTitleIdx=null;
    _tocTouch();
    vs.refresh();
    updateMergeBar();
    Toast.success('제목을 "'+newTitle+'"으로 설정했어요.',2000);
  });

  function updateMergeBar(){
    const n=_selectedIdxs.size;
    const pendingItem=_tocPendingTitleIdx!=null?S.tocItems[_tocPendingTitleIdx]:null;
    if(!pendingItem) _tocPendingTitleIdx=null;
    setShown(toolbar,n>0||!!pendingItem);
    const cnt=toolbarTop.querySelector('#toc-sel-count');
    if(cnt) cnt.textContent=n>0?n+'개 선택됨':'병합 완료';
    const mb=toolbarTop.querySelector('#toc-merge-btn');
    if(mb){ mb.disabled=n<2; mb.textContent='병합'; setShown(mb,n>0); }
    ['#toc-sel-clear','#toc-scroll-sel'].forEach(sel=>{ const b=toolbarTop.querySelector(sel); setShown(b,n>0); });

    // ★ 개선 05: 미니맵 업데이트
    if(n>0){
      const sortedIdxs=[..._selectedIdxs].sort((a,b)=>a-b);
      const labels=sortedIdxs.slice(0,8).map(i=>{
        const t=S.tocItems[i]?.title||'';
        return '<span class="sel-chip">'+
          escHtml(t.length>10?t.slice(0,10)+'…':t)+'</span>';
      });
      const more=n>8?` <span class="u-blue">+${n-8}개</span>`:'';
      minimap.innerHTML=labels.join('')+more;
      setShown(minimap,true);
    } else {
      setShown(minimap,false);
    }

    // ★ 개선 07: 병합 미리보기 업데이트
    if(n>=2){
      const sortedIdxs=[..._selectedIdxs].sort((a,b)=>a-b);
      const totalChars=sortedIdxs.reduce((s,i)=>s+(S.tocItems[i]?.bodyLen||0),0);
      const totalWan=totalChars>=10000?(totalChars/10000).toFixed(1)+'만자':totalChars.toLocaleString()+'자';
      const previews=sortedIdxs.slice(0,5).map(i=>{
        const t=S.tocItems[i];
        const firstLine=_tocItemText(t,200).split('\n').find(l=>l.trim())||'(본문 없음)';
        return `<div class="merge-prev-item">
          <b class="u-fs-xs u-blue">${escHtml(t?.title||'')}</b>
          <span class="u-fs-xs u-op-70"> — ${escHtml(firstLine.slice(0,40))}${firstLine.length>40?'…':''}</span>
        </div>`;
      });
      const morePreview=n>5?`<div class="u-fs-xs u-text2 u-mt-2">외 ${n-5}개 챕터...</div>`:'';
      previewPanel.innerHTML=  // safe-html: totalWan은 숫자로 만든 문자열, 제목은 escHtml
        `<div class="u-fw-600 u-blue u-mb-4 u-fs-xs">병합하면 <b>${totalWan}</b> 챕터가 됩니다</div>`+
        previews.join('')+morePreview;
      setShown(previewPanel,true);
    } else {
      setShown(previewPanel,false);
    }

    // ★ 개선 03: 병합 직후에만 제목 편집 영역 표시
    setShown(titleEditArea,!!pendingItem);
    if(pendingItem&&titleInpEl&&document.activeElement!==titleInpEl) titleInpEl.value=pendingItem.title||'';
  }

  // ══ buildTocRow — 각 행 생성 (화면에 보이는 행만 호출됨) ══
  function buildTocRow(item, i){
    const d=document.createElement('div');
    d.className='toc-item'+(item.enabled?'':' off');
    d.dataset.idx=i;
    if(item._isMerged) d.dataset.merged='1';
    d.draggable=true;
    // 이미 선택된 상태 복원
    if(_selectedIdxs.has(i)) d.classList.add('multi-selected');

    // 드래그 핸들 — ★ 접근성: tabindex + aria-label + role 추가
    const handle=document.createElement('span');
    handle.className='toc-drag-handle';
    handle.textContent='⠿';
    handle.title='드래그해서 순서 변경 / 중앙에 놓으면 병합';
    handle.setAttribute('tabindex','0');
    handle.setAttribute('role','button');
    handle.setAttribute('aria-label',`${item.title||''} 항목 순서 변경 핸들`);

    // 체크박스
    const chk=document.createElement('input');
    chk.type='checkbox'; chk.className='toc-chk'; chk.checked=item.enabled;
    chk.setAttribute('aria-label',(item.title||'')+' 포함');
    chk.addEventListener('change',e=>{
      e.stopPropagation();
      const it=S.tocItems[i]; if(!it) return;
      it.enabled=e.target.checked;
      // ★ DOM만 업데이트 (전체 재렌더링 없음)
      d.classList.toggle('off',!e.target.checked);
      _tocTouch();
      updateTocStat();
    });

    // 줄 번호
    const num=document.createElement('span');
    num.className='toc-num'; num.textContent=item.line+'줄';
    // ★ Phase 28: 간격 분할 항목은 실제로 나눈 줄 내용을 툴팁으로
    if(item.autoSplit&&item.splitText) num.title=item.line+'줄에서 시작: '+item.splitText;

    // ★ B2+B3+B6+B9: 글자수 배지 — item.bodyLen (원문 줄 범위 기준, Phase 10)
    const charBadge=document.createElement('span');
    charBadge.className='toc-char-badge';
    const _bLen = item.bodyLen||0;
    {
      // ★ B3: 1만자 이상은 '만자' 단위
      let _bTxt;
      if(_bLen < 1000)       _bTxt = _bLen + '자';
      else if(_bLen < 10000) _bTxt = (_bLen/1000).toFixed(1) + 'k';
      else                   _bTxt = (_bLen/10000).toFixed(1) + '만';
      charBadge.textContent = _bTxt;
      charBadge.title = '본문 글자수 (공백 제외): ' + _bLen.toLocaleString() + '자 (기준: ' + _suspThresholdCached + '자)';
      const _isShort = _bLen > 0 && _bLen < _suspThresholdCached;
      // ★ FIX-04: CSS 변수로 교체 (하드코딩 색상 제거)
      charBadge.style.cssText=
        'font-size:var(--fs-xs);padding:1px 5px;border-radius:var(--radius-xs);flex-shrink:0;white-space:nowrap;cursor:default;'+
        (_isShort
          ? 'background:var(--yellow-bg);color:var(--yellow);border:1px solid var(--accent2)'
          : 'background:var(--bg2);color:var(--text2);border:1px solid var(--border)');
      if(_isShort) charBadge.dataset.short='1';

      // ★ I6: hover 시 본문 앞 3줄 팝오버 표시 (본문은 원문 줄에서 필요한 만큼만 읽음)
      let _charPopTimer=null;
      charBadge.addEventListener('mouseenter',()=>{
        _charPopTimer=setTimeout(()=>{
          const preview=_tocItemText(item,600).split('\n').filter(l=>l.trim()).slice(0,3).join('\n')||'(본문 없음)';
          const pop=document.createElement('div');
          pop.classList.add('js-parser-pop');
          pop.textContent=preview;
          document.body.appendChild(pop);
          const rect=charBadge.getBoundingClientRect();
          pop.style.left=Math.min(rect.left,window.innerWidth-300)+'px';
          pop.style.top=(rect.bottom+4)+'px';
          charBadge._pop=pop;
        },350);
      });
      charBadge.addEventListener('mouseleave',()=>{
        clearTimeout(_charPopTimer);
        charBadge._pop?.remove(); charBadge._pop=null;
      });
    }

    // 제목 인라인 편집 input
    const titleInp=document.createElement('input');
    titleInp.className='toc-title-edit';
    titleInp.value=item.title;
    titleInp.title='클릭해서 제목 편집';
    titleInp.setAttribute('aria-label','챕터 제목');
    titleInp.addEventListener('click',e=>e.stopPropagation());
    titleInp.addEventListener('change',e=>{
      const it=S.tocItems[i]; if(!it) return;
      const newTitle=e.target.value.trim()||it.title;
      if(!it.originalTitle) it.originalTitle=it.title;
      it.title=newTitle;
      // ★ 제목 편집 시에도 캐시 무효화 + 상태 구독자 알림
      _tocTouch();
      updateTocEditBanner&&updateTocEditBanner();
    });
    titleInp.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.target.blur();}
      if(e.key==='Escape'){e.target.value=S.tocItems[i]?.title||'';e.target.blur();}
    });

    // ★ 개선 01: 호버 퀵 선택 버튼 (+)
    const quickSelBtn=document.createElement('button');
    quickSelBtn.className='toc-quick-sel-btn';
    quickSelBtn.textContent='+';
    quickSelBtn.title='클릭해서 병합 선택에 추가 (또는 Ctrl+클릭)';
    quickSelBtn.setAttribute('aria-label',(item.title||'')+' 병합 선택');
    quickSelBtn.addEventListener('click',e=>{
      e.stopPropagation();
      if(_selectedIdxs.has(i)){
        _selectedIdxs.delete(i);
        d.classList.remove('multi-selected');
      } else {
        _selectedIdxs.add(i);
        d.classList.add('multi-selected');
        _tocLastClickedIdx=i;
      }
      updateMergeBar();
    });

    d.appendChild(handle);d.appendChild(chk);d.appendChild(num);
    d.appendChild(charBadge);
    d.appendChild(titleInp);

    // ★ 개선 04: 병합된 챕터에 🔓 분리 버튼
    if(item._isMerged && item._mergedSources && item._mergedSources.length>=2){
      const splitBadge=document.createElement('span');
      splitBadge.classList.add('js-parser-splitBadge');
      splitBadge.textContent=item._mergedSources.length+'개 병합';
      splitBadge.title='이 챕터는 '+item._mergedSources.length+'개 챕터가 병합된 상태입니다';

      const unmergeBtn=document.createElement('button');
      unmergeBtn.className='btn btn-sm';
      unmergeBtn.classList.add('js-parser-unmergeBtn');
      unmergeBtn.innerHTML='분리';
      unmergeBtn.title='병합 전 상태로 복원합니다 (Undo와 독립적)';
      // ★ Phase 32: hover 색은 style.css :hover가 담당 (mouseenter/leave 인라인 대입 제거)
      unmergeBtn.addEventListener('click',e=>{
        e.stopPropagation();
        _saveTocSnapshot();
        const idx=S.tocItems.indexOf(item);
        if(idx<0) return;
        // ★ Phase 10: 원본 줄 번호(src.line)로 복원 (이전: item.line+si로 임의 부여 → 분리 후 본문 경계가 1줄씩 어긋남)
        const restored=item._mergedSources.map(src=>({
          line:          src.line,
          title:         src.title,
          enabled:       src.enabled!==false,
          autoSplit:     !!src.autoSplit,
          num:           src.num!=null?src.num:null,
          kind:          src.kind||'ch',
          originalTitle: src.originalTitle||src.title,
        }));
        // 첫 원본은 병합 항목 자리에, 나머지는 줄 번호 순서상 원래 자리에 다시 끼움
        //   (떨어진 항목끼리 병합했던 경우 — 이전 위치(사이 항목들 뒤)로 정확히 복원)
        const list=S.tocItems;
        list.splice(idx, 1, restored[0]);
        for(const r of restored.slice(1)){
          let at=list.findIndex((t,k)=>k>idx&&t.line>r.line);
          if(at<0) at=list.length;
          list.splice(at, 0, r);
        }
        _tocCommit();
        Toast.success('챕터를 '+restored.length+'개로 분리했어요.',2500);
      });
      d.appendChild(splitBadge);d.appendChild(unmergeBtn);
    } else if(item.suspicious){
      // 오감지 배지 + 병합 버튼
      const badge=document.createElement('span');
      badge.classList.add('js-parser-badge');
      badge.innerHTML='<span>'+icon('alert')+'</span><span>본문 짧음</span>';
      badge.title='이 챕터 본문이 '+_suspThresholdCached+'자 미만이에요 — 오감지일 수 있어요';

      const removeBtn=document.createElement('button');
      removeBtn.className='btn btn-sm';
      removeBtn.classList.add('js-parser-removeBtn');
      removeBtn.innerHTML='병합';
      removeBtn.title='이 짧은 챕터와 다음 챕터를 병합합니다 (본문 이어붙이기)';
      // ★ Phase 32: hover 색은 style.css :hover가 담당
      removeBtn.addEventListener('click',e=>{
        e.stopPropagation();
        const idx=S.tocItems.indexOf(item);
        if(idx<0) return;
        _saveTocSnapshot();
        if(idx+1 < S.tocItems.length){
          // ★ BUG-FIX 04: 다음 챕터를 현재 챕터에 병합 (제목은 현재 챕터 유지)
          _tocMergeItems([idx,idx+1], item.title);
          Toast.success(`"${item.title}"에 다음 챕터를 병합했어요.`,2500);
        } else if(idx>0){
          // 마지막 챕터: 이전 챕터에 병합
          _tocMergeItems([idx-1,idx], S.tocItems[idx-1].title);
          Toast.success('마지막 챕터를 이전 챕터에 병합했어요.',2500);
        } else {
          Toast.info('병합할 다른 챕터가 없어요.',2000);
          return;
        }
        _tocCommit();
        const remaining=S.tocItems.filter(t=>t.suspicious).length;
        if(remaining===0) document.getElementById('susp-toast')?.remove();
      });
      d.appendChild(badge);d.appendChild(removeBtn);
    }
    d.appendChild(quickSelBtn);

    // ★ 개선 01+02: Ctrl+클릭 / Cmd+클릭 → 다중 선택 토글 / Shift+클릭 → 범위 선택
    d.addEventListener('click',e=>{
      const isSelectMode=_tocSelectModeOn||(e.ctrlKey||e.metaKey);
      if(!isSelectMode&&!e.shiftKey) return;
      e.preventDefault();

      if(e.shiftKey && _tocLastClickedIdx!==null){
        // ★ 개선 02: Shift+클릭 범위 선택 (검색 필터 중이면 보이는 항목만)
        const from=Math.min(_tocLastClickedIdx, i);
        const to  =Math.max(_tocLastClickedIdx, i);
        for(let k=from;k<=to;k++){ if(vs.isVisibleIdx(k)) _selectedIdxs.add(k); }
        vs.refresh();
      } else if(_selectedIdxs.has(i)){
        _selectedIdxs.delete(i);
        d.classList.remove('multi-selected');
      } else {
        _selectedIdxs.add(i);
        d.classList.add('multi-selected');
        _tocLastClickedIdx=i;
      }
      updateMergeBar();
    });

    // ★ 개선 09: 드래그 이벤트 — 행 중앙 드롭 = 병합, 상단/하단 드롭 = 순서 변경
    d.addEventListener('dragstart',e=>{
      _tocDragSrc=i;
      d.classList.add('dragging');
      e.dataTransfer.effectAllowed='move';
      try{ e.dataTransfer.setData('text/plain', String(i)); }catch(_){}   // Firefox: setData 없으면 드래그 시작 안 됨
    });
    d.addEventListener('dragend',()=>{
      d.classList.remove('dragging');
      _tocDragSrc=null;
      c.querySelectorAll('.toc-item.drag-over,.toc-item.drag-merge-target').forEach(el=>{
        el.classList.remove('drag-over','drag-merge-target');
      });
    });
    d.addEventListener('dragover',e=>{
      e.preventDefault();
      if(_tocDragSrc===null||_tocDragSrc===i) return;
      c.querySelectorAll('.toc-item.drag-over,.toc-item.drag-merge-target').forEach(el=>{
        el.classList.remove('drag-over','drag-merge-target');
      });
      const rect=d.getBoundingClientRect();
      const relY=(e.clientY-rect.top)/rect.height;
      if(relY>0.3 && relY<0.7 && !e.altKey){
        // 중앙 1/3 + Alt 없으면 병합 드롭존
        d.classList.add('drag-merge-target');
        e.dataTransfer.dropEffect='copy';
      } else {
        d.classList.add('drag-over');
        e.dataTransfer.dropEffect='move';
      }
    });
    d.addEventListener('dragleave',()=>{
      d.classList.remove('drag-over','drag-merge-target');
    });
    d.addEventListener('drop',e=>{
      e.preventDefault();
      const src=_tocDragSrc;
      _tocDragSrc=null;
      const isMergeTarget=d.classList.contains('drag-merge-target');
      d.classList.remove('drag-over','drag-merge-target');
      if(src===null||src===i||!S.tocItems[src]) return;

      _saveTocSnapshot();
      if(isMergeTarget){
        // ★ 개선 09: 드래그 병합 실행 (세그먼트 결합 — 출력과 일치)
        const res=_tocMergeItems([src,i], S.tocItems[src].title+' + '+S.tocItems[i].title);
        _selectedIdxs.clear();
        _tocCommit();
        const len=res?.merged?.bodyLen||0;
        const totalWan=len>=10000?(len/10000).toFixed(1)+'만자':len.toLocaleString()+'자';
        Toast.success('드래그 병합 완료 (총 '+totalWan+')',2500);
      } else {
        // 순서 변경 — ★ Phase 10: EPUB 출력도 목차 순서를 따름 (이전: 줄 번호로 재정렬되어 무시됨)
        const moved=S.tocItems.splice(src,1)[0];
        const dest=src<i?i-1:i;
        S.tocItems.splice(dest,0,moved);
        _selectedIdxs.clear();
        _tocCommit();
      }
    });
    return d;
  }

  // ══ 가상 스크롤 목록 ══
  const host=document.createElement('div');
  host.className='toc-vlist';
  host.setAttribute('role','list');
  c.appendChild(host);
  const vs=_createTocVirtualList(c, host, buildTocRow);
  _tocVS=vs;
  vs.setFilter(_tocFilterQ);

  const stat=document.createElement('div');
  stat.id='toc-stat';
  stat.classList.add('js-parser-stat');
  c.appendChild(stat);
  updateMergeBar();
  updateTocStat();
}

// ── 목차 가상 스크롤 (tb0 스크롤 컨테이너 안의 host에 보이는 행만 렌더) ──
//   행 높이는 첫 행을 그려 실측 (탭이 숨겨져 0이면 마지막 실측값 사용)
let _tocRowH=34;
function _createTocVirtualList(scroller, host, buildRow){
  const BUF=12;
  let view=[];              // 표시 대상 tocItems 인덱스 (검색 필터 적용)
  let viewPos=new Map();    // tocItems 인덱스 → view 위치
  let lastStart=-1,lastEnd=-1,raf=0;
  const measure=()=>{
    const first=host.firstElementChild;
    const h=first?first.getBoundingClientRect().height:0;
    if(h>4&&Math.abs(h-_tocRowH)>0.5){ _tocRowH=h; host.style.height=(view.length*_tocRowH)+'px'; return true; }
    return false;
  };
  const hostTop=()=>host.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop;
  function render(force){
    raf=0;
    const top=Math.max(0, scroller.scrollTop-hostTop());
    const viewH=scroller.clientHeight||280;
    const start=Math.max(0, Math.floor(top/_tocRowH)-BUF);
    const end=Math.min(view.length, Math.ceil((top+viewH)/_tocRowH)+BUF);
    if(!force&&start===lastStart&&end===lastEnd) return;
    lastStart=start; lastEnd=end;
    const frag=document.createDocumentFragment();
    for(let k=start;k<end;k++){
      const i=view[k], item=S.tocItems[i];
      if(!item) continue;
      const row=buildRow(item,i);
      row.style.top=(k*_tocRowH)+'px';
      row.setAttribute('role','listitem');
      frag.appendChild(row);
    }
    host.replaceChildren(frag);
    if(measure()) render(true);
  }
  const onScroll=()=>{ if(!raf) raf=requestAnimationFrame(()=>render(false)); };
  scroller.addEventListener('scroll', onScroll, {passive:true});
  return {
    setFilter(q){
      view=[]; viewPos=new Map();
      S.tocItems.forEach((t,i)=>{ if(!q||String(t.title||'').toLowerCase().includes(q)){ viewPos.set(i,view.length); view.push(i); } });
      host.style.height=(view.length*_tocRowH)+'px';
      render(true);
    },
    refresh(){ render(true); },
    isVisibleIdx(i){ return viewPos.has(i); },
    scrollTo(i){
      if(!viewPos.has(i)) return false;
      const k=viewPos.get(i);
      scroller.scrollTop=Math.max(0, hostTop()+k*_tocRowH-(scroller.clientHeight||280)/2+_tocRowH/2);
      render(true);
      return true;
    },
    destroy(){ scroller.removeEventListener('scroll', onScroll); if(raf) cancelAnimationFrame(raf); },
  };
}

// 목차 목록에서 특정 항목으로 스크롤 + 잠깐 강조 (차트·짧은 챕터 칩·선택 위치 버튼 공용)
// ★ Phase 33: 목차 편집 패널(#tocEditBox)은 기본 접힘 — 사용자가 목차를 보려는 동작(목차 확인·전체 보기·
//   항목으로 이동·감지 실패)에서만 펼침. 접혀 있던 동안 그린 가상 목록은 높이 0 기준이라 펼칠 때 다시 그림
function openTocEditor(){
  const box=document.getElementById('tocEditBox');
  if(!box||box.open) return;
  box.open=true;
  _tocVS?.refresh?.();
}
// 사용자가 summary를 직접 눌러 펼친 경우도 다시 그림 (스크립트는 defer — DOM 준비된 뒤 실행)
if(typeof document!=='undefined') document.getElementById('tocEditBox')?.addEventListener('toggle',e=>{ if(e.target?.open) _tocVS?.refresh?.(); });
function tocScrollToIndex(i){
  if(!_tocVS||i==null||!S.tocItems[i]) return;
  openTocEditor();
  if(!_tocVS.isVisibleIdx(i)){
    // 검색 필터에 가려진 항목이면 필터 해제 후 이동
    _tocFilterQ='';
    const inp=document.getElementById('toc-search'); if(inp) inp.value='';
    _tocVS.setFilter('');
  }
  _tocVS.scrollTo(i);
  const row=document.querySelector('#tb0 .toc-item[data-idx="'+i+'"]');
  if(row){
    row.classList.add('toc-focus');
    setTimeout(()=>row.classList.remove('toc-focus'),1200);
  }
}

function updateTocStat(){
  const stat=document.getElementById('toc-stat'); if(!stat) return;
  const total    = S.tocItems.length;
  // ★ B10: enabled 기준으로 분리 — 비활성 챕터는 통계에서 제외
  const active   = S.tocItems.filter(t=>t.enabled).length;
  const suspCount= S.tocItems.filter(t=>t.suspicious).length;

  // ★ B1+B10: 활성 챕터만 글자수 집계
  let totalChars = 0;
  S.tocItems.forEach(t=>{
    if(!t.enabled) return;
    totalChars += t.bodyLen||0;
  });
  const avgChars  = active > 0 ? Math.round(totalChars / active) : 0;
  // ★ 총글자수 표시: 1만자 미만이면 '자' 단위, 이상이면 '만자' 단위
  const totalWanStr = totalChars >= 10000
    ? (totalChars / 10000).toFixed(1) + '만자'
    : totalChars.toLocaleString() + '자';
  // ★ FIX-07: getSuspThreshold() 호출 시점 평가
  const _suspThr = getSuspThreshold();
  // ★ I2: 짧은/긴 챕터 경고 집계 (B10: enabled만)
  const shortCount= S.tocItems.filter(t=>t.enabled&&(t.bodyLen||0)<_suspThr).length;
  const longCount = S.tocItems.filter(t=>t.enabled&&(t.bodyLen||0)>50000).length;

  // ★ I2: 통계 칩 배지 스타일
  // ★ Phase 20: 통계 칩 색은 tone 클래스 (CSP: style 속성 없음) — stat-chip은 테두리 색을 currentColor 대신 tone별로 지정
  const chip = (txt,tone)=>
    `<span class="stat-chip chip-${tone}">${txt}</span>`;

  const statChips = [
    chip('총 '+totalWanStr, 'blue'),
    chip('평균 '+avgChars.toLocaleString()+'자', 'muted'),
    shortCount>0 ? chip('짧은챕터 '+shortCount+'(기준:'+_suspThr+'자)', 'accent') : '',
    longCount>0  ? chip('긴챕터 '+longCount,    'blue') : '',
  ].filter(Boolean).join('');

  // ★ I5: 짧은 챕터 배지 클릭 시 스크롤 — 이벤트 위임으로 처리
  const suspBtn=suspCount>0
    ? '<button class="btn btn-sm btn-accent-line" data-action="removeAllSuspicious"'+
      ' title="본문 짧음 항목을 목차에서 모두 제거합니다">'+
      '<span>'+icon('alert')+'</span><span>본문 짧음 '+suspCount+'개 전체 제거</span></button>'
    : '';

  stat.innerHTML=  // safe-html: 칩·버튼은 숫자와 고정 문구로만 구성
    '<button class="btn btn-ghost btn-sm" data-action="toggleAllToc" data-val="true">전체 선택</button>'+
    '<button class="btn btn-ghost btn-sm" data-action="toggleAllToc" data-val="false">전체 해제</button>'+
    suspBtn+
    '<span class="u-row-wrap-4 u-ml-auto">'+
      statChips+
      '<span class="txt-meta-sm">'+total+'개 중 '+active+'개 활성</span>'+
    '</span>';

  // ★ A-04: 변환 탭 버튼 배지
  const convertTab = document.querySelector('.page-tab[data-page="convert"]');
  if(convertTab){
    const badgeId = 'convertTabBadge';
    let badge = document.getElementById(badgeId);
    if(!badge){
      badge = document.createElement('sup');
      badge.id = badgeId;
      badge.classList.add('js-parser-badge2');
      convertTab.appendChild(badge);
    }
    badge.textContent = active > 0 ? active.toLocaleString() : total.toLocaleString();
    setShown(badge, total > 0);
  }

  // ★ I7: 미니 차트 갱신 (main.js에 함수 정의)
  if(typeof renderTocMiniChart==='function') renderTocMiniChart();
  // ★ Phase 13: 변환 전 검수 리포트
  renderTocReview();

  // ★ I10: 내보내기 버튼 동적 추가 — L-06 FIX: flag 변수로 중복 생성 방지 (DOM 조회 경합 제거)
  if(!_tocExportBtnCreated){
    _tocExportBtnCreated = true;
    const exportBtn=document.createElement('button');
    exportBtn.id='tocExportBtn';
    exportBtn.className='btn btn-ghost btn-sm';
    exportBtn.classList.add('js-parser-exportBtn');
    exportBtn.textContent='내보내기';
    exportBtn.title='목차를 글자수 포함 TXT로 내보내기';
    exportBtn.onclick=()=>{ if(typeof exportTocWithStats==='function') exportTocWithStats(); };
    document.getElementById('toc-stat')?.appendChild(exportBtn);
  }
}
function toggleAllToc(v){
  _saveTocSnapshot();
  S.tocItems.forEach(t=>t.enabled=v);
  _tocCommit();
}
function tocTab(n){
  // #tocPanel 내부로 스코프 제한 (전체 문서의 .ttab 오토글 방지)
  const panel=document.getElementById('tocPanel');
  if(panel) panel.querySelectorAll('.ttab').forEach((t,i)=>t.classList.toggle('on',i===n));
  [0,1,2,3].forEach(i=>setShown(document.getElementById('tb'+i), i===n));
  if(n===0) _tocVS?.refresh();   // ★ Phase 10: 숨겨진 상태에서 그린 가상 목록을 실제 높이로 다시 계산
  if(n===1) renderTocPreview();
}
function applyPat(){document.getElementById('pattern').value=document.getElementById('patEdit').value;previewToc();}

// ── 스마트 패턴 변환 (smartPatConvert 등) → settings.js에 정의됨 (중복 제거) ──
// ── applySelectedChips → settings.js에 정의됨 (중복 제거) ──


// ══════════════════════════════════════════
// 🕘 Module: History (IndexedDB 영속화)
// → settings.js에 정의됨 (중복 제거)
// ══════════════════════════════════════════


// ══════════════════════════════════════════
// 👁  Module: ChapterPreview (챕터 본문 미리보기)
// ══════════════════════════════════════════
// ★ L-18: VirtualScroll 인스턴스 추적 — previewToc 재실행 시 destroy() 호출
let _vsInstTb2=null;
let _vsInstTb2b=null;

let _previewActiveIdx=-1;
let _fullRawLines=[];  // 전체 파일 원본 줄 (미리보기용)
// ★ B-FIX-04: 재정의 레이스 가드 — 이미 정의된 경우 건너뜀
if(!Object.getOwnPropertyDescriptor(window,'_fullRawLines')){
  Object.defineProperty(window,'_fullRawLines',{
    get(){ return _fullRawLines; },
    set(v){ _fullRawLines=v||[]; },
    configurable:true,
  });
}

async function renderTocPreview(){
  const c=document.getElementById('tocPreviewList');
  if(!c) return;
  const enabled=S.tocItems.filter(t=>t.enabled);
  if(!enabled.length){c.innerHTML='<div class="toc-empty">감지된 목차가 없어요.<br>정규식 탭에서 패턴을 수정하거나 자동 간격 분할을 시도해보세요.</div>';return;}

  // 전체 파일 텍스트 로드 (캐시) — 다중 파일 모두 병합 (previewToc와 동일 처리)
  // ★ L-16 FIX: _fullRawLines null 가드 추가 (startConvert 후 메모리 해제된 경우 대비)
  if((!_fullRawLines || !_fullRawLines.length)&&S.txtFiles.length){
    try{
      const sorted=[...S.txtFiles]; // 사용자 정렬 순서 유지 (renderTxtFileList에서 이미 정렬됨)
      const raws=await Promise.all(sorted.map(f=>fileToText(f).catch(()=>sampleLines(f))));
      _fullRawLines=raws.join('\n\n').split('\n');
    }catch(e){
      const raw=await sampleLines(S.txtFiles[0]).catch(()=>'');
      _fullRawLines=raw.split('\n');
    }
  }

  c.innerHTML='';
  const hint=document.createElement('div');
  hint.classList.add('js-parser-hint');
  hint.textContent='챕터를 클릭하면 해당 챕터 본문 앞부분을 미리볼 수 있어요.';
  c.appendChild(hint);

  enabled.forEach((item,idx)=>{
    const div=document.createElement('div');
    div.className='toc-preview-item'+(idx===_previewActiveIdx?' active':'');
    div.innerHTML=  // safe-html: item.line은 줄 번호(숫자), 제목은 escHtml
      '<div class="u-row-6b">'+
      '<span class="u-fs-xs u-text2 u-minw-36">'+item.line+'줄</span>'+
      '<span class="u-fs-sm u-fw-600 u-flex-1">'+escHtml(item.title)+'</span>'+
      '</div>'+
      (idx===_previewActiveIdx?'<div class="toc-preview-body" id="tpb_'+idx+'"></div>':'');
    div.onclick=()=>{
      _previewActiveIdx=(_previewActiveIdx===idx)?-1:idx;
      renderTocPreview();
      if(_previewActiveIdx>=0){
        // 본문 앞 30줄 표시
        const lineIdx=item.line;  // 1-based
        const nextItem=enabled[idx+1];
        const nextLineIdx=nextItem?nextItem.line-1:_fullRawLines.length;
        const bodyLines=_fullRawLines.slice(lineIdx, Math.min(lineIdx+40, nextLineIdx));
        const preview=bodyLines.filter(l=>l.trim()).slice(0,15).join('\n');
        setTimeout(()=>{
          const el=document.getElementById('tpb_'+idx);
          if(el) el.textContent=preview||'(본문 없음)';
        },50);
      }
    };
    c.appendChild(div);
  });

  // 전체 통계
  const stat=document.createElement('div');
  stat.classList.add('js-parser-stat2');
  stat.textContent='총 '+enabled.length+'개 챕터 · 파일 '+(_fullRawLines.length||'?')+'줄';
  c.appendChild(stat);
}

// ══════════════════════════════════════════
// ⚡ Module: AutoSplitByInterval — Fail-safe 간격 분할 엔진
// ══════════════════════════════════════════

// ── L2: 빈 줄 군집 간격의 중앙값으로 화수 추정 (보조 함수) ──
// 실패하면 null 반환 — 호출자가 폴백 처리
function _estimateTotalByBlankClusters(lines){
  try{
    const boundaries=[];
    let blankRun=0;
    for(let i=0;i<lines.length;i++){
      if(!lines[i].trim()){ blankRun++; }
      else { if(blankRun>=2) boundaries.push(i); blankRun=0; }
    }
    if(boundaries.length<3) return null;
    const gaps=[];
    for(let k=1;k<boundaries.length;k++) gaps.push(boundaries[k]-boundaries[k-1]);
    gaps.sort((a,b)=>a-b);
    const medianGap=gaps[Math.floor(gaps.length/2)];
    if(!medianGap||medianGap<10) return null;
    const estimated=Math.round(lines.length/medianGap);
    return {estimated, medianGap};
  }catch(e){ return null; }
}

// ── L3: interval 위치 주변 ±10줄에서 제목 후보 탐색 (보조 함수) ──
// 실패하면 null 반환 — 호출자가 기본 제목으로 폴백
// ★ v3 이식: headSet(TocEngine이 제목으로 판정한 0-based 줄)이 있으면 창 안의 가장 가까운 제목 줄을 최우선 채택
function _findNearbyTitle(lines, centerIdx, windowSize=10, headSet=null){
  try{
    const start=Math.max(0, centerIdx-windowSize);
    const end  =Math.min(lines.length-1, centerIdx+windowSize);
    if(headSet&&headSet.size){
      let hi=-1;
      for(let i=start;i<=end;i++){
        if(headSet.has(i)&&(hi<0||Math.abs(i-centerIdx)<Math.abs(hi-centerIdx))) hi=i;
      }
      if(hi>=0){
        const t=String(lines[hi]||'').replace(/\u3000/g,' ').trim().replace(/\s{2,}/g,' ');
        if(t) return t;
      }
    }
    let best=null, bestScore=Infinity;
    for(let i=start;i<=end;i++){
      const l=(lines[i]||'').trim();
      if(!l||l.length<2||l.length>40) continue;
      if(/[.,，。、]$/.test(l)) continue;
      if(/^[""\u201C\u201D'""]/.test(l)) continue;
      if(/[은는이가을를에서으로]$/.test(l)&&l.length>15) continue;
      const score=Math.abs(i-centerIdx)*2+l.length;
      if(score<bestScore){ bestScore=score; best=l; }
    }
    return best;
  }catch(e){ return null; }
}

// ── L6: 분할 품질 점수 계산 ──
function _calcSplitQuality(tocItems){
  if(!tocItems.length) return {score:0, avgLen:0, suspRatio:0};
  const lens=tocItems.map(t=>t.bodyLen||0);
  const avg=lens.reduce((s,v)=>s+v,0)/lens.length;
  const variance=lens.reduce((s,v)=>s+(v-avg)**2,0)/lens.length;
  const cv=avg>0?Math.sqrt(variance)/avg:1;
  const score=Math.max(0,Math.round((1-Math.min(cv,1))*100));
  const suspRatio=tocItems.filter(t=>t.suspicious).length/tocItems.length;
  return {score, avgLen:Math.round(avg), suspRatio};
}

// ── L8: 하이브리드 병합 — 패턴 anchor + 간격 보완 ──
function _mergeHybrid(anchorItems, intervalItems, totalLines){
  if(!anchorItems.length) return intervalItems;
  if(!intervalItems.length) return anchorItems;
  const avgAnchorGap=totalLines/Math.max(anchorItems.length,1);
  const result=[...anchorItems];
  for(let ai=0;ai<anchorItems.length-1;ai++){
    const gapStart=anchorItems[ai].line;
    const gapEnd  =anchorItems[ai+1].line;
    if(gapEnd-gapStart < avgAnchorGap*2) continue;
    const fills=intervalItems.filter(iv=>iv.line>gapStart&&iv.line<gapEnd);
    fills.forEach(f=>result.push({...f, _hybridFill:true}));
  }
  result.sort((a,b)=>a.line-b.line);
  return result;
}

// ★ Phase 28: 간격 분할 화가 시작하는 줄의 내용 (빈 줄이면 아래로 최대 5줄) — 목차에서 '어느 줄에서 나눴는지' 표시용
function _splitLineText(lines, idx, maxLen=60){
  for(let i=idx;i<Math.min((lines||[]).length, idx+6);i++){
    const t=String(lines[i]||'').replace(/\u3000/g,' ').replace(/\s{2,}/g,' ').trim();
    if(t) return t.length>maxLen?t.slice(0,maxLen)+'…':t;
  }
  return '';
}

// ── 제목 템플릿 적용: '{N}화' → '12화' ({N}이 없으면 뒤에 번호를 붙임) ──
function _applyTitleTemplate(tpl, n){
  const t=String(tpl==null?'':tpl).trim()||'{N}화';
  return /\{N\}/.test(t) ? t.replace(/\{N\}/g,String(n)) : (t+' '+n);
}

// ════════════════════════════════════════════════════════════
// ★ computeIntervalSplit — 간격 분할 순수 엔진 (변환 탭·일괄 변환 공용, DOM 비의존)
//   (v3 이식 — 917b27b의 엔진을 Phase 10 줄 범위 모델(TocModel)과 TocEngine 위에 재구성)
//
//   lines           원문 줄 배열
//   totalChapters   나눌 화수
//   opts.titleMode     'nearby'(기본: 경계 주변 제목 줄) | 'number'(titleTemplate 적용)
//   opts.titleTemplate '{N}화' (기본)
//   opts.headingAware  true(기본) — TocEngine(detectToc)이 제목으로 판정한 줄에 경계를 맞춤
//   opts.detection     미리 계산한 detectToc 결과 (중복 감지 방지용, 선택)
//
// 반환: TocModel 항목 [{line(1-based), title, enabled, autoSplit, _autoGenerated, kind:'ch'}]
//   본문 문자열은 보관하지 않음 — assembleTocChapters / intervalItemsToChapters가 줄 범위로 조립
//
//   · 첫 화는 항상 1줄부터 (경계가 빈 줄로 밀려 앞부분이 '서문'으로 떨어지던 문제 방지)
//   · 앵커 배정: 화 제목 줄이 (화수-1)의 80% 이상이면 균등 지점마다 가장 가까운 제목 줄을 순서대로 배정
//   · 그 외: _snapToBoundary(빈 줄·문장 종결·제목 줄 가산점)로 보정 후 단조 증가 보장
// ════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════
// ★ Phase 40: 간격 분할 경계 엔진 v2 — 전체를 한 번에 맞춤 (경계를 하나씩 정하면 앞의 오차가 뒤로 쌓임)
//   1) 위치 기준은 글자 수 — 대사가 많은 화는 줄이 많고 서술이 많은 화는 줄이 적어, 줄 수로 나누면 시작점부터 어긋남
//   2) 후보 줄 가운데 '경계 점수 합 − 화 길이가 평균에서 벗어난 정도'가 가장 큰 조합을 동적 계획법으로 고름
//      화 개수는 경계마다 매기는 비용(λ)을 이분 탐색해 맞추고, 남거나 모자라면 가장 약한 경계를 빼거나 가장 긴 화를 나눔
//   3) 정규식 목록 밖의 제목을 파일 안에서 찾음
//      - 번호 흐름: 짧은 숫자 줄이 같은 모양으로 화수만큼 반복되면 제목 가족 — 앞 경계 번호 +1이면 크게 가산
//      - 반복 구분선: '***'·'◇◇◇' 같은 줄이 화수만큼 있으면 그 다음 줄이 경계
//      - 빈 줄: 고정 점수가 아니라 이 파일에서 드문 길이(긴 쪽 n개)만 경계 신호
//   순수 함수 · DOM 비의존 — 실패하면 null (호출자가 기존 방식으로)
// ════════════════════════════════════════════════════════
const _IV_SEP_RX=/^(?:[*＊=\-─━~·.◇◆□■☆★♡♥○●◎※#]\s*){3,}$/;
const _IV_SENT_END_RX=/[.!?…。！？"”’』」)]$/;
// 번호가 없어도 제목인 줄 — 프롤로그·에필로그·외전·작가의 말·공지·N권 (정규식 감지와 무관하게)
const _IV_KW_RX=/^(?:[\[(【<〈]\s*)?(?:프롤로그|에필로그|외전|번외|후일담|후기|작가\s*후기|작가의\s*말|공지|서장|종장|막간|특별편|\d{1,3}\s*권|prologue|epilogue)(?:[\s\])】>〉.:]|$)/i;
function _ivShapeKey(t){
  const m=/^(\D{0,6})(\d{1,5})(\s*[^\s\dA-Za-z가-힣]{0,3}\s*(?:화|장|편|회|話|章|回|권|부)?[^\s\dA-Za-z가-힣]{0,3})/.exec(t);
  return m?{key:(m[1]+'0'+m[3]).replace(/\s+/g,' ').trim(), num:parseInt(m[2],10)}:null;
}
function _intervalFeatures(lines, n, headSet, kwSet){
  const L=lines.length;
  const T=new Array(L), blank=new Uint8Array(L), cum=new Float64Array(L+1);
  for(let i=0;i<L;i++){
    const t=String(lines[i]??'').replace(/[\r​﻿ ]/g,'').trim();
    T[i]=t; blank[i]=t?0:1;
    cum[i+1]=cum[i]+t.length;
  }
  const total=cum[L]||1;
  // 빈 줄 길이 (점수는 아래 runScore — 이 파일에서 얼마나 드문 길이인지)
  const runBefore=new Int32Array(L);
  const runs=[];
  for(let i=1,r=0;i<L;i++){
    if(blank[i-1]) r++; else r=0;
    if(!blank[i]){ runBefore[i]=r; if(r>0) runs.push(r); }
  }
  runs.sort((a,b)=>b-a);
  // 반복 모양 (번호 줄·구분선) — 화수와 비슷한 횟수로 반복되고, 바로 위아래에 같은 모양이 없을 때(번호 목록 제외)
  const fam=new Map();
  const shapeAt=new Array(L);
  const listy=new Uint8Array(L);   // 번호 목록·카운트다운 줄 ('1. 검' '2. 방패' · '3' '2' '1') — 화 경계가 아님
  for(let i=0;i<L;i++){
    const t=T[i];
    if(!t||t.length>40) continue;
    let sh=null;
    if(_IV_SEP_RX.test(t)) sh={key:'SEP:'+t.replace(/\s+/g,''), num:null, sep:true};
    else if(!_IV_SENT_END_RX.test(t)||/\d+\s*[화장편회話章回]/.test(t)) sh=_ivShapeKey(t);
    if(!sh) continue;
    let near=false;
    for(const j of [i-2,i-1,i+1,i+2]){
      if(j<0||j>=L||!T[j]) continue;
      const o=_ivShapeKey(T[j]);
      if(o&&o.key===sh.key){ near=true; break; }
    }
    if(near){ listy[i]=1; continue; }
    shapeAt[i]=sh;
    fam.set(sh.key,(fam.get(sh.key)||0)+1);
  }
  // 번호 가족은 번호가 실제로 흘러야 함 (앞 줄 번호 +1이 절반 이상) — 본문 속 '1화' 언급처럼 같은 번호만 반복되면 제외
  const famNums=new Map();
  for(let i=0;i<L;i++){ const sh=shapeAt[i]; if(sh&&!sh.sep){ let a=famNums.get(sh.key); if(!a) famNums.set(sh.key,a=[]); a.push(sh.num); } }
  // 구분선 가족의 간격 고르기 (화 경계면 화마다 한 번 — 장면 전환이면 들쭉날쭉)
  const famCV=new Map();
  { const pos=new Map();
    for(let i=0;i<L;i++){ const sh=shapeAt[i]; if(sh&&sh.sep){ let a=pos.get(sh.key); if(!a) pos.set(sh.key,a=[]); a.push(cum[i]); } }
    for(const [k,a] of pos){
      const g=[]; for(let x=1;x<a.length;x++) g.push(a[x]-a[x-1]);
      const m=g.reduce((p,q)=>p+q,0)/Math.max(1,g.length);
      const sd=Math.sqrt(g.reduce((p,q)=>p+(q-m)*(q-m),0)/Math.max(1,g.length));
      famCV.set(k, m?sd/m:9);
    } }
  const famFlow=new Map();
  for(const [k,a] of famNums){ let up=0; for(let x=1;x<a.length;x++) if(a[x]-a[x-1]===1) up++; famFlow.set(k, a.length>1?up/(a.length-1):0); }
  let famStrong=false;
  const famOK=k=>{
    const c=fam.get(k)||0;
    if(k.startsWith('SEP:')){
      // 구분선은 장면 전환에도 쓰임 — 번호 제목 가족이 없고, 개수가 화수와 거의 같을 때만 화 경계로
      return !famStrong&&c>=0.85*n&&c<=1.15*n&&(famCV.get(k)??9)<=0.6;
    }
    if(!(c>=Math.max(3,0.4*n)&&c<=2.2*n)) return false;
    return (famFlow.get(k)||0)>=0.5;
  };
  // 번호가 흐르는 제목 가족이 화수만큼 있으면 경계는 그 가족이 정함 — 빈 줄·구분선 신호는 약하게
  for(const [k,c] of fam){ if(!k.startsWith('SEP:')&&c>=0.8*n&&c<=1.2*n&&(famFlow.get(k)||0)>=0.6){ famStrong=true; break; } }
  // 후보 줄과 점수
  const cands=[];
  const compact=runs.length<n*0.5;   // 빈 줄이 거의 없는 압축 TXT — 문장 끝 다음 줄을 모두 후보로
  // 정규식 감지 제목 줄의 무게 — 화수와 비슷하게 잡혔으면 그대로 믿고, 넘치면(본문 숫자 줄·머리줄까지) 낮춤
  // 빈 줄 길이 r의 점수 — 이 파일에서 r줄 이상 빈 곳이 화 경계 수에 비해 얼마나 드문가
  //   (경계 수의 1.2배 이하 130 · 2.5배 이하 90 · 5배 이하 40 · 그 밖 10) — 번호 제목 가족이 있으면 30%만
  const runGe=new Map();
  { const cnt=new Map(); for(const r of runs) cnt.set(r,(cnt.get(r)||0)+1);
    const ks=[...cnt.keys()].sort((a,b)=>b-a); let acc=0; for(const k of ks){ acc+=cnt.get(k); runGe.set(k,acc); } }
  const runScore=r=>{
    if(r<=0) return 0;
    const f=(runGe.get(r)||runs.length)/Math.max(1,n-1);
    return f<=1.2?130:f<=2.5?90:f<=5?40:10;
  };
  const runW=famStrong?0.3:1;
  // 화마다 되풀이되는 같은 줄(작품명 머리줄·사이트 문구) — 개수가 화수와 거의 같으면,
  //   파일 맨 앞에 처음 나오면 화 시작(머리줄), 맨 끝에 마지막이 나오면 화 끝(꼬리줄 — 다음 줄이 경계)
  const lineCnt=new Map();
  for(let i=0;i<L;i++){ const t=T[i]; if(t&&t.length>=2&&t.length<=60&&!_IV_SEP_RX.test(t)&&!_IV_SENT_END_RX.test(t)) lineCnt.set(t,(lineCnt.get(t)||0)+1); }
  const repHead=new Set(), repTail=new Set();
  for(const [t,c] of lineCnt){
    if(c<0.85*n||c>1.15*n||c<3) continue;
    let first=-1, last=-1;
    const pos=[];
    for(let i=0;i<L;i++) if(T[i]===t){ if(first<0) first=i; last=i; pos.push(cum[i]); }
    // 화마다 한 번씩이면 간격이 고름 — 본문에 우연히 자주 나오는 줄은 간격이 들쭉날쭉(변동계수 0.6 넘음)
    const gaps=[]; for(let x=1;x<pos.length;x++) gaps.push(pos[x]-pos[x-1]);
    const gm=gaps.reduce((a,b)=>a+b,0)/Math.max(1,gaps.length);
    const gsd=Math.sqrt(gaps.reduce((a,b)=>a+(b-gm)*(b-gm),0)/Math.max(1,gaps.length));
    if(!gm||gsd/gm>0.6||Math.min(...gaps)<0.15*gm) continue;
    if(cum[first]<=0.3*(total/n)) repHead.add(t);
    else if(total-cum[last+1]<=0.3*(total/n)) repTail.add(t);
  }
  const hsN=headSet?headSet.size:0;
  //   화수의 85~115%면 그대로(300), 훨씬 적거나(본문 속 몇 줄만 걸림) 넘치면 약하게
  const headW=!hsN?0:(hsN>=0.85*n&&hsN<=1.15*n?300:(hsN<=1.5*n?100:0));
  // 첫 화(0줄 쪽) 번호 — 첫 경계의 번호 흐름 판단용
  //   파일 맨 앞 머리말(작품명 줄 등) 뒤에 바로 첫 번호 제목이 오면 그 줄은 경계가 아니라 1화의 시작 (0줄부터 1화)
  let firstNum=null, firstSkip=-1;
  for(let i=0;i<L;i++){
    if(cum[i]>0.3*(total/n)) break;
    const sh=shapeAt[i];
    if(sh&&!sh.sep&&famOK(sh.key)){ firstNum=sh.num; firstSkip=i; break; }
  }
  for(let i=1;i<L;i++){
    if(blank[i]||i===firstSkip) continue;
    let sc=0, num=null, hit=false;
    if(headW&&headSet.has(i)){ sc+=headW; hit=true; }
    else if((kwSet&&kwSet.has(i))||(T[i].length<=30&&_IV_KW_RX.test(T[i]))){ sc+=250; hit=true; }
    const sh=shapeAt[i];
    if(sh&&famOK(sh.key)){
      if(sh.sep){ /* 구분선 자체는 경계가 아님 — 다음 줄에서 가산 */ }
      else { sc+=140; num=sh.num; hit=true; }
    }
    // 바로 앞(빈 줄 건너)이 반복 구분선
    let j=i-1; while(j>0&&blank[j]) j--;
    const psh=j>=0?shapeAt[j]:null;
    if(psh&&psh.sep&&famOK(psh.key)){ sc+=150; hit=true; }
    const rb=runBefore[i];
    if(rb>0){
      hit=true;
      sc+=Math.round(runScore(rb)*runW);
    }
    if(repHead.has(T[i])){ sc+=220; hit=true; }
    if(j>=0&&repTail.has(T[j])){ sc+=220; hit=true; }
    if(j>=0&&T[j]&&_IV_SENT_END_RX.test(T[j])){ sc+=20; if(compact) hit=true; }
    if(T[i].length<=30&&!_IV_SENT_END_RX.test(T[i])) sc+=10;
    if(listy[i]) sc-=80;
    if(headW&&headSet.has(i)&&num==null){ const o=_ivShapeKey(T[i]); if(o) num=o.num; }
    if(hit) cands.push({i, s:sc, c:cum[i], num});
  }
  // 후보가 너무 많으면(평범한 문단 빈 줄) 덜어 냄 — 계산량이 후보 수에 비례하므로 화수×8개 안팎으로
  //   제목급 후보(200점 이상)는 모두 두고, 나머지는 글자 위치를 화수×8 칸으로 나눠 칸마다 가장 센 하나만
  let out=cands;
  if(cands.length>8*n){
    const B=8*n, w=total/B, keep=new Array(B).fill(null), strong=[];
    for(const c of cands){
      if(c.s>=200){ strong.push(c); continue; }
      const b=Math.min(B-1, Math.floor(c.c/w));
      if(!keep[b]||c.s>keep[b].s) keep[b]=c;
    }
    out=[...strong, ...keep.filter(Boolean)].sort((a,b)=>a.i-b.i);
  }
  return {cum, total, cands:out, firstNum};
}

function _intervalStartsDP(lines, n, headSet, kwSet){
  const L=lines.length;
  if(n<=1||L<2) return null;
  // 정규식 감지가 화수보다 훨씬 많이 잡았으면(본문 속 'N화' 언급·숫자 줄 등) 믿지 않음
  if(headSet&&headSet.size>1.5*n) headSet=null;   // (무게는 _intervalFeatures에서 한 번 더 조절)
  const F=_intervalFeatures(lines, n, headSet, kwSet);
  const C=F.cands;
  if(C.length<n-1) return null;
  const mu=F.total/n;
  const loW=0.003*mu, hiW=4.5*mu, ALPHA=55;
  // 화 길이 비용 — 평균보다 긴 화는 무겁게, 짧은 화(공지·작가의 말·짧은 외전)는 가볍게(상한 150)
  //   안쪽 반복에서 Math.log를 피하려고 길이/평균 비율을 1/256 단위 표로 (비율 0~4.5)
  const _lenRaw=l=>{ const r=Math.log(Math.max(l,1)/mu); return r>0?ALPHA*r*r:Math.min(150, 20*r*r); };
  const LT=new Float64Array(4.5*256+2);
  for(let q=0;q<LT.length;q++) LT[q]=_lenRaw(Math.max(1, q/256*mu));
  const lenCost=l=>{ const q=Math.round(l/mu*256); return q<LT.length?LT[q]:_lenRaw(l); };
  const numBonus=(a,b)=>{
    if(a==null||b==null) return 0;
    const d=b-a;
    return d===1?160:d===0?40:d===2?60:-60;
  };
  // 앞쪽 후보 범위 (글자 거리 [loW, hiW]) — 포인터 두 개로
  const M=C.length;
  const lo=new Int32Array(M), hi=new Int32Array(M);
  for(let x=0,a=0,b=0;x<M;x++){
    while(a<x&&C[x].c-C[a].c>hiW) a++;
    while(b<x&&C[x].c-C[b].c>=loW) b++;
    lo[x]=a; hi[x]=b;   // 앞 후보 범위: [a, b)
  }
  const best=new Float64Array(M), cnt=new Int32Array(M), from=new Int32Array(M);
  const lastNum=new Array(M);   // 이 경로에서 마지막으로 번호가 있던 경계의 번호 — 번호 없는 경계(공지·권)를 건너 흐름을 이어 봄
  function solve(lam){
    for(let x=0;x<M;x++){
      // 처음(0줄)에서 바로 오는 경우
      let bv=-Infinity, bc=0, bf=-1, bn=F.firstNum;
      const l0=C[x].c;
      if(l0>=loW&&l0<=hiW){ bv=-lenCost(l0)+numBonus(F.firstNum, C[x].num); bc=1; bf=-1; }
      for(let y=lo[x];y<hi[x];y++){
        if(best[y]===-Infinity) continue;
        const v=best[y]-lenCost(C[x].c-C[y].c)+numBonus(lastNum[y],C[x].num);
        if(v>bv||(v===bv&&cnt[y]+1<bc)){ bv=v; bc=cnt[y]+1; bf=y; bn=lastNum[y]; }
      }
      best[x]=bv===-Infinity?-Infinity:bv+C[x].s-lam;
      cnt[x]=bc; from[x]=bf;
      lastNum[x]=C[x].num!=null?C[x].num:bn;
    }
    // 끝(전체 글자)으로
    let ev=-Infinity, ec=0, ef=-1;
    const lt=F.total;
    if(lt<=hiW){ ev=-lenCost(lt); ec=1; ef=-1; }
    for(let y=0;y<M;y++){
      if(best[y]===-Infinity) continue;
      const l=lt-C[y].c; if(l<loW||l>hiW) continue;
      const v=best[y]-lenCost(l);
      if(v>ev||(v===ev&&cnt[y]+1<ec)){ ev=v; ec=cnt[y]+1; ef=y; }
    }
    if(ev===-Infinity) return null;
    const path=[]; for(let y=ef;y>=0;y=from[y]) path.push(y);
    path.reverse();
    return {segments:ec, path};
  }
  // λ 이분 탐색 — 화 개수(segments)가 n에 가장 가까운 해
  let a=-400, b=4000, pick=null;
  for(let it=0;it<18;it++){
    const lam=(a+b)/2;
    const r=solve(lam);
    if(!r){ b=lam; continue; }
    if(!pick||Math.abs(r.segments-n)<Math.abs(pick.segments-n)) pick=r;
    if(r.segments===n) break;
    if(r.segments>n) a=lam; else b=lam;
  }
  if(!pick) return null;
  // 화 개수 맞추기 — 점수 변화가 가장 작은 경계를 빼거나, 가장 이득인 후보를 넣음 (번호 흐름·화 길이 모두 반영)
  let sel=pick.path.slice();   // 후보 인덱스 (오름차순)
  const segVal=(a,b)=>{   // a 뒤 b까지 한 화: 길이 비용 + 번호 흐름 (a=-1: 처음, b=M: 끝)
    const ca=a<0?0:C[a].c, cb=b>=M?F.total:C[b].c;
    return -lenCost(cb-ca)+(b<M?numBonus(a<0?F.firstNum:C[a].num, C[b].num):0);
  };
  const gainAt=(arr,k)=>{   // arr[k]를 넣었을 때 늘어나는 점수
    const a=k>0?arr[k-1]:-1, b=k+1<arr.length?arr[k+1]:M;
    return C[arr[k]].s+segVal(a,arr[k])+segVal(arr[k],b)-segVal(a,b);
  };
  let guard=0;
  while(sel.length+1>n&&guard++<n){
    let wk=0, wv=Infinity;
    for(let k=0;k<sel.length;k++){ const g=gainAt(sel,k); if(g<wv){ wv=g; wk=k; } }
    sel.splice(wk,1);
  }
  guard=0;
  while(sel.length+1<n&&guard++<n){
    const inSel=new Set(sel);
    let bx=-1, bk=0, bg=-Infinity;
    let k=0;
    for(let x=0;x<M;x++){
      if(inSel.has(x)) { k++; continue; }
      const trial=[...sel.slice(Math.max(0,k-1),k), x, ...sel.slice(k,k+1)];
      const g=gainAt(trial, Math.min(1,k));
      if(g>bg){ bg=g; bx=x; bk=k; }
    }
    if(bx<0) break;
    sel.splice(bk,0,bx);
  }
  let starts=[0, ...sel.map(y=>C[y].i)];
  // 그래도 모자라면(후보 부족) 가장 긴 화를 글자 가운데에서 나눔
  while(starts.length<n){
    const segLen=k=>(k+1<starts.length?F.cum[starts[k+1]]:F.total)-F.cum[starts[k]];
    let lk=0; for(let k=1;k<starts.length;k++) if(segLen(k)>segLen(lk)) lk=k;
    const s0=starts[lk], s1=lk+1<starts.length?starts[lk+1]:L;
    const midC=F.cum[s0]+segLen(lk)/2;
    let m=s0+1; while(m<s1-1&&F.cum[m]<midC) m++;
    if(m<=s0||m>=s1) break;
    starts.splice(lk+1,0,m);
  }
  if(starts.length!==n) return null;
  for(let k=1;k<n;k++) if(starts[k]<=starts[k-1]) return null;
  return starts;
}

function computeIntervalSplit(lines, totalChapters, opts={}){
  const totalLines=(lines||[]).length;
  if(!totalLines) return [];
  const n=Math.max(1, Math.min(parseInt(totalChapters,10)||1, totalLines));
  const titleMode=opts.titleMode||'nearby';
  const tpl=opts.titleTemplate||'{N}화';
  const headingAware=opts.headingAware!==false;
  const interval=Math.max(1, Math.floor(totalLines/n));

  // 제목 줄 (0-based, 오름차순) — 파일 경계 가짜 제목은 제외
  let heads=null, kwSet=null;
  if(headingAware&&n>1){
    try{
      const det=opts.detection||detectToc(lines,{});
      heads=(det?.items||[]).filter(it=>it.kind!=='file').map(it=>it.line-1)
        .filter(i=>i>0&&i<totalLines).sort((a,b)=>a-b);
      if(!heads.length) heads=null;
      // ★ Phase 40: 키워드 제목(프롤로그·외전·작가의 말·공지·N권)은 본편 감지가 넘쳐도 믿을 만함
      kwSet=new Set((det?.items||[]).filter(it=>it.kind&&it.kind!=='ch'&&it.kind!=='file').map(it=>it.line-1).filter(i=>i>0&&i<totalLines));
    }catch(e){ heads=null; }
  }
  const headSet=heads?new Set(heads):null;
  const maxRange=headSet?Math.max(30, Math.min(400, Math.floor(interval*0.45))):30;
  const anchors=(heads&&heads.length>=Math.max(2, Math.floor((n-1)*0.8)))?heads:null;

  // STEP 1: 경계 확정
  //   ★ Phase 40: 제목 줄 수가 화수와 정확히 맞지 않으면 v2 엔진(글자 수 기준 · 전체 최적화 · 파일 안 제목 찾기)
  //   opts.engine==='legacy'면 이전 방식 (비교 측정용) · v2가 실패하면 이전 방식으로
  let starts=new Array(n);
  starts[0]=0;
  const exactHeads=anchors&&anchors.length===n-1;
  const v2=(!exactHeads&&opts.engine!=='legacy')?(()=>{ try{ return _intervalStartsDP(lines, n, headSet, kwSet); }catch(e){ return null; } })():null;
  if(v2) starts=v2;
  // 제목 줄 수가 나눌 화수와 정확히 맞으면(첫 화 제외 n-1개) 균등 지점과 무관하게 제목 줄 전부를 경계로 사용
  //   (화 길이 편차가 커도 '1화=1챕터' 보장 — 최근접 배정은 긴 화 옆에서 이웃 제목을 건너뛸 수 있음)
  const exactAnchors=exactHeads;
  if(exactAnchors) for(let ch=1;ch<n;ch++) starts[ch]=anchors[ch-1];
  let ap=0;
  for(let ch=(exactAnchors||v2)?n:1;ch<n;ch++){
    const mathIdx=Math.floor(ch*totalLines/n);
    if(anchors){
      let best=-1, bestD=Infinity;
      for(let k=ap;k<anchors.length;k++){
        if(anchors.length-k<n-ch) break;          // 남은 화수만큼 앵커가 남도록
        const a=anchors[k];
        if(a<=starts[ch-1]) continue;
        const d=Math.abs(a-mathIdx);
        if(d<bestD){ bestD=d; best=k; }
        else if(a>mathIdx) break;
      }
      if(best>=0&&bestD<=interval){ starts[ch]=anchors[best]; ap=best+1; continue; }
    }
    // 이 챕터 전용 탐색 경계 — 이웃 화 침범 차단 (#7)
    const prevMath=Math.floor((ch-1)*totalLines/n);
    const nextMath=ch+1<n?Math.floor((ch+1)*totalLines/n):totalLines;
    const safeLower=Math.max(1, Math.ceil((prevMath+mathIdx)/2));
    const safeUpper=Math.min(totalLines, Math.floor((mathIdx+nextMath)/2)+1);
    const snapped=_snapToBoundary(lines, mathIdx, safeLower, safeUpper, maxRange, headSet);
    starts[ch]=(snapped>=safeLower&&snapped<safeUpper)?snapped:Math.max(safeLower, Math.min(mathIdx, safeUpper-1));
    if(starts[ch]<=starts[ch-1]) starts[ch]=starts[ch-1]+1;   // 단조 증가 보정
  }

  // STEP 2: 항목 구성 — 제목만 정하고 본문은 줄 범위 그대로 (#1 Zero-Loss)
  const found=[];
  for(let ch=0;ch<n;ch++){
    const startIdx=starts[ch];
    if(startIdx>=totalLines) break;
    if(found.length&&startIdx<=found[found.length-1].line-1) continue;
    const no=found.length+1;
    // ★ Phase 28: 두 제목 후보를 모두 보관 — 목차 화면에서 '줄 그대로 ↔ N화'를 다시 계산 없이 바꿀 수 있게
    //   lineTitle: 경계 주변 제목 줄(없으면 '[간격 분할] N화') / splitText: 이 화가 실제로 시작하는 줄의 내용
    let lineTitle='[간격 분할] '+no+'화';
    try{
      const hint=_findNearbyTitle(lines, startIdx, 10, headSet);
      if(hint&&hint.trim().length>=2) lineTitle=hint.trim();
    }catch(e){}
    const title=titleMode==='number'?_applyTitleTemplate(tpl, no):lineTitle;
    found.push({line:startIdx+1, title, lineTitle, splitText:_splitLineText(lines, startIdx),
      enabled:true, autoSplit:true, _autoGenerated:true, originalTitle:undefined, kind:'ch'});
  }

  // Fail-safe (#8): 비어 있으면 수학적 균등 분할
  if(!found.length){
    const step=Math.max(1, Math.floor(totalLines/n));
    for(let ch=0;ch<n;ch++){
      const si=ch*step;
      if(si>=totalLines) break;
      const lineTitle='[간격 분할] '+(ch+1)+'화';
      found.push({line:si+1, title:titleMode==='number'?_applyTitleTemplate(tpl, ch+1):lineTitle,
        lineTitle, splitText:_splitLineText(lines, si),
        enabled:true, autoSplit:true, _autoGenerated:true, originalTitle:undefined, kind:'ch'});
    }
  }
  return found;
}

// 간격 분할 항목 → buildEpub 입력 [제목, 본문, meta] (TocModel 조립기 그대로 사용)
function intervalItemsToChapters(lines, items){
  return assembleTocChapters(lines, items||[], null);
}

// ── 간격 분할 화수 추정 ──
// ① 파일명 화수 범위 → ② TocEngine 감지 수(자동 감지이고 화당 1,500줄 이하일 때만) → ③ 빈 줄 군집 → ④ 300줄당 1화
function estimateIntervalTotal(lines, fileName='', det=null){
  const clamp=v=>Math.max(1, Math.min(9999, Math.round(v)||1));
  const r=parseChapterRange(fileName||'');
  if(r&&r.total>0) return clamp(r.total);
  try{
    const d=det||detectToc(lines||[],{});
    const main=d?.stats?.main||0;
    if(d?.stats?.mode==='auto'&&main>=3&&(lines||[]).length/main<=1500) return clamp(main);
  }catch(e){}
  try{
    const cr=_estimateTotalByBlankClusters(lines||[]);
    if(cr&&cr.estimated>=1) return clamp(cr.estimated);
  }catch(e){}
  return clamp(((lines||[]).length)/300);
}

// ── L7: 제목 일괄 변경 툴바 ──
// ════════════════════════════════════════════════════════════
// ★ Phase 28: 간격 분할 목차 패널 — 분할 지점(몇 번째 줄·그 줄 내용)을 보여 주고
//   목차 제목을 '본문 줄 그대로'(경계 주변 제목 줄) ↔ 'N화 형식'(템플릿) 중에서 고름
//   이전: 줄 텍스트가 제목으로 그대로 들어가고, 템플릿 바는 목차를 다시 그리면(체크·병합 등) 사라졌음
//   · 선택은 저장돼 다음 간격 분할에도 그대로 적용 (novelepub_autosplit_titlemode / _tpl)
//   · renderTocItems가 간격 분할 중이면 매번 이 패널을 다시 붙임
// ════════════════════════════════════════════════════════════
const _SPLIT_TITLE_MODE_KEY='novelepub_autosplit_titlemode';
const _SPLIT_TITLE_TPL_KEY ='novelepub_autosplit_tpl';
function _getSplitTitlePrefs(){
  let mode='line', tpl='{N}화';
  try{
    if(localStorage.getItem(_SPLIT_TITLE_MODE_KEY)==='number') mode='number';
    tpl=(localStorage.getItem(_SPLIT_TITLE_TPL_KEY)||'').trim()||'{N}화';
  }catch(e){}
  return {mode, tpl};
}
function _saveSplitTitlePrefs(mode, tpl){
  try{
    localStorage.setItem(_SPLIT_TITLE_MODE_KEY, mode==='number'?'number':'line');
    if(tpl!=null) localStorage.setItem(_SPLIT_TITLE_TPL_KEY, String(tpl).trim()||'{N}화');
  }catch(e){}
}

// 간격 분할 항목 제목 일괄 변경 — mode: 'line' | 'number'
function _applyIntervalTitleMode(mode, tpl){
  const targets=[];
  (S.tocItems||[]).forEach((t,i)=>{ if(t&&(t.autoSplit||t._autoGenerated)) targets.push([t,i]); });
  if(!targets.length) return 0;
  _saveTocSnapshot();
  targets.forEach(([t,i])=>{
    t.title=mode==='number'?_applyTitleTemplate(tpl, i+1):(t.lineTitle||t.title);
    t.originalTitle=t.title;
  });
  _saveSplitTitlePrefs(mode, tpl);
  // ★ 제목 변경도 챕터 캐시 무효화 (이전 템플릿 적용은 캐시를 그대로 둬 EPUB에 옛 제목이 들어갈 수 있었음)
  _tocTouch();
  renderTocItems();
  typeof updateTocStat==='function'&&updateTocStat();
  typeof updateTocEditBanner==='function'&&updateTocEditBanner();
  return targets.length;
}

function _buildIntervalTitleBar(){
  const items=S.tocItems||[];
  const splitIdx=[];
  items.forEach((t,i)=>{ if(t&&(t.autoSplit||t._autoGenerated)) splitIdx.push(i); });
  if(!splitIdx.length) return null;
  const pref=_getSplitTitlePrefs();
  // 현재 제목이 템플릿 결과와 같으면 'N화' 모드로 표시 (직접 고친 뒤 다시 그려도 실제 상태를 따름)
  const firstIdx=splitIdx[0], first=items[firstIdx];
  const mode=(first&&first.lineTitle!=null&&first.title===first.lineTitle)?'line'
    :(first&&first.title===_applyTitleTemplate(pref.tpl, firstIdx+1))?'number':pref.mode;

  const bar=document.createElement('div');
  bar.id='title-template-bar';
  bar.className='split-title-bar';

  // ── 머리: 개수 + 안내
  const hd=document.createElement('div');
  hd.className='split-title-hd';
  const hb=document.createElement('b');
  hb.textContent='간격 분할 목차 · '+splitIdx.length+'화';
  const hs=document.createElement('span');
  hs.className='txt-meta-sm';
  hs.textContent='「N줄」= 그 화가 시작하는 줄 · 「…」= 그 줄의 내용 (그 줄부터 다음 화 앞까지가 본문)';
  hd.append(hb, hs);

  // ── 목차 제목 방식 선택 (세그먼트)
  const modeRow=document.createElement('div');
  modeRow.className='split-title-row';
  const ml=document.createElement('span');
  ml.className='split-title-lbl'; ml.textContent='목차 제목';
  const seg=document.createElement('div');
  seg.className='reader-device-seg';
  seg.setAttribute('role','radiogroup');
  seg.setAttribute('aria-label','간격 분할 목차 제목 방식');
  const mkSeg=(val,label,tip)=>{
    const b=document.createElement('button');
    b.type='button';
    b.className='reader-device-btn'+(mode===val?' on':'');
    b.dataset.mode=val;
    b.setAttribute('role','radio');
    b.setAttribute('aria-checked', mode===val?'true':'false');
    b.textContent=label; b.title=tip;
    return b;
  };
  const segLine=mkSeg('line','본문 줄 그대로','분할 지점 주변의 제목 줄(없으면 [간격 분할] N화)을 목차 제목으로 사용');
  const segNum =mkSeg('number','N화로 바꾸기','모든 분할 목차를 아래 형식(예: 1화, 2화…)으로 바꿈');
  seg.append(segLine, segNum);
  modeRow.append(ml, seg);

  // ── N화 형식 (N화 모드에서만)
  const tplRow=document.createElement('div');
  tplRow.className='split-title-row';
  const tl=document.createElement('span');
  tl.className='split-title-lbl'; tl.textContent='형식';
  const tplInp=document.createElement('input');
  tplInp.className='inp u-fs-xs split-title-tpl';
  tplInp.id='title-tpl-custom';
  tplInp.placeholder='{N}=화 번호 (예: 제{N}화)';
  tplInp.setAttribute('aria-label','N화 제목 형식');
  tplInp.value=pref.tpl;
  tplRow.append(tl);
  ['{N}화','제{N}화','Chapter {N}'].forEach(t=>{
    const b=document.createElement('button');
    b.type='button';
    b.className='btn btn-ghost btn-sm u-fs-xs';
    b.dataset.tpl=t; b.textContent=t;
    b.addEventListener('click',()=>{ tplInp.value=t; apply('number'); });
    tplRow.appendChild(b);
  });
  const applyBtn=document.createElement('button');
  applyBtn.type='button';
  applyBtn.className='btn btn-accent btn-sm u-fs-xs';
  applyBtn.id='title-tpl-apply';
  applyBtn.textContent='적용';
  tplRow.append(tplInp, applyBtn);
  setShown(tplRow, mode==='number');

  // ── 분할 지점 미리보기 (앞 3화 + 뒤 2화) — 누르면 목차의 그 위치로 이동
  const list=document.createElement('div');
  list.className='split-title-list';
  const sample=splitIdx.length<=6?splitIdx:[...splitIdx.slice(0,3), null, ...splitIdx.slice(-2)];
  sample.forEach(i=>{
    if(i==null){
      const gap=document.createElement('div');
      gap.className='split-title-gap';
      gap.textContent='··· '+(splitIdx.length-5)+'화 더 ···';
      list.appendChild(gap); return;
    }
    const t=items[i];
    const row=document.createElement('button');
    row.type='button';
    row.className='split-title-item';
    row.title='목차에서 이 화로 이동';
    const nm=document.createElement('b');
    nm.className='split-title-name u-trunc';
    nm.textContent=t.title;
    const ln=document.createElement('span');
    ln.className='toc-num';
    ln.textContent=t.line+'줄';
    const src=document.createElement('span');
    src.className='split-title-src u-trunc';
    src.textContent=t.splitText?'「'+t.splitText+'」':'(빈 줄)';
    row.append(nm, ln, src);
    row.addEventListener('click',()=>{ typeof tocScrollToIndex==='function'&&tocScrollToIndex(i); });
    list.appendChild(row);
  });

  function apply(m){
    const tpl=(tplInp.value||'').trim()||'{N}화';
    if(m==='number'&&!tpl){ Toast.warn('형식을 입력하세요. 예: 제{N}화'); return; }
    const n=_applyIntervalTitleMode(m, tpl);
    if(n) Toast.success(m==='number'
      ? '분할 목차 '+n+'개를 「'+_applyTitleTemplate(tpl,1)+'」 형식으로 바꿨어요.'
      : '분할 목차 '+n+'개를 본문 줄 제목으로 되돌렸어요.', 2200);
  }
  segLine.addEventListener('click',()=>{ if(mode!=='line') apply('line'); });
  segNum .addEventListener('click',()=>{ if(mode!=='number') apply('number'); else tplInp.focus(); });
  applyBtn.addEventListener('click',()=>apply('number'));
  tplInp.addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); apply('number'); } });

  bar.append(hd, modeRow, tplRow, list);
  return bar;
}

// (이전 이름 유지) 간격 분할 패널을 목차 맨 위에 붙임
function _renderTitleTemplateBar(){
  document.getElementById('title-template-bar')?.remove();
  const bar=_buildIntervalTitleBar();
  if(bar) document.getElementById('tb0')?.insertAdjacentElement('afterbegin', bar);
}

// ════════════════════════════════════════════════════════════
// ★ _snapToBoundary v2 — 가중치 점수제 기반 문맥 경계 보정
//
// 10가지 보정 방안 전체 구현:
//   #1  Zero-Loss: title 추출이 body에서 줄을 삭제하지 않음 (autoSplitByInterval에서 보장)
//   #2  가중치 기반 경계 점수제 — 각 줄에 점수 부여 후 최고점 선택
//   #3  대사 가로채기 방지 가드 — 열린 따옴표 줄 분할 제외
//   #4  공백 줄 우선권 스캔 (+100점)
//   #5  문장 부호 완결성 검사 (+50점)
//   #6  탐색 윈도우 Max 30줄 제한
//   #7  인덱스 역전·영역 침범 차단
//   #8  기본값 폴백 안전장치 (예외 시 수학값 반환)
//   #9  유령 공백(\r, 제로너비 등) 정규식 스크리닝
//   #10 웹소설 연속 2줄+ 공백 최우선권 (+120점)
//   #11 보정 상태 console.warn 로깅
//
// 파라미터:
//   lines      : 전체 줄 배열
//   mathIdx    : 수학적 균등 분할 지점 (0-based)
//   lowerBound : 탐색 하한 (이 챕터 전용 범위)
//   upperBound : 탐색 상한 (이웃 화 침범 불가)
//   maxRange   : 위아래 최대 탐색 줄 수 (기본 30)
// 반환: 보정된 경계 인덱스 [lowerBound, upperBound) 범위 내 보장
// ════════════════════════════════════════════════════════════
function _snapToBoundary(lines, mathIdx, lowerBound, upperBound, maxRange=30, headSet=null){
  try{
    // #7: 입력 유효성 클램핑
    const safeIdx   = Math.max(lowerBound, Math.min(mathIdx,   upperBound-1));
    const scanStart = Math.max(lowerBound, safeIdx - maxRange); // #6
    const scanEnd   = Math.min(upperBound, safeIdx + maxRange); // #6

    if(scanStart >= scanEnd){
      // 탐색 범위 없으면 즉시 폴백 (#8)
      return safeIdx;
    }

    // #2·#4·#5·#9·#10: 가중치 점수 계산
    let bestScore = -Infinity;
    let bestIdx   = safeIdx; // #8 기본값 = 수학적 위치

    // #3: 대사 감지용 따옴표 집합
    const OPEN_QUOTES  = ['"', '\u201C', '\u2018', "'"];
    const CLOSE_QUOTES = ['"', '\u201D', '\u2019', "'"];

    for(let i = scanStart; i < scanEnd; i++){
      // #9: 유령 공백 정규화
      const rawLine  = (lines[i]   || '').replace(/[\r\u200B\uFEFF\u00A0]/g, '').trim();
      const prevLine = (i > 0 ? lines[i-1] : '') /* B-FIX-02: i=0 경계 가드 */.replace(/[\r\u200B\uFEFF\u00A0]/g, '').trim();

      let score = 0;

      // #10: 웹소설 연속 2줄+ 공백 — 최우선권 (+120)
      if(!rawLine && !prevLine){
        score += 120;
      }
      // #4: 단일 공백 줄 — 높은 우선권 (+100)
      else if(!rawLine){
        score += 100;
      }
      // #5: 이전 줄이 문장 부호 완결 (+50)
      if(prevLine && /[.?!…。！？]$/.test(prevLine)){
        score += 50;
      }
      // #5: 이전 줄이 말줄임표 변형 (+30)
      if(prevLine && /\.{2,}$/.test(prevLine)){
        score += 30;
      }

      // ★ v3 이식: 제목 줄(TocEngine 판정) 자체가 경계 후보면 최우선 (+250) — 화 길이가 들쭉날쭉해도 제목에서 분할
      if(headSet && headSet.has(i)){
        score += 250;
      }

      // 수학적 위치 거리 페널티 (균등도 유지)
      score -= Math.abs(i - safeIdx) * 2;

      // #3: 대사 흐름 가로채기 방지
      // 현재 줄이 열린 따옴표로 시작하고 닫히지 않으면 분할 제외
      const startsOpen = OPEN_QUOTES.some(q => rawLine.startsWith(q))
                       && !CLOSE_QUOTES.some(q => rawLine.endsWith(q));
      if(startsOpen) score -= 999;

      if(score > bestScore){
        bestScore = score;
        bestIdx   = i;
      }
    }

    // #7: 최종 범위 안전 클램핑
    const finalIdx = Math.max(lowerBound, Math.min(bestIdx, upperBound - 1));

    // #11: 보정 상태 로깅 (제목 줄 정렬은 정상 동작이라 생략 — 화마다 경고가 쌓이지 않게)
    const delta = finalIdx - mathIdx;
    if(delta !== 0 && !(headSet && headSet.has(finalIdx))){
      console.warn(
        `[autoSplit] 경계 보정: ${mathIdx+1}줄 → ${finalIdx+1}줄 `+
        `(${delta > 0 ? '+' : ''}${delta}줄, 점수=${bestScore})`
      );
    }

    return finalIdx;

  }catch(err){
    // #8: 예외 발생 시 수학값 클램핑 폴백
    console.warn('[autoSplit] _snapToBoundary 예외, 폴백:', err);
    return Math.max(lowerBound, Math.min(mathIdx, upperBound - 1));
  }
}

// ════════════════════════════════════════════════════════════
// ⚡ autoSplitByInterval — 메인 진입점
// hybridMode=true: 기존 패턴 감지 결과를 anchor로 보완
// ════════════════════════════════════════════════════════════
async function autoSplitByInterval(hybridMode=false){
  if(!S.txtFiles.length){Toast.warn('TXT 파일을 먼저 선택해주세요.');return;}

  // 하이브리드: 기존 tocItems 스냅샷 (순수 분할 실행 전에 미리 저장)
  const existingItems=hybridMode&&S.tocItems.length>0 ? [...S.tocItems] : [];

  // 비하이브리드 + 기존 목차 있을 때만 확인 요청
  if(!hybridMode&&S.tocItems.length>0){
    const ok=await Toast.confirm(
      '이미 '+S.tocItems.length+'개 챕터가 감지되어 있어요.<br>'+
      '계속하면 현재 목차가 덮어씌워져요. 계속할까요?'
    );
    if(!ok) return;
  }

  // ─── 텍스트 로드 ───
  const sorted=[...S.txtFiles];
  let raw='';
  try{ raw=(await Promise.all(sorted.map(fileToText))).join('\n\n'); }
  catch(e){ Toast.error('파일 읽기 실패: '+e.message); return; }
  if(!raw.trim()){Toast.warn('파일 내용이 비어있어요.');return;}

  const lines=raw.split('\n');
  const totalLines=lines.length;

  // ─── L2: 화수 자동 추정 (보조, 실패해도 폴백) ───
  // ★ v3 이식: 파일명 화수 → TocEngine 감지 수 → 빈 줄 군집 → 300줄당 1화 (estimateIntervalTotal)
  //   감지 결과는 경계 맞춤(computeIntervalSplit)에도 재사용 — 감지 1회
  let det=null;
  try{ det=detectToc(lines,{}); }catch(e){ det=null; }
  const clampedEstimate=estimateIntervalTotal(lines, sorted.length===1?sorted[0].name:'', det);

  // ─── L9: 마지막 설정값 ───
  let lastTotal=0;
  try{ lastTotal=parseInt(localStorage.getItem('novelepub_autosplit_total')||'0')||0; }catch(e){}
  const suggestVal=lastTotal>0?lastTotal:clampedEstimate;

  const promptMsg=
    '총 화수를 입력하세요.<br>'+
    `파일 총 줄 수: <b>${totalLines.toLocaleString()}줄</b>  ·  자동 추정: 약 <b>${clampedEstimate}화</b><br>`+
    (lastTotal>0?`<span class="u-fs-xs u-blue">마지막 설정: ${lastTotal}화</span><br>`:'')+
    `<span class="u-fs-xs u-text2">목차 제목: ${_getSplitTitlePrefs().mode==='number'?'N화 형식 ('+escHtml(_applyTitleTemplate(_getSplitTitlePrefs().tpl,1))+'…)':'본문 줄 그대로'} — 분할 후 목차 위에서 바꿀 수 있어요</span>`;

  // ★ Phase 28: 추천 화수를 입력값으로 채움 (이전: placeholder 자리로 넘어가 빈 값 → 확인만 누르면 '1~9999 사이의 정수' 경고)
  const input=await Toast.prompt(promptMsg, '화수', String(suggestVal));
  if(input===null) return; // 취소

  // ─── 입력 검증 ───
  const n=Number((input||'').trim());
  if(!Number.isFinite(n)||!Number.isInteger(n)||n<1||n>9999){
    Toast.warn('1~9999 사이의 정수를 입력해주세요.');
    return;
  }
  const totalChapters=n;

  // ─── 설정 저장 ───
  try{ localStorage.setItem('novelepub_autosplit_total',String(totalChapters)); }catch(e){}

  // ★★★ 핵심: 순수 균등 분할 + 문맥 보정 — computeIntervalSplit (일괄 변환과 같은 엔진)
  //   첫 화 1줄 고정 · 제목 줄 앵커/가산점 · 단조 증가 · Zero-Loss(본문은 줄 범위 그대로) · 실패 시 수학적 폴백
  // ★ Phase 28: 목차 제목 방식은 마지막 선택(본문 줄 그대로 / N화) — 분할 후 목차 위 패널에서 바꿀 수 있음
  const titlePref=_getSplitTitlePrefs();
  const found=computeIntervalSplit(lines, totalChapters,
    {titleMode:titlePref.mode==='number'?'number':'nearby', titleTemplate:titlePref.tpl, detection:det});

  // ─── L8: 하이브리드 보완 (순수 분할 완료 후 적용) ───
  let finalItems=found;
  if(hybridMode&&existingItems.length>0){
    try{ finalItems=_mergeHybrid(existingItems,found,totalLines); }
    catch(e){
      console.warn('[autoSplit] 하이브리드 병합 실패, 순수 분할 사용:', e);
      finalItems=found;
    }
  }

  // ─── 상태 반영 ───
  _fullRawLines=lines;
  _autoSplitLines=totalLines<=200000?lines:null;
  _setAutoSplitActive(true);
  // ★ Phase 10: 간격 분할 원문(_fullRawLines)에는 감지 단계 dropLines가 해당되지 않음
  _tocDropLines=[];
  _recalcTocStats(finalItems, lines);
  S.tocItems=finalItems;
  _chaptersCache=null;
  _chaptersCacheKey='__autoSplit__';

  // ─── UI 업데이트 ───
  renderTocItems();
  updateTocStat&&updateTocStat();
  updateTocEditBanner&&updateTocEditBanner();

  // L6: 품질 배지
  const quality=_calcSplitQuality(finalItems);
  const avgWan=quality.avgLen>=10000?(quality.avgLen/10000).toFixed(1)+'만자':quality.avgLen.toLocaleString()+'자';
  const interval=Math.floor(totalLines/totalChapters);
  const modeLabel=hybridMode?'하이브리드':'간격 분할';
  document.getElementById('tb0')?.insertAdjacentHTML('afterbegin',  // safe-html: 모드 이름은 고정 문구, 나머지는 숫자
    `<div class="u-fs-xs u-text2 u-mb-8 u-p-0-4">
      <span class="toc-auto-badge">${modeLabel} (${interval}줄 간격, ${finalItems.length}화)</span>
      <span class="u-ml-6 u-fs-xs">균등도 ${quality.score}% · 평균 ${avgWan}/화</span>
      <br><span class="u-accent u-fs-xs">제목이 부정확할 수 있어요. 목차에서 확인 후 수정하세요.</span>
    </div>`
  );

  _renderTitleTemplateBar();
  document.getElementById('tocPanel')?.classList.add('show');
  tocTab(0);

  // 가상 스크롤 — 이전 인스턴스 destroy 후 재생성
  const tb2b=document.getElementById('tb2');
  _vsInstTb2b?.destroy(); _vsInstTb2b=null;
  if(tb2b){
    tb2b.innerHTML='';
    if(typeof createVirtualScroll==='function'){
      _vsInstTb2b=createVirtualScroll(tb2b,lines);
    } else {
      const pre2=document.createElement('pre'); pre2.className='toc-raw';
      pre2.textContent=lines.slice(0,2000).map((l,i)=>String(i+1).padStart(5,' ')+' │ '+l).join('\n');
      tb2b.appendChild(pre2);
      if(lines.length>2000){
        const b2=document.createElement('button');
        b2.className='btn btn-ghost btn-sm';
        b2.classList.add('js-parser-btn');
        b2.textContent=`▼ 나머지 ${(lines.length-2000).toLocaleString()}줄 더 보기`;
        b2.onclick=()=>{pre2.textContent=lines.map((l,i)=>String(i+1).padStart(5,' ')+' │ '+l).join('\n');b2.remove();};
        tb2b.appendChild(b2);
      }
    }
  }

  _syncSplitBtn('active');
  document.getElementById('hybrid-suggest-btn')?.remove();

  const suspCount=finalItems.filter(t=>t.suspicious).length;
  if(suspCount>0) showSuspiciousToast(suspCount);

  Toast.success(`${modeLabel} 완료 — ${finalItems.length}화 · 균등도 ${quality.score}% · 평균 ${avgWan}`, 4000);
}