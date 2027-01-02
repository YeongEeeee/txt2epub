// ════════════════════════════════════════════════
// settings.js — CSS/Extra/사용자 설정, 프리셋, 폰트, 스킨, API, 히스토리, 알림, 텍스트표지
// NovelEPUB | TXT → EPUB3
//
// 의존성: core.js (Toast, SettingsDB, S, EventBus)
// ════════════════════════════════════════════════

/* global Toast, SettingsDB, S, B, EventBus, escHtml, escAttr,
   updateCssPreview, updateMiniReader, updateSettingsSummary, syncSelect,
   fileToAB */

'use strict';

// 🎨 Module: CssSettings (스타일 설정 관리)
// ══════════════════════════════════════════
// ★ S-01: saveCssSettings debounce — 슬라이더 드래그 등 연속 호출 시 300ms 후 1회만 실행
// 이전: 매 input 이벤트마다 JSON.stringify + localStorage.setItem → 메인 스레드 블로킹
let _saveCssTimer = null;
function saveCssSettings(){
  clearTimeout(_saveCssTimer);
  _saveCssTimer = setTimeout(_saveCssSettingsNow, 300);
}
function _saveCssSettingsNow(){
  try{
    // ★ DOM 캐싱: getElementById 반복 호출 최소화
    const _el=id=>document.getElementById(id);
    const indentSlider=_el('cssIndentSlider');
    localStorage.setItem('epub_css',JSON.stringify({
      font:     _el('cssFont')?.value,
      line:     _el('cssLine')?.value,
      size:     _el('cssFontSize')?.value,
      padTop:   _el('cssPadTop')?.value||'1.5',
      padBottom:_el('cssPadBottom')?.value||'1.5',
      padLeft:  _el('cssPadLeft')?.value||'1.8',
      padRight: _el('cssPadRight')?.value||'1.8',
      textColor:_el('cssTextColor')?.value||'',
      bgColor:  _el('cssBgColor')?.value||'',
      align:    document.querySelector('input[name="cssAlign"]:checked')?.value||'justify',
      titleStyle:document.querySelector('input[name="cssTitleStyle"]:checked')?.value||'center',
      indentEm: indentSlider?parseFloat(indentSlider.value):1.0,
      extra:    _el('cssExtra')?.value||'',
    }));
  }catch(e){}
}

function saveExtraSettings(){
  try{
    localStorage.setItem('epub_extra',JSON.stringify({
      emptyLine:document.getElementById('optEmptyLine')?.checked,
      // ★ Part2: 본문 공백 최적화 플래그 (3줄+ 연속 공백 → 최대 1줄 압축)
      removeBlankLines:document.getElementById('optRemoveBlankLines')?.checked ?? false,
      chTitle:document.getElementById('optChTitle')?.checked,
      darkCover:document.getElementById('optDarkCover')?.checked,
      // ★ 키 변경(autoPreview → autoPreview2): 기본값을 ON으로 바꾸면서 기존 저장값(기본 OFF로 저장된 값) 1회 초기화
      autoPreview2:document.getElementById('optAutoPreview')?.checked,
      mergeParts:document.getElementById('optMergeParts')?.checked===true,
      showLineNum:document.getElementById('optShowLineNum')?.checked,
      defaultPat:document.getElementById('optDefaultPat')?.value||'',
      lang:document.getElementById('optLang')?.value||'ko',
      publisher:document.getElementById('optPublisher')?.value||'',
      compression:document.getElementById('optCompression')?.value||'6',
      italic:document.getElementById('optItalic')?.checked,
      indent:document.getElementById('optIndent')?.checked,
      imgConvert:document.getElementById('optImgConvert')?.checked,
      imgQuality:document.getElementById('optImgQuality')?.value||'92',
      // ★ Phase 13: 본문 정리 옵션
      cleanup:_readCleanupSettings(),
      // ★ Phase 14: 리더기 프로필
      readerProfile:document.getElementById('optReaderProfile')?.value||'default',
      // ★ Phase 15: 스트리밍 저장
      streamSave:document.getElementById('optStreamSave')?.checked===true,
      // ★ Phase 22: 커스텀 폰트 서브셋 (기본 켜짐)
      fontSubset:document.getElementById('optFontSubset')?.checked!==false,
      // ★ Phase 26: 시작 시 이전 작업 복원 확인 (기본 켜짐)
      sessionRestore:document.getElementById('optSessionRestore')?.checked!==false,
      // ★ 선택 정규식 파이프라인 엄격한 문맥 검증 (상태값 기준, 기본 켜짐)
      strictTocCtx:(typeof S!=='undefined'&&S&&typeof S.tocStrictContext==='boolean')
        ? S.tocStrictContext
        : document.getElementById('optStrictTocCtx')?.checked!==false,
    }));
  }catch(e){}
  scheduleCleanupDiff();   // ★ Phase 34: 전후 비교가 펼쳐져 있으면 다시 계산
}

// ★ Phase 13: 본문 정리 옵션 저장·복원 (체크박스·선택·사용자 정규식)
const _CLEANUP_CHECKS=['optNoiseFilter','optNoise_author','optNoise_promo','optNoise_url','optNoise_notice',
  'optHardWrap','optNormalizeSymbols','optSceneBreak','optSpellFix'];
function _readCleanupSettings(){
  const o={spellV:2};   // ★ Phase 56: 맞춤법 기본값이 켜짐으로 바뀐 뒤의 저장값 표시
  _CLEANUP_CHECKS.forEach(id=>{ const el=document.getElementById(id); if(el) o[id]=el.checked; });
  o.optQuoteStyle=document.getElementById('optQuoteStyle')?.value||'keep';
  o.optNoiseCustom=(document.getElementById('optNoiseCustom')?.value||'').slice(0,4000);
  o.optSpellSkip=(document.getElementById('optSpellSkip')?.value||'').slice(0,500);
  return o;
}
function _applyCleanupSettings(o){
  if(!o||typeof o!=='object') return;
  _CLEANUP_CHECKS.forEach(id=>{ const el=document.getElementById(id); if(el&&typeof o[id]==='boolean') el.checked=o[id]; });
  // ★ Phase 56: 예전 저장값(spellV 없음)의 꺼짐은 고른 것이 아니라 당시 기본값 — 켜짐으로. 이후에 끈 선택은 그대로 기억
  if(!(o.spellV>=2)){ const sp=document.getElementById('optSpellFix'); if(sp) sp.checked=true; }
  const qs=document.getElementById('optQuoteStyle');
  if(qs&&['keep','curly','straight'].includes(o.optQuoteStyle)) qs.value=o.optQuoteStyle;
  const nc=document.getElementById('optNoiseCustom');
  if(nc&&typeof o.optNoiseCustom==='string') nc.value=o.optNoiseCustom;
  const sk=document.getElementById('optSpellSkip');
  if(sk&&typeof o.optSpellSkip==='string') sk.value=o.optSpellSkip;
  _syncNoisePanel();
  _syncSpellPanel();
}
// ★ Phase 14: 리더기 프로필 설명 (표지 최대 높이·다크 모드 CSS·삽화 형식)
function _syncReaderProfileDesc(){
  const el=document.getElementById('optReaderProfileDesc');
  if(el&&typeof getReaderProfile==='function'&&typeof describeReaderProfile==='function') el.textContent=describeReaderProfile(getReaderProfile());
}
// 잡음 줄 필터를 켰을 때만 세부 항목 표시
// ★ Phase 34: 본문 정리 전후 비교 — 접힌 상자를 펼쳤을 때·펼친 채 옵션을 바꿀 때만 계산
let _cdiffTimer=0;
// 펼칠 때 계산 (스크립트는 defer — DOM 준비된 뒤 실행)
if(typeof document!=='undefined') document.getElementById('cleanupDiffBox')?.addEventListener('toggle',e=>{ if(e.target?.open) renderCleanupDiff(); });
function scheduleCleanupDiff(){
  if(!document.getElementById('cleanupDiffBox')?.open) return;
  clearTimeout(_cdiffTimer);
  _cdiffTimer=setTimeout(renderCleanupDiff,250);
}
function _cdiffLine(r){
  const t=String(r.text??'');
  const cut=t.length>300?t.slice(0,300)+'…':t;
  if(r.t==='+'&&r.pair!=null){
    // 한 줄 고침: 바뀐 가운데만 표시
    const [s,ea,eb]=cleanupChangedSpan(r.pair,t);
    if(eb<=300) return `<ins class="cdiff-row is-add"><span class="cdiff-sign" aria-hidden="true">+</span>${escHtml(t.slice(0,s))}<mark>${escHtml(t.slice(s,eb))}</mark>${escHtml(t.slice(eb))}</ins>`;
  }
  if(r.t==='-') return `<del class="cdiff-row is-del"><span class="cdiff-sign" aria-hidden="true">−</span>${escHtml(cut)}</del>`;
  if(r.t==='+') return `<ins class="cdiff-row is-add"><span class="cdiff-sign" aria-hidden="true">+</span>${escHtml(cut)}</ins>`;
  return `<div class="cdiff-row"><span class="cdiff-sign" aria-hidden="true"></span>${escHtml(cut)||'&nbsp;'}</div>`;
}
function renderCleanupDiff(){
  const host=document.getElementById('cleanupDiff');
  if(!host) return;
  const raw=typeof getRawChaptersForCleanupDiff==='function'?getRawChaptersForCleanupDiff():null;
  if(!raw||!raw.length){ host.textContent='변환 탭에서 TXT 파일을 넣고 목차가 감지되면 여기서 비교할 수 있어요.'; return; }
  const opts=getTextCleanupOpts();
  const t0=performance.now();
  const d=buildCleanupDiff(raw, opts, {limit:30, ctx:1});
  const ms=Math.round(performance.now()-t0);
  const parts=[];
  if(d.stats.noise) parts.push('잡음 줄 '+d.stats.noise+'줄 제외');
  if(d.stats.wrap) parts.push('줄바꿈 '+d.stats.wrap+'곳 이음');
  if(d.stats.symbols) parts.push('기호 '+d.stats.symbols+'줄 정리');
  if(d.stats.spell) parts.push('맞춤법 '+d.stats.spell+'곳 ('+Object.entries(d.stats.spellWords||{}).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([w,n])=>w+' '+n).join(' · ')+')');
  const head=d.changed
    ? `바뀐 챕터 ${d.changed} / ${d.total}`+(parts.length?' · '+parts.join(' · '):'')+` · ${ms}ms`
    : '켜 둔 정리 옵션으로는 바뀌는 곳이 없어요'+(opts.hardWrap&&!d.stats.wrapInfo?' (고정 폭 줄바꿈이 감지되지 않음)':'');
  host.innerHTML=  // safe-html: 숫자·고정 문구, 본문·제목은 escHtml
    `<div class="cdiff-head">${escHtml(head)}</div>`+
    d.hunks.map(h=>`<section class="cdiff-hunk"><h4>${escHtml(h.title||'(제목 없음)')}</h4>`+
      h.rows.map(r=>r.t==='gap'?'<div class="cdiff-gap" aria-hidden="true">⋯</div>':_cdiffLine(r)).join('')+`</section>`).join('')+
    (d.truncated?`<div class="cdiff-more">… 바뀐 챕터 ${d.truncated}개 더 (처음 30개만 표시)</div>`:'');
}

// 맞춤법 자동 수정을 켰을 때만 예외 표기 입력란 표시 · ★ Phase 56: 변환 화면 스위치(#convSpellFix)도 같은 값으로
function _syncSpellPanel(){
  const on=document.getElementById('optSpellFix')?.checked===true;
  const conv=document.getElementById('convSpellFix');
  if(conv) conv.checked=on;
  const panel=document.getElementById('optSpellPanel');
  setShown(panel,on);
}

