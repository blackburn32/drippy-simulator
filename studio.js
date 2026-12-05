import { createEngine } from "./engine.js?v=40";
import { flowPoint } from "./flow.js?v=3";
import { isFluidPattern, isSeedPattern, liquidDefaults, LAVA_PATTERN, PHOTO_PATTERN, RELEASE_STROKE } from "./lava.js?v=40";
import { themes, shownPalette, linearPalette, readSetup, setupURL, hostedImageURL, photoColorCounts } from "./setup.js?v=3";
import { photoPigments, readPhoto } from "./photo.js?v=2";

const tools = {
  drop: { mode: 5, help: "Hold or drag to keep adding ink from the selected swatch." },
  smudge: { mode: 6, help: "Drag through the ink to pull it into veins." },
  swirl: { mode: 7, help: "Hold in place or drag across the canvas to swirl the ink." },
  comb: { mode: 8, help: "Drag through the ink to rake several grooves at once." },
};

const canvas = document.querySelector("#marble");
const toolbox = document.querySelector("#toolbox-panel");
const toolboxToggle = document.querySelector("#toolbox-toggle");
const tabs = Array.from(toolbox.querySelectorAll('[role="tab"]'));
const exportButton = document.querySelector("#export");
const undoButton = document.querySelector("#undo");
const motionButton = document.querySelector("#motion");
const inkInput = document.querySelector("#ink-color");
const monochromeButton = document.querySelector("#monochrome");
const shuffleButton = document.querySelector("#shuffle");
const help = document.querySelector("#canvas-help");
const cursor = document.querySelector("#cursor");
const notice = document.querySelector("#notice");
const error = document.querySelector("#error");
const toolButtons = Array.from(document.querySelectorAll("[data-tool]"));
const patternButtons = Array.from(document.querySelectorAll("[data-pattern]"));
const photoButton = document.querySelector("#photo-preset");
const photoFile = document.querySelector("#photo-file");
const photoFileButton = document.querySelector("#photo-file-button");
const photoURLToggle = document.querySelector("#photo-url-toggle");
const photoForm = document.querySelector("#photo-url-form");
const photoURLInput = document.querySelector("#photo-url");
const photoStatus = document.querySelector("#photo-status");
const photoColorCount = document.querySelector("#photo-color-count");
const canvasTab = document.querySelector("#tab-canvas");
const lavaButton = document.querySelector(`[data-pattern="${LAVA_PATTERN}"]`);
const lavaPreview = lavaButton.querySelector("canvas");
const size = document.querySelector("#size");
const currentPanel = document.querySelector("#current-controls");
const currentButtons = Array.from(currentPanel.querySelectorAll("[data-current]"));
const currentStrength = document.querySelector("#current-strength");
const currentReverse = document.querySelector("#current-reverse");
const currentParameters = document.querySelector("#current-parameters");
const viscosity = document.querySelector("#viscosity");
const resetLiquid = document.querySelector("#reset-liquid");
const palette = document.querySelector("#palette");
const history = [];
const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4 || (navigator.deviceMemory ?? 8) <= 4;
const resolution = lowPower ? 768 : 1200;
const historyLimit = lowPower ? 6 : 8;
const presetSeed = 17;
const lavaCurrent = { pattern: 2, intensity: 45, reversed: false };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const previewInterval = 1000 / 15;
const siteRoot = new URL("./", import.meta.url);
const initial = readSetup(new URL(location.href), !reducedMotion.matches);
let urlUpdateQueued = false;

let normalColors = initial.colors;
let monochrome = initial.mono !== 0;
let inverted = initial.mono === 2;
let colors = normalColors;
let pigmentColors;
let presetPigmentColors;
let selectedInk = initial.ink;
let selectedTool = initial.brush;
let selectedPattern = initial.pattern;
let lastPreset = selectedPattern;
let photo;
let photoRequest;
let linkedPhoto = initial.image;
let theme = initial.theme;
let engine;
let previewEngine;
let previewsDirty = true;
let previewFrame = 0;
let lastPreview = 0;
let previewAge = 0;
let activeStroke;
let settling;
let frame = 0;
let playing = initial.playing;
let flowTime = 0;
const flowAmount = 0.65;
const brushStrength = 0.58;
const heldBrushCadence = 48;
let currentPattern = initial.current;
let reversedCurrent = initial.reversed;
let currentBeforeLava = selectedPattern === LAVA_PATTERN ? { pattern: 0, intensity: 45, reversed: false } : undefined;
let lastAnimation = 0;
let cursorPoint;
let keyboardPoint = [0.5, 0.5];
const pending = [];
size.value = initial.size;
currentStrength.value = initial.intensity;
viscosity.value = initial.viscosity;
photoColorCount.value = initial.photoColors?.length ?? photoColorCounts[0];

