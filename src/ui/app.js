import demoScore from "../../tests/fixtures/stress-band.musicxml?raw";
import { createConfig, engravingKey, frameOptions, staffColor, styleKey } from "../config/schema.js";
import { engraveScore } from "../core/engrave.js";
import { createFrame, viewModes } from "../core/frame.js";
import { createProjectFile, projectFilename, readProjectFile, safeFilename } from "../core/project-file.js";
import { minRangeSeconds, normalizeRange, parseTime, rangeAroundScore, resolveRange } from "../core/range.js";
import { audioToScore, mergePins, pinsFromTaps, scoreToAudio, setPin } from "../core/sync.js";
import { AudioClock, PlaybackClock } from "../playback/clock.js";
import { CanvasRenderer } from "./canvas-renderer.js";
import {
  deleteProject,
  fingerprint,
  getFile,
  getMeta,
  getProject,
  listProjects,
  putFile,
  putProject,
  removeUnusedFiles,
  requestPersistence,
  setMeta,
  storageAvailable,
} from "./storage.js";
import { SyncTimeline } from "./sync-timeline.js";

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
  exportButton: document.querySelector("#exportButton"),
  exportLabel: document.querySelector("#exportLabel"),
  downloadLink: document.querySelector("#downloadLink"),
  currentTime: document.querySelector("#currentTime"),
  totalTime: document.querySelector("#totalTime"),
  statusText: document.querySelector("#statusText"),
  scoreMeta: document.querySelector("#scoreMeta"),
  fileInput: document.querySelector("#fileInput"),
  audioInput: document.querySelector("#audioInput"),
  barStatus: document.querySelector("#barStatus"),
  modeTabs: document.querySelectorAll(".mode-tab"),
  syncCanvas: document.querySelector("#syncCanvas"),
  syncEmpty: document.querySelector("#syncEmpty"),
  syncAudioInput: document.querySelector("#syncAudioInput"),
  syncCurrentTime: document.querySelector("#syncCurrentTime"),
  syncTotalTime: document.querySelector("#syncTotalTime"),
  followInput: document.querySelector("#followInput"),
  zoomInButton: document.querySelector("#zoomInButton"),
  zoomOutButton: document.querySelector("#zoomOutButton"),
  zoomStatus: document.querySelector("#zoomStatus"),
  fitButton: document.querySelector("#fitButton"),
  nudgeButtons: document.querySelectorAll("[data-nudge]"),
  pinList: document.querySelector("#pinList"),
  pinListEmpty: document.querySelector("#pinListEmpty"),
  pinCount: document.querySelector("#pinCount"),
  recentMenu: document.querySelector("#recentMenu"),
  recentList: document.querySelector("#recentList"),
  projectInput: document.querySelector("#projectInput"),
  saveProjectButton: document.querySelector("#saveProjectButton"),
  saveProjectDetails: document.querySelector("#saveProjectDetails"),
  saveProjectNoAudioButton: document.querySelector("#saveProjectNoAudioButton"),
  notice: document.querySelector("#notice"),
  clearPinsButton: document.querySelector("#clearPinsButton"),
  audioName: document.querySelector("#audioName"),
  removeAudioButton: document.querySelector("#removeAudioButton"),
  syncBarInput: document.querySelector("#syncBarInput"),
  tapUnitInputs: document.querySelectorAll("input[name=\"tapUnit\"]"),
  tapButton: document.querySelector("#tapButton"),
  pinBarButton: document.querySelector("#pinBarButton"),
  syncHint: document.querySelector("#syncHint"),
  rangeStartInput: document.querySelector("#rangeStartInput"),
  rangeEndInput: document.querySelector("#rangeEndInput"),
  rangeStartButton: document.querySelector("#rangeStartButton"),
  rangeEndButton: document.querySelector("#rangeEndButton"),
  fitRangeButton: document.querySelector("#fitRangeButton"),
  clearRangeButton: document.querySelector("#clearRangeButton"),
  rangeHint: document.querySelector("#rangeHint"),
};

const defaultSyncHint = elements.syncHint.textContent;

const sidebarStorageKey = "sheetvis.sidebar";
const modeStorageKey = "sheetvis.mode";
const seekStepSeconds = 5;
// Older browsers have no video encoder and record in real time instead.
const canExportMp4 = typeof VideoEncoder !== "undefined";

const renderer = new CanvasRenderer(elements.canvas);
const timeline = new SyncTimeline(elements.syncCanvas, {
  onSeek: (seconds) => seekTo(seconds),
  onPinMove: movePin,
  onPinRemove: (index) => removePin(index),
  onRangeChange: dragRange,
  onViewChange: () => updateZoomUi(),
});
let config = createConfig();
let source = { musicXml: demoScore, name: "Demo score" };
let score = null;
let clock = new PlaybackClock({ durationSeconds: 0 });
// The loaded recording: { element, file, name, url, peaks }.
let audio = null;
// Tap mode in progress: { targets, taps, firstBar, unit }.
let tapping = null;
// What is being autosaved: the open score's fingerprint and its audio's.
let project = { scoreHash: null, audioHash: null };
let storageOk = false;
let saveTimer = null;
let saving = Promise.resolve();
let savedAudioHash = null;
// Cancels the MP4 export in progress, if any.
let exporting = null;
let renderInFlight = false;
let renderAgain = false;

initialize();

