/**
 * sidepanel.js — Side panel logic for vNote Screen Capture.
 *
 * Responsibilities:
 *  - Loads project defaults from config.json and merges per-user overrides
 *    stored in chrome.storage.local (key "vnoteSettings"). Edits to config.json
 *    take effect the next time the side panel opens — no extension restart.
 *  - Receives LASSO_MODE_CHANGED and LASSO_PREVIEW messages from content.js.
 *  - Displays the live preview and final captured image in a scrollable, zoombale
 *    viewer. Highlights are drawn at the image's natural resolution so they stay
 *    aligned exactly during pan and zoom and bake into copy/download at full res.
 *  - Supports pen, rectangle, circle, oval, text, and erase highlight shapes.
 */

// --- Config loading (single project config file) ---
const CONFIG_KEY = "vnoteSettings"; // chrome.storage.local key for per-user overrides

let config = {
  capture: { defaultMode: "rectangle", modes: ["rectangle", "freeform", "window"] },
  highlight: {
    defaultOpacity: 85,
    brushSize: 6,
    brushSizeMin: 2,
    brushSizeMax: 40,
    annotationFont: "Arial, 'Helvetica Neue', Helvetica, sans-serif",
    colors: { yellow: "#ffd60a", red: "#ff4d4d", green: "#22c55e", blue: "#2563eb", black: "#0a0a0a" },
  },
  viewer: { zoomMin: 25, zoomMax: 500, zoomStep: 25, defaultZoom: 100 },
};

async function loadConfig() {
  try {
    const res = await fetch(chrome.runtime.getURL("config.json"), { cache: "no-store" });
    if (res.ok) {
      const loaded = await res.json();
      // Deep-merge loaded defaults over our fallback shape.
      config = deepMerge(config, loaded);
    }
  } catch (err) {
    console.warn("[vNote] Could not load config.json, using built-in defaults:", err);
  }

  // Apply per-user overrides from storage (these take precedence over config defaults).
  const stored = await chrome.storage.local.get(CONFIG_KEY);
  if (stored[CONFIG_KEY] && typeof stored[CONFIG_KEY] === "object") {
    config = deepMerge(config, stored[CONFIG_KEY]);
  }

  return config;
}

function deepMerge(target, source) {
  const out = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === "object" &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === "object" &&
      !Array.isArray(target[key])
    ) {
      out[key] = deepMerge(target[key], source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

function saveSettings(partial) {
  chrome.storage.local.set({ [CONFIG_KEY]: deepMerge(config, partial) });
  config = deepMerge(config, partial);
  applySettingsFromConfig();
}

// --- DOM elements ---
const previewImg = document.getElementById("preview-img");
const highlightCanvas = document.getElementById("highlight-canvas");
const placeholder = document.getElementById("placeholder");
const statusEl = document.getElementById("status");
const modeBadge = document.getElementById("mode-badge");
const copyBtn = document.getElementById("copy-btn");
const downloadBtn = document.getElementById("download-btn");
const emailBtn = document.getElementById("email-btn");
const shareBtn = document.getElementById("share-btn");
const clearHighlightsBtn = document.getElementById("clear-highlights");
const resetCaptureBtn = document.getElementById("reset-capture");
const brushSizeInput = document.getElementById("brush-size");

const zoomSlider = document.getElementById("zoom-slider");
const zoomValue = document.getElementById("zoom-value");
const zoomInBtn = document.getElementById("zoom-in");
const zoomOutBtn = document.getElementById("zoom-out");
const previewWrapper = document.querySelector(".preview-wrapper");
const previewStage = document.querySelector(".preview-frame");
const startCaptureBtn = document.getElementById("start-capture");
const actionsToggle = document.getElementById("actions-toggle");
const actionsPane = document.getElementById("accordion-actions");

const MODE_LABELS = {
  freeform: "Freeform",
  rectangle: "Rectangle",
  window: "Window",
};

let HIGHLIGHT_COLORS = { ...config.highlight.colors };
let ANNOTATION_FONT = config.highlight.annotationFont;
let HIGHLIGHT_SHAPES = config.highlight.shapes || ["pen", "rect", "circle", "oval", "text", "erase"];
let TEXT_BG_COLOR = config.highlight.textBgColor || "#ffd700";   // post-it note background for text annotations
let TEXT_TEXT_COLOR = config.highlight.textTextColor || "#000000"; // text color for text annotations

let latestDataUrl = null;
let latestBlob = null;
let highlightCtx = null;
let highlightColor = HIGHLIGHT_COLORS.yellow;
let textColor = HIGHLIGHT_COLORS.black; // text annotations default to black
let highlightBrushSize = config.highlight.brushSize;
let highlightShape = "pen"; // pen | rect | circle | oval | text | erase
let highlightOpacity = config.highlight.defaultOpacity; // percent (0-100)
let annotationFontSize = config.highlight.annotationFontSize; // px, for text annotations

// The highlight layer lives at the image's natural resolution so copy/download
// composite 1:1 with no rescaling drift.
let imageNaturalWidth = 0;
let imageNaturalHeight = 0;
let renderScaleX = 1; // natural px per rendered CSS px (X)
let renderScaleY = 1; // natural px per rendered CSS px (Y)

let currentZoom = config.viewer.defaultZoom; // percent

// --- Pan state (drag-to-pan) ---
let isPanning = false;
let panStart = { x: 0, y: 0 };
let panScrollStart = { left: 0, top: 0 };

let isHighlighting = false;
let shapeStart = null; // natural coords where the current shape began
let shapeCurrent = null; // natural coords of current drag position
let highlights = []; // committed highlight entries
let currentPenPoints = []; // natural coords for in-progress pen stroke

// --- Text annotation ---
let textActive = false; // whether the text overlay is currently open
let textPosition = null; // natural coords where text will be placed
let editingTextIndex = null; // index of text annotation being edited (null when creating)

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[CONFIG_KEY]?.newValue) {
    // User settings changed elsewhere; apply live without restart.
    config = deepMerge(config, changes[CONFIG_KEY].newValue);
    HIGHLIGHT_COLORS = { ...config.highlight.colors };
    ANNOTATION_FONT = config.highlight.annotationFont;
    HIGHLIGHT_SHAPES = config.highlight.shapes || ["pen", "rect", "circle", "oval", "text", "erase"];
    TEXT_BG_COLOR = config.highlight.textBgColor || "#ffd700";
    TEXT_TEXT_COLOR = config.highlight.textTextColor || "#000000";
    CANVAS_PAD = config.highlight.canvasPad || 40;
    highlightColor = HIGHLIGHT_COLORS.yellow;
    highlightOpacity = config.highlight.defaultOpacity;
    highlightBrushSize = config.highlight.brushSize;
    currentZoom = config.viewer.defaultZoom;
    applySettingsToUI();
    applyMarkupIconVisibility();
    syncColorChips();
    redrawAllHighlights();
    applyZoom();
  }
});

