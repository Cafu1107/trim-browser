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
  let site = ''; // only this site's pages ("More from this site")
  const siteOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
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
      + `<a class="title" href="${esc(e.url)}" title="${esc(tip)}">${esc(e.title || e.url)}</a>`
      + (site ? `<span class="host">${esc(host(e.url))}</span>` : `<button class="host site-link" data-site="${esc(siteOf(e.url))}" title="${T.html('hist.siteMore')}">${esc(host(e.url))}</button>`)
      + `<button class="icon-btn rm" title="${T.html('hist.remove')}" aria-label="${T.html('hist.remove')}">${icon('x')}</button></div>`;
  }

  function draw() {
    $('#more').hidden = !more;
    $('#clear').hidden = !items.length || !!q || !!site;
    $('#site-bar').hidden = !site;
    if (site) { $('#site-name').textContent = site; if (!siteArmed) $('#site-del').textContent = T('hist.siteDelete'); $('#site-del').hidden = !items.length; }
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
    const r = await api.invoke('history-list', { q, site, before });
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
    timer = setTimeout(() => { q = e.target.value.trim(); load(true); drawOther(); }, 120);
  });

  list.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe'); }, true);
  function showSite(s) {
    site = s;
    siteArmed = false;
    clearTimeout(siteTimer);
    drawOther();
    window.scrollTo(0, 0);
    load(true);
  }
  let siteArmed = false;
  let siteTimer = 0;
  $('#site-x').addEventListener('click', () => showSite(''));
  $('#site-del').addEventListener('click', async () => {
    const btn = $('#site-del');
    if (!siteArmed) {
      siteArmed = true;
      btn.textContent = T('hist.clearConfirm');
      siteTimer = setTimeout(() => { siteArmed = false; btn.textContent = T('hist.siteDelete'); }, 4000);
      return;
    }
    clearTimeout(siteTimer);
    siteArmed = false;
    const n = await api.invoke('history-delete-site', site);
    $('#msg').textContent = T('hist.siteDeleted', { n, site });
    setTimeout(() => { $('#msg').textContent = ''; }, 4000);
    showSite('');
  });

  list.addEventListener('click', async (e) => {
    const s = e.target.closest('.site-link');
    if (s && s.dataset.site) { showSite(s.dataset.site); return; }
    const b = e.target.closest('.rm');
    if (!b) return;
    const url = b.closest('.item').dataset.url;
    await api.invoke('history-delete', [url]);
    items = items.filter((x) => x.url !== url);
    draw();
  });

  // ---------------------------------------------------------- other computers' tabs (sync)
  const SHOW = 6;
  let other = [];
  const opened = new Set(); // devices showing all their tabs
  const ago = (ts) => {
    const s = Math.round((ts - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat(T.lang, { numeric: 'auto' });
    const a = Math.abs(s);
    if (a < 45) return rtf.format(0, 'second');
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  };
  function drawOther() {
    const box = $('#other');
    const shown = q || site ? [] : other;
    box.hidden = !shown.length;
    $('#other-list').innerHTML = shown.map((d) => {
      const all = opened.has(d.device) || d.tabs.length <= SHOW + 1;
      const tabs = all ? d.tabs : d.tabs.slice(0, SHOW);
      return `<div class="card dev" data-device="${esc(d.device)}">`
        + `<div class="dev-head"><span class="ico">${icon('monitor')}</span><b>${esc(d.name || '—')}</b>`
        + `<span class="host">${esc(T('hist.tabsN', { n: d.tabs.length }))} · ${esc(ago(d.when))}</span><span class="grow"></span>`
        + `<button class="btn sm open-all">${T.html('hist.openAll')}</button></div>`
        + tabs.map((t) => `<div class="item tab"><span class="ico">${icon('globe')}</span>`
          + `<a class="title" href="${esc(t.url)}" title="${esc(t.url)}">${esc(t.title || t.url)}</a><span class="host">${esc(host(t.url))}</span></div>`).join('')
        + (all ? '' : `<button class="dev-more">${T.html('hist.more')} (${d.tabs.length - SHOW})</button>`)
        + '</div>';
    }).join('');
  }
  async function loadOther() {
    const r = await api.invoke('sync-tabs');
    other = Array.isArray(r) ? r : [];
    drawOther();
  }
  $('#other-list').addEventListener('click', (e) => {
    const dev = e.target.closest('.dev');
    if (!dev) return;
    const d = other.find((x) => x.device === dev.dataset.device);
    if (!d) return;
    if (e.target.closest('.dev-more')) { opened.add(d.device); drawOther(); }
    else if (e.target.closest('.open-all')) api.invoke('open-tabs', d.tabs);
  });
  if (api.on) api.on((name) => { if (name === 'sync') loadOther(); });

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
  loadOther();
})();