function initialize() {
  elements.playPauseButton.addEventListener("click", togglePlayback);
  elements.restartButton.addEventListener("click", () => seekTo(videoRange().start));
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
  elements.exportButton.addEventListener("click", startExport);
  if (!canExportMp4) {
    elements.exportLabel.textContent = "Record WebM";
  }
  window.addEventListener("beforeunload", (event) => {
    if (exporting) {
      event.preventDefault();
    }
  });
  elements.showAllStavesButton.addEventListener("click", () => setConfig(createConfig({ ...config, hiddenStaves: [] })));
  elements.fileInput.addEventListener("change", () => {
    const file = elements.fileInput.files?.[0];
    elements.fileInput.value = "";
    loadFile(file);
  });
  for (const input of [elements.audioInput, elements.syncAudioInput]) {
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.value = "";
      loadAudio(file);
    });
  }
  for (const tab of elements.modeTabs) {
    tab.addEventListener("click", () => setMode(tab.dataset.mode));
  }
  elements.zoomInButton.addEventListener("click", () => timeline.zoom(2));
  elements.zoomOutButton.addEventListener("click", () => timeline.zoom(0.5));
  elements.fitButton.addEventListener("click", () => timeline.fit());
  elements.followInput.addEventListener("change", () => {
    timeline.follow = elements.followInput.checked;
  });
  for (const button of elements.nudgeButtons) {
    button.addEventListener("click", () => nudgePins(Number(button.dataset.nudge)));
  }
  elements.removeAudioButton.addEventListener("click", removeAudio);
  elements.clearPinsButton.addEventListener("click", () => {
    setPins([]);
    setSyncHint("Pins cleared. The score plays at its written tempo.");
  });
  elements.pinBarButton.addEventListener("click", pinBarHere);
  for (const [edge, input, button] of [
    ["start", elements.rangeStartInput, elements.rangeStartButton],
    ["end", elements.rangeEndInput, elements.rangeEndButton],
  ]) {
    input.addEventListener("change", () => {
      const seconds = parseTime(input.value);
      if (seconds === null) {
        renderRange();
      } else {
        setRangeEdge(edge, seconds);
      }
    });
    button.addEventListener("click", () => setRangeEdge(edge, clock.currentTimeSeconds));
  }
  elements.fitRangeButton.addEventListener("click", fitRangeToScore);
  elements.clearRangeButton.addEventListener("click", () => setRange({ start: null, end: null }));
  elements.tapButton.addEventListener("click", (event) => {
    event.currentTarget.blur();
    if (tapping) {
      finishTapping();
    } else {
      startTapping();
    }
  });
  setMode(readStoredMode());
  setupDragAndDrop();
  document.addEventListener("keydown", handleShortcut);

  setSidebarOpen(readSidebarPreference());
  syncControls();
  elements.recentMenu.addEventListener("toggle", () => {
    if (elements.recentMenu.open) {
      renderProjectMenu();
    }
  });
  elements.projectInput.addEventListener("change", () => {
    const file = elements.projectInput.files?.[0];
    elements.projectInput.value = "";
    elements.recentMenu.open = false;
    loadFile(file);
  });
  elements.saveProjectButton.addEventListener("click", () => saveProjectFile({ withAudio: true }));
  elements.saveProjectNoAudioButton.addEventListener("click", () => saveProjectFile({ withAudio: false }));
  document.addEventListener("pointerdown", (event) => {
    if (elements.recentMenu.open && !elements.recentMenu.contains(event.target)) {
      elements.recentMenu.open = false;
    }
  });
  window.addEventListener("pagehide", () => saveNow());
  startSession();
  requestAnimationFrame(tick);
}

function tick(timestampMs) {
  if (clock.state === "playing") {
    const before = clock.currentTimeSeconds;
    clock.update(timestampMs);
    stopAtRangeEnd(before);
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
  const timeSeconds = clock.state === "idle" && clock.currentTimeSeconds === 0 ? -1 : currentScoreTime();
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
    rebuildClock();
    renderPins();
    elements.scoreMeta.textContent = score.title || source.name;
    renderStaffControls();
    updateSyncControls();
    const shown = score.staves.filter((staff) => !staff.hidden).length;
    const staffCount = shown === score.staves.length ? `${shown} staves` : `${shown} of ${score.staves.length} staves`;
    setStatus(`Engraved ${score.pages.length} page${score.pages.length === 1 ? "" : "s"}, ${staffCount}.`);
    requestRender();
    return true;
  } catch (error) {
    setStatus(`Could not engrave ${source.name}: ${error.message}`);
    return false;
  }
}

// Video time is audio time. The score is placed in it by the sync pins.
function pins() {
  return config.sync.pins;
}

function currentScoreTime() {
  return audioToScore(pins(), clock.currentTimeSeconds);
}

function videoDuration() {
  const scoreEnd = score ? scoreToAudio(pins(), score.model.durationSeconds) : 0;
  return Math.max(0, scoreEnd, audio ? audio.element.duration || 0 : 0);
}

// The part of the song that goes into the video.
function videoRange() {
  return resolveRange(config.video, clock.durationSeconds);
}

// Playback stops where the video will. Playing on from there is allowed, and
// tapping along isn't interrupted.
function stopAtRangeEnd(before) {
  const { end } = videoRange();
  if (!tapping && clock.state === "playing" && end < clock.durationSeconds
    && before < end && clock.currentTimeSeconds >= end) {
    clock.pause();
    clock.seek(end);
  }
}

// Swaps in a clock for the current audio and duration, keeping the position.
function rebuildClock() {
  const previousTime = clock.currentTimeSeconds;
  const wasPlaying = clock.state === "playing";
  clock.pause();
  const durationSeconds = videoDuration();
  clock = audio
    ? new AudioClock({ audio: audio.element, durationSeconds })
    : new PlaybackClock({ durationSeconds });
  clock.setSpeed(elements.speedSelect.value);
  if (previousTime > 0) {
    clock.seek(Math.min(previousTime, durationSeconds));
  }
  if (wasPlaying) {
    clock.play();
  }
  elements.scrubber.max = String(durationSeconds);
  elements.totalTime.textContent = formatTime(durationSeconds);
  elements.syncTotalTime.textContent = formatTime(durationSeconds);
  updateTimelineData();
}