function updateSetupURL() {
  if (urlUpdateQueued) return;
  urlUpdateQueued = true;
  queueMicrotask(() => {
    urlUpdateQueued = false;
    if (photoRequest?.startup) return;
    const current = readCurrent();
    const selectedPhoto = selectedPattern === PHOTO_PATTERN ? photo : undefined;
    const url = setupURL(siteRoot, {
      pattern: lastPreset, theme, colors: normalColors, mono: monochrome ? (inverted ? 2 : 1) : 0,
      image: selectedPhoto?.url ?? linkedPhoto, photoColors: selectedPhoto?.colors,
      brush: selectedTool, ink: selectedInk, size: Number(size.value), viscosity: Number(viscosity.value),
      current: current.pattern, intensity: current.intensity, reversed: current.reversed, playing,
    });
    if (url.href !== location.href) window.history.replaceState(null, "", url);
  });
}

const swatches = Array.from({ length: photoColorCounts.at(-1) }, (_, index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "swatch";
  button.addEventListener("click", () => selectInk(index));
  palette.append(button);
  return button;
});

function selectInk(index) {
  selectedInk = index;
  inkInput.value = colors[index];
  swatches.forEach((button, i) => button.setAttribute("aria-pressed", i === index));
  updateSetupURL();
}

function updatePalette() {
  colors = shownPalette(editablePalette(), monochrome ? (inverted ? 2 : 1) : 0);
  const count = selectedPattern === PHOTO_PATTERN ? colors.length : 5;
  monochromeButton.setAttribute("aria-pressed", monochrome);
  inkInput.disabled = monochrome;
  const shuffleLabel = monochrome ? "Invert black and white" : "Shuffle palette";
  shuffleButton.title = shuffleLabel;
  shuffleButton.setAttribute("aria-label", shuffleLabel);
  shuffleButton.querySelector("use").setAttribute("href", monochrome ? "#icon-reverse" : "#icon-shuffle");
  swatches.forEach((swatch, index) => {
    swatch.hidden = index >= count;
    if (swatch.hidden) return;
    const color = colors[index];
    swatch.style.setProperty("--ink", color);
    swatch.setAttribute("aria-label", `Ink ${index + 1}, ${color}`);
  });
  selectInk(Math.min(selectedInk, count - 1));
  pigmentColors = linearPalette(colors);
  presetPigmentColors = selectedPattern === PHOTO_PATTERN
    ? linearPalette(shownPalette(normalColors, monochrome ? (inverted ? 2 : 1) : 0)) : pigmentColors;
  document.documentElement.style.setProperty("--ink-1", colors[0]);
  invalidatePreviews();
  schedule();
}

function editablePalette() {
  return selectedPattern === PHOTO_PATTERN ? photo.colors : normalColors;
}

function selectTool(name) {
  selectedTool = name;
  toolButtons.forEach(button => button.setAttribute("aria-pressed", button.dataset.tool === name));
  help.textContent = tools[name].help;
  updateSetupURL();
}

function usesFluid() {
  return engine?.supportsLava && isFluidPattern(selectedPattern);
}

function showPattern(pattern) {
  const paletteChanged = selectedPattern === PHOTO_PATTERN || pattern === PHOTO_PATTERN;
  selectedPattern = pattern;
  if (pattern !== PHOTO_PATTERN) lastPreset = pattern;
  patternButtons.forEach(button => button.setAttribute("aria-pressed", Number(button.dataset.pattern) === pattern));
  photoButton.hidden = !photo;
  photoButton.setAttribute("aria-pressed", pattern === PHOTO_PATTERN);
  if (paletteChanged) updatePalette();
  showLiquidSettings();
  currentPanel.hidden = !usesFluid();
  updateSetupURL();
}

function reflectRange(control) {
  const fill = (Number(control.value) - Number(control.min)) / (Number(control.max) - Number(control.min));
  control.style.setProperty("--value", `${fill * 100}%`);
  document.querySelector(`#${control.id}-value`).value = `${control.value}%`;
}

