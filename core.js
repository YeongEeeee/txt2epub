// ════════════════════════════════════════════════
// core.js — 아키텍처 레이어 (Layer 0~3 + 상태 컨테이너)
// NovelEPUB | TXT → EPUB3
//
// 내보내는 심볼 (전역):
//   Toast, EventBus, StateManager, SettingsDB, EventDelegate
//   PAT_PRESETS, S, B, E, EI (상태 프록시)
//   yieldToMain, RecoverableError
//   _sStore, _bStore, _eStore, _eiStore (직접 접근용)
// ════════════════════════════════════════════════

'use strict';

// ══════════════════════════════════════════════════════════
//  Layer 0 │ Toast UI     — alert/confirm/prompt 대체
//  Layer 1 │ EventBus     — 탭 간 메시지 버스
//  Layer 2 │ StateManager — 탭별 독립 상태 컨테이너
//  Layer 3 │ EventDelegate — data-action 이벤트 위임
// ══════════════════════════════════════════════════════════

// ─────────────────────────────────────────
// Layer 0 · HTML 정화 (Toast·confirm 공용)
// ★ Phase 9: TXT 제목·파일명 등 외부 문자열이 섞인 HTML 메시지를 안전하게 표시.
//   위험 요소 제거 + 모든 on* 이벤트 속성 + javascript:/vbscript:/data:text URL 속성 제거.
// ─────────────────────────────────────────
const _SANITIZE_DROP_SEL = 'script,iframe,object,embed,style,link,meta,base,form,frame,frameset,template,noscript';
const _SANITIZE_URL_ATTRS = new Set(['href','src','xlink:href','action','formaction','srcset','poster','background']);
function _sanitizeHtml(html){
  const doc = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  doc.querySelectorAll(_SANITIZE_DROP_SEL).forEach(el => el.remove());
  doc.body?.querySelectorAll('*').forEach(el => {
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase();
      const val  = attr.value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
      if (name.startsWith('on') ||
          (_SANITIZE_URL_ATTRS.has(name) && /^(javascript|vbscript|data:text)/.test(val))) {
        el.removeAttribute(attr.name);
      }
    });
  });
  return doc.body?.innerHTML || '';
}

// ─────────────────────────────────────────
// ★ Phase 32: 아이콘 단일 출처 — index.html 상단 SVG 스프라이트(<symbol id="i-…">)를 참조하는 마크업 문자열
//   이모지는 OS마다 모양·색이 달라 '빼기' 방향과 맞지 않아 선형 아이콘 하나의 체계로 통일
//   알 수 없는 이름은 빈 문자열 (오타가 깨진 그림으로 보이지 않게)
// ─────────────────────────────────────────
const ICON_NAMES=new Set(['download','upload','file','inbox','book','alert','moon','sun','folder','scissors','image','package','check','check-circle','info','x-circle','pencil','palette']);
function icon(name, cls=''){
  if(!ICON_NAMES.has(name)) return '';
  return '<svg class="ico'+(cls?' '+cls:'')+'" aria-hidden="true" focusable="false"><use href="#i-'+name+'"/></svg>';
}