function _syncNoisePanel(){
  const on=document.getElementById('optNoiseFilter')?.checked===true;
  const panel=document.getElementById('optNoisePanel');
  setShown(panel,on);
}

// ★ API 키 저장/로드 (Gemini, Naver)
// ★ Phase 15: '이 기기에 키 저장'을 끄면 localStorage에서 즉시 지우고 이 탭에서만 사용 (새로고침하면 사라짐)
function saveApiSettings(){
  try{
    const remember=document.getElementById('optRememberApiKeys')?.checked!==false;
    localStorage.setItem('novelepub_api_remember', remember?'1':'0');
    if(!remember){ localStorage.removeItem('novelepub_api'); return; }
    const gemini=(document.getElementById('geminiApiKey')?.value||'').trim();
    const naverId=(document.getElementById('naverClientId')?.value||'').trim();
    const naverSecret=(document.getElementById('naverClientSecret')?.value||'').trim();
    localStorage.setItem('novelepub_api',JSON.stringify({gemini,naverId,naverSecret}));
  }catch(e){}
}
// ★ Phase 15: 키 입력란 보기/숨기기 (type password ↔ text)
function toggleSecretField(id, btn){
  const el=document.getElementById(id);
  if(!el) return;
  const show=el.type==='password';
  el.type=show?'text':'password';
  if(btn){ btn.textContent=show?'숨기기':'보기'; btn.setAttribute('aria-pressed', String(show)); }
}
function loadApiSettings(){
  try{
    const remember=localStorage.getItem('novelepub_api_remember')!=='0';
    const rc=document.getElementById('optRememberApiKeys'); if(rc) rc.checked=remember;
    if(!remember){ localStorage.removeItem('novelepub_api'); return; }
    const s=JSON.parse(localStorage.getItem('novelepub_api')||'{}');
    if(s.gemini){ const el=document.getElementById('geminiApiKey'); if(el) el.value=s.gemini; }
    if(s.naverId){ const el=document.getElementById('naverClientId'); if(el) el.value=s.naverId; }
    if(s.naverSecret){ const el=document.getElementById('naverClientSecret'); if(el) el.value=s.naverSecret; }
  }catch(e){}
}

function loadExtraSettings(){
  try{
    const s=JSON.parse(localStorage.getItem('epub_extra')||'{}');
    if(s.emptyLine!=null){ const _elEL=document.getElementById('optEmptyLine'); if(_elEL) _elEL.checked=s.emptyLine; }
    // ★ Part2: 본문 공백 최적화 플래그 복원
    if(s.removeBlankLines!=null){
      const _elRB=document.getElementById('optRemoveBlankLines');
      if(_elRB) _elRB.checked=s.removeBlankLines;
      // StateManager에 동기화 (S가 정의된 경우)
      if(typeof S!=='undefined' && S && typeof S.settings !== 'undefined'){
        S.settings = S.settings || {};
        S.settings.removeBlankLines = !!s.removeBlankLines;
      }
    }
    if(s.chTitle!=null){ const _elCT=document.getElementById('optChTitle'); if(_elCT) _elCT.checked=s.chTitle; }
    if(s.darkCover!=null){ const _elDC=document.getElementById('optDarkCover'); if(_elDC) _elDC.checked=s.darkCover; }
    if(s.autoPreview2!=null){ const _elAP=document.getElementById('optAutoPreview'); if(_elAP) _elAP.checked=s.autoPreview2; }
    if(s.mergeParts!=null){ const _elMP=document.getElementById('optMergeParts'); if(_elMP) _elMP.checked=s.mergeParts; }
    // ★ 엄격한 문맥 검증: 상태(S.tocStrictContext) 복원 → 체크박스 동기화
    if(typeof s.strictTocCtx==='boolean'){
      if(typeof S!=='undefined'&&S) S.tocStrictContext=s.strictTocCtx;
      const _elSC=document.getElementById('optStrictTocCtx'); if(_elSC) _elSC.checked=s.strictTocCtx;
    }
    if(s.showLineNum!=null){ const _elSL=document.getElementById('optShowLineNum'); if(_elSL) _elSL.checked=s.showLineNum; }
    if(s.italic!=null){ const _elIt=document.getElementById('optItalic'); if(_elIt) _elIt.checked=s.italic; }
    if(s.indent!=null){ const _elIn=document.getElementById('optIndent'); if(_elIn) _elIn.checked=s.indent; }
    if(s.imgConvert!=null&&document.getElementById('optImgConvert')) document.getElementById('optImgConvert').checked=s.imgConvert;
    if(s.imgQuality&&document.getElementById('optImgQuality')){
      const _elIQ=document.getElementById('optImgQuality'); if(_elIQ) _elIQ.value=s.imgQuality;
      const vl=document.getElementById('optImgQualityVal');
      if(vl) vl.textContent=s.imgQuality+'%';
    }
    if(s.defaultPat){ const _elDP=document.getElementById('optDefaultPat'); if(_elDP) _elDP.value=s.defaultPat; }
    if(s.lang){ const _elLg=document.getElementById('optLang'); if(_elLg) _elLg.value=s.lang; }
    if(s.publisher){ const _elPb=document.getElementById('optPublisher'); if(_elPb) _elPb.value=s.publisher; }
    if(s.compression){ const _elCp=document.getElementById('optCompression'); if(_elCp) _elCp.value=s.compression; }
    if(s.defaultPat){ const _elPt2=document.getElementById('pattern'); if(_elPt2) _elPt2.value=s.defaultPat; }
    if(s.cleanup) _applyCleanupSettings(s.cleanup);
    else _syncSpellPanel();
    if(s.readerProfile&&typeof READER_PROFILES!=='undefined'&&READER_PROFILES[s.readerProfile]){
      const rp=document.getElementById('optReaderProfile'); if(rp) rp.value=s.readerProfile;
    }
    _syncReaderProfileDesc();
    // ★ Phase 22: 커스텀 폰트 서브셋 — 저장값이 없으면 켜짐
    const fsub=document.getElementById('optFontSubset'); if(fsub) fsub.checked=s.fontSubset!==false;
    // ★ Phase 26: 이전 작업 복원 확인 — 저장값이 없으면 켜짐
    const sr=document.getElementById('optSessionRestore'); if(sr) sr.checked=s.sessionRestore!==false;
    // ★ Phase 15: 스트리밍 저장 — 지원하지 않는 브라우저는 비활성 + 안내
    const ss=document.getElementById('optStreamSave');
    if(ss){
      const ok=typeof window.showSaveFilePicker==='function';
      ss.checked=ok&&s.streamSave===true;
      ss.disabled=!ok;
      if(!ok){ const d=document.getElementById('optStreamSaveDesc'); if(d) d.textContent='이 브라우저는 파일 직접 저장(File System Access)을 지원하지 않아요 — Chrome·Edge 데스크톱에서 사용할 수 있어요'; }
    }
  }catch(e){}
}

// ★ Phase 28: '설정 초기화'가 실제로 기본값으로 돌아가도록
//   이전: epub_css·epub_extra만 지움 → 시작 시 loadUserPrefs가 novelepub_prefs(설정 사본)에서
//         글꼴·줄간격·여백·정렬을 다시 복원하고, 스킨·커스텀 폰트·리더 미리보기 기기도 그대로 남았음
//   유지: 변환 기록·즐겨찾기, 저장한 프리셋, API 키, 다크/라이트 테마, 최근 사용 패턴
const SETTINGS_RESET_KEYS=[
  'epub_css','epub_extra','novelepub_prefs',
  'novelepub_css','novelepub_extras',            // 이전 버전 키 (가져오기 호환용)
  'novelepub_skin','novelepub_reader_device','novelepub_susp_threshold',
  'novelepub_autosplit_total','novelepub_autosplit_titlemode','novelepub_autosplit_tpl',
  'idb_fallback_customFontFace','idb_fallback_customFontName',
];
async function resetAllSettings(){
  if(!await Toast.confirm('모든 설정을 기본값으로 되돌릴까요?<br>'+
    '<span class="txt-meta-sm">글꼴·스타일·변환 옵션·스킨·커스텀 폰트가 초기화돼요. 변환 기록·프리셋·API 키는 그대로예요.</span>')) return;
  SETTINGS_RESET_KEYS.forEach(k=>{ try{ localStorage.removeItem(k); }catch(e){} });
  try{ await Promise.all([SettingsDB.remove('customFontFace'), SettingsDB.remove('customFontName')]); }catch(e){}
  location.reload();
}

const _cssImportSelected=new Set();
async function handleCssImportEpub(files){
  const file=files[0];if(!file||!file.name.endsWith('.epub'))return;
  const info=document.getElementById('cssImportInfo');
  info.textContent='분석 중...';
  try{
    const ab=await fileToAB(file);
    const zip=await JSZip.loadAsync(ab);
    let allCss='';
    for(const name of Object.keys(zip.files)){
      if(name.endsWith('.css')) allCss+=await zip.files[name].async('text')+'\n';
    }
    // 유용한 클래스 추출 (색상, 배경, 특수 폰트)
    const KNOWN=[
      {cls:'.txt2',     label:'파란 본문',    desc:'color:#2457BD — 강조 대화'},
      {cls:'.flashback',label:'회상체',        desc:'gray+italic — 회상 장면'},
      {cls:'.box7',     label:'녹색 박스',     desc:'연두 배경 테두리 박스'},
      {cls:'.box9',     label:'핑크 박스',     desc:'분홍 배경 테두리 박스'},
      {cls:'.box3',     label:'파란 박스',     desc:'파란 배경 테두리 박스'},
      {cls:'.box_message',label:'편지 박스',   desc:'ridge 테두리 메시지 박스'},
      {cls:'.sms_msg_me',label:'SMS 내 말',    desc:'파란 말풍선'},
      {cls:'.sms_msg_you',label:'SMS 상대',    desc:'회색 말풍선'},
      {cls:'.news',     label:'신문 박스',     desc:'double 테두리 뉴스 스타일'},
      {cls:'.txtink',   label:'잉크 폰트',     desc:'InkLipquid — 손글씨'},
      {cls:'.txthand',  label:'손글씨',        desc:'UhBeeSeulvely'},
      {cls:'.txtrd',    label:'리디바탕',       desc:'RIDIBatang 폰트'},
      {cls:'.txtsns',   label:'SNS 문자',      desc:'작은 글씨 SNS 메시지'},
      {cls:'.gojo1',    label:'제목형 텍스트', desc:'진한 소형 제목 스타일'},
      {cls:'.gojo2',    label:'하늘색 강조',   desc:'민트 배경 강조 박스'},
      {cls:'.red',      label:'빨간 강조',     desc:'color:#C30000 bold'},
      {cls:'.blue',     label:'파란 강조',     desc:'color:#000CC0 bold'},
    ];
    const found=KNOWN.filter(({cls})=>{
      const src=cls.replace('.','\\.');
      return new RegExp(src+'\\s*\\{').test(allCss);
    });

    // 파일에서 직접 추출 (알 수 없는 클래스)
    const extracted=[];
    for(const m of allCss.matchAll(/(\.[a-zA-Z][a-zA-Z0-9_-]*)\s*\{([^}]+)\}/g)){
      const cls=m[1],body=m[2];
      if(found.some(f=>f.cls===cls)) continue;
      const hasBg=/background-color\s*:\s*#[0-9a-fA-F]{3,6}/.test(body);
      const hasColor=/(?:^|[^-])color\s*:\s*#[0-9a-fA-F]{3,6}/.test(body);
      const hasBorder=/border\s*:/.test(body);
      const hasSpecialFont=/font-family\s*:/.test(body);
      if((hasBg||hasColor||hasBorder||hasSpecialFont)&&body.length>20){
        const bg=body.match(/background-color\s*:\s*(#[0-9a-fA-F]{3,8})/)?.[1]||'';
        const col=body.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,8})/)?.[1]||'';
        extracted.push({cls,label:cls,desc:(bg?'bg:'+bg+' ':'')+(col?'color:'+col+' ':'')+body.slice(0,40).replace(/\s+/g,' ')+'…',bg,col,raw:body.trim()});
      }
    }

    const all=[...found.map(f=>{
      const bg=allCss.match(new RegExp(f.cls.replace('.','\\.')+'\\s*\\{([^}]+)\\}'))?.[1]||'';
      const bgCol=bg.match(/background-color\s*:\s*(#[0-9a-fA-F]{3,8})/)?.[1]||'';
      const col=bg.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,8})/)?.[1]||'';
      return {...f,bg:bgCol,col,raw:bg.trim()};
    }),...extracted.slice(0,20)];

    _cssImportSelected.clear();
    const grid=document.getElementById('cssImportClasses');
    setShown(grid,true);
    grid.innerHTML='';
    all.forEach(item=>{
      const card=document.createElement('div');
      card.className='css-cls-card';
      const swatch=document.createElement('div');
      swatch.className='css-cls-swatch';
      if(item.bg) swatch.style.background=item.bg;
      else if(item.col) swatch.style.background=item.col+'22';
      else swatch.style.background='var(--border)';
      card.innerHTML=`<div class="css-cls-name">${escHtml(item.label)}</div><div class="css-cls-desc">${escHtml(item.desc.slice(0,50))}</div>`;
      card.insertBefore(swatch,card.firstChild);
      card.onclick=()=>{
        card.classList.toggle('sel');
        if(card.classList.contains('sel')) _cssImportSelected.add(item);
        else _cssImportSelected.delete(item);
        setShown(document.getElementById('cssImportApplyBar'),_cssImportSelected.size>0);
      };
      grid.appendChild(card);
    });
    document.getElementById('cssImportInfo').textContent=`${all.length}개 클래스 발견 — 추가할 클래스를 선택하세요`;
    if(!all.length) document.getElementById('cssImportInfo').textContent='유용한 CSS 클래스를 찾지 못했어요';
  }catch(e){
    info.textContent='오류: '+e.message;
  }
}

