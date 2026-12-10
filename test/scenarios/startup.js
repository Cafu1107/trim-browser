'use strict';
// Search and startup settings: the old "restore tabs: off" becomes "a new tab", the start page
// and home button, your own search engine (checked, then used), and the default browser row.
const path = require('path');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, run }) => {
  const url = require(path.join(__dirname, '..', '..', 'src', 'main', 'url.js'));
  const tabs = api.tabs;
  const S = () => api.settings();

  // migration + "new tab" start: the saved session is not reopened
  assert(S().startup === 'newtab' && !('restoreSession' in S()), `migrated (${S().startup})`);
  assert(tabs.tabs.length === 1 && tabs.active.url.startsWith('trim://newtab'), `one new tab (${tabs.tabs.map((t) => t.url)})`);

  // start page: checked by main, used by the home button
  assert(!api.setSetting('homePage', 'javascript:alert(1)'), 'javascript: refused');
  assert(!api.setSetting('startup', 'somewhere'), 'unknown startup refused');
  assert(api.setSetting('homePage', 'https://example.com/'), 'start page accepted');
  run('home');
  await waitFor(() => tabs.active.url === 'https://example.com/', 'home button opens the start page');

  // settings page
  run('navigate', { input: 'trim://settings/' });
  await waitFor(() => page('document.querySelectorAll("#engine option").length === 9'), 'eight engines + your own');
  assert(await page('document.getElementById("home-page").value') === 'https://example.com/', 'start page shown');
  assert(await page('document.getElementById("startup").value') === 'newtab', 'startup shown');
  await page('document.getElementById("default-row").scrollIntoView({ block: "center" })');
  await waitFor(() => page('document.getElementById("default-note").textContent.length > 0'), 'default browser row');
  assert(await page('document.getElementById("default-btn").disabled'), 'default browser needs the installed app');

  // your own engine: a bad address is refused with a message, a good one is saved and selected
  const save = async (v) => {
    await page(`(() => { const i = document.getElementById("custom-search"); i.value = ${JSON.stringify(v)}; document.getElementById("custom-search-form").requestSubmit(); })()`);
    await wait(500);
    return page('document.getElementById("custom-search-msg").textContent');
  };
  const bad = await save('https://search.example/no-placeholder');
  assert(bad && S().customSearch === '', `bad address refused (${bad})`);
  await save('search.example/find?q=%s');
  await waitFor(() => S().customSearch === 'https://search.example/find?q=%s' && S().searchEngine === 'custom', 'own engine saved and selected');
  assert(url.searchUrl('çay bahçe', 'custom') === 'https://search.example/find?q=%C3%A7ay%20bah%C3%A7e', 'searches go to it');
  await waitFor(() => page('/search\\.example/.test(document.querySelector("#engine option[value=custom]").textContent)'), 'list names it');
  await page('document.getElementById("custom-search-row").scrollIntoView({ block: "center" })');
  await shot('120-settings-startup');

  // clearing it falls back to Google
  await save('');
  await waitFor(() => S().customSearch === '' && S().searchEngine === 'google', 'cleared, back to Google');
  void wait;
};
