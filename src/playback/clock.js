export class PlaybackClock {
  constructor({ durationSeconds, now = () => performance.now() } = {}) {
    this.durationSeconds = durationSeconds ?? 0;
    this.now = now;
    this.state = "idle";
    this.speed = 1;
    this.currentTimeSeconds = 0;
    this.lastTimestampMs = null;
  }

  play(timestampMs = this.now()) {
    if (this.currentTimeSeconds >= this.durationSeconds) {
      this.currentTimeSeconds = 0;
    }
    this.state = "playing";
    this.lastTimestampMs = timestampMs;
  }

  pause() {
    if (this.state === "playing") {
      this.state = "paused";
    }
    this.lastTimestampMs = null;
  }

  seek(seconds) {
    this.currentTimeSeconds = clamp(seconds, 0, this.durationSeconds);
    this.lastTimestampMs = this.state === "playing" ? this.now() : null;
    if (this.currentTimeSeconds < this.durationSeconds && this.state === "idle") {
      this.state = "paused";
    }
  }

  setSpeed(speed) {
    this.speed = clamp(Number(speed) || 1, 0.25, 2);
  }

  update(timestampMs = this.now()) {
    if (this.state !== "playing") {
      return this.currentTimeSeconds;
    }

    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = timestampMs;
      return this.currentTimeSeconds;
    }

    const deltaSeconds = ((timestampMs - this.lastTimestampMs) / 1000) * this.speed;
    this.lastTimestampMs = timestampMs;
    this.currentTimeSeconds = clamp(
      this.currentTimeSeconds + deltaSeconds,
      0,
      this.durationSeconds,
    );

    if (this.currentTimeSeconds >= this.durationSeconds) {
      this.state = "idle";
      this.lastTimestampMs = null;
    }

    return this.currentTimeSeconds;
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Same interface as PlaybackClock, but follows an audio element so the score
// stays locked to the song. Past the end of the audio (a score that runs
// longer than the recording) it carries on with a timer.
export class AudioClock {
  constructor({ audio, durationSeconds, now = () => performance.now() }) {
    this.audio = audio;
    this.durationSeconds = durationSeconds ?? 0;
    this.now = now;
    this.state = "idle";
    this.speed = 1;
    this.currentTimeSeconds = 0;
    this.lastTimestampMs = null;
  }

  get audioDuration() {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  play(timestampMs = this.now()) {
    if (this.currentTimeSeconds >= this.durationSeconds) {
      this.currentTimeSeconds = 0;
    }
    this.state = "playing";
    this.lastTimestampMs = timestampMs;
    this.startAudio();
  }

  pause() {
    if (this.state === "playing") {
      this.update();
      this.state = "paused";
    }
    this.audio.pause();
    this.lastTimestampMs = null;
  }

  seek(seconds) {
    this.currentTimeSeconds = clamp(seconds, 0, this.durationSeconds);
    this.lastTimestampMs = this.state === "playing" ? this.now() : null;
    if (this.currentTimeSeconds < this.durationSeconds && this.state === "idle") {
      this.state = "paused";
    }
    if (this.currentTimeSeconds < this.audioDuration) {
      this.audio.currentTime = this.currentTimeSeconds;
      if (this.state === "playing") {
        this.startAudio();
      }
    } else {
      this.audio.pause();
    }
  }

  setSpeed(speed) {
    this.speed = clamp(Number(speed) || 1, 0.25, 2);
    this.audio.playbackRate = this.speed;
  }

  update(timestampMs = this.now()) {
    if (this.state !== "playing") {
      return this.currentTimeSeconds;
    }
    const followingAudio = !this.audio.paused && !this.audio.ended && this.currentTimeSeconds < this.audioDuration;
    if (followingAudio) {
      this.currentTimeSeconds = this.audio.currentTime;
    } else if (this.audio.ended && this.currentTimeSeconds < this.audioDuration) {
      // The song finished between two frames: catch up to its end first.
      this.currentTimeSeconds = this.audioDuration;
    } else if (this.lastTimestampMs !== null) {
      this.currentTimeSeconds += ((timestampMs - this.lastTimestampMs) / 1000) * this.speed;
    }
    this.lastTimestampMs = timestampMs;
    this.currentTimeSeconds = clamp(this.currentTimeSeconds, 0, this.durationSeconds);
    if (this.currentTimeSeconds >= this.durationSeconds) {
      this.state = "idle";
      this.lastTimestampMs = null;
      this.audio.pause();
    }
    return this.currentTimeSeconds;
  }

  startAudio() {
    if (this.currentTimeSeconds < this.audioDuration) {
      this.audio.currentTime = this.currentTimeSeconds;
      this.audio.play().catch(() => {});
    }
  }
}
