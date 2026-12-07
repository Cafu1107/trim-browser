'use strict';
// Asks Windows what is under a few points (WM_NCHITTEST) without moving the mouse:
// empty tab strip must be HTCAPTION (2) = draggable, the address bar HTCLIENT (1).
const { execFile } = require('child_process');
const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { encoding: 'utf8' }, (e, out, err) => (e ? rej(new Error(`powershell failed: ${err || e.message}`)) : res(out))));
const { screen } = require('electron');

const PS = `
param([long]$h, [string]$pts)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }
"@
foreach ($p in $pts.Split(';')) { $xy = $p.Split(','); $x=[int]$xy[0]; $y=[int]$xy[1];
  $l = [IntPtr](($y -shl 16) -bor ($x -band 0xFFFF));
  [W]::SendMessage([IntPtr]$h, 0x84, [IntPtr]::Zero, $l).ToInt64() }
`;

module.exports = async ({ api, wait, log }) => {
  const check = async (label, points) => {
    await wait(700);
    const win = api.win;
    const b = win.getContentBounds();
    const sf = screen.getDisplayMatching(b).scaleFactor;
    const hwnd = win.getNativeWindowHandle().readBigInt64LE().toString();
    const pts = points.map(([dx, dy]) => `${Math.round((b.x + (dx < 0 ? b.width + dx : dx)) * sf)},${Math.round((b.y + dy) * sf)}`).join(';');
    const fs = require('fs'); const os = require('os'); const path = require('path');
    const f = path.join(os.tmpdir(), 'trim-hittest.ps1');
    fs.writeFileSync(f, PS);
    // Async on purpose: SendMessage needs this (main) thread free to answer.
    const outp = await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, '-h', hwnd, '-pts', pts]);
    const codes = outp.trim().split(/\r?\n/).map(Number);
    log(label, points.map((p, i) => `${p.join(',')}=>${codes[i]}`).join('  '));
    return codes;
  };
  // horizontal: [empty tab strip, address bar, close button area]
  let c = await check('horizontal', [[-300, 20], [400, 62], [-20, 20]]);
  if (c[0] !== 2) throw new Error('tab strip is not draggable');
  if (c[1] !== 1) throw new Error('address bar is not clickable');
  api.setSetting('tabLayout', 'vertical');
  // vertical: [toolbar gap left of the omnibox, omnibox center]
  c = await check('vertical', [[180, 20], [640, 22]]);
  if (c[0] !== 2) throw new Error('vertical toolbar is not draggable');
  if (c[1] !== 1) throw new Error('vertical omnibox is not clickable');
};
