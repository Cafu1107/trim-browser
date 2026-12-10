// Test extension: a badge, a page context menu item.
chrome.action.setBadgeText({ text: '7' });
chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: 'trim-test', title: 'Trim test item', contexts: ['page'] }));
