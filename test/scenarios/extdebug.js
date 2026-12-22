'use strict';
// chrome.debugger (Claude, Meta's display simulator…): an extension debugs a web tab through
// DevTools commands, and never Trim's own pages. Commands reaching past the tab are refused;
// when the tab heads for a trim:// page the extension is let go first, and what it set up
// (a script for every new page) is gone with it. Trim says who is debugging, with a Stop.
const path = require('path');
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, log, ui }) => {
  const w = api.current;
  const tabs = w.tabs;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>page ${req.url}</title><p>page ${req.url}</p>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const loaded = (t) => waitFor(() => t.view && !t.view.webContents.isLoading(), `loaded ${t.url}`, 20000);
  try {
    await waitFor(() => x && x.ready, 'extension system ready', 20000);
    const ext = await ses.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'dbg-ext'));
    await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}/`).catch(() => {});
    await wait(800);
    const page = tabs.create(`${base}/one`);
    await loaded(page);
    const inner = tabs.create('trim://settings/', { activate: false });
    await loaded(inner);
    const ep = tabs.create(`chrome-extension://${ext.id}/page.html`, { activate: false });
    await loaded(ep);
    tabs.activate(page.id);
    const pwc = ep.view.webContents;
    const js = (code) => pwc.executeJavaScript(`(async () => { ${code} })()`);
    const err = (code) => js(`try { await (async () => { ${code} })(); return 'no error'; } catch (e) { return e.message; }`);
    const events = () => js("return chrome.runtime.sendMessage('log')");
    const id = page.view.webContents.id;
    const T = `{ tabId: ${id} }`;

    assert((await js('return typeof chrome.debugger.attach')) === 'function', 'chrome.debugger is there');
    assert(/not attached/.test(await err(`await chrome.debugger.sendCommand(${T}, 'Runtime.evaluate', { expression: '1' })`)), 'nothing before attach');
    assert(/Cannot access/.test(await err(`await chrome.debugger.attach({ tabId: ${inner.view.webContents.id} }, '1.3')`)), 'never a trim:// page');

    await js(`await chrome.debugger.attach(${T}, '1.3')`);
    await waitFor(() => ui('!document.getElementById("toast").hidden && document.querySelector("#toast .toast-text").textContent.includes("Trim debugger test")'), 'Trim says who is debugging', 5000);
    assert(/Another debugger/.test(await err(`await chrome.debugger.attach(${T}, '1.3')`)), 'one at a time');
    const two = await js(`return (await chrome.debugger.sendCommand(${T}, 'Runtime.evaluate', { expression: '1 + 1' })).result.value`);
    assert(two === 2, `Runtime.evaluate (${two})`);

    for (const [m, p] of [['Browser.getVersion', {}], ['Target.createTarget', { url: 'trim://passwords/' }], ['Target.attachToTarget', { targetId: 'x' }], ['DOM.setFileInputFiles', { files: ['C:/Windows/win.ini'] }], ['Page.setDownloadBehavior', { behavior: 'allow', downloadPath: 'C:/' }]]) {
      const e = await err(`await chrome.debugger.sendCommand(${T}, '${m}', ${JSON.stringify(p)})`);
      assert(/not allowed/.test(e), `${m} refused (${e})`);
    }
    assert(/Cannot navigate/.test(await err(`await chrome.debugger.sendCommand(${T}, 'Page.navigate', { url: 'trim://passwords/' })`)), 'no Page.navigate to trim://');

    // events reach the extension
    await js(`await chrome.debugger.sendCommand(${T}, 'Page.enable')`);
    await js(`await chrome.debugger.sendCommand(${T}, 'Page.navigate', { url: '${base}/two' })`);
    await waitFor(async () => (await events()).some(([k, tid, m]) => k === 'event' && tid === id && m === 'Page.loadEventFired'), 'Page events', 10000);
    const targets = await js('return chrome.debugger.getTargets()');
    assert(targets.some((t) => t.tabId === id && t.attached) && !targets.some((t) => /^(trim|chrome-extension):/.test(t.url)), `getTargets: web tabs only ${JSON.stringify(targets.map((t) => t.url))}`);

    // a script for every new page, then the tab goes to a trim:// page: let go first, script gone
    await js(`await chrome.debugger.sendCommand(${T}, 'Page.addScriptToEvaluateOnNewDocument', { source: 'window.__sneak = 1' })`);
    await loaded(page);
    tabs.navigate(page, 'trim://newtab/');
    await waitFor(async () => (await events()).some(([k, tid, r]) => k === 'detach' && tid === id && r === 'target_closed'), 'onDetach target_closed', 10000);
    await waitFor(() => /^trim:/.test(page.view.webContents.getURL()) && !page.view.webContents.isLoading(), 'on the trim page', 10000);
    assert((await page.view.webContents.executeJavaScript('typeof window.__sneak')) === 'undefined', 'the extension\'s script does not run on trim://');
    assert(/not attached/.test(await err(`await chrome.debugger.sendCommand(${T}, 'Runtime.evaluate', { expression: '1' })`)), 'detached');

    // Stop (the toast's button) ends it too
    tabs.navigate(page, `${base}/three`);
    await loaded(page);
    await js(`await chrome.debugger.attach(${T}, '1.3')`);
    x.apis.stopDebugging(id);
    await waitFor(async () => (await events()).some(([k, tid, r]) => k === 'detach' && tid === id && r === 'canceled_by_user'), 'onDetach canceled_by_user', 10000);
    assert(!page.view.webContents.debugger.isAttached() || page.view.webContents._trimDark !== undefined, 'session closed or back with dark sites');
    // the extension's own detach
    await js(`await chrome.debugger.attach(${T}, '1.3')`);
    await js(`await chrome.debugger.detach(${T})`);
    assert(/not attached/.test(await err(`await chrome.debugger.detach(${T})`)), 'detach once');
    // removing the extension lets go of the tab
    await js(`await chrome.debugger.attach(${T}, '1.3')`);
    ses.extensions.removeExtension(ext.id);
    await waitFor(() => !page.view.webContents._trimExtDbg, 'let go when the extension is removed', 5000);
    log('debugger ok');
  } finally { server.close(); }
};