function showLiquidSettings() {
  viscosity.disabled = resetLiquid.disabled = !usesFluid();
  if (viscosity.disabled) return;
  reflectRange(viscosity);
  engine.configureLiquid({ ...liquidDefaults[selectedPattern], viscosity: Number(viscosity.value) });
  updateSetupURL();
}

function saveArtwork(motion) {
  if (history.length === historyLimit) engine.recycle(history.shift().image);
  history.push({ image: engine.snapshot(), pattern: selectedPattern, motion, photo, lastPreset });
  undoButton.disabled = false;
}

function undo() {
  if (!engine || !history.length) return;
  cancelPhotoRequest();
  finishStroke();
  settling = undefined;
  flush();
  const previous = history.pop();
  engine.restore(previous.image);
  photo = previous.photo;
  lastPreset = previous.lastPreset;
  showPattern(previous.pattern);
  showPhotoStatus();
  if (previous.motion) {
    currentBeforeLava = previous.motion.beforeLava;
    setCurrent(previous.motion.current);
  }
  render();
  schedule();
  undoButton.disabled = !history.length;
  notice.textContent = "Undid last artwork change.";
}

function schedule() {
  if (engine && !frame) frame = requestAnimationFrame(animate);
}

function repeatsWhileHeld(stroke) {
  return stroke?.mode === 5 || stroke?.mode === 7;
}

function pulseBrush(now) {
  const stroke = activeStroke;
  if (!repeatsWhileHeld(stroke)) return;
  const elapsed = Math.min(now - stroke.lastPulse, 55);
  if (elapsed < (lowPower ? 28 : 15)) return;
  stroke.lastPulse = now;
  stroke.holdTime += elapsed / 1000;
  if (stroke.mode === 5) {
    // The added ink spreads into the filled tray as the hold continues.
    const spread = 1 + 1.1 * (1 - Math.exp(-stroke.holdTime / 1.8));
    stamp(stroke, stroke.point, [0, 0], 1, stroke.radius * spread);
  } else {
    stamp(stroke, stroke.point, [0, 0], 0.55 * elapsed / heldBrushCadence);
  }
}

function flush(seconds = 0) {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (!engine) return;
  for (const stamp of pending) engine.brush(...stamp);
  if (!playing && pending.some(([mode]) => mode === 6 || mode === 7)) engine.settleBrush();
  pending.length = 0;
  if (playing && seconds) engine.advance(seconds, flowAmount);
  render();
  if ((playing && engine.moving) || settling || repeatsWhileHeld(activeStroke)) schedule();
}

function render() {
  engine.render(pigmentColors, flowTime, flowAmount);
}

function animate(now) {
  frame = 0;
  const elapsed = now - lastAnimation;
  const dragging = activeStroke && activeStroke.point !== activeStroke.last;
  const brushing = dragging || repeatsWhileHeld(activeStroke) || pending.length > 0;
  if (!brushing && (playing || settling) && elapsed < (lowPower ? 40 : 30)) {
    schedule();
    return;
  }
  const seconds = lastAnimation ? Math.min(elapsed, 55) * 0.001 : 0;
  if (playing && !usesFluid()) {
    flowTime = (flowTime + seconds) % (200 * Math.PI);
  }
  lastAnimation = now;
  if (dragging) continueStroke(activeStroke.point, now);
  pulseBrush(now);
  if (settling) {
    const { stroke, direction, remaining } = settling;
    const travel = (1 - remaining / 12) * 1.8;
    const point = [stroke.last[0] + direction[0] * 0.75 * travel, stroke.last[1] + direction[1] * travel];
    enqueueStamp(stroke, point, direction, 0.26 * (remaining / 12) ** 2);
    if (--settling.remaining === 0) settling = undefined;
  }
  flush(seconds);
}

function settings() {
  return {
    mode: tools[selectedTool].mode,
    radius: 0.019 + Number(size.value) * 0.00185,
    force: brushStrength,
    ink: selectedInk,
  };
}

function selectTab(tab) {
  for (const option of tabs) {
    const selected = option === tab;
    option.setAttribute("aria-selected", selected);
    option.tabIndex = selected ? 0 : -1;
    document.getElementById(option.getAttribute("aria-controls")).hidden = !selected;
  }
  schedulePreviews();
}

function showToolbox(open) {
  toolbox.hidden = !open;
  toolboxToggle.setAttribute("aria-expanded", open);
  if (open) tabs.find(tab => tab.tabIndex === 0).focus();
  else toolboxToggle.focus();
  cursor.hidden = true;
  if (open) schedulePreviews();
}

