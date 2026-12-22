import test from "node:test";
import assert from "node:assert/strict";
import { parsePageSvg } from "../src/core/page-geometry.js";

// A trimmed-down page in the shape Verovio produces with svgBoundingBoxes.
const bbox = (id, cls, x, y, w, h) => `<g id="bbox-${id}" class="${cls} bounding-box"><rect x="${x}" y="${y}" height="${h}" width="${w}" fill="transparent" stroke-width="0" /></g>`;
const page = `<svg viewBox="0 0 100 50"><svg class="definition-scale" viewBox="0 0 1000 500">
<g class="page-margin" transform="translate(10, 20)">
  <g id="title" class="pgHead">${bbox("title", "pgHead", 0, 0, 100, 10)}<text>Title</text></g>
  <g id="s1" class="system">${bbox("s1", "system", 0, 0, 900, 300)}
    <path d="M0 50 L0 250" stroke-width="2" />
    <g id="lab" class="label">${bbox("lab", "label", 0, 0, 10, 10)}<text>Violin</text></g>
    <g id="m1" class="measure">
      <g id="st1" class="staff" data-n="1">${bbox("st1", "staff", 0, 50, 900, 40)}
        <path d="M0 50 L900 50" /><path d="M0 90 L900 90" />
        <g id="c1" class="clef">${bbox("c1", "clef", 10, 40, 20, 60)}<use /></g>
        <g id="ly1" class="layer">
          <g id="n1" class="note">${bbox("n1", "note", 100, 60, 12, 10)}
            <g class="notehead"><use /></g>
            <g id="stem1" class="stem">${bbox("stem1", "stem", 110, 30, 2, 35)}<path /></g>
            <g id="v1" class="verse">${bbox("v1", "verse", 90, 110, 400, 20)}<text>loooong lyric</text></g>
          </g>
          <g id="ch1" class="chord">${bbox("ch1", "chord", 200, 40, 20, 40)}
            <g id="n2" class="note">${bbox("n2", "note", 200, 60, 12, 10)}</g>
            <g id="n3" class="note">${bbox("n3", "note", 200, 70, 12, 10)}</g>
          </g>
          <g id="r1" class="rest">${bbox("r1", "rest", 300, 55, 15, 30)}</g>
          <g id="clef2" class="clef">${bbox("clef2", "clef", 400, 40, 20, 60)}</g>
        </g>
      </g>
      <g id="st2" class="staff" data-n="2">
        <path d="M0 150 L900 150" /><path d="M0 190 L900 190" />
      </g>
      <g id="b1" class="barLine">${bbox("b1", "barLine", 890, 50, 2, 140)}<path /></g>
      <g id="dy1" class="dynam">${bbox("dy1", "dynam", 95, 100, 20, 12)}<text>f</text></g>
    </g>
  </g>
</g></svg></svg>`;

test("parsePageSvg reads page size, systems and staves with the page margin applied", () => {
  const geometry = parsePageSvg(page);

  assert.equal(geometry.width, 1000);
  assert.equal(geometry.height, 500);
  assert.equal(geometry.systems.length, 1);
  assert.deepEqual(geometry.systems[0].staves.map((staff) => [staff.n, staff.top, staff.bottom]), [[1, 70, 110], [2, 170, 210]]);
});

test("parsePageSvg groups chords into one event and ignores lyrics in the event extent", () => {
  const { events } = parsePageSvg(page);
  const byId = Object.fromEntries(events.map((event) => [event.id, event]));

  assert.deepEqual(Object.keys(byId).sort(), ["ch1", "n1", "r1"]);
  assert.equal(byId.n1.box.right, 10 + 112);
  assert.equal(byId.n1.anchorX, 10 + 100);
  assert.deepEqual(byId.ch1.memberIds.sort(), ["ch1", "n2", "n3"]);
  assert.equal(byId.r1.staffN, 1);
});

test("parsePageSvg collects compact markings as items", () => {
  const { items } = parsePageSvg(page);
  assert.deepEqual(items.map((item) => [item.id, item.kind, item.left]), [["dy1", "dynam", 105]]);
});

test("parsePageSvg splits scaffold from content by element type", () => {
  const { scaffoldSvg, contentSvg, svg } = parsePageSvg(page);

  assert.doesNotMatch(svg, /bounding-box/);
  // Staff-level clef, barline, label, staff lines, system line and page header are scaffold.
  for (const id of ["c1", "b1", "lab", "title"]) {
    assert.match(scaffoldSvg, new RegExp(`<g visibility="visible" id="${id}"`));
    assert.match(contentSvg, new RegExp(`<g visibility="hidden" id="${id}"`));
  }
  assert.match(contentSvg, /<path visibility="hidden" d="M0 50 L900 50"/);
  assert.match(scaffoldSvg, /<g visibility="hidden" class="page-margin"/);
  // A clef change inside a layer is music, so it is revealed with the notes.
  assert.doesNotMatch(contentSvg, /visibility="hidden" id="clef2"/);
});
