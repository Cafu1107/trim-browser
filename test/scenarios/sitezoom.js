'use strict';
// Zoom remembered per site: zooming saves it, another site keeps 100%, a saved zoom is put
// back when the site opens (as after a restart), reset forgets it, the settings page lists it.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, ui, log }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<title>${req.headers.host}</title><p>${req.headers.host}</p>`); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const u = (h) => `http://${h}.trim.test:${port}/`;
  const w = api.current;
  const sites = w.profile.sites;
  const zoom = () => w.tabs.activeView().webContents.getZoomFactor();
  const go = async (h) => { w.run('navigate', { input: u(h) }); await waitFor(() => w.tabs.active.url === u(h) && !w.tabs.active.loading, h); };

  try {
    await go('bir');
    w.run('zoom-in');
    w.run('zoom-in');
    await waitFor(() => Math.abs(zoom() - 1.25) < 0.001, 'zoomed to 125%');
    assert(sites.zoomFor('bir.trim.test') === 1.25, 'zoom saved for the site');
    api.stores.sites.flush();
    assert(JSON.parse(require('fs').readFileSync(api.stores.sites.file, 'utf8')).zoom['bir.trim.test'] === 1.25, 'zoom on disk');

    await go('iki');
    assert(Math.abs(zoom() - 1) < 0.001, 'another site stays at 100%');

    // a zoom saved earlier (as after a restart) is put back when the site opens
    sites.setZoom('uc.trim.test', 1.5);
    await go('uc');
    await waitFor(() => Math.abs(zoom() - 1.5) < 0.001, 'saved zoom applied');
    assert(w.tabs.snapshot().find((t) => t.id === w.tabs.activeId).zoom === 150, 'zoom chip value');

    // reset forgets it
    await go('bir');
    w.run('zoom-reset');
    await waitFor(() => sites.zoomFor('bir.trim.test') === 1, 'reset forgets the zoom');

    // settings page lists the site with its zoom; "reset" there forgets it too
    w.run('settings');
    await waitFor(() => w.tabs.active.url.startsWith('trim://settings'), 'settings');
    await waitFor(() => page(`!!document.querySelector('.site[data-site="uc.trim.test"] .site-zoom')`), 'site listed with zoom');
    assert((await page(`document.querySelector('.site[data-site="uc.trim.test"] .site-zoom').textContent`)) === '150%', 'shows 150%');
    await page(`document.querySelector('.site[data-site="uc.trim.test"] [data-reset]').click()`);
    await waitFor(() => sites.zoomFor('uc.trim.test') === 1, 'site reset forgets the zoom');

    // default zoom: sites without their own follow it (open tabs too), their own zoom stays
    sites.setZoom('uc.trim.test', 1.5);
    await go('iki');
    api.setSetting('defaultZoom', 125);
    await waitFor(() => Math.abs(zoom() - 1.25) < 0.001, 'open page follows the default');
    await waitFor(() => ui('document.getElementById("zoom-chip").hidden'), 'no zoom chip at the default');
    await go('dort');
    await waitFor(() => Math.abs(zoom() - 1.25) < 0.001, 'new site at the default');
    await go('uc');
    await waitFor(() => Math.abs(zoom() - 1.5) < 0.001, 'own zoom kept');
    w.run('zoom-reset');
    await waitFor(() => Math.abs(zoom() - 1.25) < 0.001 && !sites.zooms.has('uc.trim.test'), 'reset = the default, own zoom forgotten');
    w.run('zoom-out');
    await waitFor(() => Math.abs(zoom() - 1.1) < 0.001 && sites.zooms.get('uc.trim.test') === 1.1, 'zoom below the default saved');
    w.run('zoom-in');
    await waitFor(() => Math.abs(zoom() - 1.25) < 0.001 && !sites.zooms.has('uc.trim.test'), 'back at the default: nothing saved');
    assert(api.setSetting('defaultZoom', 133) === false, 'only listed values');
    api.setSetting('defaultZoom', 100);
    await waitFor(() => Math.abs(zoom() - 1) < 0.001, 'back to 100%');
  } finally {
    srv.close();
  }
  log('sitezoom ok');
};