// --- Messages from content script ---
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "LASSO_MODE_CHANGED") {
    modeBadge.textContent = MODE_LABELS[msg.mode] || msg.mode;
    return;
  }

  if (msg.action === "LASSO_PREVIEW") {
    if (msg.mode) {
      modeBadge.textContent = MODE_LABELS[msg.mode] || msg.mode;
    }
    latestDataUrl = msg.dataUrl;

    // Only change the image source when the data URL actually changes.
    // Reassigning src on every live-preview frame forces the image to
    // reload and re-layout, which is the source of the shake.
    if (previewImg.src !== msg.dataUrl) {
      previewImg.src = msg.dataUrl;
    }
    previewImg.style.display = "block";
    placeholder.style.display = "none";
    highlightCanvas.style.display = "block";

    copyBtn.disabled = false;
    downloadBtn.disabled = false;
    emailBtn.disabled = false;
    shareBtn.disabled = false;
    clearHighlightsBtn.disabled = false;
    resetCaptureBtn.disabled = false;
    statusEl.textContent = msg.isFinal ? "Captured & copied" : "Previewing live...";

    // Reset highlights when a new capture arrives
    highlights = [];
    currentPenPoints = [];
    shapeStart = null;
    shapeCurrent = null;
    clearHighlightCanvas();

    // Size the highlight canvas to the image's natural resolution once it loads.
    imageNaturalWidth = previewImg.naturalWidth || 0;
    imageNaturalHeight = previewImg.naturalHeight || 0;
    if (previewImg.complete && imageNaturalWidth > 0) {
      resetZoomAndResize();
    }
    previewImg.onload = () => {
      imageNaturalWidth = previewImg.naturalWidth;
      imageNaturalHeight = previewImg.naturalHeight;
      resetZoomAndResize();
    };

    previewImg.onerror = () => {
      statusEl.textContent = "Failed to load preview image.";
    };
  }
});

// --- Zoom / pan ---
function resetZoomAndResize() {
  currentZoom = config.viewer.defaultZoom;
  zoomSlider.value = currentZoom;
  zoomValue.textContent = `${currentZoom}%`;
  applyZoom();
}

// Apply a zoom level using a rounded, deterministic rendered size so the image
// does not jitter between steps and the highlight canvas stays perfectly
// aligned with the image at every zoom level.
function applyZoom() {
  if (!previewImg.complete || !previewImg.naturalWidth) return;
  const scale = currentZoom / 100;
  // Round once and reuse the same integer for both the image and the canvas so
  // there is no subpixel rounding drift between them (the source of shake).
  const renderedW = Math.max(1, Math.round(previewImg.naturalWidth * scale));
  const renderedH = Math.max(1, Math.round(previewImg.naturalHeight * scale));
  previewImg.style.width = `${renderedW}px`;
  previewImg.style.height = `${renderedH}px`;
  resizeHighlightCanvas(renderedW, renderedH);
}

function zoomTo(percent) {
  const min = Math.max(1, config.viewer.zoomMin || 1);
  const max = Math.max(min, config.viewer.zoomMax || 500);
  currentZoom = Math.min(max, Math.max(min, Math.round(percent)));
  zoomSlider.value = currentZoom;
  zoomValue.textContent = `${currentZoom}%`;
  applyZoom();
}

zoomSlider.addEventListener("input", () => {
  zoomTo(parseInt(zoomSlider.value, 10) || config.viewer.defaultZoom);
});

zoomInBtn.addEventListener("click", () => {
  const step = config.viewer.zoomStep || 25;
  zoomTo(currentZoom + step);
});

zoomOutBtn.addEventListener("click", () => {
  const step = config.viewer.zoomStep || 25;
  zoomTo(currentZoom - step);
});

// --- Highlight canvas ---

// Padding (in natural pixels) around the image so highlights/annotations can
// extend past the captured image bounds.
// (Configurable: config.highlight.canvasPad; defaults to 40.)
let CANVAS_PAD = config.highlight.canvasPad || 40;

function getCanvasPadCss() {
  const scale = currentZoom / 100;
  return Math.max(1, Math.round(CANVAS_PAD * scale));
}

// Convert a CSS/rendered pointer position into natural-resolution canvas coords.
// We measure against the rendered image (not the canvas) so the math stays
// perfectly aligned with the image under any zoom level or scroll offset.
function getPointerPos(e) {
  const rect = previewImg.getBoundingClientRect();
  const padCss = getCanvasPadCss();
  const cx = e.clientX - rect.left + padCss;
  const cy = e.clientY - rect.top + padCss;
  return {
    x: cx * renderScaleX,
    y: cy * renderScaleY,
  };
}

