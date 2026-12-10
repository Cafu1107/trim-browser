'use strict';
// Chrome extensions with a small MV3 test extension (test/fixtures/ext-hello): its toolbar button
// and badge, its content script, the popup (where chrome.tabs sees Trim's active tab and can
// open tabs), its page context menu item, sleeping tabs staying open, removal from settings,
// and no extensions in private windows.
const path = require('path');
const http = require('http');
const { BrowserWindow } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const w = api.current;
  const tabs = w.tabs;
  const x = w.profile.extensions;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const go = async (input) => { run('navigate', { input }); await wait(150); await loaded(); };

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>page ${req.url}</title><p>page ${req.url}</p>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await waitFor(() => x && x.ready, 'extension system ready', 20000);
    assert(!(await ui('!!document.querySelector("#ext-actions button")')), 'no buttons before any extension');
    const ext = await w.profile.session.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'ext-hello'));
    log('loaded', ext.name, ext.id);

    // ---- toolbar button with the badge the background script set
    await waitFor(() => ui(`!!document.querySelector('#ext-actions [data-ext="${ext.id}"]')`), 'toolbar button');
    await waitFor(() => ui(`(document.querySelector('#ext-actions [data-ext="${ext.id}"] .ext-badge') || {}).textContent === '7'`), 'badge', 10000);
    await waitFor(() => ui(`document.querySelector('#ext-actions img').naturalWidth > 0`), 'icon loaded through crx://');

    // ---- content script on a page
    await go(`${base}/one`);
    await waitFor(() => page('document.documentElement.dataset.trimExt === "ran"'), 'content script ran');
    await shot('140-extension-button');

    // ---- popup: opens under the button, chrome.tabs sees the active tab
    await ui(`document.querySelector('#ext-actions [data-ext="${ext.id}"]').click()`);
    let popup = null;
    await waitFor(() => (popup = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().startsWith(`chrome-extension://${ext.id}/popup.html`))), 'popup window');
    await waitFor(() => popup.isVisible(), 'popup shown');
    const pwc = popup.webContents;
    await waitFor(async () => (await pwc.executeJavaScript('document.body.dataset.url || ""')) !== '', 'popup asked chrome.tabs');
    const seen = await pwc.executeJavaScript('document.body.dataset.url');
    assert(seen === `${base}/one`, `popup sees the active tab (${seen})`);
    const pb = popup.getBounds();
    const wb = w.win.getContentBounds();
    log('popup', JSON.stringify(pb), 'window', JSON.stringify(wb));
    assert(pb.y > wb.y && pb.y < wb.y + 120, 'popup opens under the toolbar');
    await shot('141-extension-popup');

    // ---- chrome.tabs.create from the extension opens a Trim tab
    const before = tabs.tabs.length;
    await pwc.executeJavaScript(`chrome.tabs.create({ url: '${base}/from-extension' })`);
    await waitFor(() => tabs.tabs.length === before + 1, 'tab created by the extension');
    const made = tabs.tabs.find((t) => (t.url || '').endsWith('/from-extension'));
    assert(made && tabs.activeId === made.id, 'the new tab is active');
    if (!popup.isDestroyed()) popup.close();

    // ---- the extension's item in the page context menu
    const items = x.contextMenuItems(tabs.active.view.webContents, { mediaType: 'none', pageURL: `${base}/from-extension`, frameURL: '', linkURL: '', srcURL: '', selectionText: '', isEditable: false, editFlags: {} });
    const labels = JSON.stringify(items.map((i) => [i.label, (i.submenu && i.submenu.items || []).map((s) => s.label)]));
    log('context items', labels);
    assert(/Trim test item/.test(labels), 'context menu item');

    // ---- a tab going to sleep is not closed through the extension system
    const sleeper = tabs.tabs.find((t) => t.id !== tabs.activeId && t.view);
    if (sleeper) {
      const n = tabs.tabs.length;
      tabs.sleep(sleeper);
      await wait(500);
      assert(tabs.tabs.length === n && !sleeper.view, 'sleeping tab stays open');
    } else log('no background tab with contents to put to sleep');

    // ---- settings lists it; removing takes the button away
    run('settings');
    await loaded();
    await waitFor(() => page(`!!document.querySelector('#ext-list [data-id="${ext.id}"]')`), 'listed in settings');
    await page(`document.getElementById('extensions').scrollIntoView()`);
    await wait(300);
    await shot('142-extension-settings');
    await page(`document.querySelector('#ext-list [data-id="${ext.id}"] [data-remove]').click()`);
    await page(`document.querySelector('#ext-list [data-id="${ext.id}"] [data-remove]').click()`);
    await waitFor(() => !w.profile.session.extensions.getExtension(ext.id), 'removed');
    await waitFor(() => ui('document.getElementById("ext-actions").hidden'), 'button gone');
    await waitFor(() => page('/Henüz eklenti yok/.test(document.getElementById("ext-list").textContent)'), 'settings shows none');

    // ---- private windows have no extension system
    run('new-private-window');
    await waitFor(() => api.windows.some((v) => v.private), 'private window');
    const pw = api.windows.find((v) => v.private);
    assert(!pw.profile.extensions && pw.buildState().extensions === null, 'no extensions in private windows');
    pw.win.close();
  } finally {
    server.close();
  }
};
