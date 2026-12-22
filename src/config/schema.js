import { normalizeRange } from "../core/range.js";
import { normalizePins } from "../core/sync.js";

export const defaultConfig = {
  canvas: {
    width: 1920,
    height: 1080,
    fps: 60,
    background: "#ffffff",
  },
  score: {
    // Staff lines, clefs, signatures, barlines and labels.
    staffColor: "#000000",
    // Default colour for revealed notation; override per staff in staffColors.
    noteColor: "#000000",
    // Notation size. Larger = bigger notation, fewer bars per page.
    scale: 40,
    measuresPerPage: 0,
  },
  // Map of staff number to colour, e.g. { "3": "#d0302a" }.
  staffColors: {},
  // Staff numbers left out of the engraving entirely; the rest re-space.
  hiddenStaves: [],
  view: {
    mode: "page",
  },
  reveal: {
    fadeMs: 120,
  },
  playback: {
    speedMultiplier: 1,
  },
  sync: {
    // Pins tying score time to audio time: [{ score: seconds, audio: seconds }].
    // Empty = the score plays at its notated tempo from audio time 0.
    pins: [],
  },
  // The part of the song to export, in seconds of audio time. null = from the
  // start / to the end.
  video: {
    start: null,
    end: null,
  },
};

export function createConfig(overrides = {}) {
  return {
    canvas: { ...defaultConfig.canvas, ...overrides.canvas },
    score: { ...defaultConfig.score, ...overrides.score },
    staffColors: { ...defaultConfig.staffColors, ...overrides.staffColors },
    hiddenStaves: normalizeStaffList(overrides.hiddenStaves ?? defaultConfig.hiddenStaves),
    view: { ...defaultConfig.view, ...overrides.view },
    reveal: { ...defaultConfig.reveal, ...overrides.reveal },
    playback: { ...defaultConfig.playback, ...overrides.playback },
    sync: { pins: normalizePins(overrides.sync?.pins ?? defaultConfig.sync.pins) },
    video: normalizeRange(overrides.video),
  };
}

function normalizeStaffList(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    .sort((a, b) => a - b);
}

export function staffColor(config, staffN) {
  return config.staffColors[String(staffN)] || config.score.noteColor;
}

export function frameOptions(config) {
  return {
    width: config.canvas.width,
    height: config.canvas.height,
    mode: config.view.mode,
    fadeSeconds: Math.max(0, Number(config.reveal.fadeMs) || 0) / 1000,
  };
}

// Visual settings that change the rendered pixels without re-engraving.
export function styleKey(config) {
  return JSON.stringify([config.canvas.background, config.score.staffColor, config.score.noteColor, config.staffColors]);
}

// Settings that need Verovio to engrave again.
export function engravingKey(config) {
  return JSON.stringify([
    config.canvas.width,
    config.canvas.height,
    config.score.scale,
    config.score.measuresPerPage,
    config.hiddenStaves,
  ]);
}
