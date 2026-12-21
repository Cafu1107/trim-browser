// Writes down every event it hears; the test page asks for the list with a message.
const log = [];
const note = (name) => (...args) => log.push([name, JSON.parse(JSON.stringify(args))]);
const events = {
  'tabs.onMoved': chrome.tabs.onMoved, 'tabs.onUpdated': chrome.tabs.onUpdated,
  'tabGroups.onCreated': chrome.tabGroups.onCreated, 'tabGroups.onUpdated': chrome.tabGroups.onUpdated, 'tabGroups.onRemoved': chrome.tabGroups.onRemoved,
  'downloads.onCreated': chrome.downloads.onCreated, 'downloads.onChanged': chrome.downloads.onChanged, 'downloads.onErased': chrome.downloads.onErased,
  'bookmarks.onCreated': chrome.bookmarks.onCreated, 'bookmarks.onChanged': chrome.bookmarks.onChanged, 'bookmarks.onMoved': chrome.bookmarks.onMoved, 'bookmarks.onRemoved': chrome.bookmarks.onRemoved,
  'history.onVisited': chrome.history.onVisited, 'history.onVisitRemoved': chrome.history.onVisitRemoved,
};
for (const [name, ev] of Object.entries(events)) ev.addListener(note(name));
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m === 'log') reply(log);
  if (m === 'clear') { log.length = 0; reply(true); }
});
