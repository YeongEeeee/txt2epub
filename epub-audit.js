// ════════════════════════════════════════════════
// epub-audit.js — EPUB 검수: 목차·챕터·깨진 글자·구조 확인 + 맞춤법 고친 EPUB
// NovelEPUB | TXT → EPUB3
//
// 의존성 (실행 시점 전역):
//   spell.js   — fixSpellingLine, _resolveSpellSkip, reviewSpellingLine, spellBasis, SPELL_REVIEW
//   parser.js  — buildTocReview
//   epub-gen.js — validateEpubZip, _epubResolve
//   JSZip
// 내보내는 심볼:
//   readEpubModel, auditEpubModel, auditEpubZip, findBrokenChars
//   readOpfBook, writeOpfBook, readEpubBook, addEpubBook (Phase 58), isGenreMark (Phase 69), isSaleTag (Phase 70)
//   fixSpellingXhtml, fixEpubSpelling, epubAuditSummary, epubSaveName, epubAuditOptions
//   epubAuditGroups, epubAuditDetail, renderEpubAuditCard, showEpubAuditWord, showEpubAuditDetail
//
// ★ 엔진(이 파일 위쪽)과 그룹·문구(epubAuditGroups·epubAuditDetail)는 DOM 비의존 — tests/run-tests.js가 Node에서 직접 실행
// ★ 목차는 확인할 항목만 보여주고 고치지 않음 · 맞춤법만 고쳐서 새 EPUB (원본 zip은 그대로)
// ════════════════════════════════════════════════

/* global fixSpellingLine, _resolveSpellSkip, reviewSpellingLine, spellBasis, SPELL_REVIEW, buildTocReview, validateEpubZip, _epubResolve, JSZip, yieldToMain,
   getSuspThreshold, getTextCleanupOpts */

'use strict';

// ── 글자 다루기 ──
// 이름 있는 엔티티 — XML 5종 + EPUB2(XHTML 1.1 DTD)에서 흔한 따옴표·줄임표·대시·기호
//   ★ 최종 검토: &ldquo;를 풀지 않으면 대사 따옴표를 못 알아보고(대사 속 말투를 고침), 다시 쓸 때 &amp;ldquo;로 깨짐
const _AUD_ENT={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00A0',
  ldquo:'\u201C',rdquo:'\u201D',lsquo:'\u2018',rsquo:'\u2019',sbquo:'\u201A',bdquo:'\u201E',laquo:'\u00AB',raquo:'\u00BB',lsaquo:'\u2039',rsaquo:'\u203A',
  hellip:'\u2026',mdash:'\u2014',ndash:'\u2013',middot:'\u00B7',bull:'\u2022',prime:'\u2032',Prime:'\u2033',
  times:'\u00D7',deg:'\u00B0',copy:'\u00A9',reg:'\u00AE',trade:'\u2122',sect:'\u00A7',para:'\u00B6',shy:'\u00AD',
  ensp:'\u2002',emsp:'\u2003',thinsp:'\u2009',zwnj:'\u200C',zwj:'\u200D'};
// keep: 배열을 주면 모르는 이름 엔티티를 사용자 영역 글자(U+E000~)로 바꿔 두고 원문을 보관 — _audRestore로 되돌림
function _audDecode(s, keep){
  return String(s).replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g,(m,e)=>{
    if(e[0]==='#'){
      const n=(e[1]==='x'||e[1]==='X')?parseInt(e.slice(2),16):parseInt(e.slice(1),10);
      return (Number.isFinite(n)&&n>=0&&n<=0x10FFFF)?String.fromCodePoint(n):m;
    }
    if(_AUD_ENT[e]!==undefined) return _AUD_ENT[e];
    if(keep&&keep.length<6400){ keep.push(m); return String.fromCharCode(0xE000+keep.length-1); }
    return m;
  });
}
function _audRestore(s, keep){
  return keep&&keep.length?String(s).replace(/[\uE000-\uF8FF]/g,ch=>keep[ch.charCodeAt(0)-0xE000]??ch):s;
}
function _audEscape(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function _audStrip(html){ return _audDecode(String(html).replace(/<[^>]*>/g,'')).replace(/\s+/g,' ').trim(); }
function _audAttr(tagAttrs, name){
  const m=new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tagAttrs);
  return m?(m[1]!==undefined?m[1]:m[2]):null;
}
const _AUD_BLOCK_RX=/<\/?(?:p|div|br|li|ul|ol|tr|td|th|table|section|article|aside|blockquote|pre|header|footer|figure|figcaption|dt|dd|hr)\b[^>]*>/gi;

// 본문 문서 한 개 → {heading, text, len, hasImg}
//   heading: 첫 h1~h3 글자 (없으면 첫 글줄) · text: 제목(h1~h6)을 뺀 본문 · len: 공백 뺀 글자 수
function _audDocInfo(html){
  const s=String(html||'');
  const bm=/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(s);
  const body=(bm?bm[1]:s).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  const hm=/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1\s*>/i.exec(body);
  const noHead=body.replace(/<h([1-6])\b[^>]*>[\s\S]*?<\/h\1\s*>/gi,'\n');
  const lines=_audDecode(noHead.replace(_AUD_BLOCK_RX,'\n').replace(/<[^>]*>/g,''))
    .split('\n').map(l=>l.replace(/\s+/g,' ').trim()).filter(Boolean);
  const text=lines.join('\n');
  let heading=hm?_audStrip(hm[2]):'';
  const headingFromBody=!heading;   // 제목 태그가 없어 본문 첫 줄을 씀 — 화 번호는 화 표지가 있을 때만 (최종 검토)
  if(!heading) heading=(lines[0]||'').slice(0,60);
  return {heading, headingFromBody, text, len:text.replace(/\s/g,'').length, hasImg:/<(?:img|image|svg)\b/i.test(body)};
}

