'use strict';
// Not in npm test (needs internet): the real Tampermonkey (Chrome Web Store) end to end. Opens a
// .user.js file, presses Install on Tampermonkey's page, then checks the script runs on the page
// it matches (it marks the page with GM_setValue/GM_getValue, which go through the extension).
// Run: node test/run.js realtm   (EXT_ID=jinjaccalgkegednnccohejagnlnfdag for Violentmonkey)
// TM_TRACE=<file>: logs the user script messages, the page's exceptions, and writes what the
// extension registered to <file>.
const http = require('http');
const webStore = require('electron-chrome-web-store');
const ID = process.env.EXT_ID || 'dhdgffkkebhmkfjojejmpbldmpobfkfo';

const SCRIPT = `// ==UserScript==
// @name         Trim test script
// @namespace    trim.test
// @version      1.0
// @match        http://127.0.0.1/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==
GM_setValue('n', (GM_getValue('n', 0) || 0) + 1);
document.body.dataset.tm = 'ran ' + GM_getValue('n', 0);
`;

module.exports = async ({ api, wait, waitFor, log, shot, ui }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const trace = process.env.TM_TRACE;
  const problems = [];
  ses.serviceWorkers.on('console-message', (_e, m) => { if (m.level === 'error') problems.push(String(m.message).slice(0, 300)); });
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('.user.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(SCRIPT); return; }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>target</title><body><h1>target</h1></body>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const urlOf = (tb) => (tb.view && tb.view.webContents ? tb.view.webContents.getURL() : '');
  // Tampermonkey asks on ask.html, Violentmonkey on confirm/
  const askPage = () => w.tabs.tabs.find((tb) => /\/(ask\.html|confirm\/)/.test(urlOf(tb)) && urlOf(tb).startsWith(`chrome-extension://${ID}/`) && !tb.view.webContents.isLoading());
  // an extension page may close itself while we ask it something
  const ask = (tb, code) => Promise.race([tb.view.webContents.executeJavaScript(code), new Promise((r) => setTimeout(() => r(''), 5000))]).catch(() => '');
  try {
    await ui('document.querySelector("#onboarding .ob-skip-all") && document.querySelector("#onboarding .ob-skip-all").click()');
    await waitFor(() => x && x.ready, 'extensions', 20000);
    x.markInstalled(ID);
    await webStore.installExtension(ID, { session: ses, extensionsPath: x.dir });
    const ext = ses.extensions.getExtension(ID);
    log('installed', ext.name, ext.version);
    await wait(6000);
    log('registered at start', JSON.stringify((x.userScripts.data[ID] || { scripts: [] }).scripts.map((s) => [s.id, s.world, s.runAt])).slice(0, 400));

    // opening a .user.js: the extension takes it to its install page; its own questions first
    // (Cross Origin Request Permission: Ok), then Install
    w.tabs.create(`${base}/test.user.js`);
    const clicked = [];
    for (let step = 0; step < 6; step++) {
      let p = null;
      await waitFor(() => (p = askPage()), 'an ask page', step ? 8000 : 20000).catch(() => {});
      if (!p) break;
      await wait(1500);
      w.tabs.activate(p.id);
      log('ask', JSON.stringify(String(await ask(p, 'document.body.innerText')).replace(/\s+/g, ' ').slice(0, 200)));
      await shot(`31${step}-tm-ask`);
      const b = await ask(p, '(() => { const b = [...document.querySelectorAll("input[type=button],button")].find((b) => b.offsetParent && /^(Ok|Install|Reinstall|Confirm installation)$/i.test((b.value || b.textContent || "").trim())); if (b) { const t = (b.value || b.textContent).trim(); b.click(); return t; } return ""; })()');
      if (b) clicked.push(b);
      if (/Script installed/i.test(String(await ask(p, 'document.body.innerText')))) break; // Violentmonkey keeps its page
      await wait(2500);
    }
    log('clicked', JSON.stringify(clicked));
    log('tabs', JSON.stringify(w.tabs.tabs.map(urlOf)));
    if (!clicked.includes('Install')) throw new Error('never got to Install');
    await wait(3000);
    for (const p of problems) log('[sw error]', p);

    if (trace) {
      const us = x.userScripts;
      const orig = us.message.bind(us);
      us.message = async (e, extId, worldId, msg) => {
        log('[us-msg]', JSON.stringify(msg).slice(0, 200));
        const r = await orig(e, extId, worldId, msg);
        log('[us-reply]', JSON.stringify(r === undefined ? '(undefined)' : r).slice(0, 300));
        return r;
      };
      require('fs').writeFileSync(trace, JSON.stringify(x.userScripts.data[ID], null, 1));
    }
    const target = w.tabs.create('about:blank');
    await waitFor(() => target.view && !target.view.webContents.isLoading(), 'blank tab');
    const tw = target.view.webContents;
    if (trace) {
      tw.debugger.attach('1.3');
      tw.debugger.on('message', (_e, method, params) => {
        if (method !== 'Runtime.exceptionThrown') return;
        const d = params.exceptionDetails;
        log('[exception]', JSON.stringify({ desc: d.exception && d.exception.description, line: d.lineNumber, col: d.columnNumber }).slice(0, 600));
      });
      await tw.debugger.sendCommand('Runtime.enable');
    }
    tw.loadURL(`${base}/target`);
    await waitFor(() => !tw.isLoading() && tw.getURL().startsWith(base), 'target', 20000);
    let mark = '';
    await waitFor(async () => !!(mark = await tw.executeJavaScript('document.body.dataset.tm || ""')), 'the user script marked the page', 15000).catch(() => {});
    log('page mark', JSON.stringify(mark));
    w.tabs.activate(target.id);
    await shot('319-tm-target').catch(() => {});
    if (!/^ran \d+$/.test(mark)) throw new Error('the script did not run');
  } finally { server.close(); }
};
