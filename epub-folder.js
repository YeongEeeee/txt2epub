// ════════════════════════════════════════════════
// epub-folder.js — 원본 덮어쓰기: 폴더째 저장 · 덮어쓰기 전 백업 · 저장 전 구조 검사 (Phase 45)
// NovelEPUB | TXT → EPUB3
//
// 의존성:
//   epub-gen.js — validateEpubZip
//   core.js     — Toast, SettingsDB, B, escHtml, yieldToMain
//   convert.js  — handleBatchEpub, saveEpubBlob, setShown
//   JSZip
// 내보내는 심볼:
//   checkEpubResult, compareEpubStructure, epubProblemText
//   folderSaveSupported, openEpubFolder, collectFolderEpubs, epubFolderEntry, overwriteFolderEpub, ensureFolderPermission
//   keepOriginalBackup, renderEpubBackups, restoreEpubBackup, clearEpubBackups
//
// ★ 덮어쓰기는 되돌릴 수 없음 → 순서를 지킴: 원본 확인 → 새 파일 검사 → 백업(크기 확인) → 쓰기(크기 확인, 틀리면 백업으로 복원)
//   어느 단계든 실패하면 원본을 건드리지 않음
// ════════════════════════════════════════════════
/* global validateEpubZip, Toast, SettingsDB, B, escHtml, yieldToMain, handleBatchEpub, saveEpubBlob, setShown, JSZip */

'use strict';

// ════════════════════════════════════════════════
// 저장 전 구조 검사 — 원본보다 나빠진 항목만 문제로 봄 (원래 있던 문제로 저장을 막지 않음)
// ════════════════════════════════════════════════
// 검사 결과 두 개 비교 → 나빠진 항목 [{label, issue}] (순수 함수)
function compareEpubStructure(before, after){
  const prev=new Map((before?.checks||[]).map(c=>[c.id,c]));
  return (after?.checks||[]).filter(c=>!c.ok&&(c.count||0)>(prev.get(c.id)?.count||0)).map(c=>{
    const old=new Set(prev.get(c.id)?.issues||[]);
    return {label:c.label, issue:c.issues.find(t=>!old.has(t))||c.issues[0]||''};
  });
}
function epubProblemText(problems){
  const p=problems||[];
  return p.slice(0,3).map(x=>x.label+(x.issue?' — '+x.issue:'')).join(' / ')+(p.length>3?` 외 ${p.length-3}건`:'');
}
// 읽기 순서(spine)의 문서 수 — 본문이 통째로 빠진 결과를 잡음
async function _spineCount(zip){
  const c=await zip.file('META-INF/container.xml')?.async('string');
  const p=c?.match(/<rootfile\b[^>]*full-path="([^"]+)"/)?.[1]||Object.keys(zip.files).find(f=>f.endsWith('.opf'));
  const opf=p?await zip.file(p)?.async('string'):'';
  return (String(opf||'').match(/<(?:\w+:)?itemref\b/g)||[]).length;
}
// blob을 실제로 다시 열어 검사 → 문제 목록 (빈 배열 = 저장해도 됨)
//   srcZip: 원본 JSZip · srcHead: 원본 앞 128바이트 (없으면 mimetype 항목은 원본과 비교하지 않음)
async function checkEpubResult(blob, srcZip, srcHead, opts={}){
  let zip;
  try{ zip=await JSZip.loadAsync(blob); }
  catch(e){ return [{label:'새 EPUB을 열 수 없음', issue:e?.message||''}]; }
  const out=[];
  const n0=await _spineCount(srcZip), n1=await _spineCount(zip);
  if(n1<n0) out.push({label:'본문 문서가 줄었음', issue:`${n0}개 → ${n1}개`});
  const head=blob.slice?new Uint8Array(await blob.slice(0,128).arrayBuffer()):new Uint8Array(blob).slice(0,128);
  const after=await validateEpubZip(zip, head, opts);
  if(after.passed===after.total) return out;   // 모두 통과면 원본 검사는 생략 (큰 폴더에서 시간 절반)
  const before=await validateEpubZip(srcZip, srcHead||head, opts);
  return out.concat(compareEpubStructure(before, after));
}

// ════════════════════════════════════════════════
// 폴더 열기 — File System Access API (Chrome·Edge 데스크톱)
// ════════════════════════════════════════════════
const EPUB_BACKUP_DIR='_backup';
const EPUB_FOLDER_AUDIT_MAX=100;   // 이보다 많으면 미리 검수하지 않음 (수천 개의 검수 결과를 메모리에 쌓지 않게) — 저장할 때 검사
const _epubEntryOf=new WeakMap();   // File → {handle, dir, path, root}
function epubFolderEntry(file){ return file&&typeof file==='object'?_epubEntryOf.get(file)||null:null; }
function folderSaveSupported(){ return typeof window!=='undefined'&&typeof window.showDirectoryPicker==='function'; }