// 화 번호 — '1권 16화'는 16 · 'Chapter 3'은 3 · 숫자가 여럿인데 표지가 없으면 판단 안 함(-1)
//   strict: 화 표지(화·장·편·Chapter·제N)가 있을 때만 — 본문 첫 줄('그는 3년 전 떠났다')의 숫자는 화 번호가 아님
function _audChapterNum(t, strict){
  const s=String(t||'');
  const m=s.match(/(\d+)\s*(?:화|話|회)/)||s.match(/(\d+)\s*(?:장|편|章)/)||s.match(/(?:chapter|ch\.|ep\.?|episode|제)\s*(\d+)/i);
  if(m) return parseInt(m[1],10);
  if(strict) return -1;
  const all=s.match(/\d+/g);
  return (all&&all.length===1)?parseInt(all[0],10):-1;
}
// 권·부 묶음 제목('1권', '제2부 귀환') — 앱의 계층 목차(buildTocTree)가 첫 화와 같은 문서를 가리키게 만드는 머리 항목
const _AUD_VOL_RX=/^(?:제\s*)?(?:\d{1,4}|[일이삼사오육칠팔구십]{1,3}|[一二三四五六七八九十]{1,3})\s*(?:권|부)(?=$|[\s.:·\-–—)\]】」』>,])/;
function _audIsGroupTitle(t){
  const s=String(t||'').trim();
  return _AUD_VOL_RX.test(s)&&!/\d+\s*(?:화|話|회)/.test(s);
}
// 본편 / 외전 / 특수(프롤로그·에필로그) — 빠진 화수·중복은 본편 번호만으로 판단
function _audKind(t){
  const s=String(t||'');
  if(/(?:외전|번외|사이드|side|특별편|bonus|extra)/i.test(s)) return 'extra';
  if(/(?:후일담|에필로그|epilogue|종장|프롤로그|서장|prologue)/i.test(s)) return 'special';
  return 'main';
}

// ── 깨진 글자: U+FFFD + UTF-8을 다른 인코딩(cp1252·latin-1)으로 읽은 흔적 ──
//   한글 UTF-8 첫 바이트(EA~ED)는 ê ë ì í, 2바이트 라틴은 Ã Â로 보이고, 바로 뒤에 0x80~0xBF 자리 글자가 붙음
const _AUD_FFFD_RX=/\uFFFD/g;
const _AUD_MOJI_RX=/[ÃÂêëìí][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u203A\u20AC\u2122]/g;
function findBrokenChars(text){
  const s=String(text||'');
  let count=0, first=-1;
  for(const rx of [_AUD_FFFD_RX,_AUD_MOJI_RX]){
    rx.lastIndex=0;
    let m;
    while((m=rx.exec(s))){ count++; if(first<0||m.index<first) first=m.index; }
  }
  const sample=count?s.slice(Math.max(0,first-10), first+12).replace(/\s+/g,' '):'';
  return {count, sample};
}

// ── 맞춤법: XHTML 본문의 태그 사이 글자만 고침 ──
//   건너뜀: <head> 전체 · <h1>~<h6>(챕터 제목) · <script>·<style>
//   대사 따옴표 상태(carry)는 문서 안에서 조각을 따라 이어짐 (문단을 넘는 대사) · 빈 블록에서 초기화
//   바뀐 조각만 다시 이스케이프해 씀 — 안 바뀐 곳은 원문 바이트 그대로
const _AUD_SKIP_TAG_RX=/^(?:h[1-6]|script|style)$/;
const _AUD_BLOCK_NAME_RX=/^(?:p|div|li|blockquote|section|article|td|th|dd|dt|pre|figcaption)$/;
function _audFixXhtml(html, skip, onHit, onSeg){
  const s=String(html||'');
  const bo=/<body\b[^>]*>/i.exec(s);
  if(!bo) return {html:s, hits:[]};
  const start=bo.index+bo[0].length;
  const endRel=s.slice(start).search(/<\/body\s*>/i);
  const stop=endRel<0?s.length:start+endRel;
  const body=s.slice(start, stop);
  const hits=[];
  let out='', carry='', skipDepth=0, blockText=false, changed=false;
  const rx=/(<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>)|([^<]+)/g;
  let m;
  while((m=rx.exec(body))){
    if(m[1]!==undefined){
      const tag=m[1];
      const tm=/^<(\/?)([A-Za-z][\w:.-]*)/.exec(tag);
      if(tm){
        const name=tm[2].toLowerCase().replace(/^[\w.-]+:/,'');
        const close=tm[1]==='/', selfClose=/\/\s*>$/.test(tag);
        if(_AUD_SKIP_TAG_RX.test(name)&&!selfClose) skipDepth=Math.max(0, skipDepth+(close?-1:1));
        if(_AUD_BLOCK_NAME_RX.test(name)){
          if(!close&&!selfClose) blockText=false;
          else if(close&&!blockText) carry='';   // 빈 문단 → 대사 상태 초기화 (본문 정리의 빈 줄 규칙과 같음)
        }
      }
      out+=tag; continue;
    }
    const raw=m[2];
    if(skipDepth>0){ out+=raw; continue; }
    const keep=[];
    const txt=_audDecode(raw, keep);
    if(!txt.trim()){ out+=raw; continue; }
    blockText=true;
    if(onSeg) onSeg(txt);
    const r=fixSpellingLine(txt, skip, carry);
    carry=r.carry;
    if(r.hits.length&&r.text!==txt){
      for(const h of r.hits){ hits.push(h); if(onHit) onHit(h, _audRestore(txt, keep)); }
      out+=_audRestore(_audEscape(r.text), keep); changed=true;
    }else out+=raw;
  }
  return {html:changed?s.slice(0,start)+out+s.slice(stop):s, hits};
}
// skip: 건너뛸 규칙 키 Set (spell.js _resolveSpellSkip 결과)
function fixSpellingXhtml(html, skip){
  const r=_audFixXhtml(html, skip||new Set(), null);
  return {html:r.html, hits:r.hits};
}

