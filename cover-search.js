// ════════════════════════════════════════════════════════════
// cover-search.js — 표지·책 정보 검색 모달, 플랫폼 어댑터, 프록시
// NovelEPUB | TXT → EPUB3
//
// 의존성: core.js (Toast, S, B, CORS_PROXY_URL, proxyGet, proxyGetBlob, RecoverableError)
// Phase 4 개선:
//   CS-01: PROXIES/proxyFetch를 core.js proxyGet으로 교체
//   CS-02: centerCropToBlob — proxyGetBlob 경유 + crossOrigin 강제 설정
//   CS-03: proxyImgUrl — CORS_PROXY_URL 상수 사용
// ════════════════════════════════════════════════════════════

/* global Toast, S, B, escHtml, getCssVar,
   CORS_PROXY_URL, proxyGet, proxyGetBlob, RecoverableError */

'use strict';

// ══════════════════════════════════════════
// 🌐 Module: CoverSearch (표지 검색 모달)
// ══════════════════════════════════════════
let _coverModalMode='convert';   // 'convert' 표지+책 정보 · 'batch' 일괄 변환 표지 · 'info' 책 정보만 (표지는 그대로) · 'batchinfo' 일괄 변환 한 파일의 책 정보
const _isInfoMode=()=>_coverModalMode==='info'||_coverModalMode==='batchinfo';
let _searchAbortCtrl=null;

// ── 검색용 순수 제목 추출 ──
// ── 검색용 순수 제목 추출 (권차·화수·노이즈 정제 강화) ──
function extractSearchTitle(raw) {
  if(!raw) return '';
  let t = raw
    // 1. 확장자 제거
    .replace(/\.txt$/i, '')
    // 2. 대괄호/소괄호/중괄호 안 내용 제거 (최대 20자 — ReDoS 방어)
    .replace(/[(\[{][^)\]}]{0,20}[)\]}]/g, '')
    // 3. "작가명@제목" 패턴 — @ 앞 작가명 제거
    .replace(/^.+?@\s*/, '')
    .replace(/@.+$/, '')
    // 4. 뒤에 붙는 화수/권차/부 노이즈 제거
    //    예: "웹소설제목 123화", "작품명 2권", "소설 3부", "v2.5"
    .replace(/\s*\d+\s*(?:화|권|부|부록|화차|장|편|막|v[\d.]+).*$/i, '')
    // 5. 완결·연재 표기 제거
    .replace(/\s*(?:완결?|완전판|전권|전편|번외|후일담|외전|특별판|최종화|연재중|연재|단행본|개정판|리마스터)\s*$/i, '')
    // 6. 앞뒤 비한글/비영문/비숫자 제거
    .replace(/^[^가-힣a-zA-Z\d]+/, '')
    .replace(/[^가-힣a-zA-Z\d]+$/, '')
    .trim();
  return t || raw.replace(/\.txt$/i, '').trim();
}


// ══════════════════════════════════════════
// 📖 책 정보 (★ Phase 55) — 문피아·노벨피아·리디·카카오페이지·네이버시리즈 응답에서 작가·장르·소개를 읽음
//   여기부터 planBookFields까지는 DOM 비의존 순수 함수 → tests/run-tests.js에서 직접 검사
//   항목 모양: { title, image, source, author, genres:[], desc, publisher, detail }
//     detail: 소개·장르가 검색 응답에 없어 작품 페이지를 더 읽어야 하는 곳 (노벨피아·카카오페이지·네이버시리즈)
// ══════════════════════════════════════════
const _BOOK_DESC_MAX=4000;
const _BOOK_SOURCE_ORDER={'문피아':0,'노벨피아':1,'리디':2,'카카오페이지':3,'네이버시리즈':4,'조아라':5};
// 판매용 표시라 장르가 아닌 리디 태그
const _BOOK_TAG_SKIP=/^(?:e북|완결|연재중?|연재완결|웹소설|단행본|세트|무료|할인|기다리면무료|\d+권(?:이상|이하|미만)?|별점.*|평점.*|리뷰.*|세트|\d+%.*|~?\d+화.*)$/i;

