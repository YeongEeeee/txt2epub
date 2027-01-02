// ════════════════════════════════════════════════
// ui-state.js — UI 상태 관리, 이벤트 바인딩, 공통 렌더링
// NovelEPUB | TXT → EPUB3
//
// 의존성: core.js, settings.js, parser.js (일부 함수)
// ════════════════════════════════════════════════

/* global Toast, EventBus, EventDelegate, StateManager,
   S, B, E, EI, _sStore, _bStore, _eStore, _eiStore,
   yieldToMain, RecoverableError, genUID, PAT_PRESETS,
   saveCssSettings, saveExtraSettings, loadCssSettings, loadExtraSettings,
   loadApiSettings, saveApiSettings, buildFontDropdown, loadUserPrefs,
   saveUserPrefs, updateFontPreview, renderCssPresetList, initSkin,
   handleCustomFont, _initNotifStatus, _notifKey,
   escHtml, previewToc, splitChapters, bestPat,
   fileToText, sampleLines */

'use strict';

// ── CSS 변수 읽기 헬퍼
// getCssVar — epub-gen.js에 정의 (먼저 로드되는 파일에 canonical 버전 유지)
// function getCssVar(name) → epub-gen.js:31

// ══════════════════════════════════════════
// 🌙 Module: Theme (다크모드)
// ══════════════════════════════════════════
function toggleTheme(){
  const d=document.documentElement;
  const isDark=d.getAttribute('data-theme')==='dark';
  const next=isDark?'light':'dark';
  d.setAttribute('data-theme',next);
  const _tb=document.getElementById('themeBtn');
  if(_tb){
    _tb.classList.add('theme-anim');
    setTimeout(()=>{ _setThemeIcon(_tb,next); _tb.classList.remove('theme-anim'); },250);
  }
  try{ localStorage.setItem('novelepub_theme',next); }catch(e){}
}

// ★ Phase 32: 테마 버튼 아이콘 단일 경로 — 다크면 해(라이트로 전환), 라이트면 달 (이모지 대신 선형 아이콘)
function _setThemeIcon(btn, theme){
  if(!btn) return;
  let span=btn.querySelector('.ibtn-icon');
  if(!span){ span=document.createElement('span'); span.className='ibtn-icon'; btn.replaceChildren(span); }
  span.innerHTML=icon(theme==='dark'?'sun':'moon');   // safe-html: icon()은 고정 SVG 마크업
}

function initTheme(){
  let theme=null;
  try{ theme=localStorage.getItem('novelepub_theme'); }catch(e){}
  if(!theme){
    theme=window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';
  }
  document.documentElement.setAttribute('data-theme',theme);
  _setThemeIcon(document.getElementById('themeBtn'), theme);
  window.matchMedia('(prefers-color-scheme:dark)').addEventListener('change',e=>{
    try{
      const saved=localStorage.getItem('novelepub_theme');
      if(!saved){
        const t=e.matches?'dark':'light';
        document.documentElement.setAttribute('data-theme',t);
        _setThemeIcon(document.getElementById('themeBtn'), t);
      }
    }catch(ex){}
  });
}

// ══════════════════════════════════════════
// 🎨 Module: CssPreview (미리보기 업데이트)
// ══════════════════════════════════════════
function updateCssPreview(){
  const _el=id=>document.getElementById(id);
  syncPadSummary();
  const p=_el('cssPreview'); if(!p) return;
  const font=_el('cssFont')?.value||'"Noto Serif KR",serif';
  const line=_el('cssLine')?.value||'1.9';
  const size=_el('cssFontSize')?.value||'1em';
  const padTop   =_el('cssPadTop')?.value   ||'1.5';
  const padBottom=_el('cssPadBottom')?.value||'1.5';
  const padLeft  =_el('cssPadLeft')?.value  ||'1.8';
  const padRight =_el('cssPadRight')?.value ||'1.8';
  const paddingVal=`${padTop}em ${padRight}em ${padBottom}em ${padLeft}em`;
  const textColor=_el('cssTextColor')?.value||'';
  const bgColor  =_el('cssBgColor')?.value  ||'';
  const align=document.querySelector('input[name="cssAlign"]:checked')?.value||'justify';
  const titleStyle=document.querySelector('input[name="cssTitleStyle"]:checked')?.value||'center';
  p.style.cssText=`font-family:${font};line-height:${line};font-size:${size};padding:${paddingVal};${textColor?'color:'+textColor+';':''}${bgColor?'background:'+bgColor+';':''}text-align:${align};border-radius:var(--radius-sm)`;
  const te=_el('cssPreviewTitle');
  if(te){
    // ★ Phase 32: 제목 꾸밈 6속성 인라인 대입 → data-title-style + style.css #cssPreviewTitle[data-title-style]
    te.dataset.titleStyle=titleStyle||'center';
  }
}

