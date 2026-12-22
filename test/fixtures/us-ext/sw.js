// Answers its user scripts' messages.
chrome.runtime.onUserScriptMessage.addListener((msg, sender, reply) => {
  setTimeout(() => reply({ pong: msg, url: sender.url, tab: !!sender.tab }), 50);
  return true;
});

// ...and their ports: echoes, says goodbye when asked, and remembers which ports were closed
const portLog = [];
chrome.runtime.onUserScriptConnect.addListener((port) => {
  portLog.push(`open:${port.name}:${!!(port.sender && port.sender.url)}`);
  port.onMessage.addListener((m) => {
    if (m === 'bye') { port.disconnect(); return; }
    port.postMessage({ echo: m.n, name: port.name });
  });
  port.onDisconnect.addListener(() => portLog.push(`closed:${port.name}`));
});
chrome.runtime.onMessage.addListener((m, _s, reply) => { if (m === 'portlog') reply(portLog); });
