'use strict';
// Screenshots of the active page (Ctrl+Shift+S). The visible part is frozen first, so the user
// picks an area on a still image (the page may keep moving underneath); "whole page" goes
// through the DevTools protocol, which renders beyond the viewport. Every capture is copied to
// the clipboard; "Save" writes it as a PNG into Pictures\Screenshots, where Windows keeps its own.
const fs = require('fs');
const path = require('path');
const { app, clipboard, ClipboardItem, nativeImage, shell } = require('electron');

const MAX_FULL = 16384; // tallest page capture (GPU texture limit)

const pad = (n) => String(n).padStart(2, '0');
function fileName(d = new Date()) {
  return `Trim ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.png`;
}

async function fullPage(wc) {
  const dbg = wc.debugger;
  const mine = !dbg.isAttached(); // dark sites may already hold it; then it stays attached
  if (mine) { try { dbg.attach('1.3'); } catch { return null; } }
  try {
    const m = await dbg.sendCommand('Page.getLayoutMetrics');
    const size = m.cssContentSize || m.contentSize;
    const width = Math.max(1, Math.ceil(size.width));
    const height = Math.max(1, Math.min(Math.ceil(size.height), MAX_FULL));
    const r = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    return nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
  } catch { return null; } finally {
    if (mine) { try { dbg.detach(); } catch { /* already gone */ } }
  }
}

class Screenshots {
  constructor() {
    this.frozen = null; // { img, bounds, wc } while the user is choosing
    this.last = null;   // the latest capture, for "Save"
    this.saved = null;
  }

  // Freezes the active page; the UI shows the image where the page is.
  async start(w) {
    const v = w.tabs.activeView();
    if (!v || v.webContents.isDestroyed()) return null;
    const img = await v.webContents.capturePage();
    if (img.isEmpty()) return null;
    const bounds = v.getBounds();
    this.frozen = { img, bounds, wc: v.webContents };
    return { src: img.toDataURL(), rect: bounds };
  }

  cancel() { this.frozen = null; }

  // mode: 'visible' | 'full' | 'area' (rect in page pixels, relative to the page's top left)
  async take({ mode, rect } = {}) {
    const f = this.frozen;
    this.frozen = null;
    if (!f) return null;
    let img = f.img;
    if (mode === 'full') {
      if (f.wc.isDestroyed()) return null;
      img = await fullPage(f.wc);
    } else if (mode === 'area') {
      if (!rect) return null;
      const s = f.img.getSize().width / f.bounds.width;
      const x = Math.max(0, Math.round(rect.x * s));
      const y = Math.max(0, Math.round(rect.y * s));
      const size = f.img.getSize();
      const width = Math.min(size.width - x, Math.round(rect.width * s));
      const height = Math.min(size.height - y, Math.round(rect.height * s));
      if (width < 2 || height < 2) return null;
      img = f.img.crop({ x, y, width, height });
    }
    if (!img || img.isEmpty()) return null;
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
    this.last = img;
    this.saved = null;
    return img.getSize();
  }

  async save() {
    if (!this.last) return null;
    if (this.saved) return { path: this.saved };
    const dir = path.join(app.getPath('pictures'), 'Screenshots');
    await fs.promises.mkdir(dir, { recursive: true });
    let file = path.join(dir, fileName());
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, fileName().replace(/\.png$/, ` (${i}).png`));
    await fs.promises.writeFile(file, this.last.toPNG());
    this.saved = file;
    return { path: file };
  }

  reveal() { if (this.saved) shell.showItemInFolder(this.saved); }
}

module.exports = { Screenshots, fileName };
