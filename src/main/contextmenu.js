'use strict';
const { Menu, clipboard } = require('electron');

function truncate(s, n) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// Native right-click menu for web pages.
function showContextMenu({ win, wc, params, openTab, search }) {
  const p = params;
  const items = [];
  const sep = () => { if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' }); };

  if (p.misspelledWord) {
    for (const s of p.dictionarySuggestions.slice(0, 4)) {
      items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    }
    if (!p.dictionarySuggestions.length) items.push({ label: 'Öneri yok', enabled: false });
    items.push({ label: 'Sözlüğe ekle', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }

  if (p.linkURL) {
    items.push(
      { label: 'Bağlantıyı yeni sekmede aç', click: () => openTab(p.linkURL, false) },
      { label: 'Bağlantı adresini kopyala', click: () => clipboard.writeText(p.linkURL) },
    );
    sep();
  }

  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: 'Resmi yeni sekmede aç', click: () => openTab(p.srcURL, false) },
      { label: 'Resmi kopyala', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Resim adresini kopyala', click: () => clipboard.writeText(p.srcURL) },
      { label: 'Resmi farklı kaydet…', click: () => wc.downloadURL(p.srcURL) },
    );
    sep();
  } else if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL && !p.srcURL.startsWith('blob:')) {
    items.push({ label: 'Medyayı farklı kaydet…', click: () => wc.downloadURL(p.srcURL) });
    sep();
  }

  if (p.isEditable) {
    const f = p.editFlags;
    items.push(
      { label: 'Geri al', accelerator: 'CmdOrCtrl+Z', enabled: f.canUndo, click: () => wc.undo() },
      { label: 'Yinele', accelerator: 'CmdOrCtrl+Y', enabled: f.canRedo, click: () => wc.redo() },
      { type: 'separator' },
      { label: 'Kes', accelerator: 'CmdOrCtrl+X', enabled: f.canCut, click: () => wc.cut() },
      { label: 'Kopyala', accelerator: 'CmdOrCtrl+C', enabled: f.canCopy, click: () => wc.copy() },
      { label: 'Yapıştır', accelerator: 'CmdOrCtrl+V', enabled: f.canPaste, click: () => wc.paste() },
      { label: 'Tümünü seç', accelerator: 'CmdOrCtrl+A', enabled: f.canSelectAll, click: () => wc.selectAll() },
    );
    sep();
  } else if (p.selectionText && p.selectionText.trim()) {
    items.push(
      { label: 'Kopyala', accelerator: 'CmdOrCtrl+C', click: () => wc.copy() },
      { label: `"${truncate(p.selectionText, 28)}" için ara`, click: () => search(p.selectionText) },
    );
    sep();
  }

  if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType === 'none') {
    const h = wc.navigationHistory;
    items.push(
      { label: 'Geri', accelerator: 'Alt+Left', enabled: h.canGoBack(), click: () => h.goBack() },
      { label: 'İleri', accelerator: 'Alt+Right', enabled: h.canGoForward(), click: () => h.goForward() },
      { label: 'Yeniden yükle', accelerator: 'CmdOrCtrl+R', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Yazdır…', accelerator: 'CmdOrCtrl+P', click: () => wc.print() },
    );
    sep();
  }

  items.push({ label: 'Öğeyi incele', accelerator: 'CmdOrCtrl+Shift+I', click: () => {
    if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
    wc.inspectElement(p.x, p.y);
  } });

  Menu.buildFromTemplate(items).popup({ window: win });
}

module.exports = { showContextMenu };
