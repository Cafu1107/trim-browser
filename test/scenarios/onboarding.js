'use strict';
// Fresh profile: the mode picker must appear, accept a choice, and reveal the browser in that mode.
module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  await waitFor(() => ui('!document.getElementById("onboarding").hidden'), 'onboarding visible');
  await wait(1400);
  await shot('01-onboarding');
  const rec = await ui('document.querySelector(".ob-card.sel").dataset.mode');
  log('recommended/preselected:', rec);
  await ui('document.querySelector(\'.ob-card[data-mode="advanced"]\').click()');
  await wait(2200);
  await shot('02-onboarding-advanced-selected');
  await ui('document.querySelector(\'.ob-card[data-mode="optimize"]\').click()');
  await wait(400);
  await ui('document.querySelector(".ob-start").click()');
  await waitFor(() => ui('document.getElementById("onboarding").hidden'), 'onboarding hidden');
  await wait(800);
  const s = api.settings();
  if (!s.onboarded || s.mode !== 'optimize' || s.tabLayout !== 'horizontal') throw new Error(`bad settings ${JSON.stringify(s)}`);
  await shot('03-browser-optimize-newtab');
};
