// The Sync tab's timeline: waveform, the score's bars and beats placed in the
// recording through the sync pins, the pins themselves and the playhead, on
// one canvas. The ends of the video range are handles in the ruler, and the
// part left out of the video is dimmed. Zoom with Ctrl/⌘ + wheel or the buttons, scroll with the wheel.

import { minRangeSeconds } from "../core/range.js";

const rulerHeight = 20;
const pinHitRadius = 6;
const minVisibleSeconds = 2;
const handleWidth = 8;

export class SyncTimeline {
  constructor(canvas, { onSeek, onPinMove, onPinRemove, onRangeChange, onViewChange } = {}) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.callbacks = { onSeek, onPinMove, onPinRemove, onRangeChange, onViewChange };
    this.duration = 0;
    this.peaks = null;
    this.bars = [];
    this.beats = [];
    this.pins = [];
    this.range = { start: 0, end: 0 };
    this.time = 0;
    // Visible window, in seconds of audio time.
    this.viewStart = 0;
    this.viewSeconds = 0;
    this.follow = true;
    this.hoverPin = -1;
    this.hoverHandle = null;
    this.drag = null;
    this.colors = readColors();

    canvas.addEventListener("wheel", (event) => this.handleWheel(event), { passive: false });
    canvas.addEventListener("pointerdown", (event) => this.handlePointerDown(event));
    canvas.addEventListener("pointermove", (event) => this.handlePointerMove(event));
    canvas.addEventListener("pointerleave", () => this.setHover(-1, null));
    canvas.addEventListener("dblclick", (event) => this.handleDoubleClick(event));
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  // bars/beats are in score time; toAudio maps them into the recording.
  setData({ duration, peaks, bars, beats, pins, range, toAudio }) {
    const fitted = this.viewSeconds === 0 || this.viewSeconds >= this.duration - 1e-6;
    this.duration = Math.max(0, duration);
    this.peaks = peaks;
    this.pins = pins;
    if (this.drag?.kind !== "range") {
      this.range = { ...range };
    }
    this.bars = bars.map((bar) => ({ label: bar.label, time: toAudio(bar.time) }));
    this.beats = beats.map((beat) => ({ beat: beat.beat, time: toAudio(beat.time) }));
    if (fitted) {
      this.viewSeconds = this.duration;
      this.viewStart = 0;
    }
    this.clampView();
    this.draw();
  }

  setTime(seconds, { playing = false } = {}) {
    this.time = seconds;
    if (this.follow && playing && !this.drag) {
      const end = this.viewStart + this.viewSeconds;
      // Turn the page when the playhead nears the right edge, like a DAW.
      if (seconds > end - this.viewSeconds * 0.1 || seconds < this.viewStart) {
        this.viewStart = seconds - this.viewSeconds * 0.1;
        this.clampView();
        this.notifyView();
      }
    }
    this.draw();
  }

  zoom(factor, anchorSeconds = this.time) {
    const nextSeconds = clamp(this.viewSeconds / factor, Math.min(minVisibleSeconds, this.duration), this.duration);
    const anchorFraction = this.viewSeconds > 0 ? (anchorSeconds - this.viewStart) / this.viewSeconds : 0;
    this.viewStart = anchorSeconds - anchorFraction * nextSeconds;
    this.viewSeconds = nextSeconds;
    this.clampView();
    this.notifyView();
    this.draw();
  }

  fit() {
    this.viewStart = 0;
    this.viewSeconds = this.duration;
    this.notifyView();
    this.draw();
  }

  get zoomLevel() {
    return this.viewSeconds > 0 ? this.duration / this.viewSeconds : 1;
  }

  clampView() {
    this.viewSeconds = clamp(this.viewSeconds || this.duration, Math.min(minVisibleSeconds, this.duration), this.duration);
    this.viewStart = clamp(this.viewStart, 0, Math.max(0, this.duration - this.viewSeconds));
  }

  notifyView() {
    this.callbacks.onViewChange?.(this);
  }