function applyCssImport(){
  if(!_cssImportSelected.size)return;
  const count=_cssImportSelected.size;
  const extraEl=document.getElementById('cssExtra');
  const existing=extraEl?.value||'';
  const newCss=Array.from(_cssImportSelected)
    .map(item=>`/* ${item.label} */\n${item.cls}{${item.raw}}`)
    .join('\n');
  if(extraEl) extraEl.value=(existing?existing+'\n\n':'')+newCss;
  _cssImportSelected.clear();
  document.querySelectorAll('.css-cls-card.sel').forEach(c=>c.classList.remove('sel'));
  setShown(document.getElementById('cssImportApplyBar'),false);
  saveCssSettings();
  Toast.success(`${count}개 클래스가 "추가 CSS" 영역에 추가됐어요.`);
}
function clearCssImport(){
  _cssImportSelected.clear();
  setShown(document.getElementById('cssImportClasses'),false);
  document.getElementById('cssImportClasses').innerHTML='';
  setShown(document.getElementById('cssImportApplyBar'),false);
  document.getElementById('cssImportInfo').textContent='';
  document.getElementById('cssImportDrop').className='dz';
}

function loadCssSettings(){
  try{
    const saved=JSON.parse(localStorage.getItem('epub_css')||'{}');
    if(saved.font){const sel=document.getElementById('cssFont');if(sel)[...sel.options].forEach(o=>{if(o.value===saved.font)o.selected=true;});}
    if(saved.line){
      const sl=document.getElementById('cssLineSlider'),vl=document.getElementById('cssLineVal'),sel=document.getElementById('cssLine');
      if(sl)sl.value=parseFloat(saved.line);
      if(vl)vl.textContent=parseFloat(saved.line).toFixed(1);
      if(sel)[...sel.options].forEach(o=>{if(o.value===saved.line)o.selected=true;});
    }
    if(saved.size){
      const numVal=parseFloat(saved.size);
      const sl=document.getElementById('cssFontSizeSlider'),vl=document.getElementById('cssFontSizeVal'),sel=document.getElementById('cssFontSize');
      if(sl)sl.value=numVal;
      if(vl)vl.textContent=numVal.toFixed(2).replace(/\.?0+$/,'')+'em';
      if(sel)[...sel.options].forEach(o=>{if(o.value===saved.size)o.selected=true;});
    }
    // ★ cssMargin → 4방향 여백 복원
    const padMap=[['cssPadTop','cssPadTopSlider',saved.padTop,'1.5'],['cssPadBottom','cssPadBottomSlider',saved.padBottom,'1.5'],['cssPadLeft','cssPadLeftSlider',saved.padLeft,'1.8'],['cssPadRight','cssPadRightSlider',saved.padRight,'1.8']];
    for(const[numId,sliderId,val,def]of padMap){
      const v=val||def;
      const n=document.getElementById(numId),s=document.getElementById(sliderId);
      if(n)n.value=v; if(s)s.value=v;
    }
    if(saved.textColor&&document.getElementById('cssTextColor'))document.getElementById('cssTextColor').value=saved.textColor;
    if(saved.bgColor&&document.getElementById('cssBgColor'))document.getElementById('cssBgColor').value=saved.bgColor;
    if(saved.align){const r=document.querySelector('input[name="cssAlign"][value="'+saved.align+'"]');if(r)r.checked=true;}
    if(saved.titleStyle){const r=document.querySelector('input[name="cssTitleStyle"][value="'+saved.titleStyle+'"]');if(r)r.checked=true;}
    if(saved.indentEm!=null){
      const sl=document.getElementById('cssIndentSlider'),vl=document.getElementById('cssIndentVal');
      if(sl)sl.value=saved.indentEm;
      if(vl)vl.textContent=parseFloat(saved.indentEm).toFixed(1)+'em';
      // ★ BUG-26 수정: syncIndent 명시 호출로 슬라이더 완전 동기화
      typeof syncIndent==='function'&&syncIndent(saved.indentEm);
    }
    if(saved.extra&&document.getElementById('cssExtra'))document.getElementById('cssExtra').value=saved.extra;
    updateCssPreview();
    updateMiniReader&&updateMiniReader();
  }catch(e){}
}

// 슬라이더 ↔ select 동기화 헬퍼
function syncSlider(selectId,sliderId,valId,val){
  const numVal=parseFloat(val);
  const sel=document.getElementById(selectId);
  const vl=document.getElementById(valId);
  if(vl)vl.textContent=selectId==='cssFontSize'?numVal.toFixed(2).replace(/\.?0+$/,'')+'em':numVal.toFixed(1);
  if(sel){let best=null,bd=Infinity;[...sel.options].forEach(o=>{const d=Math.abs(parseFloat(o.value)-numVal);if(d<bd){bd=d;best=o;}});if(best)best.selected=true;}
}
function syncSelect(selectId,sliderId,valId,val){
  const numVal=parseFloat(val);
  const sl=document.getElementById(sliderId),vl=document.getElementById(valId);
  if(sl)sl.value=numVal;
  if(vl)vl.textContent=selectId==='cssFontSize'?numVal.toFixed(2).replace(/\.?0+$/,'')+'em':numVal.toFixed(1);
}
function syncIndent(val){
  const vl=document.getElementById('cssIndentVal');
  if(vl)vl.textContent=parseFloat(val).toFixed(1)+'em';
  saveCssSettings();updateCssPreview();
}
function resetColors(){
  const tc=document.getElementById('cssTextColor'),bc=document.getElementById('cssBgColor');
  if(tc)tc.value=getCssVar('--text')||'#2d1f14';if(bc)bc.value=getCssVar('--bg')||'#fdf6ee';
  updateCssPreview();saveCssSettings();
}

// updateCssPreview — ui-state.js에 정의 (중복 방지, settings.js에서 typeof 체크로 호출)
// function updateCssPreview() → ui-state.js:79

const CSS_PRESETS_KEY='novelepub_css_presets';
const CSS_PRESET_DEFAULTS=[
  {name:'웹소설 기본', font:'"Noto Serif KR",serif', line:'1.9', size:'1em', padTop:'1.5', padBottom:'1.5', padLeft:'1.8', padRight:'1.8'},
  {name:'라이트 노벨',  font:'"Noto Sans KR",sans-serif', line:'2.0', size:'0.9em', padTop:'1.2', padBottom:'1.2', padLeft:'1.5', padRight:'1.5'},
  {name:'넓은 여백',    font:'"Gowun Batang",serif', line:'2.2', size:'1em', padTop:'2.5', padBottom:'2.5', padLeft:'2.8', padRight:'2.8'},
  {name:'좁은 여백',    font:'"Nanum Gothic",sans-serif', line:'1.7', size:'0.95em', padTop:'0.8', padBottom:'0.8', padLeft:'1.0', padRight:'1.0'},
];

function loadCssPresets(){
  try{ return JSON.parse(localStorage.getItem(CSS_PRESETS_KEY)||'[]'); }
  catch(e){ return []; }
}
function saveCssPresets(presets){
  try{ localStorage.setItem(CSS_PRESETS_KEY, JSON.stringify(presets)); }
  catch(e){}
}

function saveCurrentAsPreset(){
  const name=prompt('프리셋 이름을 입력하세요:','');
  if(!name||!name.trim()) return;
  const preset={
    name:name.trim(),
    font:  document.getElementById('cssFont')?.value||'"Noto Serif KR",serif',
    line:  document.getElementById('cssLine')?.value||'1.9',
    size:  document.getElementById('cssFontSize')?.value||'1em',
    padTop:   document.getElementById('cssPadTop')?.value||'1.5',
    padBottom:document.getElementById('cssPadBottom')?.value||'1.5',
    padLeft:  document.getElementById('cssPadLeft')?.value||'1.8',
    padRight: document.getElementById('cssPadRight')?.value||'1.8',
    textColor:document.getElementById('cssTextColor')?.value||'',
    bgColor:  document.getElementById('cssBgColor')?.value||'',
    align:    document.querySelector('input[name="cssAlign"]:checked')?.value||'justify',
    titleStyle:document.querySelector('input[name="cssTitleStyle"]:checked')?.value||'center',
  };
  const presets=loadCssPresets();
  // 같은 이름 있으면 덮어쓰기
  const existing=presets.findIndex(p=>p.name===preset.name);
  if(existing>=0) presets[existing]=preset;
  else presets.unshift(preset);
  saveCssPresets(presets);
  renderCssPresetList();
  Toast.success(`프리셋 "${preset.name}" 저장됨`);
}

