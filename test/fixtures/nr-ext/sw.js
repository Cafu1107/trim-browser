// Writes down the webRequest events it hears.
const log = [];
chrome.webRequest.onBeforeRequest.addListener((d) => log.push(['before', d.url, d.type, d.tabId]), { urls: ['http://127.0.0.1/*'], types: ['main_frame'] });
chrome.webRequest.onCompleted.addListener((d) => log.push(['completed', d.url, d.statusCode, (d.responseHeaders || []).some((h) => h.name.toLowerCase() === 'x-orig')]), { urls: ['<all_urls>'], types: ['main_frame'] }, ['responseHeaders']);
chrome.webRequest.onBeforeRequest.addListener((d) => log.push(['other-host', d.url]), { urls: ['http://localhost/*'] });
chrome.runtime.onMessage.addListener((m, _s, reply) => { if (m === 'log') reply(log); if (m === 'clear') { log.length = 0; reply(true); } });