// ── EPUB 읽기 ──
async function _audOpfPath(zip){
  const cf=zip?.file('META-INF/container.xml');
  if(cf){
    const xml=await cf.async('string');
    const m=xml.match(/full-path\s*=\s*"([^"]+)"/);
    if(m&&zip.file(m[1])) return m[1];
  }
  const found=Object.keys(zip?.files||{}).find(f=>/\.opf$/i.test(f));
  if(found) return found;
  throw new Error('EPUB 구조를 읽을 수 없어요 (container.xml / OPF 없음).');
}
const _audYield=async k=>{ if(k%25===0&&typeof yieldToMain==='function') await yieldToMain(); };

// zip → {opfPath, opfBase, version, docs:[{path,id,html,heading,text,len,hasImg}], toc:{source, items:[{title,href,path,frag,exists}], navCount, ncxCount}}
//   docs: 읽기 순서(spine)의 XHTML 문서 — 목차 문서(nav)는 뺌
async function readEpubModel(zip){
  const opfPath=await _audOpfPath(zip);
  const opf=await zip.file(opfPath).async('string');
  const pkg=/<(?:\w+:)?package\b[^>]*>/.exec(opf)?.[0]||'';
  const version=/\bversion\s*=\s*["']3/.test(pkg)?3:2;
  const manifest=new Map();
  for(const m of opf.matchAll(/<(?:\w+:)?item\b([^>]*)>/g)){
    const id=_audAttr(m[1],'id'), href=_audAttr(m[1],'href');
    if(!id||href==null) continue;
    manifest.set(id,{id, href, path:_epubResolve(opfPath, href), mt:_audAttr(m[1],'media-type')||'', props:(_audAttr(m[1],'properties')||'').split(/\s+/).filter(Boolean)});
  }
  const spineTag=/<(?:\w+:)?spine\b([^>]*)>/.exec(opf);
  const spineIds=[...opf.matchAll(/<(?:\w+:)?itemref\b([^>]*)>/g)].map(m=>_audAttr(m[1],'idref')).filter(Boolean);
  const navItem=[...manifest.values()].find(it=>it.props.includes('nav'))||null;
  const tocId=spineTag?_audAttr(spineTag[1],'toc'):null;
  const ncxItem=(tocId&&manifest.get(tocId))||[...manifest.values()].find(it=>it.mt==='application/x-dtbncx+xml')||null;
  const navPath=navItem?.path||null, ncxPath=ncxItem?.path||null;
  const has=p=>!!(p&&zip.files[p]&&!zip.files[p].dir);

  const docs=[]; let k=0;
  for(const id of spineIds){
    const it=manifest.get(id);
    if(!it||it.path===navPath||!/x?html/i.test(it.mt)||!has(it.path)) continue;
    const html=await zip.file(it.path).async('string');
    docs.push(Object.assign({path:it.path, id, html}, _audDocInfo(html)));
    await _audYield(++k);
  }

  const mkItem=(title, href, base)=>{
    const raw=String(href||'');
    const path=_epubResolve(base, raw);
    return {title:_audStrip(title), href:raw, path, frag:raw.includes('#')?raw.slice(raw.indexOf('#')+1):'', exists:has(path)};
  };
  let navItems=null, ncxItems=null;
  if(navPath&&has(navPath)){
    const nt=await zip.file(navPath).async('string');
    const navBlock=/<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav\s*>/i.exec(nt);
    if(navBlock){
      navItems=[...navBlock[1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)]
        .map(m=>[m[2], _audAttr(m[1],'href')]).filter(([,h])=>h!=null).map(([t,h])=>mkItem(t,h,navPath));
    }
  }
  if(ncxPath&&has(ncxPath)){
    const xt=await zip.file(ncxPath).async('string');
    ncxItems=[...xt.matchAll(/<navLabel\b[^>]*>\s*<text\b[^>]*>([\s\S]*?)<\/text\s*>\s*<\/navLabel\s*>\s*<content\b([^>]*)>/g)]
      .map(m=>[m[1], _audAttr(m[2],'src')]).filter(([,h])=>h!=null).map(([t,h])=>mkItem(t,h,ncxPath));
  }
  const source=navItems&&navItems.length?'nav':(ncxItems&&ncxItems.length?'ncx':null);
  return {
    opfPath, opfBase:opfPath.replace(/[^/]+$/,''), version, docs,
    toc:{source, items:source==='nav'?navItems:(source==='ncx'?ncxItems:[]),
         navCount:navItems?navItems.length:null, ncxCount:ncxItems?ncxItems.length:null},
  };
}

// 맞춤법 집계기 — scan(문서, 번호)을 문서마다 부르고 spell·review를 읽음
// ★ Phase 64: auditEpubModel에서 분리 — auditEpubZip은 사이사이 화면에 양보하며 부름 (이전: 전체 문서를 한 번에 → 1,000챕터에서 화면이 멈춤)
function _audSpellScanner(opts={}){
  const skip=opts.skipSet||(typeof _resolveSpellSkip==='function'?_resolveSpellSkip(opts.skip||[]):new Set());
  // 맞춤법 — 고치기와 같은 경로로 셈 (편집 탭 '고쳐서 받기' 결과와 숫자가 같도록)
  const spell={count:0, words:{}, samples:{}};
  // ★ Phase 45: 문맥을 봐야 아는 표현 — 고치지 않고 따로 셈 (확인할 항목 수에는 넣지 않음)
  const review={count:0, words:{}, samples:{}};
  const canReview=typeof reviewSpellingLine==='function', rvSkip=new Set(opts.skip||[]);
  const scan=(d,i)=>{
    if(d.html==null) return;
    _audFixXhtml(d.html, skip, (label, seg)=>{
      spell.count++;
      spell.words[label]=(spell.words[label]||0)+1;
      const list=spell.samples[label]||(spell.samples[label]=[]);
      if(list.length<5) list.push({doc:i, text:seg.replace(/\s+/g,' ').trim().slice(0,120)});
    }, canReview?txt=>{
      for(const v of reviewSpellingLine(txt, rvSkip)){
        review.count++;
        review.words[v.key]=(review.words[v.key]||0)+1;
        const list=review.samples[v.key]||(review.samples[v.key]=[]);
        if(list.length<5){
          const at=Math.max(0, txt.indexOf(v.text)-40);
          list.push({doc:i, text:txt.slice(at, at+120).replace(/\s+/g,' ').trim()});
        }
      }
    }:null);
  };
  return {scan, spell, review};
}

// ── 검수 (순수) ──
// 반환: {spell:{count, words, samples}, toc:{none, notInToc, order, mismatch, missing, dups, navNcxDiff, broken},
//        chapters:{empty, short, same}, broken:[{doc,count,sample}], issues}
//   인덱스: notInToc·empty·short·same·broken.doc = docs 인덱스 / order·mismatch.tocIdx·toc.broken = 목차 항목 인덱스
function auditEpubModel(model, opts={}){
  const threshold=opts.threshold>0?opts.threshold:50;
  const docs=model?.docs||[], items=model?.toc?.items||[];
  const docIdx=new Map(docs.map((d,i)=>[d.path,i]));
  const isPicture=d=>d.len<20&&d.hasImg;

  // 맞춤법 — 미리 센 결과(opts.spellScan)가 있으면 그대로 씀
  const sc=opts.spellScan||_audSpellScanner(opts);
  if(!opts.spellScan) docs.forEach(sc.scan);
  const {spell, review}=sc;

  // 목차
  const toc={none:!items.length, notInToc:[], order:[], mismatch:[], missing:[], dups:[], navNcxDiff:null, broken:[]};
  const tocDoc=items.map(it=>docIdx.has(it.path)?docIdx.get(it.path):-1);
  items.forEach((it,k)=>{ if(!it.exists) toc.broken.push(k); });
  // 묶음 머리 항목: 권·부 제목이거나, 바로 다음 항목이 #조각 없이 같은 문서를 가리킴 → 화 번호 판단에서 제외
  const isGroup=items.map((it,k)=>_audIsGroupTitle(it.title)||(k+1<items.length&&tocDoc[k]>=0&&tocDoc[k+1]===tocDoc[k]&&!it.frag&&!items[k+1].frag));
  if(items.length){
    const listed=new Set(tocDoc.filter(d=>d>=0));
    docs.forEach((d,i)=>{ if(!listed.has(i)&&!isPicture(d)&&d.len>=threshold) toc.notInToc.push(i); });
    let max=-1;
    tocDoc.forEach((d,k)=>{ if(d<0) return; if(d<max) toc.order.push(k); else max=d; });
    const seenDoc=new Set();
    items.forEach((it,k)=>{
      const d=tocDoc[k];
      if(d<0||isGroup[k]||seenDoc.has(d)) return;
      seenDoc.add(d);
      if(it.frag) return;   // 한 문서에 여러 챕터(#조각)면 첫 제목과 비교할 수 없음
      const a=_audChapterNum(it.title), b=_audChapterNum(docs[d].heading, docs[d].headingFromBody);
      if(a>=0&&b>=0&&a!==b) toc.mismatch.push({tocIdx:k, docIdx:d, tocTitle:it.title, heading:docs[d].heading});
    });
    if(typeof buildTocReview==='function'){
      const rv=buildTocReview(items.map((it,k)=>{
        if(isGroup[k]) return {title:it.title, num:null, kind:'group', enabled:true, bodyLen:0};
        const n=_audChapterNum(it.title), kind=_audKind(it.title);
        return {title:it.title, num:(n>=0&&kind==='main')?n:null, kind:kind==='main'?'ch':kind, enabled:true, bodyLen:tocDoc[k]>=0?docs[tocDoc[k]].len:0};
      }), threshold);
      toc.missing=rv.missing.map(m=>({from:m.from, to:m.to}));
      toc.dups=rv.dups.map(x=>({num:x.num, count:x.idxs.length}));
    }
  }
  const nc=model?.toc?.navCount, xc=model?.toc?.ncxCount;
  if(nc!=null&&xc!=null&&nc!==xc) toc.navNcxDiff={nav:nc, ncx:xc};

  // 챕터 — 목차에 있는 문서(목차가 없으면 전체) · 이미지만 있는 문서는 제외
  const chapters={empty:[], short:[], same:[]};
  const order=[];
  if(items.length){ const seen=new Set(); tocDoc.forEach(d=>{ if(d>=0&&!seen.has(d)){ seen.add(d); order.push(d); } }); }
  else docs.forEach((_,i)=>order.push(i));
  const textDocs=order.filter(i=>!isPicture(docs[i]));
  textDocs.forEach((i,k)=>{
    const len=docs[i].len;
    if(len===0){ if(!docs[i].hasImg) chapters.empty.push(i); }
    else if(len<threshold&&k<textDocs.length-1) chapters.short.push(i);
  });
  const byText=new Map();
  docs.forEach((d,i)=>{
    if(d.len<200||d.text==null) return;
    const key=d.text.replace(/\s/g,'');
    if(!byText.has(key)) byText.set(key,[]);
    byText.get(key).push(i);
  });
  for(const g of byText.values()) if(g.length>1) chapters.same.push(g);

  // 깨진 글자
  const broken=[];
  docs.forEach((d,i)=>{ const b=findBrokenChars(d.text); if(b.count) broken.push({doc:i, count:b.count, sample:b.sample}); });

  const issues=(toc.none?1:0)+toc.notInToc.length+toc.order.length+toc.mismatch.length+toc.missing.length+toc.dups.length+(toc.navNcxDiff?1:0)+toc.broken.length
    +chapters.empty.length+chapters.short.length+chapters.same.length+broken.length;
  return {spell, review, toc, chapters, broken, issues};
}

// EPUB2 파일에서는 해당 없는 구조 검사 문구 (EPUB3 전용 규칙)
const _AUD_EPUB3_ONLY_RX=/package version이 3\.0|dcterms:modified|properties="nav"|nav 문서|epub:type="toc"|목차\(nav toc\)/;

// zip + 파일 앞 바이트 → {model(본문 원문 제외), result, structure}
//   opts: {threshold, skip:[표기], validate:{...validateEpubZip opts}}
async function auditEpubZip(zip, head, opts={}){
  const model=await readEpubModel(zip);
  const spellScan=_audSpellScanner(opts);
  let t=Date.now();
  for(let i=0;i<model.docs.length;i++){
    spellScan.scan(model.docs[i], i);
    if(typeof yieldToMain==='function'&&Date.now()-t>12){ await yieldToMain(); t=Date.now(); }   // 문서 수가 아니라 걸린 시간으로 — 느린 기기에서도 짧게
  }
  const result=auditEpubModel(model, {...opts, spellScan});
  let structure=null;
  if(head&&typeof validateEpubZip==='function'){
    try{ structure=await validateEpubZip(zip, head, opts.validate||{}); }catch(e){ structure=null; }
  }
  if(structure&&model.version===2){
    structure.checks=structure.checks.map(c=>{
      const rest=c.issues.filter(t=>!_AUD_EPUB3_ONLY_RX.test(t));
      const dropped=c.issues.length-rest.length;
      if(!dropped) return c;
      const count=Math.max(rest.length, c.count-dropped);
      return Object.assign({}, c, {issues:rest, count, ok:count===0, na:count===0});
    });
    structure.passed=structure.checks.filter(c=>c.ok).length;
  }
  if(structure) result.issues+=structure.checks.filter(c=>!c.ok).length;
  // 화면·일괄 목록에 오래 들고 있을 것만 남김 (본문 원문은 버림)
  model.docs=model.docs.map(d=>({path:d.path, id:d.id, heading:d.heading, len:d.len, hasImg:d.hasImg, preview:d.text.slice(0,200)}));
  return {model, result, structure};
}

// 편집 결과 EPUB3의 dcterms:modified 갱신 (edit.js _touchOpfModified와 같은 규칙 — 엔진은 edit.js에 의존하지 않음)
async function _audTouchModified(zip, opfPath){
  const f=zip?.file(opfPath); if(!f) return;
  let opf=await f.async('string');
  if(!/<(?:\w+:)?package\b[^>]*\bversion="3/.test(opf)) return;
  const now=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
  const rx=/(<(?:\w+:)?meta\b[^>]*\bproperty="dcterms:modified"[^>]*>)[^<]*(<\/(?:\w+:)?meta>)/;
  if(rx.test(opf)) opf=opf.replace(rx,(m,a,b)=>a+now+b);
  else opf=opf.replace(/<\/((?:\w+:)?)metadata>/,(m,p)=>'<'+p+'meta property="dcterms:modified">'+now+'</'+p+'meta>\n'+m);
  zip.file(opfPath,opf);
}

// 원본을 그대로 옮긴 새 zip — changed(경로→내용)만 바꿈 · mimetype 첫 항목(무압축)
// ★ Phase 63: 바뀌지 않은 파일은 풀지 않고 압축된 그대로 옮김 (이전: 전부 풀었다가 저장할 때 다시 압축)
//   JSZip은 압축 방식이 같으면 원래 압축 데이터를 그대로 씀 → 무압축(STORE)으로 든 이미지는 STORE를 지정해 그대로 유지
//   원본 zip의 항목 객체는 바꾸지 않음 (STORE 지정은 사본에만) — 새 zip에서 file()로 덮어써도 원본은 그대로
async function _audCopyZip(zip, changed){
  const out=new JSZip();
  out.file('mimetype','application/epub+zip',{compression:'STORE'});
  for(const [name,f] of Object.entries(zip.files)){
    if(f.dir||name==='mimetype') continue;
    if(changed?.has(name)){ out.file(name, changed.get(name)); continue; }
    const stored=f._data?.compression?.magic==='\x00\x00';
    out.files[name]=stored
      ?Object.assign(Object.create(Object.getPrototypeOf(f)), f, {options:{...f.options, compression:'STORE'}})
      :f;
  }
  return out;
}

// ── ★ Phase 58: EPUB 책 정보 (OPF의 작가·장르·소개) — 비어 있는 칸만 채움 ──
// 작가가 아닌 값 — 변환기가 넣는 '작자 미상'·'Unknown', 파일명 꼬리표에서 온 '19금'
const _AUD_NO_AUTHOR_RX=/^(?:(?:작자|작가|저자)\s*미상|미상|unknown(?:\s*author)?|알\s*수\s*없음|anonymous|none|null|n\/a|author|작가|공금|합본|텍본|번역|\d+금|(?:무협|선협|고수위)?소설)$/i;
// ★ Phase 69: 장르 칸에 적힌 배포자·소장 표시('@thing' · 'ꕥ' · '공금ⓗ' · '👻미완') — 장르가 아니므로 빈 칸으로 봄
//   기호·숫자·자음만 쓴 것을 걷어 내면 남는 글자가 없거나 영문 한 자뿐이거나, 정해 둔 표시일 때만 (모르는 낱말은 장르로 남김)
const _GENRE_MARK_RX=/^(?:thing|made|myebook|완결?|완본|미완|연재중?|수정중|합본|텍본|번역|금)$/i;
function isGenreMark(g){
  const t=String(g??'').normalize('NFC').replace(/[\u200B-\u200F\u2060\uFEFF]/g,'').trim();
  if(/^@/.test(t)||/공금|갠소|개인\s*소장|공유\s*금지/.test(t)) return true;
  const w=t.replace(/[^가-힣a-z\u3400-\u9FFF\u3040-\u30FF]/gi,'');   // 'ꕥ'도 유니코드로는 글자라 \p{L}은 쓰지 않음
  return (w.length<2&&!/[가-힣]/.test(w))||_GENRE_MARK_RX.test(w);
}
// ★ Phase 70: 서점의 판매용 태그 — '리다무' · '대여' · '2만원초과' · '2020년대_출간' ('작가'는 작가가 주인공인 소재라 장르로 둠)
const _SALE_TAG_RX=/^(?:리다무|(?:전권|단권)?대여|이벤트중?|신작오픈|ridionly|전체화수|\d{4}년대?출간|기다리면무료.*|(?:별점|평점|리뷰)\d.*|\d+%할인|(?:\d[\d,]*[만천]?원?[~-])?\d[\d,]*[만천]?원(?:이하|이상|초과|미만)?)$/i;
function isSaleTag(g){ return _SALE_TAG_RX.test(String(g??'').normalize('NFC').replace(/[\s_]/g,'')); }
function _opfTagRx(tag, flags){ return new RegExp('<dc:'+tag+'\\b((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)(?:\\/>|>([\\s\\S]*?)<\\/dc:'+tag+'>)[ \\t]*\\n?', flags||'g'); }
function _opfMeta(opf){ return String(opf||'').match(/(<((?:\w+:)?)metadata\b[^>]*>)([\s\S]*?)(<\/\2metadata>)/); }
function readOpfBook(opf){
  const body=_opfMeta(opf)?.[3]||'';
  const vals=tag=>[...body.matchAll(_opfTagRx(tag))].map(m=>_audDecode(String(m[2]||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')).trim()).filter(Boolean);
  const subs=vals('subject');
  return {...(subs.some(isSaleTag)?{sale:true}:{}), author:vals('creator').filter(a=>!_AUD_NO_AUTHOR_RX.test(a)).join(', '), genres:subs.filter(g=>!isGenreMark(g)&&!isSaleTag(g)), desc:vals('description').join('\n')};
}
// → {opf, added:['author'|'genres'|'desc'|'sale']} · 이미 있는 값은 바꾸지 않음 (판매용 태그만 지움 — 'sale')
function writeOpfBook(opf, info){
  const m=_opfMeta(opf), cur=readOpfBook(opf), added=[];
  if(!m) return {opf, added};
  let body=m[3];
  const esc=t=>_audEscape(String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,''));
  // 지운 태그를 가리키던 메타(file-as·role)도 함께
  const drop=(tag, pick)=>{
    const ids=[];
    body=body.replace(_opfTagRx(tag), (x,a,v)=>{ if(!pick(_audDecode(String(v||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')).trim())) return x; const id=_audAttr(a,'id'); if(id) ids.push(id); return ''; });
    for(const id of ids) body=body.replace(/<((?:\w+:)?)meta\b[^>]*?(?:\/>|>[\s\S]*?<\/\1meta>)[ \t]*\n?/g, x=>_audAttr(x,'refines')==='#'+id?'':x);
  };
  const put=(tag, list)=>{
    drop(tag, ()=>true);   // 빈 태그(작자 미상 포함)는 지우고 새로
    body=body.replace(/\s*$/,'\n')+list.map(v=>`<dc:${tag}>${esc(v)}</dc:${tag}>\n`).join('');
  };
  if(cur.sale){ drop('subject', isSaleTag); added.push('sale'); }
  if(!cur.author&&info?.author){ put('creator',[info.author]); added.push('author'); }
  if(!cur.genres.length&&info?.genres?.length){ put('subject',info.genres); added.push('genres'); }
  if(!cur.desc&&info?.desc){ put('description',[info.desc]); added.push('desc'); }
  if(!added.length) return {opf, added};
  return {opf:opf.slice(0,m.index)+m[1]+body+m[4]+opf.slice(m.index+m[0].length), added};
}
async function readEpubBook(file){
  const zip=await JSZip.loadAsync(await fileToAB(file));
  return readOpfBook(await zip.file(await _audOpfPath(zip)).async('string'));
}
// 책 정보를 넣은 새 zip → {zip, added} · fresh: 이미 새로 만든 zip이면 복사하지 않고 그 자리에서
async function addEpubBook(zip, info, fresh=false){
  const path=await _audOpfPath(zip);
  const r=writeOpfBook(await zip.file(path).async('string'), info);
  if(!r.added.length) return {zip, added:[]};
  const out=fresh?zip:await _audCopyZip(zip);
  out.file(path, r.opf);
  await _audTouchModified(out, path);
  return {zip:out, added:r.added};
}

// 맞춤법 고친 새 EPUB — 원본 zip은 바꾸지 않음 · 바뀐 문서만 교체 · mimetype 첫 항목(무압축)
//   opts.skip: 고치지 않을 표기 문자열 배열 (설정 '고치지 않을 표기')
async function fixEpubSpelling(zip, opts={}){
  const model=await readEpubModel(zip);
  const skip=typeof _resolveSpellSkip==='function'?_resolveSpellSkip(opts.skip||[]):new Set();
  const changed=new Map(), words={};
  let count=0, k=0;
  for(const d of model.docs){
    const r=_audFixXhtml(d.html, skip, null);
    if(r.hits.length&&r.html!==d.html){
      changed.set(d.path, r.html);
      count+=r.hits.length;
      r.hits.forEach(h=>{ words[h]=(words[h]||0)+1; });
    }
    await _audYield(++k);
  }
  const out=await _audCopyZip(zip, changed);
  if(count) await _audTouchModified(out, model.opfPath);
  return {zip:out, count, words};
}

// 요약 한 줄 — '맞춤법 14곳 · 확인할 항목 5건' / '이상 없음'
function epubAuditSummary(result){
  const s=result?.spell?.count||0, n=result?.issues||0;
  const fmt=x=>Number(x).toLocaleString('ko-KR');
  if(!s&&!n) return '이상 없음';
  if(s&&n) return '맞춤법 '+fmt(s)+'곳 · 확인할 항목 '+fmt(n)+'건';
  if(s) return '맞춤법 '+fmt(s)+'곳 · 확인할 항목 없음';
  return '확인할 항목 '+fmt(n)+'건';
}

// 저장 파일 이름 — 원래 파일명 그대로 (★ Phase 44: 덮어쓰기용 — 이전에는 작업 종류를 꼬리표로 붙임)
function epubSaveName(name){
  const s=String(name||'').trim()||'book';
  return /\.epub$/i.test(s)?s:s+'.epub';
}

// 화면에서 쓰는 검수 옵션 — 짧은 챕터 기준(설정 슬라이더) · 고치지 않을 표기(설정 '본문 정리')
function epubAuditOptions(){
  return {
    threshold: typeof getSuspThreshold==='function'?getSuspThreshold():50,
    skip: (typeof getTextCleanupOpts==='function'?getTextCleanupOpts().spellSkip:[])||[],
  };
}

// ════════════════════════════════════════════════
// 검수 카드 — 그룹·문구(순수) → renderEpubAuditCard(화면, 편집 탭·일괄 변환 공용)
//   audit: auditEpubZip 결과 {model, result, structure}
//   항목 kind → epubAuditDetail(audit, kind, i)로 미리보기
// ════════════════════════════════════════════════
function epubAuditGroups(audit){
  const r=audit?.result, docs=audit?.model?.docs||[], items=audit?.model?.toc?.items||[];
  if(!r) return [];
  const h=i=>String(docs[i]?.heading||docs[i]?.path?.split('/').pop()||(i+1)+'번째 문서').slice(0,40);
  const t=k=>String(items[k]?.title||'(제목 없음)').slice(0,40);
  const spell=Object.entries(r.spell.words).sort((a,b)=>b[1]-a[1]).map(([w,n])=>({text:w+' '+n, kind:'word', i:w}));
  const toc=[];
  if(r.toc.none) toc.push({text:'목차 없음', kind:'none', i:0});
  r.toc.notInToc.forEach(i=>toc.push({text:'목차에 없음 — '+h(i), kind:'notInToc', i}));
  r.toc.order.forEach(k=>toc.push({text:'순서 다름 — '+t(k), kind:'order', i:k}));
  r.toc.mismatch.forEach(m=>toc.push({text:'목차 '+t(m.tocIdx)+' · 본문 '+String(m.heading).slice(0,40), kind:'mismatch', i:m.tocIdx}));
  r.toc.broken.forEach(k=>toc.push({text:'링크 깨짐 — '+t(k), kind:'tocBroken', i:k}));
  r.toc.missing.forEach(m=>toc.push({text:(m.from===m.to?m.from+'화':m.from+'~'+m.to+'화')+' 없음', kind:'missing', i:0}));
  r.toc.dups.forEach(d=>toc.push({text:d.num+'화 ×'+d.count, kind:'dups', i:0}));
  if(r.toc.navNcxDiff) toc.push({text:'nav '+r.toc.navNcxDiff.nav+'개 · NCX '+r.toc.navNcxDiff.ncx+'개', kind:'navNcx', i:0});
  const chapters=[];
  r.chapters.empty.forEach(i=>chapters.push({text:'빈 챕터 — '+h(i), kind:'empty', i}));
  r.chapters.short.forEach(i=>chapters.push({text:'짧은 챕터 — '+h(i)+' ('+(docs[i]?.len||0)+'자)', kind:'short', i}));
  r.chapters.same.forEach((g,k)=>chapters.push({text:'같은 본문 — '+g.map(h).join(' = '), kind:'same', i:k}));
  const broken=r.broken.map(b=>({text:h(b.doc)+' ('+b.count+'자)', kind:'broken', i:b.doc}));
  const st=audit.structure, structure=[];
  if(st) st.checks.forEach((c,k)=>{
    if(c.na) structure.push({text:'해당 없음(EPUB2) — '+c.label, kind:null, i:k});
    else if(!c.ok) structure.push({text:c.label+' — '+(c.issues[0]||''), kind:'structure', i:k});
  });
  const review=Object.entries(r.review?.words||{}).sort((a,b)=>b[1]-a[1]).map(([w,n])=>({text:w+' '+n, kind:'review', i:w}));
  return [
    {id:'spell', label:'맞춤법', count:r.spell.count, entries:spell},
    ...(review.length?[{id:'review', label:'확인할 표현 (고치지 않음)', count:r.review.count, entries:review}]:[]),
    {id:'toc', label:'목차', count:toc.length, entries:toc},
    {id:'chapters', label:'챕터', count:chapters.length, entries:chapters},
    {id:'broken', label:'깨진 글자', count:broken.length, entries:broken},
    {id:'structure', label:st?'구조 '+st.passed+'/'+st.total+' 통과':'구조', count:structure.filter(e=>e.kind).length, entries:structure},
  ];
}

// 항목 미리보기 → {title, lines:[문장]}
function epubAuditDetail(audit, kind, i){
  const r=audit?.result, docs=audit?.model?.docs||[], items=audit?.model?.toc?.items||[];
  if(!r) return {title:'', lines:[]};
  const docTitle=d=>String(docs[d]?.heading||docs[d]?.path||'');
  const tocDoc=k=>{ const p=items[k]?.path; return docs.findIndex(d=>d.path===p); };
  switch(kind){
    // 단어 뒤에 고친 근거 (어문 규범 조항)
    case 'review': {
      const rule=typeof SPELL_REVIEW!=='undefined'?SPELL_REVIEW.find(x=>x.key===i):null;
      return {title:String(i)+(rule?' — '+rule.hint+' · '+rule.basis:''), lines:(r.review?.samples?.[i]||[]).map(s=>docTitle(s.doc)+' · '+s.text)};
    }
    case 'word': return {title:String(i)+(typeof spellBasis==='function'&&spellBasis(i)?' · '+spellBasis(i):''), lines:(r.spell.samples[i]||[]).map(s=>docTitle(s.doc)+' · '+s.text)};
    case 'notInToc': case 'empty': case 'short':
      return {title:docTitle(i), lines:[docs[i]?.preview||'(본문 없음)', '파일: '+(docs[i]?.path||'')]};
    case 'broken': { const b=r.broken.find(x=>x.doc===i); return {title:docTitle(i), lines:['깨진 글자 '+(b?.count||0)+'자 · 예: '+(b?.sample||'')]}; }
    case 'same': return {title:'같은 본문', lines:(r.chapters.same[i]||[]).map(d=>docTitle(d)+' · '+(docs[d]?.path||''))};
    case 'order': case 'mismatch': case 'tocBroken': {
      const d=tocDoc(i);
      return {title:String(items[i]?.title||''), lines:['목차 링크: '+(items[i]?.href||''), d>=0?'본문 제목: '+docTitle(d):'연결된 본문 문서 없음']};
    }
    case 'missing': return {title:'빠진 화수', lines:['목차 제목의 화 번호가 건너뛰어요 — 실제로 빠졌는지 원본을 확인해 주세요']};
    case 'dups': return {title:'중복 번호', lines:['같은 화 번호가 목차에 두 번 이상 있어요']};
    case 'navNcx': return {title:'목차 두 개가 달라요', lines:['리더 앱마다 nav(EPUB3)나 NCX(EPUB2) 중 하나를 보여줘요 — 앱에 따라 목차가 다르게 보일 수 있어요']};
    case 'none': return {title:'목차 없음', lines:['리더 앱에서 목차로 이동할 수 없어요']};
    case 'structure': { const c=audit.structure?.checks?.[i]; return {title:String(c?.label||''), lines:(c?.issues||[]).slice()}; }
    default: return {title:'', lines:[]};
  }
}

// ── 화면 ──
function _epubAuditStore(){ return (window._epubAudits=window._epubAudits||{}); }
function _audEl(tag, cls, text){
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(text!=null) el.textContent=text;
  return el;
}
// host: 카드를 그릴 요소 · audit: {model, result, structure} | null
//   opts: {pending, key, fixAction, fixed:{count}, open}
function renderEpubAuditCard(host, audit, opts={}){
  if(!host) return;
  if(opts.pending){ host.replaceChildren(_audEl('div','epub-audit-wait','EPUB 검수 중…')); return; }
  if(!audit?.result){ host.replaceChildren(); return; }
  const key=String(opts.key||'edit');
  _epubAuditStore()[key]=audit;
  const r=audit.result;
  const det=_audEl('details','toc-review epub-audit'+((r.issues||(r.spell.count&&!opts.fixed))?' has-issues':''));
  det.open=opts.open===true;
  const fixedTxt=opts.fixed?('맞춤법 수정 완료 — '+opts.fixed.count+'곳'+(r.issues?' · 확인할 항목 '+r.issues+'건':'')):epubAuditSummary(r);
  det.appendChild(_audEl('summary', null, 'EPUB 검수 — '+fixedTxt));
  for(const g of epubAuditGroups(audit)){
    const box=_audEl('div','toc-review-group');
    box.appendChild(_audEl('div','toc-review-label', g.label+(g.id==='structure'?'':' '+g.count)));
    const wrap=_audEl('div','toc-review-items');
    if(!g.entries.length) wrap.appendChild(_audEl('span','epub-audit-none','이상 없음'));
    g.entries.slice(0,30).forEach(e=>{
      if(e.kind==null){ wrap.appendChild(_audEl('span','epub-audit-fact', e.text)); return; }
      const b=_audEl('button','toc-review-item', e.text);
      b.type='button';
      b.dataset.action=e.kind==='word'||e.kind==='review'?'epubAuditWord':'epubAuditShow';
      b.dataset.key=key; b.dataset.kind=e.kind; b.dataset.i=String(e.i);
      b.title='눌러서 내용 보기';
      wrap.appendChild(b);
    });
    if(g.entries.length>30) wrap.appendChild(_audEl('span','toc-review-more','외 '+(g.entries.length-30)+'건'));
    box.appendChild(wrap);
    if(g.id==='spell'&&r.spell.count&&opts.fixAction&&!opts.fixed){
      const row=_audEl('div','epub-audit-fix');
      const fb=_audEl('button','btn btn-accent btn-sm','고쳐서 EPUB 저장');
      fb.type='button'; fb.dataset.action=opts.fixAction; fb.dataset.key=key;
      row.appendChild(fb);
      row.appendChild(_audEl('span','epub-audit-none','대사 속 말투는 그대로 · 챕터 제목은 그대로 · 원래 파일명으로 저장해요'));
      box.appendChild(row);
    }
    det.appendChild(box);
  }
  const pv=_audEl('div','epub-audit-preview');
  pv.hidden=true; pv.setAttribute('aria-live','polite');
  det.appendChild(pv);
  host.replaceChildren(det);
}
function _showAuditPreview(el, d){
  const pv=el?.closest?.('details')?.querySelector?.('.epub-audit-preview');
  if(!pv) return;
  const nodes=[_audEl('div','epub-audit-preview-title', d.title)];
  (d.lines.length?d.lines:['(보여줄 내용 없음)']).forEach(l=>nodes.push(_audEl('div','epub-audit-preview-line', l)));
  pv.replaceChildren(...nodes);
  pv.hidden=false;
}
function showEpubAuditWord(el){
  const a=_epubAuditStore()[el?.dataset?.key||''];
  if(a) _showAuditPreview(el, epubAuditDetail(a, el.dataset.kind==='review'?'review':'word', el.dataset.i));
}
function showEpubAuditDetail(el){
  const a=_epubAuditStore()[el?.dataset?.key||''];
  if(!a) return;
  const i=parseInt(el.dataset.i,10);
  _showAuditPreview(el, epubAuditDetail(a, el.dataset.kind, Number.isFinite(i)?i:0));
}
