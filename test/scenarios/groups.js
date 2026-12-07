'use strict';
// Tab groups: restore, chips, collapse, keyboard cycling, editor, opener/neighbor rules, drag to join/leave.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const at = (i) => tabs.tabs[i];
  const gOf = (i) => tabs.groups.get(at(i).groupId);

  // ---- restored from the session (ids are remapped)
  await waitFor(() => tabs.groups.size === 2, 'two groups restored');
  const research = gOf(0);
  assert(research && research.title === 'Araştırma' && research.color === 'green', 'named group restored');
  assert(at(1).groupId === research.id && !at(2).groupId, 'membership restored');
  const purple = gOf(3);
  assert(purple && purple.collapsed && purple.title === '' && purple.color === 'purple', 'collapsed unnamed group restored');
  await waitFor(() => ui('document.querySelectorAll("#tabs .tgroup").length === 2'), 'two chips');
  assert(await ui('document.querySelectorAll("#tabs .tab.collapsed").length') === 1, 'collapsed tab hidden');
  assert(await ui(`document.querySelector('.tgroup[data-gid="${purple.id}"] .tg-count').textContent`) === '1', 'collapsed chip shows count');
  assert(await ui(`document.querySelector('.tgroup[data-gid="${research.id}"] .tg-title').textContent`) === 'Araştırma', 'chip title');
  assert(await ui(`document.querySelector('.tab[data-id="${at(0).id}"]').dataset.color`) === 'green', 'tab carries group color');
  await shot('80-groups');

  // ---- Ctrl+Tab skips tabs of collapsed groups
  w.run('next-tab');
  await waitFor(() => tabs.activeId === at(0).id, 'cycled past the collapsed group to the first tab');
  w.run('prev-tab');
  await waitFor(() => tabs.activeId === at(2).id, 'cycled back');

  // ---- chip click expands / collapses
  await ui(`document.querySelector('.tgroup[data-gid="${purple.id}"]').click()`);
  await waitFor(() => !purple.collapsed, 'expanded by click');
  await waitFor(() => ui('document.querySelectorAll("#tabs .tab.collapsed").length === 0'), 'tab visible again');

  // collapsing the group you are in moves you out of it
  w.run('activate-tab', at(0).id);
  w.run('group-toggle', research.id);
  await waitFor(() => research.collapsed && tabs.activeId === at(2).id, 'active moved to the nearest tab outside');
  // activating a hidden tab opens its group
  w.run('activate-tab', at(1).id);
  await waitFor(() => !research.collapsed, 'activating a tab expands its group');

  // ---- new group from the keyboard path opens the editor without animation
  const lone = at(2);
  w.run('tab-group', { id: lone.id });
  await waitFor(() => ui('window.__gz.Overlay.name === "group"'), 'editor open');
  const fresh = tabs.groups.get(lone.groupId);
  assert(fresh && fresh.color !== 'green' && fresh.color !== 'purple', `unused color picked (${fresh && fresh.color})`);
  assert(!(await ui('document.getElementById("grp-pop").classList.contains("open")')), 'keyboard-opened editor does not animate');
  assert(await ui('document.activeElement.id') === 'gp-name', 'name field focused');
  await ui('(() => { const i = document.getElementById("gp-name"); i.value = "  Okunacaklar  "; i.dispatchEvent(new Event("input")); })()');
  await waitFor(() => fresh.title === 'Okunacaklar', 'title trimmed and saved');
  await ui('document.querySelector(\'.gp-c[data-color="orange"]\').click()');
  await waitFor(() => fresh.color === 'orange', 'color changed');
  assert(await ui('document.querySelector(\'.gp-c[data-color="orange"]\').getAttribute("aria-checked")') === 'true', 'swatch checked');
  await shot('81-group-editor');
  await ui('document.getElementById("gp-name").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))');
  await waitFor(() => ui('window.__gz.Overlay.name === null'), 'Enter closes the editor');

  // ---- tab menu entries
  const labels = w.groupItems(lone).map((i) => i.label);
  assert(labels.includes('Sekmeyi yeni gruba ekle') && labels.includes('Gruba ekle') && labels.includes('Gruptan çıkar'), `menu items (${labels})`);
  const sub = w.groupItems(lone).find((i) => i.submenu).submenu.map((i) => i.label);
  assert(sub.includes('Araştırma') && sub.includes('Adsız grup (1 sekme)'), `add-to submenu (${sub})`);

  // ---- a link opened from a grouped tab joins the group
  const opener = at(0);
  const child = tabs.create('trim://newtab/', { index: tabs.childIndex(opener), openerId: opener.id, activate: false });
  assert(child.groupId === research.id, 'child tab joined opener group');
  // ...but a plain new tab at the end does not
  const plain = tabs.create('trim://newtab/', { activate: false });
  assert(!plain.groupId, 'new tab at the end stays ungrouped');

  // ---- neighbor rules on move
  const runIdx = () => tabs.tabs.map((t, i) => (t.groupId === research.id ? i : -1)).filter((i) => i >= 0);
  tabs.move(plain.id, runIdx()[1]);
  assert(plain.groupId === research.id, 'dropped between two group tabs joins');
  tabs.move(plain.id, tabs.tabs.length - 1);
  assert(!plain.groupId, 'moved away leaves the group');
  // edge hints from the drag: join at the left edge, leave at the left edge
  tabs.move(plain.id, runIdx()[0], research.id);
  assert(plain.groupId === research.id && tabs.indexOf(plain) === runIdx()[0], 'edge hint joins');
  tabs.move(plain.id, tabs.indexOf(plain), null);
  assert(!plain.groupId, 'edge hint leaves');
  const contiguous = (gid) => { const r = tabs.tabs.map((t, i) => (t.groupId === gid ? i : -1)).filter((i) => i >= 0); return r.every((v, i) => i === 0 || v === r[i - 1] + 1); };
  for (const g of tabs.groups.values()) assert(contiguous(g.id), `group ${g.id} stays together`);

  // ---- real drag: drop an ungrouped tab past the middle of the purple chip
  const uiwc = api.ui.webContents;
  await waitFor(() => ui(`!!document.querySelector('.tgroup[data-gid="${purple.id}"]') && !!document.querySelector('.tab[data-id="${plain.id}"]:not(.grouped)')`), 'purple chip and the loose tab on screen');
  const pt = await ui(`(() => {
    const r = (el) => el.getBoundingClientRect();
    const tab = r(document.querySelector('.tab[data-id="${plain.id}"]'));
    const chip = r(document.querySelector('.tgroup[data-gid="${purple.id}"]'));
    return { x: Math.round(tab.left + tab.width / 2), y: Math.round(tab.top + tab.height / 2), tx: Math.round(chip.left + chip.width * 0.8), ty: Math.round(chip.top + chip.height / 2) };
  })()`);
  uiwc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    uiwc.sendInputEvent({ type: 'mouseMove', x: Math.round(pt.x + ((pt.tx - pt.x) * i) / 8), y: pt.ty, button: 'left', modifiers: ['leftButtonDown'] });
    await wait(30);
  }
  await wait(80);
  uiwc.sendInputEvent({ type: 'mouseUp', x: pt.tx, y: pt.ty, button: 'left', clickCount: 1 });
  await waitFor(() => plain.groupId === purple.id, 'dragged onto chip joins the group');
  assert(tabs.indexOf(plain) === tabs.tabs.findIndex((t) => t.groupId === purple.id), 'placed first in the group');

  // ---- a closed tab reopens inside its group
  const last = tabs.tabs.filter((t) => t.groupId === research.id).at(-1);
  tabs.close(last.id);
  w.run('reopen-tab');
  await waitFor(() => tabs.active.url === last.url && tabs.active.groupId === research.id, 'reopened into its group');

  // ---- new tab in group, ungroup, close group
  const nt = tabs.newTabInGroup(research.id);
  assert(nt.groupId === research.id && tabs.activeId === nt.id, 'new tab in group is active and grouped');
  assert(runIdx().at(-1) === tabs.indexOf(nt), 'added at the end of the group');
  const before = tabs.tabs.length;
  w.run('group-ungroup', fresh.id);
  assert(!tabs.groups.has(fresh.id) && !lone.groupId && tabs.tabs.length === before, 'ungroup keeps the tabs');
  const purpleCount = tabs.tabs.filter((t) => t.groupId === purple.id).length;
  w.run('group-close', purple.id);
  await waitFor(() => !tabs.groups.has(purple.id) && tabs.tabs.length === before - purpleCount, 'close group closes its tabs');
  await waitFor(() => ui(`!document.querySelector('.tgroup[data-gid="${purple.id}"]')`), 'chip removed');

  // ---- session keeps groups
  const data = w.sessionData();
  assert(data.groups.length === 1 && data.groups[0].title === 'Araştırma', 'session groups');
  assert(data.tabs.filter((t) => t.group === research.id).length === runIdx().length, 'session memberships');

  // ---- vertical layout: chip is a header row with the tabs indented
  api.setSetting('tabLayout', 'vertical');
  await waitFor(() => ui('document.querySelectorAll("#side-tabs .tgroup").length === 1'), 'chip in sidebar');
  await ui('document.querySelector("#side-tabs .tgroup").click()');
  await waitFor(() => research.collapsed, 'collapsed from the sidebar');
  await wait(150);
  await shot('82-groups-vertical');
  log('groups ok');
};
