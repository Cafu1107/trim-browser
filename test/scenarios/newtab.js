'use strict';
// New tab page: most visited list, rich and minimal styles, empty state, light theme, narrow window.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, run }) => {
  const w = api.current;
  const tabs = w.tabs;
  const ready = () => waitFor(() => page('document.querySelectorAll("#sites .site").length > 0 || !document.getElementById("sites-empty").hidden'), 'new tab rendered');
  const overflow = () => page('document.documentElement.scrollWidth - innerWidth');

  await ready();
  const rows = await page('[...document.querySelectorAll("#sites .site")].map((a) => [a.querySelector(".name").textContent, !!a.querySelector(".host")])');
  assert(rows.length === 7, `seven sites (${rows.length})`);
  assert(rows[0][0] === 'Google' && rows[0][1], 'title plus host');
  assert(await page('getComputedStyle(document.getElementById("clock")).display') !== 'none', 'clock in rich style');
  assert(/1\.284|1,284/.test(await page('document.getElementById("stats").textContent')), 'blocked total shown');
  assert(await overflow() <= 0, 'no horizontal scroll');
  await shot('100-newtab-rich');

  api.setSetting('newtabStyle', 'minimal');
  await waitFor(async () => (await page('getComputedStyle(document.getElementById("clock")).display')) === 'none', 'no clock in minimal');
  assert(await page('document.getElementById("stats").textContent') === '', 'no stats in minimal');
  await shot('101-newtab-minimal');

  api.setSetting('theme', 'light');
  await wait(400);
  await shot('102-newtab-light');
  api.setSetting('theme', 'dark');
  api.setSetting('newtabStyle', 'rich');

  w.win.setSize(700, 640);
  await wait(500);
  assert(await overflow() <= 0, 'no horizontal scroll in a narrow window');
  await shot('103-newtab-narrow');
  w.win.setSize(1280, 800);

  // empty: no history yet
  api.stores.historyIndex.map.clear();
  run('reload');
  await waitFor(() => page('!document.getElementById("sites-empty").hidden'), 'empty state shown');
  assert(await page('document.querySelectorAll("#sites .site").length') === 0, 'no rows');
  await shot('104-newtab-empty');
  void tabs;
};