function _stripHtml(html){
  const ent={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  return String(html??'')
    .replace(/<br\s*\/?>[ \t]*\r?\n?|<\/(?:p|div|li)>/gi,'\n')
    .replace(/<[^>]*>/g,'')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi,(m,d,h,n)=>{
      if(n) return ent[n.toLowerCase()]??m;
      const cp=d?parseInt(d,10):parseInt(h,16);
      return cp>0&&cp<=0x10FFFF?String.fromCodePoint(cp):'';
    });
}
function cleanBookDesc(html){
  return _stripHtml(html)
    .replace(/\r\n?/g,'\n')
    .split('\n').map(l=>l.replace(/[ \t\u00a0]+/g,' ').trim()).join('\n')
    .replace(/^\s*[<〈[]\s*(?:책|작품)\s*소개\s*[>〉\]]\s*/,'')
    .replace(/\n{3,}/g,'\n\n').trim().slice(0,_BOOK_DESC_MAX);
}
// 쉼표·#·줄바꿈으로 나눈 장르 (띄어쓴 '대체 역사'는 한 장르)
function parseGenres(v){
  const list=Array.isArray(v)?v:String(v??'').split(/[,#\n]+/);
  const seen=new Set(), out=[];
  for(const g of list){
    const t=String(g??'').replace(/^#/,'').replace(/\s+/g,' ').trim();
    const k=t.replace(/\s/g,'').toLowerCase();
    if(!k||seen.has(k)||(typeof isSaleTag==='function'&&isSaleTag(t))) continue;   // ★ Phase 70: 판매용 태그는 장르가 아님
    seen.add(k); out.push(t);
  }
  return out.slice(0,20);
}
// 제목 비교용 — 띄어쓰기·문장부호와 판매 표시('[독점]'·'[단행본]'·'(이용권)')만 무시 ('[개정판]' 같은 꼬리표는 다른 작품으로 봄)
function bookTitleKey(t){
  return String(t??'').normalize('NFC').toLowerCase().replace(/[[(](?:독점|단행본|연재|이용권|완결|세트|완결 세트|d|e)[\])]/g,'').replace(/[\s.,!?~·:;'"“”‘’…\-–—_]/g,'');
}
function parseMunpiaSearch(json){
  const list=json?.result?.searchNovelTabDtos;
  return (Array.isArray(list)?list:[]).filter(n=>n&&n.title&&n.novelId).map(n=>({
    title:_stripHtml(n.title).trim(), image:/^https:\/\//.test(n.coverUrl||'')?n.coverUrl:'', source:'문피아',
    author:String(n.author||'').trim(), genres:parseGenres([n.mainGenre,n.subGenre,...(Array.isArray(n.tag)?n.tag:[])]),
    desc:cleanBookDesc(n.story), publisher:'', detail:'',
  }));
}
function parseRidiSearch(json){
  const list=json?.books;
  return (Array.isArray(list)?list:[]).filter(n=>n&&n.title).map(n=>{
    const c=n.cover||{};
    const comic=/웹툰|만화/.test(n.parent_category_name||'');   // 작가 칸이 그림 작가라 표지로만 씀
    const pub=String(n.publisher||'').replace(/㈜|\(주\)|\s/g,'');
    const tags=(Array.isArray(n.tags_info)?n.tags_info:[]).map(t=>t?.tag_name).filter(t=>t&&!_BOOK_TAG_SKIP.test(String(t).replace(/\s/g,''))&&String(t).replace(/\s/g,'')!==pub);
    return {
      title:_stripHtml(n.title).trim(), image:String(c.xxlarge||c.large||c.small||'').split('#')[0], source:'리디', comic,
      author:comic?'':String(n.author||'').trim(), genres:comic?[]:parseGenres([n.category_name,...tags]),
      desc:cleanBookDesc(n.desc), publisher:String(n.publisher||'').trim(), detail:'',
    };
  });
}
// 검색 응답에는 작가까지만 있음 — 소개·태그는 작품 페이지(detail)에서
function parseNovelpiaSearch(json){
  const list=json?.data?.search_result;
  return (Array.isArray(list)?list:[]).filter(n=>n&&n.novel_name).map(n=>{
    const src=n.novel_thumb_all||n.novel_thumb||'';
    const no=String(n.novel_no||'').replace(/\D/g,'');
    return {
      title:_stripHtml(n.novel_name).trim(), source:'노벨피아',
      image:/\/(?:imagebox|novel_cover|cover)\//i.test(src)?src:'',   // 표지 미등록 작품의 메뉴 그림 제외
      author:String(n.mem_nick||'').trim(), genres:[], desc:'', publisher:'',
      detail:no?'https://novelpia.com/novel/'+no:'',
    };
  });
}
// ★ Phase 66: 노벨피아 검색 화면이 쓰는 목록 — 작가·태그·소개가 한 번에 옴 (작품 페이지를 따로 읽지 않음)
function parseNovelpiaList(json){
  const arr=v=>{ if(Array.isArray(v)) return v; try{ const x=JSON.parse(v||'[]'); return Array.isArray(x)?x:[]; }catch(e){ return []; } };
  return (Array.isArray(json?.list)?json.list:[]).filter(n=>n&&n.novel_name).map(n=>({
    title:_stripHtml(n.novel_name).trim(), source:'노벨피아',
    image:/\/(?:imagebox|novel_cover|cover)\//i.test(n.novel_thumb_all||'')?n.novel_thumb_all:'',
    author:String(n.writer_nick||'').trim(), genres:parseGenres(arr(n.novel_genre)), desc:cleanBookDesc(n.novel_story), publisher:'',
    detail:'', adult:Number(n.novel_age)>=19, _loaded:true,
  }));
}
// ★ Phase 66: 조아라 검색 화면에서 읽은 카드 (확장 프로그램 background.js readJoaraPage)
//   패러디는 원작과 제목이 같은 일이 많아 작가를 모르면 자동으로 채우지 않음 (pickExactBook)
const _JOARA_CATEGORY={'현판':'현대판타지','로판':'로맨스판타지'};
function parseJoaraCards(json){
  return (Array.isArray(json?.list)?json.list:[]).filter(n=>n&&n.title).map(n=>{
    const cat=String(n.category||'').trim();
    return {
      title:_stripHtml(n.title).trim(), source:'조아라', image:/^https:\/\/cf-image\.joara\.com\//.test(n.image||'')?n.image:'',
      author:String(n.author||'').trim(), genres:parseGenres([_JOARA_CATEGORY[cat]||cat,...(Array.isArray(n.keywords)?n.keywords:[])]),
      desc:cleanBookDesc(n.desc), publisher:'', detail:'', parody:cat==='패러디',
    };
  });
}
function parseNovelpiaDetail(html){
  const h=String(html||'');
  const story=h.match(/<div[^>]*class="[^"]*\bsynopsis-story\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const tagBox=h.match(/<p[^>]*class="[^"]*\bwriter-tag\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
  const tags=tagBox?[..._stripHtml(tagBox[1]).matchAll(/#([^\s#+]+)/g)].map(m=>m[1]):[];
  return {desc:cleanBookDesc(story?.[1]), genres:parseGenres(tags)};
}
// 카카오페이지 — 웹소설(11)·책(16) 먼저. 웹툰은 작가가 그림 작가라 표지로만 씀(comic)
//   소개·키워드는 content/about(detail)에서
function parseKakaoSearch(json){
  const list=json?.result?.list;
  const rank=c=>c===11?0:c===16?1:2;
  return (Array.isArray(list)?list:[]).filter(n=>n&&n.title)
    .map((n,i)=>({n,i})).sort((a,b)=>rank(a.n.category_uid)-rank(b.n.category_uid)||a.i-b.i).map(({n})=>{
      const comic=rank(n.category_uid)===2, id=String(n.series_id||'').replace(/\D/g,'');
      return {
        title:_stripHtml(n.title).trim(), source:'카카오페이지', comic,
        image:typeof n.thumbnail==='string'&&n.thumbnail?'https://dn-img-page.kakao.com/download/resource?kid='+n.thumbnail+'&filename=o1':'',
        author:comic?'':String(n.authors||'').trim(), genres:comic?[]:parseGenres([n.sub_category]), desc:'', publisher:'',
        detail:comic||!id?'':'https://bff-page.kakao.com/api/gateway/api/v1/content/about?series_id='+id,
      };
    });
}
function parseKakaoDetail(json){
  const k=json?.result?.theme_keyword_list;
  return {desc:cleanBookDesc(json?.result?.description), genres:parseGenres((Array.isArray(k)?k:[]).map(t=>t?.title))};
}
// 네이버시리즈 — 검색 결과의 소개는 중간에 잘림('..'), 장르는 없음 → 작품 페이지(detail)에서
function parseNaverSearch(html){
  const out=[];
  for(const m of String(html||'').matchAll(/<li[^>]*>((?:(?!<\/li>)[\s\S])*?detail\.series\?productNo=(\d+)[\s\S]*?)<\/li>/g)){
    const b=m[1], pick=rx=>_stripHtml((b.match(rx)||[])[1]).replace(/\s+/g,' ').trim();
    const img=(b.match(/<img\b[^>]*>/i)||[''])[0];
    const src=(img.match(/\bsrc="([^"]*)"/i)||[])[1]||'';
    const title=(_stripHtml((img.match(/\balt="([^"]*)"/i)||[])[1])||pick(/<h3[^>]*>([\s\S]*?)<\/h3>/i)).replace(/\s*\(총 ?\d[^)]*\)\s*$/,'').trim();
    if(!title) continue;
    out.push({
      title, source:'네이버시리즈', image:/^https?:/.test(src)&&!/noimg/.test(src)?src.split('?')[0]:'',   // ?type= 을 떼면 원본 크기
      author:pick(/class="author"[^>]*>([\s\S]*?)<\/span>/i), genres:[], desc:cleanBookDesc((b.match(/class="dsc"[^>]*>([\s\S]*?)<\/p>/i)||[])[1]), publisher:'',
      detail:'https://series.naver.com/novel/detail.series?productNo='+m[2],
    });
  }
  return out;
}
function parseNaverDetail(html){
  const h=String(html||'');
  const syn=[...h.matchAll(/<div[^>]*class="[^"]*\b_synopsis\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)].map(m=>cleanBookDesc(m[1].replace(/<span[^>]*class="al_r"[\s\S]*$/i,'')));
  const box=(h.match(/class="info_lst"[^>]*>([\s\S]*?)<\/ul>/i)||[])[1]||'';
  const genres=[...box.matchAll(/<a[^>]*genreCode=[^>]*>([\s\S]*?)<\/a>/gi)].map(m=>_stripHtml(m[1]));
  return {desc:syn.sort((a,b)=>b.length-a.length)[0]||'', genres:parseGenres(genres)};
}
// 제목이 같은 것 → 검색어가 든 것 → 나머지, 같은 순위는 사이트 순서
function sortBookItems(items, q){
  const key=bookTitleKey(q);
  const rank=it=>{ const t=bookTitleKey(it.title); return t===key?0:key&&t.includes(key)?1:2; };
  const src=it=>_BOOK_SOURCE_ORDER[it.source]??99;
  return items.map((it,i)=>({it,i,r:rank(it),s:src(it)})).sort((a,b)=>a.r-b.r||a.s-b.s||a.i-b.i).map(x=>x.it);
}
// 묻지 않고 채워도 되는 결과 — 제목이 같고, 작가를 알면 작가도 같고, 모르면 후보들의 작가가 모두 같을 때
function pickExactBook(items, title, author){
  const key=bookTitleKey(title); if(!key) return null;
  const hit=sortBookItems(items,title).filter(it=>bookTitleKey(it.title)===key);
  const a=bookTitleKey(author);
  if(a) return hit.find(it=>bookTitleKey(it.author)===a)||null;
  const own=hit.filter(it=>!it.parody);
  return own.length&&new Set(own.map(it=>bookTitleKey(it.author)).filter(Boolean)).size<=1?own[0]:null;
}
// ★ Phase 62: 고르기 창에 보일 만큼 비슷한 제목인가 — 포함하거나 두 글자 조각이 절반 넘게 겹침
//   사이트는 같은 제목이 없으면 상관없는 작품도 돌려줌
function isSimilarTitle(a, b){
  const x=bookTitleKey(a), y=bookTitleKey(b);
  if(!x||!y) return false;
  if(y.includes(x)) return true;
  if(x.includes(y)) return y.length>=x.length/2&&y.length>1;
  const grams=s=>{ const m=new Map(); for(let i=0;i<s.length-1;i++){ const g=s.slice(i,i+2); m.set(g,(m.get(g)||0)+1); } return m; };
  const p=grams(x), q=grams(y); let n=0;
  for(const [g,c] of p) n+=Math.min(c, q.get(g)||0);
  return 2*n/(x.length+y.length-2)>=0.5;
}
// 채울 칸만 — 비어 있거나 앞서 자동으로 넣은 값 그대로일 때 (직접 입력·수정한 값은 그대로)
function planBookFields(cur, auto, info){
  const next={author:info?.author||'', genre:(info?.genres||[]).join(', '), desc:info?.desc||''};
  const out={};
  for(const k of ['author','genre','desc']){
    const now=String(cur?.[k]||'').trim();
    if(next[k]&&(!now||now===auto?.[k])) out[k]=next[k];
  }
  return out;
}

// ── 유효 이미지 확장자 검사 (.file 대응 가드 포함) ──
function isValidImg(url) {
  if(!url || typeof url !== 'string') return false;
  // ★ BUG-2 FIX: //로 시작하는 프로토콜 상대경로도 유효 이미지로 판별
  // 기존: //cdn.novelpia.com/.../cover.file → false (http로 시작 안 해서 탈락)
  if(url.startsWith('blob:') || url.startsWith('data:')) return true;
  const normalized = url.startsWith('//') ? 'https:' + url : url;
  if(!normalized.startsWith('http')) return false;
  const s = normalized.toLowerCase().split('?')[0];
  // 확장자 허용 목록 (.file 포함 — 노벨피아 등)
  if(s.endsWith('.jpg') || s.endsWith('.jpeg') || s.endsWith('.png') ||
     s.endsWith('.webp') || s.endsWith('.gif') || s.endsWith('.file')) return true;
  // 확장자 없어도 이미지 힌트 키워드 포함 시 허용
  return s.includes('cover') || s.includes('thumb') ||
         s.includes('novel') || s.includes('image');
}

// ── 안전한 프록시 이미지 URL 생성 ──
function proxyImgUrl(url) {
  if(!url) return '';
  if(url.startsWith('data:') || url.startsWith('blob:')) return url;
  // ★ BUG-1/BUG-13 FIX: CORS_PROXY_URL 자체가 이미 '?url=' 로 끝남
  // core.js: CORS_PROXY_URL = 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url='
  // 따라서 여기서 추가 '?url=' 없이 바로 encodeURIComponent(url) 만 붙여야 함
  const base = (typeof CORS_PROXY_URL !== 'undefined' ? CORS_PROXY_URL
    : 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url=');
  try {
    return base + encodeURIComponent(decodeURIComponent(url));
  } catch(e) {
    return base + encodeURIComponent(url);
  }
}

// ══════════════════════════════════════════════════════════════
// ★ 이미지 전용 다중 프록시 폴백 체인
//
// 문제: artmug.kr 등 Hotlinking 방지 서버가 Referer/Origin 헤더를 체크하여
//       단순 CORS 프록시(Workers)가 그대로 헤더를 전달하면 403 반환
//
// 해결: Referer 헤더 제거 또는 리라이팅이 내장된 이미지 가속 프록시를 순서대로 시도
//   1순위: images.weserv.nl   — Referer 자동 제거, 이미지 전용, 무료
//   2순위: Workers 프록시     — 자체 인프라, Referer 그대로 전달 (일부 사이트 통과)
//   3순위: 직접 fetch          — CORS 허용 서버만 통과, blob 반환
//
// ★ images.weserv.nl 쿼리스트링 규격:
//   https://images.weserv.nl/?url={원본URL} — 프로토콜 없이 인코딩
//   (https://는 자동 처리, http://도 지원)
// ══════════════════════════════════════════════════════════════

const _IMG_PROXY_CHAIN = [
  // 1순위: weserv.nl — Referer 헤더 제거 내장, Hotlinking 방지 우회
  {
    name: 'weserv',
    buildUrl(rawUrl) {
      // weserv는 프로토콜 포함 URL을 encodeURIComponent로 전달
      // https:// 또는 http:// 모두 지원
      const u = rawUrl.startsWith('//') ? 'https:' + rawUrl : rawUrl;
      return 'https://images.weserv.nl/?url=' + encodeURIComponent(u)
        + '&output=jpg&q=92';  // JPEG 출력 강제 + 품질 지정
    },
    // weserv 응답은 항상 이미지이므로 Content-Type 추가 검증 불필요
    noCredentials: true,
  },
  // 2순위: Workers 자체 프록시 (X-NovelEPUB-Token 인증 포함)
  {
    name: 'workers',
    buildUrl(rawUrl) {
      const base = (typeof CORS_PROXY_URL !== 'undefined'
        ? CORS_PROXY_URL
        : 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url=');
      try { return base + encodeURIComponent(decodeURIComponent(rawUrl)); }
      catch(e) { return base + encodeURIComponent(rawUrl); }
    },
    headers: {
      'X-NovelEPUB-Token': (typeof _PROXY_TOKEN !== 'undefined'
        ? _PROXY_TOKEN : 'novelepub-secure-token'),
      'Cache-Control': 'no-cache',
    },
  },
  // 3순위: 직접 fetch (CORS 허용 서버만 통과 — 최후 수단)
  {
    name: 'direct',
    buildUrl(rawUrl) {
      return rawUrl.startsWith('//') ? 'https:' + rawUrl : rawUrl;
    },
    headers: { 'Cache-Control': 'no-cache' },
  },
];

/**
 * _fetchImgBlob — 이미지 URL을 Blob으로 가져오는 다중 프록시 폴백 함수
 * @param {string} imgUrl  원본 이미지 URL
 * @param {number} [timeout=8000]  각 프록시 시도당 타임아웃 (ms)
 * @returns {Promise<Blob>}  이미지 Blob (JPEG 또는 원본 MIME)
 */
async function _fetchImgBlob(imgUrl, timeout = 8000) {
  // data:/blob: URL은 프록시 불필요
  if(imgUrl.startsWith('data:') || imgUrl.startsWith('blob:')){
    const res = await fetch(imgUrl);
    return await res.blob();
  }

  // //로 시작하는 프로토콜 상대경로 정규화
  const normalizedUrl = imgUrl.startsWith('//') ? 'https:' + imgUrl : imgUrl;

  // ★ weserv URL이 이미 들어온 경우: 중복 래핑 방지 + 즉시 직접 fetch
  // renderCoverSearchResults에서 weservUrl을 selectSearchedCover에 전달하므로
  // 이 경우 _IMG_PROXY_CHAIN의 weserv 빌드 없이 바로 fetch
  if(normalizedUrl.startsWith('https://images.weserv.nl')){
    const ctrl  = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try{
      const resp = await fetch(normalizedUrl, {
        signal:      ctrl.signal,
        credentials: 'omit',
        headers:     { 'Cache-Control': 'no-cache' },
      });
      clearTimeout(timer);
      if(resp.ok){
        const ab   = await resp.arrayBuffer();
        const ct   = resp.headers.get('Content-Type') || 'image/jpeg';
        const mime = ct.split(';')[0].trim();
        if(ab.byteLength >= 1024){
          return new Blob([ab], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
        }
      }
      // weserv 응답 실패 시 원본 URL 추출 후 일반 체인으로 폴백
      const m = normalizedUrl.match(/[?&]url=([^&]+)/);
      const fallbackUrl = m ? decodeURIComponent(m[1]) : normalizedUrl;
      return _fetchImgBlob(fallbackUrl, timeout);
    }catch(e){
      clearTimeout(timer);
      // 타임아웃/네트워크 오류 → 원본 URL 추출 폴백
      const m = normalizedUrl.match(/[?&]url=([^&]+)/);
      const fallbackUrl = m ? decodeURIComponent(m[1]) : normalizedUrl;
      if(fallbackUrl !== normalizedUrl) return _fetchImgBlob(fallbackUrl, timeout);
      throw e;
    }
  }

  let lastErr = null;

  for(const proxy of _IMG_PROXY_CHAIN){
    const proxyUrl = proxy.buildUrl(normalizedUrl);
    const ctrl     = new AbortController();
    const timer    = setTimeout(() => ctrl.abort(), timeout);

    try{
      const fetchOpts = {
        signal:      ctrl.signal,
        headers:     proxy.headers || {},
        credentials: proxy.noCredentials ? 'omit' : 'same-origin',
      };

      const resp = await fetch(proxyUrl, fetchOpts);
      clearTimeout(timer);

      // 403/401: Hotlinking 차단 → 다음 프록시로
      if(resp.status === 403 || resp.status === 401){
        console.warn(`[_fetchImgBlob] ${proxy.name} → ${resp.status}, 다음 프록시 시도`);
        lastErr = new Error(`${proxy.name}: HTTP ${resp.status}`);
        continue;
      }

      if(!resp.ok){
        console.warn(`[_fetchImgBlob] ${proxy.name} → ${resp.status}`);
        lastErr = new Error(`${proxy.name}: HTTP ${resp.status}`);
        continue;
      }

      // ★ 바이너리 안전 처리: arrayBuffer → Blob
      const ab   = await resp.arrayBuffer();
      const ct   = resp.headers.get('Content-Type') || 'image/jpeg';
      const mime = ct.split(';')[0].trim();

      // 최소 크기 검증: 1KB 미만이면 에러 페이지일 가능성
      if(ab.byteLength < 1024){
        console.warn(`[_fetchImgBlob] ${proxy.name} → 응답 크기 너무 작음 (${ab.byteLength}B)`);
        lastErr = new Error(`${proxy.name}: 응답 크기 미달`);
        continue;
      }

      console.info(`[_fetchImgBlob] ${proxy.name} 성공 (${(ab.byteLength/1024).toFixed(0)}KB)`);
      return new Blob([ab], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });

    }catch(err){
      clearTimeout(timer);
      if(err.name === 'AbortError'){
        console.warn(`[_fetchImgBlob] ${proxy.name} → 타임아웃 (${timeout}ms)`);
        lastErr = new Error(`${proxy.name}: 타임아웃`);
        continue;
      }
      console.warn(`[_fetchImgBlob] ${proxy.name} → 오류:`, err.message);
      lastErr = err;
    }
  }

  // 모든 프록시 실패
  throw lastErr || new Error('모든 이미지 프록시 실패');
}

// ── 캔버스 중앙 크롭 가공 및 세션 전송 (Tainted Canvas 방어) ──
async function centerCropToBlob(imgUrl) {
  // ★ 1단계: 다중 프록시 폴백 체인으로 Blob 획득
  // _fetchImgBlob: weserv.nl(Referer 제거) → Workers → 직접 순서로 시도
  let blobData = null;
  let objectUrl = null;

  try{
    blobData = await _fetchImgBlob(imgUrl);
    objectUrl = URL.createObjectURL(blobData);
    blobData = null; // ★ GC: ObjectURL 생성 후 Blob 참조 해제
  }catch(fetchErr){
    // 모든 프록시 실패 시 proxyImgUrl 경유 img.src 폴백 (crossOrigin 의존)
    console.warn('[centerCropToBlob] _fetchImgBlob 모두 실패, proxyImgUrl 폴백:', fetchErr.message);
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    // ★ crossOrigin=anonymous: ObjectURL은 same-origin이므로 taint 없음
    //    proxyImgUrl 폴백 경로에서도 필요
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      // ★ ObjectURL 즉시 해제 (onload 완료 시점 — 이미 메모리에 올라감)
      if(objectUrl){ URL.revokeObjectURL(objectUrl); objectUrl = null; }
      try {
        const cw = img.naturalWidth;
        const ch = img.naturalHeight;
        if (cw <= 0 || ch <= 0) {
          reject(new Error('이미지 크기가 올바르지 않습니다.')); return;
        }
        const targetW = 400, targetH = 600;
        const canvas  = document.createElement('canvas');
        canvas.width  = targetW; canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx){ reject(new Error('Canvas 가동 실패')); return; }

        const currentRatio = cw / ch;
        const targetRatio  = targetW / targetH;
        let srcX = 0, srcY = 0, srcW = cw, srcH = ch;
        if (currentRatio > targetRatio) {
          srcW = ch * targetRatio; srcX = (cw - srcW) / 2;
        } else {
          srcH = cw / targetRatio; srcY = (ch - srcH) / 2;
        }
        ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, targetW, targetH);

        // ★ toBlob SecurityError(canvas taint) try-catch
        try{
          canvas.toBlob(blob => {
            if(blob) resolve(blob);
            else reject(new Error('Canvas Blob 추출 실패'));
          }, 'image/jpeg', 0.88);
        }catch(secErr){
          console.warn('[centerCropToBlob] canvas SecurityError:', secErr.message);
          reject(secErr);
        }
      } catch(err){ reject(err); }
    };

    img.onerror = () => {
      if(objectUrl){ URL.revokeObjectURL(objectUrl); objectUrl = null; }
      reject(new Error('표지 이미지 렌더링 실패 (모든 프록시 시도 후 CORS 차단)'));
    };

    // ★ ObjectURL이 있으면 사용, 없으면 proxyImgUrl 경유
    img.src = objectUrl || proxyImgUrl(imgUrl);
  });
}

// ── 모달 열기 제어 ──
// opts.query: 검색어 지정 · opts.label: 창 제목 (★ Phase 39 일괄 변환 '표지 없는 N개 찾기')
function openCoverSearchModal(mode='convert', opts={}) {
  try{
    _coverModalMode = mode;
    const _titleEl = document.getElementById('coverModalTitle');
    if(_titleEl) _titleEl.textContent = opts?.label || (_isInfoMode() ? '책 정보 찾기' : '표지 검색');
    setShown(document.getElementById('bookPickBar'), mode === 'batchinfo');   // ★ Phase 61
    // ★ ID 확정: index.html 실제 모달 ID = 'coverModal'
    const el = document.getElementById('coverModal');
    if(!el){ console.error('[openCoverSearchModal] #coverModal 없음'); return; }
    el.classList.add('show');

    let titleInput = '';

    if(mode === 'convert' || mode === 'info') {
      // ★ 검색어 우선순위:
      //   1순위: #title 입력창에 사용자가 이미 입력한 책 제목
      //   2순위: S.txtFiles[0].name 에서 extractSearchTitle로 추출한 순수 제목
      //   (extractSearchTitle은 "작가명@제목.txt" → "@" 뒤 제목만 반환)
      const titleEl = document.getElementById('title');
      const manualTitle = titleEl?.value?.trim() || '';
      if(manualTitle){
        // ★ Phase 55: 제목 칸은 파일명 그대로('1-325 완결')라 검색어에서만 범위·완결 표기를 뺌 (일괄 변환과 같은 규칙)
        titleInput = typeof batchMetaFromName === 'function' ? (batchMetaFromName(manualTitle).searchTitle || manualTitle) : manualTitle;
      } else {
        const files = (typeof S !== 'undefined') ? (S.txtFiles || []) : [];
        if(files.length > 0) titleInput = typeof batchMetaFromName === 'function' ? batchMetaFromName(files[0].name).searchTitle : extractSearchTitle(files[0].name);
      }
    } else {
      // batch 탭: currentSearchTitle 또는 batch 탭 #batchTitle 입력창
      const batchTitleEl = document.getElementById('batchTitle');
      const manualBatchTitle = batchTitleEl?.value?.trim() || '';
      // ★ 이전: 존재하지 않는 S.batch.currentSearchTitle 참조 → 항상 빈 검색어
      //   일괄 변환 첫 TXT 파일명에서 검색어 추출로 대체
      const firstBatch = (typeof B !== 'undefined') ? (B.txtFiles || [])[0] : null;
      // ★ Phase 39: 파일별 표지 찾기면 그 파일 제목, 공통 '표지 검색'이면 공통 표지 모드로
      if(!opts?.query && typeof window.clearBatchCoverTarget === 'function') window.clearBatchCoverTarget();
      //   첫 파일 제목은 일괄 변환 목록과 같은 규칙(_batchMetaFor — '제목@작가')에 범위·완결 표기만 뺀 검색어로
      //   (이전: extractSearchTitle이 '@' 앞을 작가로 보아 '제목 @작가.txt'에서 작가 이름으로 검색)
      const firstTitle = firstBatch ? (typeof _batchMetaFor === 'function' ? _batchMetaFor(0).searchTitle : extractSearchTitle(firstBatch.name)) : '';
      titleInput = opts?.query || manualBatchTitle || firstTitle;
    }

    // ★ ID 확정: index.html 실제 입력창 ID = 'coverSearchQ'
    const qIn = document.getElementById('coverSearchQ');
    if(qIn){
      qIn.value = titleInput;
      qIn.focus();
    }

    // ★ replaceChildren(): 이전 검색 결과 GC 친화적 초기화
    // index.html 실제 결과 컨테이너 ID = 'coverModalBody'
    const grid = document.getElementById('coverModalBody');
    if(grid){
      grid.replaceChildren();
      const hint = document.createElement('div');
      hint.classList.add('js-coversearch-hint');
      hint.innerHTML = _isInfoMode()
        ? '소설 제목을 입력하고 검색하면<br>문피아·노벨피아·리디·카카오페이지·네이버시리즈'+(bookExtReady()?'·조아라':'')+'에서<br>작가·장르·소개를 찾아요'
        : '소설 제목을 입력하고 검색하면<br>문피아·네이버·리디·카카오페이지·노벨피아·구글에서 동시 검색해요';
      grid.appendChild(hint);
    }

    if(titleInput) runCoverSearch();
  }catch(err){
    console.error('[openCoverSearchModal]', err);
    if(typeof Toast !== 'undefined') Toast.error('표지 검색 모달을 여는 중 오류가 발생했습니다.');
  }
}

function closeCoverSearchModal() {
  try{
    if(_searchAbortCtrl) { _searchAbortCtrl.abort(); _searchAbortCtrl = null; }
    document.getElementById('coverModal')?.classList.remove('show');
  }catch(err){
    console.error('[closeCoverSearchModal]', err);
  }
}

// ── 검색 트리거 핸들러 ──
// ★ index.html data-action="runCoverSearch" 에서 호출되는 함수
function runCoverSearch() {
  // ★ ID 교정: index.html 실제 입력창 ID = 'coverSearchQ'
  const q = document.getElementById('coverSearchQ')?.value?.trim() || '';
  if(!q) { if(typeof Toast!=='undefined') Toast.info('검색어를 입력해 주세요.'); return; }

  // ★ 구글 버튼은 index.html에 #coverGoogleBtn으로 선행 배치됨
  // JS 동적 삽입 불필요 — 마크업에 이미 존재하는 버튼에 이벤트만 1회 바인딩
  const _googleBtn = document.getElementById('coverGoogleBtn');
  if(_googleBtn && !_googleBtn.dataset.bound){
    _googleBtn.dataset.bound = '1';
    _googleBtn.addEventListener('click', () => {
      const currentQ = document.getElementById('coverSearchQ')?.value?.trim() || q;
      if(!currentQ) return;
      // ★ Phase 61: 책 정보 찾기에서는 이미지 대신 작가 검색
      const url = _isInfoMode() ? authorSearchUrl(currentQ)
        : 'https://www.google.com/search?q=' + encodeURIComponent(currentQ + ' 소설 표지') + '&tbm=isch';
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  // ★ ID 교정: index.html 실제 결과 컨테이너 ID = 'coverModalBody'
  const grid = document.getElementById('coverModalBody');
  if(grid){
    grid.replaceChildren();
    const loadingEl = document.createElement('div');
    loadingEl.className = 'cover-search-loading';
    loadingEl.innerHTML = '<span class="spinner"></span> '+(_isInfoMode() ? '책 정보를 찾는 중...' : '소설 표지를 탐색하는 중...');
    grid.appendChild(loadingEl);
  }

  if(_searchAbortCtrl) _searchAbortCtrl.abort();
  _searchAbortCtrl = new AbortController();

  const _ref = _searchAbortCtrl, _infoMode = _isInfoMode();
  (_infoMode ? searchBookInfo(q) : searchAllPlatforms(q))
    .then(items => {
      if(_ref.signal.aborted) return;   // 그사이 창을 닫았거나 다시 검색함
      if(!items || items.length === 0) {
        if(grid){
          grid.replaceChildren();
          const emptyEl = document.createElement('div');
          emptyEl.className = 'cover-search-empty';
          emptyEl.innerHTML = '검색 결과가 없습니다.<br>다른 단어로 다시 시도해 보세요.';
          grid.appendChild(emptyEl);
        }
        return;
      }
      if(_infoMode) _renderBookChoices(items, q, grid);
      else renderCoverSearchResults(items);
      if(_coverModalMode === 'info') _autoApplyExactBook(items, q);
    })
    .catch(err => {
      if(err.name === 'AbortError') return;
      if(grid){
        grid.replaceChildren();
        const errEl = document.createElement('div');
        errEl.className = 'cover-search-empty';
        errEl.innerHTML = `오류가 발생했습니다.<br><span class="u-fs-xs u-text3">${escHtml(err.message)}</span>`;
        grid.appendChild(errEl);
      }
    });
}

// ★ Phase 62: 제목(또는 작가)이 비슷한 후보만 먼저 — 나머지는 단추를 눌러야 보임
function _renderBookChoices(items, q, grid){
  const near = items.filter(it => isSimilarTitle(q, it.title) || (bookTitleKey(q).length > 1 && bookTitleKey(it.author).includes(bookTitleKey(q))));
  const rest = items.length - near.length;
  if(near.length || !grid) renderCoverSearchResults(near.length ? near : items);
  else{
    const empty = document.createElement('div');
    empty.className = 'cover-search-empty';
    empty.textContent = '맞는 작품이 없어요. 구글 단추로 찾아보거나 제목을 바꿔 검색해 보세요.';
    grid.replaceChildren(empty);
  }
  if(!rest || !grid) return;
  const more = document.createElement('button');
  more.type = 'button'; more.className = 'btn btn-ghost btn-sm book-more';
  more.textContent = `제목이 다른 후보 ${rest}개 보기`;
  more.addEventListener('click', () => renderCoverSearchResults(items));
  grid.append(more);
}

// ── 외부 플랫폼 어댑터 종합 스캔 ──
// ★ Phase 24: 4개 플랫폼 병렬 조회 (Promise.allSettled)
//   기존 순차 await는 한 플랫폼이 타임아웃(최대 9초×failover)이면 전체가 그만큼 지연됨
//   결과 순서는 문피아 → 리디 → 카카오 → 네이버 시리즈 → 노벨피아 고정 (병렬이어도 우선순위 유지)
async function searchAllPlatforms(q) {
  let results = [];
  // ★ BUG-3/17 FIX: 중단 신호 레퍼런스 캡처 — 각 await 진입 후 중단 체크
  // _searchAbortCtrl.abort() 호출 시 진행 중인 검색 결과를 버리고 조기 탈출
  const _abortRef = _searchAbortCtrl;
  function _aborted(){ return _abortRef && _abortRef.signal && _abortRef.signal.aborted; }
  if(_aborted()) return [];

  // 1. 플랫폼 다이렉트 패치 — 병렬
  const adapters = [
    ['munpia',   fetchMunpiaCover],   // ★ Phase 55 (Worker v9 필요)
    ['ridi',     fetchRidiCover],
    ['kakao',    fetchKakaoCover],
    ['naver',    fetchNaverSeriesCover],
    ['novelpia', fetchNovelpiaCover],
  ];
  const settled = await Promise.allSettled(adapters.map(([, fn]) => fn(q)));
  if(_aborted()) return [];

  const stat = {};
  settled.forEach((r, i) => {
    const name = adapters[i][0];
    const list = (r.status === 'fulfilled' && Array.isArray(r.value)) ? r.value : [];
    stat[name] = list.length;
    if(list.length) results = results.concat(list);
  });
  console.info('[searchAllPlatforms] 플랫폼별 결과:', stat);

  // 2. 통합 웹 검색엔진 폴백 스캔
  if(!_aborted() && results.length < 3) {
    try {
      const web = await fetchWebFallbackCovers(q);
      if(_aborted()) return [];
      if(web && web.length) results = results.concat(web);
    } catch(e){ if(e && e.name==='AbortError') return []; }
  }

  // 중복 이미지 주소 필터링
  const seen = new Set();
  return results.filter(item => {
    if(!item.image || seen.has(item.image)) return false;
    seen.add(item.image);
    return true;
  });
}

// ── 플랫폼별 상세 크롤러 구현체 ──

// 검색어의 &·#·+·%는 프록시 주소를 한 번 더 풀 때 잘리므로 공백으로
function _adapterQuery(q){ return encodeURIComponent(String(q||'').replace(/[&#+%?]/g,' ').replace(/\s+/g,' ').trim()); }

// ★ Phase 55: 문피아 — 사이트 검색 화면이 쓰는 JSON. 작가·장르·태그·소개·표지가 한 번에 옴 (성인 작품은 결과에 없음)
//   ⚠️ Worker v9부터 허용 — 그 전 버전이면 403이라 빈 목록
async function fetchMunpiaBooks(q){
  const text=await proxyFetch(`https://www.munpia.com/api/v1/main/search?query=${_adapterQuery(q)}&tab=ALL&sort=SIMILARITY&novelType=ALL&finishedOnly=false&adultMode=false&page=0&size=10`);
  return parseMunpiaSearch(JSON.parse(text));
}
// ★ Phase 55: 리디 — 검색 페이지에서 __NEXT_DATA__가 사라져(2027-01 확인) 표지 검색이 0건이던 것을 사이트 검색 JSON으로 교체
async function fetchRidiBooks(q){
  const text=await proxyFetch(`https://ridibooks.com/apps/search/search?site=ridi-store&where=book&what=instant&size=6&adult_exclude=n&keyword=${_adapterQuery(q)}`);
  return parseRidiSearch(JSON.parse(text));
}
// ★ Phase 66: 사이트 검색 화면의 목록을 먼저 — 최근 글 순서라 제목이 가까운 것부터 추림. 응답이 없으면 이전 주소로
async function fetchNovelpiaBooks(q){
  try{
    const json=JSON.parse(await proxyFetch('https://novelpia.com/proc/novel?cmd=novel_search&page=1&rows=30&search_type=all&search_val='+_adapterQuery(q)
      +'&novel_type=&start_count_book=&end_count_book=&novel_age=&start_days=&sort_col=last_viewdate&novel_genre=&block_out=0&block_stop=0&is_contest=0&is_complete=&is_challenge=0&list_display=list'));
    if(!Array.isArray(json?.list)) throw new Error('모르는 응답');
    return sortBookItems(parseNovelpiaList(json), q).slice(0,6);
  }catch(e){ console.warn('[fetchNovelpiaBooks] 새 주소 실패, 이전 주소로:', e?.message); }
  return parseNovelpiaSearch(await _proxyPostJson('https://novelpia.com/proc/novelsearch/'+encodeURIComponent(q)));
}
async function fetchMunpiaCover(q){
  try{ return (await fetchMunpiaBooks(q)).filter(it=>it.image).slice(0,6); }
  catch(e){ console.warn('[fetchMunpiaCover] 실패:', e?.message); return []; }
}
async function fetchRidiCover(q){
  try{ return (await fetchRidiBooks(q)).filter(it=>isValidImg(it.image)).slice(0,6); }
  catch(e){ console.warn('[fetchRidiCover] 실패:', e?.message); return []; }
}

// 책 정보만 찾기 — 다섯 사이트 동시 조회 (웹 이미지 폴백 없음)
async function _collectBooks(q){
  const srcs=[['문피아',fetchMunpiaBooks], ['노벨피아',fetchNovelpiaBooks], ['리디',fetchRidiBooks], ['카카오페이지',fetchKakaoBooks], ['네이버시리즈',fetchNaverBooks]];
  const settled=await Promise.allSettled(srcs.map(([,fn])=>fn(q)));
  const miss=srcs.filter((x,i)=>settled[i].status==='rejected').map(([n])=>n);
  settled.forEach((r,i)=>{ if(r.status==='rejected') console.warn('[searchBookInfo]', srcs[i][0], r.reason?.message); });
  if(miss.length===srcs.length) throw new Error('어느 사이트도 응답하지 않았어요. 잠시 뒤 다시 시도해 주세요.');
  const items=sortBookItems(settled.flatMap(r=>r.status==='fulfilled'?r.value.filter(it=>!it.comic).slice(0,6):[]).map(it=>({...it, image:_bookImageUrl(it)})), q);
  return {items, miss};
}
// ── ★ Phase 66: 확장 프로그램 (extension/) — 설치한 PC에서만. 노벨피아는 내 로그인 상태로(19금 포함), 조아라는 검색 화면을 읽음 ──
//   확장이 없으면 아무것도 하지 않음
function bookExtReady(){ return typeof document!=='undefined'&&!!document.documentElement?.dataset?.novelepubExt; }
const _BOOK_EXT_SITES=[['노벨피아','novelpia',parseNovelpiaList], ['조아라','joara',parseJoaraCards]];
const _extStat={};   // 사이트별 {fails 잇따른 실패, n 답한 횟수, adult 19금을 본 적 있음, login 로그인 안내가 보임}
let _extSeq=0;
function _askBookExt(site, q, timeout=90000){
  return new Promise((resolve,reject)=>{
    const id='b'+(++_extSeq)+'-'+Date.now();
    const end=()=>{ clearTimeout(timer); window.removeEventListener('message', on); };
    const on=e=>{
      const m=e.data;
      if(e.source!==window||m?.novelepub!=='from-ext'||m.id!==id) return;
      end();
      if(m.error) reject(new Error(m.error)); else resolve(m.data);
    };
    const timer=setTimeout(()=>{ end(); reject(new Error('확장 프로그램 응답 없음')); }, timeout);
    window.addEventListener('message', on);
    window.postMessage({novelepub:'to-ext', id, site, q}, location.origin);
  });
}
// → {items, miss:[답하지 않은 사이트]} · 잇따라 4번 실패한 사이트는 페이지를 새로 열 때까지 묻지 않음
async function collectExtBooks(q){
  const items=[], miss=[];
  if(!bookExtReady()) return {items, miss};
  await Promise.all(_BOOK_EXT_SITES.map(async ([name, site, parse])=>{
    const st=_extStat[site]||(_extStat[site]={fails:0, n:0, adult:false, login:false});
    if(st.fails>=4){ miss.push(name); return; }
    try{
      const data=await _askBookExt(site, q), list=parse(data);
      st.fails=0; st.n++; st.login=!!data?.login;
      if(list.some(it=>it.adult)) st.adult=true;
      items.push(...sortBookItems(list, q).slice(0,6).map(it=>({...it, image:_bookImageUrl(it)})));
    }catch(e){ st.fails++; miss.push(name); console.warn('[collectExtBooks]', name, e?.message); }
  }));
  return {items, miss};
}
// 찾기가 끝난 뒤 알릴 것 — 로그인하지 않아 19금이 빠졌을 때
function bookExtNotice(){
  const out=[], n=_extStat.novelpia, j=_extStat.joara;
  if(n&&n.n>=5&&!n.adult) out.push('노벨피아에서 19금 결과가 한 번도 없었어요 — 크롬에서 노벨피아 로그인·성인인증을 확인해 주세요');
  if(j?.login) out.push('조아라에 로그인하면 성인 작품도 찾아요');
  for(const [name, site] of _BOOK_EXT_SITES) if(_extStat[site]?.fails>=4) out.push(name+'가 계속 응답하지 않아 건너뛰었어요');
  return out.join(' · ');
}
function _mergeBooks(a, b, q){
  const seen=new Set();
  return sortBookItems([...a, ...b], q).filter(it=>{ const k=[it.source, bookTitleKey(it.title), bookTitleKey(it.author)].join('|'); return !seen.has(k)&&seen.add(k); });
}
async function searchBookInfo(q){
  const ref=_searchAbortCtrl;
  const ext=collectExtBooks(q);
  let base;
  try{ base=await _collectBooks(q); }
  catch(e){ const x=await ext; if(!x.items.length) throw e; return x.items; }
  const x=await ext;
  const items=_mergeBooks(base.items, x.items, q), miss=[...new Set([...base.miss, ...x.miss])];
  if(miss.length&&!ref?.signal.aborted) Toast.info(miss.join('·')+'에서는 응답이 없어 나머지 사이트에서만 찾았어요.');
  return items;
}
// ★ Phase 57: 일괄 변환용 — 확실한 작품이면 hit, 비슷한 것만 있으면 'pick', 없으면 'none'(아무것도 못 받고 응답 없는 사이트가 있으면 'error')
async function findExactBook(title, author){
  const {items, miss}=await _collectBooks(title);
  const hit=pickExactBook(items, title, author);
  if(hit) return {state:'ok', hit:await loadBookInfo(hit)};
  // ★ Phase 66: 다른 사이트에서 못 찾은 책만 확장 프로그램으로 — 작가가 갈려 애매한 책은 더 물어도 정해지지 않으므로 제외
  const key=bookTitleKey(title), split=!author&&items.some(it=>bookTitleKey(it.title)===key);
  let ext=false;
  if(bookExtReady()&&!split){
    const x=await findExtBook(title, author);
    if(x.hit) return x;
    ext=x.ext; if(x.state==='pick') return {...x, partial:miss.length>0};
  }
  // partial: 응답하지 않은 사이트가 있음 — 고르기는 바로 할 수 있게 하되 '못 찾음'으로 기록하지는 않음
  return {state:items.some(it=>isSimilarTitle(title, it.title))?'pick':items.length||!miss.length?'none':'error', partial:miss.length>0, ext};
}
// 확장 프로그램으로만 찾기 → ext: 두 사이트가 모두 답함 (기록해 두면 다시 묻지 않음)
async function findExtBook(title, author){
  const {items, miss}=await collectExtBooks(title), ext=!miss.length;
  const hit=pickExactBook(items, title, author);
  if(hit) return {state:'ok', hit, ext};
  return {state:items.some(it=>isSimilarTitle(title, it.title))?'pick':'none', ext};
}
// ── ★ Phase 62: 찾은 책 정보 저장해 두기 (이 브라우저의 IndexedDB) ──
//   '제목|작가' → {info:{source,author,genres,desc}, at} 찾음 · {state:'pick'|'none', at} 못 찾음(30일 뒤 다시 물음)
//   'f:경로|크기|수정 시각' → {cur} EPUB에 이미 있는 값 — 바뀌지 않은 파일은 다시 열지 않음
const BOOK_MEMO_RETRY_MS=30*24*60*60*1000;
function bookMemoKey(title, author){ return bookTitleKey(title)+'|'+bookTitleKey(author); }
function bookFileKey(path, file){ return `f:${path}|${file.size}|${file.lastModified}`; }
function findBookMemo(map, title, author, now=Date.now()){
  const t=bookTitleKey(title), a=bookTitleKey(author); if(!t) return null;
  const own=map.get(t+'|'+a);
  if(own?.info) return own;
  // EPUB에 작가를 채운 뒤에는 작가까지 넣어 찾으므로 — 같은 제목의 기록 가운데 그 작가
  if(a) for(const [k,v] of map) if(v.info&&k.startsWith(t+'|')&&bookTitleKey(v.info.author)===a) return v;
  return own&&now-own.at<BOOK_MEMO_RETRY_MS?own:null;
}
// ★ Phase 69: 전에 기억한 장르에 배포자 표시('@thing')가 섞여 있으면 걷어 냄 — EPUB에서 가져온 장르가 표시뿐이면 null(다시 찾음)
function cleanBookMemo(v){
  const k=v?.cur?'cur':v?.info?'info':'', g=v?.[k]?.genres;
  if(!Array.isArray(g)||typeof isGenreMark!=='function') return v;
  const isSale=x=>typeof isSaleTag==='function'&&isSaleTag(x);
  const real=g.filter(x=>!isGenreMark(x)&&!isSale(x));
  if(real.length===g.length) return v;
  if(k==='info'&&!real.length&&v.info.source==='EPUB') return null;
  return {...v, [k]:{...v[k], genres:real, ...(k==='cur'&&g.some(isSale)?{sale:true}:{})}};   // sale: 파일에는 아직 남아 있음
}
const _BOOK_DB='novelepub_books', _BOOK_STORE='books';
let _bookDb=null, _bookMemoP=null;
function _openBookDb(){
  if(_bookDb) return Promise.resolve(_bookDb);
  return new Promise((res,rej)=>{
    const rq=indexedDB.open(_BOOK_DB,1);
    rq.onupgradeneeded=()=>{ if(!rq.result.objectStoreNames.contains(_BOOK_STORE)) rq.result.createObjectStore(_BOOK_STORE); };
    rq.onsuccess=()=>{ _bookDb=rq.result; _bookDb.onversionchange=()=>{ _bookDb?.close(); _bookDb=null; }; res(_bookDb); };
    rq.onerror=()=>rej(rq.error);
  });
}
// 한 번만 읽어 메모리에 둠 — 저장소를 못 쓰는 환경(사생활 보호 창 등)이면 이번에 연 동안만 기억
function _bookMemo(){
  return _bookMemoP||(_bookMemoP=(async()=>{
    const map=new Map();
    try{
      const db=await _openBookDb();
      await new Promise((res,rej)=>{
        const rq=db.transaction(_BOOK_STORE).objectStore(_BOOK_STORE).openCursor();
        rq.onsuccess=()=>{ const c=rq.result; if(!c) return res(); const v=cleanBookMemo(c.value); if(v) map.set(c.key,v); c.continue(); };
        rq.onerror=()=>rej(rq.error);
      });
    }catch(e){ console.warn('[bookMemo] 읽기', e?.message); }
    return map;
  })());
}
async function _bookWrite(fn){
  try{
    const db=await _openBookDb();
    await new Promise((res,rej)=>{ const tx=db.transaction(_BOOK_STORE,'readwrite'); fn(tx.objectStore(_BOOK_STORE)); tx.oncomplete=()=>res(); tx.onerror=tx.onabort=()=>rej(tx.error); });
  }catch(e){ console.warn('[bookMemo] 쓰기', e?.message); }
}
async function getBookMemo(title, author){ return findBookMemo(await _bookMemo(), title, author); }
// info가 없으면 못 찾은 상태(state)를, 둘 다 없으면 기록을 지움
async function putBookMemo(title, author, {info, state, ext}={}){
  if(!bookTitleKey(title)) return;
  const key=bookMemoKey(title, author), map=await _bookMemo();
  const rec=info?{info:{source:info.source||'', author:info.author||'', genres:info.genres||[], desc:info.desc||''}, at:Date.now()}:state?{state, at:Date.now(), ...(ext?{ext:true}:{})}:null;
  if(rec) map.set(key,rec); else map.delete(key);
  await _bookWrite(st=>rec?st.put(rec,key):st.delete(key));
}
async function getBookFileMemo(path, file){ return (await _bookMemo()).get(bookFileKey(path, file))?.cur||null; }
async function putBookFileMemo(path, file, cur){
  const map=await _bookMemo(), key=bookFileKey(path, file), old=[...map.keys()].filter(k=>k.startsWith(`f:${path}|`)&&k!==key);
  const rec={cur:{author:cur.author||'', genres:cur.genres||[], desc:cur.desc?'있음':'', ...(cur.sale?{sale:true}:{})}};   // 비었는지만 알면 됨
  old.forEach(k=>map.delete(k)); map.set(key,rec);
  await _bookWrite(st=>{ old.forEach(k=>st.delete(k)); st.put(rec,key); });
}
async function clearBookMemo(){
  const map=await _bookMemo(), n=[...map].filter(([k,v])=>v.info).length;
  if(!map.size){ Toast.info('저장해 둔 책 정보가 없어요.'); return; }
  if(!await Toast.confirm(`저장해 둔 책 정보 ${n}개와 찾지 못한 기록을 지울까요? 다음에는 사이트에서 다시 찾아요. EPUB에 저장한 내용은 그대로예요.`)) return;
  map.clear();
  await _bookWrite(st=>st.clear());
  Toast.success('저장해 둔 책 정보를 지웠어요.');
}
// 일괄 변환용 — 기록이 있으면 사이트에 묻지 않음
async function lookupBook(title, author){
  const m=await getBookMemo(title, author);
  if(m?.info) return {state:'ok', hit:{...m.info}, memo:true};
  if(m){
    // ★ Phase 66: 확장을 설치하기 전에 못 찾은 책 — 다른 사이트에는 다시 묻지 않고 확장으로만
    if(m.ext||!bookExtReady()) return {state:m.state, memo:true};
    const x=await findExtBook(title, author);
    if(x.hit) await putBookMemo(title, author, {info:x.hit});
    else if(x.ext) await putBookMemo(title, author, {state:m.state==='pick'?'pick':x.state, ext:true});
    return x.hit?x:{state:m.state==='pick'?'pick':x.state};
  }
  const r=await findExactBook(title, author);
  // 작품 페이지를 못 읽어 소개가 빠진 정보는 기록하지 않음 — 다음에 다시
  if(r.hit){ if(!_BOOK_DETAIL_PARSERS[r.hit.source]||r.hit._loaded) await putBookMemo(title, author, {info:r.hit}); }
  else if(r.state!=='error'&&!r.partial) await putBookMemo(title, author, {state:r.state, ext:r.ext});
  return r;
}
// 노벨피아 이미지 서버는 바로 열리지 않아 weserv로 감쌈
function _bookImageUrl(it){
  if(!it.image||it.source!=='노벨피아') return it.image||'';
  const abs=it.image.startsWith('//')?'https:'+it.image:it.image.startsWith('/')?'https://images.novelpia.com'+it.image:it.image;
  return 'https://images.weserv.nl/?url='+encodeURIComponent(abs)+'&output=jpg&q=92';
}
// 소개·장르가 작품 페이지에만 있는 곳은 고른 뒤에 한 번 더 읽음 (못 읽어도 검색에서 얻은 값은 채움)
const _BOOK_DETAIL_PARSERS={'노벨피아':parseNovelpiaDetail, '네이버시리즈':parseNaverDetail, '카카오페이지':t=>parseKakaoDetail(JSON.parse(t))};
async function loadBookInfo(item){
  const parse=_BOOK_DETAIL_PARSERS[item?.source];
  if(!item?.detail||!parse||item._loaded) return item;
  try{
    const d=parse(await proxyFetch(item.detail));
    item.desc=d.desc||item.desc;
    item.genres=parseGenres([...(item.genres||[]), ...d.genres]);
    item._loaded=true;
  }catch(e){ console.warn('[loadBookInfo] 작품 페이지를 읽지 못함:', item.source, e?.message); }
  return item;
}
// ── 책 정보를 입력 칸에 넣기 ──
const _BOOK_FIELD_IDS={author:'author', genre:'bookGenre', desc:'bookDesc'};
const _BOOK_FIELD_NAMES={author:'작가', genre:'장르', desc:'소개'};
let _bookAuto={};   // 앞서 자동으로 넣은 값 — 다른 결과를 고르면 이 값만 바꿈
function applyBookInfo(info){
  const cur={};
  for(const k in _BOOK_FIELD_IDS) cur[k]=document.getElementById(_BOOK_FIELD_IDS[k])?.value||'';
  const plan=planBookFields(cur, _bookAuto, info);
  for(const k in plan){
    const el=document.getElementById(_BOOK_FIELD_IDS[k]);
    if(!el) continue;
    el.value=plan[k];
    _bookAuto[k]=plan[k].trim();
    el.dispatchEvent(new Event('input',{bubbles:true}));   // 표지 미리보기·작업 저장은 직접 입력과 같은 경로
  }
  if(plan.genre||plan.desc){ const box=document.getElementById('bookInfoBox'); if(box) box.open=true; }
  return Object.keys(plan).map(k=>_BOOK_FIELD_NAMES[k]);
}
async function _applyPickedBook(item, {auto=false}={}){
  const ref=_searchAbortCtrl;
  await loadBookInfo(item);
  if(auto&&ref?.signal.aborted) return;
  const done=applyBookInfo(item);
  if(done.length) Toast.success(`${item.source} 정보로 ${done.join('·')}를 채웠어요.`+(auto?' 다른 결과를 고르면 바뀌어요.':''));
  else if(!auto) Toast.info(item.author||item.desc||item.genres?.length?'이미 입력한 값이 있어 그대로 두었어요.':'이 결과에는 가져올 책 정보가 없어요.');
}
function _autoApplyExactBook(items, q){
  const hit=pickExactBook(items, q, document.getElementById('author')?.value);
  if(!hit) return;
  document.getElementById('coverModalBody')?.querySelector(`[data-book-idx="${items.indexOf(hit)}"]`)?.classList.add('selected');
  _applyPickedBook(hit, {auto:true});
}

// ★ Phase 24: 카카오페이지 — 검색 페이지가 완전 CSR(빈 HTML)로 바뀜 → bff 검색 API(JSON) 사용
//   GET https://bff-page.kakao.com/api/gateway/api/v2/search/series?keyword=…&category_uid=0
//   응답: result.list[] { title, thumbnail(kid), category_uid(11=웹소설, 10=웹툰) }
//   표지 이미지: https://dn-img-page.kakao.com/download/resource?kid={kid}&filename=o1 (원본 약 720×970)
//   ⚠️ Worker v7은 bff-page.kakao.com을 허용 목록에 두지 않아 403('허용되지 않은 도메인') 반환
//      → Worker v8(SEARCH_SITES에 bff-page.kakao.com 추가 + Referer/Origin page.kakao.com) 배포 후 동작
//      그 전까지는 빈 배열을 조용히 반환
async function fetchKakaoBooks(q){
  return parseKakaoSearch(JSON.parse(await proxyFetch(`https://bff-page.kakao.com/api/gateway/api/v2/search/series?keyword=${_adapterQuery(q)}&category_uid=0&sort_type=ACCURACY&page=0&size=25`)));
}
async function fetchKakaoCover(q) {
  try { return (await fetchKakaoBooks(q)).filter(it => it.image).slice(0, 6); }
  catch(e) { console.warn('[fetchKakaoCover] 실패:', e?.message); return []; }
}

// ★ Phase 24: 네이버 시리즈 — 썸네일 접미사가 type=m79(79×119)로 바뀌어 기존 m81_118 치환이 무효
//   → ?type= 쿼리를 통째로 제거하면 원본(약 700×1000) 반환. 제목은 img alt 우선
async function fetchNaverBooks(q){
  return parseNaverSearch(await proxyFetch(`https://series.naver.com/search/search.nhn?t=novel&q=${_adapterQuery(q)}`));
}
async function fetchNaverSeriesCover(q) {
  try { return (await fetchNaverBooks(q)).filter(it => isValidImg(it.image)).slice(0, 6); }
  catch(e) { console.warn('[fetchNaverSeriesCover] 실패:', e?.message); return []; }
}

// ★ Phase 24: Workers 프록시 POST → JSON (노벨피아 검색 API 전용)
//   Worker(v7~)는 실제 요청 메서드가 아니라 쿼리 파라미터로 POST를 전달받음:
//     ?url={대상}&_method=POST&_body={본문} — 본문이 x-www-form-urlencoded면 Worker가 Content-Type 자동 지정
//   요청 자체는 GET으로 보냄 (Worker는 request.method를 OPTIONS 판별에만 사용)
async function _proxyPostJson(url, body = '', timeout = 9000) {
  const base = (typeof CORS_PROXY_URL !== 'undefined'
    ? CORS_PROXY_URL
    : 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url=');
  let encoded;
  try { encoded = encodeURIComponent(decodeURIComponent(url)); }
  catch(e) { encoded = encodeURIComponent(url); }

  const target = base + encoded + '&_method=POST'
    + (body ? '&_body=' + encodeURIComponent(body) : '');

  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(target, {
      signal: ctrl.signal,
      headers: {
        'X-NovelEPUB-Token': (typeof _PROXY_TOKEN !== 'undefined' ? _PROXY_TOKEN : 'novelepub-secure-token'),
        'Cache-Control': 'no-cache',
      },
    });
    if(!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ★ Phase 24: 노벨피아 — /proc/search_all·/search/novel 은 이제 결과를 AJAX로 그려서
//   HTML에는 메뉴·배너 이미지만 남음 (기존 어댑터가 none_user.png·메뉴 SVG를 '표지'로 6건 반환 →
//   결과 3건 이상으로 집계되어 웹 폴백까지 막던 원인)
//   → 사이트 자체 검색 모달이 쓰는 POST /proc/novelsearch/{검색어} JSON 사용
//   응답: data.search_result[] { novel_name, novel_thumb, novel_thumb_all('/imagebox/cover/…_ori.file') }
//   ★ Phase 55: 파싱은 parseNovelpiaSearch(책 정보와 공용), 이미지 주소는 _bookImageUrl(weserv — CDN 핫링크 차단 우회)
async function fetchNovelpiaCover(q) {
  try {
    return (await fetchNovelpiaBooks(q)).filter(it => it.image).slice(0, 6).map(it => ({ ...it, image: _bookImageUrl(it) }));
  } catch(e) {
    console.warn('[fetchNovelpiaCover] 실패:', e?.message);
    return [];
  }
}

async function fetchWebFallbackCovers(q) {
  const items = [];
  const seen = new Set();
  
  try {
    const html = await proxyFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q + ' 소설 표지')}`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if(doc.querySelectorAll('img[src]').length) {
      doc.querySelectorAll('img[src]').forEach(img => {
        const src = img.getAttribute('src') || '';
        if(!seen.has(src) && isValidImg(src) && !src.includes('bing.com/th')) {
          seen.add(src);
          items.push({ title: img.alt || q, image: src });
        }
      });
    }
    if(items.length) return items.slice(0, 12);
  } catch(e){}

  try {
    const html = await proxyFetch(`https://search.naver.com/search.naver?where=image&query=${encodeURIComponent(q + ' 소설 표지')}&sm=tab_srt&sort=0`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const txt = doc.documentElement.innerHTML;
    const matches = txt.match(/"originalUrl":"([^"]+)"/g);
    if(matches) {
      matches.forEach(m => {
        const u = m.match(/"originalUrl":"([^"]+)"/)[1];
        if(!seen.has(u) && isValidImg(u)) {
          seen.add(u);
          items.push({ title: q, image: u });
        }
      });
    }
  } catch(e){}

  return items.slice(0, 12);
}

// ── 결과 아이템 화면 렌더링 ──
function renderCoverSearchResults(items) {
  // ★ ID 교정: index.html 실제 결과 컨테이너 ID = 'coverModalBody'
  const grid = document.getElementById('coverModalBody');
  if(!grid) return;
  grid.replaceChildren(); // GC 친화적 초기화

  const infoMode = _isInfoMode();
  items.forEach((item, idx) => {
    if(!item.image && !infoMode) return;   // 책 정보 찾기에서는 표지 없는 작품도 고를 수 있음

    // ★ weserv URL 일원화: 화면 표시 + 클릭 다운로드 동일 URL
    const rawUrl = !item.image ? '' : item.image.startsWith('//') ? 'https:' + item.image : item.image;
    const weservUrl = 'https://images.weserv.nl/?url=' + encodeURIComponent(rawUrl)
      + '&output=jpg&q=92';
    const thumbUrl = (rawUrl.startsWith('https://images.weserv.nl')
                   || rawUrl.startsWith('data:')
                   || rawUrl.startsWith('blob:'))
      ? rawUrl
      : weservUrl;

    const card = document.createElement('div');
    card.className = 'cover-search-card';
    card.dataset.bookIdx = idx;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    // ★ 카드 레이아웃 고정: flex column + 너비 고정으로 격자 붕괴 방지
    card.classList.add('js-coversearch-card');

    // ★ 이미지 크기 고정: 표지 표준 1:1.43 배율 (120×171px)
    // object-fit:cover → 종횡비 무관하게 잘라맞춤, 크기 불일치로 인한 UI 붕괴 방지
    const img = document.createElement('img');
    img.alt   = item.image ? item.title : '';   // 표지 없는 작품은 빈 칸
    img.loading = 'lazy';
    img.classList.add('js-coversearch-img');
    if(item.image) img.src = thumbUrl;
    img.onerror = function(){
      if(!this.dataset.fallback){
        this.dataset.fallback = '1';
        this.src = proxyImgUrl(rawUrl);
      }
    };

    const info = document.createElement('div');
    info.classList.add('js-coversearch-info');

    const titleDiv = document.createElement('div');
    titleDiv.className = 'cover-search-card-title';
    titleDiv.classList.add('js-coversearch-titleDiv');
    titleDiv.textContent = item.title;  // textContent: XSS 방어

    info.appendChild(titleDiv);
    // ★ Phase 55: 같은 제목을 가려내게 작가·장르·출처 표시
    const metaText = [item.author, (item.genres || []).slice(0, 2).join('·'), item.source].filter(Boolean).join(' · ');
    if(metaText){
      const metaDiv = document.createElement('div');
      metaDiv.className = 'cover-search-card-meta';
      metaDiv.textContent = metaText;
      info.appendChild(metaDiv);
    }
    card.appendChild(img);
    card.appendChild(info);

    // ★ hover·선택 테두리 강조는 style.css(.js-coversearch-card:hover / .selected)가 담당 — Phase 32

    // ★ 클릭: thumbUrl(weserv) 전달 → _fetchImgBlob 1순위에서 즉시 성공
    card.addEventListener('click', () => {
      grid.querySelectorAll('.cover-search-card')
          .forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      if(_coverModalMode === 'batchinfo'){ const ref = _searchAbortCtrl; loadBookInfo(item).then(it => { if(ref?.signal.aborted) return; closeCoverSearchModal(); window.setBatchPickedBook?.(it); }); return; }
      if(infoMode){ _applyPickedBook(item).then(closeCoverSearchModal); return; }
      // 표지를 고르면 책 정보도 함께 — 일괄 변환은 지금 표지를 찾던 파일에만
      if(item.source && item.author){
        if(_coverModalMode === 'batch') window.setBatchBookInfo?.(item, loadBookInfo(item));
        else _applyPickedBook(item);
      }
      selectSearchedCover(thumbUrl);
    });
    card.addEventListener('keydown', e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); card.click(); } });

    grid.appendChild(card);
  });
}

// ── 최종 선택 및 수집 데이터 유기적 전달 ──
async function selectSearchedCover(imgUrl) {
  let _loadingDismiss = null;
  if(typeof Toast.info === 'function' && Toast.info.length >= 2) {
    _loadingDismiss = Toast.info('선택한 표지를 다운로드 및 크롭 가공하는 중입니다...');
  } else {
    Toast.info('선택한 표지를 다운로드 및 크롭 가공하는 중입니다...');
  }
  try {
    const blob = await centerCropToBlob(imgUrl);
    if(typeof _loadingDismiss === 'function') _loadingDismiss();

    const fileObj = new File([blob], 'cover.jpg', { type: 'image/jpeg' });

    if(_coverModalMode === 'convert') {
      // ── convert 탭: #coverThumb의 구형 Blob URL 명시적 해제 후 새 표지 적용 ──
      // window.setCoverFile은 미정의 심볼 → handleCover([])/S.coverFile 직접 경로로 폴백
      const thumb = document.getElementById('coverThumb');
      if(thumb){
        // ★ 3단계: 기존 Blob URL 명시적 해제 — 메모리 누수 방지
        const prevImg = thumb.querySelector('img[data-blob-url]');
        if(prevImg && prevImg.dataset.blobUrl){
          URL.revokeObjectURL(prevImg.dataset.blobUrl);
        }
      }
      if(typeof window.setCoverFile === 'function'){
        // convert.js에서 노출된 경우 사용
        window.setCoverFile(fileObj);
      } else if(typeof handleCover === 'function'){
        // ★ 구조적 수정: handleCover 직접 호출로 S.coverFile + coverThumb + coverDz 동기화
        handleCover([fileObj]);
      } else {
        // 최후 폴백: 상태만 직접 설정
        if(typeof S !== 'undefined') S.coverFile = fileObj;
        const objUrl = URL.createObjectURL(fileObj);
        if(thumb){
          thumb.innerHTML = '';
          const img = document.createElement('img');
          img.src = objUrl;
          img.alt = '표지 미리보기';
          img.dataset.blobUrl = objUrl;
          thumb.appendChild(img);
        }
        document.getElementById('coverDz')?.classList.add('ok');
        const coverName = document.getElementById('coverName');
        if(coverName) coverName.textContent = '검색 표지 적용';
      }
    } else {
      // ── batch 탭 경로 ──
      if(typeof window.setBatchSelectedCover === 'function') {
        window.setBatchSelectedCover(fileObj, imgUrl);
      } else {
        // ★ S.batch undefined TypeError 방어 가드
        if(typeof S !== 'undefined'){
          S.batch = S.batch || {};
          S.batch.coverMap = S.batch.coverMap || {};
          S.batch.coverMap['selected'] = fileObj;
        }
        Toast.success('일괄 변환 타깃 표지 등록 완료');
      }
    }

    closeCoverSearchModal();
    Toast.success('표지가 성공적으로 반영되었습니다.');

  } catch(err) {
    if(typeof _loadingDismiss === 'function') _loadingDismiss();
    console.error('[selectSearchedCover]', err);
    // ★ 3단계: RecoverableError 분기 — 전체 스크립트 프리징 없이 Toast로 안전 우회
    if(typeof RecoverableError !== 'undefined' && err instanceof RecoverableError){
      Toast.warn('표지 처리 중 복구 가능한 오류: ' + err.message);
    } else {
      Toast.error(err.message || '표지 수집 중 예외 가드가 작동했습니다.');
    }
  }
}

// ── 🌐 인프라 동기화 전용 proxyFetch 통합 리팩토링 ──
// ★ 3단계: try-catch 강화 — 네트워크 에러/CORS 차단 시 전체 스크립트 프리징 방지
async function proxyFetch(url, timeout = 9000) {
  // 1순위: core.js의 전역 proxyGet 인프라 경유
  // — core.js proxyGet이 Failover·토큰·타임아웃·이중?url= 방지 모두 처리함
  if (typeof window.proxyGet === 'function') {
    try {
      return await window.proxyGet(url, timeout);
    } catch(e) {
      // proxyGet 자체가 RecoverableError를 던지는 경우 그대로 전파
      if(typeof RecoverableError !== 'undefined' && e instanceof RecoverableError) throw e;
      // 그 외 오류는 폴백 레이어로 계속 진행
      console.warn('[proxyFetch] proxyGet 실패, 직접 폴백 시도:', e.message);
    }
  }

  // 2순위: 직접 폴백 — 이중 ?url= 방지 + AbortController 타임아웃
  // ★ BUG-15 확인: CORS_PROXY_URL 자체가 '?url='로 끝나므로 추가 ?url= 절대 붙이지 않음
  const _proxyBase = (typeof CORS_PROXY_URL !== 'undefined'
    ? CORS_PROXY_URL
    : 'https://icy-frog-a6c0.tlsxo213.workers.dev/?url=');

  // ★ URL 안전 인코딩 — 특수문자·유니코드 완전 처리 (이중 인코딩 방지)
  let _encodedUrl;
  try { _encodedUrl = encodeURIComponent(decodeURIComponent(url)); }
  catch(e) { _encodedUrl = encodeURIComponent(url); }

  const target = _proxyBase + _encodedUrl;

  // ★ AbortController 기반 타임아웃 가드
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);

  try {
    const res = await fetch(target, {
      signal: ctrl.signal,
      headers: {
        'X-NovelEPUB-Token': (typeof _PROXY_TOKEN !== 'undefined'
          ? _PROXY_TOKEN
          : 'novelepub-secure-token'),
        'Cache-Control': 'no-cache',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
      },
    });
    clearTimeout(timer);
    if(!res.ok){
      // ★ 4xx는 RecoverableError로 Toast 표시, 5xx는 일반 Error로 throw
      const statusMsg = `HTTP ${res.status}`;
      if(res.status >= 400 && res.status < 500){
        throw typeof RecoverableError !== 'undefined'
          ? new RecoverableError(`[CORS Proxy ${statusMsg}] ${url.slice(0,60)}`, { context: 'proxyFetch' })
          : new Error(statusMsg);
      }
      throw new Error(statusMsg);
    }
    return await res.text();
  } catch(e) {
    clearTimeout(timer);
    if(e.name === 'AbortError'){
      const timeoutErr = typeof RecoverableError !== 'undefined'
        ? new RecoverableError(`[Proxy Timeout] ${timeout}ms 초과 — ${url.slice(0,50)}`, { context: 'proxyFetch' })
        : new Error('Proxy timeout');
      throw timeoutErr;
    }
    throw e;
  }
}

// ══════════════════════════════════════════
// ★ window 명시적 노출
// const 스코프 문제 원천 차단 + ui-state.js EventDelegate 호출 이름과 100% 일치
// index.html data-action 매핑:
//   data-action="openCoverModal"   → openCoverModal()
//   data-action="closeCoverModal"  → closeCoverModal()
//   data-action="runCoverSearch"   → runCoverSearch()
//   data-action="abortCoverSearch" → abortCoverSearch()
// ══════════════════════════════════════════

// EventDelegate에서 호출하는 이름으로 노출
window.openCoverModal      = (mode) => openCoverSearchModal(mode || 'convert');
window.closeCoverModal     = closeCoverSearchModal;
window.runCoverSearch      = runCoverSearch;
window.abortCoverSearch    = () => { if(_searchAbortCtrl){ _searchAbortCtrl.abort(); _searchAbortCtrl=null; } };

// 기존 이름도 유지 (하위 호환)
window.openCoverSearchModal  = openCoverSearchModal;
window.closeCoverSearchModal = closeCoverSearchModal;
