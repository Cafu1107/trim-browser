chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => { document.body.dataset.url = (tabs[0] && tabs[0].url) || 'none'; });
