'use strict';
// chrome.userScripts (Tampermonkey, Violentmonkey…): an extension registers scripts; they run on
// matching web pages it has host permission for, at their runAt, in the main world or in a user
// script world of their own, and a user script world with messaging reaches the extension's
// runtime.onUserScriptMessage. Kept across restarts (user-scripts.json).
const fs = require('fs');
const path = require('path');
const http = require('http');
const { app } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
// runtime.connect from a user script: a round trip, the extension hangs up, the page hangs up,
// and a port still open when the page goes away is closed for the extension
const PORT_SCRIPT = `
  const p = chrome.runtime.connect({ name: 'a' });
  p.onMessage.addListener((m) => { document.body.dataset.port = (document.body.dataset.port || '') + m.name + m.echo; p.postMessage(m.echo === 1 ? { n: 2 } : 'bye'); });
  p.onDisconnect.addListener(() => { document.body.dataset.portGone = '1'; });
  p.postMessage({ n: 1 });
  chrome.runtime.connect({ name: 'b' }).disconnect();
  window.__keep = chrome.runtime.connect({ name: 'c' });
`;

module.exports = async ({ api, wait, waitFor, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>page ${req.url}</title><script>window.__pageSaw = String(window.__early);</script><body><p>page ${req.url}</p></body>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const loaded = (t) => waitFor(() => t.view && !t.view.webContents.isLoading(), `loaded ${t.url}`, 20000);
  try {
    await waitFor(() => x && x.ready, 'extension system ready', 20000);
    const ext = await ses.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'us-ext'));
    await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}/`).catch(() => {});
    await wait(800);
    const ep = tabs.create(`chrome-extension://${ext.id}/page.html`, { activate: false });
    await loaded(ep);
    const js = (code) => ep.view.webContents.executeJavaScript(`(async () => { ${code} })()`);
    const err = (code) => js(`try { await (async () => { ${code} })(); return 'no error'; } catch (e) { return e.message; }`);

    assert((await js('return typeof chrome.userScripts.register + typeof chrome.runtime.onUserScriptMessage')) === 'functionobject', 'chrome.userScripts is there');
    await js('await chrome.userScripts.configureWorld({ messaging: true })');
    await js(`await chrome.userScripts.register([
      { id: 'early', matches: ['*://*/*'], runAt: 'document_start', world: 'MAIN', js: [{ code: 'window.__early = document.body ? "late" : "start";' }] },
      { id: 'iso', matches: ['http://127.0.0.1/*'], runAt: 'document_end', js: [{ code: 'document.body.dataset.iso = typeof window.__early; chrome.runtime.sendMessage({ hi: 1 }).then((r) => { document.body.dataset.reply = JSON.stringify(r); });' }] },
      { id: 'file', matches: ['<all_urls>'], js: [{ file: 'us.js' }] },
      { id: 'skip', matches: ['<all_urls>'], excludeMatches: ['*://*/skip*'], runAt: 'document_end', world: 'MAIN', js: [{ code: 'document.body.dataset.ran = "1";' }] },
      { id: 'port', matches: ['http://127.0.0.1/one'], runAt: 'document_end', js: [{ code: ${JSON.stringify(PORT_SCRIPT)} }] },
    ])`);
    assert(/Duplicate script ID/.test(await err("await chrome.userScripts.register([{ id: 'early', matches: ['*://*/*'], js: [{ code: '1' }] }])")), 'no duplicate ids');
    assert(/at least one js/.test(await err("await chrome.userScripts.register([{ id: 'x', matches: ['*://*/*'], js: [] }])")), 'needs code');
    assert(/Could not load file/.test(await err("await chrome.userScripts.register([{ id: 'y', matches: ['*://*/*'], js: [{ file: '../../evil.js' }] }])")), 'no files outside the extension');
    assert((await js('return (await chrome.userScripts.getScripts()).map((s) => s.id).join()')) === 'early,iso,file,skip,port', 'getScripts');

    const t = tabs.create(`${base}/one`);
    await loaded(t);
    const pw = t.view.webContents;
    const ds = () => pw.executeJavaScript('JSON.stringify({ saw: window.__pageSaw, ...document.body.dataset })');
    await waitFor(async () => /reply/.test(await ds()) && /file/.test(await ds()), 'scripts ran', 10000);
    const d = JSON.parse(await ds());
    log('page', JSON.stringify(d));
    assert(d.saw === 'start', 'document_start, main world: before the page\'s own scripts');
    assert(d.iso === 'undefined', 'the user script world does not see the page\'s variables');
    assert(d.file === 'iso' && d.ran === '1', 'a file script in the user script world; matches');
    const reply = JSON.parse(d.reply);
    assert(reply.pong && reply.pong.hi === 1 && reply.url.startsWith(base) && reply.tab, `messaging reaches onUserScriptMessage (${d.reply})`);
    await waitFor(async () => (await pw.executeJavaScript('document.body.dataset.portGone || ""')) === '1', 'the extension closed the port', 10000);
    assert((await pw.executeJavaScript('document.body.dataset.port')) === 'a1a2', 'port messages both ways');
    const portLog = () => js("return (await chrome.runtime.sendMessage('portlog')).join(' ')");
    await waitFor(async () => /closed:b/.test(await portLog()), 'the page closed a port', 10000);
    pw.loadURL(`${base}/two`);
    await waitFor(async () => /closed:c/.test(await portLog()), 'a port closes when its page goes', 10000);
    log('ports', await portLog());
    assert(!/closed:a.*closed:a/.test(await portLog()) && /open:a:true/.test(await portLog()), 'one close each, sender given');
    await loaded(t);
    assert((await pw.executeJavaScript('typeof window.__trimUserScript + typeof (window.chrome && window.chrome.runtime && window.chrome.runtime.sendMessage)')) !== 'objectfunction', 'the page gets no bridge');

    // excludeMatches, and a site without host permission
    const s2 = tabs.create(`${base}/skip-me`);
    await loaded(s2);
    await wait(400);
    assert((await s2.view.webContents.executeJavaScript('document.body.dataset.ran || ""')) === '', 'excludeMatches');
    const other = tabs.create(`http://localhost:${port}/other`);
    await loaded(other);
    await wait(400);
    assert((await other.view.webContents.executeJavaScript('String(window.__pageSaw) + "|" + (document.body.dataset.file || "")')) === 'undefined|', 'no host permission, no scripts');

    // execute, in both worlds
    const r1 = await js(`return chrome.userScripts.execute({ target: { tabId: ${pw.id} }, js: [{ code: 'typeof window.__early' }] })`);
    const r2 = await js(`return chrome.userScripts.execute({ target: { tabId: ${pw.id} }, world: 'MAIN', js: [{ code: 'window.__early' }] })`);
    assert(r1[0].result === 'undefined' && r2[0].result === 'start', `execute ${JSON.stringify([r1, r2])}`);
    assert(/Cannot access/.test(await err(`await chrome.userScripts.execute({ target: { tabId: ${other.view.webContents.id} }, js: [{ code: '1' }] })`)), 'execute needs host permission');

    // update, unregister, and kept on disk
    await js("await chrome.userScripts.update([{ id: 'skip', runAt: 'document_idle' }])");
    assert((await js("return (await chrome.userScripts.getScripts({ ids: ['skip'] }))[0].runAt")) === 'document_idle', 'update');
    await wait(600);
    const file = path.join(app.getPath('userData'), 'user-scripts.json');
    assert(fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'))[ext.id].scripts.length === 5, 'saved');
    await js("await chrome.userScripts.unregister({ ids: ['early'] })");
    assert((await js('return (await chrome.userScripts.getScripts()).length')) === 4, 'unregister by id');
    await js('await chrome.userScripts.unregister()');
    assert((await js('return (await chrome.userScripts.getScripts()).length')) === 0, 'unregister all');
    log('user scripts ok');
  } finally { server.close(); }
};
