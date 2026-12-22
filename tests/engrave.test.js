import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createConfig } from "../src/config/schema.js";
import { engraveScore, readStaffLabels } from "../src/core/engrave.js";

const stressScore = fs.readFileSync(new URL("./fixtures/stress-band.musicxml", import.meta.url), "utf8");
const engraved = engraveScore({ musicXml: stressScore, config: createConfig() });

test("the stress score engraves with a band and steps for every staff", async () => {
  const { model, staves, pages } = await engraved;

  assert.ok(pages.length >= 1);
  assert.deepEqual(staves.map((staff) => staff.label), [
    "Synth Lead", "Synth Pad", "Synth Pad", "Bass", "Drums", "Violin", "Cello",
  ]);
  assert.ok(Math.abs(model.durationSeconds - 19.2) < 0.01, `duration ${model.durationSeconds}`);
  for (const system of model.systems) {
    assert.equal(system.bands.length, 7);
    for (const band of system.bands) {
      assert.ok(band.steps.length > 1, `staff ${band.n} has notes to reveal`);
      for (let index = 1; index < band.steps.length; index += 1) {
        assert.ok(band.steps[index].t >= band.steps[index - 1].t, "steps are in time order");
        assert.ok(band.steps[index].x >= band.steps[index - 1].x, "steps only move right");
      }
    }
  }
});

// The old reveal guessed which shapes belonged to which note by distance. Here
// every event must sit inside its own staff's band, so it can only ever be
// revealed by its own staff's clock.
test("every note is drawn inside its own staff's band", async () => {
  const { pages, model } = await engraved;
  const misplaced = [];
  for (const system of model.systems) {
    const events = pages[system.pageIndex].events.filter((event) => event.systemId === system.id);
    for (const event of events) {
      const band = system.bands.find((candidate) => candidate.n === event.staffN);
      const centerY = (event.box.top + event.box.bottom) / 2;
      if (centerY < band.top || centerY > band.bottom) {
        misplaced.push(event.id);
      }
    }
  }
  assert.deepEqual(misplaced, []);
});

test("every event has a time, including tied continuations and grace notes", async () => {
  const { pages } = await engraved;
  const untimed = pages.flatMap((page) => page.events).filter((event) => !Number.isFinite(event.onset));
  assert.deepEqual(untimed, []);
});

test("readStaffLabels combines group and staff labels", () => {
  const mei = `<staffGrp><staffGrp><label>Piano</label><staffDef n="1"/><staffDef n="2"/></staffGrp>
    <staffDef n="3"><label>Violin</label></staffDef><staffDef n="4"/></staffGrp>`;
  assert.deepEqual(readStaffLabels(mei), [
    { n: 1, label: "Piano" },
    { n: 2, label: "Piano" },
    { n: 3, label: "Violin" },
    { n: 4, label: "Staff 4" },
  ]);
});
