'use strict';
// Not in npm test (needs internet): the real Tampermonkey (Chrome Web Store) end to end. Opens a
// .user.js file, presses Install on Tampermonkey's page, then checks the script runs on the page
// it matches (it marks the page) and that GM_xmlhttpRequest-style messaging answers.
// Run: node test/run.js realtm   (EXT_ID=jinjaccalgkegednnccohejagnlnfdag for Violentmonkey)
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
  const problems = [];
  ses.serviceWorkers.on('console-message', (_e, m) => { if (m.level === 'error') problems.push(String(m.message).slice(0, 300)); });
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('.user.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(SCRIPT); return; }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>target</title><body><h1>target</h1></body>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await ui('document.querySelector("#onboarding .ob-skip-all") && document.querySelector("#onboarding .ob-skip-all").click()');
    await waitFor(() => x && x.ready, 'extensions', 20000);
    x.markInstalled(ID);
    await webStore.installExtension(ID, { session: ses, extensionsPath: x.dir });
    const ext = ses.extensions.getExtension(ID);
    log('installed', ext.name, ext.version);
    if (process.env.TM_COPY) require('fs').cpSync(ext.path, process.env.TM_COPY, { recursive: true });
    await wait(6000);
    log('registered at start', JSON.stringify((x.userScripts.data[ID] || { scripts: [] }).scripts.map((s) => [s.id, s.world, s.runAt, s.matches.slice(0, 2)])).slice(0, 600));
    log('worlds', JSON.stringify((x.userScripts.data[ID] || {}).worlds || {}));
    const before = new Set(w.tabs.tabs);
    const t = w.tabs.create(`${base}/test.user.js`);
    await wait(6000);
    const all = w.tabs.tabs.map((tb) => tb.view && tb.view.webContents.getURL());
    log('tabs', JSON.stringify(all));
    const page = w.tabs.tabs.find((tb) => tb.view && tb.view.webContents.getURL().startsWith(`chrome-extension://${ID}/`));
    if (!page) throw new Error('no install page from the extension');
    await shot('310-tm-install');
    const buttons = await page.view.webContents.executeJavaScript('[...document.querySelectorAll("input[type=button],button")].map((b) => (b.value || b.textContent || "").trim()).filter(Boolean).slice(0, 20)');
    log('buttons', JSON.stringify(buttons));
    const clicked = await page.view.webContents.executeJavaScript('(() => { const b = [...document.querySelectorAll("input[type=button],button")].find((b) => /^(Install|Yükle|Kur|Confirm installation)$/i.test((b.value || b.textContent || "").trim())); if (b) { b.click(); return true; } return false; })()');
    log('install clicked', clicked);
    await wait(4000);
    log('registered after', JSON.stringify((x.userScripts.data[ID] || { scripts: [] }).scripts.map((s) => [s.id, s.world, s.runAt])).slice(0, 600));
    const target = w.tabs.create(`${base}/target`);
    await waitFor(() => target.view && !target.view.webContents.isLoading(), 'target', 20000);
    let mark = '';
    await waitFor(async () => !!(mark = await target.view.webContents.executeJavaScript('document.body.dataset.tm || ""')), 'the user script marked the page', 15000).catch(() => {});
    log('page mark', JSON.stringify(mark));
    await shot('311-tm-target');
    for (const p of problems) log('[sw error]', p);
    if (!mark) throw new Error('the script did not run');
    void before; void t;
  } finally { server.close(); }
};
