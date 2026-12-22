'use strict';
// Multi-window session restore, new/close window, and private windows.
const { app } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, log, shot }) => {
  // --- restored from a 2-window session
  await waitFor(() => api.windows.length === 2 && api.windows.every((w) => w.win.isVisible()), '2 windows restored');
  const [w1, w2] = api.windows;
  assert(w2.tabs.tabs.length === 2 && !w2.tabs.tabs[1].view, 'second window restored, inactive tab asleep');
  assert(w1.win.getBounds().width === 1100, 'saved bounds applied');
  const savedWindows = () => api.stores.session.data.windows || [];

  // --- private window
  const popups = [];
  app.on('browser-window-created', (_e, bw) => popups.push(bw));
  api.run('new-private-window');
  await waitFor(() => api.windows.some((w) => w.private), 'private window created');
  const pw = api.windows.find((w) => w.private);
  await waitFor(() => pw.win.isVisible(), 'private window visible');
  assert(!pw.profile.partition.startsWith('persist:'), 'in-memory partition');
  assert(pw.profile.session !== w1.profile.session, 'separate session');

  const pui = (js) => pw.ui.webContents.executeJavaScript(js);
  await waitFor(() => pui('document.body.classList.contains("private")'), 'private UI class');
  assert(await pui('getComputedStyle(document.getElementById("private-chip")).display !== "none"'), 'private chip visible');
  const ppage = (js) => pw.tabs.activeView().webContents.executeJavaScript(js);
  await waitFor(() => ppage('!document.getElementById("private-note").hidden'), 'private notice on new tab');
  await shot('30-private-newtab', pw.win);

  const historyBefore = api.stores.historyIndex.size;
  pw.run('navigate', { input: 'example.com' });
  await waitFor(() => pw.tabs.active.url.startsWith('https://example.com') && !pw.tabs.active.view.webContents.isLoading(), 'private page loaded', 20000);
  await wait(300);
  assert(api.stores.historyIndex.size === historyBefore, 'private browsing not recorded in history');
  const suggestions = await pw.ui.webContents.executeJavaScript('gz.query("suggest", "example")');
  assert(!suggestions.some((s) => s.kind === 'history'), 'no history suggestions in private window');

  await pw.profile.session.cookies.set({ url: 'https://example.com', name: 'trimtest', value: '1' });
  assert((await w1.profile.session.cookies.get({ name: 'trimtest' })).length === 0, 'private cookie not visible to normal profile');

  // popups opened from a private tab stay in the private session
  await pw.tabs.activeView().webContents.executeJavaScript('window.open("about:blank", "_blank", "popup,width=420,height=420"); 1', true);
  await waitFor(() => popups.length > 0, 'popup window');
  assert(popups[0].webContents.session === pw.profile.session, 'popup uses the private session');
  popups[0].close();

  await wait(1500);
  assert(savedWindows().length === 2, `private window not saved in session (${savedWindows().length})`);
  await shot('31-private-page', pw.win);

  // closing the last private window wipes its storage
  const privSession = pw.profile.session;
  pw.run('close-window');
  await waitFor(() => !api.windows.includes(pw), 'private window closed');
  await waitFor(async () => (await privSession.cookies.get({ name: 'trimtest' })).length === 0, 'private cookies wiped');

  // --- new window / close window
  api.windows[0].run('new-window');
  await waitFor(() => api.windows.length === 3, 'new window');
  const w3 = api.windows[2];
  assert(!w3.private && w3.profile === w1.profile, 'new normal window shares the profile');
  await waitFor(() => w3.win.isVisible(), 'new window visible');
  await wait(1500);
  assert(savedWindows().length === 3, `3 windows in session (${savedWindows().length})`);
  w3.run('close-window');
  w2.run('close-window');
  await waitFor(() => api.windows.length === 1, 'closed 2 windows');
  await wait(1500);
  assert(savedWindows().length === 1, `1 window left in session (${savedWindows().length})`);

  // --- a page that closes itself (window.close()) takes its tab with it
  const opener = w1.tabs.create('about:blank');
  await waitFor(() => opener.view && !opener.view.webContents.isLoading(), 'opener loaded');
  const known = new Set(w1.tabs.tabs);
  await opener.view.webContents.executeJavaScript('window.open("about:blank", "_blank"); 1', true);
  await waitFor(() => w1.tabs.tabs.some((t) => !known.has(t)), 'the page opened a tab');
  const child = w1.tabs.tabs.find((t) => !known.has(t));
  await waitFor(() => child.view && !child.view.webContents.isLoading(), 'opened tab loaded');
  await child.view.webContents.executeJavaScript('window.close(); 1', true).catch(() => {});
  await waitFor(() => !w1.tabs.tabs.includes(child), 'the tab went with its page');
  assert(w1.tabs.tabs.every((t) => !t.view || t.view.webContents), 'no tab left without its page');
  assert(api.windows.length === 1 && !w1.win.isDestroyed(), 'the window stays');
  log('windows ok');
};
