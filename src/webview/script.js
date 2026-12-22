const vscode = acquireVsCodeApi();

// Get handles to webview elements
const canvasNode = document.getElementById('canvas-area');
const canvasContainerNode = canvasNode.parentElement;

const infoPanelNode = document.getElementById('info-panel');
const typeNode = document.getElementById('type');
const widthNode = document.getElementById('width');
const heightNode = document.getElementById('height');
const scaleNode = document.getElementById('scale');

const colorXNode = document.getElementById('color-x');
const colorYNode = document.getElementById('color-y');
const colorRNode = document.getElementById('color-r');
const colorGNode = document.getElementById('color-g');
const colorBNode = document.getElementById('color-b');
const colorBoxNode = document.getElementById('color-box');

const sizingButtonNodes = document.querySelectorAll('.sizing-btn');
const wideButtonNodes = document.querySelectorAll('.wide-btn');

// State
let state = {
  scale: 1.0,
  width: 1,
  height: 1,
  rgbaData: null,
  imageBitmap: null,
  imageType: '',
  saveFilename: '',
  isDraggingMouse: false,
  lastMousePos: {
    x: 0,
    y: 0
  }
};

let settings = {
  backgroundColor: '#ec5340',
  buttonColor: '#dd4535',
  defaultScale: 1.0,
  autoScalingMode: false,
  uiPosition: 'left',
  hideInfoPanel: false
};

// Utility functions
const debounce = (func, delay) => {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => func(...args), delay);
  };
};

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