function applyPreset(preset){
  // 폰트
  const fontSel=document.getElementById('cssFont');
  if(fontSel&&preset.font) fontSel.value=preset.font;
  // 줄간격
  const lineSel=document.getElementById('cssLine');
  if(lineSel&&preset.line){
    lineSel.value=preset.line;
    syncSelect('cssLine','cssLineSlider','cssLineVal',preset.line);
  }
  // 글자크기
  const sizeSel=document.getElementById('cssFontSize');
  if(sizeSel&&preset.size){
    sizeSel.value=preset.size;
    const n=parseFloat(preset.size);
    const sl=document.getElementById('cssFontSizeSlider'),vl=document.getElementById('cssFontSizeVal');
    if(sl)sl.value=n; if(vl)vl.textContent=n.toFixed(2).replace(/\.?0+$/,'')+'em';
  }
  // 4방향 여백
  [['cssPadTop','cssPadTopSlider',preset.padTop],
   ['cssPadBottom','cssPadBottomSlider',preset.padBottom],
   ['cssPadLeft','cssPadLeftSlider',preset.padLeft],
   ['cssPadRight','cssPadRightSlider',preset.padRight]
  ].forEach(([nid,sid,v])=>{
    if(!v) return;
    const n=document.getElementById(nid),s=document.getElementById(sid);
    if(n)n.value=v; if(s)s.value=v;
  });
  // 색상
  if(preset.textColor!==undefined){const el=document.getElementById('cssTextColor');if(el)el.value=preset.textColor;}
  if(preset.bgColor!==undefined){const el=document.getElementById('cssBgColor');if(el)el.value=preset.bgColor;}
  // 정렬
  if(preset.align){const r=document.querySelector('input[name="cssAlign"][value="'+preset.align+'"]');if(r)r.checked=true;}
  if(preset.titleStyle){const r=document.querySelector('input[name="cssTitleStyle"][value="'+preset.titleStyle+'"]');if(r)r.checked=true;}

  updateFontPreview();
  updateCssPreview&&updateCssPreview();
  saveCssSettings();
  Toast.success(`"${preset.name}" 적용됨`);
}

function deletePreset(name){
  const presets=loadCssPresets().filter(p=>p.name!==name);
  saveCssPresets(presets);
  renderCssPresetList();
}

function renderCssPresetList(){
  const container=document.getElementById('cssPresetList');
  if(!container) return;
  const userPresets=loadCssPresets();
  const all=[...CSS_PRESET_DEFAULTS,...userPresets];
  container.innerHTML='';
  if(!all.length){
    // ★ Phase 30: role="list" 컨테이너의 자식은 listitem이어야 함 (axe aria-required-children)
    container.innerHTML='<span class="txt-meta-sm" role="listitem">저장된 프리셋 없음</span>';
    return;
  }
  all.forEach((p,idx)=>{
    const isDefault=idx<CSS_PRESET_DEFAULTS.length;
    const chip=document.createElement('div');
    chip.className='preset-chip';
    chip.setAttribute('role','listitem');
    chip.title=`폰트: ${p.font}\n줄간격: ${p.line}\n여백: ${p.padTop||'1.5'}/${p.padLeft||'1.8'}em`;
    chip.innerHTML=
      `<span>${escHtml(p.name)}</span>`+
      (isDefault?'':'<button class="preset-del" data-action="deletePreset" data-name="'+escHtml(p.name)+'" title="삭제">✕</button>');
    // ★ Phase 30: 이름 부분이 마우스로만 눌리던 문제 — 버튼 역할·Tab 이동·Enter/Space 실행 추가
    const nameEl=chip.querySelector('span');
    nameEl?.setAttribute('role','button');
    nameEl?.setAttribute('tabindex','0');
    nameEl?.addEventListener('click',()=>applyPreset(p));
    nameEl?.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); applyPreset(p); } });
    container.appendChild(chip);
  });
}
const SUPPORTED_FONTS=[
  {name:'Noto Sans KR',   label:'본고딕 (Noto Sans KR)',   family:"'Noto Sans KR',sans-serif",     cls:'noto-sans-kr'},
  {name:'Noto Serif KR',  label:'본명조 (Noto Serif KR)',   family:"'Noto Serif KR',serif",          cls:'noto-serif-kr'},
  {name:'Nanum Gothic',   label:'나눔고딕',                  family:"'Nanum Gothic',sans-serif",      cls:'nanum-gothic'},
  {name:'Nanum Myeongjo', label:'나눔명조',                  family:"'Nanum Myeongjo',serif",         cls:'nanum-myeongjo'},
  {name:'Gowun Batang',   label:'고운바탕',                  family:"'Gowun Batang',serif",           cls:'gowun-batang'},
];

// 폰트 드롭다운 빌드 (설정탭 폰트 select에 5종만 표시)
function buildFontDropdown(){
  const selects=document.querySelectorAll('.font-select-epub, #cssFont');
  if(!selects||!selects.length) return; // guard: DOM 없으면 조용히 반환
  // ★ Phase 23: 다시 만들 때 선택과 커스텀 폰트 옵션 유지
  //   이전: innerHTML로 목록을 갈아 끼우며 (1) #customFontOpt가 사라져 올린 폰트를 고를 수 없었고
  //         (2) 먼저 복원한 저장 선택(loadCssSettings)도 지워져 새로고침마다 첫 항목(Noto Sans KR)으로 돌아감
  //         → 커스텀 폰트 파일은 EPUB에 들어가는데 본문 글꼴은 Noto Sans KR
  let savedFont='';
  try{ savedFont=JSON.parse(localStorage.getItem('epub_css')||'{}').font||''; }catch(e){}
  selects.forEach(sel=>{
    if(!sel) return;
    const prev=sel.value;
    sel.innerHTML=SUPPORTED_FONTS.map(f=>  // safe-html: SUPPORTED_FONTS 상수 목록
      `<option value="${f.family}">${f.label}</option>`
    ).join('');
    if(sel.id==='cssFont'){
      const opt=document.createElement('option');
      opt.id='customFontOpt';
      const hasCustom=typeof customFontName!=='undefined'&&customFontName&&typeof customFontFace!=='undefined'&&customFontFace;
      opt.value=hasCustom?'"'+customFontName+'",serif':'__custom__';
      opt.textContent=hasCustom?customFontName:'커스텀 폰트';
      setShown(opt, !!hasCustom);
      sel.appendChild(opt);
    }
    const want=[prev, sel.id==='cssFont'?savedFont:''].find(v=>v&&[...sel.options].some(o=>o.value===v));
    if(want) sel.value=want;
  });
  // ★ Phase 27: 변환 화면 폰트 선택(#convFont)도 새 목록으로
  typeof syncConvFont==='function'&&syncConvFont();
}

// 폰트 미리보기 업데이트
function updateFontPreview(){
  const sel=document.getElementById('cssFont');
  if(!sel) return;
  const found=SUPPORTED_FONTS.find(f=>f.family===sel.value);
  const preview=document.querySelector('.font-preview');
  if(preview&&found){
    preview.style.fontFamily=found.family;
    preview.textContent='가나다라마바사아자차카타파하 AaBbCc 1234567890 가나다라마바사아자차카타파하';
  }
}

// 사용자 설정 localStorage 저장 (폰트/글자크기/줄간격/여백)
function saveUserPrefs(){
  try{
    const prefs={
      font:        document.getElementById('cssFont')?.value||'',
      size:        document.getElementById('cssFontSize')?.value||'1em',
      line:        document.getElementById('cssLine')?.value||'1.9',
      // 4방향 여백
      padTop:      document.getElementById('cssPadTop')?.value||'1.5',
      padBottom:   document.getElementById('cssPadBottom')?.value||'1.5',
      padLeft:     document.getElementById('cssPadLeft')?.value||'1.8',
      padRight:    document.getElementById('cssPadRight')?.value||'1.8',
      // ★ 텍스트 정렬·챕터 제목 스타일 (라디오 복원용)
      cssAlign:    document.querySelector('input[name="cssAlign"]:checked')?.value||'justify',
      cssTitleStyle: document.querySelector('input[name="cssTitleStyle"]:checked')?.value||'center',
      // 색상
      textColor:   document.getElementById('cssTextColor')?.value||'',
      bgColor:     document.getElementById('cssBgColor')?.value||'',
      // 슬라이더 값
      indentEm:    document.getElementById('cssIndentSlider')?.value||'1.0',
      // 테마/옵션
      dark:        document.documentElement.dataset.theme==='dark',
      italic:      document.getElementById('optItalic')?.checked??true,
      indent:      document.getElementById('optIndent')?.checked??true,
      mergePara:   document.getElementById('optMergeShortLines')?.checked??false,
    };
    localStorage.setItem('novelepub_prefs', JSON.stringify(prefs));
  }catch(e){}
}

// 저장된 설정 복원
function loadUserPrefs(){
  // ★ novelepub_prefs에서 복원 (슬라이더·레이블·라디오 완전 동기화)
  try{
    const raw=localStorage.getItem('novelepub_prefs');
    if(!raw) return;
    const p=JSON.parse(raw);

    // ── 폰트 ──
    if(p.font){
      const el=document.getElementById('cssFont');
      if(el) el.value=p.font;
    }

    // ── 글자 크기 (select + 슬라이더 + 레이블 span 동기화) ──
    if(p.size){
      const numVal=parseFloat(p.size)||1.0;
      const sel=document.getElementById('cssFontSize');
      const sl =document.getElementById('cssFontSizeSlider');
      const vl =document.getElementById('cssFontSizeVal');
      if(sel) sel.value=p.size;
      if(sl)  sl.value=numVal;
      if(vl)  vl.textContent=numVal.toFixed(2).replace(/\.?0+$/,'')+'em';
    }

    // ── 줄간격 (select + 슬라이더 + 레이블 span 동기화) ──
    if(p.line){
      const numVal=parseFloat(p.line)||1.9;
      const sel=document.getElementById('cssLine');
      const sl =document.getElementById('cssLineSlider');
      const vl =document.getElementById('cssLineVal');
      if(sel) sel.value=p.line;
      if(sl)  sl.value=numVal;
      if(vl)  vl.textContent=numVal.toFixed(1);
    }

    // ── 4방향 여백 (숫자 input + 슬라이더 동기화) ──
    const padMap=[
      ['cssPadTop',    'cssPadTopSlider',    p.padTop,    '1.5'],
      ['cssPadBottom', 'cssPadBottomSlider', p.padBottom, '1.5'],
      ['cssPadLeft',   'cssPadLeftSlider',   p.padLeft,   '1.8'],
      ['cssPadRight',  'cssPadRightSlider',  p.padRight,  '1.8'],
    ];
    for(const [numId, sliderId, val, def] of padMap){
      const v=String(val||def);
      const numEl  =document.getElementById(numId);
      const slideEl=document.getElementById(sliderId);
      if(numEl)   numEl.value=v;
      if(slideEl) slideEl.value=parseFloat(v)||parseFloat(def);
    }

    // ── 들여쓰기 슬라이더 + 레이블 ──
    if(p.indentEm!=null){
      const sl=document.getElementById('cssIndentSlider');
      const vl=document.getElementById('cssIndentVal');
      if(sl) sl.value=p.indentEm;
      if(vl) vl.textContent=parseFloat(p.indentEm).toFixed(1)+'em';
    }

    // ── 텍스트 정렬 라디오버튼 복원 ──
    if(p.cssAlign){
      const r=document.querySelector(`input[name="cssAlign"][value="${p.cssAlign}"]`);
      if(r) r.checked=true;
    }

    // ── 챕터 제목 스타일 라디오버튼 복원 ──
    if(p.cssTitleStyle){
      const r=document.querySelector(`input[name="cssTitleStyle"][value="${p.cssTitleStyle}"]`);
      if(r) r.checked=true;
    }

    // ── 텍스트/배경 색상 ──
    if(p.textColor){ const el=document.getElementById('cssTextColor'); if(el) el.value=p.textColor; }
    if(p.bgColor){   const el=document.getElementById('cssBgColor');   if(el) el.value=p.bgColor; }

    // ── 다크모드 ──
    if(p.dark===true){
      document.documentElement.dataset.theme='dark';
      typeof _setThemeIcon==='function'&&_setThemeIcon(document.getElementById('themeBtn'),'dark');
    }

    // ── 토글 옵션 ──
    if(p.italic!=null){   const el=document.getElementById('optItalic');          if(el) el.checked=p.italic; }
    if(p.indent!=null){   const el=document.getElementById('optIndent');          if(el) el.checked=p.indent; }
    if(p.mergePara!=null){ const el=document.getElementById('optMergeShortLines'); if(el) el.checked=p.mergePara; }

    // ── 폰트 프리뷰 + CSS 미리보기 갱신 ──
    updateFontPreview&&updateFontPreview();
    updateCssPreview&&updateCssPreview();
    // ★ BUG-11 수정: loadUserPrefs 후 saveCssSettings 호출하여 설정 동기화
    saveCssSettings&&saveCssSettings();
  }catch(e){}
}

