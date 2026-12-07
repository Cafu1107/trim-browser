'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  const tbody = $('#rows');
  const table = $('#table');
  const trs = new Map();   // pid -> <tr>
  let data = null;
  let sort = { by: 'mem', dir: -1 };
  let sleepKey = '';

  const mb = (b) => {
    const v = b / 1048576;
    return `${v.toLocaleString(T.lang, { maximumFractionDigits: v < 100 ? 1 : 0 })} MB`;
  };
  const pct = (v) => `${v.toLocaleString(T.lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, '') || u; } catch { return u || ''; } };
  const fav = (f, ic = 'globe') => (f ? `<img src="${esc(f)}" alt="">` : icon(ic));
  // Trim's own pages have no favicon or (while asleep) no title.
  const tabIcon = (t) => fav(t.favicon, t.url.startsWith('trim://tasks') ? 'activity' : t.url.startsWith('trim://') ? 'logo' : 'globe');
  const tabName = (t) => t.title || (t.url.startsWith('trim://newtab') ? T('ui.newTab') : host(t.url));
  const SERVICES = {
    network: ['task.network', 'globe'],
    audio: ['task.audio', 'volume'],
    storage: ['task.storage', 'folder'],
    media: ['task.media', 'volume'],
    decoder: ['task.decoder', 'code'],
  };

  // What a process is, in words: { name (for sorting), html, tabs (tab owners) }
  function describe(r) {
    const tabs = r.owners.filter((o) => o.kind === 'tab');
    const one = (ic, title, sub = '') => `<div class="who"><span class="ico">${ic}</span><span class="t">${esc(title)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</div>`;
    if (r.type === 'Browser') return { name: T('task.browser'), html: one(icon('logo'), T('task.browser')), tabs };
    if (r.type === 'GPU') return { name: T('task.gpu'), html: one(icon('cpu'), T('task.gpu')), tabs };
    if (r.type === 'Utility') {
      const [key, ic] = SERVICES[r.service] || ['task.utility', 'cpu'];
      return { name: T(key), html: one(icon(ic), T(key), SERVICES[r.service] ? '' : r.name), tabs };
    }
    if (tabs.length) {
      const shown = tabs.slice(0, 4).map((t) => {
        const chips = [
          t.private ? `<span class="chip priv">${T.html('task.private')}</span>` : '',
          data.windows > 1 ? `<span class="chip">${T.html('task.window', { n: t.window })}</span>` : '',
          t.active ? `<span class="chip on">${T.html('task.active')}</span>` : '',
          t.audible ? `<span class="chip">${T.html('task.audible')}</span>` : '',
        ].join('');
        return `<div class="who"><span class="ico">${tabIcon(t)}</span><button class="t" data-tab="${t.tabId}" title="${esc(t.url)}">${esc(tabName(t))}</button>${chips}</div>`;
      }).join('');
      const more = tabs.length > 4 ? `<div class="more-tabs">${T.html('task.moreTabs', { n: tabs.length - 4 })}</div>` : '';
      return { name: tabName(tabs[0]), html: shown + more, tabs };
    }
    const ui = r.owners.filter((o) => o.kind === 'ui');
    if (ui.length) {
      const sub = data.windows > 1 ? ui.map((o) => T('task.window', { n: o.window })).join(', ') : '';
      return { name: T('task.ui'), html: one(icon('window'), T('task.ui'), sub), tabs };
    }
    const dev = r.owners.find((o) => o.kind === 'devtools');
    if (dev) return { name: T('task.devtools'), html: one(icon('code'), T('task.devtools'), host(dev.url)), tabs };
    const pop = r.owners.find((o) => o.kind === 'popup');
    if (pop) return { name: pop.title || T('task.popup'), html: one(icon('window'), pop.title || T('task.popup'), host(pop.url)), tabs };
    if (r.type === 'Tab') return { name: T('task.spare'), html: one(icon('tab'), T('task.spare')), tabs };
    return { name: r.type, html: one(icon('cpu'), T('task.other'), r.type), tabs };
  }

  function actsHtml(tabs) {
    if (!tabs.length) return '';
    const canSleep = tabs.some((t) => !t.active && !t.audible);
    const ids = tabs.map((t) => t.tabId).join(',');
    return `<div class="acts">`
      + `<button class="icon-btn" data-act="sleep" data-ids="${ids}" title="${T.html(canSleep ? 'task.sleep' : 'task.cantSleep')}" aria-label="${T.html('task.sleep')}"${canSleep ? '' : ' disabled'}>${icon('moon')}</button>`
      + `<button class="icon-btn" data-act="close" data-ids="${ids}" title="${T.html(tabs.length > 1 ? 'task.closeAll' : 'task.close')}" aria-label="${T.html('task.close')}">${icon('x')}</button></div>`;
  }

  function makeRow() {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td class="c-name"></td><td class="num mem"><span class="v"></span><i class="bar"></i></td><td class="num cpu"></td><td class="num c-pid"></td><td class="c-acts"></td>';
    return tr;
  }
  const setHtml = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  // force: re-sort even under the pointer (the user just clicked a column header).
  function draw(force = false) {
    const rows = data.rows.map((r) => ({ ...r, d: describe(r) }));
    const max = Math.max(1, ...rows.map((r) => r.mem));
    const key = { name: (r) => r.d.name.toLocaleLowerCase(T.lang), mem: (r) => r.mem, cpu: (r) => r.cpu, pid: (r) => r.pid }[sort.by];
    rows.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.pid - b.pid;
    });

    const seen = new Set();
    for (const r of rows) {
      let tr = trs.get(r.pid);
      if (!tr) { tr = makeRow(); trs.set(r.pid, tr); tbody.appendChild(tr); }
      seen.add(r.pid);
      const [cName, cMem, cCpu, cPid, cActs] = tr.children;
      setHtml(cName, r.d.html);
      setText(cMem.firstChild, mb(r.mem));
      cMem.lastChild.style.setProperty('--p', (r.mem / max).toFixed(3));
      setText(cCpu, pct(r.cpu));
      cCpu.classList.toggle('hot', r.cpu >= 25);
      setText(cPid, String(r.pid));
      setHtml(cActs, actsHtml(r.d.tabs));
    }
    for (const [pid, tr] of trs) if (!seen.has(pid)) { tr.remove(); trs.delete(pid); }
    // Rows don't jump around under the pointer or keyboard focus; they re-sort when left alone.
    if (force || (!table.matches(':hover') && !table.contains(document.activeElement))) {
      rows.forEach((r, i) => { const tr = trs.get(r.pid); if (tbody.children[i] !== tr) tbody.insertBefore(tr, tbody.children[i] || null); });
    }

    for (const b of document.querySelectorAll('th button')) {
      if (b.dataset.sort === sort.by) b.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
      else b.removeAttribute('aria-sort');
    }

    const stat = (label, value) => `<span class="stat">${esc(label)} <b>${esc(value)}</b></span>`;
    setHtml($('#stats'), stat(T('task.colMemory'), mb(data.total.mem)) + stat(T('task.colCpu'), pct(data.total.cpu))
      + stat(T('task.processes'), String(data.rows.length)) + stat(T('task.tabs'), T('task.tabsValue', { open: data.tabs.open, sleeping: data.tabs.sleeping })));

    const sk = JSON.stringify(data.sleeping.map((t) => [t.tabId, t.title, t.favicon, t.window]));
    if (sk !== sleepKey) {
      sleepKey = sk;
      $('#sleeping-sec').hidden = !data.sleeping.length;
      $('#sleeping').innerHTML = data.sleeping.map((t) => `<div class="srow"><span class="ico">${tabIcon(t)}</span><button class="t" data-tab="${t.tabId}" title="${esc(t.url)}">${esc(tabName(t))}</button>`
        + `${t.private ? `<span class="chip priv">${T.html('task.private')}</span>` : ''}${data.windows > 1 ? `<span class="chip">${T.html('task.window', { n: t.window })}</span>` : ''}`
        + `<button class="btn sm" data-tab="${t.tabId}">${T.html('task.wake')}</button></div>`).join('');
    }
  }

  let busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      data = await api.invoke('tasks');
      draw();
    } finally {
      busy = false;
    }
  }

  function msg(text) {
    $('#msg').textContent = text;
    clearTimeout(msg.t);
    msg.t = setTimeout(() => { $('#msg').textContent = ''; }, 3500);
  }

  document.querySelector('thead').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    const by = b.dataset.sort;
    sort = sort.by === by ? { by, dir: -sort.dir } : { by, dir: by === 'name' || by === 'pid' ? 1 : -1 };
    if (data) draw(true);
  });

  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { await api.invoke('task-activate', Number(t.dataset.tab)); refresh(); return; }
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    const ids = a.dataset.ids.split(',').map(Number);
    if (a.dataset.act === 'sleep') {
      const n = await api.invoke('task-sleep', ids);
      msg(n ? T('task.slept', { n }) : T('task.sleptNone'));
    } else if (a.dataset.act === 'close') await api.invoke('task-close', ids);
    refresh();
  });
  document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe'); }, true);

  $('#sleep-all').addEventListener('click', async () => {
    const n = await api.invoke('task-sleep-all');
    msg(n ? T('task.slept', { n }) : T('task.sleptNone'));
    refresh();
  });

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 1000);
})();
