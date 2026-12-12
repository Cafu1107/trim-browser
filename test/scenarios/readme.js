'use strict';
// Not part of npm test: takes the README screenshots (English UI, real sites, needs internet).
// Run: TRIM_SHOTS=docs/screenshots node test/run.js readme
module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const settle = (t, ms = 1500) => waitFor(() => t.view && !t.view.webContents.isLoading(), `${t.url} loaded`, 45000).then(() => wait(ms));
  const open = async (url) => {
    const t = tabs.create(url);
    await settle(t, 2500);
    // A new tab focuses the address bar; screenshots look better without the selection.
    await ui('document.getElementById("address").blur()');
    t.view.webContents.focus();
    await wait(300);
    return t;
  };

  // 1. hero: vertical tabs, two groups, split view
  const [A, B] = tabs.tabs;
  w.run('activate-tab', A.id);
  await settle(A); await settle(B);
  await shot('hero');

  // 2. reader mode
  const art = await open('https://en.wikipedia.org/wiki/Hot_air_balloon');
  await waitFor(() => tabs.snapshot().find((t) => t.id === art.id).readerable, 'readerable', 20000);
  w.run('reader');
  await waitFor(() => art.url.startsWith('trim://reader'), 'reader page');
  await waitFor(() => page('!document.getElementById("art").hidden'), 'article shown');
  await wait(1500);
  await shot('reader');

  // 3. ad blocking: the shield popover on an ad-heavy page
  const news = await open('https://www.merriam-webster.com/dictionary/browser');
  log('blocked', news.blocked);
  await ui('document.getElementById("btn-shield").click()');
  await wait(600);
  await shot('adblock');
  await ui('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
  await wait(300);

  // 4. themes: ocean + aurora new tab
  api.setSetting('theme', 'ocean');
  api.setSetting('newtabBg', 'aurora');
  w.run('new-tab');
  await wait(2500);
  await shot('newtab');

  // 5. settings page in the light theme
  api.setSetting('theme', 'light');
  api.setSetting('newtabBg', 'none');
  await open('trim://settings/');
  await shot('settings');

  // 5b. password manager: a few made-up sign-ins (this throwaway profile only), one weak, two reused
  api.setSetting('theme', 'dark');
  await api.vault.ready;
  const fake = [
    ['https://github.com', 'alex.dev', 'k7#Vq2-mWz9.LpR4tYx8'],
    ['https://www.reddit.com', 'alex_reads', 'summer2019'],
    ['https://discord.com', 'alex@example.com', 'Nf4!pQ8-zK2.wR7mXc1e'],
    ['https://mail.proton.me', 'alex@proton.me', 'Tr0ub4dor-&3-horse-staple'],
    ['https://store.steampowered.com', 'alexplays', 'Nf4!pQ8-zK2.wR7mXc1e'],
    ['https://www.figma.com', 'alex@example.com', 'u9=Hc3.Ve6-sQ1#bLm5p'],
  ];
  for (const [o, u, p] of fake) await api.vault.save(o, u, p);
  await open('trim://passwords/');
  await waitFor(() => page('document.querySelectorAll(".entry").length === 6'), 'passwords listed');
  await page(`document.querySelector('.entry:nth-child(2) [data-a=reveal]').click()`);
  await wait(600);
  await shot('passwords');

  // 6. onboarding (shown again over the window)
  w.send('cmd', { name: 'onboarding' });
  await waitFor(() => ui('!!document.querySelector(".ob-start")'), 'onboarding shown');
  // past the welcome screen to the two modes
  await ui('document.querySelector("#onboarding .ob-start").click()');
  await waitFor(() => ui('!!document.querySelector("#onboarding .ob-card")'), 'mode screen');
  await wait(2500);
  await shot('onboarding');
};
