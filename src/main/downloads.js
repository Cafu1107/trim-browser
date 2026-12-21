'use strict';
const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

function uniquePath(dir, name) {
  const safe = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'indirme';
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length);
  let candidate = path.join(dir, safe);
  for (let i = 1; fs.existsSync(candidate) && i < 1000; i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
  }
  return candidate;
}

// The folder in the settings, if it is still there; else the system's Downloads folder.
function folderFor(dir) {
  try { if (dir && path.isAbsolute(dir) && fs.statSync(dir).isDirectory()) return dir; } catch { /* gone */ }
  return app.getPath('downloads');
}

class Downloads {
  // options(): { dir, ask } — the download folder ('' = default) and whether to ask each time
  // finished(d): a download that completed (not cancelled or broken off)
  constructor(session, { changed, started, finished, options = () => ({}) }) {
    this.list = [];
    this.items = new Map();
    this.changed = changed;
    this.started = started;
    this.finished = finished;
    this.options = options;
    this._n = 0;
    this.expected = []; // downloads an extension asked for (chrome.downloads.download)
    this.watchers = new Set(); // fn(kind, d): 'created' | 'changed' | 'erased'
    session.on('will-download', (_e, item) => this._add(item));
  }

  watch(fn) { this.watchers.add(fn); return () => this.watchers.delete(fn); }
  _tell(kind, d) { for (const fn of this.watchers) { try { fn(kind, d); } catch (err) { console.error('downloads watcher:', err); } } }

  // An extension starts a download: the next one for this address gets its options.
  // req: { url, rel (safe relative path parts or null), saveAs, conflict, by (extension id) }
  // -> resolves with the entry once it is in the list.
  expect(req, ms = 30000) {
    return new Promise((resolve, reject) => {
      const x = { ...req, resolve, reject };
      x.timer = setTimeout(() => { this.expected = this.expected.filter((y) => y !== x); reject(new Error('Download failed to start')); }, ms);
      this.expected.push(x);
    });
  }

  _claim(item) {
    const chain = (item.getURLChain && item.getURLChain()) || [];
    const urls = new Set([item.getURL(), ...chain]);
    const i = this.expected.findIndex((x) => urls.has(x.url));
    if (i < 0) return null;
    const [x] = this.expected.splice(i, 1);
    clearTimeout(x.timer);
    return x;
  }

  _add(item) {
    const { dir, ask: askAlways } = this.options() || {};
    const exp = this._claim(item);
    let target;
    if (exp && exp.rel) {
      // a file name the extension chose, inside the download folder (subfolders allowed)
      const want = path.join(folderFor(dir), ...exp.rel);
      try { fs.mkdirSync(path.dirname(want), { recursive: true }); } catch { /* falls back below */ }
      target = exp.conflict === 'overwrite' ? want : uniquePath(path.dirname(want), path.basename(want));
    } else target = uniquePath(folderFor(dir), item.getFilename());
    let ask = askAlways;
    if (exp && typeof exp.saveAs === 'boolean') ask = exp.saveAs;
    if (exp && exp.conflict === 'prompt' && fs.existsSync(target)) ask = true;
    // Asking: Chromium shows the save dialog (cancel = the download is cancelled); the entry
    // stays out of the list until a place is chosen.
    if (ask) item.setSaveDialogOptions({ defaultPath: target });
    else item.setSavePath(target);
    const d = {
      id: ++this._n,
      name: path.basename(target),
      path: target,
      pending: !!ask,
      url: item.getURL(),
      received: 0,
      total: item.getTotalBytes(),
      state: 'progressing',
      started: Date.now(),
      mime: item.getMimeType() || '',
      by: exp ? exp.by : null,
    };
    this.list.unshift(d);
    this.items.set(d.id, item);
    if (this.list.length > 30) {
      const old = this.list.pop();
      this.items.delete(old.id);
    }
    if (exp) exp.resolve(d);
    const placed = () => {
      if (!d.pending) return;
      const p = item.getSavePath();
      if (!p) return;
      d.pending = false;
      d.path = p;
      d.name = path.basename(p);
      this.started(d);
      this._tell('created', d);
    };
    item.on('updated', (_e, state) => {
      placed();
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
      d.canResume = item.canResume();
      this.changed();
      if (!d.pending) this._tell('changed', d);
    });
    item.once('done', (_e, state) => {
      placed();
      if (d.pending) { // the save dialog was cancelled: as if it never started
        this.list = this.list.filter((x) => x !== d);
        this.items.delete(d.id);
        this.changed();
        return;
      }
      d.received = item.getReceivedBytes();
      d.state = state; // completed | cancelled | interrupted
      d.ended = Date.now();
      d.canResume = false;
      this.items.delete(d.id);
      this.changed();
      this._tell('changed', d);
      if (state === 'completed' && this.finished) this.finished(d);
    });
    this.changed();
    if (!d.pending) { this.started(d); this._tell('created', d); }
  }

  action(id, what) {
    const d = this.list.find((x) => x.id === id);
    if (!d) return;
    const item = this.items.get(id);
    if (what === 'open' && d.state === 'completed') shell.openPath(d.path);
    else if (what === 'show') shell.showItemInFolder(d.path);
    else if (what === 'cancel' && item) item.cancel();
    else if (what === 'pause' && item) item.pause();
    else if (what === 'resume' && item && item.canResume()) item.resume();
    else if (what === 'remove') {
      if (item) item.cancel();
      this.list = this.list.filter((x) => x.id !== id);
      this.changed();
      this._tell('erased', d);
    }
  }

  clearFinished() {
    const gone = this.list.filter((d) => !(d.state === 'progressing' || d.state === 'paused'));
    this.list = this.list.filter((d) => d.state === 'progressing' || d.state === 'paused');
    this.changed();
    for (const d of gone) this._tell('erased', d);
  }

  // Out of the list, the file stays (chrome.downloads.erase); only finished downloads.
  erase(id) {
    const d = this.list.find((x) => x.id === id);
    if (!d || d.state === 'progressing' || d.state === 'paused') return false;
    this.list = this.list.filter((x) => x !== d);
    this.changed();
    this._tell('erased', d);
    return true;
  }

  snapshot() {
    return this.list.filter((d) => !d.pending).map(({ id, name, received, total, state }) => ({ id, name, received, total, state }));
  }
}

module.exports = { Downloads, folderFor };
