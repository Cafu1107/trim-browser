chrome.sidePanel.getOptions({}).then((o) => { document.getElementById('h').dataset.path = o.path || ''; });
// panel.html#close: the page closes itself, as some extensions' panels do
if (location.hash === '#close') setTimeout(() => window.close(), 300);
