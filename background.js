/**
 * Background service worker for vNote Screen Capture.
 *
 * Handles the extension icon click:
 *  1. Opens the side panel (sync, before any awaits, so it opens with the click).
 *  2. Captures the visible tab as a PNG data URL.
 *  3. Injects content.js into the page.
 *  4. Sends START_LASSO with the screenshot to the content script.
 */

chrome.action.onClicked.addListener(async (tab) => {
  // Guard: ignore invalid tabs and Chrome internal pages.
  if (!tab.id || !tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("chrome-extension://")) {
    return;
  }

  // Open the side panel only. Capture is user-triggered from the side panel's
  // "Start Capture" button so the page is not resized/condensed until the user
  // explicitly wants to capture.
  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (err) {
    console.error("[vNote] Failed to open side panel:", err);
  }
});

// Start a capture from the side panel (or anywhere in the extension).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action !== "START_CAPTURE") return;
  (async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) return;

      await chrome.sidePanel.open({ windowId: tab.windowId });

      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: "png",
      });
      if (!dataUrl) return;

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"],
      });

      chrome.tabs.sendMessage(tab.id, {
        action: "START_LASSO",
        screenshotUrl: dataUrl,
      }).catch((err) => {
        console.error("[vNote] Failed to send START_LASSO to tab", tab.id, ":", err);
      });
    } catch (err) {
      console.error("[vNote] START_CAPTURE failed:", err);
    }
  })();
  return true; // keep channel open for async response
});