toolboxToggle.addEventListener("click", () => showToolbox(toolbox.hidden));
tabs.forEach(tab => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", event => {
    const index = tabs.indexOf(tab);
    const destinations = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const next = tabs[destinations[event.key]];
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    next.focus();
  });
});

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const clamp = n => Math.min(1, Math.max(0, n));
  return [clamp((event.clientX - rect.left) / rect.width), clamp(1 - (event.clientY - rect.top) / rect.height)];
}

function visibleCanvas() {
  const canvasRect = canvas.getBoundingClientRect();
  const trayRect = canvas.closest(".tray").getBoundingClientRect();
  return {
    left: Math.max(0, (trayRect.left - canvasRect.left) / canvasRect.width),
    top: Math.max(0, (trayRect.top - canvasRect.top) / canvasRect.height),
    right: Math.min(1, (trayRect.right - canvasRect.left) / canvasRect.width),
    bottom: Math.min(1, (trayRect.bottom - canvasRect.top) / canvasRect.height),
  };
}

function invalidatePreviews() {
  previewsDirty = true;
  schedulePreviews();
}

function schedulePreviews() {
  const animateLava = previewEngine?.supportsLava && !lavaButton.disabled && playing && !reducedMotion.matches;
  if ((previewsDirty || animateLava) && engine && !toolbox.hidden && canvasTab.tabIndex === 0 && !previewFrame) {
    previewFrame = requestAnimationFrame(renderPreviews);
  }
}

const previewCanvas = document.createElement("canvas");

function drawPreview(thumbnail, previewColors = presetPigmentColors) {
  const { left, top, right, bottom } = visibleCanvas();
  const cropWidth = (right - left) * previewCanvas.width;
  const cropHeight = (bottom - top) * previewCanvas.height;
  const scale = Math.min(160 / cropWidth, 104 / cropHeight);
  const width = Math.max(1, Math.round(cropWidth * scale));
  const height = Math.max(1, Math.round(cropHeight * scale));
  if (thumbnail.width !== width) thumbnail.width = width;
  if (thumbnail.height !== height) thumbnail.height = height;
  previewEngine.render(previewColors, 0, flowAmount);
  thumbnail.getContext("2d").drawImage(previewCanvas, left * previewCanvas.width, top * previewCanvas.height,
    cropWidth, cropHeight, 0, 0, width, height);
}

function renderPreviews(now) {
  previewFrame = 0;
  if (!engine || toolbox.hidden || canvasTab.tabIndex !== 0) return;
  try {
    if (previewsDirty) {
      previewsDirty = false;
      if (!previewEngine) {
        previewEngine = createEngine(previewCanvas, resolution);
        previewEngine.configureFill(true, false);
      }
      if (photo && previewEngine.supportsLava) {
        const photoColors = linearPalette(shownPalette(photo.colors, monochrome ? (inverted ? 2 : 1) : 0));
        previewEngine.configureLiquid({ ...liquidDefaults[PHOTO_PATTERN], viscosity: Number(viscosity.value) });
        previewEngine.importPhoto(photo.asset);
        drawPreview(photoButton.querySelector("canvas"), photoColors);
      }
      // Lava Lamp is last so its simulation can continue after the still previews.
      for (const button of patternButtons) {
        const pattern = Number(button.dataset.pattern);
        if (button.disabled || (!previewEngine.supportsLava && !isSeedPattern(pattern))) continue;
        previewEngine.configureLiquid({ ...liquidDefaults[pattern], viscosity: Number(viscosity.value) });
        previewEngine.preset(pattern, presetSeed);
        drawPreview(button.querySelector("canvas"));
      }
      previewEngine.configureCurrent(lavaCurrent.pattern, lavaCurrent.intensity / 100);
      lastPreview = now;
      previewAge = 0;
    } else if (previewEngine?.supportsLava && !lavaButton.disabled
      && playing && !reducedMotion.matches && now - lastPreview >= previewInterval) {
      const seconds = Math.min((now - lastPreview) / 1000, 0.075);
      lastPreview = now;
      previewAge += seconds;
      if (previewAge >= 12) {
        previewEngine.preset(LAVA_PATTERN, presetSeed);
        previewAge = 0;
      }
      previewEngine.advance(seconds, flowAmount);
      drawPreview(lavaPreview);
    }
    schedulePreviews();
  } catch (cause) {
    console.warn("Could not render the pattern previews.", cause);
  }
}

