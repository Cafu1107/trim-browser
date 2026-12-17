'use strict';
// Battery saver: on battery power tabs sleep after 5 minutes at most, the UI reduces motion,
// hover previews take no pictures, the settings page says so. Off: nothing changes.
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, log }) => {
  const w = api.current;
  const reduced = () => ui('document.body.classList.contains("reduced")');
  assert(!(await reduced()), 'full animations on AC power');
  assert(w.previewImages(), 'previews with pictures on AC power');

  api.setOnBattery(true);
  await waitFor(reduced, 'reduced motion on battery');
  assert(!w.previewImages(), 'no preview pictures on battery');
  assert(w.buildState().battery === true, 'state says battery');

  // a tab idle for 6 minutes sleeps on battery though the setting says 45
  w.run('new-tab');
  await waitFor(() => w.tabs.tabs.length === 2, 'second tab');
  const old = w.tabs.tabs[0];
  assert(old.view, 'first tab awake');
  old.lastActive = Date.now() - 6 * 60 * 1000;
  api.setOnBattery(false);
  api.setOnBattery(true); // sweeps at once
  await waitFor(() => !old.view, 'idle tab slept on battery');

  // the settings page shows the note
  w.run('settings');
  await waitFor(() => w.tabs.active.url.startsWith('trim://settings'), 'settings open');
  await waitFor(() => page('!document.getElementById("battery-note").hidden'), 'battery note shown');

  // turned off: back to normal even on battery
  api.setSetting('batterySaver', false);
  await waitFor(async () => !(await reduced()), 'full animations with saver off');
  assert(w.previewImages(), 'pictures again with saver off');
  await waitFor(() => page('document.getElementById("battery-note").hidden'), 'note hidden with saver off');

  api.setSetting('batterySaver', true);
  api.setOnBattery(false);
  await waitFor(async () => !(await reduced()), 'back on AC power');
  log('battery ok');

  // Low on memory: idle background tabs sleep after a minute, the settings page says why.
  w.run('new-tab', { url: 'trim://history/' });
  await waitFor(() => w.tabs.tabs.length >= 3 && w.tabs.active.url.startsWith('trim://history'), 'third tab');
  const idle = w.tabs.tabs.find((t) => t.url.startsWith('trim://settings'));
  assert(idle && idle.view, 'settings tab awake');
  idle.lastActive = Date.now() - 90 * 1000;
  api.setLowMemory(false);
  assert(idle.view, 'plenty of memory: 90 s idle stays awake');
  api.setLowMemory(true);
  await waitFor(() => !idle.view, 'slept when memory is low');
  w.tabs.activate(idle.id);
  await waitFor(() => idle.view && !idle.loading, 'woke again');
  await waitFor(() => page('!document.getElementById("memory-note").hidden'), 'memory note shown');
  api.setLowMemory(null);
  await waitFor(() => page('document.getElementById("memory-note").hidden'), 'memory note gone');
};
