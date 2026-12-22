import test from "node:test";
import assert from "node:assert/strict";
import { AudioClock, PlaybackClock } from "../src/playback/clock.js";

test("PlaybackClock supports play pause seek and speed", () => {
  const clock = new PlaybackClock({ durationSeconds: 10, now: () => 1000 });

  clock.play();
  clock.update(2000);
  assert.equal(clock.currentTimeSeconds, 1);

  clock.setSpeed(2);
  clock.update(3000);
  assert.equal(clock.currentTimeSeconds, 3);

  clock.pause();
  clock.update(5000);
  assert.equal(clock.currentTimeSeconds, 3);

  clock.seek(9);
  clock.play(6000);
  clock.update(7000);
  assert.equal(clock.currentTimeSeconds, 10);
  assert.equal(clock.state, "idle");
});

function fakeAudio(duration) {
  return {
    duration,
    currentTime: 0,
    paused: true,
    ended: false,
    playbackRate: 1,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
}

test("AudioClock follows the audio and runs on a timer past its end", () => {
  const audio = fakeAudio(10);
  let now = 0;
  const clock = new AudioClock({ audio, durationSeconds: 12, now: () => now });

  clock.seek(4);
  assert.equal(audio.currentTime, 4);
  clock.play();
  assert.equal(audio.paused, false);
  audio.currentTime = 5.25;
  now = 1000;
  assert.equal(clock.update(), 5.25);

  clock.setSpeed(2);
  assert.equal(audio.playbackRate, 2);

  // The song ends before the score does: keep going on the timer.
  audio.currentTime = 10;
  audio.ended = true;
  clock.update();
  now = 1500;
  assert.equal(clock.update(), 11);
  now = 2500;
  clock.update();
  assert.equal(clock.state, "idle");
  assert.equal(clock.currentTimeSeconds, 12);

  clock.pause();
  assert.equal(audio.paused, true);
});
