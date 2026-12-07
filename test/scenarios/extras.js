'use strict';
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log, run }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const dlDir = path.join(app.getPath('userData'), 'dl');
  fs.mkdirSync(dlDir, { recursive: true });
  app.setPath('downloads', dlDir); // never touch the real Downloads folder

  run('navigate', { input: 'example.com' });
  await loaded();

  // zoom chip
  run('zoom-in'); run('zoom-in');
  await wait(300);
  assert(tabs.snapshot()[0].zoom === 125, `zoom 125 (${tabs.snapshot()[0].zoom})`);
  assert(await ui('document.getElementById("zoom-chip").textContent') === '125%', 'zoom chip');
  run('zoom-reset');

  // download
  tabs.active.view.webContents.downloadURL('data:text/plain;charset=utf-8,merhaba%20trim');
  await waitFor(() => fs.readdirSync(dlDir).length > 0 && api.stores && true, 'download file', 10000);
  await wait(500);
  log('downloaded:', fs.readdirSync(dlDir));
  assert(!(await ui('document.getElementById("btn-downloads").hidden')), 'downloads button visible');
  await ui('document.getElementById("btn-downloads").click()');
  await wait(400);
  await shot('21-downloads');
  await ui('window.__gz.Overlay.close()');

  // shield popover
  await ui('document.getElementById("btn-shield").click()');
  await wait(400);
  await shot('22-shield');
  await ui('document.querySelector("#shield-pop .switch").click()');
  await wait(300);
  assert(api.settings().blockTrackers === false, 'toggle blocking off');
  await ui('window.__gz.Overlay.close()');
  run('toggle-blocking');

  // move tab
  run('new-tab', { url: 'example.org' });
  await loaded();
  const ids = tabs.tabs.map((t) => t.id);
  run('move-tab', { id: ids[1], index: 0 });
  await wait(300);
  assert(tabs.tabs[0].id === ids[1], 'tab moved');
  const order = await ui('[...document.querySelectorAll("#tabs .tab")].map(t => +t.dataset.id).join(",")');
  assert(order === tabs.tabs.map((t) => t.id).join(','), `ui order ${order}`);
  await shot('23-two-tabs');
};