function updateTransportUi() {
  const playing = clock.state === "playing";
  const duration = clock.durationSeconds || 1;
  elements.syncCurrentTime.textContent = formatTime(clock.currentTimeSeconds);
  timeline.setTime(clock.currentTimeSeconds, { playing });
  elements.barStatus.textContent = barStatusText(currentScoreTime());
  elements.scrubber.value = String(clock.currentTimeSeconds);
  elements.scrubber.style.setProperty("--progress", `${(clock.currentTimeSeconds / duration) * 100}%`);
  elements.currentTime.textContent = formatTime(clock.currentTimeSeconds);
  elements.playPauseButton.setAttribute("aria-label", playing ? "Pause" : "Play");
  elements.playPauseButton.querySelector("use").setAttribute("href", playing ? "#icon-pause" : "#icon-play");
}

function seekTo(seconds) {
  clock.seek(seconds);
  requestRender();
  scheduleSave();
}

function togglePlayback() {
  if (clock.state === "playing") {
    clock.pause();
    scheduleSave();
    if (tapping) {
      finishTapping();
    }
  } else {
    const { start } = videoRange();
    // From the top, or again after the end: begin where the video does.
    if (clock.state === "idle" && (clock.currentTimeSeconds === 0 || clock.currentTimeSeconds >= clock.durationSeconds)) {
      clock.seek(start);
    }
    clock.play();
  }
  requestRender();
}

function showPage(offset) {
  if (!score) {
    return;
  }
  const frame = createFrame(score.model, currentScoreTime(), frameOptions(config));
  const pageIndex = Math.min(score.model.pages.length - 1, Math.max(0, frame.pageIndex + offset));
  const firstSystem = score.model.systems[score.model.pages[pageIndex].systemIndexes[0]];
  clock.pause();
  clock.seek(Math.max(0, scoreToAudio(pins(), firstSystem ? firstSystem.start : 0)));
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
  const syncChanged = JSON.stringify(nextConfig.sync) !== JSON.stringify(config.sync);
  const rangeChanged = JSON.stringify(nextConfig.video) !== JSON.stringify(config.video);
  config = nextConfig;
  if (syncChanged && score) {
    rebuildClock();
    renderPins();
  } else if (rangeChanged) {
    updateTimelineData();
  }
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
  scheduleSave();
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
  // .sheetvis is what the first projects were called.
  if (/\.(svis|sheetvis)$/i.test(file.name)) {
    await openProjectFile(file);
    return;
  }
  if (!/\.(xml|musicxml|mxl)$/i.test(file.name)) {
    setStatus(`${file.name} is not a score or a SheetVis project.`);
    return;
  }
  const compressed = /\.mxl$/i.test(file.name);
  const data = compressed ? await file.arrayBuffer() : await file.text();
  await openScore(sourceFrom(data, file.name), data, { type: file.type });
}

function sourceFrom(data, name) {
  return typeof data === "string"
    ? { musicXml: data, name }
    // Verovio may take ownership of the buffer, so give it a copy.
    : { mxlBuffer: data.slice(0), name };
}

// Opens a score, restoring everything saved for it (settings, pins, audio,
// playback position) if it has been opened before. `imported` is the content of
// a project file, which takes the place of anything saved here.
async function openScore(nextSource, data, { type = "", offerPrevious = true, imported = null } = {}) {
  await flushSave();
  clock.pause();
  clock.seek(0);
  if (tapping) {
    finishTapping({ discard: true });
  }
  hideNotice();

  let scoreHash = null;
  let saved = null;
  if (storageOk) {
    try {
      scoreHash = await fingerprint(data);
      saved = await getProject(scoreHash);
      await putFile({ hash: scoreHash, kind: "score", name: nextSource.name, type, data });
      await setMeta("lastScore", scoreHash);
    } catch (error) {
      console.warn("Could not store the score:", error);
    }
  }

  if (imported) {
    saved = { config: imported.config, time: imported.time, audioHash: await findImportedAudio(imported.audio, saved) };
  }

  const loadedAudioHash = audio ? project.audioHash : null;
  source = nextSource;
  // A score seen before gets its own settings back; a new one starts fresh but
  // keeps whatever audio is loaded, in case the song was loaded first.
  project = { scoreHash, audioHash: saved ? saved.audioHash ?? null : project.audioHash };
  config = saved
    ? createConfig(saved.config)
    : createConfig({ ...config, staffColors: {}, hiddenStaves: [], sync: { pins: [] } });
  elements.canvas.width = config.canvas.width;
  elements.canvas.height = config.canvas.height;
  syncControls();

  if (saved) {
    if (saved.audioHash && saved.audioHash !== loadedAudioHash) {
      await restoreAudio(saved.audioHash);
    } else if (!saved.audioHash && audio) {
      removeAudio();
    }
    if (imported?.audio?.data) {
      const { name, type: audioType, data: audioData } = imported.audio;
      await loadAudio(new File([audioData], name, { type: audioType }), { quiet: true });
    }
  }
  if (!imported) {
    savedAudioHash = project.audioHash;
  }

  const engraved = await engrave();
  if (saved?.time > 0) {
    seekTo(Math.min(saved.time, clock.durationSeconds));
  }
  if (scoreHash && (!saved || imported)) {
    scheduleSave();
  }
  if (scoreHash && !saved && offerPrevious) {
    offerPreviousVersion();
  }
  return engraved;
}

