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
| **Highlight tool** | Draw semi-transparent highlights (yellow, red, green, blue, black) directly on the captured image in the side panel. |
| **Annotation font** | Annotations use a clean sans-serif font (Arial by default), configurable via `config.json` (`annotationFont`). |
| **Copy to clipboard** | Copy the plain capture or the highlighted version. |
| **Download PNG** | Save the capture (with highlights) as a PNG file. |
| **Email / Share** | Paste into webmail (Gmail, Outlook) or share via the Web Share API. |
| **Keyboard shortcuts** | `Esc` cancel, `R` rectangle, `F` freeform, `W` window. |
| **Zoom & pan** | Zoom slider / +/- buttons scale only the capture panel; drag or scroll to pan within it. |
| **Pro Version placeholder** | "More Features" button in the Actions panel (disabled, "Pro Version" tooltip). |
| **Configurable UI** | Every toolbar icon, slider, color chip, and pane is individually hideable via `config.json` flags (`markupIcons`, `features`, `sliders`). |

---

## Configuration (`config.json`)

All settings live in **`config.json`** at the project root. `sidepanel.js` loads `config.json` and merges any per-user overrides stored in `chrome.storage.local` (key `vnoteSettings`). Changes to `config.json` (or storage) take effect the **next time the side panel opens or a capture starts** — you do **not** need to reload the extension.

You can edit `config.json` manually to tune capture behavior, highlight defaults, and viewer zoom limits without touching any code.

Example `config.json`:

```json
{
  "$schema": "config.schema.json",
  "capture": {
    "defaultMode": "rectangle",
    "modes": ["rectangle", "freeform", "window"],
    "overlayDimColor": "rgba(0, 0, 0, 0.35)",
    "selectionStrokeColor": "#00e5ff",
    "selectionLineWidth": 2,
    "selectionLineDash": [6, 4],
    "previewThrottleMs": 50,
    "format": "png"
  },
  "highlight": {
    "defaultOpacity": 85,
    "brushSize": 6,
    "brushSizeMin": 2,
    "brushSizeMax": 40,
    "annotationFont": "Arial, 'Helvetica Neue', Helvetica, sans-serif",
    "annotationFontSize": 8,
    "annotationFontSizeMin": 8,
    "annotationFontSizeMax": 72,
    "canvasPad": 40,
    "textBgColor": "#ffd700",
    "textTextColor": "#000000",
    "shapes": ["pen", "rect", "circle", "oval", "text", "erase"],
    "colors": {
      "yellow": "#ffd60a",
      "red": "#8b0000",
      "green": "#22c55e",
      "blue": "#2563eb",
      "black": "#0a0a0a"
    },
    "markupIcons": {
      "capture": true,
      "pen": true,
      "rect": true,
      "circle": true,
      "oval": true,
      "text": true,
      "erase": true,
      "clear": true,
      "reset": true
    },
    "features": {
      "showInfoButton": true,
      "showActionsButton": true,
      "showModeBadge": true,
      "showStatusText": true,
      "showCopyButton": true,
      "showDownloadButton": true,
      "showEmailButton": true,
      "showShareButton": true,
      "showMoreFeaturesButton": true,
      "showZoomBar": true,
      "showMarkupOptions": true,
      "showOptionsPane": true,
      "showActionsPane": true
    },
    "sliders": {
      "showNoteSize": true,
      "showBrushSize": true,
      "showOpacity": true
    }
  },
  "viewer": {
    "zoomMin": 25,
    "zoomMax": 500,
    "zoomStep": 25,
    "defaultZoom": 100
  }
}
```

### Capture settings

