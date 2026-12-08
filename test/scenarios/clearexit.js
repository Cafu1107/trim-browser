'use strict';
// Clear on exit: a run that ended without clearing (seeded pendingClear) is cleared at start;
// the exit clear removes history and cookies; nothing is touched when it is off; settings UI.
// The real quit path runs when the harness quits the app (the run would hang if it broke).
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, waitFor, page, shot, log, run }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const ses = api.current.profile.session;
  const cookies = () => ses.cookies.get({});

  // 1. seeded: last run crashed with clearing on -> the old history entry is already gone
  assert(api.stores.historyIndex.size === 0, `cleared at start (${api.stores.historyIndex.size})`);
  assert(api.stores.stats.data.pendingClear === true, 'pending again for this run');

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'oturum=abc123; Path=/; Max-Age=86400' });
    res.end('<!doctype html><title>Çerez</title>çerez');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://site.trim.test:${server.address().port}/`;
  try {
    // 2. browse: a cookie and a history entry appear, then the exit clear removes them
    run('navigate', { input: url });
    await loaded();
    await page('localStorage.setItem("k", "v")');
    await waitFor(async () => (await cookies()).some((c) => c.name === 'oturum'), 'cookie set');
    assert(api.stores.historyIndex.size > 0, 'history entry');
    assert(await api.clearOnExit() === true, 'clear ran');
    assert(!(await cookies()).some((c) => c.name === 'oturum'), 'cookie cleared');
    assert(api.stores.historyIndex.size === 0, 'history cleared');
    assert(api.stores.stats.data.pendingClear === false, 'no longer pending');
    run('reload');
    await loaded();
    assert(await page('localStorage.getItem("k")') === null, 'site storage cleared');

    // 3. off: nothing is touched
    api.setSetting('clearHistoryOnExit', false);
    api.setSetting('clearCookiesOnExit', false);
    assert(api.stores.stats.data.pendingClear === false, 'nothing pending when off');
    run('navigate', { input: `${url}iki` });
    await loaded();
    const before = api.stores.historyIndex.size;
    assert(await api.clearOnExit() === false, 'no clear when off');
    assert(api.stores.historyIndex.size === before && before > 0, 'history kept');
    assert((await cookies()).some((c) => c.name === 'oturum'), 'cookie kept');
  } finally {
    server.close();
  }

  // 4. settings checkboxes follow and change the settings
  run('navigate', { input: 'trim://settings/' });
  await loaded();
  await waitFor(() => page('!!document.querySelector("#clear-exit input[data-key=clearCacheOnExit]")'), 'row');
  await page('document.querySelector("#clear-exit input[data-key=clearCookiesOnExit]").click()');
  await waitFor(() => api.settings().clearCookiesOnExit === true, 'checkbox sets the setting');
  assert(api.stores.stats.data.pendingClear === true, 'pending once something is on');
  const state = await page('[...document.querySelectorAll("#clear-exit input")].map((i) => i.checked).join(",")');
  log('checkboxes:', state);
  assert(state === 'false,false,true', `checkbox state (${state})`);
  await page('document.getElementById("clear-exit").scrollIntoView({ block: "center" })');
  await shot('90-clear-on-exit');
};
