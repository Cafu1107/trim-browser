'use strict';
// "Never sleep this site": set from the tab menu, idle tabs of that site stay loaded while
// others sleep, the settings page lists the site and can undo it.
const http = require('http');
const { Menu } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, waitFor, page, shot }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<title>${req.url}</title><p>${req.url}`); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const w = api.current;
  const sites = w.profile.sites;
  const orig = Menu.buildFromTemplate;
  let template = null;
  Menu.buildFromTemplate = (t) => { template = t; return { popup() {} }; };
  try {
    const a = w.tabs.create(`http://localhost:${port}/a`, { activate: false });
    const b = w.tabs.create(`http://127.0.0.1:${port}/b`, { activate: false });
    await waitFor(() => !a.loading && !b.loading && a.title && b.title, 'both loaded');

    // the tab menu: "Never sleep localhost", unticked
    w.tabMenu(a.id);
    const item = template.find((x) => x && x.type === 'checkbox' && /localhost/.test(x.label));
    assert(item && !item.checked, `menu item (${template.map((x) => x && x.label).join(' | ')})`);
    item.click({ checked: true });
    assert(sites.keepAwake('localhost') && !sites.keepAwake('127.0.0.1'), 'remembered for that site only');
    w.tabMenu(a.id);
    assert(template.find((x) => x && x.type === 'checkbox' && /localhost/.test(x.label)).checked, 'ticked next time');

    // idle for an hour: the sweep puts b to sleep, a stays
    a.lastActive = b.lastActive = Date.now() - 3600e3;
    const n = w.tabs.sweep(10);
    assert(n === 1 && !b.view && a.view, `only the other site slept (${n}, a ${!!a.view}, b ${!!b.view})`);

    // settings lists it; turning it off there lets it sleep
    w.run('navigate', { input: 'trim://settings/#sites' });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith('trim://settings'), 'settings');
    await waitFor(() => page('!!document.querySelector(\'[data-site="localhost"] select[data-perm="awake"]\')'), 'listed in site settings');
    await page('document.querySelector(\'[data-site="localhost"]\').scrollIntoView({ block: "center" })');
    await shot('99-awake');
    await page('(() => { const s = document.querySelector(\'[data-site="localhost"] select[data-perm="awake"]\'); s.value = "off"; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await waitFor(() => !sites.keepAwake('localhost'), 'off from settings');
    a.lastActive = Date.now() - 3600e3;
    assert(w.tabs.sweep(10) === 1 && !a.view, 'now it sleeps too');
  } finally {
    Menu.buildFromTemplate = orig;
    srv.close();
  }
};