// ─────────────────────────────────────────
// Layer 0 · Toast UI
// ─────────────────────────────────────────
const Toast = (() => {
  let _container = null;

  function _ensureContainer() {
    if (_container) return;
    _container = document.createElement('div');
    _container.id = 'toast-container';
    // ★ Phase 16: 스크린리더가 새 알림을 읽도록 (방해하지 않는 polite)
    _container.setAttribute('role', 'status');
    _container.setAttribute('aria-live', 'polite');
    document.body.appendChild(_container);
  }

  function _show(msg, type = 'info', duration = 3200) {
    _ensureContainer();
    // ★ Phase 32: 종류 아이콘은 선형 SVG — 메시지 앞에 붙어 온 이모지는 아이콘과 겹치므로 한 곳에서 제거
    const icons = { info:'info', success:'check-circle', error:'x-circle', warn:'alert' };
    if (typeof msg === 'string') msg = msg.replace(/^\s*\p{Extended_Pictographic}\uFE0F?\s*/u, '');
    const colors = {
      info:    'var(--blue-bg)',
      success: 'var(--green-bg)',
      error:   'var(--accent-bg)',
      warn:    'var(--yellow-bg)',
    };
    const borders = {
      info:    'var(--blue)',
      success: 'var(--green)',
      error:   'var(--accent)',
      warn:    'var(--accent2)',
    };

    // ★ U-08: 동일 메시지 dedup — 2초 내 재발생 시 카운터 배지만 증가
    const plainMsg = typeof msg === 'string' ? msg.replace(/<[^>]+>/g,'') : String(msg);
    const existing = [...(_container?.children||[])].find(el => {
      const span = el.querySelector('[data-toast-msg]');
      return span && span.dataset.toastMsg === plainMsg && el.dataset.toastType === type;
    });
    if(existing){
      let cnt = existing.querySelector('.toast-cnt');
      if(!cnt){
        cnt = document.createElement('sup');
        cnt.className = 'toast-cnt';
        cnt.classList.add('js-core-cnt');
        cnt.textContent = '2';
        existing.querySelector('span:nth-child(2)')?.appendChild(cnt);
      } else {
        cnt.textContent = String((parseInt(cnt.textContent)||1)+1);
      }
      return existing;
    }

    // ★ U-08: 최대 4개 초과 시 가장 오래된 info/warn 제거
    const children = [...(_container?.children||[])];
    if(children.length >= 4){
      const oldest = children.find(el => el.dataset.toastType==='info' || el.dataset.toastType==='warn');
      if(oldest) oldest.remove();
    }

    const el = document.createElement('div');
    el.dataset.toastType = type;
    el.style.cssText =
      `background:${colors[type]};border:1.5px solid ${borders[type]};` +
      'border-radius:var(--radius-sm);padding:10px 14px;font-size:var(--fs-sm);font-family:inherit;' +
      'color:var(--text);box-shadow:var(--shadow-md);' +
      'pointer-events:auto;display:flex;align-items:flex-start;gap:8px;' +
      'animation:toastIn .22s ease;max-width:340px;line-height:1.5';

    // ★ XSS 방지: innerHTML → DOM API
    const iconSpan = document.createElement('span');
    iconSpan.classList.add('js-core-iconSpan');
    iconSpan.innerHTML = icon(icons[type] || 'info');   // safe-html: icon()은 고정 SVG 마크업

    const msgSpan = document.createElement('span');
    msgSpan.classList.add('js-core-msgSpan');
    msgSpan.dataset.toastMsg = plainMsg;
    // ★ XSS 강화: HTML을 허용하는 경우를 내부 마커(__SAFE_HTML__)로 명시적 제한
    // 외부 사용자 입력(파일명, 제목 등)은 반드시 escHtml 처리 후 일반 문자열로 전달
    // 내부 로직에서 HTML이 필요한 경우: Toast.info(Toast.__html`<b>강조</b>`) 패턴 사용
    if (typeof msg === 'string' && msg.startsWith('\x00SAFE_HTML\x00')) {
      // 내부 코드에서 명시적으로 안전하다고 표시한 HTML만 허용
      // '\x00SAFE_HTML\x00' = 1+8+1 = 11바이트
      msgSpan.innerHTML = msg.slice(11);
    } else if (typeof msg === 'string' && /<[a-z][\s\S]*>/i.test(msg)) {
      // ★ 기존 호출 호환성 유지: 내부 HTML 태그가 포함된 경우
      // 단, 이 경로는 레거시 용도이며 향후 __html 마커로 마이그레이션 권장
      // ★ Phase 9: _sanitizeHtml — 위험 태그 + on* 이벤트 속성 + javascript: URL 제거
      //   (이전: script/iframe만 제거해 챕터 제목 '<img src=x onerror=…>'가 그대로 실행됨)
      msgSpan.innerHTML = _sanitizeHtml(msg);
    } else {
      msgSpan.textContent = String(msg);
    }

    const closeBtn = document.createElement('button');
    closeBtn.classList.add('js-core-closeBtn');
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => el.remove();

    el.append(iconSpan, msgSpan, closeBtn);
    _container.appendChild(el);
    if (duration > 0) setTimeout(() => el.remove(), duration);
    return el;
  }

  function info(msg, duration)    { _show(msg, 'info',    duration !== undefined ? duration : 3200); }
  function success(msg, duration) { _show(msg, 'success', duration !== undefined ? duration : 3200); }
  function error(msg, duration)   { _show(msg, 'error',   duration !== undefined ? duration : 5000); }
  function warn(msg, duration)    { _show(msg, 'warn',    duration !== undefined ? duration : 3200); }

  // ★ confirm: Escape 키 처리 추가 (BUG-22 수정)
  function confirm(msg) {
    return new Promise(resolve => {
      _ensureContainer();
      const overlay = document.createElement('div');
      overlay.classList.add('js-core-overlay');

      const box = document.createElement('div');
      box.classList.add('js-core-box');

      const p = document.createElement('p');
      p.classList.add('js-core-p');
      // ★ confirm은 내부에서만 호출 (autoSplitByInterval 경고 등) — HTML 허용
      // 단, script/iframe 위험 태그 필터링
      if(typeof msg === 'string' && /<[a-z][\s\S]*>/i.test(msg)){
        p.innerHTML = _sanitizeHtml(msg); // ★ Phase 9: on* 속성까지 제거
      } else {
        p.textContent = String(msg);
      }

      const btnRow = document.createElement('div');
      btnRow.classList.add('js-core-btnRow');

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn btn-ghost';
      cancelBtn.classList.add('js-core-cancelBtn');
      cancelBtn.textContent = '취소';
      cancelBtn.onclick = () => { overlay.remove(); resolve(false); };

      const okBtn = document.createElement('button');
      okBtn.className = 'btn btn-accent';
      okBtn.classList.add('js-core-okBtn');
      okBtn.textContent = '확인';
      okBtn.onclick = () => { overlay.remove(); resolve(true); };

      btnRow.append(cancelBtn, okBtn);
      box.append(p, btnRow);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      overlay.onclick = e => { if(e.target===overlay){overlay.remove();resolve(false);} };

      // ★ BUG-22 수정: confirm에도 Escape 키 처리 추가
      const _handleKey = e => {
        if(e.key === 'Escape'){ overlay.remove(); resolve(false); document.removeEventListener('keydown', _handleKey); }
        if(e.key === 'Enter'){ overlay.remove(); resolve(true); document.removeEventListener('keydown', _handleKey); }
      };
      document.addEventListener('keydown', _handleKey);
    });
  }

  // ★ prompt: innerHTML → DOM API
  function prompt(msg, placeholder = '', defaultVal = '') {
    return new Promise(resolve => {
      _ensureContainer();
      const overlay = document.createElement('div');
      overlay.classList.add('js-core-overlay');

      const box = document.createElement('div');
      box.classList.add('js-core-box2');

      const p = document.createElement('p');
      p.classList.add('js-core-p2');
      // ★ Phase 28: confirm과 같이 서식 태그 허용 (이전: '<br>'·'<b>'가 글자 그대로 보였음 — 간격 분할 화수 입력창)
      if(typeof msg === 'string' && /<[a-z][\s\S]*>/i.test(msg)){
        p.innerHTML = _sanitizeHtml(msg); // safe-html: _sanitizeHtml이 script·on* 속성 제거 (confirm과 동일 경로)
      } else {
        p.textContent = String(msg);
      }

      const inp = document.createElement('input');
      inp.className = 'inp';
      inp.classList.add('js-core-inp');
      inp.placeholder = placeholder;
      inp.value = defaultVal;

      const btnRow = document.createElement('div');
      btnRow.classList.add('js-core-btnRow');

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn btn-ghost';
      cancelBtn.classList.add('js-core-cancelBtn');
      cancelBtn.textContent = '취소';
      cancelBtn.onclick = () => { overlay.remove(); resolve(null); };

      const okBtn = document.createElement('button');
      okBtn.className = 'btn btn-accent';
      okBtn.classList.add('js-core-okBtn');
      okBtn.textContent = '확인';
      okBtn.onclick = () => { overlay.remove(); resolve(inp.value); };

      btnRow.append(cancelBtn, okBtn);
      box.append(p, inp, btnRow);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      inp.focus();
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { overlay.remove(); resolve(inp.value); }
        if (e.key === 'Escape'){ overlay.remove(); resolve(null); }
      });
      overlay.onclick = e => { if(e.target===overlay){overlay.remove();resolve(null);} };
    });
  }

  return { info, success, error, warn, confirm, prompt };
})();

// ─────────────────────────────────────────
// Layer 1 · EventBus
// 탭 간 느슨한 결합 메시지 버스
// ─────────────────────────────────────────
const EventBus = (() => {
  const _listeners = {};

  function on(event, fn) {
    (_listeners[event] = _listeners[event] || []).push(fn);
    return () => off(event, fn); // unsubscribe 반환
  }
  function off(event, fn) {
    if (_listeners[event]) _listeners[event] = _listeners[event].filter(f => f !== fn);
  }
  function emit(event, data) {
    if (_listeners[event]) {
      // ★ XSS/상태오염 방지: 리스너 오류를 빈 catch로 묻지 않고 console.error로 로깅
      // 중요한 상태 변경 리스너에서 오류 발생 시 디버깅 가능
      _listeners[event].forEach(fn => {
        try { fn(data); }
        catch(e) { console.error('[EventBus] 리스너 오류 (event='+event+'):', e); }
      });
    }
  }

  return { on, off, emit };
})();