function startExport() {
  if (exporting) {
    exporting.abort();
  } else if (canExportMp4) {
    exportVideo();
  } else {
    recordWebm();
  }
}

async function exportVideo() {
  if (!score) {
    return;
  }
  const controller = new AbortController();
  exporting = controller;
  const title = score.title || source.name;
  const range = videoRange();
  const startedAt = performance.now();
  elements.exportLabel.textContent = "Cancel";
  elements.downloadLink.hidden = true;
  setStatus("Preparing the video…");
  try {
    // Loaded on demand to keep the page itself light.
    const { exportMp4 } = await import("../export/mp4.js");
    const { blob, silent } = await exportMp4({
      pages: score.pages,
      model: score.model,
      // A copy, so changes made meanwhile don't end up halfway through.
      config: structuredClone(config),
      audioFile: audio?.file ?? null,
      startSeconds: range.start,
      endSeconds: range.end,
      signal: controller.signal,
      onProgress: (fraction) => {
        const elapsed = (performance.now() - startedAt) / 1000;
        const left = elapsed > 2 ? `, about ${formatTime((elapsed / fraction) * (1 - fraction), 0)} left` : "";
        setStatus(`Exporting ${Math.floor(fraction * 100)}%${left}`);
      },
    });
    offerDownload(blob, safeFilename(title, ".mp4"));
    elements.downloadLink.click();
    setStatus(`Exported ${elements.downloadLink.download} (${formatSize(blob.size)})${
      silent ? ", without sound: this browser can't encode audio" : ""}.`);
  } catch (error) {
    setStatus(controller.signal.aborted ? "Export canceled." : `Could not export: ${error.message}`);
  } finally {
    exporting = null;
    elements.exportLabel.textContent = "Export MP4";
  }
}

function offerDownload(blob, name) {
  URL.revokeObjectURL(elements.downloadLink.href);
  elements.downloadLink.href = URL.createObjectURL(blob);
  elements.downloadLink.download = name;
  elements.downloadLink.hidden = false;
}

// Real-time capture of the preview, for browsers that can't encode video.
async function recordWebm() {
  if (!score || typeof MediaRecorder === "undefined" || !elements.canvas.captureStream) {
    setStatus("Recording is not supported in this browser. Use npm run export instead.");
    return;
  }
  elements.exportButton.disabled = true;
  const stream = elements.canvas.captureStream(config.canvas.fps);
  const audioTrack = audio?.element.captureStream?.().getAudioTracks()[0];
  if (audioTrack) {
    stream.addTrack(audioTrack);
  }
  const recorder = new MediaRecorder(stream, { mimeType: audioTrack ? "video/webm;codecs=vp8,opus" : "video/webm" });
  const chunks = [];
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
  const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve, { once: true }));

  clock.pause();
  clock.seek(videoRange().start);
  clock.setSpeed(1);
  await requestRender();
  recorder.start();
  clock.play();
  setStatus(audioTrack ? "Recording with audio… (plays in real time)" : "Recording… (plays in real time)");
  await new Promise((resolve) => {
    const check = () => (clock.state === "playing" ? setTimeout(check, 100) : resolve());
    check();
  });
  recorder.stop();
  await stopped;

  offerDownload(new Blob(chunks, { type: "video/webm" }), "sheetvis.webm");
  elements.exportButton.disabled = false;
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
    const file = event.dataTransfer?.files?.[0];
    if (file && isAudioFile(file)) {
      loadAudio(file);
    } else {
      loadFile(file);
    }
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
  if (tapping && event.code === "KeyT" && !event.repeat) {
    event.preventDefault();
    recordTap();
    return;
  }
  if (tapping && event.key === "Escape") {
    event.preventDefault();
    finishTapping();
    return;
  }

  if (event.code === "Space" && !["BUTTON", "SUMMARY", "A"].includes(target.tagName)) {
    event.preventDefault();
    togglePlayback();
  } else if (event.key === "Home") {
    event.preventDefault();
    seekTo(videoRange().start);
  } else if (event.code === "KeyI" && elements.app.dataset.mode === "sync" && !event.repeat) {
    setRangeEdge("start", clock.currentTimeSeconds);
  } else if (event.code === "KeyO" && elements.app.dataset.mode === "sync" && !event.repeat) {
    setRangeEdge("end", clock.currentTimeSeconds);
  } else if (event.key === "ArrowLeft" && target !== elements.scrubber) {
    seekTo(clock.currentTimeSeconds - seekStepSeconds);
  } else if (event.key === "ArrowRight" && target !== elements.scrubber) {
    seekTo(clock.currentTimeSeconds + seekStepSeconds);
  }
}

// ---- Audio ----

function isAudioFile(file) {
  return file.type.startsWith("audio/") || /\.(mp3|wav|flac|ogg|oga|m4a|aac|opus)$/i.test(file.name);
}

