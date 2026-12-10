'use strict';
// Not part of npm test: checks things that only real sites show (needs internet).
// Run: node test/run.js realsites   Shots go to test/shots/real-*.png
const fs = require('fs');
const { dialog } = require('electron');

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const w = api.current;
  const settle = (ms = 2000) => waitFor(() => api.tabs.active.view && !api.tabs.active.view.webContents.isLoading(), 'loaded', 45000).then(() => wait(ms));
  const go = async (url, ms) => { run('navigate', { input: url }); await wait(500); await settle(ms); };
  const gesture = (js) => api.tabs.activeView().webContents.executeJavaScript(js, true);
  const results = {};

  // What a site sees: user agent and client hints (Google refuses embedded browsers by these).
  await go('https://example.com/');
  const ua = await page('navigator.userAgent');
  const brands = await page('JSON.stringify(navigator.userAgentData && navigator.userAgentData.brands)');
  log('UA:', ua); log('brands:', brands);
  results.ua = !/Electron|trim/i.test(ua);

  // 1. Google sign-in: type a made-up address and see whether Google refuses the browser.
  try {
    await go('https://accounts.google.com/signin/v2/identifier?hl=en&flowName=GlifWebSignIn', 3000);
    await waitFor(() => page('!!document.querySelector("input[name=identifier], #identifierId, input[type=email]")'), 'email field', 20000);
    log('sign-in page sees:', await page('[navigator.userAgent, "userAgentData" in navigator, JSON.stringify(navigator.vendor), "chrome" in window].join(" | ")'));
    await gesture(`(() => { const i = document.querySelector('input[name=identifier], #identifierId, input[type=email]'); i.focus(); document.execCommand('insertText', false, 'trim.browser.check.2026@gmail.com'); })()`);
    await wait(500);
    await gesture(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /next/i.test(x.textContent)); if (b) b.click(); return !!b; })()`);
    await wait(6000);
    const text = await page('document.body.innerText.slice(0, 600)');
    log('google:', text.replace(/\s+/g, ' ').slice(0, 300));
    results.google = !/not be secure|may not be secure|güvenli olmayabilir/i.test(text);
    await shot('real-google');
    // Leaving Google's sign-in pages brings the Chrome user agent back.
    await go('https://example.com/', 500);
    const back = await page('navigator.userAgent');
    log('after sign-in:', back);
    results.uaRestored = /Chrome\//.test(back) && !/Firefox/.test(back);
  } catch (e) { log('google error', e.message, await page('location.href + " | " + document.body.innerText.slice(0, 300)').catch(() => '')); results.google = 'error'; await shot('real-google'); }

  if (process.env.ONLY_GOOGLE) { log('RESULTS', JSON.stringify(results)); return; } // ONLY_GOOGLE=1: just the sign-in check
  // 2. YouTube video into fullscreen through the player's own button.
  try {
    await go('https://www.youtube.com/watch?v=aqz-KE-bpKQ', 6000);
    await waitFor(() => page('!!document.querySelector(".ytp-fullscreen-button")'), 'player', 20000);
    await gesture('document.querySelector(".ytp-fullscreen-button").click()');
    await waitFor(() => w.win.isFullScreen(), 'window fullscreen', 8000);
    await wait(1500);
    const view = api.tabs.activeView().getBounds();
    const win = w.win.getContentBounds();
    log('fullscreen view', JSON.stringify(view), 'window', JSON.stringify(win));
    results.fullscreen = view.width >= win.width - 2 && view.height >= win.height - 2;
    await shot('real-youtube-fullscreen');
    await gesture('document.exitFullscreen()');
    await waitFor(() => !w.win.isFullScreen(), 'left fullscreen', 8000);
    await wait(800);
    await shot('real-youtube-after');
  } catch (e) { log('youtube error', e.message); results.fullscreen = 'error'; }

  // 3. Download a small real file; delete it afterwards.
  const dl = w.profile.downloads;
  try {
    run('new-tab');
    await wait(500);
    run('navigate', { input: 'https://github.com/Cafu1107/trim-browser/releases/latest/download/latest.yml' });
    await waitFor(() => dl.list.length && dl.list[0].state !== 'progressing', 'download done', 30000);
    const d = dl.list[0];
    log('download', d.state, d.name, d.received, 'bytes');
    results.download = d.state === 'completed' && fs.existsSync(d.path);
    await wait(800);
    await shot('real-download');
    try { fs.unlinkSync(d.path); } catch { /* already gone */ }
  } catch (e) { log('download error', e.message); results.download = 'error'; }

  // 4. Permission prompts on a real site. The prompt is a native dialog, so it is answered
  // here ("block", not remembered) and its text logged.
  const asked = [];
  const real = dialog.showMessageBox;
  dialog.showMessageBox = async (_win, o) => { asked.push(o.message); return { response: 1, checkboxChecked: false }; };
  try {
    await go('https://permission.site/', 2000);
    const geo = await gesture('new Promise((r) => navigator.geolocation.getCurrentPosition(() => r("ok"), (e) => r(e.code), { timeout: 8000 }))');
    const note = await gesture('Notification.requestPermission()');
    const cam = await gesture('navigator.mediaDevices.getUserMedia({ video: true }).then(() => "ok", (e) => e.name)');
    log('asked:', JSON.stringify(asked), 'geo', geo, 'notifications', note, 'camera', cam);
    results.permission = asked.length === 3 && geo === 1 && note === 'denied' && cam === 'NotAllowedError';
  } catch (e) { log('permission error', e.message); results.permission = 'error'; }
  finally { dialog.showMessageBox = real; }

  // 5. Translating a real English article into Turkish through Google Translate.
  try {
    await go('https://en.wikipedia.org/wiki/Hot_air_balloon', 1500);
    await waitFor(() => api.tabs.active.lang === 'en', 'English detected', 10000);
    const before = await page('document.querySelector("#mw-content-text p:not(.mw-empty-elt)").textContent.slice(0, 120)');
    run('translate', 'tr');
    await waitFor(() => api.tabs.active.translation && api.tabs.active.translation.state !== 'working', 'translation finished', 40000);
    const after = await page('document.querySelector("#mw-content-text p:not(.mw-empty-elt)").textContent.slice(0, 120)');
    log('translate', api.tabs.active.translation.state, '|', before, '=>', after);
    results.translate = api.tabs.active.translation.state === 'done' && after !== before;
    await shot('real-translate');
    run('translate-restore');
  } catch (e) { log('translate error', e.message); results.translate = 'error'; }

  log('RESULTS', JSON.stringify(results));
};