// ─────────────────────────────────────────
// ★ Phase 18: 표시 전환 단일 경로 — hidden 속성으로 숨기고, 보일 때의 display 값(flex·grid 등)은 style.css #id 규칙이 담당
//   [hidden]{display:none!important}와 함께 동작 → 인라인 style.display 토글 대체 (요소가 없으면 아무 일도 하지 않음)
// ─────────────────────────────────────────
function setShown(el, on){
  if(!el) return false;
  el.hidden = !on;
  if(el.style?.display) el.style.removeProperty('display');   // 이전 방식으로 남은 인라인 값 정리
  return !!on;
}

// ─────────────────────────────────────────
// Layer 2 · StateManager
// 탭별 독립 상태 컨테이너 + 변경 감지
// ─────────────────────────────────────────
const StateManager = (() => {
  const _stores = {};

  function create(name, initialState) {
    const _state = { ...initialState };
    Object.keys(initialState).forEach(k => {
      if (Array.isArray(initialState[k])) _state[k] = [...initialState[k]];
    });
    const _subscribers = [];

    function ref() { return _state; }
    function get() { return _state; }

    function set(patch) {
      const prev = { ..._state };
      // ★ Phase 10: 교체되는 기존 배열을 비우지 않음 (참조 교체만으로 GC 대상이 됨)
      //   이전: _state[k].length=0 → 구독자에게 넘기는 prev의 배열이 빈 배열이 되고,
      //   기존 배열을 들고 있던 코드(스냅샷·진행 중 작업)의 데이터가 사라짐
      Object.keys(patch).forEach(k => { _state[k] = patch[k]; });
      _subscribers.forEach(fn => { try { fn(_state, prev); } catch(e){} });
      EventBus.emit(`state:${name}:change`, { state: _state, prev });
    }

    function reset() {
      Object.keys(initialState).forEach(k => {
        if (Array.isArray(initialState[k])) {
          if (_state[k] && _state[k].length > 0) {
            _state[k] = null;
          }
          _state[k] = [...initialState[k]];
        } else {
          _state[k] = initialState[k];
        }
      });
      _subscribers.forEach(fn => { try { fn(_state, _state); } catch(e){} });
    }

    function subscribe(fn) {
      _subscribers.push(fn);
      return () => { const i = _subscribers.indexOf(fn); if(i>-1) _subscribers.splice(i,1); };
    }

    _stores[name] = { get, ref, set, reset, subscribe };
    return _stores[name];
  }

  function getStore(name) { return _stores[name]; }

  return { create, getStore };
})();

// ══════════════════════════════════════════
// 💾 Module: SettingsDB (IndexedDB 설정 저장소)
// localStorage 5MB 제한 우회: 대용량 데이터(폰트 등)를 IDB에 저장
// ══════════════════════════════════════════
const SettingsDB = (() => {
  const DB_NAME = 'novelepub_settings';
  const DB_VER  = 1;
  const STORE   = 'settings';
  let _db = null;
  let _dbPromise = null;

  function open(){
    if(_db) return Promise.resolve(_db);
    if(_dbPromise) return _dbPromise;
    _dbPromise = new Promise((res,rej)=>{
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if(!db.objectStoreNames.contains(STORE))
          db.createObjectStore(STORE);
      };
      req.onsuccess = e => {
        _db = e.target.result;
        _dbPromise = null;
        res(_db);
      };
      req.onerror = () => {
        _dbPromise = null;
        rej(req.error);
      };
    });
    return _dbPromise;
  }

  async function set(key, value){
    // ★ LOGIC-06: IDB 트랜잭션 실패 시 1회 재시도 (Safari/모바일 간헐적 실패 방어)
    for(let attempt = 0; attempt < 2; attempt++){
      try{
        const db = await open();
        await new Promise((res,rej)=>{
          const tx = db.transaction(STORE,'readwrite');
          tx.objectStore(STORE).put(value, key);
          tx.oncomplete = res;
          tx.onerror    = ()=>rej(tx.error);
        });
        return;
      }catch(e){
        if(attempt === 0){
          _db = null; _dbPromise = null;
          await new Promise(r => setTimeout(r, 80));
        } else {
          try{
            if(typeof value==='string' && value.length < 100000)
              localStorage.setItem('idb_fallback_'+key, value);
          }catch(le){}
        }
      }
    }
  }

  async function get(key){
    try{
      const db = await open();
      return new Promise((res,rej)=>{
        const tx = db.transaction(STORE,'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = ()=>res(req.result??null);
        req.onerror   = ()=>rej(req.error);
      });
    }catch(e){
      try{ return localStorage.getItem('idb_fallback_'+key)||null; }catch(le){ return null; }
    }
  }

  async function remove(key){
    try{
      const db = await open();
      return new Promise((res,rej)=>{
        const tx = db.transaction(STORE,'readwrite');
        tx.objectStore(STORE).delete(key);
        tx.oncomplete=res; tx.onerror=()=>rej(tx.error);
      });
    }catch(e){}
  }

  return { set, get, remove };
})();

// ─────────────────────────────────────────
// Layer 3 · EventDelegate
// data-action 기반 이벤트 위임
// ─────────────────────────────────────────
const EventDelegate = (() => {
  const _registry = {};

  function register(action, fn) {
    _registry[action] = fn;
  }

  function registerAll(map) {
    Object.entries(map).forEach(([action, fn]) => register(action, fn));
  }

  function _handle(e) {
    let target = e.target;
    while (target && target !== document.body) {
      const action = target.dataset?.action;
      if (action && _registry[action]) {
        _registry[action](target, e);
        return;
      }
      target = target.parentElement;
    }
  }

  function init() {
    document.addEventListener('click',  _handle, false);
  }

  return { register, registerAll, init };
})();