// ★ Phase 16: 미니 리더 기기 프레임 (폰·태블릿·6인치 전자잉크) — 이 브라우저에서만 기억
const _READER_DEVICES=['','phone','tablet','eink'];
function setReaderDevice(dev){
  const d=_READER_DEVICES.includes(dev)?dev:'';
  const preview=document.getElementById('miniReaderPreview');
  if(preview){
    _READER_DEVICES.filter(Boolean).forEach(k=>preview.classList.remove('dev-'+k));
    if(d) preview.classList.add('dev-'+d);
  }
  // ★ Phase 34: EPUB 미리보기 창의 기기 틀도 같은 상태
  const pvDev=document.getElementById('previewDevice');
  if(pvDev){ _READER_DEVICES.filter(Boolean).forEach(k=>pvDev.classList.remove('dev-'+k)); if(d) pvDev.classList.add('dev-'+d); }
  document.querySelectorAll('.reader-device-btn').forEach(b=>{
    const on=(b.dataset.device||'')===d;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  try{ localStorage.setItem('novelepub_reader_device', d); }catch(e){}
  updateMiniReader();
}

// ── 미니 리더 실시간 반영 ──
function updateMiniReader(){
  const preview=document.getElementById('miniReaderPreview');
  const title=document.getElementById('miniReaderTitle');
  const body=document.getElementById('miniReaderBody');
  const meta=document.getElementById('miniReaderMeta');
  if(!preview) return;
  const font=document.getElementById('cssFont')?.value||'"Noto Serif KR",serif';
  const lineH=document.getElementById('cssLine')?.value||'1.9';
  const fontSize=document.getElementById('cssFontSize')?.value||'1em';
  const bgColor=document.getElementById('cssBgColor')?.value||'#fdf8f3';
  const txColor=document.getElementById('cssTextColor')?.value||'#2d1f14';
  preview.style.fontFamily=font;
  preview.style.lineHeight=lineH;
  preview.style.fontSize=fontSize;
  preview.style.background=bgColor;
  preview.style.color=txColor;
  // ★ Phase 16: 기기 프레임에서는 EPUB 여백 설정도 반영 (실제 화면 안의 글 영역)
  if(/\bdev-/.test(preview.className)){
    const em=id=>{ const v=parseFloat(document.getElementById(id)?.value); return Number.isFinite(v)?(v*0.6)+'em':''; };
    preview.style.padding=[em('cssPadTop'),em('cssPadRight'),em('cssPadBottom'),em('cssPadLeft')].map(v=>v||'1em').join(' ');
  }else{
    preview.style.padding='';
  }
  const toc=typeof S!=='undefined'&&S.tocItems?S.tocItems.filter(t=>t.enabled):[];
  if(toc.length>0&&title&&body){
    title.textContent=toc[0].title||'1화';
    // ★ Phase 10: 목차 항목은 본문 문자열 대신 원문 줄 범위를 가리킴 → 필요한 앞부분만 읽기
    const previewText=(typeof _tocItemText==='function'?_tocItemText(toc[0],200):'').replace(/\n{2,}/g,'\n').trim();
    if(previewText){
      const _esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      body.innerHTML=_esc(previewText)
        .replace(/^—\s/gm,'<em>— ').replace(/\n/g,'<br>')
        +(previewText.includes('—')?'</em>':'');
    }
  }
  if(meta){
    const fontName=font.split(',')[0].replace(/['"]/g,'').trim()||'Noto Serif KR';
    meta.innerHTML=
      // ★ Phase 15: 폰트 이름(커스텀 폰트 파일명)·입력값 이스케이프 — 이전엔 그대로 innerHTML에 들어감
      `<span class="mini-reader-stat">폰트 <strong>${escHtml(fontName)}</strong></span>`+
      `<span class="mini-reader-stat">줄간격 <strong>${escHtml(String(lineH))}</strong></span>`+
      `<span class="mini-reader-stat">크기 <strong>${escHtml(String(fontSize))}</strong></span>`;
  }
  preview.classList.add('updating');
  setTimeout(()=>preview.classList.remove('updating'),500);
}

// ── 설정 요약 ──
function updateSettingsSummary(){
  const font=document.getElementById('cssFont');
  // ★ Phase 27: 커스텀 폰트('📁 이름')는 아이콘만 남던 문제 → 아이콘을 떼고 이름 표시
  const fontName=font&&font.options&&font.options[font.selectedIndex]?(font.options[font.selectedIndex].text.split(' ')[0]||'커스텀'):'Noto Serif';
  const line=document.getElementById('cssLine')?.value||'1.9';
  const size=document.getElementById('cssFontSize')?.value||'1em';
  const italic=document.getElementById('optItalic')?.checked;
  const indent=document.getElementById('optIndent')?.checked;
  const merge=document.getElementById('optMergeShortLines')?.checked;
  const imgConv=document.getElementById('optImgConvert')?.checked!==false;

  // 정보성 요약 칩 — 아이콘 없이 '라벨 값'만, 강조색 대신 중립 톤 (style.css .opt-badge)
  function badge(label, val, on){
    const cls='opt-badge'+(on?' on':' off');
    // ★ Phase 15: 값에 커스텀 폰트 이름(파일명)이 들어갈 수 있어 이스케이프
    return `<span class="${cls}">${escHtml(String(label))} <span class="opt-badge-val">${escHtml(String(val))}</span></span>`;
  }
  const chipHtml=
    badge('폰트',fontName,true)+
    badge('줄간격',line,true)+
    badge('크기',size,true)+
    badge('이탤릭',italic?'ON':'OFF',italic)+
    badge('들여쓰기',indent?'ON':'OFF',indent)+
    badge('문단정합',merge?'ON':'OFF',merge)+
    badge('JPG변환',imgConv?'ON':'OFF',imgConv);

  [document.getElementById('settingsSummary'), document.getElementById('batchSettingSummary')].forEach(el=>{
    if(el) el.innerHTML=chipHtml;  // safe-html: chipHtml은 badge()에서 escHtml 처리
  });
  typeof syncConvFont==='function'&&syncConvFont();
  updateMiniReader&&updateMiniReader();
}

// ── ★ Phase 27: 변환 화면 폰트 선택 (#convFont) ──
//   기준 값은 설정 > CSS 커스터마이징의 #cssFont 하나 (epub-gen·미리보기·저장이 모두 이 값을 읽음)
//   #convFont는 #cssFont의 옵션(optgroup·커스텀 폰트 '📁 이름' 포함)을 복제한 거울 — id는 제거해 중복 방지
function syncConvFont(){
  const src=document.getElementById('cssFont');
  const dst=document.getElementById('convFont');
  if(!src||!dst) return;
  const clones=[...src.children].map(n=>{
    const c=n.cloneNode(true);
    c.removeAttribute?.('id');
    c.querySelectorAll?.('[id]').forEach(e=>e.removeAttribute('id'));
    return c;
  });
  dst.replaceChildren(...clones);
  dst.value=src.value;
}

// 변환 화면에서 고른 폰트 → #cssFont에 반영 후 설정 화면에서 바꾼 것과 같은 저장·미리보기 경로
function pickConvFont(el){
  const src=document.getElementById('cssFont');
  if(!src||!el||![...src.options].some(o=>o.value===el.value)) return;
  src.value=el.value;
  typeof updateFontPreview==='function'&&updateFontPreview();
  typeof saveUserPrefs==='function'&&saveUserPrefs();
  typeof saveCssSettings==='function'&&saveCssSettings();
  typeof updateCssPreview==='function'&&updateCssPreview();
  typeof updateSettingsSummary==='function'&&updateSettingsSummary();
}

// ── 하단 바 파일 상태 업데이트 ──
function updateBtmBar(files){
  const bar=document.getElementById('btmConvert');
  const btn=document.getElementById('convertBtn');
  const stat=document.getElementById('btmFileStatus');
  if(!bar||!btn) return;
  const hasFile=files&&files.length>0;
  bar.classList.toggle('ready',hasFile);
  btn.setAttribute('data-ready',hasFile?'true':'false');
  btn.setAttribute('aria-disabled', hasFile ? 'false' : 'true');
  if(stat){
    if(!hasFile){
      stat.className='btm-status-val none';
      stat.textContent='TXT 파일을 추가하세요';
    }else if(files.length===1){
      // ★ BUG-24 수정: 파일 크기 표시 단위 보정 (1KB 미만은 B 단위)
      const bytes=files[0].size;
      const sizeStr=bytes<1024?bytes+'B':bytes<1048576?(bytes/1024).toFixed(0)+'KB':(bytes/1048576).toFixed(1)+'MB';
      const name=files[0].name;
      stat.className='btm-status-val ok';
      stat.textContent=`${name.length>18?name.slice(0,18)+'…':name} (${sizeStr})`;
    }else{
      stat.className='btm-status-val ok';
      stat.textContent=`${files.length}개 파일 선택됨`;
    }
  }
}

// ── 탭 전환 ──
const _tabRendered = {};
let _lastPageIndex = 0;
function switchPage(name){
  // ★ 2단계: pages 배열 순서를 사용자 온보딩 흐름에 맞게 조정
  // 변환 → 편집 → 일괄변환 → 기록 → 설정
  // index.html 탭 버튼 순서와 반드시 동기화 유지
  const pages=['convert','edit','batch','history','settings'];
  const nextIdx = pages.indexOf(name);
  // ★ 알 수 없는 페이지명이 들어온 경우 방어 가드
  if(nextIdx === -1) return;
  // ★ 같은 페이지 재클릭 시 방향 계산 없이 조기 반환
  if(nextIdx === _lastPageIndex && document.getElementById('page-'+name)?.classList.contains('on')) return;
  const dir = nextIdx > _lastPageIndex ? 'slide-from-right' : 'slide-from-left';
  _lastPageIndex = nextIdx;

  // ★ [G.5] 탭 슬라이딩 인디케이터 위치 업데이트
  requestAnimationFrame(()=>{
    const activeTab=document.querySelector('.page-tab[data-page="'+name+'"]');
    const tabBar=document.querySelector('.page-tabs');
    if(activeTab&&tabBar){
      const tabRect=activeTab.getBoundingClientRect();
      const barRect=tabBar.getBoundingClientRect();
      const x=tabRect.left-barRect.left+tabBar.scrollLeft;
      tabBar.style.setProperty('--tab-indicator-x',x+'px');
      tabBar.style.setProperty('--tab-indicator-w',tabRect.width+'px');
    }
  });

  document.querySelectorAll('.page-tab').forEach((t,i)=>{
    const isActive = pages[i]===name;
    t.classList.toggle('on', isActive);
    t.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  pages.forEach(p=>{
    const el=document.getElementById('page-'+p);
    if(!el) return;
    const isActive = p===name;
    el.classList.toggle('on', isActive);
    if(isActive){
      // ★ 이전 방향 클래스 제거 → reflow 강제 → 새 방향 클래스 부여
      el.classList.remove('slide-from-left','slide-from-right');
      void el.offsetWidth;
      el.classList.add(dir);
      // ★ animationend 후 방향 클래스 자동 해제 — 잔류 클래스로 인한 재진입 오작동 방지
      el.addEventListener('animationend', ()=>{
        el.classList.remove('slide-from-left','slide-from-right');
      }, { once: true });
      el.removeAttribute('aria-hidden');
    } else {
      el.setAttribute('aria-hidden', 'true');
    }
  });
  // ★ 탭 전환 직후 스크롤 최상단 강제 리셋 — 비활성 탭 잔류 스크롤 위치가
  //    활성화 시 화면 하단으로 튀는 현상 방지 (display:none 방식 표준 동작)
  window.scrollTo(0, 0);

  EventBus.emit('page:changed', {name});
  // ★ 변환/다운로드/일괄/편집 바 탭별 표시 제어
  const dlBar=document.getElementById('btmDownload');
  const cvBar=document.getElementById('btmConvert');
  if(name==='convert'){
    const hasEpub=typeof S!=='undefined'&&S.epubBlob;
    setShown(dlBar,!!hasEpub);
    setShown(cvBar,!hasEpub);
  } else {
    setShown(dlBar,false);
    setShown(cvBar,false);
  }
  setShown(document.getElementById('btmBatch'), name==='batch');
  setShown(document.getElementById('btmEdit'), name==='edit');

  if(name==='convert'||name==='batch') updateSettingsSummary();

  if(name==='history' && !_tabRendered.history){
    _tabRendered.history = true;
    typeof renderHistory==='function'&&renderHistory();
  } else if(name==='history'){
    typeof renderHistory==='function'&&renderHistory();
  }
}


// ── 패딩 아코디언 ──
function togglePadAccordion(){
  const btn=document.getElementById('padAccordionToggle');
  const body=document.getElementById('padAccordionBody');
  if(!btn||!body) return;
  const open=body.classList.toggle('open');
  btn.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// ── 여백 값 요약 (아코디언 버튼의 '위 1.5em · 아래 …') ──
// 슬라이더·숫자 입력·설정 불러오기·프리셋 적용 모두 updateCssPreview를 거치므로 그곳에서 호출
function syncPadSummary(){
  [['cssPadTop','cssPadTopVal'],['cssPadBottom','cssPadBottomVal'],
   ['cssPadLeft','cssPadLeftVal'],['cssPadRight','cssPadRightVal']].forEach(([inpId,valId])=>{
    const v=document.getElementById(inpId)?.value;
    const out=document.getElementById(valId);
    if(out&&v!=null&&v!=='') out.textContent=v+'em';
  });
}

// ── 가상 스크롤 ──
function createVirtualScroll(container, lines, lineHeight=18, visibleBuffer=60){
  if(!lines||!lines.length) return {destroy:()=>{}};
  const ITEM_H = lineHeight;
  let totalH   = lines.length * ITEM_H;
  container.classList.add('js-uistate-container');
  const spacer = document.createElement('div');
  spacer.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:'+totalH+'px;pointer-events:none';
  container.appendChild(spacer);
  const content = document.createElement('pre');
  content.className = 'toc-raw';
  content.style.cssText = 'position:absolute;top:0;left:0;right:0;margin:0;white-space:pre;font-size:var(--fs-xs);line-height:'+ITEM_H+'px;font-family:monospace';
  container.appendChild(content);
  let lastStart = -1, lastEnd = -1, rafId = null;

  function getViewH(){ return container.clientHeight || 320; }
  function render(){
    rafId = null;
    const scrollTop = container.scrollTop;
    const viewH     = getViewH();
    const start = Math.max(0, Math.floor(scrollTop / ITEM_H) - visibleBuffer);
    const end   = Math.min(lines.length, Math.ceil((scrollTop + viewH) / ITEM_H) + visibleBuffer);
    if(start === lastStart && end === lastEnd) return;
    lastStart = start; lastEnd = end;
    content.style.top = (start * ITEM_H) + 'px';
    content.textContent = lines.slice(start, end).map((l, i) => String(start + i + 1).padStart(5, ' ') + ' │ ' + l).join('\n');
  }
  function onScroll(){ if(rafId) return; rafId = requestAnimationFrame(render); }
  let resizeObs = null;
  if(typeof ResizeObserver !== 'undefined'){
    resizeObs = new ResizeObserver(() => { lastStart = -1; lastEnd = -1; onScroll(); });
    resizeObs.observe(container);
  }
  container.addEventListener('scroll', onScroll, {passive:true});
  render();
  return {
    update(newLines){ lines=newLines; totalH=newLines.length*ITEM_H; spacer.style.height=totalH+'px'; lastStart=-1; lastEnd=-1; render(); },
    destroy(){ container.removeEventListener('scroll', onScroll); if(rafId) cancelAnimationFrame(rafId); resizeObs?.disconnect(); }
  };
}

// ══════════════════════════════════════════
// 🎛 Module: EventListeners + Init
// ══════════════════════════════════════════

// 패턴 칩 선택 상태
const _chipSelected={patHelper:new Set(), insPatHelper:new Set(), eTocPatHelper:new Set()};

// ── 칩 그룹 접기 토글 표시 여부: 칩이 한 줄을 넘칠 때만 '더 보기' 노출 ──
// 탭이 숨겨진 상태(높이 0)에서 렌더된 경우를 위해 ResizeObserver로도 재계산
function _syncChipGroupToggle(){
  const wrap=document.getElementById('chipGroupWrap');
  const grid=document.getElementById('patHelper');
  const btn=document.getElementById('chipGroupToggle');
  if(!wrap||!grid||!btn) return;
  const first=grid.firstElementChild;
  if(!first||!first.offsetHeight) return; // 아직 보이지 않음 — 다음 측정 때 처리
  // 접힘을 잠시 해제하고 펼친 높이로 판단 (칩 1줄 높이의 1.8배 초과 = 2줄 이상)
  wrap.classList.remove('collapsible');
  const overflow=grid.scrollHeight > first.offsetHeight*1.8;
  wrap.classList.toggle('collapsible', overflow);
  setShown(btn,overflow);
}
if(typeof ResizeObserver!=='undefined'){
  // 스크립트 로드 시점에 요소가 없을 수 있으므로 DOM 준비 후 연결
  document.addEventListener('DOMContentLoaded',()=>{
    const grid=document.getElementById('patHelper');
    if(grid) new ResizeObserver(()=>requestAnimationFrame(_syncChipGroupToggle)).observe(grid);
  });
}

function toggleChipGroup(){
  const wrap=document.getElementById('chipGroupWrap');
  const btn=document.getElementById('chipGroupToggle');
  if(!wrap||!btn) return;
  const expanded=wrap.classList.toggle('expanded');
  btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  btn.innerHTML=expanded
    ? '<span class="chip-group-toggle-icon" aria-hidden="true">▼</span> 접기'
    : '<span class="chip-group-toggle-icon" aria-hidden="true">▼</span> 더 보기';
}

function buildPatHelpers(){
  // ══════════════════════════════════════
  // ★ 정규식 빠른 선택 — 카테고리 탭 방식 (patHelper 전용)
  // insPatHelper / eTocPatHelper는 기존 방식 유지
  // ══════════════════════════════════════
  _buildMainPatHelper();
  ['insPatHelper','eTocPatHelper'].forEach(id=>_buildLegacyChips(id));
}

// ── 메인 패턴 헬퍼 (카테고리 탭) ──
function _buildMainPatHelper(){
  const c=document.getElementById('patHelper');
  if(!c) return;
  c.innerHTML='';
  c.classList.add('js-uistate-c');

  // 최근 사용 패턴 (localStorage)
  let _recentPats=[];
  try{ _recentPats=JSON.parse(localStorage.getItem('novelepub_recent_pats')||'[]'); }catch(e){}

  // 현재 활성 카테고리
  // ★ 초기 카테고리 = 마크업에서 'on'인 탭 (기본: 핵심 5종)
  let _activeCat=document.querySelector('#patCatTabs .pat-cat-tab.on')?.dataset?.cat||'popular';

  function renderChips(cat){
    _activeCat=cat;
    c.innerHTML='';

    // ── 감지된 패턴 칩 (모든 탭 공통 최상단) ──
    if(S._detectedPat&&S._detectedName){
      const detChip=document.createElement('span');
      detChip.className='pat-chip detected';
      detChip.id='chip_detected';
      const src=S._detectedPat.source;
      const isSel=_chipSelected['patHelper'].has(src);
      detChip.textContent='자동감지: '+S._detectedName;
      detChip.title='목차 확인에서 자동 감지된 패턴 — 클릭해서 선택/해제';
      if(isSel) detChip.classList.add('active');
      detChip.onclick=()=>{
        const sel=_chipSelected['patHelper'];
        if(sel.has(src)){sel.delete(src);detChip.classList.remove('active');detChip.textContent='자동감지: '+S._detectedName;}
        else{sel.add(src);detChip.classList.add('active');detChip.textContent='자동감지: '+S._detectedName;}
        _syncPatInput(); typeof previewToc==='function'&&previewToc();
      };
      c.appendChild(detChip);
    }

    // ── 카테고리별 칩 ──
    const presets = cat==='recent'
      ? _recentPats.map(v=>PAT_PRESETS.find(p=>p.val===v)).filter(Boolean)
      : PAT_PRESETS.filter(p=>p.cat===cat);

    presets.forEach(p=>{
      const chip=document.createElement('span');
      chip.className='pat-chip';
      const isSel=_chipSelected['patHelper'].has(p.val);
      if(isSel) chip.classList.add('active');
      chip.textContent=p.label;
      chip.title=(p.desc||p.label)+(isSel?' — 선택됨 (클릭해서 해제)':' — 클릭해서 선택');
      chip.dataset.val=p.val;
      // 현재 감지 패턴과 매칭되면 점선 테두리
      if(S._detectedPat){
        try{
          const detSrc=S._detectedPat.source;
          const core=p.val.replace(/^\^/,'').replace(/\$$/,'').split('|')[0].slice(0,8);
          if(core&&detSrc.includes(core)){chip.classList.add('is-in-detected');chip.title+=' (감지 패턴에 포함됨)';}
        }catch(e){}
      }
      chip.onclick=()=>{
        const sel=_chipSelected['patHelper'];
        if(sel.has(p.val)){sel.delete(p.val);chip.classList.remove('active');}
        else{sel.add(p.val);chip.classList.add('active');_addRecentPat(p.val);}
        _syncPatInput();
        const applyBar=document.getElementById('patApplyBar');
        const applyInfo=document.getElementById('patApplyInfo');
        if(applyBar){setShown(applyBar,sel.size>0);if(applyInfo)applyInfo.textContent=sel.size?sel.size+'개 패턴 선택됨':'';}
      };
      c.appendChild(chip);
    });

    if(presets.length===0){
      const empty=document.createElement('span');
      empty.classList.add('js-uistate-empty');
      empty.textContent=cat==='recent'?'아직 사용한 패턴이 없어요':'패턴 없음';
      c.appendChild(empty);
    }

    // ── 초기화 칩 ──
    const clr=document.createElement('span');
    clr.className='pat-chip';
    clr.textContent='✕ 초기화';
    clr.classList.add('js-uistate-clr');
    clr.title='선택 해제 및 입력 초기화';
    clr.onclick=()=>{
      _chipSelected['patHelper'].clear();
      c.querySelectorAll('.pat-chip.active').forEach(el=>el.classList.remove('active'));
      const inp=document.getElementById('pattern');if(inp)inp.value='';
      setShown(document.getElementById('patApplyBar'),false);
      typeof previewToc==='function'&&previewToc();
    };
    c.appendChild(clr);
    // ★ 칩 수가 카테고리마다 달라지므로 렌더 후 접기 토글 재계산
    requestAnimationFrame(_syncChipGroupToggle);
  }

  function _syncPatInput(){
    const combined=buildCombinedPat(_chipSelected['patHelper']);
    const inp=document.getElementById('pattern');
    if(inp) inp.value=combined;
  }

  function _addRecentPat(val){
    _recentPats=_recentPats.filter(v=>v!==val);
    _recentPats.unshift(val);
    if(_recentPats.length>6) _recentPats=_recentPats.slice(0,6);
    try{localStorage.setItem('novelepub_recent_pats',JSON.stringify(_recentPats));}catch(e){}
    // 최근 탭 버튼 표시
    const recentTab=document.getElementById('patCatRecent');
    setShown(recentTab,true);
  }

  // ── 카테고리 탭 이벤트 ──
  const tabBar=document.getElementById('patCatTabs');
  if(tabBar){
    // 최근 사용이 있으면 탭 표시
    if(_recentPats.length>0){
      const rt=document.getElementById('patCatRecent');
      setShown(rt,true);
    }
    tabBar.querySelectorAll('.pat-cat-tab').forEach(btn=>{
      btn.addEventListener('click',()=>{
        tabBar.querySelectorAll('.pat-cat-tab').forEach(b=>b.classList.remove('on'));
        btn.classList.add('on');
        renderChips(btn.dataset.cat);
      });
    });
  }

  // 초기 렌더
  renderChips(_activeCat);
  // chip_detected 갱신을 위한 refreshDetectedChip 호환
  window._renderMainPatChips=()=>renderChips(_activeCat);
}

// ── 레거시 헬퍼 (insPatHelper / eTocPatHelper — 기존 방식 유지) ──
function _buildLegacyChips(id){
  const c=document.getElementById(id); if(!c) return;
  const targetInput=id==='insPatHelper'?'insPattern':'eTocPatEdit';
  c.innerHTML='';
  const hint=document.createElement('span');
  hint.classList.add('js-uistate-hint');
  hint.textContent='빠른 선택:';
  c.appendChild(hint);

  PAT_PRESETS.forEach(p=>{
    const chip=document.createElement('span');
    chip.className='pat-chip';
    chip.textContent=p.label;
    chip.dataset.val=p.val;
    chip.title=p.desc||p.label;
    chip.onclick=()=>{
      const sel=_chipSelected[id];
      if(sel.has(p.val)){sel.delete(p.val);chip.classList.remove('active');}
      else{sel.add(p.val);chip.classList.add('active');}
      const combined=buildCombinedPat(sel);
      const inp=document.getElementById(targetInput);
      if(inp) inp.value=combined;
      typeof reloadInsToc==='function'&&reloadInsToc();
    };
    c.appendChild(chip);
  });

  const clr=document.createElement('span');
  clr.className='pat-chip';
  clr.textContent='✕ 초기화';
  clr.classList.add('pat-chip-clear');
  clr.onclick=()=>{
    _chipSelected[id].clear();
    c.querySelectorAll('.pat-chip.active').forEach(el=>el.classList.remove('active'));
    const inp=document.getElementById(targetInput);if(inp)inp.value='';
    typeof reloadInsToc==='function'&&reloadInsToc();
  };
  c.appendChild(clr);
}

function refreshDetectedChip(){
  // ★ 카테고리 탭 방식: 전체 재렌더로 갱신
  if(typeof window._renderMainPatChips==='function'){
    window._renderMainPatChips();
    return;
  }
  const chip=document.getElementById('chip_detected');
  if(!chip) return;
  const hasDet=S._detectedPat&&S._detectedName;
  chip.textContent=hasDet?'감지됨: '+S._detectedName:'감지 없음';
  chip.classList.toggle('is-off',!hasDet);   // ★ Phase 32: 인라인 opacity·cursor → .pat-chip.is-off
  chip.title=hasDet?'현재 자동 감지된 패턴을 선택에 추가':'아직 목차 확인을 실행하지 않았어요';
  if(hasDet){
    const src=S._detectedPat.source;
    const sel=_chipSelected['patHelper'];
    if(sel.has(src)) chip.classList.add('active');
    else chip.classList.remove('active');
    chip.onclick=()=>{
      if(sel.has(src)){ sel.delete(src); chip.classList.remove('active'); }
      else { sel.add(src); chip.classList.add('active'); }
      const combined=buildCombinedPat(sel);
      const inp=document.getElementById('pattern');
      if(inp) inp.value=combined;
      typeof previewToc==='function'&&previewToc();
    };
  } else { chip.onclick=null; }
}

function buildCombinedPat(selSet){
  if(selSet.size===0) return '';
  if(selSet.size===1) return [...selSet][0];
  const parts=[...selSet].map(p=>{
    const hasStart = p.startsWith('^');
    let core = hasStart ? p.slice(1) : p;
    // ★ L-04 FIX: endsWith 단순화
    const hasEnd = core.endsWith('$') && !core.endsWith('\\$');
    if(hasEnd) core = core.slice(0, -1);
    if(core.startsWith('(?:') && core.endsWith(')')){
      let d=0, isOuter=true;
      for(let i=0;i<core.length;i++){
        if(core[i]==='('&&core[i-1]!=='\\') d++;
        else if(core[i]===')'&&core[i-1]!=='\\') d--;
        if(d===0 && i<core.length-1){isOuter=false;break;}
      }
      if(isOuter) core=core.slice(3,-1);
    }
    return '(?:'+core+(hasEnd?'$':'')+')';
  });
  const hasSomeStart=[...selSet].some(p=>p.startsWith('^'));
  return (hasSomeStart?'^':'')+'(?:'+parts.join('|')+')';
}

function clearChipSelection(helperId){
  _chipSelected[helperId]?.clear();
  const c=document.getElementById(helperId);
  if(c) c.querySelectorAll('.pat-chip.active').forEach(el=>el.classList.remove('active'));
}

// ── 단축키 도움말 ──
// ══════════════════════════════════════════
// ★ Phase 30: 단축키 단일 출처 — keydown 처리·버튼 title/aria-keyshortcuts·하단 <kbd> 힌트·도움말 표를 모두 이 표에서 만든다
//   이전: 실제 바인딩은 Ctrl+Space·Ctrl+S인데 목차 힌트 title은 'Ctrl+Enter·Ctrl+D',
//         다운로드 버튼 aria-label은 'Ctrl+D'로 따로 적혀 있어 서로 달랐음
// ══════════════════════════════════════════
const _IS_MAC=/Mac|iPhone|iPad/.test(navigator?.platform||navigator?.userAgent||'');
const SHORTCUTS=[
  { id:'convert',  key:'Space', aria:'Space', label:'변환 시작',
    match:e=>(e.key===' '||e.code==='Space')&&!e.shiftKey,
    run:()=>typeof startConvert==='function'&&startConvert() },
  { id:'download', key:'S', aria:'S', label:'EPUB 다운로드',
    match:e=>e.key==='s'||e.key==='S',
    run:()=>typeof downloadEpub==='function'&&downloadEpub() },
  { id:'help',     key:'?', aria:'?', label:'단축키 도움말 열기/닫기',
    match:e=>e.key==='/'||e.key==='?',
    run:()=>showShortcutHelp() },
  // 목차 패널이 열려 있을 때만 — 입력란 안의 Ctrl+Z는 keydown 처리 앞단에서 걸러져 기본 실행취소 유지
  { id:'undoToc',  key:'Z', aria:'Z', label:'목차 편집 되돌리기 (목차 패널이 열려 있을 때)',
    match:e=>(e.key==='z'||e.key==='Z')&&!e.shiftKey&&!!document.getElementById('tocPanel')?.classList.contains('show')&&document.getElementById('tocEditBox')?.open!==false,
    run:()=>typeof undoToc==='function'&&undoToc() },
];
const _MOD_LABEL=_IS_MAC?'⌘':'Ctrl';
function _shortcut(id){ return SHORTCUTS.find(s=>s.id===id)||null; }
function shortcutText(id){ const s=_shortcut(id); return s?`${_MOD_LABEL}+${s.key}`:''; }
// 화면의 단축키 표기를 표에서 채운다 (initUiState에서 1회)
//   data-shortcut="id"          → title·aria-keyshortcuts
//   data-shortcut-kbd="id"      → <kbd>Ctrl</kbd>+<kbd>Space</kbd>
//   data-shortcut-append="a,b"  → 기존 title 뒤에 ' | Ctrl+Space: 변환 시작 | …' 덧붙임
function applyShortcutLabels(){
  document.querySelectorAll('[data-shortcut]')?.forEach(el=>{
    const s=_shortcut(el.dataset.shortcut); if(!s) return;
    el.setAttribute('aria-keyshortcuts', `Control+${s.aria} Meta+${s.aria}`);
    el.title=`단축키 ${shortcutText(s.id)}`;
  });
  document.querySelectorAll('[data-shortcut-kbd]')?.forEach(el=>{
    const s=_shortcut(el.dataset.shortcutKbd); if(!s) return;
    const mod=document.createElement('kbd'); mod.textContent=_MOD_LABEL;
    const plus=document.createElement('span'); plus.textContent='+'; plus.setAttribute('aria-hidden','true');
    const key=document.createElement('kbd'); key.textContent=s.key;
    el.replaceChildren(mod, plus, key);
  });
  document.querySelectorAll('[data-shortcut-append]')?.forEach(el=>{
    if(el.dataset.shortcutApplied) return;
    const parts=el.dataset.shortcutAppend.split(',').map(id=>_shortcut(id.trim())).filter(Boolean)
      .map(s=>`${shortcutText(s.id)}: ${s.label}`);
    if(parts.length) el.title=[el.title, ...parts].filter(Boolean).join(' | ');
    el.dataset.shortcutApplied='1';
  });
}

function showShortcutHelp(){
  const existing=document.getElementById('shortcutHelp');
  if(existing){existing.remove();return;}
  const el=document.createElement('div');
  el.id='shortcutHelp';
  el.classList.add('js-uistate-el');
  // ★ Phase 30: 키보드 행은 SHORTCUTS 표에서 생성 (마우스 조작 행만 고정)
  const rows=[
    ...SHORTCUTS.map(s=>[shortcutText(s.id), s.label]),
    [`${_MOD_LABEL}+클릭`, '목차 다중 선택 (병합용)'],
    ['Shift+클릭', '목차 범위 선택'],
    ['드래그 중앙', '두 챕터 드래그 병합'],
    ['Esc', '모달 닫기'],
  ];
  el.innerHTML='<div class="u-fs-base u-fw-700 u-mb-12 u-text">단축키</div>'+  // safe-html: 행 텍스트는 escHtml 처리, 나머지는 고정 마크업
    '<table class="kbd-table"><tbody>'+
    rows.map(([k,l],i)=>`<tr><td${i===0?' class="u-text2 u-pr-16"':''}><kbd class="kbd-key">${escHtml(k)}</kbd></td><td>${escHtml(l)}</td></tr>`).join('')+
    '</tbody></table>'+
    '<div class="u-ta-right u-mt-12"><button class="btn btn-ghost btn-sm" id="shortcutHelpClose">닫기</button></div>';
  document.body.appendChild(el);
  document.getElementById('shortcutHelpClose')?.addEventListener('click',()=>el.remove());
}

// ── 드래그드롭 셋업 ──
function setupDragDrop(){
  setupDz('txtDz',         (f)=>handleTxt(f),                 'txtIn');
  setupDz('coverDz',       (f)=>handleCover(f),               'coverIn');
  setupDz('illDz',         (f)=>handleIll(f),                 'illIn');
  setupDz('epubDrop',      files=>loadEpub(files[0]),         'epubIn');
  setupDz('insTxtDrop',    (f)=>handleInsTxt(f),              'insTxtIn');
  setupDz('insIllDrop',    (f)=>handleInsIll(f),              'insIllIn');
  setupDz('editIllDrop',   (f)=>handleEditIll(f),             'editIllIn');
  setupDz('batchTxtDrop',  (f)=>handleBatchTxt(f),            'batchTxtIn');
  setupDz('batchCoverDrop',(f)=>handleBatchCover(f),          'batchCoverIn');
  setupDz('fontDrop',      (f)=>handleCustomFont(f),          'fontIn');
  setupDz('cssImportDrop', (f)=>handleCssImportEpub(f),       'cssImportIn');
}

function setupDz(id,fn,inputId){
  const el=document.getElementById(id);
  if(!el) return;
  el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('over');});
  el.addEventListener('dragleave',()=>el.classList.remove('over'));
  el.addEventListener('drop',e=>{
    e.preventDefault();el.classList.remove('over');
    fn(e.dataTransfer.files);
    _spawnDropConfetti(el);
  });
  if(inputId){
    el.onclick=()=>{const inp=document.getElementById(inputId);if(inp)inp.click();};
    el.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){
        e.preventDefault();
        const inp=document.getElementById(inputId);
        if(inp) inp.click();
      }
    });
  }
}

function _spawnDropConfetti(container){
  if(!container) return;
  const colors = ['var(--accent)','var(--blue)','var(--green)','var(--accent2)','var(--yellow)','var(--purple)'];
  for(let i=0; i<6; i++){
    const c = document.createElement('span');
    c.className = 'dz-confetti';
    const left = 20 + Math.random() * 60;
    const delay = Math.random() * 0.3;
    c.style.cssText =
      `left:${left}%;top:30%;background:${colors[i % colors.length]};` +
      `animation-delay:${delay}s;border-radius:${Math.random()>0.5?'50%':'2px'}`;
    container.appendChild(c);
    setTimeout(()=>c.remove(), 900);
  }
}

// ── data-input-action 인풋 이벤트 위임 ──
(function setupInputDelegate(){
  const _inputHandlers = {
    // ★ 엄격한 문맥 검증 — 상태(StateManager)만 바꾸고 체크박스는 구독이 동기화
    //   목차가 손대지 않은 상태면 즉시 재감지, 편집(제목 수정·비활성·병합)이 있으면 덮어쓰지 않고 안내만
    toggleStrictTocCtx: (el) => {
      if(typeof S==='undefined'||!S) return;
      const next=!!el?.checked;
      if(S.tocStrictContext===next) return;
      S.tocStrictContext=next;
      typeof saveExtraSettings==='function'&&saveExtraSettings();
      typeof _chaptersCache!=='undefined'&&(_chaptersCache=null);
      typeof _chaptersCacheKey!=='undefined'&&(_chaptersCacheKey='');
      const pat=(document.getElementById('pattern')?.value||'').trim();
      const items=S.tocItems||[];
      if(!pat||!items.length||window._autoSplitActive) return;
      const edited=items.some(t=>t.enabled===false||t._isMerged||(t.originalTitle&&t.title!==t.originalTitle));
      if(edited){
        typeof Toast!=='undefined'&&Toast.info('목차를 편집한 상태라 그대로 두었어요. <b>목차 확인</b>을 누르면 새 기준으로 다시 감지해요.',3500);
        return;
      }
      typeof previewToc==='function'&&previewToc();
    },
    previewCoverUrlConvert: () => typeof previewCoverUrl==='function'&&previewCoverUrl('coverUrlInp','coverThumb','coverName','convert'),
    previewCoverUrlBatch:   () => typeof previewCoverUrl==='function'&&previewCoverUrl('batchCoverUrlInp',null,null,'batch'),
    patternValidate: (el) => {
      const val = el.value.trim();
      const patEl = document.getElementById('pattern');
      if(!patEl) return;
      if(!val){ delete patEl.dataset.check; patEl.title=''; return; }
      try{
        const rx = new RegExp(val,'i');
        const lines = typeof _fullRawLines!=='undefined'&&_fullRawLines ? _fullRawLines : [];
        const cnt = lines.filter(l=>l.trim()&&rx.test(l.trim())).length;
        if(cnt===0){ patEl.dataset.check='zero'; patEl.title='유효한 정규식이지만 현재 파일에서 매칭 0건'; }
        else { patEl.dataset.check='ok'; patEl.title=`매칭 ${cnt.toLocaleString()}건 발견`; }
      }catch(e){ patEl.dataset.check='error'; patEl.title='정규식 오류: '+e.message; }
      clearChipSelection&&clearChipSelection('patHelper');
      const clearBtn = document.getElementById('patternClearBtn');
      setShown(clearBtn,!!val);
    },
    clearChipInsHelper:     ()   => clearChipSelection('insPatHelper'),
    smartPatConvert:        ()   => typeof smartPatConvert==='function'&&smartPatConvert(),
    eSmartPatConvert:       ()   => typeof eSmartPatConvert==='function'&&eSmartPatConvert(),
    clearEtocChip:          ()   => clearChipSelection('eTocPatHelper'),
    liveUpdateCover: (el) => {
      if(S.coverFile) return;
      const title  = document.getElementById('title')?.value||'';
      const author = document.getElementById('author')?.value||'';
      if(!title) return;
      typeof generateTextCover==='function'&&generateTextCover(title, author).then(blob=>{
        if(!blob) return;
        const url = URL.createObjectURL(blob);
        const thumb = document.getElementById('coverThumb');
        if(!thumb) return;
        let img = thumb.querySelector('img');
        if(!img){ img=document.createElement('img'); img.alt='표지 미리보기'; thumb.innerHTML=''; thumb.appendChild(img); }
        const old = img.src;
        img.src = url;
        img.onload = ()=>{ if(old&&old.startsWith('blob:')) URL.revokeObjectURL(old); };
      }).catch(()=>{});
    },
    saveExtraSettings:      ()   => typeof saveExtraSettings==='function'&&saveExtraSettings(),
    saveApiSettings:        ()   => typeof saveApiSettings==='function'&&saveApiSettings(),
    syncImgQuality:         (el) => {
      const val = document.getElementById('optImgQualityVal');
      if(val) val.textContent = el.value + '%';
      typeof saveExtraSettings==='function'&&saveExtraSettings();
    },
    // ★ Phase 14: 리더기 프로필 — 저장 + 설명 갱신 + CSS 미리보기(다크 모드 CSS 포함 여부)
    saveReaderProfile: () => { typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof _syncReaderProfileDesc==='function'&&_syncReaderProfileDesc(); typeof updateCssPreview==='function'&&updateCssPreview(); },
    // ★ Phase 13: 잡음 줄 제외 토글 — 저장 + 세부 항목 표시 전환
    saveCleanupNoise: () => { typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof _syncNoisePanel==='function'&&_syncNoisePanel(); },
    saveCleanupSpell: () => { typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof _syncSpellPanel==='function'&&_syncSpellPanel(); },
    // ★ Phase 56: 변환 화면 맞춤법 스위치 → 설정 탭 #optSpellFix (값의 원본은 하나)
    saveConvSpell: (el) => { const o=document.getElementById('optSpellFix'); if(o) o.checked=el?.checked===true; typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof _syncSpellPanel==='function'&&_syncSpellPanel(); },
    // ★ Phase 43: 일괄 변환 맞춤법 토글 — 상태·선택 기억·접힌 설정 줄 요약
    saveBatchSpell: (el) => { typeof setBatchSpellFix==='function'&&setBatchSpellFix(el?.checked===true); },
    // ★ Phase 27: 변환 화면 폰트 선택 → #cssFont 반영
    pickConvFont: (el) => { typeof pickConvFont==='function'&&pickConvFont(el); },
    // ★ Phase 34: EPUB 미리보기 — 문서 고르기
    previewPickDoc: (el) => { typeof previewShowDoc==='function'&&previewShowDoc(parseInt(el.value,10)||0); },
    // ★ Phase 26: 이전 작업 복원 확인 토글 — 저장 + 끄면 저장된 작업 삭제
    saveSessionRestore: () => { typeof onSessionRestoreToggle==='function'&&onSessionRestoreToggle(); },
    saveExtraSettingsRenderIll: () => { typeof saveExtraSettings==='function'&&saveExtraSettings(); typeof renderIllTags==='function'&&renderIllTags(); },
    updateCssSave: () => { updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); updateSettingsSummary&&updateSettingsSummary(); },
    cssExtraAutoResize: (el) => {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 300) + 'px';
      updateCssPreview();
      typeof saveCssSettings==='function'&&saveCssSettings();
    },
    toggleNotification: (el) => {
      if(!el.checked){ localStorage.removeItem(_notifKey); _initNotifStatus&&_initNotifStatus(); return; }
      if(typeof Notification === 'undefined'){ el.checked=false; return; }
      if(Notification.permission === 'granted'){
        localStorage.setItem(_notifKey,'true'); _initNotifStatus&&_initNotifStatus();
      } else if(Notification.permission !== 'denied'){
        Notification.requestPermission().then(perm=>{
          if(perm==='granted'){ localStorage.setItem(_notifKey,'true'); }
          else { el.checked=false; }
          _initNotifStatus&&_initNotifStatus();
        });
      } else {
        el.checked=false; Toast.warn('브라우저 알림이 차단되어 있어요. 브라우저 주소창 자물쇠 아이콘에서 허용해주세요.');
      }
    },
    updateSuspThreshold: (() => {
      let _debTimer = null;
      return (el) => {
        const val = parseInt(el.value) || 50;
        const display = document.getElementById('suspThresholdVal');
        if(display) display.textContent = val + '자';
        try{ localStorage.setItem('novelepub_susp_threshold', String(val)); }catch(e){}
        clearTimeout(_debTimer);
        _debTimer = setTimeout(() => {
          if(!S?.tocItems?.length) return;
          // ★ Phase 10: 짧은 챕터 판정은 _recalcTocStats 단일 규칙 (권·키워드 제목 제외 포함 — 이전엔 여기서만 규칙이 달랐음)
          typeof _recalcTocStats === 'function' && _recalcTocStats(S.tocItems, undefined, val);
          typeof renderTocItems === 'function' && renderTocItems();
        }, 80);
      };
    })(),
    // ── CSS 슬라이더 ↔ 셀렉트 동기화 ──
    syncCssLine:          (el) => { typeof syncSelect==='function'&&syncSelect('cssLine','cssLineSlider','cssLineVal',el.value); updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); },
    syncCssLineSlider:    (el) => { typeof syncSlider==='function'&&syncSlider('cssLine','cssLineSlider','cssLineVal',el.value); updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); },
    syncCssFontSize:      (el) => { typeof syncSelect==='function'&&syncSelect('cssFontSize','cssFontSizeSlider','cssFontSizeVal',el.value); updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); },
    syncCssFontSizeSlider:(el) => { typeof syncSlider==='function'&&syncSlider('cssFontSize','cssFontSizeSlider','cssFontSizeVal',el.value); updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); },
    syncIndent:           (el) => { typeof syncIndent==='function'&&syncIndent(parseFloat(el.value)||1.0); updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); updateMiniReader&&updateMiniReader(); },
    // ★ Phase 15: 인라인 oninput/onchange 제거 → data-input-action
    renderHistory:        () => typeof renderHistory==='function'&&renderHistory(),
    manualIllName:        (el) => typeof onManualIllName==='function'&&onManualIllName(parseInt(el.dataset.id,10)),
    loadIllRange:         (el) => typeof loadIllRange==='function'&&loadIllRange(parseInt(el.dataset.id,10)),
    illKwSearch:          (el) => typeof debounceIllKwSearch==='function'&&debounceIllKwSearch(parseInt(el.dataset.id,10)),
    applyBatchPreset:     (el) => typeof applyBatchPreset==='function'&&applyBatchPreset(parseInt(el.dataset.idx,10), el),   // ★ Phase 28: 체크박스/직접 입력 구분
    setEpubAuthor: (el, e) => e?.type==='change'&&typeof setEpubAuthor==='function'&&setEpubAuthor(parseInt(el.dataset.idx,10), el.value),   // ★ Phase 60: 다 쓰고 나갈 때만 (쓰는 도중 모아보기에서 사라지지 않게)
    setBatchMeta:         (el) => typeof setBatchMeta==='function'&&setBatchMeta(el),   // ★ Phase 39: 일괄 변환 제목·작가 직접 고치기
    toggleEIM:            (el) => typeof toggleEIM==='function'&&toggleEIM(parseInt(el.dataset.id,10)),
    syncPadTop:           (el) => { const v=document.getElementById('cssPadTop');if(v)v.value=el.value; const d=document.getElementById('cssPadTopVal');if(d)d.textContent=el.value+'em'; updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); },
    syncPadBottom:        (el) => { const v=document.getElementById('cssPadBottom');if(v)v.value=el.value; const d=document.getElementById('cssPadBottomVal');if(d)d.textContent=el.value+'em'; updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); },
    syncPadLeft:          (el) => { const v=document.getElementById('cssPadLeft');if(v)v.value=el.value; const d=document.getElementById('cssPadLeftVal');if(d)d.textContent=el.value+'em'; updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); },
    syncPadRight:         (el) => { const v=document.getElementById('cssPadRight');if(v)v.value=el.value; const d=document.getElementById('cssPadRightVal');if(d)d.textContent=el.value+'em'; updateCssPreview(); typeof saveCssSettings==='function'&&saveCssSettings(); },
  };

  document.addEventListener('input', e=>{
    const action = e.target?.dataset?.inputAction;
    if(action && _inputHandlers[action]) {
      _inputHandlers[action](e.target, e);
    }
  }, false);
  document.addEventListener('change', e=>{
    const action = e.target?.dataset?.inputAction;
    if(action && _inputHandlers[action]) {
      _inputHandlers[action](e.target, e);
    }
  }, false);
})();

