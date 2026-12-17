'use strict';
// chrome.sidePanel for extensions (MetaMask, Claude…): a small unpacked extension asks for
// "open the panel on a click" from its service worker; its toolbar button then shows its page in
// Trim's side panel, and the page can read its options. Apps come back when one is picked.
const path = require('path');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, shot, log }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  await waitFor(() => x && x.ready, 'extension system ready', 20000);
  const ext = await ses.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'sidepanel-ext'));
  const id = ext.id;
  // as if just installed from the store: the worker gets runtime.onInstalled once
  if (typeof ses.serviceWorkers.stopAllWorkers === 'function') await ses.serviceWorkers.stopAllWorkers().catch(() => {});
  x.markInstalled(id);
  await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`).catch((e) => log('start worker:', e.message));
  await waitFor(() => x.panelState(id).openOnClick, 'setPanelBehavior from the worker', 15000);
  assert(x.panelUrl(id) === `chrome-extension://${id}/panel.html`, `panel url ${x.panelUrl(id)}`);

  // the toolbar button opens the side panel, no popup
  x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
  await waitFor(() => w.panel.view && w.panel.open && !w.panel.loading, 'panel shows the extension', 15000);
  const pwc = w.panel.view.webContents;
  assert(pwc.getURL() === `chrome-extension://${id}/panel.html`, `page ${pwc.getURL()}`);
  await waitFor(() => pwc.executeJavaScript('document.getElementById("h").dataset.path === "panel.html"'), 'getOptions from the page', 10000);
  await waitFor(() => pwc.executeJavaScript('chrome.storage.local.get("installed").then((r) => r.installed === "install")'), 'runtime.onInstalled reached the worker', 10000);
  assert(!x.freshInstalls.has(id), 'install reason given only once');
  const st = w.buildState().panel;
  assert(st.open && st.ext && st.ext.id === id && /Panel test|Trim side panel test/.test(st.title), `state ${JSON.stringify(st.ext)} ${st.title}`);
  await shot('sidepanel-ext');

  // a second click keeps it; another window's apps work as before
  x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
  assert(w.panel.view && w.panel.view.webContents === pwc, 'same page on a second click');
  // calls from a page that isn't the extension are refused
  assert(x.sidePanelCall({ type: 'frame', senderFrame: { url: 'https://evil.example/' } }, id, 'setPanelBehavior', { openPanelOnActionClick: false }) === null && x.panelState(id).openOnClick, 'foreign caller refused');
  // close
  w.panel.close();
  assert(!w.panel.view && !w.panel.extPage, 'closed');
  // a panel page that closes itself (window.close()) closes the panel; the view isn't left dead
  assert(w.panel.showExtension({ id, url: x.panelUrl(id) + '#close', name: 'test' }), 'self-closing panel shown');
  await waitFor(() => !w.panel.open && !w.panel.view, 'panel closed by its page', 10000);
  assert(!w.panel.extPage, 'extension page cleared');
  // closing a window while its side panel is open: the panel's page goes with the window and
  // nothing may throw (it did: "Cannot read properties of undefined (reading 'isDestroyed')")
  const errors = [];
  const onErr = (e) => errors.push(e.message);
  process.on('uncaughtException', onErr);
  const w2 = await api.openWindow({});
  await waitFor(() => w2.win && w2.win.isVisible(), 'second window', 10000);
  assert(w2.panel.showExtension({ id, url: x.panelUrl(id), name: 'test' }), 'panel in the second window');
  await waitFor(() => w2.panel.view && !w2.panel.loading, 'second panel loaded', 10000);
  w2.win.destroy(); // like quitting: the window and its views go at once
  await waitFor(() => !api.windows.includes(w2), 'second window closed', 10000);
  await wait(800);
  process.off('uncaughtException', onErr);
  assert(!errors.length, `no error on close: ${errors.join(' | ')}`);
  // left open on purpose: quitting with the panel open must not throw either (the test ends with app.quit)
  x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
  await waitFor(() => w.panel.view && !w.panel.loading, 'panel open before quitting', 10000);
  log('side panel ok');
};
