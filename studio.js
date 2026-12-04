import { createEngine } from "./engine.js?v=24";
import { flowPoint } from "./flow.js?v=3";
import { isFluidPattern, isSeedPattern, liquidDefaults, MONO_PATTERN, RIBBONS_PATTERN } from "./lava.js?v=24";

const themes = [
  ["#34176a", "#7948e9", "#fc7347", "#ffdab0", "#eca3dd", "#211430"],
  ["#1a5661", "#31aa91", "#f48160", "#ffe3a1", "#b3e4d8", "#16343e"],
  ["#45256f", "#b34882", "#ef4e59", "#ffb767", "#f9dfba", "#241a37"],
  ["#0f4355", "#3a68d4", "#ceef63", "#fcf2c7", "#78d5c6", "#192845"],
  ["#642d41", "#be5c6e", "#ce8139", "#ffe4c4", "#b5b4db", "#301e2b"],
];
const tools = {
  drop: { mode: 5, label: "Drop", help: "Tap or drag to add ink from the selected swatch." },
  smudge: { mode: 6, label: "Smudge", help: "Drag through the ink to pull it into veins." },
  swirl: { mode: 7, label: "Swirl", help: "Drag across the canvas to curl the ink." },
  comb: { mode: 8, label: "Comb", help: "Drag through the ink to rake several grooves at once." },
  blend: { mode: 9, label: "Blend", help: "Brush across a color boundary to soften and mix it." },
};
const lavaHelp = {
  drop: "Add a drop of colored wax.",
  smudge: "Drag to pull the liquid in the direction of your stroke.",
  swirl: "Drag to stir the wax and the surrounding liquid.",
  comb: "Drag to pull sharp, parallel strands through the liquid.",
  blend: "Brush where colors meet to mix them. Raise Color mixing for a lasting blend.",
};

const canvas = document.querySelector("#marble");
const exportButton = document.querySelector("#export");
const undoButton = document.querySelector("#undo");
const motionButton = document.querySelector("#motion");
const inkInput = document.querySelector("#ink-color");
const backgroundInput = document.querySelector("#background");
const help = document.querySelector("#canvas-help");
const cursor = document.querySelector("#cursor");
const notice = document.querySelector("#notice");
const error = document.querySelector("#error");
const toolButtons = Array.from(document.querySelectorAll("[data-tool]"));
const patternButtons = Array.from(document.querySelectorAll("[data-pattern]"));
const size = document.querySelector("#size");
const strength = document.querySelector("#strength");
const flow = document.querySelector("#flow");
const currentPanel = document.querySelector("#current-controls");
const carryMomentum = document.querySelector("#carry-momentum");
const currentPattern = document.querySelector("#current-pattern");
const currentStrength = document.querySelector("#current-strength");
const currentReverse = document.querySelector("#current-reverse");
const currentParameters = document.querySelector("#current-parameters");
const fillOption = document.querySelector("#fill-option");
const fillCanvas = document.querySelector("#fill-canvas");
const liquidPanel = document.querySelector("#liquid-settings");
const liquidRanges = Array.from(liquidPanel.querySelectorAll("[data-liquid]"));
const liquidSettings = Object.fromEntries(Object.entries(liquidDefaults).map(([pattern, defaults]) => [pattern, { ...defaults }]));
const palette = document.querySelector("#palette");
const history = [];
const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4 || (navigator.deviceMemory ?? 8) <= 4;
const resolution = lowPower ? 768 : 1200;
const historyLimit = lowPower ? 6 : 8;

let normalColors = [...themes[0]];
const monochromeColors = ["#000000", "#ffffff", "#000000", "#ffffff", "#000000", "#000000"];
let colors = normalColors;
let pigmentColors;
let selectedInk = 0;
let selectedTool = "swirl";
let selectedPattern = RIBBONS_PATTERN;
let theme = 0;
let engine;
let activeStroke;
let settling;
let frame = 0;
let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
let flowTime = 0;
let flowAmount = Number(flow.value) / 100;
let lastAnimation = 0;
let cursorPoint;
let filledCanvas = false;
let fillPreference = false;
let keyboardPoint = [0.5, 0.5];
const pending = [];

