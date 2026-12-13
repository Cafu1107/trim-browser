'use strict';
// Download folder: the default is the system's Downloads, a chosen folder is used instead (and
// picked from settings), a folder that disappeared falls back, and "ask each time" leaves the
// entry out of the list until a place is chosen; cancelling the dialog leaves no trace.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-dl-'));
  const def = path.join(root, 'Varsayilan');
  const mine = path.join(root, 'Benim klasörüm');
  const chosen = path.join(root, 'Seçilen');
  for (const d of [def, mine, chosen]) fs.mkdirSync(d);
  app.setPath('downloads', def); // never touch the real Downloads folder
  const w = api.current;
  const ses = w.profile.session;
  const dl = (name) => w.tabs.active.view.webContents.downloadURL(`data:text/plain;charset=utf-8,${encodeURIComponent(name)}`);
  const files = (d) => fs.readdirSync(d);
  const listed = () => w.profile.downloads.snapshot();

  try {
    // --- settings page shows the default folder by its path
    w.run('navigate', { input: 'trim://settings/' });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith('trim://settings'), 'settings');
    await waitFor(() => page(`document.getElementById('dl-dir').textContent.includes(${JSON.stringify(def)})`), 'default folder shown');
    assert(await page('document.getElementById("dl-dir-reset").hidden'), 'no reset for the default');

    // --- pick a folder (dialog stubbed)
    const orig = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [mine] });
    try {
      await page('document.getElementById("dl-dir-pick").click()');
      await waitFor(() => api.settings().downloadDir === mine, 'folder saved');
    } finally { dialog.showOpenDialog = orig; }
    await waitFor(() => page(`document.getElementById('dl-dir').textContent === ${JSON.stringify(mine)} && !document.getElementById('dl-dir-reset').hidden`), 'chosen folder shown');
    await page('document.getElementById("downloads-sec").scrollIntoView()');
    await shot('99-dl-folder');

    dl('bir');
    await waitFor(() => files(mine).length === 1, 'downloaded into the chosen folder', 10000);
    assert(files(def).length === 0, 'not into the default');

    // --- the folder is gone: back to the default
    fs.rmSync(mine, { recursive: true, force: true });
    dl('iki');
    await waitFor(() => files(def).length === 1, 'fallback to the default folder', 10000);
    assert(api.setSetting('downloadDir', 'goreli/yol') === false, 'relative path refused');

    // --- ask each time: a place chosen in the "dialog" (set by the test before it would show)
    api.setSetting('downloadDir', '');
    api.setSetting('askDownload', true);
    let mode = 'choose';
    const answer = (_e, item) => { if (mode === 'choose') item.setSavePath(path.join(chosen, 'secilen.txt')); else item.cancel(); };
    ses.on('will-download', answer);
    const before = listed().length;
    dl('üç');
    await waitFor(() => fs.existsSync(path.join(chosen, 'secilen.txt')), 'saved where chosen', 10000);
    await waitFor(() => listed().length === before + 1 && listed()[0].name === 'secilen.txt', 'listed under the chosen name');
    assert(w.profile.downloads.list[0].path === path.join(chosen, 'secilen.txt'), 'path updated');

    // --- dialog cancelled: nothing listed, nothing written
    mode = 'cancel';
    dl('dört');
    await wait(1500);
    assert(listed().length === before + 1 && w.profile.downloads.list.length === before + 1, 'cancelled save leaves no entry');
    assert(files(def).length === 1, 'nothing written');
    ses.removeListener('will-download', answer);
  } finally {
    api.setSetting('askDownload', false);
    fs.rmSync(root, { recursive: true, force: true });
  }
};
