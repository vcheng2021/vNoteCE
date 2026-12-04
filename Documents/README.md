# vNote

A Chrome Extension (Manifest V3) that lets you draw a lasso over any webpage and copy the captured area to the clipboard. Supports **Rectangle**, **Freeform**, and **Window** capture modes, a live side-panel preview, and an in-panel **highlight** tool for annotating captures before copying or downloading.

---

## Features

| Feature | Description |
|---|---|
| **Rectangle mode** | Drag to select a rectangular area. Shows live width × height dimensions. |
| **Freeform mode** | Drag to draw a freehand lasso selection. The cropped image is clipped to the polygon shape. |
| **Window mode** | Click to capture the element under the cursor (auto-detects bounding box). |
| **Live side-panel preview** | See the capture update in real time as you drag. |
| **Highlight tool** | Draw semi-transparent highlights (yellow, red, green, blue) directly on the captured image in the side panel. |
| **Copy to clipboard** | Copy the plain capture or the highlighted version. |
| **Download PNG** | Save the capture (with highlights) as a PNG file. |
| **Persistent default mode** | Your chosen default capture mode is saved across sessions. |
| **Keyboard shortcuts** | `Esc` cancel, `R` rectangle, `F` freeform, `W` window. |

---

## Architecture

The extension follows a standard Manifest V3 architecture with three communicating parts:

```
CRExtension1/
├── manifest.json        # Extension manifest (permissions, entry points)
├── background.js        # Service worker: handles icon click, tab capture, script injection
├── content.js           # Injected page script: full-screen lasso overlay, capture, clipboard
├── sidepanel.html       # Side panel UI: preview, highlight controls, copy/download
├── sidepanel.js         # Side panel logic: preview rendering, highlight canvas, copy/download
└── README.md            # This file
```

### 1. Background service worker (`background.js`)

Listens for clicks on the extension icon (`chrome.action.onClicked`). On click it:

1. Opens the side panel (synchronously with the gesture).
2. Captures the visible tab as a high-resolution PNG via `chrome.tabs.captureVisibleTab`.
3. Injects `content.js` into the page via `chrome.scripting.executeScript`.
4. Sends a `START_LASSO` message carrying the screenshot data URL to the content script.

### 2. Content script (`content.js`)

Injected into the active tab. Creates a full-screen `<canvas>` overlay with a dimmed background (`rgba(0,0,0,0.35)`). The user draws a selection on top:

* **Rectangle** — drag to draw a dashed rectangle; dimensions show in the toolbar.
* **Freeform** — drag to draw a dashed freehand path; the fill is cleared inside the path via `destination-out` compositing.
* **Window** — hover detects the element under the cursor (using `elementFromPoint` with the overlay temporarily pointer-transparent); clicking captures that element's bounding box.

While dragging, the selection is cropped from the screenshot, encoded as PNG, and streamed to the side panel as `LASSO_PREVIEW` messages (throttled to ~50 ms). On mouse up, `finalizeCapture()` sends the final preview, writes the PNG blob to the system clipboard, shows a toast, and removes the overlay.

`chrome.storage.local` is used (async/await) to load the user's default capture mode at startup.

### 3. Side panel (`sidepanel.html` + `sidepanel.js`)

The side panel opens automatically when the extension icon is clicked. It:

* Listens for `LASSO_MODE_CHANGED` and `LASSO_PREVIEW` messages from the content script.
* Renders the live preview image and updates the mode badge / status text.
* Provides an overlay canvas (`highlight-canvas`) positioned on top of the preview image for drawing highlights.
* On **Copy**, composites the captured image + highlight canvas at natural resolution and writes the blob to the clipboard.
* On **Download**, produces the same composite and triggers a browser download.
* Persists the default capture mode in `chrome.storage.local`.

---

## Installation (load unpacked)

