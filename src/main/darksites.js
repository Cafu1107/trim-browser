'use strict';
// Dark sites: Chromium's auto dark mode (the same as chrome://flags "Auto Dark Mode for Web
// Contents"), switched per tab through the DevTools protocol so it can follow the theme and
// per-site choices without a restart. Chromium leaves pages that offer their own dark color
// scheme alone, so already-dark sites are not darkened twice.

function apply(wc, on) {
  if (!wc || wc.isDestroyed() || wc._trimDark === on) return;
  const dbg = wc.debugger;
  if (!on && !dbg.isAttached()) { wc._trimDark = false; return; } // nothing to undo
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      // Detached (DevTools took over, the page crashed): forget the state so the next call re-applies.
      dbg.once('detach', () => { wc._trimDark = undefined; });
    }
  } catch { return; } // another client holds the debugger
  wc._trimDark = on;
  dbg.sendCommand('Emulation.setAutoDarkModeOverride', on ? { enabled: true } : {}).catch(() => { wc._trimDark = undefined; });
}

module.exports = { apply };
