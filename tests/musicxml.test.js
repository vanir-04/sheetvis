import test from "node:test";
import assert from "node:assert/strict";
import { applyMeasurePageBreaks, clearPercussionKeys, unpitchedToPitched } from "../src/core/musicxml.js";

test("unpitchedToPitched keeps the display position of drum notes", () => {
  const xml = "<note><unpitched>\n  <display-step>G</display-step>\n  <display-octave>5</display-octave>\n</unpitched><notehead>x</notehead></note>";
  assert.equal(
    unpitchedToPitched(xml),
    "<note><pitch><step>G</step><octave>5</octave></pitch><notehead>x</notehead></note>",
  );
});

test("unpitchedToPitched leaves notes without a display position alone", () => {
  const xml = "<note><unpitched/></note>";
  assert.equal(unpitchedToPitched(xml), xml);
});

test("clearPercussionKeys only touches parts with a percussion clef", () => {
  const xml = [
    "<part id=\"P1\"><key><fifths>-1</fifths></key><clef><sign>G</sign></clef></part>",
    "<part id=\"P2\"><key><fifths>-1</fifths></key><clef><sign>percussion</sign></clef></part>",
  ].join("");
  const result = clearPercussionKeys(xml);

  assert.match(result, /<part id="P1"><key><fifths>-1<\/fifths>/);
  assert.match(result, /<part id="P2"><key><fifths>0<\/fifths>/);
});

test("applyMeasurePageBreaks adds page breaks to the first part only", () => {
  const xml = "<part id=\"P1\"><measure number=\"1\"></measure><measure number=\"2\"></measure><measure number=\"3\"></measure></part><part id=\"P2\"><measure number=\"1\"></measure><measure number=\"2\"></measure></part>";
  const result = applyMeasurePageBreaks(xml, 2);

  assert.equal((result.match(/new-page/g) ?? []).length, 1);
  assert.match(result, /<measure number="3"><print new-page="yes"\/>/);
  assert.equal(applyMeasurePageBreaks(xml, 0), xml);
});
