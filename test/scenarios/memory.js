'use strict';
// Not part of npm test: memory of Trim with a set of real sites open (needs internet).
// Run: node test/run.js memory   (scripts/chrome-memory.ps1 measures Chrome the same way)
const { app } = require('electron');
const SITES = (process.env.SITES || 'https://www.youtube.com/watch?v=aqz-KE-bpKQ,https://en.wikipedia.org/wiki/Cappadocia,https://github.com/electron/electron,https://www.reddit.com/r/nba/,https://www.bbc.com/news').split(',');

module.exports = async ({ api, wait, waitFor, log, run }) => {
  const tabs = api.tabs;
  for (const [i, url] of SITES.entries()) {
    // BG=1: like Chrome started with several addresses, only the first tab is ever shown
    if (i === 0) run('navigate', { input: url });
    else if (process.env.BG) tabs.create(url, { activate: false });
    else run('new-tab', { url });
    await wait(1500);
    await waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 45000).catch(() => {});
  }
  await wait(Number(process.env.SETTLE || 20000));
  const m = app.getAppMetrics();
  const sum = (k) => Math.round(m.reduce((a, p) => a + (p.memory[k] || 0), 0) / 1024);
  const byType = {};
  for (const p of m) byType[p.type] = (byType[p.type] || 0) + Math.round((p.memory.privateBytes || 0) / 1024);
  const cpu = m.reduce((a, p) => a + p.cpu.percentCPUUsage, 0);
  const { webContents } = require('electron');
  const owner = new Map();
  for (const wc of webContents.getAllWebContents()) {
    try { const pid = wc.getOSProcessId(); owner.set(pid, [...(owner.get(pid) || []), `${wc.getType()}:${(wc.getURL() || '').slice(0, 50)}`]); } catch { /* gone */ }
  }
  for (const p of m.sort((a, b) => b.memory.privateBytes - a.memory.privateBytes)) {
    log('  ', p.type.padEnd(8), String(Math.round(p.memory.privateBytes / 1024)).padStart(5), 'MB', p.serviceName || '', (owner.get(p.pid) || []).join(' | '));
  }
  const orphans = m.filter((p) => p.type === 'Tab' && !owner.has(p.pid)).map((p) => p.pid);
  if (orphans.length) {
    const out = require('child_process').execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { @(${orphans.join(',')}) -contains $_.ProcessId } | ForEach-Object { $_.CommandLine }"`, { encoding: 'utf8' });
    for (const line of out.split(/\r?\n/).filter(Boolean)) log('orphan:', line.replace(/--[\w-]*field-trial[^ ]*|--enable-features=[^ ]*|--disable-features=[^ ]*|--variations[^ ]*/g, '').slice(0, 600));
  }
  global.gc && global.gc();
  const mu = process.memoryUsage();
  log('main process:', JSON.stringify(Object.fromEntries(Object.entries(mu).map(([k, v]) => [k, Math.round(v / 1048576)]))));
  log('MEMORY', JSON.stringify({ processes: m.length, privateMB: sum('privateBytes'), workingSetMB: sum('workingSetSize'), byTypeMB: byType, cpuPct: Math.round(cpu * 10) / 10, tabs: tabs.tabs.length }));
};