// `hash` is set when the file comes from storage; `quiet` skips the first-time
// hints for a song that arrives with a project.
async function loadAudio(file, { hash = null, quiet = false } = {}) {
  const restoring = Boolean(hash);
  if (!file) {
    return;
  }
  if (!isAudioFile(file)) {
    setStatus(`${file.name} is not an audio file.`);
    return;
  }
  setStatus(`Loading ${file.name}…`);
  try {
    const buffer = await file.arrayBuffer();
    const context = new AudioContext();
    const decoded = await context.decodeAudioData(buffer.slice(0));
    context.close();

    const url = URL.createObjectURL(file);
    const element = new Audio();
    element.preload = "auto";
    element.src = url;
    await new Promise((resolve, reject) => {
      element.addEventListener("loadedmetadata", resolve, { once: true });
      element.addEventListener("error", () => reject(new Error("the browser can't play it")), { once: true });
    });

    clock.pause();
    if (audio) {
      URL.revokeObjectURL(audio.url);
    }
    audio = { element, file, name: file.name, url, peaks: computePeaks(decoded) };
    if (!restoring && storageOk) {
      try {
        hash = await fingerprint(buffer);
        await putFile({ hash, kind: "audio", name: file.name, type: file.type, data: file });
      } catch (error) {
        console.warn("Could not store the audio:", error);
        hash = null;
      }
    }
    project.audioHash = hash;
    elements.audioName.textContent = file.name;
    elements.audioName.title = file.name;
    elements.removeAudioButton.hidden = false;
    rebuildClock();
    renderPins();
    updateSyncControls();
    setStatus(`Loaded ${file.name} (${formatTime(decoded.duration)}).`);
    if (!restoring) {
      scheduleSave();
    }
    if (!restoring && !quiet && pins().length === 0) {
      setSyncHint("Play the song, pause on the first downbeat, then press Pin bar here. Or tap along from bar 1.");
      setMode("sync");
    }
    requestRender();
  } catch (error) {
    setStatus(`Could not load ${file.name}: ${error.message}`);
  }
}

function removeAudio() {
  if (!audio) {
    return;
  }
  if (tapping) {
    finishTapping({ discard: true });
  }
  clock.pause();
  URL.revokeObjectURL(audio.url);
  audio = null;
  project.audioHash = null;
  scheduleSave();
  elements.audioName.textContent = "No audio loaded";
  elements.audioName.title = "";
  elements.removeAudioButton.hidden = true;
  rebuildClock();
  updateSyncControls();
  requestRender();
}

// Min/max sample per bucket, enough to draw the waveform at any width.
function computePeaks(decoded, bucketCount = 6000) {
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  const length = decoded.length;
  const peaks = new Float32Array(bucketCount);
  const size = Math.max(1, Math.floor(length / bucketCount));
  let loudest = 0;
  for (let bucket = 0; bucket < bucketCount; bucket += 1) {
    let peak = 0;
    const start = bucket * size;
    const end = Math.min(length, start + size);
    for (const data of channels) {
      for (let index = start; index < end; index += 4) {
        const value = Math.abs(data[index]);
        if (value > peak) {
          peak = value;
        }
      }
    }
    peaks[bucket] = peak;
    loudest = Math.max(loudest, peak);
  }
  if (loudest > 0) {
    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
      peaks[bucket] /= loudest;
    }
  }
  return { values: peaks, seconds: (size * bucketCount) / decoded.sampleRate };
}

// ---- Sync pins ----

function setPins(nextPins) {
  setConfig(createConfig({ ...config, sync: { pins: nextPins } }));
}

function findBar(value) {
  const bars = score?.grid.bars ?? [];
  const text = String(value).trim();
  return bars.find((bar) => bar.label === text) ?? bars[Math.round(Number(text)) - 1] ?? null;
}

function beatAt(scoreTime) {
  const beats = score?.grid.beats ?? [];
  let low = 0;
  let high = beats.length - 1;
  let found = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (beats[middle].time <= scoreTime + 1e-6) {
      found = beats[middle];
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

function barStatusText(scoreTime) {
  const beat = score && scoreTime >= 0 ? beatAt(scoreTime) : null;
  if (!beat) {
    return score?.grid.bars.length ? "Before bar 1" : "";
  }
  const bar = score.grid.bars[beat.bar];
  return `Bar ${bar.label} · ${beat.beat}`;
}

function pinLabel(pin) {
  const beat = beatAt(pin.score);
  if (!beat) {
    return `Score ${formatTime(pin.score)}`;
  }
  const bar = score.grid.bars[beat.bar];
  return beat.beat === 1 ? `Bar ${bar.label}` : `Bar ${bar.label}, beat ${beat.beat}`;
}

function pinBarHere() {
  const bar = findBar(elements.syncBarInput.value);
  if (!bar) {
    setSyncHint(`There is no bar ${elements.syncBarInput.value} in this score.`);
    return;
  }
  const at = clock.currentTimeSeconds;
  setPins(setPin(pins(), { score: bar.time, audio: at }));
  setSyncHint(`Bar ${bar.label} now starts at ${formatTime(at)}.${pins().length === 1 ? " Pin a later bar too to match the song's tempo." : ""}`);
}

function renderPins() {
  const list = pins();
  elements.pinList.replaceChildren(...list.map((pin, index) => {
    const item = document.createElement("li");
    item.className = "pin-item";
    item.title = "Jump here";
    const name = document.createElement("span");
    name.className = "pin-name";
    name.textContent = pinLabel(pin);
    const time = document.createElement("span");
    time.className = "pin-time";
    time.textContent = formatTime(pin.audio, 2);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button";
    remove.setAttribute("aria-label", `Remove the pin at ${pinLabel(pin)}`);
    remove.innerHTML = '<svg class="icon"><use href="#icon-close"/></svg>';
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      removePin(index);
    });
    item.addEventListener("click", () => seekTo(pin.audio));
    item.append(name, time, remove);
    return item;
  }));
  elements.pinCount.textContent = list.length > 0 ? String(list.length) : "";
  elements.pinListEmpty.hidden = list.length > 0;
  elements.clearPinsButton.hidden = list.length === 0;
  for (const button of elements.nudgeButtons) {
    button.disabled = list.length === 0;
  }
  updateTimelineData();
}

function removePin(index) {
  const pin = pins()[index];
  if (!pin) {
    return;
  }
  setPins(pins().filter((_, other) => other !== index));
  setSyncHint(`Removed the pin at ${pinLabel(pin)}.`);
}