function setupEventListeners(){
  document.getElementById('txtIn').onchange        =e=>{ const append=S.txtFiles.length>0; typeof handleTxt==='function'&&handleTxt(e.target.files,append); e.target.value=''; };
  document.getElementById('illIn').onchange        =e=>typeof handleIll==='function'&&handleIll(e.target.files);
  document.getElementById('coverIn').onchange      =e=>typeof handleCover==='function'&&handleCover(e.target.files);
  document.getElementById('epubIn').onchange       =e=>typeof loadEpub==='function'&&loadEpub(e.target.files[0]);
  document.getElementById('insTxtIn').onchange     =e=>typeof handleInsTxt==='function'&&handleInsTxt(e.target.files);
  document.getElementById('insIllIn').onchange     =e=>typeof handleInsIll==='function'&&handleInsIll(e.target.files);
  document.getElementById('editIllIn').onchange    =e=>typeof handleEditIll==='function'&&handleEditIll(e.target.files);
  document.getElementById('batchTxtIn').onchange   =e=>typeof handleBatchTxt==='function'&&handleBatchTxt(e.target.files);
  document.getElementById('batchCoverIn').onchange =e=>typeof handleBatchCover==='function'&&handleBatchCover(e.target.files);
  document.getElementById('fontIn').onchange       =e=>handleCustomFont(e.target.files);
  document.getElementById('cssImportIn').onchange  =e=>typeof handleCssImportEpub==='function'&&handleCssImportEpub(e.target.files);
  document.getElementById('coverThumb').onclick    =()=>document.getElementById('coverIn')?.click();

  // ★ U-03: 클립보드 붙여넣기(Ctrl+V) 파일 지원
  document.addEventListener('paste', e=>{
    const tag=(e.target?.tagName||'').toUpperCase();
    if(tag==='INPUT'||tag==='TEXTAREA') return;
    const files=e.clipboardData?.files;
    if(!files||!files.length) return;
    const txtFiles=[...files].filter(f=>f.name.toLowerCase().endsWith('.txt')||f.type==='text/plain');
    const imgFiles=[...files].filter(f=>/\.(jpg|jpeg|png|gif|webp|bmp|tiff|tif|avif)$/i.test(f.name)||f.type.startsWith('image/'));
    // ★ TXT와 이미지를 함께 붙여넣으면 이미지는 파일명 유사도 기반 표지 자동 매칭으로 전달
    if(txtFiles.length){ e.preventDefault(); typeof handleTxt==='function'&&handleTxt([...txtFiles, ...imgFiles], S.txtFiles.length>0); Toast.info(`TXT ${txtFiles.length}개 파일 붙여넣기됨`); }
    else if(imgFiles.length){ e.preventDefault(); typeof handleIll==='function'&&handleIll(imgFiles); Toast.info(`이미지 ${imgFiles.length}개 파일 붙여넣기됨`); }
  });

  // ★ UI-07: 표지 썸네일 3D 틸트 효과
  (()=>{
    const thumb = document.getElementById('coverThumb');
    if(!thumb) return;
    thumb.addEventListener('mousemove', e=>{
      const r = thumb.getBoundingClientRect();
      const cx = r.left + r.width/2, cy = r.top + r.height/2;
      const dx = (e.clientX - cx) / (r.width/2);
      const dy = (e.clientY - cy) / (r.height/2);
      thumb.classList.add('tilting');
      thumb.style.transform = `perspective(500px) rotateY(${dx*8}deg) rotateX(${-dy*8}deg) scale(1.03)`;
    });
    thumb.addEventListener('mouseleave', ()=>{ thumb.classList.remove('tilting'); thumb.style.transform = ''; });
  })();

  document.querySelectorAll('input[name="editIllMode"]').forEach(r=>r.addEventListener('change',e=>{
    setShown(document.getElementById('editIllManual'), e.target.value==='manual');
  }));
  document.querySelectorAll('input[name="insPos"]').forEach(r=>r.addEventListener('change',()=>{
    if(E.selectedChIdx!==null) typeof selectCh==='function'&&selectCh(E.selectedChIdx);
  }));

  // ★ 단축키 — Ctrl+Space: 변환 시작 / Ctrl+S: 다운로드 / Ctrl+/: 도움말 / Ctrl+Z: 목차 되돌리기
  // ★ Phase 9: 전역 단축키의 단일 담당 핸들러.
  //   이전: main.js §7에도 같은 document keydown 핸들러가 있었고, 같은 대상에 붙은 리스너끼리는
  //   stopPropagation()으로 막히지 않아 Ctrl+Space는 변환 2회 실행, Ctrl+/는 도움말을 열자마자 닫았음.
  //   → main.js §7을 제거하고 Ctrl+Z(목차 Undo)를 이곳으로 이관.
  document.addEventListener('keydown',e=>{
    // ★ Phase 16: 열린 모달 안에서 Tab 포커스 순환 (입력란에서도 동작해야 하므로 입력란 거르기 전에 처리)
    if(e.key==='Tab'&&_trapModalTab(e)) return;
    // Esc: 열린 모달 닫기 — ★ Phase 16: 모달 안 입력란에 포커스가 있어도 닫히도록 입력란 거르기 전으로 이동
    //   (이전: 표지 검색 모달은 열리자마자 검색창에 포커스가 가서 Esc가 무시됨)
    if(e.key==='Escape'){
      const ov=[...document.querySelectorAll('.modal-overlay.show')].pop();
      if(ov){
        ov.querySelectorAll('[data-action]').forEach(el=>{ if(el.dataset.action?.includes('close'))el.click(); });
        return;
      }
    }
    // ★ Phase 16: role="button"인 div·span(스킨 견본 등)도 Enter/Space로 실행
    if((e.key==='Enter'||e.key===' ')&&e.target?.getAttribute?.('role')==='button'&&e.target.dataset?.action&&!/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)){
      e.preventDefault(); e.target.click(); return;
    }
    const tag=(e.target?.tagName||'').toUpperCase();
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||e.target?.isContentEditable) return;
    if(e.ctrlKey||e.metaKey){
      // ★ Phase 30: SHORTCUTS 표 한 곳에서 판별 (화면 표기와 같은 출처)
      const sc=SHORTCUTS.find(s=>s.match(e));
      if(sc){ e.preventDefault(); sc.run(); }
    }
  });
}

