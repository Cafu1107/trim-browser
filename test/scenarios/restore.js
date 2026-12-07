'use strict';
module.exports = async ({ api, wait, log, shot }) => {
  await wait(800);
  const t = api.tabs.tabs;
  log('tabs', t.map((x) => `${x.url} sleeping=${!x.view}`).join(' | '));
  if (t.length !== 3) throw new Error('3 tabs restored');
  if (api.tabs.activeId !== t[1].id) throw new Error('active index restored');
  if (t[0].view || t[2].view) throw new Error('inactive tabs restored asleep');
  await shot('20-restored');
};
