import { staffColor } from "../config/schema.js";

const maxCachedPages = 6;

// Draws frames (from core/frame.js) onto a 2D canvas. Mirrors the Node
// PixelRenderer: each page layer is rasterised once per scale, then every
// frame copies the scaffold and the revealed rectangles of the content layer.
export class CanvasRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.pages = [];
    this.config = null;
    this.rasters = new Map();
  }

  setScore(pages, config) {
    this.pages = pages;
    this.config = config;
    this.rasters.clear();
  }

  setStyle(config) {
    this.config = config;
    for (const raster of this.rasters.values()) {
      raster.scaffold = null;
      raster.tints.clear();
    }
  }

  isReady(frame) {
    return frame.pages.every((placement) => this.rasters.get(rasterKey(this.pages, placement))?.content);
  }

  async prepare(frame) {
    await Promise.all(frame.pages.map((placement) => this.raster(placement)));
  }

  draw(frame) {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.config.canvas.background;
    ctx.fillRect(0, 0, frame.width, frame.height);

    for (const placement of frame.pages) {
      const raster = this.rasters.get(rasterKey(this.pages, placement));
      if (!raster?.content) {
        continue;
      }
      raster.scaffold = raster.scaffold ?? tint(raster.scaffoldMask, this.config.score.staffColor);
      ctx.drawImage(raster.scaffold, placement.x, placement.y);

      for (const region of placement.regions) {
        const color = staffColor(this.config, region.n);
        if (!raster.tints.has(color)) {
          raster.tints.set(color, tint(raster.content, color));
        }
        const left = Math.max(0, Math.floor(region.left * placement.scale));
        const top = Math.max(0, Math.floor(region.top * placement.scale));
        const right = Math.min(raster.content.width, Math.ceil(region.right * placement.scale));
        const bottom = Math.min(raster.content.height, Math.ceil(region.bottom * placement.scale));
        if (right <= left || bottom <= top) {
          continue;
        }
        ctx.globalAlpha = region.alpha;
        ctx.drawImage(raster.tints.get(color), left, top, right - left, bottom - top, placement.x + left, placement.y + top, right - left, bottom - top);
      }
      ctx.globalAlpha = 1;
    }
  }

  async raster(placement) {
    const key = rasterKey(this.pages, placement);
    const cached = this.rasters.get(key);
    if (cached) {
      this.rasters.delete(key);
      this.rasters.set(key, cached);
      return cached.ready;
    }

    const page = this.pages[placement.pageIndex];
    const width = Math.round(page.width * placement.scale);
    const height = Math.round(page.height * placement.scale);
    const raster = { scaffoldMask: null, scaffold: null, content: null, tints: new Map() };
    raster.ready = Promise.all([
      rasterizeSvg(page.scaffoldSvg, width, height),
      rasterizeSvg(page.contentSvg, width, height),
    ]).then(([scaffoldMask, content]) => {
      raster.scaffoldMask = scaffoldMask;
      raster.content = content;
    });
    this.rasters.set(key, raster);
    if (this.rasters.size > maxCachedPages) {
      this.rasters.delete(this.rasters.keys().next().value);
    }
    return raster.ready;
  }
}

function rasterKey(pages, placement) {
  return `${placement.pageIndex}:${Math.round(pages[placement.pageIndex].width * placement.scale)}`;
}

async function rasterizeSvg(svg, width, height) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function tint(mask, color) {
  const canvas = document.createElement("canvas");
  canvas.width = mask.width;
  canvas.height = mask.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}