| Parameter | Type | Default | Description |
|---|---|---|---|
| `capture.defaultMode` | string | `"rectangle"` | Capture mode shown by default when a capture starts (`rectangle` \| `freeform` \| `window`). |
| `capture.modes` | array | `["rectangle","freeform","window"]` | Capture modes available to the user. |
| `capture.overlayDimColor` | string | `"rgba(0,0,0,0.35)"` | CSS color for the dimmed page overlay behind the selection. |
| `capture.selectionStrokeColor` | string | `"#00e5ff"` | CSS color of the selection outline. |
| `capture.selectionLineWidth` | number | `2` | Stroke width in px for the selection outline. |
| `capture.selectionLineDash` | array | `[6, 4]` | Dash pattern `[on, off]` for rectangle/freeform outlines; use `[]` for a solid line. |
| `capture.previewThrottleMs` | number | `50` | Minimum ms between live-preview frames while dragging. |
| `capture.format` | string | `"png"` | Screenshot image format (`png` \| `jpeg`). |

### Highlight / annotation settings

| Parameter | Type | Default | Description |
|---|---|---|---|
| `highlight.defaultOpacity` | number | `85` | Default opacity (0-100) applied to drawn highlights (pen, rect, circle, oval). |
| `highlight.brushSize` | number | `6` | Default brush/pen size in pixels. |
| `highlight.brushSizeMin` | number | `2` | Minimum brush size for the slider. |
| `highlight.brushSizeMax` | number | `40` | Maximum brush size for the slider. |
| `highlight.annotationFont` | string | `"Arial, 'Helvetica Neue', Helvetica, sans-serif"` | Font family used for text annotations. |
| `highlight.annotationFontSize` | number | `8` | Default font size in pixels for text annotations. |
| `highlight.annotationFontSizeMin` | number | `8` | Minimum font size for the note font size slider. |
| `highlight.annotationFontSizeMax` | number | `72` | Maximum font size for the note font size slider. |
| `highlight.canvasPad` | number | `40` | Padding (natural px) around the capture so highlights can extend past the image bounds. |
| `highlight.textBgColor` | string | `"#ffd700"` | Post-it note background color for text annotations. |
| `highlight.textTextColor` | string | `"#000000"` | Text color for text annotations. |
| `highlight.shapes` | array | `["pen","rect","circle","oval","text","erase"]` | Highlight/shape tools available to the user. |
| `highlight.colors` | object | see example | Named highlight colors used by the color chips. |

Text annotations always render at 100% opacity; the opacity slider only affects drawn highlights.

### Viewer settings

| Parameter | Type | Default | Description |
|---|---|---|---|
| `viewer.zoomMin` | number | `25` | Minimum zoom level in percent. |
| `viewer.zoomMax` | number | `500` | Maximum zoom level in percent. |
| `viewer.zoomStep` | number | `25` | Zoom step size in percent (slider, +/- buttons, wheel). |
| `viewer.defaultZoom` | number | `100` | Default zoom level in percent. |

---

## Architecture

See **[`Documents/architecture.md`](architecture.md)** for the full system architecture, component diagram, and data flow.

Short version:

```
CRExtension1/
├── config.json          # Single project config file (defaults + live settings)
├── manifest.json        # Extension manifest (permissions, entry points, icons)
├── background.js        # Service worker: tab capture, script injection
├── content.js           # Injected page script: full-screen lasso overlay, capture, clipboard
├── sidepanel.html       # Side panel UI: preview, highlight controls, copy/download
├── sidepanel.js         # Side panel logic: config loading, highlight canvas, copy/download
├── Documents/README.md  # This file
├── Documents/architecture.md  # Full architecture + data flow
└── Documents/privacy.md # Privacy policy
```

### Capture flow (user-triggered)

Clicking the extension icon **only opens the side panel** — it does not auto-capture, so the page is not resized or condensed until you want it to. Capture is started from the side panel:

1. Click the **📷 Start Capture** button in the side panel header.
2. The extension captures the visible tab as a high-resolution PNG via `chrome.tabs.captureVisibleTab`.
3. `content.js` is injected into the page via `chrome.scripting.executeScript`.
4. A `START_LASSO` message carrying the screenshot data URL is sent to the content script, which draws the full-screen overlay.

### 1. Background service worker (`background.js`)