// 폴더와 하위 폴더의 EPUB → [{handle, dir, path}] · 백업 폴더·숨김 폴더 제외
async function collectFolderEpubs(root, maxDepth=5){
  const out=[];
  const walk=async (dir, prefix, depth)=>{
    for await (const [name,h] of dir.entries()){
      if(h.kind==='directory'){
        if(depth<maxDepth&&name!==EPUB_BACKUP_DIR&&!name.startsWith('.')) await walk(h, prefix+name+'/', depth+1);
      }else if(/\.epub$/i.test(name)) out.push({handle:h, dir, path:prefix+name});
    }
  };
  await walk(root,'',0);
  return out;
}
async function openEpubFolder(){
  if(!folderSaveSupported()){ Toast.warn('폴더 저장은 Chrome·Edge 데스크톱에서만 쓸 수 있어요.'); return; }
  let root;
  try{ root=await window.showDirectoryPicker({id:'novelepub-folder', mode:'readwrite'}); }
  catch(e){ if(e?.name!=='AbortError') Toast.error('폴더를 열지 못했어요: '+escHtml(e?.message||'알 수 없는 오류')); return; }
  try{
    const list=await collectFolderEpubs(root);
    if(!list.length){ Toast.warn('이 폴더에 EPUB 파일이 없어요.'); return; }
    const files=[];
    for(const it of list){
      try{
        const f=await it.handle.getFile();
        _epubEntryOf.set(f,{...it, root});
        files.push(f);
      }catch(e){ console.warn('[openEpubFolder]',it.path,e); }
    }
    handleBatchEpub(files);
    Toast.info(`EPUB ${files.length}개 — 변환을 시작하면 고친 파일을 원본 자리에 저장해요. 원본은 ${EPUB_BACKUP_DIR} 폴더에 먼저 복사해요.`,5000);
  }catch(e){
    Toast.error('폴더를 읽지 못했어요: '+escHtml(e?.message||'알 수 없는 오류'));
  }
}
// 저장 직전 쓰기 권한 확인 (탭을 오래 두면 권한이 풀릴 수 있음)
async function ensureFolderPermission(files){
  const roots=new Set((files||[]).map(f=>epubFolderEntry(f)?.root).filter(Boolean));
  for(const r of roots){
    if(typeof r.queryPermission!=='function') continue;
    if(await r.queryPermission({mode:'readwrite'})==='granted') continue;
    if(await r.requestPermission({mode:'readwrite'})!=='granted') return false;
  }
  return true;
}
// 백업 폴더 이름 — '2026-12-29_044100' (한 번의 변환이 한 폴더)
function epubBackupStamp(d=new Date()){
  const p=n=>String(n).padStart(2,'0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
async function _writeHandle(handle, data){
  const w=await handle.createWritable();   // 임시 파일에 쓰고 close에서 바꿔치기 — 도중에 멈춰도 원본은 그대로
  try{ await w.write(data); await w.close(); }
  catch(e){ try{ await w.abort(); }catch(x){} throw e; }
}
// 원본을 root/_backup/<stamp>/<원래 경로>에 복사하고 크기를 확인
async function _backupToFolder(entry, stamp, bytes){
  let dir=await entry.root.getDirectoryHandle(EPUB_BACKUP_DIR,{create:true});
  dir=await dir.getDirectoryHandle(stamp,{create:true});
  const parts=entry.path.split('/'), name=parts.pop();
  for(const p of parts) dir=await dir.getDirectoryHandle(p,{create:true});
  const h=await dir.getFileHandle(name,{create:true});
  await _writeHandle(h, bytes);
  if((await h.getFile()).size!==bytes.byteLength) throw new Error('백업 파일 크기가 원본과 달라요');
}
// 폴더에서 연 EPUB 1개를 원본 자리에 저장 → 새 File (목록의 파일을 이것으로 바꿔야 다시 변환할 수 있음)
//   bytes: 고치기 전에 읽어 둔 원본 ArrayBuffer · srcZip: 그 원본의 JSZip
//   checked: 이미 끝낸 저장 전 검사 결과(문제 목록) — 일괄 처리는 Worker에서 검사함. 없으면 여기서 검사
async function overwriteFolderEpub(file, blob, bytes, srcZip, stamp, checked){
  const entry=epubFolderEntry(file);
  if(!entry) throw new Error('폴더에서 연 파일이 아니에요');
  const now=await entry.handle.getFile();
  if(now.size!==file.size||now.lastModified!==file.lastModified) throw new Error('파일이 그사이 바뀌어 저장하지 않았어요 — 폴더를 다시 열어 주세요');
  const problems=Array.isArray(checked)?checked:await checkEpubResult(blob, srcZip, new Uint8Array(bytes.slice(0,128)));
  if(problems.length) throw new Error('저장 전 검사에서 막았어요 (원본 그대로): '+epubProblemText(problems));
  try{ await _backupToFolder(entry, stamp, bytes); }
  catch(e){ throw new Error('백업하지 못해 저장하지 않았어요 (원본 그대로): '+(e?.message||e)); }
  await _writeHandle(entry.handle, blob);
  let saved=await entry.handle.getFile();
  if(saved.size!==blob.size){
    await _writeHandle(entry.handle, bytes);
    throw new Error('저장한 크기가 달라 원본으로 되돌렸어요');
  }
  _epubEntryOf.set(saved, entry);
  return saved;
}

// ════════════════════════════════════════════════
// 한 파일씩 저장할 때의 백업 — 저장 창으로 고른 파일은 폴더에 접근할 수 없어 브라우저(IndexedDB)에 최근 원본을 보관
// ════════════════════════════════════════════════
const _BACKUP_KEY='epubBackups';
const EPUB_BACKUP_KEEP=5, EPUB_BACKUP_MAX=200*1024*1024;
// 보관 목록 정리 — 최근 것부터 개수·용량 안에서 (방금 넣은 것은 항상 남김, 순수 함수)
function trimEpubBackups(list, keep=EPUB_BACKUP_KEEP, max=EPUB_BACKUP_MAX){
  let sum=0;
  return (list||[]).slice().sort((a,b)=>b.at-a.at).filter((x,i)=>{
    if(i>=keep) return false;
    sum+=x.blob?.size||0;
    return i===0||sum<=max;
  });
}
async function _readEpubBackups(){
  try{ const l=await SettingsDB.get(_BACKUP_KEY); return Array.isArray(l)?l:[]; }catch(e){ return []; }
}
// 원본 보관 → 실제로 저장됐는지 다시 읽어 확인 (SettingsDB.set은 실패를 알리지 않음)
async function keepOriginalBackup(name, bytes){
  const at=Date.now();
  const blob=new Blob([bytes],{type:'application/epub+zip'});
  await SettingsDB.set(_BACKUP_KEY, trimEpubBackups([{name, at, blob}, ...await _readEpubBackups()]));
  const ok=(await _readEpubBackups()).some(x=>x.at===at&&x.blob?.size===blob.size);
  renderEpubBackups();
  return ok;
}
async function renderEpubBackups(){
  const box=document.getElementById('epubBackupBox'), host=document.getElementById('epubBackupList');
  if(!box||!host) return;
  const list=trimEpubBackups(await _readEpubBackups());
  const head=document.getElementById('epubBackupHead');
  if(head) head.textContent=`덮어쓰기 전 원본 ${list.length}개`;
  host.replaceChildren(...list.map(x=>{
    const row=document.createElement('div'); row.className='flex-row-sb u-mb-6';
    const nm=document.createElement('span'); nm.className='txt-meta-sm u-minw-0 u-trunc';
    nm.textContent=x.name+' · '+new Date(x.at).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    nm.title=x.name;
    const b=document.createElement('button'); b.type='button'; b.className='btn btn-ghost btn-sm';
    b.dataset.action='restoreEpubBackup'; b.dataset.at=String(x.at); b.textContent='원본 저장';
    row.append(nm,b);
    return row;
  }));
  setShown(box, list.length>0);
}
async function restoreEpubBackup(at){
  const x=(await _readEpubBackups()).find(v=>v.at===Number(at));
  if(!x){ Toast.warn('보관된 원본을 찾지 못했어요.'); renderEpubBackups(); return; }
  const r=await saveEpubBlob(x.blob, x.name);
  if(r.status!=='cancel') Toast.success(escHtml(r.name)+' 원본을 저장했어요');
}
async function clearEpubBackups(){
  if(!await Toast.confirm('브라우저에 보관한 원본을 모두 지울까요?')) return;
  await SettingsDB.remove(_BACKUP_KEY);
  renderEpubBackups();
}