// Fast zero-allocation Netpbm (P1-P6) parser directly into RGBA Uint8ClampedArray
const parseNetpbmFast = (bytes) => {
  let pos = 0;
  const len = bytes.length;

  const skipWhitespaceAndComments = () => {
    while (pos < len) {
      const b = bytes[pos];
      if (b === 35) { // '#' comment
        while (pos < len && bytes[pos] !== 10 && bytes[pos] !== 13) {
          pos++;
        }
      } else if (b <= 32) { // whitespace
        pos++;
      } else {
        break;
      }
    }
  };

  const nextToken = () => {
    skipWhitespaceAndComments();
    const start = pos;
    while (pos < len && bytes[pos] > 32 && bytes[pos] !== 35) {
      pos++;
    }
    return String.fromCharCode(...bytes.subarray(start, pos));
  };

  const nextInt = () => {
    skipWhitespaceAndComments();
    let val = 0;
    while (pos < len) {
      const d = bytes[pos] - 48;
      if (d < 0 || d > 9) break;
      val = val * 10 + d;
      pos++;
    }
    return val;
  };

  const magic = nextToken();
  const width = nextInt();
  const height = nextInt();
  const isBitmap = magic === 'P1' || magic === 'P4';
  const maxVal = isBitmap ? 1 : nextInt();
  const scale255 = maxVal === 255 ? 1 : 255 / maxVal;

  const totalPixels = width * height;
  const rgba = new Uint8ClampedArray(totalPixels * 4);

  if (magic === 'P3') {
    for (let i = 0; i < totalPixels; i++) {
      const o = i * 4;
      rgba[o] = nextInt() * scale255;
      rgba[o + 1] = nextInt() * scale255;
      rgba[o + 2] = nextInt() * scale255;
      rgba[o + 3] = 255;
    }
  } else if (magic === 'P6') {
    pos++; // skip single delimiter byte after maxVal
    if (maxVal <= 255) {
      for (let i = 0; i < totalPixels; i++) {
        const o = i * 4;
        const s = pos + i * 3;
        rgba[o] = bytes[s] * scale255;
        rgba[o + 1] = bytes[s + 1] * scale255;
        rgba[o + 2] = bytes[s + 2] * scale255;
        rgba[o + 3] = 255;
      }
    } else {
      // 16-bit big-endian P6
      for (let i = 0; i < totalPixels; i++) {
        const o = i * 4;
        const s = pos + i * 6;
        const r = (bytes[s] << 8) | bytes[s + 1];
        const g = (bytes[s + 2] << 8) | bytes[s + 3];
        const b = (bytes[s + 4] << 8) | bytes[s + 5];
        rgba[o] = r * scale255;
        rgba[o + 1] = g * scale255;
        rgba[o + 2] = b * scale255;
        rgba[o + 3] = 255;
      }
    }
  } else if (magic === 'P2') {
    for (let i = 0; i < totalPixels; i++) {
      const o = i * 4;
      const v = nextInt() * scale255;
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  } else if (magic === 'P5') {
    pos++;
    if (maxVal <= 255) {
      for (let i = 0; i < totalPixels; i++) {
        const o = i * 4;
        const v = bytes[pos + i] * scale255;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
    } else {
      for (let i = 0; i < totalPixels; i++) {
        const o = i * 4;
        const s = pos + i * 2;
        const v = ((bytes[s] << 8) | bytes[s + 1]) * scale255;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
    }
  } else if (magic === 'P1') {
    for (let i = 0; i < totalPixels; i++) {
      skipWhitespaceAndComments();
      const bit = bytes[pos++] === 49 ? 0 : 255; // '1' is black in PBM
      const o = i * 4;
      rgba[o] = bit;
      rgba[o + 1] = bit;
      rgba[o + 2] = bit;
      rgba[o + 3] = 255;
    }
  } else if (magic === 'P4') {
    pos++;
    const rowBytes = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      const rowOffset = pos + y * rowBytes;
      for (let x = 0; x < width; x++) {
        const byteVal = bytes[rowOffset + (x >> 3)];
        const bit = (byteVal >> (7 - (x & 7))) & 1;
        const v = bit ? 0 : 255;
        const o = (y * width + x) * 4;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
    }
  }

  return { width, height, imgType: magic, rgba };
};

// Render the GPU-backed ImageBitmap to the canvas
const renderScaledImage = (targetCanvas, scale, headless) => {
  if (!state.imageBitmap) return;

  const dpr = window.devicePixelRatio || 1;
  if (headless) scale = 1.0;

  const effectiveScale = headless ? 1.0 : scale * dpr;
  const targetW = Math.max(1, Math.round(state.width * effectiveScale));
  const targetH = Math.max(1, Math.round(state.height * effectiveScale));

  targetCanvas.width = targetW;
  targetCanvas.height = targetH;
  targetCanvas.style.width = (state.width * scale) + 'px';
  targetCanvas.style.height = (state.height * scale) + 'px';

  const ctx = targetCanvas.getContext('2d');
  ctx.setTransform(effectiveScale, 0, 0, effectiveScale, 0, 0);
  // Crisp nearest-neighbor when zoomed in; smooth GPU filtering when zoomed out
  ctx.imageSmoothingEnabled = effectiveScale < 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.imageBitmap, 0, 0);
};

// Apply extension settings
const applyExtensionSettings = () => {
  infoPanelNode.style.backgroundColor = settings.backgroundColor;
  infoPanelNode.style.setProperty(settings.uiPosition, '20px');

  state.scale = settings.defaultScale;
  if (settings.autoScalingMode && state.width > 1) {
    const html = document.getElementsByTagName('html')[0];
    const alpha = 0.05;
    const autoScale = Math.min(html.clientWidth / state.width, html.clientHeight / state.height) * (1 - alpha);
    state.scale = 2 ** Math.floor(Math.log2(autoScale));
  }

  sizingButtonNodes.forEach(node => {
    node.style.backgroundColor = settings.buttonColor;
  });
  wideButtonNodes.forEach(node => {
    node.style.backgroundColor = settings.buttonColor;
  });

  if (settings.hideInfoPanel) {
    infoPanelNode.style.setProperty('display', 'none');
  } else {
    infoPanelNode.style.removeProperty('display');
  }
};

// Update UI
const updateUI = () => {
  typeNode.innerHTML = `Type: ${state.imageType}`;
  widthNode.innerHTML = `Width: ${state.width}px`;
  heightNode.innerHTML = `Height: ${state.height}px`;
  scaleNode.innerHTML = `Scale: ${String(state.scale * 100)}%`;
};

// Scale the image
const scaleImage = (factor) => {
  state.scale *= factor;
  if (factor === -1) {
    state.scale = 1.0;
  }

  renderScaledImage(canvasNode, state.scale, false);
  updateUI();
};

// Save the image
const savePNGImage = () => {
  const saveLink = document.createElement('a');
  const saveCanvas = document.createElement('canvas');
  renderScaledImage(saveCanvas, 1.0, true);

  saveLink.href = saveCanvas.toDataURL();
  saveLink.download = state.saveFilename;
  saveLink.click();
};

// Copy image to clipboard
const copyImage = () => {
  canvasNode.toBlob((blob) => {
    try {
      navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob })
      ]);
    } catch (error) {
      console.error(error);
    }
  });
};

// Panel drag handlers
let panelDrag = { active: false, offsetX: 0, offsetY: 0 };

const onPanelMouseDown = (e) => {
  if (e.target.closest('.sizing-btn') || e.target.closest('.wide-btn')) {
    return;
  }
  panelDrag.active = true;
  panelDrag.offsetX = e.clientX - infoPanelNode.getBoundingClientRect().left;
  panelDrag.offsetY = e.clientY - infoPanelNode.getBoundingClientRect().top;
  e.preventDefault();
};

const onPanelMouseMove = (e) => {
  if (!panelDrag.active) return;
  infoPanelNode.style.left = (e.clientX - panelDrag.offsetX) + 'px';
  infoPanelNode.style.top = (e.clientY - panelDrag.offsetY) + 'px';
  infoPanelNode.style.right = 'auto';
  infoPanelNode.style.margin = '0';
};