Listens for `START_CAPTURE` messages from the side panel. On capture it:
1. Opens the side panel (synchronously with the gesture).
2. Captures the visible tab as a high-resolution PNG.
3. Injects `content.js` into the page.
4. Sends `START_LASSO` with the screenshot data URL to the content script.

### 2. Content script (`content.js`)

Injected into the active tab. Creates a full-screen `<canvas>` overlay with a dimmed background (`rgba(0,0,0,0.35)`). The user draws a selection on top:

* **Rectangle** — drag to draw a dashed rectangle; dimensions show in the toolbar.
* **Freeform** — drag to draw a dashed freehand path; the fill is cleared inside the path via `destination-out` compositing.
* **Window** — hover detects the element under the cursor (using `elementFromPoint` with the overlay temporarily pointer-transparent); clicking captures that element's bounding box.

While dragging, the selection is cropped from the screenshot, encoded as PNG, and streamed to the side panel as `LASSO_PREVIEW` messages (throttled to ~50 ms). On mouse up, `finalizeCapture()` sends the final preview, writes the PNG blob to the system clipboard, shows a toast, and removes the overlay.

`chrome.storage.local` is used (async/await) to load the user's default capture mode at startup.

### 3. Side panel (`sidepanel.html` + `sidepanel.js`)

The side panel opens when the extension icon is clicked or when a capture starts. It:

* Provides the **📷 Start Capture** button at the far left of a single top toolbar frame.
* Listens for `LASSO_MODE_CHANGED` and `LASSO_PREVIEW` messages from the content script.
* Renders the live preview image and updates the mode badge / status text.
* Provides an overlay canvas (`highlight-canvas`) positioned on top of the preview image for drawing highlights.
* Zoom bar sits below the capture panel and scales **only** the capture panel; everything outside it stays fixed.
* The single top toolbar frame holds everything inline on one line: capture camera + small shape icons (pen active, rect, oval, text, erase) + separator + trash + reset on the left; all five highlight color chips in the center; the 3-dots **Actions** toggle on the right.
* Clicking the 3-dots **Actions** toggle opens a pane containing Copy, Download, Email, Share, More Features, and Keyboard shortcuts (info); no frame title.
* The extension version number is read dynamically from `manifest.json` (rendered by `sidepanel.js`, not hardcoded in HTML).
* On **Copy**, composites the captured image + highlight canvas at natural resolution and writes the blob to the clipboard.
* On **Download**, produces the same composite and triggers a browser download.
* Every toolbar icon, slider, color chip, and pane is individually hideable via `config.json` flags (`markupIcons`, `features`, `sliders`). Set any flag to `false` to hide it; remaining controls auto-align.
* The default capture mode is still read from `config.json` at capture start (no UI dropdown for it anymore).

---

## Installation (load unpacked)

1. **Open Chrome** and go to `chrome://extensions/`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked** and select the `CRExtension1` folder (the folder that contains `manifest.json`).
4. The extension "vNote" appears in your extensions list and its icon shows in the toolbar (pin it if you want quick access).

> **Note:** Because this is a Manifest V3 extension, it must be loaded through `chrome://extensions/` — it cannot be opened as a regular HTML file in the browser.

---

## Usage

1. Click the extension icon to open the side panel.
2. Click the **📷 Start Capture** button at the far left of the top toolbar to begin capturing.
3. The page dims with a crosshair overlay. Choose a mode from the toolbar:
   * **Rectangle** — drag a box around the area you want.
   * **Freeform** — draw a freehand outline around the area.
   * **Window** — click any element on the page to capture its bounding box.
4. As you drag, the side panel shows a live preview. Release to finalize.
5. In the side panel:
   * Draw over the image with your chosen shape/color/size from the top toolbar.
   * Click the 3-dots **Actions** button (top right) to open Copy, Download, Email, Share, and Keyboard shortcuts.
   * Use the **Zoom** slider (or `+` / `−` buttons) to zoom in and out of the capture — this scales only the capture panel.
   * Drag or scroll within the preview to pan the image up/down and left/right; highlights and annotations stay locked to their positions.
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

