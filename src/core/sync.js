import { readAttributes, scanTags } from "./svg-tags.js";

// Syncing a score to a recording.
//
// Two timelines exist: score time (seconds at the notated tempo, what the
// reveal model uses) and audio time (seconds into the recording, what the
// video shows). A sync map is a list of pins, each tying a score time to an
// audio time. Between pins time is stretched evenly; outside them the nearest
// segment's tempo carries on. One pin is a plain offset; no pins means the two
// timelines are the same.

export function normalizePins(pins) {
  const valid = (Array.isArray(pins) ? pins : [])
    .map((pin) => ({ score: Number(pin?.score), audio: Number(pin?.audio) }))
    .filter((pin) => Number.isFinite(pin.score) && Number.isFinite(pin.audio))
    .sort((a, b) => a.score - b.score);
  // Time can't run backwards: drop pins that would make it.
  const pins_ = [];
  for (const pin of valid) {
    const last = pins_.at(-1);
    if (!last || (pin.score > last.score + 1e-6 && pin.audio > last.audio + 1e-6)) {
      pins_.push({ score: round(pin.score), audio: round(pin.audio) });
    }
  }
  return pins_;
}

export function audioToScore(pins, audioSeconds) {
  return mapThrough(pins, audioSeconds, "audio", "score");
}

export function scoreToAudio(pins, scoreSeconds) {
  return mapThrough(pins, scoreSeconds, "score", "audio");
}

function mapThrough(pins, value, from, to) {
  if (pins.length === 0) {
    return value;
  }
  if (pins.length === 1) {
    return value - pins[0][from] + pins[0][to];
  }
  let index = 1;
  while (index < pins.length - 1 && pins[index][from] < value) {
    index += 1;
  }
  const a = pins[index - 1];
  const b = pins[index];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}

// Bars and beats of the score in score time, from Verovio's timemap (bar
// starts and quarter-note positions) and the time signatures in the MEI.
export function buildBeatGrid({ timemap, mei }) {
  const points = timemap
    .map((entry) => ({ q: entry.qstamp, t: entry.tstamp / 1000 }))
    .sort((a, b) => a.q - b.q);
  if (points.length === 0) {
    return { bars: [], beats: [] };
  }
  const timeAtQuarter = (q) => interpolate(points, q);
  const meters = readMeters(mei);
  const barStarts = timemap.filter((entry) => entry.measureOn);
  const endQ = points.at(-1).q;

  const bars = [];
  const beats = [];
  barStarts.forEach((entry, index) => {
    const startQ = entry.qstamp;
    const nextQ = barStarts[index + 1]?.qstamp ?? endQ;
    const meter = meters.get(entry.measureOn) ?? { count: 4, unit: 4 };
    const { beatQ } = beatShape(meter);
    const lengthQ = Math.max(0, nextQ - startQ);
    const beatCount = Math.max(1, Math.round(lengthQ / beatQ));
    const bar = {
      index,
      label: meter.label ?? String(index + 1),
      measureId: entry.measureOn,
      time: timeAtQuarter(startQ),
      firstBeat: beats.length,
      beatCount,
    };
    bars.push(bar);
    for (let beat = 0; beat < beatCount; beat += 1) {
      beats.push({ bar: index, beat: beat + 1, time: timeAtQuarter(startQ + Math.min(beat * beatQ, lengthQ)) });
    }
  });
  return { bars, beats };
}

// Beat length in quarter notes. Compound meters (6/8, 9/8, 12/8...) are felt
// in dotted beats, so 6/8 taps twice per bar, not six times.
function beatShape({ count, unit }) {
  const compound = unit >= 8 && count > 3 && count % 3 === 0;
  return { beatQ: (4 / unit) * (compound ? 3 : 1) };
}

function readMeters(mei) {
  const meters = new Map();
  let current = { count: 4, unit: 4 };
  for (const tag of scanTags(mei)) {
    if (tag.closing) {
      continue;
    }
    const attributes = readAttributes(tag.attributeText);
    if (tag.name === "meterSig" && attributes.count && attributes.unit) {
      current = { count: Number(attributes.count), unit: Number(attributes.unit) };
    } else if ((tag.name === "scoreDef" || tag.name === "staffDef") && attributes["meter.count"] && attributes["meter.unit"]) {
      current = { count: Number(attributes["meter.count"]), unit: Number(attributes["meter.unit"]) };
    } else if (tag.name === "measure" && attributes["xml:id"]) {
      meters.set(attributes["xml:id"], { ...current, label: attributes.n });
    }
  }
  return meters;
}

function interpolate(points, q) {
  if (q <= points[0].q) {
    return points[0].t;
  }
  for (let index = 1; index < points.length; index += 1) {
    const b = points[index];
    if (q <= b.q) {
      const a = points[index - 1];
      return b.q === a.q ? a.t : a.t + ((q - a.q) / (b.q - a.q)) * (b.t - a.t);
    }
  }
  return points.at(-1).t;
}

// Turns taps into pins. `targets` are the score times the taps should land on
// (every beat or every bar from the starting point, in order). A tap that
// comes roughly two or three intervals after the previous one is taken as
// skipped beats rather than a sudden tempo drop.
export function pinsFromTaps(taps, targets) {
  if (taps.length === 0 || targets.length === 0) {
    return [];
  }
  const assigned = [{ target: 0, audio: taps[0] }];
  for (let index = 1; index < taps.length; index += 1) {
    const recent = assigned.slice(-5);
    const intervals = [];
    for (let k = 1; k < recent.length; k += 1) {
      intervals.push((recent[k].audio - recent[k - 1].audio) / (recent[k].target - recent[k - 1].target));
    }
    const typical = intervals.length > 0 ? median(intervals) : null;
    const gap = taps[index] - assigned.at(-1).audio;
    const steps = typical ? Math.min(4, Math.max(1, Math.round(gap / typical))) : 1;
    const target = assigned.at(-1).target + steps;
    if (target >= targets.length) {
      break;
    }
    assigned.push({ target, audio: taps[index] });
  }

  return smooth(assigned).map((point) => ({ score: targets[point.target], audio: point.audio }));
}

// Tapping wobbles by a few tens of milliseconds. Fitting a straight line
// through each tap and its neighbours keeps real tempo changes (which are
// smooth over a few beats) and irons out the wobble.
function smooth(points, radius = 2) {
  if (points.length < 3) {
    return points;
  }
  return points.map((point, index) => {
    const window = points.slice(Math.max(0, index - radius), index + radius + 1);
    const meanX = average(window.map((p) => p.target));
    const meanY = average(window.map((p) => p.audio));
    let numerator = 0;
    let denominator = 0;
    for (const p of window) {
      numerator += (p.target - meanX) * (p.audio - meanY);
      denominator += (p.target - meanX) ** 2;
    }
    const slope = denominator === 0 ? 0 : numerator / denominator;
    return { target: point.target, audio: meanY + slope * (point.target - meanX) };
  });
}

// Replaces any pins inside the newly tapped stretch with the new ones.
export function mergePins(existing, added) {
  if (added.length === 0) {
    return normalizePins(existing);
  }
  const first = added[0].score;
  const last = added.at(-1).score;
  const kept = existing.filter((pin) => pin.score < first - 1e-6 || pin.score > last + 1e-6);
  return normalizePins([...kept, ...added]);
}

export function setPin(existing, pin) {
  return normalizePins([...existing.filter((other) => Math.abs(other.score - pin.score) > 1e-6), pin]);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value) {
  return Math.round(value * 10000) / 10000;
}