function setupEventDelegate(){
  EventDelegate.registerAll({
    toggleTheme:   () => toggleTheme(),
    switchPage:    (el) => switchPage(el.dataset.page),
    // ── TXT 파일 목록 버튼 ──
    addMoreTxt:    () => document.getElementById('txtIn')?.click(),
    sortTxtAuto:   () => {
      if(!S?.txtFiles?.length) return;
      S.txtFiles = typeof smartSortFiles==='function' ? smartSortFiles(S.txtFiles) : [...S.txtFiles].sort((a,b)=>{
        const n=(s)=>s.replace(/(\d+)/g,m=>m.padStart(10,'0'));
        return n(a.name)<n(b.name)?-1:1;
      });
      typeof renderTxtFileList==='function'&&renderTxtFileList();
      Toast.success('숫자 기준 자동 정렬 완료');
    },
    sortTxtAlpha:  () => {
      if(!S?.txtFiles?.length) return;
      S.txtFiles = [...S.txtFiles].sort((a,b)=>a.name.localeCompare(b.name,'ko'));
      typeof renderTxtFileList==='function'&&renderTxtFileList();
      Toast.success('사전순 정렬 완료');
    },
    resetAll:      () => typeof resetAll==='function'&&resetAll(),
    resetConvertAll: () => typeof resetConvertAll==='function'&&resetConvertAll(),
    resetConvertTxt: () => typeof resetConvertTxt==='function'&&resetConvertTxt(),
    resetConvertCover: () => typeof resetConvertCover==='function'&&resetConvertCover(),
    resetBatchAll: () => typeof resetBatchAll==='function'&&resetBatchAll(),
    resetBatchTxt: () => typeof resetBatchTxt==='function'&&resetBatchTxt(),
    resetBatchEpub: () => typeof resetBatchEpub==='function'&&resetBatchEpub(),   // ★ EPUB 검수
    openEpubFolder: () => typeof openEpubFolder==='function'&&openEpubFolder(),   // ★ Phase 45
    restoreEpubBackup: (el) => typeof restoreEpubBackup==='function'&&restoreEpubBackup(el?.dataset?.at),
    clearEpubBackups: () => typeof clearEpubBackups==='function'&&clearEpubBackups(),
    resetBatchCover: () => typeof resetBatchCover==='function'&&resetBatchCover(),
    resetEditAll:  () => typeof resetEditAll==='function'&&resetEditAll(),
    resetEditEpub: () => typeof resetEditEpub==='function'&&resetEditEpub(),
    resetAllSettings: () => typeof resetAllSettings==='function'&&resetAllSettings(),
    startConvert:  () => typeof startConvert==='function'&&startConvert(),
    startBatch:    () => typeof startBatch==='function'&&startBatch(),
    downloadBatchZip: () => typeof downloadBatchZip==='function'&&downloadBatchZip(),
    startEditEpub: () => typeof startEditEpub==='function'&&startEditEpub(),
    downloadEditEpub: () => typeof downloadEditEpub==='function'&&downloadEditEpub(),
    downloadEpub:  () => typeof downloadEpub==='function'&&downloadEpub(),
    shareEpub:     () => typeof shareEpub==='function'&&shareEpub(),
    startSplit:    (el) => typeof startSplit==='function'&&startSplit(parseInt(el.dataset.n||'5')),
    openCoverModal: (el) => typeof openCoverModal==='function'&&openCoverModal(el.dataset.mode||'convert'),
    closeCoverModal: () => typeof closeCoverModal==='function'&&closeCoverModal(),
    runCoverSearch: () => typeof runCoverSearch==='function'&&runCoverSearch(),
    abortCoverSearch: () => typeof abortCoverSearch==='function'&&abortCoverSearch(),
    applyCoverUrl: (el) => typeof applyCoverUrl==='function'&&applyCoverUrl(el.dataset.inp,el.dataset.thumb,el.dataset.name,el.dataset.mode,el),
    clearCssImport: () => typeof clearCssImport==='function'&&clearCssImport(),
    applyCssImport: () => typeof applyCssImport==='function'&&applyCssImport(),
    addManualIll:  () => typeof addManualIll==='function'&&addManualIll(),
    addInsManualIll: () => typeof addInsManualIll==='function'&&addInsManualIll(),
    addEditIllRow: () => typeof addEditIllRow==='function'&&addEditIllRow(),
    addDirectEditIllRow: () => typeof addDirectEditIllRow==='function'&&addDirectEditIllRow(),
    applyInsTocRange: (el) => typeof applyInsTocRange==='function'&&applyInsTocRange(el.dataset.mode),
    toggleAllInsToc: (el) => typeof toggleAllInsToc==='function'&&toggleAllInsToc(el.dataset.val==='true'),
    extractEpubImages: () => typeof extractEpubImages==='function'&&extractEpubImages(),
    // ★ Phase 33: 사용자가 누른 '목차 확인'·'전체 보기'만 목차 편집 패널을 펼침 (파일 로드 직후 자동 감지는 접힌 채)
    previewToc:    () => { typeof openTocEditor==='function'&&openTocEditor(); return typeof previewToc==='function'&&previewToc(); },
    // ★ 버튼(data-action)은 있었지만 핸들러 미등록으로 클릭해도 무반응이던 4종 연결
    applySmartPat:      () => typeof applySmartPat==='function'&&applySmartPat(),
    applySelectedChips: () => typeof applySelectedChips==='function'&&applySelectedChips(),
    reloadInsToc:       () => typeof reloadInsToc==='function'&&reloadInsToc(),
    resetColors:        () => typeof resetColors==='function'&&resetColors(),
    autoSplitByInterval: () => typeof autoSplitByInterval==='function'&&autoSplitByInterval(),
    applyPat:      () => typeof applyPat==='function'&&applyPat(),
    tocTab:        (el) => typeof tocTab==='function'&&tocTab(parseInt(el.dataset.idx)),
    // ★ Phase 15: 인라인 on* 속성 제거 → 이벤트 위임 (CSP script-src 'self' — 'unsafe-inline' 없이 동작)
    setSkin:             (el) => typeof setSkin==='function'&&setSkin(el.dataset.skin),
    reloadPage:          () => location.reload(),
    closeErrorBoundary:  () => document.getElementById('errorBoundary')?.classList.remove('show'),
    browseManual:        (el) => typeof browseManual==='function'&&browseManual(parseInt(el.dataset.id,10)),
    selectIllRangeCard:  (el) => typeof selectIllRangeCard==='function'&&selectIllRangeCard(parseInt(el.dataset.id,10), parseInt(el.dataset.ci,10)),
    batchPickCover:      (el) => typeof batchPickCover==='function'&&batchPickCover(parseInt(el.dataset.idx,10)),
    showBatchToc:        (el) => typeof showBatchToc==='function'&&showBatchToc(parseInt(el.dataset.idx,10), el),
    toggleBatchPreset:   (el) => typeof toggleBatchPreset==='function'&&toggleBatchPreset(parseInt(el.dataset.idx,10)),
    batchPresetCheckAll: (el) => typeof batchPresetCheckAll==='function'&&batchPresetCheckAll(parseInt(el.dataset.idx,10), el.dataset.val==='true'),
    batchPresetAuto:     (el) => typeof batchPresetAuto==='function'&&batchPresetAuto(parseInt(el.dataset.idx,10)),
    confirmBatchPreset:  (el) => typeof confirmBatchPreset==='function'&&confirmBatchPreset(parseInt(el.dataset.idx,10)),
    // ★ Phase 35: 일괄 변환 사전 분석 요약 — 확인이 필요한 다음 파일로 이동
    focusBatchIssue:     () => typeof focusBatchIssue==='function'&&focusBatchIssue(),
    // ★ Phase 38: 변환 목록 '확인 필요만' 보기 토글
    toggleBatchIssueFilter: () => typeof toggleBatchIssueFilter==='function'&&toggleBatchIssueFilter(),
    // ★ Phase 39: 표지 없는 파일 차례로 찾기 · 실패한 파일만 다시 변환
    findBatchBookInfo: () => typeof findBatchBookInfo==='function'&&findBatchBookInfo(),   // ★ Phase 57
    // ★ Phase 58: EPUB 목록도 같은 기능 + 저장
    findEpubBookInfo: () => typeof findBatchBookInfo==='function'&&findBatchBookInfo('epub'),
    pickEpubBooks: () => typeof pickBatchBooks==='function'&&pickBatchBooks('epub'),
    pickEpubBook: (el) => typeof pickBatchBook==='function'&&pickBatchBook(parseInt(el.dataset.idx,10),'epub'),
    googleBookAuthor: (el) => typeof googleBookAuthor==='function'&&googleBookAuthor(parseInt(el.dataset.idx,10), el.dataset.kind),   // ★ Phase 60
    clearBookMemo: () => typeof clearBookMemo==='function'&&clearBookMemo(),   // ★ Phase 62
    pickAuthorOnly: () => typeof pickAuthorOnly==='function'&&pickAuthorOnly(),   // ★ Phase 61
    skipBatchBook: () => typeof skipBatchBook==='function'&&skipBatchBook(),
    toggleTxtPickOnly: () => typeof toggleBookPickOnly==='function'&&toggleBookPickOnly('txt'),   // ★ Phase 59
    toggleEpubPickOnly: () => typeof toggleBookPickOnly==='function'&&toggleBookPickOnly('epub'),
    saveEpubBookInfo: () => typeof saveEpubBookInfo==='function'&&saveEpubBookInfo(),
    pickBatchBooks: () => typeof pickBatchBooks==='function'&&pickBatchBooks(),
    pickBatchBook: (el) => typeof pickBatchBook==='function'&&pickBatchBook(parseInt(el.dataset.idx,10)),
    findMissingBatchCovers: () => typeof findMissingBatchCovers==='function'&&findMissingBatchCovers(),
    retryFailedBatch:       () => typeof retryFailedBatch==='function'&&retryFailedBatch(),
    // ★ Phase 37: 확인 패널의 줄을 눌러 그 모양으로 패턴 만들기 (add: 지금 패턴에 더하기 · replace: 바꾸기)
    batchLinePattern:    (el) => typeof batchLinePattern==='function'&&batchLinePattern(parseInt(el.dataset.idx,10), parseInt(el.dataset.line,10), el.dataset.mode),
    applyBatchInterval:  (el) => typeof applyBatchInterval==='function'&&applyBatchInterval(parseInt(el.dataset.idx,10)),
    clearBatchInterval:  (el) => typeof clearBatchInterval==='function'&&clearBatchInterval(parseInt(el.dataset.idx,10)),
    browseEditIll:       (el) => typeof browseEditIll==='function'&&browseEditIll(parseInt(el.dataset.id,10)),
    removeDirectEditIll: (el) => typeof removeDirectEditIll==='function'&&removeDirectEditIll(parseInt(el.dataset.idx,10)),
    undoToc:             () => typeof undoToc==='function'&&undoToc(),
    deletePreset:        (el) => typeof deletePreset==='function'&&deletePreset(el.dataset.name),
    // ★ Phase 16: 미니 리더 기기 프레임
    setReaderDevice:     (el) => setReaderDevice(el.dataset.device||''),
    // ★ Phase 15: API 키 보기/숨기기
    toggleSecret: (el) => typeof toggleSecretField==='function'&&toggleSecretField(el.dataset.target, el),
    // ★ EPUB 검수 카드 (편집 탭·일괄 변환) — 항목·단어 미리보기, 맞춤법 고쳐서 받기
    epubAuditWord: (el) => typeof showEpubAuditWord==='function'&&showEpubAuditWord(el),
    epubAuditShow: (el) => typeof showEpubAuditDetail==='function'&&showEpubAuditDetail(el),
    fixEditEpubSpelling: (el) => typeof fixEditEpubSpelling==='function'&&fixEditEpubSpelling(el),
    // ★ Phase 13: 검수 리포트 항목 → '감지된 목차' 탭에서 해당 항목으로 이동
    tocReviewJump: (el) => {
      typeof tocTab==='function'&&tocTab(0);
      const i=parseInt(el.dataset.idx,10);
      if(Number.isFinite(i)) requestAnimationFrame(()=>typeof tocScrollToIndex==='function'&&tocScrollToIndex(i));
    },
    saveCurrentAsPreset: () => saveCurrentAsPreset(),
    exportSettings: () => exportSettings(),
    importSettingsBtn: () => importSettingsBtn(),
    togglePadAccordion: () => togglePadAccordion(),
    showPreview:   () => typeof showPreview==='function'&&showPreview(),
    closePreview:  () => typeof closePreview==='function'&&closePreview(),
    previewNav:    (el) => typeof previewNav==='function'&&previewNav(parseInt(el.dataset.dir)),
    histDownload:  (el) => histDownload(el.dataset.key, el.dataset.name),
    deleteHistory: (el) => deleteHistory(el.dataset.key),
    clearAllHistory: () => clearAllHistory(),
    toggleAllToc:  (el) => typeof toggleAllToc==='function'&&toggleAllToc(el.dataset.val === 'true'),
    removeDirectIllRow: (el) => { const row = document.getElementById(el.dataset.rowId); if(row) row.remove(); },
    removeAllSuspicious: () => {
      // ★ Phase 10: '본문 짧음' 항목 자신을 목차에서 제거 — 내용은 줄 순서상 앞 챕터 본문으로 이어짐(손실 없음)
      //   (이전: 짧은 항목의 '다음' 항목을 지워 멀쩡한 다음 화의 제목이 사라짐)
      const toRemove=[];
      S.tocItems.forEach((t,i)=>{ if(t.suspicious) toRemove.push(i); });
      toRemove.sort((a,b)=>b-a);
      if(toRemove.length>0) typeof _saveTocSnapshot==='function'&&_saveTocSnapshot();
      toRemove.forEach(i=>S.tocItems.splice(i,1));
      if(typeof _tocCommit==='function') _tocCommit();
      else typeof renderTocItems==='function'&&renderTocItems();
      document.getElementById('susp-toast')?.remove();
      if(toRemove.length>0) Toast.success('오감지 챕터 '+toRemove.length+'개를 목차에서 제거했어요.');
    },
    downloadSplitZip: () => typeof downloadSplitZip==='function'&&downloadSplitZip(),
    removeManualIllRow: (el) => { const row = document.getElementById(el.dataset.rowId); if (row) row.remove(); },
    removeEditIllRow: (el) => { const row = document.getElementById(el.dataset.rowId); if (row) row.remove(); },
    toggleChipGroup:         ()   => toggleChipGroup(),
    switchEditTab:          (el) => typeof switchEditTab==='function'&&switchEditTab(el.dataset.tab),
    eTocTab:                (el) => typeof eTocTab==='function'&&eTocTab(parseInt(el.dataset.idx)),
    eToggleAllToc:          (el) => typeof eToggleAllToc==='function'&&eToggleAllToc(el.dataset.val==='true'),
    previewEpubToc:         ()   => typeof previewEpubToc==='function'&&previewEpubToc(),
    applyESmartPat:         ()   => typeof applyESmartPat==='function'&&applyESmartPat(),
    applyETocSelectedChips: ()   => typeof applyETocSelectedChips==='function'&&applyETocSelectedChips(),
    applyEPat:              ()   => typeof applyEPat==='function'&&applyEPat(),
    directEditTocCheckAll:  (el) => typeof directEditTocCheckAll==='function'&&directEditTocCheckAll(el.dataset.val==='true'),
    directEditTocMoveUp:    ()   => typeof directEditTocMoveUp==='function'&&directEditTocMoveUp(),
    directEditTocMoveDown:  ()   => typeof directEditTocMoveDown==='function'&&directEditTocMoveDown(),
    directEditCssPreset:    (el) => typeof directEditCssPreset==='function'&&directEditCssPreset(el.dataset.preset),
    clearDirectEditCss:     ()   => { const el=document.getElementById('directEditCssInput'); if(el) el.value=''; },
    applyDirectEdit:        ()   => typeof applyDirectEdit==='function'&&applyDirectEdit(),
    downloadDirectEditEpub: ()   => typeof downloadDirectEditEpub==='function'&&downloadDirectEditEpub(),
  });

  EventDelegate.init();

  // ── 모달 오버레이 클릭 닫기 ──
  document.addEventListener('click', e => {
    const overlay = e.target.closest('[data-action-overlay]');
    if (overlay && e.target === overlay) {
      const fn = overlay.dataset.actionOverlay;
      if (fn === 'closePreview')    typeof closePreview==='function'&&closePreview();
      if (fn === 'closeCoverModal') typeof closeCoverModal==='function'&&closeCoverModal();
    }
  });

  // ★ [G.16] 모달 오픈 시 body.modal-open 토글 → CSS scale/blur 배경 효과
  (function _setupModalBodyClass(){
    // ★ Phase 16: 모달 포커스 관리 — 열리면 첫 입력/버튼으로 이동, 닫히면 열기 전 위치로 복귀
    const opened=new Map();   // overlay → 열기 전 포커스 요소
    // 여는 함수가 곧바로 모달 안 입력란에 포커스를 주는 경우가 있어(표지 검색) 모달 밖 마지막 포커스를 따로 기억
    let lastOutside=null;
    document.addEventListener('focusin', e=>{ if(!e.target?.closest?.('.modal-overlay')) lastOutside=e.target; });
    const observer=new MutationObserver(()=>{
      const open=[...document.querySelectorAll('.modal-overlay.show')];
      document.body.classList.toggle('modal-open',open.length>0);
      open.forEach(ov=>{
        if(opened.has(ov)) return;
        opened.set(ov, ov.contains(document.activeElement)?lastOutside:document.activeElement);
        requestAnimationFrame(()=>{
          const f=_modalFocusables(ov);
          (f.find(el=>el.matches('input,textarea,select'))||f[0])?.focus?.();
        });
      });
      [...opened.keys()].forEach(ov=>{
        if(open.includes(ov)) return;
        const prev=opened.get(ov); opened.delete(ov);
        if(prev&&document.contains(prev)) prev.focus?.();
      });
    });
    observer.observe(document.body,{subtree:true,attributeFilter:['class'],attributes:true});
  })();

  // ── 복사 버튼 툴팁 ──
  document.addEventListener('click', e=>{
    const copyBtn=e.target.closest('[data-copy]');
    if(!copyBtn) return;
    const text=copyBtn.getAttribute('data-copy-text')||copyBtn.textContent;
    navigator.clipboard?.writeText(text).then(()=>{
      copyBtn.querySelector('.copy-tooltip')?.remove();
      const tip=document.createElement('span');
      tip.className='copy-tooltip';
      tip.textContent='복사됨!';
      copyBtn.appendChild(tip);
      setTimeout(()=>tip.remove(), 1050);
    }).catch(()=>{});
  });

  // ── EventBus 구독 ──
  EventBus.on('page:changed', ({name}) => {
    if (name === 'history') typeof renderHistory==='function'&&renderHistory();
  });

  // ── StateManager 구독 ──
  // ★ Phase 16: 파일 목록이 바뀌면(새 배열 교체) 하단 변환 바·변환 버튼 상태를 구독으로 갱신
  //   (이전: handleTxt·reset 등 호출 지점마다 updateBtmBar를 직접 불러 순서 변경·개별 제거 후에는 갱신 누락)
  _sStore.subscribe((state, prev) => {
    if (state.txtFiles !== prev?.txtFiles) updateBtmBar(state.txtFiles);
    // ★ Phase 17: 변환 결과 → 하단 다운로드 바 (생기면 표시, 사라지면 숨기고 변환 바로)
    //   (이전: 변환 완료·초기화 지점마다 바를 직접 조작)
    if (state.epubBlob !== prev?.epubBlob) {
      if (state.epubBlob) typeof _showEpubDownloadBar==='function'&&_showEpubDownloadBar(state.epubName);
      else typeof _hideEpubDownloadBar==='function'&&_hideEpubDownloadBar();
    }
    // ★ Phase 17: 변환 중 → 변환 버튼 비활성·aria-busy (재진입 방지 표시)
    if (state.converting !== prev?.converting) {
      const btn = document.getElementById('convertBtn');
      if (btn) {
        btn.disabled = !!state.converting;
        if (state.converting) btn.setAttribute('aria-busy','true'); else btn.removeAttribute('aria-busy');
      }
    }
    // ★ 엄격한 문맥 검증 상태 → 체크박스 (상태가 단일 기준)
    if (state.tocStrictContext !== prev?.tocStrictContext) {
      const sc = document.getElementById('optStrictTocCtx');
      if (sc && sc.checked !== (state.tocStrictContext !== false)) sc.checked = state.tocStrictContext !== false;
    }
    const bar = document.getElementById('convertResetBar');
    setShown(bar, !!(state.txtFiles.length || state.coverFile));
    if(state.tocItems) {
      typeof updateFeedFromToc==='function'&&updateFeedFromToc(state.tocItems);
      typeof scheduleCleanupDiff==='function'&&scheduleCleanupDiff();   // ★ Phase 34: 목차가 바뀌면 전후 비교도 (펼쳐져 있을 때만)
      updateMiniReader&&updateMiniReader();
    }
  });
}

