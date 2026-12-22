import { createZip, readZip } from "./zip.js";

// A .sheetvis project: a zip holding project.json, the score file as it was
// opened, and (optionally) the audio.

const format = "sheetvis-project";
const version = 1;
const manifestName = "project.json";

export const projectExtension = ".sheetvis";

// score: { name, data } with data as MusicXML text or .mxl bytes.
// audio: null, or { name, type, hash, data }; leave data out to save only a
// reference to the song. Returns the file as a list of byte chunks.
export function createProjectFile({ title, score, audio, config, time = 0 }) {
  const compressed = typeof score.data !== "string";
  const scorePath = compressed ? "score.mxl" : "score.musicxml";
  const audioPath = audio?.data ? `audio${extensionOf(audio.name)}` : null;
  const manifest = {
    format,
    version,
    title,
    score: { path: scorePath, name: score.name },
    audio: audio ? { path: audioPath, name: audio.name, type: audio.type ?? "", hash: audio.hash ?? null } : null,
    config,
    time,
  };
  const encoder = new TextEncoder();
  const entries = [
    { name: manifestName, data: encoder.encode(JSON.stringify(manifest, null, 2)) },
    { name: scorePath, data: compressed ? new Uint8Array(score.data) : encoder.encode(score.data) },
  ];
  if (audioPath) {
    entries.push({ name: audioPath, data: new Uint8Array(audio.data) });
  }
  return createZip(entries);
}

// Reads a project back into the shape createProjectFile takes. audio.data is
// null when the song wasn't included.
export async function readProjectFile(bytes) {
  const entries = await readZip(bytes);
  const manifestBytes = entries.get(manifestName);
  if (!manifestBytes) {
    throw new Error("it isn't a SheetVis project");
  }
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  if (manifest.format !== format) {
    throw new Error("it isn't a SheetVis project");
  }
  if (manifest.version > version) {
    throw new Error("it was saved by a newer version of SheetVis");
  }
  const scoreBytes = entries.get(manifest.score?.path);
  if (!scoreBytes) {
    throw new Error("its score is missing");
  }

  const compressed = /\.mxl$/i.test(manifest.score.path);
  const audio = manifest.audio;
  return {
    title: manifest.title ?? "",
    score: {
      name: manifest.score.name ?? manifest.score.path,
      // ignoreBOM keeps the text byte-identical, so its fingerprint matches.
      data: compressed ? toArrayBuffer(scoreBytes) : new TextDecoder("utf-8", { ignoreBOM: true }).decode(scoreBytes),
    },
    audio: audio ? {
      name: audio.name ?? "audio",
      type: audio.type ?? "",
      hash: audio.hash ?? null,
      data: audio.path && entries.has(audio.path) ? toArrayBuffer(entries.get(audio.path)) : null,
    } : null,
    config: manifest.config ?? {},
    time: Number(manifest.time) || 0,
  };
}

export function projectFilename(title) {
  return safeFilename(title, projectExtension);
}

// A file name that is safe on every system.
export function safeFilename(title, extension) {
  const base = String(title ?? "")
    .replace(/\.(xml|musicxml|mxl)$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 100);
  return `${base || "Untitled"}${extension}`;
}

function extensionOf(name) {
  return /\.[a-z0-9]{1,5}$/i.exec(name)?.[0].toLowerCase() ?? "";
}

function toArrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
