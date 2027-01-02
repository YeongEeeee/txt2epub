// ════════════════════════════════════════════════
// convert.js — 인코딩/Worker, 파일 핸들러, 변환 탭, 배치 탭
// NovelEPUB | TXT → EPUB3
//
// 의존성: core.js → settings.js → cover-search.js → parser.js → epub-gen.js
// ════════════════════════════════════════════════

/* global createEpubPool, _xmlParseErrorDefault, EPUB_FOLDER_AUDIT_MAX, EPUB_BACKUP_DIR, epubFolderEntry, ensureFolderPermission, epubBackupStamp, overwriteFolderEpub, checkEpubResult, epubProblemText, keepOriginalBackup, Toast, EventBus, S, B, _sStore, _bStore, yieldToMain, RecoverableError,
   escHtml, escAttr, sortKey, smartSortFiles, splitChapters, buildChaptersFromTocItems,
   getCachedChapters, previewToc, extractChNum, bestPat,
   parseGenres, buildEpub, JSZip, getCssVar,
   updateBtmBar, updateFeedFromToc, updateSettingsSummary, renderTocItems,
   updateTocStat, updateTocEditBanner, _saveTocSnapshot,
   _chaptersCache, _chaptersCacheKey, _fullRawLines, _autoSplitLines, _autoSplitActive,
   saveHistory, generateTextCover, _sendConvertNotif,
   saveCssSettings, saveExtraSettings, loadCssSettings */

'use strict';

// ════════════════════════════════════════════════════════
// ★ B-FIX-01: _encCache LRU 제한 — File 객체 키 Map 무한 증식 방지
// 이전: new Map() — File 객체 참조가 Map에 묶여 GC 불가, 배치 수백 회 누적 시 메모리 폭발
// 수정: 최대 200개 LRU + WeakRef 기반 — File GC 허용
// ════════════════════════════════════════════════════════
const _ENC_CACHE_MAX = 200;
const _encCache = new Map(); // key: file.name+'|'+file.size+'|'+file.lastModified, value: enc

function _encCacheGet(file){
  const k = `${file.name}|${file.size}|${file.lastModified||0}`;
  if(!_encCache.has(k)) return null;
  // LRU: 접근 시 맨 뒤로 이동
  const v = _encCache.get(k);
  _encCache.delete(k);
  _encCache.set(k, v);
  return v;
}

function _encCacheSet(file, enc){
  const k = `${file.name}|${file.size}|${file.lastModified||0}`;
  // LRU: 이미 있으면 제거 후 재삽입 (맨 뒤)
  if(_encCache.has(k)) _encCache.delete(k);
  // 최대 크기 초과 시 가장 오래된 항목 제거
  if(_encCache.size >= _ENC_CACHE_MAX){
    const firstKey = _encCache.keys().next().value;
    _encCache.delete(firstKey);
  }
  _encCache.set(k, enc);
}

// ══════════════════════════════════════════
// 🔧 Module: TextWorker (worker.js 연동)
// 20MB+ 파일의 인코딩 감지·디코딩을 Worker에 위임 → 메인 스레드 비블로킹
// ══════════════════════════════════════════
const TextWorker = (() => {
  let _worker = null;
  let _pending = new Map(); // id → {resolve, reject, timer}
  let _idSeq   = 0;
  const LARGE_FILE_THRESHOLD = 5 * 1024 * 1024; // 5MB 이상 Worker 위임
  // ★ L-17: Worker 연속 실패 카운터 — 구문 오류/CSP 차단 시 무한 재생성 방지
  let _workerFailCount = 0;
  const MAX_WORKER_FAILS = 3;

  function _getWorker(){
    if(_worker) return _worker;
    // ★ L-17 FIX: 연속 실패 임계값 초과 시 Worker 영구 비활성화
    if(_workerFailCount >= MAX_WORKER_FAILS) return null;
    try{
      _worker = new Worker('worker.js');
      _worker.onmessage = function(e){
        const { type, id, result, error } = e.data;
        if(type === 'PROGRESS') return; // 진행률은 Worker에서 직접 처리
        const entry = _pending.get(id);
        if(!entry) return;
        clearTimeout(entry.timer);
        _pending.delete(id);
        if(type === 'RESULT') entry.resolve(result);
        else entry.reject(new Error(error || 'Worker 오류'));
      };
      _worker.onerror = function(e){
        // Worker 오류 시 대기 중인 모든 요청 실패 처리
        for(const [,entry] of _pending){
          clearTimeout(entry.timer);
          entry.reject(new Error('Worker 오류: ' + e.message));
        }
        _pending.clear();
        _workerFailCount++; // ★ L-17: 실패 횟수 누적
        _worker = null; // 재생성 허용 (임계값 미달 시)
      };
    }catch(e){
      _workerFailCount++;
      _worker = null;
    }
    return _worker;
  }

  // ArrayBuffer를 Worker에 보내고 결과 Promise 반환
  function post(type, payload, transferables=[], timeoutMs=30000){
    return new Promise((resolve, reject) => {
      const worker = _getWorker();
      if(!worker){
        reject(new Error('Worker 사용 불가'));
        return;
      }
      const id = ++_idSeq;
      const timer = setTimeout(() => {
        _pending.delete(id);
        reject(new Error('Worker timeout'));
      }, timeoutMs);
      _pending.set(id, { resolve, reject, timer });
      // ★ L-08: Transferable 전송 여부 추적 — 전송 후 detached 버퍼 재사용 방지
      let _transferred = false;
      try{
        worker.postMessage({ type, id, payload }, transferables);
        _transferred = true;
      }catch(e){
        clearTimeout(timer);
        _pending.delete(id);
        // ★ transferables가 이미 detached 상태라면 _transferred=false → 폴백에서 재사용 없음
        reject(e);
      }
      void _transferred; // 향후 폴백 경로에서 참조 가능하도록 보존
    });
  }

  // ★ 파일 크기 기반 자동 라우팅
  // 소형 파일: 메인 스레드 직접 처리 (Worker 오버헤드 없음)
  // 대형 파일: Worker에 ArrayBuffer 전송 (Transferable → 복사 비용 없음)
  // ★ Phase 10: 이미 읽은 버퍼와 감지된 인코딩을 그대로 전달 (이전: 메인에서 읽은 뒤 Worker용으로 파일을 한 번 더 읽고,
  //   Worker는 인코딩을 다시 감지 → 대용량 파일 I/O·메모리 2배)
  //   반환 null = Worker 미사용(메인 스레드 처리) / 전송 후 버퍼는 detached → 실패 시 호출자가 다시 읽음
  // ★ Phase 13: strict — 사용자가 직접 고른 인코딩은 'UTF-8이 깨지면 EUC-KR로 재시도' 자동 보정을 하지 않음
  async function decodeViaWorker(ab, enc, strict=false){
    if(!ab || ab.byteLength < LARGE_FILE_THRESHOLD || !_getWorker()) return null;
    const result = await post('FILE_TO_TEXT', { buffer: ab, enc, strict }, [ab]);
    return result.text;
  }

  return { decodeViaWorker, LARGE_FILE_THRESHOLD };
})();

// ★ Phase 12: BOM 없는 UTF-16 감지
//   UTF-8·EUC-KR 텍스트에는 NUL(0x00)이 사실상 없고, UTF-16은 ASCII(공백·줄바꿈·숫자)마다 NUL이
//   한쪽 위치(LE=홀수, BE=짝수)에 몰림 — 한글 음절(U+AC00~D7A3)의 상위 바이트는 0이 아니고,
//   반대쪽 NUL은 하위 바이트가 0인 음절(가·대 등 U+xx00)에서만 생기므로 ASCII 쪽이 2배 이상 많음.
//   디코딩 결과의 U+FFFD 비율로 한 번 더 검증
function _detectUtf16NoBom(bytes){
  const n=bytes.length&~1;
  if(n<64) return null;
  let zEven=0, zOdd=0;
  for(let i=0;i<n;i+=2){
    if(bytes[i]===0) zEven++;
    if(bytes[i+1]===0) zOdd++;
  }
  const pairs=n/2;
  let cand=null;
  if(zEven+zOdd<pairs*0.02) return null;   // NUL이 거의 없음 → 8비트 인코딩(UTF-8·EUC-KR)
  if(zOdd>=zEven*2) cand='utf-16le';
  else if(zEven>=zOdd*2) cand='utf-16be';
  if(!cand) return null;
  const text=new TextDecoder(cand,{fatal:false}).decode(bytes.subarray(0,n));
  return _countChar(text,'\ufffd')<=text.length*0.01?cand:null;
}

// ★ U-12: detectEncodingFromAB — ArrayBuffer를 직접 받아 처리 (이중 FileReader 제거용)
// ★ Phase 12: 인코딩 감지 단일 소스 — worker.js의 복사본은 제거 (메인 스레드가 감지한 인코딩을 항상 전달)
function _detectEncodingFromAB(ab){
  const bytes=new Uint8Array(ab.slice(0,65536));
  if(bytes[0]===0xEF&&bytes[1]===0xBB&&bytes[2]===0xBF) return 'utf-8';
  if(bytes[0]===0xFF&&bytes[1]===0xFE) return 'utf-16le';
  if(bytes[0]===0xFE&&bytes[1]===0xFF) return 'utf-16be';
  const u16=_detectUtf16NoBom(bytes);
  if(u16) return u16;
  let utf8Errors=0, totalMultibyte=0;
  let i=0;
  const limit=bytes.length-3;
  while(i<limit){
    const b=bytes[i];
    if(b<0x80){i++;continue;}
    if(b>=0xC2&&b<=0xDF){ if((bytes[i+1]&0xC0)===0x80){totalMultibyte++;i+=2;continue;} }
    else if(b>=0xE0&&b<=0xEF){ if((bytes[i+1]&0xC0)===0x80&&(bytes[i+2]&0xC0)===0x80){totalMultibyte++;i+=3;continue;} }
    else if(b>=0xF0&&b<=0xF4){ if(i+3<limit&&(bytes[i+1]&0xC0)===0x80&&(bytes[i+2]&0xC0)===0x80&&(bytes[i+3]&0xC0)===0x80){totalMultibyte++;i+=4;continue;} }
    utf8Errors++;i++;
  }
  const errorRate=utf8Errors/Math.max(totalMultibyte,1);
  if(errorRate<0.001) return 'utf-8';
  const utf8Text=new TextDecoder('utf-8',{fatal:false}).decode(bytes);
  const eucText=new TextDecoder('euc-kr',{fatal:false}).decode(bytes);
  const utf8Bad=_countChar(utf8Text,'\ufffd');
  const eucBad=_countChar(eucText,'\ufffd');
  if(utf8Bad===0) return 'utf-8';
  return utf8Bad<=eucBad ? 'utf-8' : 'euc-kr';
}

// ★ Phase 10: 개수 세기용 — match(/x/g)는 일치 수만큼 배열을 만듦 (대용량 텍스트에서 수십만 개)
function _countChar(text, ch){
  let n=0, i=-1;
  while((i=text.indexOf(ch,i+1))!==-1) n++;
  return n;
}
function _countLines(text){ return text?_countChar(text,'\n'):0; }

// ★ Phase 30: 파일이 없을 때 목차 확인·간격 분할 버튼을 실제로 비활성화하는 단일 경로
//   이전: #patSection.is-idle의 opacity·pointer-events만 적용 → 마우스로는 막혔지만 키보드로는 눌렸고,
//         스크린리더에는 활성 버튼으로 읽혔으며 axe가 흐린 글자를 대비 1.82:1로 측정함
function setPatIdle(idle){
  const sec=document.getElementById('patSection');
  if(!sec) return;
  sec.classList.toggle('is-idle', !!idle);
  sec.querySelectorAll('.pat-actions button')?.forEach(b=>{ b.disabled=!!idle; });
}

// ══════════════════════════════════════════
// ★ Phase 10: 디코딩 결과 캐시 (LRU · 총 글자 수 상한)
//   미리보기·목차 재확인·간격 분할·변환·삽화 범위 검색이 같은 파일을 매번 다시 읽고 디코딩하던 문제
//   키: 파일명|크기|수정시간 (_encCache와 동일) · 동시 요청은 진행 중 Promise 공유
// ══════════════════════════════════════════
const _TEXT_CACHE_MAX_CHARS=48*1024*1024;   // 약 96MB(UTF-16) — 이보다 큰 단일 파일은 캐시하지 않음
const _textCache=new Map();
const _textInflight=new Map();
let _textCacheChars=0;
function _fileKey(file){ return `${file?.name}|${file?.size}|${file?.lastModified||0}`; }
function _textCacheGet(file){
  const k=_fileKey(file);
  if(!_textCache.has(k)) return null;
  const v=_textCache.get(k);
  _textCache.delete(k); _textCache.set(k,v);   // LRU 갱신
  return v;
}
function _textCacheSet(file, text){
  if(typeof text!=='string'||text.length>_TEXT_CACHE_MAX_CHARS) return;
  const k=_fileKey(file);
  if(_textCache.has(k)){ _textCacheChars-=_textCache.get(k).length; _textCache.delete(k); }
  while(_textCache.size&&_textCacheChars+text.length>_TEXT_CACHE_MAX_CHARS){
    const [ok,ov]=_textCache.entries().next().value;
    _textCache.delete(ok); _textCacheChars-=ov.length;
  }
  _textCache.set(k,text); _textCacheChars+=text.length;
}
function clearTextCache(){ _textCache.clear(); _textCacheChars=0; }
function _textCacheDelete(file){
  const k=_fileKey(file);
  if(_textCache.has(k)){ _textCacheChars-=_textCache.get(k).length; _textCache.delete(k); }
}

// ★ Phase 13: 사용자가 파일 목록에서 직접 고른 인코딩 (키: 파일명|크기|수정시간)
//   자동 감지가 틀린 원고(짧은 EUC-KR·ASCII 위주 파일 등)를 바로잡는 용도 — 변환·미리보기 모두 이 값을 우선
const _encOverride=new Map();
const _encAuto=new Map();   // 자동 감지 결과 (사용자 지정과 별개로 '자동 (…)' 표시에 사용)
const ENC_LABELS={'utf-8':'UTF-8','euc-kr':'EUC-KR','utf-16le':'UTF-16LE','utf-16be':'UTF-16BE'};

async function detectEncodingAuto(file){
  const k=_fileKey(file);
  if(_encAuto.has(k)) return _encAuto.get(k);
  // ★ Phase 12: 앞 64KB만 읽음 (감지에 쓰는 범위만)
  const ab=await fileToAB(file.slice(0,65536));
  const enc=_detectEncodingFromAB(ab);
  if(_encAuto.size>=_ENC_CACHE_MAX) _encAuto.delete(_encAuto.keys().next().value);
  _encAuto.set(k, enc);
  return enc;
}

async function detectEncoding(file){
  // ★ Phase 12: 앞 64KB만 읽음 + 감지 결과 캐시 공유
  //   (이전: 감지에 쓰는 건 64KB인데 파일 전체를 ArrayBuffer로 읽음 — 목록을 다시 그릴 때마다 모든 파일을
  //    통째로 읽어 대용량 일괄 변환에서 메모리 급증, 결과도 _encCache에 저장하지 않아 변환 때 다시 감지)
  const ov=_encOverride.get(_fileKey(file));
  if(ov) return ov;
  const hit=_encCacheGet(file);
  if(hit) return hit;
  const enc=await detectEncodingAuto(file);
  _encCacheSet(file, enc);
  return enc;
}

// ★ Phase 13: 파일 인코딩 직접 지정 ('auto' = 자동 감지로 복귀) → 디코딩 캐시를 비우고 목차를 다시 감지
function setTxtEncoding(file, enc){
  if(!file) return;
  const k=_fileKey(file);
  if(!enc||enc==='auto'){ _encOverride.delete(k); _encCache.delete(k); }
  else{
    if(!ENC_LABELS[enc]) return;
    _encOverride.set(k, enc);
    _encCacheSet(file, enc);
  }
  _textCacheDelete(file);
  _chaptersCache=null; _chaptersCacheKey='';
  renderTxtFileList();
  if(typeof previewToc==='function') previewToc();
  Toast.info((enc&&enc!=='auto'?ENC_LABELS[enc]+'(으)로 다시 읽어요':'자동 감지 인코딩으로 다시 읽어요')+' — '+file.name, 2500);
}

// ★ Phase 25: 줄바꿈 정규화 — CR 단독(구형 Mac)·CRLF(Windows) → LF
//   화 감지·샘플링·분할이 모두 split('\n') 기준이라, CR만 쓰는 파일은 전체가 '1줄'로 읽혀
//   제목 패턴이 하나도 감지되지 않았음 (예: 10.9MB 단일 줄 파일)
//   '\r'이 없으면 원문 그대로 반환 (대부분의 파일은 복사 비용 0). 정규식은 백트래킹 없는 단일 문자 매칭
function _normalizeEOL(text){
  if(typeof text!=='string' || text.indexOf('\r')===-1) return text;
  return text.replace(/\r\n?/g,'\n');
}

async function fileToText(file){
  // ★ Phase 10: 디코딩 결과 캐시 → 같은 파일은 다시 읽지 않음
  const hit=_textCacheGet(file);
  if(hit!=null) return hit;
  const key=_fileKey(file);
  if(_textInflight.has(key)) return _textInflight.get(key);
  const job=(async()=>{
    // ★ U-12 FIX: ArrayBuffer를 한 번만 읽고 인코딩 감지 + 디코딩 모두 재사용
    let ab = await fileToAB(file);
    // ★ B-FIX-01: LRU 캐시에서 인코딩 조회 (파일명+크기+수정시간 기반 키)
    // ★ Phase 13: 사용자가 지정한 인코딩이 있으면 최우선 (LRU에서 밀려나도 유지)
    let enc = _encOverride.get(key) || _encCacheGet(file);
    if(!enc){ enc = _detectEncodingFromAB(ab); _encCacheSet(file, enc); }
    let text = null;
    // ★ 대용량 파일(5MB+)은 Worker에 위임 → 메인 스레드 UI 비블로킹 (읽은 버퍼를 그대로 전송)
    if(file.size >= TextWorker.LARGE_FILE_THRESHOLD){
      try{ text = await TextWorker.decodeViaWorker(ab, enc, _encOverride.has(key)); }
      catch(e){ text = null; }
      // 전송된 버퍼는 detached — Worker 실패 시 다시 읽어 메인 스레드에서 디코딩
      if(text === null && ab.byteLength === 0) ab = await fileToAB(file);
    }
    if(text === null) text = await _decodeFromAB(ab, enc, _encOverride.has(key));
    // ★ Phase 25: 메인 스레드·Worker 디코딩 공통 출구에서 줄바꿈 통일 (캐시에도 정규화본 저장)
    text = _normalizeEOL(text);
    _textCacheSet(file, text);
    return text;
  })();
  _textInflight.set(key, job);
  try{ return await job; }
  finally{ _textInflight.delete(key); }
}

// ★ B-FIX-02: ab 디코딩 로직 분리 — fileToText 재사용성 및 가독성 향상
function _decodeFromAB(ab, enc, strict=false){
  return new Promise((res,rej)=>{
    // ★ 타임아웃 안전망: 30초 내 응답 없으면 reject
    const timer=setTimeout(()=>rej(new Error('fileToText timeout')), 30000);
    const done=(text)=>{ clearTimeout(timer); res(text); };
    const fail=(e)=>{ clearTimeout(timer); rej(e); };

    try{
      const decoder=new TextDecoder(enc,{fatal:false});
      const text=decoder.decode(new Uint8Array(ab));
      // U+FFFD(대체문자) 포함 여부 — EUC-KR 오판 감지
      const badCount=enc==='utf-8'&&!strict?_countChar(text,'\ufffd'):0;
      if(badCount>10&&enc==='utf-8'){
        try{
          const text2=new TextDecoder('euc-kr',{fatal:false}).decode(new Uint8Array(ab));
          const bad2=_countChar(text2,'\ufffd');
          done(bad2<badCount?text2:text);
        }catch(err2){ done(text); }
      }else{
        done(text);
      }
    }catch(err){
      const fr=new FileReader();
      fr.onload=ev=>done(ev.target.result||'');
      fr.onerror=()=>{
        const fr2=new FileReader();
        fr2.onload=ev2=>done(ev2.target.result||'');
        fr2.onerror=e2=>fail(e2);
        fr2.readAsText(new Blob([ab]),enc); // ★ 이전: 스코프에 없는 file 참조 → ReferenceError
      };
      fr.readAsText(new Blob([ab]),enc);
    }
  });
}

// 파일을 스트리밍 방식으로 부분 읽기 (대용량 파일 UI 블로킹 방지)
// UTF-8 경계 안전 슬라이스 읽기
// 고정 바이트 오프셋 슬라이스 시 멀티바이트 문자(한글 3바이트)가 잘릴 수 있음
// → ArrayBuffer로 읽어서 경계 바이트를 직접 보정 후 TextDecoder 사용
// ★ Phase 12: 바이트 경계 보정 (순수 함수 — 테스트 대상)
//   UTF-8   : 연속 바이트(10xxxxxx)를 건너뛰어 문자 시작에 맞춤
//   UTF-16  : 파일 절대 오프셋 기준 짝수 바이트에 맞춤
//   EUC-KR  : 2바이트 문자의 둘째 바이트는 0x41 이상이라 줄바꿈(0x0A·0x0D)과 겹치지 않음 → 줄 단위로 동기화
//            ★ Phase 25: CR 단독 줄바꿈 파일은 0x0A가 없어 동기화 실패 → 0x0D도 줄 경계로 인정
function _sliceBounds(bytes, start, end, safeStart, fileSize, enc, MARGIN){
  let s=start-safeStart, e2=Math.min(bytes.length, end-safeStart);
  if(enc==='utf-8'){
    while(s<bytes.length&&s<MARGIN&&(bytes[s]&0xC0)===0x80) s++;
    while(e2<bytes.length&&(bytes[e2]&0xC0)===0x80) e2++;
  }else if(enc==='utf-16le'||enc==='utf-16be'){
    if((safeStart+s)%2) s++;
    if((safeStart+e2)%2) e2--;
  }else{
    if(start>0){ const nl=_nextEolByte(bytes, s, e2); if(nl!==-1) s=nl+1; }
    if(end<fileSize){ const nl=_prevEolByte(bytes, s, e2-1); if(nl!==-1) e2=nl+1; }
  }
  return [s, Math.max(s, e2)];
}

// ★ Phase 25: 줄 경계 바이트 탐색 (LF 0x0A 또는 CR 0x0D) — O(n) 단순 순회
function _nextEolByte(bytes, from, to){
  for(let i=from;i<to;i++){ const b=bytes[i]; if(b===0x0A||b===0x0D) return i; }
  return -1;
}
function _prevEolByte(bytes, min, from){
  for(let i=from;i>=min;i--){ const b=bytes[i]; if(b===0x0A||b===0x0D) return i; }
  return -1;
}

// ★ Phase 12: enc 인자 — 이전엔 항상 UTF-8로 디코딩해 5MB 넘는 EUC-KR 파일의 샘플이 전부 깨짐
async function readFileSlice(file, start, end, enc='utf-8'){
  // 앞 경계 보정: start가 멀티바이트 중간이면 다음 유효 바이트로 이동
  const MARGIN=4; // UTF-8 최대 4바이트
  const safeStart=Math.max(0, start-MARGIN);
  const safeEnd=Math.min(file.size, end+MARGIN);

  return new Promise((res,rej)=>{
    const slice=file.slice(safeStart, safeEnd);
    const r=new FileReader();
    r.onload=e=>{
      const bytes=new Uint8Array(e.target.result);
      const [s,e2]=_sliceBounds(bytes, start, end, safeStart, file.size, enc, MARGIN);
      try{
        const text=new TextDecoder(enc,{fatal:false}).decode(bytes.subarray(s,e2));
        res(_normalizeEOL(text)); // ★ Phase 25: 대용량 샘플(5MB+)도 줄바꿈 통일
      }catch(err){
        // fallback: FileReader readAsText
        const fr=new FileReader();
        fr.onload=ev=>res(_normalizeEOL(ev.target.result));
        fr.onerror=()=>res('');
        fr.readAsText(new Blob([bytes.subarray(s,e2)]),enc);
      }
    };
    r.onerror=rej;
    r.readAsArrayBuffer(slice);
  });
}

async function sampleLines(file){
  const size=file.size;

  // 소용량(5MB 이하): 전체 읽기
  if(size<=5*1024*1024){
    const text=await fileToText(file);
    return text; // 전체 반환 — 패턴 감지 정확도 최우선
  }

  // 대용량(5MB 초과): 앞/1/4/중/3/4/뒤 슬라이스 + 짧은줄 전용 패스
  const CHUNK=384*1024; // 384KB씩
  // ★ Phase 12: 파일 인코딩으로 슬라이스 디코딩 (EUC-KR·UTF-16 대용량 파일 샘플 깨짐 수정)
  const enc=await detectEncoding(file).catch(()=>'utf-8');
  const chunks=[];
  chunks.push(await readFileSlice(file, 0, CHUNK, enc));
  chunks.push(await readFileSlice(file, Math.floor(size*0.25), Math.floor(size*0.25)+CHUNK, enc));
  chunks.push(await readFileSlice(file, Math.floor(size*0.5),  Math.floor(size*0.5)+CHUNK, enc));
  chunks.push(await readFileSlice(file, Math.floor(size*0.75), Math.floor(size*0.75)+CHUNK, enc));
  chunks.push(await readFileSlice(file, Math.max(0,size-CHUNK), size, enc));

  // 각 청크에서 헤더 후보 줄 추출
  // [ 파일명.txt ] 형태는 최대 ~60자이므로 기준 확장 (1~80자)
  const headerCandidates=[];
  for(const chunk of chunks){
    for(const l of chunk.split('\n')){
      const t=l.trim();
      if(t.length>=1&&t.length<=80) headerCandidates.push(t);
    }
  }

  // 균등 샘플 (각 청크 앞 150줄씩)
  const uniformLines=[];
  for(const chunk of chunks){
    uniformLines.push(...chunk.split('\n').slice(0,150));
  }

  return uniformLines.join('\n')+'\n'+[...new Set(headerCandidates)].join('\n');
}
// ══════════════════════════════════════════
// 🗂  Module: FileUtil (이미지 변환·파일 읽기)
// ══════════════════════════════════════════
async function fileToAB(file){
  return new Promise((res,rej)=>{const r=new FileReader();r.onload=e=>res(e.target.result);r.onerror=rej;r.readAsArrayBuffer(file);});
}

// 이미지 변환 함수 — 설정에 따라 JPG 변환 or 원본 유지
// forCover=true 이면 항상 JPG 변환 (표지는 뷰어 호환성 최우선)
// ★ Phase 23: 이미지 실제 형식 — 파일 앞부분 바이트(시그니처)로 판별, 모르면 null
//   표지 검색 결과는 실제 형식과 관계없이 'cover.jpg'(image/jpeg)로 저장되는데, 이전엔 이름만 보고 판단해
//   PNG·WebP 표지가 그대로 image/jpeg로 들어감 (epubcheck OPF-029, 일부 리더기 표지 미표시)
async function _sniffImageExt(file){
  try{
    const b=new Uint8Array(await file.slice(0,16).arrayBuffer());
    if(b.length<4) return null;
    if(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF) return 'jpg';
    if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4E&&b[3]===0x47) return 'png';
    if(b[0]===0x47&&b[1]===0x49&&b[2]===0x46&&b[3]===0x38) return 'gif';
    if(b[0]===0x52&&b[1]===0x49&&b[2]===0x46&&b[3]===0x46&&b[8]===0x57&&b[9]===0x45&&b[10]===0x42&&b[11]===0x50) return 'webp';
    if(b[0]===0x42&&b[1]===0x4D) return 'bmp';
    if((b[0]===0x49&&b[1]===0x49&&b[2]===0x2A&&b[3]===0x00)||(b[0]===0x4D&&b[1]===0x4D&&b[2]===0x00&&b[3]===0x2A)) return 'tiff';
    if(b[4]===0x66&&b[5]===0x74&&b[6]===0x79&&b[7]===0x70){   // ISO BMFF 'ftyp'
      const brand=String.fromCharCode(b[8],b[9],b[10],b[11]);
      if(/^avi[fs]$/.test(brand)) return 'avif';
      if(/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return 'heic';
    }
  }catch(e){}
  return null;
}

async function convertImageFile(file, forCover=false){
  try{
    // ★ 이름 없는 Blob(자동 생성 텍스트 표지 등)은 MIME으로 확장자 판별
    //   이전: file.name.split() TypeError → null 반환 → 텍스트 표지가 EPUB에서 누락
    const _name=String(file?.name||'');
    const _MIME_EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/bmp':'bmp','image/avif':'avif','image/tiff':'tiff'};
    // ★ Phase 23: 실제 바이트 형식 우선 → 없으면 이름·MIME (SVG 등 시그니처로 모르는 형식)
    const ext=((await _sniffImageExt(file))||(_name.includes('.')?_name.split('.').pop():(_MIME_EXT[file?.type]||''))).toLowerCase();
    const supportedAsIs=['jpg','jpeg'];
    const convertable=['png','gif','webp','bmp','tiff','tif','avif','heic','heif'];

    if(supportedAsIs.includes(ext)) return {blob:file, ext:'jpg', mt:'image/jpeg'};

    // ★ Phase 14: EPUB 3 핵심 이미지 형식(JPEG·PNG·GIF·WebP)이 아니면 설정과 무관하게 항상 JPG로 변환
    //   (이전: 'JPG 변환' OFF면 BMP·TIFF·AVIF·HEIC를 그대로 넣어 epubcheck RSC-032·리더기 표시 실패)
    //   리더기 프로필이 forceJpg면(Kobo·Kindle) PNG·GIF·WebP도 변환
    const nonCore=!['png','gif','webp','svg'].includes(ext);
    const profileJpg=typeof getReaderProfile==='function'&&getReaderProfile().forceJpg;
    const shouldConvert=forCover || nonCore || profileJpg || document.getElementById('optImgConvert')?.checked!==false;

    if(shouldConvert && convertable.includes(ext)){
      const quality=(parseInt(document.getElementById('optImgQuality')?.value||'92'))/100;
      try{
        const blob=await imgToJpgBlob(file, quality);
        return {blob, ext:'jpg', mt:'image/jpeg'};
      }catch(convErr){
        // 핵심 형식이 아닌 이미지는 원본을 넣으면 EPUB이 깨지므로 건너뜀 (호출자가 경고 후 생략)
        if(nonCore) throw new Error('지원하지 않는 이미지 형식이라 변환하지 못했어요: '+(file?.name||ext));
        // ★ 변환 실패 시 원본 사용 (전체 공정 중단 없음)
        Toast.warn&&Toast.warn(`이미지 변환 실패 (원본 사용): ${file?.name||'이미지'}`);
      }
    }
    if(nonCore) throw new Error('지원하지 않는 이미지 형식: '+(file?.name||ext));

    const mimeMap={
      'png':'image/png','gif':'image/gif','webp':'image/webp',
      'bmp':'image/bmp','tiff':'image/tiff','tif':'image/tiff',
      'avif':'image/avif','svg':'image/svg+xml',
    };
    const mt=mimeMap[ext]||'image/jpeg';
    return {blob:file, ext, mt};
  }catch(e){
    // ★ 이미지 처리 자체가 실패해도 null 반환으로 건너뜀 (전체 공정 유지)
    Toast.warn&&Toast.warn(`이미지 처리 건너뜀: ${file?.name||'이미지'}`);
    return null;
  }
}

// Canvas 기반 JPG 변환 (모든 포맷 대응)
async function imgToJpgBlob(file, quality=0.92){
  return new Promise((res,rej)=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>{
      try{
        const c=document.createElement('canvas');
        c.width=img.naturalWidth||img.width;
        c.height=img.naturalHeight||img.height;
        const ctx=c.getContext('2d');
        // PNG 투명 배경 → CSS var(--bg) 또는 흰색 폴백
        ctx.fillStyle=getCssVar('--bg')||'#ffffff';
        ctx.fillRect(0,0,c.width,c.height);
        ctx.drawImage(img,0,0);
        c.toBlob(b=>{
          URL.revokeObjectURL(url);
          if(b) res(b);
          else rej(new Error('toBlob 실패'));
        },'image/jpeg',quality);
      }catch(e){URL.revokeObjectURL(url);rej(e);}
    };
    img.onerror=(e)=>{URL.revokeObjectURL(url);rej(new Error('이미지 로드 실패: '+(file?.name||'이미지')));};
    img.src=url;
  });
}

// 📂 Module: FileHandlers (드롭·파일 입력 처리)
// ══════════════════════════════════════════
function handleTxt(files, append=false){
  const _all=Array.from(files||[]);
  const txts=_all.filter(f=>/\.txt$/i.test(f?.name||''));
  // ★ TXT와 함께 선택·드롭된 이미지 — 파일명 유사도로 표지 자동 매칭
  const imgs=_all.filter(f=>_IMG_EXT_RX.test(f?.name||''));
  if(!txts.length){
    // 이미지만 들어온 경우: 이미 로드된 TXT 기준으로 표지 매칭만 수행
    if(imgs.length&&S.txtFiles.length) autoMatchCoverImage(imgs, S.txtFiles);
    return;
  }

  // append 모드: 기존 파일에 추가 (중복 제거)
  if(append&&S.txtFiles.length){
    const existing=new Set(S.txtFiles.map(f=>f.name));
    const newFiles=txts.filter(f=>!existing.has(f.name));
    if(!newFiles.length){Toast.warn('이미 추가된 파일이에요.');return;}
    S.txtFiles=[...S.txtFiles,...newFiles];
  }else{
    S.txtFiles=smartSortFiles(txts); // 스마트 정렬 적용
    S.tocItems=[]; _tocDropLines=[];   // ★ 새 파일 세트 → 이전 목차 폐기 (미리보기 전 변환 시 잘못된 목차 사용 방지)
    // ★ Phase 10: 이전 파일의 EPUB 결과·간격 분할 상태도 폐기 — 하단에 옛 EPUB 다운로드 바가 남아 변환 버튼이 가려지던 문제
    _resetConvertResultUi();
    window._autoSplitActive=false; window._autoSplitLines=null;
    _tocSelectedIdxs.clear(); _tocPendingTitleIdx=null; _tocFilterQ=''; _tocUndoStack.length=0;
  }

  const txtDz=document.getElementById('txtDz');
  if(txtDz){
    txtDz.className='dz ok';
    // ★ UX-ANIM: 파일 드롭 성공 순간 테두리 플래시 애니메이션
    txtDz.classList.remove('accept-flash');
    void txtDz.offsetWidth; // reflow 강제
    txtDz.classList.add('accept-flash');
    txtDz.addEventListener('animationend', ()=>txtDz.classList.remove('accept-flash'), { once: true });
  }
  const resetBar=document.getElementById('convertResetBar');
  setShown(resetBar,true);
  // ★ UX-PD: Progressive Disclosure — 패턴 영역을 파일 로드 후 선명하게 전환
  setPatIdle(false);
  _chaptersCache=null; // 캐시 무효화

  renderTxtFileList();
  // ★ Phase 16: 하단 바 상태는 StateManager 구독(ui-state.js)이 S.txtFiles 변경 시 갱신

  // ★ 파일 로드 즉시 splitBtn 활성화 — disabled 교착 방지
  // previewToc 완료 전에 버튼이 먼저 열려있어야 함
  typeof _activateSplitBtnOnFileLoad==='function'&&_activateSplitBtnOnFileLoad();

  // ★ 자동 미리보기 — optAutoPreview 없어도 파일 1개면 바로 실행
  const autoEl=document.getElementById('optAutoPreview');
  const autoPreview=autoEl?autoEl.checked:true; // 엘리먼트 없으면 기본 ON
  if(autoPreview){
    // 300ms 디바운스: 여러 파일 드롭 시 마지막 파일만 처리
    clearTimeout(handleTxt._timer);
    handleTxt._timer=setTimeout(()=>previewToc(),300);
  }

  // 메타데이터 자동 채우기 (첫 파일 기준)
  if(S.txtFiles.length>0){
    const stem=S.txtFiles[0].name.replace(/\.txt$/i,'');
    let title=stem,author='';
    let m=stem.match(/^\[(.+?)\]\s*(.+)$/);
    if(m){author=m[1].trim();title=m[2].trim();}
    else{m=stem.match(/^(.+?)\s*@\s*(.+)$/);if(m){title=m[1].trim();author=m[2].trim();}}
    const titleEl=document.getElementById('title');
    const authorEl=document.getElementById('author');
    if(titleEl&&!titleEl.value) titleEl.value=title;
    if(authorEl&&!authorEl.value) authorEl.value=author;
    // ★ 시리즈 메타 자동 채우기 ('작품 3권.txt' → 시리즈 '작품', 권 3)
    const sm=parseSeriesFromName(S.txtFiles[0].name);
    const seriesEl=document.getElementById('series');
    const seriesIdxEl=document.getElementById('seriesIdx');
    if(sm){
      if(seriesEl&&!seriesEl.value) seriesEl.value=sm.series;
      if(seriesIdxEl&&!seriesIdxEl.value) seriesIdxEl.value=String(sm.index);
    }
  }

  // ★ 이름이 유사한 이미지가 함께 들어왔으면 표지로 자동 연결
  if(imgs.length) autoMatchCoverImage(imgs, S.txtFiles);
  // ★ Phase 16: 작업 자동 저장
  scheduleSessionSave();
}
handleTxt._timer=null; // 디바운스 타이머 초기화

// ── 파일 리스트 렌더링 (드래그 정렬 포함) ──
// ── 터치 정렬 헬퍼 (_attachTouchSort) ──
// touchstart/move/end 기반 모바일 드래그 정렬
// 작동 원리:
//   1. touchstart → 드래그 대상 기록 + 시각적 클론 생성
//   2. touchmove  → 클론을 손가락 위치로 이동 + 삽입 위치 계산
//   3. touchend   → 실제 배열 순서 변경 + 리렌더
let _touchDragState=null; // {fromIdx, clone, listEl, origRow, startY, scrollEl}

