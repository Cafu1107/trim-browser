'use strict';
// Side panel: opens next to the pages (the tab gets narrower), adds apps from the address box,
// the active page or the suggestions, switches apps in one view, opens pop-ups as tabs, keeps
// its page above the UI after a popup, resizes, removes apps and frees its page when closed.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = (t, extra = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head><body><h1>${t}</h1>${extra}</body></html>`;

module.exports = async ({ api, wait, waitFor, ui, shot }) => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/wide') res.end(PAGE('Geniş', '<style>body{margin:0}#w{min-width:900px;display:flex;justify-content:space-between}</style><div id="w"><span>sol</span><button id="r" style="width:80px;height:40px" onclick="this.textContent=\'ok\'">sağ</button></div>'));
    else if (req.url === '/app') res.end(PAGE('Sohbet', '<a id="pop" href="/other" target="_blank">yeni</a>'));
    else res.end(PAGE(`Sayfa ${req.url.slice(1)}`));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const tabW = () => w.tabs.active.view.getBounds().width;
  const full = () => w.win.getContentBounds().width;
  const open = () => ui('!document.getElementById("panel").hidden');
  const go = async (u) => { w.run('navigate', { input: u }); await waitFor(() => w.tabs.active.url === u && !w.tabs.active.loading, u); };

  try {
    await go(`${base}/home`);
    assert(!(await ui('document.getElementById("btn-panel").hidden')), 'panel button shown');
    assert(!w.panel.view && !(await open()), 'closed at first');
    const before = tabW();

    // --- open: empty panel with the add view, the page gets narrower, nothing loaded yet
    await ui('document.getElementById("btn-panel").click()');
    await waitFor(open, 'panel shown');
    await waitFor(() => tabW() < before - 300, 'page narrower');
    assert(!w.panel.view, 'no page while empty');
    assert(await ui('!document.getElementById("panel-add").hidden'), 'add view shown');
    assert((await ui('document.getElementById("panel-add").textContent')).includes('WhatsApp'), 'suggestions listed');
    await shot('96-panel-add');

    // --- add from the address box
    await ui(`(() => { const i = document.getElementById('pa-url'); i.value = ${JSON.stringify(`${base}/app`)}; i.form.requestSubmit(); })()`);
    await waitFor(() => api.settings().panelApps.length === 1 && api.settings().panelApps[0] === `${base}/app`, 'app saved');
    await waitFor(() => w.panel.view && w.panel.view.webContents.getURL() === `${base}/app` && !w.panel.loading, 'app loaded');
    await waitFor(() => ui('document.getElementById("panel-title").textContent === "Sohbet"'), 'title in the header');
    await waitFor(() => w.panel.view.getVisible() && w.panel.view.getBounds().width > 200, 'panel page placed');
    const pb = w.panel.view.getBounds();
    const tb = w.tabs.active.view.getBounds();
    assert(tb.x + tb.width <= pb.x, `tab left of the panel: ${JSON.stringify(tb)} ${JSON.stringify(pb)}`);
    const body = JSON.parse(await ui('JSON.stringify(document.getElementById("panel-body").getBoundingClientRect())'));
    assert(Math.abs(body.left - pb.x) <= 1 && Math.abs(body.width - pb.width) <= 1, 'page fills #panel-body');
    assert(await ui('document.getElementById("panel-add").hidden'), 'add view hidden');
    await shot('97-panel');

    // --- target=_blank in the panel opens a normal tab; the panel stays
    const n = w.tabs.tabs.length;
    await w.panel.view.webContents.executeJavaScript('document.getElementById("pop").click()', true);
    await waitFor(() => w.tabs.tabs.length === n + 1 && w.tabs.active.url === `${base}/other`, 'pop-up opened as a tab');
    assert(w.panel.view.webContents.getURL() === `${base}/app`, 'panel unchanged');

    // --- only http(s) apps
    assert(w.run('panel-add', 'javascript:alert(1)') !== true && api.settings().panelApps.length === 1, 'javascript: refused');
    w.run('panel-add', 'file:///C:/Windows/win.ini');
    w.run('panel-add', 'https://user:pw@example.com/');
    assert(api.settings().panelApps.length === 1, 'file: and credentials refused');
    assert(api.setSetting('panelApps', ['ftp://x.com/']) === false, 'schema refuses other schemes');

    // --- add the active page from the "+" view
    await go(`${base}/page`);
    await ui('document.querySelector("#panel-rail .pa-plus").click()');
    await waitFor(() => ui('!document.getElementById("panel-add").hidden'), 'add view again');
    await waitFor(() => !w.panel.view.getVisible(), 'panel page hidden while adding');
    await ui('document.querySelector("#panel-add [data-act=panel-add-page]").click()');
    await waitFor(() => api.settings().panelApps.length === 2 && w.panel.url === `${base}/page`, 'page added');
    const wc = w.panel.view.webContents;
    await waitFor(() => wc.getURL() === `${base}/page` && w.panel.view.getVisible(), 'page shown in the panel');

    // --- switch back from the rail: same view
    await waitFor(() => ui('document.querySelectorAll("#panel-rail .pa-app[data-url]").length === 2'), 'two rail icons');
    await ui(`document.querySelector('#panel-rail .pa-app[data-url="${base}/app"]').click()`);
    await waitFor(() => w.panel.url === `${base}/app` && wc.getURL() === `${base}/app`, 'switched app');
    assert(w.panel.view.webContents === wc, 'one view reused');

    // --- popups put the UI on top; afterwards the panel page is above it again
    w.setOverlay(true);
    const kids = () => w.win.contentView.children;
    assert(kids().indexOf(w.ui) > kids().indexOf(w.panel.view), 'UI above the panel during a popup');
    w.setOverlay(false);
    assert(kids().indexOf(w.ui) < kids().indexOf(w.panel.view), 'panel above the UI after the popup');

    // --- width
    assert(w.run('panel-width', 100) !== true && api.settings().panelWidth === 420, 'too narrow refused');
    w.run('panel-width', 520);
    await waitFor(() => api.settings().panelWidth === 520, 'width saved');
    await waitFor(() => ui('document.getElementById("panel").getBoundingClientRect().width === 520'), 'panel 520 px');
    await waitFor(() => Math.abs(w.panel.view.getBounds().width - pb.width - 100) <= 1, 'page wider');

    // --- a page wider than the panel is shrunk to fit (no horizontal scrollbar) and stays clickable
    w.run('panel-add', `${base}/wide`);
    const wwc = w.panel.view.webContents;
    await waitFor(() => wwc.getURL() === `${base}/wide` && !w.panel.loading, 'wide app loaded');
    await waitFor(() => w.panel.fit && w.panel.fit.scale < 1, 'fit applied');
    const iw = await wwc.executeJavaScript('innerWidth');
    const sw = await wwc.executeJavaScript('document.documentElement.scrollWidth');
    assert(iw >= 900 && sw <= iw + 2, `viewport ${iw} fits content ${sw}`);
    await waitFor(() => ui('JSON.stringify(document.getElementById("panel").dataset.fit || "")').then((v) => v !== '""'), 'zoom shown in the header');
    // click the right-hand button where it is drawn (scaled)
    const r = JSON.parse(await wwc.executeJavaScript('JSON.stringify(document.getElementById("r").getBoundingClientRect())'));
    const sc = w.panel.fit.scale;
    const cx = Math.round((r.left + r.width / 2) * sc), cy = Math.round((r.top + r.height / 2) * sc);
    assert(cx < w.panel.view.getBounds().width, 'button inside the panel');
    for (const type of ['mouseDown', 'mouseUp']) wwc.sendInputEvent({ type, x: cx, y: cy, button: 'left', clickCount: 1 });
    await waitFor(() => wwc.executeJavaScript('document.getElementById("r").textContent === "ok"'), 'scaled click hits the button');
    await shot('97b-panel-fit');
    // a narrow page in the same view gets the panel's own width back
    await ui(`document.querySelector('#panel-rail .pa-app[data-url="${base}/page"]').click()`);
    await waitFor(() => wwc.getURL() === `${base}/page` && !w.panel.fit, 'fit reset for a narrow page');
    w.run('panel-remove', `${base}/wide`);
    await waitFor(() => api.settings().panelApps.length === 2, 'wide app removed');

    // --- remove the shown app: the next one opens
    w.run('panel-remove', `${base}/app`);
    await waitFor(() => api.settings().panelApps.length === 1 && w.panel.url === `${base}/page`, 'removed, other shown');

    // --- close: page freed, tab full width again
    await ui('document.querySelector("#panel-head [data-act=panel-close]").click()');
    await waitFor(() => wc.isDestroyed() && !w.panel.view, 'panel page freed');
    await waitFor(async () => !(await open()), 'panel hidden');
    await waitFor(() => tabW() === full() || tabW() >= before, 'page full width');

    // --- reopen shows the remaining app; the setting hides the button (an open panel keeps it)
    w.run('panel-toggle');
    await waitFor(() => w.panel.view && w.panel.url === `${base}/page`, 'reopened');
    api.setSetting('showPanel', false);
    assert(!(await ui('document.getElementById("btn-panel").hidden')), 'button stays while open');
    w.run('panel-toggle');
    await waitFor(() => ui('document.getElementById("btn-panel").hidden'), 'button hidden');
  } finally {
    srv.close();
  }
};
