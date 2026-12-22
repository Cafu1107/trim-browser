// Answers its user scripts' messages.
chrome.runtime.onUserScriptMessage.addListener((msg, sender, reply) => {
  setTimeout(() => reply({ pong: msg, url: sender.url, tab: !!sender.tab }), 50);
  return true;
});
