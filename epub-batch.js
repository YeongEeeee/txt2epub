// ════════════════════════════════════════════════
// epub-batch.js — 일괄 EPUB 수정을 여러 Worker로 나눠 처리 (Phase 65)
// NovelEPUB | TXT → EPUB3
//
// 같은 파일이 두 곳에서 실행됨
//   · 화면(index.html)  — createEpubPool: 파일을 Worker에 나눠 줌
//   · Worker            — computeEpubFix 실행 (파일 끝의 _initEpubBatchWorker)
//
// ★ Worker는 계산만 함 (읽기 → 맞춤법·책 정보 → 압축 → 저장 전 검사)
//   원본 덮어쓰기(변경 확인 → 백업 → 쓰기 → 크기 확인)는 화면 쪽 overwriteFolderEpub이 한 권씩
//
// 의존성: JSZip · spell.js · epub-gen.js(validateEpubZip) · epub-audit.js(fixEpubSpelling·addEpubBook) · epub-folder.js(checkEpubResult)
// 내보내는 심볼: computeEpubFix, epubPoolSize, createEpubPool
// ════════════════════════════════════════════════
/* global JSZip, fixEpubSpelling, addEpubBook, checkEpubResult, importScripts */

'use strict';

// EPUB 1개 수정 — 원본은 건드리지 않음 · DOM 비의존 (화면·Worker 공용)
//   opts: {bookOnly, skip:[표기], info:{author,genres,desc}|null, level}
//   반환: {count, added, blob|null(바뀐 것 없음), problems, bytes(원본 ArrayBuffer), opf(새 패키지 문서)}
async function computeEpubFix(file, opts={}){
  const bytes=await file.arrayBuffer();
  const src=await JSZip.loadAsync(bytes);
  const r=opts.bookOnly?{zip:src, count:0}:await fixEpubSpelling(src,{skip:opts.skip||[]});
  const bk=await addEpubBook(r.zip, opts.info||{}, !opts.bookOnly);   // ★ Phase 70: 찾은 정보가 없어도 판매용 태그는 지움
  if(!r.count&&!bk.added.length) return {count:0, added:[], blob:null, problems:[], bytes, opf:''};
  const blob=await bk.zip.generateAsync({type:'blob',mimeType:'application/epub+zip',compression:'DEFLATE',compressionOptions:{level:opts.level||6}});
  const problems=await checkEpubResult(blob, src, new Uint8Array(bytes.slice(0,128)));
  const opfName=Object.keys(bk.zip.files).find(n=>n.endsWith('.opf'));
  return {count:r.count, added:bk.added, blob, problems, bytes, opf:opfName?await bk.zip.file(opfName).async('string'):''};
}

// Worker 수 — 화면용으로 코어 1개를 남기고 최대 4개 (메모리가 적은 기기는 2개)
function epubPoolSize(files, cores, memGB){
  const n=Math.min(4, Math.max(1,(cores||2)-1), Math.max(1,files||1));
  return memGB&&memGB<4?Math.min(2,n):n;
}

const EPUB_POOL_BYTES=300*1024*1024;   // 동시에 다루는 원본 크기 합 — 넘으면 앞 파일이 끝나기를 기다림 (더 큰 파일은 혼자)

// → {size, run(file, opts), close()}
//   Worker를 만들 수 없거나 도중에 죽으면 그 파일부터 화면에서 처리 (이전 방식) — 결과는 같고 느릴 뿐
function createEpubPool(files, env={}){
  const nav=typeof navigator!=='undefined'?navigator:{};
  const make=env.makeWorker||(()=>new Worker('epub-batch.js'));
  const compute=env.compute||computeEpubFix, limit=env.limit||EPUB_POOL_BYTES;
  const size=env.size||epubPoolSize(files, nav.hardwareConcurrency, nav.deviceMemory);
  const idle=[], all=new Set(), waiting=[];
  let busyBytes=0, broken=typeof Worker==='undefined'&&!env.makeWorker, seq=0, mainTurn=Promise.resolve();

  const acquire=async n=>{
    while(busyBytes>0&&busyBytes+n>limit) await new Promise(r=>waiting.push(r));
    busyBytes+=n;
  };
  const release=n=>{ busyBytes-=n; waiting.splice(0).forEach(r=>r()); };
  const drop=w=>{ all.delete(w); try{ w.terminate(); }catch(e){} };
  // 화면에서 처리할 때는 한 권씩 — 여러 권을 겹쳐도 빨라지지 않고 메모리만 더 씀
  const onMain=(file, opts)=>{ const p=mainTurn.then(()=>compute(file, opts)); mainTurn=p.then(()=>{},()=>{}); return p; };

  const onWorker=(w, file, opts)=>new Promise((resolve,reject)=>{
    const id=++seq;
    const done=fn=>v=>{ clearTimeout(timer); w.onmessage=w.onerror=w.onmessageerror=null; fn(v); };
    const die=done(msg=>{ drop(w); reject(Object.assign(new Error(msg),{workerDied:true})); });
    const timer=setTimeout(()=>die('응답 없음'), 120000+Math.ceil((file.size||0)/1048576)*2000);
    w.onmessage=e=>{
      const m=e.data||{};
      if(m.id!==id) return;
      if(m.error) done(()=>{ idle.push(w); reject(Object.assign(new Error(m.error.message),{name:m.error.name})); })();
      else done(()=>{ idle.push(w); resolve(m.result); })();
    };
    w.onerror=e=>{ e?.preventDefault?.(); die(e?.message||'Worker 오류'); };
    w.onmessageerror=()=>die('Worker 결과를 읽을 수 없음');
    try{ w.postMessage({id, file, opts}); }catch(e){ die(e?.message||'Worker로 보낼 수 없음'); }
  });

  async function run(file, opts){
    await acquire(file.size||0);
    try{
      let w=null;
      if(!broken){
        try{ w=idle.pop()||null; if(!w){ w=make(); all.add(w); } }
        catch(e){ broken=true; console.warn('[epubPool] Worker를 만들 수 없어 화면에서 처리:', e?.message); }
      }
      if(!w) return await onMain(file, opts);
      try{ return await onWorker(w, file, opts); }
      catch(e){
        if(!e.workerDied) throw e;   // 파일 자체의 오류 — 다시 해도 같음
        broken=true;                 // 남은 파일도 화면에서 — 같은 원인으로 계속 죽는 것을 막음
        console.warn('[epubPool] Worker 중단, 화면에서 다시 처리:', file.name, e.message);
        return await onMain(file, opts);
      }
    }finally{ release(file.size||0); }
  }
  return {size, run, close(){ all.forEach(drop); idle.length=0; }};
}

// ── Worker로 실행될 때 ──
(function _initEpubBatchWorker(){
  if(typeof document!=='undefined'||typeof importScripts!=='function') return;
  importScripts('lib/jszip.min.js','spell.js','epub-gen.js','epub-audit.js','epub-folder.js');
  self.onmessage=async e=>{
    const {id, file, opts}=e.data||{};
    try{
      const result=await computeEpubFix(file, opts);
      self.postMessage({id, result}, [result.bytes]);
    }catch(err){
      self.postMessage({id, error:{name:err?.name||'Error', message:err?.message||String(err)}});
    }
  };
})();
