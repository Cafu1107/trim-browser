'use strict';
// Split view: restore, both panes on screen, focus follows clicks, divider drag, swap,
// pairs move/group/sleep together, closing a pane, opening links in the other pane.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const [A, B, C] = tabs.tabs;

  // ---- restored as a pair, asleep until shown
  assert(A.splitId && A.splitId === B.splitId && !C.splitId, 'pair restored');
  assert(tabs.splits.get(A.splitId).ratio === 0.4, 'ratio restored');
  assert(!A.view && !B.view && tabs.attached.size === 1, 'only the active tab is on screen');
  await waitFor(() => ui('document.getElementById("split").hidden'), 'no divider without a split on screen');

  // ---- showing one half shows both
  w.run('activate-tab', A.id);
  await waitFor(() => A.view && B.view && tabs.attached.size === 2, 'both panes awake and attached');
  const rect = w.contentRect();
  const la = A.view.getBounds();
  const lb = B.view.getBounds();
  assert(la.x < lb.x && la.y === lb.y && la.height === lb.height, `side by side (${JSON.stringify([la, lb])})`);
  assert(Math.abs(la.width + 4 - Math.round((rect.width - 10) * 0.4)) <= 1, `left pane width follows ratio (${la.width})`);
  await waitFor(() => ui('!document.getElementById("split").hidden'), 'divider shown');
  await waitFor(() => ui(`document.querySelector('.tab[data-id="${B.id}"]').classList.contains('paired')`), 'partner tab marked');
  const ringLeft = await ui('parseFloat(document.getElementById("sp-ring").style.left)');
  assert(ringLeft === 0, 'ring around the left pane');
  assert(await ui(`document.querySelector('.tab[data-id="${A.id}"]').classList.contains('split-l')`), 'left tab class');
  await waitFor(() => A.view && !A.view.webContents.isLoading() && !B.view.webContents.isLoading(), 'panes loaded');
  await shot('90-split');

  // ---- clicking into the other pane makes it active
  assert(tabs.activeId === A.id, 'loading the other pane did not steal the active pane');
  const bwc = B.view.webContents;
  bwc.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 });
  bwc.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 });
  await waitFor(() => tabs.activeId === B.id, 'a click moved the active pane');
  await waitFor(() => ui('parseFloat(document.getElementById("sp-ring").style.left) > 0'), 'ring follows');
  assert(tabs.attached.size === 2, 'still two panes');

  // ---- the visible half never sleeps
  assert(!tabs.sleep(A) && A.view, 'partner pane does not sleep');
  A.lastActive = 0;
  tabs.sweep(1);
  assert(A.view, 'sweep leaves the partner pane awake');

  // ---- drag the divider to ~60%
  const uiwc = api.ui.webContents;
  const p = await ui(`(() => { const d = document.getElementById('sp-div').getBoundingClientRect(); const h = document.getElementById('hole-inner').getBoundingClientRect(); return { x: Math.round(d.left + d.width / 2), y: Math.round(d.top + d.height / 2), tx: Math.round(h.left + 5 + (h.width - 10) * 0.6) }; })()`);
  uiwc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await waitFor(() => w.overlayOpen, 'UI on top while dragging');
  for (let i = 1; i <= 8; i++) {
    uiwc.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x + ((p.tx - p.x) * i) / 8), y: p.y, button: 'left', modifiers: ['leftButtonDown'] });
    await wait(30);
  }
  uiwc.sendInputEvent({ type: 'mouseUp', x: p.tx, y: p.y, button: 'left', clickCount: 1 });
  await waitFor(() => !w.overlayOpen, 'pages back on top after the drag');
  const ratio = tabs.splits.get(A.splitId).ratio;
  assert(Math.abs(ratio - 0.6) < 0.02, `ratio dragged to 0.6 (${ratio})`);
  assert(Math.abs(A.view.getBounds().width + 4 - Math.round((rect.width - 10) * ratio)) <= 1, 'panes resized');
  const kids = w.win.contentView.children;
  assert(kids[kids.length - 1] !== w.ui && kids.includes(A.view) && kids.includes(B.view), 'z-order restored');
  await ui('document.getElementById("sp-div").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
  await waitFor(() => tabs.splits.get(A.splitId).ratio === 0.5, 'double-click centers');

  // ---- swap
  w.run('split-swap');
  assert(tabs.indexOf(B) < tabs.indexOf(A), 'swapped in the strip');
  assert(B.view.getBounds().x < A.view.getBounds().x, 'swapped on screen');
  w.run('split-swap');

  // ---- a pair moves as one; nothing lands between its halves
  tabs.move(A.id, 2);
  assert(tabs.tabs.map((t) => t.id).join() === [C.id, A.id, B.id].join(), `pair moved together (${tabs.tabs.map((t) => t.id)})`);
  tabs.move(C.id, 1); // between A and B
  assert(tabs.indexOf(C) === 2, 'single tab dropped after the pair');
  const child = tabs.create('trim://newtab/', { index: tabs.indexOf(A) + 1, activate: false });
  assert(tabs.indexOf(child) === tabs.indexOf(B) + 1, 'new tab never splits a pair');
  tabs.close(child.id);

  // ---- groups take both halves
  const g = tabs.newGroup([A.id]);
  assert(A.groupId === g.id && B.groupId === g.id, 'grouping one half groups both');
  tabs.removeFromGroup(B.id);
  assert(!A.groupId && !B.groupId && !tabs.groups.size, 'ungrouping one half ungroups both');

  // ---- menus
  const labels = w.splitItems(A).map((i) => i.label);
  assert(labels.includes('Bölmelerin yerini değiştir') && labels.includes('Bölünmüş görünümü kapat'), `split tab menu (${labels})`);
  assert(w.splitItems(C)[0].label === 'Etkin sekmeyle yan yana aç', 'other tab: open side by side');
  const st = await ui('window.__gz.render().split');
  assert(st && st.left === A.id && st.right === B.id, 'split in UI state');

  // ---- session keeps the pair and its ratio
  const data = w.sessionData();
  assert(data.tabs[tabs.indexOf(A)].split === 0.5 && data.tabs[tabs.indexOf(B)].split === undefined, 'session split');

  // ---- unsplit, then pair another tab with the active one
  w.run('split-close');
  await waitFor(() => !A.splitId && !B.splitId && tabs.attached.size === 1, 'unsplit leaves one pane');
  assert(B.view.getBounds().width === rect.width || tabs.activeId === B.id, 'active pane full width');
  w.run('activate-tab', A.id);
  w.run('split-with', C.id);
  await waitFor(() => A.splitId && A.splitId === C.splitId && tabs.activeId === C.id && tabs.indexOf(C) === tabs.indexOf(A) + 1, 'split with an existing tab');

  // ---- closing a pane: the other one takes the whole page
  tabs.close(C.id);
  await waitFor(() => tabs.activeId === A.id && !A.splitId && tabs.attached.size === 1, 'other pane becomes the page');
  assert(A.view.getBounds().width === rect.width, 'full width again');

  // ---- links open in the other pane
  w.openInSplit(A, 'trim://settings/');
  const right = tabs.partner(A);
  await waitFor(() => right && right.url.startsWith('trim://settings') && tabs.activeId === right.id, 'link started a split');
  w.openInSplit(A, 'trim://history/');
  await waitFor(() => (right.displayUrl || right.url).startsWith('trim://history') && tabs.partner(A) === right, 'second link reused the other pane');

  // ---- split with a new tab focuses the address bar
  w.run('split-close');
  w.run('activate-tab', A.id);
  const n = tabs.tabs.length;
  w.run('split-new');
  await waitFor(() => tabs.tabs.length === n + 1 && tabs.partner(A) && tabs.activeId === tabs.partner(A).id, 'split with new tab');
  await waitFor(() => ui('document.activeElement.id === "address"'), 'address focused');

  // ---- vertical layout
  api.setSetting('tabLayout', 'vertical');
  await waitFor(() => ui('!!document.querySelector("#side-tabs .tab.split-r")'), 'pair in the sidebar');
  await wait(300);
  await shot('91-split-vertical');
  log('split ok');
};
