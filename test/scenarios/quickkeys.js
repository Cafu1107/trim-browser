'use strict';
// Shortcuts and small helpers: Ctrl+Shift+E opens and closes the side panel (from a page and
// from the toolbar), Ctrl+M mutes and unmutes the active tab with a note, a finished download
// shows a note whose button shows the file in its folder, Ctrl+Shift+K duplicates the tab,
// Ctrl+Shift+T brings back a closed window (or the tab closed after it), and the downloads list
// gets a search box that survives its updates.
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
  assert(String(k('KeyK', { ctrl: true, shift: true })) === 'duplicate-tab', 'Ctrl+Shift+K');
  assert(String(k('KeyK', { ctrl: true })) === 'palette', 'Ctrl+K still the palette');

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

    // --- downloads search: five downloads, a query, an update while typing
    for (let i = 0; i < 4; i++) { tabwc.downloadURL(`data:text/plain;charset=utf-8,${i}`); await wait(150); }
    await waitFor(() => w.profile.downloads.snapshot().filter((x) => x.state === 'completed').length === 5, 'five downloads', 10000);
    w.run('downloads');
    await waitFor(() => ui('!!document.querySelector("#downloads-pop .dp-search")'), 'search box');
    const pick = w.profile.downloads.snapshot()[1].name;
    await ui(`(() => { const i = document.querySelector('#downloads-pop .dp-search'); i.focus(); i.value = ${JSON.stringify(pick)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(() => ui('document.querySelectorAll("#downloads-pop .dl").length === 1'), 'one match');
    w.changed();
    await wait(300);
    assert(await ui(`document.querySelector('#downloads-pop .dp-search').value === ${JSON.stringify(pick)} && document.activeElement === document.querySelector('#downloads-pop .dp-search') && document.querySelectorAll('#downloads-pop .dl').length === 1`), 'query and focus kept through an update');
    await ui(`(() => { const i = document.querySelector('#downloads-pop .dp-search'); i.value = 'yokboyle'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await waitFor(() => ui('document.querySelector("#downloads-pop .dp-empty") && document.querySelector("#downloads-pop .dp-empty").textContent === "Eşleşen indirme yok"'), 'no match note');
    w.run('downloads'); // toggles it closed
    await waitFor(() => ui('document.querySelector("#downloads-pop").hidden'), 'downloads closed');

    // --- Ctrl+Shift+K duplicates the page next to it
    const at = w.tabs.indexOf(w.tabs.active);
    const n = w.tabs.tabs.length;
    key(tabwc, 'K', ['control', 'shift']);
    await waitFor(() => w.tabs.tabs.length === n + 1, 'duplicated');
    await waitFor(() => w.tabs.tabs[at + 1].url === `${base}/`, 'the copy is next to it');

    // --- a closed window comes back; a tab closed after it comes back first
    const w2 = api.openWindow({ urls: [`${base}/ikinci`] });
    await waitFor(() => w2.tabs.tabs.some((t) => t.url === `${base}/ikinci` && !t.loading), 'second window');
    w2.win.close();
    await waitFor(() => !api.windows.includes(w2), 'second window closed');
    assert(w.buildState().reopenWindow && w.buildState().closedWindow, 'next Ctrl+Shift+T is the window');
    await wait(20);
    w.run('close-tab'); // the copy
    await waitFor(() => w.tabs.tabs.length === n, 'copy closed');
    assert(!w.buildState().reopenWindow && w.buildState().closedWindow, 'now the tab comes first');
    const tabNow = w.tabs.active.view.webContents;
    key(tabNow, 'T', ['control', 'shift']);
    await waitFor(() => w.tabs.tabs.length === n + 1, 'tab reopened first');
    key(w.tabs.active.view.webContents, 'T', ['control', 'shift']);
    await waitFor(() => api.windows.length === 2, 'window reopened');
    const w3 = api.windows.find((x) => x !== w);
    await waitFor(() => w3.tabs.tabs.some((t) => t.url === `${base}/ikinci`), 'with its tab');
    assert(!w.buildState().closedWindow, 'nothing left to reopen');
    w3.win.close();
    await waitFor(() => api.windows.length === 1, 'closed again');

    // --- close duplicate tabs: the active one stays, a #part doesn't make it different; Undo
    // puts them back where they were
    for (const u of [`${base}/`, `${base}/#iki`, `${base}/ikinci`]) w.tabs.create(u, { activate: false, sleeping: true, title: 'kopya' });
    const dupAt = w.tabs.tabs.length;
    w.tabs.activate(w.tabs.tabs.find((t) => t.url === `${base}/ikinci`).id);
    const keepId = w.tabs.activeId;
    const urls = () => w.tabs.tabs.map((t) => t.url.replace(base, '')).join(' ');
    const beforeDup = urls();
    const dups = w.duplicateTabs().map((t) => t.url.replace(base, ''));
    assert(dups.length === w.tabs.tabs.filter((t) => /^http/.test(t.url) && t.url.replace(/#.*$/, '') === `${base}/`).length - 1, `duplicates found (${dups} of ${beforeDup})`);
    assert(!w.duplicateTabs().some((t) => t.id === keepId), 'never the active tab');
    w.run('close-duplicates');
    await waitFor(() => !w.duplicateTabs().length, 'duplicates closed');
    assert(w.tabs.activeId === keepId && w.tabs.tabs.filter((t) => t.url.startsWith(`${base}/`)).length === 2, `one of each left (${urls()})`);
    await waitFor(() => ui('!document.querySelector("#toast").hidden && /yinelenen sekme kapatıldı/.test(document.querySelector("#toast .toast-text").textContent)'), 'a note with the count');
    await shot('99-dup-toast');
    await ui('document.querySelector("#toast .toast-act").click()');
    await waitFor(() => urls() === beforeDup, `Undo puts them back in place (${urls()} vs ${beforeDup})`);
    assert(w.tabs.activeId === keepId, 'the active tab stays active');
    assert(dupAt === w.tabs.tabs.length, 'same count');
  } finally {
    shell.showItemInFolder = orig;
    srv.close();
  }
};