1. Pick a color: Yellow, Red, Green, Blue, or Black.
2. Pick a shape: **Pen** (freehand), **Rectangle**, **Circle**, **Oval**, **Text**, or **Erase**.
3. Adjust the brush size slider (for Pen, Text size, and Erase hit area).
4. Adjust the opacity slider so you can still see image details underneath.
5. Draw on the image with your mouse. Shapes are drawn as you drag and commit on release.
   For Text, click where you want the note and type it in the dialog that appears. Text uses a handwriting-style font (configurable via `config.json`).
   For Erase, click on any highlight or text annotation to remove it.
6. Click **Clear Highlights** to erase all drawings.
7. Copy or Download — the highlights are baked into the output image at full resolution.

Highlights stay aligned to the image when you zoom, pan, resize the side panel, or copy/download — they are drawn at the image's natural resolution so the annotated output stays sharp.

---

## File reference

| File | Purpose |
|---|---|
| `manifest.json` | Manifest V3 declaration: permissions (`activeTab`, `scripting`, `sidePanel`, `storage`), side panel path, background service worker, icons (16/48/128). |
| `background.js` | Service worker entry point. Handles `START_CAPTURE`: captures tab, injects content script, opens side panel. |
| `content.js` | Page-injected overlay. Handles all capture UI, geometry, cropping, clipboard, and preview streaming. |
| `sidepanel.html` | Side panel markup: header, Start Capture button, mode selector, preview area with highlight canvas, controls, copy/download buttons, zoom slider below the capture panel, More Features button. |
| `sidepanel.js` | Side panel runtime: config loading, message handling, highlight drawing, composite copy/download, persistent storage, zoom and pan. |
| `config.json` | Single project config file: default capture mode, capture overlay colors/stroke/throttle, highlight opacity/brush/colors/annotation font, text annotation colors, viewer zoom min/max/step. Loaded live — no restart needed. |
| `Documents/README.md` | This file. |
| `Documents/architecture.md` | Full system architecture, component design, and data flow. |
| `Documents/privacy.md` | Privacy policy. |
| `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png` | Extension toolbar icons (from `snipp2.jpg`). |
| `icons/snipp2.jpg` | Source image for extension icons. |
| `icons/pen1.png` | Pen tool icon (black background, white picture). |
| `icons/eraser.png` | Erase tool icon (black background, white picture). |

---

## Troubleshooting

| Issue | Likely cause / fix |
|---|---|
| Extension icon click does nothing | Make sure you're not on a `chrome://` or `chrome-extension://` page — those are blocked for security. Try on a regular website. |
| Side panel opens but preview stays blank | The content script may not have injected. Refresh the page and try again. |
| Copy to clipboard fails | Some sites block the Clipboard API. Use the side panel's **Copy** button; if it still fails, use **Download PNG** instead. |
| Window mode captures the wrong element | Hover detection uses `elementFromPoint`; on complex pages (iframes, shadow DOM) it may pick an unexpected element. Try Rectangle mode instead. |
| Changes to code don't take effect | After editing files, go to `chrome://extensions/`, find vNote, and click the **⟳ Refresh** icon. |
| Changes to `config.json` don't take effect | Edit `config.json`, then reopen the side panel or start a new capture. No extension restart is required. |
| Start Capture button does nothing | Make sure you're on a regular webpage (not a Chrome internal page). Refresh the page and try again. |
| Zoom shakes the image | The image source is now only updated when it actually changes. If shaking persists, refresh the side panel. |
| Controls disappear off the bottom | The preview panel now fills remaining space and scrolls internally; Zoom, Highlight options, and Actions stay pinned at the bottom. |

---

## Future improvements

* Add undo/redo for highlight strokes.
* Add custom keyboard shortcuts via `commands` in the manifest.
* Add option to copy as data URL or file (not just PNG blob).
* Unlock "More Features" for the Pro Version.
