'use strict';
// UI and trim:// pages follow the language setting; switching reloads them in the new language.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const placeholder = () => ui('document.getElementById("address").placeholder');
  await waitFor(async () => (await placeholder()) === 'Search or type an address', 'English UI');
  assert(await ui('document.documentElement.lang') === 'en', 'html lang en');
  await waitFor(async () => (await page('document.querySelector("h1").textContent')) === 'Settings', 'English settings page');
  assert(await page('document.documentElement.lang') === 'en', 'page lang en');
  assert((await page('document.getElementById("language").value')) === 'en', 'language select shows en');
  await waitFor(async () => /Trim is using/.test(await page('document.getElementById("mem").textContent')), 'memory line in English');
  await shot('40-settings-en');

  api.setSetting('language', 'de');
  await waitFor(async () => (await placeholder()) === 'Suchen oder Adresse eingeben', 'German UI after switch');
  await waitFor(async () => (await page('document.querySelector("h1").textContent')) === 'Einstellungen', 'German settings page after switch');
  const menu = await ui('window.__gz.openMenu(), document.querySelector("#menu .mi span").textContent');
  assert(menu === 'Neuer Tab', `menu in German (${menu})`);
  await shot('41-menu-de');
  await ui('window.__gz.Overlay.close()');

  api.setSetting('language', 'es');
  await waitFor(async () => (await placeholder()) === 'Busca o escribe una dirección', 'Spanish UI');
  api.run('next-tab');
  await waitFor(async () => (await page('document.title')) === 'Nueva pestaña', 'Spanish new tab page');
  await shot('42-newtab-es');

  api.setSetting('language', 'tr');
  await waitFor(async () => (await placeholder()) === 'Ara veya adres yaz', 'Turkish UI');
  log('language ok');
};
