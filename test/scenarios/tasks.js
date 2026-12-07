'use strict';
// Task manager: processes with their tabs, memory/CPU, sleep / wake / close, sorting.
const path = require('path');
const { matchShortcut } = require(path.join(__dirname, '..', '..', 'src', 'main', 'shortcuts.js'));
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, log }) => {
  const w = api.current;
  assert(JSON.stringify(matchShortcut({ type: 'keyDown', shift: true, code: 'Escape' })) === '["task-manager"]', 'Shift+Esc mapped');
  await waitFor(() => w.tabs.active.url.startsWith('https://example.com') && !w.tabs.active.loading, 'example.com loaded', 20000);

  // a second awake background tab
  w.run('new-tab', { url: 'example.org' });
  await waitFor(() => w.tabs.active.url.startsWith('https://example.org') && !w.tabs.active.loading, 'example.org loaded', 20000);
  const org = w.tabs.active;
  w.run('select-tab', 1);

  api.run('task-manager');
  await waitFor(() => w.tabs.active.url.startsWith('trim://tasks'), 'task manager tab');
  await waitFor(() => page('document.querySelectorAll("#rows tr").length >= 4'), 'process rows');
  const text = await page('document.getElementById("rows").innerText');
  for (const s of ['Trim (ana işlem)', 'GPU işlemi', 'Tarayıcı arayüzü', 'Example Domain']) assert(text.includes(s), `row "${s}"`);
  const snap = await page('trim.invoke("tasks")');
  assert(snap.total.mem > 20 * 1048576, `total memory (${snap.total.mem})`);
  assert(snap.rows.some((r) => r.type === 'Browser') && snap.rows.every((r) => r.mem >= 0 && r.cpu >= 0), 'browser row, sane numbers');
  const owned = snap.rows.flatMap((r) => r.owners.filter((o) => o.kind === 'tab').map((o) => o.tabId));
  assert(owned.includes(org.id), 'background tab mapped to its process');
  assert(await page('document.title') === 'Görev yöneticisi', 'page title');
  await wait(1200); // second sample has real CPU numbers
  await shot('70-task-manager');

  // sort by PID ascending
  const clicked = await page('(() => { try { document.querySelector("[data-sort=pid]").click(); return "ok"; } catch (e) { return String(e && e.stack || e); } })()');
  assert(clicked === 'ok', `sort click (${clicked})`);
  const pids = await page('[...document.querySelectorAll("#rows td.c-pid")].map((td) => Number(td.textContent))');
  assert(pids.every((p, i) => i === 0 || pids[i - 1] <= p), `sorted by pid (${pids})`);
  assert(await page('document.querySelector("[data-sort=pid]").getAttribute("aria-sort")') === 'ascending', 'aria-sort');

  // sleep the background tab from its row
  await page(`document.querySelector('[data-act=sleep][data-ids="${org.id}"]').click()`);
  await waitFor(() => !org.view, 'tab put to sleep');
  await waitFor(() => page(`!!document.querySelector('#sleeping [data-tab="${org.id}"]')`), 'listed under sleeping tabs');
  await waitFor(() => page('document.getElementById("msg").textContent === "1 sekme uyutuldu."'), 'slept message');

  // the tab on screen can't be put to sleep
  const self = w.tabs.active.id;
  assert(await page(`(() => { const b = document.querySelector('[data-act=sleep][data-ids*="${self}"]'); return !b || b.disabled; })()`), 'active tab sleep disabled');

  // wake it from the list, then come back
  await page(`document.querySelector('#sleeping button.btn[data-tab="${org.id}"]').click()`);
  await waitFor(() => w.tabs.activeId === org.id && org.view, 'woken and activated');
  w.run('activate-tab', self);
  await waitFor(() => w.tabs.activeId === self, 'back on task manager');

  // sleep everything in the background
  await page('document.getElementById("sleep-all").click()');
  await waitFor(() => w.tabs.tabs.filter((t) => t.id !== self).every((t) => !t.view), 'background tabs asleep');

  // close a tab from its row
  await waitFor(() => page(`!!document.querySelector('#sleeping button.t[data-tab="${org.id}"]')`), 'sleeping list refreshed');
  await page(`document.querySelector('#sleeping button.t[data-tab="${org.id}"]').click()`);
  await waitFor(() => w.tabs.activeId === org.id && org.view, 'title click activates');
  w.run('activate-tab', self);
  await waitFor(() => page(`!!document.querySelector('[data-act=close][data-ids="${org.id}"]')`), 'close button for the tab');
  await page(`document.querySelector('[data-act=close][data-ids="${org.id}"]').click()`);
  await waitFor(() => !w.tabs.get(org.id), 'tab closed');

  // private tabs are labelled
  api.run('new-private-window');
  await waitFor(() => api.windows.some((x) => x.private && x.win.isVisible()), 'private window');
  const pw = api.windows.find((x) => x.private);
  await waitFor(async () => {
    const s = await w.tabs.activeView().webContents.executeJavaScript('trim.invoke("tasks")');
    return s.rows.some((r) => r.owners.some((o) => o.kind === 'tab' && o.private));
  }, 'private tab in task manager');
  pw.run('close-window');
  await waitFor(() => !api.windows.includes(pw), 'private closed');
  log('tasks ok');
};
