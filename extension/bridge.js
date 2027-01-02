// NovelEPUB 화면 ↔ 확장 프로그램 연결 — novel2epub.pages.dev에서만 실행 (manifest.json)
'use strict';
(() => {
  const reply = (id, body) => window.postMessage({ novelepub: 'from-ext', id, ...body }, location.origin);
  window.addEventListener('message', async e => {
    const m = e.data;
    if (e.source !== window || e.origin !== location.origin || m?.novelepub !== 'to-ext') return;
    try {
      const r = await chrome.runtime.sendMessage({ op: 'search', site: String(m.site || ''), q: String(m.q || '') });
      reply(m.id, r || { error: '확장 프로그램이 응답하지 않았어요' });
    } catch (err) {
      // 확장을 다시 불러오면 이 페이지의 연결은 끊김 — 새로고침해야 이어짐
      delete document.documentElement.dataset.novelepubExt;
      reply(m.id, { error: '확장 프로그램과 연결이 끊겼어요. 페이지를 새로고침해 주세요.' });
    }
  });
  // 앱은 이 표시로 설치 여부를 앎
  document.documentElement.dataset.novelepubExt = chrome.runtime.getManifest().version;
})();