// ══════════════════════════════════════════════════════════════
// 🚀 window.initUiState — UI 초기화 함수 (외부 노출)
//
// ★ Phase 4 구조 개선:
//   이전: window.addEventListener('DOMContentLoaded', () => { ... })
//         → ui-state.js 자체 DOMContentLoaded 소유 → main.js와 충돌 가능
//   이후: window.initUiState() 를 main.js의 DOMContentLoaded 핸들러에서
//         호출 → 초기화 순서 main.js가 단독 제어
//
// 호출 시점: main.js § 5 DOMContentLoaded 오케스트레이터 내부
// ══════════════════════════════════════════════════════════════
// ★ Phase 16: 모달 포커스 대상 / Tab 순환
function _modalFocusables(root){
  return [...(root?.querySelectorAll?.('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')||[])]
    .filter(el=>el.offsetParent!==null||el===document.activeElement);
}
function _trapModalTab(e){
  const open=[...document.querySelectorAll('.modal-overlay.show')].pop();
  if(!open) return false;
  const f=_modalFocusables(open);
  if(!f.length) return false;
  const first=f[0], last=f[f.length-1], cur=document.activeElement;
  if(!open.contains(cur)){ e.preventDefault(); first.focus(); return true; }
  if(e.shiftKey&&cur===first){ e.preventDefault(); last.focus(); return true; }
  if(!e.shiftKey&&cur===last){ e.preventDefault(); first.focus(); return true; }
  return false;
}

