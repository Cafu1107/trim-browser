'use strict';
// Task manager data: every Chromium process Trim runs, what lives in it (tabs, window UI,
// popups, devtools) and its memory/CPU. Labels are translated by the page.
const { app, webContents } = require('electron');

const SERVICES = [
  [/network/i, 'network'],
  [/audio/i, 'audio'],
  [/storage/i, 'storage'],
  [/video|media|cdm/i, 'media'],
  [/decoder/i, 'decoder'],
];

function serviceOf(m) {
  const text = `${m.serviceName || ''} ${m.name || ''}`;
  for (const [re, id] of SERVICES) if (re.test(text)) return id;
  return null;
}

function pidOf(wc) {
  try { return wc.isDestroyed() ? 0 : wc.getOSProcessId(); } catch { return 0; }
}

// windows: core window list (in order). Returns plain data for trim://tasks.
function snapshot(windows) {
  const metrics = app.getAppMetrics();
  const owners = new Map();
  const own = (pid, o) => {
    if (!pid) return;
    if (!owners.has(pid)) owners.set(pid, []);
    owners.get(pid).push(o);
  };
  const known = new Set();
  const sleeping = [];
  let open = 0;

  windows.forEach((w, i) => {
    if (!w.win) return;
    const win = { window: i + 1, private: w.private };
    const uwc = w.ui.webContents;
    if (!uwc.isDestroyed()) { known.add(uwc.id); own(pidOf(uwc), { kind: 'ui', ...win }); }
    for (const t of w.tabs.tabs) {
      const info = { tabId: t.id, title: t.title, url: t.displayUrl || t.url, favicon: t.favicon, active: t.id === w.tabs.activeId, audible: !!t.audible, ...win };
      if (!t.view) { sleeping.push(info); continue; }
      const wc = t.view.webContents;
      if (wc.isDestroyed()) continue;
      open++;
      known.add(wc.id);
      own(pidOf(wc), { kind: 'tab', ...info, title: t.title || wc.getTitle() });
    }
  });
  for (const wc of webContents.getAllWebContents()) {
    if (known.has(wc.id) || wc.isDestroyed()) continue;
    const url = wc.getURL();
    const devtools = url.startsWith('devtools:') || wc.getType() === 'remote';
    own(pidOf(wc), { kind: devtools ? 'devtools' : 'popup', title: wc.getTitle(), url });
  }

  const rows = metrics.map((m) => {
    const kb = (process.platform === 'win32' && m.memory.privateBytes) || m.memory.workingSetSize;
    return {
      pid: m.pid,
      type: m.type,
      service: m.type === 'Utility' ? serviceOf(m) : null,
      name: m.name || m.serviceName || '',
      mem: kb * 1024,
      cpu: Math.max(0, m.cpu.percentCPUUsage || 0),
      owners: owners.get(m.pid) || [],
    };
  });
  const total = rows.reduce((a, r) => ({ mem: a.mem + r.mem, cpu: a.cpu + r.cpu }), { mem: 0, cpu: 0 });
  return { rows, sleeping, total, tabs: { open, sleeping: sleeping.length }, windows: windows.length };
}

module.exports = { snapshot };
