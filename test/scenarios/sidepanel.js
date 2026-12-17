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
  await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`).catch((e) => log('start worker:', e.message));
  await waitFor(() => x.panelState(id).openOnClick, 'setPanelBehavior from the worker', 15000);
  assert(x.panelUrl(id) === `chrome-extension://${id}/panel.html`, `panel url ${x.panelUrl(id)}`);

  // the toolbar button opens the side panel, no popup
  x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
  await waitFor(() => w.panel.view && w.panel.open && !w.panel.loading, 'panel shows the extension', 15000);
  const pwc = w.panel.view.webContents;
  assert(pwc.getURL() === `chrome-extension://${id}/panel.html`, `page ${pwc.getURL()}`);
  await waitFor(() => pwc.executeJavaScript('document.getElementById("h").dataset.path === "panel.html"'), 'getOptions from the page', 10000);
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
  log('side panel ok');
};
