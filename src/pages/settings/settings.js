'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  let settings = null;
  let looks = null;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const THEME_NAMES = { system: 'theme.system', dark: 'theme.dark', light: 'theme.light', ocean: 'theme.ocean', forest: 'theme.forest', ember: 'theme.ember', sand: 'theme.sand' };
  const ACCENT_NAMES = { theme: 'theme.accentTheme', indigo: 'theme.indigo', sky: 'theme.sky', mint: 'theme.mint', violet: 'theme.violet', rose: 'theme.rose', amber: 'theme.amber' };
  const BG_NAMES = { none: 'set.bgNone', aurora: 'set.bgAurora', dusk: 'set.bgDusk', mesh: 'set.bgMesh', image: 'set.bgImage' };
  const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');

  // Theme cards, accent swatches and background tiles are drawn from the main process catalog.
  function renderLooks() {
    const s = settings;
    const th = looks.themes;
    const tile = (t) => `<i style="--b:${t.bg};--r:${t.r3};--a:${t.accent}"></i>`;
    $('#themes').innerHTML = Object.keys(THEME_NAMES).map((id) => {
      const prev = id === 'system' ? tile(th.light) + tile(th.dark) : tile(th[id]);
      return `<button class="theme-card" data-theme="${id}" role="radio" aria-checked="${s.theme === id}"><span class="tp">${prev}</span><span class="tn">${esc(T(THEME_NAMES[id]))}</span></button>`;
    }).join('');

    const custom = isHex(s.accent);
    $('#accents').innerHTML = Object.keys(ACCENT_NAMES).map((id) => {
      const name = esc(T(ACCENT_NAMES[id]));
      const style = looks.accents[id] ? ` style="--c:${looks.accents[id]}"` : '';
      return `<button class="sw${id === 'theme' ? ' sw-theme' : ''}" data-accent="${id}" role="radio" aria-checked="${s.accent === id}" title="${name}" aria-label="${name}"${style}>${id === 'theme' ? 'A' : ''}</button>`;
    }).join('') + `<label class="sw sw-custom${custom ? ' on' : ''}" role="radio" aria-checked="${custom}" title="${esc(T('theme.custom'))}"${custom ? ` style="--c:${s.accent}"` : ''}>`
      + `<input type="color" value="${custom ? s.accent : '#fb873d'}" aria-label="${esc(T('theme.custom'))}"></label>`;

    const hasImage = !!s.newtabImage;
    $('#bgs').innerHTML = Object.keys(BG_NAMES).filter((id) => id !== 'image' || hasImage).map((id) => {
      const style = id === 'image' ? ` style="--bg-image:url('trim://newtab/_bg?v=${Number(s.newtabImage.ver) || 0}')"` : '';
      return `<button class="bg-card" data-bg="${id}" role="radio" aria-checked="${s.newtabBg === id}"><span class="bp${id === 'none' ? '' : ` fx-${id}`}"${style}></span><span class="tn">${esc(T(BG_NAMES[id]))}</span></button>`;
    }).join('');
    $('#bg-remove').hidden = !hasImage;
  }

  function render() {
    const s = settings;
    if (looks) renderLooks();
    fields();
    document.body.classList.toggle('reduced', s.animations === 'reduced');
    for (const b of $$('.mode')) b.setAttribute('aria-checked', String(s.mode === b.dataset.mode));
    $('#mode-note').textContent = T(s.mode === 'custom' ? 'set.modeCustom' : 'set.modeNote');
    for (const el of $$('[data-key]')) {
      const v = s[el.dataset.key];
      if (el.classList.contains('switch')) el.setAttribute('aria-checked', String(!!v));
      else if (el.type === 'checkbox') el.checked = !!v;
      else if (el.classList.contains('seg')) for (const b of el.children) b.setAttribute('aria-checked', String(b.dataset.value === v));
      else if (el.tagName === 'SELECT') el.value = String(v);
    }
    if (startInfo) $('#tp-note').hidden = !!s.blockThirdPartyCookies === startInfo.thirdPartyBlocked;
    renderDrm(s);
    $('#battery-note').hidden = !(onBattery && s.batterySaver);
    $('#memory-note').hidden = !(lowMemory && s.tabSleepMinutes > 0);
    renderDownloadDir();
  }
  // Widevine's state under the protected video switch
  function renderDrm(s) {
    const el = $('#drm-note');
    const d = startInfo && startInfo.drm;
    if (!d || !s.protectedContent) { el.hidden = true; return; }
    const key = { ready: 'set.drmReady', loading: 'set.drmLoading', unsupported: 'set.drmUnsupported', error: 'set.drmError', missing: 'set.drmError' }[d.status];
    el.hidden = !key;
    if (key) el.textContent = T(key, { v: d.version || '' });
    el.classList.toggle('ok', d.status === 'ready');
  }
  // the folder in use (the default one is shown by its real path too)
  async function renderDownloadDir() {
    const custom = settings.downloadDir;
    $('#dl-dir-reset').hidden = !custom;
    const dir = await api.invoke('download-dir');
    $('#dl-dir').textContent = custom ? dir : T('set.dlDirDefault', { path: dir });
    $('#dl-dir').title = dir;
  }
  $('#dl-dir-pick').addEventListener('click', async () => {
    const s = await api.invoke('download-dir-pick');
    if (s) { settings = s; render(); }
  });
  $('#dl-dir-reset').addEventListener('click', () => set('downloadDir', ''));
  let onBattery = false;
  let lowMemory = false;
  let startInfo = null;

  const set = (key, value) => api.invoke('set', { key, value }).then((s) => { if (s) { settings = s; render(); } return !!s; });

  // Text settings (own search engine, start page): saved with the button or Enter, checked by main.
  function fields() {
    const s = settings;
    if (document.activeElement !== $('#custom-search')) $('#custom-search').value = s.customSearch || '';
    if (document.activeElement !== $('#home-page')) $('#home-page').value = s.homePage || '';
    // Choosing "your own" in the list before an address is saved just points at the field.
    const opt = $('#engine option[value="custom"]');
    if (opt) opt.textContent = s.customSearch ? T('set.engineCustomName', { host: hostOf(s.customSearch) }) : T('set.engineCustom');
  }
  const hostOf = (u) => { try { return new URL(u.replace('%s', 'x')).hostname.replace(/^www\./, ''); } catch { return u; } };
  function field(form, input, msg, key, fix) {
    $(form).addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = fix($(input).value.trim());
      const ok = await set(key, v);
      $(msg).textContent = ok ? T(v ? 'set.saved' : 'set.cleared') : T(key === 'customSearch' ? 'set.customSearchBad' : 'set.homePageBad');
      $(msg).classList.toggle('bad', !ok);
      if (ok && key === 'customSearch' && v) set('searchEngine', 'custom');
    });
    $(input).addEventListener('input', () => { $(msg).textContent = ''; });
  }
  const withScheme = (v) => (v && !/^[a-z]+:\/\//i.test(v) ? `https://${v}` : v);
  field('#custom-search-form', '#custom-search', '#custom-search-msg', 'customSearch', withScheme);
  field('#home-form', '#home-page', '#home-msg', 'homePage', withScheme);
  $('#engine').addEventListener('change', () => {
    if ($('#engine').value === 'custom' && !settings.customSearch) {
      $('#engine').value = settings.searchEngine;
      $('#custom-search').focus();
      $('#custom-search-msg').textContent = T('set.customSearchFirst');
    }
  });

  // Default browser (Windows): Trim registers itself and opens Settings > Default apps.
  function defaultState(d) {
    const btn = $('#default-btn');
    if (!d || !d.available) { $('#default-note').textContent = T('setup.defaultUnavailable'); btn.disabled = true; return; }
    $('#default-note').textContent = T(d.isDefault ? 'setup.defaultIs' : 'set.defaultBrowserDesc');
    btn.disabled = d.isDefault;
    btn.textContent = T(d.isDefault ? 'setup.defaultDone' : 'setup.defaultBtn');
  }
  $('#default-btn').addEventListener('click', async () => {
    $('#default-btn').disabled = true;
    const d = await api.invoke('default-browser-set');
    defaultState(d);
    if (d && d.available && !d.isDefault) $('#default-note').textContent = T('setup.defaultOpened');
  });
  window.addEventListener('focus', () => api.invoke('default-browser').then(defaultState));

  for (const b of $$('.mode')) b.addEventListener('click', () => api.invoke('apply-mode', b.dataset.mode).then((s) => { if (s) { settings = s; render(); } }));
  for (const el of $$('.switch[data-key]')) el.addEventListener('click', () => set(el.dataset.key, el.getAttribute('aria-checked') !== 'true'));
  for (const el of $$('.seg[data-key]')) el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) set(el.dataset.key, b.dataset.value); });
  for (const el of $$('input[type=checkbox][data-key]')) el.addEventListener('change', () => set(el.dataset.key, el.checked));
  for (const el of $$('select[data-key]')) el.addEventListener('change', () => set(el.dataset.key, el.dataset.type === 'number' ? Number(el.value) : el.value));

  // Two-step confirm instead of a blocking dialog.
  let armed = false;
  $('#clear-btn').addEventListener('click', async () => {
    const what = { history: $('#c-history').checked, cache: $('#c-cache').checked, cookies: $('#c-cookies').checked };
    if (!what.history && !what.cache && !what.cookies) { $('#clear-msg').textContent = T('set.clearPick'); return; }
    if (!armed) {
      armed = true;
      $('#clear-btn').textContent = T('set.clearConfirm');
      setTimeout(() => { armed = false; $('#clear-btn').textContent = T('set.clearBtn'); }, 4000);
      return;
    }
    armed = false;
    $('#clear-btn').textContent = T('set.clearBtn');
    await api.invoke('clear-data', what);
    $('#clear-msg').textContent = T('set.cleared');
    setTimeout(() => { $('#clear-msg').textContent = ''; }, 3000);
  });

  $('#replay').addEventListener('click', () => api.invoke('replay-onboarding'));

  $('#themes').addEventListener('click', (e) => { const b = e.target.closest('[data-theme]'); if (b) set('theme', b.dataset.theme); });
  $('#accents').addEventListener('click', (e) => { const b = e.target.closest('button[data-accent]'); if (b) set('accent', b.dataset.accent); });
  $('#accents').addEventListener('change', (e) => { if (e.target.type === 'color') set('accent', e.target.value.toLowerCase()); });
  $('#bgs').addEventListener('click', (e) => { const b = e.target.closest('[data-bg]'); if (b) set('newtabBg', b.dataset.bg); });

  const bgMsg = (key) => { $('#bg-msg').textContent = key ? T(key) : ''; };
  $('#bg-pick').addEventListener('click', () => $('#bg-file').click());
  $('#bg-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) { bgMsg('set.bgTooBig'); return; }
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await api.invoke('newtab-image', { data });
    if (!r || !r.ok) { bgMsg(r && r.error === 'size' ? 'set.bgTooBig' : 'set.bgBadType'); return; }
    bgMsg('');
    settings = r.settings;
    render();
  });
  $('#bg-remove').addEventListener('click', async () => {
    const s = await api.invoke('newtab-image-remove');
    if (s) { settings = s; render(); }
  });

  async function memory() {
    const m = await api.invoke('metrics');
    $('#mem').innerHTML = T.html('set.memory', { mb: `<b>${m.mb.toLocaleString(T.lang)} MB</b>`, tabs: m.tabs, sleeping: m.sleeping });
    $('#blocked-note').textContent = T('set.blockingCount', { n: m.blockedTotal.toLocaleString(T.lang) });
  }

  // Filter list status (EasyList etc.): ready with a date, downloading, or failed (basic list in use).
  function lists(st) {
    if (!st) return;
    const busy = st.state === 'updating' || st.state === 'loading';
    let text;
    if (st.state === 'updating') text = T('set.listsUpdating');
    else if (st.state === 'loading') text = T('set.listsLoading');
    else if (st.ready) text = T('set.listsReady', { date: new Date(st.updated).toLocaleString(T.lang, { dateStyle: 'medium', timeStyle: 'short' }) });
    else text = T('set.listsFailed');
    $('#lists-note').textContent = text;
    $('#lists-update').disabled = busy;
  }
  $('#restart-btn').addEventListener('click', () => api.invoke('restart'));
  $('#lists-update').addEventListener('click', () => {
    lists({ state: 'updating' });
    api.invoke('adblock-update').then(lists);
  });

  // Site permissions: every site with a remembered decision or ad blocking turned off.
  const PERM_LABEL = {
    camera: 'perm.nCamera', microphone: 'perm.nMicrophone', geolocation: 'perm.nGeolocation', notifications: 'perm.nNotifications',
    clipboard: 'perm.nClipboard', midi: 'perm.nMidi', idle: 'perm.nIdle', windows: 'perm.nWindows', storage: 'perm.nStorage', external: 'perm.nExternal',
  };
  const option = (value, key, current) => `<option value="${value}"${value === current ? ' selected' : ''}>${esc(T(key))}</option>`;
  function renderSites(list) {
    if (!Array.isArray(list)) return;
    if (!list.length) { $('#sites').innerHTML = `<p class="sites-empty">${esc(T('set.sitesEmpty'))}</p>`; return; }
    $('#sites').innerHTML = list.map((s) => {
      const perms = Object.entries(s.perms).filter(([n]) => PERM_LABEL[n]).map(([n, v]) => `
        <label>${esc(T(PERM_LABEL[n]))}<select data-perm="${n}">${option('allow', 'set.siteAllow', v)}${option('block', 'set.siteBlock', v)}${option('ask', 'set.siteAsk', v)}</select></label>`).join('');
      const shield = s.shield ? '' : `
        <label>${esc(T('set.siteShield'))}<select data-perm="shield">${option('on', 'set.siteShieldOn', 'off')}${option('off', 'set.siteShieldOff', 'off')}</select></label>`;
      const dark = s.dark !== false ? '' : `
        <label>${esc(T('set.siteDark'))}<select data-perm="dark">${option('on', 'set.siteShieldOn', 'off')}${option('off', 'set.siteShieldOff', 'off')}</select></label>`;
      const awake = !s.awake ? '' : `
        <label>${esc(T('set.siteAwake'))}<select data-perm="awake">${option('on', 'set.siteShieldOn', 'on')}${option('off', 'set.siteShieldOff', 'on')}</select></label>`;
      const zoom = !s.zoom ? '' : `
        <label>${esc(T('set.siteZoom'))}<span class="site-zoom">${Math.round(s.zoom * 100)}%</span></label>`;
      return `<div class="site" data-site="${esc(s.site)}">
        <div class="site-head"><b>${esc(s.site)}</b><button class="btn sm" data-reset>${esc(T('set.siteReset'))}</button></div>
        <div class="site-perms">${perms}${shield}${dark}${awake}${zoom}</div></div>`;
    }).join('');
  }
  const loadSites = () => api.invoke('sites').then(renderSites);
  $('#sites').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-perm]');
    const site = sel && sel.closest('[data-site]').dataset.site;
    if (!site) return;
    const value = sel.value === 'ask' ? null : sel.value;
    api.invoke('site-set', { site, name: sel.dataset.perm, value }).then(renderSites);
  });
  $('#sites').addEventListener('click', (e) => {
    const b = e.target.closest('[data-reset]');
    if (b) api.invoke('site-reset', b.closest('[data-site]').dataset.site).then(renderSites);
  });

  // Extensions: installed ones with a remove button (asks twice); private windows have none.
  let extArmed = null;
  function renderExtensions(d) {
    const box = $('#ext-list');
    if (!d) { box.innerHTML = `<p class="sites-empty">${esc(T('set.extPrivate'))}</p>`; $('#ext-store').hidden = true; return; }
    if (!d.list.length) { box.innerHTML = `<p class="sites-empty">${esc(T('set.extNone'))}</p>`; return; }
    box.innerHTML = d.list.map((x) => `<div class="ext" data-id="${esc(x.id)}">
      <img src="crx://extension-icon/${esc(x.id)}/32/2" alt="" width="20" height="20">
      <div><b>${esc(x.name)}</b><span>${esc(T('set.extVersion', { v: x.version }))}</span></div>
      <button class="btn sm" data-remove>${esc(T('set.extRemove'))}</button></div>`).join('');
  }
  const loadExtensions = () => api.invoke('extensions').then(renderExtensions);
  $('#ext-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-remove]');
    if (!b) return;
    if (extArmed !== b) {
      extArmed = b;
      b.textContent = T('set.extRemoveConfirm');
      b.classList.add('danger');
      setTimeout(() => { if (extArmed === b) { extArmed = null; b.textContent = T('set.extRemove'); b.classList.remove('danger'); } }, 4000);
      return;
    }
    extArmed = null;
    b.disabled = true;
    api.invoke('ext-remove', b.closest('[data-id]').dataset.id).then(renderExtensions);
  });
  $('#ext-store').addEventListener('click', () => api.invoke('ext-store'));
  // an extension may have been added from the store in another tab
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadExtensions(); });

  // Updates: off in dev builds; otherwise checking → downloading → ready (restart), or up to date / failed.
  let upd = null;
  function update(st) {
    if (!st) return;
    upd = st;
    const btn = $('#update-btn');
    const v = st.version;
    const text = {
      off: T('set.updOff'),
      idle: T('set.updIdle'),
      checking: T('set.updChecking'),
      latest: T('set.updLatest'),
      downloading: T('set.updDownloading', { v, p: st.percent || 0 }),
      ready: T('set.updReady', { v }),
      error: T('set.updError'),
    }[st.status] || '';
    $('#update-note').textContent = text;
    btn.textContent = st.status === 'ready' ? T('set.updRestart') : T('set.updCheck');
    btn.classList.toggle('primary', st.status === 'ready');
    btn.disabled = st.status === 'off' || st.status === 'checking' || st.status === 'downloading';
  }
  $('#update-btn').addEventListener('click', () => {
    if (upd && upd.status === 'ready') api.invoke('update-install');
    else api.invoke('update-check').then(update);
  });

  api.invoke('settings').then(({ settings: s, info, adblock, update: up }) => {
    settings = s;
    lists(adblock);
    api.invoke('default-browser').then(defaultState);
    update(up);
    loadSites();
    loadExtensions();
    looks = info.looks;
    startInfo = info;
    onBattery = !!info.onBattery;
    lowMemory = !!info.lowMemory;
    const opt = (v, label) => `<option value="${v}">${String(label).replace(/[<>&"]/g, '')}</option>`;
    $('#engine').innerHTML = Object.entries(info.engines).map(([k, v]) => opt(k, v)).join('') + opt('custom', T('set.engineCustom'));
    $('#language').innerHTML = opt('auto', T('set.languageAuto')) + Object.entries(info.languages).map(([k, v]) => opt(k, v)).join('');
    $('#sleep').innerHTML = [0, 5, 10, 15, 30, 45, 60, 120]
      .map((n) => opt(n, n === 0 ? T('set.off') : n < 60 ? T('set.minutes', { n }) : T('set.hours', { n: n / 60 }))).join('');
    $('#about-ver').textContent = `${T('set.version', { v: info.versions.app })} · Electron ${info.versions.electron} · Chromium ${info.versions.chrome}`;
    render();
    jump();
    memory();
    setInterval(() => { if (!document.hidden) memory(); }, 2500);
  });

  // trim://settings/#clear (Ctrl+Shift+Delete, history page link) points at "clear browsing data",
  // #sites-row (the address bar's site panel) at the site permissions.
  function jump() {
    if (location.hash !== '#clear' && location.hash !== '#sites-row') return;
    const el = $(location.hash);
    el.scrollIntoView({ block: 'center' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
  window.addEventListener('hashchange', jump);

  // ------------------------------------------------------------ sync
  let syncSt = null;
  let syncFolder = '';
  const ago = (ts) => {
    const s = Math.round((ts - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: 'auto' });
    const a = Math.abs(s);
    if (a < 45) return rtf.format(0, 'second');
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  };
  const SYNC_ERR = { folder: 'set.syncErrFolder', pass: 'set.syncErrPass', crypto: 'set.syncErrCrypto', io: 'set.syncErrIo' };
  function renderSync(st) {
    if (!st || typeof st !== 'object') return;
    syncSt = st;
    const setup = !$('#sync-setup').hidden;
    if (st.enabled) $('#sync-setup').hidden = true;
    $('#sync-off').hidden = st.enabled || setup;
    $('#sync-on').hidden = !st.enabled;
    if (!st.enabled) {
      if (!syncFolder) syncFolder = st.suggested || '';
      $('#sync-setup-folder').textContent = syncFolder || T('set.syncNoFolder');
      $('#sync-pass').placeholder = T('set.syncPassPh', { n: st.minPass });
      return;
    }
    $('#sync-folder').textContent = st.folder;
    $('#sync-folder').title = st.folder;
    $('#sync-devices').textContent = st.devices.length
      ? st.devices.map((d) => (d.self ? T('set.syncThis', { name: d.name }) : `${d.name} · ${ago(d.when)}`)).join('\n')
      : '—';
    $('#sync-bm-sw').setAttribute('aria-checked', String(!!st.bookmarks));
    $('#sync-pw-sw').setAttribute('aria-checked', String(!!st.passwords));
    $('#sync-tb-sw').setAttribute('aria-checked', String(!!st.tabs));
    $('#sync-last').textContent = st.busy ? T('set.syncBusy') : st.last ? T('set.syncLast', { when: ago(st.last) }) : T('set.syncNever');
    const err = st.error && SYNC_ERR[st.error] ? T(SYNC_ERR[st.error]) : '';
    $('#sync-err').textContent = err;
    $('#sync-err').classList.toggle('bad', !!err);
  }
  function syncSetup(open) {
    $('#sync-setup').hidden = !open;
    $('#sync-off').hidden = open;
    $('#sync-msg').textContent = '';
    $('#sync-pass').value = '';
    $('#sync-pass2').value = '';
    if (open) { renderSync(syncSt); $('#sync-pass').focus(); }
  }
  $('#sync-setup-btn').addEventListener('click', () => syncSetup(true));
  $('#sync-cancel').addEventListener('click', () => syncSetup(false));
  $('#sync-setup-pick').addEventListener('click', async () => {
    const p = await api.invoke('sync-pick', syncFolder);
    if (p) { syncFolder = p; $('#sync-setup-folder').textContent = p; }
  });
  $('#sync-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#sync-msg');
    const pass = $('#sync-pass').value;
    const min = (syncSt && syncSt.minPass) || 10;
    const bookmarks = $('#sync-bm').checked;
    const passwords = $('#sync-pw').checked;
    const tabs = $('#sync-tb').checked;
    if (!syncFolder) { msg.textContent = T('set.syncErrNoFolder'); return; }
    if ([...pass].length < min) { msg.textContent = T('set.syncErrShort', { n: min }); $('#sync-pass').focus(); return; }
    if (pass !== $('#sync-pass2').value) { msg.textContent = T('set.syncErrMatch'); $('#sync-pass2').focus(); return; }
    if (!bookmarks && !passwords && !tabs) { msg.textContent = T('set.syncErrNone'); return; }
    msg.textContent = '';
    $('#sync-go').disabled = true;
    try {
      const r = await api.invoke('sync-enable', { folder: syncFolder, passphrase: pass, bookmarks, passwords, tabs });
      if (r && r.ok) { syncSetup(false); renderSync(r.status); } else {
        msg.textContent = T({ folder: 'set.syncErrFolder', short: 'set.syncErrShort', weak: 'set.syncErrWeak', pass: 'set.syncErrPassSetup', crypto: 'set.syncErrCrypto' }[r && r.error] || 'set.syncErrIo', { n: min });
      }
    } finally { $('#sync-go').disabled = false; }
  });
  $('#sync-bm-sw').addEventListener('click', () => api.invoke('sync-what', { bookmarks: !(syncSt && syncSt.bookmarks) }).then(renderSync));
  $('#sync-pw-sw').addEventListener('click', () => api.invoke('sync-what', { passwords: !(syncSt && syncSt.passwords) }).then(renderSync));
  $('#sync-tb-sw').addEventListener('click', () => api.invoke('sync-what', { tabs: !(syncSt && syncSt.tabs) }).then(renderSync));
  $('#sync-now').addEventListener('click', () => api.invoke('sync-now').then(renderSync));
  // Turning it off asks once more on the same button for a few seconds.
  let syncOffTimer = 0;
  $('#sync-off-btn').addEventListener('click', async () => {
    const b = $('#sync-off-btn');
    if (!syncOffTimer) {
      b.textContent = T('set.syncOffSure');
      syncOffTimer = setTimeout(() => { syncOffTimer = 0; b.textContent = T('set.syncOff'); }, 4000);
      return;
    }
    clearTimeout(syncOffTimer);
    syncOffTimer = 0;
    b.textContent = T('set.syncOff');
    renderSync(await api.invoke('sync-disable'));
  });
  api.invoke('sync').then(renderSync);
  setInterval(() => { if (syncSt && syncSt.enabled && !document.hidden) renderSync(syncSt); }, 30_000);

  api.on((name, data) => {
    if (name === 'settings') { settings = data; render(); }
    if (name === 'sync') renderSync(data);
    if (name === 'adblock') lists(data);
    if (name === 'update') update(data);
    if (name === 'sites') loadSites();
    if (name === 'battery') { onBattery = !!data; render(); }
    if (name === 'memory') { lowMemory = !!data; render(); }
  });
})();