// ── 스마트 패턴 변환: Gemini AI 또는 로컬 로직 ──
let _smartPatTimer=null;
let _smartPatAbort=null;   // 진행 중인 Gemini 요청 취소용

function smartPatConvert(){
  // 디바운스: 입력 멈춘 후 600ms에 실행
  clearTimeout(_smartPatTimer);
  const include=document.getElementById('smartPatInput')?.value.trim()||'';
  const exclude=document.getElementById('smartPatExclude')?.value.trim()||'';
  // 이전 진행 중인 요청 취소 (병렬 중복 요청 방지)
  // ★ Phase 12: 입력을 모두 지운 경우에도 취소 — 이전엔 진행 중 응답이 숨긴 결과 상자를 다시 채움
  if(_smartPatAbort) _smartPatAbort.abort();
  if(!include){
    const box=document.getElementById('smartPatResultBox');
    setShown(box,false);
    return;
  }
  _smartPatTimer=setTimeout(()=>_runSmartPat(include,exclude), 600);
}

async function _runSmartPat(include, exclude){
  const resultBox=document.getElementById('smartPatResultBox');
  const resultEl=document.getElementById('smartPatResult');
  const applyBtn=document.getElementById('smartPatApplyBtn');
  const aiLabel=document.getElementById('smartPatAiLabel');

  const apiKey=(document.getElementById('geminiApiKey')?.value||'').trim();

  // 병렬 요청 방지: 이전 실행 취소 후 새 컨트롤러 등록
  if(_smartPatAbort) _smartPatAbort.abort();
  const abortCtrl=new AbortController();
  _smartPatAbort=abortCtrl;

  if(apiKey){
    // ── Gemini API 호출 ──
    setShown(resultBox,true);
    resultBox.classList.add('is-empty');
    resultEl.textContent='AI 변환 중...';
    setShown(applyBtn,false);
    setShown(aiLabel,false);

    // ★ Phase 12: 이 요청이 취소됐거나 더 새 요청으로 대체됐으면 결과를 화면에 쓰지 않음
    //   (이전: AbortController를 만들기만 하고 fetch에 넘기지 않아 늦게 도착한 옛 응답이 새 결과를 덮어씀)
    const isStale=()=>abortCtrl.signal.aborted||_smartPatAbort!==abortCtrl;
    try{
      const rx=await _askGeminiForPattern(apiKey, include, exclude, abortCtrl.signal);
      if(isStale()) return;
      if(rx){
        resultEl.textContent=rx;
        resultBox.classList.remove('is-empty');
        setShown(applyBtn,true);
        setShown(aiLabel,true);
      } else {
        resultEl.textContent='(AI가 정규식을 생성하지 못했어요 — 다시 시도하거나 직접 입력)';
        resultBox.classList.add('is-empty');
        setShown(applyBtn,false);
      }
    }catch(e){
      if(e?.name==='AbortError'||isStale()) return;
      const msg=e.message||'';
      if(msg==='model_unavailable'){
        // ★ Phase 12: 모든 모델 404 — 이전에는 'quota_exceeded'로 뭉뚱그려 '할당량 초과'로 잘못 안내
        Toast.warn('사용 가능한 Gemini 모델을 찾지 못했어요 — 내장 변환 로직을 사용해요.');
        _applyLocalPattern(include, resultBox, resultEl, applyBtn, aiLabel);
      } else if(msg==='quota_exceeded'){
        Toast.warn(
          'Gemini API 할당량 초과 — 내장 변환 로직을 사용해요.<br>'+
          '<small class="u-op-80">Free Tier 일일 한도(1,500회/day) 초과 시 내일 초기화돼요.<br>'+
          '오류 메시지에 <b>limit: 0</b>이 포함되면 Google AI Studio 키인지 확인해주세요.</small>'
        );
        _applyLocalPattern(include, resultBox, resultEl, applyBtn, aiLabel);
      } else if(msg.includes('API 키가 올바르지 않아요')){
        setShown(resultBox,true);
        resultBox.classList.remove('is-empty');
        resultEl.textContent=msg;
        setShown(applyBtn,false);
        setShown(aiLabel,false);
      } else {
        // 네트워크 오류 등 → 로컬 fallback
        _applyLocalPattern(include, resultBox, resultEl, applyBtn, aiLabel);
      }
    }
  } else {
    // ── 로컬 로직 fallback ──
    _applyLocalPattern(include, resultBox, resultEl, applyBtn, aiLabel);
  }
}

function _applyLocalPattern(include, resultBox, resultEl, applyBtn, aiLabel){
  const rx=guessPatternFromExample(include);
  setShown(resultBox,true);
  setShown(aiLabel,false);
  if(rx){
    resultEl.textContent=rx;
    resultBox.classList.remove('is-empty');
    setShown(applyBtn,true);
  } else {
    resultEl.textContent='(인식 불가 — 정규식 수정 탭에서 직접 입력)';
    resultBox.classList.add('is-empty');
    setShown(applyBtn,false);
  }
}

// Gemini API 모델 우선순위 목록 (앞부터 시도)
// ★ Phase 12: 서비스 종료 모델 교체 — gemini-2.0-flash(2026-06-01 종료)·gemini-1.5-flash·1.5-flash-8b는
//   모두 404를 반환해 AI 패턴 생성이 항상 실패하고 '할당량 초과'로 잘못 안내되던 문제
//   목록의 모델이 전부 404면 _discoverGeminiModels()가 models.list에서 사용 가능한 Flash 모델을 찾아 이어서 시도
//   (모델 수명 주기: https://ai.google.dev/gemini-api/docs/deprecations)
const GEMINI_MODELS = [
  { id: 'gemini-3.8-flash',      tier: 'primary'   },
  { id: 'gemini-3.5-flash-lite', tier: 'fallback1' },
  { id: 'gemini-3.6-flash',      tier: 'fallback2' },
];
const GEMINI_API_BASE='https://generativelanguage.googleapis.com/v1beta/';

// 모델별 차단 상태 (Infinity = 이 세션에서 사용 안 함: 404·하드 쿼터)
const _geminiModelCooldown = {};
let _geminiDiscovered = null;   // models.list 결과 캐시 (세션 1회)

