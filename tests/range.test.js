import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../src/config/schema.js";
import { normalizeRange, parseTime, rangeAroundScore, resolveRange } from "../src/core/range.js";

test("normalizeRange keeps valid ends and drops the rest", () => {
  assert.deepEqual(normalizeRange({ start: "12.5", end: 40 }), { start: 12.5, end: 40 });
  assert.deepEqual(normalizeRange({ start: 0, end: null }), { start: null, end: null });
  assert.deepEqual(normalizeRange({ start: 30, end: 20 }), { start: 30, end: null });
  assert.deepEqual(normalizeRange({ start: -4, end: "x" }), { start: null, end: null });
  assert.deepEqual(normalizeRange(undefined), { start: null, end: null });
});

test("resolveRange fills in the open ends and stays inside the song", () => {
  assert.deepEqual(resolveRange({ start: null, end: null }, 60), { start: 0, end: 60 });
  assert.deepEqual(resolveRange({ start: 10, end: null }, 60), { start: 10, end: 60 });
  assert.deepEqual(resolveRange({ start: 10, end: 90 }, 60), { start: 10, end: 60 });
  assert.deepEqual(resolveRange({ start: 80, end: 90 }, 60), { start: 0, end: 60 });
});

test("rangeAroundScore leaves room on both sides without leaving the song", () => {
  assert.deepEqual(rangeAroundScore({ start: 120, end: 150, durationSeconds: 300 }), { start: 119, end: 151 });
  assert.deepEqual(rangeAroundScore({ start: 0.4, end: 59.5, durationSeconds: 60 }), { start: null, end: null });
});

test("parseTime reads clock times and plain seconds", () => {
  assert.equal(parseTime("1:23.5"), 83.5);
  assert.equal(parseTime(" 90 "), 90);
  assert.equal(parseTime("1:00:02"), 3602);
  assert.equal(parseTime("0:07,25"), 7.25);
  for (const text of ["", "abc", "1:", "1.5:00", "-3", "1:2:3:4"]) {
    assert.equal(parseTime(text), null, text);
  }
});

test("the range is part of the config and survives other changes", () => {
  const config = createConfig({ video: { start: 5, end: 9 } });
  assert.deepEqual(config.video, { start: 5, end: 9 });
  assert.deepEqual(createConfig({ ...config, sync: { pins: [{ score: 0, audio: 1 }] } }).video, { start: 5, end: 9 });
  assert.deepEqual(createConfig().video, { start: null, end: null });
});
