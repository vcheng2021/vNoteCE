# vNote Architecture

**vNote** is a Chrome Extension (Manifest V3) that captures visible areas of any webpage, annotates them with highlights/shapes/text, and copies or downloads the result as a PNG. Everything runs locally in the browser — nothing is transmitted off-device.

This document describes the system architecture, component responsibilities, data flow, and how the live `config.json` settings system works.

---

## Project structure

```
CRExtension1/
├── config.json          # Single project config file (defaults; edited manually, no restart)
├── manifest.json        # Extension manifest: permissions, entry points, icons
├── background.js        # Service worker: tab capture, script injection
├── content.js           # Injected page script: full-screen lasso overlay, capture, clipboard
├── sidepanel.html       # Side panel UI: preview, highlight controls, copy/download
├── sidepanel.js         # Side panel logic: config loading, highlight canvas, copy/download
├── Documents/
│   ├── README.md        # Feature guide, configuration reference, installation, usage
│   ├── architecture.md  # This file
│   └── privacy.md       # Privacy policy
└── icons/               # Toolbar icons and tool icons
```

---

## Component overview

| Component | Responsibility |
|---|---|
| `manifest.json` | Manifest V3 declaration: permissions (`activeTab`, `scripting`, `sidePanel`, `storage`), side panel path, background service worker, icons (16/48/128). |
| `background.js` | Service worker entry point. Opens the side panel on icon click and on `START_CAPTURE`; captures the tab via `chrome.tabs.captureVisibleTab`; injects `content.js`; sends `START_LASSO` to the content script. |
| `content.js` | Injected into the active tab. Creates a full-screen canvas overlay with a dimmed background; draws Rectangle/Freeform/Window selection; streams live preview frames (`LASSO_PREVIEW`) to the side panel; crops and writes the final PNG to the clipboard on release. |
| `sidepanel.html` | Side panel markup: single top toolbar frame with capture camera + shape icons inline left, color chips inline center, 3-dots Actions toggle right; capture pane fills the rest (preview + zoom bar below); sliders and Actions panes opened via the 3-dots button, closed by default; no frame titles on any pane. |
| `sidepanel.js` | Side panel runtime: loads `config.json`, merges `chrome.storage.local` per-user overrides, renders preview, handles highlight drawing at natural resolution, composites copy/download, handles zoom & pan, persists default capture mode. |
| `config.json` | Single source of truth for project defaults: capture defaults, highlight defaults, viewer zoom limits. Loaded live — no extension restart required. |

---

## Message flow

All cross-component communication uses Chrome extension runtime messaging:

```
User clicks extension icon
        │
        ▼
background.js ──open side panel──▶ sidepanel.html
        │                              │
        │ (START_CAPTURE)              │ (user clicks Start Capture)
        └──────────────────────────────┘
        │
        ▼
chrome.tabs.captureVisibleTab ──▶ screenshot data URL
        │
        ▼
chrome.scripting.executeScript ──▶ injects content.js into page
        │
        ▼
chrome.tabs.sendMessage (START_LASSO + screenshotUrl)
        │
        ▼
content.js draws full-screen overlay
        │
        ├─ while dragging ──── LASSO_PREVIEW ───▶ sidepanel.js (live preview)
        │
        └─ on mouse up ─────── finalizeCapture ──▶ clipboard (PNG)
                                           ──▶ sidepanel.js (final preview)
```

### Message types

| Message | Sender → Receiver | Meaning |
|---|---|---|
| `START_CAPTURE` | sidepanel.js → background.js | User clicked Start Capture; begin a capture. |
| `START_LASSO` | background.js → content.js | Inject content script and start the lasso overlay with the screenshot. |
| `LASSO_MODE_CHANGED` | content.js → sidepanel.js | The capture mode changed (Rectangle / Freeform / Window). |
| `LASSO_PREVIEW` | content.js → sidepanel.js | A live preview frame (or final capture) cropped from the screenshot. |

---

## Data flow

### Capture → clipboard (full path)

1. User clicks **📷 Start Capture** in the side panel.
2. `sidepanel.js` sends `START_CAPTURE` to `background.js`.
3. `background.js` opens the side panel, captures the visible tab as a high-resolution PNG, injects `content.js`, and sends `START_LASSO` with the screenshot data URL.
4. `content.js` loads the screenshot into an `Image`, computes `scaleX`/`scaleY` (natural vs. screen size), appends the full-screen overlay, and draws the dimmed page plus selection outline.
5. As the user drags, `content.js` crops the selection from the screenshot, encodes as PNG, and streams `LASSO_PREVIEW` messages (throttled by `capture.previewThrottleMs`) to the side panel.
6. On mouse up, `finalizeCapture()` sends the final preview, writes the PNG blob to the clipboard via the Clipboard API, shows a toast, and removes the overlay.

### Highlight → copy/download (full resolution)

1. User draws on the `highlight-canvas` overlay in the side panel.
2. Highlights are committed at the image's **natural resolution** (1:1 with the screenshot) so copy/download composite exactly with no rescaling drift.
3. On **Copy** or **Download**, `sidepanel.js` composites the captured image + all highlights onto a canvas at natural resolution, respecting `highlight.canvasPad` for annotations extending past the image bounds, and writes or downloads the resulting PNG blob.

### Live config loading

1. `sidepanel.js` calls `loadConfig()` on bootstrap: `fetch(chrome.runtime.getURL("config.json"), { cache: "no-store" })`.
2. Loaded defaults are deep-merged over built-in fallback values.
3. Per-user overrides from `chrome.storage.local` (key `vnoteSettings`) are merged on top of config defaults — storage wins.
4. `applySettingsFromConfig()` applies zoom, brush size, opacity, font, colors, etc. to the UI.
5. `chrome.storage.onChanged` re-applies settings live when overrides change elsewhere (no restart).
6. `content.js` loads its own capture-relevant subset (`overlayDimColor`, `selectionStrokeColor`, `selectionLineWidth`, `selectionLineDash`, `previewThrottleMs`, `format`) at capture start via `loadCaptureConfig()`.

---

## Configurability (manual `config.json` edits)

All user-facing settings live in `config.json` at the project root. Edit it manually; changes apply on the next side-panel open or next capture — no extension restart required.

| Section | Parameters |
|---|---|
| `capture` | `defaultMode`, `modes`, `overlayDimColor`, `selectionStrokeColor`, `selectionLineWidth`, `selectionLineDash`, `previewThrottleMs`, `format` |
| `highlight` | `defaultOpacity`, `brushSize`, `brushSizeMin`, `brushSizeMax`, `annotationFont`, `annotationFontSize`, `annotationFontSizeMin`, `annotationFontSizeMax`, `canvasPad`, `textBgColor`, `textTextColor`, `shapes`, `colors` |
| `viewer` | `zoomMin`, `zoomMax`, `zoomStep`, `defaultZoom` |

Per-user overrides are stored separately in `chrome.storage.local` under key `vnoteSettings` and merge on top of `config.json` defaults.

---

## Security & privacy

* All capture, annotation, clipboard, and download operations happen entirely within the browser on the user's device.
* No data is collected, transmitted, uploaded, or shared with any external server or third party.
* The only data persisted locally is the default capture mode preference (`chrome.storage.local`, key `defaultCaptureMode`) and optional per-user config overrides (`vnoteSettings`).
* The extension does not access browsing history, cookies, passwords, or form data — only the visible tab screenshot the user explicitly requests.

See [`Documents/privacy.md`](privacy.md) for the full privacy policy.
