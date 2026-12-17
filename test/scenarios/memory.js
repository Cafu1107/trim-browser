'use strict';
// Not part of npm test: memory of Trim with a set of real sites open (needs internet).
// Run: node test/run.js memory   (scripts/chrome-memory.ps1 measures Chrome the same way)
const { app } = require('electron');
const SITES = (process.env.SITES || 'https://www.youtube.com/watch?v=aqz-KE-bpKQ,https://en.wikipedia.org/wiki/Cappadocia,https://github.com/electron/electron,https://www.reddit.com/r/nba/,https://www.bbc.com/news').split(',');

module.exports = async ({ api, wait, waitFor, log, run }) => {
  const tabs = api.tabs;
  for (const [i, url] of SITES.entries()) {
    if (i === 0) run('navigate', { input: url }); else run('new-tab', { url });
    await wait(1500);
    await waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 45000).catch(() => {});
  }
  await wait(Number(process.env.SETTLE || 20000));
  const m = app.getAppMetrics();
  const sum = (k) => Math.round(m.reduce((a, p) => a + (p.memory[k] || 0), 0) / 1024);
  const byType = {};
  for (const p of m) byType[p.type] = (byType[p.type] || 0) + Math.round((p.memory.privateBytes || 0) / 1024);
  const cpu = m.reduce((a, p) => a + p.cpu.percentCPUUsage, 0);
  log('MEMORY', JSON.stringify({ processes: m.length, privateMB: sum('privateBytes'), workingSetMB: sum('workingSetSize'), byTypeMB: byType, cpuPct: Math.round(cpu * 10) / 10, tabs: tabs.tabs.length }));
};
