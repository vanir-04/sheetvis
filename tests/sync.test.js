import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createConfig } from "../src/config/schema.js";
import { engraveScore } from "../src/core/engrave.js";
import { audioToScore, buildBeatGrid, mergePins, normalizePins, pinsFromTaps, scoreToAudio } from "../src/core/sync.js";

const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test("with no pins the timelines match; one pin is an offset", () => {
  close(audioToScore([], 3.2), 3.2);
  const pins = normalizePins([{ score: 0, audio: 1.5 }]);
  close(audioToScore(pins, 1.5), 0);
  close(audioToScore(pins, 4), 2.5);
  close(scoreToAudio(pins, 2.5), 4);
});

test("pins stretch time between them and keep the nearest tempo outside", () => {
  // The song plays the first 4 score seconds in 5 seconds, then at score tempo.
  const pins = normalizePins([{ score: 0, audio: 2 }, { score: 4, audio: 7 }, { score: 8, audio: 11 }]);
  close(audioToScore(pins, 4.5), 2);
  close(audioToScore(pins, 9), 6);
  close(audioToScore(pins, 0), -1.6);
  close(audioToScore(pins, 13), 10);
  for (const t of [-1, 0, 3.3, 7, 10, 20]) {
    close(scoreToAudio(pins, audioToScore(pins, t)), t, 1e-9);
  }
});

test("pins that would run time backwards are dropped", () => {
  const pins = normalizePins([{ score: 4, audio: 3 }, { score: 0, audio: 1 }, { score: 6, audio: 2 }, { score: "x", audio: 1 }]);
  assert.deepEqual(pins, [{ score: 0, audio: 1 }, { score: 4, audio: 3 }]);
});

test("taps become smoothed pins, and a skipped beat is not a tempo drop", () => {
  const targets = Array.from({ length: 16 }, (_, index) => index * 0.6);
  // Steady taps every 0.5 s with a little wobble, and the 6th beat skipped.
  const wobble = [0, 0.02, -0.015, 0.01, -0.02, 0, 0.015, -0.01, 0.02, 0];
  const taps = [0, 1, 2, 3, 4, 6, 7, 8, 9, 10].map((beat, index) => 1 + beat * 0.5 + wobble[index]);
  const pins = pinsFromTaps(taps, targets);

  assert.deepEqual(pins.map((pin) => pin.score), [0, 1, 2, 3, 4, 6, 7, 8, 9, 10].map((beat) => targets[beat]));
  pins.forEach((pin, index) => close(pin.audio, 1 + [0, 1, 2, 3, 4, 6, 7, 8, 9, 10][index] * 0.5, 0.02));
});

test("re-tapping a stretch replaces the pins inside it only", () => {
  const existing = normalizePins([{ score: 0, audio: 0 }, { score: 2, audio: 2.1 }, { score: 4, audio: 4.2 }, { score: 8, audio: 8.4 }]);
  const merged = mergePins(existing, [{ score: 2, audio: 2.3 }, { score: 4, audio: 4.5 }]);
  assert.deepEqual(merged, [{ score: 0, audio: 0 }, { score: 2, audio: 2.3 }, { score: 4, audio: 4.5 }, { score: 8, audio: 8.4 }]);
});

test("beat grid follows time signatures, compound meters and pickups", () => {
  const timemap = [
    { qstamp: 0, tstamp: 0, measureOn: "m1" },
    { qstamp: 1, tstamp: 500, measureOn: "m2" },
    { qstamp: 4, tstamp: 2000, measureOn: "m3" },
    { qstamp: 7, tstamp: 3500 },
  ];
  const mei = `<scoreDef meter.count="3" meter.unit="4"/><measure xml:id="m1" n="0"/><measure xml:id="m2" n="1"/>
    <meterSig count="6" unit="8"/><measure xml:id="m3" n="2"/>`;
  const { bars, beats } = buildBeatGrid({ timemap, mei });

  assert.deepEqual(bars.map((bar) => [bar.label, bar.time, bar.beatCount]), [["0", 0, 1], ["1", 0.5, 3], ["2", 2, 2]]);
  assert.deepEqual(beats.map((beat) => beat.time), [0, 0.5, 1, 1.5, 2, 2.75]);
});

test("engraving returns a beat grid for the score", async () => {
  const musicXml = fs.readFileSync(new URL("./fixtures/stress-band.musicxml", import.meta.url), "utf8");
  const { grid, model } = await engraveScore({ musicXml, config: createConfig() });
  assert.equal(grid.bars.length, 8);
  assert.equal(grid.beats.length, 32);
  close(grid.bars[1].time, 2.4);
  close(grid.beats[1].time, 0.6);
  assert.ok(grid.bars.at(-1).time < model.durationSeconds);
});

test("config keeps sync pins", () => {
  const config = createConfig({ sync: { pins: [{ score: 2, audio: 3 }, { score: 0, audio: 1 }] } });
  assert.deepEqual(config.sync.pins, [{ score: 0, audio: 1 }, { score: 2, audio: 3 }]);
  assert.deepEqual(createConfig().sync.pins, []);
});