function resizeHighlightCanvas(renderedW, renderedH) {
  if (!previewImg.complete || !previewImg.naturalWidth) return;

  // Natural resolution for the highlight layer (1:1 with the image + padding
  // on all sides so annotations can extend past the image bounds).
  highlightCanvas.width = previewImg.naturalWidth + CANVAS_PAD * 2;
  highlightCanvas.height = previewImg.naturalHeight + CANVAS_PAD * 2;

  // CSS size/position to sit exactly over the rendered (possibly zoomed) image
  // with padding on all sides.
  const padCss = getCanvasPadCss();
  if (renderedW && renderedH) {
    // Called from applyZoom: use the exact rounded size we just set on the image.
    renderedW = Math.max(1, Math.round(renderedW));
    renderedH = Math.max(1, Math.round(renderedH));
  } else {
    // Called from ResizeObserver / other layout paths: measure the image's
    // actual rendered CSS box so renderScale stays in sync with what's shown.
    renderedW = Math.max(1, Math.round(previewImg.offsetWidth || previewImg.clientWidth || previewImg.naturalWidth));
    renderedH = Math.max(1, Math.round(previewImg.offsetHeight || previewImg.clientHeight || previewImg.naturalHeight));
  }

  renderScaleX = previewImg.naturalWidth / renderedW;
  renderScaleY = previewImg.naturalHeight / renderedH;

  const canvasW = renderedW + padCss * 2;
  const canvasH = renderedH + padCss * 2;

  // Size the frame to the canvas so the wrapper can scroll to annotations
  // outside the image bounds. Position image at (padCss, padCss) and canvas
  // at (0, 0) so they align.
  previewStage.style.position = "relative";
  previewStage.style.width = `${canvasW}px`;
  previewStage.style.height = `${canvasH}px`;

  previewImg.style.position = "absolute";
  previewImg.style.left = `${padCss}px`;
  previewImg.style.top = `${padCss}px`;
  previewImg.style.width = `${renderedW}px`;
  previewImg.style.height = `${renderedH}px`;

  highlightCanvas.style.position = "absolute";
  highlightCanvas.style.left = "0";
  highlightCanvas.style.top = "0";
  highlightCanvas.style.width = `${canvasW}px`;
  highlightCanvas.style.height = `${canvasH}px`;
  highlightCanvas.style.display = "block";

  // Redraw committed highlights at the new size.
  redrawAllHighlights();
}

function clearHighlightCanvas() {
  if (!highlightCtx) return;
  highlightCtx.clearRect(0, 0, highlightCanvas.width, highlightCanvas.height);
}

function redrawAllHighlights() {
  if (!highlightCtx) return;
  clearHighlightCanvas();
  for (const h of highlights) {
    drawHighlightEntry(h);
  }
  // Draw in-progress pen stroke
  if (currentPenPoints.length > 1) {
    highlightCtx.beginPath();
    highlightCtx.moveTo(currentPenPoints[0].x, currentPenPoints[0].y);
    for (let i = 1; i < currentPenPoints.length; i++) {
      highlightCtx.lineTo(currentPenPoints[i].x, currentPenPoints[i].y);
    }
    highlightCtx.lineWidth = highlightBrushSize;
    highlightCtx.strokeStyle = highlightColor;
    highlightCtx.stroke();
  }
  // Draw in-progress shape preview (not for pen or text — text is committed via the textarea)
  if (shapeStart && shapeCurrent && highlightShape !== "pen" && highlightShape !== "text") {
    drawShapePreview(shapeStart, shapeCurrent);
  }
}

function drawHighlightEntry(h) {
  drawHighlightEntryOn(highlightCtx, h, 0, 0);
}

