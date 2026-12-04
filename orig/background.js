chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || tab.url.startsWith("chrome://")) return;

  try {
    // 1. Capture the visible area of the active tab
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png"
    });

    // 2. Inject the lasso overlay script into the current page
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    // 3. Send the screenshot dataUrl to the content script
    chrome.tabs.sendMessage(tab.id, {
      action: "START_LASSO",
      screenshotUrl: dataUrl
    });
  } catch (err) {
    console.error("Failed to capture tab:", err);
  }
});