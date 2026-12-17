'use strict';
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run, key }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active && tabs.active.view && !tabs.active.view.webContents.isLoading(), 'page loaded', 20000);

  // 1. new tab page (optimize, horizontal)
  await loaded();
  await wait(600);
  await shot('10-newtab-optimize');
  const bg = await page('getComputedStyle(document.querySelector(".nt-search")).borderRadius');
  assert(bg === '10px', `newtab css applied (got ${bg})`);

  // 2. tracker blocking on a page that pulls in known trackers
  const html = '<title>Takip testi</title><h1>Takip testi</h1>'
    + '<script src="https://www.google-analytics.com/analytics.js"></script>'
    + '<img src="https://pixel.facebook.com/tr?id=1">'
    + '<img src="https://bat.bing.com/action/0">';
  run('navigate', { input: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` });
  await loaded();
  await wait(800);
  log('blocked on test page:', tabs.active.blocked);
  assert(tabs.active.blocked >= 3, 'trackers blocked');

  // 3. real site
  run('navigate', { input: 'example.com' });
  await loaded();
  await wait(500);
  assert(tabs.active.url.startsWith('https://example.com'), `navigated (${tabs.active.url})`);
  await shot('11-example');
  // Pages see Chrome: reduced version, no Electron, and window.chrome as in Chrome (Google sign-in needs it).
  const face = JSON.parse(await page('JSON.stringify({ ua: navigator.userAgent, chrome: Object.keys(window.chrome || {}), csi: typeof (window.chrome && chrome.csi) })'));
  log('page sees:', JSON.stringify(face));
  assert(/Chrome\/\d+\.0\.0\.0 /.test(face.ua) && !/Electron|trim/i.test(face.ua), 'Chrome user agent');
  assert(['app', 'csi', 'loadTimes'].every((k) => face.chrome.includes(k)) && face.csi === 'function', 'window.chrome like Chrome');

  // 4. find in page
  run('find');
  await wait(200);
  await ui('(() => { const i = document.getElementById("find-input"); i.value = "domain"; i.dispatchEvent(new Event("input")); })()');
  await wait(600);
  const count = await ui('document.getElementById("find-count").textContent');
  log('find count:', count);
  assert(/\d+\/\d+/.test(count), 'find shows matches');
  // match case: "DOMAIN" matches the page's "domain" only while case is ignored
  await ui('(() => { const i = document.getElementById("find-input"); i.value = "DOMAIN"; i.dispatchEvent(new Event("input")); })()');
  await waitFor(async () => /\d+\/\d+/.test(await ui('document.getElementById("find-count").textContent')), 'DOMAIN found ignoring case', 4000);
  await ui('document.getElementById("find-case").click()');
  await waitFor(() => ui('document.getElementById("find-input").classList.contains("nomatch")'), 'no match with match case', 4000);
  log('match case count:', await ui('document.getElementById("find-count").textContent'));
  await ui('document.getElementById("find-case").click()');
  await shot('12-find');
  await ui('document.getElementById("find-close").click()');

  // 5. new tab + omnibox suggestions from history
  run('new-tab');
  await loaded();
  await wait(300);
  await ui('(() => { const a = document.getElementById("address"); a.focus(); a.dispatchEvent(new Event("focus")); a.value = "exam"; a.dispatchEvent(new Event("input")); })()');
  await waitFor(() => ui('!document.getElementById("suggest").hidden'), 'suggestions');
  await wait(200);
  const sg = await ui('[...document.querySelectorAll("#suggest .sg")].map(r => r.textContent).join(" | ")');
  log('suggestions:', sg);
  assert(/example\.com/.test(sg), 'history suggestion');
  await shot('13-suggest');
  await ui('(() => { const a = document.getElementById("address"); a.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); a.blur(); })()');

  // 6. error page
  run('navigate', { input: 'https://bu-alan-adi-yok.invalid/' });
  await waitFor(() => tabs.active.displayUrl, 'error page', 20000);
  await loaded();
  await wait(400);
  await shot('14-error');

  // 7. menu
  await ui('document.getElementById("btn-menu").click()');
  await wait(400);
  await shot('15-menu');
  await ui('window.__gz.Overlay.close()');

  // 8. sleep + wake + close + reopen
  const first = tabs.tabs[0];
  assert(tabs.sleep(first), 'sleep inactive tab');
  assert(!first.view, 'slept tab has no view');
  run('activate-tab', first.id);
  await loaded();
  assert(first.view && tabs.active === first, 'woke on activate');
  const n = tabs.tabs.length;
  run('close-tab');
  assert(tabs.tabs.length === n - 1, 'closed');
  run('reopen-tab');
  await loaded();
  assert(tabs.tabs.length === n, 'reopened');

  // 9. switch to advanced: vertical tabs, floating page, palette
  run('apply-mode', 'advanced');
  await wait(900);
  assert(api.settings().tabLayout === 'vertical', 'advanced -> vertical');
  await shot('16-advanced');
  run('palette');
  await wait(200);
  await ui('(() => { const i = document.getElementById("pal-input"); i.value = "ayar"; i.dispatchEvent(new Event("input")); })()');
  await wait(400);
  await shot('17-palette');
  await ui('window.__gz.Overlay.close()');

  // 10. settings page
  run('settings');
  await loaded();
  await wait(1200);
  await shot('18-settings');
  const modeSel = await page('document.querySelector(".mode[aria-checked=true]").dataset.mode');
  assert(modeSel === 'advanced', 'settings page reflects mode');
  // change a single setting through the page -> mode becomes custom
  await page('document.querySelector(".switch[data-key=floating]").click()');
  await wait(400);
  assert(api.settings().mode === 'custom' && api.settings().floating === false, 'custom mode after tweak');

  // 11. shield popover on example.com
  run('apply-mode', 'optimize');
  const ex = tabs.tabs.find((t) => (t.url || '').includes('example.com'));
  if (ex) { run('activate-tab', ex.id); await loaded(); }
  await wait(500);
  await shot('19-optimize-again');
};
