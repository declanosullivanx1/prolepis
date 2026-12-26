/**
 * @file js/core/audio-ring-processor.js
 * @summary AudioWorkletProcessor maintaining an uninterrupted 3-second Float32 Circular Pre-Roll Buffer.
 * @version 10.0.0
 *
 * UUIDv7: 019ad088-5b41-7e10-9a3b-6c7d8e9f0123
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

class AudioRingProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.bufferSeconds = (options && options.processorOptions && options.processorOptions.bufferSeconds) || 3;
    this.sampleRate = (options && options.processorOptions && options.processorOptions.sampleRate) || 48000;
    this.capacity = Math.floor(this.sampleRate * this.bufferSeconds);

    this.ringBuffer = new Float32Array(this.capacity);
    this.writeIndex = 0;
    this.isFull = false;
    this.isRecording = false;

    this.port.onmessage = (event) => {
      const { command } = event.data;
      if (command === 'START') {
        this.flushPreRoll();
        this.isRecording = true;
      } else if (command === 'STOP') {
        this.isRecording = false;
        this.port.postMessage({ type: 'CAPTURE_COMPLETE' });
      } else if (command === 'CLEAR') {
        this.ringBuffer.fill(0);
        this.writeIndex = 0;
        this.isFull = false;
        this.isRecording = false;
      }
    };
  }

  flushPreRoll() {
    const validLength = this.isFull ? this.capacity : this.writeIndex;
    const preRoll = new Float32Array(validLength);

    if (this.isFull) {
      const tail = this.capacity - this.writeIndex;
      preRoll.set(this.ringBuffer.subarray(this.writeIndex, this.capacity), 0);
      preRoll.set(this.ringBuffer.subarray(0, this.writeIndex), tail);
    } else {
      preRoll.set(this.ringBuffer.subarray(0, this.writeIndex), 0);
    }

    this.port.postMessage({
      type: 'PREROLL_DUMP',
      audioData: preRoll
    }, [preRoll.buffer]);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channel = input[0];
    const len = channel.length;

    for (let i = 0; i < len; i++) {
      this.ringBuffer[this.writeIndex] = channel[i];
      this.writeIndex++;
      if (this.writeIndex >= this.capacity) {
        this.writeIndex = 0;
        this.isFull = true;
      }
    }

    if (this.isRecording) {
      const chunk = new Float32Array(channel);
      this.port.postMessage({
        type: 'LIVE_CHUNK',
        audioData: chunk
      }, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor('audio-ring-processor', AudioRingProcessor);\n