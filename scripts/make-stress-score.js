#!/usr/bin/env node
// Generates tests/fixtures/stress-band.musicxml: an original 8-bar band score
// (synths, bass, drum kit, strings) packed with the cases that have broken the
// reveal before: 16th hi-hats under held chords, triplets, ties across
// barlines, grace notes, high and low ledger lines, cross-voice drums, rests
// inside beams, slurs, hairpins and dynamics.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const divisions = 12;
const durations = { whole: 48, half: 24, quarter: 12, eighth: 6, "16th": 3 };

function note(pitch, type, options = {}) {
  const { chord, dot, tie, voice = 1, staff, beam, tuplet, grace, rest, notehead, stem, slur, dynamic, fermata, unpitched, accidental, artic } = options;
  let duration = durations[type] * (dot ? 1.5 : 1);
  if (tuplet) {
    duration = (duration * 2) / 3;
  }
  const parts = ["<note>"];
  if (grace) parts.push("<grace slash=\"yes\"/>");
  if (chord) parts.push("<chord/>");
  if (rest) {
    parts.push("<rest/>");
  } else {
    const [, step, alter, octave] = /^([A-G])(#|b)?(\d)$/.exec(pitch);
    if (unpitched) {
      parts.push(`<unpitched><display-step>${step}</display-step><display-octave>${octave}</display-octave></unpitched>`);
    } else {
      parts.push(`<pitch><step>${step}</step>${alter ? `<alter>${alter === "#" ? 1 : -1}</alter>` : ""}<octave>${octave}</octave></pitch>`);
    }
  }
  if (!grace) parts.push(`<duration>${duration}</duration>`);
  for (const value of [tie].flat().filter(Boolean)) parts.push(`<tie type="${value}"/>`);
  parts.push(`<voice>${voice}</voice><type>${type}</type>`);
  if (dot) parts.push("<dot/>");
  if (accidental) parts.push(`<accidental>${accidental}</accidental>`);
  if (tuplet) parts.push("<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>");
  if (stem) parts.push(`<stem>${stem}</stem>`);
  if (notehead) parts.push(`<notehead>${notehead}</notehead>`);
  if (staff) parts.push(`<staff>${staff}</staff>`);
  for (const [index, value] of [beam].flat().filter(Boolean).entries()) parts.push(`<beam number="${index + 1}">${value}</beam>`);
  const notations = [];
  for (const value of [tie].flat().filter(Boolean)) notations.push(`<tied type="${value}"/>`);
  if (slur) notations.push(`<slur type="${slur}"/>`);
  if (tuplet === "start" || tuplet === "stop") notations.push(`<tuplet type="${tuplet}"/>`);
  if (fermata) notations.push("<fermata/>");
  if (artic) notations.push(`<articulations><${artic}/></articulations>`);
  if (notations.length) parts.push(`<notations>${notations.join("")}</notations>`);
  parts.push("</note>");
  const xml = parts.join("");
  return dynamic ? direction(`<dynamics><${dynamic}/></dynamics>`, staff) + xml : xml;
}

function direction(content, staff, placement = "below") {
  return `<direction placement="${placement}"><direction-type>${content}</direction-type>${staff ? `<staff>${staff}</staff>` : ""}</direction>`;
}

const wedge = (type, staff) => direction(`<wedge type="${type}"/>`, staff);
const backup = (duration) => `<backup><duration>${duration}</duration></backup>`;

function attributes({ clef, staves, time = true, percussion }) {
  const clefs = [clef].flat().map((value, index) => {
    const [sign, line] = value.split("");
    return `<clef${staves ? ` number="${index + 1}"` : ""}><sign>${sign === "P" ? "percussion" : sign}</sign>${line ? `<line>${line}</line>` : ""}</clef>`;
  }).join("");
  return `<attributes><divisions>${divisions}</divisions><key><fifths>-1</fifths></key>${time ? "<time><beats>4</beats><beat-type>4</beat-type></time>" : ""}${staves ? `<staves>${staves}</staves>` : ""}${clefs}${percussion ? "<staff-details><staff-lines>5</staff-lines></staff-details>" : ""}</attributes>`;
}

// ---- Parts, one function per bar index (0-7) ----

function lead(bar) {
  const run = ["A5", "C6", "D6", "F6", "E6", "D6", "C6", "A5"];
  switch (bar % 4) {
    case 0:
      return [
        note(null, "quarter", { rest: true }),
        ...run.map((pitch, index) => note(pitch, "16th", {
          beam: [index % 4 === 0 ? "begin" : index % 4 === 3 ? "end" : "continue", index % 4 === 0 ? "begin" : index % 4 === 3 ? "end" : "continue"],
          slur: index === 0 ? "start" : index === 7 ? "stop" : undefined,
          dynamic: index === 0 && bar === 0 ? "mf" : undefined,
        })),
        note("G5", "quarter", { tie: "start" }),
      ].join("");
    case 1:
      return [
        note("G5", "eighth", { tie: "stop", beam: "begin" }),
        note("F5", "eighth", { beam: "end" }),
        note("A5", "eighth", { grace: true, stem: "up" }),
        note("Bb5", "eighth", { tuplet: "start", beam: "begin" }),
        note("A5", "eighth", { tuplet: true, beam: "continue" }),
        note("G5", "eighth", { tuplet: "stop", beam: "end" }),
        note("F5", "half", { tie: "start" }),
      ].join("");
    case 2:
      return [
        note("F5", "half", { tie: "stop" }),
        note("D5", "quarter", { artic: "accent" }),
        note("F5", "quarter", { chord: true }),
        note(null, "quarter", { rest: true }),
      ].join("");
    default:
      return [
        note("C5", "whole", { dynamic: "p", fermata: bar === 7 }),
        note("E5", "whole", { chord: true }),
        note("G5", "whole", { chord: true }),
      ].join("");
  }
}

function pad(bar) {
  const chords = [["D4", "F4", "A4"], ["Bb3", "D4", "F4"], ["F3", "A3", "C4"], ["C4", "E4", "G4"]];
  const lows = ["D2", "Bb1", "F2", "C2"];
  const [a, b, c] = chords[bar % 4];
  const tie = bar % 2 === 0 ? "start" : "stop";
  return [
    bar === 0 ? wedge("crescendo", 1) : "",
    note(a, "half", { staff: 1, tie: bar % 2 === 0 ? "start" : undefined }),
    note(b, "half", { staff: 1, chord: true }),
    note(c, "half", { staff: 1, chord: true }),
    note(a, "half", { staff: 1, tie: bar % 2 === 0 ? "stop" : undefined }),
    note(b, "half", { staff: 1, chord: true }),
    note(c, "half", { staff: 1, chord: true }),
    bar === 1 ? wedge("stop", 1) : "",
    backup(48),
    note(lows[bar % 4], "whole", { staff: 2, voice: 5, tie }),
  ].join("");
}

function bass(bar) {
  const root = ["D2", "Bb1", "F1", "C2"][bar % 4];
  return [
    note(root, "eighth", { beam: "begin" }),
    note(null, "eighth", { rest: true, beam: "end" }),
    note(root, "16th", { beam: ["begin", "begin"] }),
    note(root, "16th", { beam: ["continue", "end"] }),
    note("E1", "eighth", { beam: "end" }),
    note(null, "quarter", { rest: true }),
    note("G#1", "eighth", { beam: "begin", accidental: "sharp" }),
    note("A1", "eighth", { beam: "end" }),
  ].join("");
}

function drums(bar) {
  const hats = Array.from({ length: 16 }, (_, index) => note(index === 0 && bar % 4 === 0 ? "A5" : "G5", "16th", {
    unpitched: true,
    notehead: "x",
    stem: "up",
    beam: [index % 4 === 0 ? "begin" : index % 4 === 3 ? "end" : "continue", index % 4 === 0 ? "begin" : index % 4 === 3 ? "end" : "continue"],
  }));
  const lower = [
    note("F4", "quarter", { unpitched: true, voice: 2, stem: "down" }),
    note("C5", "quarter", { unpitched: true, voice: 2, stem: "down" }),
    note("F4", "eighth", { unpitched: true, voice: 2, stem: "down", beam: "begin" }),
    note("F4", "eighth", { unpitched: true, voice: 2, stem: "down", beam: "end" }),
    note("C5", "quarter", { unpitched: true, voice: 2, stem: "down", dynamic: bar === 0 ? "f" : undefined }),
  ];
  return [...hats, backup(48), ...lower].join("");
}

function violin(bar) {
  if (bar % 2 === 0) {
    return [
      note("A6", "eighth", { beam: "begin", slur: "start", dynamic: bar === 0 ? "pp" : undefined }),
      note("C7", "eighth", { beam: "continue" }),
      note("Bb6", "eighth", { beam: "continue" }),
      note("G6", "eighth", { beam: "end", slur: "stop" }),
      note("F6", "half", { tie: "start" }),
    ].join("");
  }
  return [
    note("F6", "quarter", { tie: "stop" }),
    note(null, "eighth", { rest: true }),
    note("E6", "eighth"),
    note("D6", "half", { fermata: bar === 7 }),
  ].join("");
}

function cello(bar) {
  return [
    note(["D3", "Bb2", "F2", "C3"][bar % 4], "half", { slur: "start" }),
    note(["A2", "F2", "C3", "G2"][bar % 4], "half", { slur: "stop" }),
  ].join("");
}

const parts = [
  { id: "P1", name: "Synth Lead", abbreviation: "Ld.", clef: "G2", music: lead },
  { id: "P2", name: "Synth Pad", abbreviation: "Pad", clef: ["G2", "F4"], staves: 2, music: pad },
  { id: "P3", name: "Bass", abbreviation: "Bs.", clef: "F4", music: bass },
  { id: "P4", name: "Drums", abbreviation: "Dr.", clef: "P", percussion: true, music: drums },
  { id: "P5", name: "Violin", abbreviation: "Vln.", clef: "G2", music: violin },
  { id: "P6", name: "Cello", abbreviation: "Vc.", clef: "F4", music: cello },
];

const measureCount = 8;
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
<work><work-title>SheetVis Stress Test</work-title></work>
<part-list>
${parts.map((part) => `<score-part id="${part.id}"><part-name>${part.name}</part-name><part-abbreviation>${part.abbreviation}</part-abbreviation></score-part>`).join("\n")}
</part-list>
${parts.map((part) => `<part id="${part.id}">
${Array.from({ length: measureCount }, (_, bar) => `<measure number="${bar + 1}">${bar === 0 ? attributes(part) : ""}${bar === 0 && part.id === "P1" ? `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>100</per-minute></metronome></direction-type><sound tempo="100"/></direction>` : ""}${part.music(bar)}${bar === measureCount - 1 ? "<barline location=\"right\"><bar-style>light-heavy</bar-style></barline>" : ""}</measure>`).join("\n")}
</part>`).join("\n")}
</score-partwise>
`;

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(rootDir, "tests", "fixtures", "stress-band.musicxml");
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, xml);
console.log(`Wrote ${path.relative(rootDir, outputPath)}`);