// ★ Phase 16: 설치한 앱에서 .txt 파일 열기 (manifest file_handlers → launchQueue)
function _setupLaunchQueue(){
  if(!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async params=>{
    try{
      if(!params?.files?.length) return;
      const files=(await Promise.all(params.files.map(h=>h.getFile()))).filter(f=>/\.txt$/i.test(f.name));
      if(!files.length) return;
      window.__launchedWithFiles=true;   // 작업 복원 제안보다 우선
      typeof switchPage==='function'&&switchPage('convert');
      typeof handleTxt==='function'&&handleTxt(files, false);
    }catch(err){ console.warn('[launchQueue]', err); }
  });
}

window.initUiState = function initUiState(){
  // ★ Phase 16: 미니 리더 기기 프레임 복원
  try{ const d=localStorage.getItem('novelepub_reader_device'); if(d) setReaderDevice(d); }catch(e){}
  // ★ Phase 16: 앱 설치 후 .txt 파일 열기 + 이전 작업 복원 제안
  _setupLaunchQueue();
  typeof setupSessionAutosave==='function'&&setupSessionAutosave();
  // ★ 2단계 연결: convert.js의 DOM 캐싱 초기화 함수 호출
  // DOMContentLoaded 이후 DOM이 준비된 이 시점에 progBar 등 엘리먼트를 1회 캐싱
  if(typeof window._initProgEls === 'function') window._initProgEls();

  // ★ [G.6] 헤더 스마트 가드 축소 — 스크롤 다운 시 .hdr에 .compact 클래스 토글
  (function _setupHeaderCompact(){
    const hdr=document.querySelector('.hdr');
    if(!hdr) return;
    // ★ 탭 바(sticky)가 헤더 바로 아래 붙도록 실제 헤더 높이를 --hdr-h로 공유 (축소 애니메이션 포함)
    const _syncHdrH=()=>document.documentElement.style.setProperty('--hdr-h', hdr.getBoundingClientRect().height+'px');
    _syncHdrH();
    // border-box 관찰: 축소(.compact)는 padding만 바뀌므로 기본(content-box) 관찰로는 감지되지 않음
    if(typeof ResizeObserver!=='undefined') new ResizeObserver(_syncHdrH).observe(hdr,{box:'border-box'});
    hdr.addEventListener('transitionend',_syncHdrH); // 축소 애니메이션 종료 시점 최종 높이 확정
    let _hdrTicking=false;
    const THRESHOLD=40;
    function _onScroll(){
      if(_hdrTicking) return;
      _hdrTicking=true;
      requestAnimationFrame(()=>{
        hdr.classList.toggle('compact', window.scrollY > THRESHOLD);
        _hdrTicking=false;
      });
    }
    window.addEventListener('scroll',_onScroll,{passive:true});
  })();

  // ★ [G.5] 초기 탭 슬라이딩 인디케이터 위치 설정 (활성 탭 기준)
  requestAnimationFrame(()=>{
    const activeTab=document.querySelector('.page-tab.on');
    const tabBar=document.querySelector('.page-tabs');
    if(activeTab&&tabBar){
      const tabRect=activeTab.getBoundingClientRect();
      const barRect=tabBar.getBoundingClientRect();
      const x=tabRect.left-barRect.left+tabBar.scrollLeft;
      tabBar.style.setProperty('--tab-indicator-x',x+'px');
      tabBar.style.setProperty('--tab-indicator-w',tabRect.width+'px');
    }
  });

  // ★ UX-PD: Progressive Disclosure — 초기 로드 시 패턴 영역 흐리게 설정
  // 파일 드롭 전에는 패턴 입력이 주 액션이 아님을 시각적으로 표현
  // 파일이 없으면 목차 확인·간격 분할 버튼만 비활성 표시 (영역 전체를 흐리게 하지 않음)
  if(!S.txtFiles.length) typeof setPatIdle==='function'&&setPatIdle(true);

  initTheme();
  loadCssSettings();
  loadExtraSettings();
  loadApiSettings();
  buildFontDropdown&&buildFontDropdown();
  loadUserPrefs();
  buildPatHelpers();
  setupDragDrop();
  setupEventListeners();
  setupEventDelegate();
  applyShortcutLabels();
  updateSettingsSummary();
  // ★ Phase 45: 폴더 저장은 지원 브라우저에서만 · 보관한 원본 목록
  setShown(document.getElementById('batchFolderRow'), typeof folderSaveSupported==='function'&&folderSaveSupported());
  typeof renderEpubBackups==='function'&&renderEpubBackups();
  typeof _syncBatchSpellControl==='function'&&_syncBatchSpellControl();   // ★ Phase 43: 기억한 선택을 토글에 반영
  renderCssPresetList&&renderCssPresetList();
  typeof renderHistory==='function'&&renderHistory();
  initSkin&&initSkin();
  buildFontDropdown&&buildFontDropdown();
  updateFontPreview&&updateFontPreview();

  // 폰트/슬라이더 change 이벤트
  ['cssFont','cssFontSize','cssLine',
   'cssPadTop','cssPadBottom','cssPadLeft','cssPadRight'].forEach(id=>{
    document.getElementById(id)?.addEventListener('change', ()=>{
      updateFontPreview&&updateFontPreview();
      saveUserPrefs&&saveUserPrefs();
      saveCssSettings&&saveCssSettings();
    });
    if(id.startsWith('cssPad')){
      document.getElementById(id)?.addEventListener('input', ()=>{
        const slEl=document.getElementById(id+'Slider');
        const numEl=document.getElementById(id);
        if(slEl&&numEl) slEl.value=numEl.value;
        saveUserPrefs&&saveUserPrefs();
        saveCssSettings&&saveCssSettings();
      });
    }
  });
  // cssPadXxxSlider의 input 이벤트는 data-input-action="syncPadXxx" 핸들러가 처리 (중복 제거)
  ['optItalic','optIndent','optMergeShortLines'].forEach(id=>{
    document.getElementById(id)?.addEventListener('change', saveUserPrefs);
  });

  document.getElementById('histSearchInp')?.addEventListener('input', ()=>filterHistory&&filterHistory());
  document.getElementById('histFilterHasFile')?.addEventListener('click', function(){ toggleHistFilter&&toggleHistFilter(this); });
  // ★ ID 교정: index.html 실제 입력창 = 'coverSearchQ'
  document.getElementById('coverSearchQ')?.addEventListener('keydown', e=>{ if(e.key==='Enter') typeof runCoverSearch==='function'&&runCoverSearch(); });
  // (padAccordionToggle 클릭은 data-action="togglePadAccordion" EventDelegate가 처리 — 중복 리스너 제거)

  // ★ _bindCoverSearchBackup: 표지 검색 버튼 이벤트 위임 세이프티 가드
  // data-action="openCoverModal"이 EventDelegate에 등록되어 있는지 런타임 이중 확인
  // EventDelegate 초기화 실패 등 예외 상황에서도 표지 검색 버튼이 반응하도록 보장
  (function _bindCoverSearchBackup(){
    requestAnimationFrame(()=>{
      document.querySelectorAll('[data-action="openCoverModal"]').forEach(btn=>{
        // 이미 EventDelegate가 처리하고 있으나, 만약 놓친 경우를 위한 직접 바인딩
        // onclick은 EventDelegate와 중복되지 않도록 data-backup 마커로 구분
        if(btn.dataset.backupBound) return;
        btn.dataset.backupBound = '1';
        btn.addEventListener('click', function(){
          const mode = btn.dataset.mode || 'convert';
          if(typeof window.openCoverModal === 'function'){
            window.openCoverModal(mode);
          } else if(typeof openCoverSearchModal === 'function'){
            openCoverSearchModal(mode);
          }
        });
      });
    });
  })();

  const lineVal=document.getElementById('cssLine')?.value||'1.9';
  syncSelect('cssLine','cssLineSlider','cssLineVal',lineVal);
  const sizeVal=document.getElementById('cssFontSize')?.value||'1em';
  syncSelect('cssFontSize','cssFontSizeSlider','cssFontSizeVal',sizeVal);

  // suspThresholdSlider 초기값 복원
  (()=>{
    let savedThr = 50;
    try{ savedThr = parseInt(localStorage.getItem('novelepub_susp_threshold')||'50')||50; }catch(e){}
    const slider = document.getElementById('suspThresholdSlider');
    const display = document.getElementById('suspThresholdVal');
    if(slider){ slider.value = String(savedThr); }
    if(display){ display.textContent = savedThr + '자'; }
  })();

  // 커스텀 폰트 복원
  SettingsDB.get('customFontFace').then(face=>{
    if(!face) return;
    // ★ Phase 12: 이전 버전이 저장한 손상 폰트(base64 중간 패딩·format("ttf"))는 적용하지 않고 재업로드 안내
    if(typeof _isValidFontFace==='function'&&!_isValidFontFace(face)){
      SettingsDB.set('customFontFace','').catch(()=>{});
      SettingsDB.set('customFontName','').catch(()=>{});
      Toast?.warn?.('저장된 커스텀 폰트가 이전 버전 오류로 손상돼 있어요. 설정 탭에서 폰트 파일을 다시 올려주세요.', 8000);
      return;
    }
    {
      SettingsDB.get('customFontName').then(name=>{
        customFontFace = face;
        customFontName = name||'커스텀폰트';
        const opt=document.getElementById('customFontOpt');
        if(opt){opt.textContent=customFontName;setShown(opt,true);opt.value='"'+customFontName+'",serif';
          // ★ Phase 23: 저장된 글꼴 선택이 커스텀 폰트였으면 이제 선택
          //   이전: loadCssSettings가 이 옵션 값이 정해지기 전에 복원 → 일치하는 옵션이 없어 기본 글꼴로 돌아감
          //         → 폰트 파일은 EPUB에 들어가지만 본문 글꼴은 다른 폰트 (용량만 늘고 적용 안 됨)
          try{
            const saved=JSON.parse(localStorage.getItem('epub_css')||'{}');
            const sel=document.getElementById('cssFont');
            if(sel&&saved.font===opt.value&&sel.value!==opt.value){ sel.value=opt.value; typeof updateCssPreview==='function'&&updateCssPreview(); }
          }catch(e){}
          // ★ Phase 27: 변환 화면 폰트 목록에도 커스텀 폰트 반영
          typeof updateSettingsSummary==='function'&&updateSettingsSummary();
        }
      });
    }
  }).catch(()=>{});
};

