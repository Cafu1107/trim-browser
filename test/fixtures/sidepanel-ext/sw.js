// What MetaMask does at start: the toolbar button opens the side panel.
const report = (v) => chrome.storage.local.set({ sw: v });
try {
  if (!chrome.sidePanel) report('no sidePanel');
  else chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).then(() => report('ok'), (e) => report('error ' + e));
} catch (e) { report('threw ' + e.message); }
// Electron doesn't fire onInstalled; Trim does once after a fresh install
chrome.runtime.onInstalled.addListener((d) => chrome.storage.local.set({ installed: d && d.reason }));
