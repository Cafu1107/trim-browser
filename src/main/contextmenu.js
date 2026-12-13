'use strict';
const { Menu, clipboard } = require('electron');

function truncate(s, n) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// Native right-click menu for web pages.
// Text fragment link (https://wicg.github.io/scroll-to-text-fragment/): page#:~:text=…
// Long or multi-paragraph selections use start,end (a few words each) so the link stays short
// and still matches across paragraphs.
const enc = (s) => encodeURIComponent(s).replace(/-/g, '%2D');
function highlightLink(pageUrl, text) {
  let u;
  try { u = new URL(pageUrl); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const lines = String(text || '').split(/\n+/).map((l) => l.trim().split(/\s+/).filter(Boolean)).filter((l) => l.length);
  if (!lines.length) return null;
  const first = lines[0];
  const last = lines[lines.length - 1];
  const frag = lines.length === 1 && first.length <= 8
    ? enc(first.join(' '))
    : `${enc(first.slice(0, 4).join(' '))},${enc(last.slice(-4).join(' '))}`;
  u.hash = '';
  return `${u.href}#:~:text=${frag}`;
}

function showContextMenu({ win, wc, params, t, openTab, openSplit, openPrivate, search, pip, reader, darkSite, translate, password, savePage, viewSource, readLater, qrCode, spellcheck, extensionItems = [] }) {
  const p = params;
  const items = [];
  const sep = () => { if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' }); };

  if (p.misspelledWord) {
    for (const s of p.dictionarySuggestions.slice(0, 4)) {
      items.push({ label: s, click: () => wc.replaceMisspelling(s) });
    }
    if (!p.dictionarySuggestions.length) items.push({ label: t('ctx.noSuggestions'), enabled: false });
    items.push({ label: t('ctx.addToDictionary'), click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }

  if (p.linkURL) {
    items.push({ label: t('ctx.openLinkNewTab'), click: () => openTab(p.linkURL, false) });
    if (openSplit && /^(https?|file):/i.test(p.linkURL)) items.push({ label: t('ctx.openLinkSplit'), click: () => openSplit(p.linkURL) });
    if (openPrivate && /^https?:/i.test(p.linkURL)) items.push({ label: t('ctx.openLinkPrivate'), click: () => openPrivate(p.linkURL) });
    items.push({ label: t('ctx.copyLink'), click: () => clipboard.writeText(p.linkURL) });
    if (readLater && /^https?:/i.test(p.linkURL)) items.push({ label: t('ctx.readLaterLink'), click: () => readLater(p.linkURL, (p.linkText || '').trim()) });
    sep();
  }

  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: t('ctx.openImageNewTab'), click: () => openTab(p.srcURL, false) },
      { label: t('ctx.copyImage'), click: () => wc.copyImageAt(p.x, p.y) },
      { label: t('ctx.copyImageAddress'), click: () => clipboard.writeText(p.srcURL) },
      { label: t('ctx.saveImage'), click: () => wc.downloadURL(p.srcURL) },
    );
    sep();
  } else if (p.mediaType === 'video' || p.mediaType === 'audio') {
    if (p.mediaType === 'video' && pip) items.push({ label: t('ctx.pip'), click: () => pip({ x: p.x, y: p.y }, p.frame) });
    if (p.srcURL && /^https?:/i.test(p.srcURL)) items.push({ label: t('ctx.saveMedia'), click: () => wc.downloadURL(p.srcURL) });
    sep();
  }

  if (password) {
    items.push(
      { label: t('ctx.pwGenerate'), click: password.generate },
      { label: t('ctx.pwSaved'), click: password.saved },
    );
    sep();
  }

  if (p.isEditable) {
    const f = p.editFlags;
    items.push(
      { label: t('ctx.undo'), accelerator: 'CmdOrCtrl+Z', enabled: f.canUndo, click: () => wc.undo() },
      { label: t('ctx.redo'), accelerator: 'CmdOrCtrl+Y', enabled: f.canRedo, click: () => wc.redo() },
      { type: 'separator' },
      { label: t('ctx.cut'), accelerator: 'CmdOrCtrl+X', enabled: f.canCut, click: () => wc.cut() },
      { label: t('ctx.copy'), accelerator: 'CmdOrCtrl+C', enabled: f.canCopy, click: () => wc.copy() },
      { label: t('ctx.paste'), accelerator: 'CmdOrCtrl+V', enabled: f.canPaste, click: () => wc.paste() },
      { label: t('ctx.selectAll'), accelerator: 'CmdOrCtrl+A', enabled: f.canSelectAll, click: () => wc.selectAll() },
    );
    if (spellcheck) items.push({ type: 'separator' }, { label: t('ctx.spellcheck'), type: 'checkbox', checked: spellcheck.on, click: spellcheck.toggle });
    sep();
  } else if (p.selectionText && p.selectionText.trim()) {
    items.push(
      { label: t('ctx.copy'), accelerator: 'CmdOrCtrl+C', click: () => wc.copy() },
      { label: t('ctx.searchFor', { text: truncate(p.selectionText, 28) }), click: () => search(p.selectionText) },
    );
    // a link that scrolls to (and highlights) the selected text; only for the top page itself
    const link = (!p.frameURL || p.frameURL === p.pageURL) ? highlightLink(p.pageURL, p.selectionText) : null;
    if (link) items.push({ label: t('ctx.copyHighlight'), click: () => clipboard.writeText(link) });
    sep();
  }

  if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType === 'none') {
    const h = wc.navigationHistory;
    items.push(
      { label: t('ctx.back'), accelerator: 'Alt+Left', enabled: h.canGoBack(), click: () => h.goBack() },
      { label: t('ctx.forward'), accelerator: 'Alt+Right', enabled: h.canGoForward(), click: () => h.goForward() },
      { label: t('ctx.reload'), accelerator: 'CmdOrCtrl+R', click: () => wc.reload() },
      { type: 'separator' },
      ...(reader ? [{ label: t('ctx.reader'), accelerator: 'F9', click: reader }] : []),
      ...(translate ? [{ label: translate.label, click: translate.run }] : []),
      ...(readLater && savePage ? [{ label: t('ctx.readLater'), click: () => readLater() }] : []),
      ...(savePage ? [{ label: t('ctx.savePage'), click: savePage }] : []),
      ...(qrCode ? [{ label: t('ctx.qrCode'), click: qrCode }] : []),
      { label: t('ctx.print'), accelerator: 'CmdOrCtrl+P', click: () => wc.print() },
      ...(viewSource ? [{ label: t('ctx.viewSource'), click: viewSource }] : []),
    );
    if (darkSite) items.push({ type: 'separator' }, { label: t('ctx.darkSite'), type: 'checkbox', checked: darkSite.on, click: darkSite.toggle });
    sep();
  }

  if (extensionItems.length) { sep(); items.push(...extensionItems); sep(); }

  items.push({ label: t('ctx.inspect'), accelerator: 'CmdOrCtrl+Shift+I', click: () => {
    if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
    wc.inspectElement(p.x, p.y);
  } });

  Menu.buildFromTemplate(items).popup({ window: win });
}

module.exports = { showContextMenu, highlightLink };