// Live preview while dragging; `commit` once the pin is dropped.
let pinsBeforeDrag = null;
function movePin(index, audioSeconds, commit) {
  pinsBeforeDrag = pinsBeforeDrag ?? pins();
  const moved = pinsBeforeDrag.map((pin, other) => (other === index ? { ...pin, audio: audioSeconds } : pin));
  if (commit) {
    const original = pinsBeforeDrag[index];
    config.sync.pins = pinsBeforeDrag;
    pinsBeforeDrag = null;
    setPins(moved);
    setSyncHint(`${pinLabel(original)} moved to ${formatTime(audioSeconds, 2)}.`);
  } else {
    config.sync.pins = moved;
    updateTimelineData();
    requestRender();
  }
}

function nudgePins(deltaSeconds) {
  if (pins().length === 0) {
    return;
  }
  setPins(pins().map((pin) => ({ ...pin, audio: pin.audio + deltaSeconds })));
  const ms = Math.round(deltaSeconds * 1000);
  setSyncHint(`Shifted every pin ${ms > 0 ? "later" : "earlier"} by ${Math.abs(ms)} ms.`);
}

// ---- Video range ----

function setRange(range) {
  const next = normalizeRange(range);
  // An end at the end of the song is no end at all: it should follow the song.
  if (next.end !== null && next.end >= clock.durationSeconds - 0.001) {
    next.end = null;
  }
  setConfig(createConfig({ ...config, video: next }));
}

// Moving one end past the other lets go of the other, as in video editors.
function setRangeEdge(edge, seconds) {
  const at = Math.min(Math.max(0, seconds), clock.durationSeconds);
  const range = { ...config.video, [edge]: at };
  if (range.end !== null && range.end < (range.start ?? 0) + minRangeSeconds) {
    range[edge === "start" ? "end" : "start"] = null;
  }
  setRange(range);
}

function fitRangeToScore() {
  if (!score) {
    return;
  }
  setRange(rangeAroundScore({
    start: scoreToAudio(pins(), 0),
    end: scoreToAudio(pins(), score.model.durationSeconds),
    durationSeconds: clock.durationSeconds,
  }));
  seekTo(videoRange().start);
}

// Live preview while a handle is dragged; `commit` once it is dropped.
function dragRange(range, commit) {
  if (commit) {
    setRange(range);
  } else {
    renderRange(range);
  }
}

function renderRange(range = videoRange()) {
  const duration = clock.durationSeconds;
  const trimmed = range.start > 0 || range.end < duration;
  elements.rangeStartInput.value = formatTime(range.start, 2);
  elements.rangeEndInput.value = formatTime(range.end, 2);
  elements.clearRangeButton.hidden = !trimmed;
  elements.fitRangeButton.disabled = !score;
  elements.rangeHint.textContent = trimmed
    ? `The video will be ${formatTime(range.end - range.start)} long.`
    : "Exports the whole song. If the score covers only part of it, sync first, then fit.";
  elements.exportButton.title = trimmed
    ? `Exports ${formatTime(range.start)} to ${formatTime(range.end)} of the song`
    : "";
  elements.scrubber.style.setProperty("--range-start", `${duration ? (range.start / duration) * 100 : 0}%`);
  elements.scrubber.style.setProperty("--range-end", `${duration ? (range.end / duration) * 100 : 100}%`);
}

function updateTimelineData() {
  timeline.setData({
    duration: clock.durationSeconds,
    peaks: audio?.peaks ?? null,
    bars: score?.grid.bars ?? [],
    beats: score?.grid.beats ?? [],
    pins: pins(),
    range: videoRange(),
    toAudio: (seconds) => scoreToAudio(pins(), seconds),
  });
  elements.syncEmpty.hidden = Boolean(audio);
  renderRange();
  updateZoomUi();
}

function updateZoomUi() {
  const level = timeline.zoomLevel;
  elements.zoomStatus.textContent = `${level < 10 ? level.toFixed(1).replace(/\.0$/, "") : Math.round(level)}×`;
}

// ---- Saving ----

async function startSession() {
  storageOk = await storageAvailable();
  if (storageOk) {
    try {
      const lastScore = await getMeta("lastScore");
      const record = lastScore ? await getFile(lastScore) : null;
      if (record) {
        await openScore(sourceFrom(record.data, record.name), record.data, { type: record.type, offerPrevious: false });
        return;
      }
    } catch (error) {
      console.warn("Could not restore the last session:", error);
    }
  }
  await openScore({ musicXml: demoScore, name: "Demo score" }, demoScore, { offerPrevious: false });
  if (!storageOk) {
    setStatus("This browser window can't save, so your work won't be kept after a reload.");
  }
}

async function restoreAudio(hash) {
  try {
    const record = await getFile(hash);
    if (record) {
      await loadAudio(new File([record.data], record.name, { type: record.type }), { hash });
      return;
    }
  } catch (error) {
    console.warn("Could not restore the audio:", error);
  }
  project.audioHash = null;
}

function scheduleSave() {
  if (!storageOk || !project.scoreHash) {
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 500);
}

async function flushSave() {
  if (saveTimer) {
    saveNow();
  }
  await saving;
}

let persistenceRequested = false;
// Saves run one after another, and flushSave waits for all of them, so the
// clean-up of unused files can't catch a score that is just being opened.
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!storageOk || !project.scoreHash) {
    return;
  }
  const record = {
    scoreHash: project.scoreHash,
    title: score?.title || source.name,
    scoreName: source.name,
    // Plain copy: a pin drag in progress edits config.sync in place.
    config: JSON.parse(JSON.stringify(config)),
    audioHash: project.audioHash,
    audioName: audio?.name ?? null,
    time: clock.currentTimeSeconds,
  };
  saving = saving.then(() => writeProject(record));
}

