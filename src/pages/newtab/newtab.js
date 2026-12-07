'use strict';
(() => {
  const api = window.trim;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function greet() {
    const h = new Date().getHours();
    const g = T(h < 5 ? 'nt.night' : h < 12 ? 'nt.morning' : h < 18 ? 'nt.day' : h < 22 ? 'nt.evening' : 'nt.night');
    const date = new Date().toLocaleDateString(T.lang, { weekday: 'long', day: 'numeric', month: 'long' });
    $('#greet').textContent = `${g} · ${date}`;
    $('#clock').textContent = new Date().toLocaleTimeString(T.lang, { hour: '2-digit', minute: '2-digit' });
  }
  greet();
  setInterval(greet, 15_000);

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
    $('#sites').innerHTML = list.slice(0, 8).map((s) => {
      const name = s.title && s.title.length < 28 ? s.title : host(s.url);
      const letter = host(s.url).charAt(0).toUpperCase();
      const ico = s.favicon ? `<img src="${esc(s.favicon)}" alt="" data-letter="${esc(letter)}">` : esc(letter);
      return `<a class="site" href="${esc(s.url)}" title="${esc(s.url)}"><span class="site-ico">${ico}</span><span>${esc(name)}</span></a>`;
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
  api.on((name, data) => {
    if (name === 'settings') {
      applySettings(data, engines);
      api.invoke('stats').then((st) => renderStats(st, data));
    }
  });
})();
