'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  const host = (o) => { try { return new URL(o).host.replace(/^www\./, ''); } catch { return o; } };

  let data = { entries: [], never: [], available: true };
  let leaked = null; // Set of ids after a check
  let filter = 'all';
  const shown = new Map(); // id -> revealed password
  let editing = null;

  const msg = (key, vars, bad = false) => { $('#msg').textContent = key ? T(key, vars) : ''; $('#msg').classList.toggle('bad', bad); };

  function matches(e) {
    const q = $('#q').value.trim().toLowerCase();
    if (q && !(e.origin.toLowerCase().includes(q) || e.username.toLowerCase().includes(q))) return false;
    if (filter === 'weak') return e.weak;
    if (filter === 'reused') return e.reused;
    if (filter === 'leaked') return !!(leaked && leaked.has(e.id));
    return true;
  }

  function row(e) {
    const tags = [
      leaked && leaked.has(e.id) ? `<span class="tag bad">${T.html('pw.tLeaked')}</span>` : '',
      e.weak ? `<span class="tag warn">${T.html('pw.tWeak')}</span>` : '',
      e.reused ? `<span class="tag warn">${T.html('pw.tReused')}</span>` : '',
    ].join('');
    if (editing === e.id) {
      return `<div class="entry editing" data-id="${e.id}"><span class="ico">${icon('key')}</span>
        <div class="site"><a href="${esc(e.origin)}/" target="_blank">${esc(host(e.origin))}</a></div>
        <input class="e-user" value="${esc(e.username)}" aria-label="${T.html('pw.username')}" spellcheck="false" autocomplete="off">
        <input class="e-pass" type="text" value="${esc(shown.get(e.id) || '')}" aria-label="${T.html('pw.password')}" spellcheck="false" autocomplete="off">
        <div class="acts"><button class="btn sm" data-a="cancel">${T.html('pw.cancel')}</button><button class="btn sm primary" data-a="store">${T.html('pw.save')}</button></div></div>`;
    }
    const secret = shown.has(e.id) ? esc(shown.get(e.id)) : '••••••••••';
    const btn = (a, ic, key) => `<button class="icon-btn" data-a="${a}" title="${T.html(key)}" aria-label="${T.html(key)}">${icon(ic)}</button>`;
    return `<div class="entry" data-id="${e.id}"><span class="ico">${icon('key')}</span>
      <div class="site"><a href="${esc(e.origin)}/" target="_blank" title="${esc(e.origin)}">${esc(host(e.origin))}</a>${tags ? `<div class="tags">${tags}</div>` : ''}</div>
      <span class="user" title="${esc(e.username)}">${e.username ? esc(e.username) : `<i>${T.html('pw.noUser')}</i>`}</span>
      <span class="secret">${secret}</span>
      <div class="acts">${btn('reveal', shown.has(e.id) ? 'eyeOff' : 'eye', shown.has(e.id) ? 'pw.hide' : 'pw.show')}${btn('copy', 'copy', 'pw.copy')}${btn('edit', 'pencil', 'pw.edit')}${btn('remove', 'trash', 'pw.remove')}</div></div>`;
  }

  function draw() {
    const all = data.entries;
    $('#n-all').textContent = all.length;
    $('#n-weak').textContent = all.filter((e) => e.weak).length;
    $('#n-reused').textContent = all.filter((e) => e.reused).length;
    $('#f-leaked').hidden = !leaked;
    $('#n-leaked').textContent = leaked ? leaked.size : '';
    for (const b of document.querySelectorAll('.chip-f')) b.setAttribute('aria-checked', String(b.dataset.f === filter));
    $('#export').disabled = !all.length;
    $('#check').disabled = !all.length;
    const items = all.filter(matches);
    $('#list').innerHTML = items.length ? items.map(row).join('')
      : `<div class="empty">${T.html(!data.available ? 'pw.unavailable' : all.length ? 'pw.noResults' : 'pw.empty')}</div>`;
    $('#never-sec').hidden = !data.never.length;
    $('#never').innerHTML = data.never.map((o) => `<div class="never" data-origin="${esc(o)}"><span>${esc(host(o))}</span><button class="icon-btn" data-a="unnever" title="${T.html('pw.remove')}" aria-label="${T.html('pw.remove')}">${icon('x')}</button></div>`).join('');
    const ed = $('.entry.editing .e-user');
    if (ed && document.activeElement === document.body) ed.focus();
  }

  async function load() {
    data = await api.invoke('pw-list');
    draw();
  }

  $('#list').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-a]');
    if (!b) return;
    const el = b.closest('.entry');
    const id = Number(el.dataset.id);
    const a = b.dataset.a;
    if (a === 'reveal') {
      if (shown.has(id)) shown.delete(id); else shown.set(id, await api.invoke('pw-reveal', id));
      draw();
    } else if (a === 'copy') { await api.invoke('pw-copy', id); msg('pw.copied'); } else if (a === 'edit') {
      if (!shown.has(id)) shown.set(id, await api.invoke('pw-reveal', id));
      editing = id; draw();
      const u = $('.entry.editing .e-user'); if (u) u.focus();
    } else if (a === 'cancel') { editing = null; draw(); } else if (a === 'store') {
      const ok = await api.invoke('pw-edit', { id, username: el.querySelector('.e-user').value.trim(), password: el.querySelector('.e-pass').value });
      if (!ok) { msg('pw.editFailed', null, true); return; }
      shown.delete(id); editing = null; msg('pw.saved'); await load();
    } else if (a === 'remove') {
      // two clicks: the first arms the button
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.classList.add('armed'); b.title = T('pw.removeConfirm'); msg('pw.removeConfirm'); return; }
      await api.invoke('pw-remove', id); shown.delete(id); msg('pw.removed'); await load();
    }
  });
  $('#list').addEventListener('keydown', (ev) => {
    if (!ev.target.closest('.entry.editing')) return;
    if (ev.key === 'Enter') { ev.preventDefault(); ev.target.closest('.entry').querySelector('[data-a="store"]').click(); }
    if (ev.key === 'Escape') { editing = null; draw(); }
  });
  $('#never').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-a="unnever"]');
    if (b) { await api.invoke('pw-unnever', b.closest('.never').dataset.origin); await load(); }
  });
  for (const b of document.querySelectorAll('.chip-f')) b.addEventListener('click', () => { filter = b.dataset.f; draw(); });
  $('#q').addEventListener('input', draw);

  $('#import').addEventListener('click', async () => {
    const r = await api.invoke('pw-import');
    if (!r) return;
    if (!r.ok) msg('pw.importBad', null, true);
    else msg('pw.imported', { added: r.added, updated: r.updated, skipped: r.skipped });
    await load();
  });
  $('#export').addEventListener('click', async () => {
    const r = await api.invoke('pw-export');
    if (r) msg('pw.exported', { file: r });
  });
  $('#check').addEventListener('click', async () => {
    $('#check').disabled = true;
    msg('pw.checking');
    try {
      const ids = await api.invoke('pw-check');
      leaked = new Set(ids);
      filter = leaked.size ? 'leaked' : filter;
      msg(leaked.size ? 'pw.checkBad' : 'pw.checkOk', { n: leaked.size }, leaked.size > 0);
    } catch { msg('pw.checkFailed', null, true); }
    draw();
  });

  api.on((name) => { if (name === 'passwords' && editing == null) load(); });
  load();
})();
