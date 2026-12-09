// Turns docs/screenshots/*.png into the site's WebP images (full and 960 px wide) with
// Electron's own canvas encoder. Run: npx electron scripts/site-images.js
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const SRC = path.join(__dirname, '..', 'docs', 'screenshots');
const OUT = path.join(__dirname, '..', 'docs', 'img');
const WIDTHS = [null, 960];

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.png'))) {
    const src = 'data:image/png;base64,' + fs.readFileSync(path.join(SRC, file)).toString('base64');
    for (const w of WIDTHS) {
      const url = await win.webContents.executeJavaScript(`(async () => {
        const img = new Image(); img.src = ${JSON.stringify(src)}; await img.decode();
        const w = ${w || 0} || img.naturalWidth, h = Math.round(img.naturalHeight * w / img.naturalWidth);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
        return c.toDataURL('image/webp', 0.86);
      })()`);
      const name = file.replace('.png', w ? `-${w}.webp` : '.webp');
      fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
    }
  }
  console.log(fs.readdirSync(OUT).join(' '));
  app.quit();
});
