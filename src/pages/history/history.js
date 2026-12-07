'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const list = $('#list');
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let items = [];
  let more = false;
  let q = '';
  let seq = 0;
  let loading = false;

  const startOfDay = (ts) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  function dayLabel(ts) {
    const d = new Date(ts);
    const thisYear = d.getFullYear() === new Date().getFullYear();
    const full = d.toLocaleDateString(T.lang, { weekday: 'long', day: 'numeric', month: 'long', ...(thisYear ? {} : { year: 'numeric' }) });
    const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86400000);
    if (days === 0) return `${T('hist.today')} · ${full}`;
    if (days === 1) return `${T('hist.yesterday')} · ${full}`;
    return full;
  }
  const time = (ts) => new Date(ts).toLocaleTimeString(T.lang, { hour: '2-digit', minute: '2-digit' });
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };

  function row(e) {
    const ic = e.favicon ? `<img src="${esc(e.favicon)}" alt="">` : icon('globe');
    const tip = e.visits > 1 ? `${e.url}\n${T('hist.visits', { n: e.visits })}` : e.url;
    return `<div class="item" data-url="${esc(e.url)}"><span class="time">${time(e.last)}</span><span class="ico">${ic}</span>`
      + `<a class="title" href="${esc(e.url)}" title="${esc(tip)}">${esc(e.title || e.url)}</a><span class="host">${esc(host(e.url))}</span>`
      + `<button class="icon-btn rm" title="${T.html('hist.remove')}" aria-label="${T.html('hist.remove')}">${icon('x')}</button></div>`;
  }

  function draw() {
    $('#more').hidden = !more;
    $('#clear').hidden = !items.length || !!q;
    if (!items.length) { list.innerHTML = `<div class="empty">${T.html(q ? 'hist.noResults' : 'hist.empty')}</div>`; return; }
    let html = '';
    let day = null;
    for (const e of items) {
      const k = startOfDay(e.last);
      if (k !== day) {
        if (day !== null) html += '</div></section>';
        day = k;
        html += `<section class="day"><h2>${esc(dayLabel(e.last))}</h2><div class="card">`;
      }
      html += row(e);
    }
    list.innerHTML = `${html}</div></section>`;
  }

  async function load(reset) {
    const s = ++seq;
    loading = true;
    const before = reset || !items.length ? undefined : items[items.length - 1].last;
    const r = await api.invoke('history-list', { q, before });
    if (s !== seq) return;
    loading = false;
    items = reset ? r.items : items.concat(r.items);
    more = r.more;
    $('#private-note').hidden = !r.private;
    draw();
  }

  let timer = null;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { q = e.target.value.trim(); load(true); }, 120);
  });

  list.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe'); }, true);
  list.addEventListener('click', async (e) => {
    const b = e.target.closest('.rm');
    if (!b) return;
    const url = b.closest('.item').dataset.url;
    await api.invoke('history-delete', [url]);
    items = items.filter((x) => x.url !== url);
    draw();
  });

  $('#more').addEventListener('click', () => load(false));
  new IntersectionObserver((entries) => {
    if (entries.some((x) => x.isIntersecting) && more && !loading) load(false);
  }, { rootMargin: '400px' }).observe($('#more').parentElement);

  // Two-step confirm instead of a blocking dialog.
  let armed = false;
  let armTimer = null;
  $('#clear').addEventListener('click', async () => {
    const btn = $('#clear');
    if (!armed) {
      armed = true;
      btn.textContent = T('hist.clearConfirm');
      armTimer = setTimeout(() => { armed = false; btn.textContent = T('hist.clearAll'); }, 4000);
      return;
    }
    clearTimeout(armTimer);
    armed = false;
    btn.textContent = T('hist.clearAll');
    await api.invoke('history-clear');
    $('#msg').textContent = T('hist.cleared');
    setTimeout(() => { $('#msg').textContent = ''; }, 3000);
    load(true);
  });

  $('#q').focus();
  load(true);
})();
