'use strict';
// Themes, accent colors, density, toolbar buttons and the new tab background image.
const { nativeTheme } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const cssVar = (exec, name) => exec(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim()`);

  // light theme from the start: UI, page (server-inlined), window and websites
  await waitFor(async () => (await cssVar(ui, '--bg')) === '#eceef3', 'light UI');
  assert(await ui('document.documentElement.dataset.scheme') === 'light', 'UI scheme light');
  await waitFor(async () => (await cssVar(page, '--bg')) === '#eceef3', 'light settings page');
  assert(await page('document.documentElement.dataset.scheme') === 'light', 'page scheme light');
  assert(nativeTheme.themeSource === 'light', `nativeTheme light (${nativeTheme.themeSource})`);
  assert(api.win.getBackgroundColor().toLowerCase() === '#eceef3', `window bg (${api.win.getBackgroundColor()})`);
  await page('document.querySelector("#themes").scrollIntoView()');
  await shot('50-settings-light');

  // live switch: UI and the open page follow without reloading
  await page('window.__marker = 1');
  api.setSetting('theme', 'ocean');
  await waitFor(async () => (await cssVar(ui, '--bg')) === '#09101b', 'ocean UI');
  await waitFor(async () => (await cssVar(page, '--bg')) === '#09101b', 'ocean page without reload');
  assert(await page('window.__marker') === 1, 'settings page was not reloaded');
  assert(nativeTheme.themeSource === 'dark', 'nativeTheme dark for ocean');

  // accents: preset (dark variant on a dark theme) and custom
  api.setSetting('accent', 'rose');
  await waitFor(async () => (await cssVar(ui, '--accent')) === '#ff7aa2', 'rose accent');
  assert(!api.setSetting('accent', 'red'), 'invalid accent rejected');
  api.setSetting('accent', '#123456');
  await waitFor(async () => (await cssVar(page, '--accent')) === '#123456', 'custom accent on page');
  await waitFor(async () => (await cssVar(ui, '--accent-ink')) === '#ffffff', 'dark accent gets light ink');
  api.setSetting('accent', 'theme');

  // density + toolbar buttons
  api.setSetting('density', 'compact');
  await waitFor(async () => (await ui('getComputedStyle(document.getElementById("tabstrip")).height')) === '34px', 'compact tab strip');
  api.setSetting('showHome', true);
  await waitFor(async () => !(await ui('document.getElementById("btn-home").hidden')), 'home button shown');
  api.setSetting('alwaysShowDownloads', true);
  await waitFor(async () => !(await ui('document.getElementById("btn-downloads").hidden')), 'downloads button always shown');

  // new tab background image: bytes are checked, not the claimed type
  assert(!api.setSetting('newtabBg', 'image'), 'image background needs an image first');
  const bad = await page('trim.invoke("newtab-image", { data: new TextEncoder().encode("<script>alert(1)</script>") })');
  assert(bad && !bad.ok && bad.error === 'type', 'non-image rejected');
  const good = await page(`trim.invoke("newtab-image", { data: Uint8Array.from(atob("${PNG}"), (c) => c.charCodeAt(0)) })`);
  assert(good && good.ok && good.settings.newtabBg === 'image', 'png accepted');
  assert(api.settings().newtabImage.type === 'image/png', 'type sniffed as png');

  api.setSetting('newtabBg', 'aurora');
  api.run('next-tab');
  await waitFor(async () => (await page('document.body.className')).includes('fx-aurora'), 'aurora on new tab');
  const served = await page('fetch("/_bg").then((r) => r.headers.get("content-type"))');
  assert(served === 'image/png', `image served as png (${served})`);
  await shot('51-newtab-ocean-aurora-compact');

  // private windows keep their own palette whatever the theme
  api.setSetting('theme', 'sand');
  api.run('new-private-window');
  await waitFor(() => api.windows.some((w) => w.private && w.win.isVisible()), 'private window');
  const pw = api.windows.find((w) => w.private);
  await waitFor(async () => (await cssVar((js) => pw.ui.webContents.executeJavaScript(js), '--bg')) === '#100c18', 'private palette');
  assert(pw.win.getBackgroundColor().toLowerCase() === '#100c18', 'private window bg');
  pw.run('close-window');
  await waitFor(() => !api.windows.includes(pw), 'private closed');

  // back to defaults
  api.setSetting('theme', 'dark');
  await waitFor(async () => (await cssVar(ui, '--bg')) === '#0c0c0f', 'dark again');
  log('themes ok');
};
