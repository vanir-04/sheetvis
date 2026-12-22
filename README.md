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
- Frame-exact MP4 export with sound, in the browser or from the command line.

## How the reveal works

Each engraved page is split into two layers by element type: a **scaffold** (staff lines, clefs, key and time signatures, barlines, brackets, labels) that is always visible, and **content** (everything else). Every staff gets a horizontal band, and Verovio's timemap gives each band a list of `(time, x)` steps. At time `t` a band shows its content up to the x of its latest note, and the newly uncovered strip fades in. Markings like dynamics appear whole when their staff reaches them.

Nothing is matched to notes by distance, so beams, ties, slurs, ledger lines and tuplets can't end up attached to the wrong note.

## Syncing to a recording

Load the song with **Load audio** (or drop it on the preview). The score is placed in the recording with **pins**, each tying a point in the score to a time in the song. Between pins the score is stretched evenly; past the last pin the tempo it had carries on.

- **Tap along:** set **Start at bar**, choose **Tap every** beat or bar, press **Start tapping**, then press <kbd>T</kbd> on each beat while the song plays. <kbd>Esc</kbd> or pausing finishes. Taps are smoothed, and a skipped tap is taken as a missed beat, not a tempo drop. Re-tapping a stretch replaces only the pins inside it.
- **Pin by hand:** pause where a bar starts in the song, set **Start at bar**, and press **Pin bar here**. One pin is a plain offset; two or more also match the song's tempo.
- **Adjust:** pins show as markers on the waveform. Drag one to move it, double-click to remove it.

Pins are saved in the config (`sync.pins`), so `npm run export -- --config` renders the same timing.

### Exporting part of a song

When the score covers only part of the recording, trim the video under **Video range** in the Sync tab:

- **Fit to score** keeps the part the score covers, plus a second on either side. Sync first, since the pins decide where that is.
- Or set the ends yourself: drag the blue handles at the top of the timeline, type a time, or press <kbd>I</kbd> and <kbd>O</kbd> to start and end at the playhead.

Playback stops where the video will end; press play again to carry on. The range is saved in the config (`video.start` and `video.end`, in seconds of the song), so project files and the command line use it too. `--start` and `--end` override it.

## Saving

Work is saved automatically in the browser (IndexedDB), on this device only. Nothing is uploaded.

- Reloading reopens the last score with its audio, pins, settings and playback position.
- Every score keeps its own settings. Reopen one from the **Project** menu, or open the same file again, and its work comes back.
- Opening a new version of a score you've worked on (same title, different file) offers to carry over its pins, audio and settings.
- Clearing the site's data in the browser deletes everything saved, so keep a project file of anything important.

**Project → Save project** writes a `.svis` file with the score, settings, pins and song, to back up or move to another computer. **Save without the song** leaves the audio out. Open one from the same menu or drop it on the preview. It is a plain zip, so any unzip tool can get the score and song back out.

## Use It Online

The app runs at **https://vanir-04.github.io/sheetvis/** with nothing to install. Scores and songs stay in your browser; they are never uploaded.

Every push to `main` is tested, built and deployed there by [a GitHub Action](.github/workflows/pages.yml). To host a fork, set **Settings → Pages → Source** to **GitHub Actions**.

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

**Export MP4** in the app renders the whole song, with sound, at the size and frame rate in the config (1920×1080 at 60 fps by default). It uses the browser's own video encoder, so there is nothing to install and nothing is uploaded. It works frame by frame, usually faster than real time, and never drops frames. Browsers without a video encoder fall back to a real-time WebM recording.

### Command line

Uses `tools/ffmpeg/bin/ffmpeg.exe` when present, otherwise `ffmpeg` on PATH.

```bash
npm run export -- --input samples/score.musicxml --output export/video.mp4 --audio song.wav --audio-offset 1.2
```

A project saved from the app has everything in one file:

```bash
npm run export -- --project song.svis --output export/video.mp4
```

`--audio-offset` is where the first beat of the score falls in the audio. If the config has sync pins, they place the score instead and `--audio-offset` is ignored. Run `npm run export -- --help` for all options, including `--config` (the app's Advanced JSON), `--start`/`--end`, and `--frames-dir` to write PNG frames when FFmpeg isn't installed.

## License

SheetVis is released under the [MIT license](LICENSE). The bundled Leland font has [its own license](assets/fonts/leland/LICENSE.txt) (SIL OFL 1.1), and the libraries it uses keep theirs: Verovio (LGPL-3.0-or-later), Mediabunny and resvg-js (MPL-2.0).
