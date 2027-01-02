// ════════════════════════════════════════════════
// edit.js — EPUB 편집 탭, 삽화 삽입, 직접 편집
// NovelEPUB | TXT → EPUB3
//
// 의존성: core.js → settings.js → convert.js → parser.js → epub-gen.js
// ════════════════════════════════════════════════

/* global Toast, S, B, E, EI, _eStore, _eiStore, yieldToMain, RecoverableError,
   escHtml, escAttr, buildEpub, JSZip, fileToText, fileToAB, convertImageFile,
   buildCombinedPat, clearChipSelection, _chipSelected, bestPat, PAT_PRESETS,
   previewCoverUrl, applyCoverUrl, handleIllFiles, addManualIllRow,
   _askGeminiForPattern, guessPatternFromExample, getCssVar,
   saveCssSettings, saveExtraSettings, updateCssPreview, updateSettingsSummary,
   renderTocItems, updateTocStat,
   _epubResolve, _audCopyZip, checkEpubResult, epubProblemText, _backupBeforeSave, _streamSaveAvailable, auditEpubZip, fixEpubSpelling, renderEpubAuditCard, epubAuditOptions, epubSaveName, saveEpubBlob */

'use strict';

// ══════════════════════════════════════════
// ✏️  Module: EditEpub (EPUB 편집 진입)
// ══════════════════════════════════════════
// epubDrop 이벤트는 setupDz에서 처리

// ══════════════════════════════════════════
// 🔧 Module: EpubStructure (OPF·NCX 파싱)
// ══════════════════════════════════════════

// OPF spine toc 속성 → manifest → href 순서로 메인 NCX를 정확히 찾음
// bookN_toc.ncx 같은 챕터별 NCX를 잘못 잡는 버그 방지
function findMainNcx(zipFiles, opfText, opfBase){
  const keys=Object.keys(zipFiles);
  // 1순위: spine toc="id" → manifest에서 해당 id의 href
  const tocIdM=opfText.match(/<spine[^>]+toc="([^"]+)"/);
  if(tocIdM){
    const esc=tocIdM[1].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const tocHrefM=opfText.match(new RegExp('<item[^>]+id="'+esc+'"[^>]+href="([^"]+)"'));
    if(tocHrefM){
      const full=(opfBase+tocHrefM[1]).replace(/\/\//g,'/');
      if(keys.find(f=>f===full)) return full;
    }
  }
  // 2순위: 파일명이 정확히 'toc.ncx'
  const exact=keys.find(f=>f.endsWith('/toc.ncx')||f==='toc.ncx');
  if(exact) return exact;
  // 3순위: 단 하나의 .ncx만 있으면 그게 메인
  const allNcx=keys.filter(f=>f.endsWith('.ncx'));
  if(allNcx.length===1) return allNcx[0];
  // 4순위: 경로 가장 짧은 .ncx (루트에 가까운 것)
  if(allNcx.length>1) return allNcx.sort((a,b)=>a.length-b.length||a.localeCompare(b))[0];
  return null;
}

// OPF manifest에서 nav.xhtml을 정확히 찾음
function findNavXhtml(zipFiles, opfText, opfBase){
  const keys=Object.keys(zipFiles);
  // 1순위: manifest에서 properties="nav" 항목
  const m1=opfText.match(/<item[^>]+properties="[^"]*\bnav\b[^"]*"[^>]+href="([^"]+)"/);
  const m2=opfText.match(/<item[^>]+href="([^"]+)"[^>]+properties="[^"]*\bnav\b[^"]*"/);
  const navHref=(m1||m2||[])[1];
  if(navHref){
    const full=(opfBase+navHref).replace(/\/\//g,'/');
    if(keys.find(f=>f===full)) return full;
  }
  // 2순위: 파일명이 정확히 'nav.xhtml'
  return keys.find(f=>f.endsWith('/nav.xhtml')||f==='nav.xhtml')||null;
}

// 챕터별 NCX 구조 감지 (bookN_toc.ncx 패턴)
function detectPerChapterNcx(zipFiles, opfText, opfBase){
  const keys=Object.keys(zipFiles);
  const perNcx=keys.filter(f=>/book\d+_toc\.ncx/.test(f));
  if(perNcx.length<2) return null;
  const rel=perNcx[0].replace(opfBase,'');
  if(!opfText.includes(`href="${rel}"`)) return null;
  return {type:'per-chapter', opfBase};
}

// ★ Phase 12: OPF 경로는 META-INF/container.xml의 rootfile에서 읽음 (없거나 깨졌으면 .opf 탐색 폴백)
//   이전: 경로마다 container.match(...)[1]을 직접 호출 → container.xml이 없으면 TypeError,
//         메타 읽기는 container 대신 '.opf로 끝나는 첫 파일'을 써서 OPF가 여러 개면 엉뚱한 파일을 읽음
async function _epubOpfPath(zip){
  const cf=zip?.file('META-INF/container.xml');
  if(cf){
    const xml=await cf.async('text');
    const m=xml.match(/full-path="([^"]+)"/);
    if(m&&zip.file(m[1])) return m[1];
  }
  const found=Object.keys(zip?.files||{}).find(f=>/\.opf$/i.test(f));
  if(found) return found;
  throw new Error('EPUB 구조를 읽을 수 없어요 (container.xml / OPF 없음).');
}

