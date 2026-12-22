import demoScore from "../../tests/fixtures/stress-band.musicxml?raw";
import { createConfig, engravingKey, frameOptions, staffColor, styleKey } from "../config/schema.js";
import { engraveScore } from "../core/engrave.js";
import { createFrame, viewModes } from "../core/frame.js";
import { PlaybackClock } from "../playback/clock.js";
import { CanvasRenderer } from "./canvas-renderer.js";

const elements = {
  app: document.querySelector(".app"),
  canvas: document.querySelector("#scoreCanvas"),
  dropZone: document.querySelector("#dropZone"),
  sidebarToggle: document.querySelector("#sidebarToggle"),
  restartButton: document.querySelector("#restartButton"),
  playPauseButton: document.querySelector("#playPauseButton"),
  previousPageButton: document.querySelector("#previousPageButton"),
  nextPageButton: document.querySelector("#nextPageButton"),
  pageStatus: document.querySelector("#pageStatus"),
  scrubber: document.querySelector("#scrubber"),
  speedSelect: document.querySelector("#speedSelect"),
  viewModeInputs: document.querySelectorAll("input[name=\"viewMode\"]"),
  backgroundColorInput: document.querySelector("#backgroundColorInput"),
  staffColorInput: document.querySelector("#staffColorInput"),
  noteColorInput: document.querySelector("#noteColorInput"),
  fadeInput: document.querySelector("#fadeInput"),
  fadeHint: document.querySelector("#fadeHint"),
  scaleInput: document.querySelector("#scaleInput"),
  measuresPerPageInput: document.querySelector("#measuresPerPageInput"),
  staffControls: document.querySelector("#staffControls"),
  showAllStavesButton: document.querySelector("#showAllStavesButton"),
  configEditor: document.querySelector("#configEditor"),
  applyConfigButton: document.querySelector("#applyConfigButton"),
  resetConfigButton: document.querySelector("#resetConfigButton"),
  recordButton: document.querySelector("#recordButton"),
  downloadLink: document.querySelector("#downloadLink"),
  currentTime: document.querySelector("#currentTime"),
  totalTime: document.querySelector("#totalTime"),
  statusText: document.querySelector("#statusText"),
  scoreMeta: document.querySelector("#scoreMeta"),
  fileInput: document.querySelector("#fileInput"),
};

const sidebarStorageKey = "sheetvis.sidebar";
const seekStepSeconds = 5;

const renderer = new CanvasRenderer(elements.canvas);
let config = createConfig();
let source = { musicXml: demoScore, name: "Demo score" };
let score = null;
let clock = new PlaybackClock({ durationSeconds: 0 });
let renderInFlight = false;
let renderAgain = false;

initialize();

function initialize() {
  elements.playPauseButton.addEventListener("click", togglePlayback);
  elements.restartButton.addEventListener("click", () => seekTo(0));
  elements.sidebarToggle.addEventListener("click", () => setSidebarOpen(elements.app.dataset.sidebar !== "open"));
  elements.previousPageButton.addEventListener("click", () => showPage(-1));
  elements.nextPageButton.addEventListener("click", () => showPage(1));
  elements.speedSelect.addEventListener("change", () => clock.setSpeed(elements.speedSelect.value));
  elements.scrubber.addEventListener("input", () => seekTo(Number(elements.scrubber.value)));
  for (const input of [
    ...elements.viewModeInputs,
    elements.backgroundColorInput,
    elements.staffColorInput,
    elements.noteColorInput,
    elements.fadeInput,
    elements.scaleInput,
    elements.measuresPerPageInput,
  ]) {
    input.addEventListener(input.type === "color" ? "input" : "change", updateConfigFromControls);
  }
  elements.applyConfigButton.addEventListener("click", applyConfigFromEditor);
  elements.resetConfigButton.addEventListener("click", () => setConfig(createConfig(), "Config reset."));
  elements.recordButton.addEventListener("click", recordWebm);
  elements.showAllStavesButton.addEventListener("click", () => setConfig(createConfig({ ...config, hiddenStaves: [] })));
  elements.fileInput.addEventListener("change", () => {
    const file = elements.fileInput.files?.[0];
    elements.fileInput.value = "";
    loadFile(file);
  });
  setupDragAndDrop();
  document.addEventListener("keydown", handleShortcut);

  setSidebarOpen(readSidebarPreference());
  syncControls();
  engrave();
  requestAnimationFrame(tick);
}

