// Small source-level fixes applied before Verovio reads a MusicXML file.

export function normalizeMusicXml(musicXml, { measuresPerPage = 0 } = {}) {
  return applyMeasurePageBreaks(clearPercussionKeys(unpitchedToPitched(musicXml)), measuresPerPage);
}

// Key signatures mean nothing on a percussion staff, and Verovio draws them in
// odd places there.
export function clearPercussionKeys(musicXml) {
  return musicXml.replace(/<part\b[^>]*>[\s\S]*?<\/part>/g, (part) => (
    /<sign>\s*percussion\s*<\/sign>/.test(part)
      ? part.replace(/<key\b[^>]*>[\s\S]*?<\/key>/g, "<key><fifths>0</fifths></key>")
      : part
  ));
}

// Verovio misplaces <unpitched> notes (drum kits end up far below the staff).
// Their display-step/octave is exactly where the note should be drawn, so
// turning them into ordinary pitches gives the intended layout. Noteheads,
// stems and voices are untouched.
export function unpitchedToPitched(musicXml) {
  return musicXml.replace(
    /<unpitched>\s*<display-step>\s*([A-G])\s*<\/display-step>\s*<display-octave>\s*(\d+)\s*<\/display-octave>\s*<\/unpitched>/g,
    "<pitch><step>$1</step><octave>$2</octave></pitch>",
  );
}

export function applyMeasurePageBreaks(musicXml, measuresPerPage) {
  const perPage = Number(measuresPerPage);
  if (!Number.isInteger(perPage) || perPage <= 0) {
    return musicXml;
  }

  let partIndex = 0;
  return musicXml.replace(/<part\b[^>]*>[\s\S]*?<\/part>/g, (part) => {
    partIndex += 1;
    if (partIndex !== 1) {
      return part;
    }

    let measureIndex = 0;
    return part.replace(/<measure\b([^>]*)>/g, (match, attributes) => {
      const shouldBreak = measureIndex > 0 && measureIndex % perPage === 0;
      measureIndex += 1;
      return shouldBreak ? `<measure${attributes}><print new-page="yes"/>` : match;
    });
  });
}
