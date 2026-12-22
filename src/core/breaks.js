// Line-break clean-up on top of Verovio's automatic layout.

// Verovio breaks a line as soon as the next bar doesn't fit, and its spacing
// options can't squeeze bars below their minimum width. So a score that is
// barely too wide for N lines ends with one or two bars alone on the last line.
// The fix is to widen the page a little (everything is then drawn slightly
// smaller) until those bars fit on the line before.

// The last line counts as stray when it has at most this many bars...
const maxStrayBars = 2;
// ...and at most this fraction of the bars on the line before it.
const maxStrayRatio = 1 / 3;
// Widening steps to try, as page width multipliers. The last one shrinks the
// notation by about 17%; beyond that the stray line is the lesser evil.
export const widenSteps = [1.04, 1.08, 1.13, 1.2];

export function systemBarCounts(pages) {
  return pages.flatMap((page) => page.systems.map((system) => system.measureIds.length));
}

export function hasStrayLastLine(pages) {
  const counts = systemBarCounts(pages);
  if (counts.length < 2) {
    return false;
  }
  const last = counts.at(-1);
  const previous = counts.at(-2);
  return last > 0 && last <= maxStrayBars && last <= previous * maxStrayRatio;
}
