import test from "node:test";
import assert from "node:assert/strict";
import { createConfig, engravingKey, frameOptions, staffColor, styleKey } from "../src/config/schema.js";

test("createConfig merges nested overrides while keeping defaults", () => {
  const config = createConfig({
    canvas: { width: 1280 },
    staffColors: { 3: "#ff3366" },
  });

  assert.equal(config.canvas.width, 1280);
  assert.equal(config.canvas.height, 1080);
  assert.equal(config.canvas.background, "#ffffff");
  assert.equal(config.score.staffColor, "#000000");
  assert.equal(config.score.measuresPerPage, 0);
  assert.equal(config.view.mode, "page");
  assert.equal(config.reveal.fadeMs, 120);
  assert.equal(staffColor(config, 3), "#ff3366");
  assert.equal(staffColor(config, 4), "#000000");
});

test("frameOptions converts the fade to seconds", () => {
  const options = frameOptions(createConfig({ reveal: { fadeMs: 250 }, view: { mode: "scroll" } }));
  assert.deepEqual(options, { width: 1920, height: 1080, mode: "scroll", fadeSeconds: 0.25 });
});

test("colour changes need a redraw but not a re-engrave", () => {
  const base = createConfig();
  const recoloured = createConfig({ score: { noteColor: "#123456" } });
  const resized = createConfig({ score: { scale: 60 } });

  assert.equal(engravingKey(base), engravingKey(recoloured));
  assert.notEqual(styleKey(base), styleKey(recoloured));
  assert.notEqual(engravingKey(base), engravingKey(resized));
});

test("hiddenStaves is cleaned up and forces a re-engrave", () => {
  const config = createConfig({ hiddenStaves: ["5", 3, 3, -1, "x"] });
  assert.deepEqual(config.hiddenStaves, [3, 5]);
  assert.notEqual(engravingKey(config), engravingKey(createConfig()));
});
