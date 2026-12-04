(() => {
  // Prevent multiple overlays if clicked twice
  if (document.getElementById("lasso-capture-overlay")) return;

  chrome.runtime.onMessage.addListener(function handleMessage(msg) {
    if (msg.action !== "START_LASSO") return;
    chrome.runtime.onMessage.removeListener(handleMessage);

    initLasso(msg.screenshotUrl);
  });

  function initLasso(screenshotUrl) {
    const dpr = window.devicePixelRatio || 1;
    const points = [];
    let isDrawing = false;

    // Create full-screen overlay canvas
    const overlay = document.createElement("canvas");
    overlay.id = "lasso-capture-overlay";
    overlay.width = window.innerWidth * dpr;
    overlay.height = window.innerHeight * dpr;
    Object.assign(overlay.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "100vw",
      height: "100vh",
      zIndex: "2147483647",
      cursor: "crosshair"
    });

    const ctx = overlay.getContext("2d");
    ctx.scale(dpr, dpr);
    document.body.appendChild(overlay);

    // Draw initial dimmed screen overlay
    function renderOverlay() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

      if (points.length > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(points[i].x, points[i].y);
        }
        ctx.closePath();

        // Clear the darkened overlay inside the lasso so the selection is bright
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0, 0, 0, 1)";
        ctx.fill();

        // Draw dashed lasso outline
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = "#00e5ff";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
      }
    }

    renderOverlay();

    // Allow cancelling with Escape key
    function onKeyDown(e) {
      if (e.key === "Escape") cleanup();
    }

    function cleanup() {
      window.removeEventListener("keydown", onKeyDown);
      overlay.remove();
    }

    window.addEventListener("keydown", onKeyDown);

    overlay.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      isDrawing = true;
      points.length = 0;
      points.push({ x: e.clientX, y: e.clientY });
    });

    overlay.addEventListener("mousemove", (e) => {
      if (!isDrawing) return;
      points.push({ x: e.clientX, y: e.clientY });
      renderOverlay();
    });

    overlay.addEventListener("mouseup", async () => {
      if (!isDrawing) return;
      isDrawing = false;

      if (points.length < 3) {
        cleanup();
        return;
      }

      await cropAndCopy(screenshotUrl, points, dpr);
      cleanup();
    });
  }

  async function cropAndCopy(screenshotUrl, points, dpr) {
    // Calculate bounding box of the lasso path
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);

    // Load the full tab screenshot
    const img = new Image();
    img.src = screenshotUrl;
    await new Promise((resolve) => (img.onload = resolve));

    // Create an offscreen canvas sized to the cropped bounding box
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = width * dpr;
    cropCanvas.height = height * dpr;
    const cropCtx = cropCanvas.getContext("2d");

    // Clip to the freehand lasso polygon (shifted relative to bounding box)
    cropCtx.beginPath();
    cropCtx.moveTo((points[0].x - minX) * dpr, (points[0].y - minY) * dpr);
    for (let i = 1; i < points.length; i++) {
      cropCtx.lineTo((points[i].x - minX) * dpr, (points[i].y - minY) * dpr);
    }
    cropCtx.closePath();
    cropCtx.clip();

    // Draw only the cropped section from the full screenshot
    cropCtx.drawImage(
      img,
      minX * dpr,
      minY * dpr,
      width * dpr,
      height * dpr,
      0,
      0,
      width * dpr,
      height * dpr
    );

    // Convert canvas to PNG Blob and write to system clipboard
    cropCanvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob })
        ]);
        showToast("Lasso area copied to clipboard!");
      } catch (err) {
        console.error("Clipboard write failed:", err);
        showToast("Failed to copy to clipboard.");
      }
    }, "image/png");
  }

  function showToast(text) {
    const toast = document.createElement("div");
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
      transition: "opacity 0.3s ease"
    });
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 300);
    }, 2000);
  }
})();