window.addEventListener("resize", invalidatePreviews);
reducedMotion.addEventListener("change", schedulePreviews);
previewCanvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  previewEngine = undefined;
});
previewCanvas.addEventListener("webglcontextrestored", invalidatePreviews);

function visiblePoint(point) {
  const { left, top, right, bottom } = visibleCanvas();
  return [
    Math.max(left, Math.min(right, point[0])),
    Math.max(1 - bottom, Math.min(1 - top, point[1])),
  ];
}

function positionCursor(point) {
  cursorPoint = point;
  const diameter = 2 * settings().radius * canvas.clientHeight;
  cursor.style.width = `${diameter}px`;
  cursor.style.height = `${diameter}px`;
  cursor.style.left = `${100 * point[0]}%`;
  cursor.style.top = `${100 * (1 - point[1])}%`;
  cursor.hidden = false;
}

function stamp(stroke, point, direction, factor = 1, radius = stroke.radius) {
  if (!stroke.saved) {
    saveArtwork();
    stroke.saved = true;
  }
  enqueueStamp(stroke, point, direction, factor, radius);
  schedule();
}

function enqueueStamp(stroke, point, direction, factor, radius = stroke.radius) {
  if (usesFluid()) {
    pending.push([stroke.mode, point, direction, radius, stroke.force * factor, stroke.ink]);
    return;
  }
  const material = flowPoint(point, flowTime, flowAmount);
  const trail = flowPoint([point[0] - direction[0] * 3 / 4, point[1] - direction[1]], flowTime, flowAmount);
  const motion = [(material[0] - trail[0]) * 4 / 3, material[1] - trail[1]];
  pending.push([stroke.mode, material, motion, radius, stroke.force * factor, stroke.ink]);
}

function continueStroke(point, now) {
  const stroke = activeStroke;
  const from = stroke.last;
  stroke.last = point;
  const dx = (point[0] - from[0]) * 4 / 3;
  const dy = point[1] - from[1];
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return;
  const elapsed = Math.max(8, Math.min(55, now - stroke.lastMovement));
  stroke.lastMovement = now;
  stroke.releaseMotion = [1000 * dx / elapsed, 1000 * dy / elapsed];
  // Consume every frame's movement, subdividing fast segments without waiting
  // for a slow pointer to cross a brush-sized spacing threshold.
  const spacing = Math.min(0.006, stroke.radius * 0.13);
  const steps = Math.min(48, Math.ceil(distance / spacing));
  stroke.lastPulse = now;
  stroke.holdTime = 0;
  const step = [dx / steps, dy / steps];
  const factor = stroke.mode === 7 ? Math.min(1, distance / (steps * stroke.radius * 0.23)) : 1;
  stroke.direction = step;
  for (let index = 0; index < steps; index++) {
    const fraction = (index + (stroke.mode === 5 ? 1 : 0.5)) / steps;
    stamp(stroke, [from[0] + dx * 0.75 * fraction, from[1] + dy * fraction], step, factor);
  }
}

function finishStroke() {
  const stroke = activeStroke;
  if (!stroke) return;
  activeStroke = undefined;
  if (canvas.hasPointerCapture(stroke.pointer)) canvas.releasePointerCapture(stroke.pointer);
}

canvas.addEventListener("pointerdown", event => {
  if (!engine || activeStroke || event.button !== 0) return;
  event.preventDefault();
  settling = undefined;
  flush();
  const point = canvasPoint(event);
  activeStroke = {
    ...settings(), last: point, point, pointer: event.pointerId, saved: false,
    lastPulse: performance.now(), lastMovement: performance.now(), holdTime: 0,
  };
  canvas.setPointerCapture(event.pointerId);
  if (event.pointerType !== "touch") positionCursor(point);
  if (repeatsWhileHeld(activeStroke)) stamp(activeStroke, point, [0, 0]);
});

canvas.addEventListener("pointermove", event => {
  if (!engine || (activeStroke && activeStroke.pointer !== event.pointerId)) return;
  const point = canvasPoint(event);
  if (event.pointerType !== "touch") positionCursor(point);
  if (activeStroke) {
    activeStroke.point = point;
    schedule();
  }
});

