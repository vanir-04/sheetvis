import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from "mediabunny";
import { frameOptions } from "../config/schema.js";
import { createFrame } from "../core/frame.js";
import { audioToScore } from "../core/sync.js";
import { CanvasRenderer } from "../ui/canvas-renderer.js";
import { createFramePlan } from "./ffmpeg.js";

const sampleRate = 48000;

export class ExportCanceled extends Error {}

// Renders the video in the browser, frame by frame rather than in real time,
// so no frame is ever dropped. Returns { blob, silent }: silent when the
// browser had no way to encode the audio. startSeconds and endSeconds are the
// part of the song to export, in audio time.
export async function exportMp4({ pages, model, config, audioFile, startSeconds = 0, endSeconds, signal, onProgress }) {
  const { fps } = config.canvas;
  // H.264 needs even dimensions.
  const width = Math.max(2, Math.floor(config.canvas.width / 2) * 2);
  const height = Math.max(2, Math.floor(config.canvas.height / 2) * 2);

  const videoCodec = await getFirstEncodableVideoCodec(["avc", "hevc", "av1", "vp9"], {
    width, height, quality: QUALITY_HIGH, frameRate: fps,
  });
  if (!videoCodec) {
    throw new Error(`this browser can't encode ${width}×${height} video`);
  }
  const decoded = audioFile ? await decodeAudio(audioFile) : null;
  // A range after the end of the recording has no sound to add.
  const sound = decoded && decoded.duration > startSeconds ? decoded : null;
  const audioCodec = sound && await getFirstEncodableAudioCodec(["aac", "opus"], {
    numberOfChannels: sound.numberOfChannels, sampleRate, quality: QUALITY_HIGH,
  });

  // A renderer of its own, so the preview stays usable during the export.
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const renderer = new CanvasRenderer(canvas);
  renderer.setScore(pages, config);

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const video = new CanvasSource(canvas, { codec: videoCodec, quality: QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: fps });
  const soundtrack = audioCodec ? new AudioBufferSource({ codec: audioCodec, quality: QUALITY_HIGH }) : null;
  if (soundtrack) {
    output.addAudioTrack(soundtrack);
  }

  try {
    await output.start();
    const options = frameOptions(config);
    const frames = createFramePlan({ fps, startSeconds, endSeconds });
    let audioSecond = startSeconds;
    let lastPause = performance.now();

    for (const { index, timeSeconds } of frames) {
      if (signal?.aborted) {
        throw new ExportCanceled();
      }
      // Keep the sound level with the picture, a second at a time.
      if (soundtrack && timeSeconds >= audioSecond) {
        const chunk = sliceAudio(sound, audioSecond, Math.min(audioSecond + 1, endSeconds));
        if (chunk) {
          await soundtrack.add(chunk);
        }
        audioSecond += 1;
      }

      const frame = createFrame(model, audioToScore(config.sync.pins, timeSeconds), options);
      if (!renderer.isReady(frame)) {
        await renderer.prepare(frame);
      }
      renderer.draw(frame);
      await video.add(index / fps, 1 / fps);

      if (performance.now() - lastPause > 40) {
        onProgress?.((index + 1) / frames.length);
        await yieldToPage();
        lastPause = performance.now();
      }
    }

    await output.finalize();
  } catch (error) {
    if (output.state !== "finalized") {
      await output.cancel().catch(() => {});
    }
    throw error;
  }
  return {
    blob: new Blob([output.target.buffer], { type: "video/mp4" }),
    silent: Boolean(sound && !soundtrack),
  };
}

// Decodes to 48 kHz, mixed down to stereo at most.
async function decodeAudio(file) {
  const decoded = await new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(await file.arrayBuffer());
  if (decoded.numberOfChannels <= 2) {
    return decoded;
  }
  const context = new OfflineAudioContext(2, decoded.length, sampleRate);
  const player = context.createBufferSource();
  player.buffer = decoded;
  player.connect(context.destination);
  player.start();
  return context.startRendering();
}

function sliceAudio(buffer, fromSeconds, toSeconds) {
  const from = Math.round(fromSeconds * sampleRate);
  const to = Math.min(buffer.length, Math.round(toSeconds * sampleRate));
  if (to <= from) {
    return null;
  }
  const slice = new AudioBuffer({ length: to - from, numberOfChannels: buffer.numberOfChannels, sampleRate });
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    slice.copyToChannel(buffer.getChannelData(channel).subarray(from, to), channel);
  }
  return slice;
}

// Lets the page repaint and handle clicks. A message, not a timeout: browsers
// slow timeouts to one a second when the tab is in the background.
function yieldToPage() {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