const onPanelMouseUp = () => {
  panelDrag.active = false;
};

// Mouse event handlers
const onMouseDown = (e) => {
  state.lastMousePos.x = e.clientX;
  state.lastMousePos.y = e.clientY;
  state.isDraggingMouse = true;
  canvasContainerNode.style.cursor = 'grabbing';
};

const onMouseMove = (e) => {
  if (state.isDraggingMouse) {
    canvasContainerNode.style.cursor = 'grabbing';

    const dx = state.lastMousePos.x - e.clientX;
    const dy = state.lastMousePos.y - e.clientY;

    canvasContainerNode.scrollLeft += dx;
    canvasContainerNode.scrollTop += dy;

    state.lastMousePos.x = e.clientX;
    state.lastMousePos.y = e.clientY;
  }

  if (!state.rgbaData) return;

  const boundingRect = canvasNode.getBoundingClientRect();
  const canvasSpaceX = clamp(e.clientX - boundingRect.left, 0, boundingRect.width - 1);
  const canvasSpaceY = clamp(e.clientY - boundingRect.top, 0, boundingRect.height - 1);

  const imageSpaceX = clamp(Math.floor(canvasSpaceX / state.scale), 0, state.width - 1);
  const imageSpaceY = clamp(Math.floor(canvasSpaceY / state.scale), 0, state.height - 1);

  colorXNode.innerHTML = 'X: ' + imageSpaceX;
  colorYNode.innerHTML = 'Y: ' + imageSpaceY;

  const idx = (imageSpaceY * state.width + imageSpaceX) * 4;
  const r = state.rgbaData[idx];
  const g = state.rgbaData[idx + 1];
  const b = state.rgbaData[idx + 2];

  colorRNode.innerHTML = 'R: ' + (r / 255.0).toFixed(4) + ' (' + r + ')';
  colorGNode.innerHTML = 'G: ' + (g / 255.0).toFixed(4) + ' (' + g + ')';
  colorBNode.innerHTML = 'B: ' + (b / 255.0).toFixed(4) + ' (' + b + ')';
  colorBoxNode.style.backgroundColor = 'rgb(' + r + ', ' + g + ', ' + b + ')';
};

const onMouseUp = () => {
  canvasContainerNode.style.cursor = 'grab';
  state.isDraggingMouse = false;
};

const loadAndRenderFromUri = async (uri, saveFilename) => {
  console.time('total-webview-load-and-render');
  const sep = uri.includes('?') ? '&' : '?';
  const response = await fetch(uri + sep + 't=' + Date.now());
  const bytes = new Uint8Array(await response.arrayBuffer());

  const parsed = parseNetpbmFast(bytes);
  state.width = parsed.width;
  state.height = parsed.height;
  state.rgbaData = parsed.rgba;
  state.imageType = parsed.imgType;
  state.saveFilename = saveFilename;

  if (state.imageBitmap) state.imageBitmap.close();
  state.imageBitmap = await createImageBitmap(
    new ImageData(state.rgbaData, state.width, state.height)
  );

  applyExtensionSettings();
  renderScaledImage(canvasNode, state.scale, false);
  updateUI();
  console.timeEnd('total-webview-load-and-render');
};

// Register the message handler(s)
const registerMessageHandlers = () => {
  window.addEventListener('message', async (event) => {
    const message = event.data;
    switch (message.type) {
      case 'image-uri-push':
        await loadAndRenderFromUri(
          message.payload.uri,
          message.payload.saveFilename
        );
        break;
      case 'extension-settings-push':
        settings = message.payload.settings;
        applyExtensionSettings();
        renderScaledImage(canvasNode, state.scale, false);
        updateUI();
        break;
    }
  });
  // Scroll wheel zoom
  window.addEventListener('wheel', debounce((e) => {
    e.preventDefault();
    if (!e.ctrlKey || settings.hideInfoPanel) {
      return;
    }
    if (e.deltaY < 0) {
      scaleImage(2.0);
    } else {
      scaleImage(0.5);
    }
  }, 20));
  // Mouse handlers
  canvasContainerNode.onmousedown = onMouseDown;
  canvasContainerNode.onmousemove = onMouseMove;
  canvasContainerNode.onmouseup = onMouseUp;
  canvasContainerNode.onmouseout = onMouseUp;
  // Panel drag handlers
  infoPanelNode.addEventListener('mousedown', onPanelMouseDown);
  window.addEventListener('mousemove', onPanelMouseMove);
  window.addEventListener('mouseup', onPanelMouseUp);
};
const loadExtensionSettings = () => {
  vscode.postMessage({ type: 'extension-settings-fetch' });
};
const loadImageData = () => {
  vscode.postMessage({ type: 'image-fetch' });
};
const init = () => {
  registerMessageHandlers();
  loadImageData();
  loadExtensionSettings();
};
init();