const swatches = colors.slice(0, 5).map((_, index) => {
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
}

function updatePalette() {
  colors.forEach((color, index) => {
    if (index === 5) {
      document.documentElement.style.setProperty("--background-ink", color);
    } else {
      const swatch = swatches[index];
      document.documentElement.style.setProperty(`--ink-${index + 1}`, color);
      swatch.style.setProperty("--ink", color);
      swatch.setAttribute("aria-label", `Ink ${index + 1}, ${color}`);
    }
  });
  backgroundInput.value = colors[5];
  selectInk(selectedInk);
  pigmentColors = new Float32Array(colors.flatMap(color =>
    [1, 3, 5].map(start => (Number.parseInt(color.slice(start, start + 2), 16) / 255) ** 2.2)
  ));
  schedule();
}

function selectTool(name) {
  selectedTool = name;
  toolButtons.forEach(button => button.setAttribute("aria-pressed", button.dataset.tool === name));
  document.querySelector("#canvas-tool").textContent = tools[name].label;
  updateHelp();
  paintIcons();
}

function updateHelp() {
  help.textContent = usesFluid() ? lavaHelp[selectedTool] : tools[selectedTool].help;
}

function usesFluid() {
  return engine?.supportsLava && isFluidPattern(selectedPattern);
}

function showPattern(pattern, filled = fillPreference) {
  selectedPattern = pattern;
  const palette = pattern === MONO_PATTERN ? monochromeColors : normalColors;
  if (colors !== palette) {
    colors = palette;
    updatePalette();
  }
  patternButtons.forEach(button => button.setAttribute("aria-pressed", Number(button.dataset.pattern) === pattern));
  updateHelp();
  showLiquidSettings();
  currentPanel.hidden = !usesFluid();
  fillOption.hidden = !usesFluid();
  filledCanvas = usesFluid() && (pattern === MONO_PATTERN || filled);
  fillCanvas.disabled = pattern === MONO_PATTERN;
  fillCanvas.checked = filledCanvas;
  engine?.configureFill(filledCanvas, false);
}

function reflectRange(control) {
  const fill = (Number(control.value) - Number(control.min)) / (Number(control.max) - Number(control.min));
  control.style.setProperty("--value", `${fill * 100}%`);
  document.querySelector(`#${control.id}-value`).value = `${control.value}%`;
}

function showLiquidSettings() {
  const settings = liquidSettings[selectedPattern];
  liquidPanel.hidden = !usesFluid();
  if (liquidPanel.hidden) return;
  for (const control of liquidRanges) {
    control.value = settings[control.id];
    reflectRange(control);
  }
  engine?.configureLiquid(settings);
}

function saveArtwork() {
  if (history.length === historyLimit) engine.recycle(history.shift().image);
  history.push({ image: engine.snapshot(), pattern: selectedPattern, filledCanvas });
  undoButton.disabled = false;
}

function undo() {
  if (!engine || !history.length) return;
  finishStroke();
  settling = undefined;
  flush();
  const previous = history.pop();
  engine.restore(previous.image);
  if (previous.pattern !== MONO_PATTERN) fillPreference = previous.filledCanvas;
  showPattern(previous.pattern, previous.filledCanvas);
  render();
  schedule();
  undoButton.disabled = !history.length;
  notice.textContent = "Undid last artwork change.";
}

function schedule() {
  if (engine && !frame) frame = requestAnimationFrame(animate);
}

function flush(seconds = 0) {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (!engine) return;
  for (const stamp of pending) engine.brush(...stamp);
  if ((!playing || !flowAmount) && pending.some(([mode]) => mode === 6 || mode === 7)) engine.settleBrush();
  pending.length = 0;
  if (playing && flowAmount && seconds) engine.advance(seconds, flowAmount);
  render();
  if ((playing && flowAmount && engine.moving) || settling) schedule();
}

function render() {
  engine.render(pigmentColors, flowTime, flowAmount);
}

function animate(now) {
  frame = 0;
  const elapsed = now - lastAnimation;
  if ((playing || settling) && elapsed < (lowPower ? 40 : 30) && !pending.length) {
    schedule();
    return;
  }
  const seconds = lastAnimation ? Math.min(elapsed, 55) * 0.001 : 0;
  if (playing && flowAmount && !usesFluid()) {
    flowTime = (flowTime + seconds) % (200 * Math.PI);
  }
  lastAnimation = now;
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
    force: Number(strength.value) / 100,
    ink: selectedInk,
  };
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const clamp = n => Math.min(1, Math.max(0, n));
  return [clamp((event.clientX - rect.left) / rect.width), clamp(1 - (event.clientY - rect.top) / rect.height)];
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

function stamp(stroke, point, direction, factor = 1) {
  if (!stroke.saved) {
    saveArtwork();
    stroke.saved = true;
  }
  enqueueStamp(stroke, point, direction, factor);
  schedule();
}

function enqueueStamp(stroke, point, direction, factor) {
  if (usesFluid()) {
    pending.push([stroke.mode, point, direction, stroke.radius, stroke.force * factor, stroke.ink]);
    return;
  }
  const material = flowPoint(point, flowTime, flowAmount);
  const trail = flowPoint([point[0] - direction[0] * 3 / 4, point[1] - direction[1]], flowTime, flowAmount);
  const motion = [(material[0] - trail[0]) * 4 / 3, material[1] - trail[1]];
  pending.push([stroke.mode, material, motion, stroke.radius, stroke.force * factor, stroke.ink]);
}

function continueStroke(point) {
  const stroke = activeStroke;
  const dx = (point[0] - stroke.last[0]) * 4 / 3;
  const dy = point[1] - stroke.last[1];
  const distance = Math.hypot(dx, dy);
  const spacing = stroke.radius * (stroke.mode === 5 ? 0.6 : stroke.mode === 8 && usesFluid() ? 0.14 : 0.23);
  const steps = Math.min(50, Math.floor(distance / spacing));
  if (!steps) return;
  const step = [dx * spacing / distance, dy * spacing / distance];
  stroke.direction = step;
  for (let index = 0; index < steps; index++) {
    stroke.last = [stroke.last[0] + step[0] * 3 / 4, stroke.last[1] + step[1]];
    stamp(stroke, stroke.last, step);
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
  activeStroke = { ...settings(), last: point, pointer: event.pointerId, saved: false };
  canvas.setPointerCapture(event.pointerId);
  if (event.pointerType !== "touch") positionCursor(point);
  if ([5, 7, 9].includes(activeStroke.mode)) stamp(activeStroke, point, [0, 0]);
});

canvas.addEventListener("pointermove", event => {
  if (!engine || (activeStroke && activeStroke.pointer !== event.pointerId)) return;
  const point = canvasPoint(event);
  if (event.pointerType !== "touch") positionCursor(point);
  if (activeStroke) continueStroke(point);
});

canvas.addEventListener("pointerup", event => {
  if (activeStroke?.pointer !== event.pointerId) return;
  const point = canvasPoint(event);
  continueStroke(point);
  const stroke = activeStroke;
  if (stroke.mode === 6 || stroke.mode === 8) {
    const finalStep = [(point[0] - stroke.last[0]) * 4 / 3, point[1] - stroke.last[1]];
    if (Math.hypot(...finalStep) > 0.001) stamp(stroke, point, finalStep);
  }
  finishStroke();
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

canvas.addEventListener("pointerleave", () => { cursor.hidden = true; });
canvas.addEventListener("blur", () => { cursor.hidden = true; });
canvas.addEventListener("focus", () => {
  if (engine && canvas.matches(":focus-visible")) {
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
    keyboardPoint = keyboardPoint.map((value, i) => Math.min(1, Math.max(0, value + step[i])));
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

patternButtons.forEach(button => button.addEventListener("click", () => {
  if (!engine) return;
  finishStroke();
  settling = undefined;
  flush();
  saveArtwork();
  showPattern(Number(button.dataset.pattern));
  const seed = selectedPattern === 2 ? Math.random() * 900 : 17;
  engine.preset(selectedPattern, seed);
  schedule();
  notice.textContent = `${button.textContent.trim()} pattern loaded.`;
}));

for (const control of [size, strength, flow]) {
  const update = () => {
    reflectRange(control);
    if (control === flow) {
      flowAmount = Number(flow.value) / 100;
      lastAnimation = 0;
      schedule();
    }
    if (cursorPoint && !cursor.hidden) positionCursor(cursorPoint);
  };
  control.addEventListener("input", update);
  update();
}

function updateCurrent() {
  const pattern = Number(currentPattern.value);
  const strength = Number(currentStrength.value) / 100;
  currentParameters.hidden = pattern === 0;
  reflectRange(currentStrength);
  engine?.configureCurrent(pattern, currentReverse.checked ? -strength : strength);
  lastAnimation = 0;
  schedule();
}

currentPattern.addEventListener("change", updateCurrent);
currentStrength.addEventListener("input", updateCurrent);
currentReverse.addEventListener("change", updateCurrent);
carryMomentum.addEventListener("change", () => {
  engine?.configureMomentum(carryMomentum.checked);
  schedule();
});

fillCanvas.addEventListener("change", () => {
  if (!usesFluid()) return;
  finishStroke();
  flush();
  saveArtwork();
  filledCanvas = fillPreference = fillCanvas.checked;
  engine.configureFill(filledCanvas, true);
  schedule();
});

for (const control of liquidRanges) {
  control.addEventListener("input", () => {
    const settings = liquidSettings[selectedPattern];
    if (!settings) return;
    reflectRange(control);
    settings[control.id] = Number(control.value);
    engine?.configureLiquid(settings);
    schedule();
  });
}

document.querySelector("#reset-liquid").addEventListener("click", () => {
  if (!isFluidPattern(selectedPattern)) return;
  liquidSettings[selectedPattern] = { ...liquidDefaults[selectedPattern] };
  showLiquidSettings();
  schedule();
  notice.textContent = "Reset liquid settings for this pattern.";
});

inkInput.addEventListener("input", () => {
  colors[selectedInk] = inkInput.value;
  updatePalette();
});
backgroundInput.addEventListener("input", () => {
  colors[5] = backgroundInput.value;
  updatePalette();
});
document.querySelector("#shuffle").addEventListener("click", () => {
  if (selectedPattern === MONO_PATTERN) {
    [colors[0], colors[1]] = [colors[1], colors[0]];
  } else {
    theme = (theme + 1) % themes.length;
    colors = normalColors = [...themes[theme]];
  }
  updatePalette();
  notice.textContent = "Loaded a new ink palette.";
});
toolButtons.forEach(button => button.addEventListener("click", () => selectTool(button.dataset.tool)));
undoButton.addEventListener("click", undo);

function showMotion() {
  motionButton.querySelector("span").textContent = playing ? "Pause" : "Play";
  motionButton.querySelector("canvas").dataset.icon = playing ? "pause" : "play";
  paintIcons();
}

motionButton.addEventListener("click", () => {
  if (!engine) return;
  playing = !playing;
  settling = undefined;
  lastAnimation = 0;
  showMotion();
  flush();
  notice.textContent = playing ? "Liquid motion playing." : "Liquid motion paused.";
});

document.addEventListener("keydown", event => {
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
  canvas.toBlob(blob => {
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

function paintIcons() {
  for (const icon of document.querySelectorAll("[data-icon]")) {
    icon.width = icon.height = 48;
    const ctx = icon.getContext("2d");
    ctx.scale(2, 2);
    ctx.strokeStyle = getComputedStyle(icon.parentElement).color;
    ctx.lineWidth = 1.7;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    switch (icon.dataset.icon) {
      case "pause":
        ctx.moveTo(9, 5); ctx.lineTo(9, 19);
        ctx.moveTo(15, 5); ctx.lineTo(15, 19);
        break;
      case "play":
        ctx.moveTo(8, 5); ctx.lineTo(18, 12); ctx.lineTo(8, 19); ctx.closePath();
        break;
      case "drop":
        ctx.moveTo(12, 2.7);
        ctx.bezierCurveTo(8, 7.8, 5.5, 10.5, 5.5, 14.3);
        ctx.bezierCurveTo(5.5, 23.1, 18.5, 23.1, 18.5, 14.3);
        ctx.bezierCurveTo(18.5, 10.5, 16, 7.8, 12, 2.7);
        ctx.moveTo(9, 15);
        ctx.quadraticCurveTo(9.6, 17.2, 11.6, 17.5);
        break;
      case "undo":
        ctx.moveTo(9, 5); ctx.lineTo(4, 10); ctx.lineTo(9, 15);
        ctx.moveTo(4, 10); ctx.lineTo(15, 10); ctx.bezierCurveTo(21, 10, 21, 19, 15, 19);
        break;
      case "download":
        ctx.moveTo(12, 3); ctx.lineTo(12, 15); ctx.moveTo(8, 11);
        ctx.lineTo(12, 15); ctx.lineTo(16, 11); ctx.moveTo(5, 16);
        ctx.lineTo(5, 20); ctx.lineTo(19, 20); ctx.lineTo(19, 16);
        break;
      case "smudge":
        ctx.moveTo(3, 17); ctx.bezierCurveTo(8, 17, 10, 7, 21, 7);
        ctx.moveTo(3, 12); ctx.bezierCurveTo(7, 12, 10, 5, 15, 5);
        ctx.moveTo(9, 20); ctx.bezierCurveTo(14, 20, 15, 12, 21, 12);
        break;
      case "swirl":
        for (let i = 0; i <= 64; i++) {
          const angle = i * 0.14;
          const radius = 9 - i * 0.128;
          ctx.lineTo(12 + Math.cos(angle) * radius, 12 + Math.sin(angle) * radius);
        }
        break;
      case "comb":
        ctx.moveTo(4, 6); ctx.lineTo(20, 6); ctx.lineTo(20, 18);
        for (const x of [4, 8, 12, 16]) { ctx.moveTo(x, 6); ctx.lineTo(x, 18); }
        break;
      case "blend":
        ctx.arc(9, 12, 5.5, 0, Math.PI * 2);
        ctx.moveTo(20.5, 12); ctx.arc(15, 12, 5.5, 0, Math.PI * 2);
        break;
    }
    ctx.stroke();
  }
}

function startEngine() {
  try {
    engine = createEngine(canvas, resolution);
    history.length = 0;
    for (const choice of patternButtons.filter(button => {
      const pattern = Number(button.dataset.pattern);
      return isFluidPattern(pattern) && !isSeedPattern(pattern);
    })) {
      choice.disabled = !engine.supportsLava;
      choice.title = engine.supportsLava ? "" : "This pattern requires compatible floating-point WebGL rendering.";
    }
    showPattern(engine.supportsLava ? RIBBONS_PATTERN : 1);
    engine.configureMomentum(carryMomentum.checked);
    updateCurrent();
    engine.preset(selectedPattern, 17);
    render();
    schedule();
    exportButton.disabled = false;
    motionButton.disabled = false;
    undoButton.disabled = true;
    error.hidden = true;
    document.querySelector("#dimensions").textContent = `${canvas.width} × ${canvas.height}`;
  } catch (cause) {
    console.error(cause);
    error.textContent = "The marbling canvas needs WebGL 2. Try a browser with hardware acceleration enabled.";
    error.hidden = false;
  }
}

canvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  finishStroke();
  settling = undefined;
  pending.length = 0;
  engine = undefined;
  if (frame) cancelAnimationFrame(frame);
  frame = lastAnimation = 0;
  exportButton.disabled = undoButton.disabled = motionButton.disabled = true;
  cursor.hidden = true;
  error.textContent = "Graphics connection lost. The canvas will restart when it reconnects.";
  error.hidden = false;
});
canvas.addEventListener("webglcontextrestored", startEngine);

updatePalette();
selectTool(selectedTool);
showMotion();
startEngine();
