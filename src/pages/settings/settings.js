'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  let settings = null;

  function render() {
    const s = settings;
    document.body.classList.toggle('reduced', s.animations === 'reduced');
    for (const b of $$('.mode')) b.setAttribute('aria-checked', String(s.mode === b.dataset.mode));
    $('#mode-note').textContent = s.mode === 'custom'
      ? 'Özel: ayarları kendine göre değiştirdin. Bir moda tıklarsan o modun ayarları geri gelir.'
      : 'Aşağıdaki ayarları değiştirirsen mod "Özel" olur.';
    for (const el of $$('[data-key]')) {
      const v = s[el.dataset.key];
      if (el.classList.contains('switch')) el.setAttribute('aria-checked', String(!!v));
      else if (el.classList.contains('seg')) for (const b of el.children) b.setAttribute('aria-checked', String(b.dataset.value === v));
      else if (el.tagName === 'SELECT') el.value = String(v);
    }
  }

  const set = (key, value) => api.invoke('set', { key, value }).then((s) => { if (s) { settings = s; render(); } });

  for (const b of $$('.mode')) b.addEventListener('click', () => api.invoke('apply-mode', b.dataset.mode).then((s) => { if (s) { settings = s; render(); } }));
  for (const el of $$('.switch[data-key]')) el.addEventListener('click', () => set(el.dataset.key, el.getAttribute('aria-checked') !== 'true'));
  for (const el of $$('.seg[data-key]')) el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) set(el.dataset.key, b.dataset.value); });
  for (const el of $$('select[data-key]')) el.addEventListener('change', () => set(el.dataset.key, el.dataset.type === 'number' ? Number(el.value) : el.value));

  // Two-step confirm instead of a blocking dialog.
  let armed = false;
  $('#clear-btn').addEventListener('click', async () => {
    const what = { history: $('#c-history').checked, cache: $('#c-cache').checked, cookies: $('#c-cookies').checked };
    if (!what.history && !what.cache && !what.cookies) { $('#clear-msg').textContent = 'Önce neyi temizleyeceğini seç.'; return; }
    if (!armed) {
      armed = true;
      $('#clear-btn').textContent = 'Emin misin? Tekrar tıkla';
      setTimeout(() => { armed = false; $('#clear-btn').textContent = 'Temizle'; }, 4000);
      return;
    }
    armed = false;
    $('#clear-btn').textContent = 'Temizle';
    await api.invoke('clear-data', what);
    $('#clear-msg').textContent = 'Temizlendi.';
    setTimeout(() => { $('#clear-msg').textContent = ''; }, 3000);
  });

  $('#replay').addEventListener('click', () => api.invoke('replay-onboarding'));

  async function memory() {
    const m = await api.invoke('metrics');
    $('#mem').innerHTML = `Trim şu an <b>${m.mb.toLocaleString('tr-TR')} MB</b> bellek kullanıyor · ${m.tabs} sekmeden ${m.sleeping} tanesi uyuyor`;
    $('#blocked-note').textContent = `Reklam ağları ve analiz betikleri sitelerin dışından yüklenemez. Şimdiye kadar ${m.blockedTotal.toLocaleString('tr-TR')} istek engellendi.`;
  }

  api.invoke('settings').then(({ settings: s, info }) => {
    settings = s;
    $('#engine').innerHTML = Object.entries(info.engines).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    $('#about-ver').textContent = `Sürüm ${info.versions.app} · Electron ${info.versions.electron} · Chromium ${info.versions.chrome}`;
    render();
    memory();
    setInterval(() => { if (!document.hidden) memory(); }, 2500);
  });

  api.on((name, data) => {
    if (name === 'settings') { settings = data; render(); }
  });
})();