function _attachTouchSort(row, listEl, idx){
  const handle=row.querySelector('.txt-file-handle')||row;

  handle.addEventListener('touchstart',e=>{
    // 멀티터치 무시
    if(e.touches.length>1) return;
    const touch=e.touches[0];

    // 클론 생성 (시각적 피드백용)
    const clone=row.cloneNode(true);
    const rect=row.getBoundingClientRect();
    clone.style.cssText=
      'position:fixed;left:'+rect.left+'px;top:'+rect.top+'px;'+
      'width:'+rect.width+'px;opacity:.85;z-index:9999;'+
      'pointer-events:none;border:1.5px solid var(--accent);'+
      'border-radius:var(--radius-xs);background:var(--accent-bg);box-shadow:var(--shadow-md)';
    document.body.appendChild(clone);

    row.style.opacity='0.3';

    // 스크롤 컨테이너 (listEl 또는 가장 가까운 scrollable 부모)
    const scrollEl=listEl;

    _touchDragState={
      fromIdx:idx, clone, listEl, origRow:row,
      startY:touch.clientY, scrollEl,
      cloneOffsetY: touch.clientY - rect.top,
      cloneOffsetX: touch.clientX - rect.left,
    };
    e.preventDefault(); // 페이지 스크롤 차단 (드래그 중에만)
  },{passive:false});

  handle.addEventListener('touchmove',e=>{
    if(!_touchDragState||e.touches.length>1) return;
    const st=_touchDragState;
    const touch=e.touches[0];

    // 클론 위치 업데이트
    st.clone.style.top=(touch.clientY - st.cloneOffsetY)+'px';
    st.clone.style.left=(touch.clientX - st.cloneOffsetX)+'px';

    // 손가락 아래 요소 찾기 (클론은 pointer-events:none 이므로 투과됨)
    const elBelow=document.elementFromPoint(touch.clientX, touch.clientY);
    const targetRow=elBelow?.closest('.txt-file-row');

    // drag-over 시각 표시
    st.listEl.querySelectorAll('.drag-over').forEach(el=>el.classList.remove('drag-over'));
    if(targetRow&&targetRow!==st.origRow){
      targetRow.classList.add('drag-over');
    }

    // 자동 스크롤: 리스트 상단/하단 근처에서 스크롤
    const listRect=st.listEl.getBoundingClientRect();
    const SCROLL_ZONE=40; // px
    if(touch.clientY < listRect.top + SCROLL_ZONE){
      st.listEl.scrollTop -= 6;
    } else if(touch.clientY > listRect.bottom - SCROLL_ZONE){
      st.listEl.scrollTop += 6;
    }

    e.preventDefault();
  },{passive:false});

  handle.addEventListener('touchend',e=>{
    if(!_touchDragState) return;
    const st=_touchDragState;

    // 클론 제거
    st.clone.remove();
    st.origRow.style.opacity='';

    // drag-over 제거
    st.listEl.querySelectorAll('.drag-over').forEach(el=>el.classList.remove('drag-over'));

    // 손가락 끝 위치로 대상 행 찾기
    const touch=e.changedTouches[0];
    const elBelow=document.elementFromPoint(touch.clientX, touch.clientY);
    const targetRow=elBelow?.closest('.txt-file-row');
    const toIdx=targetRow?parseInt(targetRow.dataset.idx):-1;

    if(toIdx>=0 && toIdx!==st.fromIdx){
      // ★ Phase 16: 제자리 splice 대신 새 배열로 교체 → StateManager 구독자(하단 바 등)에 변경 알림
      S.txtFiles=_moveItem(S.txtFiles, st.fromIdx, toIdx);
      _chaptersCache=null;
      renderTxtFileList();
    }

    _touchDragState=null;
  });
}

// ★ Phase 16: 배열 항목 이동 (원본은 그대로, 새 배열 반환)
function _moveItem(arr, from, to){
  const out=[...arr];
  const [m]=out.splice(from,1);
  out.splice(to,0,m);
  return out;
}

function renderTxtFileList(){
  const files=S.txtFiles;
  const listEl=document.getElementById('txtSortList');
  const countEl=document.getElementById('txtFileCount');
  const infoEl=document.getElementById('txtInfo');
  const listWrap=document.getElementById('txtFileList');
  if(!listEl) return;
  scheduleSessionSave();   // ★ Phase 16: 순서 변경·개별 제거도 작업 복원에 반영

  // 기존 info 영역 간단 요약
  // ★ Phase 18: txtInfo는 hidden 유지(아래 주석) — 이전의 style.display='block'은 [hidden] 규칙에 막혀 효과가 없던 코드라 제거
  if(infoEl) infoEl.textContent=files.length+'개 파일 선택됨';
  // ★ Phase 13: index.html의 hidden 속성 + style.css [hidden]{display:none!important} 때문에
  //   style.display='block'이 무시되어 파일 목록(순서 변경·개별 제거·정렬·인코딩 선택)이 한 번도 보이지 않던 문제
  //   (txtInfo 요약은 목록 머리의 'N개 · 드래그로 순서 변경'과 중복이라 숨김 유지)
  setShown(listWrap,true);
  // ★ Phase 33: 정렬 단추·순서 안내는 파일이 2개 이상일 때만 (style.css .file-list-wrap.is-single)
  listWrap?.classList.toggle('is-single',files.length<2);
  if(countEl) countEl.textContent=files.length>1 ? files.length+'개 · 드래그로 순서 변경' : '1개 파일';

  listEl.innerHTML='';
  files.forEach((f,i)=>{
    const row=document.createElement('div');
    row.className='txt-file-row';
    row.draggable=true;
    row.dataset.idx=i;

    row.innerHTML=
      '<span class="txt-file-handle" title="드래그해서 순서 변경">⠿</span>'+
      '<span class="txt-file-num">'+(i+1)+'</span>'+
      '<span class="txt-file-name" title="'+escHtml(f.name)+'">'+escHtml(f.name)+'</span>'+
      '<span class="txt-file-rm" data-idx="'+i+'" title="제거">✕</span>';

    // 인코딩 비동기 감지 (★ Phase 12: 앞 64KB만 읽고 캐시 — 실패해도 선택 상자만 생략)
    // ★ Phase 13: 배지 → 선택 상자 — 글자가 깨지면 인코딩을 직접 골라 다시 읽기
    detectEncodingAuto(f).then(auto=>{
      if(!row.isConnected) return;   // 그 사이 목록이 다시 그려졌으면 버려진 행에 붙이지 않음
      const ov=_encOverride.get(_fileKey(f));
      const sel=document.createElement('select');
      sel.className='txt-file-enc'+(ov?' is-manual':'');
      sel.draggable=false;
      sel.title='인코딩 — 글자가 깨져 보이면 직접 바꿔 보세요';
      sel.setAttribute('aria-label', f.name+' 인코딩');
      const opt=(v,t)=>{ const o=document.createElement('option'); o.value=v; o.textContent=t; sel.appendChild(o); };
      opt('auto','자동 ('+(ENC_LABELS[auto]||String(auto||'').toUpperCase())+')');
      Object.entries(ENC_LABELS).forEach(([v,t])=>opt(v,t));
      sel.value=ov||'auto';
      ['mousedown','touchstart','click','dragstart'].forEach(ev=>sel.addEventListener(ev,e=>e.stopPropagation(),{passive:ev==='touchstart'}));
      sel.addEventListener('change',()=>setTxtEncoding(f, sel.value));
      const rmBtn=row.querySelector('.txt-file-rm');
      if(rmBtn) row.insertBefore(sel,rmBtn);
    }).catch(()=>{});

    // ✕ 클릭으로 개별 파일 제거
    row.querySelector('.txt-file-rm').onclick=e=>{
      e.stopPropagation();
      const idx=parseInt(e.target.dataset.idx);
      S.txtFiles=S.txtFiles.filter((_,k)=>k!==idx);   // ★ Phase 16: 새 배열로 교체 (구독 알림)
      _chaptersCache=null;
      if(!S.txtFiles.length){resetConvertTxt();}
      else renderTxtFileList();
    };

    // ── 데스크탑 드래그 앤 드롭 ──
    row.addEventListener('dragstart',e=>{
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData('text/plain',String(i));
    });
    row.addEventListener('dragend',()=>{
      row.classList.remove('dragging');
      listEl.querySelectorAll('.drag-over').forEach(el=>el.classList.remove('drag-over'));
    });
    row.addEventListener('dragover',e=>{
      e.preventDefault();
      e.dataTransfer.dropEffect='move';
      listEl.querySelectorAll('.drag-over').forEach(el=>el.classList.remove('drag-over'));
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave',e=>{
      // 자식 요소로 이동 시 오작동 방지
      if(!row.contains(e.relatedTarget)) row.classList.remove('drag-over');
    });
    row.addEventListener('drop',e=>{
      e.preventDefault();
      row.classList.remove('drag-over');
      const fromIdx=parseInt(e.dataTransfer.getData('text/plain'));
      const toIdx=i;
      if(fromIdx===toIdx) return;
      S.txtFiles=_moveItem(S.txtFiles, fromIdx, toIdx);   // ★ Phase 16: 새 배열로 교체 (구독 알림)
      _chaptersCache=null;
      renderTxtFileList();
    });

    // ── 모바일 터치 드래그 ──
    // touchstart/touchmove/touchend로 구현 (iOS·Android 모두 지원)
    _attachTouchSort(row, listEl, i);

    listEl.appendChild(row);
  });
}

// ══════════════════════════════════════════
// 🖼  Module: Cover (표지 URL·크롤링)
// ══════════════════════════════════════════

// ★ Phase 12: http(s) URL만 허용 — startsWith('http')는 'httpx:'·'http:javascript…' 같은 값도 통과시켰음
function _parseHttpUrl(raw){
  try{
    const u=new URL(String(raw||'').trim());
    return (u.protocol==='http:'||u.protocol==='https:')?u:null;
  }catch(e){ return null; }
}

// 구글 이미지 검색창 열기 (제목 자동 완성)
// URL 입력 시 실시간 미리보기
function previewCoverUrl(inpId, thumbId, nameId, mode){
  const url=document.getElementById(inpId)?.value.trim();
  if(!url||!_parseHttpUrl(url)) return;
  if(thumbId){
    const thumb=document.getElementById(thumbId);
    const img=new Image();
    img.crossOrigin='anonymous';
    img.onload=()=>{
      // ★ Phase 9: URL을 HTML 문자열에 이어붙이지 않고 DOM으로 생성 (따옴표 포함 URL의 속성 주입 방지)
      if(!thumb) return;
      const shown=document.createElement('img');
      shown.src=url; shown.alt='표지 미리보기'; shown.classList.add('is-url-preview');   // URL 미리보기(확정 전) 흐림 — style.css
      thumb.replaceChildren(shown);
    };
    img.onerror=()=>{}; // CORS 차단 시 조용히 실패
    img.src=url;
  }
}

// URL 적용 — canvas로 blob 변환 (CORS 통과 시) 또는 직접 fetch
// ★ Phase 12: btnEl — 이벤트 위임(ui-state.js)이 클릭된 버튼을 직접 넘김
//   (이전: 암묵 전역 window.event에 의존 → 호출 경로·브라우저에 따라 버튼을 못 찾거나 내부 요소를 잡음)
async function applyCoverUrl(inpId, thumbId, nameId, mode, btnEl){
  const url=document.getElementById(inpId)?.value.trim();
  if(!url){Toast.warn('이미지 URL을 입력해주세요.');return;}
  if(!_parseHttpUrl(url)){Toast.warn('http:// 또는 https:// 로 시작하는 URL을 입력해주세요.');return;}

  const btn=btnEl||(typeof event!=='undefined'?event?.target?.closest?.('button'):null)||null;
  const origText=btn?.textContent||'';
  if(btn){btn.textContent='로딩 중...';btn.disabled=true;}

  try{
    // 방법 1: canvas crossOrigin → 방법 2: 이미지 프록시 체인 (urlToBlob 내부)
    const blob=await urlToBlob(url);
    // ★ Phase 12: 확장자는 실제 이미지 MIME 우선 (프록시가 WebP·PNG로 돌려줘도 이름과 형식이 일치)
    const extByType={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}[blob.type];
    const ext=extByType||url.split('?')[0].split('.').pop().toLowerCase().replace(/[^a-z]/g,'')||'jpg';
    const validExt=['jpg','jpeg','png','webp','gif'].includes(ext)?ext:'jpg';
    const fname='cover_url.'+validExt;
    const file=new File([blob],fname,{type:blob.type||'image/jpeg'});

    if(mode==='convert'){
      S.coverFile=file;
      const nameEl=nameId?document.getElementById(nameId):null;
      if(nameEl) nameEl.textContent='URL 표지 적용';
      document.getElementById('coverDz')?.classList.add('ok');
      const thumbEl=thumbId?document.getElementById(thumbId):null;
      if(thumbEl){
        const dataUrl=await blobToDataUrl(blob);
        const img=document.createElement('img');
        img.src=dataUrl; img.alt='표지 미리보기';
        thumbEl.replaceChildren(img);
      }
      const inpEl=document.getElementById(inpId); if(inpEl) inpEl.value='';
    } else {
      // 일괄변환: 공통 표지 File 저장
      B.urlCoverFile=file;
      const drop=document.getElementById('batchCoverDrop');
      drop?.classList.add('ok');
      const label=drop?.querySelector('div'); if(label) label.textContent='URL 표지 적용';
      const inpEl=document.getElementById(inpId); if(inpEl) inpEl.value='';
    }
    if(btn){
      btn.textContent='적용됨';
      setTimeout(()=>{btn.textContent=origText;btn.disabled=false;},1500);
    }
  }catch(e){
    if(btn){btn.textContent=origText;btn.disabled=false;}
    // CORS 차단 안내
    showCorsHelp(inpId, url, thumbId, nameId, mode);
  }
}

