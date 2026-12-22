import test from "node:test";
import assert from "node:assert/strict";
import { hasStrayLastLine } from "../src/core/breaks.js";

const pagesOf = (...lines) => [{ systems: lines.map((count) => ({ measureIds: Array.from({ length: count }, (_, i) => `m${i}`) })) }];

test("a lone bar or two after a full line counts as stray", () => {
  assert.equal(hasStrayLastLine(pagesOf(7, 1)), true);
  assert.equal(hasStrayLastLine(pagesOf(8, 8, 2)), true);
});

test("balanced or single-line layouts are left alone", () => {
  assert.equal(hasStrayLastLine(pagesOf(8)), false);
  assert.equal(hasStrayLastLine(pagesOf(4, 4)), false);
  assert.equal(hasStrayLastLine(pagesOf(5, 3)), false);
  assert.equal(hasStrayLastLine(pagesOf(4, 2)), false);
});