// ★ Phase 12: 중단 가능한 대기 (재시도 백오프 중 사용자가 입력을 바꾸면 즉시 종료)
function _abortableSleep(ms, signal){
  return new Promise((resolve, reject)=>{
    if(signal?.aborted){ reject(new DOMException('aborted','AbortError')); return; }
    const t=setTimeout(()=>{ signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
    const onAbort=()=>{ clearTimeout(t); reject(new DOMException('aborted','AbortError')); };
    signal?.addEventListener?.('abort', onAbort, {once:true});
  });
}

// ★ Phase 12: models.list에서 generateContent를 지원하는 Flash 계열 모델을 최신 버전 순으로 조회
async function _discoverGeminiModels(apiKey, signal){
  if(_geminiDiscovered) return _geminiDiscovered;
  try{
    const res=await fetch(GEMINI_API_BASE+'models?pageSize=200',{headers:{'x-goog-api-key':apiKey},signal});
    if(!res.ok) return [];
    const data=await res.json();
    const ver=id=>{ const m=id.match(/gemini-(\d+(?:\.\d+)?)/); return m?parseFloat(m[1]):0; };
    _geminiDiscovered=(data?.models||[])
      .filter(m=>(m?.supportedGenerationMethods||[]).includes('generateContent'))
      .map(m=>String(m.name||'').replace(/^models\//,''))
      .filter(id=>/^gemini-[\d.]+-flash(?:-lite)?$/.test(id))
      .sort((a,b)=>ver(b)-ver(a)||a.length-b.length);
    return _geminiDiscovered;
  }catch(e){
    if(e?.name==='AbortError') throw e;
    return [];
  }
}

async function _askGeminiForPattern(apiKey, include, exclude, signal=null){
  // ── 프롬프트 압축 (토큰 절약) ──
  // 조건 설명을 최소화, 한국어 대신 짧은 영문 지시어 사용
  // 기존 ~220자(~55토큰) → ~120자(~30토큰) 절약
  const excPart=exclude?'\nNOT match:\n'+exclude:'';
  const prompt=
    'JS regex for novel chapter titles.\n'+
    'Match:\n'+include+excPart+
    '\nReturn regex only, no flags, no slashes, use ^$.\n'+
    'Example: ^\\d+화(?:\\s*.+)?$';

  // 예시 입력이 너무 길면 앞 3줄만 사용 (과도한 토큰 사용 방지)
  const includeLines=include.split('\n').filter(Boolean);
  const truncatedInclude=includeLines.slice(0,3).join('\n');
  const truncatedPrompt=includeLines.length>3
    ? prompt.replace(include, truncatedInclude+'\n(+'+(includeLines.length-3)+' more)')
    : prompt;

  const body=JSON.stringify({
    contents:[{parts:[{text:truncatedPrompt}]}],
    generationConfig:{temperature:0.1, maxOutputTokens:80} // 200→80: 정규식 1줄만 필요
  });

  // 모델 순서대로 시도 — cooldown 중인 모델 스킵
  // ★ Phase 12: 실패 사유를 모아 최종 오류를 정확히 분류 (모델 없음 / 할당량 / 기타)
  const reasons=[];
  const tryModels=async ids=>{
    for(const modelId of ids){
      if(_geminiModelCooldown[modelId]===Infinity) continue;   // 세션 내 영구 차단된 모델 스킵
      // ★ Phase 12: API 키는 URL(?key=) 대신 헤더로 전송 — 주소창·프록시·로그에 키가 남지 않음
      const url=GEMINI_API_BASE+'models/'+modelId+':generateContent';
      const result=await _geminiRequest(url, body, modelId, 2, apiKey, signal);
      if(result.ok) return result.rx;
      if(result.fatal) throw new Error(result.msg);
      reasons.push(result.msg);
      // quota/error → 다음 모델
    }
    return null;
  };
  let rx=await tryModels(GEMINI_MODELS.map(m=>m.id||m));
  if(rx) return rx;
  // 목록의 모델이 모두 사라졌으면 사용 가능한 모델을 조회해 이어서 시도
  if(reasons.length&&reasons.every(r=>r==='model_not_found')){
    const known=new Set(GEMINI_MODELS.map(m=>m.id||m));
    const found=(await _discoverGeminiModels(apiKey, signal)).filter(id=>!known.has(id)).slice(0,3);
    rx=await tryModels(found);
    if(rx) return rx;
  }
  if(reasons.some(r=>r==='quota_exceeded'||r==='hard_quota')) throw new Error('quota_exceeded');
  if(reasons.length&&reasons.every(r=>r==='model_not_found')) throw new Error('model_unavailable');
  throw new Error(reasons[reasons.length-1]||'gemini_failed');
}

// ── Gemini 단일 요청 (지수 백오프 포함) ──
// maxRetries: 같은 모델을 재시도할 최대 횟수 (429 일시적 RPM 초과 시)
async function _geminiRequest(url, body, modelId, maxRetries=2, apiKey='', signal=null){
  for(let attempt=0; attempt<=maxRetries; attempt++){
    let res;
    try{ res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},body,signal}); }
    catch(e){
      if(e?.name==='AbortError') throw e;   // ★ Phase 12: 사용자 취소는 상위로 전파 (다음 모델 시도 안 함)
      return {ok:false,fatal:false,msg:e.message};
    }

    if(res.ok){
      const data=await res.json();
      const raw=(data?.candidates?.[0]?.content?.parts?.[0]?.text||'').trim();
      const cleaned=raw
        .replace(/```[\w]*/g,'').replace(/```/g,'')
        .replace(/^\/(.+)\/[gimsuy]*$/, '$1')
        .trim();
      if(!cleaned) return {ok:false,fatal:false,msg:'empty'};
      try{ new RegExp(cleaned,'i'); return {ok:true,rx:cleaned}; }
      catch(e){ return {ok:false,fatal:false,msg:'invalid_regex'}; }
    }

    const status=res.status;
    const errBody=await res.json().catch(()=>({}));
    const errMsg=errBody?.error?.message||String(status);
    const violations=errBody?.error?.details
      ?.find(d=>d['@type']?.includes('QuotaFailure'))?.violations||[];

    // 401 / 403: 키 오류 — 즉시 중단 (재시도 불필요)
    // ★ Phase 12: 잘못된 키는 400 INVALID_ARGUMENT(reason API_KEY_INVALID)로도 반환됨
    const isKeyInvalid=status===400&&(/API key/i.test(errMsg)||
      (errBody?.error?.details||[]).some(d=>d?.reason==='API_KEY_INVALID'));
    if(status===401||status===403||isKeyInvalid){
      const hint=errMsg.includes('free_tier')||violations.some(v=>v.quotaId?.includes('FreeTier'))
        ? '\n\nhint: limit:0 오류는 Google AI Studio 키(AIza...)가 아닌\n   Google Cloud API 키를 사용하면 발생해요.\n   https://aistudio.google.com/app/apikey 에서 발급한 키를 사용해주세요.'
        : '';
      return {ok:false,fatal:true,msg:'API 키가 올바르지 않아요.'+hint};
    }

    // 429: quota 초과 분류
    if(status===429){
      // Free Tier limit:0 → 이 모델은 이 프로젝트에서 영구 차단 상태
      // quota violations에 limit:0 확인
      const isHardLimit=errMsg.includes('limit: 0')||
        violations.some(v=>v.quotaId?.includes('FreeTier')&&
          // ★ L-07 FIX: modelId 특수문자 이스케이프 + \s 올바른 정규식 처리
          (()=>{ const safeId=modelId.replace(/[-.*+?^${}()|[\]\\]/g,'\\$&'); return errMsg.match(new RegExp('model:\\s*'+safeId)); })());

      if(isHardLimit){
        // 재시도해도 의미 없음 → 즉시 다음 모델로
        _geminiModelCooldown[modelId]=Infinity; // 이 세션에서 이 모델 사용 안 함
        return {ok:false,fatal:false,msg:'hard_quota',model:modelId};
      }

      // 일시적 RPM 초과 → 지수 백오프 후 재시도
      // API가 알려준 retryDelay 우선, 없으면 지수 백오프
      const retryMatch=errMsg.match(/retry(?:\s*after|\s*in)?\s*([\d.]+)\s*s/i);
      const retryInfoDelay=errBody?.error?.details
        ?.find(d=>d['@type']?.includes('RetryInfo'))?.retryDelay;
      const retryInfoSec=retryInfoDelay?parseFloat(retryInfoDelay.replace('s','')):null;

      const baseWait=retryInfoSec
        ? retryInfoSec*1000                  // API 지정 시간
        : retryMatch
          ? parseFloat(retryMatch[1])*1000   // 메시지 파싱
          : 1000 * Math.pow(2, attempt);     // 지수 백오프: 1s, 2s, 4s

      // Free Tier 일일 한도 초과(RPD)는 재시도 의미 없음 → 다음 모델
      const isDailyLimit=violations.some(v=>v.quotaId?.includes('PerDay'));
      if(isDailyLimit||attempt>=maxRetries){
        return {ok:false,fatal:false,msg:'quota_exceeded',model:modelId};
      }

      const waitMs=Math.min(baseWait, 30000); // 최대 30초 대기
      await _abortableSleep(waitMs, signal);
      continue; // 같은 모델 재시도
    }

    // 404: 모델 없음 → 이 세션에서 다시 시도하지 않고 다음 모델
    if(status===404){
      _geminiModelCooldown[modelId]=Infinity;
      return {ok:false,fatal:false,msg:'model_not_found'};
    }

    // 500/503: 서버 오류 → 짧게 대기 후 재시도
    if(status>=500&&attempt<maxRetries){
      const waitMs=1000*(attempt+1);
      await _abortableSleep(waitMs, signal);
      continue;
    }

    return {ok:false,fatal:false,msg:errMsg};
  }
  return {ok:false,fatal:false,msg:'max_retries_exceeded'};
}

function applySmartPat(){
  const rx=document.getElementById('smartPatResult')?.textContent;
  if(!rx||rx.startsWith('(')) return;
  document.getElementById('pattern').value=rx;
  clearChipSelection('patHelper');
  document.getElementById('smartPatInput').value='';
  document.getElementById('smartPatExclude').value='';
  setShown(document.getElementById('smartPatResultBox'),false);
  previewToc();
}

// 예시 문자열에서 정규식 추론
function guessPatternFromExample(ex){
  // ── 1. Zero-padded 숫자 + 공백2개 이상 + 제목 (예: 00001  제로 코드...)
  if(/^\d{3,6}\s{2,}/.test(ex)){
    const m=ex.match(/^(\d+)\s{2,}/);
    const digits=m[1].length;
    // 고정 자릿수라면 정확히 N자리, 아니면 \d+ 사용
    const numPat=m[1].startsWith('0')
      ? `\\d{${digits}}`   // zero-padded → 고정 자릿수
      : '\\d+';
    return `^${numPat}\\s{2,}.+$`;
  }

  // ── 2. [EP.001] / [EP.1] / [ep.12]
  if(/^\[(?:EP|Ep|ep)\.\d+\]/.test(ex))
    return '^\\[(?:EP|Ep|ep)\\.\\d+\\](?:\\s*.+)?$';

  // ── 3. [Prologue] / [Epilogue] / [Side Story] 등 대괄호 영문 단어
  if(/^\[[A-Za-z가-힣]/.test(ex)&&/\]/.test(ex)){
    if(!/\d/.test(ex))
      return '^\\[(?:Prologue|Epilogue|Side|Extra|프롤로그|에필로그|외전)(?:\\s*.+)?\\](?:\\s*.+)?$';
    const inner=ex.replace(/^\[/,'').replace(/\].*$/,'').trim();
    const prefix=inner.replace(/\d+.*$/,'').trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return '^\\['+prefix+'\\d+\\](?:\\s*.+)?$';
  }

  // ── 4. N화 / 제N화 / #N화
  if(/^#?(?:제\s*)?\d+\s*화/.test(ex))
    return '^#?(?:제\\s*)?\\d+\\s*화(?:\\s*.+)?$';

  // ── 5. 소설명+N화 (예: EX급 마법사의 귀환 001화) — N화보다 앞에 검사
  if(/^.{2,30}\s+\d+화/.test(ex)){
    const prefix=ex.replace(/\s+\d+화.*$/,'').trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return '^'+prefix+'\\s+\\d+화(?:\\s*.+)?$';
  }

  // ── 6. N. 제목 (숫자+점+공백)
  if(/^\d+\.\s+/.test(ex))
    return '^\\d+\\.\\s+.{1,60}$';

  // ── 7. Chapter N / Part N / Ch N
  if(/^(?:chapter|part|ch)\s*\d+/i.test(ex))
    return '^(?:chapter|part|ch)\\s*\\d+(?:\\s*.+)?$';

  // ── 8. #N. 제목
  if(/^#\d+\.\s+/.test(ex))
    return '^#\\d+\\.\\s+.{1,60}$';

  // ── 9. 숫자만 한 줄
  if(/^\d+$/.test(ex))
    return '^\\d+$';

  // ── 10. 프롤로그/에필로그류
  if(/^(?:프롤로그|에필로그|외전|후일담|prologue|epilogue)/i.test(ex))
    return '^(?:프롤로그|에필로그|외전|후일담|prologue|epilogue)(?:\\s*.+)?$';

  // ── 11. 소설(숫자) → 제목 (N)
  if(/\(\d+\)\s*$/.test(ex))
    return '^.{1,60}\\s*\\(\\d+\\)\\s*$';

  // ── 12. 숫자 + 공백1개 이상 + 제목 (일반형 — 위에서 미처리된 경우)
  if(/^\d+\s+\S/.test(ex)){
    const m=ex.match(/^(\d+)\s+/);
    const numPat=m[1].startsWith('0')&&m[1].length>1?`\\d{${m[1].length}}`:'\\d+';
    return `^${numPat}\\s+.+$`;
  }

  return null;
}

// ── 빠른 선택 칩 → 패턴 적용 ──
function applySelectedChips(){
  const sel=_chipSelected['patHelper'];
  if(!sel||!sel.size){Toast.warn('빠른 선택에서 패턴을 먼저 선택해주세요.');return;}
  const combined=buildCombinedPat(sel);
  document.getElementById('pattern').value=combined;
  previewToc();
}

// ══════════════════════════════════════════
// 🕘 Module: History (IndexedDB 영속화)
// ══════════════════════════════════════════
// blob은 메모리, 메타만 localStorage에 저장
// ══════════════════════════════════════════
// 히스토리 — IndexedDB 영속화
// 세션 만료 없이 새로고침 후에도 재다운로드 가능 (최대 20건)
// ══════════════════════════════════════════
const HIST_DB_NAME='novelepub_hist', HIST_DB_VER=1, HIST_STORE='blobs';
let _histDB=null;

function openHistDB(){
  if(_histDB) return Promise.resolve(_histDB);
  return new Promise((res,rej)=>{
    const req=indexedDB.open(HIST_DB_NAME,HIST_DB_VER);
    req.onupgradeneeded=e=>{
      const db=e.target.result;
      if(!db.objectStoreNames.contains(HIST_STORE)) db.createObjectStore(HIST_STORE);
      // ★ L-10: 다른 탭에서 버전 업 요청 시 현재 연결 닫기
      db.onversionchange=()=>{ db.close(); _histDB=null; };
    };
    req.onsuccess=e=>{
      _histDB=e.target.result;
      // ★ L-10: 연결 후에도 versionchange 핸들러 등록
      _histDB.onversionchange=()=>{ _histDB.close(); _histDB=null; };
      res(_histDB);
    };
    req.onerror=()=>rej(req.error);
    // ★ L-10 FIX: onblocked 핸들러 추가 — 다른 탭이 DB를 열고 있으면 reject
    req.onblocked=()=>{
      console.warn('NovelEPUB: IDB open blocked by another tab');
      rej(new Error('IDB blocked by another tab'));
    };
  });
}
// ★ Phase 10: return await — 이전엔 try 안에서 Promise를 그대로 반환해 reject가 catch되지 않았고,
//   저장 공간 초과(QuotaExceededError)는 transaction 'abort'로만 통지되는데 onabort가 없어 Promise가 영원히 대기
//   반환: 성공 true / 실패 false (예외를 던지지 않음)
async function idbSet(key,val){
  try{
    const db=await openHistDB();
    await new Promise((res,rej)=>{
      const tx=db.transaction(HIST_STORE,'readwrite');
      tx.objectStore(HIST_STORE).put(val,key);
      tx.oncomplete=()=>res();
      tx.onerror=()=>rej(tx.error);
      tx.onabort=()=>rej(tx.error||new Error('IndexedDB 트랜잭션 중단'));
    });
    return true;
  }catch(e){
    console.warn('[idbSet] 저장 실패:', e?.name||e);
    return false;
  }
}
async function idbGet(key){
  try{
    const db=await openHistDB();
    return await new Promise((res,rej)=>{
      const tx=db.transaction(HIST_STORE,'readonly');
      const req=tx.objectStore(HIST_STORE).get(key);
      req.onsuccess=()=>res((req.result!=null?req.result:null));
      req.onerror=()=>rej(req.error);
      tx.onabort=()=>rej(tx.error||new Error('IndexedDB 트랜잭션 중단'));
    });
  }catch(e){return null;}
}
// 키 존재 여부만 확인 (Blob 본체를 꺼내지 않음 — 히스토리 목록 렌더링용)
async function idbHas(key){
  try{
    const db=await openHistDB();
    return await new Promise((res,rej)=>{
      const tx=db.transaction(HIST_STORE,'readonly');
      const req=tx.objectStore(HIST_STORE).count(key);
      req.onsuccess=()=>res(req.result>0);
      req.onerror=()=>rej(req.error);
    });
  }catch(e){return false;}
}
async function idbDel(key){
  try{
    const db=await openHistDB();
    await new Promise((res,rej)=>{
      const tx=db.transaction(HIST_STORE,'readwrite');
      tx.objectStore(HIST_STORE).delete(key);
      tx.oncomplete=()=>res();
      tx.onerror=()=>rej(tx.error);
      tx.onabort=()=>rej(tx.error||new Error('IndexedDB 트랜잭션 중단'));
    });
  }catch(e){}
}
async function idbClear(){
  try{
    const db=await openHistDB();
    return new Promise((res,rej)=>{
      const tx=db.transaction(HIST_STORE,'readwrite');
      tx.objectStore(HIST_STORE).clear();
      tx.oncomplete=res; tx.onerror=()=>rej(tx.error);
    });
  }catch(e){}
}

async function saveHistory(entry){
  const key='hist_'+(typeof genUID==='function'?genUID():Date.now()+'_'+Math.random().toString(36).slice(2));
  // ★ Phase 10: 파일 저장 실패(저장 공간 부족 등)는 안내만 — 기록 메타는 남기고 다운로드 버튼은 '파일 없음'으로 표시됨
  // ★ Phase 15: 스트리밍 저장(blob 없음)은 파일 없이 기록만 — 사용자가 고른 위치에 이미 저장됨
  const stored=entry.blob?await idbSet(key, entry.blob):true;
  if(!stored&&typeof Toast!=='undefined') Toast.warn('변환 기록에 EPUB 파일을 저장하지 못했어요 (브라우저 저장 공간 부족). 변환 결과는 정상이에요.',5000);
  let metas=loadHistMetas();
  metas.unshift({key,title:entry.title,author:entry.author,chapterCount:entry.chapterCount,
    sizeMB:entry.sizeMB,elapsed:entry.elapsed,date:entry.date,name:entry.name});
  if(metas.length>20){
    metas.slice(20).forEach(m=>idbDel(m.key));
    metas=metas.slice(0,20);
  }
  try{localStorage.setItem('epub_history',JSON.stringify(metas));}catch(e){}
}
function loadHistMetas(){
  try{return JSON.parse(localStorage.getItem('epub_history')||'[]');}catch(e){return [];}
}
async function renderHistory(){
  const c=document.getElementById('histList'); if(!c) return;
  let metas=loadHistMetas();
  if(!metas.length){
    c.innerHTML='<div class="hist-empty">'+icon('inbox')+' 아직 변환 기록이 없어요.<br>TXT→EPUB 탭에서 변환하면 여기에 저장돼요.</div>';
    return;
  }

  // ★ ADD-07: 별표 상태 로드
  let _starred = {};
  try{ _starred = JSON.parse(localStorage.getItem('novelepub_hist_starred')||'{}'); }catch(e){}

  // ★ B-05: 정렬 옵션 적용
  const sortKey = document.getElementById('histSortSel')?.value || 'newest';
  if(sortKey==='oldest')      metas=[...metas].reverse();
  else if(sortKey==='size')   metas=[...metas].sort((a,b)=>parseFloat(b.sizeMB)-parseFloat(a.sizeMB));
  else if(sortKey==='chapters') metas=[...metas].sort((a,b)=>b.chapterCount-a.chapterCount);

  // ★ ADD-07: 별표 항목 상단 고정
  metas = [
    ...metas.filter(m=>_starred[m.key]),
    ...metas.filter(m=>!_starred[m.key]),
  ];

  c.innerHTML='<div class="u-ta-center u-p-12-0 u-fs-xs u-text2">로딩 중...</div>';
  // ★ Phase 10: 존재 여부만 count로 확인 (이전: 기록 20개의 EPUB Blob을 모두 꺼냄)
  const blobExists=await Promise.all(metas.map(m=>idbHas(m.key)));
  c.innerHTML='';

  // ★ 이전 변환 대비 비교 배지 생성
  function _compareBadge(cur, prev){
    if(!prev) return '';
    const parts=[];
    const chDiff=cur.chapterCount-prev.chapterCount;
    if(chDiff!==0){
      const sign=chDiff>0?'+':'';
      const colorCls=chDiff>0?'u-green':'u-accent';   // ★ Phase 20: 색은 고정 토큰 클래스
      parts.push(`<span class="u-fw-600 ${colorCls}">${sign}${chDiff}화</span>`);
    }
    const sizeDiff=(parseFloat(cur.sizeMB)-parseFloat(prev.sizeMB)).toFixed(1);
    if(Math.abs(parseFloat(sizeDiff))>=0.1){
      const sign=parseFloat(sizeDiff)>0?'+':'';
      parts.push(`<span class="u-text2">${sign}${sizeDiff}MB</span>`);
    }
    if(!parts.length) return '';
    return `<span class="hist-compare-badge" title="이전 변환 대비">${parts.join(' / ')}</span>`;
  }

  // 같은 제목 기준으로 이전 변환 찾기
  metas.forEach((m,idx)=>{
    const row=document.createElement('div');
    const isStarred = !!_starred[m.key];
    row.className='hist-item'+(isStarred?' starred-item':'');
    const hasBlob=blobExists[idx];
    // 같은 제목의 이전 기록 찾기 (현재 항목 제외, 오래된 순 첫 번째)
    const prevSameTitle=metas.slice(idx+1).find(p=>p.title===m.title);
    const compareBadge=_compareBadge(m, prevSameTitle);

    // ★ ADD-07: 별표 버튼
    const starBtn = document.createElement('button');
    starBtn.className = 'hist-star' + (isStarred?' starred':'');
    starBtn.title = isStarred ? '별표 해제' : '별표 (상단 고정)';
    starBtn.textContent = isStarred ? '★' : '☆';
    starBtn.addEventListener('click', e=>{
      e.stopPropagation();
      if(_starred[m.key]) delete _starred[m.key];
      else _starred[m.key] = true;
      try{ localStorage.setItem('novelepub_hist_starred', JSON.stringify(_starred)); }catch(ex){}
      renderHistory();
    });

    // ★ XSS 방지: IndexedDB에서 읽어온 메타 데이터 전체 이스케이프
    // m.title/author는 이미 escHtml, m.date/chapterCount 등 숫자도 방어적 처리
    const safeDate       = escHtml(String(m.date||''));
    const safeChCount    = escHtml(String(m.chapterCount||''));
    const safeSizeMB     = escHtml(String(m.sizeMB||''));
    const safeElapsed    = escHtml(String(m.elapsed||''));
    const safeKey        = escAttr(String(m.key||''));
    const safeName       = escAttr(String(m.name||''));
    // compareBadge는 내부 로직이 생성한 HTML — 이미 escHtml 처리된 상태
    row.innerHTML=  // safe-html: safe* 값은 바로 위에서 escHtml/escAttr 처리
      '<div class="hist-thumb">'+icon('book')+'</div>'+
      '<div class="hist-info">'+
        '<div class="hist-title">'+escHtml(m.title)+(m.author?'<span class="u-fw-400 u-text2 u-fs-xs"> / '+escHtml(m.author)+'</span>':'')+(compareBadge?' '+compareBadge:'')+'</div>'+
        '<div class="hist-meta">'+safeDate+' · '+safeChCount+'화 · '+safeSizeMB+'MB · '+safeElapsed+'초</div>'+
      '</div>'+
      (hasBlob
        ?'<button class="btn btn-green btn-sm" data-action="histDownload" data-key="'+safeKey+'" data-name="'+safeName+'">'+icon('download')+' 다운로드</button>'
        :'<span class="u-fs-xs u-text2 u-nowrap">파일 없음</span>')+
      '<button class="hist-del" data-action="deleteHistory" data-key="'+safeKey+'" title="기록 삭제">✕</button>';
    row.insertBefore(starBtn, row.firstChild);
    c.appendChild(row);
  });
}
async function histDownload(key,name){
  const blob=await idbGet(key);
  if(!blob){
    document.querySelectorAll('.hist-item').forEach(row=>{
      if(row.innerHTML.includes(key)){
        const btn=row.querySelector('.btn-green');
        if(btn){btn.textContent='파일 없음';btn.disabled=true;}
      }
    });
    return;
  }
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function deleteHistory(key){
  await idbDel(key);
  let metas=loadHistMetas().filter(m=>m.key!==key);
  try{localStorage.setItem('epub_history',JSON.stringify(metas));}catch(e){}
  renderHistory();
}
async function clearAllHistory(){
  if(!await Toast.confirm('모든 변환 기록을 삭제할까요?')) return;
  await idbClear();
  try{localStorage.removeItem('epub_history');}catch(e){}
  renderHistory();
}
const SETTINGS_SCHEMA_VERSION = 3;

// ★ U-18: 구버전 설정 JSON 마이그레이션 함수
function _migrateSettings(data){
  const ver = parseInt(data._version) || 1;
  // v1 → v2: 단일 key 구조에서 novelepub_ prefix 키 구조로 전환
  if(ver < 2){
    if(data.cssFont)       { try{ const d=JSON.parse(localStorage.getItem('novelepub_css')||'{}'); d.cssFont=data.cssFont; data.novelepub_css=JSON.stringify(d); }catch(e){} }
    if(data.optItalic!==undefined){ try{ const d=JSON.parse(localStorage.getItem('novelepub_extras')||'{}'); d.optItalic=data.optItalic; data.novelepub_extras=JSON.stringify(d); }catch(e){} }
  }
  // v2 → v3: _exported 필드 추가 (자동 처리됨, 별도 마이그 불필요)
  return data;
}

function exportSettings(){
  // ★ BUG-15 수정: API 키(*_api*) 포함 항목 제외, epub_css/epub_extra 추가
  const EXPORT_KEYS = [
    'novelepub_css','novelepub_extras','novelepub_prefs',
    'novelepub_susp_threshold','novelepub_skin','novelepub_theme',
    'novelepub_css_presets',
    'epub_css','epub_extra',
  ];
  // ★ U-18: 버전 및 내보낸 날짜 포함
  const data = { _version: SETTINGS_SCHEMA_VERSION, _exported: new Date().toISOString() };
  EXPORT_KEYS.forEach(k => {
    // API 키가 포함된 키는 제외
    if(k.includes('_api') || k.includes('api_')) return;
    try{ const v = localStorage.getItem(k); if(v !== null) data[k] = v; }catch(e){}
  });
  const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = 'novelepub-settings-' + new Date().toISOString().slice(0,10) + '.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
  Toast.success('설정을 JSON 파일로 내보냈어요.');
}

function importSettingsBtn(){
  document.getElementById('settingsImportIn')?.click();
}

// settingsImportIn onchange는 DOMContentLoaded 후 연결
document.addEventListener('DOMContentLoaded', ()=>{
  document.getElementById('settingsImportIn')?.addEventListener('change', async e=>{
    const file = e.target.files?.[0];
    if(!file) return;
    try{
      const text = await file.text();
      let data = JSON.parse(text);
      if(!data._version) throw new Error('유효하지 않은 설정 파일이에요.');
      // ★ U-18: 구버전 JSON 마이그레이션
      data = _migrateSettings(data);
      let count = 0;
      Object.keys(data).forEach(k=>{
        if(k.startsWith('_')) return;
        try{ localStorage.setItem(k, data[k]); count++; }catch(ex){}
      });
      e.target.value = '';
      Toast.success(`설정 ${count}개를 불러왔어요. 페이지를 새로고침하면 완전히 적용돼요.`);
      // 즉시 적용 가능한 것만 적용
      loadCssSettings&&loadCssSettings();
      loadExtraSettings&&loadExtraSettings();
      updateSettingsSummary&&updateSettingsSummary();
      updateMiniReader&&updateMiniReader();
    }catch(err){
      Toast.error('설정 파일 가져오기 실패: ' + (err.message||'알 수 없는 오류'));
    }
  });
});

// ══════════════════════════════════════════
// ★ ADD-09: 표지 자동 생성 (Canvas 기반)
// ══════════════════════════════════════════
// generateTextCover는 이미 main.js에 구현되어 있으면 그걸 사용
// 없으면 아래 기본 구현 사용
if(typeof generateTextCover === 'undefined'){
  window.generateTextCover = async function(title, author, preset=0){
    const gradients = [
      ['#2d1f14','#5a3a22'],  // 0: 워밍 브라운
      ['#0a1628','#1a3a5c'],  // 1: 딥 네이비
      ['#1a2810','#3a5a1a'],  // 2: 포레스트 그린
    ];
    const [c1,c2] = gradients[preset % gradients.length];
    const W=300, H=450;
    const canvas = document.createElement('canvas');
    canvas.width=W; canvas.height=H;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0,0,W,H);
    grad.addColorStop(0, c1); grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,W,H);
    // 장식선
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(20,20); ctx.lineTo(W-20,20);
    ctx.lineTo(W-20,H-20); ctx.lineTo(20,H-20); ctx.closePath(); ctx.stroke();
    // 제목
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.min(28, Math.floor(W*0.08))}px 'Noto Serif KR', serif`;
    ctx.textAlign = 'center';
    const maxW = W-60;
    // 긴 제목 자동 줄바꿈
    const words = [...title];
    let line='', lines=[], y=H*0.42;
    for(const ch of words){
      const test=line+ch;
      if(ctx.measureText(test).width > maxW && line){
        lines.push(line); line=ch;
      } else { line=test; }
    }
    if(line) lines.push(line);
    const lineH = 38;
    const startY = y - ((lines.length-1)*lineH)/2;
    lines.forEach((l,i)=>ctx.fillText(l, W/2, startY + i*lineH));
    // 작가명
    if(author){
      ctx.font = `${Math.min(18,Math.floor(W*0.056))}px 'Noto Serif KR', serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText(author, W/2, startY + lines.length*lineH + 20);
    }
    return new Promise(res=>canvas.toBlob(b=>res(b), 'image/jpeg', 0.92));
  };
}