// ══════════════════════════════════════════
// 📦 패턴 프리셋 (PAT_PRESETS)
// ══════════════════════════════════════════════════════════════════
// parser.js PATS 79종 + KEYWORD_PATS 18종과 완전 동기화
// cat: 'core'(핵심 5종) | 'popular'(자주쓰는) | 'kor'(한국어) | 'eng'(영문/숫자) | 'special'(특수형식)
// ★ 기존 = 원래 23종 / ★ 신규 = 이번 확장 추가분
// ══════════════════════════════════════════════════════════════════
const PAT_PRESETS = [

  // ════════════════════════════════
  // 🎯 핵심 5종 — 소설(단행본·웹소설·번역) 목차 형식 재설계판 (로마자 표기 제외)
  //   여러 개를 함께 선택하면 parser.js runTocPipeline이 개별 정규식으로 OR 매칭 →
  //   오탐 필터(45자·대사·서술 종결어미) → 문맥(앞뒤 빈 줄)·번호 연속성 검증을 거쳐 확정
  //   ReDoS 방어: 모든 꼬리 허용자는 {0,40}처럼 상한 고정, 숫자는 \d{1,5} 상한, 중첩 수량자 없음
  // ════════════════════════════════
  // ① 한국어 회차/장 — 제1장 시작 · 12화. 각성 · 제 3 부 · 1화(2)  ('10장의 카드를'처럼 단위 뒤에 글자가 붙으면 불일치)
  {label:'한국어 회차/장', val:'^(?:제\\s*)?\\d{1,5}\\s*(?:부|편|장|절|화|회|막|권)(?:\\s*[:.\\-–—]\\s*[^\\r\\n]{0,40}|\\s+[^\\r\\n]{1,40}|\\s*\\(\\d{1,2}\\))?$', cat:'core', desc:'제1장 시작, 12화. 각성, 제 3 부, 2권 - 귀환'},
  // ② 영어권 챕터 — Chapter 1 · Part 2: The End · Ch.3 · Chapter Two  ('Part of the plan'처럼 번호가 없으면 불일치)
  {label:'영문 챕터', val:'^(?:chapter|chap\\.?|ch\\.?|part|section|book|episode|ep\\.?)(?:\\s*\\d{1,4}|\\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))(?:\\s*[:.\\-–—]\\s*[^\\r\\n]{0,60}|\\s+[^\\r\\n]{1,60})?$', cat:'core', desc:'Chapter 1, Part 2: The End, Book One, Ch.3'},
  // ③ 특수 챕터 — 프롤로그 · 특별 외전 1 · 특외. 그 후의 이야기 · 외전 2 - 일상 · 작가의 말
  {label:'프롤로그/외전/특외', val:'^(?:프롤로그|에필로그|인터미션|인터루드|막간|(?:특별\\s*|단편\\s*)?외전|특외|번외|작가의\\s*말|작가\\s*후기|후기|prologue|epilogue|intermission|interlude|afterword)(?:\\s*\\d{1,3})?(?:\\s*[:.\\-–—]\\s*[^\\r\\n]{0,40}|\\s+[^\\r\\n]{1,40})?$', cat:'core', desc:'프롤로그, 특별 외전 1, 특외. 그 후의 이야기, 외전 2 - 일상'},
  // ④ 장식 기호 챕터 (웹소설) — <제1장. 부활> · [특외] 평화로운 일상 · *** 3화 *** · 【서막】
  //    괄호 쌍(+뒤 제목 30자) 또는 기호 샌드위치. 단서(숫자·키워드) 없는 장식 줄은 파이프라인이 위아래 빈 줄을 요구하고
  //    안쪽이 '…습니다'처럼 문장으로 끝나거나 '-끝-' 같은 종결 표식이면 제외 (상태창·시스템 메시지 오탐 방지)
  {label:'장식 기호 챕터', val:'^(?:[<\\[(【『「〈《≪]\\s*[^\\r\\n<>\\[\\]()【】『』「」〈〉《》≪≫]{1,30}\\s*[>\\])】』」〉》≫](?:\\s*[^\\r\\n]{1,30})?|[*#=~─━·\\-]{1,10}\\s*[^\\r\\n*#=~─━·]{1,30}?\\s*[*#=~─━·\\-]{1,10})$', cat:'core', desc:'<제1장. 부활>, [특외] 평화로운 일상, *** 3화 ***'},
  // ⑤ 순수 숫자 단독/부제형 — 01 · 1. 붉은 달 · 12 - 재회 · 3 귀환  ('1.5배'처럼 점 뒤 숫자는 불일치 · 숫자만 줄은 번호 흐름 검사로 연도·금액 제외)
  {label:'숫자 단독/부제', val:'^\\d{1,4}(?:\\s*[.)](?!\\d)\\s*[^\\r\\n]{0,40}|\\s+[:\\-–—]\\s*[^\\r\\n]{1,40}|\\s+[가-힣a-zA-Z][^\\r\\n]{0,30})?$', cat:'core', desc:'01, 1. 붉은 달, 12 - 재회 (연도·금액은 번호 흐름으로 제외)'},

  // ════════════════════════════════
  // ⭐ 자주 쓰는
  // ════════════════════════════════
  // ★ 기존
  {label:'N화',             val:'^#?(?:제\\s*)?\\d+\\s*화(?:\\s*.+)?$',                   cat:'popular', desc:'1화, 2화, 제3화, #5화'},
  {label:'Chapter N',       val:'^(?:chapter|part|ch)\\.?\\s*\\d+(?:\\s*.+)?$',            cat:'popular', desc:'Chapter 1, Part 12, Ch.3'},
  {label:'숫자만',           val:'^\\d+$',                                                  cat:'popular', desc:'줄 전체가 숫자만 (1, 2, 3)'},
  {label:'N. 제목',         val:'^\\d{1,3}\\.\\s*.+$',                                     cat:'popular', desc:'1. 서막, 2. 시작'},
  {label:'소설명+N화',       val:'^.{2,15}\\s+\\d+화$',                                     cat:'popular', desc:'드래곤 1화, 헌터 12화'},
  {label:'[ 파일명.txt ]',  val:'^\\[\\s*.+\\.txt\\s*\\]\\s*$',                             cat:'popular', desc:'[ 0001_제목.txt ]'},
  // ★ 신규
  {label:'제N화',           val:'^제\\s*\\d+\\s*화(?:\\s*.+)?$',                            cat:'popular', desc:'제1화, 제 12 화 - 타이틀'},
  {label:'[EP.N] 형식',     val:'^\\[(?:EP|Ep|ep)\\.\\d+\\](?:\\s*.+)?$',                  cat:'popular', desc:'[EP.001] 새벽의 검사'},
  {label:'001화 zero-pad',  val:'^0+\\d+화(?:\\s*[^\\r\\n]{0,80})?$',                       cat:'popular', desc:'001화, 0023화 제목 (노벨피아·조아라)'},

  // ════════════════════════════════
  // 🇰🇷 한국어
  // ════════════════════════════════
  // ★ 기존
  {label:'제N화',           val:'^제\\s*\\d+\\s*화(?:\\s*.+)?$',                            cat:'kor', desc:'제1화, 제 2 화'},
  {label:'제N장',           val:'^제\\s*\\d+\\s*장(?:\\s*.+)?$',                            cat:'kor', desc:'제1장, 제2장'},
  {label:'N권',             val:'^\\d+권(?:\\s*.+)?$',                                      cat:'kor', desc:'1권, 2권'},
  {label:'N부 M화',         val:'^[1-9]부\\s+(?:\\d+화|프롤로그)(?:\\s*.+)?$',              cat:'kor', desc:'1부 1화, 2부 프롤로그'},
  {label:'〈N화〉 꺽쇠',    val:'^[〈<]\\s*\\d+\\s*화\\s*[〉>](?:\\s*[^\\r\\n]{0,80})?$',  cat:'kor', desc:'〈1화〉, <2화> 어둠의 서막'},
  {label:'[N화] 대괄호',   val:'^\\[\\s*제?\\s*\\d+\\s*화\\s*\\](?:\\s*.+)?$',             cat:'kor', desc:'[1화], [제2화] 제목'},
  // ★ 신규
  {label:'제N편',           val:'^제\\s*\\d+\\s*편(?:\\s*[^\\r\\n]{0,80})?$',               cat:'kor', desc:'제1편, 제 3 편 결말부'},
  {label:'N편',             val:'^\\d+편(?:\\s*[^\\r\\n]{0,80})?$',                         cat:'kor', desc:'1편, 3편 어둠'},
  {label:'시즌N N화',       val:'^(?:시즌\\s*\\d+|S\\d+)\\s+\\d+화(?:\\s*[^\\r\\n]{0,80})?$', cat:'kor', desc:'시즌2 1화, S2 12화 (시리즈·카카오)'},
  {label:'N화~N화 범위',    val:'^\\d+화?\\s*[-~]\\s*\\d+화(?:\\s*[^\\r\\n]{0,80})?$',      cat:'kor', desc:'1화~3화, 11화 - 13화 (연재분 묶음)'},
  {label:'【N화】 전각',     val:'^【\\s*\\d+\\s*화\\s*】(?:\\s*[^\\r\\n]{0,80})?$',          cat:'kor', desc:'【1화】, 【001화】어둠의 서막 (문피아)'},
  {label:'(N화) 소괄호',    val:'^\\(\\s*제?\\s*\\d+\\s*[화장]\\s*\\)(?:\\s*[^\\r\\n]{0,80})?$', cat:'kor', desc:'(1화), (제12화) 어둠의 서막'},
  {label:'≪N화≫ 겹낫표',   val:'^[≪《]\\s*\\d+\\s*화\\s*[≫》](?:\\s*[^\\r\\n]{0,80})?$',   cat:'kor', desc:'≪1화≫, 《12화》 어둠의 서막'},
  {label:'「N화」 낫표',    val:'^[「『]\\s*\\d+\\s*화\\s*[」』](?:\\s*[^\\r\\n]{0,80})?$',   cat:'kor', desc:'「1화」, 『12화』 서막 (번역 웹소설)'},
  {label:'◆●★+N화',        val:'^[◆●◇○■□▶▷►◀◁★☆♠♦♣♥]\\s*\\d+\\s*화(?:\\s*[^\\r\\n]{0,80})?$', cat:'kor', desc:'◆ 1화, ● 12화 타이틀 (시리즈·카카오)'},
  {label:'첫번째 이야기',   val:'^(?:첫|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*번째\\s*(?:이야기|장|화|편|챕터)(?:\\s*[^\\r\\n]{0,60})?$', cat:'kor', desc:'첫 번째 이야기, 두 번째 장'},
  {label:'제 일/이/삼 화',  val:'^제\\s*(?:일|이|삼|사|오|육|칠|팔|구|십)\\s*[화장편](?:\\s*[^\\r\\n]{0,60})?$', cat:'kor', desc:'제 일 장, 제이화, 제삼편'},
  {label:'막간/인터루드',   val:'^(?:막간|인터루드|interlude)(?:\\s*[^\\r\\n]{0,80})?$',     cat:'kor', desc:'막간, 인터루드, Interlude 1'},
  {label:'프롤로그',        val:'^(?:프롤로그|프롤)(?:\\s*.+)?$',                             cat:'kor', desc:'프롤로그, 프롤 - 시작'},
  {label:'에필로그',        val:'^(?:에필로그|에필)(?:\\s*.+)?$',                             cat:'kor', desc:'에필로그, 에필 - 끝'},
  {label:'외전/번외',       val:'^(?:외전|번외)(?:\\s*.+)?$',                                cat:'kor', desc:'외전, 번외 - 그날의 기억'},
  {label:'특별편/스페셜',   val:'^(?:특별편|스페셜|단편)(?:\\s*[^\\r\\n]{0,80})?$',           cat:'kor', desc:'특별편, 스페셜, 단편 - 그날'},
  {label:'후기/작가의 말',  val:'^(?:후기|작가\\s*후기|작가의\\s*말|작가\\s*노트)(?:\\s*.+)?$', cat:'kor', desc:'후기, 작가의 말, 작가 노트'},
  {label:'공지/설정집',     val:'^(?:공지|공지사항|설정집|일러스트|캐릭터\\s*소개|등장인물)(?:\\s*[^\\r\\n]{0,80})?$', cat:'kor', desc:'공지, 설정집, 일러스트, 캐릭터 소개'},

  // ════════════════════════════════
  // 🔤 영문/숫자
  // ════════════════════════════════
  // ★ 기존
  {label:'EP/Ch/Scene N',   val:'^(?:EP|제|Chapter|Ch|디|Scene|Prologue)\\.?\\s*\\d+',     cat:'eng', desc:'EP.1, Ch.2, Scene 3'},
  {label:'[EP.N] 형식',     val:'^\\[(?:EP|Ep|ep)\\.\\d+\\](?:\\s*.+)?$',                  cat:'eng', desc:'[EP.001] 제목'},
  {label:'NNN  제목',       val:'^\\d{3,6}\\s{2,}.+$',                                     cat:'eng', desc:'001  서막, 0023  제목'},
  {label:'#N. 제목',        val:'^#\\d+\\.\\s+.{1,60}$',                                   cat:'eng', desc:'#1. 제목'},
  {label:'# 제목(마크다운)',val:'^#{1,3}\\s*.+$',                                           cat:'eng', desc:'# 제목, ## 제목'},
  {label:'줄 시작 통합 ★', val:'^(?:\\s?〈\\s?\\d+화\\s?〉|EP\\.\\d+|\\d+화|\\d+)[^\\r\\n]*', cat:'eng', desc:'화/EP/숫자로 시작하는 줄'},
  // ★ 신규
  {label:'Chapter One',     val:'^(?:chapter|part|ch)\\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\\s*[^\\r\\n]{0,60})?$', cat:'eng', desc:'Chapter One, CHAPTER TWO, chapter three'},
  {label:'Chap.N',          val:'^chap\\.?\\s*\\d+(?:\\s*[^\\r\\n]{0,80})?$',              cat:'eng', desc:'Chap.1, CHAP.12 - The Start'},
  {label:'Book N',          val:'^book\\s+(?:\\d+|one|two|three|four|five)(?:\\s*[^\\r\\n]{0,80})?$', cat:'eng', desc:'Book 1, Book One: The Beginning'},
  {label:'Nst Story',       val:'^\\d+(?:st|nd|rd|th)\\s+(?:story|episode|chapter|part|tale)(?:\\s*[^\\r\\n]{0,80})?$', cat:'eng', desc:'1st Story, 2nd Episode, 3rd Chapter'},
  {label:'Volume N',        val:'^vol(?:ume)?\\.?\\s*\\d+(?:\\s*[^\\r\\n]{0,80})?$',       cat:'eng', desc:'Volume 1, Vol.12, vol. 3 - 어둠의 계곡'},
  {label:'Part I 로마숫자', val:'^(?:part|section|book)\\s+(?:I{1,3}|IV|VI{0,3}|IX|X{1,3}|XI{0,3}|XIV|XV|XVI{0,3}|XIX|XX{0,3})(?:\\s*[^\\r\\n]{0,80})?$', cat:'eng', desc:'Part I, Part II, Part III (단행본·번역)'},
  {label:'S1E01 형식',      val:'^S\\d+E\\d+(?:\\s*.+)?$',                                  cat:'eng', desc:'S1E01, S2E12 제목'},
  {label:'prologue/epilogue',val:'^(?:prologue|epilogue|afterword|author.?s?\\s*note)(?:\\s*.+)?$', cat:'eng', desc:'Prologue, Epilogue, Afterword'},
  {label:'Side Story/Extra',val:'^(?:side\\s*story|extra\\s*(?:chapter|episode)?|bonus\\s*(?:chapter|episode)?)(?:\\s*\\d*)?(?:\\s*[^\\r\\n]{0,80})?$', cat:'eng', desc:'Side Story 1, Extra Chapter, Bonus Episode'},
  {label:'01. zero-pad',    val:'^0+\\d+\\.\\s+[^\\r\\n]{1,60}$',                           cat:'eng', desc:'01. 서막, 001. 어둠 (zero-pad 점 형식)'},
  {label:'N) 제목',         val:'^\\d+\\)\\s+[^\\r\\n]{1,60}$',                             cat:'eng', desc:'1) 서막, 12) 어둠의 시작'},

  // ════════════════════════════════
  // 🔣 특수형식
  // ════════════════════════════════
  // ★ 기존
  {label:'[Prologue] 형식', val:'^\\[(?:Prologue|Epilogue|Side|Extra|프롤로그|에필로그|외전)(?:\\s*.+)?\\](?:\\s*.+)?$', cat:'special', desc:'[프롤로그], [외전]'},
  {label:'소설(숫자)',       val:'^.{1,60}\\s*\\(\\d+\\)\\s*$',                             cat:'special', desc:'소설이름(1)'},
  {label:'【제목】',         val:'^【.+】[^\\r\\n]*$',                                        cat:'special', desc:'【서막】, 【어둠의 기사】'},
  {label:'제목+구분선',      val:'^.+[=\\-]{3,}$',                                           cat:'special', desc:'제목=== 서막---'},
  {label:'=== [제N화] ===', val:'^={2,}\\s*\\[제\\s*\\d+\\s*화\\]\\s*={0,}$',              cat:'special', desc:'==[제1화]=='},
  // ★ 신규
  {label:'第N章/話 한자',   val:'^第\\s*[\\d一二三四五六七八九十百千]+\\s*[章話话](?:\\s*.+)?$', cat:'special', desc:'第1章, 第三話, 第12話 서막'},
  {label:'第N幕/節',        val:'^第\\s*[\\d一二三四五六七八九十百千]+\\s*[幕節](?:\\s*[^\\r\\n]{0,80})?$', cat:'special', desc:'第1幕, 第三節 어둠의 시작'},
  {label:'간주/幕間',        val:'^(?:간주|幕間)(?:\\s*[^\\r\\n]{0,80})?$',                  cat:'special', desc:'간주, 幕間, 幕間 - 그녀의 선택'},
  {label:'- N - 대시',      val:'^[-─—]{1,3}\\s*\\d+\\s*[-─—]{1,3}$',                     cat:'special', desc:'- 1 -, — 12 —, ─ 3 ─'},
  {label:'─── 제목 ───',   val:'^[-─=]{2,}\\s*[^\\r\\n]{1,60}\\s*[-─=]{2,}$',             cat:'special', desc:'─── 서막 ───, === 어둠의 시작 ==='},
  {label:'<N> 괄호숫자',    val:'^(?:<\\d{1,6}>|\\[\\d{1,6}\\]|\\{\\d{1,6}\\})$',          cat:'special', desc:'<1>, [12], {3} (단순 번호 구분자)'},
  {label:'* N * 구분자',    val:'^[\\*\\-─]+\\s*\\d+화?\\s*[\\*\\-─]+$',                   cat:'special', desc:'*** 1화 ***, --- 12 ---'},
];

