'use strict';
// QR codes for a page address (to open it on a phone). qrcode-generator (MIT) builds the
// module grid; the UI draws it as SVG and this file turns it into a PNG for copy / save.
const { nativeImage } = require('electron');
const qrcodeLib = require('qrcode-generator');

const qrcode = qrcodeLib.default || qrcodeLib;
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const MAX = 2000;

// -> { size, rows: ['0110…', …] } or null when the text is empty or too long
function matrix(text) {
  if (typeof text !== 'string' || !text || text.length > MAX) return null;
  try {
    const q = qrcode(0, 'M');
    q.addData(text, 'Byte');
    q.make();
    const size = q.getModuleCount();
    const rows = [];
    for (let r = 0; r < size; r++) {
      let line = '';
      for (let c = 0; c < size; c++) line += q.isDark(r, c) ? '1' : '0';
      rows.push(line);
    }
    return { size, rows };
  } catch {
    return null; // more data than the largest code holds
  }
}

// Black on white with a quiet zone of 4 modules, as scanners expect.
function png(text, scale = 10, margin = 4) {
  const m = matrix(text);
  if (!m) return null;
  const n = (m.size + margin * 2) * scale;
  const buf = Buffer.alloc(n * n * 4, 255); // BGRA white
  for (let r = 0; r < m.size; r++) {
    for (let c = 0; c < m.size; c++) {
      if (m.rows[r][c] !== '1') continue;
      for (let y = 0; y < scale; y++) {
        const row = ((r + margin) * scale + y) * n;
        for (let x = 0; x < scale; x++) {
          const i = (row + (c + margin) * scale + x) * 4;
          buf[i] = 0; buf[i + 1] = 0; buf[i + 2] = 0;
        }
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n });
}

module.exports = { matrix, png, MAX };
