'use strict';
// Fresh profile: setup appears on a welcome screen, every screen applies its choice at once, the
// start page address is checked, Back works, and finishing reveals the browser with those settings.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const S = () => api.settings();
  const step = () => ui('document.querySelector("#onboarding .ob-inner").className.replace("ob-inner ob-step-", "")');
  const click = (sel) => ui(`document.querySelector(${JSON.stringify(`#onboarding ${sel}`)}).click()`);
  const next = async (to) => { await click('.ob-start'); await waitFor(async () => (await step()) === to, `screen ${to}`); await wait(700); };

  await waitFor(() => ui('!document.getElementById("onboarding").hidden'), 'setup visible');
  await waitFor(async () => (await step()) === 'welcome', 'welcome screen');
  assert(await ui('!!document.querySelector("#onboarding .ob-lang select")'), 'language picker on the welcome screen');
  assert(await ui('document.querySelectorAll("#onboarding .ob-facts li").length') >= 2, 'welcome facts');
  assert(await ui('!document.querySelector("#onboarding .ob-progress")'), 'welcome is not a numbered step');
  await wait(1400);
  await shot('00-setup-welcome');

  // 1. mode
  await next('mode');
  assert(await ui('document.querySelectorAll("#onboarding .ob-progress li").length') === 7, 'seven numbered steps');
  await wait(800);
  await shot('01-onboarding');
  log('recommended/preselected:', await ui('document.querySelector(".ob-card.sel").dataset.mode'));
  await click('.ob-card[data-mode="advanced"]');
  await wait(2200);
  await shot('02-onboarding-advanced-selected');
  await click('.ob-card[data-mode="optimize"]');

  // 2. search engine
  await next('engine');
  assert(S().mode === 'optimize' && S().tabLayout === 'horizontal', `mode applied (${S().mode})`);
  assert(await ui('document.querySelectorAll("#onboarding [data-group=engine]").length') === 8, 'eight engines');
  await click('[data-group="engine"][data-value="duckduckgo"]');
  await waitFor(() => S().searchEngine === 'duckduckgo', 'engine set');
  await shot('04-setup-engine');

  // 3. looks
  await next('look');
  await click('[data-group="theme"][data-value="ocean"]');
  await click('[data-group="tabLayout"][data-value="vertical"]');
  await click('[data-group="density"][data-value="compact"]');
  await click('[data-toggle="darkSites"]');
  await waitFor(() => S().theme === 'ocean' && S().tabLayout === 'vertical' && S().density === 'compact' && S().darkSites === false, 'looks set');
  await click('[data-toggle="darkSites"]');
  await waitFor(() => S().darkSites === true, 'dark sites back on');
  await shot('05-setup-look');

  // 4. protection
  await next('privacy');
  await click('[data-group="level"][data-value="strict"]');
  await waitFor(() => S().clearCookiesOnExit && S().clearHistoryOnExit && S().blockTrackers && S().httpsOnly, 'strict');
  await shot('06-setup-privacy');
  await click('[data-group="level"][data-value="balanced"]');
  await waitFor(() => !S().clearCookiesOnExit && S().blockTrackers, 'balanced');

  // 4b. passwords: an extension turns Trim's own offers off; its store page opens at the end
  await next('passwords');
  assert(S().passwordSave && S().passwordAutofill, 'Trim by default');
  await click('[data-group="pwm"][data-value="bitwarden"]');
  await waitFor(() => !S().passwordSave && !S().passwordAutofill, 'extension chosen');
  await shot('06b-setup-passwords');
  await click('[data-group="pwm"][data-value="proton"]');

  // 5. start: a start page needs a real address
  await next('start');
  await click('[data-group="startup"][data-value="home"]');
  await ui('(() => { const i = document.getElementById("ob-home"); i.value = "not an address"; i.dispatchEvent(new Event("input")); })()');
  await click('.ob-start');
  await wait(300);
  assert(await step() === 'start', 'stays on start with a bad address');
  assert(await ui('!document.getElementById("ob-home-err").hidden'), 'error shown');
  await ui('(() => { const i = document.getElementById("ob-home"); i.value = "example.com"; i.dispatchEvent(new Event("input")); })()');
  await waitFor(async () => (await ui('document.getElementById("ob-import-note").textContent')) !== '', 'import row filled');
  await shot('07-setup-start');

  // 6. done
  await next('done');
  assert(S().startup === 'home' && S().homePage === 'https://example.com', `start page saved (${S().homePage})`);
  await waitFor(() => ui('document.getElementById("ob-default-note").textContent.length > 0'), 'default browser row');
  assert(await ui('document.getElementById("ob-default").disabled'), 'default browser needs the installed app');
  const sum = await ui('document.querySelector(".ob-sum").innerText');
  assert(/DuckDuckGo/.test(sum), `summary (${sum})`);
  await shot('08-setup-done');
  await click('.ob-back');
  await waitFor(async () => (await step()) === 'start', 'back');
  assert(await ui('document.getElementById("ob-home").value') === 'https://example.com', 'start page kept');
  await next('done');

  await click('.ob-start');
  await waitFor(() => ui('document.getElementById("onboarding").hidden'), 'setup hidden');
  await wait(800);
  assert(S().onboarded && S().theme === 'ocean' && S().searchEngine === 'duckduckgo', 'all kept after finishing');
  await waitFor(() => api.tabs.tabs.some((t) => t.url.includes('ghmbeldphafepmbegfdlkpapadhbakde')), 'Proton Pass store page opened', 5000);
  assert(!S().passwordSave, 'save offers off with an extension');
  await shot('03-browser-after-setup');
};
