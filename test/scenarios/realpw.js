'use strict';
// Not part of npm test (needs internet): the password manager on real sign-in pages, without
// submitting anything. A fake saved sign-in must be filled into each site's own form.
// Run: TRIM_SHOTS=test/shots node test/run.js realpw
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const SITES = [
  { origin: 'https://github.com', url: 'https://github.com/login', user: '#login_field', pass: '#password' },
  { origin: 'https://www.reddit.com', url: 'https://www.reddit.com/login/', user: 'input[name=username]', pass: 'input[name=password]' },
  { origin: 'https://discord.com', url: 'https://discord.com/login', user: 'input[name=email]', pass: 'input[name=password]' },
];

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const tabs = api.tabs;
  await api.vault.ready;
  const results = {};
  for (const s of SITES) {
    const r = (results[s.origin] = {});
    try {
      await api.vault.save(s.origin, 'deneme@example.com', 'Sahte-Sifre-123');
      run('navigate', { input: s.url });
      await wait(1500);
      await waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 30000);
      await waitFor(() => tabs.active.pwInfo && tabs.active.pwInfo.form, 'form seen', 15000).catch(() => {});
      r.form = !!(tabs.active.pwInfo && tabs.active.pwInfo.form);
      await wait(1500);
      // deep query: some sites keep the form in shadow DOM
      const val = (sel) => page(`(() => { const find = (root) => { const el = root.querySelector(${JSON.stringify(sel)}); if (el) return el; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = find(h.shadowRoot); if (x) return x; } return null; }; const el = find(document); return el ? el.value : null; })()`);
      r.user = await val(s.user);
      r.pass = await val(s.pass);
      await shot(`realpw-${new URL(s.origin).hostname}`);
    } catch (e) { r.error = e.message; }
    log(s.origin, JSON.stringify(r));
  }
  log('RESULTS', JSON.stringify(results));
};
