/**
 * sidepanel.js — Side panel logic for vNote Screen Capture.
 *
 * Responsibilities:
 *  - Loads / persists the default capture mode in chrome.storage.local.
 *  - Receives LASSO_MODE_CHANGED and LASSO_PREVIEW messages from content.js.
 *  - Displays the live preview and final captured image.
 *  - Provides an always-on highlight canvas drawn at the image's natural
 *    resolution so highlights align exactly on copy/download.
 *  - Supports pen, rectangle, circle, and oval highlight shapes.
 */

const previewImg = document.getElementById("preview-img");
const highlightCanvas = document.getElementById("highlight-canvas");
const placeholder = document.getElementById("placeholder");
const statusEl = document.getElementById("status");
const modeBadge = document.getElementById("mode-badge");
const copyBtn = document.getElementById("copy-btn");
const downloadBtn = document.getElementById("download-btn");
const defaultModeSelect = document.getElementById("default-mode-select");
const clearHighlightsBtn = document.getElementById("clear-highlights");
const brushSizeInput = document.getElementById("brush-size");

const MODE_LABELS = {
  freeform: "Freeform",
  rectangle: "Rectangle",
  window: "Window",
};

const HIGHLIGHT_COLORS = {
  yellow: "#fde047",
  red: "#f87171",
  green: "#4ade80",
  blue: "#60a5fa",
  black: "#000000",
};

const HIGHLIGHT_SHAPES = ["pen", "rect", "circle", "oval", "text", "erase"];

let latestDataUrl = null;
let latestBlob = null;
let highlightCtx = null;
let highlightColor = HIGHLIGHT_COLORS.yellow;
let textColor = HIGHLIGHT_COLORS.black; // text annotations default to black
let highlightBrushSize = 6;
let highlightShape = "pen"; // pen | rect | circle | oval | text
let highlightOpacity = 60; // percent (0-100)

// The highlight layer lives at the image's natural resolution so copy/download
// composite 1:1 with no rescaling drift.
let imageNaturalWidth = 0;
let imageNaturalHeight = 0;
let renderScaleX = 1; // natural px per rendered CSS px (X)
let renderScaleY = 1; // natural px per rendered CSS px (Y)

let isHighlighting = false;
let shapeStart = null; // natural coords where the current shape began
let shapeCurrent = null; // natural coords of current drag position
let highlights = []; // committed highlight entries
let currentPenPoints = []; // natural coords for in-progress pen stroke

// --- Text annotation ---
let textActive = false; // whether the text overlay is currently open
let textPosition = null; // natural coords where text will be placed

// --- Default capture mode (persisted) ---
chrome.storage.local.get({ defaultCaptureMode: "rectangle" }, (res) => {
  const savedMode = MODE_LABELS[res.defaultCaptureMode] ? res.defaultCaptureMode : "rectangle";
  defaultModeSelect.value = savedMode;
  modeBadge.textContent = MODE_LABELS[savedMode];
});

defaultModeSelect.addEventListener("change", () => {
  const chosen = defaultModeSelect.value;
  chrome.storage.local.set({ defaultCaptureMode: chosen }, () => {
    statusEl.textContent = `Default set to ${MODE_LABELS[chosen]}`;
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.defaultCaptureMode?.newValue) {
    const updated = changes.defaultCaptureMode.newValue;
    if (MODE_LABELS[updated]) {
      defaultModeSelect.value = updated;
      modeBadge.textContent = MODE_LABELS[updated];
    }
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
    previewImg.src = msg.dataUrl;
    previewImg.style.display = "block";
    placeholder.style.display = "none";
    highlightCanvas.style.display = "block"; // highlight is always on

    copyBtn.disabled = false;
    downloadBtn.disabled = false;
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
      resizeHighlightCanvas();
    }
    previewImg.onload = () => {
      imageNaturalWidth = previewImg.naturalWidth;
      imageNaturalHeight = previewImg.naturalHeight;
      resizeHighlightCanvas();
    };

    previewImg.onerror = () => {
      statusEl.textContent = "Failed to load preview image.";
    };
  }
});

