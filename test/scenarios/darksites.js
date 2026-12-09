'use strict';
// Dark sites: a plain white page is darkened with a dark theme, a page with its own dark scheme
// is left alone, the per-site switch, the global setting, light themes, and darkening that
// survives a cross-site navigation.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

const PLAIN = '<!doctype html><meta charset="utf-8"><title>Düz</title><body style="margin:0"><p>Beyaz sayfa</p>';
const OWN = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>Kendi</title>
<style>body{margin:0;background:#fff}@media (prefers-color-scheme: dark){body{background:rgb(32,64,96)}}</style><p>Kendi koyu modu</p>`;

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const w = api.current;
  const tabs = w.tabs;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(req.url.startsWith('/own') ? OWN : PLAIN);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const url = (host, p = '/') => `http://${host}.trim.test:${port}${p}`;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  // Color of a pixel in the page's empty area, as painted (auto dark mode does not change computed styles).
  const pixel = async () => {
    await wait(400);
    const img = await tabs.active.view.webContents.capturePage({ x: 300, y: 300, width: 1, height: 1 });
    const b = img.toBitmap(); // BGRA
    return [b[2], b[1], b[0]];
  };
  const isDark = ([r, g, b]) => r + g + b < 200;
  const isWhite = ([r, g, b]) => r > 245 && g > 245 && b > 245;
  const go = async (u) => { run('navigate', { input: u }); await loaded(); };

  try {
    // 1. plain page, dark theme: darkened
    await go(url('plain'));
    let px = await pixel();
    log('plain', px);
    assert(isDark(px), `plain page darkened (${px})`);
    assert(tabs.active.view.webContents._trimDark === true, 'auto dark on');
    await shot('95-dark-site');

    // 2. a page with its own dark scheme keeps its own colors
    await go(url('own', '/own'));
    px = await pixel();
    log('own', px);
    assert(px[0] === 32 && px[1] === 64 && px[2] === 96, `own dark colors untouched (${px})`);

    // 3. survives a cross-site navigation (new renderer process)
    await go(url('other'));
    px = await pixel();
    assert(isDark(px), `still dark after switching sites (${px})`);

    // 4. per-site switch from the context menu
    const choice = w.darkSiteChoice(tabs.active);
    assert(choice && choice.on, 'menu offers dark mode, currently on');
    choice.toggle();
    assert(api.stores.sites.data.darkOff.includes('other.trim.test'), 'site choice saved');
    await waitFor(async () => isWhite(await pixel()), 'site shown light again', 5000);
    assert(!w.darkSiteChoice(tabs.active).on, 'menu shows it off');
    await go(url('plain'));
    assert(isDark(await pixel()), 'other sites still dark');
    await go(url('other'));
    assert(isWhite(await pixel()), 'the site stays light after reloading');
    w.darkSiteChoice(tabs.active).toggle();
    await waitFor(async () => isDark(await pixel()), 'site dark again', 5000);

    // 5. global setting off, then on
    assert(api.setSetting('darkSites', false), 'setting accepted');
    await waitFor(async () => isWhite(await pixel()), 'setting off: light', 5000);
    assert(w.darkSiteChoice(tabs.active) === null, 'no menu item while off');
    api.setSetting('darkSites', true);
    await waitFor(async () => isDark(await pixel()), 'setting on: dark', 5000);

    // 6. light theme: sites as they are
    api.setSetting('theme', 'light');
    await waitFor(async () => isWhite(await pixel()), 'light theme: light', 5000);
    api.setSetting('theme', 'dark');
    await waitFor(async () => isDark(await pixel()), 'dark theme again', 5000);

    // 7. settings page lists a site with dark mode turned off
    w.darkSiteChoice(tabs.active).toggle();
    run('settings');
    await loaded();
    await waitFor(() => page('!!document.querySelector(\'[data-site="other.trim.test"] select[data-perm="dark"]\')'), 'settings lists the site');
  } finally {
    server.close();
  }
};
