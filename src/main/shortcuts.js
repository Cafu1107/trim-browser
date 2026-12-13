'use strict';
// Maps a keyDown from before-input-event to a browser command. Works the same whether
// focus is in the UI layer or inside a web page.

function matchShortcut(input) {
  if (input.type !== 'keyDown') return null;
  const ctrl = input.control || input.meta;
  const { shift, alt, code } = input;

  if (ctrl && alt && !shift && code === 'KeyR') return ['reader'];

  if (ctrl && !alt) {
    switch (code) {
      case 'KeyT': return shift ? ['reopen-tab'] : ['new-tab'];
      case 'KeyN': return shift ? ['new-private-window'] : ['new-window'];
      case 'KeyW': return shift ? ['close-window'] : ['close-tab'];
      case 'F4': return ['close-tab'];
      case 'Tab': return shift ? ['prev-tab'] : ['next-tab'];
      case 'PageDown': return ['next-tab'];
      case 'PageUp': return ['prev-tab'];
      case 'KeyL': return ['focus-address'];
      case 'KeyR': return shift ? ['hard-reload'] : ['reload'];
      case 'F5': return ['hard-reload'];
      case 'KeyF': return ['find'];
      case 'KeyG': return shift ? ['find-prev'] : ['find-next'];
      case 'Equal': case 'NumpadAdd': return ['zoom-in'];
      case 'Minus': case 'NumpadSubtract': return ['zoom-out'];
      case 'Digit0': case 'Numpad0': return ['zoom-reset'];
      case 'KeyP': return ['print'];
      case 'KeyJ': return ['downloads'];
      case 'Comma': return shift ? ['toggle-layout'] : ['settings'];
      case 'KeyH': return shift ? null : ['history'];
      case 'KeyO': return shift ? ['bookmarks'] : null;
      case 'KeyD': return shift ? null : ['bookmark-page'];
      case 'Delete': return shift ? ['clear-data'] : null;
      case 'KeyI': return shift ? ['devtools'] : null;
      case 'KeyS': return shift ? ['screenshot'] : null;
      case 'KeyB': return shift ? ['toggle-bookmarks-bar'] : null;
      case 'KeyA': return shift ? ['tab-search'] : null;
      case 'KeyE': return shift ? ['panel-toggle'] : null;
      case 'KeyK': return shift ? ['duplicate-tab'] : ['palette'];
      case 'KeyM': return shift ? null : ['mute-active'];
      default: {
        const m = /^Digit([1-9])$/.exec(code);
        if (m && !shift) return ['select-tab', Number(m[1])];
      }
    }
    return null;
  }

  if (alt && !ctrl && !shift) {
    if (code === 'ArrowLeft') return ['back'];
    if (code === 'ArrowRight') return ['forward'];
    if (code === 'KeyD') return ['focus-address'];
    if (code === 'Home') return ['home'];
    return null;
  }

  if (!ctrl && !alt) {
    if (shift && code === 'Escape') return ['task-manager'];
    if (code === 'F5') return ['reload'];
    if (code === 'F9') return ['reader'];
    if (code === 'F6') return ['focus-address'];
    if (code === 'F11') return ['fullscreen'];
    if (code === 'F12') return ['devtools'];
    if (code === 'BrowserBack') return ['back'];
    if (code === 'BrowserForward') return ['forward'];
  }
  return null;
}

module.exports = { matchShortcut };
