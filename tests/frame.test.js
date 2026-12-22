import test from "node:test";
import assert from "node:assert/strict";
import { activeSystemIndex, createFrame, revealRegions, scrollLayout } from "../src/core/frame.js";

const system = {
  start: 0,
  end: 4,
  pageIndex: 0,
  top: 0,
  bottom: 100,
  bands: [{ n: 1, top: 0, bottom: 100, steps: [{ t: 0, x: 10 }, { t: 1, x: 20 }, { t: 2, x: 30 }, { t: 4, x: 100 }] }],
  items: [{ n: 1, t: 1, left: 15, right: 25, top: 80, bottom: 90 }],
};

test("revealRegions draws settled steps solid and fading steps as separate strips", () => {
  const regions = revealRegions(system, 1.05, 0.1);

  assert.deepEqual(regions.map(({ left, right, alpha }) => [left, right, Number(alpha.toFixed(2))]), [
    [0, 10, 1],
    [10, 20, 0.5],
    [15, 25, 0.5],
  ]);
});

test("revealRegions reveals nothing before the first step and everything at the end", () => {
  assert.deepEqual(revealRegions(system, -1, 0.1), []);
  const end = revealRegions(system, 5, 0.1);
  assert.deepEqual([end[0].left, end[0].right, end[0].alpha], [0, 100, 1]);
});

test("activeSystemIndex picks the latest system that has started", () => {
  const model = { systems: [{ start: 0 }, { start: 5 }, { start: 9 }] };
  assert.equal(activeSystemIndex(model, -1), 0);
  assert.equal(activeSystemIndex(model, 5), 1);
  assert.equal(activeSystemIndex(model, 20), 2);
});

test("page view fits the active page inside the frame without distortion", () => {
  const model = {
    pages: [{ index: 0, width: 1000, height: 1000, systemIndexes: [0] }],
    systems: [system],
  };
  const frame = createFrame(model, 1, { width: 400, height: 200, fadeSeconds: 0 });

  assert.deepEqual(frame.pages.map(({ pageIndex, scale, x, y }) => [pageIndex, scale, x, y]), [[0, 0.2, 100, 0]]);
});

test("scrollLayout stacks pages at the frame width", () => {
  const layout = scrollLayout({ pages: [{ width: 1000, height: 500 }, { width: 1000, height: 500 }] }, 200);
  assert.deepEqual(layout.scales, [0.2, 0.2]);
  assert.deepEqual(layout.pageTops, [0, 104]);
  assert.equal(layout.totalHeight, 204);
});
