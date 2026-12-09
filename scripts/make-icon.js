// Renders assets/icon.svg to PNGs and a multi-size .ico with Electron itself
// (no image libraries needed). Run: npx electron scripts/make-icon.js
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const DIR = path.join(__dirname, '..', 'assets');
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const PNG_SIZES = { 'icon.png': 512, 'icon-1024.png': 1024 };

// Draws the SVG onto a canvas inside the page and returns PNG bytes.
async function render(win, svg, size) {
  const src = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  const url = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(src)}; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = ${size};
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, ${size}, ${size});
    return c.toDataURL('image/png');
  })()`);
  return Buffer.from(url.split(',')[1], 'base64');
}

// ICO = header + one directory entry per image; entries may hold PNG data as-is.
function ico(pngs) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const e = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, e);
    dir.writeUInt8(size >= 256 ? 0 : size, e + 1);
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, dir, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8');
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const pngs = [];
  for (const size of ICO_SIZES) pngs.push({ size, data: await render(win, svg, size) });
  fs.writeFileSync(path.join(DIR, 'icon.ico'), ico(pngs));
  for (const [name, size] of Object.entries(PNG_SIZES)) fs.writeFileSync(path.join(DIR, name), await render(win, svg, size));
  console.log('wrote icon.ico (' + ICO_SIZES.join(', ') + '), ' + Object.keys(PNG_SIZES).join(', '));
  app.quit();
});
