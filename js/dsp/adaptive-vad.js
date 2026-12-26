/**
 * @file js/dsp/adaptive-vad.js
 * @summary Sub-band Minimum-Statistics Voice Activity Detector with 3.5s Speech Hangover.
 * @version 10.0.0
 *
 * UUIDv7: 019ad095-2a04-7a99-923f-d421800efc17
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

export class AdaptiveSpectralVAD {
  constructor(config = {}) {
    this.sampleRate = config.sampleRate || 48000;
    this.silenceHangoverMs = config.silenceHangoverMs || 3500;
    this.minSpeechDurationMs = config.minSpeechDurationMs || 180;

    this.numBands = 16;
    this.noiseFloorBands = new Float32Array(this.numBands).fill(0.005);
    this.smoothingAlpha = 0.92;
    this.snrThresholdDb = 6.0;

    this.isSpeechActive = false;
    this.silenceFramesCount = 0;
    this.consecutiveSpeechMs = 0;

    this.msPerFrame = (128 / this.sampleRate) * 1000;
    this.hangoverFramesLimit = Math.ceil(this.silenceHangoverMs / this.msPerFrame);
  }

  processFrame(frame) {
    const len = frame.length;
    const bandSize = Math.floor(len / this.numBands);
    let totalFrameEnergy = 0.0;
    let totalNoiseEnergy = 0.0;

    for (let b = 0; b < this.numBands; b++) {
      let bandEnergy = 0.0;
      const start = b * bandSize;
      for (let i = 0; i < bandSize; i++) {
        const s = frame[start + i];
        bandEnergy += s * s;
      }
      bandEnergy = bandEnergy / bandSize;
      totalFrameEnergy += bandEnergy;

      if (bandEnergy < this.noiseFloorBands[b] * 1.5) {
        this.noiseFloorBands[b] = (this.smoothingAlpha * this.noiseFloorBands[b]) +
                                  ((1.0 - this.smoothingAlpha) * bandEnergy);
      }
      totalNoiseEnergy += this.noiseFloorBands[b];
    }

    const avgFrameEnergy = totalFrameEnergy / this.numBands;
    const avgNoiseEnergy = Math.max(1e-6, totalNoiseEnergy / this.numBands);
    const snr = avgFrameEnergy / avgNoiseEnergy;
    const snrDb = 10 * Math.log10(Math.max(1e-4, snr));

    const thresholdLinear = Math.pow(10, this.snrThresholdDb / 10);
    const frameIsVoiced = snr >= thresholdLinear;
    let shouldCommit = false;

    if (frameIsVoiced) {
      this.consecutiveSpeechMs += this.msPerFrame;
      this.silenceFramesCount = 0;
      if (this.consecutiveSpeechMs >= this.minSpeechDurationMs) {
        this.isSpeechActive = true;
      }
    } else {
      this.consecutiveSpeechMs = 0;
      if (this.isSpeechActive) {
        this.silenceFramesCount++;
        if (this.silenceFramesCount >= this.hangoverFramesLimit) {
          this.isSpeechActive = false;
          shouldCommit = true;
          this.silenceFramesCount = 0;
        }
      } else {
        for (let b = 0; b < this.numBands; b++) {
          this.noiseFloorBands[b] = (0.98 * this.noiseFloorBands[b]) + (0.02 * avgFrameEnergy);
        }
      }
    }

    return {
      isSpeech: this.isSpeechActive,
      shouldCommit,
      snrDb: Number(snrDb.toFixed(1)),
      adaptedFloor: Number(avgNoiseEnergy.toFixed(6))
    };
  }
}\n