canvas.addEventListener("pointerup", event => {
  if (activeStroke?.pointer !== event.pointerId) return;
  const point = canvasPoint(event);
  const now = performance.now();
  continueStroke(point, now);
  const stroke = activeStroke;
  finishStroke();
  if (playing && usesFluid() && (stroke.mode === 6 || stroke.mode === 8) && stroke.saved && stroke.releaseMotion) {
    const fade = Math.max(0, 1 - (now - stroke.lastMovement) / 110);
    const motion = stroke.releaseMotion.map(component => component * fade);
    if (Math.hypot(...motion) > 0.018) {
      pending.push([RELEASE_STROKE, point, motion, stroke.radius]);
      schedule();
    }
  }
  if (playing && !usesFluid() && stroke.saved && stroke.direction && (stroke.mode === 6 || stroke.mode === 7)) {
    settling = { stroke, direction: stroke.direction, remaining: 12 };
    schedule();
  }
});

for (const type of ["pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(type, event => {
    if (activeStroke?.pointer === event.pointerId) finishStroke();
  });
}
window.addEventListener("blur", finishStroke);

canvas.addEventListener("pointerleave", () => { cursor.hidden = true; });
canvas.addEventListener("blur", () => { cursor.hidden = true; });
canvas.addEventListener("focus", () => {
  if (engine && canvas.matches(":focus-visible")) {
    keyboardPoint = visiblePoint(keyboardPoint);
    positionCursor(keyboardPoint);
    notice.textContent = "Use arrow keys to move. Hold Shift while moving to brush, or press Space to stamp.";
  }
});

canvas.addEventListener("keydown", event => {
  if (!engine || activeStroke) return;
  const moves = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] };
  const direction = moves[event.key];
  if (!direction && event.code !== "Space") return;
  event.preventDefault();
  settling = undefined;
  const stroke = settings();
  if (direction) {
    const step = direction.map(value => value * stroke.radius * 0.23);
    keyboardPoint = visiblePoint(keyboardPoint.map((value, i) => value + step[i]));
    if (event.shiftKey) {
      flush();
      stamp(stroke, keyboardPoint, step);
    }
  } else {
    flush();
    stamp(stroke, keyboardPoint, [stroke.radius * 0.2, 0]);
  }
  positionCursor(keyboardPoint);
});

function selectCanvas(pattern, nextPhoto = photo, keepCurrent = false) {
  if (!engine) return;
  finishStroke();
  settling = undefined;
  flush();
  const wasLava = selectedPattern === LAVA_PATTERN;
  const isLava = pattern === LAVA_PATTERN;
  const motion = wasLava || isLava ? { current: readCurrent(), beforeLava: currentBeforeLava } : undefined;
  saveArtwork(motion);
  photo = nextPhoto;
  showPattern(pattern);
  if (pattern === PHOTO_PATTERN) {
    engine.importPhoto(photo.asset);
  } else {
    engine.preset(pattern, presetSeed);
  }
  if (keepCurrent) {
    currentBeforeLava = undefined;
  } else if (isLava) {
    if (!wasLava) currentBeforeLava = motion.current;
    setCurrent(lavaCurrent);
  } else if (wasLava) {
    setCurrent(currentBeforeLava);
    currentBeforeLava = undefined;
  }
  schedule();
}

patternButtons.forEach(button => button.addEventListener("click", () => {
  cancelPhotoRequest();
  selectCanvas(Number(button.dataset.pattern));
  showPhotoStatus();
  notice.textContent = `${button.getAttribute("aria-label")} pattern loaded.`;
}));

function setPhotoStatus(message = "") {
  photoStatus.textContent = message;
  photoStatus.hidden = !message;
}

function showPhotoStatus() {
  if (selectedPattern !== PHOTO_PATTERN) {
    setPhotoStatus();
  } else {
    photoColorCount.value = photo.colors.length;
    setPhotoStatus(photo.url ? "Image URL included in the share link." : "Local photo stays on this device.");
  }
}

function cancelPhotoRequest() {
  photoRequest?.controller.abort();
  photoRequest = undefined;
  linkedPhoto = undefined;
}

function showPhotoForm(open) {
  photoForm.hidden = !open;
  photoURLToggle.setAttribute("aria-expanded", open);
  if (open) photoURLInput.focus();
}