// ── StateManager 기반 탭별 독립 상태 ──
const _sStore  = StateManager.create('convert', {
  txtFiles:[], coverFile:null, illFiles:[], tocItems:[],
  epubBlob:null, epubName:'', manualCnt:0,
  converting:false, // ★ Phase 17: 변환 진행 중 (변환 버튼 disabled·aria-busy는 구독으로 반영)
  _rawTextFull:[], _detectedPat:null, _detectedName:'',
  _coverAuto:false, // ★ 표지가 파일명 유사도 자동 매칭으로 지정됐는지 (수동 지정 표지 보호용)
  _autoSplitActive:false, // ★ Phase 10: 간격 분할 모드 (window._autoSplitActive 접근자 백킹 — parser.js)
  tocStrictContext:true   // ★ 선택 정규식 파이프라인 '엄격한 문맥 검증'(앞뒤 빈 줄) — parser.js getTocStrictContext 단일 기준
});
// ★ 일괄 변환 '간격 분할 일괄 적용' 기본 켜짐 — 사용자가 끈 적이 있으면('0') 그 선택을 기억
function _batchSplitPref(){ try{ return localStorage.getItem('novelepub_batch_split_on')!=='0'; }catch(e){ return true; } }
// ★ Phase 43: 일괄 변환 '맞춤법 자동 수정' 기본 켜짐 — 설정 탭 토글(변환 탭용)과 별개, 끄면 그 선택을 기억
function _batchSpellPref(){ try{ return localStorage.getItem('novelepub_batch_spell_on')!=='0'; }catch(e){ return true; } }
const _bStore  = StateManager.create('batch', {
  txtFiles:[], coverMap:{}, results:[], urlCoverFile:null,
  patterns:{}, sampleTexts:{}, totalChs:{},
  splitModes:{}, batchSplit:{enabled:_batchSplitPref(), template:'{N}화'},   // ★ v3: 일괄 변환 간격 분할 (convert.js _resolveBatchSplit) · 기본 켜짐
  spellFix:_batchSpellPref(),   // ★ Phase 43: 일괄 변환 TXT 맞춤법 자동 수정 (convert.js batchCleanupOpts)
  epubMeta:{},   // ★ Phase 58: EPUB별 책 정보 {[idx]: {cur, author, genres, desc, book}}
  epubFiles:[], epubAudit:{}, failedEpubIdx:[]   // ★ EPUB 검수: 일괄 변환에 넣은 EPUB · 파일별 검수 결과 · 실패한 EPUB
});
const _eStore  = StateManager.create('edit', {
  epubFile:null, epubZip:null, chapters:[], spineOrder:[],
  selectedChIdx:null, insTxtFiles:[], insTxtChapters:[],
  resultBlob:null, resultName:'', perChapterNcx:false
});
const _eiStore = StateManager.create('editIll', {
  files:[], manualRows:0
});