function tick(timestampMs) {
  if (clock.state === "playing") {
    clock.update(timestampMs);
    requestRender();
  }
  requestAnimationFrame(tick);
}

// Draws the current time. Rasterising a new page is async, so renders never
// overlap; a request made mid-render triggers one more pass afterwards.
async function requestRender() {
  if (renderInFlight) {
    renderAgain = true;
    return;
  }
  renderInFlight = true;
  try {
    do {
      renderAgain = false;
      await renderNow();
    } while (renderAgain);
  } finally {
    renderInFlight = false;
  }
}

async function renderNow() {
  updateTransportUi();
  if (!score) {
    return;
  }

  // Before the first play nothing is revealed; afterwards the frame follows the clock.
  const timeSeconds = clock.state === "idle" && clock.currentTimeSeconds === 0 ? -1 : clock.currentTimeSeconds;
  const frame = createFrame(score.model, timeSeconds, frameOptions(config));
  if (!renderer.isReady(frame)) {
    await renderer.prepare(frame);
  }
  renderer.draw(frame);
  updatePageUi(frame.pageIndex);
}

async function engrave() {
  const engravedFor = engravingKey(config);
  setStatus("Engraving…");
  try {
    const engraved = await engraveScore({ ...source, config });
    score = { ...engraved, engravedFor };
    renderer.setScore(score.pages, config);
    const previousTime = clock.currentTimeSeconds;
    const wasPlaying = clock.state === "playing";
    clock = new PlaybackClock({ durationSeconds: score.model.durationSeconds });
    clock.setSpeed(elements.speedSelect.value);
    if (previousTime > 0) {
      clock.seek(Math.min(previousTime, score.model.durationSeconds));
    }
    if (wasPlaying) {
      clock.play();
    }
    elements.scrubber.max = String(score.model.durationSeconds);
    elements.totalTime.textContent = formatTime(score.model.durationSeconds);
    elements.scoreMeta.textContent = score.title || source.name;
    renderStaffControls();
    const shown = score.staves.filter((staff) => !staff.hidden).length;
    const staffCount = shown === score.staves.length ? `${shown} staves` : `${shown} of ${score.staves.length} staves`;
    setStatus(`Engraved ${score.pages.length} page${score.pages.length === 1 ? "" : "s"}, ${staffCount}.`);
    requestRender();
  } catch (error) {
    setStatus(`Could not engrave ${source.name}: ${error.message}`);
  }
}

function updateTransportUi() {
  const playing = clock.state === "playing";
  const duration = clock.durationSeconds || 1;
  elements.scrubber.value = String(clock.currentTimeSeconds);
  elements.scrubber.style.setProperty("--progress", `${(clock.currentTimeSeconds / duration) * 100}%`);
  elements.currentTime.textContent = formatTime(clock.currentTimeSeconds);
  elements.playPauseButton.setAttribute("aria-label", playing ? "Pause" : "Play");
  elements.playPauseButton.querySelector("use").setAttribute("href", playing ? "#icon-pause" : "#icon-play");
}

function seekTo(seconds) {
  clock.seek(seconds);
  requestRender();
}

function togglePlayback() {
  if (clock.state === "playing") {
    clock.pause();
  } else {
    clock.play();
  }
  requestRender();
}

function showPage(offset) {
  if (!score) {
    return;
  }
  const frame = createFrame(score.model, clock.currentTimeSeconds, frameOptions(config));
  const pageIndex = Math.min(score.model.pages.length - 1, Math.max(0, frame.pageIndex + offset));
  const firstSystem = score.model.systems[score.model.pages[pageIndex].systemIndexes[0]];
  clock.pause();
  clock.seek(firstSystem ? firstSystem.start : 0);
  requestRender();
}

function updatePageUi(pageIndex) {
  const pageCount = score?.model.pages.length ?? 1;
  elements.pageStatus.textContent = `${pageIndex + 1} / ${pageCount}`;
  elements.previousPageButton.disabled = pageIndex <= 0;
  elements.nextPageButton.disabled = pageIndex >= pageCount - 1;
}

