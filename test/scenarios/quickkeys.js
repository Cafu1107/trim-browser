'use strict';
// Shortcuts and the download note: Ctrl+Shift+E opens and closes the side panel (from a page
// and from the toolbar), Ctrl+M mutes and unmutes the active tab with a note, and a finished
// download shows a note whose button shows the file in its folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { app, shell } = require('electron');
const { matchShortcut } = require('../../src/main/shortcuts');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, key, shot }) => {
  const k = (code, mods = {}) => matchShortcut({ type: 'keyDown', code, control: !!mods.ctrl, shift: !!mods.shift, alt: !!mods.alt });
  assert(String(k('KeyE', { ctrl: true, shift: true })) === 'panel-toggle', 'Ctrl+Shift+E');
  assert(k('KeyE', { ctrl: true }) === null, 'Ctrl+E stays with the page');
  assert(String(k('KeyM', { ctrl: true })) === 'mute-active', 'Ctrl+M');
  assert(k('KeyM', { ctrl: true, shift: true }) === null, 'Ctrl+Shift+M stays with the page');

  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<title>Sayfa</title><p>merhaba</p>'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-qk-'));
  app.setPath('downloads', root); // never touch the real Downloads folder
  const w = api.current;
  const orig = shell.showItemInFolder;
  const shown = [];
  shell.showItemInFolder = (p) => { shown.push(p); }; // no Explorer window
  try {
    w.run('navigate', { input: `${base}/` });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.title === 'Sayfa', 'page loaded', 10000);
    const tabwc = w.tabs.active.view.webContents;

    // --- Ctrl+Shift+E from the page, then from the toolbar
    key(tabwc, 'E', ['control', 'shift']);
    await waitFor(() => w.panel.open, 'panel opened from the page');
    await waitFor(() => ui('document.body.classList.contains("panel-open")'), 'panel shown');
    key(api.ui.webContents, 'E', ['control', 'shift']);
    await waitFor(() => !w.panel.open, 'panel closed from the toolbar');

    // --- Ctrl+M mutes the active tab, again unmutes
    key(tabwc, 'M', ['control']);
    await waitFor(() => w.tabs.active.muted === true, 'muted');
    assert(tabwc.isAudioMuted(), 'audio muted');
    await waitFor(() => ui('!document.querySelector("#toast").hidden && document.querySelector("#toast .toast-text").textContent === "Sekmenin sesi kapatıldı"'), 'muted note');
    key(tabwc, 'M', ['control']);
    await waitFor(() => w.tabs.active.muted === false && !tabwc.isAudioMuted(), 'unmuted');
    await waitFor(() => ui('document.querySelector("#toast .toast-text").textContent === "Sekmenin sesi açıldı"'), 'unmuted note');
    await wait(300);

    // --- a finished download: note with "Show in folder"
    tabwc.downloadURL(`data:text/plain;charset=utf-8,${encodeURIComponent('merhaba')}`);
    await waitFor(() => w.profile.downloads.snapshot().some((d) => d.state === 'completed'), 'download completed', 10000);
    const d = w.profile.downloads.list.find((x) => x.state === 'completed'); // the list keeps the path (the snapshot does not)
    await waitFor(() => ui(`!document.querySelector("#toast").hidden && document.querySelector("#toast .toast-text").textContent === ${JSON.stringify(`${d.name} indirildi`)}`), 'download note');
    assert(await ui('document.querySelector("#toast .toast-act").textContent') === 'Klasörde göster', 'button label');
    await shot('99-dl-toast');
    await ui('document.querySelector("#toast .toast-act").click()');
    await waitFor(() => shown.length === 1, 'show in folder called');
    assert(shown[0] === d.path && fs.existsSync(d.path), `the downloaded file (${shown[0]})`);

    // --- a long name is shortened in the note
    w.downloadFinished({ id: 999, name: `${'a'.repeat(60)}.txt` });
    await waitFor(() => ui('document.querySelector("#toast .toast-text").textContent.includes("…")'), 'long name shortened');
  } finally {
    shell.showItemInFolder = orig;
    srv.close();
  }
};
