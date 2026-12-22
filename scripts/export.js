#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createConfig, frameOptions } from "../src/config/schema.js";
import { engraveScore } from "../src/core/engrave.js";
import { createFrame } from "../src/core/frame.js";
import { readProjectFile } from "../src/core/project-file.js";
import { resolveRange } from "../src/core/range.js";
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
  if (args.help || (!args.input && !args.project) || (!args.output && !args.framesDir)) {
    printUsage();
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  const project = args.project ? await loadProject(args.project) : null;
  const config = args.config || !project ? await loadConfig(args.config) : createConfig(project.config);
  const fps = positiveInteger(args.fps, config.canvas.fps);
  const score = args.input ? await readScore(path.resolve(args.input)) : project.score;
  const source = typeof score.data === "string" ? { musicXml: score.data } : { mxlBuffer: score.data };

  console.log(`Engraving ${score.name}...`);
  const { pages, model } = await engraveScore({ ...source, config });
  // Video time is audio time. With sync pins the score is stretched to the
  // recording; without them it plays at its notated tempo.
  const { pins } = config.sync;
  if (pins.length > 0 && args.audioOffset) {
    console.warn("Ignoring --audio-offset: the config's sync pins already place the score in the audio.");
    args.audioOffset = 0;
  }
  // The config's range may run past the score, into the rest of the song.
  const scoreEnd = scoreToAudio(pins, model.durationSeconds);
  const range = resolveRange(config.video, Math.max(scoreEnd, config.video.end ?? 0));
  const startSeconds = args.start === undefined ? range.start : Math.max(0, Number(args.start) || 0);
  const endSeconds = Math.min(Math.max(scoreEnd, range.end), Number(args.end) || range.end);
  if (endSeconds <= startSeconds) {
    throw new Error(`Nothing to render: the video would start at ${startSeconds}s and end at ${endSeconds}s.`);
  }
  const frames = createFramePlan({ fps, startSeconds, endSeconds });
  const renderer = new PixelRenderer({ pages, config });
  const options = frameOptions(config);
  console.log(`${pages.length} pages, ${model.durationSeconds.toFixed(1)}s of music, rendering ${frames.length} frames at ${fps} fps.`);

  // ffmpeg reads the song from disk, so a project's audio is unpacked first.
  let unpacked = null;
  try {
    if (!args.framesDir && !args.audio && project?.audio) {
      if (project.audio.data) {
        unpacked = await unpackAudio(project.audio);
        args.audio = unpacked.file;
      } else {
        console.warn(`The project was saved without its song (${project.audio.name}). Pass it with --audio, or the video will be silent.`);
      }
    }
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
  } finally {
    if (unpacked) {
      await fs.rm(unpacked.directory, { recursive: true, force: true });
    }
  }
}

async function readScore(inputPath) {
  const name = path.basename(inputPath);
  return /\.mxl$/i.test(inputPath)
    ? { name, data: toArrayBuffer(await fs.readFile(inputPath)) }
    : { name, data: await fs.readFile(inputPath, "utf8") };
}

async function loadProject(projectPath) {
  try {
    return await readProjectFile(await fs.readFile(path.resolve(projectPath)));
  } catch (error) {
    throw new Error(`Could not open ${projectPath}: ${error.message}`);
  }
}

async function unpackAudio(audio) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sheetvis-"));
  // The original name isn't used as a path: it comes from the file.
  const file = path.join(directory, "audio");
  await fs.writeFile(file, new Uint8Array(audio.data));
  return { directory, file };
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
  npm run export -- --project song.svis --output export/video.mp4 [options]
  npm run export -- --input score.musicxml --output export/video.mp4 [options]

Options:
  --project <file>        SheetVis project: score, settings and song in one file.
                          --input, --config and --audio replace its parts
  --audio <file>          Audio track to mux into the video
  --audio-offset <secs>   Where score time 0 falls in the audio (default 0);
                          ignored when the config has sync pins
  --config <file>         JSON config overrides (same shape as the app's Advanced JSON)
  --fps <number>          Frames per second (default: config canvas.fps)
  --start <secs>          Start the video at this time in the song (default: the
                          video range in the config, else the beginning)
  --end <secs>            End the video at this time in the song
  --format <mp4|webm>     Inferred from the output extension by default
  --ffmpeg <path>         ffmpeg executable (default: tools/ffmpeg/bin, then PATH)
  --frames-dir <dir>      Write PNG frames instead of running ffmpeg
`);
}
