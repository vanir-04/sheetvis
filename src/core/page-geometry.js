import { readAttributes, scanTags } from "./svg-tags.js";

// Reads one Verovio page (rendered with svgBoundingBoxes and staff@n) into the
// geometry the reveal needs, and splits it into two drawable layers:
//   scaffold: staff lines, clefs, key/time signatures, barlines, brackets, labels.
//             Always visible.
//   content:  everything else. Revealed over time, staff by staff.
// Elements are classified by their Verovio class and nesting only, never by
// how close they are to a note.

// Rhythmic events that get a time from Verovio's timemap.
const eventClasses = new Set([
  "chord", "note", "rest", "mRest", "mRpt", "mRpt2", "beatRpt", "halfmRpt", "multiRest", "multiRpt",
]);

// Parts of an event that define where it ends on the x axis. A note's own box
// is just its notehead; lyrics and other attached text are left out so they
// cannot drag the reveal edge far right.
const eventCoreClasses = new Set([
  ...[...eventClasses].filter((cls) => cls !== "chord"),
  "accid", "dots", "stem", "flag", "artic",
]);

// Markings that read badly when cut in half, so they appear whole.
const compactItemClasses = new Set([
  "dynam", "dir", "tempo", "harm", "reh", "fermata", "fing", "ornam", "trill",
  "mordent", "turn", "breath", "caesura", "pedal", "arpeg",
]);

const staffScaffoldClasses = new Set(["clef", "keySig", "meterSig", "meterSigGrp"]);
const anywhereScaffoldClasses = new Set(["barLine", "grpSym", "label", "labelAbbr", "mNum"]);

export function parsePageSvg(svg) {
  const records = new Map();
  const stack = [];
  const removals = [];
  const scaffoldTagStarts = [];
  let pageMarginTag = null;
  let width = 0;
  let height = 0;
  let marginX = 0;
  let marginY = 0;

  for (const tag of scanTags(svg)) {
    if (tag.closing) {
      const entry = stack.pop();
      if (entry?.bboxStart !== undefined) {
        removals.push([entry.bboxStart, tag.end]);
      }
      continue;
    }

    const attributes = readAttributes(tag.attributeText);
    const classes = attributes.class ? attributes.class.split(/\s+/) : [];
    const parent = stack[stack.length - 1];
    const entry = { name: tag.name, classes, record: null };

    if (tag.name === "svg" && classes.includes("definition-scale")) {
      [, , width, height] = numbers(attributes.viewBox);
    } else if (tag.name === "g" && classes.includes("page-margin")) {
      [marginX = 0, marginY = 0] = numbers(/translate\(([^)]*)\)/.exec(attributes.transform ?? "")?.[1] ?? "");
      pageMarginTag = tag;
    } else if (tag.name === "g" && classes.includes("bounding-box")) {
      entry.bboxOwner = records.get(attributes.id?.replace(/^bbox-/, ""));
      entry.bboxStart = tag.start;
    } else if (tag.name === "rect" && parent?.bboxOwner) {
      const [x, y, w, h] = ["x", "y", "width", "height"].map((key) => Number(attributes[key]));
      if (w > 0 || h > 0) {
        parent.bboxOwner.bbox = { left: x, top: y, right: x + w, bottom: y + h };
      }
    } else if (tag.name === "path" && parent?.record?.cls === "staff") {
      addStaffLine(parent.record, attributes.d);
    }

    if (tag.name === "g" && attributes.id && classes.length > 0 && !classes.includes("bounding-box")) {
      const parentRecord = nearestRecord(stack);
      const record = {
        id: attributes.id,
        cls: classes[0],
        parent: parentRecord,
        bbox: null,
        staffN: classes[0] === "staff" ? Number(attributes["data-n"]) : parentRecord?.staffN ?? null,
        system: classes[0] === "system" ? null : parentRecord?.system ?? null,
      };
      if (record.cls === "system") {
        record.system = record;
      }
      records.set(record.id, record);
      entry.record = record;
    }

    if (isScaffold(tag, entry, parent, stack)) {
      scaffoldTagStarts.push(tag);
    }

    if (!tag.selfClosing) {
      stack.push(entry);
    } else if (entry.bboxStart !== undefined) {
      removals.push([entry.bboxStart, tag.end]);
    }
  }

  const offset = (box) => box && {
    left: box.left + marginX,
    right: box.right + marginX,
    top: box.top + marginY,
    bottom: box.bottom + marginY,
  };

  const systems = collectSystems(records, offset);
  const events = collectEvents(records, offset);
  const items = collectItems(records, offset);
  const cleanSvg = applyEdits(svg, removals, []);

  return {
    width,
    height,
    systems,
    events,
    items,
    contentSvg: applyEdits(svg, removals, scaffoldTagStarts.map((tag) => [tag, "hidden"])),
    scaffoldSvg: applyEdits(svg, removals, [
      ...(pageMarginTag ? [[pageMarginTag, "hidden"]] : []),
      ...scaffoldTagStarts.map((tag) => [tag, "visible"]),
    ]),
    svg: cleanSvg,
  };
}

function isScaffold(tag, entry, parent, stack) {
  const parentClass = parent?.record?.cls ?? parent?.classes?.[0];
  if (tag.name === "path") {
    return parentClass === "staff" || parentClass === "system";
  }
  if (tag.name !== "g" || !entry.record) {
    return false;
  }
  const cls = entry.record.cls;
  if (anywhereScaffoldClasses.has(cls)) {
    return true;
  }
  if (staffScaffoldClasses.has(cls)) {
    return parentClass === "staff";
  }
  // Page-level elements (titles, credits) sit outside any system.
  return parentClass === "page-margin" && cls !== "system" && !stack.some((open) => open.record?.cls === "system");
}