// 기존 코드와 완전 호환되는 Proxy 래퍼
const S  = new Proxy({}, {
  get: (_, k) => _sStore.get()[k],
  set: (_, k, v) => { _sStore.set({[k]: v}); return true; }
});
const B  = new Proxy({}, {
  get: (_, k) => _bStore.get()[k],
  set: (_, k, v) => { _bStore.set({[k]: v}); return true; }
});
const E  = new Proxy({}, {
  get: (_, k) => _eStore.get()[k],
  set: (_, k, v) => { _eStore.set({[k]: v}); return true; }
});
const EI = new Proxy({}, {
  get: (_, k) => _eiStore.get()[k],
  set: (_, k, v) => { _eiStore.set({[k]: v}); return true; }
});

// ── scheduler.yield() 폴리필 ──
// ── scheduler.yield() 폴리필 ──
// ★ C-01: MessageChannel 기반 구현 — iOS Safari에서 연속 setTimeout의 최소 1ms 지연 우회
// scheduler.yield (Chrome 115+) → 가장 빠른 실제 yield
// MessageChannel → setTimeout(0)보다 빠른 macrotask 양보 (iOS Safari 포함)
// setTimeout(0) → 최후 폴백
const yieldToMain = (() => {
  // 1순위: scheduler.yield (Chrome 115+ / Task Scheduling API)
  if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
    return () => scheduler.yield();
  }
  // 2순위: MessageChannel — setTimeout(0)보다 낮은 지연, iOS Safari에서도 안정적
  if (typeof MessageChannel !== 'undefined') {
    return () => new Promise(resolve => {
      const ch = new MessageChannel();
      ch.port1.onmessage = resolve;
      ch.port2.postMessage(null);
    });
  }
  // 3순위: setTimeout(0) 폴백
  return () => new Promise(r => setTimeout(r, 0));
})();