async function loadPhoto(source, startup = false) {
  if (!engine?.supportsLava) return;
  cancelPhotoRequest();
  const request = { controller: new AbortController(), startup };
  photoRequest = request;
  setPhotoStatus("Loading photo…");
  try {
    const pixels = await readPhoto(source, request.controller.signal);
    if (photoRequest !== request || !engine) return;
    const suppliedColors = startup && initial.photoColors;
    const asset = photoPigments(pixels, suppliedColors?.length ?? Number(photoColorCount.value));
    const colors = suppliedColors || asset.colors;
    selectCanvas(PHOTO_PATTERN, { asset, colors, pixels, url: typeof source === "string" ? source : undefined }, startup);
    if (startup) selectInk(initial.ink);
    photoRequest = undefined;
    showPhotoForm(false);
    showPhotoStatus();
    notice.textContent = `Photo loaded with a ${colors.length}-color palette.`;
  } catch (cause) {
    if (photoRequest !== request) return;
    photoRequest = undefined;
    if (startup) {
      linkedPhoto = source;
      selectTab(canvasTab);
      if (toolbox.hidden) showToolbox(true);
      photoURLInput.value = source;
      showPhotoForm(true);
    }
    setPhotoStatus(cause.message);
  }
}

photoButton.addEventListener("click", () => {
  cancelPhotoRequest();
  selectCanvas(PHOTO_PATTERN);
  showPhotoStatus();
});
photoFileButton.addEventListener("click", () => photoFile.click());
photoFile.addEventListener("change", () => {
  if (photoFile.files[0]) loadPhoto(photoFile.files[0]);
  photoFile.value = "";
});
photoURLToggle.addEventListener("click", () => showPhotoForm(photoForm.hidden));
photoForm.addEventListener("submit", event => {
  event.preventDefault();
  const url = hostedImageURL(photoURLInput.value.trim());
  if (url) loadPhoto(url);
  else setPhotoStatus("Enter a direct HTTPS image URL.");
});
photoColorCount.addEventListener("change", () => {
  if (selectedPattern !== PHOTO_PATTERN || !engine) return;
  const asset = photoPigments(photo.pixels, Number(photoColorCount.value));
  selectCanvas(PHOTO_PATTERN, { ...photo, asset, colors: asset.colors });
  showPhotoStatus();
  notice.textContent = `Photo restarted with a ${asset.colors.length}-color palette.`;
});

size.addEventListener("input", () => {
  reflectRange(size);
  updateSetupURL();
  if (cursorPoint && !cursor.hidden) positionCursor(cursorPoint);
});
reflectRange(size);

function readCurrent() {
  return { pattern: currentPattern, intensity: Number(currentStrength.value), reversed: reversedCurrent };
}

function setCurrent({ pattern, intensity, reversed }) {
  currentPattern = pattern;
  currentStrength.value = intensity;
  reversedCurrent = reversed;
  updateCurrent();
}

function updateCurrent() {
  const intensity = Number(currentStrength.value) / 100;
  currentParameters.hidden = currentPattern === 0;
  currentButtons.forEach(button => button.setAttribute("aria-pressed", Number(button.dataset.current) === currentPattern));
  currentPanel.classList.toggle("reversed", reversedCurrent);
  const directions = reversedCurrent
    ? ["Left", "Down", "Counterclockwise", "Left eddy counterclockwise, right eddy clockwise"]
    : ["Right", "Up", "Clockwise", "Left eddy clockwise, right eddy counterclockwise"];
  for (const [index, direction] of directions.entries()) {
    const button = currentButtons[index + 1];
    button.setAttribute("aria-description", direction);
    button.title = `${button.getAttribute("aria-label")} · ${direction}`;
  }
  currentReverse.setAttribute("aria-pressed", reversedCurrent);
  reflectRange(currentStrength);
  engine?.configureCurrent(currentPattern, reversedCurrent ? -intensity : intensity);
  updateSetupURL();
  lastAnimation = 0;
  schedule();
}

currentButtons.forEach(button => button.addEventListener("click", () => {
  currentPattern = Number(button.dataset.current);
  updateCurrent();
}));
currentStrength.addEventListener("input", updateCurrent);
currentReverse.addEventListener("click", () => {
  reversedCurrent = !reversedCurrent;
  updateCurrent();
});

viscosity.addEventListener("input", () => {
  showLiquidSettings();
  invalidatePreviews();
});

resetLiquid.addEventListener("click", () => {
  viscosity.value = liquidDefaults[selectedPattern].viscosity;
  showLiquidSettings();
  invalidatePreviews();
  notice.textContent = "Viscosity reset.";
});

