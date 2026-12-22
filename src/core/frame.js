// Describes a single video frame as plain data: which pages are on screen,
// where, and which rectangles of each page's content layer are revealed. The
// browser and the Node exporter both draw from this, so preview and export match.

export const viewModes = {
  page: "page",
  scroll: "scroll",
};

const scrollGapRatio = 0.02;
const scrollEaseSeconds = 0.6;

export function createFrame(model, timeSeconds, { width, height, mode = viewModes.page, fadeSeconds = 0.12 }) {
  const activeIndex = activeSystemIndex(model, timeSeconds);
  const placements = mode === viewModes.scroll
    ? scrollPlacements(model, timeSeconds, activeIndex, width, height)
    : pagePlacements(model, activeIndex, width, height);

  return {
    width,
    height,
    timeSeconds,
    pageIndex: model.systems[activeIndex]?.pageIndex ?? 0,
    pages: placements.map((placement) => ({
      ...placement,
      regions: model.pages[placement.pageIndex].systemIndexes.flatMap((systemIndex) => (
        revealRegions(model.systems[systemIndex], timeSeconds, fadeSeconds)
      )),
    })),
  };
}

export function activeSystemIndex(model, timeSeconds) {
  let active = 0;
  for (const [index, system] of model.systems.entries()) {
    if (system.start <= timeSeconds) {
      active = index;
    }
  }
  return active;
}

export function revealRegions(system, timeSeconds, fadeSeconds) {
  const regions = [];
  const alphaFor = (startSeconds) => (fadeSeconds > 0 ? Math.min(1, (timeSeconds - startSeconds) / fadeSeconds) : 1);

  for (const band of system.bands) {
    const steps = band.steps;
    let last = -1;
    while (last + 1 < steps.length && steps[last + 1].t <= timeSeconds) {
      last += 1;
    }
    if (last < 0) {
      continue;
    }

    // Steps still fading in each get their own strip; everything to their left
    // is drawn at full strength.
    let solid = last;
    while (solid >= 0 && alphaFor(steps[solid].t) < 1) {
      solid -= 1;
    }
    if (solid >= 0) {
      regions.push({ n: band.n, left: 0, right: steps[solid].x, top: band.top, bottom: band.bottom, alpha: 1 });
    }
    for (let index = solid + 1; index <= last; index += 1) {
      const left = index > 0 ? steps[index - 1].x : 0;
      if (steps[index].x > left) {
        regions.push({
          n: band.n,
          left,
          right: steps[index].x,
          top: band.top,
          bottom: band.bottom,
          alpha: alphaFor(steps[index].t),
        });
      }
    }
  }

  for (const item of system.items) {
    if (item.t <= timeSeconds) {
      regions.push({ n: item.n, left: item.left, right: item.right, top: item.top, bottom: item.bottom, alpha: alphaFor(item.t) });
    }
  }
  return regions;
}

function pagePlacements(model, activeIndex, width, height) {
  const pageIndex = model.systems[activeIndex]?.pageIndex ?? 0;
  const page = model.pages[pageIndex];
  if (!page) {
    return [];
  }
  const scale = Math.min(width / page.width, height / page.height);
  return [{
    pageIndex,
    scale,
    x: Math.round((width - page.width * scale) / 2),
    y: Math.round((height - page.height * scale) / 2),
  }];
}

function scrollPlacements(model, timeSeconds, activeIndex, width, height) {
  const layout = scrollLayout(model, width);
  const target = (systemIndex) => {
    const system = model.systems[systemIndex];
    if (!system) {
      return 0;
    }
    const scale = layout.scales[system.pageIndex];
    const top = layout.pageTops[system.pageIndex] + system.top * scale;
    const systemHeight = (system.bottom - system.top) * scale;
    // Centre systems that fit; pin taller ones to their top staff.
    const cameraY = systemHeight <= height ? top + systemHeight / 2 - height / 2 : top;
    return clamp(cameraY, 0, Math.max(0, layout.totalHeight - height));
  };

  const active = model.systems[activeIndex];
  let cameraY = target(activeIndex);
  if (active && activeIndex > 0 && timeSeconds >= active.start) {
    const progress = smoothstep((timeSeconds - active.start) / scrollEaseSeconds);
    cameraY = target(activeIndex - 1) + (cameraY - target(activeIndex - 1)) * progress;
  }
  cameraY = Math.round(cameraY);

  return model.pages.flatMap((page, pageIndex) => {
    const y = layout.pageTops[pageIndex] - cameraY;
    const pageHeight = page.height * layout.scales[pageIndex];
    if (y + pageHeight < 0 || y > height) {
      return [];
    }
    return [{ pageIndex, scale: layout.scales[pageIndex], x: 0, y: Math.round(y) }];
  });
}

export function scrollLayout(model, width) {
  const scales = model.pages.map((page) => width / page.width);
  const gap = Math.round(width * scrollGapRatio);
  const pageTops = [];
  let cursor = 0;
  for (const [index, page] of model.pages.entries()) {
    pageTops.push(Math.round(cursor));
    cursor += page.height * scales[index] + gap;
  }
  return { scales, pageTops, totalHeight: Math.max(0, cursor - gap) };
}

function smoothstep(value) {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
