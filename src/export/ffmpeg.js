export const ffmpegFormats = {
  mp4: "mp4",
  webm: "webm",
};

export function normalizeExportFormat(outputPath, requestedFormat) {
  if (requestedFormat === ffmpegFormats.webm || requestedFormat === ffmpegFormats.mp4) {
    return requestedFormat;
  }
  return /\.webm$/i.test(outputPath) ? ffmpegFormats.webm : ffmpegFormats.mp4;
}

// FFmpeg command that reads raw RGB frames from stdin and, optionally, muxes an
// audio file. audioOffsetSeconds is where score time 0 falls in the audio:
// positive skips an intro in the audio, negative delays the audio.
export function createFfmpegArgs({
  ffmpegPath = "ffmpeg",
  width,
  height,
  fps,
  outputPath,
  format = normalizeExportFormat(outputPath),
  audioPath = null,
  audioOffsetSeconds = 0,
  durationSeconds = null,
}) {
  const args = [
    ffmpegPath,
    "-y",
    "-f", "rawvideo",
    "-pix_fmt", "rgb24",
    "-s", `${width}x${height}`,
    "-framerate", String(fps),
    "-i", "-",
  ];

  if (audioPath) {
    if (audioOffsetSeconds > 0) {
      args.push("-ss", String(audioOffsetSeconds));
    } else if (audioOffsetSeconds < 0) {
      args.push("-itsoffset", String(-audioOffsetSeconds));
    }
    args.push("-i", audioPath, "-map", "0:v", "-map", "1:a");
  }

  if (format === ffmpegFormats.webm) {
    args.push("-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0");
    if (audioPath) args.push("-c:a", "libopus", "-b:a", "160k");
  } else {
    args.push("-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p");
    if (audioPath) args.push("-c:a", "aac", "-b:a", "192k");
  }

  if (durationSeconds !== null) {
    args.push("-t", String(durationSeconds));
  }
  args.push(outputPath);
  return args;
}

export function createFramePlan({ fps, startSeconds = 0, endSeconds }) {
  const count = Math.max(1, Math.ceil((endSeconds - startSeconds) * fps));
  return Array.from({ length: count }, (_, index) => ({
    index,
    timeSeconds: startSeconds + index / fps,
  }));
}

export function frameFilename(index, extension = "png") {
  return `frame-${String(index + 1).padStart(6, "0")}.${extension}`;
}
