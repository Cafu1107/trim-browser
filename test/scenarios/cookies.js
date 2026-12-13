'use strict';
// Cookie notices: the cookie lists (EasyList Cookie + uBlock's) hide a consent banner even with
// ad blocking off; turning the option off, or the site's shield off, shows it again.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Çerezli</title></head><body>
<h1>Haber</h1><div id="cookie-banner" style="position:fixed;bottom:0;left:0;right:0;padding:20px;background:#ffd">Bu site çerez kullanır <button>Kabul et</button></div>
<p id="other" class="article">Yazı</p></body></html>`;

module.exports = async ({ api, waitFor, page }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/haber`;
  const w = api.current;
  const shown = () => page('getComputedStyle(document.getElementById("cookie-banner")).display !== "none"');
  const load = async () => {
    w.tabs.reload(w.tabs.active, true);
    await waitFor(() => !w.tabs.active.loading, 'reloaded');
  };

  try {
    assert(api.settings().hideCookieNotices === true, 'on by default');
    await waitFor(() => !!api.adblock.cookies.engine, 'cookie lists ready', 120000);
    api.setSetting('blockTrackers', false); // independent of ad blocking
    w.run('navigate', { input: url });
    await waitFor(() => w.tabs.active.url === url && !w.tabs.active.loading, 'page');
    await waitFor(async () => !(await shown()), 'banner hidden', 8000);
    assert(await page('getComputedStyle(document.getElementById("other")).display !== "none"'), 'page content stays');

    // option off: the banner is back
    api.setSetting('hideCookieNotices', false);
    await load();
    await waitFor(shown, 'banner shown with the option off', 8000);

    // option on, but the site's shield off: shown too
    api.setSetting('hideCookieNotices', true);
    await load();
    await waitFor(async () => !(await shown()), 'hidden again', 8000);
    w.run('toggle-site-shield');
    await waitFor(() => !w.tabs.active.loading && !w.siteShield().on, 'site shield off');
    await waitFor(shown, 'banner shown with the site shield off', 8000);
  } finally {
    srv.close();
  }
};
