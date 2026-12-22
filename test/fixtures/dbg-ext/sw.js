// Writes down the debugger events it hears; the test page asks for them with a message.
const log = [];
chrome.debugger.onEvent.addListener((src, method) => log.push(['event', src.tabId, method]));
chrome.debugger.onDetach.addListener((src, reason) => log.push(['detach', src.tabId, reason]));
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m === 'log') reply(log);
  if (m === 'clear') { log.length = 0; reply(true); }
});
