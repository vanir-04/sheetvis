import createVerovioModule from "verovio/wasm";
import { VerovioToolkit } from "verovio/esm";
import { hasStrayLastLine, systemBarCounts, widenSteps } from "./breaks.js";
import { removeStaves } from "./mei.js";
import { normalizeMusicXml } from "./musicxml.js";
import { parsePageSvg } from "./page-geometry.js";
import { decodeEntities, readAttributes, scanTags } from "./svg-tags.js";
import { buildBeatGrid } from "./sync.js";
import { buildRevealModel } from "./timeline.js";

let toolkitPromise;

export function getToolkit() {
  if (!toolkitPromise) {
    toolkitPromise = createVerovioModule().then((module) => new VerovioToolkit(module));
  }
  return toolkitPromise;
}

export function verovioOptions(config) {
  const scale = Math.max(10, Math.min(100, Number(config.score.scale) || 40));
  const measuresPerPage = Number(config.score.measuresPerPage);
  return {
    inputFrom: "xml",
    svgViewBox: true,
    svgBoundingBoxes: true,
    svgAdditionalAttribute: ["staff@n"],
    adjustPageHeight: true,
    // Page size in Verovio units, chosen so one page at this scale matches the
    // video frame. Larger scale = bigger notation, fewer bars per page.
    pageWidth: Math.round((config.canvas.width * 100) / scale),
    pageHeight: Math.round((config.canvas.height * 100) / scale),
    pageMarginTop: 60,
    pageMarginBottom: 60,
    pageMarginLeft: 60,
    pageMarginRight: 60,
    breaks: Number.isInteger(measuresPerPage) && measuresPerPage > 0 ? "encoded" : "auto",
    font: "Leland",
    fontFallback: "Bravura",
    header: "none",
    footer: "none",
    scale,
  };
}

// Engraves a score and builds everything playback needs. Pass `musicXml` text,
// or `mxlBuffer` (an ArrayBuffer) for compressed .mxl files.
export async function engraveScore({ musicXml, mxlBuffer, config }) {
  const toolkit = await getToolkit();
  toolkit.setOptions(verovioOptions(config));

  const loaded = mxlBuffer
    ? toolkit.loadZipDataBuffer(mxlBuffer)
    : toolkit.loadData(normalizeMusicXml(musicXml, { measuresPerPage: config.score.measuresPerPage }));
  if (!loaded) {
    throw new Error("Verovio could not read this file.");
  }

  // Labels and title come from the full score, so hidden staves can still be
  // listed (and shown again). Hiding re-engraves without them.
  const fullMei = toolkit.getMEI();
  const allStaves = readStaffLabels(fullMei);
  const hidden = new Set(config.hiddenStaves.filter((n) => allStaves.some((staff) => staff.n === n)));
  if (hidden.size > 0 && hidden.size < allStaves.length) {
    toolkit.setOptions({ inputFrom: "mei" });
    if (!toolkit.loadData(removeStaves(fullMei, hidden))) {
      throw new Error("Verovio could not engrave the remaining staves.");
    }
  } else {
    hidden.clear();
  }

  let pages = renderPages(toolkit);
  // With bars per page set, the user controls the layout.
  if (!(Number(config.score.measuresPerPage) > 0) && hasStrayLastLine(pages)) {
    pages = widenToAbsorbStrayLine(toolkit, config, pages);
  }
  const timemap = toolkit.renderToTimemap({ includeRests: true, includeMeasures: true });

  return {
    pages,
    model: buildRevealModel({ pages, timemap }),
    grid: buildBeatGrid({ timemap, mei: fullMei }),
    staves: allStaves.map((staff) => ({ ...staff, hidden: hidden.has(staff.n) })),
    title: readTitle(fullMei),
  };
}

function widenToAbsorbStrayLine(toolkit, config, pages) {
  const base = verovioOptions(config);
  const lines = systemBarCounts(pages).length;
  for (const factor of widenSteps) {
    // Keep the page's aspect ratio so it still fills the frame.
    toolkit.setOptions({
      pageWidth: Math.round(base.pageWidth * factor),
      pageHeight: Math.round(base.pageHeight * factor),
    });
    toolkit.redoLayout();
    const widened = renderPages(toolkit);
    if (systemBarCounts(widened).length < lines && !hasStrayLastLine(widened)) {
      return widened;
    }
  }
  toolkit.setOptions({ pageWidth: base.pageWidth, pageHeight: base.pageHeight });
  toolkit.redoLayout();
  return pages;
}

function renderPages(toolkit) {
  const pages = [];
  for (let pageNumber = 1; pageNumber <= toolkit.getPageCount(); pageNumber += 1) {
    pages.push(parsePageSvg(toolkit.renderToSVG(pageNumber)));
  }
  return pages;
}

export function readStaffLabels(mei) {
  const staves = [];
  const open = [];
  let labelStart = null;

  for (const tag of scanTags(mei)) {
    if (tag.name === "label" && !tag.closing && !tag.selfClosing) {
      labelStart = tag.end;
      continue;
    }
    if (tag.name === "label" && tag.closing && labelStart !== null) {
      const text = decodeEntities(mei.slice(labelStart, tag.start).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
      const owner = open.at(-1);
      if (owner && !owner.label) {
        owner.label = text;
      }
      labelStart = null;
      continue;
    }
    if (tag.name !== "staffGrp" && tag.name !== "staffDef") {
      continue;
    }
    if (tag.closing) {
      open.pop();
      continue;
    }

    const attributes = readAttributes(tag.attributeText);
    const entry = { kind: tag.name, n: Number(attributes.n), label: attributes.label ?? "" };
    if (tag.name === "staffDef") {
      entry.groups = open.filter((candidate) => candidate.kind === "staffGrp");
      staves.push(entry);
    }
    if (!tag.selfClosing) {
      open.push(entry);
    }
  }

  return staves.map((staff) => {
    const groupLabel = [...staff.groups].reverse().map((group) => group.label).find(Boolean) ?? "";
    const label = [groupLabel, staff.label].filter(Boolean).join(" ").trim();
    return { n: staff.n, label: label || `Staff ${staff.n}` };
  });
}

function readTitle(mei) {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/.exec(mei);
  return match ? decodeEntities(match[1].replace(/<[^>]*>/g, "")).trim() : "";
}
