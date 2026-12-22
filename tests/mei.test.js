import test from "node:test";
import assert from "node:assert/strict";
import { removeStaves } from "../src/core/mei.js";

const mei = `<scoreDef><staffGrp>
  <staffGrp><label>Piano</label><staffDef n="1"/><staffDef n="2"><label>LH</label></staffDef></staffGrp>
  <staffDef n="3"/>
</staffGrp></scoreDef>
<measure n="1">
  <staff n="1"><layer><note xml:id="a"/></layer></staff>
  <staff n="2"><layer><note xml:id="b"/></layer></staff>
  <staff n="3"><layer><note xml:id="c"/></layer></staff>
  <dynam staff="2" tstamp="1">f</dynam>
  <hairpin staff="3" tstamp="1" tstamp2="2"/>
  <dir staff="2 3" tstamp="1">both</dir>
</measure>`;

test("removeStaves drops the staff, its definition and markings attached only to it", () => {
  const result = removeStaves(mei, [2]);

  assert.doesNotMatch(result, /staffDef n="2"/);
  assert.doesNotMatch(result, /<staff n="2"/);
  assert.doesNotMatch(result, /xml:id="b"/);
  assert.doesNotMatch(result, /<dynam/);
  assert.match(result, /<staff n="1"/);
  assert.match(result, /<staff n="3"/);
  assert.match(result, /<hairpin staff="3"/);
  // A marking shared with a visible staff stays.
  assert.match(result, /<dir staff="2 3"/);
});

test("removeStaves removes staff groups left empty", () => {
  const result = removeStaves(mei, [1, 2]);

  assert.doesNotMatch(result, /Piano/);
  assert.match(result, /<staffDef n="3"\/>/);
});

test("removeStaves leaves the document alone when nothing is hidden", () => {
  assert.equal(removeStaves(mei, []), mei);
});

test("removeStaves drops ties and slurs that only point at removed notes", () => {
  const withTies = mei.replace("</measure>", `<tie startid="#b" endid="#b2"/><slur startid="#a" endid="#b"/><slur startid="#a" endid="#c"/></measure>`);
  const result = removeStaves(withTies, [2]);

  assert.doesNotMatch(result, /<tie/);
  // A slur with either end gone can't be drawn; one between visible notes stays.
  assert.doesNotMatch(result, /endid="#b"/);
  assert.match(result, /<slur startid="#a" endid="#c"/);
});

test("removeStaves moves tempo marks to the top visible staff", () => {
  const withTempo = mei.replace("</measure>", `<tempo staff="1" tstamp="1" startid="#a" midi.bpm="100">q = 100</tempo></measure>`);
  const result = removeStaves(withTempo, [1]);

  assert.match(result, /<tempo staff="2" tstamp="1" midi.bpm="100">q = 100<\/tempo>/);
});