  // ---- Coordinates ----

  get cssWidth() {
    return this.canvas.clientWidth || 1;
  }

  xOf(seconds) {
    return ((seconds - this.viewStart) / (this.viewSeconds || 1)) * this.cssWidth;
  }

  timeAt(x) {
    return clamp(this.viewStart + (x / this.cssWidth) * this.viewSeconds, 0, this.duration);
  }

  localX(event) {
    return event.clientX - this.canvas.getBoundingClientRect().left;
  }

  localY(event) {
    return event.clientY - this.canvas.getBoundingClientRect().top;
  }

  pinAt(x) {
    let best = -1;
    let bestDistance = pinHitRadius;
    this.pins.forEach((pin, index) => {
      const distance = Math.abs(this.xOf(pin.audio) - x);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  }

  // The handles sit inside the range, so they stay reachable at the edges.
  handleAt(x, y) {
    if (y > rulerHeight || this.duration <= 0) {
      return null;
    }
    const start = this.xOf(this.range.start);
    const end = this.xOf(this.range.end);
    if (x >= end - handleWidth - 2 && x <= end + 4) {
      return "end";
    }
    return x >= start - 4 && x <= start + handleWidth + 2 ? "start" : null;
  }

  // ---- Input ----

  handleWheel(event) {
    if (this.duration <= 0) {
      return;
    }
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      this.zoom(Math.exp(-event.deltaY * 0.002), this.timeAt(this.localX(event)));
      return;
    }
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    this.viewStart += (delta / this.cssWidth) * this.viewSeconds;
    this.clampView();
    this.notifyView();
    this.draw();
  }

  handlePointerDown(event) {
    if (event.button !== 0 || this.duration <= 0) {
      return;
    }
    const x = this.localX(event);
    const handle = this.handleAt(x, this.localY(event));
    const index = handle ? -1 : this.pinAt(x);
    this.canvas.setPointerCapture(event.pointerId);
    if (handle) {
      this.drag = { kind: "range", handle, offset: x - this.xOf(this.range[handle]), moved: false };
    } else if (index >= 0) {
      const pin = this.pins[index];
      this.drag = {
        kind: "pin",
        index,
        original: pin.audio,
        audio: pin.audio,
        offset: x - this.xOf(pin.audio),
        lower: (this.pins[index - 1]?.audio ?? -Infinity) + 0.01,
        upper: (this.pins[index + 1]?.audio ?? Infinity) - 0.01,
      };
    } else {
      this.drag = { kind: "seek" };
      this.callbacks.onSeek?.(this.timeAt(x));
    }
    const end = () => {
      const drag = this.drag;
      this.drag = null;
      if (drag?.kind === "pin" && Math.abs(drag.audio - drag.original) > 1e-4) {
        this.callbacks.onPinMove?.(drag.index, drag.audio, true);
      } else if (drag?.kind === "range" && drag.moved) {
        this.callbacks.onRangeChange?.({ ...this.range }, true);
      }
      this.draw();
    };
    this.canvas.addEventListener("pointerup", end, { once: true });
    this.canvas.addEventListener("pointercancel", end, { once: true });
  }

  handlePointerMove(event) {
    const x = this.localX(event);
    if (!this.drag) {
      const handle = this.handleAt(x, this.localY(event));
      this.setHover(handle ? -1 : this.pinAt(x), handle);
      return;
    }
    if (this.drag.kind === "seek") {
      this.callbacks.onSeek?.(this.timeAt(x));
    } else if (this.drag.kind === "range") {
      const { handle, offset } = this.drag;
      const time = this.timeAt(x - offset);
      this.drag.moved = true;
      this.range[handle] = handle === "start"
        ? Math.min(time, this.range.end - minRangeSeconds)
        : Math.max(time, this.range.start + minRangeSeconds);
      this.callbacks.onRangeChange?.({ ...this.range }, false);
      this.draw();
    } else {
      const audio = clamp(this.timeAt(x - this.drag.offset), this.drag.lower, this.drag.upper);
      this.drag.audio = audio;
      this.callbacks.onPinMove?.(this.drag.index, audio, false);
    }
  }

  handleDoubleClick(event) {
    const index = this.handleAt(this.localX(event), this.localY(event)) ? -1 : this.pinAt(this.localX(event));
    if (index >= 0) {
      this.callbacks.onPinRemove?.(index);
    }
  }

  setHover(index, handle) {
    if (index !== this.hoverPin || handle !== this.hoverHandle) {
      this.hoverPin = index;
      this.hoverHandle = handle;
      this.canvas.style.cursor = index >= 0 || handle ? "ew-resize" : "";
      this.draw();
    }
  }

  // ---- Drawing ----

  draw() {
    const ratio = window.devicePixelRatio || 1;
    const width = this.cssWidth;
    const height = this.canvas.clientHeight || 1;
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    const context = this.context;
    const colors = this.colors;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (this.duration <= 0) {
      return;
    }

    const waveTop = rulerHeight;
    const waveHeight = height - rulerHeight;
    context.fillStyle = colors.ruler;
    context.fillRect(0, 0, width, rulerHeight);

    this.drawWaveform(waveTop, waveHeight);
    this.drawGrid(waveTop, height);
    this.drawPins(waveTop, height);
    this.drawRange(height);

    // Playhead.
    const playheadX = Math.round(this.xOf(this.time)) + 0.5;
    context.strokeStyle = colors.text;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(playheadX, 0);
    context.lineTo(playheadX, height);
    context.stroke();
    context.fillStyle = colors.text;
    context.beginPath();
    context.moveTo(playheadX - 5, 0);
    context.lineTo(playheadX + 5, 0);
    context.lineTo(playheadX, 6);
    context.fill();
  }

  drawWaveform(top, height) {
    if (!this.peaks) {
      return;
    }
    const context = this.context;
    const { values, seconds } = this.peaks;
    const width = this.cssWidth;
    const middle = top + height / 2;
    const bucketsPerSecond = values.length / seconds;
    context.fillStyle = this.colors.wave;
    for (let x = 0; x < width; x += 1) {
      const from = Math.floor(this.timeAt(x) * bucketsPerSecond);
      const to = Math.max(from, Math.floor(this.timeAt(x + 1) * bucketsPerSecond) - 1);
      let peak = 0;
      for (let index = from; index <= to && index < values.length; index += 1) {
        peak = Math.max(peak, values[index]);
      }
      const half = Math.max(0.5, peak * (height / 2 - 4));
      context.fillRect(x, middle - half, 1, half * 2);
    }
  }

  drawGrid(top, bottom) {
    const context = this.context;
    const width = this.cssWidth;
    const pixelsPerSecond = width / (this.viewSeconds || 1);
    const visible = (time) => time >= this.viewStart - 1 && time <= this.viewStart + this.viewSeconds + 1;

    // Beat ticks only when they are far enough apart to read.
    const beatSpacing = this.beats.length > 1 ? (this.beats.at(-1).time - this.beats[0].time) / this.beats.length : 0;
    if (beatSpacing * pixelsPerSecond > 6) {
      context.strokeStyle = this.colors.beat;
      context.beginPath();
      for (const beat of this.beats) {
        if (beat.beat === 1 || !visible(beat.time)) {
          continue;
        }
        const x = Math.round(this.xOf(beat.time)) + 0.5;
        context.moveTo(x, top);
        context.lineTo(x, bottom);
      }
      context.stroke();
    }

    // Bar lines, labelled as often as there is room for.
    const barSpacing = this.bars.length > 1 ? (this.bars.at(-1).time - this.bars[0].time) / (this.bars.length - 1) : Infinity;
    const labelEvery = niceStep(36 / Math.max(1e-6, barSpacing * pixelsPerSecond));
    const lineEvery = barSpacing * pixelsPerSecond < 3 ? labelEvery : 1;
    context.font = "11px system-ui, sans-serif";
    context.textBaseline = "middle";
    this.bars.forEach((bar, index) => {
      if (!visible(bar.time) || index % lineEvery !== 0) {
        return;
      }
      const x = Math.round(this.xOf(bar.time)) + 0.5;
      const labelled = index % labelEvery === 0;
      context.strokeStyle = labelled ? this.colors.barStrong : this.colors.bar;
      context.beginPath();
      context.moveTo(x, labelled ? 0 : rulerHeight - 6);
      context.lineTo(x, bottom);
      context.stroke();
      if (labelled) {
        context.fillStyle = this.colors.muted;
        context.fillText(bar.label, x + 4, rulerHeight / 2);
      }
    });
  }

  drawRange(bottom) {
    const context = this.context;
    const width = this.cssWidth;
    const start = this.xOf(this.range.start);
    const end = this.xOf(this.range.end);
    context.fillStyle = this.colors.outside;
    if (start > 0) {
      context.fillRect(0, 0, Math.min(start, width), bottom);
    }
    if (end < width) {
      context.fillRect(Math.max(0, end), 0, width - Math.max(0, end), bottom);
    }
    for (const [handle, x, left] of [["start", start, start], ["end", end, end - handleWidth]]) {
      if (x < -handleWidth || x > width + handleWidth) {
        continue;
      }
      const active = this.hoverHandle === handle || this.drag?.handle === handle;
      context.fillStyle = active ? this.colors.rangeActive : this.colors.range;
      context.fillRect(left, 0, handleWidth, rulerHeight);
      context.fillRect(handle === "start" ? x : x - 1, 0, 1, bottom);
      // Grip.
      context.fillStyle = "rgba(255, 255, 255, 0.75)";
      context.fillRect(left + handleWidth / 2 - 0.5, 6, 1, rulerHeight - 12);
    }
  }

  drawPins(top, bottom) {
    const context = this.context;
    this.pins.forEach((pin, index) => {
      const audio = this.drag?.kind === "pin" && this.drag.index === index ? this.drag.audio : pin.audio;
      if (audio < this.viewStart - 1 || audio > this.viewStart + this.viewSeconds + 1) {
        return;
      }
      const x = Math.round(this.xOf(audio)) + 0.5;
      const active = index === this.hoverPin || this.drag?.index === index;
      context.strokeStyle = this.colors.pin;
      context.globalAlpha = active ? 1 : 0.75;
      context.lineWidth = active ? 2 : 1;
      context.beginPath();
      context.moveTo(x, top);
      context.lineTo(x, bottom);
      context.stroke();
      context.globalAlpha = 1;
      context.lineWidth = 1;
      context.fillStyle = this.colors.pin;
      context.beginPath();
      context.moveTo(x, top - 1);
      context.lineTo(x + 5, top + 5);
      context.lineTo(x, top + 11);
      context.lineTo(x - 5, top + 5);
      context.closePath();
      context.fill();
    });
  }
}

function readColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    text: read("--text", "#e6e8eb"),
    muted: read("--text-muted", "#9aa0a6"),
    ruler: read("--surface-raised", "#1c1f23"),
    wave: read("--wave", "#3a4a66"),
    beat: "rgba(255, 255, 255, 0.06)",
    bar: "rgba(255, 255, 255, 0.14)",
    barStrong: "rgba(255, 255, 255, 0.28)",
    pin: read("--pin", "#f0b45b"),
    range: read("--accent", "#5b8def"),
    rangeActive: read("--accent-hover", "#6f9cf3"),
    outside: "rgba(14, 15, 17, 0.68)",
  };
}

// 1, 2, 5, 10, 20, 50... at or above `value`.
function niceStep(value) {
  if (value <= 1) {
    return 1;
  }
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) {
    if (step * magnitude >= value) {
      return step * magnitude;
    }
  }
  return 10 * magnitude;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
