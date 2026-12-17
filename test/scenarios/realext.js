'use strict';
// Not part of npm test: real extensions from the Chrome Web Store (needs internet), in the
// throwaway test profile. Installs each one, opens its popup and saves what the popup shows,
// and checks the store page offers "Add to Chrome". Shots: test/shots/ext-*.png
// Run: node test/run.js realext
const fs = require('fs');
const path = require('path');
const { BrowserWindow } = require('electron');
const webStore = require('electron-chrome-web-store');

// EXT_IDS=name=id,name=id tries other extensions
const EXTENSIONS = process.env.EXT_IDS ? Object.fromEntries(process.env.EXT_IDS.split(',').map((x) => x.split('='))) : {
  'proton-pass': 'ghmbeldphafepmbegfdlkpapadhbakde',
  bitwarden: 'nngceckbapebfimnlniiiahkandclblb',
  'dark-reader': 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
};

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const out = process.env.TRIM_SHOTS;
  const results = {};
  await waitFor(() => x && x.ready, 'extension system ready', 20000);

  run('navigate', { input: 'https://example.com/' });
  await waitFor(() => w.tabs.active.view && !w.tabs.active.view.webContents.isLoading(), 'page', 30000);

  for (const [name, id] of Object.entries(EXTENSIONS)) {
    if (process.env.ONLY && process.env.ONLY !== name) continue;
    const r = (results[name] = {});
    try {
      x.markInstalled(id);
      await webStore.installExtension(id, { session: ses, extensionsPath: x.dir });
      const ext = ses.extensions.getExtension(id);
      r.installed = !!ext;
      r.version = ext && ext.version;
      await wait(Number(process.env.EXT_WAIT || 3000)); // background service worker starts
      const workers = Object.values(ses.serviceWorkers.getAllRunning()).filter((s) => s.scope.includes(id));
      r.worker = workers.length > 0;
      await waitFor(() => (w.buildState().extensions || []).some((a) => a.id === id), `${name} toolbar button`, 10000).catch(() => {});
      r.button = (w.buildState().extensions || []).some((a) => a.id === id);
      log('tabs after install:', w.tabs.tabs.map((t) => t.url).join(' | '));
      if (process.env.PROBE) {
        run('new-tab', { url: `chrome-extension://${id}/${process.env.PROBE}` });
        await wait(4000);
        const wc = w.tabs.active.view && w.tabs.active.view.webContents;
        r.probeUrl = wc && wc.getURL();
        r.probe = wc ? await wc.executeJavaScript('String(typeof chrome.sidePanel) + " " + String(typeof chrome.tabs)').catch((e) => e.message) : 'no view';
      }
      r.sidePanel = JSON.stringify(x.panelState(id));
      if (x.panelState(id).openOnClick) {
        // chrome.sidePanel: the button opens the extension's page in Trim's side panel
        x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
        await waitFor(() => w.panel.view && !w.panel.loading, `${name} side panel`, 15000).catch(() => {});
        await wait(4000);
        r.panelUrl = w.panel.view && w.panel.view.webContents.getURL();
        r.panelText = w.panel.view ? (await w.panel.view.webContents.executeJavaScript('document.body ? document.body.innerText.slice(0, 160) : ""').catch(() => '')).replace(/\s+/g, ' ') : '';
        await shot(`ext-${name}-panel`);
        r.tabsAfterPanel = w.tabs.tabs.map((t) => t.url).join(' | ');
        w.panel.close();
      }
      // open the popup like a click on the button would
      x.activate(w, { id, rect: { x: 1100, y: 46, width: 32, height: 32 } });
      let popup = null;
      await waitFor(() => (popup = BrowserWindow.getAllWindows().find((b) => b.webContents && b.webContents.getURL().startsWith(`chrome-extension://${id}/`))), `${name} popup`, 10000).catch(() => {});
      if (popup) {
        await wait(4000);
        const img = await popup.webContents.capturePage();
        fs.writeFileSync(path.join(out, `ext-${name}.png`), img.toPNG());
        r.popup = popup.getBounds();
        r.layout = await popup.webContents.executeJavaScript(`(() => { const h = document.documentElement, b = document.body, cs = (e) => { const c = getComputedStyle(e); return [c.width, c.height, c.minWidth, c.minHeight, c.position, c.overflow].join(' '); };
          const kid = b.firstElementChild; return { html: cs(h), body: cs(b), kid: kid ? kid.tagName + '#' + kid.id + ' ' + cs(kid) : '', scroll: [h.scrollWidth, h.scrollHeight], inner: [innerWidth, innerHeight], cls: h.className + ' / ' + b.className,
          rules: [...document.styleSheets].flatMap((ss) => { try { return [...ss.cssRules]; } catch { return []; } }).map((r) => r.cssText).filter((t) => /^(html|body|:root|#app|\\.popup|[^{]*popup)[^{]*\\{[^}]*(width|height)/i.test(t)).slice(0, 12) }; })()`).catch((e) => e.message);
        r.vars = await popup.webContents.executeJavaScript(`(() => { const h = document.documentElement; return { inline: h.style.cssText, bodyInline: document.body.style.cssText, pw: getComputedStyle(h).getPropertyValue('--popup-width'), ph: getComputedStyle(h).getPropertyValue('--popup-height') }; })()`).catch((e) => e.message);
        if (process.env.KEEP_EXT) fs.cpSync(path.join(x.dir, id), path.join(process.env.KEEP_EXT, id), { recursive: true });
        r.popupText = (await popup.webContents.executeJavaScript('document.body ? document.body.innerText.slice(0, 160) : ""').catch(() => '')).replace(/\s+/g, ' ');
        popup.close();
      } else r.popup = false;
    } catch (e) { r.error = e.message; }
    log(name, JSON.stringify(r));
  }

  // Dark Reader on a light page
  try {
    run('navigate', { input: 'https://example.com/' });
    await wait(4000);
    results.darkReaderStyle = await page('!!document.querySelector("style.darkreader, .darkreader")');
    await shot('ext-dark-reader-page');
  } catch (e) { log('dark reader page', e.message); }

  // the store page: is "Add to Chrome" offered?
  try {
    run('navigate', { input: 'https://chromewebstore.google.com/detail/eimadpbcbfnmbkopoojfekhnkhdbieeh' });
    await wait(8000);
    results.storeButton = await page(`[...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter((t) => /chrome/i.test(t)).join(' | ')`);
    await shot('ext-store-page');
  } catch (e) { log('store', e.message); }

  log('RESULTS', JSON.stringify(results));
};
