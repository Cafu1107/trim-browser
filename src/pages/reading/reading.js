'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const list = $('#list');
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let items = [];
  let q = '';
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };
  const when = (ts) => {
    const d = new Date(ts);
    const days = Math.round((Date.now() - ts) / 86400000);
    if (days < 1 && d.getDate() === new Date().getDate()) return d.toLocaleTimeString(T.lang, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(T.lang, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  };

  function row(e) {
    const ic = e.favicon ? `<img src="${esc(e.favicon)}" alt="">` : icon('globe');
    const mark = e.read ? T('rl.markUnread') : T('rl.markRead');
    return `<div class="item${e.read ? ' read' : ''}" data-id="${e.id}"><span class="ico">${ic}</span>`
      + `<span class="main"><a class="title" href="${esc(e.url)}" title="${esc(e.url)}">${esc(e.title)}</a><span class="host">${esc(host(e.url))}</span></span>`
      + `<span class="when">${esc(when(e.read ? e.readAt : e.added))}</span>`
      + `<button class="icon-btn mark" title="${esc(mark)}" aria-label="${esc(mark)}">${icon(e.read ? 'dot' : 'check')}</button>`
      + `<button class="icon-btn rm" title="${T.html('rl.remove')}" aria-label="${T.html('rl.remove')}">${icon('x')}</button></div>`;
  }

  function draw() {
    const match = (e) => !q || `${e.title} ${e.url}`.toLowerCase().includes(q);
    const unread = items.filter((e) => !e.read && match(e));
    const read = items.filter((e) => e.read && match(e));
    $('#clear-read').hidden = !items.some((e) => e.read);
    if (!unread.length && !read.length) {
      list.innerHTML = q ? `<div class="empty">${T.html('rl.noResults')}</div>`
        : `<div class="empty"><b>${T.html('rl.empty')}</b>${T.html('rl.emptyHow')}</div>`;
      return;
    }
    const group = (key, arr) => (arr.length ? `<section class="group"><h2>${T.html(key)}<span class="n">${arr.length}</span></h2><div class="card">${arr.map(row).join('')}</div></section>` : '');
    list.innerHTML = group('rl.unread', unread) + group('rl.read', read);
  }

  async function load() {
    items = await api.invoke('reading-list');
    draw();
  }

  $('#q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  list.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe'); }, true);
  list.addEventListener('click', async (e) => {
    const it = e.target.closest('.item');
    if (!it) return;
    const id = Number(it.dataset.id);
    const entry = items.find((x) => x.id === id);
    if (!entry) return;
    // opening an unread page marks it read (the link itself still navigates)
    if (e.target.closest('.title')) { if (!entry.read) api.invoke('reading-read', { id, read: true }); return; }
    if (e.target.closest('.mark')) await api.invoke('reading-read', { id, read: !entry.read });
    else if (e.target.closest('.rm')) await api.invoke('reading-remove', id);
    else return;
    load();
  });
  list.addEventListener('auxclick', (e) => {
    const a = e.target.closest('.title');
    if (!a || e.button !== 1) return;
    const id = Number(a.closest('.item').dataset.id);
    const entry = items.find((x) => x.id === id);
    if (entry && !entry.read) api.invoke('reading-read', { id, read: true });
  });
  $('#clear-read').addEventListener('click', async () => { await api.invoke('reading-clear-read'); load(); });
  // another window (or the menu) changed the list
  api.on((name) => { if (name === 'reading') load(); });

  load();
})();
