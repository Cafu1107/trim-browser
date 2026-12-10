'use strict';
// Pinned tabs: restored from the session, always first, icon only, no close button; pinning takes
// a tab out of its group, links from a pinned tab open after the pinned ones, drags keep the two
// kinds apart, splitting unpins, a middle click does not close one, and the session keeps them.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log, run }) => {
  const tabs = api.tabs;
  const order = () => tabs.tabs.map((t) => `${t.url.replace(/^trim:\/\/|\/$/g, '')}${t.pinned ? '*' : ''}`).join(' ');
  const byUrl = (u) => tabs.tabs.find((t) => t.url.startsWith(`trim://${u}`));
  const el = (t) => `document.querySelector('.tab[data-id="${t.id}"]')`;
  await waitFor(() => tabs.tabs.length === 5, 'session restored');
  log('restored:', order());

  // 1. restored pinned, drawn as an icon with no close button
  const hist = byUrl('history');
  assert(hist.pinned && tabs.indexOf(hist) === 0, 'pinned tab restored first');
  await waitFor(() => ui(`${el(hist)}.classList.contains('pinned')`), 'pinned class');
  const w = await ui(`${el(hist)}.getBoundingClientRect().width`);
  assert(w <= 44, `icon-sized (${w}px)`);
  assert(await ui(`getComputedStyle(${el(hist)}.querySelector('.tab-x')).display`) === 'none', 'no close button');

  // 2. pinning a grouped tab takes it out of the group, to the end of the pinned ones
  const set = byUrl('settings');
  run('pin-tab', set.id);
  await wait(100);
  log('pinned settings:', order());
  assert(set.pinned && tabs.indexOf(set) === 1 && !set.groupId, `pinned after the other pinned tab, ungrouped (${order()})`);
  assert(tabs.groups.size === 1, 'group still there with its other tab');

  // 3. tabs opened from a pinned tab go after the pinned ones
  const child = tabs.create('trim://newtab/?child', { index: tabs.childIndex(hist), openerId: hist.id, activate: false });
  assert(tabs.indexOf(child) === 2 && !child.pinned, `child after the pinned tabs (${order()})`);
  tabs.close(child.id);

  // 4. moves keep pinned and unpinned apart
  tabs.move(hist.id, 4);
  assert(tabs.indexOf(hist) === 1, `pinned tab stays among pinned (${order()})`);
  const bm = byUrl('bookmarks');
  tabs.move(bm.id, 0);
  assert(tabs.indexOf(bm) === 2 && !bm.pinned, `unpinned tab can't go in front (${order()})`);
  tabs.move(hist.id, 0);

  // 5. a middle click does not close a pinned tab
  await ui(`${el(hist)}.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))`);
  await wait(200);
  assert(tabs.get(hist.id), 'still open after a middle click');

  // 6. the session keeps pinned tabs, without a group
  const saved = api.current.sessionData().tabs;
  assert(saved[0].pinned === true && saved[1].pinned === true && !saved[1].group && !saved[2].pinned, 'session data');

  await shot('95-pinned-tabs');

  // 7. sidebar: pinned tabs are tiles in a row
  api.setSetting('tabLayout', 'vertical');
  await wait(400);
  const tile = await ui(`(() => { const a = ${el(hist)}.getBoundingClientRect(), b = ${el(set)}.getBoundingClientRect(); return { aw: a.width, same: Math.abs(a.top - b.top) < 1, side: document.getElementById('side-tabs').getBoundingClientRect().width }; })()`);
  log('sidebar tiles:', JSON.stringify(tile));
  assert(tile.same && tile.aw < tile.side / 2, 'pinned tiles share a row');
  await shot('96-pinned-sidebar');
  api.setSetting('tabLayout', 'horizontal');
  await wait(200);

  // 8. splitting with a pinned tab unpins it
  run('activate-tab', set.id);
  run('split-new');
  await wait(300);
  assert(!set.pinned && set.splitId, `split tab unpinned (${order()})`);
  run('split-close');

  // 9. unpinning puts the tab right after the pinned ones
  run('pin-tab', hist.id);
  await wait(100);
  assert(!hist.pinned && tabs.indexOf(hist) === 0 && !tabs.tabs.some((t) => t.pinned), `unpinned (${order()})`);
  log('end:', order());
};
