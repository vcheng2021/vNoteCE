/**
 * content.js — vNote capture overlay injected into the web page.
 *
 * Creates a full-screen canvas overlay that lets the user draw a selection
 * (rectangle, freeform, or window) over the page. While the user drags, live
 * preview frames are streamed to the side panel. On release, the selection is
 * cropped from the high-resolution screenshot and copied to the clipboard.
 *
 * IIFE-protected so it can be injected multiple times safely.
 */

(() => {
  const ROOT_ID = "lasso-capture-root";
  if (document.getElementById(ROOT_ID)) return;

  // --- Config (loaded from config.json via the extension) ---
  // Captured-page overlay defaults; merged on top of the side panel config so a
  // single edit to config.json changes both the overlay and the viewer.
  let CAPTURE_CONFIG = {
    overlayDimColor: "rgba(0, 0, 0, 0.35)",
    selectionStrokeColor: "#00e5ff",
    selectionLineWidth: 2,
    selectionLineDash: [6, 4],
    previewThrottleMs: 50,
    format: "png",
  };

  async function loadCaptureConfig() {
    try {
      const res = await fetch(chrome.runtime.getURL("config.json"), { cache: "no-store" });
      if (res.ok) {
        const loaded = await res.json();
        const c = loaded && loaded.capture;
        if (c) {
          CAPTURE_CONFIG = {
            overlayDimColor: c.overlayDimColor ?? CAPTURE_CONFIG.overlayDimColor,
            selectionStrokeColor: c.selectionStrokeColor ?? CAPTURE_CONFIG.selectionStrokeColor,
            selectionLineWidth: c.selectionLineWidth ?? CAPTURE_CONFIG.selectionLineWidth,
            selectionLineDash: c.selectionLineDash ?? CAPTURE_CONFIG.selectionLineDash,
            previewThrottleMs: c.previewThrottleMs ?? CAPTURE_CONFIG.previewThrottleMs,
            format: c.format ?? CAPTURE_CONFIG.format,
          };
        }
      }
    } catch (err) {
      console.warn("[vNote] Could not load capture config, using defaults:", err);
    }
  }

  // --- State ---
  let mode = "rectangle";
  let isDrawing = false;
  let points = [];           // freeform points
  let rectStart = null;      // rectangle start
  let rectCurrent = null;    // rectangle current
  let hoveredRect = null;    // window mode target rect
  let lastPreviewTime = 0;
  let screenshotImg = null;  // loaded Image from captureVisibleTab
  let scaleX = 1;            // screenshot->screen X scale
  let scaleY = 1;            // screenshot->screen Y scale

  // --- DOM ---
  const root = document.createElement("div");
  root.id = ROOT_ID;
  Object.assign(root.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    pointerEvents: "none",
  });

  const overlay = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  overlay.width = Math.round(window.innerWidth * dpr);
  overlay.height = Math.round(window.innerHeight * dpr);
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    width: "100vw",
    height: "100vh",
    cursor: "crosshair",
    pointerEvents: "auto",
  });

  const ctx = overlay.getContext("2d");
  ctx.scale(dpr, dpr);

  const toolbar = document.createElement("div");
  Object.assign(toolbar.style, {
    position: "fixed",
    top: "16px",
    left: "50%",
    transform: "translateX(-50%)",
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "8px 12px",
    borderRadius: "10px",
    background: "rgba(20, 20, 22, 0.94)",
    border: "1px solid rgba(255, 255, 255, 0.14)",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "12px",
    color: "#f4f4f5",
    pointerEvents: "auto",
    userSelect: "none",
  });

  const MODES = [
    { id: "rectangle", label: "Rectangle (R)", title: "Drag to select a rectangular area" },
    { id: "freeform", label: "Freeform (F)", title: "Drag to draw a freeform selection" },
    { id: "window", label: "Window (W)", title: "Click to capture the element under the cursor" },
  ];

  const buttons = {};
  for (const m of MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = m.label;
    btn.title = m.title;
    btn.setAttribute("aria-pressed", "false");
    Object.assign(btn.style, {
      border: "none",
      borderRadius: "7px",
      padding: "6px 12px",
      fontSize: "12px",
      fontWeight: "600",
      cursor: "pointer",
      background: "transparent",
      color: "#d4d4d8",
      transition: "all 0.15s ease",
    });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      setMode(m.id);
    });
    toolbar.appendChild(btn);
    buttons[m.id] = btn;
  }

  const dimLabel = document.createElement("span");
  dimLabel.id = "lasso-dimensions";
  Object.assign(dimLabel.style, {
    padding: "0 10px",
    color: "#a1a1aa",
    fontSize: "11px",
    fontFamily: "monospace",
    pointerEvents: "none",
    display: "none",
  });
  toolbar.appendChild(dimLabel);

  const hint = document.createElement("span");
  hint.textContent = "Esc to cancel • Shift: constrain • Alt: center";
  Object.assign(hint.style, {
    padding: "0 8px",
    color: "#a1a1aa",
    fontSize: "11px",
  });
  toolbar.appendChild(hint);

  root.appendChild(overlay);
  root.appendChild(toolbar);

  // --- Mode switching ---
  function setMode(newMode) {
    if (mode === newMode) return;
    mode = newMode;
    isDrawing = false;
    points = [];
    rectStart = null;
    rectCurrent = null;
    hoveredRect = null;
    overlay.style.cursor = mode === "window" ? "pointer" : "crosshair";
    syncToolbarStyles();
    renderOverlay();
    showDimensions(null);
    chrome.runtime.sendMessage({ action: "LASSO_MODE_CHANGED", mode }).catch(() => {});
  }

  function syncToolbarStyles() {
    for (const id of Object.keys(buttons)) {
      const active = id === mode;
      buttons[id].style.background = active ? "#00e5ff" : "transparent";
      buttons[id].style.color = active ? "#09090b" : "#d4d4d8";
      buttons[id].setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  // --- Selection geometry ---
  function getActiveRect() {
    if (mode === "rectangle" && rectStart && rectCurrent) {
      const x = Math.min(rectStart.x, rectCurrent.x);
      const y = Math.min(rectStart.y, rectCurrent.y);
      const w = Math.abs(rectCurrent.x - rectStart.x);
      const h = Math.abs(rectCurrent.y - rectStart.y);
      return { x, y, w, h };
    }
    if (mode === "window" && hoveredRect) {
      return hoveredRect;
    }
    if (mode === "freeform" && points.length >= 3) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    return null;
  }

  function showDimensions(rect) {
    if (!rect || rect.w < 2 || rect.h < 2) {
      dimLabel.style.display = "none";
      return;
    }
    dimLabel.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)} px`;
    dimLabel.style.display = "block";
  }

  // --- Rendering ---
  function renderOverlay() {
    if (!screenshotImg) return;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    // Draw the frozen screenshot as the reference so the pointer / selection
    // lines up exactly with what will be cropped. Without this, the user is
    // selecting on the live page underneath the dim, which drifts from the
    // captured image used for the crop.
    ctx.drawImage(screenshotImg, 0, 0, window.innerWidth, window.innerHeight);

    ctx.fillStyle = CAPTURE_CONFIG.overlayDimColor;
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

    const box = getActiveRect();
    if (box && box.w > 0 && box.h > 0) {
      const x = Math.max(0, box.x);
      const y = Math.max(0, box.y);
      const w = Math.min(window.innerWidth - x, box.w);
      const h = Math.min(window.innerHeight - y, box.h);

      if (mode === "freeform" && points.length > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(points[i].x, points[i].y);
        }
        ctx.closePath();

        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0, 0, 0, 1)";
        ctx.fill();

        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = CAPTURE_CONFIG.selectionStrokeColor;
        ctx.lineWidth = CAPTURE_CONFIG.selectionLineWidth;
        ctx.setLineDash(CAPTURE_CONFIG.selectionLineDash);
        ctx.stroke();
        ctx.restore();

        showDimensions(box);
      } else if (mode === "rectangle") {
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0, 0, 0, 1)";
        ctx.fillRect(x, y, w, h);

        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = CAPTURE_CONFIG.selectionStrokeColor;
        ctx.lineWidth = CAPTURE_CONFIG.selectionLineWidth;
        ctx.setLineDash(CAPTURE_CONFIG.selectionLineDash);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();

        showDimensions({ x, y, w, h });
      } else if (mode === "window") {
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0, 0, 0, 1)";
        ctx.fillRect(x, y, w, h);

        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = CAPTURE_CONFIG.selectionStrokeColor;
        ctx.lineWidth = CAPTURE_CONFIG.selectionLineWidth;
        ctx.setLineDash([]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();

        showDimensions({ x, y, w, h });
      }
    } else {
      showDimensions(null);
    }
  }

  // --- Crop ---
  function buildCroppedCanvas() {
    const box = getActiveRect();
    if (!box || box.w < 2 || box.h < 2) return null;

    const clampedX = Math.max(0, box.x);
    const clampedY = Math.max(0, box.y);
    const clampedW = Math.min(window.innerWidth - clampedX, box.w - (clampedX - box.x));
    const clampedH = Math.min(window.innerHeight - clampedY, box.h - (clampedY - box.y));

    if (clampedW < 2 || clampedH < 2) return null;

    const srcX = Math.round(clampedX * scaleX);
    const srcY = Math.round(clampedY * scaleY);
    const srcW = Math.max(1, Math.round(clampedW * scaleX));
    const srcH = Math.max(1, Math.round(clampedH * scaleY));

    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = srcW;
    cropCanvas.height = srcH;
    const cropCtx = cropCanvas.getContext("2d");
    cropCtx.imageSmoothingEnabled = true;
    cropCtx.imageSmoothingQuality = "high";

    if (mode === "freeform" && points.length >= 3) {
      cropCtx.beginPath();
      cropCtx.moveTo((points[0].x - clampedX) * scaleX, (points[0].y - clampedY) * scaleY);
      for (let i = 1; i < points.length; i++) {
        cropCtx.lineTo((points[i].x - clampedX) * scaleX, (points[i].y - clampedY) * scaleY);
      }
      cropCtx.closePath();
      cropCtx.clip();
    }

    cropCtx.drawImage(screenshotImg, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
    return cropCanvas;
  }

  // --- Messaging to side panel ---
  async function sendLivePreview(isFinal) {
    const cropCanvas = buildCroppedCanvas();
    if (!cropCanvas) return;
    try {
      const dataUrl = cropCanvas.toDataURL("image/png");
      await chrome.runtime.sendMessage({
        action: "LASSO_PREVIEW",
        mode,
        dataUrl,
        isFinal,
      });
    } catch (err) {
      // Side panel may not be open; ignore messaging errors silently.
    }
  }

  // --- Robust element detection for window mode ---
  // Temporarily disables pointer events on the overlay so elementFromPoint can
  // hit-test the underlying page without the overlay itself intercepting.
  function detectHoveredElement(clientX, clientY) {
    // Temporarily disable pointer events on both the root and the overlay canvas
    // so elementFromPoint can hit-test the underlying page without the overlay
    // itself intercepting. (The canvas has pointerEvents: auto, so disabling only
    // the root isn't enough — the canvas would still be returned as the target.)
    const prevRootPointerEvents = root.style.pointerEvents;
    const prevOverlayPointerEvents = overlay.style.pointerEvents;
    root.style.pointerEvents = "none";
    overlay.style.pointerEvents = "none";
    const target = document.elementFromPoint(clientX, clientY);
    root.style.pointerEvents = prevRootPointerEvents;
    overlay.style.pointerEvents = prevOverlayPointerEvents;

    if (!target || target === document.documentElement || target === document.body) {
      return null;
    }
    if (target.closest("#" + ROOT_ID)) return null;

    const r = target.getBoundingClientRect();
    if (!r || r.width < 4 || r.height < 4) return null;

    return {
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
    };
  }

  // --- Toast (in-page notification) ---
  function showToast(text) {
    const existing = document.querySelector(".lasso-toast");
    if (existing) existing.remove();
    const toast = document.createElement("div");
    toast.className = "lasso-toast";
    toast.textContent = text;
    Object.assign(toast.style, {
      position: "fixed",
      bottom: "24px",
      right: "24px",
      background: "#1e1e1e",
      color: "#ffffff",
      padding: "10px 16px",
      borderRadius: "8px",
      fontFamily: "system-ui, sans-serif",
      fontSize: "14px",
      boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
      zIndex: "2147483647",
      opacity: "0",
      transition: "opacity 0.3s ease",
    });
    document.body.appendChild(toast);
    requestAnimationFrame(() => {
      toast.style.opacity = "1";
    });
    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 300);
    }, 2000);
  }

  // --- Finalize: preview + clipboard + cleanup ---
  async function finalizeCapture() {
    const cropCanvas = buildCroppedCanvas();
    if (!cropCanvas) {
      cleanup();
      return;
    }

    await sendLivePreview(true);

    cropCanvas.toBlob(
      async (blob) => {
        if (!blob) {
          cleanup();
          return;
        }
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          showToast(`Captured (${cropCanvas.width}×${cropCanvas.height}px) & copied!`);
        } catch (err) {
          console.error("[vNote] Clipboard write failed:", err);
          showToast("Preview updated in side panel (click Copy if clipboard blocked).");
        }
        cleanup();
      },
      "image/png"
    );
  }

  // --- Input handling ---
  function onKeyDown(e) {
    if (e.key === "Escape") {
      cleanup();
      return;
    }
    if (e.key === "f" || e.key === "F") {
      setMode("freeform");
    } else if (e.key === "r" || e.key === "R") {
      setMode("rectangle");
    } else if (e.key === "w" || e.key === "W") {
      setMode("window");
    }
  }

  let cleanupLocked = false;
  function cleanup() {
    if (cleanupLocked) return;
    cleanupLocked = true;
    window.removeEventListener("keydown", onKeyDown);
    if (root.parentNode) {
      root.parentNode.removeChild(root);
    }
    cleanupLocked = false;
  }

  // --- Initialization ---
  async function initCapture(screenshotUrl) {
    if (!screenshotUrl) {
      throw new Error("No screenshot URL provided");
    }

    await loadCaptureConfig();

    screenshotImg = new Image();
    screenshotImg.src = screenshotUrl;
    await new Promise((resolve, reject) => {
      screenshotImg.onload = resolve;
      screenshotImg.onerror = reject;
    });

    // Load persisted default mode.
    const { defaultCaptureMode } = await chrome.storage.local.get({
      defaultCaptureMode: "rectangle",
    });
    const validModes = ["rectangle", "freeform", "window"];
    mode = validModes.includes(defaultCaptureMode) ? defaultCaptureMode : "rectangle";

    scaleX = screenshotImg.naturalWidth / Math.max(1, window.innerWidth);
    scaleY = screenshotImg.naturalHeight / Math.max(1, window.innerHeight);

    overlay.style.cursor = mode === "window" ? "pointer" : "crosshair";
    document.body.appendChild(root);
    syncToolbarStyles();
    renderOverlay();
    window.addEventListener("keydown", onKeyDown);
    chrome.runtime.sendMessage({ action: "LASSO_MODE_CHANGED", mode }).catch(() => {});

    overlay.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();

      if (mode === "freeform") {
        isDrawing = true;
        points = [{ x: e.clientX, y: e.clientY }];
        renderOverlay();
      } else if (mode === "rectangle") {
        isDrawing = true;
        rectStart = { x: e.clientX, y: e.clientY };
        rectCurrent = { x: e.clientX, y: e.clientY };
        renderOverlay();
      } else if (mode === "window") {
        hoveredRect = detectHoveredElement(e.clientX, e.clientY);
        if (hoveredRect) {
          renderOverlay();
          finalizeCapture();
        } else {
          showToast("No element detected under cursor.");
        }
      }
    });

    overlay.addEventListener("mousemove", (e) => {
      e.stopPropagation();

      if (mode === "window") {
        hoveredRect = detectHoveredElement(e.clientX, e.clientY);
        renderOverlay();

        const now = performance.now();
        if (now - lastPreviewTime > CAPTURE_CONFIG.previewThrottleMs) {
          lastPreviewTime = now;
          sendLivePreview(false);
        }
        return;
      }

      if (!isDrawing) return;

      if (mode === "freeform") {
        points.push({ x: e.clientX, y: e.clientY });
      } else if (mode === "rectangle") {
        rectCurrent = { x: e.clientX, y: e.clientY };
      }

      renderOverlay();

      const now = performance.now();
      if (now - lastPreviewTime > CAPTURE_CONFIG.previewThrottleMs) {
        lastPreviewTime = now;
        sendLivePreview(false);
      }
    });

    overlay.addEventListener("mouseup", async (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();

      if (mode === "window") return;
      if (!isDrawing) return;
      isDrawing = false;

      await finalizeCapture();
    });

    overlay.addEventListener("mouseleave", () => {
      if (mode === "window") {
        hoveredRect = null;
        renderOverlay();
        showDimensions(null);
      }
    });
  }

  // --- Message listener entry point ---
  function onMessage(msg) {
    if (msg.action !== "START_LASSO") return;
    chrome.runtime.onMessage.removeListener(onMessage);
    initCapture(msg.screenshotUrl).catch((err) => {
      console.error("[vNote] Capture init failed:", err);
      cleanup();
    });
  }

  chrome.runtime.onMessage.addListener(onMessage);
})();
