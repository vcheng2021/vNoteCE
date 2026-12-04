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

  let dataUrl = null;

  // Open the side panel FIRST — always — so it appears with the user's click.
  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (err) {
    console.error("[vNote] Failed to open side panel:", err);
    return;
  }

  // Then capture the visible tab. Opening the panel compresses the page slightly,
  // but that's acceptable vs. the panel not opening at all.
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
  } catch (err) {
    console.error("[vNote] Failed to capture tab:", err);
  }

  if (!dataUrl) return;

  try {
    // Inject the capture overlay script into the current page.
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    // Tell the content script to start the lasso UI.
    chrome.tabs.sendMessage(tab.id, {
      action: "START_LASSO",
      screenshotUrl: dataUrl,
    }).catch((err) => {
      console.error("[vNote] Failed to send START_LASSO to tab", tab.id, ":", err);
    });
  } catch (err) {
    console.error("[vNote] Failed to inject content script:", err);
  }
});
