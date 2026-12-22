import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { staffColor } from "../config/schema.js";

const maxCachedLayers = 8;
// Verovio draws text-embedded music symbols (metronome marks) with the music
// font; resvg ignores the SVG's embedded @font-face, so load it from disk.
const fontFiles = ["Leland.otf", "LelandText.otf"].map((name) => (
  fileURLToPath(new URL(`../../assets/fonts/leland/${name}`, import.meta.url))
));

// Draws frames (from core/frame.js) into raw RGB buffers for FFmpeg. Each page
// layer is rasterised once per scale and kept as an alpha mask; a frame is
// just the scaffold mask plus revealed rectangles of the content mask.
export class PixelRenderer {
  constructor({ pages, config }) {
    this.pages = pages;
    this.config = config;
    this.layers = new Map();
  }

  render(frame) {
    const { width, height } = frame;
    const output = Buffer.alloc(width * height * 3);
    const background = parseColor(this.config.canvas.background);
    for (let index = 0; index < output.length; index += 3) {
      output[index] = background[0];
      output[index + 1] = background[1];
      output[index + 2] = background[2];
    }

    for (const placement of frame.pages) {
      const scaffold = this.layer(placement.pageIndex, placement.scale, "scaffold");
      blendMask(output, width, height, scaffold, placement.x, placement.y, fullRect(scaffold), parseColor(this.config.score.staffColor), 1);

      const content = this.layer(placement.pageIndex, placement.scale, "content");
      for (const region of placement.regions) {
        const rect = {
          left: Math.floor(region.left * placement.scale),
          right: Math.ceil(region.right * placement.scale),
          top: Math.floor(region.top * placement.scale),
          bottom: Math.ceil(region.bottom * placement.scale),
        };
        blendMask(output, width, height, content, placement.x, placement.y, rect, parseColor(staffColor(this.config, region.n)), region.alpha);
      }
    }
    return output;
  }

  layer(pageIndex, scale, kind) {
    const pixelWidth = Math.round(this.pages[pageIndex].width * scale);
    const key = `${pageIndex}:${kind}:${pixelWidth}`;
    const cached = this.layers.get(key);
    if (cached) {
      this.layers.delete(key);
      this.layers.set(key, cached);
      return cached;
    }

    const page = this.pages[pageIndex];
    const rendered = new Resvg(kind === "scaffold" ? page.scaffoldSvg : page.contentSvg, {
      fitTo: { mode: "width", value: pixelWidth },
      font: { loadSystemFonts: true, fontFiles },
    }).render();
    const pixels = rendered.pixels;
    const alpha = new Uint8Array(rendered.width * rendered.height);
    for (let index = 0; index < alpha.length; index += 1) {
      alpha[index] = pixels[index * 4 + 3];
    }
    const layer = { width: rendered.width, height: rendered.height, alpha };

    this.layers.set(key, layer);
    if (this.layers.size > maxCachedLayers) {
      this.layers.delete(this.layers.keys().next().value);
    }
    return layer;
  }
}

function fullRect(layer) {
  return { left: 0, top: 0, right: layer.width, bottom: layer.height };
}

function blendMask(output, width, height, layer, offsetX, offsetY, rect, color, opacity) {
  const left = Math.max(0, rect.left, -offsetX);
  const right = Math.min(layer.width, rect.right, width - offsetX);
  const top = Math.max(0, rect.top, -offsetY);
  const bottom = Math.min(layer.height, rect.bottom, height - offsetY);
  const strength = Math.round(Math.max(0, Math.min(1, opacity)) * 256);
  if (strength === 0) {
    return;
  }

  for (let y = top; y < bottom; y += 1) {
    let source = y * layer.width + left;
    let target = ((y + offsetY) * width + left + offsetX) * 3;
    for (let x = left; x < right; x += 1, source += 1, target += 3) {
      const coverage = layer.alpha[source];
      if (coverage === 0) {
        continue;
      }
      const a = (coverage * strength) >> 8;
      output[target] += ((color[0] - output[target]) * a) / 255;
      output[target + 1] += ((color[1] - output[target + 1]) * a) / 255;
      output[target + 2] += ((color[2] - output[target + 2]) * a) / 255;
    }
  }
}

export function parseColor(value) {
  const hex = String(value).trim().replace(/^#/, "");
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex.padEnd(6, "0");
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) || 0);
}