function setConfig(nextConfig, message) {
  const needsEngrave = !score || engravingKey(nextConfig) !== score.engravedFor;
  const styleChanged = styleKey(nextConfig) !== styleKey(config);
  config = nextConfig;
  elements.canvas.width = config.canvas.width;
  elements.canvas.height = config.canvas.height;
  syncControls();
  if (needsEngrave) {
    engrave();
  } else {
    if (styleChanged) {
      renderer.setStyle(config);
    }
    renderer.config = config;
    renderStaffControls();
    requestRender();
  }
  if (message) {
    setStatus(message);
  }
}

function updateConfigFromControls() {
  const staffColors = {};
  for (const input of elements.staffControls.querySelectorAll("input[data-staff]")) {
    // Inputs still showing the previous default colour follow the default.
    if (input.value !== config.score.noteColor) {
      staffColors[input.dataset.staff] = input.value;
    }
  }
  setConfig(createConfig({
    ...config,
    canvas: { ...config.canvas, background: elements.backgroundColorInput.value },
    score: {
      ...config.score,
      staffColor: elements.staffColorInput.value,
      noteColor: elements.noteColorInput.value,
      scale: Number(elements.scaleInput.value) || config.score.scale,
      measuresPerPage: Math.max(0, Math.round(Number(elements.measuresPerPageInput.value) || 0)),
    },
    staffColors,
    view: { mode: selectedViewMode() },
    reveal: { ...config.reveal, fadeMs: Math.max(0, Number(elements.fadeInput.value) || 0) },
  }));
}

function applyConfigFromEditor() {
  try {
    setConfig(createConfig(JSON.parse(elements.configEditor.value)), "Config applied.");
  } catch (error) {
    setStatus(`Config error: ${error.message}`);
  }
}

function syncControls() {
  elements.backgroundColorInput.value = config.canvas.background;
  elements.staffColorInput.value = config.score.staffColor;
  elements.noteColorInput.value = config.score.noteColor;
  elements.fadeInput.value = String(config.reveal.fadeMs);
  elements.scaleInput.value = String(config.score.scale);
  elements.measuresPerPageInput.value = String(config.score.measuresPerPage);
  for (const input of elements.viewModeInputs) {
    input.checked = input.value === config.view.mode;
  }
  elements.fadeHint.textContent = Number(config.reveal.fadeMs) === 0 ? "instant" : "ms";
  elements.configEditor.value = JSON.stringify(config, null, 2);
}

function renderStaffControls() {
  const staves = score?.staves ?? [];
  // Multi-staff instruments share a label, so number their staves.
  const counts = new Map();
  for (const staff of staves) {
    counts.set(staff.label, (counts.get(staff.label) ?? 0) + 1);
  }
  const seen = new Map();
  const hidden = new Set(config.hiddenStaves);
  const visibleCount = staves.filter((staff) => !hidden.has(staff.n)).length;

  elements.staffControls.replaceChildren(...staves.map((staff) => {
    const index = (seen.get(staff.label) ?? 0) + 1;
    seen.set(staff.label, index);
    const name = counts.get(staff.label) > 1 ? `${staff.label} ${index}` : staff.label;
    const isHidden = hidden.has(staff.n);

    const row = document.createElement("div");
    row.className = "staff-row";
    row.dataset.staff = String(staff.n);
    if (isHidden) {
      row.dataset.hidden = "";
    }

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "icon-button";
    toggle.setAttribute("aria-pressed", String(!isHidden));
    toggle.setAttribute("aria-label", `${isHidden ? "Show" : "Hide"} ${name}`);
    toggle.title = isHidden ? "Show staff" : "Hide staff";
    // Keep at least one staff on screen.
    toggle.disabled = !isHidden && visibleCount <= 1;
    toggle.innerHTML = `<svg class="icon"><use href="${isHidden ? "#icon-eye-off" : "#icon-eye"}"/></svg>`;
    toggle.addEventListener("click", () => setStaffHidden(staff.n, !isHidden));

    const number = document.createElement("span");
    number.className = "staff-number";
    number.textContent = String(staff.n);
    const text = document.createElement("span");
    text.className = "staff-name";
    text.textContent = name;
    text.title = name;

    const input = document.createElement("input");
    input.type = "color";
    input.className = "swatch";
    input.value = staffColor(config, staff.n);
    input.dataset.staff = String(staff.n);
    input.disabled = isHidden;
    input.setAttribute("aria-label", `${name} colour`);
    input.addEventListener("input", updateConfigFromControls);

    row.append(toggle, number, text, input);
    return row;
  }));
  elements.showAllStavesButton.hidden = hidden.size === 0;
}

