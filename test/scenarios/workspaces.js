'use strict';
// Workspaces: new one starts empty and frees the old tabs, switching back restores them
// (asleep, the active one awake), move a tab across, rename and delete from the panel,
// saved with the session and restored, none in private windows.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head><body><h1>${t}</h1></body></html>`;

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE(`Sayfa ${req.url.slice(1).toUpperCase()}`));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const urls = () => w.tabs.tabs.map((t) => t.displayUrl || t.url);
  const chipHidden = () => ui('document.getElementById("btn-ws").hidden');
  const go = async (u) => { w.run('navigate', { input: u }); await waitFor(() => w.tabs.active.url === u && !w.tabs.active.loading, u); };

  try {
    assert(w.workspaceState().list.length === 1, 'one workspace at first');
    assert(await chipHidden(), 'no chip with one workspace');
    await go(`${base}/a`);
    w.run('new-tab');
    await go(`${base}/b`);
    const wcA = w.tabs.tabs[0].view.webContents;

    // --- new workspace: empty, old tabs closed
    w.run('ws-new');
    await waitFor(() => w.workspaceState().list.length === 2 && w.wsActive !== 1, 'switched to the new workspace');
    assert(w.tabs.tabs.length === 1 && urls()[0].startsWith('trim://newtab'), 'new workspace has one new tab');
    await waitFor(() => wcA.isDestroyed(), 'old tabs freed');
    await waitFor(async () => !(await chipHidden()), 'chip shown');
    assert((await ui('document.getElementById("btn-ws").textContent')).includes('Çalışma alanı 2'), 'numbered name');
    await go(`${base}/c`);
    const ws2 = w.wsActive;

    // --- back to the first one through the panel
    await ui('document.getElementById("btn-ws").click()');
    await waitFor(() => ui('!document.getElementById("ws-pop").hidden'), 'panel open');
    await ui('document.querySelector("#ws-pop li[data-id=\\"1\\"] [data-act=ws-go]").click()');
    await waitFor(() => w.wsActive === 1, 'switched back');
    assert(urls().join() === `${base}/a,${base}/b`, `tabs restored: ${urls()}`);
    assert(w.tabs.active.url === `${base}/b` && !!w.tabs.active.view, 'active tab awake');
    assert(!w.tabs.tabs[0].view, 'other tab asleep');
    assert(w.workspaceState().list.find((x) => x.id === ws2).count === 1, 'other workspace keeps its tab');

    // --- move a tab to workspace 2
    assert(w.wsMoveTab(w.tabs.tabs[0].id, ws2), 'tab moved');
    assert(urls().join() === `${base}/b`, 'moved tab left this workspace');
    assert(!w.tabs.closed.some((c) => c.url === `${base}/a`), 'not in reopen list');

    // --- rename from the panel
    await ui('document.getElementById("btn-ws").click()');
    await waitFor(() => ui('!document.getElementById("ws-pop").hidden'), 'panel open again');
    await ui(`document.querySelector('#ws-pop li[data-id="${ws2}"] [data-act=ws-rename]').click()`);
    await ui(`(() => { const i = document.querySelector('#ws-pop .ws-input'); i.value = 'İş'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await waitFor(() => w.workspaces.find((x) => x.id === ws2).name === 'İş', 'renamed');
    await waitFor(() => ui('document.getElementById("ws-pop").textContent.includes("İş")'), 'panel shows new name');
    await shot('98-workspaces');

    // --- saved with the session, restored in a new window
    const data = w.sessionData();
    assert(data.workspaces.length === 2 && data.wsActive === 1, 'session has workspaces');
    const saved = data.workspaces.find((x) => x.id === ws2).data.tabs.map((t) => t.url).join();
    assert(saved === `${base}/c,${base}/a`, `other workspace tabs saved: ${saved}`);
    const w2 = api.openWindow({ restore: JSON.parse(JSON.stringify(data)) });
    await waitFor(() => w2.win && w2.workspaceState().list.length === 2, 'restored window');
    assert(w2.workspaces.find((x) => x.id === ws2).name === 'İş', 'name restored');
    w2.wsSwitch(ws2);
    assert(w2.tabs.tabs.map((t) => t.url).join() === `${base}/c,${base}/a`, 'restored workspace tabs');
    w2.win.close();
    await waitFor(() => !api.windows.includes(w2), 'second window closed');

    // --- delete (two clicks) from the panel
    await ui('document.getElementById("ws-pop").hidden && document.getElementById("btn-ws").click()');
    await waitFor(() => ui('!document.getElementById("ws-pop").hidden'), 'panel open for delete');
    await ui(`document.querySelector('#ws-pop li[data-id="${ws2}"] [data-act=ws-del]').click()`);
    assert(w.workspaces.length === 2, 'first click only arms');
    await ui(`document.querySelector('#ws-pop li[data-id="${ws2}"] [data-act=ws-del]').click()`);
    await waitFor(() => w.workspaces.length === 1, 'deleted');
    await waitFor(() => chipHidden(), 'chip hidden again');
    assert(urls().join() === `${base}/b`, 'current tabs untouched');

    // --- private windows have none
    w.run('new-private-window');
    await waitFor(() => api.windows.some((x) => x.private && x.win), 'private window');
    const p = api.windows.find((x) => x.private);
    assert(p.workspaceState() === null && p.wsCreate('x') === null, 'no workspaces in private windows');
  } finally {
    srv.close();
  }
  log('workspaces ok');
};
