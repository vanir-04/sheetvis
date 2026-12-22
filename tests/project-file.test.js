import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createProjectFile, projectFilename, readProjectFile } from "../src/core/project-file.js";
import { createZip, readZip } from "../src/core/zip.js";

const text = (value) => new TextEncoder().encode(value);
const project = {
  title: "Whalefall",
  score: { name: "whalefall.musicxml", data: "\ufeff<score-partwise>é</score-partwise>" },
  audio: { name: "Whale Fall.MP3", type: "audio/mpeg", hash: "abc", data: Uint8Array.from([1, 2, 3, 255]).buffer },
  config: { sync: { pins: [{ score: 0, audio: 1.5 }] } },
  time: 7.25,
};

test("a project survives saving and opening", async () => {
  const opened = await readProjectFile(Buffer.concat(createProjectFile(project)));
  assert.deepEqual(opened, project);
});

test("compressed scores stay binary, and audio can be left out", async () => {
  const data = Uint8Array.from([80, 75, 3, 4, 0, 200]).buffer;
  const { data: _, ...reference } = project.audio;
  const opened = await readProjectFile(Buffer.concat(createProjectFile({
    ...project,
    score: { name: "a.mxl", data },
    audio: reference,
  })));
  assert.deepEqual(opened.score, { name: "a.mxl", data });
  assert.deepEqual(opened.audio, { ...reference, data: null });
});

test("readZip reads deflated entries, as made by other zip tools", async () => {
  const content = text("hello ".repeat(50));
  const deflated = zlib.deflateRawSync(content);
  const file = Buffer.concat(createZip([{ name: "é.txt", data: content }]));
  // Rebuild the stored entry as a deflated one.
  const stored = file.indexOf(Buffer.from(content));
  const patched = Buffer.concat([file.subarray(0, stored), deflated, file.subarray(stored + content.length)]);
  const central = patched.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  patched.writeUInt16LE(8, central + 10);
  patched.writeUInt32LE(deflated.length, central + 20);
  patched.writeUInt32LE(central, patched.length - 6);
  assert.deepEqual((await readZip(patched)).get("é.txt"), content);
});

test("damaged and foreign files are refused with a reason", async () => {
  const file = Buffer.concat(createProjectFile(project));
  await assert.rejects(readProjectFile(file.subarray(0, file.length - 30)), /incomplete/);
  const damaged = Buffer.from(file);
  damaged[damaged.indexOf("score-partwise")] ^= 1;
  await assert.rejects(readProjectFile(damaged), /damaged/);
  await assert.rejects(readProjectFile(Buffer.concat(createZip([{ name: "a.txt", data: text("hi") }]))), /isn't a SheetVis project/);
  const newer = createZip([{ name: "project.json", data: text('{"format":"sheetvis-project","version":99}') }]);
  await assert.rejects(readProjectFile(Buffer.concat(newer)), /newer version/);
});

test("projectFilename makes safe names", () => {
  assert.equal(projectFilename("Whalefall: live / take 2?"), "Whalefall live take 2.sheetvis");
  assert.equal(projectFilename("score.musicxml"), "score.sheetvis");
  assert.equal(projectFilename("..."), "Untitled.sheetvis");
});
