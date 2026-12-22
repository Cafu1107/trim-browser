'use strict';
// Not in npm test (needs internet): the real "Claude" extension from the Chrome Web Store.
// Installs it in the test profile (never signed in), opens a web page, clicks its button and
// reports what failed: chrome.* calls Trim doesn't have and errors in its service worker.
// Run: TRIM_DEBUG_EXT=1 node test/run.js realclaude
const http = require('http');
const webStore = require('electron-chrome-web-store');
const ID = process.env.EXT_ID || 'fcoeoabgfenejglbffodgkkbkcdhcgfn';

module.exports = async ({ api, wait, waitFor, log, shot, ui }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const problems = [];
  ses.serviceWorkers.on('console-message', (_e, m) => { if (m.level === 'error' || m.level === 'warning') problems.push(`[sw ${m.level}] ${String(m.message).slice(0, 300)}`); });
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Sample page</title><h1>Hello</h1><p>Some text for the assistant.</p><button>Click me</button>'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await ui('document.querySelector("#onboarding .ob-skip-all") && document.querySelector("#onboarding .ob-skip-all").click()');
    await waitFor(() => x && x.ready, 'extensions', 20000);
    x.markInstalled(ID);
    await webStore.installExtension(ID, { session: ses, extensionsPath: x.dir });
    const ext = ses.extensions.getExtension(ID);
    log('installed', ext.name, ext.version, 'perms', JSON.stringify(ext.manifest.permissions));
    await wait(4000);
    const t = w.tabs.create(`http://127.0.0.1:${server.address().port}/`);
    await waitFor(() => t.view && !t.view.webContents.isLoading(), 'page', 20000);
    w.tabs.activate(t.id);
    await wait(1000);
    x.activate(w, { id: ID, rect: { x: 1100, y: 46, width: 32, height: 32 } });
    await wait(8000);
    await shot('300-claude');
    log('panel', w.panel && w.panel.view ? w.panel.view.webContents.getURL() : '(no side panel)');
    for (const p of problems) log(p);
    log('problems', problems.length);
  } finally { server.close(); }
};