function setStaffHidden(staffN, hide) {
  const hidden = new Set(config.hiddenStaves);
  if (hide) {
    hidden.add(staffN);
  } else {
    hidden.delete(staffN);
  }
  setConfig(createConfig({ ...config, hiddenStaves: [...hidden] }));
}

async function loadFile(file) {
  if (!file) {
    return;
  }
  if (!/\.(xml|musicxml|mxl)$/i.test(file.name)) {
    setStatus(`${file.name} is not a MusicXML file.`);
    return;
  }
  source = file.name.match(/\.mxl$/i)
    ? { mxlBuffer: await file.arrayBuffer(), name: file.name }
    : { musicXml: await file.text(), name: file.name };
  clock.pause();
  clock.seek(0);
  config = createConfig({ ...config, staffColors: {}, hiddenStaves: [] });
  syncControls();
  await engrave();
}

// Real-time capture of the preview canvas. For frame-exact video with audio,
// use the command-line exporter (npm run export).
async function recordWebm() {
  if (!score || typeof MediaRecorder === "undefined" || !elements.canvas.captureStream) {
    setStatus("Recording is not supported in this browser. Use npm run export instead.");
    return;
  }
  elements.recordButton.disabled = true;
  const stream = elements.canvas.captureStream(config.canvas.fps);
  const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
  const chunks = [];
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
  const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve, { once: true }));

  clock.pause();
  clock.seek(0);
  clock.setSpeed(1);
  await requestRender();
  recorder.start();
  clock.play();
  setStatus("Recording… (plays the whole score in real time)");
  await new Promise((resolve) => {
    const check = () => (clock.state === "playing" ? setTimeout(check, 100) : resolve());
    check();
  });
  recorder.stop();
  await stopped;

  elements.downloadLink.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
  elements.downloadLink.download = "sheetvis.webm";
  elements.downloadLink.hidden = false;
  elements.recordButton.disabled = false;
  clock.setSpeed(elements.speedSelect.value);
  setStatus("Recording ready.");
}

function selectedViewMode() {
  const checked = [...elements.viewModeInputs].find((input) => input.checked);
  return checked?.value === viewModes.scroll ? viewModes.scroll : viewModes.page;
}

function setSidebarOpen(open) {
  elements.app.dataset.sidebar = open ? "open" : "closed";
  elements.sidebarToggle.setAttribute("aria-pressed", String(open));
  try {
    localStorage.setItem(sidebarStorageKey, open ? "open" : "closed");
  } catch {
    // Storage can be unavailable (private windows); the toggle still works.
  }
}

function readSidebarPreference() {
  try {
    return localStorage.getItem(sidebarStorageKey) !== "closed";
  } catch {
    return true;
  }
}

function setupDragAndDrop() {
  let depth = 0;
  const zone = elements.dropZone;
  zone.addEventListener("dragenter", (event) => {
    event.preventDefault();
    depth += 1;
    zone.dataset.dragging = "";
  });
  zone.addEventListener("dragover", (event) => event.preventDefault());
  zone.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) {
      delete zone.dataset.dragging;
    }
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    depth = 0;
    delete zone.dataset.dragging;
    loadFile(event.dataTransfer?.files?.[0]);
  });
}

function handleShortcut(event) {
  const target = event.target;
  const typing = target instanceof HTMLElement
    && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
    && !(target instanceof HTMLInputElement && ["range", "radio", "color"].includes(target.type));
  if (typing || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }

  // A focused button already responds to Space by clicking itself.
  if (event.code === "Space" && !["BUTTON", "SUMMARY", "A"].includes(target.tagName)) {
    event.preventDefault();
    togglePlayback();
  } else if (event.key === "Home") {
    event.preventDefault();
    seekTo(0);
  } else if (event.key === "ArrowLeft" && target !== elements.scrubber) {
    seekTo(clock.currentTimeSeconds - seekStepSeconds);
  } else if (event.key === "ArrowRight" && target !== elements.scrubber) {
    seekTo(clock.currentTimeSeconds + seekStepSeconds);
  }
}

function setStatus(message) {
  elements.statusText.textContent = message;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds - minutes * 60;
  return `${minutes}:${remaining.toFixed(1).padStart(4, "0")}`;
}
