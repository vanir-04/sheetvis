import { readAttributes, scanTags } from "./svg-tags.js";

// Removes staves from an MEI document so Verovio lays out the rest as if they
// never existed. Verovio ignores staffDef@visible, so hiding means deleting:
// the staff's definition, its <staff> in every measure, and markings attached
// only to it (dynamics, hairpins, slurs, text...). Remaining staves keep their
// numbers, so per-staff settings still line up.
export function removeStaves(mei, staffNumbers) {
  const hidden = new Set([...staffNumbers].map(String));
  if (hidden.size === 0) {
    return mei;
  }

  const removedIds = collectRemovedIds(mei, hidden);
  const topVisible = firstVisibleStaff(mei, hidden);
  const ranges = [];
  const stack = [];
  for (const tag of scanTags(mei)) {
    if (tag.closing) {
      const open = popMatching(stack, tag.name);
      if (open?.remove) {
        ranges.push([open.start, tag.end]);
      }
      continue;
    }

    const attributes = readAttributes(tag.attributeText);
    const insideRemoved = stack.some((entry) => entry.remove);
    let remove = !insideRemoved && shouldRemove(tag.name, attributes, hidden, removedIds);
    // Tempo marks drive playback speed, so move them instead of deleting them.
    if (remove && tag.name === "tempo" && topVisible) {
      remove = false;
      const text = mei.slice(tag.start, tag.end)
        .replace(/\sstaff="[^"]*"/, ` staff="${topVisible}"`)
        .replace(/\s(startid|endid)="[^"]*"/g, "");
      ranges.push([tag.start, tag.end, text]);
    }
    if (tag.selfClosing) {
      if (remove) {
        ranges.push([tag.start, tag.end]);
      }
    } else {
      stack.push({ name: tag.name, start: tag.start, remove });
    }
  }

  return removeEmptyStaffGroups(cut(mei, ranges));
}

// Ids of everything inside the removed staves, so ties and slurs that only
// point at those notes (by @startid/@endid) can go too.
function collectRemovedIds(mei, hidden) {
  const ids = new Set();
  let depth = 0;
  for (const tag of scanTags(mei)) {
    if (tag.name === "staff" && !tag.selfClosing) {
      if (tag.closing) {
        depth = Math.max(0, depth - 1);
      } else if (depth > 0 || hidden.has(readAttributes(tag.attributeText).n)) {
        depth += 1;
      }
      continue;
    }
    if (depth > 0 && !tag.closing) {
      const id = readAttributes(tag.attributeText)["xml:id"];
      if (id) {
        ids.add(id);
      }
    }
  }
  return ids;
}

function pointsAtRemoved(attributes, removedIds) {
  return ["startid", "endid"].some((key) => {
    const ref = attributes[key]?.trim();
    return ref ? ref.split(/\s+/).every((id) => removedIds.has(id.replace(/^#/, ""))) : false;
  });
}

function firstVisibleStaff(mei, hidden) {
  for (const tag of scanTags(mei)) {
    if (tag.name === "staffDef" && !tag.closing) {
      const n = readAttributes(tag.attributeText).n;
      if (n && !hidden.has(n)) {
        return n;
      }
    }
  }
  return null;
}

function shouldRemove(name, attributes, hidden, removedIds) {
  if (name === "staff" || name === "staffDef") {
    return hidden.has(attributes.n);
  }
  if (pointsAtRemoved(attributes, removedIds)) {
    return true;
  }
  // Control events name their staff (or staves) in @staff.
  if (attributes.staff !== undefined) {
    const staves = attributes.staff.trim().split(/\s+/);
    return staves.every((n) => hidden.has(n));
  }
  return false;
}

function removeEmptyStaffGroups(mei) {
  let previous;
  let current = mei;
  // Inner groups can empty outer ones, so repeat until nothing changes.
  while (previous !== current) {
    previous = current;
    current = current.replace(/<staffGrp\b[^>]*>(?:\s|<label\b[^>]*>[\s\S]*?<\/label>|<grpSym\b[^>]*\/>)*<\/staffGrp>/g, "");
  }
  return current;
}

function popMatching(stack, name) {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].name === name) {
      return stack.splice(index)[0];
    }
  }
  return null;
}

function cut(text, ranges) {
  let output = "";
  let cursor = 0;
  for (const [start, end, replacement = ""] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start < cursor) {
      continue;
    }
    output += text.slice(cursor, start) + replacement;
    cursor = end;
  }
  return output + text.slice(cursor);
}
