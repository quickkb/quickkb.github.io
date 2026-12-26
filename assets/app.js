/* QuickKB Shared Client-Side Engine (100% Local, Zero Server Uploads) */
(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ---------- Toast ----------
  let toastTimer = null;
  function showToast(msg) {
    let el = $("#qkToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "qkToast";
      el.className = "qk-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ---------- Format Bytes ----------
  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes >= 1000000) return (bytes / 1000000).toFixed(2) + " MB";
    return (bytes / 1000).toFixed(1) + " KB";
  }

  // ---------- JFIF DPI Binary Stamper & Reader ----------
  async function stampJpegDpi(blob, dpi) {
    dpi = parseInt(dpi, 10) || 0;
    if (!dpi || blob.type !== "image/jpeg") return blob;
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return blob;
      const hi = (dpi >> 8) & 0xff;
      const lo = dpi & 0xff;
      // Search for existing APP0 JFIF marker
      let offset = 2;
      while (offset + 4 < buf.length && buf[offset] === 0xff) {
        const marker = buf[offset + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const segLen = (buf[offset + 2] << 8) | buf[offset + 3];
        if (
          marker === 0xe0 &&
          offset + 18 <= buf.length &&
          buf[offset + 4] === 0x4a && // J
          buf[offset + 5] === 0x46 && // F
          buf[offset + 6] === 0x49 && // I
          buf[offset + 7] === 0x46 && // F
          buf[offset + 8] === 0x00
        ) {
          buf[offset + 11] = 1; // dots per inch
          buf[offset + 12] = hi;
          buf[offset + 13] = lo;
          buf[offset + 14] = hi;
          buf[offset + 15] = lo;
          return new Blob([buf], { type: "image/jpeg" });
        }
        offset += 2 + segLen;
      }
      // Insert JFIF APP0 segment right after SOI
      const jfif = new Uint8Array([
        0xff, 0xe0, 0x00, 0x10,
        0x4a, 0x46, 0x49, 0x46, 0x00,
        0x01, 0x01, 0x01,
        hi, lo, hi, lo,
        0x00, 0x00
      ]);
      const out = new Uint8Array(buf.length + jfif.length);
      out.set(buf.subarray(0, 2), 0);
      out.set(jfif, 2);
      out.set(buf.subarray(2), 2 + jfif.length);
      return new Blob([out], { type: "image/jpeg" });
    } catch (e) {
      return blob;
    }
  }

  async function readJpegDpi(file) {
    try {
      const slice = file.slice(0, 65536);
      const buf = new Uint8Array(await slice.arrayBuffer());
      if (buf.length < 20 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
      let offset = 2;
      while (offset + 4 < buf.length && buf[offset] === 0xff) {
        const marker = buf[offset + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const segLen = (buf[offset + 2] << 8) | buf[offset + 3];
        if (
          marker === 0xe0 &&
          offset + 18 <= buf.length &&
          buf[offset + 4] === 0x4a &&
          buf[offset + 5] === 0x46 &&
          buf[offset + 6] === 0x49 &&
          buf[offset + 7] === 0x46 &&
          buf[offset + 8] === 0x00
        ) {
          const unit = buf[offset + 11];
          const x = (buf[offset + 12] << 8) | buf[offset + 13];
          if (unit === 1 && x > 0) return x;
          if (unit === 2 && x > 0) return Math.round(x * 2.54);
          return null;
        }
        offset += 2 + segLen;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  // ---------- Image Loaders ----------
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not decode image"));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    });
  }

  // Draw image with optional cover-crop to exact target WxH
  function renderToCanvas(sourceImg, opts) {
    const outW = opts.width || sourceImg.naturalWidth || sourceImg.width;
    const outH = opts.height || sourceImg.naturalHeight || sourceImg.height;
    const framing = opts.framing || "upper";
    const bg = opts.bg || "#FFFFFF";
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(outW));
    c.height = Math.max(1, Math.round(outH));
    const ctx = c.getContext("2d");
    if (bg && bg !== "transparent") {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    const sw = sourceImg.naturalWidth || sourceImg.width;
    const sh = sourceImg.naturalHeight || sourceImg.height;
    if (opts.width && opts.height) {
      const sr = sw / sh;
      const dr = c.width / c.height;
      let sx = 0, sy = 0, sWidth = sw, sHeight = sh;
      if (sr > dr) {
        sWidth = sh * dr;
        sx = (sw - sWidth) / 2;
      } else {
        sHeight = sw / dr;
        if (framing === "upper") sy = (sh - sHeight) * 0.16;
        else if (framing === "lower") sy = (sh - sHeight) * 0.85;
        else sy = (sh - sHeight) * 0.5;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(sourceImg, sx, sy, sWidth, sHeight, 0, 0, c.width, c.height);
    } else {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(sourceImg, 0, 0, c.width, c.height);
    }
    return c;
  }

  // Decimal-safe Exact KB Compression Engine (target = targetKB * 1000 bytes)
  async function compressCanvasToKB(baseCanvas, opts) {
    const mime = opts.mime || "image/jpeg";
    const targetBytes = Math.max(2500, (parseFloat(opts.targetKB) || 50) * 1000);
    const fixedDims = !!opts.fixedDims;
    const dpi = opts.dpi || 0;
    const minKB = parseFloat(opts.minKB) || 0;

    let work = baseCanvas;
    let bestBlob = null;
    let bestW = work.width;
    let bestH = work.height;
    let bestQ = 0.85;

    if (mime === "image/png") {
      let scale = 1;
      for (let i = 0; i < 8; i++) {
        const c = scale === 1 ? baseCanvas : scaleCanvas(baseCanvas, scale);
        const b = await canvasToBlob(c, mime);
        bestBlob = b; bestW = c.width; bestH = c.height;
        if (b && b.size <= targetBytes) break;
        if (fixedDims) break;
        scale *= 0.8;
      }
      return { blob: bestBlob, width: bestW, height: bestH, quality: 1 };
    }

    // Try progressive scaling only when dimensions aren't strictly locked
    const scales = fixedDims ? [1] : [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.42, 0.34, 0.26, 0.2];
    for (let sIdx = 0; sIdx < scales.length; sIdx++) {
      const s = scales[sIdx];
      work = s === 1 ? baseCanvas : scaleCanvas(baseCanvas, s);
      // Fast check at max quality first
      let highBlob = await canvasToBlob(work, mime, 0.95);
      if (highBlob && highBlob.size <= targetBytes) {
        bestBlob = highBlob; bestW = work.width; bestH = work.height; bestQ = 0.95;
        break;
      }
      // Check minimum quality
      let lowBlob = await canvasToBlob(work, mime, 0.08);
      if (lowBlob && lowBlob.size <= targetBytes) {
        let lo = 0.08, hi = 0.95;
        bestBlob = lowBlob; bestQ = 0.08; bestW = work.width; bestH = work.height;
        for (let iter = 0; iter < 8; iter++) {
          const mid = (lo + hi) / 2;
          const b = await canvasToBlob(work, mime, mid);
          if (b && b.size <= targetBytes) {
            bestBlob = b; bestQ = mid; lo = mid;
          } else {
            hi = mid;
          }
        }
        break;
      } else {
        bestBlob = lowBlob; bestQ = 0.08; bestW = work.width; bestH = work.height;
      }
    }

    if (mime === "image/jpeg" && dpi > 0 && bestBlob) {
      bestBlob = await stampJpegDpi(bestBlob, dpi);
    }

    return {
      blob: bestBlob,
      width: bestW,
      height: bestH,
      quality: bestQ,
      underMin: minKB > 0 && bestBlob && bestBlob.size < minKB * 1000,
      overMax: bestBlob && bestBlob.size > targetBytes
    };
  }

  function scaleCanvas(src, scale) {
    const c = document.createElement("canvas");
    c.width = Math.max(24, Math.round(src.width * scale));
    c.height = Math.max(24, Math.round(src.height * scale));
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  // ---------- Sample Image Generators (cute studio graphics!) ----------
  function makeSamplePortrait() {
    const c = document.createElement("canvas");
    c.width = 720; c.height = 900;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 900);
    g.addColorStop(0, "#EBF5F3");
    g.addColorStop(1, "#D9EBE7");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 720, 900);
    // Subtle decorative studio arcs
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath(); ctx.arc(160, 180, 190, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(580, 260, 150, 0, Math.PI * 2); ctx.fill();
    // Shoulders
    ctx.fillStyle = "#0F5C52";
    ctx.beginPath();
    ctx.ellipse(360, 860, 235, 225, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(125, 855, 470, 50);
    // Collar
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.moveTo(295, 645); ctx.lineTo(360, 735); ctx.lineTo(425, 645);
    ctx.closePath(); ctx.fill();
    // Neck
    ctx.fillStyle = "#D99F76";
    ctx.fillRect(318, 545, 84, 120);
    // Ears
    ctx.fillStyle = "#E0A880";
    ctx.beginPath(); ctx.ellipse(222, 395, 26, 44, -0.1, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(498, 395, 26, 44, 0.1, 0, Math.PI * 2); ctx.fill();
    // Face
    ctx.fillStyle = "#E8B48E";
    ctx.beginPath(); ctx.ellipse(360, 385, 136, 178, 0, 0, Math.PI * 2); ctx.fill();
    // Hair
    ctx.fillStyle = "#1E2927";
    ctx.beginPath();
    ctx.ellipse(360, 275, 146, 108, 0, Math.PI * 0.96, Math.PI * 2.04);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(285, 235, 92, 46, -0.22, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    ctx.ellipse(428, 240, 80, 42, 0.25, 0, Math.PI * 2); ctx.fill();
    // Eyes
    ctx.fillStyle = "#1E2927";
    ctx.beginPath(); ctx.ellipse(308, 382, 14, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(412, 382, 14, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath(); ctx.arc(312, 378, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(416, 378, 4, 0, Math.PI * 2); ctx.fill();
    // Eyebrows
    ctx.strokeStyle = "#1E2927"; ctx.lineWidth = 9; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(282, 350); ctx.quadraticCurveTo(308, 340, 332, 348); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(388, 348); ctx.quadraticCurveTo(412, 340, 438, 350); ctx.stroke();
    // Nose
    ctx.strokeStyle = "#C58962"; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(360, 392); ctx.quadraticCurveTo(372, 432, 354, 446); ctx.stroke();
    // Warm smile
    ctx.strokeStyle = "#9F5447"; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(318, 480); ctx.quadraticCurveTo(360, 508, 402, 480); ctx.stroke();
    // Soft badge at bottom corner
    ctx.fillStyle = "rgba(20,33,30,0.6)";
    ctx.fillRect(16, 16, 178, 36);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 18px sans-serif";
    ctx.fillText("SAMPLE PORTRAIT", 28, 40);
    return new Promise((res) => {
      c.toBlob((blob) => {
        const f = new File([blob], "sample-portrait.jpg", { type: "image/jpeg" });
        res(f);
      }, "image/jpeg", 0.96);
    });
  }

  function makeSampleSignature() {
    const c = document.createElement("canvas");
    c.width = 760; c.height = 300;
    const ctx = c.getContext("2d");
    // Slightly shadowed off-white paper so Paper Cleaner visibly pops!
    const g = ctx.createLinearGradient(0, 0, 760, 300);
    g.addColorStop(0, "#E5E0D5");
    g.addColorStop(0.5, "#ECE8DE");
    g.addColorStop(1, "#D6D1C6");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 760, 300);
    // Faint notebook rule lines
    ctx.strokeStyle = "rgba(100,110,120,0.12)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(40, 200); ctx.lineTo(720, 200); ctx.stroke();
    // Cursive ink signature stroke
    ctx.strokeStyle = "#3B4A62";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(115, 195);
    ctx.bezierCurveTo(140, 80, 195, 72, 185, 165);
    ctx.bezierCurveTo(175, 225, 210, 120, 240, 155);
    ctx.bezierCurveTo(255, 172, 265, 130, 290, 155);
    ctx.bezierCurveTo(305, 170, 330, 110, 345, 155);
    ctx.bezierCurveTo(355, 180, 390, 140, 415, 155);
    ctx.bezierCurveTo(445, 172, 475, 92, 495, 165);
    ctx.bezierCurveTo(508, 195, 550, 125, 580, 152);
    ctx.bezierCurveTo(605, 175, 635, 138, 655, 148);
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(155, 215);
    ctx.quadraticCurveTo(380, 188, 625, 196);
    ctx.stroke();
    return new Promise((res) => {
      c.toBlob((blob) => {
        res(new File([blob], "sample-signature.jpg", { type: "image/jpeg" }));
      }, "image/jpeg", 0.94);
    });
  }

  // ---------- Global UI: Mega Menu, Drawer, Language Toggle, Copy Helpers ----------
  function initGlobalUI() {
    const popup = $("#megaPopup");
    const backdrop = $("#megaBackdrop");
    const triggers = $$("[data-open-tools]");
    const closeBtn = $("#megaClose");
    const searchInput = $("#megaSearch");
    const emptyMsg = $("#megaEmpty");

    function openMenu() {
      if (!popup || !backdrop) return;
      popup.classList.add("open");
      backdrop.classList.add("open");
      triggers.forEach((b) => b.setAttribute("aria-expanded", "true"));
      document.body.style.overflow = "hidden";
      setTimeout(() => { if (searchInput && window.innerWidth > 700) searchInput.focus(); }, 180);
    }
    function closeMenu() {
      if (!popup || !backdrop) return;
      popup.classList.remove("open");
      backdrop.classList.remove("open");
      triggers.forEach((b) => b.setAttribute("aria-expanded", "false"));
      document.body.style.overflow = "";
    }
    triggers.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        popup && popup.classList.contains("open") ? closeMenu() : openMenu();
      });
    });
    if (closeBtn) closeBtn.addEventListener("click", closeMenu);
    if (backdrop) backdrop.addEventListener("click", closeMenu);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && popup && popup.classList.contains("open")) closeMenu();
    });

    // Live search inside All Tools popup
    if (searchInput && popup) {
      searchInput.addEventListener("input", () => {
        const q = searchInput.value.trim().toLowerCase();
        let visibleCount = 0;
        $$(".mega-col", popup).forEach((col) => {
          let colHas = 0;
          $$(".mega-item", col).forEach((item) => {
            const hay = (item.textContent + " " + (item.dataset.kw || "")).toLowerCase();
            const match = !q || hay.includes(q);
            item.parentElement.style.display = match ? "" : "none";
            if (match) { colHas++; visibleCount++; }
          });
          col.style.display = colHas ? "" : "none";
        });
        if (emptyMsg) emptyMsg.style.display = visibleCount ? "none" : "block";
      });
    }

    // Bilingual guide toggle
    const langBtns = $$(".lang-btn");
    if (langBtns.length) {
      const saved = localStorage.getItem("qk_guide_lang") || "both";
      const applyLang = (mode) => {
        document.body.dataset.guideLang = mode;
        langBtns.forEach((b) => b.classList.toggle("active", b.dataset.lang === mode));
        localStorage.setItem("qk_guide_lang", mode);
      };
      applyLang(saved);
      langBtns.forEach((b) => b.addEventListener("click", () => applyLang(b.dataset.lang)));
    }

    // Copy buttons (declaration wording etc.)
    $$("[data-copy-target]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const target = $(btn.dataset.copyTarget);
        if (!target) return;
        try {
          await navigator.clipboard.writeText(target.textContent.trim());
          showToast("Copied to clipboard!");
        } catch (e) {
          showToast("Select and copy text manually.");
        }
      });
    });

    // Highlight active nav links automatically
    const cur = (location.pathname.split("/").pop() || "index.html").toLowerCase();
    $$("a.nav-link, a.mega-item, a.bn-item").forEach((a) => {
      const href = (a.getAttribute("href") || "").toLowerCase();
      if (href === cur || (cur === "" && href === "index.html")) a.classList.add("active");
    });
  }

  // ---------- Before / After Split Slider ----------
  function setupCompareSlider(container) {
    if (!container) return;
    let dragging = false;
    const setPct = (clientX) => {
      const rect = container.getBoundingClientRect();
      const pct = Math.max(4, Math.min(96, ((clientX - rect.left) / rect.width) * 100));
      container.style.setProperty("--split", pct.toFixed(1) + "%");
    };
    container.addEventListener("pointerdown", (e) => {
      dragging = true;
      setPct(e.clientX);
      try { container.setPointerCapture(e.pointerId); } catch (_) {}
    });
    container.addEventListener("pointermove", (e) => {
      if (dragging) setPct(e.clientX);
    });
    container.addEventListener("pointerup", () => (dragging = false));
    container.addEventListener("pointercancel", () => (dragging = false));
  }

  // ---------- Slider UI Helper ----------
  function syncRangeBubble(rangeEl, bubbleEl, suffix = " KB") {
    if (!rangeEl) return;
    const min = parseFloat(rangeEl.min) || 0;
    const max = parseFloat(rangeEl.max) || 100;
    const val = parseFloat(rangeEl.value) || min;
    const pct = ((val - min) / (max - min)) * 100;
    rangeEl.style.setProperty("--pct", pct + "%");
    if (bubbleEl) {
      bubbleEl.style.left = `calc(${pct}% + ${12 - pct * 0.24}px)`;
      bubbleEl.textContent = val + suffix;
    }
  }

  // ---------- Generic Download Helper ----------
  function triggerDownload(blob, filename) {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("Saved: " + filename);
  }

  // ---------- Tool 1: Universal Resizer (KB, Passport, Visa, Exam, PAN) ----------
  function initResizerTool(toolType) {
    const cfg = window.QK_CONFIG || {};
    const dropzone = $("#dropzone");
    const fileInput = $("#fileInput");
    const cameraInput = $("#cameraInput");
    const sampleBtn = $("#sampleBtn");
    const loadedBar = $("#loadedBar");
    const loadedThumb = $("#loadedThumb");
    const loadedName = $("#loadedName");
    const loadedStats = $("#loadedStats");
    const changeBtn = $("#changePhotoBtn");

    const kbRange = $("#kbRange");
    const kbInput = $("#kbInput");
    const kbBubble = $("#kbBubble");
    const kbMinus = $("#kbMinus");
    const kbPlus = $("#kbPlus");

    const widthInput = $("#widthInput");
    const heightInput = $("#heightInput");
    const framingSel = $("#framingSel");
    const formatSel = $("#formatSel");
    const dpiSel = $("#dpiSel");
    const bgInput = $("#bgSelect");

    const resizeBtn = $("#resizeBtn");
    const dlBtn = $("#downloadBtn");
    const dlTitle = $("#dlTitle");
    const dlSub = $("#dlSub");
    const dlBadge = $("#dlBadge");
    const receipt = $("#receiptBox");

    const previewEmpty = $("#previewEmpty");
    const compareWrap = $("#compareWrap");
    const imgBefore = $("#imgBefore");
    const imgAfter = $("#imgAfter");
    const cmpBeforeLbl = $("#cmpBeforeLbl");
    const cmpAfterLbl = $("#cmpAfterLbl");
    const faceGuide = $("#faceGuide");
    const specPills = $("#specPills");
    const histStrip = $("#historyStrip");
    const histPills = $("#historyPills");

    let curFile = null;
    let curImg = null;
    let curBlob = null;
    let curBeforeUrl = null;
    let curAfterUrl = null;
    let curMeta = { w: 0, h: 0, mime: "image/jpeg", ext: "jpg", label: "quickkb" };
    let debounceTimer = null;
    let minKB = cfg.minKB || 0;
    let activePresetName = cfg.defaultPreset || "custom";
    let bwMode = false;
    const history = [];

    setupCompareSlider(compareWrap);

    function setKB(val, run = true) {
      const min = parseFloat(kbRange ? kbRange.min : 5) || 4;
      const max = parseFloat(kbRange ? kbRange.max : 500) || 500;
      const v = Math.max(min, Math.min(max, Math.round(parseFloat(val) || min)));
      if (kbRange) kbRange.value = v;
      if (kbInput) kbInput.value = v;
      syncRangeBubble(kbRange, kbBubble, " KB");
      $$(".tick-btn").forEach((b) => b.classList.toggle("active", parseInt(b.dataset.val, 10) === v));
      if (run && curImg) scheduleProcess();
    }

    function applyPreset(p) {
      if (!p) return;
      activePresetName = p.slug || p.label || "preset";
      if (p.kb) setKB(p.kb, false);
      if (widthInput) widthInput.value = p.w || "";
      if (heightInput) heightInput.value = p.h || "";
      if (dpiSel) dpiSel.value = String(p.dpi || 0);
      if (formatSel && p.format) formatSel.value = p.format;
      if (framingSel && p.framing) framingSel.value = p.framing;
      if (bgInput && p.bg) bgInput.value = p.bg;
      minKB = p.minKB || 0;
      bwMode = !!p.bw;

      // Update face guide visibility for portrait/visa/passport
      if (faceGuide) faceGuide.classList.toggle("show", !!p.showFaceGuide);
      const stage = $("#previewStage");
      if (stage) {
        stage.classList.remove("square", "portrait", "wide");
        if (p.stage) stage.classList.add(p.stage);
      }
      // Update declaration wording box on Exam Hub
      const declWrap = $("#declWrap");
      if (declWrap) {
        if (p.declaration) {
          declWrap.style.display = "block";
          const dt = $("#declText");
          if (dt) dt.textContent = p.declaration;
        } else {
          declWrap.style.display = "none";
        }
      }
      const noteEl = $("#presetLiveNote");
      if (noteEl) noteEl.textContent = p.note || "";

      if (curImg) scheduleProcess(40);
    }

    function scheduleProcess(delay = 180) {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(processNow, delay);
    }

    async function processNow() {
      if (!curImg) return;
      const mime = (formatSel && formatSel.value) || "image/jpeg";
      const ext = mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : "jpg";
      const w = parseInt(widthInput && widthInput.value, 10) || 0;
      const h = parseInt(heightInput && heightInput.value, 10) || 0;
      const framing = (framingSel && framingSel.value) || "upper";
      const dpi = parseInt(dpiSel && dpiSel.value, 10) || 0;
      const bg = (bgInput && bgInput.value) || "#FFFFFF";
      const targetKB = parseFloat(kbInput ? kbInput.value : kbRange ? kbRange.value : 50) || 50;

      if (resizeBtn) {
        resizeBtn.disabled = true;
        resizeBtn.querySelector("span").textContent = "Optimizing...";
      }

      const canvas = renderToCanvas(curImg, {
        width: w || undefined,
        height: h || undefined,
        framing,
        bg: mime === "image/png" && bg === "transparent" ? "transparent" : bg
      });

      // Optional B&W conversion (e.g. UTIITSL PAN signature)
      if (bwMode) {
        const ctx = canvas.getContext("2d");
        const im = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = im.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          const v = lum > 175 ? 255 : Math.max(0, (lum - 30) * 0.85);
          d[i] = d[i + 1] = d[i + 2] = v;
        }
        ctx.putImageData(im, 0, 0);
      }

      const res = await compressCanvasToKB(canvas, {
        mime,
        targetKB,
        fixedDims: !!(w && h),
        dpi,
        minKB
      });

      curBlob = res.blob;
      curMeta = {
        w: res.width,
        h: res.height,
        mime,
        ext,
        dpi,
        label: activePresetName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "quickkb"
      };

      if (curAfterUrl) URL.revokeObjectURL(curAfterUrl);
      curAfterUrl = URL.createObjectURL(curBlob);
      if (imgAfter) imgAfter.src = curAfterUrl;

      const origBytes = curFile ? curFile.size : 0;
      const newBytes = curBlob ? curBlob.size : 0;
      const redPct = origBytes > 0 ? Math.max(0, ((origBytes - newBytes) / origBytes) * 100) : 0;
      const outName = `${curMeta.label}-${Math.round(newBytes / 1000)}kb.${ext}`;

      if (cmpBeforeLbl) cmpBeforeLbl.textContent = `Before: ${fmtBytes(origBytes)} (${curImg.naturalWidth}×${curImg.naturalHeight})`;
      if (cmpAfterLbl) cmpAfterLbl.textContent = `After: ${fmtBytes(newBytes)} (${res.width}×${res.height})`;
      if (previewEmpty) previewEmpty.style.display = "none";
      if (compareWrap) compareWrap.classList.add("show");

      if (dlBtn) dlBtn.disabled = false;
      if (dlTitle) dlTitle.textContent = `Download Resized ${ext.toUpperCase()} (${fmtBytes(newBytes)})`;
      if (dlSub) dlSub.textContent = origBytes > 0
        ? `${fmtBytes(origBytes)} → ${fmtBytes(newBytes)} (${redPct.toFixed(1)}% smaller)`
        : `${res.width}×${res.height} px • Local private export`;
      if (dlBadge) dlBadge.textContent = res.overMax ? `Closest: ${fmtBytes(newBytes)}` : `Ready • ${fmtBytes(newBytes)}`;

      if (receipt) {
        receipt.classList.add("show");
        let status = `<span class="ok-txt">Checks Passed</span>`;
        if (res.overMax) status = `<span class="warn-txt">Near limit (try JPG or smaller dims)</span>`;
        else if (res.underMin) status = `<span class="warn-txt">Below ${minKB} KB min — raise KB slightly</span>`;
        receipt.innerHTML = `${status}<span>${res.width}×${res.height} px • ${fmtBytes(newBytes)}${dpi ? " • " + dpi + " DPI" : ""} • ${ext.toUpperCase()}</span>`;
      }

      if (specPills) {
        specPills.innerHTML = `
          <span class="spec-pill"><strong>Format:</strong> ${ext.toUpperCase()}</span>
          <span class="spec-pill"><strong>Pixels:</strong> ${res.width}×${res.height}</span>
          <span class="spec-pill"><strong>Target:</strong> ≤ ${targetKB} KB</span>
          <span class="spec-pill green"><strong>Output:</strong> ${fmtBytes(newBytes)}</span>
          ${dpi ? `<span class="spec-pill"><strong>DPI:</strong> ${dpi}</span>` : ""}
        `;
      }

      if (resizeBtn) {
        resizeBtn.disabled = false;
        resizeBtn.querySelector("span").textContent = "Resize Image Again";
      }

      // Add to session history
      if (!history.find((h) => h.name === outName)) {
        history.unshift({ name: outName, blob: curBlob });
        if (history.length > 4) history.pop();
        if (histStrip && histPills) {
          histStrip.classList.add("show");
          histPills.innerHTML = "";
          history.forEach((item) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "hist-pill";
            b.textContent = "↓ " + item.name;
            b.addEventListener("click", () => triggerDownload(item.blob, item.name));
            histPills.appendChild(b);
          });
        }
      }
    }

    async function handleFile(file) {
      if (!file || !file.type.startsWith("image/")) {
        showToast("Please choose a JPG, PNG, WebP, or BMP image.");
        return;
      }
      try {
        curFile = file;
        curImg = await loadImageFromFile(file);
        if (curBeforeUrl) URL.revokeObjectURL(curBeforeUrl);
        curBeforeUrl = URL.createObjectURL(file);
        if (imgBefore) imgBefore.src = curBeforeUrl;
        if (loadedThumb) loadedThumb.src = curBeforeUrl;
        if (loadedName) loadedName.textContent = file.name;
        if (loadedStats) loadedStats.textContent = `${fmtBytes(file.size)} • ${curImg.naturalWidth}×${curImg.naturalHeight} px`;
        if (loadedBar) loadedBar.classList.add("show");
        if (dropzone) dropzone.style.display = "none";
        await processNow();
      } catch (e) {
        showToast("Could not read this image. iPhone HEIC users: save as JPG first.");
      }
    }

    // Wire inputs
    if (fileInput) fileInput.addEventListener("change", (e) => handleFile(e.target.files[0]));
    if (cameraInput) cameraInput.addEventListener("change", (e) => handleFile(e.target.files[0]));
    if (changeBtn) changeBtn.addEventListener("click", () => fileInput && fileInput.click());
    if (sampleBtn) sampleBtn.addEventListener("click", async () => {
      const f = toolType === "pan-sign" ? await makeSampleSignature() : await makeSamplePortrait();
      handleFile(f);
    });

    if (dropzone) {
      dropzone.addEventListener("click", (e) => {
        if (e.target.closest("button, label, input")) return;
        if (fileInput) fileInput.click();
      });
      ["dragenter", "dragover"].forEach((ev) =>
        dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); })
      );
      ["dragleave", "drop"].forEach((ev) =>
        dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); })
      );
      dropzone.addEventListener("drop", (e) => {
        if (e.dataTransfer && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
      });
    }

    // Clipboard paste (Ctrl+V)
    document.addEventListener("paste", (e) => {
      if (!e.clipboardData) return;
      for (const item of e.clipboardData.items) {
        if (item.type.startsWith("image/")) {
          handleFile(item.getAsFile());
          showToast("Image pasted from clipboard!");
          break;
        }
      }
    });

    // KB slider events
    if (kbRange) {
      syncRangeBubble(kbRange, kbBubble, " KB");
      kbRange.addEventListener("input", () => setKB(kbRange.value, true));
    }
    if (kbInput) kbInput.addEventListener("change", () => setKB(kbInput.value, true));
    if (kbMinus) kbMinus.addEventListener("click", () => setKB((parseInt(kbInput.value, 10) || 20) - 5, true));
    if (kbPlus) kbPlus.addEventListener("click", () => setKB((parseInt(kbInput.value, 10) || 20) + 5, true));
    $$(".tick-btn").forEach((b) => b.addEventListener("click", () => setKB(b.dataset.val, true)));

    // Preset pills
    $$(".preset-pill[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$(".preset-pill[data-preset]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        try { applyPreset(JSON.parse(btn.dataset.preset)); } catch (_) {}
      });
    });

    // Advanced input listeners
    [widthInput, heightInput, framingSel, formatSel, dpiSel, bgInput].forEach((el) => {
      if (el) el.addEventListener("change", () => { if (curImg) scheduleProcess(80); });
    });

    if (resizeBtn) resizeBtn.addEventListener("click", () => {
      if (!curImg) {
        if (fileInput) fileInput.click();
        return;
      }
      processNow();
    });
    if (dlBtn) dlBtn.addEventListener("click", () => {
      if (!curBlob) return;
      const outName = `${curMeta.label}-${Math.round(curBlob.size / 1000)}kb.${curMeta.ext}`;
      triggerDownload(curBlob, outName);
    });

    // Apply initial active preset if marked
    const firstActive = $(".preset-pill[data-preset].active") || $(".preset-pill[data-preset]");
    if (firstActive) {
      try { applyPreset(JSON.parse(firstActive.dataset.preset)); } catch (_) {}
    } else if (cfg.defaultKB) {
      setKB(cfg.defaultKB, false);
    }
  }

  // ---------- Tool 2: Signature Crop, Clean, Darken & Draw Studio ----------
  function initSignatureTool() {
    const fileInput = $("#sigFileInput");
    const sampleBtn = $("#sigSampleBtn");
    const changeBtn = $("#sigChangeBtn");
    const loadedBar = $("#loadedBar");
    const loadedThumb = $("#loadedThumb");
    const loadedName = $("#loadedName");
    const loadedStats = $("#loadedStats");
    const dropzone = $("#dropzone");

    const modeTabs = $$(".mode-tab");
    const cropWrap = $("#cropWrap");
    const drawWrap = $("#drawWrap");
    const drawCanvas = $("#drawCanvas");
    const clearDrawBtn = $("#clearDrawBtn");
    const useDrawBtn = $("#useDrawBtn");

    const cropCanvas = $("#cropCanvas");
    const outCanvas = $("#sigOutCanvas");

    const cLeft = $("#cropLeft"), cRight = $("#cropRight"), cTop = $("#cropTop"), cBottom = $("#cropBottom");
    const cleanRange = $("#cleanRange"), darkRange = $("#darkRange"), tiltRange = $("#tiltRange");
    const inkSel = $("#inkColorSel");
    const rotBtn = $("#rot90Btn");
    const kbRange = $("#kbRange"), kbInput = $("#kbInput"), kbBubble = $("#kbBubble");
    const kbMinus = $("#kbMinus"), kbPlus = $("#kbPlus");
    const wInput = $("#widthInput"), hInput = $("#heightInput"), dpiSel = $("#dpiSel");
    const resizeBtn = $("#resizeBtn"), dlBtn = $("#downloadBtn");
    const dlTitle = $("#dlTitle"), dlSub = $("#dlSub"), dlBadge = $("#dlBadge"), receipt = $("#receiptBox");

    let curImg = null, curFile = null, curBlob = null;
    let rot90 = 0;
    let presetSlug = "signature";
    let minKB = 0;

    // Draw pad
    if (drawCanvas) {
      const dctx = drawCanvas.getContext("2d");
      const resizePad = () => {
        const w = drawCanvas.parentElement.clientWidth || 500;
        drawCanvas.width = w; drawCanvas.height = 190;
        dctx.fillStyle = "#FFFFFF"; dctx.fillRect(0, 0, w, 190);
      };
      resizePad();
      let drawing = false, lx = 0, ly = 0;
      const pos = (e) => {
        const r = drawCanvas.getBoundingClientRect();
        return [(e.clientX - r.left) * (drawCanvas.width / r.width), (e.clientY - r.top) * (drawCanvas.height / r.height)];
      };
      drawCanvas.addEventListener("pointerdown", (e) => {
        drawing = true; [lx, ly] = pos(e);
        dctx.strokeStyle = inkSel && inkSel.value === "blue" ? "#1E3A8A" : "#111827";
        dctx.lineWidth = 3.2; dctx.lineCap = "round"; dctx.lineJoin = "round";
        try { drawCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      });
      drawCanvas.addEventListener("pointermove", (e) => {
        if (!drawing) return;
        const [x, y] = pos(e);
        dctx.beginPath(); dctx.moveTo(lx, ly); dctx.lineTo(x, y); dctx.stroke();
        lx = x; ly = y;
      });
      drawCanvas.addEventListener("pointerup", () => (drawing = false));
      if (clearDrawBtn) clearDrawBtn.addEventListener("click", resizePad);
      if (useDrawBtn) useDrawBtn.addEventListener("click", () => {
        drawCanvas.toBlob(async (blob) => {
          const f = new File([blob], "drawn-signature.jpg", { type: "image/jpeg" });
          await loadSigFile(f);
          modeTabs.forEach((t) => t.classList.toggle("active", t.dataset.mode === "upload"));
          if (cropWrap) cropWrap.style.display = "";
          if (drawWrap) drawWrap.classList.remove("show");
        }, "image/jpeg", 0.96);
      });
    }

    modeTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        modeTabs.forEach((t) => t.classList.toggle("active", t === tab));
        const isDraw = tab.dataset.mode === "draw";
        if (drawWrap) drawWrap.classList.toggle("show", isDraw);
        if (cropWrap) cropWrap.style.display = isDraw ? "none" : "";
      });
    });

    function setKB(val) {
      const v = Math.max(4, Math.min(100, Math.round(parseFloat(val) || 18)));
      if (kbRange) kbRange.value = v;
      if (kbInput) kbInput.value = v;
      syncRangeBubble(kbRange, kbBubble, " KB");
      if (curImg) processSig();
    }

    async function processSig() {
      if (!curImg || !cropCanvas || !outCanvas) return;
      // 1. Rotate onto temp canvas
      const base = document.createElement("canvas");
      const iw = curImg.naturalWidth, ih = curImg.naturalHeight;
      const swap = (rot90 / 90) % 2 !== 0;
      base.width = swap ? ih : iw;
      base.height = swap ? iw : ih;
      const bctx = base.getContext("2d");
      bctx.fillStyle = "#FFFFFF";
      bctx.fillRect(0, 0, base.width, base.height);
      bctx.translate(base.width / 2, base.height / 2);
      const tiltRad = ((parseFloat(tiltRange && tiltRange.value) || 0) * Math.PI) / 180;
      bctx.rotate((rot90 * Math.PI) / 180 + tiltRad);
      bctx.drawImage(curImg, -iw / 2, -ih / 2);

      // Show crop guide on cropCanvas
      const l = (parseFloat(cLeft && cLeft.value) || 0) / 100;
      const r = (parseFloat(cRight && cRight.value) || 0) / 100;
      const t = (parseFloat(cTop && cTop.value) || 0) / 100;
      const b = (parseFloat(cBottom && cBottom.value) || 0) / 100;
      const cx = base.width * l, cy = base.height * t;
      const cw = Math.max(20, base.width * (1 - l - r));
      const ch = Math.max(20, base.height * (1 - t - b));

      const dispScale = Math.min(1, 540 / base.width, 280 / base.height);
      cropCanvas.width = Math.round(base.width * dispScale);
      cropCanvas.height = Math.round(base.height * dispScale);
      const dctx = cropCanvas.getContext("2d");
      dctx.drawImage(base, 0, 0, cropCanvas.width, cropCanvas.height);
      dctx.fillStyle = "rgba(20,33,30,0.42)";
      dctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
      dctx.drawImage(
        base, cx, cy, cw, ch,
        cx * dispScale, cy * dispScale, cw * dispScale, ch * dispScale
      );
      dctx.strokeStyle = "#EA580C";
      dctx.lineWidth = 2.5;
      dctx.strokeRect(cx * dispScale, cy * dispScale, cw * dispScale, ch * dispScale);

      // 2. Output canvas sized to target pixels (or natural crop)
      const tw = parseInt(wInput && wInput.value, 10) || 0;
      const th = parseInt(hInput && hInput.value, 10) || 0;
      const ow = tw > 0 ? tw : Math.round(cw);
      const oh = th > 0 ? th : Math.round(ch);
      const work = document.createElement("canvas");
      work.width = Math.max(40, ow);
      work.height = Math.max(20, oh);
      const wctx = work.getContext("2d");
      wctx.fillStyle = "#FFFFFF";
      wctx.fillRect(0, 0, work.width, work.height);
      wctx.imageSmoothingEnabled = true;
      wctx.imageSmoothingQuality = "high";
      wctx.drawImage(base, cx, cy, cw, ch, 0, 0, work.width, work.height);

      // 3. Apply Paper Cleaner & Ink Darkener
      const cleanAmt = parseFloat(cleanRange && cleanRange.value) || 0; // 0..100
      const darkAmt = parseFloat(darkRange && darkRange.value) || 0;   // 0..100
      const inkMode = (inkSel && inkSel.value) || "orig";
      if (cleanAmt > 0 || darkAmt > 0 || inkMode !== "orig") {
        const im = wctx.getImageData(0, 0, work.width, work.height);
        const d = im.data;
        const whiteCut = 255 - cleanAmt * 1.15;
        const boost = 1 + darkAmt * 0.018;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum >= whiteCut) {
            d[i] = d[i + 1] = d[i + 2] = 255;
          } else {
            let nl = Math.max(0, Math.min(255, (lum - (128 - 128 / boost)) * boost));
            if (inkMode === "black") {
              d[i] = d[i + 1] = d[i + 2] = nl;
            } else if (inkMode === "blue") {
              d[i] = Math.min(255, nl * 0.28 + 18);
              d[i + 1] = Math.min(255, nl * 0.45 + 48);
              d[i + 2] = Math.min(255, nl * 0.8 + 125);
            } else {
              const factor = lum > 0 ? nl / lum : 1;
              d[i] = Math.min(255, d[i] * factor);
              d[i + 1] = Math.min(255, d[i + 1] * factor);
              d[i + 2] = Math.min(255, d[i + 2] * factor);
            }
          }
        }
        wctx.putImageData(im, 0, 0);
      }

      // Mirror to output preview
      outCanvas.width = work.width; outCanvas.height = work.height;
      outCanvas.getContext("2d").drawImage(work, 0, 0);
      outCanvas.classList.add("show");
      const empty = $("#previewEmpty");
      if (empty) empty.style.display = "none";

      // 4. Compress to exact KB + DPI
      const targetKB = parseFloat(kbInput ? kbInput.value : 18) || 18;
      const dpi = parseInt(dpiSel && dpiSel.value, 10) || 200;
      const res = await compressCanvasToKB(work, {
        mime: "image/jpeg",
        targetKB,
        fixedDims: !!(tw && th),
        dpi,
        minKB
      });
      curBlob = res.blob;
      if (dlBtn) dlBtn.disabled = false;
      if (dlTitle) dlTitle.textContent = `Download Signature JPG (${fmtBytes(curBlob.size)})`;
      if (dlSub) dlSub.textContent = `${res.width}×${res.height} px • ${dpi} DPI • White-paper cleaned`;
      if (dlBadge) dlBadge.textContent = `Ready • ${fmtBytes(curBlob.size)}`;
      if (receipt) {
        receipt.classList.add("show");
        const ok = !res.overMax && !res.underMin;
        receipt.innerHTML = `<span class="${ok ? "ok-txt" : "warn-txt"}">${ok ? "Requirements Matched" : "Check KB limit"}</span><span>${res.width}×${res.height} px • ${fmtBytes(curBlob.size)} • ${dpi} DPI</span>`;
      }
    }

    async function loadSigFile(file) {
      if (!file || !file.type.startsWith("image/")) return;
      curFile = file;
      curImg = await loadImageFromFile(file);
      rot90 = 0;
      const url = URL.createObjectURL(file);
      if (loadedThumb) loadedThumb.src = url;
      if (loadedName) loadedName.textContent = file.name;
      if (loadedStats) loadedStats.textContent = `${fmtBytes(file.size)} • ${curImg.naturalWidth}×${curImg.naturalHeight} px`;
      if (loadedBar) loadedBar.classList.add("show");
      if (dropzone) dropzone.style.display = "none";
      processSig();
    }

    if (fileInput) fileInput.addEventListener("change", (e) => loadSigFile(e.target.files[0]));
    if (changeBtn) changeBtn.addEventListener("click", () => fileInput && fileInput.click());
    if (sampleBtn) sampleBtn.addEventListener("click", async () => loadSigFile(await makeSampleSignature()));
    if (rotBtn) rotBtn.addEventListener("click", () => { rot90 = (rot90 + 90) % 360; processSig(); });
    [cLeft, cRight, cTop, cBottom, cleanRange, darkRange, tiltRange, inkSel, wInput, hInput, dpiSel].forEach((el) => {
      if (el) el.addEventListener("input", processSig);
    });
    if (kbRange) {
      syncRangeBubble(kbRange, kbBubble, " KB");
      kbRange.addEventListener("input", () => setKB(kbRange.value));
    }
    if (kbInput) kbInput.addEventListener("change", () => setKB(kbInput.value));
    if (kbMinus) kbMinus.addEventListener("click", () => setKB((parseInt(kbInput.value, 10) || 18) - 2));
    if (kbPlus) kbPlus.addEventListener("click", () => setKB((parseInt(kbInput.value, 10) || 18) + 2));
    $$(".preset-pill[data-sig]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$(".preset-pill[data-sig]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const p = JSON.parse(btn.dataset.sig);
        presetSlug = p.slug || "signature";
        minKB = p.minKB || 0;
        if (wInput) wInput.value = p.w || "";
        if (hInput) hInput.value = p.h || "";
        if (dpiSel) dpiSel.value = String(p.dpi || 200);
        setKB(p.kb || 18);
      });
    });
    if (resizeBtn) resizeBtn.addEventListener("click", () => curImg ? processSig() : fileInput && fileInput.click());
    if (dlBtn) dlBtn.addEventListener("click", () => curBlob && triggerDownload(curBlob, `${presetSlug}-${Math.round(curBlob.size / 1000)}kb.jpg`));
  }

  // ---------- Tool 3: Name & Date Strip Generator ----------
  function initNameDateTool() {
    const fileInput = $("#fileInput"), sampleBtn = $("#sampleBtn"), changeBtn = $("#changePhotoBtn");
    const dropzone = $("#dropzone"), loadedBar = $("#loadedBar"), loadedThumb = $("#loadedThumb");
    const loadedName = $("#loadedName"), loadedStats = $("#loadedStats");
    const nameEl = $("#ndName"), dateEl = $("#ndDate"), upperEl = $("#ndUpper"), prefixEl = $("#ndPrefix");
    const stripSel = $("#ndStripH"), kbRange = $("#kbRange"), kbInput = $("#kbInput"), kbBubble = $("#kbBubble");
    const outCanvas = $("#ndCanvas"), previewEmpty = $("#previewEmpty");
    const resizeBtn = $("#resizeBtn"), dlBtn = $("#downloadBtn"), dlTitle = $("#dlTitle"), dlSub = $("#dlSub"), dlBadge = $("#dlBadge");

    let curImg = null, curBlob = null;
    const today = new Date();
    const dStr = `${String(today.getDate()).padStart(2, "0")}-${String(today.getMonth() + 1).padStart(2, "0")}-${today.getFullYear()}`;
    if (dateEl && !dateEl.value) dateEl.value = dStr;

    async function render() {
      if (!curImg || !outCanvas) return;
      const w = 600, h = 750;
      const stripRatio = parseFloat(stripSel && stripSel.value) || 0.16;
      const stripH = Math.round(h * stripRatio);
      const photoH = h - stripH;
      outCanvas.width = w; outCanvas.height = h;
      const ctx = outCanvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, w, h);
      const photoCanvas = renderToCanvas(curImg, { width: w, height: photoH, framing: "upper", bg: "#FFFFFF" });
      ctx.drawImage(photoCanvas, 0, 0);
      // Border around strip
      ctx.strokeStyle = "#1E2927"; ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
      ctx.beginPath(); ctx.moveTo(0, photoH); ctx.lineTo(w, photoH); ctx.stroke();

      let nm = (nameEl && nameEl.value.trim()) || "YOUR FULL NAME";
      if (upperEl && upperEl.checked) nm = nm.toUpperCase();
      const dtPrefix = (prefixEl && prefixEl.value) || "DOP: ";
      const dt = (dateEl && dateEl.value.trim()) || dStr;
      ctx.fillStyle = "#111827"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.max(22, Math.round(stripH * 0.31))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(nm, w / 2, photoH + stripH * 0.34, w - 30);
      ctx.font = `700 ${Math.max(18, Math.round(stripH * 0.25))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = "#1F2937";
      ctx.fillText(dtPrefix + dt, w / 2, photoH + stripH * 0.72, w - 30);

      outCanvas.classList.add("show");
      if (previewEmpty) previewEmpty.style.display = "none";

      const targetKB = parseFloat(kbInput && kbInput.value) || 80;
      const res = await compressCanvasToKB(outCanvas, { mime: "image/jpeg", targetKB, fixedDims: true, dpi: 200 });
      curBlob = res.blob;
      if (dlBtn) dlBtn.disabled = false;
      if (dlTitle) dlTitle.textContent = `Download Name+Date JPG (${fmtBytes(curBlob.size)})`;
      if (dlSub) dlSub.textContent = `${w}×${h} px • 200 DPI • White strip stamped`;
      if (dlBadge) dlBadge.textContent = `Ready • ${fmtBytes(curBlob.size)}`;
    }

    async function loadFile(f) {
      if (!f || !f.type.startsWith("image/")) return;
      curImg = await loadImageFromFile(f);
      const u = URL.createObjectURL(f);
      if (loadedThumb) loadedThumb.src = u;
      if (loadedName) loadedName.textContent = f.name;
      if (loadedStats) loadedStats.textContent = `${fmtBytes(f.size)} • ${curImg.naturalWidth}×${curImg.naturalHeight} px`;
      if (loadedBar) loadedBar.classList.add("show");
      if (dropzone) dropzone.style.display = "none";
      render();
    }

    if (fileInput) fileInput.addEventListener("change", (e) => loadFile(e.target.files[0]));
    if (changeBtn) changeBtn.addEventListener("click", () => fileInput && fileInput.click());
    if (sampleBtn) sampleBtn.addEventListener("click", async () => loadFile(await makeSamplePortrait()));
    [nameEl, dateEl, upperEl, prefixEl, stripSel].forEach((el) => el && el.addEventListener("input", render));
    if (kbRange) {
      syncRangeBubble(kbRange, kbBubble, " KB");
      kbRange.addEventListener("input", () => { kbInput.value = kbRange.value; syncRangeBubble(kbRange, kbBubble, " KB"); render(); });
    }
    if (kbInput) kbInput.addEventListener("change", () => { kbRange.value = kbInput.value; syncRangeBubble(kbRange, kbBubble, " KB"); render(); });
    if (resizeBtn) resizeBtn.addEventListener("click", () => curImg ? render() : fileInput && fileInput.click());
    if (dlBtn) dlBtn.addEventListener("click", () => curBlob && triggerDownload(curBlob, `photo-name-date-${Math.round(curBlob.size / 1000)}kb.jpg`));
  }

  // ---------- Tool 4: Printable Passport Photo Sheet Maker (4x6 / A4) ----------
  function initSheetTool() {
    const fileInput = $("#fileInput"), sampleBtn = $("#sampleBtn"), changeBtn = $("#changePhotoBtn");
    const dropzone = $("#dropzone"), loadedBar = $("#loadedBar"), loadedThumb = $("#loadedThumb");
    const loadedName = $("#loadedName"), loadedStats = $("#loadedStats");
    const paperSel = $("#paperSel"), countSel = $("#countSel"), sizeSel = $("#tileSizeSel"), cutChk = $("#cutLines");
    const outCanvas = $("#sheetCanvas"), previewEmpty = $("#previewEmpty");
    const resizeBtn = $("#resizeBtn"), dlBtn = $("#downloadBtn"), dlTitle = $("#dlTitle"), dlSub = $("#dlSub"), dlBadge = $("#dlBadge");

    let curImg = null, curBlob = null;

    async function render() {
      if (!curImg || !outCanvas) return;
      const paper = (paperSel && paperSel.value) || "4x6";
      const W = paper === "a4" ? 2480 : 1800; // landscape 6x4 in @ 300 DPI or A4 portrait
      const H = paper === "a4" ? 3508 : 1200;
      const copies = parseInt(countSel && countSel.value, 10) || 8;
      const tSize = (sizeSel && sizeSel.value) || "35x45";
      // Pixels at 300 DPI
      let pw = 413, ph = 531;
      if (tSize === "2x2") { pw = 600; ph = 600; }
      else if (tSize === "3x4") { pw = 354; ph = 472; }

      outCanvas.width = W; outCanvas.height = H;
      const ctx = outCanvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, W, H);

      const cols = Math.min(copies, Math.max(1, Math.floor((W - 60) / (pw + 24))));
      const rows = Math.ceil(copies / cols);
      const gapX = 24, gapY = 24;
      const usedW = cols * pw + (cols - 1) * gapX;
      const usedH = rows * ph + (rows - 1) * gapY;
      // Scale slightly if grid overflows paper
      let scale = 1;
      if (usedW > W - 60 || usedH > H - 60) {
        scale = Math.min((W - 60) / usedW, (H - 60) / usedH);
      }
      const dpw = Math.round(pw * scale), dph = Math.round(ph * scale);
      const dgX = Math.round(gapX * scale), dgY = Math.round(gapY * scale);
      const startX = Math.round((W - (cols * dpw + (cols - 1) * dgX)) / 2);
      const startY = Math.round((H - (rows * dph + (rows - 1) * dgY)) / 2);

      const tile = renderToCanvas(curImg, { width: dpw, height: dph, framing: "upper", bg: "#FFFFFF" });
      let drawn = 0;
      for (let r = 0; r < rows && drawn < copies; r++) {
        for (let c = 0; c < cols && drawn < copies; c++) {
          const x = startX + c * (dpw + dgX);
          const y = startY + r * (dph + dgY);
          ctx.drawImage(tile, x, y);
          if (cutChk && cutChk.checked) {
            ctx.save();
            ctx.strokeStyle = "#94A3B8";
            ctx.lineWidth = 2;
            ctx.setLineDash([8, 6]);
            ctx.strokeRect(x, y, dpw, dph);
            ctx.restore();
          }
          drawn++;
        }
      }
      outCanvas.classList.add("show");
      if (previewEmpty) previewEmpty.style.display = "none";

      let blob = await canvasToBlob(outCanvas, "image/jpeg", 0.94);
      blob = await stampJpegDpi(blob, 300);
      curBlob = blob;
      if (dlBtn) dlBtn.disabled = false;
      if (dlTitle) dlTitle.textContent = `Download ${paper.toUpperCase()} Print Sheet (${fmtBytes(blob.size)})`;
      if (dlSub) dlSub.textContent = `${copies} copies • ${W}×${H} px • 300 DPI print-ready`;
      if (dlBadge) dlBadge.textContent = "Ready • 300 DPI";
    }

    async function loadFile(f) {
      if (!f || !f.type.startsWith("image/")) return;
      curImg = await loadImageFromFile(f);
      const u = URL.createObjectURL(f);
      if (loadedThumb) loadedThumb.src = u;
      if (loadedName) loadedName.textContent = f.name;
      if (loadedStats) loadedStats.textContent = `${fmtBytes(f.size)} • ${curImg.naturalWidth}×${curImg.naturalHeight} px`;
      if (loadedBar) loadedBar.classList.add("show");
      if (dropzone) dropzone.style.display = "none";
      render();
    }

    if (fileInput) fileInput.addEventListener("change", (e) => loadFile(e.target.files[0]));
    if (changeBtn) changeBtn.addEventListener("click", () => fileInput && fileInput.click());
    if (sampleBtn) sampleBtn.addEventListener("click", async () => loadFile(await makeSamplePortrait()));
    [paperSel, countSel, sizeSel, cutChk].forEach((el) => el && el.addEventListener("change", render));
    if (resizeBtn) resizeBtn.addEventListener("click", () => curImg ? render() : fileInput && fileInput.click());
    if (dlBtn) dlBtn.addEventListener("click", () => curBlob && triggerDownload(curBlob, `quickkb-passport-sheet-${paperSel.value}-${countSel.value}up.jpg`));
  }

  // ---------- Tool 5: Portal Photo Checker & Auto-Fixer ----------
  function initCheckerTool() {
    const fileInput = $("#fileInput"), sampleBtn = $("#sampleBtn");
    const ruleSel = $("#ruleSel"), checkList = $("#checkList");
    const previewImg = $("#checkerPreview"), previewEmpty = $("#previewEmpty");
    const fixBtn = $("#downloadBtn"), dlTitle = $("#dlTitle"), dlSub = $("#dlSub"), dlBadge = $("#dlBadge");
    let curImg = null, curFile = null, fixedBlob = null, fixedName = "fixed-photo.jpg";

    const RULES = {
      india_passport: { label: "India Passport Seva", w: 630, h: 810, minKB: 10, maxKB: 250, dpi: 300, fmt: "image/jpeg" },
      us_visa: { label: "US Visa (DS-160)", w: 600, h: 600, minKB: 10, maxKB: 240, dpi: 300, fmt: "image/jpeg" },
      pan_nsdl_photo: { label: "PAN NSDL Photo", w: 197, h: 276, minKB: 5, maxKB: 50, dpi: 200, fmt: "image/jpeg" },
      pan_uti_photo: { label: "PAN UTIITSL Photo", w: 213, h: 213, minKB: 5, maxKB: 30, dpi: 300, fmt: "image/jpeg" },
      ibps_photo: { label: "IBPS / SBI Photo", w: 200, h: 230, minKB: 20, maxKB: 50, dpi: 200, fmt: "image/jpeg" },
      ibps_sign: { label: "IBPS / SSC Signature", w: 140, h: 60, minKB: 10, maxKB: 20, dpi: 200, fmt: "image/jpeg" },
      rrb_sign: { label: "RRB Railway Signature", w: 140, h: 60, minKB: 30, maxKB: 49, dpi: 200, fmt: "image/jpeg" },
      uk_visa: { label: "UK Passport / UKVI", w: 600, h: 750, minKB: 50, maxKB: 6000, dpi: 300, fmt: "image/jpeg" }
    };

    async function runCheck() {
      if (!curImg || !curFile || !checkList) return;
      const r = RULES[ruleSel.value] || RULES.india_passport;
      const kb = curFile.size / 1000;
      const actualDpi = await readJpegDpi(curFile);
      const fmtOk = curFile.type === r.fmt;
      const kbOk = kb >= r.minKB && kb <= r.maxKB;
      const dimOk = curImg.naturalWidth === r.w && curImg.naturalHeight === r.h;
      const dpiOk = !actualDpi ? false : actualDpi >= r.dpi;

      const row = (state, title, detail) =>
        `<div class="check-row ${state}"><span>${title}</span><span>${detail}</span></div>`;

      checkList.innerHTML =
        row(fmtOk ? "pass" : "fail", "File Format", `${curFile.type.replace("image/", "").toUpperCase()} (need JPG)`) +
        row(kbOk ? "pass" : "fail", "File Size (KB)", `${kb.toFixed(1)} KB (need ${r.minKB}–${r.maxKB} KB)`) +
        row(dimOk ? "pass" : "fail", "Dimensions (px)", `${curImg.naturalWidth}×${curImg.naturalHeight} (need ${r.w}×${r.h})`) +
        row(dpiOk ? "pass" : "warn", "JPEG DPI Header", `${actualDpi ? actualDpi + " DPI" : "Not set"} (target ${r.dpi} DPI)`);

      // Pre-compute Auto-Fix file!
      const c = renderToCanvas(curImg, { width: r.w, height: r.h, framing: "upper", bg: "#FFFFFF" });
      const res = await compressCanvasToKB(c, { mime: "image/jpeg", targetKB: Math.min(r.maxKB, Math.max(r.minKB + 4, r.maxKB * 0.85)), fixedDims: true, dpi: r.dpi, minKB: r.minKB });
      fixedBlob = res.blob;
      fixedName = `${ruleSel.value}-fixed-${Math.round(fixedBlob.size / 1000)}kb.jpg`;
      if (fixBtn) fixBtn.disabled = false;
      if (dlTitle) dlTitle.textContent = `Auto-Fix & Download (${fmtBytes(fixedBlob.size)})`;
      if (dlSub) dlSub.textContent = `${r.w}×${r.h} px • ${r.dpi} DPI • Decimal-safe JPG`;
      if (dlBadge) dlBadge.textContent = "Ready • Fixed";
    }

    async function loadFile(f) {
      if (!f || !f.type.startsWith("image/")) return;
      curFile = f; curImg = await loadImageFromFile(f);
      if (previewImg) { previewImg.src = URL.createObjectURL(f); previewImg.classList.add("show"); }
      if (previewEmpty) previewEmpty.style.display = "none";
      runCheck();
    }

    if (fileInput) fileInput.addEventListener("change", (e) => loadFile(e.target.files[0]));
    if (sampleBtn) sampleBtn.addEventListener("click", async () => loadFile(await makeSamplePortrait()));
    if (ruleSel) ruleSel.addEventListener("change", runCheck);
    if (fixBtn) fixBtn.addEventListener("click", () => fixedBlob && triggerDownload(fixedBlob, fixedName));
  }

  // ---------- Boot ----------
  document.addEventListener("DOMContentLoaded", () => {
    initGlobalUI();
    const tool = document.body.dataset.tool || "";
    if (tool === "resizer" || tool === "pan" || tool === "exam" || tool === "converter") initResizerTool(tool);
    else if (tool === "signature") initSignatureTool();
    else if (tool === "namedate") initNameDateTool();
    else if (tool === "sheet") initSheetTool();
    else if (tool === "checker") initCheckerTool();
  });
})();