function showCorsHelp(inpId, url, thumbId, nameId, mode){
  // CORS 차단 시 대안 안내 모달
  // ★ Phase 12: URL을 inline onclick 문자열에 이어붙이지 않음 — 따옴표가 든 URL로 스크립트가 주입되던 문제
  //   버튼은 정적 마크업 + addEventListener, 이미지 페이지 열기는 http(s) 검증 후 noopener로만 연다
  const safeUrl=_parseHttpUrl(url)?.href||'';
  const overlay=document.createElement('div');
  overlay.classList.add('js-convert-overlay');
  overlay.innerHTML=`
    <div class="modal-card">
      <h3 class="u-fs-base u-fw-700 u-mb-10">이미지를 직접 가져올 수 없어요</h3>
      <p class="u-fs-sm u-text2 u-mb-14x u-lh-17">
        이 이미지는 외부 사이트 보안(CORS) 정책으로 직접 가져올 수 없어요.<br>
        아래 방법 중 하나를 사용해주세요.
      </p>
      <div class="u-col-8 u-mb-16">
        <div class="tip-card">
          <b>방법 1 (권장)</b> — 구글 이미지에서 이미지를 <b>다운로드</b>한 뒤<br>
          드래그앤드롭으로 표지에 넣기
        </div>
        <div class="tip-card">
          <b>방법 2</b> — 이미지 페이지를 열어서<br>
          이미지를 <b>다른 이름으로 저장</b> 후 드래그앤드롭
        </div>
        <div class="tip-card">
          <b>방법 3</b> — 아래 버튼으로 이미지 페이지 열기 →<br>
          이미지 우클릭 → 다른 이름으로 저장
        </div>
      </div>
      <div class="u-flex u-gap-8 u-jc-end">
        <button type="button" class="btn btn-ghost btn-sm" data-cors-close>닫기</button>
        <button type="button" class="btn btn-blue btn-sm" data-cors-open>이미지 페이지 열기</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.onclick=e=>{if(e.target===overlay)overlay.remove();};
  overlay.querySelector('[data-cors-close]')?.addEventListener('click',()=>overlay.remove());
  const openBtn=overlay.querySelector('[data-cors-open]');
  if(openBtn){
    if(!safeUrl) setShown(openBtn,false);
    openBtn.addEventListener('click',()=>{
      if(safeUrl) window.open(safeUrl,'_blank','noopener,noreferrer');
      overlay.remove();
    });
  }
}

// ★ Phase 12: 캐시 우회 쿼리 — 기존 쿼리스트링이 있으면 '&'로 연결
//   (이전: url+'?'+Date.now() → '?type=w500?1730…'처럼 기존 쿼리 값이 깨져 썸네일 CDN 이미지가 404)
function _withCacheBust(url){
  try{
    const u=new URL(url);
    u.searchParams.set('_nvt', String(Date.now()));
    return u.href;
  }catch(e){
    return url+(url.includes('?')?'&':'?')+'_nvt='+Date.now();
  }
}

// canvas crossOrigin 방식 — 투명 영역은 흰색으로 채운 뒤 JPEG 인코딩
function _imgUrlToCanvasBlob(src){
  return new Promise((resolve,reject)=>{
    const img=new Image();
    img.crossOrigin='anonymous';
    img.onload=()=>{
      try{
        const canvas=document.createElement('canvas');
        canvas.width=img.naturalWidth||img.width;
        canvas.height=img.naturalHeight||img.height;
        const ctx=canvas.getContext('2d');
        // ★ Phase 12: 투명 PNG가 JPEG로 바뀌며 배경이 검게 되던 문제 — resizeCoverIfNeeded와 동일하게 흰 배경
        ctx.fillStyle='#ffffff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0);
        canvas.toBlob(b=>{
          if(b) resolve(b);
          else reject(new Error('canvas toBlob 실패'));
        },'image/jpeg',0.92);
      }catch(err){ reject(err); }   // tainted canvas(SecurityError)
    };
    img.onerror=()=>reject(new Error('CORS 차단'));
    img.src=src;
  });
}

async function urlToBlob(url){
  // ① 원본 URL 그대로 → ② 캐시 우회 쿼리 (이전에 비-CORS로 캐시된 응답 회피)
  //   서명된 URL(쿼리 변경 시 403)을 위해 원본을 먼저 시도
  try{ return await _imgUrlToCanvasBlob(url); }catch(e){}
  try{ return await _imgUrlToCanvasBlob(_withCacheBust(url)); }catch(e){}
  // ③ ★ Phase 12: 이미지 프록시 체인 (cover-search.js — weserv → Workers → 직접)
  //   이전: canvas가 막히면 프록시를 거치지 않고 바로 CORS 안내창을 띄움
  if(typeof _fetchImgBlob==='function'){
    const blob=await _fetchImgBlob(url);
    if(blob&&/^image\//.test(blob.type||'')) return blob;
  }
  throw new Error('CORS 차단');
}

function blobToDataUrl(blob){
  return new Promise(res=>{
    const r=new FileReader();
    r.onload=e=>res(e.target.result);
    r.readAsDataURL(blob);
  });
}

// 표지 미지정 상태 썸네일 (index.html #coverThumb 초기 마크업과 동일)
const COVER_THUMB_EMPTY_HTML='<span class="cover-thumb-empty"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>표지</span></span>';

function handleCover(files){
  const f=files?.[0];if(!f)return;
  // ★ 수동 지정 표지 — 이후 TXT+이미지 자동 매칭이 덮어쓰지 않도록 플래그 해제
  // (autoMatchCoverImage는 이 함수 호출 직후 _coverAuto=true로 재설정)
  S._coverAuto=false;
  // ★ BUG-3 수정: coverThumb의 이전 blob URL 해제 (메모리 누수 방지)
  const thumb=document.getElementById('coverThumb');
  if(thumb){
    const prevImg=thumb.querySelector('img[data-blob-url]');
    if(prevImg) URL.revokeObjectURL(prevImg.dataset.blobUrl);
  }
  S.coverFile=f;
  scheduleSessionSave();   // ★ Phase 16
  document.getElementById('coverName').textContent=f.name;
  document.getElementById('coverDz')?.classList.add('ok');
  const objUrl=URL.createObjectURL(f);
  if(thumb){ thumb.innerHTML=''; const img=document.createElement('img'); img.src=objUrl; img.alt='표지 미리보기'; img.dataset.blobUrl=objUrl; thumb.appendChild(img); }
}

// ══════════════════════════════════════════
// 🖼 Module: CoverAutoMatch (TXT ↔ 이미지 파일명 유사도 매칭)
// ══════════════════════════════════════════
// 동작 원리:
//   1. 파일명 stem 정규화 (normStem + 'cover/표지' 꼬리표 제거)
//   2. 유사도 = max(문자 바이그램 Dice 계수, 포함 관계 점수)
//      - 포함 관계: 짧은 쪽이 긴 쪽에 통째로 들어있으면 0.75~1.0
//   3. TXT 파일명 전체 / [작가] 제목 · 제목@작가 에서 추출한 제목 둘 다 비교해 최고점 사용
//   4. 임계값(0.5) 이상 최고점 이미지를 표지로 지정 — 이미지가 1개뿐이면 임계값 미달이어도 사용
const _IMG_EXT_RX=/\.(jpg|jpeg|png|webp|bmp|tiff|tif|avif)$/i;
const COVER_MATCH_MIN=0.5;

function _fileStem(name){ return String(name||'').replace(/\.[^.]+$/,''); }

// 파일명 stem에서 제목만 추출 ([작가] 제목 / 제목 @ 작가 규칙 — handleTxt 메타 자동 채우기와 동일)
function _titleFromStem(stem){
  const s=String(stem||'');
  let m=s.match(/^\[(.+?)\]\s*(.+)$/);
  if(m) return m[2].trim();
  m=s.match(/^(.+?)\s*@\s*(.+)$/);
  if(m) return m[1].trim();
  return s;
}

// 매칭 전용 키: 표지 꼬리표 제거 후 normStem 정규화
function _coverMatchKey(stem){
  const cleaned=String(stem||'').replace(/(?:cover|front|thumbnail|thumb|표지|커버)/gi,'');
  return normStem(cleaned);
}

// 두 파일명의 유사도 (0.0 ~ 1.0)
function nameSimilarity(a, b){
  const x=_coverMatchKey(a), y=_coverMatchKey(b);
  if(!x||!y) return 0;
  if(x===y) return 1;
  const shortK=x.length<=y.length?x:y;
  const longK =x.length<=y.length?y:x;
  let contain=0;
  if(shortK.length>=2&&longK.includes(shortK)) contain=0.75+0.25*(shortK.length/longK.length);
  if(x.length<2||y.length<2) return contain;
  // 문자 바이그램 Dice 계수 — O(n) Map 카운팅
  const bigrams=t=>{
    const m=new Map();
    for(let i=0;i<t.length-1;i++){ const k=t.slice(i,i+2); m.set(k,(m.get(k)||0)+1); }
    return m;
  };
  const A=bigrams(x), Bm=bigrams(y);
  let inter=0;
  A.forEach((c,k)=>{ inter+=Math.min(c, Bm.get(k)||0); });
  const dice=(2*inter)/((x.length-1)+(y.length-1));
  return Math.max(dice, contain);
}

// TXT 목록과 이미지 목록 중 가장 이름이 비슷한 이미지 1개 반환 → {file, score, txtName} | null
function findSimilarImage(txtFiles, imgs, minScore=COVER_MATCH_MIN){
  let best=null;
  (imgs||[]).forEach(img=>{
    if(!img?.name) return;
    const iStem=_fileStem(img.name);
    (txtFiles||[]).forEach(t=>{
      if(!t?.name) return;
      const tStem=_fileStem(t.name);
      [tStem, _titleFromStem(tStem)].forEach(k=>{
        const sc=nameSimilarity(k, iStem);
        if(!best||sc>best.score) best={file:img, score:sc, txtName:t.name};
      });
    });
  });
  return best&&best.score>=minScore?best:null;
}

// 표지 자동 매칭 실행 — 성공 시 true
function autoMatchCoverImage(imgs, txtFiles){
  const list=Array.from(imgs||[]).filter(f=>_IMG_EXT_RX.test(f?.name||''));
  if(!list.length) return false;
  // ★ 사용자가 직접 지정한 표지(수동·검색·URL)는 보호 — 자동 매칭 표지만 교체 허용
  if(S.coverFile&&!S._coverAuto){
    Toast.info('이미 지정한 표지가 있어서 이미지 자동 매칭을 건너뛰었어요.');
    return false;
  }
  let hit=findSimilarImage(txtFiles, list);
  let fallback=false;
  if(!hit&&list.length===1){
    // 이미지가 하나뿐이면 이름이 달라도 표지로 사용 (함께 선택한 의도 존중)
    hit={file:list[0], score:findSimilarImage(txtFiles, list, 0)?.score||0, txtName:''};
    fallback=true;
  }
  if(!hit){
    Toast.info(`TXT와 이름이 비슷한 이미지를 찾지 못했어요 (${list.length}개 검사)`);
    return false;
  }
  handleCover([hit.file]);
  S._coverAuto=true;
  const pct=Math.round(hit.score*100);
  const nameEl=document.getElementById('coverName');
  if(nameEl) nameEl.textContent=fallback
    ? hit.file.name+' · 함께 선택한 이미지'
    : hit.file.name+' · 이름 유사도 '+pct+'%';
  if(fallback) Toast.info(`이름 유사도는 낮지만(${pct}%) 함께 선택한 이미지라 표지로 지정했어요.`);
  else Toast.success(`표지 자동 매칭: ${hit.file.name} (유사도 ${pct}%)`);
  return true;
}

// ── 공통 삽화 파일 처리 함수 ──
// fileArr: 대상 파일 배열, dzId: 드롭존 ID, renderFn: 태그 렌더 함수
function handleIllFiles(files, fileArr, dzId, renderFn){
  const imgs=Array.from(files).filter(f=>/\.(jpg|jpeg|png|gif|webp|bmp|tiff|tif|avif)$/i.test(f.name));
  if(!imgs.length)return;
  fileArr.push(...imgs);
  renderFn();
  const dz=document.getElementById(dzId);
  if(dz){dz.className=(dz.className.includes('epub-drop')?'epub-drop ok':'dz ok');}
}
function handleIll(files){ handleIllFiles(files,S.illFiles,'illDz',renderIllTags); }

function renderIllTags(){
  const c=document.getElementById('illTags');
  // ★ L-19 FIX: 재렌더 전 기존 ObjectURL 모두 해제 → 메모리 누수 방지
  c.querySelectorAll('img[data-obj-url]').forEach(img=>{
    URL.revokeObjectURL(img.dataset.objUrl);
  });
  c.innerHTML='';
  const willConvert=document.getElementById('optImgConvert')?.checked!==false;
  S.illFiles.forEach((f,i)=>{
    const ext=f.name.split('.').pop().toLowerCase();
    const isJpg=['jpg','jpeg'].includes(ext);
    const needsConvert=!isJpg&&willConvert;
    const fmtBadge=isJpg
      ? `<span class="tag-xs tone-green u-p-1-4">JPG</span>`
      : needsConvert
        ? `<span class="tag-xs tone-yellow u-p-1-4">${escHtml(ext.toUpperCase())}→JPG</span>`
        : `<span class="tag-xs tone-blue u-p-1-4">${escHtml(ext.toUpperCase())}</span>`;

    const t=document.createElement('div');
    t.className='tag';
    t.classList.add('js-convert-t');
    t.title=f.name+(needsConvert?' (변환 예정)':'');
    t.dataset.idx=i; // ★ 인덱스 명시 저장

    // 썸네일
    const thumb=document.createElement('img');
    thumb.classList.add('js-convert-thumb');
    thumb.alt=f.name;
    const url=URL.createObjectURL(f);
    thumb.src=url;
    thumb.dataset.objUrl=url;
    thumb.onerror=()=>{setShown(thumb,false);};

    const label=document.createElement('span');
    label.classList.add('js-convert-label');
    label.textContent=f.name;

    // 챕터 인덱스 배지 — 파일명에서 파싱해서 어느 챕터에 삽입될지 표시
    const stem=f.name.replace(/\.[^.]+$/,'');
    const mi=stem.match(/^(\d+)(?:_(\d+))?/);
    const chIdxBadge=mi ? (()=>{
      const chIdx=parseInt(mi[1]);      // 1-based 표시용
      const sub=mi[2]?('-'+parseInt(mi[2])):'';
      const b=document.createElement('span');
      b.classList.add('js-convert-b');
      b.textContent=chIdx+'번째'+sub;
      b.title=chIdx+'번째 챕터 앞에 삽입 (파일명 기준 인덱스)';
      return b;
    })() : null;

    const badge=document.createElement('span');
    badge.innerHTML=fmtBadge;  // safe-html: fmtBadge는 고정 마크업 + escHtml(확장자)

    const x=document.createElement('span');
    x.className='x';
    x.textContent='✕';
    x.onclick=()=>removeIll(i);

    t.appendChild(thumb);
    t.appendChild(label);
    if(chIdxBadge) t.appendChild(chIdxBadge);
    t.appendChild(badge);
    t.appendChild(x);
    c.appendChild(t);
  });
}

function removeIll(i){
  // data-idx로 정확한 썸네일 찾아서 URL 해제
  const tag=document.getElementById('illTags').querySelector(`[data-idx="${i}"]`);
  const thumb=tag?.querySelector('img[data-obj-url]');
  if(thumb) URL.revokeObjectURL(thumb.dataset.objUrl);
  S.illFiles.splice(i,1);
  renderIllTags();
  if(!S.illFiles.length)document.getElementById('illDz').className='dz';
}

// ── 수동 삽화 행 공통 생성 함수 ──
// containerId: 삽입할 컨테이너 ID (manualIlls / insManualIlls)
function addManualIllRow(containerId){
  const id=S.manualCnt++;
  const c=document.getElementById(containerId);
  if(!c) return;
  const r=document.createElement('div');
  r.className='mill-row';r.id='mr'+id;
  r.innerHTML=
    '<div class="mill-row-top">'+
      '<input placeholder="파일명 (예: 16.jpg)" id="mp'+id+'" class="u-flex-2 u-minw-100" data-input-action="manualIllName" data-id="'+id+'">'+
      '<button class="btn btn-ghost btn-sm" data-action="browseManual" data-id="'+id+'">찾기</button>'+
      '<input type="number" placeholder="중심 화 번호" id="mc'+id+'" class="u-w-90" min="1" data-input-action="loadIllRange" data-id="'+id+'">'+
      '<select id="mpos'+id+'"><option value="before">챕터 앞</option><option value="after">챕터 뒤</option></select>'+
      '<button class="tone-accent btn btn-sm" data-action="removeManualIllRow" data-row-id="mr'+id+'">✕</button>'+
    '</div>'+
    '<div class="mill-preview" id="mpv'+id+'">'+
      '<div class="u-fs-xs u-text2 u-p-4-2">화 번호를 입력하면 해당 화 ±1화 범위를 보여줘요.</div>'+
    '</div>';
  c.appendChild(r);
}
function addManualIll(){ addManualIllRow('manualIlls'); }

// 파일명 → 화 번호 자동 추출 + 범위 로드
function onManualIllName(id){
  const stem=document.getElementById('mp'+id).value.trim().replace(/\.[^.]+$/,'');
  const m=stem.match(/^(\d+)/);
  if(m){
    document.getElementById('mc'+id).value=m[1];
    loadIllRange(id);
  }
}

function browseManual(id){
  const inp=document.createElement('input');inp.type='file';inp.accept='.jpg,.jpeg,.png,.gif,.webp,.bmp,.tiff,.tif,.avif';
  inp.onchange=()=>{
    if(!inp.files[0]) return;
    S.illFiles.push(inp.files[0]);
    renderIllTags();
    document.getElementById('mp'+id).value=inp.files[0].name;
    onManualIllName(id);
  };
  inp.click();
}

// 화 번호 기준 ±1화 범위 로드 + 미리보기 렌더
const _illRangeCache={};  // id → {chNum, chapters:[{ci,heading,body}]}

async function loadIllRange(id){
  const chNum=parseInt(document.getElementById('mc'+id).value);
  const pv=document.getElementById('mpv'+id);
  if(!chNum||!S.txtFiles.length){
    pv.innerHTML='<div class="u-fs-xs u-text2 u-p-4-2">화 번호를 입력하면 해당 화 ±1화 범위를 보여줘요.</div>';
    pv.classList.remove('show');
    return;
  }

  const chapters=await getCachedChapters();
  if(!chapters.length){pv.classList.remove('show');return;}

  // 중심 챕터 인덱스 — ★ Phase 10: 감지 단계 화 번호(meta.num) 우선, 없으면 제목에서 추출 (EPUB 삽입 기준과 동일)
  const centerCi=chapters.findIndex(c=>((c[2]&&c[2].num!=null)?c[2].num:extractChNum(c[0]))===chNum);

  if(centerCi<0){
    pv.innerHTML='<div class="mill-ch-match"><div class="u-accent mill-ch-title">'+chNum+'화를 찾지 못했어요</div>'+  // safe-html: chNum은 parseInt 결과
      '<div class="mill-ch-body">화 번호를 확인하거나 목차 확인을 먼저 실행해주세요.</div></div>';
    pv.classList.add('show');
    return;
  }

  // ±1화 범위 구성
  const range=[];
  if(centerCi>0)                   range.push({ci:centerCi-1, role:'prev'});
                                    range.push({ci:centerCi,   role:'center'});
  if(centerCi<chapters.length-1)   range.push({ci:centerCi+1, role:'next'});

  // 범위 캐시 저장 (키워드 검색에 사용)
  _illRangeCache[id]={chNum, range:range.map(({ci,role})=>({ci,role,heading:chapters[ci][0],body:chapters[ci][1]||'',
    num:(chapters[ci][2]&&chapters[ci][2].num!=null)?chapters[ci][2].num:null}))};

  renderIllRangePanel(id, '', null);
}

// 3화 범위 패널 렌더 (kw: 현재 키워드, selectedCi: 선택된 챕터 인덱스)
function renderIllRangePanel(id, kw, selectedCi){
  const pv=document.getElementById('mpv'+id);
  const cache=_illRangeCache[id];
  if(!cache){pv.classList.remove('show');return;}

  const kwEsc=kw?kw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'):'';

  // 3화 카드
  let cardsHtml='<div class="mill-range">';
  cache.range.forEach(({ci,role,heading,body})=>{
    const isSel=ci===selectedCi;
    const isCenter=role==='center';
    const roleLabel=role==='prev'?'이전화':role==='next'?'다음화':extractChNum(heading)+'화';
    const cardClass='mill-range-card'+(isCenter?' center':'')+(isSel?' selected':'');

    // 본문 앞부분 (키워드 있으면 하이라이트)
    let bodyPreview=(body||'').split('\n').filter(l=>l.trim()).slice(0,3).join(' ');
    if(bodyPreview.length>60) bodyPreview=bodyPreview.slice(0,60)+'…';
    let titleHtml=escHtml(heading);
    let bodyHtml=escHtml(bodyPreview);

    if(kw&&kwEsc){
      const rx=new RegExp(kwEsc,'g');
      titleHtml=titleHtml.replace(rx,'<span class="rc-kw-hit">'+escHtml(kw)+'</span>');
      // 본문에 키워드 있으면 주변 컨텍스트로 교체
      if(body.includes(kw)){
        const idx=body.indexOf(kw);
        const s=Math.max(0,idx-25);
        const e=Math.min(body.length,idx+kw.length+35);
        bodyHtml='···'+escHtml(body.slice(s,e)).replace(rx,'<span class="rc-kw-hit">'+escHtml(kw)+'</span>')+'···';
      }
    }

    cardsHtml+=
      '<div class="'+cardClass+'" data-action="selectIllRangeCard" data-id="'+id+'" data-ci="'+ci+'" title="클릭해서 이 화로 삽입 위치 설정">'+
        '<div class="rc-role">'+roleLabel+(isSel?' ✓':'')+'</div>'+
        '<div class="rc-title">'+titleHtml+'</div>'+
        '<div class="rc-body">'+bodyHtml+'</div>'+
      '</div>';
  });
  cardsHtml+='</div>';

  // 키워드 검색바
  const kwBar=
    '<div class="mill-kw-bar">'+
      '<span class="u-fs-xs u-text2 u-nowrap">범위 내 검색:</span>'+
      '<input id="mkw'+id+'" placeholder="키워드로 정확한 위치 찾기" value="'+escHtml(kw)+'" '+
             'data-input-action="illKwSearch" data-id="'+id+'">'+
    '</div>'+
    '<div class="mill-kw-status" id="mks'+id+'">'+
      (kw
        ? (cache.range.some(({body,heading})=>(body||heading).includes(kw))
            ? '범위 내 발견 — 해당 화를 클릭해서 선택하세요'
            : '이 범위(±1화)에 키워드가 없어요. 화 번호를 확인해주세요.')
        : '키워드를 입력하면 3화 범위 안에서만 검색해요')+
    '</div>';

  pv.innerHTML=cardsHtml+kwBar;
  pv.classList.add('show');
}

// 카드 클릭 → 삽입 위치 설정
function selectIllRangeCard(id, ci){
  const cache=_illRangeCache[id];
  if(!cache) return;
  const ch=cache.range.find(r=>r.ci===ci);
  if(!ch) return;

  // 화 번호 입력란에 선택된 화 번호 반영
  const chNum=ch.num!=null?ch.num:extractChNum(ch.heading);
  const mcEl=document.getElementById('mc'+id);
  if(chNum&&mcEl) mcEl.value=chNum;

  // 미리보기 재렌더 (선택 표시)
  const kw=document.getElementById('mkw'+id)?.value||'';
  renderIllRangePanel(id, kw, ci);
}

// 키워드 검색 (디바운스 · 범위 내에서만)
let _kwTimer={};
function debounceIllKwSearch(id){ clearTimeout(_kwTimer['r'+id]); _kwTimer['r'+id]=setTimeout(()=>illKwSearch(id),250); }

function illKwSearch(id){
  const kw=document.getElementById('mkw'+id)?.value.trim()||'';
  const cache=_illRangeCache[id];
  if(!cache) return;

  // 키워드 히트가 있는 카드를 자동 선택
  let autoSel=null;
  if(kw){
    const hit=cache.range.find(({body,heading})=>(body||'').includes(kw)||heading.includes(kw));
    if(hit) autoSel=hit.ci;
  }
  renderIllRangePanel(id, kw, autoSel);
}


// ════════════════════════════════════════════════════════
// ★ 간격 분할 전역 상태 — window 단일 소유권
// parser.js / convert.js 양쪽에서 동일한 객체를 참조
// ════════════════════════════════════════════════════════
// ★ Phase 10: window._autoSplitActive 정의는 parser.js 한 곳 (값은 StateManager 'convert' 스토어 보관)
//   (이전: parser.js 접근자·convert.js·main.js 세 곳에 서로 다른 저장소로 중복 정의)


// tocItems(간격분할 결과)를 [heading, body] 쌍으로 조립
// ══════════════════════════════════════════
// 📊 Module: Progress (진행률 바 UI)
// ══════════════════════════════════════════

// ★ U-01: 진행 타임라인 — 스파크라인용 단계별 소요시간 기록
const _progressTimeline = [];

// 전역 setProgress 함수 — startConvert / splitChaptersAsync / getParserWorker 공통 사용
// ════════════════════════════════════════════════════════
// ★ PERF-01: 진행률 관련 DOM 엘리먼트 모듈 스코프 캐싱
// setProgress()가 변환 중 수백 회 호출되므로 매 호출마다
// document.getElementById를 반복하지 않도록 1회 캐싱
// DOMContentLoaded 이후 initUiState()에서 _initProgEls()로 초기화
// ════════════════════════════════════════════════════════
let _progBarEl   = null;
let _progMsgEl   = null;
let _progWrapEl  = null;
let _progResultEl = null;
let _progErrEl   = null;

function _initProgEls(){
  _progBarEl    = document.getElementById('progBar');
  _progMsgEl    = document.getElementById('progMsg');
  _progWrapEl   = document.getElementById('progWrap');
  _progResultEl = document.getElementById('resultBox');
  _progErrEl    = document.getElementById('errBox');
}

// ── 스텝 인디케이터 pct 경계 상수 ──
const _PROG_STEPS = [15, 30, 45, 92];

function setProgress(pct, msg){
  // ★ PERF-01: 캐싱된 엘리먼트 사용 (getElementById 반복 제거)
  // 캐시가 아직 없으면 fallback으로 즉시 쿼리 (DOMContentLoaded 이전 안전망)
  const bar = _progBarEl || document.getElementById('progBar');
  const txt = _progMsgEl || document.getElementById('progMsg');
  if(bar){
    bar.style.width = pct + '%';
    // ★ U-15 FIX: aria-progressbar 속성 실시간 갱신 — 스크린리더 접근성
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuenow', String(pct));
    bar.setAttribute('aria-valuetext', msg ? `${pct}%, ${msg}` : `${pct}%`);
    // ★ 진행 중 striped 애니메이션, 완료 시 정지
    if(pct > 0 && pct < 100){
      bar.classList.add('animating');
    } else {
      bar.classList.remove('animating', 'compressing');
    }
    // ★ UX-ANIM: 92% 이상 = JSZip 압축 구간 → compressing pulse 추가
    // 이 구간에서 메인 스레드가 블로킹되어 바가 멈춰 보이는 문제 완화
    if(pct >= 92 && pct < 100){
      bar.classList.add('compressing');
    } else {
      bar.classList.remove('compressing');
    }
  }
  if(txt) txt.textContent = msg || '';
  // ★ U-01: 타임라인에 기록 (스파크라인 렌더링용)
  _progressTimeline.push({ pct, msg, t: Date.now() });
  // ★ 스텝 인디케이터 갱신 (epub-gen.js의 updateProgStep 호출)
  if(typeof updateProgStep === 'function'){
    let step = 0;
    for(let i = 0; i < _PROG_STEPS.length; i++){
      if(pct > _PROG_STEPS[i]) step = i + 1;
    }
    updateProgStep(step);
  }
}

// ✨ Module: Convert (변환 실행 플로우)
// ══════════════════════════════════════════
// ★ Phase 9: 변환 재진입 방지 — 버튼 연타·단축키 반복으로 변환이 동시에 2개 이상 돌던 문제
// ★ Phase 17: 변환 진행 상태는 S.converting(StateManager) 단일 소스 — 변환 버튼 상태는 ui-state.js 구독이 반영
let _batchRunning=false;

// ★ Phase 15: 스트리밍 저장 — 변환 시작 시 저장 위치를 먼저 고르면 EPUB을 메모리에 모으지 않고 파일로 바로 기록
//   (Chromium 계열 File System Access API · 사용자 클릭 직후에만 대화상자 허용 → 첫 await 전에 호출)
function _streamSaveAvailable(){ return typeof window.showSaveFilePicker==='function'; }
async function _pickStreamTarget(title){
  if(document.getElementById('optStreamSave')?.checked!==true||!_streamSaveAvailable()) return null;
  try{
    const handle=await window.showSaveFilePicker({
      suggestedName:String(title||'제목 없음').replace(/[\\/:*?"<>|]/g,'_')+'.epub',
      types:[{description:'EPUB 전자책', accept:{'application/epub+zip':['.epub']}}],
    });
    return {name:handle.name, writable:await handle.createWritable()};
  }catch(e){
    if(e?.name==='AbortError') return 'cancel';
    Toast.warn('저장 위치를 열 수 없어 일반 방식으로 변환해요.');
    return null;
  }
}

// ════════════════════════════════════════════════════════
// ★ Phase 44: 고친 EPUB 저장 — 원래 파일명 그대로, 같은 파일을 골라 덮어쓸 수 있게 (EPUB편집 탭 · 일괄 변환 EPUB 1개)
//   일반 다운로드는 같은 이름이 있으면 브라우저가 '작품 (1).epub'으로 바꿔 저장하므로 덮어쓸 수 없음
//   → 지원하는 브라우저(Chrome·Edge 데스크톱)는 저장 창, 아니면 같은 이름으로 다운로드
//   저장 창에서 기존 파일을 고르는 순간 그 파일이 비워질 수 있음 → 반드시 blob을 다 만든 뒤에만 호출
//   반환 {status:'saved'|'download'|'cancel', name}
// ════════════════════════════════════════════════════════
// ★ Phase 45: 저장 창으로 덮어쓰기 전에 원본을 브라우저에 보관 — 보관하지 못하면 계속할지 물음
async function _backupBeforeSave(name, readBytes){
  let ok=false;
  try{ ok=await keepOriginalBackup(name, await readBytes()); }catch(e){ console.warn('[backup]',e); }
  return ok||await Toast.confirm('원본을 보관하지 못했어요(저장 공간 부족 등). 덮어쓰면 되돌릴 수 없어요. 그래도 저장할까요?');
}
async function saveEpubBlob(blob, name){
  if(_streamSaveAvailable()){
    // 압축이 오래 걸려 클릭 효력이 끝났으면 저장 창을 열 수 없음 → 확인을 한 번 더 받음
    if(navigator.userActivation&&!navigator.userActivation.isActive){
      if(!await Toast.confirm('저장할 준비가 됐어요. 저장 위치를 고를까요?')) return {status:'cancel', name};
    }
    let handle=null;
    try{
      handle=await window.showSaveFilePicker({
        id:'novelepub-epub',   // 마지막으로 저장한 폴더를 브라우저가 기억
        suggestedName:name,
        types:[{description:'EPUB 전자책', accept:{'application/epub+zip':['.epub']}}],
      });
    }catch(e){
      if(e?.name==='AbortError') return {status:'cancel', name};
      console.warn('[saveEpubBlob]',e);   // 저장 창을 열 수 없음 → 아래 다운로드
    }
    if(handle){
      try{
        const w=await handle.createWritable();
        await w.write(blob);
        await w.close();
        return {status:'saved', name:handle.name||name};
      }catch(e){
        // 고른 파일에 쓰지 못함(다른 앱이 사용 중 등) — 내용을 잃지 않게 다운로드로 받음
        Toast.error('고른 파일에 저장하지 못해 다운로드로 받아요: '+escHtml(e?.message||'알 수 없는 오류'));
      }
    }
  }
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  return {status:'download', name};
}

async function startConvert(){
  if(!S.txtFiles.length){Toast.warn('TXT 파일을 선택해주세요.');return;}
  if(S.converting){Toast.info('변환이 이미 진행 중이에요.');return;}
  // ★ Phase 15: 스트리밍 저장 위치 선택 (취소하면 변환하지 않음)
  S.converting=true;
  const streamTarget=await _pickStreamTarget(document.getElementById('title')?.value.trim());
  S.converting=false;
  if(streamTarget==='cancel'){ Toast.info('저장 위치 선택을 취소했어요.',2000); return; }
  let streamDone=false;
  const convertStart=Date.now();
  // ★ U-01: 타임라인 초기화
  _progressTimeline.length = 0;
  const sparkEl = document.getElementById('progressSparkline');
  if(sparkEl){ sparkEl.innerHTML=''; setShown(sparkEl,false); }
  // ★ PERF-01: 캐싱 변수 우선 사용 (없으면 직접 쿼리 fallback)
  const _progWrap   = _progWrapEl   || document.getElementById('progWrap');
  const _resultBox  = _progResultEl || document.getElementById('resultBox');
  const _errBox     = _progErrEl    || document.getElementById('errBox');
  _progWrap?.classList.add('show');
  _resultBox?.classList.remove('show');
  _errBox?.classList.remove('show');

  // ── 단계별 진행 표시 ──
  setProgress(0,'① 파일 읽는 중...');

  // ★ Phase 10: 중단은 AbortController 하나로 — 파일 읽기·파싱·EPUB 빌드(Worker) 어느 단계에서든 즉시 멈춤
  //   (이전: 파싱 Worker만 종료 → 그 밖의 단계에서 누르면 변환이 끝까지 진행되고 결과까지 표시됨)
  const ac=new AbortController();
  const checkAbort=()=>{ if(ac.signal.aborted){ const err=new Error('사용자 중단'); err.name='AbortError'; throw err; } };
  const progWrapEl=document.getElementById('progWrap');
  let abortBtn=document.getElementById('convertAbortBtn');
  if(!abortBtn){
    abortBtn=document.createElement('button');
    abortBtn.id='convertAbortBtn';
    abortBtn.className='btn';
    abortBtn.classList.add('js-convert-abortBtn');
    abortBtn.textContent='변환 중단';
    progWrapEl?.appendChild(abortBtn);
  }
  setShown(abortBtn,true);
  abortBtn.onclick=()=>{
    ac.abort();
    // ★ 파싱 Worker 즉시 종료 (동기 루프 중이라 메시지로는 중단 불가) — EPUB Worker는 signal로 종료
    terminateParserWorker('사용자 중단');
    setShown(abortBtn,false);
    setProgress(0,'중단됨');
    document.getElementById('progWrap')?.classList.remove('show');
  };

  S.converting=true;   // ★ Phase 17: 버튼 disabled·aria-busy는 구독이 처리
  try{
    const sorted=[...S.txtFiles];
    const customPat=document.getElementById('pattern')?.value.trim();
    // ★ Phase 13: 설정 탭 '본문 정리' 옵션 (잡음 줄·줄바꿈 병합·문단 정합·기호 정리)
    const cleanOpts=getTextCleanupOpts();
    const tocMode=S.tocItems.length>0;
    // ★ Phase 10: 목차가 이미 있고 원문 줄이 메모리에 있으면 파일을 다시 읽지 않음
    //   (이전: 목차 기반 조립에서도 모든 파일을 매번 다시 읽고 디코딩)
    let srcLines=tocMode?_tocSourceLines():null;
    let raw=null, fileBreaks=[];
    if(!srcLines){
      const raws=[];
      for(let fi=0;fi<sorted.length;fi++){
        setProgress(Math.round(fi/sorted.length*12)+1,
          `① 파일 읽는 중... (${fi+1}/${sorted.length}) ${sorted[fi].name}`);
        await yieldToMain();
        checkAbort();
        raws.push(await fileToText(sorted[fi]));
      }
      // ★ 파일 경계(여러 TXT)·파일명 화수 범위를 목차 감지에 전달
      ({text:raw, fileBreaks}=joinTextsWithBreaks(raws, sorted.map(f=>f.name)));
    }
    setProgress(14,'① 파일 읽기 완료');
    await yieldToMain();
    checkAbort();

    setProgress(15,'② 챕터 패턴 분석 중...');
    await yieldToMain();

    let chapters;
    if(tocMode){
      // ★ tocItems가 있으면 항상 tocItems 기반 조립 (간격 분할 결과 포함 — 원문은 _tocSourceLines 단일 기준)
      // ★ L-16 FIX: 원문 줄이 해제된 경우(대용량 변환 후) 같은 결합 규칙으로 다시 만든 줄 배열 사용
      if(!srcLines){
        srcLines=raw.split('\n');
        if(window._autoSplitActive) window._autoSplitLines=srcLines.length<=200000?srcLines:null;
        window._fullRawLines=srcLines;
      }
      setProgress(20, window._autoSplitActive?'② 간격 분할 모드 — 목차 기반 챕터 조립 중...':'② 목차 기반 챕터 조립 중...');
      await yieldToMain();
      chapters=buildChaptersFromTocItems(srcLines, S.tocItems);
      setProgress(28,`② 챕터 조립 완료 (활성 ${S.tocItems.filter(t=>t.enabled).length}개 → ${chapters.length}개)`);
    } else {
      // tocItems 없음 → 원본 텍스트 직접 파싱
      const detectOpts={
        fileBreaks,
        range:rangeForFiles(sorted.map(f=>f.name)),
        mergeParts:document.getElementById('optMergeParts')?.checked===true,
        strictContext:typeof getTocStrictContext==='function'?getTocStrictContext():true,
      };
      setProgress(18,'② 목차 패턴 감지 중...');
      await yieldToMain();
      chapters=_countLines(raw)>=100000
        ? await splitChaptersAsync(raw,customPat,(pct,msg)=>setProgress(pct,msg),detectOpts)
        : splitChapters(raw,customPat,detectOpts);
      setProgress(24,`② 챕터 분리 완료 (${chapters.length}개)`);
    }
    raw=null;
    checkAbort();
    // ★ Phase 10: '문단 정합' 옵션 — 조립된 본문에 적용 (이전: 실제 변환에는 전달되지 않아 무시됨)
    // ★ Phase 13: 문단 정합을 포함한 본문 정리 파이프라인으로 통합 (일괄 변환·미리보기와 같은 함수)
    let cleanStats=null;
    {
      setProgress(28,'② 본문 정리 중...');
      await yieldToMain();
      const res=applyTextCleanup(chapters, cleanOpts);
      chapters=res.chapters; cleanStats=res.stats;
    }
    await yieldToMain();
    setProgress(30,'③ 삽화 파싱 중...');
    await yieldToMain();
    checkAbort();
    // 삽화 파싱 — 파일명 숫자 = 챕터 순번(1-based, '서문' 제외 — Worker에서 매핑)
    // 01.jpg → 첫 번째 챕터 / 100.jpg → 100번째 챕터
    // 01_01.jpg → 첫 번째 챕터의 첫 번째 삽화 / 01_02.jpg → 두 번째 삽화
    const autoIlls=[];
    for(const f of S.illFiles){
      const stem=f.name.replace(/\.[^.]+$/,'');
      const m=stem.match(/^(\d+)(?:_(\d+))?/);
      if(m){
        const chIdx=parseInt(m[1],10)-1;   // 1-based → 0-based 순번
        const order=parseInt(m[2]||'1',10); // 서브넘버 (01_01 → 1, 01_02 → 2)
        autoIlls.push({file:f, idx:chIdx, order, pos:'before'});
      }
    }
    autoIlls.sort((a,b)=>a.idx-b.idx||a.order-b.order);
    const manualIlls=[];
    document.querySelectorAll('[id^="mr"]').forEach(row=>{
      const id=row.id.replace('mr','');
      const name=document.getElementById('mp'+id)?.value.trim();if(!name)return;
      const file=S.illFiles.find(f=>f.name===name);if(!file)return;
      const pos=document.getElementById('mpos'+id)?.value||'before';
      // 새 UI: 화 번호 기준 (키워드는 범위 내 검색용, 최종 삽입은 화 번호 기준)
      const ch=parseInt(document.getElementById('mc'+id)?.value,10);
      if(ch) manualIlls.push({file,ch,order:999,pos});
      // 키워드도 병행 저장 (buildEpub에서 kw 매칭도 지원)
      const kw=document.getElementById('mkw'+id)?.value.trim();
      if(!ch&&kw) manualIlls.push({file,kw,pos});
    });
    const illMap=[...autoIlls,...manualIlls];
    const title=document.getElementById('title')?.value.trim()||'제목 없음';
    const author=document.getElementById('author')?.value.trim()||'작자 미상';
    const useItalic=document.getElementById('optItalic')?.checked;

    // ★ 표지 폴백: 표지 이미지 없을 때 Canvas로 텍스트 커버 자동 생성
    let effectiveCover=S.coverFile;
    if(!effectiveCover){
      setProgress(35,'③ 텍스트 표지 생성 중...');
      await yieldToMain();
      effectiveCover=await generateTextCover(title, author);
    }
    checkAbort();

    setProgress(40,'④ EPUB 빌드 중...');
    await yieldToMain();
    // ★ U-17: warnings 배열 수집 — buildEpub이 {blob, warnings} 형태로 반환 시 처리
    let epubWarnings = [];
    const epubResult = await buildEpub(
      {
        title,author,chapters,coverFile:effectiveCover,illMap,useItalic,
        // ★ 시리즈 메타 (EPUB3 belongs-to-collection + calibre:series)
        series:(document.getElementById('series')?.value||'').trim(),
        seriesIndex:parseInt(document.getElementById('seriesIdx')?.value||'0',10)||0,
        // ★ Phase 55: 책 소개·장르 (dc:description · dc:subject)
        description:(document.getElementById('bookDesc')?.value||'').trim(),
        subjects:parseGenres(document.getElementById('bookGenre')?.value),
      },
      (pct,msg)=>setProgress(40+Math.round(pct*0.52), msg),
      {signal:ac.signal, writable:streamTarget?.writable||null}
    );
    checkAbort();
    // ★ Phase 15: 스트리밍 저장이면 Blob 없이 파일 크기만 돌아옴
    const streamed=!!(epubResult&&epubResult.streamed);
    if(streamed) streamDone=true;
    const sizeBytes=streamed?(epubResult.size||0):null;
    let blob;
    if(streamed){
      blob=null;
    } else if(epubResult && epubResult.blob){
      blob = epubResult.blob;
      epubWarnings = epubResult.warnings || [];
    } else {
      blob = epubResult; // 기존 Blob 직접 반환 방식 하위 호환
    }
    // ★ 변환 리포트: 챕터 구성에서 확인 가능한 경고 수집 (화수 도약·짧은 챕터·패턴 미감지·삽화 매핑 실패)
    epubWarnings = epubWarnings.concat(_collectConvertWarnings(chapters, illMap));
    // ★ Phase 13: 본문 정리 결과 요약 (사용자가 켠 옵션이 실제로 무엇을 바꿨는지)
    epubWarnings = epubWarnings.concat(_describeCleanStats(cleanStats, cleanOpts));
    // ★ Phase 22: 커스텀 폰트 서브셋 결과 (줄인 용량·원본 그대로 넣은 이유)
    if(typeof takeFontSubsetReport==='function') epubWarnings = epubWarnings.concat(describeFontSubsetReport(takeFontSubsetReport()));
    // ★ Phase 17: 이름을 먼저 정한 뒤 Blob 설정 → 구독(S.epubBlob)이 다운로드 바를 띄울 때 새 이름 사용
    S.epubName=streamed?(streamTarget.name||title.replace(/[\\/:*?"<>|]/g,'_')+'.epub'):title.replace(/[\\/:*?"<>|]/g,'_')+'.epub';
    S.epubBlob=blob;
    const outBytes=streamed?sizeBytes:blob.size;
    const elapsed=((Date.now()-convertStart)/1000).toFixed(1);
    setProgress(100,'변환 완료! ('+elapsed+'초)');
    const _abDone=document.getElementById('convertAbortBtn'); setShown(_abDone,false);

    // ★ 메모리 정리: 200,000줄 이하는 유지 (대용량 장편에서 간격 분할 재접근 가능하도록)
    // window 프로퍼티를 통해 parser.js의 실제 변수를 갱신 (원문 문자열은 텍스트 캐시에 남아 재조립 시 디코딩 없이 복원)
    if(window._fullRawLines&&window._fullRawLines.length>200000){
      window._fullRawLines=null;
    }
    if(window._autoSplitLines&&window._autoSplitLines.length>200000){
      window._autoSplitLines=null;
    }
    const realChapters=chapters.filter(c=>!(c[2]&&c[2].pre)&&c[0]!=='서문');
    document.getElementById('resultMsg').textContent=streamed?(S.epubName+' — 고른 위치에 저장했어요'):S.epubName;
    showResultStats('resultStats',[
      {
        label: /^\(\d+\/\d+\)$/.test(realChapters[0]?.[0]||'') ? '페이지' : '챕터',
        value: realChapters.length+'개'
      },
      {label:'파일 크기',value:(outBytes/1024/1024).toFixed(1)+'MB'},
      {label:'소요 시간',value:elapsed+'초'},
      ...(cleanOpts.spellFix?[{label:'맞춤법 고침',value:(cleanStats?.spell||0)+'곳'}]:[]),   // ★ Phase 56
    ]);
    // 미리보기/분리용 챕터 저장
    _previewChapters=chapters;
    // ── 히스토리 저장 (IndexedDB 비동기) ──
    // ★ Phase 10: 기록 저장은 변환 결과 표시를 막지 않음 (이전: await — 저장 공간 부족 시 변환 실패로 표시되거나
    //   트랜잭션 abort 미처리로 Promise가 끝나지 않아 변환 버튼이 계속 비활성 상태로 남음)
    saveHistory({
      title,author,
      chapterCount:realChapters.length,
      sizeMB:(outBytes/1024/1024).toFixed(1),
      elapsed,
      date:new Date().toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}),
      name:S.epubName,
      blob   // ★ Phase 15: 스트리밍 저장이면 null — 기록만 남고 파일은 사용자가 고른 위치에 있음
    }).catch(err=>console.warn('[history] 저장 실패:', err));
    setShown(document.getElementById('splitSec'),true);
    const _resBox = _progResultEl || document.getElementById('resultBox');
    if(_resBox){
      _resBox.classList.add('show');
      // ★ UX-ANIM: 결과박스 완료 시 부드러운 스크롤 이동
      _resBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if(!streamed){
      _showShareBtnIfSupported(); // ★ C-04: 공유 버튼 조건부 표시
      // ★ Phase 17: 다운로드 바는 S.epubBlob 구독(ui-state.js)이 표시
    } else {
      Toast.success(S.epubName+' 파일로 저장했어요');
    }
    // ★ 07: 결과 카드 count-up 애니메이션
    _animateResultStats();
    // ★ U-01: 진행 스파크라인 렌더링
    _renderProgressSparkline();
    // ★ U-17: 변환 경고 리포트 렌더링
    _renderConvertReport(epubWarnings);
    // ★ Phase 34: 구조 검사 — 결과 표시를 막지 않도록 기다리지 않음 (스트리밍 저장은 메모리에 파일이 없어 생략)
    _runEpubCheck(streamed?null:blob);
    // ★ ADD-10: 변환 완료 브라우저 알림 (탭 백그라운드 시)
    _sendConvertNotif(title || S.epubName, realChapters.length);
  }catch(e){
    // ★ Phase 10: 사용자 중단은 오류로 표시하지 않음
    if(ac.signal.aborted||e?.name==='AbortError'){
      Toast.info('변환을 중단했어요.',2000);
      return;
    }
    // ★ U-20: 복구 가능 오류와 치명적 오류 분류 — EPUB 생성 실패는 치명적 오류(오류 박스)로 표시
    //   (이전: buildEpub이 모든 오류를 RecoverableError로 감싸 '계속 진행합니다' 경고만 뜨고 결과도 오류 안내도 없었음)
    if(e instanceof RecoverableError){
      Toast.warn(e.message + (e.context ? ` (${e.context})` : ''));
    } else {
      // ★ UX-ANIM: 에러 박스 scrollIntoView + err-shake 애니메이션 트리거
      const errEl = _progErrEl || document.getElementById('errBox');
      if(errEl){
        errEl.textContent = friendlyError(e);
        errEl.classList.remove('show', 'err-shake');
        void errEl.offsetWidth; // reflow 강제 → 애니메이션 재시작
        errEl.classList.add('show', 'err-shake');
        errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      console.error('[startConvert]', e);
    }
  }finally{
    // ★ Phase 15: 스트리밍 저장 도중 실패·중단 → 쓰다 만 파일 폐기 (EPUB 빌드 전 단계에서 끝난 경우 포함)
    if(streamTarget&&streamTarget!=='cancel'&&!streamDone) streamTarget.writable?.abort?.().catch?.(()=>{});
    // ★ Side-Effect 가드: 예외·정상 종료 모두 UI 스피너·중단 버튼 반드시 해제
    // ★ PERF-01: 캐싱 변수 우선 사용
    (_progWrapEl || document.getElementById('progWrap'))?.classList.remove('show');
    const _ab = document.getElementById('convertAbortBtn');
    setShown(_ab,false);
    S.converting=false;
  }
}

// ★ U-17: 변환 경고 수집 — 결과 카드의 #convertReport에 표시
function _collectConvertWarnings(chapters, illMap){
  const out=[];
  const list=Array.isArray(chapters)?chapters:[];
  const real=list.filter(c=>!(c[2]&&c[2].pre)&&c[0]!=='서문');
  if(!real.length) return out;
  // 패턴 미감지 → 페이지/본문 단위 분할
  if(real.every(([h])=>h==='본문'||/^\(\d+\/\d+\)$/.test(h))){
    out.push('챕터 패턴을 찾지 못해 '+(real.length>1?real.length+'개 페이지로 나눠':'본문 하나로')+' 저장했어요. 목차가 필요하면 패턴을 직접 입력하거나 간격 분할을 사용하세요.');
  }
  // 화수 도약 (누락 의심)
  if(typeof _checkIndexJump==='function'&&real.length>2){
    const {jumps}=_checkIndexJump(real);
    jumps.slice(0,5).forEach(j=>out.push(`화수 도약 ${j.from}화 → ${j.to}화 (+${j.gap}) — 중간 화가 빠졌을 수 있어요.`));
    if(jumps.length>5) out.push(`화수 도약 외 ${jumps.length-5}건`);
  }
  // 본문이 매우 짧은 챕터 (마지막 챕터 제외)
  const th=typeof getSuspThreshold==='function'?getSuspThreshold():50;
  const short=real.slice(0,-1).filter(([,b])=>String(b||'').replace(/\s/g,'').length<th);
  if(short.length) out.push(`본문이 ${th}자 미만인 챕터 ${short.length}개: ${short.slice(0,3).map(([h])=>h).join(', ')}${short.length>3?' …':''}`);
  // 삽화 매핑 실패 (해당 화가 없음) — 순번은 '서문' 제외 기준 (EPUB Worker 매핑과 동일)
  const nums=new Set(list.map(c=>(c[2]&&c[2].num!=null)?c[2].num:extractChNum(String(c[0]||''))).filter(n=>n!=null));
  (illMap||[]).forEach(il=>{
    if(typeof il.idx==='number'&&(il.idx<0||il.idx>=real.length)) out.push(`삽화 ${il.file?.name||''}: ${il.idx+1}번째 챕터가 없어 삽입되지 않았어요.`);
    else if(typeof il.ch==='number'&&!nums.has(il.ch)) out.push(`삽화 ${il.file?.name||''}: ${il.ch}화를 찾지 못해 삽입되지 않았어요.`);
  });
  return out;
}

// ★ Phase 13: 본문 정리 통계 → 리포트 문구 (변경이 없으면 빈 배열)
function _describeCleanStats(st, opts){
  const out=[];
  if(!st||!opts) return out;
  if(opts.noise&&st.noise) out.push(`본문 정리: 잡음 줄 ${st.noise}줄을 제외했어요 (작가의 말·공지·URL 등).`);
  if(opts.hardWrap){
    if(st.wrapInfo&&st.wrap) out.push(`본문 정리: ${st.wrapInfo.width}자 고정 줄바꿈을 감지해 ${st.wrap}줄을 문단으로 이었어요.`);
    else if(!st.wrapInfo) out.push('본문 정리: 고정 폭 줄바꿈이 감지되지 않아 줄바꿈 병합은 적용하지 않았어요.');
  }
  if(opts.symbols&&st.symbols) out.push(`본문 정리: 기호를 정리한 줄 ${st.symbols}줄.`);
  // ★ Phase 56: 맞춤법 — 고친 수와 많이 고친 표기 5개
  if(opts.spellFix){
    const top=Object.entries(st.spellWords||{}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([w,n])=>w+' '+n).join(' · ');
    out.push(st.spell?`본문 정리: 맞춤법 ${st.spell.toLocaleString('ko-KR')}곳을 고쳤어요 (${top}).`:'본문 정리: 맞춤법을 고칠 곳이 없었어요.');
  }
  return out;
}

// ★ U-17: 변환 오류 리포트 — 챕터별 경고 항목 요약 렌더링
function _renderConvertReport(warnings){
  const el = document.getElementById('convertReport');
  if(!el) return;
  if(!warnings || !warnings.length){ setShown(el,false); el.replaceChildren(); return; }   // ★ Phase 22: 숨길 때 이전 내용도 비움
  // ★ Phase 32: 숨김 기본값은 마크업 hidden 속성 — 보일 때 display는 style.css #convertReport가 담당
  setShown(el,true);
  // ★ Phase 13: '본문 정리:' 항목은 경고가 아니라 정보 — 건수·아이콘·색을 분리
  const isInfo=w=>/^(?:본문 정리|폰트):/.test(String(w));   // ★ Phase 22: '폰트:' 서브셋 결과도 정보
  const warnCount=warnings.filter(w=>!isInfo(w)).length;
  const head=warnCount?`변환 경고 ${warnCount}건`:'변환 정보';
  el.innerHTML =  // safe-html: head는 고정 문구+건수, 항목은 escHtml
    `<div class="u-fs-xs u-fw-700 u-mb-6 ${warnCount?'u-accent':'u-blue'}">${head}</div>` +
    `<div class="report-list">` +
    warnings.map(w=>isInfo(w)
      ? `<div class="report-item-info">${icon('info')} ${escHtml(String(w))}</div>`
      : `<div class="report-item-warn">${icon('alert')} ${escHtml(String(w))}</div>`).join('') +
    `</div>`;
}

// ★ Phase 34: EPUB 구조 검사 결과 — 통과 수·문서 수·걸린 시간, 문제는 항목별 최대 8개
let _epubCheckSeq=0;
async function _runEpubCheck(blob){
  const el=document.getElementById('epubCheckReport');
  if(!el) return;
  const seq=++_epubCheckSeq;
  if(!blob||typeof validateEpubBlob!=='function'){ setShown(el,false); el.replaceChildren(); return; }
  // 결과(닫힌 summary 한 줄)와 같은 높이의 자리 표시 — 검사가 끝날 때 아래가 밀리지 않게
  el.innerHTML=`<div class="epub-check-box"><div class="epub-check-wait">${icon('info')} 구조 검사 중…</div></div>`;  // safe-html: 고정 문구
  setShown(el,true);
  let r=null;
  try{ r=await validateEpubBlob(blob); }catch(e){ r=null; console.warn('[epubCheck]',e); }
  if(seq!==_epubCheckSeq) return;   // 그사이 새 변환이 시작됨
  _renderEpubCheck(r);
}
function _renderEpubCheck(r){
  const el=document.getElementById('epubCheckReport');
  if(!el) return;
  if(!r){ el.textContent='구조 검사를 하지 못했어요 (파일을 다시 열 수 없음)'; setShown(el,true); return; }
  const bad=r.total-r.passed;
  const sec=(r.ms/1000).toFixed(1);
  el.innerHTML=  // safe-html: 고정 문구·숫자·escHtml 처리한 항목 이름과 문제 문구
    `<details class="epub-check-box${bad?' has-issues':''}"${bad?' open':''}>`+
    `<summary>${icon(bad?'alert':'check-circle')} 구조 검사 ${r.passed}/${r.total} 통과`+
    `<span class="txt-meta-sm">문서 ${r.xhtml}개 · 파일 ${r.files}개 · ${sec}초</span></summary>`+
    `<ul class="epub-check-list">`+
    r.checks.map(c=>`<li class="${c.ok?'is-ok':'is-bad'}">${icon(c.ok?'check':'x-circle')}<span>${escHtml(c.label)}`+
      (c.ok?'':`<small>${c.issues.map(escHtml).join('<br>')}${c.count>c.issues.length?'<br>… 외 '+(c.count-c.issues.length)+'건':''}</small>`)+
      `</span></li>`).join('')+
    `</ul><div class="txt-meta-sm">패키지 구조·manifest·spine·목차·XML 형식·내부 참조만 확인해요 — EPUBCheck 전체 검사를 대신하지는 않아요</div></details>`;
  setShown(el,true);
}

// ★ U-01: 변환 진행 스파크라인 — 단계별 소요시간 시각화
function _renderProgressSparkline(){
  const container = document.getElementById('progressSparkline');
  if(!container || _progressTimeline.length < 2) return;
  const steps = _progressTimeline.filter((s,i,a)=> i===0 || s.pct !== a[i-1].pct);
  const totalMs = steps[steps.length-1].t - steps[0].t;
  if(totalMs <= 0) return;

  const W=260, H=36, PAD=2;
  const barW = Math.max(2, Math.floor((W - PAD*(steps.length-1)) / steps.length));
  let svgBars='';
  for(let i=1; i<steps.length; i++){
    const dur = steps[i].t - steps[i-1].t;
    const ratio = dur / totalMs;
    const bh = Math.max(2, Math.round(ratio * (H-4)));
    const x = (i-1) * (barW + PAD);
    const pct = steps[i].pct;
    const col = pct >= 90 ? 'var(--green)' : pct >= 50 ? 'var(--accent)' : 'var(--blue)';
    const label = steps[i].msg ? steps[i].msg.replace(/[①②③④⑤]/,'').trim().slice(0,12) : '';
    svgBars += `<rect x="${x}" y="${H-bh}" width="${barW}" height="${bh}" fill="${col}" rx="1" opacity="0.85"><title>${label} (${(dur/1000).toFixed(1)}s)</title></rect>`;
  }
  container.innerHTML =  // safe-html: 막대 SVG는 숫자 좌표로만 생성
    `<svg width="${W}" height="${H}" class="u-block u-m-6-auto-0" aria-label="단계별 소요시간 스파크라인">
      <title>변환 단계별 소요시간</title>${svgBars}
    </svg>
    <div class="u-fs-xs u-text2 u-mt-2">단계별 소요시간 (총 ${(totalMs/1000).toFixed(1)}초)</div>`;
  setShown(container,true); // ★ Phase 32: 숨김 기본값은 마크업 hidden, 보일 때 display는 .progress-sparkline
}

// ★ 07: 결과 카드 count-up + shimmer 애니메이션
function _animateResultStats(){
  const resultBox = document.getElementById('resultBox');
  if(!resultBox) return;

  // shimmer 효과 (0.6초)
  resultBox.classList.add('result-shimmer');
  setTimeout(()=>resultBox.classList.remove('result-shimmer'), 700);

  // count-up: result-stat-val 요소들의 숫자를 0에서 올라가게
  resultBox.querySelectorAll('.result-stat-val').forEach(el=>{
    const raw = el.textContent.trim();
    // 숫자 추출 (1,110화 → 1110, 4.2MB → 4.2)
    const numMatch = raw.replace(/,/g,'').match(/[\d.]+/);
    if(!numMatch) return;
    const target = parseFloat(numMatch[0]);
    const suffix = raw.replace(numMatch[0],'').replace(/,/g,'');
    const isFloat = raw.includes('.');
    const dur = 600;
    const start = performance.now();
    const tick = (now)=>{
      const t = Math.min((now-start)/dur, 1);
      // ease-out cubic
      const ease = 1 - Math.pow(1-t, 3);
      const cur = target * ease;
      const disp = isFloat ? cur.toFixed(1) : Math.round(cur).toLocaleString();
      el.textContent = disp + suffix;
      if(t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // ★ UX-ANIM: 다운로드 버튼 dl-pop 스케일 팝업 애니메이션
  // 기존 pulse-once 대신 눈에 띄는 scale pop으로 교체하여 주목도 강화
  const dlBtn = resultBox.querySelector('[data-action="downloadEpub"]');
  if(dlBtn){
    dlBtn.classList.remove('dl-pop', 'pulse-once');
    void dlBtn.offsetWidth; // reflow 강제 → 애니메이션 재시작 보장
    dlBtn.classList.add('dl-pop');
    dlBtn.addEventListener('animationend', ()=>dlBtn.classList.remove('dl-pop'), { once: true });
  }
}

function friendlyError(e){
  const msg=(e.message||String(e)).toLowerCase();
  // ① 인코딩 오류
  if(msg.includes('encoding')||msg.includes('codec')||msg.includes('utf')||msg.includes('decode'))
    return '인코딩 오류: 파일이 UTF-8이 아닐 수 있어요. EUC-KR 등 다른 인코딩 파일은 먼저 UTF-8로 변환해주세요.';
  // ② 메모리 초과
  if(msg.includes('memory')||msg.includes('quota')||msg.includes('arraybuffer')||msg.includes('maximum'))
    return '메모리 부족: 파일이 너무 커요. 파일을 500화 단위로 분할하거나 불필요한 탭을 닫고 다시 시도해주세요.';
  // ③ JSZip 압축 오류
  if(msg.includes('jszip')||msg.includes('zip')||msg.includes('deflate')||msg.includes('compress'))
    return '압축 오류: EPUB 파일 생성 중 오류가 발생했어요. 파일 크기를 줄이거나 설정에서 압축 레벨을 낮춰보세요.';
  // ④ 용량 한도 초과 (localStorage/IndexedDB)
  if(msg.includes('quotaexceeded')||msg.includes('storage'))
    return '저장 공간 부족: 브라우저 저장 공간이 가득 찼어요. 히스토리를 삭제하거나 캐시를 초기화해주세요.';
  // ⑤ EPUB 구조 오류
  if(msg.includes('container')||msg.includes('opf')||msg.includes('epub'))
    return 'EPUB 구조 오류: 유효하지 않은 EPUB 파일이에요. 다른 EPUB 파일로 시도해주세요.';
  // ⑥ 챕터 없음
  if(msg.includes('챕터가 없')||msg.includes('chapter'))
    return '챕터 없음: 삽입할 챕터가 선택되지 않았어요. 목차에서 하나 이상 선택해주세요.';
  // ⑦ 파일 읽기 오류
  if(msg.includes('filereader')||msg.includes('cannot read')||msg.includes('file'))
    return '파일 오류: 파일을 읽을 수 없어요. 파일이 열려있거나 손상된 파일이 아닌지 확인해주세요.';
  // ⑧ Worker 오류
  if(msg.includes('worker'))
    return 'Worker 오류: 백그라운드 처리 중 오류가 발생했어요. 페이지를 새로고침 후 다시 시도해주세요.';
  // ⑨ 네트워크 오류 (폰트/이미지 로드)
  if(msg.includes('network')||msg.includes('fetch')||msg.includes('cors'))
    return '네트워크 오류: 이미지나 폰트를 불러올 수 없어요. 인터넷 연결을 확인해주세요.';
  return '오류: '+(e.message||String(e));
}

// ══════════════════════════════════════════
// 👁  Module: Preview (변환 결과 미리보기 모달)
// ══════════════════════════════════════════
let _previewChapters=[], _previewIdx=0, _previewFont='', _previewLine='';

function showPreview(){
  if(!_previewChapters.length&&!S.epubBlob){
    Toast.info('변환 후 사용할 수 있어요.');return;
  }
  _previewIdx=0;
  _previewFont=document.getElementById('cssFont')?.value||'"Noto Serif KR",serif';
  _previewLine=document.getElementById('cssLine')?.value||'1.9';

  // ★ EPUB Blob이 있으면 JSZip으로 파싱해 실제 본문 렌더링
  if(S.epubBlob){
    _renderEpubPreview(S.epubBlob);
  } else {
    _pvTextMode();
    renderPreview();
  }
  document.getElementById('previewModal')?.classList.add('show');
  document.body.style.overflow='hidden';
  document.body.style.touchAction='none';
}

// ══════════════════════════════════════════
// ★ Phase 34: 실제 EPUB 미리보기 — 만든 EPUB의 XHTML·CSS·이미지·글꼴을 iframe에 그대로
//   이전: 본문 HTML만 꺼내 class·이미지를 지우고 앱 글꼴로 그림 (EPUB CSS가 반영되지 않아 결과와 달랐음)
//   · iframe sandbox="allow-same-origin" (allow-scripts 없음) — EPUB 안 스크립트는 실행되지 않고 부모만 문서를 다룸
//   · CSS는 생성 스타일시트(adoptedStyleSheets)로 — CSP style-src 대상이 아님 · style 속성은 CSSOM(el.style)으로 옮김
//   · 이미지는 blob: URL(img-src 허용), 글꼴은 data: URL(font-src 허용)
// ══════════════════════════════════════════
let _pv=null;   // {blob, zip, opfPath, docs:[{path,label}], urls:[], css:Map(path→text), idx}
function _pvRelease(){
  if(!_pv) return;
  (_pv.urls||[]).forEach(u=>{ try{ URL.revokeObjectURL(u); }catch(e){} });
  _pv=null;
}
async function _pvOpen(blob){
  if(_pv&&_pv.blob===blob) return _pv;
  _pvRelease();
  const zip=await JSZip.loadAsync(blob);
  const container=await zip.file('META-INF/container.xml')?.async('text');
  const opfPath=container?.match(/full-path="([^"]+)"/)?.[1];
  const opf=opfPath?await zip.file(opfPath)?.async('text'):null;
  if(!opf) throw new Error('OPF 없음');
  const man=new Map();
  for(const m of opf.matchAll(/<item\b[^>]*>/g)){
    const id=m[0].match(/\bid="([^"]+)"/)?.[1], href=m[0].match(/\bhref="([^"]+)"/)?.[1];
    if(id&&href) man.set(id,{path:_epubResolve(opfPath,href), props:m[0].match(/\bproperties="([^"]+)"/)?.[1]||''});
  }
  // 목차 이름: nav 문서의 링크 글자 (없으면 파일 이름)
  const labels=new Map();
  const nav=[...man.values()].find(it=>/\bnav\b/.test(it.props));
  if(nav){
    const navText=await zip.file(nav.path)?.async('text')||'';
    const toc=navText.match(/<nav\b[^>]*epub:type="toc"[\s\S]*?<\/nav>/)?.[0]||'';
    for(const m of toc.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)){
      const p=_epubResolve(nav.path,m[1]);
      if(!labels.has(p)) labels.set(p, m[2].replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&amp;/g,'&').trim());
    }
  }
  const docs=[...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map(m=>man.get(m[1])).filter(Boolean)
    .map(it=>({path:it.path, label:labels.get(it.path)||(/cover\.xhtml$/.test(it.path)?'표지':it.path.replace(/^.*\//,''))}));
  _pv={blob, zip, opfPath, docs, urls:[], css:new Map(), bin:new Map(), idx:0};
  return _pv;
}
// zip 안 파일 → blob: URL (이미지) / data: URL (글꼴) — 한 번만 만들고 재사용
async function _pvAssetUrl(path, asData){
  const key=(asData?'d:':'b:')+path;
  if(_pv.bin.has(key)) return _pv.bin.get(key);
  const f=_pv.zip.file(path); if(!f){ _pv.bin.set(key,''); return ''; }
  const ext=(path.match(/\.([^.]+)$/)?.[1]||'').toLowerCase();
  const mt={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',ttf:'font/ttf',otf:'font/otf',woff:'font/woff',woff2:'font/woff2'}[ext]||'application/octet-stream';
  let url;
  if(asData) url='data:'+mt+';base64,'+await f.async('base64');
  else{ url=URL.createObjectURL(new Blob([await f.async('uint8array')],{type:mt})); _pv.urls.push(url); }
  _pv.bin.set(key,url);
  return url;
}
async function _pvCss(path){
  if(_pv.css.has(path)) return _pv.css.get(path);
  let css=await _pv.zip.file(path)?.async('text')||'';
  // url(...) → 이미지 blob: · 글꼴 data:
  const refs=[...new Set([...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(m=>m[1].trim()).filter(r=>!/^(?:data|https?|blob):/i.test(r)))];
  for(const r of refs){
    const p=_epubResolve(path,r);
    const u=await _pvAssetUrl(p, /\.(?:ttf|otf|woff2?)$/i.test(p));
    if(u) css=css.split(r).join(u);
  }
  _pv.css.set(path,css);
  return css;
}
async function previewShowDoc(i){
  if(!_pv||!_pv.docs.length) return;
  const frame=document.getElementById('previewFrame');
  const fdoc=frame?.contentDocument, fwin=frame?.contentWindow;
  if(!fdoc||!fwin) return;
  const idx=Math.max(0,Math.min(_pv.docs.length-1,i|0));
  _pv.idx=idx;
  const doc=_pv.docs[idx];
  const text=await _pv.zip.file(doc.path)?.async('text')||'';
  const x=new DOMParser().parseFromString(text,'application/xhtml+xml');
  const info=document.getElementById('previewPageInfo');
  if(x.getElementsByTagName('parsererror').length){
    if(info) info.textContent=doc.label+' — XHTML 형식 오류로 그릴 수 없어요';
    return;
  }
  // 스크립트·이벤트 속성 제거 (sandbox가 막지만 문서에서도 뺌), 스타일시트 링크 수집
  x.querySelectorAll('script').forEach(n=>n.remove());
  const sheets=[];
  x.querySelectorAll('link[rel~="stylesheet"]').forEach(l=>{ sheets.push(_epubResolve(doc.path,l.getAttribute('href')||'')); l.remove(); });
  const inlineStyles=[];
  x.querySelectorAll('*').forEach(el=>{
    for(const a of [...el.attributes]) if(/^on/i.test(a.name)) el.removeAttribute(a.name);
    if(el.hasAttribute('style')){ inlineStyles.push([el, el.getAttribute('style')]); el.removeAttribute('style'); el.setAttribute('data-pv-style', String(inlineStyles.length-1)); }
  });
  // 이미지 src → blob:
  for(const img of x.querySelectorAll('img[src], image')){
    const attr=img.hasAttribute('src')?'src':(img.hasAttribute('href')?'href':'xlink:href');
    const v=img.getAttribute(attr)||img.getAttributeNS('http://www.w3.org/1999/xlink','href')||'';
    if(!v||/^(?:data|blob|https?):/i.test(v)) continue;
    const u=await _pvAssetUrl(_epubResolve(doc.path,v), false);
    if(u) img.setAttribute(attr,u);
  }
  // <style> 요소 내용도 생성 스타일시트로 (CSP가 <style>을 막음)
  const styleTexts=[...x.querySelectorAll('style')].map(s=>{ const t=s.textContent||''; s.remove(); return t; });
  const cssList=[];
  for(const p of sheets) cssList.push(await _pvCss(p));
  cssList.push(...styleTexts);
  if(_pv.idx!==idx) return;   // 그사이 다른 문서를 골랐음
  fdoc.replaceChild(fdoc.importNode(x.documentElement,true), fdoc.documentElement);
  fdoc.querySelectorAll('[data-pv-style]').forEach(el=>{ const k=+el.getAttribute('data-pv-style'); el.removeAttribute('data-pv-style'); try{ el.style.cssText=inlineStyles[k]?.[1]||''; }catch(e){} });
  try{
    fdoc.adoptedStyleSheets=cssList.map(t=>{ const sh=new fwin.CSSStyleSheet(); sh.replaceSync(t.replace(/@import[^;]+;/g,'')); return sh; });
  }catch(e){ console.warn('[preview] CSS 적용 실패', e); }
  fwin.scrollTo?.(0,0);
  const sel=document.getElementById('previewChapterSel'); if(sel&&sel.value!==String(idx)) sel.value=String(idx);
  if(info) info.textContent=(idx+1)+' / '+_pv.docs.length+' · EPUB 실제 XHTML·CSS';
}
async function _renderEpubPreview(blob){
  const body=document.getElementById('previewBody');
  const stage=document.getElementById('previewStage'), bar=document.getElementById('previewToolbar');
  if(body) body.textContent='EPUB 여는 중…';
  try{
    await _pvOpen(blob);
    const sel=document.getElementById('previewChapterSel');
    if(sel){
      sel.replaceChildren(..._pv.docs.map((d,i)=>{ const o=document.createElement('option'); o.value=String(i); o.textContent=(i+1)+'. '+d.label; return o; }));
    }
    setShown(body,false); setShown(stage,true); setShown(bar,true);
    document.getElementById('previewModal')?.classList.add('is-epub');
    // 표지가 있으면 그다음 문서(본문 첫 장)부터
    const first=_pv.docs.length>1&&/cover\.xhtml$/.test(_pv.docs[0].path)?1:0;
    await previewShowDoc(first);
  }catch(e){
    console.warn('[preview] EPUB 미리보기 실패 — 텍스트 미리보기로', e);
    _pvTextMode();
    renderPreview();
  }
}
function _pvTextMode(){
  setShown(document.getElementById('previewBody'),true);
  setShown(document.getElementById('previewStage'),false);
  setShown(document.getElementById('previewToolbar'),false);
  document.getElementById('previewModal')?.classList.remove('is-epub');
}

function renderPreview(){
  const body=document.getElementById('previewBody');
  // 모바일에서 내부 스크롤이 페이지 스크롤과 충돌하지 않도록
  body.style.overscrollBehavior='contain';
  body.style.webkitOverflowScrolling='touch';
  const total=Math.min(_previewChapters.length,_previewIdx+3);
  const start=_previewIdx;
  let html='';
  for(let i=start;i<total;i++){
    const[h,b]=_previewChapters[i];
    if(h==='서문') continue;
    html+='<div class="preview-ch">';
    html+='<h2>'+escHtml(h)+'</h2>';
    const lines=b.split('\n').slice(0,30);
    for(const line of lines){
      const t=line.trim();
      if(!t) continue;
      if(/^[-\u2014]/.test(t)) html+='<p><em>'+escHtml(t)+'</em></p>';
      else html+='<p>'+escHtml(t)+'</p>';
    }
    if(b.split('\n').length>30) html+='<p class="u-text2 u-fs-xs u-mt-8">... (이하 생략)</p>';
    html+='</div>';
  }
  body.innerHTML=html;  // safe-html: html은 escHtml로 이스케이프한 문단 조각
  body.style.fontFamily=_previewFont;
  body.style.lineHeight=_previewLine;
  document.getElementById('previewPageInfo').textContent=
    (start+1)+'~'+Math.min(total,_previewChapters.length)+' / '+_previewChapters.filter(([h])=>h!=='서문').length+'화';
}

function previewNav(dir){
  // ★ Phase 34: EPUB 미리보기 중이면 문서 하나씩
  if(_pv&&!document.getElementById('previewStage')?.hidden){ previewShowDoc(_pv.idx+(dir<0?-1:1)); return; }
  _previewIdx=Math.max(0,Math.min(_previewChapters.length-3,_previewIdx+(dir*3)));
  renderPreview();
}

function closePreview(){
  document.getElementById('previewModal')?.classList.remove('show');
  document.body.style.overflow=''; // 스크롤 복원
  document.body.style.touchAction='';
}

// ══════════════════════════════════════════
// ✂️  Module: Split (EPUB N화씩 분리)
// ══════════════════════════════════════════
async function startSplit(){
  if(!S.epubBlob||!_previewChapters.length){Toast.warn('먼저 EPUB을 변환해주세요.');return;}
  const n=parseInt(document.getElementById('splitN')?.value)||100;
  const title=document.getElementById('title')?.value.trim()||'제목 없음';
  const author=document.getElementById('author')?.value.trim()||'작자 미상';
  const useItalic=document.getElementById('optItalic')?.checked!==false;
  const coverFile=S.coverFile;
  const listEl=document.getElementById('splitList');
  listEl.innerHTML='<div class="u-fs-sm u-text2 u-span-all">분리 중...</div>';
  setShown(document.getElementById('splitSec'),true);

  // N화 단위 분리 — '서문'은 화수에 세지 않되 첫 파트 앞에 붙여 보존 (★ 이전: 서문 내용이 분리본에서 사라짐)
  const preface=_previewChapters.filter(([h])=>h==='서문');
  const chapters=_previewChapters.filter(([h])=>h!=='서문');
  const parts=[];
  for(let i=0;i<chapters.length;i+=n){
    parts.push(chapters.slice(i,i+n));
  }
  if(parts.length&&preface.length) parts[0]=[...preface,...parts[0]];

  listEl.innerHTML='';
  const blobs=[];
  for(let pi=0;pi<parts.length;pi++){
    const part=parts[pi];
    const partTitle=title+' '+(pi+1)+'권';
    const firstCh=part[0]?.[0]||'';
    const lastCh=part[part.length-1]?.[0]||'';
    const div=document.createElement('div');
    div.className='split-item';
    div.id='spi_'+pi;
    div.innerHTML='<div class="u-fw-600 u-mb-4">'+escHtml(partTitle)+'</div>'+  // safe-html: pi는 인덱스(숫자)
      '<div class="txt-meta-sm">'+escHtml(firstCh)+' ~ '+escHtml(lastCh)+'</div>'+
      '<div id="sps_'+pi+'" class="u-fs-xs u-text2 u-mt-4">생성 중...</div>';
    listEl.appendChild(div);

    try{
      // ★ 분할 EPUB은 원제목을 시리즈로, 파트 순번을 권 번호로 기록 → 리더기 서재에서 묶여 보임
      const blob=await buildEpub({title:partTitle,author,chapters:part,coverFile:pi===0?coverFile:null,illMap:[],useItalic,
        series:title,seriesIndex:pi+1,
        description:(document.getElementById('bookDesc')?.value||'').trim(),subjects:parseGenres(document.getElementById('bookGenre')?.value)},null);
      blobs.push({name:partTitle+'.epub',blob});
      div.className='split-item done';
      document.getElementById('sps_'+pi).textContent=(blob.size/1024/1024).toFixed(1)+'MB';
    }catch(e){
      document.getElementById('sps_'+pi).textContent='오류';
    }
  }

  // 전체 ZIP 다운로드 버튼 추가
  if(blobs.length>1){
    const btn=document.createElement('div');
    btn.classList.add('u-grid-full','u-mt-8');
    btn.innerHTML='<button class="btn btn-green" data-action="downloadSplitZip">'+icon('download')+' 전체 ZIP 다운로드</button>';
    listEl.appendChild(btn);
    window._splitBlobs=blobs;
  }else if(blobs.length===1){
    const url=URL.createObjectURL(blobs[0].blob);
    const a=document.createElement('a');a.href=url;a.download=blobs[0].name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}

async function downloadSplitZip(){
  if(!window._splitBlobs) return;
  const zip=new JSZip();
  window._splitBlobs.forEach(r=>zip.file(r.name,r.blob));
  const blob=await zip.generateAsync({type:'blob',compression:'STORE'});   // ★ Phase 10: EPUB 재압축 생략
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='epub_분리.zip';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function downloadEpub(){
  if(!S.epubBlob){
    Toast.warn('먼저 EPUB 만들기 버튼을 눌러 변환을 실행해주세요.');
    return;
  }
  const a=document.createElement('a');
  a.href=URL.createObjectURL(S.epubBlob);
  a.download=S.epubName||'output.epub';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

// ★ EPUB 다운로드 완료 플로팅 바 — 변환 완료 시 하단에 상시 표시
// ★ Phase 10: 변환 결과 상태 해제 + 하단 바를 '변환' 상태로 복귀 (새 파일 로드·초기화 공용)
function _resetConvertResultUi(){
  // ★ Phase 17: 다운로드 바 숨김·변환 바 복귀는 S.epubBlob=null 구독이 처리
  S.epubBlob=null; S.epubName='';
  _previewChapters=[];
  document.getElementById('resultBox')?.classList.remove('show');
  setShown(document.getElementById('splitSec'),false);
  _epubCheckSeq++;   // ★ Phase 34: 진행 중인 구조 검사 결과는 버림
  _pvRelease();      // ★ Phase 34: 미리보기용 blob: URL 해제
  const ck=document.getElementById('epubCheckReport'); if(ck){ setShown(ck,false); ck.replaceChildren(); }
}

// ★ Phase 17: 변환 결과가 사라지면(새 파일·초기화) 다운로드 바를 숨기고 변환 바로 복귀 — S.epubBlob 구독에서 호출
function _hideEpubDownloadBar(){
  setShown(document.getElementById('btmDownload'),false);
  const cv=document.getElementById('btmConvert'); if(cv&&document.getElementById('page-convert')?.offsetParent!==null) setShown(cv,true);
}

function _showEpubDownloadBar(epubName){
  const bar=document.getElementById('btmDownload');
  const nameEl=document.getElementById('btmDlName');
  const convertBar=document.getElementById('btmConvert');
  if(!bar) return;

  // 파일명 표시
  if(nameEl) nameEl.textContent=epubName||'output.epub';

  // 변환 바를 숨기고 다운로드 바 표시
  setShown(convertBar,false);
  setShown(bar,true);

  // pulse 애니메이션 1회
  bar.classList.remove('pulse');
  requestAnimationFrame(()=>requestAnimationFrame(()=>bar.classList.add('pulse')));

  // 닫기 버튼 — 닫으면 기존 변환 바로 복귀
  const closeBtn=document.getElementById('btmDlClose');
  if(closeBtn){
    // 이벤트 중복 방지: 기존 리스너 제거 후 재등록
    const newClose=closeBtn.cloneNode(true);
    closeBtn.parentNode.replaceChild(newClose, closeBtn);
    newClose.addEventListener('click',()=>{
      setShown(bar,false);
      setShown(convertBar,true);
    });
  }
}

// ★ I7: 챕터별 글자수 분포 미니 SVG 차트
// ★ Phase 9:
//   · 화수가 막대 수용량(폭/2)보다 많으면 연속 화를 구간으로 묶어 그림
//     (이전: 막대 폭 1px+간격 1px 고정 → 300px에 868화면 앞 ~150화만 보이고 나머지 잘림)
//   · 툴팁은 textContent로 채움 (이전: data-title을 innerHTML로 넣어 '<img onerror>' 제목이 실행됨)
//   · 툴팁 요소는 전역 1개를 재사용하고, 다시 그릴 때 숨김 (이전: 렌더마다 body에 새 div 누적)
//   · 막대 색은 CSS 변수 (이전: #e8764a / #4472a8 하드코딩)
let _tocChartTipEl=null;
function _getTocChartTip(){
  if(!_tocChartTipEl||!_tocChartTipEl.isConnected){
    _tocChartTipEl=document.createElement('div');
    _tocChartTipEl.className='toc-chart-tooltip';
    setShown(_tocChartTipEl,false);
    const strong=document.createElement('strong');
    const sub=document.createElement('div');
    _tocChartTipEl.append(strong,sub);
    document.body.appendChild(_tocChartTipEl);
  }
  return _tocChartTipEl;
}
function _fmtChars(n){
  return n>=10000?(n/10000).toFixed(1)+'만자':n>=1000?(n/1000).toFixed(1)+'k':n+'자';
}
function renderTocMiniChart(){
  const el=document.getElementById('tocMiniChart');
  if(_tocChartTipEl) setShown(_tocChartTipEl,false);
  if(!el||!S.tocItems.length) return;
  const items=S.tocItems.filter(t=>t.enabled&&(t.bodyLen||0)>0);
  if(!items.length){el.innerHTML='';return;}
  // ★ FIX-07 연동: getSuspThreshold 사용
  const _suspThr = typeof getSuspThreshold==='function' ? getSuspThreshold() : 50;
  const W=el.clientWidth||300, H=36;
  // 막대 하나 최소 2px(폭 1 + 간격 1) — 넘치면 연속 화를 구간으로 묶음
  const slots=Math.max(1,Math.floor((W-4)/2));
  const per=Math.ceil(items.length/slots);
  const groups=[];
  for(let g=0;g<items.length;g+=per) groups.push(items.slice(g,g+per));
  // 막대 간격을 소수로 계산해 폭 전체를 채움 (정수 내림 시 오른쪽이 비는 문제 방지)
  const step=(W-4)/groups.length, bw=Math.max(1,step-1);
  // ★ Phase 10: 수만 항목 spread(Math.max(...arr))는 인자 수 한도(RangeError) 위험 → reduce
  const maxLen=items.reduce((m,t)=>Math.max(m,t.bodyLen||0),1);

  const bars=groups.map((grp,i)=>{
    const lens=grp.map(t=>t.bodyLen||0);
    const top=Math.max(...lens);
    const h=Math.max(2,Math.floor(top/maxLen*(H-4)));
    const x=(2+i*step).toFixed(2);
    // ★ ADD-03: 짧은 챕터(경고), 긴 챕터(파랑), 정상(accent) — 구간에 짧은 화가 하나라도 있으면 경고색
    const colCls = Math.min(...lens) < _suspThr ? 'fill-yellow' : top > 50000 ? 'fill-blue' : 'fill-accent';   // ★ Phase 20: 막대 색은 클래스
    // ★ BUG-FIX: data-real-idx에 실제 S.tocItems 인덱스 저장 (enabled 필터 인덱스 ≠ 실제 인덱스)
    const realIdx = S.tocItems.indexOf(grp[0]);
    return `<rect x="${x}" y="${H-h}" width="${bw.toFixed(2)}" height="${h}" rx="1" data-idx="${i}" data-real-idx="${realIdx}"
      class="spark-bar ${colCls}"/>`;
  }).join('');

  // viewBox + preserveAspectRatio=none: 실제 표시 폭(width:100%)에 막대 전체를 맞춤
  el.innerHTML=`<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="u-block u-w-full">${bars}</svg>`;  // safe-html: 막대 SVG는 숫자 좌표로만 생성

  // ★ ADD-03: SVG hover 툴팁
  const svg = el.querySelector('svg');
  if(!svg) return;
  svg.addEventListener('mousemove', e=>{
    const rect_svg = e.target;
    if(rect_svg?.tagName !== 'rect') return;
    const grp = groups[parseInt(rect_svg.dataset.idx)];
    if(!grp) return;
    const tip=_getTocChartTip();
    const first=grp[0], last=grp[grp.length-1];
    const total=grp.reduce((a,t)=>a+(t.bodyLen||0),0);
    if(tip.firstChild) tip.firstChild.textContent = grp.length>1
      ? `${first.title||''} ~ ${last.title||''}`.slice(0,60)
      : (first.title||'챕터 '+(S.tocItems.indexOf(first)+1)).slice(0,40);
    if(tip.lastChild) tip.lastChild.textContent = grp.length>1
      ? `${grp.length}개 · 평균 ${_fmtChars(Math.round(total/grp.length))}`
      : _fmtChars(total);
    tip.style.left = Math.min(e.clientX+12, window.innerWidth-220)+'px';
    tip.style.top  = (e.clientY-38)+'px';
    setShown(tip,true);
    // 해당 rect hover 강조
    svg.querySelectorAll('rect').forEach(r=>r.style.opacity='.45');
    rect_svg.style.opacity='1';
  });
  svg.addEventListener('mouseleave', ()=>{
    if(_tocChartTipEl) setShown(_tocChartTipEl,false);
    svg.querySelectorAll('rect').forEach(r=>r.style.opacity='.75');
  });
  // 클릭: 해당 챕터(구간의 첫 화)로 스크롤 (★ BUG-FIX: data-real-idx로 실제 tocItems 인덱스 사용)
  svg.addEventListener('click', e=>{
    const rect_svg = e.target;
    if(rect_svg?.tagName !== 'rect') return;
    const realIdx = parseInt(rect_svg.dataset.realIdx ?? rect_svg.dataset.idx, 10);
    // ★ Phase 10: 가상 스크롤 목록 — 화면 밖 행도 tocScrollToIndex로 이동 + 강조
    if(typeof tocTab==='function') tocTab(0);
    if(typeof tocScrollToIndex==='function') tocScrollToIndex(realIdx);
  });
}

// ★ I10: 목차 내보내기 (글자수 포함)
function exportTocWithStats(){
  if(!S.tocItems.length){Toast.warn('목차가 없어요. 먼저 목차 확인을 실행해주세요.');return;}
  const lines=S.tocItems
    .filter(t=>t.enabled)
    .map((t,i)=>{
      const bl=t.bodyLen||0;
      const blStr=bl>=10000?(bl/10000).toFixed(1)+'만자':bl>=1000?(bl/1000).toFixed(1)+'k자':bl+'자';
      return String(i+1).padStart(3,'0')+'. '+t.title+' ('+blStr+')';
    }).join('\n');
  const blob=new Blob([lines],{type:'text/plain;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=(document.getElementById('title')?.value||'목차')+'_목차.txt';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  Toast.success('목차를 내보냈어요 ('+S.tocItems.filter(t=>t.enabled).length+'개 챕터)');
}

// ★ C-04: Web Share API — 모바일(iOS Safari, Android Chrome) EPUB 직접 공유
async function shareEpub(){
  if(!S.epubBlob){ Toast.warn('변환 후 사용할 수 있어요.'); return; }
  if(!navigator.share){ Toast.info('이 브라우저는 공유 기능을 지원하지 않아요.'); return; }
  try{
    const file=new File([S.epubBlob], S.epubName||'output.epub', {type:'application/epub+zip'});
    await navigator.share({ files:[file], title: S.epubName||'EPUB', text:'NovelEPUB으로 변환된 파일입니다.' });
  }catch(e){
    if(e.name!=='AbortError') Toast.error('공유 실패: '+e.message);
  }
}

// ★ C-04: 결과 카드에 공유 버튼 조건부 표시 (navigator.share 지원 환경만)
function _showShareBtnIfSupported(){
  if(!navigator.share&&!navigator.canShare) return;
  const btnRow=document.querySelector('#resultBox .flex-row');
  if(!btnRow||document.getElementById('shareEpubBtn')) return;
  const btn=document.createElement('button');
  btn.id='shareEpubBtn';
  btn.className='btn btn-blue';
  btn.setAttribute('data-action','shareEpub');
  btn.textContent='공유';
  btnRow.appendChild(btn);
}

// ════ 결과 stat 카드 렌더링 (최적화 5) ════
function showResultStats(containerId, stats){
  const el=document.getElementById(containerId);
  if(!el) return;
  el.innerHTML=stats.map(s=>
    `<div class="result-stat-card">
       <div class="result-stat-val">${escHtml(String(s.value))}</div>
       <div class="result-stat-lbl">${escHtml(String(s.label))}</div>
     </div>`
  ).join('');
}

// ════ 목차 편집 상태 배너 (추천 3) ════
function updateTocEditBanner(){
  const banner=document.getElementById('tocEditBanner');
  const textEl=document.getElementById('tocEditBannerText');
  if(!banner) return;
  if(!S.tocItems||!S.tocItems.length){
    banner.classList.remove('show');
    return;
  }
  const total=S.tocItems.length;
  const active=S.tocItems.filter(t=>t.enabled).length;
  const edited=S.tocItems.some(t=>t.originalTitle&&t.title!==t.originalTitle);
  const hasDisabled=active<total;
  if(hasDisabled||edited){
    if(textEl) textEl.textContent=`목차 편집됨 — 활성 ${active} / 전체 ${total}개`+(edited?' · 제목 수정 있음':'');
    banner.classList.add('show');
  } else {
    banner.classList.remove('show');
  }
}

// ════ 히스토리 필터/검색 (추천 7) ════
function filterHistory(){
  const q=(document.getElementById('histSearchInp')?.value||'').toLowerCase().trim();
  const onlyHasFile=document.getElementById('histFilterHasFile')?.classList.contains('on');
  document.querySelectorAll('#histList .hist-item').forEach(el=>{
    const title=(el.querySelector('.hist-title')?.textContent||'').toLowerCase();
    const matchQ=!q||title.includes(q);
    const matchFile=!onlyHasFile||el.querySelector('[data-action="histDownload"]');
    setShown(el,matchQ&&matchFile);
  });
}
function toggleHistFilter(btn){
  btn.classList.toggle('on');
  filterHistory();
}

// ══════════════════════════════════════════
// 📦 Module: Batch (일괄 변환 플로우)
// ══════════════════════════════════════════
// 일괄 변환 패턴 프리셋 — [표시명, 정규식, 설명] (프리셋 패널·100% 일치 탐색 공용)
// ★ v3 이식: '[ 파일명.txt ]' 정규식이 '^\\.'(점)으로 시작해 한 줄도 맞지 않던 문제 수정 → '^\\['
const _BATCH_PRESETS = [
  ['[ 파일명.txt ] 형식','^\\[\\s*.+\\.txt\\s*\\]\\s*$',            '[ 0001_제목.txt ] 분리 파일 합본 형식'],
  ['화 번호',        '^#?(?:제\\s*)?\\d+\\s*화(?:\\s*.+)?$',       '숫자+화 형식 (#N화, 제N화, N화 제목)'],
  ['숫자만',         '^\\d+$',                                      '줄에 숫자만 단독으로 있는 경우'],
  ['소설(숫자)',     '^.{1,60}\\s*\\(\\d+\\)\\s*$',                 '제목 끝에 (N) 형식'],
  ['소설명+N화',    '^.{2,15}\\s+\\d+화$',                          '소설 제목+N화 형식 (이고깽 이후 천 년 1화 등)'],
  ['#N. 제목',      '^#\\d+\\.\\s+.{1,60}$',                       '#숫자+점 형식 (#1. 시작)'],
  ['N. 제목',       '^\\d+\\.\\s+.{1,60}$',                        '숫자+점 형식 (1. 프롤로그)'],
  ['장 번호',       '^(?:제\\s*\\d+\\s*장|第\\s*\\d+\\s*章)',        '제N장 형식 (주만 변연물어 등)'],
  ['N부 M화',       '^[1-9]부\\s+(?:\\d+화|프롤로그)',              'N부 M화 복합 형식'],
  ['=== [제N화] ===','^={2,}\\s*\\[제\\s*\\d+\\s*화\\]',           '이중등호+대괄호 형식'],
  ['Chapter N',     '^(?:chapter|part|ch)\\s*\\d+',                '영어 Chapter/Part 형식'],
  ['프롤로그/외전',  '^(?:프롤로그|에필로그|외전|후일담)',           '외전·에필로그 등 특수 챕터'],
  ['# 제목',        '^#{1,3}\\s*.+$',                               '마크다운 헤딩 형식'],
];

// ════════════════════════════════════════════════════════
// ⚡ 일괄 변환 간격 분할 (N화) — 상태: _bStore  (v3 이식 · 엔진: parser.js computeIntervalSplit)
//   B.batchSplit = { enabled:boolean, template:string }   ← 전역 토글 (모든 파일)
//   B.splitModes = { [idx]: {mode:'interval', total:N} | {mode:'pattern'} }  ← 파일별 우선
// 우선순위: 파일별 interval > 파일별 pattern(전역 해제) > 전역 토글 > 패턴 감지
// ════════════════════════════════════════════════════════
function _resolveBatchSplit(i){
  const g=B.batchSplit||{};
  const tpl=String(g.template||'').trim()||'{N}화';
  // ★ Phase 28: 목차 제목 방식 — 'number'(N화 형식, 기본) | 'line'(분할 지점 주변 본문 줄 그대로)
  const titleMode=g.titleMode==='line'?'line':'number';
  const m=(B.splitModes||{})[i];
  if(m&&m.mode==='interval') return {total:m.total||0, template:tpl, titleMode, source:'file'};
  if(m&&m.mode==='pattern') return null;
  if(g.enabled) return {total:0, template:tpl, titleMode, source:'global'};
  return null;
}
// ★ 전역 간격 분할(자동 화수)이라도 목차 감지가 '준비'(파일명 화수와 오차 5% 이내)면 감지 목차 그대로
//   — 간격 분할은 화수를 맞추느라 프롤로그·외전을 이웃 화에 합치고 제목을 N화로 바꿈
//   파일별로 화수를 지정한 간격 분할은 사용자가 고른 것이므로 항상 간격 분할 (순수 함수)
function pickBatchChapterMode(split, verdict){
  if(!split) return 'pattern';
  if(split.source==='global'&&verdict?.state==='ok') return 'pattern';
  return 'interval';
}
// ★ Phase 43: 목록의 방식 배지 — 자동 분석 결과로 실제 변환 방식(pickBatchChapterMode)을 미리 보여 줌 (순수 함수)
//   분석 전·읽기 실패는 어느 쪽인지 모르므로 비움
function batchModeBadgeText(split, state){
  if(!split) return '';
  if(split.source==='file') return '간격 '+split.total+'화';
  if(state==='ok') return '감지된 목차';
  if(state==='warn'||state==='fail') return '간격 분할(자동)';
  return '';
}
function _renderBatchModeBadge(i){
  const badge=document.getElementById('bmode_'+i);
  if(!badge) return;
  const text=batchModeBadgeText(_resolveBatchSplit(i), _batchStateOf(i));
  if(badge.textContent!==text) badge.textContent=text;
  setShown(badge, !!text);
}

// ════════════════════════════════════════════════════════
// ★ Phase 43: 일괄 변환 맞춤법 자동 수정 — B.spellFix (기본 켜짐 · 마지막 선택 기억)
//   엔진은 parser.js applyTextCleanup(spell.js SPELL_RULES) 그대로. EPUB 검수 목록은 이 토글과 관계없이 항상 고침
// ════════════════════════════════════════════════════════
// 설정 탭 '본문 정리' 옵션에서 맞춤법만 일괄 변환 토글로 바꿈 (순수 함수)
function batchCleanupOpts(opts, spellOn){
  return {...(opts||{}), spellFix:!!spellOn};
}
// 완료 상태에 붙는 문구 (순수 함수)
function batchSpellText(spellOn, count){
  if(!spellOn) return '';
  return count>0?` · 맞춤법 ${count.toLocaleString('ko-KR')}곳 고침`:' · 맞춤법 고칠 곳 없음';
}
function setBatchSpellFix(on){
  _bStore.set({spellFix:!!on});
  try{ localStorage.setItem('novelepub_batch_spell_on', on?'1':'0'); }catch(e){}   // core.js _batchSpellPref
  _syncBatchSpellControl();
}
function _syncBatchSpellControl(){
  const chk=document.getElementById('batchSpellFix');
  if(chk) chk.checked=B.spellFix!==false;
  _renderBatchOptionsInfo();
}

// computeIntervalSplit 옵션으로 변환 (미리보기·실제 변환 공용)
function _batchSplitOpts(split){
  return split?.titleMode==='line'
    ? {titleMode:'nearby'}
    : {titleMode:'number', titleTemplate:split?.template||'{N}화'};
}

// 파일명 화수와 정확히 같은 수를 내는 프리셋 (자동 감지가 오차 5%를 넘을 때의 보정 — v3 '100% 일치')
//   개수 기준은 실제 변환과 같은 detectToc(사용자 패턴 모드)의 본편 화수
function _findExactPreset(lines, totalCh){
  if(!totalCh||totalCh<=0||!Array.isArray(lines)) return null;
  for(const [label,val] of _BATCH_PRESETS){
    try{
      // 빠른 거르기: 단순 매칭 줄 수가 화수보다 적으면 detectToc(전체 줄 분석)까지 갈 필요 없음
      const rx=new RegExp(val,'i');
      let raw=0;
      for(const l of lines){ const t=String(l||'').trim(); if(t&&t.length<=150&&rx.test(t)) raw++; }
      if(raw<totalCh) continue;
      const det=detectToc(lines,{customPat:val, strictContext:typeof getTocStrictContext==='function'?getTocStrictContext():true});
      if(det?.stats?.mode==='custom'&&det.stats.main===totalCh) return {label, val};
    }catch(e){}
  }
  return null;
}

// 전역 간격 분할 토글 + 제목 형식 입력 — batchPattern 행 아래에 1회 삽입 (index.html 무변경)
function _ensureBatchSplitControls(){
  if(document.getElementById('batchSplitRow')){ _syncBatchSplitControls(); return; }
  const anchor=document.getElementById('batchPattern')?.closest('.row');
  if(!anchor?.parentNode) return;

  const row=document.createElement('div');
  row.className='toggle-row';
  row.id='batchSplitRow';
  const info=document.createElement('div');
  const lbl=document.createElement('label');
  lbl.htmlFor='batchIntervalMode';
  lbl.textContent='간격 분할 일괄 적용 (N화)';
  const sm=document.createElement('small');
  sm.textContent='목차를 먼저 자동 감지하고, 파일명 화수와 맞지 않는 파일만 화수만큼 나눠요 · 화수는 파일명 → 감지된 목차 → 자동 추정 순 · 제목 줄이 있으면 그 줄에서 분할';
  info.append(lbl, sm);
  const sw=document.createElement('label');
  sw.className='sw';
  sw.innerHTML='<input type="checkbox" id="batchIntervalMode"><span class="sw-slider" aria-hidden="true"></span>';
  row.append(info, sw);

  const tplRow=document.createElement('div');
  tplRow.className='row';
  tplRow.id='batchSplitTplRow';
  tplRow.classList.add('u-py-3');
  const tl=document.createElement('label');
  tl.className='lbl'; tl.htmlFor='batchIntervalTpl'; tl.classList.add('u-w-80'); tl.textContent='목차 제목';
  // ★ Phase 28: 목차 제목 방식 선택 — N화 형식 / 본문 줄 그대로
  const tm=document.createElement('select');
  tm.className='opt-select'; tm.id='batchIntervalTitleMode';
  tm.setAttribute('aria-label','간격 분할 목차 제목 방식');
  [['number','N화 형식'],['line','본문 줄 그대로']].forEach(([v,t])=>{
    const o=document.createElement('option'); o.value=v; o.textContent=t; tm.appendChild(o);
  });
  const ti=document.createElement('input');
  ti.className='inp'; ti.id='batchIntervalTpl'; ti.placeholder='{N}화  ({N}=화 번호)';
  ti.setAttribute('aria-label','N화 제목 형식');
  tplRow.append(tl, tm, ti);

  anchor.insertAdjacentElement('afterend', row);
  row.insertAdjacentElement('afterend', tplRow);

  row.querySelector('#batchIntervalMode')?.addEventListener('change',e=>{
    const g={...(B.batchSplit||{})};
    g.enabled=!!e.target?.checked;
    _bStore.set({batchSplit:g});
    try{ localStorage.setItem('novelepub_batch_split_on', g.enabled?'1':'0'); }catch(e){}   // ★ 마지막 선택 기억 (core.js _batchSplitPref)
    _syncBatchSplitControls();
    (B.txtFiles||[]).forEach((_,i)=>_syncBatchModeBadge(i));
    if(g.enabled) Toast.info('목차 감지가 파일명 화수와 맞는 파일은 감지된 목차 그대로, 나머지는 간격 분할(N화)로 변환해요. 파일별 설정이 있으면 그 값이 우선이에요.',4000);
  });
  ti.addEventListener('input',e=>{
    const g={...(B.batchSplit||{})};
    g.template=e.target?.value||'';
    _bStore.set({batchSplit:g});
    _refreshAllBatchIntervalPreviews();
  });
  tm.addEventListener('change',e=>{
    const g={...(B.batchSplit||{})};
    g.titleMode=e.target?.value==='line'?'line':'number';
    _bStore.set({batchSplit:g});
    _syncBatchSplitControls();
    _refreshAllBatchIntervalPreviews();
  });
  _syncBatchSplitControls();
}

// ★ Phase 28: 목차 제목 방식·형식이 바뀌면 열려 있는 파일별 간격 분할 미리보기를 다시 그림
function _refreshAllBatchIntervalPreviews(){
  (B.txtFiles||[]).forEach((_,i)=>{ if(document.getElementById('bint_preview_'+i)) _renderBatchIntervalPreview(i); });
}

function _syncBatchSplitControls(){
  const g=B.batchSplit||{};
  const chk=document.getElementById('batchIntervalMode');
  if(chk) chk.checked=!!g.enabled;
  const tplInp=document.getElementById('batchIntervalTpl');
  if(tplInp&&document.activeElement!==tplInp) tplInp.value=g.template||'{N}화';
  const modeSel=document.getElementById('batchIntervalTitleMode');
  if(modeSel) modeSel.value=g.titleMode==='line'?'line':'number';
  if(tplInp) setShown(tplInp, g.titleMode!=='line');   // 본문 줄 그대로면 형식 입력 불필요
  const tplRow=document.getElementById('batchSplitTplRow');
  const anyFile=Object.values(B.splitModes||{}).some(m=>m&&m.mode==='interval');
  setShown(tplRow,g.enabled||anyFile);
  _renderBatchOptionsInfo();   // ★ Phase 38: 접힌 설정 줄 요약
}

// 배치 목록 항목의 모드 배지 + 파일별 패널의 '패턴 모드로' 버튼 표시 동기화
function _syncBatchModeBadge(i){
  const split=_resolveBatchSplit(i);
  const clearBtn=document.getElementById('bint_clear_'+i);
  setShown(clearBtn, !!split);
  _syncBatchSplitControls();
  // ★ Phase 35: 파일별 간격 분할 중에는 패턴 감지 배지를 숨기고, 해제되면 아직 분석하지 않은 파일을 분석
  //   ★ Phase 43: 전역 토글은 감지가 맞으면 감지 목차를 쓰므로 분석·배지를 그대로 둠
  if(split?.source!=='file'&&(B.analysis||{})[i]?.state==='split') queueBatchAnalysis([i]);
  _renderBatchCheck(i);
  _renderBatchSummary();
}

// 파일별 간격 분할 적용
function applyBatchInterval(idx){
  const inp=document.getElementById('bint_total_'+idx);
  const n=Number(String(inp?.value||'').trim());
  if(!Number.isInteger(n)||n<1||n>9999){Toast.warn('1~9999 사이의 정수를 입력해주세요.');return;}
  const modes={...(B.splitModes||{})};
  modes[idx]={mode:'interval', total:n};
  _bStore.set({splitModes:modes});
  _renderBatchIntervalPreview(idx);
  _syncBatchModeBadge(idx);
  Toast.success(`${n}화 간격 분할을 적용했어요.`,2500);
}

// 파일별 간격 분할 해제 → 패턴 모드 (전역 토글이 켜져 있으면 이 파일만 패턴 모드로 고정)
function clearBatchInterval(idx){
  const modes={...(B.splitModes||{})};
  if((B.batchSplit||{}).enabled) modes[idx]={mode:'pattern'};
  else delete modes[idx];
  _bStore.set({splitModes:modes});
  const pv=document.getElementById('bint_preview_'+idx);
  if(pv) pv.textContent='패턴 감지 모드로 변환해요.';
  _syncBatchModeBadge(idx);
  Toast.info('패턴 감지 모드로 되돌렸어요.',2000);
}

// 파일별 간격 분할 미리보기 (목차 확인으로 원문이 로드된 경우 — 실제 변환과 같은 엔진·같은 조립기)
function _renderBatchIntervalPreview(idx){
  const pv=document.getElementById('bint_preview_'+idx);
  if(!pv) return;
  const split=_resolveBatchSplit(idx);
  if(!split){ pv.textContent='패턴 감지 모드로 변환해요.'; return; }
  const text=B.sampleTexts?.[idx];
  if(!text||typeof computeIntervalSplit!=='function'){
    pv.textContent='간격 분할 '+(split.total?split.total+'화':'(자동 화수)')+' — 변환할 때 적용돼요.';
    return;
  }
  try{
    const lines=text.split('\n');
    const total=split.total>0?split.total
      :(B.totalChs?.[idx]||estimateIntervalTotal(lines, B.txtFiles?.[idx]?.name||''));
    const items=computeIntervalSplit(lines, total, _batchSplitOpts(split));
    _recalcTocStats(items, lines);
    const q=_calcSplitQuality(items);
    const avg=q.avgLen>=10000?(q.avgLen/10000).toFixed(1)+'만자':q.avgLen.toLocaleString()+'자';
    pv.replaceChildren();
    const head=document.createElement('div');
    head.classList.add('u-mb-3');
    head.textContent=items.length+'화 · 균등도 '+q.score+'% · 평균 '+avg+'/화 · 목차 제목: '+(split.titleMode==='line'?'본문 줄 그대로':'N화 형식');
    const box=document.createElement('div');
    box.classList.add('js-convert-box');
    const sample=items.length<=5?items:[...items.slice(0,3),...items.slice(-2)];
    // ★ Phase 28: 제목 + 분할 지점 줄 번호 + 그 줄 내용 (어느 줄에서 나눴는지 보이게)
    sample.forEach(t=>{
      const first=t.splitText||(lines.slice(t.line-1, t.line+5).find(l=>String(l).trim())||'').trim().slice(0,40);
      const r=document.createElement('div');
      r.className='split-title-item';
      const b=document.createElement('b');
      b.className='split-title-name u-trunc';
      b.textContent=t.title;
      const ln=document.createElement('span');
      ln.className='toc-num';
      ln.textContent=t.line+'줄';
      const sp=document.createElement('span');
      sp.className='split-title-src u-trunc';
      sp.textContent=first?'「'+first+'」':'(빈 줄)';
      r.append(b, ln, sp);
      box.appendChild(r);
    });
    pv.append(head, box);
  }catch(e){
    pv.textContent='미리보기 생성 실패: '+(e?.message||e);
  }
}

function handleBatchTxt(files){
  const _all=Array.from(files||[]);
  const txts=_all.filter(f=>/\.txt$/i.test(f?.name||''));
  // ★ TXT 드롭존에 이미지가 섞여 오면 표지 맵으로 전달 (파일명 유사도 자동 매핑)
  const imgs=_all.filter(f=>_IMG_EXT_RX.test(f?.name||''));
  // ★ EPUB 검수: EPUB은 따로 'EPUB 검수' 목록으로 (TXT 목록의 파일 번호 기준 상태를 건드리지 않음)
  const epubs=_all.filter(f=>/\.epub$/i.test(f?.name||''));
  if(epubs.length) handleBatchEpub(epubs);
  if(!txts.length){
    if(imgs.length) handleBatchCover(imgs);
    return;
  }
  B.txtFiles=txts.sort((a,b)=>sortKey(a.name)<sortKey(b.name)?-1:1);
  B.patterns={};
  B.sampleTexts={};
  B.totalChs={};
  B.splitModes={};   // ★ v3: 파일별 간격 분할 설정은 파일 인덱스 기준이므로 새 목록에서 폐기
  B.analysis={};     // ★ Phase 35: 자동 사전 분석 결과도 파일 인덱스 기준 → 새 목록에서 폐기
  B.meta={};         // ★ Phase 39: 직접 고친 제목·작가도 파일 인덱스 기준
  B.failedIdx=[];
  _updateBatchDropText();   // ★ Phase 38: 파일이 들어오면 드롭존은 한 줄로 (TXT·EPUB 개수)
  setShown(document.getElementById('batchResetBar'),true);
  // ★ Phase 38: 표지·공통 설정은 처음 파일을 넣을 때 한 번 접음 (목록이 첫 화면에) — 사용자가 다시 열면 그대로 둠
  const opt=document.getElementById('batchOptions');
  if(opt&&!_batchOptionsAutoClosed){ opt.open=false; _batchOptionsAutoClosed=true; }
  renderBatchList();
  const _listSec=document.getElementById('batchListSec');
  setShown(_listSec,true);
  if(imgs.length) handleBatchCover(imgs);
  // ★ Phase 35: '목차 확인'을 누르지 않아도 파일마다 감지 상태 배지 (이전: 파일 N개 = 클릭 N번)
  queueBatchAnalysis(B.txtFiles.map((_,i)=>i), {reset:true});
}

// ════════════════════════════════════════════════════════
// ★ EPUB 검수 (일괄 변환) — EPUB은 'EPUB 검수' 목록 · 자동 검수(한 번에 1개) · 변환하면 맞춤법 고친 EPUB
//   상태: B.epubFiles · B.epubAudit {[idx]: auditEpubZip 결과 | {error}} · B.failedEpubIdx
//   카드: epub-audit.js renderEpubAuditCard (key 'b'+idx) — 맞춤법 고치기는 '일괄 변환' 버튼이 함
// ════════════════════════════════════════════════════════
let _batchEpubSeq=0;   // 목록이 바뀌면 진행 중인 검수 결과는 버림

// 드롭존 문구 — 'TXT 3개 · EPUB 2개 · 다른 파일로 바꾸려면 여기에 드롭'
function _updateBatchDropText(){
  const dz=document.getElementById('batchTxtDrop');
  if(!dz) return;
  const nt=(B.txtFiles||[]).length, ne=(B.epubFiles||[]).length;
  const label=dz.querySelector('.dz-text');
  if(!nt&&!ne){ dz.className='dz'; if(label) label.textContent='TXT·EPUB 파일 여러 개 드래그하거나 클릭'; return; }
  dz.classList.add('ok','dz-slim');
  const parts=[];
  if(nt) parts.push(`TXT ${nt}개`);
  if(ne) parts.push(`EPUB ${ne}개`);
  if(label) label.textContent=parts.join(' · ')+' · 다른 파일로 바꾸려면 여기에 드롭';
}

function handleBatchEpub(files){
  const epubs=Array.from(files||[]).filter(f=>/\.epub$/i.test(f?.name||''));
  if(!epubs.length) return;
  _bStore.set({epubFiles:epubs.sort((a,b)=>sortKey(a.name)<sortKey(b.name)?-1:1), epubAudit:{}, failedEpubIdx:[], epubMeta:{}});
  _batchBookLast.epub=-1;
  _clearBatchEpubCards();
  setShown(document.getElementById('batchResetBar'),true);
  setShown(document.getElementById('batchListSec'),true);
  const opt=document.getElementById('batchOptions');
  if(opt&&!_batchOptionsAutoClosed){ opt.open=false; _batchOptionsAutoClosed=true; }
  _updateBatchDropText();
  renderBatchEpubList();
  // ★ Phase 45: 폴더에서 연 EPUB이 아주 많으면 미리 검수하지 않음 (저장할 때 파일마다 검사)
  if(epubs.length<=EPUB_FOLDER_AUDIT_MAX) _drainBatchEpubAudit();
}

// 결과 이름 — 원래 파일명 그대로(★ Phase 44) · 같은 결과 이름이 이미 있을 때만 ' (2)'
function batchEpubResultName(name, key, results){
  const full=epubSaveName(String(name||'').replace(/[\\/:*?"<>|]/g,'_'));
  const base=full.replace(/\.epub$/i,''), ext=full.slice(base.length);
  const taken=new Set((results||[]).filter(r=>r.idx!==key).map(r=>r.name));
  let out=full, n=2;
  while(taken.has(out)) out=`${base} (${n++})${ext}`;
  return out;
}

function _clearBatchEpubCards(){
  const st=window._epubAudits;
  if(st) Object.keys(st).forEach(k=>{ if(/^b\d+$/.test(k)) delete st[k]; });
}

async function _auditBatchEpubFile(f){
  const ab=await fileToAB(f);
  const zip=await JSZip.loadAsync(ab);
  return auditEpubZip(zip, new Uint8Array(ab.slice(0,128)), epubAuditOptions());
}

// 차례로 검수 — 한 번에 1개 (큰 EPUB 여러 개를 동시에 메모리에 올리지 않게)
async function _drainBatchEpubAudit(){
  const seq=++_batchEpubSeq;
  for(let i=0;i<(B.epubFiles||[]).length;i++){
    if(seq!==_batchEpubSeq) return;
    if((B.epubAudit||{})[i]) continue;
    _renderBatchEpubRow(i, true);
    let a=null;
    try{ a=await _auditBatchEpubFile(B.epubFiles[i]); }   // 그사이 원본에 저장했으면 새 파일로
    catch(e){ a={error:e?.message||'EPUB을 읽을 수 없어요'}; }
    if(seq!==_batchEpubSeq) return;
    _bStore.set({epubAudit:{...(B.epubAudit||{}), [i]:a}});
    _renderBatchEpubRow(i, false);
    _renderBatchEpubHead();
    if(typeof yieldToMain==='function') await yieldToMain();
  }
}

function renderBatchEpubList(){
  const list=document.getElementById('batchEpubList');
  if(!list) return;
  const files=B.epubFiles||[];
  setShown(document.getElementById('batchEpubSec'), files.length>0);
  list.replaceChildren();
  files.forEach((f,i)=>{
    const mk=(tag, cls, id)=>{ const el=document.createElement(tag); if(cls) el.className=cls; if(id) el.id=id; return el; };
    const item=mk('div','batch-item','be_'+i);
    const hdr=mk('div','batch-header');
    const main=mk('div','u-flex-1 u-minw-0');
    const name=mk('div','item-title');
    name.textContent=epubFolderEntry(f)?.path||f.name; name.title=name.textContent;   // ★ Phase 45: 폴더에서 연 파일은 하위 폴더까지
    const row=mk('div','u-row-wrap-6');
    const st=mk('div','batch-status','best_'+i);
    const chk=mk('span','batch-check','bechk_'+i);
    chk.hidden=true;
    row.append(st, chk);
    main.append(name, row);
    hdr.appendChild(main);
    // ★ Phase 58: 책 정보 한 줄
    const book=mk('div','batch-book','bebook_'+i), bb=mk('button','batch-toc-btn');
    bb.type='button'; bb.dataset.action='pickEpubBook'; bb.dataset.idx=String(i);
    book.hidden=true; book.append(mk('span','batch-book-text'), bb);
    main.appendChild(book);
    const host=mk('div','batch-epub-audit','beaud_'+i);
    const prog=mk('div','batch-prog');
    prog.appendChild(mk('div','u-w-0 batch-prog-bar','bepb_'+i));
    item.append(hdr, host, prog);
    list.appendChild(item);
    _renderBatchEpubRow(i, !(B.epubAudit||{})[i]);
    _renderBatchBook(i, 'epub');
  });
  _renderBatchEpubHead();
  _renderBatchBookButtons();
}

function _renderBatchEpubRow(i, pending){
  // ★ Phase 65: 이미 변환한 줄의 결과 문구는 검수가 덮어쓰지 않음
  const ended=/\b(?:done|error)\b/.test(document.getElementById('be_'+i)?.className||'');
  const st=ended?null:document.getElementById('best_'+i);
  const chk=document.getElementById('bechk_'+i);
  const host=document.getElementById('beaud_'+i);
  const a=(B.epubAudit||{})[i];
  if(pending||!a){
    if(st) st.textContent=(B.epubFiles||[]).length>EPUB_FOLDER_AUDIT_MAX?'변환하면 고치고 검사해요':'검수 대기 중…';
    setShown(chk,false);
    host?.replaceChildren();
    return;
  }
  if(a.error){
    if(st) st.textContent=a.error;
    if(chk){ chk.dataset.state='fail'; chk.textContent='읽기 실패'; setShown(chk,true); }
    host?.replaceChildren();
    return;
  }
  const issues=a.result.issues, sp=a.result.spell.count;
  if(chk){ chk.dataset.state=issues?'warn':'ok'; chk.textContent=issues?('확인할 항목 '+issues+'건'):'이상 없음'; setShown(chk,true); }
  if(st) st.textContent=sp?('맞춤법 '+sp.toLocaleString('ko-KR')+'곳 — 변환하면 고쳐요'):'맞춤법 고칠 곳 없음';
  renderEpubAuditCard(host, a, {key:'b'+i});
}

// 목록 머리 — 'EPUB 검수 3개 · 확인할 항목 있는 파일 1개 · 검수 중 1' ('EPUB 검수'는 머리 글자)
function _renderBatchEpubHead(){
  const el=document.getElementById('batchEpubHead');
  const files=B.epubFiles||[];
  const au=B.epubAudit||{};
  const done=files.filter((_,i)=>au[i]).length;
  const warn=files.filter((_,i)=>au[i]&&(au[i].error||au[i].result?.issues)).length;
  const parts=[`${files.length}개`];
  if(warn) parts.push(`확인할 항목 있는 파일 ${warn}개`);
  if(done<files.length&&files.length<=EPUB_FOLDER_AUDIT_MAX) parts.push(`검수 중 ${files.length-done}`);
  if(el) el.textContent=parts.join(' · ');
  _renderBatchBottomBar(summarizeBatchAnalysis((B.txtFiles||[]).map((_,k)=>_batchStateOf(k))));
}

function resetBatchEpub(){
  _batchEpubSeq++;
  _bStore.set({epubFiles:[], epubAudit:{}, failedEpubIdx:[], epubMeta:{}});
  _clearBatchEpubCards();
  document.getElementById('batchEpubList')?.replaceChildren();
  setShown(document.getElementById('batchEpubSec'),false);
  _updateBatchDropText();
  const hasTxt=(B.txtFiles||[]).length>0;
  if(!hasTxt) setShown(document.getElementById('batchListSec'),false);
  if(!hasTxt&&!Object.keys(B.coverMap||{}).length&&!B.urlCoverFile) setShown(document.getElementById('batchResetBar'),false);
  _renderBatchEpubHead();
}

function handleBatchCover(files){
  const imgs=Array.from(files).filter(f=>/\.(jpg|jpeg|png|webp|bmp|tiff|tif|avif)$/i.test(f.name));
  imgs.forEach(f=>{const stem=f.name.replace(/\.[^.]+$/,'');B.coverMap[stem]=f;});
  document.getElementById('batchCoverDrop')?.classList.add('ok');
  document.getElementById('batchCoverDrop').querySelector('div').textContent=imgs.length+'개 표지 등록';
  renderBatchList();
}

// 표지 퍼지 매핑: 공백·특수문자 제거 후 문자만 비교하는 방식으로 강화
function normStem(s){
  // 공백, 언더스코어, 하이픈, 괄호류, 권/부/화 숫자 suffix 제거 후 소문자
  return s.replace(/[\s_\-\.\[\]\(\)\{\}「」『』【】《》〈〉·~!?！？,，。\.]+/g,'').toLowerCase();
}
function findFuzzyCover(txtStem){
  const keys=Object.keys(B.coverMap);
  if(!keys.length) return null;
  const normTxt=normStem(txtStem);

  // 0순위: 완전 일치 (정규화 후)
  const exact=keys.find(k=>normStem(k)===normTxt);
  if(exact) return B.coverMap[exact];

  // 1순위: 정규화된 커버 stem이 정규화된 txt stem의 앞부분과 일치 (접두어, 최소 4자)
  const prefix=keys.find(k=>{const nk=normStem(k);return nk.length>=4&&normTxt.startsWith(nk);});
  if(prefix) return B.coverMap[prefix];

  // 2순위: 정규화된 커버 stem이 정규화된 txt stem에 포함 (최소 4자)
  const included=keys.find(k=>{const nk=normStem(k);return nk.length>=4&&normTxt.includes(nk);});
  if(included) return B.coverMap[included];

  // 3순위: 토큰 교집합 — 양쪽을 한글 단어로 분리해 공통 토큰이 2개 이상이면 매칭
  const txtTokens=new Set(txtStem.replace(/[0-9\s_\-\.]+/g,' ').trim().split(/\s+/).filter(t=>t.length>=2));
  const best=keys.reduce((acc,k)=>{
    const kTokens=k.replace(/[0-9\s_\-\.]+/g,' ').trim().split(/\s+/).filter(t=>t.length>=2);
    const common=kTokens.filter(t=>txtTokens.has(t)).length;
    return common>acc.score?{k,score:common}:acc;
  },{k:null,score:1}); // 최소 2개 이상 (score>1)
  if(best.k) return B.coverMap[best.k];

  // 4순위: 바이그램 유사도 — 오타·띄어쓰기·부제 차이 흡수 (nameSimilarity ≥ 0.6)
  let simBest=null;
  keys.forEach(k=>{
    const sc=Math.max(nameSimilarity(txtStem,k), nameSimilarity(_titleFromStem(txtStem),k));
    if(sc>=0.6&&(!simBest||sc>simBest.score)) simBest={k,score:sc};
  });
  if(simBest) return B.coverMap[simBest.k];

  return null;
}

function renderBatchList(){
  const c=document.getElementById('batchList');
  if(!c) return;
  c.replaceChildren();
  _ensureBatchSplitControls();   // ★ v3: 전역 간격 분할 토글 (1회 삽입)
  B.txtFiles.forEach((f,i)=>{
    const stem=f.name.replace(/\.txt$/i,'');
    // ★ Phase 39: 제목·작가는 파일명에서 읽고(범위·완결 표기 그대로) 그 자리에서 고칠 수 있음
    const def=batchMetaFromName(f.name);
    const own=(B.meta||{})[i]||{};
    const cover=B.coverMap[stem]||findFuzzyCover(stem)||B.urlCoverFile||null;
    const d=document.createElement('div');d.className='batch-item';d.id='bi_'+i;
    const thumbHtml=cover
      ?'<div class="batch-thumb" data-action="batchPickCover" data-idx="'+i+'" title="클릭해서 변경"><img id="bthumb_'+i+'" src="" alt="표지"></div>'
      :'<div class="batch-thumb" data-action="batchPickCover" data-idx="'+i+'" title="표지 지정">+</div>';
    d.innerHTML='<div class="batch-header">'+thumbHtml+  // safe-html: thumbHtml은 고정 마크업(+숫자 id)
      '<div class="u-flex-1 u-minw-0"><input class="batch-title-inp" id="btitle_'+i+'" data-input-action="setBatchMeta" data-idx="'+i+'" data-field="title"'+
        ' value="'+escHtml(own.title??def.title)+'" placeholder="'+escHtml(def.title)+'" aria-label="'+(i+1)+'번째 파일 제목" title="'+escHtml(f.name)+'">'+
      '<div class="u-row-wrap-6"><input class="batch-author-inp" id="bauthor_'+i+'" data-input-action="setBatchMeta" data-idx="'+i+'" data-field="author"'+
        ' value="'+escHtml(own.author??def.author)+'" placeholder="작가" aria-label="'+(i+1)+'번째 파일 작가">'+
      '<div class="batch-status" id="bst_'+i+'"></div>'+
      '<span id="bchk_'+i+'" class="batch-check" hidden></span>'+
      '<span id="bmode_'+i+'" class="badge-blue-line" hidden></span>'+
      '<button class="batch-toc-btn" data-action="showBatchToc" data-idx="'+i+'" title="목차 미리보기">목차 확인</button></div>'+
      '<div class="batch-check-note" id="bnote_'+i+'" hidden></div>'+
      '<div class="batch-book" id="bbook_'+i+'" hidden><span class="batch-book-text"></span><button type="button" class="batch-toc-btn" data-action="pickBatchBook" data-idx="'+i+'"></button></div>'+   // ★ Phase 57
      '</div></div>'+
      '<div class="batch-toc-panel" id="btp_'+i+'"></div>'+
      '<div class="batch-prog"><div class="u-w-0 batch-prog-bar" id="bpb_'+i+'"></div></div>';
    c.appendChild(d);
    if(cover){const r=new FileReader();r.onload=e=>{const img=document.getElementById('bthumb_'+i);if(img)img.src=e.target.result;};r.readAsDataURL(cover);}
    _renderBatchBook(i);
    _syncBatchModeBadge(i);
  });
  _renderBatchSummary();   // ★ Phase 35
  _renderBatchOptionsInfo();   // ★ Phase 38
}

async function showBatchToc(idx, btn){
  const panel=document.getElementById('btp_'+idx);
  if(panel.classList.contains('show')){
    panel.classList.remove('show');
    btn.textContent='목차 확인';
    return;
  }

  btn.textContent='분석 중...';btn.disabled=true;
  try{
    const file=B.txtFiles[idx];
    // 전체 파일 텍스트 로드 (정확한 목차 감지)
    let text;
    try{ text=await fileToText(file); }
    catch(e){ text=await sampleLines(file); }

    // 파일명에서 총 화수 추출 (80% 기준)
    const totalCh=parseChapterRange(file.name)?.total||0;   // 파일명 화수 ('1-201 완결' → 201, '0-853' → 854)

    // sampleText와 totalCh 캐시 저장
    B.sampleTexts[idx]=text;
    B.totalChs[idx]=totalCh;
    // 파일별 개별 패턴 우선, 없으면 공통 패턴
    const pat=_batchPatternFor(idx);
    // ★ Phase 8: 실제 일괄 변환(splitChapters)과 같은 detectToc 사용 — 확인 패널 = 변환 결과
    // ★ Phase 35: 감지·판정은 analyzeBatchText 단일 경로 — 자동 사전 분석 배지 = 확인 패널 = 변환 결과
    //   (자동 감지가 파일명 화수와 5% 넘게 어긋나면 화수가 정확히 같은 프리셋을 이 파일 패턴으로 채택 — v3 이식)
    const r=analyzeBatchText(text, file.name, pat, _batchDetectOpts());
    const exactPreset=r.exactPreset;
    if(exactPreset) B.patterns[idx]=exactPreset.val;   // 이 패턴은 B.patterns에 저장 → 실제 변환도 같은 결과
    const {chapters, mainCnt, detectedPct, exactMatch, isGood}=r;
    const prevA=(B.analysis||{})[idx];
    const keepAuto=!exactPreset&&prevA?.autoPat&&prevA.autoPat===pat;   // 자동 분석이 채택해 둔 프리셋으로 다시 확인한 경우
    const detectedName=keepAuto?prevA.presetLabel:r.detectedName;
    _setBatchAnalysis(idx, keepAuto?{...r.verdict, autoPat:prevA.autoPat, presetLabel:prevA.presetLabel}:r.verdict);
    // ★ Phase 37: 앞뒤 5줄 대신 '확인할 줄'(놓친 줄 후보 · 제목 후보 · 본문일 수 있는 줄)을 먼저
    const issues=findBatchLineIssues(r.lines, r.det, r.det.stats?.range||parseChapterRange(file.name), {candidates:!isGood});
    _batchPanelCtx[idx]={base:pat||r.det.rx?.source||'', main:mainCnt};
    const issueSec=_buildBatchIssueSection(idx, issues);

    panel.innerHTML='';
    const HEAD=5, TAIL=5;

    if(!isGood){
      // 실패: 패턴 패널 표시 + 현황
      const failMsg=r.verdict.reason;   // 배지 설명과 같은 문구 (classifyBatchDetection)

      panel.innerHTML=
        '<div class="u-fs-xs u-accent u-p-4 u-mb-6">'+
          escHtml(failMsg)+' 아래에서 패턴을 선택하거나 간격 분할(N화)을 적용해주세요.'+
        '</div>'+
        buildPatPresetPanel(idx,text,totalCh);
      if(issueSec) panel.insertBefore(issueSec, panel.children[1]||null);   // 실패 문구 바로 아래 — 프리셋 목록보다 먼저
    } else {
      // 성공: 챕터 목록 + 패턴 변경 버튼
      const pctStr=totalCh>0?` · 본편 ${mainCnt}/${totalCh}화 (${(detectedPct-100>=0?'+':'')+(detectedPct-100).toFixed(1)}%)`:'';
      const info=document.createElement('div');
      info.classList.add('js-convert-info');
      const exactBadge=exactMatch
        ?' <span class="badge-green-line">파일명 화수 100% 일치</span>'
        :'';
      info.innerHTML=  // safe-html: pctStr·exactBadge는 숫자·고정 마크업, 패턴 이름은 escHtml
        `<span>총 <b class="u-accent">${chapters.length}</b>개 챕터${pctStr}${detectedName?' · '+escHtml(detectedName):''}${exactBadge}</span>`+
        '<button class="u-fs-xs btn btn-ghost btn-sm" data-action="toggleBatchPreset" data-idx="'+idx+'">패턴 변경 · 간격 분할</button>';
      panel.appendChild(info);
      if(exactPreset) Toast.success(`'${exactPreset.label}' 패턴이 파일명 화수(${totalCh}화)와 정확히 일치해 이 파일에 적용했어요.`,3500);

      const presetDiv=document.createElement('div');
      presetDiv.id='bpreset_'+idx;
      setShown(presetDiv,!!_resolveBatchSplit(idx));   // 간격 분할 중이면 설정을 펼쳐 둠
      presetDiv.innerHTML=buildPatPresetPanel(idx,text,totalCh);
      panel.appendChild(presetDiv);
      if(issueSec) panel.appendChild(issueSec);

      const list=document.createElement('div');
      list.className='batch-toc-list';
      // ★ Phase 37: 스크롤되는 목록은 키보드로도 스크롤 (axe scrollable-region-focusable — 확인 패널을 연 상태에서 드러남)
      list.tabIndex=0;
      list.setAttribute('role','region');
      list.setAttribute('aria-label','감지된 목차 (앞뒤 일부)');
      const show=chapters.length<=HEAD+TAIL
        ? chapters
        : [...chapters.slice(0,HEAD), null, ...chapters.slice(-TAIL)];
      show.forEach(ch=>{
        const row=document.createElement('div');
        if(!ch){
          row.classList.add('js-convert-row');
          row.textContent='··· '+(chapters.length-HEAD-TAIL)+'개 더 ···';
        } else {
          row.className='batch-toc-row';
          row.innerHTML='<span class="batch-toc-num">'+ch.line+'줄</span><span class="batch-toc-title">'+escHtml(ch.title)+'</span>';  // safe-html: ch.line은 줄 번호(숫자), 제목은 escHtml
        }
        list.appendChild(row);
      });
      panel.appendChild(list);
    }
    panel.classList.add('show');
    btn.textContent='목차 닫기';
    _renderBatchIntervalPreview(idx);   // ★ v3: 원문이 로드됐으니 간격 분할 미리보기 갱신
  }catch(e){
    panel.innerHTML='<div class="u-fs-xs u-accent">오류: '+escHtml(e?.message||String(e))+'</div>';
    panel.classList.add('show');
    btn.textContent='목차 확인';
  }
  btn.disabled=false;
}

// ════════════════════════════════════════════════════════
// ★ Phase 35: 일괄 변환 자동 사전 분석
//   파일을 넣으면 '목차 확인'을 누르지 않아도 파일마다 감지 상태 배지(준비 / 확인 필요 / 감지 실패)와 목록 요약
//   상태: B.analysis = { [idx]: {state, label, reason, main, total, autoPat?, presetLabel?} }  (_bStore 경유)
//     state: pending(대기) · running(분석 중) · ok · warn · fail · error(읽기 실패) · split(간격 분할) · idle(중단)
//   판정은 '목차 확인'(showBatchToc)과 같은 analyzeBatchText → 배지 = 확인 패널 = 실제 변환
//   파일을 하나씩 순서대로 읽고 원문은 보관하지 않음 (파일마다 yieldToMain — 화면 멈춤 방지)
// ════════════════════════════════════════════════════════

// 파일별 개별 패턴 우선, 없으면 공통 패턴 (startBatch의 B.patterns[i]||globalPat와 같은 우선순위)
function _batchPatternFor(i){
  return String((B.patterns||{})[i]||document.getElementById('batchPattern')?.value||'').trim();
}
// 실제 변환(startBatch)과 같은 감지 옵션
function _batchDetectOpts(){
  return {
    mergeParts:document.getElementById('optMergeParts')?.checked===true,
    strictContext:typeof getTocStrictContext==='function'?getTocStrictContext():true,
  };
}

// ★ Phase 36: 감지 결과에서 '왜 확인이 필요한지' 수집 (순수 함수 — DOM·상태 접근 없음)
//   누락 의심: 본편 화 번호 사슬의 빈 구간 (buildTocReview와 같은 기준) + 파일명 범위의 앞·뒤 빈 구간
//   번호 중복: 같은 화 번호가 두 번 이상 (같은 화 분할 '(1)/(2)'는 제외 — buildTocReview 기준)
function collectBatchNotes(items, range){
  const list=Array.isArray(items)?items:[];
  const rv=typeof buildTocReview==='function'?buildTocReview(list):{missing:[], dups:[]};
  const missing=(rv.missing||[]).map(m=>({from:m.from, to:m.to}));
  let lo=Infinity, hi=-Infinity;
  for(const it of list){
    if(!it||(it.kind!=null&&it.kind!=='ch')||!Number.isFinite(it.num)) continue;
    if(it.num<lo) lo=it.num;
    if(it.num>hi) hi=it.num;
  }
  if(range&&Number.isFinite(range.start)&&Number.isFinite(range.end)&&lo<=hi){
    if(lo>range.start) missing.unshift({from:range.start, to:Math.min(lo-1, range.end), edge:'head'});
    if(hi<range.end) missing.push({from:Math.max(hi+1, range.start), to:range.end, edge:'tail'});
  }
  const missCount=missing.reduce((n,m)=>n+(m.to-m.from+1),0);
  const dups=(rv.dups||[]).map(d=>d.num).filter(Number.isFinite).sort((a,b)=>a-b);
  return {missing, missCount, dups};
}
// 원인 → 짧은 문구 배열 ('누락 의심 2화 (47·210화)', '번호 중복 1건 (88화)') — 구간은 앞에서 3개까지
function formatBatchNotes(n){
  const out=[];
  if(n?.missCount>0){
    const seg=n.missing.slice(0,3).map(m=>m.from===m.to?String(m.from):m.from+'~'+m.to).join('·');
    const more=n.missing.length>3?` 외 ${n.missing.length-3}구간`:'';
    out.push(`누락 의심 ${n.missCount}화 (${seg}화${more})`);
  }
  if(n?.dups?.length){
    const more=n.dups.length>3?` 외 ${n.dups.length-3}건`:'';
    out.push(`번호 중복 ${n.dups.length}건 (${n.dups.slice(0,3).join('·')}화${more})`);
  }
  return out;
}

// 감지 결과 → 배지 판정 (순수 함수) — 기준은 이전 '목차 확인' 성공 조건 그대로
//   3개 미만 → 감지 실패 · 파일명 화수와 오차 5% 이내(화수 정보 없으면 3개 이상) → 준비 · 그 밖 → 확인 필요
function classifyBatchDetection({count=0, main=0, total=0, isGood=false}={}){
  if(count<3) return {state:'fail', label:'감지 실패', reason:'챕터를 감지하지 못했어요.', main, total,
    hint:total>0?`패턴을 고르거나 간격 분할(${total}화)을 쓰세요`:'패턴을 고르거나 간격 분할을 쓰세요'};
  if(!isGood){
    const pct=total>0?main/total*100:100;
    return {state:'warn', label:'확인 필요', reason:`본편 ${main}화 감지 (파일명 ${total}화 기준 ${pct.toFixed(1)}% — 오차 5% 초과)`, main, total};
  }
  return total>0
    ? {state:'ok', label:`${main}/${total}화`, reason:`본편 ${main}화 · 파일명 ${total}화와 오차 5% 이내`, main, total}
    : {state:'ok', label:`${main}화`, reason:`본편 ${main}화 감지 · 파일명에 화수 정보가 없어 개수만 확인했어요`, main, total};
}

// 파일 1개 감지·판정 (DOM·상태를 건드리지 않음) — showBatchToc·자동 사전 분석 공용
//   pat: 파일별 > 공통 정규식 (빈 값 = 자동 감지)
//   exactPreset이 있으면 호출자가 B.patterns[idx]에 저장해야 실제 변환도 같은 결과
function analyzeBatchText(text, fileName, pat, opts={}){
  const allLines=String(text??'').split('\n');
  const range=parseChapterRange(fileName);
  const totalCh=range?.total||0;
  const base={customPat:pat||'', range, mergeParts:opts.mergeParts===true, strictContext:opts.strictContext!==false};
  let det=detectToc(allLines, base);
  // ★ v3 이식: 자동 감지가 파일명 화수와 5% 넘게 어긋나면 화수가 정확히 같은 프리셋을 찾아 채택
  let exactPreset=null;
  if(!pat&&totalCh>0&&Math.abs(det.stats.main-totalCh)/totalCh>0.05){
    exactPreset=_findExactPreset(allLines, totalCh);
    if(exactPreset) det=detectToc(allLines,{...base, customPat:exactPreset.val});
  }
  const chapters=det.items.map(it=>({line:it.line,title:it.title}));
  const mainCnt=det.stats.main;
  const detectedPct=totalCh>0?mainCnt/totalCh*100:100;
  const exactMatch=totalCh>0&&mainCnt===totalCh;
  // 파일명 화수와 5% 이내면 성공 (화수 정보가 없으면 3개 이상 감지로 판단)
  const isGood=chapters.length>=3&&(totalCh===0||Math.abs(mainCnt-totalCh)/totalCh<=0.05);
  const verdict=classifyBatchDetection({count:chapters.length, main:mainCnt, total:totalCh, isGood});
  // ★ Phase 36: 원인(누락·중복)을 판정 설명과 화면 메모에 — 준비 판정이어도 누락이 있으면 알려 줌
  if(chapters.length>=3){
    const notes=formatBatchNotes(collectBatchNotes(det.items, det.stats?.range||parseChapterRange(fileName)));
    if(notes.length){ verdict.notes=notes; verdict.reason+=' · '+notes.join(' · '); }
  }
  if(exactPreset){
    verdict.autoPat=exactPreset.val;
    verdict.presetLabel=exactPreset.label;
    verdict.reason+=` · '${exactPreset.label}' 패턴 자동 적용`;
  }
  return {lines:allLines, totalCh, det, exactPreset, chapters, mainCnt, detectedPct, exactMatch, isGood,
    detectedName:exactPreset?exactPreset.label:det.name, verdict};
}

// 파일별 상태 목록 → 요약 수 (순수 함수) — 파일별로 지정한 간격 분할은 감지가 필요 없으므로 '준비'
function summarizeBatchAnalysis(states){
  const s={total:0, ready:0, issue:0, pending:0};
  (states||[]).forEach(st=>{
    s.total++;
    if(st==='ok'||st==='split') s.ready++;
    else if(st==='warn'||st==='fail'||st==='error') s.issue++;
    else if(st==='pending'||st==='running') s.pending++;
  });
  return s;
}
function batchSummaryText(s){
  if(!s?.total) return '';
  if(!s.issue&&!s.pending&&s.ready===s.total) return `파일 ${s.total}개 · 모두 준비됐어요`;
  const parts=[`파일 ${s.total}개`];
  if(s.pending) parts.push(`분석 중 ${s.pending}`);
  parts.push(`준비 ${s.ready}`);
  if(s.issue) parts.push(`확인 필요 ${s.issue}`);
  return parts.join(' · ');
}

const _batchQ={seq:0, queue:[], running:false};   // 분석 대기열 — seq가 바뀌면 진행 중이던 결과는 버림
let _batchIssueCursor=-1;                          // '확인 필요한 파일 보기'를 누를 때마다 다음 파일로

function _batchStateOf(i){
  if(_resolveBatchSplit(i)?.source==='file') return 'split';   // ★ Phase 43: 전역 토글은 감지 상태를 보여 줌
  return (B.analysis||{})[i]?.state||'idle';
}
function _setBatchAnalysis(i, v){
  const an={...(B.analysis||{})};
  an[i]=v;
  _bStore.set({analysis:an});
  _renderBatchCheck(i);
  _renderBatchSummary();
}

// 분석 예약 — reset이면 이전 대기열·진행 결과를 버리고 새로 시작 (새 파일 목록)
function queueBatchAnalysis(indices, {reset=false}={}){
  if(reset){ _batchQ.seq++; _batchQ.queue.length=0; _batchIssueCursor=-1; }
  if(_batchRunning) return;   // 변환 중에는 예약하지 않음 (변환 도중 파일 패턴이 바뀌지 않게)
  const files=B.txtFiles||[];
  const an={...(B.analysis||{})};
  (indices||[]).forEach(i=>{
    if(!files[i]) return;
    if(!_batchQ.queue.includes(i)) _batchQ.queue.push(i);
    an[i]={state:'pending'};
  });
  _bStore.set({analysis:an});
  files.forEach((_,i)=>_renderBatchCheck(i));
  _renderBatchSummary();
  _drainBatchAnalysis();
}

// 남은 분석 중단 — 일괄 변환 시작·목록 초기화 시
function cancelBatchAnalysis(){
  _batchQ.seq++;
  _batchQ.queue.length=0;
  const an={...(B.analysis||{})};
  let changed=false;
  Object.keys(an).forEach(k=>{
    if(an[k]?.state==='pending'||an[k]?.state==='running'){ an[k]={state:'idle'}; changed=true; }
  });
  if(changed){
    _bStore.set({analysis:an});
    (B.txtFiles||[]).forEach((_,i)=>_renderBatchCheck(i));
  }
  _renderBatchSummary();
}

// 대기열을 한 번에 하나씩 처리 (실행 루프는 1개만 — 진행 중 새 예약도 같은 루프가 이어서 처리)
async function _drainBatchAnalysis(){
  if(_batchQ.running) return;
  _batchQ.running=true;
  try{
    while(_batchQ.queue.length){
      const i=_batchQ.queue.shift();
      const seq=_batchQ.seq;
      const file=(B.txtFiles||[])[i];
      if(!file) continue;
      if(_resolveBatchSplit(i)?.source==='file'){ _setBatchAnalysis(i,{state:'split'}); continue; }
      _setBatchAnalysis(i,{state:'running'});
      await yieldToMain();
      let v;
      try{
        const text=await fileToText(file);
        if(seq!==_batchQ.seq) continue;
        const pat=_batchPatternFor(i);
        const r=analyzeBatchText(text, file.name, pat, _batchDetectOpts());
        if(seq!==_batchQ.seq) continue;
        if(r.exactPreset) B.patterns[i]=r.exactPreset.val;   // '목차 확인'과 같은 채택 → 실제 변환도 같은 결과
        v=r.verdict;
      }catch(e){
        v={state:'error', label:'읽기 실패', reason:'파일을 읽지 못했어요: '+(e?.message||String(e))};
      }
      if(seq!==_batchQ.seq) continue;
      _setBatchAnalysis(i,v);
      await yieldToMain();
    }
  }finally{
    _batchQ.running=false;
  }
}

// 파일별 배지 — 글자(상태 이름)로 의미를 전달하고 색은 보조
function _renderBatchCheck(i){
  _renderBatchModeBadge(i);   // ★ Phase 43: 판정이 바뀌면 방식 배지도 함께
  const el=document.getElementById('bchk_'+i);
  if(!el) return;
  const st=_batchStateOf(i);
  const a=(B.analysis||{})[i]||{};
  const label=st==='pending'?'분석 대기':st==='running'?'분석 중…':(a.label||'');
  const noteEl=document.getElementById('bnote_'+i);
  // ★ Phase 38: '확인 필요만' 필터용 — 항목 className은 변환 상태(running/done/error)가 쓰므로 data 속성으로
  const item=document.getElementById('bi_'+i);
  if(item) item.dataset.issue=['warn','fail','error'].includes(st)?'1':'0';
  if(st==='idle'||st==='split'||!label){ setShown(el,false); setShown(noteEl,false); return; }
  const ic={ok:'check', warn:'alert', fail:'x-circle', error:'x-circle'}[st]||'';
  el.dataset.state=st;
  el.innerHTML=(ic?icon(ic):'')+'<span>'+escHtml(label)+'</span>';  // safe-html: icon()은 고정 SVG, 문구는 escHtml
  el.title=a.reason||'';
  // ★ Phase 36: 이유를 마우스 오버(title) 없이도 보이게 — 배지 아래 한 줄 (모바일 대응)
  const note=batchNoteText(st, a, _resolveBatchSplit(i)?.source==='global');
  if(noteEl){
    noteEl.textContent=note;
    noteEl.dataset.state=st;
    setShown(noteEl, !!note);
  }
  // 메모 줄이 보이면 같은 문장을 배지에서 두 번 읽지 않게
  el.setAttribute('aria-label', note||!a.reason?label:label+' — '+a.reason);
  setShown(el,true);
}
// 배지 아래 메모 — 확인 필요·실패·읽기 실패는 항상, 준비는 누락·중복이 있을 때만
//   fallback: 전역 간격 분할이 켜져 있어 그대로 변환하면 간격 분할로 나뉘는 파일
function batchNoteText(st, a, fallback=false){
  if(!a) return '';
  if(fallback&&(st==='warn'||st==='fail')) return [a.reason, '그대로 두면 간격 분할로 변환돼요'].filter(Boolean).join(' — ');
  if(st==='warn'||st==='error') return a.reason||'';
  if(st==='fail') return [a.reason, a.hint].filter(Boolean).join(' — ');
  if(st==='ok'&&a.notes?.length) return a.notes.join(' · ');
  return '';
}

// 목록 위 요약 한 줄 + '확인 필요한 파일 보기' (마크업: index.html #batchSummary)
let _batchPatternBound=false;
function _bindBatchPatternChange(){
  if(_batchPatternBound) return;
  const inp=document.getElementById('batchPattern');
  if(!inp) return;
  // 공통 정규식이 바뀌면 파일별로 직접 정한 패턴이 없는 파일만 다시 분석
  inp.addEventListener('change', _onBatchPatternChange);
  inp.addEventListener('input', _renderBatchOptionsInfo);   // ★ Phase 38
  document.getElementById('batchItalic')?.addEventListener('change', _renderBatchOptionsInfo);
  _batchPatternBound=true;
}
function _renderBatchSummary(){
  _bindBatchPatternChange();
  const box=document.getElementById('batchSummary');
  if(!box) return;
  const files=B.txtFiles||[];
  const s=summarizeBatchAnalysis(files.map((_,i)=>_batchStateOf(i)));
  const text=batchSummaryText(s);
  const t=document.getElementById('batchSummaryText');
  if(t&&t.textContent!==text) t.textContent=text;
  setShown(document.getElementById('batchIssueBtn'), s.issue>0);
  setShown(box, !!text&&(s.ready+s.issue+s.pending)>0);
  // ★ Phase 38: '확인 필요만' — 문제 파일과 준비 파일이 섞여 있을 때만. 문제가 없어지면 필터도 풂
  const fb=document.getElementById('batchFilterBtn');
  const canFilter=s.issue>0&&s.ready>0;
  if(!canFilter&&_batchIssueFilter) _setBatchIssueFilter(false);
  setShown(fb, canFilter||_batchIssueFilter);
  _renderBatchBottomBar(s);
  // ★ Phase 39: 표지 없는 파일이 있으면 '표지 없는 N개 찾기' (공통 표지가 있으면 모두 표지가 있음)
  const cb=document.getElementById('batchCoverBtn');
  if(cb){
    const n=files.length?batchMissingCoverIdx().length:0;
    if(n){ const t=`표지 없는 ${n}개 찾기`; if(cb.textContent!==t) cb.textContent=t; }
    setShown(cb, n>0);
  }
  _renderBatchBookButtons();   // ★ Phase 57
}

// ★ Phase 38: 하단 바 — 무엇이 변환될지 (파일 수 · 분석 중 · 준비 · 확인 필요)
//   epubCount: EPUB 검수 목록 파일 수 (★ EPUB 검수 — TXT 없이 EPUB만 있어도 변환 가능)
function batchBottomStatus(s, epubCount=0){
  const total=(s?.total||0)+epubCount;
  if(!total) return {text:'파일 없음', tone:'none', btn:'일괄 변환 시작'};
  const parts=[];
  if(s?.pending) parts.push(`분석 중 ${s.pending}`);
  if(s?.ready) parts.push(`준비 ${s.ready}`);
  if(s?.issue) parts.push(`확인 필요 ${s.issue}`);
  if(epubCount) parts.push(`EPUB 검수 ${epubCount}`);
  return {text:parts.join(' · ')||`파일 ${total}개`, tone:s?.issue?'':s?.pending?'':'ok', btn:`${total}개 변환 시작`};
}
function _renderBatchBottomBar(s){
  const v=batchBottomStatus(s, (B.epubFiles||[]).length);
  const st=document.getElementById('btmBatchStatus');
  if(st){
    if(st.textContent!==v.text) st.textContent=v.text;
    st.classList.toggle('none', v.tone==='none');
    st.classList.toggle('ok', v.tone==='ok');
  }
  const btn=document.getElementById('batchStartBtn');
  if(btn&&btn.textContent!==v.btn) btn.textContent=v.btn;
}

// ★ Phase 38: '확인 필요만' 보기 — 목록에서 준비 파일을 잠시 숨김 (변환 대상은 그대로)
let _batchIssueFilter=false;
function _setBatchIssueFilter(on){
  _batchIssueFilter=!!on;
  document.getElementById('batchList')?.classList.toggle('batch-list-issues', _batchIssueFilter);
  const fb=document.getElementById('batchFilterBtn');
  if(fb){
    fb.setAttribute('aria-pressed', String(_batchIssueFilter));
    fb.textContent=_batchIssueFilter?'모두 보기':'확인 필요만';
  }
}
function toggleBatchIssueFilter(){
  _setBatchIssueFilter(!_batchIssueFilter);
  _renderBatchSummary();
}

// ★ Phase 38: 접힌 '표지 · 공통 설정' 줄에 지금 상태 요약 — 열지 않아도 무엇이 적용될지
let _batchOptionsAutoClosed=false;
function batchOptionsInfoText({files=0, covers=0, pattern='', italic=true, split=false, spell}={}){
  const parts=[];
  if(files) parts.push(`표지 ${covers}/${files}`);
  parts.push(split?'목차 자동(안 맞으면 간격 분할)':pattern?'정규식 지정':'정규식 자동');
  parts.push(italic?'이탤릭 켬':'이탤릭 끔');
  if(typeof spell==='boolean') parts.push(spell?'맞춤법 켬':'맞춤법 끔');   // ★ Phase 43
  return parts.join(' · ');
}
function _renderBatchOptionsInfo(){
  const el=document.getElementById('batchOptionsInfo');
  if(!el) return;
  const files=B.txtFiles||[];
  const covers=files.filter(f=>{const stem=f.name.replace(/\.txt$/i,''); return !!(B.coverMap?.[stem]||findFuzzyCover(stem)||B.urlCoverFile);}).length;
  const text=batchOptionsInfoText({
    files:files.length, covers,
    pattern:document.getElementById('batchPattern')?.value.trim()||'',
    italic:document.getElementById('batchItalic')?.checked!==false,
    split:!!B.batchSplit?.enabled,
    spell:B.spellFix!==false,
  });
  if(el.textContent!==text) el.textContent=text;
}

function _onBatchPatternChange(){
  const files=B.txtFiles||[];
  if(!files.length||_batchRunning) return;
  const an=B.analysis||{};
  const idxs=[];
  files.forEach((_,i)=>{
    const a=an[i];
    // 자동으로 채택한 프리셋(사용자가 고른 것 아님)은 공통 정규식에 자리를 내줌
    if(a?.autoPat&&B.patterns[i]===a.autoPat){ delete B.patterns[i]; delete _batchPresetChecks[i]; }
    if(B.patterns[i]) return;
    idxs.push(i);
    // 열려 있던 확인 패널은 이전 패턴 기준이므로 닫음
    document.getElementById('btp_'+i)?.classList.remove('show');
    const b=document.querySelector('#bi_'+i+' .batch-toc-btn');
    if(b) b.textContent='목차 확인';
  });
  queueBatchAnalysis(idxs);
}

// '확인 필요한 파일 보기' — 다음 문제 파일로 이동해 확인 패널을 펼침 (누를 때마다 다음 파일)
function focusBatchIssue(){
  const files=B.txtFiles||[];
  const issues=files.map((_,i)=>i).filter(i=>['warn','fail','error'].includes(_batchStateOf(i)));
  if(!issues.length) return;
  const idx=issues.find(i=>i>_batchIssueCursor)??issues[0];
  _batchIssueCursor=idx;
  document.getElementById('bi_'+idx)?.scrollIntoView({behavior:'smooth', block:'center'});
  const panel=document.getElementById('btp_'+idx);
  const btn=document.querySelector('#bi_'+idx+' .batch-toc-btn');
  if(btn&&!panel?.classList.contains('show')) showBatchToc(idx, btn);
  btn?.focus({preventScroll:true});
}

// ════════════════════════════════════════════════════════
// ★ Phase 37: 확인 패널 — 문제 있는 줄 먼저 보여 주기 · 줄을 눌러 패턴 만들기
//   놓친 줄 후보: 누락 구간(collectBatchNotes) 안의 짧은 줄 중 그 번호가 든 줄 → 누르면 지금 패턴에 '더하기'
//   제목 후보: 감지가 부족할 때 앞이나 뒤가 빈 줄인 짧은 숫자 줄을 모양별로 묶어 3개 이상 반복되는 것 → 누르면 '바꾸기'
//   본문일 수 있는 줄: 감지된 제목 중 60자 넘거나 문장처럼 끝나는 줄 (정보만)
//   적용은 결과가 좋아질 때만 (바꾸기: 3개 이상 · 더하기: 본편 화수 증가) — 아니면 그대로 두고 알려 줌
// ════════════════════════════════════════════════════════
const _batchPanelCtx={};   // idx → {base: 지금 쓰는 패턴(직접·공통·자동 감지 정규식), main: 지금 본편 화수}

const _SENT_END_RX=/[다요죠까][.!?…]?["”’]?$|[.!?…]["”’]$/;
function findBatchLineIssues(lines, det, range, opts={}){
  const L=Array.isArray(lines)?lines:[];
  const items=Array.isArray(det?.items)?det.items:[];
  const max=opts.max||4;
  const detected=new Set(items.map(it=>it.line));
  const blank=j=>j<0||j>=L.length||!String(L[j]??'').trim();
  const out={suspects:[], misses:[], candidates:[]};
  // 1) 본문일 수 있는 줄 — 감지된 본편 제목 중
  for(const it of items){
    if(out.suspects.length>=3) break;
    if(it.kind!=null&&it.kind!=='ch') continue;
    const t=String(it.title||'').trim();
    if(t.length>60) out.suspects.push({line:it.line, text:t, why:'긴 제목 — 본문일 수 있음'});
    else if(t.length>8&&_SENT_END_RX.test(t)) out.suspects.push({line:it.line, text:t, why:'문장처럼 끝남'});
  }
  // 2) 놓친 줄 후보 — 누락 구간 사이(앞 화 제목 줄 ~ 뒤 화 제목 줄)에서 그 번호가 든 짧은 줄
  const chs=items.filter(it=>(it.kind==null||it.kind==='ch')&&Number.isFinite(it.num)).sort((a,b)=>a.line-b.line);
  const notes=collectBatchNotes(items, range);
  for(const seg of notes.missing){
    if(out.misses.length>=max) break;
    const want=new Set();
    for(let n=seg.from;n<=seg.to&&want.size<20;n++) want.add(n);
    let prevLine=0, nextLine=L.length+1;
    for(const it of chs){
      if(it.num<seg.from&&it.line>prevLine) prevLine=it.line;
      if(it.num>seg.to&&it.line<nextLine) nextLine=it.line;
    }
    if(nextLine<=prevLine) nextLine=L.length+1;
    for(let k=prevLine;k<nextLine-1&&k<L.length&&out.misses.length<max;k++){
      if(detected.has(k+1)) continue;
      const t=String(L[k]??'').trim();
      if(!t||t.length>40||_SENT_END_RX.test(t)) continue;
      const nm=/(?:^|\D)(\d{1,5})(?!\d)/.exec(t);
      const n=nm?parseInt(nm[1],10):NaN;
      if(!want.has(n)) continue;
      if(!(blank(k-1)||blank(k+1)||/^\D{0,3}\d/.test(t))) continue;
      out.misses.push({line:k+1, text:t, why:n+'화 자리', num:n});
      want.delete(n);
    }
  }
  // 3) 제목 후보 — 같은 모양(번호 앞뒤 기호)이 3번 이상, 서로 떨어져 반복되는 짧은 숫자 줄
  //    붙어 있는 줄(번호 목록 '1. 검'·카운트다운)은 세지 않고, 이미 감지된 제목과 같은 모양도 제외
  if(opts.candidates){
    const shapeKey=t=>{
      const m=/^(\D{0,6})(\d+)(\s*[^\s\dA-Za-z가-힣]{0,3}\s*(?:화|장|편|회|話|章|回|권|부)?[^\s\dA-Za-z가-힣]{0,3})/.exec(t);
      return m?(m[1]+'0'+m[3]).replace(/\s+/g,' ').trim():'';
    };
    const known=new Set(items.map(it=>shapeKey(String(it.title||'').trim())).filter(Boolean));
    const groups=new Map();
    for(let k=0;k<L.length;k++){
      if(detected.has(k+1)) continue;
      const t=String(L[k]??'').trim();
      if(!t||t.length>40||!/\d/.test(t)||_SENT_END_RX.test(t)) continue;
      if(!(blank(k-1)||blank(k+1))) continue;
      const key=shapeKey(t);
      if(!key||known.has(key)) continue;
      // 바로 위·아래(빈 줄 1개 건너)에 같은 모양이 있으면 번호 목록·카운트다운 — 제목 아님
      let listy=false;
      for(const j of [k-2,k-1,k+1,k+2]){
        if(j<0||j>=L.length||j===k) continue;
        const u=String(L[j]??'').trim();
        if(u&&shapeKey(u)===key){ listy=true; break; }
      }
      if(listy) continue;
      const g=groups.get(key);
      if(!g){ groups.set(key,{line:k+1, text:t, count:1, last:k}); continue; }
      if(k-g.last>5) g.count++;
      g.last=k;
    }
    [...groups.values()].filter(g=>g.count>=3).sort((a,b)=>b.count-a.count||a.line-b.line).slice(0,3)
      .forEach(g=>out.candidates.push({line:g.line, text:g.text, why:`같은 모양 ${g.count}줄`}));
  }
  return out;
}

// 예시 줄 → 정규식: 자주 쓰는 형식은 기존 추론(guessPatternFromExample), 그 밖은 번호 앞뒤 모양 그대로
function patternFromLine(line){
  const t=String(line??'').trim();
  if(!t) return null;
  const g=typeof guessPatternFromExample==='function'?guessPatternFromExample(t):null;
  if(g) return g;
  return patternFromLineShape(t);
}
//   '◈ 7 ◈' → ^◈\s*\d+\s*◈\s*$ · 'S#7 만남' → ^S#\s*\d+(?:\s*.+)?$ · '7 시작의 장' → ^\d+\s+.+$
//   '3년이 지났다'처럼 숫자 바로 뒤에 글자가 붙는 줄 · 앞에 단어가 있는 줄은 만들지 않음 (본문까지 잡힘)
function patternFromLineShape(line){
  const t=String(line??'').trim();
  if(!t||t.length>60) return null;
  const m=/\d+/.exec(t);
  if(!m) return null;
  const pre=t.slice(0,m.index), post=t.slice(m.index+m[0].length);
  if(pre.length>8||/[가-힣]{2,}|[A-Za-z]{4,}/.test(pre)) return null;
  const suf=(/^\s*[^\s\dA-Za-z가-힣]{0,3}\s*(?:화|장|편|회|話|章|回|권|부)?\s*[^\s\dA-Za-z가-힣]{0,3}/.exec(post)||[''])[0];
  const rest=post.slice(suf.length);
  if(!pre.trim()&&!suf.trim()&&rest&&!/^\s/.test(post)) return null;
  const part=x=>x.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s*');
  let rx='^'+(pre.trim()?part(pre)+'\\s*':'')+'\\d+'+(suf.trim()?'\\s*'+part(suf):'');
  rx+=rest.trim()?(suf.trim()?'(?:\\s*.+)?$':'\\s+.+$'):'\\s*$';
  try{ new RegExp(rx,'i'); return rx; }catch(e){ return null; }
}

// '바꾸기' 적용 조건 — 3개 이상 잡히고, 판정이 지금보다 나을 때만 (준비 파일은 준비 유지가 아니면 거절)
function batchVerdictImproves(prev, next, count){
  if(count<3) return false;
  const rank={fail:0, error:0, warn:1, ok:2};
  return (rank[next]??0)>(rank[prev]??0)||(prev==='ok'&&next==='ok');
}

// 확인할 줄 구역 (DOM) — 문구는 모두 textContent
function _buildBatchIssueSection(idx, issues){
  const rows=[
    ...(issues?.misses||[]).map(x=>({...x, mode:'add', act:'패턴에 더하기'})),
    ...(issues?.candidates||[]).map(x=>({...x, mode:'replace', act:'이 모양으로'})),
    ...(issues?.suspects||[]).map(x=>({...x, mode:'', act:''})),
  ];
  if(!rows.length) return null;
  const sec=document.createElement('div');
  sec.className='batch-issue-sec';
  const head=document.createElement('div');
  head.className='batch-issue-head';
  head.textContent='확인할 줄';
  if(rows.some(r=>r.mode)){
    const hint=document.createElement('span');
    hint.className='batch-issue-hint';
    hint.textContent='줄을 누르면 그 모양으로 패턴을 만들어 적용해요';
    head.append(' ', hint);
  }
  sec.appendChild(head);
  rows.forEach(r=>{
    const row=document.createElement(r.mode?'button':'div');
    row.className='batch-line-row';
    if(r.mode){
      row.type='button';
      row.dataset.action='batchLinePattern';
      row.dataset.idx=String(idx);
      row.dataset.line=String(r.line);
      row.dataset.mode=r.mode;
      row.setAttribute('aria-label', `${r.line}줄 '${r.text}' — ${r.why} · ${r.act}`);
    }
    const num=document.createElement('span'); num.className='batch-toc-num'; num.textContent=r.line+'줄';
    const txt=document.createElement('span'); txt.className='batch-toc-title'; txt.textContent=r.text;
    const tag=document.createElement('span'); tag.className='batch-line-tag'; tag.textContent=r.act?r.why+' · '+r.act:r.why;
    row.append(num, txt, tag);
    sec.appendChild(row);
  });
  return sec;
}

// 줄을 눌러 패턴 만들기 — 결과가 좋아질 때만 이 파일 패턴으로 적용 (체크 상자 '적용'과 같은 경로)
async function batchLinePattern(idx, line, mode){
  const text=(B.sampleTexts||{})[idx], file=(B.txtFiles||[])[idx];
  if(!text||!file) return;
  const raw=String(text.split('\n')[line-1]??'').trim();
  const pat=patternFromLine(raw);
  const short=raw.length>20?raw.slice(0,20)+'…':raw;
  if(!pat){ Toast.warn(`'${escHtml(short)}' 줄로는 패턴을 만들지 못했어요 — 패턴 변경에서 직접 입력해 주세요.`); return; }
  const ctx=_batchPanelCtx[idx]||{};
  const next=mode==='add'&&ctx.base?'(?:'+ctx.base+'|'+pat+')':pat;
  try{ new RegExp(next,'i'); }catch(e){ Toast.warn('정규식을 합치지 못했어요: '+escHtml(e.message)); return; }
  const r=analyzeBatchText(text, file.name, next, _batchDetectOpts());
  if(mode==='add'&&!(r.mainCnt>(ctx.main||0))){
    Toast.warn(`'${escHtml(short)}' 모양을 더해도 본편 화수가 늘지 않아 적용하지 않았어요.`); return;
  }
  if(mode!=='add'&&!batchVerdictImproves((B.analysis||{})[idx]?.state, r.verdict.state, r.chapters.length)){
    Toast.warn(`'${escHtml(short)}' 모양으로는 ${r.chapters.length<3?'챕터가 '+r.chapters.length+'개만 잡혀':'판정이 나아지지 않아'} 적용하지 않았어요.`); return;
  }
  const directEl=document.getElementById('bpat_direct_'+idx);
  if(directEl){
    directEl.value=next;
    directEl.dataset.typed='1';   // 체크 상자 조합이 아님 — 다시 열 때 체크를 복원하지 않음
    await confirmBatchPreset(idx);
  } else {
    B.patterns[idx]=next;
    const b=document.querySelector('#bi_'+idx+' .batch-toc-btn');
    document.getElementById('btp_'+idx)?.classList.remove('show');
    if(b) await showBatchToc(idx, b);
  }
  Toast.success(`'${escHtml(short)}' 모양을 ${mode==='add'?'지금 패턴에 더했어요':'이 파일 패턴으로 정했어요'} — ${escHtml(r.verdict.label)}`, 3500);
}

// ════════════════════════════════════════════════════════
// ★ Phase 39: 일괄 변환 편의 — 제목·작가 정리·직접 고치기 · 표지 없는 파일 차례로 찾기 · 실패만 다시 · 완료 알림
// ════════════════════════════════════════════════════════

// 제목에서 회차·권수·완결 표기를 걷어 냄 — 표지·책 정보 검색어용 (변환 제목은 파일명 그대로)
//   ★ Phase 57: '1-325 완결'뿐 아니라 '325화' · '3권' · '225 완' · '-168' · '1-200화 (完) [현판] 2026.03.26'까지
//     (실제 파일명 2,977개로 맞춤). 본제목 숫자('2-3반' · '나노머신 1991' · 'F-22')는 그대로
//   글자가 하나도 남지 않으면 원래 값 (제목을 지우지 않음)
function cleanBatchTitle(t){
  const before=String(t??'').normalize('NFC').trim();
  const DONE='(?:완결|완(?![가-힣])|완(?=외)|完)';
  let s=before.replace(/_/g,' ').replace(/^E-(?!스포츠|북|메일)(?=\S)/,'');
  // 띄어쓰기 대신 '-'를 쓴 이름
  if(!/\s/.test(s)&&s.split('-').length>2) s=s.replace(/-/g,(m,i)=>/\d/.test(s[i-1]||'')&&/\d/.test(s[i+1]||'')?m:' ');
  // ★ Phase 67: 괄호가 빠진 성인 표시 '19 제목' · '19_제목' ('19금 …' · '19 세기 …'는 본제목)
  s=s.replace(/^19\s+(?!\d|완|完|(?:세기|살|세|금|번|년|월|일|명|개|층|회차?)(?![가-힣]{2}))(?=.*[가-힣a-z]{2})/i,'');
  // 앞 꼬리표 '[완결] 제목' · '[19][필명] 제목'
  s=s.replace(/^(?:\s*(?:\[[^\]]{1,20}\]|[(【](?:완결?|完|연재중?|성인소설|19금?)[)】]))+\s*(?=\S)/,'');
  const cut=i=>{ const h=s.slice(0,i).replace(/[\s([【\-~·:,+＋]+$/,''); if(h) s=h; return !!h; };
  // ① 범위 '1-325' — 뒤에 오는 것은 모두 회차·완결 표시. 본제목 숫자('2-3반' · '18-19세기')는 뒤에 다른 낱말이 붙음
  let ranged=false;
  const R=/(\d{1,4})\s*[화권부]?\s*[-~–]\s*(\d{1,4})(?:\s*(?:[화권부장편]|회(?!차)))?(?![\d가-힣]|[a-z])|(\d{1,4})\s*[화권부]?\s*[-~–]\s*(\d{1,4})\s*[화권부장편]?(?=\s*(?:완|외|본편|에필|후기))/gi;
  for(let m;(m=R.exec(s));){
    const a=+(m[1]??m[3]), b=+(m[2]??m[4]), p=s[m.index-1]||' ', rest=s.slice(m.index+m[0].length);
    if(b<=a||/[\d,]/.test(p)||(!/[\s([【\-~]/.test(p)&&a>1)) continue;
    if(b<10&&!/[화권부]/.test(m[0])&&!/^\s*(?:$|[([]?\s*(?:완|完|연))/.test(rest)) continue;
    if(cut(m.index)){ ranged=true; break; }
    if(/[가-힣a-z]/i.test(rest)&&!/^\s*[)\]】]?\s*(?:완|完|연재)/.test(rest)) s=rest.replace(/^[\s)\]】]+/,'');   // '1-100 제목'
    break;
  }
  if(!ranged){
    // ② 번호 하나 — '325화' · '225 완' · '200(完)' · '-168' · '~402 [完]' · '3권' (연도는 그대로)
    const n=s.search(new RegExp('(?:\\s|[-~])\\s*(?:본편?\\s*|총\\s*|전\\s*|제\\s*)?\\d{1,4}\\s*(?:(?:화|권)(?=\\s*(?:$|[,([+＋]|완|完|미완|연재|외전|본편|후기|에필))|외\\d|\\+?[화권]?\\s*[(\\[]?\\s*(?:외\\s*)?'+DONE+')'));
    if(n>0) cut(n);
    else s=s.replace(/\s*\[\d+\]\+?\s*20\d\d$/,'').replace(/([가-힣)])[-~]\d{2,4}(?:\s*\[[^\]]*\])?$/,'$1')
      .replace(/\s+(?!19\d\d$|20\d\d$)\d{3,4}$/,'');
  }
  // ③ 끝에 남은 표시 — 완결·외전 포함·[합본]·(edit) ('[개정판]'은 다른 판이라 남김)
  for(let p='';p!==s;){ p=s;
    const k=s.replace(/\s*\[(?!개정)[^\]]{1,20}\]$/,'')
      .replace(/\s*[(【](?:완결?|完|연재중?|미완|edit|renewal|텍본|[^)】]*(?:완결|외전|에필|후기|번역|完)[^)】]*)[)】]$/i,'')
      .replace(/\s*完$|완외포$/,'').replace(/\s(?:완결|완|연재중|연중|미완|외전|외포|본편|에필)(?:\s*포함)?$/,'').replace(/\s1부$/,'')
      .replace(/[\s\-·:~,]+$/,'');
    if(k) s=k;
  }
  s=s.replace(/\s{2,}/g,' ').replace(/^[\s\-·:]+/,'').trim();
  return s||before;
}
// 파일명 → 기본 제목·작가 ('[작가] 제목' · '제목@작가' — 기존 규칙 그대로)
//   ★ 변환 제목(title)은 파일명 그대로 — 범위·완결·연재중 표기를 남겨 몇 화까지인지·완결인지 보이게
//     (Phase 39는 변환 제목에서도 걷어 냈음 → 되돌림). 정리한 제목은 표지 검색어(searchTitle)에만
function batchMetaFromName(name){
  const stem=String(name??'').replace(/\.txt$/i,'');
  let title=stem, author='';
  let m=stem.match(/^\[(.+?)\]\s*(.+)$/);
  if(m){ author=m[1].trim(); title=m[2].trim(); }
  else{ m=stem.match(/^(.+?)\s*@\s*(.+)$/); if(m){ title=m[1].trim(); author=m[2].trim(); } }
  // '[완결] 제목'·'제목@연재중'은 작가가 아님 — 상태 표기를 지우지 않고 제목에 그대로 둠
  //   ★ Phase 57: '[공금]'·'[무협소설]'·'[19]' 같은 꼬리표도 작가가 아님
  if(/^(?:완결?|完|연재중?|미완|공금|합본|텍본|번역|개정판|\d+금?|19N|현판|로판|판타지|(?:선협|무협|고수위)(?:[.·,].*|소설)?)$/.test(author)){ author=''; title=stem.trim(); }
  return {title, author, searchTitle:cleanBatchTitle(title)};
}
// 실제 변환에 쓸 제목·작가 — 직접 고친 값 우선, 제목을 비우면 기본값 (작가는 비워 둘 수 있음)
//   searchTitle: 표지 검색어 — 지금 제목에서 범위·완결 표기만 걷어 냄
function _batchMetaFor(i){
  const d=batchMetaFromName((B.txtFiles||[])[i]?.name);
  const o=(B.meta||{})[i]||{};
  const title=String(o.title??'').trim()||d.title;
  return {title, author:o.author!=null?String(o.author).trim():d.author, searchTitle:cleanBatchTitle(title)};
}
function setBatchMeta(el){
  const i=parseInt(el?.dataset?.idx,10), key=el?.dataset?.field;
  if(!(B.txtFiles||[])[i]||(key!=='title'&&key!=='author')) return;
  const meta={...(B.meta||{})};
  meta[i]={...(meta[i]||{}), [key]:el.value};
  _bStore.set({meta});
}
// 같은 제목이 둘이면 ZIP 안 파일 이름이 겹치지 않게 ' (2)'
function batchEpubName(title, idx, results){
  const base=String(title||'제목 없음').replace(/[\\/:*?"<>|]/g,'_');
  const taken=new Set((results||[]).filter(r=>r.idx!==idx).map(r=>r.name));
  let name=base+'.epub', n=2;
  while(taken.has(name)) name=`${base} (${n++}).epub`;
  return name;
}
function batchResultText(ok, failed, all){
  return failed?`${ok}개 epub 생성 · 실패 ${failed}개 (파일 ${all}개)`:`${ok}개 epub 생성 완료`;
}

// ── 표지 ──
// 표지가 없는 파일 (파일별 지정 · 이름 유사 매핑 · 공통 표지 모두 없음)
function batchMissingCoverIdx(){
  return (B.txtFiles||[]).map((_,i)=>i).filter(i=>{
    const stem=B.txtFiles[i].name.replace(/\.txt$/i,'');
    return !((B.coverMap||{})[stem]||findFuzzyCover(stem)||B.urlCoverFile);
  });
}
let _batchCoverTarget=null;   // 표지 검색 결과를 받을 파일 인덱스 (null = 공통 표지)
let _batchCoverQueue=[], _batchCoverTotal=0, _batchCoverLast=-1;
// '표지 없는 N개 찾기' — 표지 검색 창을 파일 제목으로 차례로 엶. 고르면 그 파일 표지로 넣고 다음 파일로
//   창을 닫으면 멈춤 — 다시 누르면 마지막으로 본 파일 다음부터
function findMissingBatchCovers(){
  const miss=batchMissingCoverIdx();
  if(!miss.length){ Toast.info('표지가 없는 파일이 없어요.'); return; }
  _batchCoverQueue=[...miss.filter(i=>i>_batchCoverLast), ...miss.filter(i=>i<=_batchCoverLast)];
  _batchCoverTotal=miss.length;
  _openNextBatchCover();
}
function _openNextBatchCover(){
  const i=_batchCoverQueue.shift();
  if(i==null||!(B.txtFiles||[])[i]){ _batchCoverTarget=null; return; }
  _batchCoverTarget=i;
  _batchCoverLast=i;
  const pos=_batchCoverTotal-_batchCoverQueue.length;
  const title=_batchMetaFor(i).searchTitle;   // 검색어만 범위·완결 표기 없이
  if(typeof openCoverSearchModal==='function'){
    openCoverSearchModal('batch', {query:title, label:`표지 찾기 ${pos}/${_batchCoverTotal}`});
  }
}
// 공통 '표지 검색' 버튼으로 열면 공통 표지 (cover-search.js가 호출)
window.clearBatchCoverTarget=function(){ _batchCoverTarget=null; _batchCoverQueue=[]; };
// ★ Phase 55: 표지를 고른 작품의 작가·장르·소개도 그 파일에 — 직접 고쳤거나 파일명에 있던 작가는 그대로
//   loading: 노벨피아처럼 작품 페이지를 더 읽는 곳 (표지 적용과 따로 끝남)
window.setBatchBookInfo=async function(item, loading){
  const i=_batchCoverTarget, f=i!=null?(B.txtFiles||[])[i]:null;
  if(!f) return;   // 공통 표지는 여러 작품에 쓰이므로 책 정보를 넣지 않음
  const info=(await loading)||item;
  if((B.txtFiles||[])[i]!==f) return;   // 그사이 파일 목록이 바뀜
  _applyBatchBook(i, info);
};

// ── ★ Phase 57·58: 책 정보 한꺼번에 찾기 (TXT 목록 · EPUB 목록) ──
//   제목(·작가)이 확실한 작품만 자동으로 넣고, 애매하거나 못 찾은 파일은 검색 창에서 직접 고름. 표지는 건드리지 않음
//   own = B.meta[i](TXT) · B.epubMeta[i](EPUB)
//   own.book: {state, source, author(자동으로 넣은 작가)} · own.cur: EPUB에 이미 있는 값(비어 있는 칸만 채움)
//     state: busy · ok 찾음 · pick 애매 · none 없음 · error 응답 없음 · (EPUB) saved 저장됨 · full 이미 있음 · bad 읽기 실패
const _BOOK_LISTS={
  txt:{files:()=>B.txtFiles||[], key:'meta', item:'bi_', row:'bbook_', list:'batchList', only:'batchBookOnlyBtn', find:'batchBookBtn', pick:'batchBookPickBtn'},
  epub:{files:()=>B.epubFiles||[], key:'epubMeta', item:'be_', row:'bebook_', list:'batchEpubList', only:'epubBookOnlyBtn', find:'epubBookBtn', pick:'epubBookPickBtn', save:'epubBookSaveBtn'},
};
function _bookOwns(kind){ const k=_BOOK_LISTS[kind], m=B[k.key]||{}; return k.files().map((_,i)=>m[i]); }
function _bookTitleOf(kind, i){
  if(kind==='txt') return _batchMetaFor(i);
  const d=batchMetaFromName(String(B.epubFiles[i]?.name||'').replace(/\.epub$/i,''));
  return {...d, author:(B.epubMeta||{})[i]?.cur?.author||d.author};
}
function mergeBatchBook(own, curAuthor, info){
  const out={...own, desc:own.cur?.desc?'':info.desc||'', genres:own.cur?.genres?.length?[]:info.genres||[]};
  const auto=own.book?.author||'';
  out.book={state:'ok', source:info.source||'', author:auto};
  const blank=own.cur?!own.cur.author:!curAuthor||curAuthor===auto;
  if(info.author&&blank) out.author=out.book.author=info.author;
  if(own.cur&&!own.cur.sale&&!out.author&&!out.genres.length&&!out.desc) out.book.state='same';   // ★ Phase 62: 더 채울 것이 없음
  return out;
}
function batchBookLine(own){
  const b=own?.book; if(!b) return '';
  if(b.state==='ok'||b.state==='saved') return (b.state==='saved'?'저장됨 · ':'')+[b.source, own.cur&&own.author?'작가 '+own.author:'', (own.genres||[]).join(', '), own.desc?'소개 '+own.desc.replace(/^소개\s+/,'').replace(/\s+/g,' ').slice(0,80):''].filter(Boolean).join(' · ');
  return {busy:'책 정보 찾는 중…', pick:'딱 맞는 작품이 없어요 — 직접 골라 주세요', none:'책 정보를 못 찾았어요', error:'사이트 응답이 없었어요 — 다시 찾아 주세요', full:'작가·장르·소개가 이미 있어요', same:'찾은 정보가 이미 들어 있어요', bad:'EPUB을 읽지 못해 건너뛰었어요'}[b.state]||'';
}
function batchBookCounts(owns){
  const out={auto:[], pick:[], ok:[]};
  owns.forEach((m,i)=>{
    const st=m?.book?.state;
    if(st==='ok') out.ok.push(i);
    else if(st==='pick'||st==='none') out.pick.push(i);
    else if(!['saved','full','same','bad'].includes(st)) out.auto.push(i);
  });
  return out;
}
// ── ★ Phase 60: 작품을 못 찾아도 작가는 — 파일명의 작가 · 직접 입력 · 구글 검색 ──
// '[작가] 제목' · '제목 @작가' · '제목 1-200 완 [작가]' → 작가 (19·합본·후기포함·장르 꼬리표는 작가가 아님)
function fileNameAuthor(name){
  const stem=String(name||'').normalize('NFC').replace(/\.(?:epub|txt)$/i,'').trim();
  const a=(batchMetaFromName(stem).author||stem.match(/(?:완결?|完|외포|외전|\d화?)\s*(?:\([^)]*\)\s*)?\[([^\]]+)\]$/)?.[1]||'').trim();
  return a.length<2||/^\d+N?$|^19|完|완결|외전|후기|에필|edit|renewal|합본|공금|현판|판타지|무협|선협|로판|번역|개정|교정|텍본|포함/i.test(a)?'':a;
}
// 작가만 넣은 상태 — 비우면 다시 '직접 고르기'
function withAuthor(own, value, source){
  const v=String(value||'').replace(/\s+/g,' ').trim(), {author, ...rest}=own||{};
  return v?{...rest, author:v, book:{...rest.book, state:'ok', source, author:v}}:{...rest, book:{...rest.book, state:'pick', source:'', author:''}};
}
function authorSearchUrl(title){ return 'https://www.google.com/search?q='+encodeURIComponent(`"${title}" 웹소설 작가`); }
function setEpubAuthor(i, value){
  const own=(B.epubMeta||{})[i]; if(!own?.book||!['pick','none','ok'].includes(own.book.state)) return;
  if(!String(value||'').trim()&&own.book.state!=='ok') return;
  _rememberPick('epub', i, {source:'직접 입력', author:String(value||'').trim()});
  _setBatchOwn(i, withAuthor(own, value, '직접 입력'), 'epub');
  _renderBatchBookButtons();
}
// ★ Phase 62: 직접 고른 것도 기억 — 값을 넣기 전에 부름(찾을 때 쓴 제목·작가로 기록). 작가를 비우면 기록도 지움
function _rememberPick(kind, i, info){
  const m=_bookTitleOf(kind, i), auto=(B[_BOOK_LISTS[kind].key]||{})[i]?.book?.author;
  putBookMemo(m.searchTitle, kind==='txt'&&m.author===auto?'':m.author, info.author||info.desc||info.genres?.length?{info}:{});
}
// EPUB에 이미 있는 값 — 바뀌지 않은 파일은 기록에서, 아니면 열어서 읽고 기록
async function _epubBookCur(f, title){
  const path=epubFolderEntry(f)?.path||f.name, memo=await getBookFileMemo(path, f);
  if(memo) return memo;
  const cur=await readEpubBook(f);
  await putBookFileMemo(path, f, cur);
  // 정보가 다 들어 있는 EPUB은 같은 작품의 다른 파일에도 쓸 수 있게
  if(cur.author&&cur.genres.length&&cur.desc&&!(await getBookMemo(title, cur.author))?.info) await putBookMemo(title, cur.author, {info:{...cur, source:'EPUB'}});
  return cur;
}
function googleBookAuthor(i, kind){ window.open(authorSearchUrl(_bookTitleOf(kind, i).searchTitle), '_blank', 'noopener,noreferrer'); }
// 직접 고를 차례 — 마지막으로 본 파일 다음부터 (많을 때 처음부터 다시 보지 않게)
function resumeQueue(list, last){ return [...list.filter(i=>i>last), ...list.filter(i=>i<=last)]; }
function _setBatchOwn(i, own, kind='txt'){ const key=_BOOK_LISTS[kind].key; _bStore.set({[key]:{...(B[key]||{}), [i]:own}}); _renderBatchBook(i, kind); }
function _applyBatchBook(i, info, kind='txt'){
  const own=mergeBatchBook((B[_BOOK_LISTS[kind].key]||{})[i]||{}, kind==='txt'?_batchMetaFor(i).author:'', info);
  _setBatchOwn(i, own, kind);
  const el=kind==='txt'?document.getElementById('bauthor_'+i):null; if(el&&own.author!=null) el.value=own.author;
  _renderBatchBookButtons();
}
// ★ Phase 61: 줄에 둘 도구 — 못 찾은 책은 작가가 있어도 구글 단추, 작가 칸은 EPUB에 작가가 없을 때만(TXT는 목록에 작가 칸이 있음)
function bookRowTools(kind, state, author, source){
  const google=state==='pick'||state==='none'||(state==='ok'&&(source==='직접 입력'||source==='파일명'));
  return {google, input:google&&kind==='epub'&&!author};
}
function pickBarState(author, left){
  return {text:author?`맞는 작품이 없으면 그대로 두세요 — 적혀 있는 작가: ${author}`:'맞는 작품이 없으면 구글에서 작가를 찾아 넣어 주세요', input:!author, skip:left>0};
}
function _renderBatchBook(i, kind='txt'){
  const k=_BOOK_LISTS[kind], box=document.getElementById(k.row+i); if(!box) return;
  const own=(B[k.key]||{})[i]||{}, line=batchBookLine(own), st=own.book?.state;
  setShown(box, !!line);
  box.dataset.state=st||'';
  const item=document.getElementById(k.item+i); if(item) item.dataset.book=st==='pick'||st==='none'?'pick':'';   // ★ Phase 59: 모아보기
  const t=box.querySelector('.batch-book-text'), b=box.querySelector('button');
  if(t){ t.textContent=line; t.title=st==='ok'||st==='saved'?own.desc||'':''; }
  if(b){ b.textContent=st==='ok'?'바꾸기':'직접 고르기'; setShown(b, !!st&&!['busy','saved','full','bad'].includes(st)); }
  // ★ Phase 60: 작가를 모르는 책 — 구글 검색 · (EPUB) 작가 직접 입력. TXT는 목록의 작가 칸을 그대로 씀
  const tools=bookRowTools(kind, st, kind==='epub'?own.cur?.author:_batchMetaFor(i).author, own.book?.source), need=tools.google, typed=st==='ok';
  let g=box.querySelector('.batch-book-google'), inp=box.querySelector('input');
  if(need&&!g){
    g=document.createElement('button'); g.type='button'; g.className='batch-toc-btn batch-book-google'; g.textContent='구글에서 찾기';
    g.dataset.action='googleBookAuthor'; g.dataset.idx=String(i); g.dataset.kind=kind;
    if(kind==='epub'){
      inp=document.createElement('input'); inp.type='text'; inp.className='batch-book-author'; inp.placeholder='작가 입력'; inp.autocomplete='off';
      inp.setAttribute('aria-label', (i+1)+'번째 EPUB 작가'); inp.dataset.inputAction='setEpubAuthor'; inp.dataset.idx=String(i);
      box.append(inp);
    }
    box.append(g);
  }
  if(inp&&document.activeElement!==inp) inp.value=typed?own.author||'':'';
  setShown(g, need); setShown(inp, tools.input);
  box.classList.toggle('need-author', need);
}
// ★ Phase 59: 직접 고를 것만 모아보기 — 고르면 목록에서 빠지고, 모두 고르면 저절로 풀림
const _bookPickOnly={txt:false, epub:false};
function _setBookPickOnly(kind, on){
  _bookPickOnly[kind]=!!on;
  document.getElementById(_BOOK_LISTS[kind].list)?.classList.toggle('batch-list-pick', !!on);
}
function toggleBookPickOnly(kind){ _setBookPickOnly(kind, !_bookPickOnly[kind]); _renderBatchBookButtons(); }
let _batchBookRun=null;   // 찾는 중이면 {kind, stop, done, total}
function _renderBatchBookButtons(){
  for(const kind in _BOOK_LISTS){
    const k=_BOOK_LISTS[kind], c=batchBookCounts(_bookOwns(kind)), r=_batchBookRun?.kind===kind?_batchBookRun:null;
    const a=document.getElementById(k.find), p=document.getElementById(k.pick), s=k.save?document.getElementById(k.save):null;
    if(a) a.textContent=r?(r.stop?'멈추는 중…':`찾는 중 ${r.done}/${r.total} · 멈추기`):`책 정보 ${c.auto.length}개 찾기`;
    if(p) p.textContent=`책 정보 직접 고르기 ${c.pick.length}개`;
    if(s) s.textContent=`찾은 책 정보 ${c.ok.length}개 저장`;
    setShown(a, !!r||c.auto.length>0);
    setShown(p, !r&&c.pick.length>0);
    setShown(s, !r&&c.ok.length>0);
    const o=document.getElementById(k.only);
    if(!c.pick.length&&_bookPickOnly[kind]) _setBookPickOnly(kind, false);
    if(o){ o.textContent=_bookPickOnly[kind]?'모두 보기':`직접 고를 ${c.pick.length}개만 보기`; o.setAttribute('aria-pressed', String(_bookPickOnly[kind])); }
    setShown(o, c.pick.length>0);
  }
}
async function findBatchBookInfo(kind='txt'){
  if(_batchBookRun){
    if(_batchBookRun.kind===kind){ _batchBookRun.stop=true; _renderBatchBookButtons(); }
    else Toast.info('다른 목록에서 책 정보를 찾는 중이에요. 끝난 뒤 눌러 주세요.');
    return;
  }
  if(_batchRunning){ Toast.info('변환이 끝난 뒤 찾아 주세요.'); return; }
  const k=_BOOK_LISTS[kind], files=k.files(), same=()=>k.files()===files, todo=batchBookCounts(_bookOwns(kind)).auto;
  if(!todo.length||typeof lookupBook!=='function') return;
  const run=_batchBookRun={kind, stop:false, done:0, total:todo.length}, n={ok:0, clean:0, name:0, pick:0, none:0, error:0, full:0, bad:0, memo:0};
  _renderBatchBookButtons();
  let dead=0;   // 모든 사이트가 잇따라 응답하지 않으면 그만둠
  const work=async()=>{
    while(todo.length&&!run.stop&&same()){
      const i=todo.shift(), before=(B[k.key]||{})[i]||{};
      _setBatchOwn(i, {...before, book:{...before.book, state:'busy'}}, kind);
      let r=null;
      if(kind==='epub'){
        try{
          const cur=await _epubBookCur(files[i], _bookTitleOf(kind, i).searchTitle);
          if(!same()) return;
          _setBatchOwn(i, {...(B.epubMeta||{})[i], cur}, kind);
          if(cur.author&&cur.genres.length&&cur.desc) r=cur.sale?{state:'clean', hit:{source:'판매용 태그 빼기'}}:{state:'full'};   // ★ Phase 70
        }catch(e){ console.warn('[findBatchBookInfo] EPUB 읽기', files[i]?.name, e?.message); r={state:'bad'}; }
      }
      if(!r){
        const m=_bookTitleOf(kind, i);
        try{ r=await lookupBook(m.searchTitle, m.author); if(r.memo) n.memo++; else dead=0; }
        catch(e){ console.warn('[findBatchBookInfo]', e?.message); r={state:'error'}; if(++dead>=4) run.stop=run.dead=true; }
      }
      if(!same()) return;   // 그사이 파일 목록이 바뀜
      // 못 찾았고 EPUB에 작가가 없으면 파일명에 적힌 작가라도
      const own0=(B[k.key]||{})[i], nameA=kind==='epub'&&(r.state==='pick'||r.state==='none')&&!own0?.cur?.author?fileNameAuthor(files[i].name):'';
      if(nameA) r={state:'name'};
      run.done++; n[r.state]++;
      if((B[k.key]||{})[i]?.book?.state==='busy'){   // 그사이 직접 고른 파일은 그대로
        if(r.hit) _applyBatchBook(i, r.hit, kind);
        else if(nameA) _setBatchOwn(i, withAuthor(own0, nameA, '파일명'), kind);
        else{ const own=(B[k.key]||{})[i]; _setBatchOwn(i, {...own, book:{...own.book, state:r.state}}, kind); }
      }
      _renderBatchBookButtons();
    }
  };
  try{ await Promise.all([work(), work()]); }   // 두 파일씩 — 사이트마다 동시 요청 2개까지
  finally{ _batchBookRun=null; _renderBatchBookButtons(); }
  if(!same()) return;
  const txt=[n.ok?`${n.ok}개를 찾았어요`:'', n.name?`${n.name}개는 파일명의 작가만 넣었어요`:'', n.full?`${n.full}개는 이미 있어요`:'', n.clean?`${n.clean}개는 저장하면 장르에서 판매용 태그만 빠져요`:'', n.pick+n.none?`${n.pick+n.none}개는 직접 골라 주세요`:'', n.error?`${n.error}개는 사이트 응답이 없었어요`:'', n.bad?`${n.bad}개는 읽지 못했어요`:''].filter(Boolean).join(' · ');
  if(run.dead) Toast.warn('사이트가 계속 응답하지 않아 멈췄어요. 잠시 뒤 다시 누르면 이어서 찾아요.', 6000);
  const extNote=typeof bookExtNotice==='function'?bookExtNotice():'';   // ★ Phase 66
  if(extNote) Toast.info(extNote, 8000);
  if(txt) (n.ok?Toast.success:Toast.info)('책 정보 — '+txt+(n.memo?` (${n.memo}개는 저장해 둔 기록 사용)`:''), 5000);
}
// 찾은 책 정보만 EPUB에 저장 — 맞춤법은 고치지 않음 ('변환 시작'은 둘 다)
function saveEpubBookInfo(){
  const list=batchBookCounts(_bookOwns('epub')).ok;
  if(list.length) startBatch([], list, {bookOnly:true});
}
// 직접 고르기 — 한 파일(목록의 단추) 또는 남은 파일을 차례로. 창을 닫으면 멈추고, 다시 누르면 그다음 파일부터
let _batchBookTarget=null, _batchBookQueue=[], _batchBookTotal=0, _batchBookKind='txt';
const _batchBookLast={txt:-1, epub:-1};
function pickBatchBook(idx, kind='txt'){ _batchBookKind=kind; _batchBookQueue=[idx]; _batchBookTotal=1; _openNextBatchBook(); }
function pickBatchBooks(kind='txt'){
  _batchBookKind=kind;
  _batchBookQueue=resumeQueue(batchBookCounts(_bookOwns(kind)).pick, _batchBookLast[kind]);
  _batchBookTotal=_batchBookQueue.length;
  _openNextBatchBook();
}
function _openNextBatchBook(){
  const kind=_batchBookKind, i=_batchBookQueue.shift(), f=_BOOK_LISTS[kind].files()[i];
  _batchBookTarget=f?{i,f,kind}:null;
  if(!f||typeof openCoverSearchModal!=='function') return;
  if(_batchBookTotal>1) _batchBookLast[kind]=i;
  openCoverSearchModal('batchinfo', {query:_bookTitleOf(kind, i).searchTitle, label:_batchBookTotal>1?`책 정보 고르기 ${_batchBookTotal-_batchBookQueue.length}/${_batchBookTotal}`:'책 정보 고르기'});
  // ★ Phase 61: 창 아래 줄 — 맞는 작품이 없을 때 작가만 넣거나 다음 책으로
  const own=(B[_BOOK_LISTS[kind].key]||{})[i], bar=pickBarState(kind==='epub'?own?.cur?.author:_batchMetaFor(i).author, _batchBookQueue.length);
  const t=document.getElementById('bookPickText'), inp=document.getElementById('bookPickAuthor');
  if(t) t.textContent=bar.text;
  if(inp){
    inp.value='';
    if(!inp.dataset.bound){ inp.dataset.bound='1'; inp.addEventListener('keydown', e=>{ if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); pickAuthorOnly(); } }); }
  }
  setShown(inp, bar.input);
  setShown(document.getElementById('bookPickAuthorBtn'), bar.input);
  setShown(document.getElementById('bookPickSkipBtn'), bar.skip);
}
function pickAuthorOnly(){
  const t=_batchBookTarget, v=document.getElementById('bookPickAuthor')?.value.trim();
  if(!v){ Toast.info('작가 이름을 입력해 주세요.'); return; }
  if(!t||_BOOK_LISTS[t.kind].files()[t.i]!==t.f) return;
  _batchBookTarget=null;
  closeCoverSearchModal();
  _rememberPick(t.kind, t.i, {source:'직접 입력', author:v});
  _setBatchOwn(t.i, withAuthor((B[_BOOK_LISTS[t.kind].key]||{})[t.i], v, '직접 입력'), t.kind);
  const el=t.kind==='txt'?document.getElementById('bauthor_'+t.i):null; if(el) el.value=v;
  _renderBatchBookButtons();
  if(_batchBookQueue.length) setTimeout(_openNextBatchBook, 350);
  else Toast.success('작가를 넣었어요.');
}
function skipBatchBook(){
  _batchBookTarget=null;
  closeCoverSearchModal();
  if(_batchBookQueue.length) setTimeout(_openNextBatchBook, 350);
}
// 검색 창에서 고른 작품 (cover-search.js가 호출 — 창은 이미 닫힘)
window.setBatchPickedBook=function(info){
  const t=_batchBookTarget; _batchBookTarget=null;
  if(!t||_BOOK_LISTS[t.kind].files()[t.i]!==t.f) return;
  _rememberPick(t.kind, t.i, info);
  _applyBatchBook(t.i, info, t.kind);
  if(_batchBookQueue.length) setTimeout(_openNextBatchBook, 350);
  else Toast.success(`${info.source} 정보를 골랐어요.`);
};
// 일괄 변환 표지 검색 결과 적용 (cover-search.js selectSearchedCover → window.setBatchSelectedCover)
//   이전: 이 함수가 없어 S.batch.coverMap['selected']에만 넣고 끝 — 변환은 B.coverMap·urlCoverFile만 보므로 검색 표지가 쓰이지 않았음
window.setBatchSelectedCover=function(fileObj){
  if(!fileObj) return;
  const i=_batchCoverTarget;
  const f=i!=null?(B.txtFiles||[])[i]:null;
  if(f){
    const map={...(B.coverMap||{})};
    map[f.name.replace(/\.txt$/i,'')]=fileObj;
    _bStore.set({coverMap:map});
  } else {
    B.urlCoverFile=fileObj;
    document.getElementById('batchCoverDrop')?.classList.add('ok');
  }
  renderBatchList();
  if(f&&_batchCoverQueue.length) setTimeout(_openNextBatchCover, 350);   // 검색 창이 닫힌 뒤 다음 파일
  else _batchCoverTarget=null;
};

function toggleBatchPreset(idx){
  const d=document.getElementById('bpreset_'+idx);
  if(!d) return;
  const isHidden = d.hidden;
  if(isHidden){
    // 열 때 항상 최신 개수로 재렌더
    d.innerHTML=buildPatPresetPanel(idx, B.sampleTexts[idx]||'', B.totalChs[idx]||0);
    setShown(d,true);
  } else {
    setShown(d,false);
  }
}

function buildPatPresetPanel(idx, sampleText, totalCh){
  const curPat = B.patterns[idx] || '';
  const lines = sampleText ? sampleText.split('\n') : [];
  const tc = totalCh || 0;

  // 각 패턴별 매칭 개수 계산
  function countPat(val){
    try{
      const rx=new RegExp(val,'i');
      const cnt=lines.filter(l=>l.trim()&&rx.test(l.trim())).length;
      return cnt;
    }catch(e){return 0;}
  }

  const PRESETS = _BATCH_PRESETS;

  // 현재 패턴에서 체크 상태 계산
  // ★ Phase 28: 여러 개를 골라 만든 패턴은 고른 목록을 기억해 두고 복원
  //   (이전: 결합 패턴을 '|'로 쪼개 비교 → 프리셋 안의 (?:a|b)까지 쪼개져 다시 열면 체크가 풀려 있었음)
  const checkedVals = new Set();
  if(curPat){
    const memo=_batchPresetChecks[idx];
    if(memo&&memo.pat===curPat) memo.vals.forEach(v=>checkedVals.add(v));
    else PRESETS.forEach(([,val])=>{ if(val===curPat) checkedVals.add(val); });
  }

  let html =
    '<div class="preset-panel">' +
    '<div class="u-fs-sm u-fw-700 u-text u-mb-8">챕터 패턴 선택</div>' +
    '<div class="u-flex u-gap-6 u-mb-8 u-wrap">' +
      '<button class="u-fs-xs btn btn-ghost btn-sm" data-action="batchPresetCheckAll" data-idx="'+idx+'" data-val="true">전체 선택</button>' +
      '<button class="u-fs-xs btn btn-ghost btn-sm" data-action="batchPresetCheckAll" data-idx="'+idx+'" data-val="false">전체 해제</button>' +
      '<button class="u-fs-xs btn btn-ghost btn-sm" data-action="batchPresetAuto" data-idx="'+idx+'">자동 감지</button>' +
    '</div>' +
    '<div id="bpck_list_'+idx+'" class="u-col-4">';

  PRESETS.forEach(([label, val, desc])=>{
    const checked = checkedVals.has(val) ? 'checked' : '';
    const cnt = countPat(val);
    const pct = tc>0 ? (cnt/tc*100).toFixed(0) : null;
    const isExact = tc>0&&cnt===tc;   // ★ v3: 파일명 화수와 정확히 같은 개수
    const pctStr = pct!==null ? ` (${cnt}개 / ${pct}%${isExact?' · 100% 일치':parseFloat(pct)>=80?' · 추천':''})` : (cnt>0?` (${cnt}개)`:'');
    const goodCls = pct!==null&&parseFloat(pct)>=80 ? ' preset-opt-good' : '';

    html +=
      `<label class="preset-opt${goodCls}">` +
        `<input type="checkbox" class="u-mt-2 u-shrink-0 bpck_${idx}" data-val="${escHtml(val)}" ${checked}` +
               ` data-input-action="applyBatchPreset" data-idx="${idx}">` +
        '<div class="u-minw-0 u-flex-1">' +
          '<div class="u-fs-sm u-fw-600 u-row-wrap-6">' +
            escHtml(label) +
            `<span class="u-fs-xs u-fw-700 ${parseFloat(pct)>=80?'u-green':'u-accent'}">${pctStr}</span>` +
            `<span class="u-fs-xs u-text2 u-fw-400">${escHtml(desc)}</span>` +
          '</div>' +
        '</div>' +
      '</label>';
  });

  html +=
    '</div>' +
    '<div class="sec-top-line">' +
      '<div class="u-fs-xs u-fw-600 u-text2 u-mb-4">직접 입력 (정규식)</div>' +
      '<div class="u-flex u-gap-6">' +
        `<input class="u-flex-1 u-fs-xs inp" id="bpat_direct_${idx}" placeholder="직접 입력하거나 위에서 선택" ` +
               `value="${escHtml(curPat)}" data-input-action="applyBatchPreset" data-idx="${idx}">` +
        `<button class="btn btn-blue btn-sm" data-action="confirmBatchPreset" data-idx="${idx}">적용</button>` +
      '</div>' +
      `<div id="bpat_preview_${idx}" class="u-fs-xs u-text2 u-mt-4">` +
        (curPat?'현재: '+escHtml(curPat):'(자동 감지)') +
      '</div>' +
    '</div>' +
    _batchIntervalSectionHtml(idx, lines, tc) +
    '</div>';
  return html;
}

// ★ v3 이식: 프리셋 패널 하단 '간격 분할 (N화)' 섹션 — 기본 화수: 저장값 → 파일명 → 감지 수 → 빈 줄 군집 → 300줄당 1화
function _batchIntervalSectionHtml(idx, lines, tc){
  const sm=(B.splitModes||{})[idx];
  let est=(sm&&sm.mode==='interval'&&sm.total)||tc||0;
  if(!est) est=lines.length?estimateIntervalTotal(lines, B.txtFiles?.[idx]?.name||''):1;
  est=Math.max(1, Math.min(9999, est||1));
  const active=!!_resolveBatchSplit(idx);
  return '<div class="sec-top-line">' +
      '<div class="u-fs-xs u-fw-600 u-text2 u-mb-4">간격 분할 (N화)</div>' +
      '<div class="u-row-wrap-6">' +
        `<input class="u-w-90 u-fs-xs inp" type="number" min="1" max="9999" id="bint_total_${idx}" value="${est}" aria-label="간격 분할 화수">` +
        '<span class="txt-meta-sm">화로 균등 분할 (제목 줄이 있으면 그 줄에서 분할)</span>' +
        `<button class="btn btn-blue btn-sm" data-action="applyBatchInterval" data-idx="${idx}">간격 분할 적용</button>` +
        `<button class="btn btn-ghost btn-sm" id="bint_clear_${idx}" data-action="clearBatchInterval" data-idx="${idx}"${active?'':' hidden'}>패턴 모드로</button>` +
      '</div>' +
      `<div id="bint_preview_${idx}" class="u-fs-xs u-text2 u-mt-4">` +
        (active?'간격 분할 적용됨':'패턴 감지 모드로 변환해요.') +
      '</div>' +
    '</div>';
}

function batchPresetCheckAll(idx, checked){
  document.querySelectorAll('.bpck_'+idx).forEach(cb=>cb.checked=checked);
  applyBatchPreset(idx);
}

async function batchPresetAuto(idx){
  const file = B.txtFiles[idx];
  if(!file) return;
  delete B.patterns[idx];
  delete B.sampleTexts[idx];
  delete _batchPresetChecks[idx];
  const btn = document.querySelector('#bi_'+idx+' .batch-toc-btn');
  const panel = document.getElementById('btp_'+idx);
  panel?.classList.remove('show');
  if(btn){
    btn.textContent='목차 확인';
    await showBatchToc(idx, btn);
  }
}

// ★ Phase 28: 일괄 변환 패턴 여러 개 선택
//   이전 원인 ① 체크 1개 → 직접 입력칸에 그 패턴을 자동으로 채움 → 다음 체크부터는 '직접 입력 우선' 규칙에 걸려
//            두 번째 이후 선택이 계속 무시됨 (적용 버튼도 직접 입력칸 값만 사용)
//          ② 결합 시 각 패턴의 바깥 '(?:'·')'를 떼어 내 '(?:chapter|part|ch)\.?\s*\d+…' 같은 패턴이 괄호가 깨진 정규식이 됨
//   지금: 체크박스를 바꾸면 체크 목록으로 다시 만들고(직접 입력칸은 그 결과를 보여 줌),
//         직접 입력칸에 타이핑하면 그 값이 우선 — 마지막으로 손댄 쪽이 기준
const _batchPresetChecks={};   // idx → {pat, vals} — 패널을 다시 열 때 체크 상태 복원용

function _combineBatchPresets(vals){
  if(!vals.length) return '';
  if(vals.length===1) return vals[0];
  if(typeof buildCombinedPat==='function') return buildCombinedPat(new Set(vals));
  return '^(?:'+vals.map(v=>'(?:'+String(v).replace(/^\^/,'')+')').join('|')+')';
}

function applyBatchPreset(idx, srcEl){
  const directEl=document.getElementById('bpat_direct_'+idx);
  const checks=[...document.querySelectorAll('.bpck_'+idx+':checked')].map(c=>c.dataset.val);

  let combined='';
  if(srcEl&&srcEl===directEl){
    // 직접 입력 — 입력한 정규식을 그대로 사용
    combined=directEl.value.trim();
    directEl.dataset.typed=combined?'1':'';
    _batchPresetChecks[idx]={pat:combined, vals:[]};
  } else {
    // 체크박스(·전체 선택/해제) — 체크된 패턴을 OR 결합하고 직접 입력칸에 결과 표시
    combined=_combineBatchPresets(checks);
    if(directEl){ directEl.value=combined; directEl.dataset.typed=''; }
    _batchPresetChecks[idx]={pat:combined, vals:checks};
  }

  // 정규식 오류 확인 — 잘못된 패턴은 저장하지 않음
  let rx=null;
  if(combined){
    try{ rx=new RegExp(combined,'i'); }
    catch(e){
      directEl?.classList.add('inp-error');
      const prevErr=document.getElementById('bpat_preview_'+idx);
      if(prevErr) prevErr.textContent='정규식 오류: '+e.message;
      return;
    }
  }
  directEl?.classList.remove('inp-error');

  // 패턴 저장
  if(combined) B.patterns[idx]=combined;
  else delete B.patterns[idx];

  // 미리보기: 선택 개수 + 원문에서 일치하는 줄 수
  const prev=document.getElementById('bpat_preview_'+idx);
  if(prev){
    let txt=combined?'현재: '+combined:'(자동 감지)';
    if(rx&&B.sampleTexts[idx]){
      const cnt=B.sampleTexts[idx].split('\n').filter(l=>l.trim()&&rx.test(l.trim())).length;
      const totalCh=B.totalChs[idx]||0;
      const pct=totalCh>0?' · '+(cnt/totalCh*100).toFixed(0)+'%'+(cnt/totalCh>=0.8?' · 추천':''):'';
      txt=(checks.length>1&&!(srcEl&&srcEl===directEl)?'패턴 '+checks.length+'개 결합 · ':'')+'일치 '+cnt+'줄'+pct+' — '+txt;
    }
    prev.textContent=txt;
  }
}

async function confirmBatchPreset(idx){
  const directEl=document.getElementById('bpat_direct_'+idx);
  const checks=[...document.querySelectorAll('.bpck_'+idx+':checked')].map(c=>c.dataset.val);
  // 직접 입력칸은 항상 최신 결합 결과(또는 사용자가 입력한 정규식)를 담고 있음
  let pat=directEl?.value.trim()||'';
  if(!pat&&checks.length) pat=_combineBatchPresets(checks);
  if(!pat) pat=B.patterns[idx];
  if(!pat){Toast.warn('패턴을 선택하거나 직접 입력해주세요.');return;}
  try{ new RegExp(pat,'i'); }
  catch(e){ Toast.warn('정규식 오류: '+e.message); return; }

  B.patterns[idx]=pat;
  if(directEl?.dataset.typed!=='1') _batchPresetChecks[idx]={pat, vals:checks};
  // ★ v3: 패턴을 명시적으로 확정하면 이 파일의 간격 분할은 해제 (전역 토글이 켜져 있으면 이 파일만 패턴 모드로 고정)
  const modes={...(B.splitModes||{})};
  if(modes[idx]?.mode==='interval'||(B.batchSplit||{}).enabled){
    if((B.batchSplit||{}).enabled) modes[idx]={mode:'pattern'};
    else delete modes[idx];
    _bStore.set({splitModes:modes});
  }
  const btn=document.querySelector('#bi_'+idx+' .batch-toc-btn');
  const panel=document.getElementById('btp_'+idx);
  panel?.classList.remove('show');
  if(btn){btn.textContent='목차 확인';await showBatchToc(idx,btn);}
  _syncBatchModeBadge(idx);
  if(checks.length>1&&directEl?.dataset.typed!=='1') Toast.success('패턴 '+checks.length+'개를 함께 적용했어요.',2500);
}

function batchPickCover(idx){
  const inp=document.createElement('input');inp.type='file';inp.accept='.jpg,.jpeg,.png,.webp';
  inp.onchange=()=>{
    const f=inp.files[0];if(!f)return;
    B.coverMap[B.txtFiles[idx].name.replace(/\.txt$/i,'')]=f;
    const thumb=document.querySelector('#bi_'+idx+' .batch-thumb');
    // ★ Phase 15: 문자열 대신 DOM으로 이미지 생성
    if(thumb){const r=new FileReader();r.onload=e=>{const img=document.createElement('img');img.src=e.target.result;img.alt='표지';img.classList.add('js-convert-img');thumb.replaceChildren(img);};r.readAsDataURL(f);}
  };inp.click();
}

// onlyIdx: 이 파일들만 다시 변환 (★ Phase 39 '실패한 N개 다시') — 없으면 전체
//   onlyIdx·onlyEpubIdx: '실패한 N개 다시' — 이 파일들만 (★ EPUB 검수: EPUB은 맞춤법 고친 EPUB을 결과에)
//   opts.bookOnly: EPUB에 책 정보만 저장 (★ Phase 58 — 맞춤법은 고치지 않음)
let _batchBookOnly=false;   // 마지막 실행이 책 정보만 저장이었는지 — '실패한 N개 다시'도 같은 방식으로
async function startBatch(onlyIdx, onlyEpubIdx, opts={}){
  const bookOnly=opts.bookOnly===true;
  if(!B.txtFiles.length&&!(B.epubFiles||[]).length){Toast.warn('TXT 또는 EPUB 파일을 선택해주세요.');return;}
  if(_batchRunning){Toast.info('일괄 변환이 이미 진행 중이에요.');return;}
  if(_batchBookRun){Toast.info('책 정보를 찾는 중이에요. 끝나거나 멈춘 뒤 시작해 주세요.');return;}
  // ★ Phase 45: 폴더에서 연 EPUB은 원본 자리에 저장 — 시작 전에 한 번 확인하고 쓰기 권한도 확인
  const inFolder=(Array.isArray(onlyEpubIdx)?onlyEpubIdx.map(i=>(B.epubFiles||[])[i]):(B.epubFiles||[])).filter(f=>epubFolderEntry(f));
  const nBook=batchBookCounts(_bookOwns('epub')).ok.length;
  if(inFolder.length&&(!Array.isArray(onlyIdx)||onlyEpubIdx?.length)){
    const ask=bookOnly?`EPUB ${inFolder.length}개의 비어 있는 작가·장르·소개를 채워 원본에 덮어써요. 본문과 표지는 그대로이고, 원본은 ${EPUB_BACKUP_DIR} 폴더에 먼저 복사해요. 시작할까요?`
      :`폴더에서 연 EPUB ${inFolder.length}개를 고쳐 원본에 덮어써요. 고칠 곳이 있는 파일만 바뀌고, 원본은 ${EPUB_BACKUP_DIR} 폴더에 먼저 복사해요.${nBook?' 찾은 책 정보도 함께 저장해요.':''} 시작할까요?`;
    if(!await Toast.confirm(ask)) return;
    if(!await ensureFolderPermission(inFolder)){ Toast.warn('폴더에 저장할 권한이 없어 시작하지 않았어요.'); return; }
    if(_batchRunning) return;
  }
  const backupStamp=epubBackupStamp();
  let folderSaved=0, folderSpell=0, bookSaved=0;
  _batchBookOnly=bookOnly;
  _batchRunning=true;
  cancelBatchAnalysis();   // ★ Phase 35: 남은 사전 분석은 중단 — 변환 도중 파일 패턴이 바뀌지 않게
  _batchEpubSeq++;         // ★ Phase 65: EPUB 사전 검수도 중단 (끝나면 못 한 것만 이어서)
  const retry=Array.isArray(onlyIdx);
  const idxs=retry?onlyIdx.filter(i=>B.txtFiles[i]):B.txtFiles.map((_,i)=>i);
  const epubList=B.epubFiles||[];
  const eIdxs=Array.isArray(onlyEpubIdx)?onlyEpubIdx.filter(i=>epubList[i]):(retry?[]:epubList.map((_,i)=>i));
  const eKeys=eIdxs.map(i=>'e'+i);
  // 다시 변환이면 성공한 결과는 두고 그 파일들 결과만 새로 — 전체면 비우고 시작
  B.results=retry?(B.results||[]).filter(r=>!idxs.includes(r.idx)&&!eKeys.includes(r.idx)):[];
  const failed=[], failedE=[];
  let noFix=0;
  const _batchStartTime = Date.now();
  document.getElementById('batchProgWrap')?.classList.add('show');
  document.getElementById('batchResultBox')?.classList.remove('show');
  const total=idxs.length+eIdxs.length;
  const globalPat=document.getElementById('batchPattern')?.value.trim();
  const useItalicBatch=document.getElementById('batchItalic')?.checked;
  // ★ Phase 43: 맞춤법은 일괄 변환 토글로, 나머지 본문 정리는 설정 탭 값으로 (변환 도중 바꿔도 이번 변환은 같은 설정)
  const spellOn=B.spellFix!==false;
  const cleanOpts=batchCleanupOpts(getTextCleanupOpts(), spellOn);

  try{
    for(let k=0;k<idxs.length;k++){
      const i=idxs[k];
      const f=B.txtFiles[i];
      const stem=f.name.replace(/\.txt$/i,'');
      const {title,author}=_batchMetaFor(i);   // ★ Phase 39: 직접 고친 제목·작가 우선
      const cover=B.coverMap[stem]||findFuzzyCover(stem)||B.urlCoverFile||null;
      const item=document.getElementById('bi_'+i);
      if(item)item.className='batch-item running';
      document.getElementById('bst_'+i).textContent='변환 중...';
      document.getElementById('batchProgMsg').textContent='('+(k+1)+'/'+total+') '+title+' 변환 중...';
      document.getElementById('batchProgBar').style.width=Math.floor(k/total*100)+'%';
      try{
        await new Promise(r=>setTimeout(r,0));
        const raw=await fileToText(f);
        let chapters;
        // ★ v3 이식: 간격 분할(N화) 분기 — 파일별 설정 > 전역 토글 (엔진: computeIntervalSplit, 조립: TocModel)
        let split=_resolveBatchSplit(i);
        let autoPat='', usedDetect=false;
        if(split&&split.source==='global'){
          const rawN=raw.replace(/\r\n?/g,'\n');
          const an=analyzeBatchText(rawN, f.name, B.patterns[i]||globalPat, _batchDetectOpts());
          if(pickBatchChapterMode(split, an.verdict)==='pattern'){ split=null; autoPat=an.verdict.autoPat||''; usedDetect=true; }
        }
        if(split){
          const lines=raw.replace(/\r\n?/g,'\n').split('\n');
          const n=split.total>0?split.total:(B.totalChs?.[i]||estimateIntervalTotal(lines, f.name));
          const items=computeIntervalSplit(lines, n, _batchSplitOpts(split));
          chapters=intervalItemsToChapters(lines, items);
          const stEl=document.getElementById('bst_'+i);
          if(stEl) stEl.textContent='변환 중... (간격 분할 '+chapters.length+'화)';
        } else {
          const pattern=(B.patterns[i]||autoPat||globalPat);
          // ★ 파일명 화수 범위('1-201 완결')로 목차 감지 보정
          chapters=splitChapters(raw,pattern,{
            range:parseChapterRange(f.name),
            mergeParts:document.getElementById('optMergeParts')?.checked===true,
            strictContext:typeof getTocStrictContext==='function'?getTocStrictContext():true,
          });
        }
        // ★ Phase 13: 설정 탭 '본문 정리'를 일괄 변환에도 적용 (이전: 문단 정합 옵션이 일괄 변환에는 전달되지 않음)
        const cleaned=applyTextCleanup(chapters, cleanOpts);
        chapters=cleaned.chapters;
        const spellCnt=cleaned.stats.spell||0;
        // ★ 파일명에서 시리즈명·권 번호 자동 추출 ('작품 3권.txt' → 작품 / 3)
        const sm=parseSeriesFromName(f.name);
        const blob=await buildEpub({title,author,chapters,coverFile:cover,illMap:[],useItalic:useItalicBatch,
          series:sm?.series||'',seriesIndex:sm?.index||0,
          description:(B.meta||{})[i]?.desc||'',subjects:(B.meta||{})[i]?.genres||[]},
          pct=>{document.getElementById('bpb_'+i).style.width=(30+pct*0.7)+'%';});
        B.results.push({name:batchEpubName(title, i, B.results),blob,idx:i,spell:spellCnt});
        if(item)item.className='batch-item done';
        const _doneEl=document.getElementById('bst_'+i);
        if(_doneEl) _doneEl.textContent='완료 · '+chapters.filter(([h])=>h!=='서문').length+'화'+(split?' (간격 분할)':usedDetect?' (감지된 목차)':'')+batchSpellText(spellOn, spellCnt);
        // 무엇을 고쳤는지 — 많이 고친 순 5개 (마우스 오버)
        if(_doneEl) _doneEl.title=Object.entries(cleaned.stats.spellWords||{}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([w,n])=>w+' '+n).join(' · ');
        document.getElementById('bpb_'+i).style.width='100%';
      }catch(e){
        // ★ 개별 파일 오류: 해당 항목만 실패 표시 후 루프 계속 (전체 중단 없음)
        if(item)item.className='batch-item error';
        document.getElementById('bst_'+i).textContent=e.message;
        failed.push(i);
      }
    }
    // ★ EPUB 검수: EPUB은 맞춤법 고친 EPUB — 고칠 곳이 없으면 결과에 넣지 않음 (원본과 같은 파일을 다시 받지 않게)
    // ★ Phase 65: 계산(풀기·고치기·압축·검사)은 여러 Worker가 나눠 하고, 저장은 여기서 한 권씩
    //   목록 줄은 시작·끝에만 갱신 (이전: 압축 진행률마다 갱신 → 3,000줄 목록을 계속 다시 그림)
    if(eIdxs.length){
      const pool=createEpubPool(eIdxs.length);
      const fixOpts={bookOnly, skip:epubAuditOptions().skip, level:parseInt(document.getElementById('optCompression')?.value||'6',10)||6};
      const doing=bookOnly?'책 정보 저장 중...':'맞춤법 고치는 중...';
      const pm=document.getElementById('batchProgMsg'), gb=document.getElementById('batchProgBar');
      let nextK=0, doneK=0, saveTurn=Promise.resolve();
      const saveInTurn=fn=>{ const p=saveTurn.then(fn); saveTurn=p.then(()=>{},()=>{}); return p; };
      const fixOne=async i=>{
        const f=epubList[i];
        const item=document.getElementById('be_'+i);
        const st=document.getElementById('best_'+i);
        const pb=document.getElementById('bepb_'+i);
        if(item) item.className='batch-item running';
        if(st) st.textContent=doing;
        if(pm) pm.textContent='('+(idxs.length+doneK+1)+'/'+total+') '+f.name+' '+doing;
        try{
          // ★ Phase 58: 찾은 책 정보 — 비어 있는 작가·장르·소개만
          const own=(B.epubMeta||{})[i], hasBook=own?.book?.state==='ok';
          const r=await pool.run(f, {...fixOpts, info:hasBook?{author:own.author||'', genres:own.genres, desc:own.desc}:null});
          const did=[r.count?'맞춤법 '+r.count+'곳 고침':'', r.added.some(x=>x!=='sale')?'책 정보 추가':'', r.added.includes('sale')?'판매용 태그 뺌':''].filter(Boolean).join(' · ');
          if(did){
            // Worker의 XML 검사는 간이 검사 — 새로 쓴 패키지 문서는 브라우저 검사기로 한 번 더
            const opfErr=r.opf?_xmlParseErrorDefault(r.opf):'패키지 문서 없음';
            const problems=r.problems.concat(opfErr?[{label:'패키지 문서 XML', issue:opfErr}]:[]);
            if(epubFolderEntry(f)){
              // 원본 자리에 저장 — 결과를 메모리에 쌓지 않음 (수천 개도 한 개씩)
              const saved=await saveInTurn(()=>overwriteFolderEpub(f, r.blob, r.bytes, null, backupStamp, problems));
              if((B.epubFiles||[])[i]===f){ const list=[...B.epubFiles]; list[i]=saved; _bStore.set({epubFiles:list}); }
              folderSaved++; folderSpell+=r.count;
              // ★ Phase 62: 저장한 파일은 수정 시각이 바뀌므로 책 정보 기록도 새로
              if(own?.cur) putBookFileMemo(epubFolderEntry(saved)?.path||saved.name, saved, hasBook?{author:own.cur.author||own.author, genres:own.cur.genres.length?own.cur.genres:own.genres, desc:own.cur.desc||own.desc}:{...own.cur, sale:false});
              if(hasBook) _setBatchOwn(i, {...own, book:{...own.book, state:'saved'}}, 'epub');
              if(st) st.textContent='원본에 저장 · '+did;
              const au=(B.epubAudit||{})[i];
              if(au?.result&&r.count) renderEpubAuditCard(document.getElementById('beaud_'+i), au, {key:'b'+i, fixed:{count:r.count}});   // 고치기 전 숫자가 남지 않게
            }else{
              if(problems.length) throw new Error('저장 전 검사에서 막았어요: '+epubProblemText(problems));   // ★ Phase 45: 원본보다 나빠졌으면 결과에 넣지 않음
              B.results.push({name:batchEpubResultName(f.name, 'e'+i, B.results), blob:r.blob, idx:'e'+i, spell:r.count});
              if(st) st.textContent='완료 · '+did;
            }
            if(r.added.length) bookSaved++;
          }else{
            if(hasBook) _setBatchOwn(i, {...own, book:{...own.book, state:'full'}}, 'epub');   // 그사이 이미 채워져 있음
            noFix++;
            if(st) st.textContent=epubFolderEntry(f)?'고칠 곳 없음 · 원본 그대로':'고칠 곳 없음 · 결과에 넣지 않음';
          }
          if(item) item.className='batch-item done';
          if(pb) pb.style.width='100%';
        }catch(e){
          // 개별 EPUB 오류: 해당 항목만 실패 표시 후 계속
          if(item) item.className='batch-item error';
          // ★ Phase 44: 넣은 뒤 디스크에서 바뀐 파일(ZIP을 풀어 덮어쓴 경우)은 브라우저가 읽지 못함
          if(st) st.textContent=e?.name==='NotReadableError'?'파일이 바뀌었어요 — 다시 넣어 주세요':(e?.message||'EPUB을 읽을 수 없어요');
          failedE.push(i);
        }
        doneK++;
        if(gb) gb.style.width=Math.floor((idxs.length+doneK)/total*100)+'%';
      };
      try{
        await Promise.all(Array.from({length:pool.size}, async()=>{ while(nextK<eIdxs.length) await fixOne(eIdxs[nextK++]); }));
      }finally{ pool.close(); }
      // 먼저 끝난 순서로 쌓였으므로 목록 순서로 되돌림 (TXT 결과는 앞에 그대로)
      const eNo=r=>String(r.idx).startsWith('e')?Number(String(r.idx).slice(1)):-1;
      B.results.sort((a,b)=>eNo(a)-eNo(b));
    }
    B.failedEpubIdx=Array.isArray(onlyEpubIdx)?[...new Set([...(B.failedEpubIdx||[]).filter(i=>!eIdxs.includes(i)), ...failedE])].sort((a,b)=>a-b):(retry?(B.failedEpubIdx||[]):failedE);
    // ★ Phase 39: 실패한 파일 기억 → '실패한 N개 다시' (이번에 다시 한 파일 중 또 실패한 것 + 이번에 손대지 않은 이전 실패)
    B.failedIdx=retry?[...new Set([...(B.failedIdx||[]).filter(i=>!idxs.includes(i)), ...failed])].sort((a,b)=>a-b):failed;
    const okNow=total-failed.length-failedE.length;
    const all=B.txtFiles.length+epubList.length;
    const failAll=B.failedIdx.length+(B.failedEpubIdx||[]).length;
    document.getElementById('batchProgBar').style.width='100%';
    document.getElementById('batchProgMsg').textContent='완료! '+okNow+'/'+total+'개 성공';
    // ★ EPUB만 넣었고 모두 고칠 곳이 없으면 받을 파일이 없음 — 빈 ZIP 버튼 대신 문구로 (최종 검토)
    const spellAll=B.results.reduce((n,r)=>n+(r.spell||0),0)+folderSpell;   // ★ Phase 43: TXT·EPUB에서 고친 곳 합계
    document.getElementById('batchResultMsg').textContent=folderSaved
      ?`원본에 저장 ${folderSaved}개 · 백업: ${EPUB_BACKUP_DIR}/${backupStamp}`+(B.results.length?` · 받을 epub ${B.results.length}개`:'')+(failAll?` · 실패 ${failAll}개`:'')+(bookOnly?'':batchSpellText(true, spellAll))+(bookSaved?` · 책 정보 ${bookSaved}개 추가`:'')+(noFix?` · 고칠 곳 없는 EPUB ${noFix}개`:'')
      :(!B.results.length&&noFix&&!failAll)
      ?`맞춤법 고칠 곳이 없어 새로 만든 EPUB이 없어요 (EPUB ${noFix}개)`
      :batchResultText(B.results.length, failAll, all)+(spellAll?batchSpellText(true, spellAll):'')+(bookSaved?` · 책 정보 ${bookSaved}개 추가`:'')+(noFix?` · 고칠 곳 없는 EPUB ${noFix}개`:'');
    _renderBatchBookButtons();
    setShown(document.getElementById('batchZipBtn'), B.results.length>0);
    const retryBtn=document.getElementById('batchRetryBtn');
    if(retryBtn) retryBtn.textContent=`실패한 ${failAll}개 다시`;
    setShown(retryBtn, failAll>0);
    document.getElementById('batchResultBox')?.classList.add('show');
    const batchElapsed=((Date.now()-_batchStartTime)/1000).toFixed(1);
    const totalMB=B.results.reduce((s,r)=>s+(r.blob?.size||0),0)/1024/1024;
    Toast.success(`일괄변환 완료 — ${okNow}/${total}개 성공 · ${totalMB.toFixed(1)}MB · ${batchElapsed}초`, 6000);
    typeof _sendBatchNotif==='function'&&_sendBatchNotif(okNow, total);   // ★ Phase 39: 탭이 뒤에 있으면 알림
  }finally{
    // ★ Side-Effect 가드: 예기치 않은 예외에도 반드시 batchProgWrap 해제
    // (outer catch 없이 finally만으로 무한 스피너 방지)
    document.getElementById('batchProgWrap')?.classList.remove('show');
    _batchRunning=false;
    const nE=(B.epubFiles||[]).length;
    if(nE&&nE<=EPUB_FOLDER_AUDIT_MAX) _drainBatchEpubAudit();
  }
}

function retryFailedBatch(){
  const list=(B.failedIdx||[]).filter(i=>(B.txtFiles||[])[i]);
  const elist=(B.failedEpubIdx||[]).filter(i=>(B.epubFiles||[])[i]);   // ★ EPUB 검수
  if(!list.length&&!elist.length){ Toast.info('다시 변환할 실패 파일이 없어요.'); return; }
  startBatch(list, elist, {bookOnly:_batchBookOnly});
}

async function downloadBatchZip(){
  if(!B.results.length)return;
  // ★ Phase 44: 고친 EPUB 1개는 저장 창으로 — 원본을 골라 덮어쓸 수 있게
  if(B.results.length===1&&String(B.results[0].idx).startsWith('e')){
    const src0=(B.epubFiles||[])[Number(String(B.results[0].idx).slice(1))];
    if(src0&&_streamSaveAvailable()&&!await _backupBeforeSave(src0.name, ()=>fileToAB(src0))) return;   // ★ Phase 45
    const r=await saveEpubBlob(B.results[0].blob, B.results[0].name);
    if(r.status==='saved'){
      // 원본을 덮어쓰면 처음 넣은 File은 더 읽을 수 없음 → 저장한 내용으로 바꿔 두어 다시 변환할 수 있게
      const i=Number(String(B.results[0].idx).slice(1)), src=(B.epubFiles||[])[i];
      if(src){
        const list=[...B.epubFiles];
        list[i]=new File([B.results[0].blob], src.name, {type:'application/epub+zip'});
        _bStore.set({epubFiles:list});
      }
      Toast.success(escHtml(r.name)+' 파일로 저장했어요');
    }
    return;
  }
  // ★ Phase 10: 단일 파일 다운로드도 Object URL 해제 (이전: 누수)
  if(B.results.length===1){const a=document.createElement('a');a.href=URL.createObjectURL(B.results[0].blob);a.download=B.results[0].name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;}
  const zip=new JSZip();
  B.results.forEach(r=>zip.file(r.name,r.blob));
  // ★ Phase 10: EPUB은 이미 ZIP 압축 파일 → STORE (DEFLATE 재압축은 CPU만 쓰고 크기는 거의 그대로)
  const blob=await zip.generateAsync({type:'blob',compression:'STORE'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='epub_일괄변환.zip';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

// ════════════════════════════════════════════════
// ⚡ Module: ParserWorker — 대용량(10만 줄+) 파싱 전용 Blob Worker
// ★ Worker 소스는 parser.js buildParserWorkerSource()가 생성 (패턴·파싱 로직 단일 소유)
//   → 이전의 인라인 복사본(PATS·bestPat·splitChaptersWorkerDetailed) 제거
// ★ new Blob([코드]) → URL.createObjectURL → new Worker(url) → 즉시 revoke
// ════════════════════════════════════════════════
let _parserWorker=null;               // 지연 생성되는 파싱 Worker 인스턴스
const _workerCallbacks=new Map();     // 요청 id → {resolve, reject}
let _workerIdCounter=0;               // 요청 id 시퀀스

function createParserWorker(){
  const blob=new Blob([buildParserWorkerSource()],{type:'application/javascript'});
  const url=URL.createObjectURL(blob);
  try{
    return new Worker(url);
  }finally{
    URL.revokeObjectURL(url);
  }
}


function getParserWorker(){
  if(!_parserWorker){
    _parserWorker=createParserWorker();
    _parserWorker.onmessage=function(e){
      const{type,id,result,error,pct,msg}=e.data;
      if(type==='PROGRESS'){
        setProgress(pct,msg);
        return;
      }
      const cb=_workerCallbacks.get(id);
      if(!cb) return;
      _workerCallbacks.delete(id); // ★ B-FIX-03: 응답 즉시 Map에서 제거 → 콜백 재사용 방지
      if(type==='DONE') cb.resolve(result);
      else cb.reject(new Error(error||'Worker 오류'));
    };
    _parserWorker.onerror=function(e){
      // ★ B-FIX-03: onerror 시 모든 대기 콜백 reject 후 Map 초기화
      for(const[,cb]of _workerCallbacks){
        cb.reject(new Error('Worker 오류: '+(e.message||'unknown')));
      }
      _workerCallbacks.clear();
      _parserWorker=null; // 재생성 허용
    };
  }
  return _parserWorker;
}

// ★ 파싱 Worker 강제 종료 — splitChapters는 동기 루프라 메시지(ABORT)로는 멈출 수 없으므로 terminate
//   대기 중인 요청은 모두 reject (startConvert는 _convertAborted 플래그로 조용히 종료)
function terminateParserWorker(reason){
  if(_parserWorker){
    _parserWorker.terminate();
    _parserWorker=null;
  }
  for(const[,cb]of _workerCallbacks){
    cb.reject(new Error(reason||'파싱 중단'));
  }
  _workerCallbacks.clear();
}

/**
 * Worker 기반 splitChapters (비동기)
 * 10만 줄 이상 파일에서 메인 스레드 블로킹 없음
 */
async function splitChaptersAsync(raw, customPat, onProgress, opts={}){
  const lineCount=_countLines(raw);

  if(lineCount<100000){
    // 소형 파일: 동기 처리 (Worker 오버헤드 없음)
    return splitChapters(raw, customPat, opts);
  }

  onProgress&&onProgress(8,'② 대용량 파일 — Worker 파싱 시작...');

  return new Promise((resolve,reject)=>{
    const id=++_workerIdCounter;
    _workerCallbacks.set(id,{resolve,reject});

    // ★ 타임아웃: Worker가 응답 없이 채널이 닫히는 경우 방지 (2분)
    const timer=setTimeout(()=>{
      if(_workerCallbacks.has(id)){
        _workerCallbacks.delete(id);
        // ★ Phase 10: 응답 없는 Worker는 종료한 뒤 동기 폴백 (이전: Worker가 계속 CPU를 쓰는 채로 메인 스레드도 파싱)
        //   terminateParserWorker는 남은 콜백을 모두 reject — 이 요청은 위에서 이미 제거됨
        terminateParserWorker('파싱 타임아웃');
        try{resolve(splitChapters(raw,customPat,opts));}
        catch(e){reject(new Error('파싱 타임아웃: '+e.message));}
      }
    }, 120000);

    try{
      const worker=getParserWorker();
      // ★ 원본 콜백을 타이머 정리 포함 버전으로 래핑
      const orig=_workerCallbacks.get(id);
      _workerCallbacks.set(id,{
        // ★ Worker 안에는 Toast가 없으므로 화수 도약 경고는 결과 수신 후 메인 스레드에서 표시
        resolve:(r)=>{ clearTimeout(timer); _warnIndexJump(r); orig.resolve(r); },
        reject: (e)=>{ clearTimeout(timer); orig.reject(e); }
      });
      worker.postMessage({type:'SPLIT',payload:{raw,customPat,opts},id});
    }catch(e){
      clearTimeout(timer);
      _workerCallbacks.delete(id);
      // Worker 실패 시 동기 폴백
      try{resolve(splitChapters(raw,customPat,opts));}catch(e2){reject(e2);}
    }
  });
}

// ★ Phase 31: 목차 확인 감지를 Worker로 넘기는 기준 10만 → 2만 줄
//   측정(2,000화 약 8.6만 줄·CPU 4배): 메인 스레드 감지 약 190ms가 목차 확인 직후 긴 작업의 가장 큰 덩어리였음
//   Worker 결과 = 메인 스레드 결과는 회귀 테스트(Worker 동등성)가 보장
const DETECT_WORKER_MIN_LINES=20000;
/**
 * ★ Phase 10: 미리보기용 목차 감지 — DETECT_WORKER_MIN_LINES 이상은 파싱 Worker에서 (메인 스레드 멈춤 방지)
 * @returns {Promise<object|null>} detectToc 결과 · 사용자 중단 시 null
 */
async function detectTocAsync(lines, text, opts={}){
  if(!Array.isArray(lines)||lines.length<DETECT_WORKER_MIN_LINES||typeof Worker==='undefined') return detectToc(lines, opts);
  return new Promise(resolve=>{
    const id=++_workerIdCounter;
    const fallback=()=>{ try{ resolve(detectToc(lines, opts)); }catch(e){ resolve(null); } };
    const timer=setTimeout(()=>{
      if(_workerCallbacks.has(id)){ _workerCallbacks.delete(id); terminateParserWorker('감지 타임아웃'); fallback(); }
    },120000);
    _workerCallbacks.set(id,{
      resolve:r=>{ clearTimeout(timer); resolve(r); },
      // 사용자 중단(변환 중단 버튼)은 조용히 종료, 그 밖의 Worker 오류는 메인 스레드로 다시 감지
      reject:e=>{ clearTimeout(timer); if(/중단/.test(String(e?.message||''))) resolve(null); else fallback(); },
    });
    try{
      getParserWorker().postMessage({type:'DETECT', payload:{raw:text, opts}, id});
    }catch(e){
      clearTimeout(timer); _workerCallbacks.delete(id); fallback();
    }
  });
}

// ── DOMContentLoaded에 폰트 패널 초기화 추가 ──
async function resetAll(){
  if(!await Toast.confirm('모든 설정을 초기화할까요?')) return;
  _sStore.set({txtFiles:[],coverFile:null,illFiles:[],tocItems:[],epubBlob:null,epubName:'',manualCnt:0,_coverAuto:false});
  _chaptersCache=null;_chaptersCacheKey='';
  clearTextCache();   // ★ Phase 10
  document.getElementById('txtDz').className='dz';
  document.getElementById('illDz').className='dz';
  document.getElementById('coverDz')?.classList.remove('ok'); // className 덮어쓰기 금지 — dz-compact 유지
  const _ct=document.getElementById('coverThumb'); if(_ct) _ct.innerHTML=COVER_THUMB_EMPTY_HTML;
  document.getElementById('coverName').textContent='';
  setShown(document.getElementById('txtInfo'),false);
  document.getElementById('illTags').innerHTML='';
  document.getElementById('manualIlls').innerHTML='';
  ['title','author','series','seriesIdx','bookGenre','bookDesc','pattern'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
  ['tocPanel','progWrap','resultBox','errBox'].forEach(id=>document.getElementById(id)?.classList.remove('show'));
}

// ★ 탭별 렌더링 지연 플래그 (최초 1회만 렌더링)
function resetBatchTxt(){
  cancelBatchAnalysis();   // ★ Phase 35
  _bStore.set({txtFiles:[],patterns:{},sampleTexts:{},totalChs:{},splitModes:{},analysis:{},meta:{},failedIdx:[]});
  _updateBatchDropText();
  // ★ Phase 38: 빈 목록이면 표지·공통 설정을 다시 펼치고, 필터도 풂
  const opt=document.getElementById('batchOptions');
  if(opt){ opt.open=true; _batchOptionsAutoClosed=false; }
  _setBatchIssueFilter(false);
  document.getElementById('batchList').innerHTML='';
  setShown(document.getElementById('batchSummary'),false);
  const hasEpub=(B.epubFiles||[]).length>0;   // ★ EPUB 검수 목록은 그대로
  setShown(document.getElementById('batchListSec'),hasEpub);
  if(!hasEpub&&!Object.keys(B.coverMap).length&&!B.urlCoverFile) setShown(document.getElementById('batchResetBar'),false);
  _renderBatchBottomBar(summarizeBatchAnalysis([]));
}
function resetBatchCover(){
  _bStore.set({coverMap:{},urlCoverFile:null});
  const dz=document.getElementById('batchCoverDrop');
  dz.className='dz';dz.querySelector('div').textContent='표지 이미지들 한꺼번에 드래그';
  document.getElementById('batchCoverUrlInp').value='';
  renderBatchList();
}
async function resetBatchAll(){
  if(!await Toast.confirm('일괄 변환 탭의 모든 파일을 초기화할까요?')) return;
  resetBatchTxt();resetBatchCover();resetBatchEpub();
  _bStore.set({batchSplit:{enabled:_batchSplitPref(),template:'{N}화'}});   // ★ 전역 간격 분할 토글은 마지막 선택으로 (기본 켜짐)
  _syncBatchSplitControls();
  setShown(document.getElementById('batchResetBar'),false);
  ['batchProgWrap','batchResultBox','batchErrBox'].forEach(id=>{
    const el=document.getElementById(id);if(el)el.classList.remove('show');
  });
}

// ── EPUB 편집 탭 초기화 ──
function resetEditEpub(){
  _eStore.set({epubFile:null,epubZip:null,chapters:[],spineOrder:[],selectedChIdx:null,insTxtFiles:[],insTxtChapters:[],resultBlob:null,resultName:''});
  _eiStore.set({files:[],manualRows:0});
  document.getElementById('epubDrop').className='epub-drop';
  setShown(document.getElementById('epubInfo'),false);
  document.getElementById('epubInfo').textContent='';
  setShown(document.getElementById('extractImgBar'),false);
  setShown(document.getElementById('extractImgProgress'),false);
  ['editSec','insertSec','editIllSec','insTocSec','insIllSec'].forEach(id=>setShown(document.getElementById(id),false));
  setShown(document.getElementById('editResetBar'),false);
  renderEditIllTags();
  typeof clearEditResults==='function'&&clearEditResults();   // ★ Phase 44
  typeof resetDirectEditToc==='function'&&resetDirectEditToc();
  typeof clearEpubRawText==='function'&&clearEpubRawText();   // ★ Phase 64
  typeof clearEditEpubAudit==='function'&&clearEditEpubAudit();   // ★ EPUB 검수 카드
}
async function resetEditAll(){
  if(!await Toast.confirm('EPUB 편집 탭을 전부 초기화할까요?')) return;
  resetEditEpub();
}

// ════ 결과 stat 카드 렌더링 (최적화 5) ════
// ════════════════════════════════════════════════════════════
// ★ Phase 16: 작업 복원 — 변환 탭의 TXT 파일·목차 편집·메타데이터·표지를 IndexedDB(SettingsDB)에 자동 저장
//   새로고침·탭 닫힘 후 다시 열면 '이전 작업을 이어서 할까요?' 확인 → 파일을 다시 넣고 편집한 목차까지 복원
//   File 객체는 IndexedDB에 그대로 저장 가능(구조화 복제). 합계 300MB 초과·저장 실패는 조용히 건너뜀
// ════════════════════════════════════════════════════════════
const _SESSION_KEY='session_v1';
const _SESSION_MAX_BYTES=300*1024*1024;
let _sessionTimer=null, _sessionRestoring=false, _sessionTocEdited=false;

// ★ Phase 26: 설정 '이전 작업 이어서 하기 묻기' — 끄면 저장·확인 모두 하지 않음 (기본 켜짐)
//   체크박스가 아직 없으면(초기화 전) 저장값으로 판단
function _sessionRestoreEnabled(){
  const el=document.getElementById('optSessionRestore');
  if(el) return el.checked!==false;
  try{ return JSON.parse(localStorage.getItem('epub_extra')||'{}').sessionRestore!==false; }
  catch(e){ return true; }
}

// 설정 토글 — 끄면 예약된 저장 취소 + 저장된 작업 삭제, 켜면 지금 작업을 바로 저장
function onSessionRestoreToggle(){
  typeof saveExtraSettings==='function'&&saveExtraSettings();
  if(_sessionRestoreEnabled()){
    scheduleSessionSave();
    typeof Toast!=='undefined'&&Toast.info?.('다시 열 때 이전 작업을 이어서 할지 물어볼게요.');
    return;
  }
  clearTimeout(_sessionTimer);
  if(typeof SettingsDB!=='undefined') SettingsDB.remove(_SESSION_KEY).catch(()=>{});
  typeof Toast!=='undefined'&&Toast.info?.('이전 작업 복원을 껐어요. 저장된 작업도 지웠어요.');
}

function scheduleSessionSave(opts={}){
  if(opts.tocEdited) _sessionTocEdited=true;
  if(_sessionRestoring||typeof SettingsDB==='undefined') return;
  if(!_sessionRestoreEnabled()) return;   // ★ Phase 26
  clearTimeout(_sessionTimer);
  _sessionTimer=setTimeout(_saveSessionNow, 800);
}

async function _saveSessionNow(){
  try{
    if(!S.txtFiles.length){ await SettingsDB.remove(_SESSION_KEY); return; }
    const total=S.txtFiles.reduce((s,f)=>s+(f.size||0),0)+(S.coverFile?.size||0);
    if(total>_SESSION_MAX_BYTES) return;
    const val=id=>document.getElementById(id)?.value||'';
    await SettingsDB.set(_SESSION_KEY, {
      v:1, savedAt:Date.now(),
      files:[...S.txtFiles],
      tocItems:_sessionTocEdited?JSON.parse(JSON.stringify(S.tocItems||[])):null,
      meta:{title:val('title'), author:val('author'), series:val('series'), seriesIdx:val('seriesIdx'), bookGenre:val('bookGenre'), bookDesc:val('bookDesc'), pattern:val('pattern')},
      cover:(S.coverFile instanceof Blob)?S.coverFile:null,
    });
  }catch(e){ console.warn('[session] 저장 실패:', e?.name||e); }
}

function _timeAgo(ts){
  const m=Math.round((Date.now()-ts)/60000);
  if(m<1) return '방금';
  if(m<60) return m+'분 전';
  const h=Math.round(m/60);
  return h<24?h+'시간 전':Math.round(h/24)+'일 전';
}

// 앱 시작 시 1회 — 파일이 이미 있거나(.txt로 실행) 저장된 작업이 없으면 아무것도 하지 않음
async function offerSessionRestore(){
  if(typeof SettingsDB==='undefined') return;
  // ★ Phase 26: 설정에서 끈 경우 묻지 않음 — 이전 버전이 남긴 저장 작업도 정리
  if(!_sessionRestoreEnabled()){ SettingsDB.remove(_SESSION_KEY).catch(()=>{}); return; }
  let ses=null;
  try{ ses=await SettingsDB.get(_SESSION_KEY); }catch(e){ return; }
  if(!ses||!Array.isArray(ses.files)||!ses.files.length) return;
  if(window.__launchedWithFiles||S.txtFiles.length) return;
  const desc=ses.files.length+'개 파일'+(ses.tocItems?.length?' · 목차 편집 포함':'')+' · '+_timeAgo(ses.savedAt||Date.now());
  const ok=await Toast.confirm('이전 작업을 이어서 할까요? ('+desc+')');
  if(!ok){ SettingsDB.remove(_SESSION_KEY).catch(()=>{}); return; }
  await restoreSession(ses);
}

async function restoreSession(ses){
  _sessionRestoring=true;
  try{
    typeof switchPage==='function'&&switchPage('convert');
    handleTxt(ses.files, false);
    if(ses.cover instanceof Blob){
      const cf=ses.cover instanceof File?ses.cover:new File([ses.cover],'cover.jpg',{type:ses.cover.type||'image/jpeg'});
      handleCover([cf]);
    }
    // 자동 목차 감지(previewToc)가 끝날 때까지 기다린 뒤 편집한 목차·메타 덮어쓰기
    const t0=Date.now();
    while(!S.tocItems.length&&Date.now()-t0<15000) await new Promise(r=>setTimeout(r,150));
    if(Array.isArray(ses.tocItems)&&ses.tocItems.length){
      S.tocItems=ses.tocItems;
      _sessionTocEdited=true;
      typeof _tocTouch==='function'&&_tocTouch();
      typeof renderTocItems==='function'&&renderTocItems();
      typeof updateTocStat==='function'&&updateTocStat();
      typeof updateTocEditBanner==='function'&&updateTocEditBanner();
    }
    const m=ses.meta||{};
    ['title','author','series','seriesIdx','bookGenre','bookDesc','pattern'].forEach(id=>{
      const el=document.getElementById(id);
      if(el&&typeof m[id]==='string'&&m[id]) el.value=m[id];
    });
    Toast.success('이전 작업을 복원했어요.');
  }catch(e){
    console.warn('[session] 복원 실패:', e);
    Toast.warn('이전 작업을 복원하지 못했어요.');
  }finally{
    _sessionRestoring=false;
    scheduleSessionSave();
  }
}

// 메타데이터 입력도 자동 저장 대상
function setupSessionAutosave(){
  ['title','author','series','seriesIdx','bookGenre','bookDesc','pattern'].forEach(id=>{
    document.getElementById(id)?.addEventListener('input', ()=>scheduleSessionSave());
  });
  setTimeout(()=>{ offerSessionRestore(); }, 700);   // launchQueue(.txt로 실행)가 먼저 처리되도록 잠시 뒤
}

function resetConvertTxt(){
  // ★ Phase 16: 저장된 작업도 함께 삭제
  _sessionTocEdited=false; clearTimeout(_sessionTimer);
  if(typeof SettingsDB!=='undefined') SettingsDB.remove(_SESSION_KEY).catch(()=>{});
  // ★ 목차·감지 상태도 함께 초기화 (이전: tocItems가 남아 자동 미리보기 OFF일 때 새 파일을 이전 목차로 자름)
  S.txtFiles=[];S._rawTextFull=[];S.tocItems=[];_tocDropLines=[];_chaptersCache=null;_chaptersCacheKey='';
  // ★ Phase 10: 목차 편집 UI 상태·디코딩 캐시·이전 변환 결과도 함께 정리
  _tocSelectedIdxs.clear(); _tocPendingTitleIdx=null; _tocFilterQ=''; _tocUndoStack.length=0;
  clearTextCache();
  _resetConvertResultUi();
  // ★ window 단일 소유권: 전역 분할 상태 완전 초기화
  window._autoSplitActive=false;
  window._autoSplitLines=null;
  window._fullRawLines=[];
  // DOM 잔재 정리
  document.getElementById('hybrid-suggest-btn')?.remove();
  document.getElementById('title-template-bar')?.remove();
  // ★ splitBtn 원상 복구 — _syncSplitBtn(parser.js)으로 단일 관리 (항상 정의돼 있어 폴백 분기 제거)
  _syncSplitBtn('reset');
  document.getElementById('txtDz').className='dz';
  // ★ UX-PD: 파일 리셋 → 목차 확인·간격 분할 버튼 비활성 (.is-idle + disabled)
  setPatIdle(true);
  setShown(document.getElementById('txtInfo'),false);
  setShown(document.getElementById('txtFileList'),false);
  const sl=document.getElementById('txtSortList'); if(sl) sl.innerHTML='';
  document.getElementById('tocPanel')?.classList.remove('show');
  ['title','author','series','seriesIdx','bookGenre','bookDesc','pattern'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  setShown(document.getElementById('convertResetBar'),false);
  // ★ Phase 33: 감지 결과 상자는 숨기지 않고 빈 안내로 되돌림 (S.tocItems=[] 구독 → updateFeedFromToc)
  // ★ Phase 16: 하단 바는 S.txtFiles=[] 구독 알림으로 갱신
}
function resetConvertCover(){
  S.coverFile=null;
  S._coverAuto=false;
  document.getElementById('coverDz')?.classList.remove('ok'); // className 덮어쓰기 금지 — dz-compact 유지
  const t=document.getElementById('coverThumb');
  if(t)t.innerHTML=COVER_THUMB_EMPTY_HTML;
  document.getElementById('coverName').textContent='';
  const inp=document.getElementById('coverUrlInp');if(inp)inp.value='';
}
async function resetConvertAll(){
  if(!await Toast.confirm('변환 탭의 모든 파일과 설정을 초기화할까요?')) return;
  resetConvertTxt();resetConvertCover();

  // ★ B-FIX-05: 대용량 상태 명시적 해제 → GC 수거 유도
  if(_sStore.get().tocItems && _sStore.get().tocItems.length > 0){
    _sStore.get().tocItems.length = 0;
  }
  _sStore.set({illFiles:[],tocItems:[],epubBlob:null,manualCnt:0});

  // ★ B-FIX-01: 초기화 시 _encCache도 정리 (+ Phase 10 디코딩 캐시)
  _encCache.clear();
  clearTextCache();

  // ★ PERF-GC: illTags 내 Blob URL 전체 해제 후 replaceChildren() — innerHTML 대비 GC 친화적
  const illTagsEl = document.getElementById('illTags');
  if(illTagsEl){
    illTagsEl.querySelectorAll('img[data-obj-url]').forEach(img => URL.revokeObjectURL(img.dataset.objUrl));
    illTagsEl.replaceChildren(); // innerHTML = '' 대신 — DOM 자식 분리 + 이벤트 핸들러 자동 GC
  }
  // manualIlls도 동일하게 처리
  const manualEl = document.getElementById('manualIlls');
  if(manualEl) manualEl.replaceChildren();

  document.getElementById('illDz').className='dz';
  ['progWrap','resultBox','errBox','splitSec'].forEach(id=>{
    const el=document.getElementById(id);
    if(el){el.classList.remove('show');if(id==='splitSec')setShown(el,false);}
  });
}
