#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createConfig, frameOptions } from "../src/config/schema.js";
import { engraveScore } from "../src/core/engrave.js";
import { createFrame } from "../src/core/frame.js";
import { audioToScore, scoreToAudio } from "../src/core/sync.js";
import { createFfmpegArgs, createFramePlan, frameFilename, normalizeExportFormat } from "../src/export/ffmpeg.js";
import { PixelRenderer } from "../src/export/pixel-renderer.js";
import { encodePng } from "../src/export/png.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.input || (!args.output && !args.framesDir)) {
    printUsage();
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  const config = await loadConfig(args.config);
  const fps = positiveInteger(args.fps, config.canvas.fps);
  const inputPath = path.resolve(args.input);
  const source = /\.mxl$/i.test(inputPath)
    ? { mxlBuffer: toArrayBuffer(await fs.readFile(inputPath)) }
    : { musicXml: await fs.readFile(inputPath, "utf8") };

  console.log(`Engraving ${path.basename(inputPath)}...`);
  const { pages, model } = await engraveScore({ ...source, config });
  // Video time is audio time. With sync pins the score is stretched to the
  // recording; without them it plays at its notated tempo.
  const { pins } = config.sync;
  if (pins.length > 0 && args.audioOffset) {
    console.warn("Ignoring --audio-offset: the config's sync pins already place the score in the audio.");
    args.audioOffset = 0;
  }
  const videoDuration = scoreToAudio(pins, model.durationSeconds);
  const startSeconds = Math.max(0, Number(args.start) || 0);
  const endSeconds = Math.min(videoDuration, Number(args.end) || videoDuration);
  const frames = createFramePlan({ fps, startSeconds, endSeconds });
  const renderer = new PixelRenderer({ pages, config });
  const options = frameOptions(config);
  console.log(`${pages.length} pages, ${model.durationSeconds.toFixed(1)}s of music, rendering ${frames.length} frames at ${fps} fps.`);

  const sink = args.framesDir
    ? await pngSink(path.resolve(args.framesDir), config)
    : await ffmpegSink({ args, config, fps, startSeconds, durationSeconds: endSeconds - startSeconds });

  const startedAt = Date.now();
  for (const frame of frames) {
    await sink.write(renderer.render(createFrame(model, audioToScore(pins, frame.timeSeconds), options)), frame.index);
    if ((frame.index + 1) % (fps * 5) === 0 || frame.index === frames.length - 1) {
      const elapsed = (Date.now() - startedAt) / 1000;
      console.log(`  ${frame.index + 1} / ${frames.length} frames (${((frame.index + 1) / elapsed).toFixed(0)} fps)`);
    }
  }
  await sink.close();
  console.log(`Done: ${sink.description}`);
}

async function pngSink(directory, config) {
  await fs.mkdir(directory, { recursive: true });
  return {
    description: directory,
    write: (rgb, index) => fs.writeFile(
      path.join(directory, frameFilename(index)),
      encodePng(rgb, config.canvas.width, config.canvas.height),
    ),
    close: async () => {},
  };
}

async function ffmpegSink({ args, config, fps, startSeconds, durationSeconds }) {
  const outputPath = path.resolve(args.output);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const audioOffset = Number(args.audioOffset) || 0;
  const command = createFfmpegArgs({
    ffmpegPath: args.ffmpeg || await defaultFfmpegPath(),
    width: config.canvas.width,
    height: config.canvas.height,
    fps,
    outputPath,
    format: normalizeExportFormat(outputPath, args.format),
    audioPath: args.audio ? path.resolve(args.audio) : null,
    audioOffsetSeconds: audioOffset + startSeconds,
    durationSeconds,
  });

  const [exe, ...ffmpegArgs] = command;
  const child = spawn(exe, ffmpegArgs, { stdio: ["pipe", "ignore", "inherit"] });
  const exited = new Promise((resolve, reject) => {
    child.on("error", (error) => reject(error.code === "ENOENT"
      ? new Error("ffmpeg was not found. Install it, pass --ffmpeg <path>, or use --frames-dir to write PNG frames.")
      : error));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}.`))));
  });
  // Surface a failed launch before rendering anything.
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 200))]);

  return {
    description: outputPath,
    write: (rgb) => new Promise((resolve, reject) => {
      if (child.stdin.write(rgb)) {
        resolve();
      } else {
        child.stdin.once("drain", resolve);
        exited.catch(reject);
      }
    }),
    close: async () => {
      child.stdin.end();
      await exited;
    },
  };
}

async function loadConfig(configPath) {
  if (!configPath) {
    return createConfig();
  }
  return createConfig(JSON.parse(await fs.readFile(path.resolve(configPath), "utf8")));
}

async function defaultFfmpegPath() {
  const localPath = path.join(rootDir, "tools", "ffmpeg", "bin", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
  try {
    await fs.access(localPath);
    return localPath;
  } catch {
    return "ffmpeg";
  }
}

function toArrayBuffer(buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg.startsWith("--")) {
      const key = arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      args[key] = argv[index + 1];
      index += 1;
    }
  }
  return args;
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function printUsage() {
  console.log(`Usage:
  npm run export -- --input score.musicxml --output export/video.mp4 [options]

Options:
  --audio <file>          Audio track to mux into the video
  --audio-offset <secs>   Where score time 0 falls in the audio (default 0);
                          ignored when the config has sync pins
  --config <file>         JSON config overrides (same shape as the app's Advanced JSON)
  --fps <number>          Frames per second (default: config canvas.fps)
  --start <secs>          Render from this video time
  --end <secs>            Render up to this video time
  --format <mp4|webm>     Inferred from the output extension by default
  --ffmpeg <path>         ffmpeg executable (default: tools/ffmpeg/bin, then PATH)
  --frames-dir <dir>      Write PNG frames instead of running ffmpeg
`);
}