function addStaffLine(staff, d) {
  const values = numbers((d ?? "").replace(/[ML]/g, " "));
  if (values.length < 4) {
    return;
  }
  const [x1, y1, x2, y2] = values;
  staff.lines = staff.lines ?? { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  staff.lines.left = Math.min(staff.lines.left, x1, x2);
  staff.lines.right = Math.max(staff.lines.right, x1, x2);
  staff.lines.top = Math.min(staff.lines.top, y1, y2);
  staff.lines.bottom = Math.max(staff.lines.bottom, y1, y2);
}

function collectSystems(records, offset) {
  const systems = new Map();
  for (const record of records.values()) {
    if (record.cls === "system") {
      systems.set(record.id, { id: record.id, staves: new Map(), measureIds: [] });
    } else if (record.cls === "measure" && record.system) {
      systems.get(record.system.id)?.measureIds.push(record.id);
    }
  }

  for (const record of records.values()) {
    if (record.cls !== "staff" || !record.lines || !record.system) {
      continue;
    }
    const system = systems.get(record.system.id);
    const lines = offset(record.lines);
    const staff = system.staves.get(record.staffN);
    system.staves.set(record.staffN, staff ? union(staff, lines) : { n: record.staffN, ...lines });
  }

  return [...systems.values()]
    .filter((system) => system.staves.size > 0)
    .map((system) => {
      const staves = [...system.staves.values()].sort((a, b) => a.top - b.top);
      return { id: system.id, ...staves.reduce((box, staff) => union(box, staff)), staves, measureIds: system.measureIds };
    });
}

function collectEvents(records, offset) {
  const events = new Map();
  const ownerOf = new Map();

  for (const record of records.values()) {
    if (!eventClasses.has(record.cls)) {
      continue;
    }
    const owner = topEventAncestor(record);
    ownerOf.set(record.id, owner.id);
    if (owner === record && record.system && record.staffN !== null) {
      events.set(record.id, {
        id: record.id,
        kind: record.cls,
        systemId: record.system.id,
        staffN: record.staffN,
        box: null,
        anchorX: Infinity,
        memberIds: [],
      });
    }
  }

  for (const record of records.values()) {
    if (eventClasses.has(record.cls)) {
      events.get(ownerOf.get(record.id))?.memberIds.push(record.id);
    }
    if (!record.bbox || !eventCoreClasses.has(record.cls)) {
      continue;
    }
    const owner = eventAncestor(record);
    const event = owner && events.get(ownerOf.get(owner.id));
    if (!event) {
      continue;
    }
    const box = offset(record.bbox);
    event.box = event.box ? union(event.box, box) : box;
    if (eventClasses.has(record.cls)) {
      event.anchorX = Math.min(event.anchorX, box.left);
    }
  }

  return [...events.values()]
    .filter((event) => event.box)
    .map((event) => ({
      ...event,
      anchorX: Number.isFinite(event.anchorX) ? event.anchorX : event.box.left,
    }));
}

function collectItems(records, offset) {
  const extents = new Map();
  for (const record of records.values()) {
    if (!record.bbox) {
      continue;
    }
    for (let node = record; node; node = node.parent) {
      if (compactItemClasses.has(node.cls)) {
        const box = offset(record.bbox);
        const current = extents.get(node);
        extents.set(node, current ? union(current, box) : box);
      }
      if (node.cls === "measure" || node.cls === "system") {
        break;
      }
    }
  }

  return [...extents.entries()]
    .filter(([record]) => record.system && !hasCompactAncestor(record))
    .map(([record, box]) => ({ id: record.id, kind: record.cls, systemId: record.system.id, ...box }));
}

function hasCompactAncestor(record) {
  for (let node = record.parent; node; node = node.parent) {
    if (compactItemClasses.has(node.cls)) {
      return true;
    }
  }
  return false;
}

function topEventAncestor(record) {
  let top = record;
  for (let node = record.parent; node && node.cls !== "layer" && node.cls !== "staff"; node = node.parent) {
    if (eventClasses.has(node.cls)) {
      top = node;
    }
  }
  return top;
}

function eventAncestor(record) {
  for (let node = record; node && node.cls !== "layer" && node.cls !== "staff"; node = node.parent) {
    if (eventClasses.has(node.cls)) {
      return node;
    }
  }
  return null;
}

function nearestRecord(stack) {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].record) {
      return stack[index].record;
    }
  }
  return null;
}

function applyEdits(svg, removals, visibilityTags) {
  const edits = [
    ...removals.map(([start, end]) => ({ at: start, end, text: "" })),
    ...visibilityTags.map(([tag, value]) => {
      const at = tag.start + 1 + tag.name.length;
      return { at, end: at, text: ` visibility="${value}"` };
    }),
  ].sort((a, b) => a.at - b.at);

  let output = "";
  let cursor = 0;
  for (const edit of edits) {
    if (edit.at < cursor) {
      continue;
    }
    output += svg.slice(cursor, edit.at) + edit.text;
    cursor = edit.end;
  }
  return output + svg.slice(cursor);
}

export function union(a, b) {
  return {
    ...a,
    left: Math.min(a.left, b.left),
    right: Math.max(a.right, b.right),
    top: Math.min(a.top, b.top),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function numbers(text) {
  return (text ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
}