// Compute the bounding box of all annotations in natural-resolution coords.
// Returns { minX, minY, maxX, maxY, hasContent } or null if no annotations.
function computeAnnotationBounds() {
  let minX = 0, minY = 0, maxX = 0, maxY = 0;
  let hasContent = false;

  const measureText = (text, fontSize) => {
    if (!highlightCtx) return fontSize * 0.6 * text.length;
    highlightCtx.save();
    highlightCtx.font = `${fontSize}px ${ANNOTATION_FONT}`;
    const w = highlightCtx.measureText(text).width;
    highlightCtx.restore();
    return w;
  };

  for (const h of highlights) {
    let entries = [];
    if (h.type === "pen") {
      entries = h.points.map((p) => ({ x: p.x, y: p.y }));
    } else if (h.type === "text") {
      const lines = h.text.split("\n");
      const lineHeight = h.fontSize * 1.25;
      let tw = 0;
      for (const line of lines) {
        tw = Math.max(tw, measureText(line, h.fontSize));
      }
      entries = [
        { x: h.x, y: h.y },
        { x: h.x + tw, y: h.y + lines.length * lineHeight },
      ];
    } else {
      entries = [
        { x: Math.min(h.x1, h.x2), y: Math.min(h.y1, h.y2) },
        { x: Math.max(h.x1, h.x2), y: Math.max(h.y1, h.y2) },
      ];
    }
    for (const p of entries) {
      if (!hasContent) {
        minX = maxX = p.x;
        minY = maxY = p.y;
        hasContent = true;
      }
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  return { minX, minY, maxX, maxY, hasContent };
}

// Draw a single highlight entry onto a given 2D context, shifted by offset.
function drawHighlightEntryOn(ctx, h, offsetX, offsetY) {
  if (!ctx) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Text annotations always render at full opacity; only drawn highlights respect
  // the configured opacity slider.
  ctx.globalAlpha = h.type === "text" ? 1 : h.opacity / 100;

  const ox = offsetX || 0;
  const oy = offsetY || 0;

  if (h.type === "pen") {
    ctx.lineWidth = h.size;
    ctx.strokeStyle = h.color;
    ctx.beginPath();
    ctx.moveTo(h.points[0].x + ox, h.points[0].y + oy);
    for (let i = 1; i < h.points.length; i++) {
      ctx.lineTo(h.points[i].x + ox, h.points[i].y + oy);
    }
    ctx.stroke();
  } else if (h.type === "text") {
    const ctxLocal = ctx || highlightCtx;
    const font = `${h.fontSize}px ${ANNOTATION_FONT}`;
    const lines = h.text.split("\n");
    ctxLocal.save();
    ctxLocal.font = font;
    const padX = 8;
    const padY = 6;
    // Round coordinates to whole pixels so text and background stay sharp
    // (subpixel positions cause blurry antialiasing).
    const x = Math.round(h.x + ox);
    const y = Math.round(h.y + oy);
    const bgX = x - padX;
    const bgY = y - padY;
    const tw = Math.max(...lines.map(line => Math.round(ctxLocal.measureText(line).width)));
    const bgW = tw + padX * 2;
    const fs = Math.round(h.fontSize);
    const lineHeight = fs * 1.25;
    const bgH = lines.length * lineHeight + padY * 2;

    // Post-it note background (configurable via config.highlight.textBgColor)
    ctxLocal.save();
    ctxLocal.fillStyle = TEXT_BG_COLOR;
    ctxLocal.globalAlpha = (h.opacity / 100) * 0.95;
    ctxLocal.fillRect(bgX, bgY, bgW, bgH);
    ctxLocal.restore();

    // Small black triangle in the top-left corner — the "click here to edit" handle.
    ctxLocal.save();
    ctxLocal.fillStyle = TEXT_TEXT_COLOR;
    const mk = 7; // marker size in px
    ctxLocal.beginPath();
    ctxLocal.moveTo(bgX + mk, bgY);
    ctxLocal.lineTo(bgX, bgY + mk);
    ctxLocal.lineTo(bgX + mk, bgY + mk);
    ctxLocal.fill();
    ctxLocal.restore();

    // Text on top — sharp contrast for readability (configurable via config.highlight.textTextColor)
    ctxLocal.fillStyle = TEXT_TEXT_COLOR;
    ctxLocal.font = `${fs}px ${ANNOTATION_FONT}`;
    ctxLocal.textBaseline = "top";
    for (let li = 0; li < lines.length; li++) {
      ctxLocal.fillText(lines[li], x, y + li * lineHeight);
    }
  } else {
    ctx.lineWidth = h.size;
    ctx.strokeStyle = h.color;
    const x = Math.min(h.x1, h.x2);
    const y = Math.min(h.y1, h.y2);
    const w = Math.abs(h.x2 - h.x1);
    const hgt = Math.abs(h.y2 - h.y1);
    const cx = x + w / 2;
    const cy = y + hgt / 2;
    if (h.type === "rect") {
      ctx.strokeRect(x + ox, y + oy, w, hgt);
    } else if (h.type === "circle") {
      const r = Math.max(w, hgt) / 2;
      ctx.beginPath();
      ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (h.type === "oval") {
      ctx.beginPath();
      ctx.ellipse(cx + ox, cy + oy, w / 2, hgt / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawShapePreview(p1, p2) {
  const entry = {
    type: highlightShape,
    color: highlightColor,
    size: highlightBrushSize,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
  };
  drawHighlightEntry(entry);
}

// --- Hit testing for erase mode ---
function pointInRect(px, py, x1, y1, x2, y2) {
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);
  return px >= left && px <= right && py >= top && py <= bottom;
}

function pointInCircle(px, py, cx, cy, r) {
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function pointInEntry(h, px, py) {
  if (!h) return false;

  if (h.type === "pen") {
    const radius = Math.max(h.size, 8); // generous hit area
    for (const p of h.points) {
      const dx = px - p.x;
      const dy = py - p.y;
      if (dx * dx + dy * dy <= radius * radius) return true;
    }
    return false;
  }

  if (h.type === "text") {
    const ctx = highlightCtx;
    if (!ctx) return false;
    ctx.save();
    ctx.font = `${h.fontSize}px ${ANNOTATION_FONT}`;
    const lineHeight = h.fontSize * 1.25;
    const lines = h.text.split("\n");
    let textWidth = 0;
    for (const line of lines) {
      textWidth = Math.max(textWidth, ctx.measureText(line).width);
    }
    const textHeight = lines.length * lineHeight;
    ctx.restore();
    const padX = 8;
    const padY = 6;
    return pointInRect(px, py, h.x - padX, h.y - padY, h.x + textWidth + padX, h.y + textHeight + padY);
  }

  // rect, circle, oval — use bounding box for hit testing
  return pointInRect(px, py, h.x1, h.y1, h.x2, h.y2);
}

function removeHighlightAt(px, py) {
  for (let i = highlights.length - 1; i >= 0; i--) {
    if (pointInEntry(highlights[i], px, py)) {
      highlights.splice(i, 1);
      redrawAllHighlights();
      return true; // removed one entry
    }
  }
  return false;
}

// Find the topmost annotation index whose bounds contain (px, py). Returns null
// if nothing is hit.
function findHighlightIndexAt(px, py) {
  for (let i = highlights.length - 1; i >= 0; i--) {
    if (pointInEntry(highlights[i], px, py)) return i;
  }
  return null;
}

// True if (px, py) is in the top-left corner edit marker of a text note.
function pointInTextMarker(h, px, py) {
  if (!h || h.type !== "text") return false;
  const padX = 8;
  const padY = 6;
  const mk = 7; // matches the marker drawn in drawHighlightEntryOn
  return px >= h.x - padX && px <= h.x - padX + mk && py >= h.y - padY && py <= h.y - padY + mk;
}

function startHighlight(e) {
  if (!latestDataUrl) {
    console.warn("[vNote] No capture yet, cannot annotate");
    statusEl.textContent = "Make a capture first before annotating.";
    return;
  }
  isHighlighting = true;
  const pt = getPointerPos(e);
  shapeStart = pt;
  shapeCurrent = pt;

  if (highlightShape === "erase") {
    removeHighlightAt(pt.x, pt.y);
    isHighlighting = false;
    shapeStart = null;
    shapeCurrent = null;
    return;
  }

  if (highlightShape === "text") {
    // Click on an existing text note to edit it; otherwise place a new one.
    const hitIndex = findHighlightIndexAt(pt.x, pt.y);
    const hitIsText = hitIndex !== null && highlights[hitIndex].type === "text";
    // The edit marker is the top-left corner of the note; require clicking there
    // to open the editor (clicking elsewhere with the text tool places a new note).
    const hitMarker = hitIsText && pointInTextMarker(highlights[hitIndex], pt.x, pt.y);
    if (hitMarker) {
      editingTextIndex = hitIndex;
      const h = highlights[hitIndex];
      const input = document.getElementById("text-annotation-input");
      input.value = h.text;
      const fsInput = document.getElementById("annotation-font-size");
      const fsValue = document.getElementById("annotation-font-size-value");
      if (fsInput) { fsInput.value = h.fontSize || annotationFontSize; fsInput.dispatchEvent(new Event("input")); }
      if (fsValue) fsValue.textContent = fsInput ? fsInput.value : annotationFontSize;
    } else {
      editingTextIndex = null;
      textPosition = pt;
      const input = document.getElementById("text-annotation-input");
      input.value = "";
      const fsInput = document.getElementById("annotation-font-size");
      if (fsInput) { fsInput.value = annotationFontSize; fsInput.dispatchEvent(new Event("input")); }
    }
    const modal = document.getElementById("text-annotation-modal");
    modal.style.display = "flex";
    document.getElementById("text-annotation-input").focus();
    // Do not commit here — the OK/Cancel buttons handle it.
    return;
  }

  if (highlightShape === "pen") {
    currentPenPoints = [pt];
    redrawAllHighlights();
  }
}

function drawHighlight(e) {
  if (!isHighlighting) return;
  const pt = getPointerPos(e);
  shapeCurrent = pt;

  if (highlightShape === "pen") {
    currentPenPoints.push(pt);
    redrawAllHighlights();
  } else {
    redrawAllHighlights();
  }
}

function endHighlight() {
  if (!isHighlighting) return;
  isHighlighting = false;

  if (highlightShape === "pen") {
    if (currentPenPoints.length > 0) {
      highlights.push({
        type: "pen",
        color: highlightColor,
        size: highlightBrushSize,
        opacity: highlightOpacity,
        points: [...currentPenPoints],
      });
      currentPenPoints = [];
    }
  } else if (highlightShape !== "text" && shapeStart && shapeCurrent) {
    if (Math.abs(shapeCurrent.x - shapeStart.x) > 1 || Math.abs(shapeCurrent.y - shapeStart.y) > 1) {
      highlights.push({
        type: highlightShape,
        color: highlightColor,
        size: highlightBrushSize,
        opacity: highlightOpacity,
        x1: shapeStart.x,
        y1: shapeStart.y,
        x2: shapeCurrent.x,
        y2: shapeCurrent.y,
      });
    }
    shapeStart = null;
    shapeCurrent = null;
  }
  redrawAllHighlights();
}

// --- Settings UI wiring ---
function applySettingsFromConfig() {
  HIGHLIGHT_COLORS = { ...config.highlight.colors };
  highlightColor = HIGHLIGHT_COLORS.yellow;
  textColor = HIGHLIGHT_COLORS.black;
  highlightBrushSize = config.highlight.brushSize;
  highlightOpacity = config.highlight.defaultOpacity;
  currentZoom = config.viewer.defaultZoom;
  annotationFontSize = config.highlight.annotationFontSize;
  ANNOTATION_FONT = config.highlight.annotationFont;
  TEXT_BG_COLOR = config.highlight.textBgColor || "#ffd700";
  TEXT_TEXT_COLOR = config.highlight.textTextColor || "#000000";
  CANVAS_PAD = config.highlight.canvasPad || 40;

  if (brushSizeInput) brushSizeInput.min = config.highlight.brushSizeMin;
  if (brushSizeInput) brushSizeInput.max = config.highlight.brushSizeMax;
  if (brushSizeInput) brushSizeInput.value = highlightBrushSize;
  if (zoomSlider) {
    zoomSlider.min = config.viewer.zoomMin;
    zoomSlider.max = config.viewer.zoomMax;
    zoomSlider.value = currentZoom;
  }
  if (zoomValue) zoomValue.textContent = `${currentZoom}%`;
  const opacityInput = document.getElementById("highlight-opacity");
  const opacityValue = document.getElementById("opacity-value");
  if (opacityInput) opacityInput.value = highlightOpacity;
  if (opacityValue) opacityValue.textContent = `${highlightOpacity}%`;

  const fontSizeInput = document.getElementById("annotation-font-size");
  const fontSizeValue = document.getElementById("annotation-font-size-value");
  if (fontSizeInput) {
    fontSizeInput.min = config.highlight.annotationFontSizeMin;
    fontSizeInput.max = config.highlight.annotationFontSizeMax;
    fontSizeInput.value = annotationFontSize;
  }
  if (fontSizeValue) fontSizeValue.textContent = `${annotationFontSize}`;

  syncColorChips();
  applyZoom();
  redrawAllHighlights();
}

function applySettingsToUI() {
  applySettingsFromConfig();
}

function syncColorChips() {
  document.querySelectorAll(".color-chip").forEach((c) => c.classList.remove("active"));
  const chip = document.getElementById(`color-${Object.keys(HIGHLIGHT_COLORS)[0]}`);
  if (chip) chip.classList.add("active");
}

// --- Text annotation dialog ---
function commitTextAnnotation() {
  const input = document.getElementById("text-annotation-input");
  // Normalize pasted line endings (CRLF / CR) so each new line is a single break.
  const text = input.value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const fsInput = document.getElementById("annotation-font-size");
  const fontSize = Math.max(
    config.highlight.annotationFontSizeMin || 8,
    Math.min(config.highlight.annotationFontSizeMax || 72, parseInt(fsInput ? fsInput.value : annotationFontSize, 10) || annotationFontSize)
  );
  if (textPosition && text.trim() !== "" && editingTextIndex === null) {
    highlights.push({
      type: "text",
      color: textColor,
      size: highlightBrushSize,
      opacity: highlightOpacity,
      fontSize: fontSize,
      x: textPosition.x,
      y: textPosition.y,
      text: text.trim(),
    });
    redrawAllHighlights();
  } else if (editingTextIndex !== null && text.trim() !== "") {
    const h = highlights[editingTextIndex];
    h.text = text.trim();
    h.fontSize = fontSize;
    h.color = textColor;
    h.opacity = highlightOpacity;
    redrawAllHighlights();
  }
  closeTextModal();
}

function closeTextModal() {
  const modal = document.getElementById("text-annotation-modal");
  if (modal) modal.style.display = "none";
  textPosition = null;
  editingTextIndex = null;
}

document.getElementById("text-modal-ok")?.addEventListener("click", commitTextAnnotation);
document.getElementById("text-modal-cancel")?.addEventListener("click", closeTextModal);
document.getElementById("text-modal-close")?.addEventListener("click", closeTextModal);

// --- Shape / color / size selection ---
for (const shapeId of HIGHLIGHT_SHAPES) {
  const btn = document.getElementById(`shape-${shapeId}`);
  if (!btn) continue;
  btn.addEventListener("click", () => {
    highlightShape = shapeId;
    document.querySelectorAll(".shape-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    btn.setAttribute("aria-pressed", "true");
    endHighlight();
    redrawAllHighlights();
  });
}

// Apply markup icon visibility from config (config.highlight.markupIcons / features / sliders).
function applyMarkupIconVisibility() {
  const icons = config.highlight.markupIcons || {};
  const features = config.highlight.features || {};
  const sliders = config.highlight.sliders || {};
  const toggle = (id, visible) => {
    const el = document.getElementById(id);
    if (el) el.style.display = visible !== false ? "" : "none";
  };

  // Markup toolbar icons
  toggle("start-capture", icons.capture !== false && features.showMarkupOptions !== false);
  toggle("shape-pen", icons.pen !== false && features.showMarkupOptions !== false);
  toggle("shape-rect", icons.rect !== false && features.showMarkupOptions !== false);
  toggle("shape-circle", icons.circle !== false && features.showMarkupOptions !== false);
  toggle("shape-oval", icons.oval !== false && features.showMarkupOptions !== false);
  toggle("shape-text", icons.text !== false && features.showMarkupOptions !== false);
  toggle("shape-erase", icons.erase !== false && features.showMarkupOptions !== false);
  toggle("clear-highlights", icons.clear !== false && features.showMarkupOptions !== false);
  toggle("reset-capture", icons.reset !== false && features.showMarkupOptions !== false);

  // Header controls — only actions-toggle remains in the toolbar; info moved into the 3-dots menu.
  toggle("actions-toggle", features.showActionsButton !== false);
  toggle("info-btn", features.showInfoButton !== false);

  // Actions pane buttons
  toggle("copy-btn", features.showCopyButton !== false);
  toggle("download-btn", features.showDownloadButton !== false);
  toggle("email-btn", features.showEmailButton !== false);
  toggle("share-btn", features.showShareButton !== false);
  toggle("more-features-btn", features.showMoreFeaturesButton !== false);

  // Zoom bar
  const zoomBar = document.querySelector(".viewer-controls");
  if (zoomBar) zoomBar.style.display = features.showZoomBar !== false ? "" : "none";

  // Sliders inside options pane
  const noteSizeRow = document.getElementById("slider-note-size");
  const brushSizeRow = document.getElementById("slider-brush-size");
  const opacityRow = document.getElementById("slider-opacity");
  if (noteSizeRow) noteSizeRow.style.display = sliders.showNoteSize !== false ? "" : "none";
  if (brushSizeRow) brushSizeRow.style.display = sliders.showBrushSize !== false ? "" : "none";
  if (opacityRow) opacityRow.style.display = sliders.showOpacity !== false ? "" : "none";

  // Whole panes
  const optionsPane = document.getElementById("accordion-options");
  const actionsPane = document.getElementById("accordion-actions");
  const highlightPane = document.getElementById("accordion-highlight");
  if (optionsPane) optionsPane.style.display = features.showOptionsPane !== false ? "" : "none";
  if (actionsPane) actionsPane.style.display = features.showActionsPane !== false ? "" : "none";
  if (highlightPane) highlightPane.style.display = features.showMarkupOptions !== false ? "" : "none";
}

for (const [colorId, colorValue] of Object.entries(HIGHLIGHT_COLORS)) {
  const chip = document.getElementById(`color-${colorId}`);
  if (!chip) continue;
  chip.addEventListener("click", () => {
    highlightColor = colorValue;
    textColor = colorValue;
    document.querySelectorAll(".color-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
  });
}

brushSizeInput.addEventListener("input", () => {
  highlightBrushSize = parseInt(brushSizeInput.value, 10) || config.highlight.brushSize;
});

const opacityInput = document.getElementById("highlight-opacity");
const opacityValue = document.getElementById("opacity-value");
opacityInput.addEventListener("input", () => {
  highlightOpacity = parseInt(opacityInput.value, 10) || config.highlight.defaultOpacity;
  opacityValue.textContent = `${highlightOpacity}%`;
  redrawAllHighlights();
});

const fontSizeInput = document.getElementById("annotation-font-size");
const fontSizeValue = document.getElementById("annotation-font-size-value");
if (fontSizeInput && fontSizeValue) {
  fontSizeInput.addEventListener("input", () => {
    annotationFontSize = parseInt(fontSizeInput.value, 10) || config.highlight.annotationFontSize;
    fontSizeValue.textContent = `${annotationFontSize}`;
  });
}

clearHighlightsBtn.addEventListener("click", () => {
  highlights = [];
  currentPenPoints = [];
  shapeStart = null;
  shapeCurrent = null;
  clearHighlightCanvas();
});

resetCaptureBtn?.addEventListener("click", () => {
  latestDataUrl = null;
  latestBlob = null;
  previewImg.src = "";
  previewImg.style.display = "none";
  placeholder.style.display = "block";
  highlightCanvas.style.display = "none";
  highlights = [];
  currentPenPoints = [];
  shapeStart = null;
  shapeCurrent = null;
  clearHighlightCanvas();
  copyBtn.disabled = true;
  downloadBtn.disabled = true;
  emailBtn.disabled = true;
  shareBtn.disabled = true;
  clearHighlightsBtn.disabled = true;
  resetCaptureBtn.disabled = true;
  statusEl.textContent = "Capture cleared.";
});

// --- Start Capture button ---
startCaptureBtn?.addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      statusEl.textContent = "No active tab to capture";
      return;
    }

    await chrome.sidePanel.open({ windowId: tab.windowId });

    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
    if (!dataUrl) {
      statusEl.textContent = "Capture failed";
      return;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    // Give the injected content script a moment to register its message
    // listener before we try to send START_LASSO. Without this, the first
    // message can race the listener registration and fail with
    // "Receiving end does not exist."
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Notify the content script to start the lasso UI. No response is needed;
    // if injection or delivery failed, an exception is thrown instead.
    chrome.tabs.sendMessage(tab.id, {
      action: "START_LASSO",
      screenshotUrl: dataUrl,
    }).catch((err) => {
      console.error("[vNote] Failed to send START_LASSO to tab", tab.id, ":", err);
      statusEl.textContent = "Capture failed";
    });
  } catch (err) {
    console.error("[vNote] Start capture failed:", err);
    statusEl.textContent = "Capture failed";
  }
});

const shortcutModal = document.getElementById("shortcut-modal");
const modalClose = document.getElementById("modal-close");
const infoBtn = document.getElementById("info-btn");

infoBtn.addEventListener("click", () => {
  shortcutModal.style.display = "flex";
});

modalClose.addEventListener("click", () => {
  shortcutModal.style.display = "none";
});

shortcutModal.addEventListener("click", (e) => {
  if (e.target === shortcutModal) {
    shortcutModal.style.display = "none";
  }
});

// --- Copy / Download ---
async function getHighlightedBlob() {
  if (!latestDataUrl) return null;

  const img = previewImg;
  if (!img.complete || !img.naturalWidth) return null;

  const bounds = computeAnnotationBounds();

  // The highlight canvas pads the image by CANVAS_PAD natural pixels on all
  // sides, so highlight coords live in highlight-canvas space where the image
  // origin sits at (CANVAS_PAD, CANVAS_PAD). Convert to image natural coords
  // so markups line up with the saved/copied image.
  const PAD = CANVAS_PAD;

  let offsetX = 0;
  let offsetY = 0;
  let outWidth = img.naturalWidth;
  let outHeight = img.naturalHeight;

  if (bounds.hasContent) {
    const pad = 10;
    const left = Math.min(0, bounds.minX - PAD - pad);
    const top = Math.min(0, bounds.minY - PAD - pad);
    const right = Math.max(img.naturalWidth, bounds.maxX - PAD + pad);
    const bottom = Math.max(img.naturalHeight, bounds.maxY - PAD + pad);

    outWidth = right - left;
    outHeight = bottom - top;
    offsetX = -left;
    offsetY = -top;
  }

  const out = document.createElement("canvas");
  out.width = outWidth;
  out.height = outHeight;
  const ctx = out.getContext("2d");

  ctx.drawImage(img, offsetX, offsetY);

  if (bounds.hasContent) {
    // Shift highlight-canvas coords into output space: image natural coord
    // (cx - PAD) is drawn at (offsetX + cx - PAD).
    const shiftX = offsetX - PAD;
    const shiftY = offsetY - PAD;
    for (const h of highlights) {
      drawHighlightEntryOn(ctx, h, shiftX, shiftY);
    }
  }

  return await new Promise((resolve) => out.toBlob(resolve, "image/png"));
}

copyBtn.addEventListener("click", async () => {
  if (!latestDataUrl) return;
  try {
    const blob = await getHighlightedBlob();
    if (!blob) throw new Error("No image data available");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    statusEl.textContent = "Highlighted image copied!";
  } catch (err) {
    console.error("Failed to copy from side panel:", err);
    statusEl.textContent = "Copy failed";
  }
});

downloadBtn.addEventListener("click", async () => {
  if (!latestDataUrl) return;
  try {
    const blob = await getHighlightedBlob();
    if (!blob) throw new Error("No image data available");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vnote-capture-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    statusEl.textContent = "Highlighted image downloaded!";
  } catch (err) {
    console.error("Failed to download:", err);
    statusEl.textContent = "Download failed";
  }
});

emailBtn.addEventListener("click", async () => {
  if (!latestDataUrl) return;
  try {
    const blob = await getHighlightedBlob();
    if (!blob) throw new Error("No image data available");

    // Copy the image to the clipboard so it can be pasted into Gmail/Outlook webmail compose windows.
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    } catch (err) {
      console.warn("[vNote] Could not copy image to clipboard:", err);
    }

    // Download the image as a fallback attachment.
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vnote-capture-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    try {
      await chrome.downloads.showDefaultFolder();
    } catch (err) {
      console.error("Failed to open Downloads folder:", err);
    }

    const subject = encodeURIComponent("vNote Capture");
    const body = encodeURIComponent(
      "Hi,\n\nI've captured a screenshot using vNote. The image has been copied to your clipboard — paste it into this email, or attach the downloaded file from your Downloads folder.\n\nBest regards"
    );
    window.location.href = `mailto:?subject=${subject}&body=${body}`;

    statusEl.textContent = "Image copied to clipboard — paste it into your email";
  } catch (err) {
    console.error("Failed to email capture:", err);
    statusEl.textContent = "Email failed";
  }
});

// --- Share Capture ---
shareBtn.addEventListener("click", async () => {
  if (!latestDataUrl) return;
  try {
    const blob = await getHighlightedBlob();
    if (!blob) throw new Error("No image data available");

    // Prefer the Web Share API so the user can share to any app on their device.
    if (navigator.share) {
      const file = new File([blob], `vnote-capture-${Date.now()}.png`, { type: "image/png" });
      try {
        await navigator.share({
          files: [file],
          title: "vNote Capture",
          text: "Check out this capture from vNote.",
        });
        statusEl.textContent = "Shared!";
        return;
      } catch (err) {
        // User cancelled or Web Share doesn't support files — fall through to options.
        console.warn("[vNote] Web Share fallback:", err);
      }
    }

    // Fallback: copy to clipboard and show simple share options.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    statusEl.textContent = "Image copied — choose a share option below.";

    const text = encodeURIComponent("Check out this capture from vNote.");
    const url = encodeURIComponent(window.location.href);

    // Build a tiny inline share menu.
    const existing = document.getElementById("share-menu");
    if (existing) existing.remove();

    const menu = document.createElement("div");
    menu.id = "share-menu";
    menu.style.cssText = "position:fixed;top:45px;right:16px;z-index:1001;background:#1c1c20;border:1px solid #2c2c32;border-radius:8px;padding:8px;box-shadow:0 8px 24px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:6px;min-width:160px;";
    menu.innerHTML = `
      <div style="font-size:11px;color:#a1a1aa;padding-bottom:6px;border-bottom:1px solid #2c2c32;margin-bottom:6px;">Share via</div>
      <a href="mailto:?subject=${encodeURIComponent("vNote Capture")}&body=${encodeURIComponent("Hi, check out this capture from vNote.\n\nThe image has been copied to your clipboard — paste it into this email.")}" target="_blank" style="display:block;padding:8px 12px;font-size:12px;color:#f4f4f5;text-decoration:none;border-radius:4px;">Email</a>
      <a href="https://wa.me/?text=${text}" target="_blank" style="display:block;padding:8px 12px;font-size:12px;color:#f4f4f5;text-decoration:none;border-radius:4px;">WhatsApp</a>
    `;
    menu.style.position = "fixed";
    menu.style.top = "45px";
    menu.style.right = "16px";
    document.body.appendChild(menu);

    // Auto-remove menu when clicking outside.
    const dismiss = (e) => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener("click", dismiss);
      }
    };
    setTimeout(() => document.addEventListener("click", dismiss), 50);

  } catch (err) {
    console.error("Failed to share capture:", err);
    statusEl.textContent = "Share failed";
  }
});

// --- Initialize highlight canvas ---
function initHighlightCanvas() {
  const ctx = highlightCanvas.getContext("2d", { willReadFrequently: true });
  highlightCtx = ctx;
  highlightCtx.lineCap = "round";
  highlightCtx.lineJoin = "round";

  highlightCanvas.addEventListener("mousedown", startHighlight);
  highlightCanvas.addEventListener("mousemove", drawHighlight);
  highlightCanvas.addEventListener("mouseup", endHighlight);
  highlightCanvas.addEventListener("mouseleave", endHighlight);

  // Show a hand pointer when hovering over a text note's edit marker so the
  // user knows they can click to edit that annotation.
  highlightCanvas.addEventListener("mousemove", (e) => {
    const pt = getPointerPos(e);
    const overMarker = highlights.some(h => h.type === "text" && pointInTextMarker(h, pt.x, pt.y));
    highlightCanvas.style.cursor = overMarker ? "pointer" : "";
  });

  const resizeObserver = new ResizeObserver(() => {
    if (previewImg.complete && previewImg.naturalWidth > 0) {
      resizeHighlightCanvas();
    }
  });
  resizeObserver.observe(previewWrapper);
}

// --- Drag-to-pan / scroll-to-pan on the preview wrapper ---
function initPan() {
  if (!previewWrapper || !previewStage) return;

  previewWrapper.addEventListener("mousedown", (e) => {
    // Pan when dragging on empty wrapper area (around the image) or the frame.
    // The highlight canvas owns mousedown over the image itself for drawing.
    if (e.target !== previewWrapper && e.target !== previewStage) return;
    if (e.button !== 0) return;
    e.preventDefault();
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY };
    panScrollStart = { left: previewWrapper.scrollLeft, top: previewWrapper.scrollTop };
    previewWrapper.classList.add("is-panning");
  });

  previewWrapper.addEventListener("mousemove", (e) => {
    if (!isPanning) return;
    const dx = e.clientX - panStart.x;
    const dy = e.clientY - panStart.y;
    previewWrapper.scrollLeft = panScrollStart.left - dx;
    previewWrapper.scrollTop = panScrollStart.top - dy;
  });

  const endPan = () => {
    if (!isPanning) return;
    isPanning = false;
    previewWrapper.classList.remove("is-panning");
  };
  previewWrapper.addEventListener("mouseup", endPan);
  previewWrapper.addEventListener("mouseleave", endPan);
  previewWrapper.addEventListener("mouseup", endPan);

  // --- Wheel scroll zooms toward the cursor position ---
  previewWrapper.addEventListener(
    "wheel",
    (e) => {
      if (!previewImg.complete || !previewImg.naturalWidth) return;
      e.preventDefault();

      const step = config.viewer.zoomStep || 25;
      const delta = -e.deltaY; // wheel up = positive = zoom in
      const targetZoom = Math.min(
        config.viewer.zoomMax || 500,
        Math.max(config.viewer.zoomMin || 25, Math.round(currentZoom + (delta > 0 ? step : -step)))
      );
      if (targetZoom === currentZoom) return;

      // Cursor position relative to the wrapper (screen space).
      const rect = previewWrapper.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cursorImageX = previewWrapper.scrollLeft + sx;
      const cursorImageY = previewWrapper.scrollTop + sy;

      currentZoom = targetZoom;
      zoomSlider.value = currentZoom;
      zoomValue.textContent = `${currentZoom}%`;
      applyZoom();

      // Re-scroll so the image point under the cursor stays under the cursor.
      const newScale = currentZoom / 100;
      previewWrapper.scrollLeft = cursorImageX * newScale - sx;
      previewWrapper.scrollTop = cursorImageY * newScale - sy;
    },
    { passive: false }
  );
}

// --- Bootstrap ---
function initAccordions() {
  // Markup options starts open (no header to toggle).
  const highlightContent = document.getElementById("accordion-highlight-content");
  if (highlightContent) {
    highlightContent.style.maxHeight = "none";
    highlightContent.style.padding = "10px 12px";
  }

  // Options pane (sliders) starts closed; toggled by the 3-dots button top right.
  const optionsPane = document.getElementById("accordion-options");
  const optionsContent = document.getElementById("accordion-options-content");
  if (optionsPane) optionsPane.classList.remove("open");
  if (optionsContent) {
    optionsContent.style.maxHeight = "none";
    optionsContent.style.padding = "10px 12px";
  }

  // Actions pane starts closed; toggled by the same 3-dots button.
  const actionsPane = document.getElementById("accordion-actions");
  if (actionsPane) actionsPane.classList.remove("open");

  const actionsToggle = document.getElementById("actions-toggle");
  const actionsContent = document.getElementById("accordion-actions-content");
  if (actionsToggle && optionsPane && actionsPane && actionsContent && optionsContent) {
    actionsToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = !optionsPane.classList.contains("open");
      optionsPane.classList.toggle("open", open);
      actionsPane.classList.toggle("open", open);
      actionsToggle.setAttribute("aria-expanded", open);
      if (open) {
        optionsContent.style.maxHeight = "none";
        actionsContent.style.maxHeight = "none";
        optionsContent.style.padding = "10px 12px";
        actionsContent.style.padding = "10px 12px";
      }
    });
  }

  // Clicking outside closes both panes.
  document.addEventListener("click", (e) => {
    if (!actionsToggle || !optionsPane || !actionsPane) return;
    if ((optionsPane.classList.contains("open") || actionsPane.classList.contains("open")) &&
        !optionsPane.contains(e.target) && !actionsPane.contains(e.target) && e.target !== actionsToggle) {
      optionsPane.classList.remove("open");
      actionsPane.classList.remove("open");
      actionsToggle.setAttribute("aria-expanded", "false");
    }
  });
}

// Bootstrap: load config (with defaults + user overrides), then init UI.
loadConfig().then(() => {
  applySettingsFromConfig();
  applyMarkupIconVisibility();
  initHighlightCanvas();
  initPan();
  initAccordions();
  chrome.runtime.getManifest().then((m) => {
    const el = document.getElementById("app-version");
    if (el && m.version) el.textContent = `v${m.version}`;
  });
});
