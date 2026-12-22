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
  view: {
    mode: "page",
  },
  reveal: {
    fadeMs: 120,
  },
  playback: {
    speedMultiplier: 1,
  },
};

export function createConfig(overrides = {}) {
  return {
    canvas: { ...defaultConfig.canvas, ...overrides.canvas },
    score: { ...defaultConfig.score, ...overrides.score },
    staffColors: { ...defaultConfig.staffColors, ...overrides.staffColors },
    view: { ...defaultConfig.view, ...overrides.view },
    reveal: { ...defaultConfig.reveal, ...overrides.reveal },
    playback: { ...defaultConfig.playback, ...overrides.playback },
  };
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
  return JSON.stringify([config.canvas.width, config.canvas.height, config.score.scale, config.score.measuresPerPage]);
}
