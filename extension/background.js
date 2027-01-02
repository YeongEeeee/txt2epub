// NovelEPUB 책 정보 도우미 — 검색 결과의 책 정보만 앱에 돌려줌
//   · 노벨피아: 이 브라우저의 로그인 상태로 검색 (비밀번호·쿠키를 읽거나 보내지 않음)
//   · 조아라: 검색 화면을 뒤쪽 탭에 열어 화면에 보이는 내용을 읽음
'use strict';

const APP_ORIGIN = 'https://novel2epub.pages.dev';
const GAP_MS = 1500;          // 같은 사이트에 잇따라 묻는 간격
const TAB_IDLE_MS = 20000;    // 조아라 탭을 쓰지 않으면 닫음
const wait = ms => new Promise(r => setTimeout(r, ms));

// 사이트마다 한 번에 하나씩
const turns = {};
function inTurn(site, fn) {
  const p = (turns[site] || Promise.resolve()).then(fn);
  turns[site] = p.then(() => {}, () => {}).then(() => wait(GAP_MS));
  return p;
}

// ── 노벨피아 ──
async function novelpiaOnce(q) {
  const u = new URL('https://novelpia.com/proc/novel');
  Object.entries({ cmd: 'novel_search', page: 1, rows: 30, search_type: 'all', search_val: q, novel_type: '', start_count_book: '', end_count_book: '',
    novel_age: '', start_days: '', sort_col: 'last_viewdate', novel_genre: '', block_out: 0, block_stop: 0, is_contest: 0, is_complete: '', is_challenge: 0, list_display: 'list',
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json();
  if (!Array.isArray(j?.list)) throw new Error('모르는 응답');
  return { list: j.list.map(n => ({ novel_no: n.novel_no, novel_name: n.novel_name, writer_nick: n.writer_nick, novel_genre: n.novel_genre,
    novel_story: n.novel_story, novel_age: n.novel_age, novel_thumb_all: n.novel_thumb_all })) };
}
async function searchNovelpia(q) {
  try { return await novelpiaOnce(q); }
  catch (e) { await wait(3000); return novelpiaOnce(q); }   // 사이트가 가끔 502·504를 냄 — 한 번 더
}

// ── 조아라 ──
let joaraTab = null, joaraTimer = null;
function joaraUrl(q) {
  const u = new URL('https://www.joara.com/search');
  Object.entries({ target: 'subject', age_constrict: 'all', store: 'all', category: 0, orderby: 'score', word: q, search: '' }).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.href.replace(/\+/g, '%20');
}
async function openJoara(url) {
  if (joaraTab != null) {
    try { await chrome.tabs.update(joaraTab, { url }); return joaraTab; } catch (e) { joaraTab = null; }   // 사용자가 닫음
  }
  joaraTab = (await chrome.tabs.create({ url, active: false })).id;
  return joaraTab;
}
// 조아라 페이지 안에서 실행 — 아직 그리는 중이면 null
function readJoaraPage(q) {
  const text = el => (el?.textContent || '').trim();
  if ((document.querySelector('#topSearch')?.value || '').trim() !== q) return null;
  if (!document.querySelector('li.active [data-tab="subject"]')) return null;
  const none = !!document.querySelector('.no-search-box');   // 결과 0건 — 아래 목록은 추천 작품
  const cards = none ? [] : [...document.querySelectorAll('.sub-book-item')].slice(0, 20);
  if (!none && !cards.length) return null;
  return {
    login: /성인 작품까지 보고 싶다면/.test(document.body.innerText || ''),
    list: cards.map(c => ({
      title: text(c.querySelector('.tit')), author: text(c.querySelector('.nickname')), desc: text(c.querySelector('.introduce')),
      category: text([...c.querySelectorAll('.info span')].find(s => !s.classList.contains('free'))),
      keywords: [...c.querySelectorAll('.keyword-list button')].map(text), image: c.querySelector('.bookImg img')?.src || '',
    })),
  };
}
async function searchJoara(q) {
  clearTimeout(joaraTimer);
  try {
    const tabId = await openJoara(joaraUrl(q));
    let last = '';
    for (const end = Date.now() + 15000; Date.now() < end;) {
      await wait(400);
      let r = null;
      try { r = (await chrome.scripting.executeScript({ target: { tabId }, func: readJoaraPage, args: [q] }))[0]?.result; }
      catch (e) { if (!(await chrome.tabs.get(tabId).catch(() => null))) { joaraTab = null; throw new Error('조아라 탭이 닫혔어요'); } }   // 그 밖에는 페이지를 바꾸는 중
      if (!r) continue;
      const now = JSON.stringify(r.list);
      if (now === last) return r;   // 두 번 같으면 다 그린 것
      last = now;
    }
    throw new Error('조아라 검색 화면을 읽지 못했어요');
  } finally {
    joaraTimer = setTimeout(() => { if (joaraTab != null) chrome.tabs.remove(joaraTab).catch(() => {}); joaraTab = null; }, TAB_IDLE_MS);
  }
}

const SITES = { novelpia: searchNovelpia, joara: searchJoara };
chrome.runtime.onMessage.addListener((m, sender, send) => {
  const q = String(m?.q || '').replace(/\s+/g, ' ').trim().slice(0, 100), fn = Object.hasOwn(SITES, m?.site) ? SITES[m.site] : null;
  if (sender.id !== chrome.runtime.id || sender.origin !== APP_ORIGIN || m?.op !== 'search' || !fn || !q) return false;
  inTurn(m.site, () => fn(q)).then(data => send({ data }), e => send({ error: e?.message || '알 수 없는 오류' }));
  return true;   // 나중에 답함
});
