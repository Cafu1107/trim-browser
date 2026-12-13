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
    session.on('will-download', (_e, item) => this._add(item));
  }

  _add(item) {
    const { dir, ask } = this.options() || {};
    const target = uniquePath(folderFor(dir), item.getFilename());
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
    };
    this.list.unshift(d);
    this.items.set(d.id, item);
    if (this.list.length > 30) {
      const old = this.list.pop();
      this.items.delete(old.id);
    }
    const placed = () => {
      if (!d.pending) return;
      const p = item.getSavePath();
      if (!p) return;
      d.pending = false;
      d.path = p;
      d.name = path.basename(p);
      this.started(d);
    };
    item.on('updated', (_e, state) => {
      placed();
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
      this.changed();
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
      this.items.delete(d.id);
      this.changed();
      if (state === 'completed' && this.finished) this.finished(d);
    });
    this.changed();
    if (!d.pending) this.started(d);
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
    }
  }

  clearFinished() {
    this.list = this.list.filter((d) => d.state === 'progressing' || d.state === 'paused');
    this.changed();
  }

  snapshot() {
    return this.list.filter((d) => !d.pending).map(({ id, name, received, total, state }) => ({ id, name, received, total, state }));
  }
}

module.exports = { Downloads, folderFor };
