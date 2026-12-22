import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../src/config/schema.js";
import { createFfmpegArgs, createFramePlan, frameFilename, normalizeExportFormat } from "../src/export/ffmpeg.js";
import { encodePng } from "../src/export/png.js";
import { PixelRenderer, parseColor } from "../src/export/pixel-renderer.js";

test("normalizeExportFormat chooses mp4 unless webm is requested", () => {
  assert.equal(normalizeExportFormat("demo.mp4"), "mp4");
  assert.equal(normalizeExportFormat("demo.webm"), "webm");
  assert.equal(normalizeExportFormat("demo.mov", "webm"), "webm");
});

test("createFfmpegArgs pipes raw frames into an mp4", () => {
  assert.deepEqual(createFfmpegArgs({ width: 640, height: 360, fps: 30, outputPath: "out.mp4" }), [
    "ffmpeg", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "640x360", "-framerate", "30", "-i", "-",
    "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "out.mp4",
  ]);
});

test("createFfmpegArgs muxes audio, skipping an intro for a positive offset", () => {
  const args = createFfmpegArgs({
    width: 640, height: 360, fps: 30, outputPath: "out.webm", audioPath: "song.wav", audioOffsetSeconds: 1.5, durationSeconds: 10,
  });
  assert.deepEqual(args.slice(12), [
    "-ss", "1.5", "-i", "song.wav", "-map", "0:v", "-map", "1:a",
    "-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-c:a", "libopus", "-b:a", "160k",
    "-t", "10", "out.webm",
  ]);
  const delayed = createFfmpegArgs({ width: 1, height: 1, fps: 1, outputPath: "o.mp4", audioPath: "a.wav", audioOffsetSeconds: -2 });
  assert.deepEqual(delayed.slice(12, 16), ["-itsoffset", "2", "-i", "a.wav"]);
});

test("createFramePlan covers the requested range at a fixed rate", () => {
  assert.deepEqual(createFramePlan({ fps: 4, startSeconds: 1, endSeconds: 2 }).map((frame) => frame.timeSeconds), [1, 1.25, 1.5, 1.75]);
  assert.equal(createFramePlan({ fps: 60, endSeconds: 0.001 }).length, 1);
  assert.equal(frameFilename(42), "frame-000043.png");
});

test("PixelRenderer composites scaffold and revealed content in their colours", () => {
  const config = createConfig({ canvas: { width: 4, height: 2, background: "#ffffff" }, staffColors: { 1: "#ff0000" } });
  const renderer = new PixelRenderer({ pages: [], config });
  const solid = { width: 4, height: 2, alpha: new Uint8Array(8).fill(255) };
  renderer.layer = (pageIndex, scale, kind) => (kind === "scaffold"
    ? { width: 4, height: 2, alpha: Uint8Array.from([255, 0, 0, 0, 0, 0, 0, 0]) }
    : solid);

  const rgb = renderer.render({
    width: 4,
    height: 2,
    pages: [{ pageIndex: 0, scale: 1, x: 0, y: 0, regions: [{ n: 1, left: 2, right: 3, top: 0, bottom: 1, alpha: 1 }] }],
  });
  const pixel = (x, y) => [...rgb.subarray((y * 4 + x) * 3, (y * 4 + x) * 3 + 3)];

  assert.deepEqual(pixel(0, 0), [0, 0, 0]);
  assert.deepEqual(pixel(1, 0), [255, 255, 255]);
  assert.deepEqual(pixel(2, 0), [255, 0, 0]);
  assert.deepEqual(pixel(2, 1), [255, 255, 255]);
});

test("parseColor and encodePng handle the basics", () => {
  assert.deepEqual(parseColor("#0a0"), [0, 170, 0]);
  const png = encodePng(Buffer.from([255, 0, 0]), 1, 1);
  assert.deepEqual([...png.subarray(1, 4)], [80, 78, 71]);
});
