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

class Downloads {
  constructor(session, { changed, started }) {
    this.list = [];
    this.items = new Map();
    this.changed = changed;
    this.started = started;
    this._n = 0;
    session.on('will-download', (_e, item) => this._add(item));
  }

  _add(item) {
    const target = uniquePath(app.getPath('downloads'), item.getFilename());
    item.setSavePath(target);
    const d = {
      id: ++this._n,
      name: path.basename(target),
      path: target,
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
    item.on('updated', (_e, state) => {
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
      this.changed();
    });
    item.once('done', (_e, state) => {
      d.received = item.getReceivedBytes();
      d.state = state; // completed | cancelled | interrupted
      this.items.delete(d.id);
      this.changed();
    });
    this.changed();
    this.started(d);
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
    return this.list.map(({ id, name, received, total, state }) => ({ id, name, received, total, state }));
  }
}

module.exports = { Downloads };
