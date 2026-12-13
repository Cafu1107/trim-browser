'use strict';
(() => {
  const api = window.trim;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function tick() {
    const now = new Date();
    $('#date').textContent = now.toLocaleDateString(T.lang, { weekday: 'long', day: 'numeric', month: 'long' });
    $('#clock').textContent = now.toLocaleTimeString(T.lang, { hour: '2-digit', minute: '2-digit' });
  }
  tick();
  setInterval(tick, 15_000);

  function applySettings(s, engines) {
    document.body.classList.toggle('rich', s.newtabStyle === 'rich');
    document.body.classList.toggle('reduced', s.animations === 'reduced');
    const bg = s.newtabBg === 'image' && !s.newtabImage ? 'none' : s.newtabBg;
    for (const id of ['aurora', 'dusk', 'mesh', 'image']) document.body.classList.toggle(`fx-${id}`, bg === id);
    if (bg === 'image') document.body.style.setProperty('--bg-image', `url("/_bg?v=${Number(s.newtabImage.ver) || 0}")`);
    if (engines) $('#q').placeholder = T('nt.searchWith', { engine: engines[s.searchEngine] || 'Google' });
  }

  function host(url) {
    try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
  }

  function renderSites(list) {
    const items = (Array.isArray(list) ? list : []).slice(0, 8);
    $('#sites-empty').hidden = items.length > 0;
    $('#sites').innerHTML = items.map((s) => {
      const h = host(s.url);
      const name = s.title && s.title.trim() ? s.title.trim() : h;
      const letter = h.charAt(0).toUpperCase();
      const ico = s.favicon ? `<img src="${esc(s.favicon)}" alt="" data-letter="${esc(letter)}">` : esc(letter);
      const hostCol = name.toLowerCase() === h.toLowerCase() ? '' : `<span class="host">${esc(h)}</span>`;
      return `<a class="site" href="${esc(s.url)}" title="${esc(s.url)}"><span class="fav">${ico}</span><span class="name">${esc(name)}</span>${hostCol}</a>`;
    }).join('');
  }
  $('#sites').addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.replaceWith(document.createTextNode(e.target.dataset.letter || '•'));
  }, true);

  function renderStats(st, s) {
    if (s.newtabStyle !== 'rich' || !st) { $('#stats').textContent = ''; return; }
    const parts = [];
    if (s.blockTrackers) parts.push(T.html('nt.blocked', { n: `<b>${st.blockedTotal.toLocaleString(T.lang)}</b>` }));
    if (st.sleptTotal) parts.push(T.html('nt.slept', { n: `<b>${st.sleptTotal.toLocaleString(T.lang)}</b>` }));
    $('#stats').innerHTML = parts.join(' · ');
  }

  $('#search').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#q').value.trim();
    if (v) api.invoke('navigate', v);
  });

  if (!api) return;
  let engines = null;
  api.invoke('settings').then(({ settings, info, stats, private: priv }) => {
    engines = info.engines;
    if (priv) {
      document.body.classList.add('private');
      $('#private-note').hidden = false;
      document.title = T('nt.privateTitle');
    }
    applySettings(settings, engines);
    renderStats(stats, settings);
  });
  api.invoke('topsites').then(renderSites);

  // Reading list: the newest unread pages; opening one marks it read.
  let unread = [];
  function renderReading(list) {
    unread = (Array.isArray(list) ? list : []).filter((x) => !x.read);
    $('#reading').hidden = !unread.length || document.body.classList.contains('private');
    $('#rl-n').textContent = unread.length > 4 ? ` · ${T('nt.readingMore', { n: unread.length })}` : '';
    $('#rl-items').innerHTML = unread.slice(0, 4).map((x) => {
      const h = host(x.url);
      const letter = h.charAt(0).toUpperCase();
      const ico = x.favicon ? `<img src="${esc(x.favicon)}" alt="" data-letter="${esc(letter)}">` : esc(letter);
      return `<a class="site" href="${esc(x.url)}" title="${esc(x.url)}" data-id="${x.id}"><span class="fav">${ico}</span><span class="name">${esc(x.title || h)}</span><span class="host">${esc(h)}</span></a>`;
    }).join('');
  }
  const loadReading = () => api.invoke('reading-list').then(renderReading).catch(() => {});
  $('#rl-items').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-id]');
    if (a) api.invoke('reading-read', { id: Number(a.dataset.id), read: true });
  });
  $('#rl-items').addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.replaceWith(document.createTextNode(e.target.dataset.letter || '•'));
  }, true);
  loadReading();
  api.on((name, data) => {
    if (name === 'reading') loadReading();
    if (name === 'settings') {
      applySettings(data, engines);
      api.invoke('stats').then((st) => renderStats(st, data));
    }
  });
})();
