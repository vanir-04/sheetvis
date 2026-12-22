// Turns page geometry plus Verovio's timemap into a reveal model: for every
// system, one horizontal band per staff with a list of (time, x) steps. At time
// t a band shows its content from the left edge up to the x of its latest step.

export function buildRevealModel({ pages, timemap }) {
  const onsetById = new Map();
  let lastTimeSeconds = 0;
  for (const entry of timemap) {
    const seconds = entry.tstamp / 1000;
    lastTimeSeconds = Math.max(lastTimeSeconds, seconds);
    for (const id of [...(entry.on ?? []), ...(entry.restsOn ?? [])]) {
      if (!onsetById.has(id)) {
        onsetById.set(id, seconds);
      }
    }
  }

  const systems = pages.flatMap((page, pageIndex) => (
    page.systems.map((system, systemIndex) => createSystem({ page, pageIndex, system, systemIndex, onsetById }))
  ));

  // Systems are shown in document order; each one ends where the next begins.
  const durationSeconds = Math.max(lastTimeSeconds, ...systems.map((system) => system.start).filter(Number.isFinite), 0);
  let nextStart = durationSeconds;
  for (let index = systems.length - 1; index >= 0; index -= 1) {
    const system = systems[index];
    if (!Number.isFinite(system.start)) {
      system.start = nextStart;
    }
    system.end = Math.max(system.start, nextStart);
    nextStart = system.start;
  }

  for (const system of systems) {
    finishSystem(system, pages[system.pageIndex]);
  }

  return {
    durationSeconds,
    pages: pages.map((page, index) => ({
      index,
      width: page.width,
      height: page.height,
      systemIndexes: systems.flatMap((system, systemIndex) => (system.pageIndex === index ? [systemIndex] : [])),
    })),
    systems,
  };
}

function createSystem({ page, pageIndex, system, systemIndex, onsetById }) {
  const events = page.events.filter((event) => event.systemId === system.id);
  for (const event of events) {
    const onsets = event.memberIds.map((id) => onsetById.get(id)).filter((value) => value !== undefined);
    event.onset = onsets.length > 0 ? Math.min(...onsets) : null;
  }
  fillMissingOnsets(events);

  const onsets = events.map((event) => event.onset).filter(Number.isFinite);
  return {
    id: system.id,
    pageIndex,
    systemIndex,
    geometry: system,
    events,
    items: page.items.filter((item) => item.systemId === system.id),
    start: onsets.length > 0 ? Math.min(...onsets) : NaN,
    end: NaN,
  };
}

// Tied continuations and some grace notes have no timemap entry. Verovio lines
// up simultaneous events vertically, so their time is read off the system's
// own x-to-time axis built from the events that do have times.
export function fillMissingOnsets(events) {
  const anchors = events
    .filter((event) => Number.isFinite(event.onset))
    .map((event) => ({ x: event.anchorX, t: event.onset }))
    .sort((a, b) => a.x - b.x || a.t - b.t);
  if (anchors.length === 0) {
    return;
  }

  for (const event of events) {
    if (Number.isFinite(event.onset)) {
      continue;
    }
    const x = event.anchorX;
    const before = anchors.filter((anchor) => anchor.x <= x).at(-1);
    const after = anchors.find((anchor) => anchor.x >= x);
    if (!before || !after) {
      event.onset = (before ?? after).t;
    } else if (after.x === before.x) {
      event.onset = Math.min(before.t, after.t);
    } else {
      event.onset = before.t + ((x - before.x) / (after.x - before.x)) * (after.t - before.t);
    }
  }
}

function finishSystem(system, page) {
  const staves = system.geometry.staves;
  const eventsByStaff = new Map(staves.map((staff) => [staff.n, []]));
  for (const event of system.events) {
    eventsByStaff.get(event.staffN)?.push(event);
  }

  const contentBox = (staff) => {
    const boxes = eventsByStaff.get(staff.n).map((event) => event.box);
    return {
      top: Math.min(staff.top, ...boxes.map((box) => box.top)),
      bottom: Math.max(staff.bottom, ...boxes.map((box) => box.bottom)),
    };
  };

  const { top: regionTop, bottom: regionBottom } = systemRegion(system, page);
  const boundaries = [regionTop];
  for (let index = 0; index < staves.length - 1; index += 1) {
    const upper = staves[index];
    const lower = staves[index + 1];
    const upperBottom = contentBox(upper).bottom;
    const lowerTop = contentBox(lower).top;
    // Split in the empty gap between the two staves' own notes when there is
    // one, otherwise halfway between their staff lines.
    boundaries.push(upperBottom < lowerTop
      ? (upperBottom + lowerTop) / 2
      : (upper.bottom + lower.top) / 2);
  }
  boundaries.push(regionBottom);

  system.top = regionTop;
  system.bottom = regionBottom;
  system.bands = staves.map((staff, index) => ({
    n: staff.n,
    top: boundaries[index],
    bottom: boundaries[index + 1],
    steps: createSteps(eventsByStaff.get(staff.n), staff, system, page.width),
  }));
  system.items = system.items.map((item) => placeItem(item, system));
  delete system.events;
}

function createSteps(events, staff, system, pageWidth) {
  const staffSpace = Math.max(1, (staff.bottom - staff.top) / 4);
  const padding = staffSpace * 0.15;
  const sorted = [...events].sort((a, b) => a.onset - b.onset || a.box.right - b.box.right);
  const steps = [];
  let x = 0;
  for (const event of sorted) {
    x = Math.max(x, event.box.right + padding);
    const last = steps.at(-1);
    if (last && last.t === event.onset) {
      last.x = x;
    } else {
      steps.push({ t: event.onset, x });
    }
  }
  // Whatever is still hidden (hairpins running to the barline, cautionary
  // marks) appears once the system is finished.
  steps.push({ t: system.end, x: pageWidth });
  return steps;
}

function placeItem(item, system) {
  const centerY = (item.top + item.bottom) / 2;
  const centerX = (item.left + item.right) / 2;
  const band = system.bands.find((candidate) => centerY >= candidate.top && centerY < candidate.bottom)
    ?? (centerY < system.top ? system.bands[0] : system.bands.at(-1));
  const step = band.steps.find((candidate) => candidate.x >= centerX) ?? band.steps.at(-1);
  return { n: band.n, t: step.t, left: item.left, right: item.right, top: item.top, bottom: item.bottom };
}

function systemRegion(system, page) {
  const extent = (target) => {
    const boxes = [
      target.geometry,
      ...page.events.filter((event) => event.systemId === target.id).map((event) => event.box),
      ...page.items.filter((item) => item.systemId === target.id),
    ];
    return {
      top: Math.min(...boxes.map((box) => box.top)),
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  };

  const pageSystems = page.systems;
  const index = pageSystems.findIndex((candidate) => candidate.id === system.id);
  const own = extent(system);
  const neighbour = (offset) => {
    const other = pageSystems[index + offset];
    return other ? extent({ id: other.id, geometry: other }) : null;
  };
  const previous = neighbour(-1);
  const next = neighbour(1);
  return {
    top: previous ? (previous.bottom + own.top) / 2 : 0,
    bottom: next ? (own.bottom + next.top) / 2 : page.height,
  };
}
