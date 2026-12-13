'use strict';
// Spell check switch: on by default, the text field's context menu turns it off for every
// session (private ones too), the setting turns it back on.
const { Menu } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, waitFor }) => {
  const w = api.current;
  const ses = w.profile.session;
  const orig = Menu.buildFromTemplate;
  let template = null;
  Menu.buildFromTemplate = (t) => { template = t; return { popup() {} }; };
  try {
    assert(api.settings().spellcheck === true && ses.isSpellCheckerEnabled(), 'on by default');
    const pw = api.openWindow({ private: true });
    await waitFor(() => pw.ui && !pw.ui.webContents.isLoading(), 'private window');
    const wc = w.tabs.active.view.webContents;
    const params = { isEditable: true, editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }, selectionText: '', mediaType: 'none', linkURL: '', pageURL: 'https://a.trim.test/', frameURL: '', x: 1, y: 1, misspelledWord: '', dictionarySuggestions: [] };
    wc.emit('context-menu', { preventDefault() {} }, params);
    await waitFor(() => !!template, 'menu');
    const item = template.find((i) => i.label === 'Yazım denetimi');
    assert(item && item.type === 'checkbox' && item.checked === true, 'checked switch in the text field menu');
    item.click();
    await waitFor(() => api.settings().spellcheck === false && !ses.isSpellCheckerEnabled(), 'turned off');
    assert(!pw.profile.session.isSpellCheckerEnabled(), 'private session too');
    template = null;
    wc.emit('context-menu', { preventDefault() {} }, params);
    await waitFor(() => !!template, 'menu again');
    assert(template.find((i) => i.label === 'Yazım denetimi').checked === false, 'shown unchecked');
    api.setSetting('spellcheck', true);
    assert(ses.isSpellCheckerEnabled() && pw.profile.session.isSpellCheckerEnabled(), 'back on everywhere');
    pw.win.close();
  } finally {
    Menu.buildFromTemplate = orig;
  }
};