// ★ 모바일 스와이프 탭 전환
(function setupSwipe(){
  // ★ switchPage의 pages 배열과 반드시 동일 순서 유지
  const pages = ['convert','edit','batch','history','settings'];
  let _swX = null, _swY = null, _swActive = false;
  document.addEventListener('touchstart', e=>{
    if(e.target.closest('.txt-file-row,.toc-drag-handle,.toc-item,.ch-list,.toc-body,.modal-overlay')) return;
    if(e.touches.length !== 1) return;
    _swX = e.touches[0].clientX; _swY = e.touches[0].clientY; _swActive = true;
  }, {passive:true});
  document.addEventListener('touchmove', e=>{
    if(!_swActive || _swX===null || _swY===null) return;
    const dx = e.touches[0].clientX - _swX;
    const dy = e.touches[0].clientY - _swY;
    if(Math.abs(dy) > Math.abs(dx)) _swActive = false;
  }, {passive:true});
  document.addEventListener('touchend', e=>{
    if(!_swActive || _swX===null) return;
    const dx = e.changedTouches[0].clientX - _swX;
    _swX = null; _swY = null; _swActive = false;
    if(Math.abs(dx) < 52) return;
    const curTab = document.querySelector('.page-tab.on');
    if(!curTab) return;
    const curPage = curTab.dataset.page;
    const curIdx = pages.indexOf(curPage);
    if(curIdx < 0) return;
    const nextIdx = dx < 0 ? Math.min(curIdx + 1, pages.length - 1) : Math.max(curIdx - 1, 0);
    if(nextIdx !== curIdx) switchPage(pages[nextIdx]);
  }, {passive:true});
})();

