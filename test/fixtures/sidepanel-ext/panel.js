chrome.sidePanel.getOptions({}).then((o) => { document.getElementById('h').dataset.path = o.path || ''; });