async function writeProject(record) {
  try {
    await putProject(record);
    if (!persistenceRequested) {
      persistenceRequested = true;
      requestPersistence();
    }
    if (savedAudioHash !== record.audioHash) {
      savedAudioHash = record.audioHash;
      await removeUnusedFiles().catch(() => {});
    }
  } catch (error) {
    setStatus(`Could not save: ${error.message}`);
  }
}

// ---- Project files ----

async function saveProjectFile({ withAudio }) {
  elements.recentMenu.open = false;
  if (!score) {
    return;
  }
  const title = score.title || source.name;
  try {
    const parts = createProjectFile({
      title,
      score: { name: source.name, data: source.musicXml ?? source.mxlBuffer },
      audio: audio && {
        name: audio.name,
        type: audio.file.type,
        hash: project.audioHash,
        data: withAudio ? await audio.file.arrayBuffer() : null,
      },
      config,
      time: clock.currentTimeSeconds,
    });
    const blob = new Blob(parts, { type: "application/octet-stream" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = projectFilename(title);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    setStatus(`Saved ${link.download} (${formatSize(blob.size)}).`);
  } catch (error) {
    setStatus(`Could not save the project: ${error.message}`);
  }
}

async function openProjectFile(file) {
  setStatus(`Opening ${file.name}…`);
  let opened;
  try {
    opened = await readProjectFile(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    setStatus(`Could not open ${file.name}: ${error.message}.`);
    return;
  }

  // The file replaces work already saved here for the same score, so keep
  // that work at hand until the user has had a chance to take it back.
  await flushSave();
  const before = storageOk
    ? await fingerprint(opened.score.data).then(getProject).catch(() => null)
    : null;
  const beforeAudio = await getFile(before?.audioHash).catch(() => null);

  const { name, data } = opened.score;
  const engraved = await openScore(sourceFrom(data, name), data, { offerPrevious: false, imported: opened });
  if (!engraved) {
    return;
  }
  setStatus(opened.audio && !audio
    ? `Opened ${file.name}. Load ${opened.audio.name} to hear the song.`
    : `Opened ${file.name}.`);

  const configChanged = before
    && JSON.stringify(createConfig(before.config)) !== JSON.stringify(createConfig(opened.config));
  const audioChanged = beforeAudio && before.audioHash !== project.audioHash;
  if (configChanged || audioChanged) {
    showNotice("This score already had work saved in this browser. The project file has replaced it.", [
      { label: "Keep the file's", primary: true },
      {
        label: "Bring mine back",
        action: async () => {
          setConfig(createConfig(before.config));
          if (audioChanged) {
            await loadAudio(new File([beforeAudio.data], beforeAudio.name, { type: beforeAudio.type }), { quiet: true });
          }
          setStatus("Brought back the work saved in this browser.");
        },
      },
    ]);
  }
}

// A project saved without its song still finds it when this browser has it:
// by fingerprint, or by name if it was used with the same score.
async function findImportedAudio(imported, savedHere) {
  if (!storageOk || !imported || imported.data) {
    return null;
  }
  if (imported.hash && await getFile(imported.hash).catch(() => null)) {
    return imported.hash;
  }
  return savedHere?.audioName === imported.name ? savedHere.audioHash : null;
}

function formatSize(bytes) {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

function renderProjectMenu() {
  elements.saveProjectButton.disabled = !score;
  elements.saveProjectNoAudioButton.hidden = !audio;
  elements.saveProjectDetails.textContent = audio
    ? `Score, settings and ${audio.name} in one file`
    : "Score and settings in one file";
  renderRecent();
}

async function renderRecent() {
  const list = elements.recentList;
  if (!storageOk) {
    list.innerHTML = '<p class="menu-empty">Saving is unavailable in this browser window.</p>';
    return;
  }
  await flushSave();
  const projects = await listProjects().catch(() => []);
  if (projects.length === 0) {
    list.innerHTML = '<p class="menu-empty">Scores you open are kept here.</p>';
    return;
  }
  list.replaceChildren(...projects.slice(0, 12).map((entry) => {
    const current = entry.scoreHash === project.scoreHash;
    const row = document.createElement("div");
    row.className = "menu-row";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "menu-item";
    if (current) {
      open.setAttribute("aria-current", "true");
    }
    const title = document.createElement("span");
    title.className = "menu-title";
    title.textContent = entry.title || entry.scoreName;
    const details = document.createElement("span");
    details.className = "menu-details";
    const pinCount = entry.config?.sync?.pins?.length ?? 0;
    details.textContent = [
      entry.scoreName !== entry.title ? entry.scoreName : null,
      entry.audioName ?? "no audio",
      pinCount ? `${pinCount} pin${pinCount === 1 ? "" : "s"}` : null,
      relativeTime(entry.updatedAt),
    ].filter(Boolean).join(" · ");
    open.append(title, details);
    open.addEventListener("click", async () => {
      elements.recentMenu.open = false;
      if (!current) {
        await openProject(entry.scoreHash);
      }
    });
    row.append(open);
    if (!current) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button";
      remove.title = "Forget this score";
      remove.setAttribute("aria-label", `Forget ${entry.title || entry.scoreName}`);
      remove.innerHTML = '<svg class="icon"><use href="#icon-close"/></svg>';
      remove.addEventListener("click", async () => {
        await deleteProject(entry.scoreHash);
        renderRecent();
      });
      row.append(remove);
    }
    return row;
  }));
}

async function openProject(scoreHash) {
  const record = await getFile(scoreHash).catch(() => null);
  if (!record) {
    setStatus("That score is no longer stored.");
    return;
  }
  await openScore(sourceFrom(record.data, record.name), record.data, { type: record.type, offerPrevious: false });
}

// Re-exporting a score from notation software changes its fingerprint. If a
// score with the same title was synced before, offer to carry its work over.
async function offerPreviousVersion() {
  const title = score?.title;
  if (!title) {
    return;
  }
  const projects = await listProjects().catch(() => []);
  const previous = projects.find((entry) => entry.scoreHash !== project.scoreHash
    && entry.title === title
    && ((entry.config?.sync?.pins?.length ?? 0) > 0 || entry.audioHash));
  if (!previous) {
    return;
  }
  showNotice(`You've worked on another version of “${title}” before. Use its pins, audio and settings?`, [
    {
      label: "Use them",
      primary: true,
      action: async () => {
        setConfig(createConfig(previous.config));
        if (previous.audioHash && previous.audioHash !== project.audioHash) {
          await restoreAudio(previous.audioHash);
        }
        project.audioHash = previous.audioHash ?? project.audioHash;
        scheduleSave();
        setStatus("Carried over the pins and settings from the earlier version.");
      },
    },
    { label: "No thanks" },
  ]);
}

function showNotice(message, actions) {
  const notice = elements.notice;
  const text = document.createElement("span");
  text.textContent = message;
  const buttons = document.createElement("div");
  buttons.className = "notice-actions";
  for (const { label, primary, action } of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = primary ? "button button-small button-accent" : "button button-small";
    button.textContent = label;
    button.addEventListener("click", () => {
      hideNotice();
      action?.();
    });
    buttons.append(button);
  }
  notice.replaceChildren(text, buttons);
  notice.hidden = false;
}

function hideNotice() {
  elements.notice.hidden = true;
}

function relativeTime(timestamp) {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return new Date(timestamp).toLocaleDateString();
}

// ---- Workspaces ----

function setMode(mode) {
  const next = mode === "sync" ? "sync" : "style";
  elements.app.dataset.mode = next;
  for (const tab of elements.modeTabs) {
    tab.setAttribute("aria-selected", String(tab.dataset.mode === next));
  }
  try {
    localStorage.setItem(modeStorageKey, next);
  } catch {
    // The choice just won't be remembered.
  }
  if (next === "sync") {
    requestAnimationFrame(() => timeline.draw());
  }
}

function readStoredMode() {
  try {
    return localStorage.getItem(modeStorageKey) ?? "style";
  } catch {
    return "style";
  }
}

// ---- Tap mode ----

function selectedTapUnit() {
  return [...elements.tapUnitInputs].find((input) => input.checked)?.value === "bar" ? "bar" : "beat";
}

function startTapping() {
  if (!audio || !score) {
    return;
  }
  const bar = findBar(elements.syncBarInput.value);
  if (!bar) {
    setSyncHint(`There is no bar ${elements.syncBarInput.value} in this score.`);
    return;
  }
  const unit = selectedTapUnit();
  const targets = unit === "bar"
    ? score.grid.bars.slice(bar.index).map((candidate) => candidate.time)
    : score.grid.beats.slice(bar.firstBeat).map((beat) => beat.time);
  tapping = { targets, taps: [], firstBar: bar, unit };
  elements.app.dataset.tapping = "";
  updateSyncControls();
  setSyncHint(`Press <kbd>T</kbd> on every ${unit}, starting on beat 1 of bar ${escapeHtml(bar.label)}. Press <kbd>Esc</kbd> or pause to finish.`, true);
  if (clock.state !== "playing") {
    clock.play();
    requestRender();
  }
}

function recordTap() {
  clock.update();
  tapping.taps.push(clock.currentTimeSeconds);
  const count = tapping.taps.length;
  setSyncHint(`${count} tap${count === 1 ? "" : "s"}. Keep pressing <kbd>T</kbd> on every ${tapping.unit}; <kbd>Esc</kbd> or pause to finish.`, true);
}

function finishTapping({ discard = false } = {}) {
  const session = tapping;
  tapping = null;
  delete elements.app.dataset.tapping;
  updateSyncControls();
  if (discard || !session) {
    return;
  }
  const added = pinsFromTaps(session.taps, session.targets);
  if (added.length === 0) {
    setSyncHint("No taps recorded.");
    return;
  }
  setPins(mergePins(pins(), added));
  const lastBar = score.grid.bars[beatAt(added.at(-1).score)?.bar ?? session.firstBar.index];
  setSyncHint(added.length === 1
    ? `Bar ${session.firstBar.label} pinned. Tap a few more ${session.unit}s to set the tempo.`
    : `Synced bars ${session.firstBar.label}–${lastBar.label} from ${added.length} taps.`);
}

function updateSyncControls() {
  elements.tapButton.disabled = !audio || !score;
  elements.tapButton.textContent = tapping ? "Finish tapping" : "Start tapping";
  elements.tapButton.classList.toggle("button-accent", !tapping);
  elements.pinBarButton.disabled = Boolean(tapping) || !score;
}

function setSyncHint(message, html = false) {
  if (html) {
    elements.syncHint.innerHTML = message;
  } else {
    elements.syncHint.textContent = message || defaultSyncHint;
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

function setStatus(message) {
  elements.statusText.textContent = message;
}

function formatTime(seconds, decimals = 1) {
  const sign = seconds < 0 ? "-" : "";
  const absolute = Math.abs(seconds);
  const minutes = Math.floor(absolute / 60);
  const remaining = absolute - minutes * 60;
  return `${sign}${minutes}:${remaining.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, "0")}`;
}