// ══════════════════════════════════════════
// ★ ADD-10: 변환 완료 브라우저 알림
// ══════════════════════════════════════════
const _notifKey = 'novelepub_notification';

function _initNotifStatus(){
  const chk   = document.getElementById('optNotification');
  const status= document.getElementById('notifStatus');
  if(!chk||!status) return;
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const saved = localStorage.getItem(_notifKey) === 'true';
  if(perm === 'unsupported'){
    status.textContent = '미지원 브라우저';
    chk.disabled = true; return;
  }
  if(perm === 'granted'){
    status.textContent = '허용됨'; status.className = 'granted';
    chk.checked = saved;
  } else if(perm === 'denied'){
    status.textContent = '차단됨'; status.className = 'denied';
    chk.checked = false; chk.disabled = true;
  } else {
    status.textContent = '미설정';
    chk.checked = false;
  }
}

document.addEventListener('DOMContentLoaded', ()=>{
  _initNotifStatus();
});

function _sendConvertNotif(title, chapterCount){
  try{
    const enabled = localStorage.getItem(_notifKey) === 'true';
    if(!enabled) return;
    if(typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    // ★ BUG-20 수정: visibilityState + hasFocus() 모두 체크
    if(document.visibilityState === 'visible' && document.hasFocus()) return;
    new Notification('NovelEPUB 변환 완료', {
      body: `"${title}" (${chapterCount}화) EPUB 생성 완료`,
      icon: 'icons/icon-192.png',   // ★ Phase 32: 이모지 그림 대신 앱 아이콘
    });
  }catch(e){}
}

// ★ Phase 39: 일괄 변환 완료 알림 — 단일 변환 알림과 같은 조건(설정 켬 · 권한 · 탭이 뒤에 있을 때)
function _sendBatchNotif(ok, total){
  try{
    if(localStorage.getItem(_notifKey) !== 'true') return;
    if(typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if(document.visibilityState === 'visible' && document.hasFocus()) return;
    new Notification('NovelEPUB 일괄 변환 완료', {
      body: ok===total ? `EPUB ${ok}개 생성 완료` : `EPUB ${ok}/${total}개 생성 · 실패 ${total-ok}개`,
      icon: 'icons/icon-192.png',
    });
  }catch(e){}
}

// ══════════════════════════════════════════
// 🔤 Module: CustomFont (커스텀 폰트 로드)
// ══════════════════════════════════════════
let customFontName='', customFontFace='';

// ★ Phase 12: 폰트 확장자 → 표준 MIME(RFC 8081) + CSS @font-face format() 키워드
//   (이전: format("ttf")/format("otf") — 브라우저·리더기가 모르는 값이라 src 전체가 무시됨,
//    MIME도 비표준 font/truetype·font/opentype)
const _FONT_FORMATS={
  ttf:  {mime:'font/ttf',   fmt:'truetype'},
  otf:  {mime:'font/otf',   fmt:'opentype'},
  woff: {mime:'font/woff',  fmt:'woff'},
  woff2:{mime:'font/woff2', fmt:'woff2'},
};

// ★ Phase 12: 바이트 → base64 — 청크 크기를 3의 배수로 고정
//   (이전: 8192바이트 청크마다 btoa → 8192는 3의 배수가 아니라 청크 끝마다 '=' 패딩이 문자열 중간에 끼어
//    base64 전체가 손상 → 8KB 넘는 모든 폰트가 EPUB·미리보기에서 로드 실패)
const _B64_CHUNK=3*2730;   // 8190바이트 — fromCharCode 인자 수 한도(스택) 안쪽 + 3의 배수
function _bytesToBase64(bytes){
  const parts=[];
  for(let i=0;i<bytes.length;i+=_B64_CHUNK){
    parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i,i+_B64_CHUNK))));
  }
  return parts.join('');
}

