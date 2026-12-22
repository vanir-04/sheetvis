# SheetVis

Minimal MusicXML visualizer for revealing engraved sheet music during playback.

## Demo



https://github.com/user-attachments/assets/3800d64b-c292-4621-b0f7-b01ec775928e



Note: the v1 demo video was edited in post to fit the audio with the visual timings.

Song: "It's All Nothing Till It's Everything" by KNOWER.

## Features

- Loads `.xml`, `.musicxml` and compressed `.mxl` files.
- Engraves with Verovio in the Leland font; handles big multi-part scores (drum kits, synths, orchestras).
- Reveals the music note by note, with every staff following its own rhythm and a short fade on each new note.
- Page view and scroll view; a system taller than the screen is pinned to its top staff.
- Per-staff colours, notation size, measures per page and fade length.
- Frame-exact MP4/WebM export from the command line, with an optional audio track.

## How the reveal works

Each engraved page is split into two layers by element type: a **scaffold** (staff lines, clefs, key and time signatures, barlines, brackets, labels) that is always visible, and **content** (everything else). Every staff gets a horizontal band, and Verovio's timemap gives each band a list of `(time, x)` steps. At time `t` a band shows its content up to the x of its latest note, and the newly uncovered strip fades in. Markings like dynamics appear whole when their staff reaches them.

Nothing is matched to notes by distance, so beams, ties, slurs, ledger lines and tuplets can't end up attached to the wrong note.

## Run Locally

```bash
npm install
npm run dev
```

## Test

```bash
npm test
npm run build
```

`tests/fixtures/stress-band.musicxml` is an original band score used as the demo and as a regression test. Regenerate it with `node scripts/make-stress-score.js`.

## Export

Uses `tools/ffmpeg/bin/ffmpeg.exe` when present, otherwise `ffmpeg` on PATH.

```bash
npm run export -- --input samples/score.musicxml --output export/video.mp4 --audio song.wav --audio-offset 1.2
```

`--audio-offset` is where the first beat of the score falls in the audio. Run `npm run export -- --help` for all options, including `--config` (the app's Advanced JSON), `--start`/`--end`, and `--frames-dir` to write PNG frames when FFmpeg isn't installed.
