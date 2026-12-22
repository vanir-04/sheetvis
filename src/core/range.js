// The part of the song that ends up in the video, in audio time. `null` at
// either end means the video runs to that end of the song.

export const minRangeSeconds = 0.1;

export function normalizeRange(range) {
  const start = toSeconds(range?.start);
  const end = toSeconds(range?.end);
  return {
    start: start > 0 ? start : null,
    end: end !== null && end >= (start ?? 0) + minRangeSeconds ? end : null,
  };
}

// The actual start and end for a song of the given length. A range that lies
// past the end (the song was swapped for a shorter one) falls back to it all.
export function resolveRange(range, durationSeconds) {
  const start = range.start ?? 0;
  const end = Math.min(range.end ?? durationSeconds, durationSeconds);
  return end - start >= minRangeSeconds ? { start, end } : { start: 0, end: durationSeconds };
}

// The stretch the score covers, with a moment of empty staff before the first
// note and time for the last one to ring.
export function rangeAroundScore({ start, end, durationSeconds, leadSeconds = 1, tailSeconds = 1 }) {
  const to = end + tailSeconds;
  return normalizeRange({ start: Math.max(0, start - leadSeconds), end: to < durationSeconds ? to : null });
}

// "1:23.4", "1:02:03" or plain seconds. Returns null for anything else.
export function parseTime(text) {
  const parts = String(text).trim().replace(",", ".").split(":");
  if (parts.length > 3 || !parts.every((part, index) => (
    index === parts.length - 1 ? /^(\d+\.?\d*|\.\d+)$/ : /^\d+$/
  ).test(part))) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

function toSeconds(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 10000) / 10000 : null;
}