// ── 실시간 피드백 피드 갱신 ──
function updateFeedFromToc(tocArray){
  const feed=document.getElementById('regexFeed');
  const list=document.getElementById('regexFeedList');
  const badge=document.getElementById('detectBadge');
  const stat=document.getElementById('regexFeedStat');
  if(!feed) return;
  // ★ L-13 FIX: tocArray null/undefined 방어 — 피드 DOM 잔류 방지
  if(!tocArray || !Array.isArray(tocArray)){
    setShown(feed,false);
    return;
  }
  setShown(feed,true);
  const total=tocArray?tocArray.length:0;
  // ★ FIX-07: getSuspThreshold() 사용 (DOM 슬라이더 실시간 반영)
  const suspThreshold = typeof getSuspThreshold==='function' ? getSuspThreshold() : 50;
  // ★ 글자수 집계 (bodyLen 기반)
  let totalChars = 0;
  if(total > 0){
    tocArray.forEach(c=>{ totalChars += c.bodyLen||0; });
  }
  const avgChars = total > 0 ? Math.round(totalChars / total) : 0;
  const totalCharsStr = totalChars >= 10000
    ? (totalChars/10000).toFixed(1)+'만자'
    : totalChars.toLocaleString()+'자';
  const shortCount=total?tocArray.filter(c=>(c.bodyLen||0) > 0 && (c.bodyLen||0) < suspThreshold).length:0;
  if(badge){
    badge.className='detect-badge'+(total===0?' zero':shortCount>0?' warn':'');
    badge.innerHTML=total>0
      ?`<span class="detect-badge-num">${total}</span>개 장 감지됨`
      :'감지된 챕터 없음';
  }
  if(list&&total>0){
    const preview=(tocArray||[]).slice(0,8);
    list.innerHTML=preview.map((ch,i)=>{
      const chars = ch.bodyLen||0;
      const isShort=chars>0&&chars<suspThreshold;
      const badgeCls='feed-item-badge'+(isShort?' short':chars>0?' ok':'');
      const badgeTxt=chars>0?(isShort?`${chars}자`:`${chars.toLocaleString()}자`):'';
      const prev=(typeof _tocItemText==='function'?_tocItemText(ch,120):'').replace(/\n/g,' ').slice(0,60);
      const titleSafe=(ch.title||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const prevSafe=prev.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      return `<div class="feed-item"><span class="feed-item-num">${i+1}</span><div class="feed-item-body"><div class="feed-item-title">${titleSafe}</div><div class="feed-item-preview">${prevSafe?prevSafe+'…':'&nbsp;'}</div></div>${badgeTxt?`<span class="${badgeCls}">${badgeTxt}</span>`:''}</div>`;
    }).join('');
  }else if(list){
    list.innerHTML='<div class="regex-feed-empty"><div class="regex-feed-empty-icon">'+icon('file')+'</div>'+((S.txtFiles?.length)?'패턴을 입력하거나 목차 확인을 눌러주세요':'파일을 넣으면 챕터 감지 결과가 여기에 표시돼요')+'</div>';
  }
  if(stat){
    // ★ 총글자수 · 평균 글자수 표시
    const charInfo = total > 0 ? `${totalCharsStr} · 평균 ${avgChars.toLocaleString()}자` : '';
    const shortInfo = shortCount > 0 ? ` · 짧은챕터 ${shortCount}개(기준:${suspThreshold}자)` : '';
    if(total>8){
      stat.textContent = `1–8 / ${total}개 · ${charInfo}${shortInfo}`;
    } else if(total>0){
      stat.textContent = `총 ${total}개 · ${charInfo}${shortInfo}`;
    } else {
      stat.textContent = ' ';
    }
  }
}

// ══════════════════════════════════════════
// 🔍 Module: Encoding (EUC-KR/UTF-8 자동 감지)
// ══════════════════════════════════════════
// 마지막 감지된 인코딩 저장