// ★ Phase 12: 저장된 @font-face 검증 — 이전 버전이 만든 손상 데이터(중간 '=' 패딩·잘못된 format) 감지
function _isValidFontFace(face){
  if(typeof face!=='string'||!face) return false;
  const m=face.match(/base64,([A-Za-z0-9+/=]+)"\) format\("([a-z0-9]+)"\)/);
  if(!m) return false;
  const b64=m[1], fmt=m[2];
  if(!Object.values(_FONT_FORMATS).some(v=>v.fmt===fmt)) return false;
  if(b64.length%4!==0) return false;
  const pad=b64.indexOf('=');
  return pad===-1||pad>=b64.length-2;
}

// ★ Phase 12: CSS 문자열("...")·font-family 값에 안전한 폰트 이름 (따옴표·역슬래시·제어문자 제거)
function _safeFontName(name){
  return String(name||'').replace(/["\\\u0000-\u001f<>]/g,'').trim().slice(0,80)||'CustomFont';
}

async function handleCustomFont(files){
  const f=files?.[0];if(!f)return;
  const ext=f.name.split('.').pop().toLowerCase();
  const fontInfo=_FONT_FORMATS[ext];
  if(!fontInfo){
    Toast.warn('지원하지 않는 폰트 형식이에요. (TTF · OTF · WOFF · WOFF2)');
    return;
  }
  const fontName=_safeFontName(f.name.replace(/\.[^.]+$/,''));
  customFontName=fontName;
  const ab=await fileToAB(f);
  const bytes=new Uint8Array(ab);
  let b64=_bytesToBase64(bytes);
  const mime=fontInfo.mime;
  // ★ S-02: 이전 customFontFace(data-URL)가 있으면 새 값으로 덮어쓰기 전 명시적 초기화
  // data-URL은 ObjectURL이 아니므로 revokeObjectURL 불필요
  // 단, 대형 문자열이 메모리에 중복으로 잠기지 않도록 이전 참조를 null 처리 후 교체
  customFontFace = null;
  // ★ S-03: base64 인코딩 후 Uint8Array/ArrayBuffer 참조 즉시 해제 → GC 수거 유도
  // 커스텀 폰트 파일은 수 MB가 될 수 있음 — b64 변환 후 원본 버퍼 불필요
  bytes.fill(0); // 메모리 내용 초기화 (보안 + GC 힌트)
  customFontFace='@font-face{font-family:"'+fontName+'";src:url("data:'+mime+';base64,'+b64+'") format("'+fontInfo.fmt+'");}\n';
  b64 = null; // ★ 이제 b64 문자열도 customFontFace에 이미 포함됨 — 중복 참조 해제
  SettingsDB.set('customFontFace', customFontFace).catch(()=>{});
  SettingsDB.set('customFontName', customFontName).catch(()=>{});
  const opt=document.getElementById('customFontOpt');
  if(opt){opt.textContent=fontName;setShown(opt,true);opt.value='"'+fontName+'",serif';}
  const cfEl=document.getElementById('cssFont');if(cfEl)cfEl.value='"'+fontName+'",serif';
  const fontInfoEl=document.getElementById('fontInfo');if(fontInfoEl)fontInfoEl.textContent=f.name+' ('+(ab.byteLength/1024).toFixed(0)+'KB)';
  const fontDropEl=document.getElementById('fontDrop');if(fontDropEl)fontDropEl.classList.add('ok');
  typeof updateCssPreview==='function'&&updateCssPreview();
  typeof saveCssSettings==='function'&&saveCssSettings();
  typeof updateSettingsSummary==='function'&&updateSettingsSummary();
}
function setSkin(skinName){
  const skins = ['terracotta','indigo','forest'];
  const d = document.documentElement;
  if(skinName==='terracotta') d.removeAttribute('data-skin');
  else d.setAttribute('data-skin', skinName);
  // 스와치 active 상태 갱신
  skins.forEach(s=>{
    const sw = document.getElementById('skin-'+s);
    if(sw) sw.classList.toggle('active', s===skinName);
  });
  // ★ 헤더 그림자는 style.css의 [data-skin] .hdr 규칙이 담당 (하드코딩 제거)
  try{ localStorage.setItem('novelepub_skin', skinName); }catch(e){}
}
function initSkin(){
  try{
    const saved = localStorage.getItem('novelepub_skin')||'terracotta';
    setSkin(saved);
  }catch(e){}
}

// (setupSwipe는 ui-state.js에서 관리)