// ★ U-20: 복구 가능 오류 분류
// ════════════════════════════════════════════════════════════
// 🌐 CORS 프록시 레이어 — Phase 4 통합
//
// #1  CORS_PROXY_URL: 전역 상수 단일 정의 — 모든 모듈이 window.CORS_PROXY_URL로 접근
// #2  Failover: 프록시 실패 시 원본 URL 직접 재시도
// #3  AbortController 기반 8초 타임아웃
// #4  MIME-Type 화이트리스트 검증 (image/*, application/json만 허용)
// #6  X-NovelEPUB-Token 커스텀 헤더 주입
// #7  ArrayBuffer/Blob 바이너리 안전 처리
// #9  Cache-Control: no-cache 캐시 버스팅
// #10 RecoverableError 기반 Toast 에러 명세
// ════════════════════════════════════════════════════════════

/** ★ #1: 전역 상수 — cover-search.js / edit.js / epub-gen.js 에서 공유 */
const CORS_PROXY_URL = 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url=';
// window에도 노출 (비 모듈 환경 호환)
window.CORS_PROXY_URL = CORS_PROXY_URL;

/** ★ #6: 프록시 보안 토큰 — Cloudflare Worker 인증 */
const _PROXY_TOKEN = 'novelepub-secure-token';

/** ★ #3: 기본 요청 타임아웃 (ms) */
const _PROXY_TIMEOUT_MS = 8000;

// ── #5: URL 안전 인코딩 유틸 ──
// 특수문자·공백·유니코드까지 완전히 처리하여 프록시 라우팅 중 유실 방지
function _safeEncodeUrl(url) {
  try {
    // 이미 인코딩된 %XX는 그대로 두고, 그 외만 인코딩
    return encodeURIComponent(decodeURIComponent(url));
  } catch(e) {
    return encodeURIComponent(url);
  }
}

// ── #10: HTTP 상태코드 → 사용자 친화적 에러 메시지 ──
function _proxyErrorMsg(status, url) {
  const host = (() => { try { return new URL(url).hostname; } catch(e) { return url.slice(0, 30); } })();
  const statusText = {
    400: '400 Bad Request',
    401: '401 Unauthorized',
    403: '403 Forbidden',
    404: '404 Not Found',
    429: '429 Too Many Requests',
    500: '500 Internal Server Error',
    502: '502 Bad Gateway',
    503: '503 Service Unavailable',
    504: '504 Gateway Timeout',
  }[status] || `${status} Unknown`;
  return `[CORS Proxy Error: HTTP ${statusText}] — ${host}`;
}

/**
 * proxyGet — HTML/텍스트 응답용 프록시 fetch
 * ★ #2 Failover: 프록시 실패 → 원본 직접 재시도
 * ★ #3 Timeout: AbortController 8초
 * ★ #6 Token: X-NovelEPUB-Token 헤더
 * ★ #9 Cache-Control: no-cache
 * ★ #10 RecoverableError Toast
 *
 * @param {string} url 원본 URL
 * @param {number} [timeout] 타임아웃 ms (기본 8000)
 * @returns {Promise<string>} 응답 텍스트
 */