// ★ Phase 12: 편집 결과 EPUB의 dcterms:modified 갱신 — 리더기·서재 앱이 '새 버전'으로 인식
//   EPUB3 패키지만 처리 (EPUB2 OPF에는 property 메타가 허용되지 않음)
async function _touchOpfModified(zip, opfPath){
  const f=zip?.file(opfPath); if(!f) return;
  let opf=await f.async('text');
  if(!/<(?:\w+:)?package\b[^>]*\bversion="3/.test(opf)) return;
  const now=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
  const rx=/(<(?:\w+:)?meta\b[^>]*\bproperty="dcterms:modified"[^>]*>)[^<]*(<\/(?:\w+:)?meta>)/;
  if(rx.test(opf)) opf=opf.replace(rx,(m,a,b)=>a+now+b);
  else opf=opf.replace(/<\/((?:\w+:)?)metadata>/,(m,p)=>'<'+p+'meta property="dcterms:modified">'+now+'</'+p+'meta>\n'+m);
  zip.file(opfPath,opf);
}

// ════════════════════════════════════════════════════════
// ★ Phase 44: 편집 결과 저장 — 원래 파일명 그대로, 저장한 EPUB을 이어서 편집
//   이전: 저장 뒤에도 처음 불러온 원본(E.epubZip)을 기준으로 다음 편집을 함
//     → 이름이 같아지면 '목차 수정 저장 → CSS 수정 저장'에서 뒤 저장이 앞의 목차 수정을 지움
//   결과 {blob, name, base, kind} — base는 그 결과를 만들 때의 E.epubZip
// ════════════════════════════════════════════════════════
let _editOrigin=null;      // ★ Phase 45: 처음 불러온 원본 {name, ab, kept} — 덮어쓰기 전에 한 번 보관
const _epubHeadOf=new WeakMap();   // 편집 기준 zip → 앞 128바이트 (저장 전 구조 검사의 mimetype 비교용)
let _savedEditBlob=null;   // 지금 편집 중인 EPUB을 만든 결과 (같은 결과를 다시 저장하는 경우 구분)
function clearEditResults(){
  _savedEditBlob=null;
  E.resultBlob=null; E.resultName=''; _insertResult=null; _directEditResult=null;
  document.getElementById('editResultBox')?.classList.remove('show');
  setShown(document.getElementById('directEditResultBox'),false);
  document.getElementById('editProgWrap')?.classList.remove('show');
  document.getElementById('directEditProgWrap')?.classList.remove('show');
}
// 저장한 편집의 입력을 비움 — 이어서 적용할 때 같은 챕터·삽화·CSS가 두 번 들어가지 않게
function _clearAppliedEditInputs(kind){
  if(kind==='insert'){
    E.insTxtFiles=[]; E.insTxtChapters=[]; EI.files=[];
    const inp=document.getElementById('insTxtIn'); if(inp) inp.value='';
    document.getElementById('insTxtDrop')?.classList.remove('ok');
    document.getElementById('insManualIlls')?.replaceChildren();
    ['insTxtInfo','insTocSec','editIllSec'].forEach(id=>setShown(document.getElementById(id),false));
    renderEditIllTags();
  }else if(kind==='ill'){
    _directEditIllFiles=[];
    renderDirectEditIllTags();
    document.getElementById('directEditIllManualList')?.replaceChildren();
  }else if(kind==='css'){
    const ta=document.getElementById('directEditCssInput'); if(ta) ta.value='';
  }else if(kind==='toc'){
    ['directEditTitle','directEditAuthor'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
  }
}
async function _saveEditResult(res){
  if(!res?.blob) return false;
  const again=res.blob===_savedEditBlob;
  if(!again&&res.base!==E.epubZip){
    const ok=await Toast.confirm('이 결과를 만든 뒤에 다른 편집을 저장했어요. 이 결과에는 그 편집이 들어 있지 않아서, 같은 파일에 덮어쓰면 사라져요. 그래도 저장할까요?');
    if(!ok) return false;
  }
  // ★ Phase 45: 원본보다 나빠진 결과는 저장하기 전에 알림 · 덮어쓰기 전에 원본 보관
  if(!res.checked){
    let bad=[];
    try{ bad=await checkEpubResult(res.blob, res.base, _epubHeadOf.get(res.base)); }
    catch(e){ bad=[{label:'구조 검사를 끝내지 못함', issue:e?.message||''}]; }
    if(bad.length&&!await Toast.confirm('저장 전 검사에서 원본보다 나빠진 곳을 찾았어요. '+epubProblemText(bad)+' — 덮어쓰지 않으려면 취소하세요. 그래도 저장할까요?')) return false;
    res.checked=true;
  }
  if(_editOrigin&&!_editOrigin.kept&&_streamSaveAvailable()){
    if(!await _backupBeforeSave(_editOrigin.name, async ()=>_editOrigin.ab)) return false;
    _editOrigin={name:_editOrigin.name, ab:null, kept:true};
  }
  const r=await saveEpubBlob(res.blob, res.name);
  if(r.status==='cancel'){ Toast.info('저장을 취소했어요.',2000); return false; }
  if(!again){
    await loadEpub(new File([res.blob], r.name, {type:'application/epub+zip'}), {continued:true});
    _savedEditBlob=res.blob;
    _clearAppliedEditInputs(res.kind);
  }
  const what=res.count?'맞춤법 '+res.count+'곳을 고쳐 ':'';
  Toast.success(what+escHtml(r.name)+(r.status==='saved'?' 파일로 저장했어요':' 파일을 받았어요 — 같은 이름이 있으면 브라우저가 (1)을 붙일 수 있어요')+' · 이어서 편집할 수 있어요',5000);
  return true;
}

// continued: 방금 저장한 결과를 이어서 편집 — 결과 카드는 그대로 둠
async function loadEpub(file,{continued=false}={}){
  // ★ Phase 12: 확장자 대소문자 무시 (.EPUB도 허용)
  if(!file||!/\.epub$/i.test(file.name))return;
  if(!continued) clearEditResults();   // ★ Phase 44: 다른 EPUB이면 이전 EPUB의 결과를 저장하지 않게
  E.epubFile=file;
  document.getElementById('epubDrop')?.classList.add('ok');
  const infoEl=document.getElementById('epubInfo');
  if(infoEl){ setShown(infoEl,true); infoEl.textContent='로딩 중...'; }
  setShown(document.getElementById('editResetBar'),true);
  const ab=await fileToAB(file);
  // ★ Phase 12: 손상·비EPUB 파일은 전역 '예기치 않은 오류' 대신 원인을 안내
  let opfPath;
  try{
    E.epubZip=await JSZip.loadAsync(ab);
    _epubHeadOf.set(E.epubZip, new Uint8Array(ab.slice(0,128)));
    if(!continued) _editOrigin={name:file.name, ab, kept:false};
    opfPath=await _epubOpfPath(E.epubZip);
  }catch(err){
    E.epubZip=null; E.epubFile=null;
    document.getElementById('epubDrop')?.classList.remove('ok');
    if(infoEl) infoEl.textContent='EPUB 파일을 열 수 없어요';
    Toast.error('EPUB 파일을 열 수 없어요: '+(err?.message||'알 수 없는 오류'));
    return;
  }
  const opfBase=opfPath.replace(/[^/]+$/,'');
  const opfText=await E.epubZip.file(opfPath).async('text');
  const manifestMap={};
  for(const m of opfText.matchAll(/<item[^>]+id="([^"]+)"[^>]+href="([^"]+)"/g)) manifestMap[m[1]]=m[2];
  const spineIds=[...opfText.matchAll(/<itemref[^>]+idref="([^"]+)"/g)].map(m=>m[1]);
  E.spineOrder=spineIds.map(id=>opfBase+manifestMap[id]).filter(Boolean);
  const titleMap={};
  const ncxFile=findMainNcx(E.epubZip.files,opfText,opfBase);
  E.perChapterNcx=detectPerChapterNcx(E.epubZip.files,opfText,opfBase);
  if(ncxFile){
    const ncxText=await E.epubZip.file(ncxFile).async('text');
    for(const m of ncxText.matchAll(/<navPoint[^>]*>[\s\S]*?<text>([^<]+)<\/text>[\s\S]*?<content src="([^"#]+)/g)){
      const href=(opfBase+m[2]).replace(/\/\//g,'/');
      titleMap[href]=m[1].trim();
    }
  }
  // titleMap의 제목이 'Chapter N' 형식이면 실제 xhtml <h1>에서 재취득
  const chapterNTitle=/^Chapter\s+\d+$/i;
  E.chapters=await Promise.all(
    E.spineOrder
      .filter(href=>!href.includes('cover')&&!href.includes('nav'))
      .map(async(href,idx)=>{
        let title=titleMap[href]||'';
        if(!title||chapterNTitle.test(title)){
          try{
            const raw=await E.epubZip.file(href).async('text');
            const h1=raw.match(/<h[12][^>]*>([^<]+)<\/h[12]>/);
            if(h1) title=h1[1].trim();
          }catch(e){}
        }
        if(!title) title=href.split('/').pop().replace('.xhtml','');
        return {idx,href,title};
      })
  );
  document.getElementById('epubInfo').textContent=file.name+' ('+E.chapters.length+'개 챕터)';
  // 이미지 추출 버튼 표시
  const extractBar=document.getElementById('extractImgBar');
  setShown(extractBar,true);
  document.getElementById('extractImgInfo').textContent=
    `EPUB 내 이미지를 챕터명으로 추출해요 (${E.chapters.length}개 챕터 로드됨)`;
  // 기본값: 마지막 챕터 뒤
  E.selectedChIdx=E.chapters.length-1;
  document.querySelector('input[name="insPos"][value="after"]').checked=true;
  renderChList();
  setShown(document.getElementById('editSec'),true);
  setShown(document.getElementById('insertSec'),true);
  // 직접 편집 섹션 표시 + 목차 초기화
  setShown(document.getElementById('epubDirectEditSec'),true);
  // ★ 새 EPUB이면 이전 편집 상태 폐기 (챕터 수가 같으면 이전 목록이 남던 문제)
  _directEditTocItems=[]; _directEditTocSel=-1;
  // ★ Phase 44: 다시 감지한 목차도 이전 EPUB의 줄 번호 기준이므로 폐기 (이전: 다른 책의 제목이 적용될 수 있었음)
  _eTocItems=[];
  document.getElementById('eTb0')?.replaceChildren();
  renderDirectEditToc();
  // ★ Phase 64: 원문 추출은 '목차 확인'·'원본 텍스트' 탭에서 처음 쓸 때 (이전: 열자마자 전체 챕터 추출 → 검수와 메인 스레드를 다툼)
  clearEpubRawText();
  if(document.getElementById('eTb1')?.hidden===false) renderEpubRawTab();
  // ★ EPUB 검수 — 기다리지 않음 (편집 화면을 막지 않게, 결과는 카드에 나중에 그림)
  runEditEpubAudit();
  // 메타데이터 초기화 (기존 값 가져오기)
  try{
    const opfXml=await E.epubZip.file(
      await _epubOpfPath(E.epubZip)
    ).async('text');
    const doc=new DOMParser().parseFromString(opfXml,'text/xml');
    const existTitle=doc.querySelector('title,dc\\:title')?.textContent||'';
    const existAuthor=doc.querySelector('creator,dc\\:creator')?.textContent||'';
    document.getElementById('directEditTitle').placeholder=existTitle||'변경할 제목 (비워두면 유지)';
    document.getElementById('directEditAuthor').placeholder=existAuthor||'변경할 작가명 (비워두면 유지)';
  }catch(e){}
  // 삽입 위치 표시 업데이트
  if(E.chapters.length>0){
    const lastCh=E.chapters[E.chapters.length-1];
    document.getElementById('insertPos').innerHTML=
      '<b>'+escHtml(lastCh.title)+'</b> <span class="u-accent">뒤</span>에 삽입 <span class="txt-meta-sm">(기본값 - 클릭해서 변경)</span>';
  }
}

// ══════════════════════════════════════════
// 🔎 Module: EpubAudit (EPUB 검수 — 엔진·카드는 epub-audit.js)
//   맞춤법은 고쳐서 새 EPUB으로 받고, 목차·챕터·구조는 확인할 항목만 보여줌
// ══════════════════════════════════════════
let _epubAuditSeq=0;   // 파일이 바뀌면 진행 중인 검수 결과는 버림

async function runEditEpubAudit(){
  const seq=++_epubAuditSeq;
  const sec=document.getElementById('epubAuditSec');
  const host=document.getElementById('epubAuditHost');
  if(!E.epubZip||!E.epubFile||typeof auditEpubZip!=='function'||!host){ setShown(sec,false); return; }
  setShown(sec,true);
  renderEpubAuditCard(host,null,{pending:true});
  let audit=null;
  try{
    const head=new Uint8Array(await E.epubFile.slice(0,128).arrayBuffer());
    audit=await auditEpubZip(E.epubZip, head, epubAuditOptions());
  }catch(e){ console.warn('[epubAudit]',e); audit=null; }
  if(seq!==_epubAuditSeq) return;
  if(!audit){
    const msg=document.createElement('div');
    msg.className='epub-audit-wait';
    msg.textContent='검수하지 못했어요 (EPUB 내용을 읽을 수 없음)';
    host.replaceChildren(msg);
    return;
  }
  renderEpubAuditCard(host,audit,{key:'edit', fixAction:'fixEditEpubSpelling'});
}

function clearEditEpubAudit(){
  _epubAuditSeq++;
  document.getElementById('epubAuditHost')?.replaceChildren();
  setShown(document.getElementById('epubAuditSec'),false);
}

// 맞춤법 고친 EPUB을 원래 파일명으로 저장 — 저장하면 그 EPUB을 이어서 편집 (검수도 다시)
async function fixEditEpubSpelling(btn){
  if(!E.epubZip||!E.epubFile||typeof fixEpubSpelling!=='function') return;
  const seq=_epubAuditSeq;
  if(btn) btn.disabled=true;
  try{
    const r=await fixEpubSpelling(E.epubZip,{skip:epubAuditOptions().skip});
    if(seq!==_epubAuditSeq) return;
    if(!r.count){ Toast.info('고칠 맞춤법이 없어요.'); return; }
    const blob=await r.zip.generateAsync({type:'blob',mimeType:'application/epub+zip',compression:'DEFLATE',
      compressionOptions:{level:parseInt(document.getElementById('optCompression')?.value||'6',10)||6}});
    if(seq!==_epubAuditSeq) return;
    await _saveEditResult({blob, name:epubSaveName(E.epubFile.name), base:E.epubZip, kind:'spell', count:r.count});
  }catch(e){
    Toast.error('맞춤법을 고치지 못했어요: '+(e?.message||'알 수 없는 오류'));
  }finally{
    if(btn) btn.disabled=false;
  }
}

// ══════════════════════════════════════════
// 🖼  Module: ImageExtract (EPUB 이미지 추출)
// ══════════════════════════════════════════
async function extractEpubImages(){
  if(!E.epubZip||!E.chapters.length){
    Toast.warn('EPUB 파일을 먼저 불러주세요.');return;
  }

  const btn=document.getElementById('extractImgBtn');
  const progress=document.getElementById('extractImgProgress');
  const progBar=document.getElementById('extractProgBar');
  const progMsg=document.getElementById('extractProgMsg');
  const infoEl=document.getElementById('extractImgInfo');

  btn.disabled=true;
  btn.textContent='추출 중...';
  setShown(progress,true);
  progBar.style.width='0%';

  try{
    // ── 1. OPF에서 이미지 파일 목록 수집 ──
    const opfPath=await _epubOpfPath(E.epubZip);
    const opfBase=opfPath.replace(/[^/]+$/,'');
    const opfText=await E.epubZip.file(opfPath).async('text');

    // manifest에서 이미지 항목만 추출
    // ★ Phase 28: 속성 순서와 무관하게 파싱 (이전: id→href→media-type 순서인 항목만 인식) + 표지 표시(cover-image) 기록
    const imgManifest={}; // id → {href, mt, cover}
    for(const m of opfText.matchAll(/<item\b[^>]*>/gi)){
      const tag=m[0];
      const id  =tag.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
      const href=tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
      const mt  =tag.match(/\bmedia-type\s*=\s*["'](image\/[^"']+)["']/i)?.[1];
      if(!id||!href||!mt) continue;
      imgManifest[id]={href:opfBase+href, mt, cover:/\bproperties\s*=\s*["'][^"']*\bcover-image\b/i.test(tag)};
    }
    // href를 절대경로 키로 역매핑
    const imgByHref={};
    for(const[id,info] of Object.entries(imgManifest)){
      imgByHref[info.href.replace(/\/\//g,'/')]={id,mt:info.mt};
    }

    // ── 2. 각 챕터 xhtml에서 img src 추출 → 챕터 매핑 ──
    // chapterImages: [{chTitle, imgHref}]
    const chapterImages=[]; // {chTitle, imgHref, ext}

    progMsg.textContent='챕터 분석 중...';
    for(let ci=0;ci<E.chapters.length;ci++){
      progBar.style.width=Math.round(ci/E.chapters.length*50)+'%';
      const ch=E.chapters[ci];
      let xhtml='';
      try{ xhtml=await E.epubZip.file(ch.href).async('text'); }catch(e){ continue; }

      // img src 추출 (src="..." or src='...')
      const imgRefs=[...xhtml.matchAll(/(?:src|xlink:href)=["']([^"']+\.(jpe?g|png|gif|webp|svg|avif))["']/gi)];
      for(const m of imgRefs){
        // 상대경로 → 절대경로
        const srcRel=m[1];
        let absHref;
        if(srcRel.startsWith('http')){
          absHref=srcRel;
        } else {
          const chDir=ch.href.replace(/[^/]+$/,'');
          absHref=(chDir+srcRel).replace(/[^/]+\/\.\.\//g,'').replace(/\/\//g,'/');
        }
        // 이 href가 실제 EPUB 내부 이미지인지 확인
        if(E.epubZip.file(absHref)||imgByHref[absHref]){
          const ext=srcRel.split('.').pop().toLowerCase();
          chapterImages.push({chTitle:ch.title, imgHref:absHref, ext});
        }
      }
    }

    // ★ Phase 28: 표지 이미지 포함 — 표지는 본문 챕터가 아닌 cover.xhtml(또는 OPF 메타)에만 걸려 있어 챕터 순회로는 찾지 못했음
    //   (이전: 표지가 있는 EPUB도 '이미지를 찾지 못했어요 (표지·내부 삽화 없음)'으로 끝남)
    //   EPUB3 properties="cover-image" → EPUB2 <meta name="cover" content="id"> 순으로 찾음
    const coverId=Object.keys(imgManifest).find(id=>imgManifest[id].cover)
      || opfText.match(/<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]
      || opfText.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']cover["']/i)?.[1];
    const coverHref=coverId&&imgManifest[coverId]
      ? imgManifest[coverId].href.replace(/[^/]+\/\.\.\//g,'').replace(/\/\//g,'/')
      : null;
    if(coverHref&&E.epubZip.file(coverHref)&&!chapterImages.some(c=>c.imgHref===coverHref)){
      chapterImages.unshift({chTitle:'표지', imgHref:coverHref, ext:coverHref.split('.').pop().toLowerCase()});
    }

    if(!chapterImages.length){
      infoEl.textContent='이미지를 찾지 못했어요 (표지·내부 삽화 없음)';
      setShown(progress,false);
      btn.disabled=false;
      btn.textContent='이미지 추출';
      return;
    }

    progMsg.textContent=`${chapterImages.length}개 이미지 압축 중...`;
    progBar.style.width='55%';

    // ── 3. 챕터별 이미지 번호 카운터 ──
    const chCounter={};
    const fileEntries=[]; // {filename, href}

    for(const{chTitle, imgHref, ext} of chapterImages){
      // 파일명에 사용할 수 없는 문자 제거
      const safeTitle=chTitle
        .replace(/[\\/:*?"<>|]/g,'_')
        .replace(/\s+/g,' ')
        .trim()
        .slice(0,60); // 최대 60자

      if(!(safeTitle in chCounter)) chCounter[safeTitle]=0;
      chCounter[safeTitle]++;

      // 첫 번째 이미지는 그냥 제목, 2번째부터 _N 붙임
      const cnt=chCounter[safeTitle];
      const filename=cnt===1
        ? `${safeTitle}.${ext}`
        : `${safeTitle}_${cnt}.${ext}`;

      fileEntries.push({filename, href:imgHref});
    }

    // ── 4. 중복 파일명 처리 ──
    // (같은 제목의 챕터가 여러 개면 번호 카운터가 이미 처리함)
    // 단, 아예 동일한 imgHref가 중복 등록된 경우 제거
    const seenHrefs=new Set();
    const uniqueEntries=fileEntries.filter(e=>{
      if(seenHrefs.has(e.href)) return false;
      seenHrefs.add(e.href);
      return true;
    });

    // ── 5. JSZip으로 압축 ──
    const outZip=new JSZip();
    let done=0;
    for(const{filename, href} of uniqueEntries){
      progBar.style.width=(55+Math.round(done/uniqueEntries.length*40))+'%';
      progMsg.textContent=`이미지 추출 중 (${done+1}/${uniqueEntries.length}): ${filename}`;
      try{
        const blob=await E.epubZip.file(href).async('arraybuffer');
        outZip.file(filename, blob);
      }catch(e){
      }
      done++;
    }

    progBar.style.width='97%';
    progMsg.textContent='ZIP 생성 중...';

    const zipBlob=await outZip.generateAsync({
      type:'blob',
      compression:'STORE' // 이미지는 이미 압축됨
    });

    progBar.style.width='100%';

    // ── 6. 다운로드 ──
    const epubName=(E.epubFile?.name||'epub').replace(/\.epub$/i,'');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(zipBlob);
    a.download=epubName+'_images.zip';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),3000);

    const totalImgs=uniqueEntries.length;
    infoEl.textContent=`${totalImgs}개 이미지 추출 완료 (${(zipBlob.size/1024).toFixed(0)}KB)`;
    progMsg.textContent=`완료! ${totalImgs}개 이미지가 ZIP으로 다운로드됩니다.`;

  }catch(e){
    progMsg.textContent='오류: '+e.message;
    infoEl.textContent='이미지 추출 중 오류 발생';
  }finally{
    btn.disabled=false;
    btn.textContent='이미지 추출';
    progBar.style.width='100%';
  }
}

function renderChList(){
  const c=document.getElementById('chList');c.innerHTML='';
  E.chapters.forEach((ch,i)=>{
    const d=document.createElement('div');
    const isSel=E.selectedChIdx===i;
    const isLast=i===E.chapters.length-1;
    d.className='ch-item'+(isSel?' sel':'');
    d.innerHTML='<span class="ch-idx">'+(i+1)+'</span>'+
      '<span class="ch-title">'+escHtml(ch.title)+'</span>'+
      (isLast?'<span class="tone-green ch-badge">마지막</span>':
               '<span class="ch-badge badge-existing">기존</span>');
    d.onclick=()=>selectCh(i);
    c.appendChild(d);
  });
  // 선택된 항목으로 스크롤
  if(E.selectedChIdx!==null){
    const sel=c.children[E.selectedChIdx];
    if(sel) setTimeout(()=>sel.scrollIntoView({block:'nearest'}),50);
  }
}

function selectCh(i){
  E.selectedChIdx=i;
  renderChList();
  const pos=document.querySelector('input[name="insPos"]:checked').value;
  const ch=E.chapters[i];
  document.getElementById('insertPos').innerHTML=
    '<b>'+escHtml(ch.title)+'</b> '+
    (pos==='before'?'<span class="u-accent">앞</span>에':'<span class="u-accent">뒤</span>에')+' 삽입';
}

async function handleInsTxt(files){
  const txts=Array.from(files).filter(f=>f.name.endsWith('.txt'));
  if(!txts.length)return;
  E.insTxtFiles=txts;
  const info=document.getElementById('insTxtInfo');
  setShown(info,true);info.textContent='분석 중...';
  document.getElementById('insTxtDrop')?.classList.add('ok');
  const pat=document.getElementById('insPattern')?.value.trim();
  const sorted=[...txts].sort((a,b)=>sortKey(a.name)<sortKey(b.name)?-1:1);
  const raws=await Promise.all(sorted.map(fileToText));
  const raw=raws.join('\n\n');
  const chapters=splitChapters(raw,pat);
  // 텍스트 파일에서 뽑아온 순서(splitChapters 인덱스)를 정렬 기준으로 사용
  // 번호 기반 재정렬 제거: "1화"와 "외전 1화"가 동일 chNum=1로 충돌하는 문제 해결
  const mapped=chapters.map((ch,i)=>({
    idx:i,
    title:ch[0],
    body:ch[1],
    enabled:true,
    chNum:_extractTocNum(ch[0])  // 중복 감지·연결점 표시용으로만 유지
  }));
  E.insTxtChapters=mapped;
  info.textContent=txts.length+'개 파일 · '+chapters.length+'개 챕터 감지';
  renderInsTocList();
  setShown(document.getElementById('insTocSec'),true);
  setShown(document.getElementById('editIllSec'),true);
}

async function reloadInsToc(){
  if(!E.insTxtFiles.length){Toast.warn('TXT 파일을 먼저 선택해주세요.');return;}
  await handleInsTxt(E.insTxtFiles);
}

function renderInsTocList(){
  const c=document.getElementById('insTocList');c.innerHTML='';
  const items=E.insTxtChapters||[];
  if(!items.length){
    c.innerHTML='<div class="toc-empty">TXT 파일을 로드해주세요.</div>';
    updateInsTocCount();
    return;
  }

  const epubLastNum=_getEpubLastChNum();
  // ① EPUB에 이미 있는 챕터 키 집합 (ns:num 복합키 — 본편/외전 구분)
  const epubKeys=new Set((E.chapters||[]).map(ch=>_tocKey(ch.title)));

  let dupCount=0;
  items.forEach((ch,i)=>{
    const d=document.createElement('div');
    d.className='ch-item'+(ch.enabled?'':' off');

    const chk=document.createElement('input');
    chk.type='checkbox'; chk.className='toc-chk'; chk.checked=ch.enabled;
    chk.addEventListener('change',e=>{
      e.stopPropagation();
      toggleInsTocItem(i,chk.checked);
      d.classList.toggle('off',!chk.checked);
    });

    const num=document.createElement('span');
    num.className='ch-idx'; num.textContent=(i+1);

    const title=document.createElement('span');
    title.className='ch-title'; title.textContent=ch.title;

    // ns:num 복합키로 중복 감지 — "1화"(main:1)와 "외전 1화"(extra:1)는 다른 키
    const parsed=_parseTocTitle(ch.title);
    const chKey=_tocKey(ch.title);
    const chNum=parsed.num;
    const isDup=chNum>0&&epubKeys.has(chKey);
    // 연결점: 본편(main) 기준으로만 판정
    const isNext=parsed.ns==='main'&&epubLastNum>0&&chNum===epubLastNum+1;

    if(isDup){ dupCount++; }

    if(isDup){
      const dupBadge=document.createElement('span');
      dupBadge.classList.add('js-edit-dupBadge');
      dupBadge.textContent='중복';
      dupBadge.title='EPUB에 이미 있는 챕터예요 ('+chKey+')';
      d.appendChild(chk); d.appendChild(num); d.appendChild(title); d.appendChild(dupBadge);
    } else if(isNext){
      const marker=document.createElement('span');
      marker.classList.add('js-edit-marker');
      marker.textContent='← 연결점';
      marker.title='EPUB 마지막('+epubLastNum+'화) 바로 다음 챕터';
      const newBadge=document.createElement('span');
      newBadge.className='ch-badge badge-new'; newBadge.textContent='신규';
      d.appendChild(chk); d.appendChild(num); d.appendChild(title);
      d.appendChild(marker); d.appendChild(newBadge);
    } else {
      const newBadge=document.createElement('span');
      newBadge.className='ch-badge badge-new'; newBadge.textContent='신규';
      d.appendChild(chk); d.appendChild(num); d.appendChild(title); d.appendChild(newBadge);
    }
    c.appendChild(d);
  });

  // 중복 카운트 표시
  const dupCountEl=document.getElementById('insTocDupCount');
  if(dupCountEl){
    if(dupCount>0){
      dupCountEl.textContent='중복 '+dupCount+'개';
      setShown(dupCountEl,true);
    }else{
      setShown(dupCountEl,false);
    }
  }

  updateInsTocCount();
  syncInsTocRefSelect();
  _showEpubConnectInfo();
  // ② 연속성 검증
  _checkTocContinuity();
}

// ② 연속성 검증 — 누락 화수 감지
function _checkTocContinuity(){
  const warnEl=document.getElementById('insTocGapWarn');
  if(!warnEl) return;
  const epubLastNum=_getEpubLastChNum();
  const items=E.insTxtChapters||[];
  if(epubLastNum<=0||!items.length){ setShown(warnEl,false); return; }

  // 활성화된 TXT 챕터 중 본편(main)만 추출 — 외전/번외는 연속성 계산 제외
  const enabledNums=items
    .filter(ch=>ch.enabled)
    .filter(ch=>_parseTocTitle(ch.title).ns==='main') // 본편만
    .map(ch=>_extractTocNum(ch.title))
    .filter(n=>n>0);
  if(!enabledNums.length){ setShown(warnEl,false); return; }

  const minTxtNum=Math.min(...enabledNums);
  const gaps=[];

  // EPUB 마지막과 TXT 최솟값 사이 공백
  if(minTxtNum>epubLastNum+1){
    for(let n=epubLastNum+1;n<minTxtNum;n++) gaps.push(n);
  }

  if(gaps.length>0){
    const gapStr=gaps.length<=5?gaps.join(', ')+'화':gaps[0]+'화~'+gaps[gaps.length-1]+'화 ('+gaps.length+'개)';
    // ★ XSS 방지: gapStr은 숫자 배열 기반이지만 방어적 escHtml 적용
    warnEl.innerHTML='<b>연속성 경고</b>: EPUB 마지막('+escHtml(String(epubLastNum))+'화)과 TXT 시작('+escHtml(String(minTxtNum))+'화) 사이 <b>'+escHtml(gapStr)+'</b>가 누락되어 있어요.';
    setShown(warnEl,true);
  }else{
    setShown(warnEl,false);
  }
}

// EPUB 마지막 챕터 번호 추출
function _getEpubLastChNum(){
  if(!E.chapters||!E.chapters.length) return -1;
  const last=E.chapters[E.chapters.length-1];
  return _extractTocNum(last.title);
}
// 챕터 제목에서 번호 추출 (중복 감지·연결점 표시용)
// 외전/번외/프롤로그는 본편과 충돌하지 않도록 별도 네임스페이스 부여
// 반환 형식: {num, ns}
//   num: 정수 번호 (없으면 -1)
//   ns:  'main'(본편) | 'extra'(외전/번외) | 'special'(프롤로그/에필로그 등)
function _parseTocTitle(t){
  const s=(t||'').trim();
  // 외전/번외/사이드/특별편 키워드 — 본편과 별도 ns
  if(/(?:^|\s)(?:외전|번외|사이드|side|특별편|bonus|extra)/i.test(s)){
    const m=s.match(/(\d+)/);
    return {num: m?parseInt(m[1]):-1, ns:'extra'};
  }
  // 후일담/에필로그/종장
  if(/(?:^|\s)(?:후일담|에필로그|epilogue|종장)/i.test(s)){
    const m=s.match(/(\d+)/);
    return {num: m?parseInt(m[1]):-1, ns:'special'};
  }
  // 프롤로그/서장 — 본편 앞
  if(/^(?:프롤로그|서장|prologue)/i.test(s))
    return {num:0, ns:'special'};
  // 일반 본편
  const m=s.match(/(\d+)/);
  return {num: m?parseInt(m[1]):-1, ns:'main'};
}

// 하위 호환용 — 번호만 반환
function _extractTocNum(t){
  return _parseTocTitle(t).num;
}

// 중복 감지에 사용: ns + num 복합 키 반환
function _tocKey(t){
  const {num,ns}=_parseTocTitle(t);
  return ns+':'+num;
}

// EPUB 연결 정보 표시
function _showEpubConnectInfo(){
  const infoEl=document.getElementById('insTocEpubInfo');
  const textEl=document.getElementById('insTocEpubInfoText');
  if(!infoEl||!textEl) return;
  if(!E.chapters||!E.chapters.length){setShown(infoEl,false);return;}
  const lastCh=E.chapters[E.chapters.length-1];
  const lastNum=_getEpubLastChNum();
  // ★ XSS 방어: lastNum은 parseInt 결과(숫자)이나 방어적 escHtml 적용
  const numText=lastNum>0?` (${escHtml(String(lastNum))}화)`:'';
  textEl.innerHTML=  // safe-html: numText는 escHtml(숫자), 제목은 escHtml
    `현재 EPUB 마지막 챕터: <b>${escHtml(lastCh.title)}</b>${numText} — `+
    `<b>${E.chapters.length}번째</b> 위치<br>`+
    `<span class="u-accent u-fs-xs">아래에서 이 이후 챕터들을 선택해 삽입하세요</span>`;
  setShown(infoEl,true);
}

// TXT 챕터 목록을 기준 챕터 select에 동기화 (TXT 기준으로 변경)
function syncInsTocRefSelect(){
  const sel=document.getElementById('insTocRefChapter');
  if(!sel) return;
  const items=E.insTxtChapters||[];
  if(!items.length){ sel.innerHTML='<option value="">— TXT 기준 챕터 선택 —</option>'; return; }

  const prev=sel.value;
  sel.innerHTML='<option value="">— TXT 기준 챕터 선택 —</option>';

  // EPUB 마지막 챕터 번호를 기준으로 기본 선택값 계산
  const epubLastNum=_getEpubLastChNum();
  let defaultIdx=-1;

  items.forEach((ch,i)=>{
    const opt=document.createElement('option');
    opt.value=i;
    const chNum=_extractTocNum(ch.title);
    // EPUB 마지막 화 다음 챕터를 기본값으로
    if(epubLastNum>0&&chNum===epubLastNum+1&&defaultIdx<0) defaultIdx=i;
    opt.textContent=(i+1)+'. '+ch.title;
    sel.appendChild(opt);
  });

  // 기본값: EPUB 이후 첫 챕터, 없으면 맨 처음
  if(prev!==''){ sel.value=prev; }
  else if(defaultIdx>=0){ sel.value=defaultIdx; }
  else if(items.length){ sel.value=0; }
}

// TXT 챕터 기준 이전/이후 + 빠른 선택
function applyInsTocRange(mode){
  const sel=document.getElementById('insTocRefChapter');
  const items=E.insTxtChapters||[];
  if(!items.length) return;

  const infoEl=document.getElementById('insTocRangeInfo');
  const epubLastNum=_getEpubLastChNum();
  // 챕터 키 집합 (ns:num 복합키 — 본편/외전 구분)
  const epubKeys=new Set((E.chapters||[]).map(ch=>_tocKey(ch.title)));

  if(mode==='reset'){
    items.forEach(ch=>ch.enabled=true);
    infoEl.textContent=''; renderInsTocList(); return;
  }

  // EPUB 이후만: 본편 기준 (외전은 번호 무관하게 항상 포함)
  if(mode==='epubAfter'){
    if(epubLastNum<=0){ Toast.warn('EPUB 파일을 먼저 불러와주세요.'); return; }
    let cnt=0;
    items.forEach(ch=>{
      const {num,ns}=_parseTocTitle(ch.title);
      // 본편은 epubLastNum 초과만, 외전/특별편은 무조건 포함, 번호 없으면 포함
      ch.enabled=(ns!=='main'||num>epubLastNum||num<=0);
      if(ch.enabled) cnt++;
    });
    infoEl.textContent='EPUB 이후('+epubLastNum+'화 초과) '+cnt+'개 선택';
    renderInsTocList(); return;
  }

  // EPUB 이전만: 본편 기준
  if(mode==='epubBefore'){
    if(epubLastNum<=0){ Toast.warn('EPUB 파일을 먼저 불러와주세요.'); return; }
    let cnt=0;
    items.forEach(ch=>{
      const {num,ns}=_parseTocTitle(ch.title);
      ch.enabled=(ns==='main'&&num>0&&num<=epubLastNum);
      if(ch.enabled) cnt++;
    });
    infoEl.textContent='EPUB 이전('+epubLastNum+'화 이하) '+cnt+'개 선택';
    renderInsTocList(); return;
  }

  // 중복 제외: ns:num 복합키 기준 — "1화"와 "외전 1화"를 별개로 판정
  if(mode==='dedupe'){
    let deduped=0;
    items.forEach(ch=>{
      const key=_tocKey(ch.title);
      const {num}=_parseTocTitle(ch.title);
      if(num>0&&epubKeys.has(key)){ ch.enabled=false; deduped++; }
    });
    infoEl.textContent=deduped>0?'중복 '+deduped+'개 해제됨':'중복 챕터 없음';
    renderInsTocList(); return;
  }

  // 기준 챕터 선택 필요
  const refIdx=sel&&sel.value!==''?parseInt(sel.value):-1;
  if(refIdx<0){ Toast.warn('기준 챕터를 먼저 선택해주세요.'); return; }

  const refTitle=items[refIdx]?.title||'';
  let enabledCount=0;

  if(mode==='before'){
    items.forEach((ch,i)=>{ ch.enabled=(i<=refIdx); if(ch.enabled) enabledCount++; });
    infoEl.textContent='"'+refTitle+'" 포함 이전 '+enabledCount+'개 선택 (1~'+(refIdx+1)+'번째)';
  } else if(mode==='after'){
    items.forEach((ch,i)=>{ ch.enabled=(i>=refIdx); if(ch.enabled) enabledCount++; });
    infoEl.textContent='"'+refTitle+'" 포함 이후 '+enabledCount+'개 선택 ('+(refIdx+1)+'~'+items.length+'번째)';
  }

  renderInsTocList();
}

function toggleInsTocItem(i,v){if(E.insTxtChapters)E.insTxtChapters[i].enabled=v;updateInsTocCount();}
function toggleAllInsToc(v){if(E.insTxtChapters)E.insTxtChapters.forEach(ch=>ch.enabled=v);renderInsTocList();}
function updateInsTocCount(){
  const items=E.insTxtChapters||[];
  const on=items.filter(ch=>ch.enabled).length;
  document.getElementById('insTocCount').textContent=on+'/'+items.length+'개 선택됨';
}

// ★ Phase 10: EPUB 복제 — mimetype을 첫 항목·무압축(STORE)으로 고정
//   (이전: 원본 항목을 그대로 복사한 뒤 전체 DEFLATE → mimetype까지 압축되어 epubcheck PKG-007 오류,
//    mimetype을 첫 항목으로 요구하는 리더기에서 열리지 않을 수 있음)
// ★ Phase 63: 복제는 epub-audit.js _audCopyZip 한 곳 — 바뀌지 않은 파일은 다시 압축하지 않음
async function _cloneEpubZip(srcZip){
  return _audCopyZip(srcZip);
}

// ★ Phase 14: TXT 챕터 삽입 EPUB 생성 — DOM 비의존 순수 함수 (startEditEpub에서 분리, tests/run-tests.js가 직접 실행해 epubcheck)
//   opts: {selHref, insPos:'before'|'after', keepCss, cssText, perChapterNcx, useItalic, sceneBreak, onProgress}
//   반환: {newZip, opfPath, opfBase} — 삽화 삽입·dcterms:modified·압축은 호출자 담당
async function buildInsertedEpub(srcZip, newChapters, opts={}){
  const ep=typeof opts.onProgress==='function'?opts.onProgress:()=>{};
  ep(15,'EPUB 복제 중...');
  const newZip=await _cloneEpubZip(srcZip);
  const opfPath=await _epubOpfPath(srcZip);
  const opfBase=opfPath.replace(/[^/]+$/,'');
  let opfText=await srcZip.file(opfPath).async('text');
  const keepCss=opts.keepCss!==false;
  const cssMatch=opfText.match(/href="([^"]*style[^"]*\.css)"/i);
  const cssHref=cssMatch?cssMatch[1]:'style.css';
  // 원본 CSS 유지 OFF시 새 스타일 주입
  if(!keepCss&&cssMatch){
    const origCssPath=opfBase+cssHref;
    if(newZip.file(origCssPath)) newZip.file(origCssPath,opts.cssText||buildCss());
  }
  ep(25,'챕터 파일 생성 중...');
  const existingNums=Object.keys(srcZip.files).filter(f=>f.includes('chapter_'))
    .map(f=>{const m=f.match(/chapter_(\d+)/);return m?parseInt(m[1]):-1;});
  let nextNum=(existingNums.length?Math.max(...existingNums):0)+1;
  const newManifestItems=[],newSpineIds=[],newNcxItems=[];
  const useItalic=opts.useItalic!==false;
  const sceneBreak=opts.sceneBreak===true;
  // 챕터별 NCX 구조 감지 (bookN_toc.ncx 패턴)
  const perChNcx=!!opts.perChapterNcx;
  // 공통 renderBodyHtml 사용 (시스템창 처리·빈줄 제한 포함)
  // ★ bToHtml 제거 — renderBodyHtml 직접 사용으로 표준화
  function makeChNcx(id,title,contentSrc){
    return '<?xml version="1.0" encoding="UTF-8"?>\n'+
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n'+
      '  <head><meta name="dtb:uid" content="urn:uuid:'+id+'"/><meta name="dtb:depth" content="1"/>'+
      '<meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>\n'+
      '  <docTitle><text>'+escHtml(title)+'</text></docTitle>\n'+
      '  <navMap>\n    <navPoint id="navPoint-1" playOrder="1">\n'+
      '      <navLabel><text>'+escHtml(title)+'</text></navLabel>\n'+
      '      <content src="'+contentSrc+'"/>\n    </navPoint>\n  </navMap>\n</ncx>';
  }
  for(let i=0;i<newChapters.length;i++){
    if(i%20===0) ep(25+Math.floor(i/newChapters.length*40),'챕터 생성 중 ('+i+'/'+newChapters.length+')...');
    const[heading,body]=newChapters[i];
    const fname='chapter_'+String(nextNum).padStart(4,'0')+'.xhtml';
    const fullPath=opfBase+'Text/'+fname;
    const chid='ins_ch_'+String(nextNum).padStart(4,'0');
    // 원본 CSS의 커스텀 폰트(NF_Library 등)가 !important로 지정돼 새 챕터 한글이 깨지는 경우 방지
    // → 아래 <style>에서 시스템 폰트를 !important로 항상 강제 (keepCss 여부 무관)
newZip.file(fullPath,'<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head>\n<title>'+escHtml(heading)+'</title>\n<link rel="stylesheet" type="text/css" href="../'+cssHref+'"/>\n'+
  '<style>/* 커스텀 폰트 폰트 오버라이드 */\np,h1,h2,h3,h4,h5,span,a{font-family:\'Noto Serif KR\',\'Malgun Gothic\',\'Apple SD Gothic Neo\',sans-serif!important}</style>\n'+
  '</head><body>\n<h1>'+escHtml(heading)+'</h1>\n'+renderBodyHtml(body,{useItalic,maxBlank:2,sceneBreak})+'</body></html>');
    newManifestItems.push({id:chid,href:'Text/'+fname,mt:'application/xhtml+xml'});
    // 챕터별 NCX 구조이면 개별 ncx 파일도 생성
    if(perChNcx){
      const ncxFname='chapter_'+String(nextNum).padStart(4,'0')+'_toc.ncx';
      const ncxPath=opfBase+'Text/'+ncxFname;
      newZip.file(ncxPath, makeChNcx(chid, heading, fname));
      newManifestItems.push({id:chid+'_ncx',href:'Text/'+ncxFname,mt:'application/x-dtbncx+xml'});
    }
    newSpineIds.push(chid);
    newNcxItems.push({id:chid,title:heading,src:'Text/'+fname});
    nextNum++;
  }
  ep(70,'OPF 업데이트 중...');
  const manifestInsert=newManifestItems.map(it=>'<item id="'+it.id+'" href="'+it.href+'" media-type="'+it.mt+'"/>').join('\n');
  opfText=opfText.replace('</manifest>',manifestInsert+'\n</manifest>');
  const selHref=opts.selHref||'';
  const selHrefRel=selHref.replace(opfBase,'');
  const insPos=opts.insPos==='before'?'before':'after';
  // manifest에서 선택 챕터의 id 찾기
  const manifestIdMatch=opfText.match(new RegExp('<item[^>]+id="([^"]+)"[^>]+href="'+selHrefRel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'"'));
  const selId=manifestIdMatch?manifestIdMatch[1]:'';
  const newSpineRefs=newSpineIds.map(id=>'<itemref idref="'+id+'"/>').join('\n');
  if(selId&&insPos==='before'){
    opfText=opfText.replace('<itemref idref="'+selId+'"/>',newSpineRefs+'\n<itemref idref="'+selId+'"/>');
  }else if(selId&&insPos==='after'){
    opfText=opfText.replace('<itemref idref="'+selId+'"/>','<itemref idref="'+selId+'"/>\n'+newSpineRefs);
  }else{
    opfText=opfText.replace('</spine>',newSpineRefs+'\n</spine>');
  }
  newZip.file(opfPath,opfText);
  // NCX + nav.xhtml 목차 업데이트
  ep(82,'목차 업데이트 중...');
  const selFilename=selHrefRel.split('/').pop();
  const escSelFn=selFilename.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

  // NCX 업데이트
  const ncxFile=findMainNcx(srcZip.files,opfText,opfBase);
  if(ncxFile){
    let ncxText=await srcZip.file(ncxFile).async('text');
    const maxOrder=Math.max(...[...ncxText.matchAll(/playOrder="(\d+)"/g)].map(m=>parseInt(m[1])),0);
    const newNavPoints=newNcxItems.map((it,i)=>
      '<navPoint id="'+it.id+'" playOrder="'+(maxOrder+i+1)+'">'+
      '<navLabel><text>'+escHtml(it.title)+'</text></navLabel>'+
      '<content src="'+it.src+'"/></navPoint>'
    ).join('\n');
    // ✅ 핵심 수정: (?:(?!</navPoint>)[\s\S])*? 로 navPoint 경계를 절대 넘지 않음
    const ncxSafeRx=new RegExp(
      '<navPoint[^>]*>(?:(?!</navPoint>)[\\s\\S])*?<content src="[^"]*'
      +escSelFn+'[^"]*"/>(?:(?!</navPoint>)[\\s\\S])*?</navPoint>'
    );
    const ncxM=selFilename?ncxText.match(ncxSafeRx):null;   // ★ Phase 14: 기준 챕터가 없으면 끝에 추가
    if(ncxM){
      if(insPos==='before') ncxText=ncxText.replace(ncxM[0],newNavPoints+'\n'+ncxM[0]);
      else ncxText=ncxText.replace(ncxM[0],ncxM[0]+'\n'+newNavPoints);
    }else{
      ncxText=ncxText.replace('</navMap>',newNavPoints+'\n</navMap>');
    }
    newZip.file(ncxFile,ncxText);
  }

  // nav.xhtml 업데이트 (EPUB3 리더 우선 사용)
  const navFile=findNavXhtml(srcZip.files,opfText,opfBase);
  if(navFile){
    let navText=await srcZip.file(navFile).async('text');
    const newNavLis=newNcxItems.map(it=>'<li><a href="'+it.src+'">'+escHtml(it.title)+'</a></li>').join('\n');
    const navM=selFilename&&navText.match(new RegExp('<li><a href="[^"]*'+escSelFn+'[^"]*">[^<]*</a></li>'));
    if(navM){
      if(insPos==='before') navText=navText.replace(navM[0],newNavLis+'\n'+navM[0]);
      else navText=navText.replace(navM[0],navM[0]+'\n'+newNavLis);
    }else{
      navText=navText.replace('</ol>',newNavLis+'\n</ol>');
    }
    newZip.file(navFile,navText);
  }
  return {newZip, opfPath, opfBase};
}

async function startEditEpub(){
  if(!E.epubZip){Toast.warn('EPUB 파일을 먼저 불러와주세요.');return;}
  if(!E.insTxtFiles.length){Toast.warn('삽입할 TXT 파일을 선택해주세요.');return;}
  const base=E.epubZip;   // ★ Phase 44: 이 결과의 기준 EPUB
  // selectedChIdx는 epub 로드 시 마지막 챕터로 기본 설정됨
  document.getElementById('editProgWrap')?.classList.add('show');
  document.getElementById('editResultBox')?.classList.remove('show');
  document.getElementById('editErrBox')?.classList.remove('show');
  function ep(pct,msg){document.getElementById('editProgBar').style.width=pct+'%';document.getElementById('editProgMsg').textContent=msg;}
  try{
    ep(5,'TXT 읽는 중...');
    let newChapters;
    if(E.insTxtChapters&&E.insTxtChapters.length>0){
      newChapters=E.insTxtChapters.filter(ch=>ch.enabled).map(ch=>[ch.title,ch.body]);
    }else{
      const sorted=[...E.insTxtFiles].sort((a,b)=>sortKey(a.name)<sortKey(b.name)?-1:1);
      const raws=await Promise.all(sorted.map(fileToText));
      newChapters=splitChapters(raws.join('\n\n'),document.getElementById('insPattern')?.value.trim());
    }
    newChapters=newChapters.filter(([h])=>h!=='서문'||newChapters.length===1);
    if(!newChapters.length)throw new Error('삽입할 챕터가 없습니다.');
    // ★ Phase 13·14: 설정 탭 '본문 정리'·장면 구분선을 삽입 챕터에도 적용, EPUB 생성은 순수 함수로
    newChapters=applyTextCleanup(newChapters, getTextCleanupOpts()).chapters;
    const {newZip, opfPath, opfBase}=await buildInsertedEpub(E.epubZip, newChapters, {
      selHref: E.chapters[E.selectedChIdx]?.href||'',
      insPos: document.querySelector('input[name="insPos"]:checked')?.value||'after',
      keepCss: document.getElementById('keepOrigCss')?.checked!==false,
      perChapterNcx: E.perChapterNcx,
      useItalic: true,
      sceneBreak: document.getElementById('optSceneBreak')?.checked===true,
      onProgress: ep,
    });
    // 삽화 삽입
    if(EI.files.length>0){
      ep(88,'삽화 삽입 중...');
      const illEntries=buildIllEntries(E.chapters,opfBase);
      if(illEntries.length>0) await insertIllsToEpub(newZip,opfPath,opfBase,illEntries);
    }
    // ★ Phase 22: 이 앱이 서브셋한 폰트면 편집 결과의 글자로 다시 서브셋 (원본 폰트가 설정에 있을 때)
    const fontRep=typeof refreshEpubFontSubset==='function'?await refreshEpubFontSubset(newZip, E.epubZip).catch(()=>null):null;
    await _touchOpfModified(newZip,opfPath);
    ep(92,'압축 중...');
    const blob=await newZip.generateAsync({type:'blob',mimeType:'application/epub+zip',compression:'DEFLATE',compressionOptions:{level:parseInt(document.getElementById('optCompression')?.value||'6')}},
      meta=>ep(92+Math.floor(meta.percent*0.07),'압축 중 '+Math.floor(meta.percent)+'%...'));
    E.resultBlob=blob;
    E.resultName=epubSaveName(E.epubFile.name);
    _insertResult={blob, name:E.resultName, base, kind:'insert'};
    ep(100,'완료!');
    document.getElementById('editResultMsg').textContent=E.resultName+' ('+(blob.size/1024/1024).toFixed(1)+'MB)';
    document.getElementById('editResultBox')?.classList.add('show');
    _toastFontRefresh(fontRep);
  }catch(e){
    document.getElementById('editProgWrap')?.classList.remove('show');
    document.getElementById('editErrBox').textContent=friendlyError(e);
    document.getElementById('editErrBox')?.classList.add('show');
  }
}

// ══════════════════════════════════════════
// 🖼  Module: IllustInsert (삽화 삽입·매핑)
// ══════════════════════════════════════════

// editIllDrop / insIllDrop 이벤트는 setupEventListeners에서 처리

// handleEditIll / handleInsIll → 공통 handleIllFiles 사용
function handleEditIll(files){ handleIllFiles(files,EI.files,'editIllDrop',renderEditIllTags); }
function handleInsIll(files){
  handleIllFiles(files,EI.files,'insIllDrop',renderEditIllTags);
}

// EPUB 편집 탭 삽화 태그 렌더링 (editIllTags + insIllTags 동시 갱신)
function renderEditIllTags(){
  ['editIllTags','insIllTags'].forEach(cid=>{
    const c=document.getElementById(cid);if(!c)return;
    c.innerHTML='';
    EI.files.forEach((f,i)=>{
      const t=document.createElement('div');t.className='tag';
      // ★ XSS 방어: onclick 인라인 핸들러 제거 → addEventListener 교체
      const nameSpan=document.createElement('span');
      nameSpan.textContent=f.name;
      const xBtn=document.createElement('span');
      xBtn.className='x';xBtn.textContent='✕';
      xBtn.addEventListener('click',()=>removeEditIll(i));
      t.appendChild(nameSpan);
      t.appendChild(document.createTextNode(' '));
      t.appendChild(xBtn);
      c.appendChild(t);
    });
  });
}
function removeEditIll(i){EI.files.splice(i,1);renderEditIllTags();}

function addInsManualIll(){ addManualIllRow('insManualIlls'); }

function addEditIllRow(){
  const id=EI.manualRows++;
  const c=document.getElementById('editIllManualList');
  const r=document.createElement('div');r.className='mill-row';r.id='eir_'+id;
  r.innerHTML=
    '<input placeholder="파일명 (예: 16.jpg)" id="eif_'+id+'" class="u-flex-2 u-minw-100">'+
    '<button class="btn btn-ghost btn-sm" data-action="browseEditIll" data-id="'+id+'">찾기</button>'+
    '<select id="eim_'+id+'" data-input-action="toggleEIM" data-id="'+id+'"><option value="chapter">화 번호</option><option value="keyword">키워드</option><option value="title">챕터 제목 포함</option></select>'+
    '<input type="number" placeholder="화 번호" id="eic_'+id+'" class="u-w-78" min="1">'+
    '<input placeholder="키워드/제목" id="eik_'+id+'" class="u-flex-1 u-minw-80" hidden>'+
    '<select id="eip_'+id+'"><option value="before">챕터 앞</option><option value="after">챕터 뒤</option></select>'+
    '<button class="tone-accent btn btn-sm" data-action="removeEditIllRow" data-row-id="eir_'+id+'">✕</button>';
  c.appendChild(r);
}
function toggleEIM(id){
  const m=document.getElementById('eim_'+id).value;
  setShown(document.getElementById('eic_'+id), m==='chapter');
  setShown(document.getElementById('eik_'+id), m==='keyword'||m==='title');
}
function browseEditIll(id){
  const inp=document.createElement('input');inp.type='file';inp.accept='.jpg,.jpeg,.png,.gif,.webp,.bmp,.tiff,.tif,.avif';
  inp.onchange=()=>{if(inp.files[0]){EI.files.push(inp.files[0]);renderEditIllTags();document.getElementById('eif_'+id).value=inp.files[0].name;}};
  inp.click();
}

// 삽화를 epub zip에 추가하고 OPF/NCX/nav 업데이트
async function insertIllsToEpub(newZip, opfPath, opfBase, illEntries){
  if(!illEntries.length) return;

  let opfText=await newZip.file(opfPath).async('text');
  const ncxFile=findMainNcx(newZip.files,opfText,opfBase);
  const navFile=findNavXhtml(newZip.files,opfText,opfBase);
  let ncxText=ncxFile?await newZip.file(ncxFile).async('text'):'';
  let navText=navFile?await newZip.file(navFile).async('text'):'';

  // 기존 manifest에서 최대 이미지 인덱스 파악
  const existImgNums=Object.keys(newZip.files).filter(f=>/img_\d+/.test(f))
    .map(f=>{const m=f.match(/img_(\d+)/);return m?parseInt(m[1]):-1;});
  let imgIdx=(existImgNums.length?Math.max(...existImgNums):0)+1;

  // 기존 ill 페이지 인덱스
  const existIllNums=Object.keys(newZip.files).filter(f=>/ill_\d+\.xhtml/.test(f))
    .map(f=>{const m=f.match(/ill_(\d+)/);return m?parseInt(m[1]):-1;});
  let illIdx=(existIllNums.length?Math.max(...existIllNums):0)+1;

  // 기존 CSS href
  const cssMatch=opfText.match(/href="([^"]*style[^"]*\.css)"/i);
  const cssHref=cssMatch?cssMatch[1]:'style.css';

  const maxNcxOrder=ncxText?Math.max(...[...ncxText.matchAll(/playOrder="(\d+)"/g)].map(m=>parseInt(m[1])),0):0;
  let ncxOrderOffset=0;

  for(const entry of illEntries){
    const{file, targetHref, pos}=entry;
    if(!file||!targetHref) continue;

    // 이미지 저장 (convertImageFile로 통일 — 설정에 따라 JPG 변환 or 원본 유지)
    // ★ Phase 14: 변환 실패(null) 이미지는 건너뜀 — 이전: null 구조 분해 TypeError로 편집 전체가 중단
    const conv=await convertImageFile(file);
    if(!conv) continue;
    const {blob:imgBlob, ext:dext, mt}=conv;
    const imgDest=opfBase+'Images/ill_img_'+String(imgIdx).padStart(4,'0')+'.'+dext;
    const imgRelHref='Images/ill_img_'+String(imgIdx).padStart(4,'0')+'.'+dext;
    newZip.file(imgDest,await fileToAB(imgBlob));
    const imgId='edit_img_'+String(imgIdx).padStart(4,'0');
    opfText=opfText.replace('</manifest>','<item id="'+imgId+'" href="'+imgRelHref+'" media-type="'+mt+'"/>\n</manifest>');
    imgIdx++;

    // ill xhtml 페이지 생성
    const illFname='ill_edit_'+String(illIdx).padStart(4,'0')+'.xhtml';
    const illFullPath=opfBase+'Text/'+illFname;
    const illRelHref='Text/'+illFname;
    const illId='ill_edit_'+String(illIdx).padStart(4,'0');
    const illTitle='삽화';
    newZip.file(illFullPath,'<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html>\n'+
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+illTitle+'</title>\n'+
      '<link rel="stylesheet" type="text/css" href="../'+cssHref+'"/></head>\n'+
      '<body><div class="illust-page"><img src="../'+imgRelHref+'" alt="삽화"/></div></body></html>');

    // manifest에 ill xhtml 추가
    opfText=opfText.replace('</manifest>','<item id="'+illId+'" href="'+illRelHref+'" media-type="application/xhtml+xml"/>\n</manifest>');

    // spine에 삽입 (targetHref 기준)
    const targetRel=targetHref.replace(opfBase,'');
    const manifestMatch=opfText.match(new RegExp('<item[^>]+id="([^"]+)"[^>]+href="'+targetRel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'"'));
    const targetId=manifestMatch?manifestMatch[1]:'';
    const newItemRef='<itemref idref="'+illId+'"/>';
    if(targetId){
      if(pos==='before') opfText=opfText.replace('<itemref idref="'+targetId+'"/>',newItemRef+'\n<itemref idref="'+targetId+'"/>');
      else opfText=opfText.replace('<itemref idref="'+targetId+'"/>','<itemref idref="'+targetId+'"/>\n'+newItemRef);
    }else{
      opfText=opfText.replace('</spine>',newItemRef+'\n</spine>');
    }

    // NCX 업데이트
    if(ncxFile&&ncxText){
      const selFn=targetRel.split('/').pop();
      const escFn=selFn.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const newNavPt='<navPoint id="'+illId+'" playOrder="'+(maxNcxOrder+ncxOrderOffset+1)+'">'+
        '<navLabel><text>'+illTitle+'</text></navLabel>'+
        '<content src="'+illRelHref+'"/></navPoint>';
      ncxOrderOffset++;
      const ncxSafeRx=new RegExp('<navPoint[^>]*>(?:(?!</navPoint>)[\\s\\S])*?<content src="[^"]*'+escFn+'[^"]*"/>(?:(?!</navPoint>)[\\s\\S])*?</navPoint>');
      const ncxM=ncxText.match(ncxSafeRx);
      if(ncxM){
        if(pos==='before') ncxText=ncxText.replace(ncxM[0],newNavPt+'\n'+ncxM[0]);
        else ncxText=ncxText.replace(ncxM[0],ncxM[0]+'\n'+newNavPt);
      }else{
        ncxText=ncxText.replace('</navMap>',newNavPt+'\n</navMap>');
      }
    }

    // nav.xhtml 업데이트
    if(navFile&&navText){
      const selFn=targetRel.split('/').pop();
      const escFn=selFn.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const newLi='<li><a href="'+illRelHref+'">'+illTitle+'</a></li>';
      const navM=navText.match(new RegExp('<li><a href="[^"]*'+escFn+'[^"]*">[^<]*</a></li>'));
      if(navM){
        if(pos==='before') navText=navText.replace(navM[0],newLi+'\n'+navM[0]);
        else navText=navText.replace(navM[0],navM[0]+'\n'+newLi);
      }else{
        navText=navText.replace('</ol>',newLi+'\n</ol>');
      }
    }
    illIdx++;
  }

  // 업데이트된 파일들 저장
  newZip.file(opfPath,opfText);
  if(ncxFile&&ncxText) newZip.file(ncxFile,ncxText);
  if(navFile&&navText) newZip.file(navFile,navText);
}



function downloadEditEpub(){
  if(!E.resultBlob||!_insertResult) return;
  return _saveEditResult(_insertResult);
}

// ══════════════════════════════════════════
// ✏️ Module: DirectEditEpub (EPUB 직접 편집)
// ══════════════════════════════════════════
let _directEditResult=null; // {blob, name, base, kind}
let _insertResult=null;     // ★ Phase 44: 챕터 삽입 결과 {blob, name, base, kind:'insert'}
let _directEditIllFiles=[];  // 삽화 파일 목록
let _directEditTocItems=[];  // 목차 편집 상태
let _directEditTocSel=-1;     // ▲▼ 이동 대상으로 선택된 항목 인덱스

// ── EPUB 텍스트 추출 (목차 재생성용) ──
let _epubRawText='';     // 전체 텍스트 (줄 배열 아님)
let _epubRawLines=[];    // 줄 배열
let _epubChapterStarts=[];  // ★ Phase 10: E.chapters[k]의 원문 시작 줄 (0-based)
let _eTocItems=[];       // 감지된 목차 아이템
let _eSmartPatTimer=null;

let _epubRawJob=null;      // ★ Phase 64: {zip, promise} — 추출 중이거나 끝난 EPUB. 같은 EPUB은 한 번만 추출
let _vsInstETb1=null;      // '원본 텍스트' 탭 가상 스크롤

function clearEpubRawText(){
  _epubRawJob=null;
  _epubRawText=''; _epubRawLines=[]; _epubChapterStarts=[];
  _vsInstETb1?.destroy(); _vsInstETb1=null;
  document.getElementById('eTb1')?.replaceChildren();
}

// 원문이 필요할 때 호출 → 준비됐으면 true. EPUB이 없거나 기다리는 사이 다른 EPUB으로 바뀌면 false
async function ensureEpubRawText(){
  const zip=E.epubZip;
  if(!zip||!E.chapters?.length) return false;
  if(_epubRawJob?.zip!==zip) _epubRawJob={zip, promise:extractEpubRawText(zip, E.chapters)};
  const job=_epubRawJob;
  await job.promise;
  return _epubRawJob===job&&E.epubZip===zip;
}

async function extractEpubRawText(zip, chapters){
  // EPUB 각 챕터 xhtml → 텍스트 추출 후 합치기
  const parts=[];
  // ★ Phase 10: 챕터별 시작 줄(0-based) 기록 → 재감지한 목차 항목을 정확한 챕터 파일에 매핑
  //   (이전: '전체 줄 수 ÷ 챕터 수' 평균으로 근사 → 챕터 길이가 고르지 않으면 엉뚱한 파일을 가리킴)
  const starts=[];
  let offset=0;
  for(const ch of chapters){
    let text='';
    try{
      const xhtml=await zip.file(ch.href)?.async('text')||'';
      const doc=new DOMParser().parseFromString(xhtml,'text/html');
      // body 텍스트만 추출 (태그 제거)
      text=(doc.body?.innerText||doc.body?.textContent||'').trim();
    }catch(e){}
    if(E.epubZip!==zip) return;   // 다른 EPUB을 열었거나 초기화함 — 이전 책의 원문을 남기지 않음
    parts.push(text);   // 실패한 챕터도 빈 자리로 유지 — 줄 오프셋 정렬 보장
    starts.push(offset);
    offset+=text.split('\n').length+1;   // join('\n\n')이 챕터 사이에 빈 줄 1개 추가
  }
  _epubRawText=parts.join('\n\n');
  _epubRawLines=_epubRawText.split('\n');
  _epubChapterStarts=starts;
}

// '원본 텍스트' 탭 — 보이는 줄만 그림 (이전: 전체 줄을 <pre> 하나에 넣음)
async function renderEpubRawTab(){
  const tb1=document.getElementById('eTb1');
  if(!tb1||!E.epubZip||_vsInstETb1) return;
  tb1.innerHTML='<div class="u-fs-sm u-text2 u-p-8">원문을 읽는 중...</div>';
  if(!await ensureEpubRawText()||tb1.hidden||_vsInstETb1) return;
  tb1.replaceChildren();
  if(typeof createVirtualScroll==='function') _vsInstETb1=createVirtualScroll(tb1,_epubRawLines);
}

// ── 목차 확인 (EPUB 버전) ──
async function previewEpubToc(){
  if(!E.epubZip){ Toast.warn('EPUB 파일을 먼저 불러와주세요.'); return; }
  const tb0=document.getElementById('eTb0');
  if(!tb0) return;
  tb0.innerHTML='<div class="u-fs-sm u-text2 u-p-8">감지 중...</div>';
  if(!await ensureEpubRawText()) return;
  if(!_epubRawText){ tb0.innerHTML='<div class="toc-empty">EPUB에서 본문을 찾지 못했어요.</div>'; return; }
  const pat=document.getElementById('eTocPattern')?.value.trim();

  // ★ Phase 8: 변환 탭과 같은 detectToc 사용 (복합 패턴·번호 사슬·EPUB 파일명 화수 범위 보정)
  //   이전: bestPat 단일 패턴 + 원문 그대로 매칭 → 형식이 섞인 EPUB에서 오탐·누락
  const det=detectToc(_epubRawLines,{customPat:pat||'', range:parseChapterRange(E.epubFile?.name||'')});
  if(pat&&det.stats.mode!=='custom'){
    tb0.innerHTML='<div class="u-accent u-p-8 u-fs-sm">정규식 오류 — 패턴을 확인해 주세요</div>';
    return;
  }
  const found=det.items.map(it=>({line:it.line,title:it.title,enabled:true}));
  const eTocLabel=document.getElementById('eTocDetectLabel');
  if(eTocLabel) eTocLabel.textContent=describeTocDetection(det);

  _eTocItems=found;
  renderETocItems();

  // 칩 감지 결과 갱신
  refreshEDetectedChip();
}

function renderETocItems(){
  const tb0=document.getElementById('eTb0');
  if(!_eTocItems.length){
    tb0.innerHTML='<div class="toc-empty">챕터가 감지되지 않았어요. 정규식을 수정해보세요.</div>';
    return;
  }
  tb0.innerHTML='';
  const stat=document.createElement('div');
  stat.classList.add('js-edit-stat');
  stat.innerHTML='<span class="txt-meta-sm">총 <b>'+_eTocItems.length+'</b>개 감지</span>'+
    '<button class="btn btn-ghost btn-sm" data-action="eToggleAllToc" data-val="true">전체 선택</button>'+
    '<button class="btn btn-ghost btn-sm" data-action="eToggleAllToc" data-val="false">전체 해제</button>';
  tb0.appendChild(stat);

  _eTocItems.forEach((item,i)=>{
    const d=document.createElement('div');
    d.className='toc-item'+(item.enabled?'':' off');

    const chk=document.createElement('input');
    chk.type='checkbox'; chk.className='toc-chk'; chk.checked=item.enabled;
    chk.onchange=e=>{ _eTocItems[i].enabled=chk.checked; d.classList.toggle('off',!chk.checked); };

    const num=document.createElement('span');
    num.className='toc-num'; num.textContent=item.line+'줄';

    const title=document.createElement('input');
    title.className='toc-title-edit'; title.value=item.title;
    title.onchange=()=>{ _eTocItems[i].title=title.value.trim()||item.title; };

    d.appendChild(chk); d.appendChild(num); d.appendChild(title);
    tb0.appendChild(d);
  });
}

function eToggleAllToc(v){ _eTocItems.forEach(t=>t.enabled=v); renderETocItems(); }

// ── 정규식 탭 ──
function eTocTab(n){
  const panel=document.getElementById('eTocPanel');
  if(panel) panel.querySelectorAll('.ttab').forEach((t,i)=>t.classList.toggle('on',i===n));
  [0,1,2].forEach(i=>{
    const el=document.getElementById('eTb'+i);
    setShown(el,i===n);
  });
  if(n===1) renderEpubRawTab();
}
function applyEPat(){
  const v=document.getElementById('eTocPatEdit')?.value.trim();
  if(v){ document.getElementById('eTocPattern').value=v; previewEpubToc(); }
}

// ── 빠른 선택 칩 ──
function refreshEDetectedChip(){
  const pat=document.getElementById('eTocPattern')?.value.trim();
  if(!pat) return;
  const allChips=document.querySelectorAll('#eTocPatHelper .pat-chip');
  allChips.forEach(chip=>{
    chip.classList.remove('detected','active');
    try{
      const rx=new RegExp(chip.dataset.pat,'i');
      if(rx.source===new RegExp(pat,'i').source){ chip.classList.add('detected','active'); }
    }catch(e){}
  });
}
function applyETocSelectedChips(){
  const sel=_chipSelected['eTocPatHelper'];
  if(!sel||!sel.size){ Toast.warn('패턴을 먼저 선택해주세요.'); return; }
  const combined=buildCombinedPat(sel);
  document.getElementById('eTocPattern').value=combined;
  clearChipSelection('eTocPatHelper');
  setShown(document.getElementById('eTocPatApplyBar'),false);
  previewEpubToc();
}

// ── AI 스마트 패턴 (EPUB 버전) ──
function eSmartPatConvert(){
  clearTimeout(_eSmartPatTimer);
  const include=document.getElementById('eSmartPatInput')?.value.trim()||'';
  const exclude=document.getElementById('eSmartPatExclude')?.value.trim()||'';
  if(!include){ setShown(document.getElementById('eSmartPatResultBox'),false); return; }
  _eSmartPatTimer=setTimeout(()=>_eRunSmartPat(include, exclude), 600);
}
async function _eRunSmartPat(include, exclude){
  const resultBox=document.getElementById('eSmartPatResultBox');
  const resultEl=document.getElementById('eSmartPatResult');
  const aiLabel=document.getElementById('eSmartPatAiLabel');
  const applyBtn=resultBox.querySelector('button');
  const apiKey=(document.getElementById('geminiApiKey')?.value||'').trim();
  setShown(resultBox,true); resultBox.classList.add('is-empty');
  resultEl.textContent='변환 중...'; setShown(applyBtn,false);
  setShown(aiLabel,false);
  try{
    let rx=null;
    if(apiKey){
      rx=await _askGeminiForPattern(apiKey, include, exclude);
    }
    if(!rx) rx=guessPatternFromExample(include);
    if(rx){
      resultEl.textContent=rx;
      resultBox.classList.remove('is-empty');
      setShown(applyBtn,true);
      if(apiKey) setShown(aiLabel,true);
    }else{
      resultEl.textContent='(인식 불가 — 정규식 수정 탭에서 직접 입력)';
      resultBox.classList.add('is-empty');
    }
  }catch(e){
    const msg=e.message||'';
    if(msg==='quota_exceeded'){
      Toast.warn(
        'Gemini API 할당량 초과 — 내장 변환 로직을 사용해요.<br>'+
        '<small class="u-op-80">오류에 <b>limit: 0</b>이 있으면 Google AI Studio 키인지 확인해주세요.<br>'+
        'https://aistudio.google.com/app/apikey</small>'
      );
    } else if(msg.includes('API 키가 올바르지 않아요')){
      resultEl.textContent=msg;
      resultBox.classList.remove('is-empty');
      setShown(resultBox,true);
      setShown(applyBtn,false);
      return;
    } else {
    }
    const rx2=guessPatternFromExample(include);
    if(rx2){ resultEl.textContent=rx2; resultBox.classList.remove('is-empty'); setShown(applyBtn,true); }
    else{ resultEl.textContent='(변환 실패 — 정규식 수정 탭에서 직접 입력)'; resultBox.classList.add('is-empty'); }
  }
}
function applyESmartPat(){
  const rx=document.getElementById('eSmartPatResult')?.textContent;
  if(!rx||rx.startsWith('(')) return;
  document.getElementById('eTocPattern').value=rx;
  document.getElementById('eSmartPatInput').value='';
  document.getElementById('eSmartPatExclude').value='';
  setShown(document.getElementById('eSmartPatResultBox'),false);
  previewEpubToc();
}

// ★ Phase 22: 서브셋 폰트 갱신 결과 안내 (다시 서브셋했거나, 원본이 없어 폰트에 없는 글자가 생긴 경우)
function _toastFontRefresh(rep){
  if(!rep) return;
  const kb=n=>Math.max(1,Math.round((n||0)/1024))+'KB';
  if(rep.resubset) Toast.info('폰트를 편집 결과의 글자에 맞춰 다시 줄였어요 ('+kb(rep.from)+' → '+kb(rep.to)+').', 3500);
  else if(rep.missing>0) Toast.warn('편집으로 새로 생긴 글자 '+rep.missing+'자가 EPUB 폰트에 없어 리더기 기본 글꼴로 보일 수 있어요. 설정에 같은 커스텀 폰트를 넣고 다시 편집하면 함께 갱신돼요.', 6000);
}

// ── 탭 전환 ──
function switchEditTab(name){
  ['toc','ill','css'].forEach(t=>{
    const btn=document.getElementById('editTab_'+t);
    const panel=document.getElementById('editPanel_'+t);
    const active=t===name;
    // ★ FIX-05: classList 토글 방식으로 변경 (style.css .edit-tab.on 클래스 사용)
    if(btn) btn.classList.toggle('on', active);
    setShown(panel,active);
  });
  // 삽화 탭 열 때 드롭존 이벤트 초기화
  if(name==='ill') setupDirectEditIllDrop();
}

// ── 목차 렌더 ──
function renderDirectEditToc(){
  if(!E.chapters.length) return;
  // 초기화: chapters 기반으로 tocItems 생성
  if(!_directEditTocItems.length||_directEditTocItems.length!==E.chapters.length){
    _directEditTocItems=E.chapters.map(ch=>({
      href:ch.href, title:ch.title, enabled:true
    }));
  }
  const list=document.getElementById('directEditTocList');
  if(!list) return;
  list.innerHTML='';
  _directEditTocItems.forEach((item,i)=>{
    const d=document.createElement('div');
    d.className='ch-item'+(i===_directEditTocSel?' sel':'');
    d.draggable=true;
    // 항목 클릭 = ▲▼ 이동 대상 선택 (체크박스·제목 입력 클릭은 제외)
    d.addEventListener('click',e=>{
      if(e.target.closest('input')) return;
      _directEditTocSel=i;
      list.querySelectorAll('.ch-item.sel').forEach(el=>el.classList.remove('sel'));
      d.classList.add('sel');
    });
    d.style.cssText='display:flex;align-items:center;gap:8px;cursor:default;'+(item.enabled?'':'opacity:.4');
    d.dataset.idx=i;

    const chk=document.createElement('input');
    chk.type='checkbox'; chk.className='toc-chk'; chk.checked=item.enabled;
    chk.onchange=()=>{ _directEditTocItems[i].enabled=chk.checked; d.style.opacity=chk.checked?'1':'0.4'; };

    const num=document.createElement('span');
    num.className='ch-idx'; num.textContent=(i+1);

    const title=document.createElement('input');
    title.className='toc-title-edit'; title.value=item.title;
    title.onchange=()=>{ _directEditTocItems[i].title=title.value.trim()||item.title; };

    // 드래그
    d.addEventListener('dragstart',()=>{ d.style.opacity='0.35'; d._dragIdx=i; });
    d.addEventListener('dragend',()=>{ d.style.opacity=item.enabled?'1':'0.4'; });
    d.addEventListener('dragover',e=>{ e.preventDefault(); d.classList.add('drag-over'); });
    d.addEventListener('dragleave',()=>{ d.classList.remove('drag-over'); });
    d.addEventListener('drop',e=>{
      e.preventDefault(); d.classList.remove('drag-over');
      const src=parseInt(list.querySelector('[style*="0.35"]')?.dataset.idx??'-1');
      if(src<0||src===i) return;
      const moved=_directEditTocItems.splice(src,1)[0];
      _directEditTocItems.splice(i,0,moved);
      _directEditTocSel=i;
      renderDirectEditToc();
    });

    d.appendChild(chk); d.appendChild(num); d.appendChild(title);
    list.appendChild(d);
  });
}

function directEditTocCheckAll(v){
  _directEditTocItems.forEach(it=>it.enabled=v);
  renderDirectEditToc();
}
// ★ ▲▼ 이동: 클릭으로 선택한 항목 기준 (이전: '첫 번째 체크 항목' 기준 — 전부 체크된 기본 상태에선 항상 1번만 움직임)
function _moveDirectEditToc(delta){
  const idx=_directEditTocSel;
  const to=idx+delta;
  if(idx<0||to<0||to>=_directEditTocItems.length){
    if(idx<0) typeof Toast!=='undefined'&&Toast.info('이동할 항목을 먼저 눌러서 선택하세요.');
    return;
  }
  [_directEditTocItems[idx],_directEditTocItems[to]]=[_directEditTocItems[to],_directEditTocItems[idx]];
  _directEditTocSel=to;
  renderDirectEditToc();
  document.querySelector('#directEditTocList .ch-item.sel')?.scrollIntoView({block:'nearest'});
}
function directEditTocMoveUp(){ _moveDirectEditToc(-1); }
function directEditTocMoveDown(){ _moveDirectEditToc(1); }

// EPUB 초기화 시 호출 (convert.js resetEditEpub)
function resetDirectEditToc(){
  _directEditTocItems=[]; _directEditTocSel=-1;
  const list=document.getElementById('directEditTocList');
  if(list) list.innerHTML='<div class="toc-empty">EPUB을 불러오면 기존 목차가 표시돼요</div>';
}

// ── 삽화 드롭존 ──
function setupDirectEditIllDrop(){
  const dz=document.getElementById('directEditIllDrop');
  const inp=document.getElementById('directEditIllIn');
  if(!dz||dz._ready) return;
  dz._ready=true;
  dz.onclick=()=>inp.click();
  dz.ondragover=e=>{e.preventDefault();dz.classList.add('over');};
  dz.ondragleave=()=>dz.classList.remove('over');
  dz.ondrop=e=>{e.preventDefault();dz.classList.remove('over');handleDirectEditIll(e.dataTransfer.files);};
  inp.onchange=e=>handleDirectEditIll(e.target.files);
  // 수동 매핑 라디오
  document.querySelectorAll('input[name="directEditIllMode"]').forEach(r=>{
    r.onchange=()=>{
      setShown(document.getElementById('directEditIllManual'), r.value==='manual');
    };
  });
}
function handleDirectEditIll(files){
  [...files].forEach(f=>{
    if(!_directEditIllFiles.find(x=>x.name===f.name)) _directEditIllFiles.push(f);
  });
  renderDirectEditIllTags();
}
function renderDirectEditIllTags(){
  const c=document.getElementById('directEditIllTags'); c.innerHTML='';
  _directEditIllFiles.forEach((f,i)=>{
    const stem=f.name.replace(/\.[^.]+$/,'');
    const mi=stem.match(/^(\d+)(?:_(\d+))?/);
    const badge=mi?`<span class="tag-xs tone-accent u-p-1-5">${parseInt(mi[1])}번째${mi[2]?'-'+parseInt(mi[2]):''}</span>`:'';
    const t=document.createElement('div');
    t.className='tag';
    t.innerHTML=`<span class="u-fs-xs u-maxw-120 u-trunc">${escHtml(f.name)}</span>${badge}<span class="x" role="button" tabindex="0" aria-label="삽화 제거" data-action="removeDirectEditIll" data-idx="${i}">✕</span>`;  // safe-html: badge는 parseInt 숫자로 만든 마크업, 파일명은 escHtml
    c.appendChild(t);
  });
}
function removeDirectEditIll(i){ _directEditIllFiles.splice(i,1); renderDirectEditIllTags(); }
function addDirectEditIllRow(){
  const list=document.getElementById('directEditIllManualList');
  const id=typeof genUID==='function'?genUID():Date.now();
  const div=document.createElement('div');
  div.className='mill-row'; div.id='deir_'+id;
  div.classList.add('u-mb-8');
  div.innerHTML=
    '<div class="u-row-wrap-6">'+
    '<select id="deif_'+id+'" class="inp-sm u-flex-2 u-minw-100 u-ff-inherit">'+
    '<option value="">파일 선택</option>'+
    _directEditIllFiles.map(f=>`<option value="${escHtml(f.name)}">${escHtml(f.name)}</option>`).join('')+
    '</select>'+
    '<input type="number" id="deich_'+id+'" placeholder="챕터 번호(1-based)" min="1" class="inp-sm u-w-130">'+
    '<select id="deip_'+id+'" class="inp-sm u-ff-inherit"><option value="before">챕터 앞</option><option value="after">챕터 뒤</option></select>'+
    '<button class="tone-accent btn btn-sm" data-action="removeDirectIllRow" data-row-id="deir_'+id+'">✕</button>'+
    '</div>';
  list.appendChild(div);
}

// ── CSS 프리셋 ──
function directEditCssPreset(type){
  const ta=document.getElementById('directEditCssInput');
  const presets={
    indent:'p { text-indent: 1em; margin: 0; }\nbody { padding: 1em 1.5em; }',
    line:'body { line-height: 1.9; }\np { margin-bottom: 0.4em; }',
    font:"body { font-size: 1.05em; font-family: 'Noto Serif KR', serif; }",
    reset:'* { margin: 0; padding: 0; box-sizing: border-box; }\nbody { font-size: 1em; line-height: 1.8; padding: 1em; }'
  };
  ta.value=(ta.value?ta.value+'\n\n':'')+presets[type];
}

// ★ Phase 44: 읽기 순서(spine)를 편집한 목차 순서로 — 목록에 없는 문서(표지·목차 페이지)는 제자리에 그대로 (순수 함수)
//   이전: 목차에 남긴 화만으로 spine을 새로 만들어 표지와 체크를 끈 화가 책에서 열리지 않음 → 원본에 덮어쓰면 되돌릴 수 없음
//   ids: 편집한 순서의 manifest id (체크를 끈 화 포함). <spine>·<itemref> 속성(toc id·linear 등)은 원본 그대로
function rebuildSpine(opfXml, ids){
  const m=String(opfXml).match(/(<spine\b[^>]*>)([\s\S]*?)<\/spine>/);
  if(!m) return null;
  const refs=[...m[2].matchAll(/<itemref\b[^>]*?(?:\/>|>\s*<\/itemref>)/g)].map(x=>({tag:x[0], id:x[0].match(/\bidref="([^"]+)"/)?.[1]||''}));
  const tagOf=new Map(refs.map(r=>[r.id,r.tag]));
  const next=[...new Set(ids||[])].filter(id=>tagOf.has(id));
  if(!next.length) return null;
  const managed=new Set(next);
  let k=0;
  const out=refs.map(r=>managed.has(r.id)?tagOf.get(next[k++]):r.tag).filter(Boolean);
  return opfXml.replace(m[0],()=>m[1]+'\n    '+out.join('\n    ')+'\n  </spine>');
}

// ════════════════════════════════════════════════════════
// ★ Phase 45: 목차를 다시 쓸 때 원래 구조 보존 — 권·부 묶음 · 표지/본문 시작 바로가기(landmarks) · NCX 머리 정보
//   이전: nav·NCX 파일 전체를 한 줄짜리 새 목차로 바꿔 묶음과 바로가기, dtb:uid가 사라짐
//   지금: nav는 목차 <ol>만, NCX는 <navMap> 안만 바꿈
//   노드 {label, path(ZIP 안 경로), frag, children} · DOM 비의존 순수 함수
// ════════════════════════════════════════════════════════
const _TOC_NAV_RX=/<nav\b[^>]*epub:type="[^"]*\btoc\b[^"]*"[^>]*>[\s\S]*?<\/nav>/;
const _tocText=t=>String(t).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
function _tocNode(base, label, href){
  return {label, path:href?_epubResolve(base, href):'', frag:href&&href.includes('#')?href.split('#')[1]:'', children:[]};
}
function parseNavTree(navText, navPath){
  const nav=(String(navText||'').match(_TOC_NAV_RX)||[])[0];
  if(!nav) return [];
  const root={children:[]}, stack=[root];
  let grab=null, buf='';
  for(const m of nav.matchAll(/<(\/?)(li|a|span)\b([^>]*)>|([^<]+)/g)){
    if(m[4]!==undefined){ if(grab) buf+=m[4]; continue; }
    const close=m[1]==='/', tag=m[2], cur=stack[stack.length-1];
    if(tag==='li'){
      if(close){ if(stack.length>1) stack.pop(); }
      else{ const n=_tocNode(navPath,'',''); cur.children.push(n); stack.push(n); }
    }else if(!close){
      if(!grab&&stack.length>1&&!cur.label){
        grab=tag; buf='';
        const href=tag==='a'?m[3].match(/\bhref="([^"]*)"/)?.[1]:'';
        if(href) Object.assign(cur, _tocNode(navPath,'',_tocText(href)), {children:cur.children});
      }
    }else if(grab===tag){ cur.label=_tocText(buf); grab=null; }
  }
  return root.children;
}
function parseNcxTree(ncxText, ncxPath){
  const map=(String(ncxText||'').match(/<navMap\b[^>]*>([\s\S]*?)<\/navMap>/)||[])[1];
  if(!map) return [];
  const root={children:[]}, stack=[root];
  for(const m of map.matchAll(/<(\/?)navPoint\b[^>]*>|<text\b[^>]*>([^<]*)<\/text>|<content\b[^>]*\bsrc="([^"]*)"/g)){
    const cur=stack[stack.length-1];
    if(m[2]!==undefined){ if(stack.length>1&&!cur.label) cur.label=_tocText(m[2]); }
    else if(m[3]!==undefined){ if(stack.length>1) Object.assign(cur, _tocNode(ncxPath,cur.label,_tocText(m[3])), {children:cur.children}); }
    else if(m[1]){ if(stack.length>1) stack.pop(); }
    else{ const n=_tocNode(ncxPath,'',''); cur.children.push(n); stack.push(n); }
  }
  return root.children;
}
// 원래 목차 tree의 묶음에 편집한 항목을 다시 담음
//   items: 편집한 순서의 [{path, title, enabled}] · 묶음 제목 쪽(권 표지)도 항목이면 묶음 이름·링크로 씀
//   순서를 바꿔 다른 묶음 사이로 옮긴 항목은 그 자리의 묶음에 들어감 (같은 권이 두 번 나오지 않게)
function mergeTocTree(tree, items){
  const where=new Map();   // path → {groups:[묶음…], node, extras:[같은 문서의 다른 위치], header}
  (function walk(nodes, groups){
    for(const n of nodes){
      if(n.children.length){
        walk(n.children, [...groups,n]);
        if(n.path&&!where.has(n.path)) where.set(n.path,{groups:[...groups,n], node:n, extras:[], header:true});
      }else if(n.path){
        const w=where.get(n.path);
        if(w&&!w.header) w.extras.push(n); else if(!w) where.set(n.path,{groups, node:n, extras:[], header:false});
      }
    }
  })(tree||[], []);
  const names=new Map(), headers=new Set();
  const list=[];
  for(const it of items||[]){
    if(!it.enabled) continue;
    const w=where.get(it.path);
    if(w?.header){ names.set(w.node, it.title); headers.add(w.node); }
    list.push({item:it, groups:w?.groups||[], extras:w?.extras||[], frag:w?.node?.frag||'', header:!!w?.header, path:it.path});
  }
  // 양옆이 같은 묶음이면 그 묶음으로 (연속 항목 단위)
  const key=e=>e.groups[e.groups.length-1]||null;
  for(let i=0;i<list.length;){
    let j=i; while(j<list.length&&key(list[j])===key(list[i])) j++;
    const a=i>0?list[i-1]:null, b=list[j]||null;
    if(a&&b&&key(a)===key(b)&&key(a)!==key(list[i])&&!list.slice(i,j).some(e=>e.header)) for(let k=i;k<j;k++) list[k].groups=a.groups;
    i=j;
  }
  const out=[], closed=new Set();
  let open=[];   // [{g, node}]
  list.forEach((e,i)=>{
    if(e.groups.some(g=>closed.has(g))&&!e.header) e.groups=open.map(o=>o.g);
    let k=0; while(k<open.length&&k<e.groups.length&&open[k].g===e.groups[k]) k++;
    open.slice(k).forEach(o=>closed.add(o.g));
    open=open.slice(0,k);
    for(const g of e.groups.slice(k)){
      const node={label:names.get(g)||g.label, path:headers.has(g)?g.path:'', frag:headers.has(g)?g.frag:'', linked:!!g.path, children:[]};
      (open.length?open[open.length-1].node.children:out).push(node);
      open.push({g, node});
    }
    if(e.header) return;   // 묶음 자체가 이 항목
    const host=open.length?open[open.length-1].node.children:out;
    host.push({label:e.item.title, path:e.path, frag:e.frag, children:[]});
    e.extras.forEach(x=>host.push({label:x.label, path:x.path, frag:x.frag, children:[]}));
  });
  // 원래 링크가 있던 묶음은 첫 항목으로 연결
  (function link(nodes){ nodes.forEach(n=>{ link(n.children); if(!n.path&&n.linked&&n.children.length){ n.path=n.children[0].path; n.frag=n.children[0].frag; } }); })(out);
  return out;
}
// 파일 from에서 to로 가는 상대 경로 (한글·공백은 URL 인코딩)
function _relHref(from, to, frag){
  const a=String(from).split('/').slice(0,-1), b=String(to).split('/');
  while(a.length&&b.length>1&&a[0]===b[0]){ a.shift(); b.shift(); }
  return a.map(()=>'..').concat(b.map(x=>encodeURI(x).replace(/#/g,'%23').replace(/\?/g,'%3F'))).join('/')+(frag?'#'+frag:'');
}
// nav 문서에서 목차 <ol>만 교체 — 바로가기·쪽 목록·제목·스타일은 그대로. 목차를 못 찾으면 null
function replaceNavToc(navText, navPath, tree){
  const m=_TOC_NAV_RX.exec(String(navText||''));
  if(!m) return null;
  const nav=m[0], a=nav.search(/<ol\b/), b=nav.lastIndexOf('</ol>');
  if(a<0||b<a) return null;
  const head=nav.slice(a, nav.indexOf('>',a)+1);
  const ol=(nodes,open)=>open+'\n'+nodes.map(n=>'<li>'+
    (n.path?`<a href="${escHtml(_relHref(navPath,n.path,n.frag))}">${escHtml(n.label)}</a>`:`<span>${escHtml(n.label)}</span>`)+
    (n.children.length?'\n'+ol(n.children,'<ol>')+'\n':'')+'</li>').join('\n')+'\n</ol>';
  const next=nav.slice(0,a)+ol(tree,head)+nav.slice(b+5);
  return navText.slice(0,m.index)+next+navText.slice(m.index+nav.length);
}
// NCX에서 <navMap> 안만 교체 — head(dtb:uid 등)는 그대로, 깊이만 맞춤. navMap이 없으면 null
function replaceNcxToc(ncxText, ncxPath, tree, docTitle){
  const m=/(<navMap\b[^>]*>)([\s\S]*?)(<\/navMap>)/.exec(String(ncxText||''));
  if(!m) return null;
  let no=0, depth=0;
  const first=n=>n.path?n:(n.children.map(first).find(Boolean)||null);
  const pts=(nodes,d)=>nodes.map(n=>{
    const t=first(n); if(!t) return '';
    depth=Math.max(depth,d); no++;
    return `<navPoint id="np${no}" playOrder="${no}"><navLabel><text>${escHtml(n.label)}</text></navLabel><content src="${escHtml(_relHref(ncxPath,t.path,t.frag))}"/>${n.children.length?'\n'+pts(n.children,d+1)+'\n':''}</navPoint>`;
  }).join('\n');
  const body=pts(tree,1);
  let out=ncxText.slice(0,m.index)+m[1]+'\n'+body+'\n'+m[3]+ncxText.slice(m.index+m[0].length);
  out=out.replace(/(<meta\b[^>]*name="dtb:depth"[^>]*content=")[^"]*(")/,(x,a,b)=>a+Math.max(1,depth)+b);
  if(docTitle) out=out.replace(/(<docTitle>\s*<text>)[^<]*(<\/text>)/,(x,a,b)=>a+escHtml(docTitle)+b);
  return out;
}

// ── 적용 ──
async function applyDirectEdit(){
  if(!E.epubZip){ Toast.warn('EPUB 파일을 먼저 불러와주세요.'); return; }
  const base=E.epubZip;   // ★ Phase 44: 이 결과의 기준 EPUB

  const activeTab=['toc','ill','css'].find(t=>!document.getElementById('editPanel_'+t)?.hidden)||'toc';
  const progWrap=document.getElementById('directEditProgWrap');
  const progBar=document.getElementById('directEditProgBar');
  const progMsg=document.getElementById('directEditProgMsg');
  const errBox=document.getElementById('directEditErrBox');
  const resultBox=document.getElementById('directEditResultBox');

  progWrap.classList.add('show'); errBox.classList.remove('show'); setShown(resultBox,false);
  function ep(pct,msg){ progBar.style.width=pct+'%'; progMsg.textContent=msg; }

  try{
    ep(5,'EPUB 복제 중...');
    const newZip=await _cloneEpubZip(E.epubZip);

    const opfPath=await _epubOpfPath(E.epubZip);
    const opfBase=opfPath.replace(/[^/]+$/,'');

    // ── 목차 재생성 ──
    if(activeTab==='toc'){
      ep(20,'목차 재생성 중...');
      // 감지된 새 목차 사용 (_eTocItems), 없으면 기존 목차 편집 결과 사용
      let enabledItems;
      if(_eTocItems.length>0){
        // 패턴 감지로 새로 생성된 목차 → href를 텍스트 내 줄 번호로 가장 가까운 챕터에 매핑
        enabledItems=_eTocItems.filter(it=>it.enabled).map(item=>{
          // _epubRawLines에서 item.line 기준으로 어느 챕터 xhtml에 해당하는지 계산
          // 챕터 전체 텍스트 합산 줄 수 기반으로 해당 챕터 href 찾기
          // 챕터당 평균 줄수로 어느 챕터인지 근사
          // ★ 이전: 항목마다 전체 원문 줄을 filter하는 미사용 계산(chLines)과 1회 돌고 break하는 루프 → 제거 (O(항목×줄) 낭비)
          // ★ Phase 10: 챕터 시작 줄 표에서 이진 탐색 (item.line-1 이하인 마지막 챕터)
          let lo=0, hi=_epubChapterStarts.length-1, chIdx=0;
          while(lo<=hi){ const mid=(lo+hi)>>1; if(_epubChapterStarts[mid]<=item.line-1){ chIdx=mid; lo=mid+1; } else hi=mid-1; }
          chIdx=Math.min(chIdx, E.chapters.length-1);
          const targetHref=E.chapters[chIdx]?.href||E.chapters[0]?.href||'';
          return {href:targetHref, title:item.title, enabled:true};
        });
        // href 중복 제거 (같은 챕터에 여러 제목이 매핑되면 첫 번째만)
        const seen=new Set();
        enabledItems=enabledItems.filter(it=>{ if(seen.has(it.href))return false; seen.add(it.href); return true; });
      }else{
        enabledItems=_directEditTocItems.filter(it=>it.enabled);
      }
      if(!enabledItems.length) throw new Error('활성화된 챕터가 없어요. 먼저 목차 확인을 눌러주세요.');

      // OPF 읽기
      let opfXml=await E.epubZip.file(opfPath).async('text');

      // 메타데이터 수정
      const newTitle=document.getElementById('directEditTitle')?.value.trim();
      const newAuthor=document.getElementById('directEditAuthor')?.value.trim();
      if(newTitle) opfXml=opfXml.replace(/<dc:title>[^<]*<\/dc:title>/,`<dc:title>${escHtml(newTitle)}</dc:title>`);
      if(newAuthor) opfXml=opfXml.replace(/<dc:creator[^>]*>[^<]*<\/dc:creator>/,`<dc:creator>${escHtml(newAuthor)}</dc:creator>`);

      // Spine 재생성 (활성화된 챕터 순서로)
      // 새 목차(_eTocItems)일 경우: 기존 모든 챕터 순서 유지 + 제목만 갱신
      // ★ Phase 10: itemref id는 manifest의 실제 item id로 (이전: href 문자열로 id를 지어내 manifest에 없는 id 참조
      //   → epubcheck OPF-049/RSC-005, 리더기에서 본문이 열리지 않음)
      const idByHref=new Map();
      for(const m of opfXml.matchAll(/<item\b[^>]*>/g)){
        const tag=m[0];
        const id=tag.match(/\bid="([^"]+)"/)?.[1], href=tag.match(/\bhref="([^"]+)"/)?.[1];
        if(id&&href) idByHref.set(decodeURIComponent(href), id);
      }
      const spineIds=(_eTocItems.length>0
        ? E.chapters                    // 원본 순서 유지
        : _directEditTocItems           // 편집 순서 적용 (★ Phase 44: 체크를 끈 화는 목차에서만 빠지고 본문은 그대로)
      ).map(({href})=>{
        const relHref=decodeURIComponent(href.startsWith(opfBase)?href.slice(opfBase.length):href);
        return idByHref.get(relHref)||'';
      }).filter(Boolean);
      const spined=rebuildSpine(opfXml, spineIds);
      if(!spined) throw new Error('목차 항목을 EPUB 본문 파일에 연결하지 못했어요.');
      opfXml=spined;
      newZip.file(opfPath, opfXml);

      // ★ Phase 45: 원래 목차의 묶음·바로가기를 지키며 목차만 교체
      ep(50,'목차 다시 쓰는 중...');
      const navPath=findNavXhtml(E.epubZip.files, opfXml, opfBase);
      const ncxPath=findMainNcx(E.epubZip.files, opfXml, opfBase);
      const navText=navPath?await E.epubZip.file(navPath).async('text'):'';
      const ncxText=ncxPath?await E.epubZip.file(ncxPath).async('text'):'';
      const navTree=parseNavTree(navText, navPath);
      const oldTree=navTree.length?navTree:parseNcxTree(ncxText, ncxPath);
      const itemPath=href=>_epubResolve('', href);
      const tree=mergeTocTree(oldTree, enabledItems.map(it=>({path:itemPath(it.href), title:it.title, enabled:true})));
      let wrote=0;
      const newNav=navPath?replaceNavToc(navText, navPath, tree):null;
      if(newNav){ newZip.file(navPath, newNav); wrote++; }
      const newNcx=ncxPath?replaceNcxToc(ncxText, ncxPath, tree, newTitle):null;
      if(newNcx){ newZip.file(ncxPath, newNcx); wrote++; }
      // 목차 파일이 하나도 없는 EPUB — NCX를 새로 만들어 manifest·spine에 등록
      if(!wrote){
        const id='ncx_toc', path=opfBase+'toc.ncx';
        const uid=opfXml.match(/<dc:identifier\b[^>]*>([^<]*)</)?.[1]?.trim()||'';
        newZip.file(path, replaceNcxToc('<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head><meta name="dtb:uid" content="'+uid+'"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>\n<docTitle><text>'+escHtml(newTitle||'목차')+'</text></docTitle>\n<navMap></navMap>\n</ncx>', path, tree, ''));
        if(!ncxPath){
          opfXml=opfXml.replace('</manifest>',()=>'<item id="'+id+'" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n</manifest>');
          if(!/<spine\b[^>]*\btoc="/.test(opfXml)) opfXml=opfXml.replace(/<spine\b/,()=>'<spine toc="'+id+'"');
          newZip.file(opfPath, opfXml);
        }
      }
      ep(80,'완료 중...');
    }

    // ── 삽화 추가 ──
    else if(activeTab==='ill'){
      ep(20,'삽화 매핑 중...');
      if(!_directEditIllFiles.length) throw new Error('삽화 파일을 먼저 추가해주세요.');

      const mode=document.querySelector('input[name="directEditIllMode"]:checked').value;
      // buildIllEntries와 동일한 인덱스 매핑 로직 사용
      const illEntries=buildIllEntries(E.chapters, opfBase, _directEditIllFiles, mode);
      if(!illEntries.length) throw new Error('삽입할 삽화를 매핑하지 못했어요. 파일명을 확인해주세요.');

      ep(40,'삽화 삽입 중...');
      await insertIllsToEpub(newZip, opfPath, opfBase, illEntries);
      ep(80,'완료 중...');
    }

    // ── CSS 추가 ──
    else if(activeTab==='css'){
      ep(20,'CSS 파일 찾는 중...');
      const userCss=document.getElementById('directEditCssInput')?.value.trim();
      if(!userCss) throw new Error('추가할 CSS를 입력해주세요.');
      const append=document.getElementById('directEditCssAppend')?.checked;

      // EPUB 내 CSS 파일 찾기
      const cssFiles=Object.keys(E.epubZip.files).filter(f=>f.endsWith('.css'));
      if(!cssFiles.length) throw new Error('EPUB 내 CSS 파일을 찾지 못했어요.');
      // ★ Phase 12: 덮어쓰기는 EPUB 안의 모든 CSS(폰트 정의 포함)를 지우므로 실행 전 확인
      if(!append){
        const names=cssFiles.map(p=>p.split('/').pop()).slice(0,5).join(', ')+(cssFiles.length>5?' 외':'');
        const ok=await Toast.confirm('덮어쓰기는 EPUB 안의 CSS 파일 '+cssFiles.length+'개('+names+')의 기존 내용을 모두 지우고 입력한 CSS로 바꿔요. 계속할까요?');
        if(!ok) throw new Error('CSS 덮어쓰기를 취소했어요. 기존 CSS를 지키려면 "기존 CSS 유지 후 추가"를 켜세요.');
      }

      ep(40,'CSS 수정 중...');
      for(const cssFile of cssFiles){
        const orig=append ? (await E.epubZip.file(cssFile).async('text'))+'\n\n/* === 추가된 CSS === */\n'+userCss : userCss;
        newZip.file(cssFile, orig);
      }
      ep(80,'완료 중...');
    }

    // ★ Phase 22: 목차 제목 수정 등으로 새 글자가 생겼으면 서브셋 폰트 갱신
    const fontRep=typeof refreshEpubFontSubset==='function'?await refreshEpubFontSubset(newZip, E.epubZip).catch(()=>null):null;
    await _touchOpfModified(newZip,opfPath);
    ep(90,'EPUB 생성 중...');
    // ★ Phase 12: mimeType 지정 — 이전엔 application/zip Blob으로 저장돼 공유·열기 시 ZIP으로 인식될 수 있었음
    const blob=await newZip.generateAsync({type:'blob',mimeType:'application/epub+zip',compression:'DEFLATE',compressionOptions:{level:6}});
    _directEditResult={blob, name:epubSaveName(E.epubFile?.name), base, kind:activeTab};
    ep(100,'완료!');
    document.getElementById('directEditResultMsg').textContent=_directEditResult.name;
    setShown(resultBox,true);
    Toast.success('EPUB 편집이 완료됐어요.');
    _toastFontRefresh(fontRep);
  }catch(e){
    errBox.textContent=e.message; errBox.classList.add('show');
    progWrap.classList.remove('show');
  }
}

function downloadDirectEditEpub(){
  if(!_directEditResult) return;
  return _saveEditResult(_directEditResult);
}

// buildIllEntries 오버로드: directEdit용 파일 목록 지원
function buildIllEntries(epubChapters, opfBase, illFilesOverride, modeOverride){
  const files=illFilesOverride||EI.files;
  const mode=modeOverride||(document.querySelector('input[name="editIllMode"]:checked')?.value||'auto');
  const entries=[];
  const overflowWarnings=[];

  if(mode==='auto'){
    const autoEntries=[];
    for(const f of files){
      const stem=f.name.replace(/\.[^.]+$/,'');
      const m=stem.match(/^(\d+)(?:_(\d+))?/);
      if(!m) continue;
      const chIdx=parseInt(m[1])-1;
      const order=parseInt(m[2]||'1');
      let ch=null;
      if(chIdx>=0&&chIdx<epubChapters.length){
        ch=epubChapters[chIdx];
      }else if(epubChapters.length>0){
        ch=epubChapters[epubChapters.length-1];
        overflowWarnings.push(f.name);
      }
      if(ch) autoEntries.push({file:f, targetHref:ch.href, pos:'before', order});
    }
    autoEntries.sort((a,b)=>a.order-b.order);
    entries.push(...autoEntries);
  }else{
    // 수동: 기존 eir_ 또는 deir_ 행 파싱
    const prefix=illFilesOverride?'deir_':'eir_';
    document.querySelectorAll('[id^="'+prefix+'"]').forEach(row=>{
      const id=row.id.replace(prefix,'');
      const fname=document.getElementById((illFilesOverride?'deif_':'eif_')+id)?.value.trim();
      if(!fname) return;
      const file=files.find(f=>f.name===fname);
      if(!file) return;
      const chNum=parseInt(document.getElementById((illFilesOverride?'deich_':'eic_')+id)?.value||'0');
      const pos=document.getElementById((illFilesOverride?'deip_':'eip_')+id)?.value||'before';
      const chIdx=chNum-1;
      const ch=chIdx>=0&&chIdx<epubChapters.length?epubChapters[chIdx]:null;
      if(ch) entries.push({file,targetHref:ch.href,pos});
    });
  }

  // 기존 editIll 경로에서만 overflow 경고 표시
  if(!illFilesOverride){
    const warnEl=document.getElementById('editIllOverflowWarn');
    if(warnEl){
      if(overflowWarnings.length>0){
        warnEl.textContent='목차 수('+epubChapters.length+'화)를 초과하는 삽화 '+overflowWarnings.length+'개가 마지막 챕터에 배치되었습니다: '+overflowWarnings.join(', ');
        setShown(warnEl,true);
      }else{ setShown(warnEl,false); }
    }
  }
  return entries;
}


// ══════════════════════════════════════════
// 🔍 Module: CoverSearch (표지 검색 모달)
// ══════════════════════════════════════════
