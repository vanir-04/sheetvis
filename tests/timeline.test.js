import test from "node:test";
import assert from "node:assert/strict";
import { buildRevealModel, fillMissingOnsets } from "../src/core/timeline.js";

const box = (left, right, top, bottom) => ({ left, right, top, bottom });
const event = (id, staffN, left, right, top, bottom) => ({
  id,
  kind: "note",
  systemId: "s1",
  staffN,
  box: box(left, right, top, bottom),
  anchorX: left,
  memberIds: [id],
});

function page() {
  return {
    width: 1000,
    height: 400,
    systems: [{
      id: "s1",
      ...box(0, 1000, 100, 300),
      staves: [
        { n: 1, ...box(0, 1000, 100, 140) },
        { n: 2, ...box(0, 1000, 260, 300) },
      ],
    }],
    events: [
      event("a", 1, 100, 120, 100, 150),
      event("b", 1, 300, 320, 100, 140),
      event("tied", 1, 500, 520, 110, 130),
      event("c", 2, 100, 120, 250, 300),
      event("d", 2, 700, 720, 260, 300),
    ],
    items: [{ id: "f", kind: "dynam", systemId: "s1", ...box(290, 330, 160, 180) }],
  };
}

const timemap = [
  { tstamp: 0, on: ["a", "c"] },
  { tstamp: 1000, on: ["b"] },
  { tstamp: 3000, on: ["d"] },
  { tstamp: 4000, off: ["d"] },
];

test("buildRevealModel gives each staff its own steps", () => {
  const model = buildRevealModel({ pages: [page()], timemap });
  const [system] = model.systems;

  assert.equal(model.durationSeconds, 4);
  assert.equal(system.start, 0);
  assert.equal(system.end, 4);
  const steps = (n) => system.bands.find((band) => band.n === n).steps.map((step) => step.t);
  // Staff 1 steps at a, b, the untimed tied note (between b and d in x), and the system end.
  assert.deepEqual(steps(1), [0, 1, 2, 4]);
  assert.deepEqual(steps(2), [0, 3, 4]);
});

test("buildRevealModel splits bands in the gap between the staves' own notes", () => {
  const [system] = buildRevealModel({ pages: [page()], timemap }).systems;
  const [upper, lower] = system.bands;

  // Staff 1 notes reach y=150, staff 2 notes start at y=250.
  assert.equal(upper.bottom, 200);
  assert.equal(lower.top, 200);
  assert.equal(upper.top, 0);
  assert.equal(lower.bottom, 400);
});

test("buildRevealModel shows compact markings when their staff reaches them", () => {
  const [system] = buildRevealModel({ pages: [page()], timemap }).systems;
  assert.deepEqual(system.items.map((item) => [item.n, item.t]), [[1, 1]]);
});

test("fillMissingOnsets reads untimed events off the system's x-to-time axis", () => {
  const events = [
    { anchorX: 100, onset: 0 },
    { anchorX: 300, onset: 2 },
    { anchorX: 200, onset: null },
    { anchorX: 300, onset: null },
    { anchorX: 50, onset: null },
  ];
  fillMissingOnsets(events);
  assert.deepEqual(events.map((item) => item.onset), [0, 2, 1, 2, 0]);
});