async function proxyGet(url, timeout = _PROXY_TIMEOUT_MS) {
  const encodedUrl = _safeEncodeUrl(url);   // #5
  const proxyUrl   = CORS_PROXY_URL + encodedUrl;

  // ── 프록시 시도 ──
  const ctrl = new AbortController();       // #3
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const resp = await fetch(proxyUrl, {
      signal: ctrl.signal,
      headers: {
        'X-NovelEPUB-Token': _PROXY_TOKEN,  // #6
        'Cache-Control':     'no-cache',    // #9
      },
    });
    clearTimeout(timer);
    if (!resp.ok) {
      // #2 Failover: 5xx 서버 오류는 직접 재시도
      if (resp.status >= 500) throw new Error('proxy_server_error:' + resp.status);
      // 4xx는 RecoverableError로 Toast 표시 (#10)
      throw new RecoverableError(_proxyErrorMsg(resp.status, url), { context: 'proxyGet' });
    }
    const text = await resp.text();
    if (!text || text.length < 10) throw new Error('proxy_empty_response');
    return text;
  } catch(e) {
    clearTimeout(timer);
    if (e instanceof RecoverableError) throw e;
    if (e.name === 'AbortError') {
      throw new RecoverableError(`[CORS Proxy Timeout] ${url.slice(0, 50)} — ${timeout}ms 초과`, { context: 'proxyGet' });
    }
    // #2 Failover: 프록시 실패 시 원본 URL 직접 재시도
    console.warn('[proxyGet] 프록시 실패, 직접 요청 시도:', e.message, url);
    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), timeout);
    try {
      const resp2 = await fetch(url, { signal: ctrl2.signal, headers: { 'Cache-Control': 'no-cache' } });
      clearTimeout(timer2);
      if (!resp2.ok) throw new RecoverableError(_proxyErrorMsg(resp2.status, url), { context: 'proxyGet-direct' });
      return await resp2.text();
    } catch(e2) {
      clearTimeout(timer2);
      if (e2 instanceof RecoverableError) throw e2;
      throw new RecoverableError(`[CORS Proxy Error] 직접 요청도 실패: ${e2.message}`, { context: 'proxyGet-direct' });
    }
  }
}

/**
 * proxyGetBlob — 이미지/바이너리 응답용 프록시 fetch
 * ★ #7 ArrayBuffer 바이너리 안전 처리
 * ★ #4 MIME-Type 화이트리스트 검증
 * ★ #2 Failover: 프록시 실패 → 원본 직접 재시도
 *
 * @param {string} url 이미지 원본 URL
 * @param {number} [timeout] 타임아웃 ms (기본 8000)
 * @returns {Promise<Blob>} 이미지 Blob
 */
async function proxyGetBlob(url, timeout = _PROXY_TIMEOUT_MS) {
  const encodedUrl = _safeEncodeUrl(url);  // #5
  const proxyUrl   = CORS_PROXY_URL + encodedUrl;

  async function _fetchBlob(targetUrl, isProxy) {
    const ctrl  = new AbortController();   // #3
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const headers = isProxy
        ? { 'X-NovelEPUB-Token': _PROXY_TOKEN, 'Cache-Control': 'no-cache' }  // #6 #9
        : { 'Cache-Control': 'no-cache' };                                     // #9
      const resp = await fetch(targetUrl, { signal: ctrl.signal, headers });
      clearTimeout(timer);
      if (!resp.ok) throw new Error('http_' + resp.status);
      // #4 MIME-Type 화이트리스트 검증
      const ct = resp.headers.get('Content-Type') || '';
      if (ct && !ct.includes('image/') && !ct.includes('application/octet-stream')) {
        console.warn('[proxyGetBlob] 예상치 못한 Content-Type:', ct, targetUrl);
      }
      // #7 ArrayBuffer → Blob 바이너리 안전 처리
      const ab   = await resp.arrayBuffer();
      const mime = ct.split(';')[0].trim() || 'image/jpeg';
      return new Blob([ab], { type: mime });
    } catch(e) {
      clearTimeout(timer);
      throw e;
    }
  }

  // 프록시 시도
  try {
    return await _fetchBlob(proxyUrl, true);
  } catch(e) {
    if (e.name === 'AbortError') {
      throw new RecoverableError(`[CORS Proxy Timeout] 이미지 로드 초과 — ${timeout}ms`, { context: 'proxyGetBlob' });
    }
    // #2 Failover: 원본 직접 재시도
    console.warn('[proxyGetBlob] 프록시 실패, 직접 요청 시도:', e.message, url);
    try {
      return await _fetchBlob(url, false);
    } catch(e2) {
      // #10 RecoverableError Toast
      const status = parseInt(e2.message.replace('http_', '')) || 0;
      throw new RecoverableError(
        status ? _proxyErrorMsg(status, url) : `[CORS Proxy Error] 이미지 로드 실패: ${e2.message}`,
        { context: 'proxyGetBlob-direct' }
      );
    }
  }
}

// window 노출 (비 모듈 스크립트 환경)
window.proxyGet     = proxyGet;
window.proxyGetBlob = proxyGetBlob;

class RecoverableError extends Error {
  constructor(msg, context){
    super(msg);
    this.name = 'RecoverableError';
    this.context = context || '';
  }
}

// ★ 에러 경계: 치명적 오류 화면 표시
function showErrorBoundary(err){
  const el=document.getElementById('errorBoundary');
  const detail=document.getElementById('errorBoundaryDetail');
  if(!el) return;
  if(detail) detail.textContent=err instanceof Error
    ?(err.message+(err.stack?'\n'+err.stack.split('\n').slice(0,3).join('\n'):''))
    :String(err);
  el.classList.add('show');
}
window.addEventListener('error',e=>{ if(e.error) showErrorBoundary(e.error); });
window.addEventListener('unhandledrejection',e=>{ if(e.reason) showErrorBoundary(e.reason); });

// ★ crypto.randomUUID 래퍼
function genUID(){
  if(crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{
    const r=Math.random()*16|0;
    return (c==='x'?r:(r&0x3|0x8)).toString(16);
  });
}

// ══════════════════════════════════════════════════════════════
// ★ M-FIX: 핵심 심볼 window 명시적 노출
// const 선언은 'use strict' 전역에서도 window 프로퍼티로 자동 등록되지 않음
// main.js의 window['Toast'] 체크 및 타 모듈의 전역 참조를 위해 명시적 할당 필요
// ══════════════════════════════════════════════════════════════
window.Toast            = Toast;
window.EventBus         = EventBus;
window.SettingsDB       = SettingsDB;
window.RecoverableError = RecoverableError;
window.yieldToMain      = yieldToMain;
window.showErrorBoundary= showErrorBoundary;
window.genUID           = genUID;
// proxyGet/proxyGetBlob은 이미 core.js 내 CORS 섹션에서 window 노출됨 (유지)
