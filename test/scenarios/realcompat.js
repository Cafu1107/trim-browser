'use strict';
// Not part of npm test: do popular sites accept Trim as a supported browser? (needs internet)
// Run: TRIM_SHOTS=test/shots node test/run.js realcompat   (ONLY=whatsapp,discord to pick)
const SITES = {
  whatsapp: ['https://web.whatsapp.com/', /log ?in|scan|QR|link (a|with)|steps to log in|bağla|giriş/i],
  discord: ['https://discord.com/login', /welcome back|email or phone|tekrar hoş geldin/i],
  instagram: ['https://www.instagram.com/accounts/login/', /log in|phone number|username|giriş yap/i],
  x: ['https://x.com/i/flow/login', /sign in|phone, email|giriş yap/i],
  docs: ['https://docs.google.com/document/u/0/', /sign in|email or phone|oturum aç/i],
  meet: ['https://meet.google.com/', /meet|video calls|toplant/i],
  teams: ['https://teams.live.com/', /teams|sign in|oturum/i],
  spotify: ['https://open.spotify.com/', /spotify/i],
  outlook: ['https://outlook.live.com/mail/', /outlook|sign in|oturum/i],
  canva: ['https://www.canva.com/', /canva/i],
};
const UNSUPPORTED = /unsupported browser|browser (is )?not supported|browser isn.t supported|doesn.t support (this|your) browser|update your browser|upgrade your browser|switch to a supported|desteklenmeyen tarayıcı|tarayıcınız desteklenmiyor|use (google )?chrome|protected content|korumalı içerik/i;

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const tabs = api.tabs;
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const results = {};
  for (const [name, [url, ok]] of Object.entries(SITES)) {
    if (only.length && !only.includes(name)) continue;
    try {
      run('navigate', { input: url });
      await wait(800);
      await waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 45000).catch(() => {});
      await wait(6000);
      const text = String(await page('document.body ? document.body.innerText.slice(0, 3000) : ""').catch(() => ''));
      const bad = UNSUPPORTED.exec(text);
      results[name] = bad ? `UNSUPPORTED: ${bad[0]}` : ok.test(text) ? 'ok' : 'unclear';
      log(name, results[name], '|', text.replace(/\s+/g, ' ').slice(0, 160));
      await shot(`compat-${name}`);
    } catch (e) { results[name] = `error ${e.message}`; log(name, 'error', e.message); }
  }
  log('RESULTS', JSON.stringify(results));
};
