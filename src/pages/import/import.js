'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let sources = [];
  let installed = new Set();

  const current = () => {
    const [b, p] = String($('#src').value || '').split('|');
    return { browser: b, profile: p, name: (sources.find((s) => s.id === b) || {}).name || '' };
  };
  const say = (step, text, bad) => {
    const m = $(`#${step} .msg`) || $(`#${step}`).querySelector('.msg');
    m.textContent = text;
    m.classList.toggle('bad', !!bad);
  };
  const done = (step) => $(`#${step}`).classList.add('done');

  async function loadExtensions() {
    const list = await api.invoke('migrate-extensions', current());
    const box = $('#ext-list');
    if (!list || !list.length) { box.innerHTML = ''; say('s-ext', T('mig.extNone')); $('#ext-go').disabled = true; return; }
    say('s-ext', '');
    box.innerHTML = list.map((e) => {
      const have = installed.has(e.id);
      const ic = e.icon ? `<img src="${esc(e.icon)}" alt="">` : '<i class="ph"></i>';
      return `<label class="ext${have ? ' have' : ''}" title="${esc(have ? T('mig.extHave') : e.name)}"><input type="checkbox" value="${esc(e.id)}"${have ? ' disabled' : ' checked'}>${ic}<span>${esc(e.name)}</span></label>`;
    }).join('');
    syncExtButton();
  }
  const picked = () => [...document.querySelectorAll('#ext-list input:checked:not(:disabled)')].map((i) => i.value);
  const syncExtButton = () => {
    const n = picked().length;
    $('#ext-go').disabled = !n;
    $('#ext-go').textContent = n ? T('mig.extInstallN', { n }) : T('mig.extInstall');
  };

  async function init() {
    sources = await api.invoke('migrate-sources') || [];
    if (!sources.length) { $('#none').hidden = false; return; }
    const opts = [];
    for (const s of sources) for (const p of s.profiles) opts.push(`<option value="${esc(s.id)}|${esc(p.dir)}">${esc(s.profiles.length > 1 ? `${s.name} — ${p.name}` : s.name)}</option>`);
    $('#src').innerHTML = opts.join('');
    $('#from').hidden = false;
    $('#steps').hidden = false;
    const ext = await api.invoke('extensions');
    installed = new Set(((ext && ext.list) || []).map((e) => e.id));
    loadExtensions();
  }

  $('#src').addEventListener('change', () => {
    document.querySelectorAll('.step').forEach((s) => s.classList.remove('done'));
    document.querySelectorAll('.step .msg').forEach((m) => { m.textContent = ''; });
    loadExtensions();
  });

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-go]');
    if (!b || b.disabled) return;
    const what = b.dataset.go;
    const src = current();
    if (what === 'bookmarks') {
      b.disabled = true;
      const r = await api.invoke('migrate-bookmarks', src);
      b.disabled = false;
      if (r && r.ok) { say('s-bm', T('mig.bmDone', { n: r.count })); done('s-bm'); } else say('s-bm', T('mig.failed'), true);
    } else if (what === 'history') {
      b.disabled = true;
      say('s-hist', T('mig.working'));
      const r = await api.invoke('migrate-history', src);
      b.disabled = false;
      if (r && r.ok) { say('s-hist', T('mig.histDone', { n: r.read })); done('s-hist'); } else say('s-hist', T('mig.histFailed'), true);
    } else if (what === 'passwords') {
      $('#pw-how').hidden = false;
      $('#pw-cancel').hidden = false;
      b.disabled = true;
      say('s-pw', T('mig.pwWaiting', { name: src.name }));
      const r = await api.invoke('migrate-passwords', src);
      b.disabled = false;
      $('#pw-cancel').hidden = true;
      if (r && r.ok) {
        say('s-pw', T(r.removed ? 'mig.pwDone' : 'mig.pwDoneKept', { n: (r.added || 0) + (r.updated || 0), file: r.file || '' }));
        done('s-pw');
        $('#pw-how').hidden = true;
      } else if (r && r.reason === 'no-browser') say('s-pw', T('mig.pwNoBrowser', { name: src.name }), true);
      else if (r && r.reason === 'cancelled') say('s-pw', '');
      else say('s-pw', T('mig.failed'), true);
    }
  });

  $('#pw-cancel').addEventListener('click', () => api.invoke('migrate-passwords-cancel'));
  $('#pw-pick').addEventListener('click', async () => {
    const r = await api.invoke('migrate-passwords-pick');
    if (!r) return;
    if (r.ok) { say('s-pw', T('mig.pwPicked', { n: (r.added || 0) + (r.updated || 0) })); done('s-pw'); } else say('s-pw', T('mig.pwBadFile'), true);
  });

  $('#ext-list').addEventListener('change', syncExtButton);
  $('#ext-go').addEventListener('click', async () => {
    const ids = picked();
    if (!ids.length) return;
    $('#ext-go').disabled = true;
    say('s-ext', T('mig.extWorking', { n: ids.length }));
    const r = await api.invoke('migrate-ext-install', { ...current(), ids });
    for (const id of (r && r.ok) || []) installed.add(id);
    await loadExtensions();
    const failed = (r && r.failed && r.failed.length) || 0;
    say('s-ext', failed ? T('mig.extSomeFailed', { n: (r.ok || []).length, f: failed }) : T('mig.extDone', { n: (r && r.ok || []).length }), !!failed);
    if (!failed) done('s-ext');
  });

  init();
})();