inkInput.addEventListener("input", () => {
  if (selectedPattern === PHOTO_PATTERN) {
    const colors = [...photo.colors];
    colors[selectedInk] = inkInput.value;
    photo = { ...photo, colors };
  } else {
    normalColors[selectedInk] = inkInput.value;
  }
  updatePalette();
});
monochromeButton.addEventListener("click", () => {
  monochrome = !monochrome;
  updatePalette();
});
shuffleButton.addEventListener("click", () => {
  if (monochrome) {
    inverted = !inverted;
  } else if (selectedPattern === PHOTO_PATTERN) {
    const [first, ...inks] = photo.colors;
    photo = { ...photo, colors: [...inks, first] };
  } else {
    theme = (theme + 1) % themes.length;
    normalColors = [...themes[theme]];
  }
  updatePalette();
  notice.textContent = monochrome ? "Black and white inverted." : "Loaded a new ink palette.";
});
toolButtons.forEach(button => button.addEventListener("click", () => selectTool(button.dataset.tool)));
undoButton.addEventListener("click", undo);

function showMotion() {
  const label = playing ? "Pause motion" : "Play motion";
  motionButton.setAttribute("aria-label", label);
  motionButton.title = label;
  motionButton.querySelector("use").setAttribute("href", playing ? "#icon-pause" : "#icon-play");
  updateSetupURL();
}

motionButton.addEventListener("click", () => {
  if (!engine) return;
  playing = !playing;
  settling = undefined;
  lastAnimation = 0;
  showMotion();
  flush();
  schedulePreviews();
  notice.textContent = playing ? "Liquid motion playing." : "Liquid motion paused.";
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !toolbox.hidden && !event.defaultPrevented) {
    event.preventDefault();
    showToolbox(false);
  }
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z"
    && !event.target.closest?.("input, textarea, [contenteditable]")) {
    if (!history.length) return;
    event.preventDefault();
    undo();
  }
});

exportButton.addEventListener("click", () => {
  if (!engine) return;
  flush();
  if (settling) schedule();
  const { left, top, right, bottom } = visibleCanvas();
  const artwork = document.createElement("canvas");
  artwork.width = Math.max(1, Math.round((right - left) * canvas.width));
  artwork.height = Math.max(1, Math.round((bottom - top) * canvas.height));
  artwork.getContext("2d").drawImage(canvas, left * canvas.width, top * canvas.height,
    (right - left) * canvas.width, (bottom - top) * canvas.height, 0, 0, artwork.width, artwork.height);
  artwork.toBlob(blob => {
    if (!blob) {
      notice.textContent = "Could not export this artwork.";
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "drippysim.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notice.textContent = "Artwork exported as PNG.";
  }, "image/png");
});

function startEngine() {
  try {
    engine = createEngine(canvas, resolution);
    history.length = 0;
    for (const choice of patternButtons.filter(button => {
      const pattern = Number(button.dataset.pattern);
      return isFluidPattern(pattern) && !isSeedPattern(pattern);
    })) {
      choice.disabled = !engine.supportsLava;
      choice.title = engine.supportsLava ? choice.getAttribute("aria-label") : "This pattern requires compatible floating-point WebGL rendering.";
    }
    const pattern = engine.supportsLava || isSeedPattern(selectedPattern) ? selectedPattern : Number(patternButtons[0].dataset.pattern);
    showPattern(pattern);
    engine.configureFill(true, false);
    engine.configureMomentum(true);
    updateCurrent();
    if (selectedPattern === PHOTO_PATTERN) engine.importPhoto(photo.asset);
    else engine.preset(selectedPattern, presetSeed);
    render();
    invalidatePreviews();
    schedule();
    exportButton.disabled = false;
    motionButton.disabled = false;
    photoFileButton.disabled = photoURLToggle.disabled = !engine.supportsLava;
    undoButton.disabled = true;
    error.hidden = true;
  } catch (cause) {
    console.error(cause);
    error.textContent = "The marbling canvas needs WebGL 2. Try a browser with hardware acceleration enabled.";
    error.hidden = false;
  }
}

canvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  finishStroke();
  cancelPhotoRequest();
  settling = undefined;
  pending.length = 0;
  engine = undefined;
  if (frame) cancelAnimationFrame(frame);
  frame = lastAnimation = 0;
  exportButton.disabled = undoButton.disabled = motionButton.disabled = true;
  photoFileButton.disabled = photoURLToggle.disabled = true;
  cursor.hidden = true;
  error.textContent = "Graphics connection lost. The canvas will restart when it reconnects.";
  error.hidden = false;
});
canvas.addEventListener("webglcontextrestored", startEngine);

updatePalette();
selectTool(selectedTool);
showMotion();
startEngine();
if (initial.image) loadPhoto(initial.image, true);
