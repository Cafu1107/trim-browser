'use strict';
// Updates: the settings row in each state, the menu item + toolbar button once an update is downloaded,
// and the auto-check setting. No network: the test sets the updater state directly.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, run }) => {
  const up = api.updater;
  const note = () => page('document.getElementById("update-note").textContent');
  const btn = () => page('(({ textContent, disabled, className }) => ({ text: textContent, disabled, primary: className.includes("primary") }))(document.getElementById("update-btn"))');

  // Dev/test runs never check: "off", button disabled, check() is a no-op.
  assert(up.status().status === 'off', 'off in tests');
  assert(up.check().status === 'off', 'check does nothing when off');

  run('navigate', { input: 'trim://settings/' });
  await waitFor(() => page('document.getElementById("update-note").textContent.length > 0'), 'update row filled');
  assert(/kurulu/.test(await note()), `off note (${await note()})`);
  assert((await btn()).disabled, 'check button disabled when off');

  up._set({ status: 'downloading', version: '9.9.9', percent: 42 });
  await waitFor(async () => /9\.9\.9/.test(await note()) && /42/.test(await note()), 'download progress shown');
  assert((await btn()).disabled, 'no second check while downloading');
  assert(await ui('document.getElementById("btn-update").hidden'), 'no update button while downloading');

  up._set({ status: 'ready', percent: 100 });
  await waitFor(async () => (await btn()).primary, 'restart button');
  const b = await btn();
  assert(b.text === 'Yeniden başlat' && !b.disabled, `restart button (${b.text})`);
  await page('document.getElementById("update-row").scrollIntoView({ block: "center" })');
  await shot('110-update-settings');

  await waitFor(() => ui('!document.getElementById("btn-update").hidden'), 'update button in the toolbar');
  const tip = await ui('document.getElementById("btn-update").title');
  assert(/9\.9\.9/.test(tip) && await ui('document.getElementById("btn-update").textContent') === 'Güncelle', `update button (${tip})`);
  const first = await ui('window.__gz.openMenu(), (({ dataset, textContent }) => [dataset.act, textContent])(document.querySelector("#menu .mi"))');
  assert(first[0] === 'update-install' && /9\.9\.9/.test(first[1]), `menu item first (${first})`);
  await shot('111-update-menu');
  await ui('window.__gz.openMenu()'); // toggles closed
  // Without a real download, install() refuses instead of quitting.
  assert(up.install() === false, 'install refuses without a downloaded update');

  up._set({ status: 'latest' });
  await waitFor(async () => /güncel/.test(await note()), 'up to date note');
  await waitFor(() => ui('document.getElementById("btn-update").hidden'), 'update button gone');

  // the auto-check switch
  assert(api.setSetting('autoUpdate', false), 'setting accepted');
  await waitFor(() => page('document.querySelector("[data-key=autoUpdate]").getAttribute("aria-checked") === "false"'), 'switch off');
  assert(!api.setSetting('autoUpdate', 'yes'), 'non-boolean refused');
  api.setSetting('autoUpdate', true);
  void wait;
};