// --- Highlight canvas ---
function initHighlightCanvas() {
  const ctx = highlightCanvas.getContext("2d", { willReadFrequently: true });
  highlightCtx = ctx;
  highlightCtx.lineCap = "round";
  highlightCtx.lineJoin = "round";

  highlightCanvas.addEventListener("mousedown", startHighlight);
  highlightCanvas.addEventListener("mousemove", drawHighlight);
  highlightCanvas.addEventListener("mouseup", endHighlight);
  highlightCanvas.addEventListener("mouseleave", endHighlight);
}

// Convert a CSS/rendered pointer position into natural-resolution canvas coords.
function getPointerPos(e) {
  const rect = highlightCanvas.getBoundingClientRect();
  const cx = e.clientX - rect.left;
  const cy = e.clientY - rect.top;
  return {
    x: cx * renderScaleX,
    y: cy * renderScaleY,
  };
}

function resizeHighlightCanvas() {
  if (!previewImg.complete || !previewImg.naturalWidth) return;

  // Natural resolution for the highlight layer (1:1 with the image).
  highlightCanvas.width = previewImg.naturalWidth;
  highlightCanvas.height = previewImg.naturalHeight;

  // CSS size/position to sit exactly over the rendered (possibly letterboxed) image.
  const rect = previewImg.getBoundingClientRect();
  const wrapperRect = previewImg.parentElement.getBoundingClientRect();
  const renderedW = Math.max(1, rect.width);
  const renderedH = Math.max(1, rect.height);

  renderScaleX = previewImg.naturalWidth / renderedW;
  renderScaleY = previewImg.naturalHeight / renderedH;

  highlightCanvas.style.position = "absolute";
  highlightCanvas.style.left = `${rect.left - wrapperRect.left}px`;
  highlightCanvas.style.top = `${rect.top - wrapperRect.top}px`;
  highlightCanvas.style.width = `${renderedW}px`;
  highlightCanvas.style.height = `${renderedH}px`;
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
  if (!highlightCtx) return;
  highlightCtx.save();
  highlightCtx.lineCap = "round";
  highlightCtx.lineJoin = "round";
  highlightCtx.globalAlpha = h.opacity / 100;

  if (h.type === "pen") {
    highlightCtx.lineWidth = h.size;
    highlightCtx.strokeStyle = h.color;
    highlightCtx.beginPath();
    highlightCtx.moveTo(h.points[0].x, h.points[0].y);
    for (let i = 1; i < h.points.length; i++) {
      highlightCtx.lineTo(h.points[i].x, h.points[i].y);
    }
    highlightCtx.stroke();
  } else if (h.type === "text") {
    highlightCtx.fillStyle = h.color;
    highlightCtx.font = `${h.fontSize}px system-ui, -apple-system, sans-serif`;
    highlightCtx.textBaseline = "top";
    highlightCtx.fillText(h.text, h.x, h.y);
  } else {
    highlightCtx.fillStyle = h.color;
    const x = Math.min(h.x1, h.x2);
    const y = Math.min(h.y1, h.y2);
    const w = Math.abs(h.x2 - h.x1);
    const hgt = Math.abs(h.y2 - h.y1);
    const cx = x + w / 2;
    const cy = y + hgt / 2;
    if (h.type === "rect") {
      highlightCtx.fillRect(x, y, w, hgt);
    } else if (h.type === "circle") {
      const r = Math.max(w, hgt) / 2;
      highlightCtx.beginPath();
      highlightCtx.arc(cx, cy, r, 0, Math.PI * 2);
      highlightCtx.fill();
    } else if (h.type === "oval") {
      highlightCtx.beginPath();
      highlightCtx.ellipse(cx, cy, w / 2, hgt / 2, 0, 0, Math.PI * 2);
      highlightCtx.fill();
    }
  }
  highlightCtx.restore();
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
    // Check distance from any point on the stroke
    const radius = Math.max(h.size, 8); // generous hit area
    for (const p of h.points) {
      const dx = px - p.x;
      const dy = py - p.y;
      if (dx * dx + dy * dy <= radius * radius) return true;
    }
    return false;
  }

  if (h.type === "text") {
    // Approximate text bounding box using measureText
    const ctx = highlightCtx;
    if (!ctx) return false;
    ctx.save();
    ctx.font = `${h.fontSize}px system-ui, -apple-system, sans-serif`;
    const metrics = ctx.measureText(h.text);
    const textWidth = metrics.width || h.fontSize * 0.6 * h.text.length;
    const textHeight = h.fontSize;
    ctx.restore();
    return pointInRect(px, py, h.x, h.y, h.x + textWidth, h.y + textHeight);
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
    // Spot-remove: delete the topmost highlight/text entry under the cursor
    removeHighlightAt(pt.x, pt.y);
    isHighlighting = false;
    shapeStart = null;
    shapeCurrent = null;
    return;
  }

  if (highlightShape === "text") {
    // Prompt for text, then place it at the click location.
    const text = prompt("Enter your note:");
    if (text !== null && text.trim() !== "") {
      highlights.push({
        type: "text",
        color: textColor, // text annotations default to black
        size: highlightBrushSize,
        opacity: highlightOpacity,
        fontSize: Math.max(12, highlightBrushSize * 2),
        x: pt.x,
        y: pt.y,
        text: text.trim(),
      });
      redrawAllHighlights();
    }
    isHighlighting = false;
    shapeStart = null;
    shapeCurrent = null;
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
    redrawAllHighlights(); // redraw committed + preview shape at new position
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
    // Only commit if the shape has some size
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

// --- Shape / color / size selection ---
for (const shapeId of HIGHLIGHT_SHAPES) {
  const btn = document.getElementById(`shape-${shapeId}`);
  if (!btn) continue;
  btn.addEventListener("click", () => {
    highlightShape = shapeId;
    document.querySelectorAll(".shape-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    btn.setAttribute("aria-pressed", "true");
    // Commit any in-progress shape when switching
    endHighlight();
  });
}

for (const [colorId, colorValue] of Object.entries(HIGHLIGHT_COLORS)) {
  const chip = document.getElementById(`color-${colorId}`);
  chip.addEventListener("click", () => {
    highlightColor = colorValue;
    textColor = colorValue; // text annotations use the same selected color
    document.querySelectorAll(".color-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
  });
}

brushSizeInput.addEventListener("input", () => {
  highlightBrushSize = parseInt(brushSizeInput.value, 10) || 6;
});

const opacityInput = document.getElementById("highlight-opacity");
const opacityValue = document.getElementById("opacity-value");
opacityInput.addEventListener("input", () => {
  highlightOpacity = parseInt(opacityInput.value, 10) || 60;
  opacityValue.textContent = `${highlightOpacity}%`;
  redrawAllHighlights(); // redraw existing highlights at new opacity
});

clearHighlightsBtn.addEventListener("click", () => {
  highlights = [];
  currentPenPoints = [];
  shapeStart = null;
  shapeCurrent = null;
  clearHighlightCanvas();
});

// --- Copy / Download ---
async function getHighlightedBlob() {
  if (!latestDataUrl) return null;

  const img = previewImg;
  if (!img.complete || !img.naturalWidth) return null;

  // Create a canvas at the image's natural resolution.
  const out = document.createElement("canvas");
  out.width = img.naturalWidth;
  out.height = img.naturalHeight;
  const ctx = out.getContext("2d");

  // Draw the captured image.
  ctx.drawImage(img, 0, 0);

  // Composite the highlight layer. It is already at natural resolution, so this
  // is a 1:1 copy — no scaling, no drift, no missing highlight.
  if (highlightCanvas.width > 0 && highlightCanvas.height > 0) {
    ctx.drawImage(highlightCanvas, 0, 0);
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
    a.download = `lasso-capture-${Date.now()}.png`;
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

  // Keep the highlight canvas aligned to the rendered image when the panel
  // is resized (the image is object-fit: contain and letterboxes within the
  // wrapper, so its rendered rect changes on every resize).
  const resizeObserver = new ResizeObserver(() => {
    if (previewImg.complete && previewImg.naturalWidth > 0) {
      resizeHighlightCanvas();
    }
  });
  resizeObserver.observe(previewImg.parentElement);
}

initHighlightCanvas();