1. **Open Chrome** and go to `chrome://extensions/`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked** and select the `CRExtension1` folder (the folder that contains `manifest.json`).
4. The extension "vNote" appears in your extensions list and its icon shows in the toolbar (pin it if you want quick access).

> **Note:** Because this is a Manifest V3 extension, it must be loaded through `chrome://extensions/` — it cannot be opened as a regular HTML file in the browser.

---

## Usage

1. Click the extension icon (or use your keyboard shortcut if you've assigned one).
2. The side panel opens and the page dims with a crosshair overlay.
3. Choose a mode from the toolbar:
   * **Rectangle** — drag a box around the area you want.
   * **Freeform** — draw a freehand outline around the area.
   * **Window** — click any element on the page to capture its bounding box.
4. As you drag, the side panel shows a live preview. Release to finalize.
5. In the side panel:
   * Toggle **Highlight: On** and draw over the image with your chosen color/size.
   * Click **Copy Image to Clipboard** to copy the capture (or highlighted version).
   * Click **Download PNG** to save it as a file.
6. Press `Esc` at any time to cancel the capture.

### Keyboard shortcuts (during capture)

| Key | Action |
|-----|--------|
| `Esc` | Cancel and close the overlay |
| `R` | Switch to Rectangle mode |
| `F` | Switch to Freeform mode |
| `W` | Switch to Window mode |

---

## Highlight feature

The highlight is **always on** (there is no on/off toggle). Draw directly on the captured image in the side panel:

1. Pick a color: Yellow, Red, Green, or Blue.
2. Pick a shape: **Pen** (freehand), **Rectangle**, **Circle**, **Oval**, **Text**, or **Erase**.
3. Adjust the brush size slider (for Pen, Text size, and Erase hit area).
4. Adjust the opacity slider so you can still see image details underneath.
5. Draw on the image with your mouse. Shapes are drawn as you drag and commit on release.
   For Text, click where you want the note and type it in the dialog that appears.
   For Erase, click on any highlight or text annotation to remove it.
6. Click **Clear Highlights** to erase all drawings.
7. Copy or Download — the highlights are baked into the output image at full resolution.

Highlights stay aligned to the image when you resize the side panel, and the annotated output stays sharp because highlights are drawn at the image's natural resolution.

---

## File reference

| File | Purpose |
|---|---|
| `manifest.json` | Manifest V3 declaration: permissions (`activeTab`, `scripting`, `sidePanel`, `storage`), side panel path, background service worker. |
| `background.js` | Service worker entry point. Captures tab, injects content script, opens side panel. |
| `content.js` | Page-injected overlay. Handles all capture UI, geometry, cropping, clipboard, and preview streaming. |
| `sidepanel.html` | Side panel markup: header, mode selector, preview area with highlight canvas, controls, copy/download buttons. |
| `sidepanel.js` | Side panel runtime: message handling, highlight drawing, composite copy/download, persistent storage. |

---

## Troubleshooting

| Issue | Likely cause / fix |
|---|---|
| Extension icon click does nothing | Make sure you're not on a `chrome://` or `chrome-extension://` page — those are blocked for security. Try on a regular website. |
| Side panel opens but preview stays blank | The content script may not have injected. Refresh the page and try again. |
| Copy to clipboard fails | Some sites block the Clipboard API. Use the side panel's **Copy** button; if it still fails, use **Download PNG** instead. |
| Window mode captures the wrong element | Hover detection uses `elementFromPoint`; on complex pages (iframes, shadow DOM) it may pick an unexpected element. Try Rectangle mode instead. |
| Changes to code don't take effect | After editing files, go to `chrome://extensions/`, find vNote, and click the **⟳ Refresh** icon. |

---

## Future improvements

* Add undo/redo for highlight strokes.
* Add pen/eraser tools and opacity control.
* Add custom keyboard shortcuts via `commands` in the manifest.
* Add option to copy as data URL or file (not just PNG blob).
* Add icons (16×16, 48×48, 128×128 PNG) under an `icons/` folder and reference them in `manifest.json`.