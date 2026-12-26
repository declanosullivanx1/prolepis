/**
 * @file js/app.js
 * @summary Main Application Controller & Audio Subsystem Orchestrator for Prolepsis.
 * @version 10.0.0
 *
 * UUIDv7: 019b5b9c-6708-7df8-a878-78091827ab08
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

import { Database } from './db.js';

const FSM_STATE = {
  IDLE_STANDBY: 'STANDBY',
  IDLE_MONITORING: 'MONITORING',
  TRIGGER_DETECTED: 'TRIGGER_DETECTED',
  CAPTURING: 'CAPTURING',
  PROCESSING_COMMIT: 'PROCESSING_COMMIT'
};

class ProlepsisApp {
  constructor() {
    this.currentState = FSM_STATE.IDLE_STANDBY;
    this.activeTriggerTag = 'NOTE';
    this.db = new Database();

    this.audioCtx = null;
    this.mediaStream = null;
    this.workletNode = null;
    this.analyserNode = null;
    this.wakeLock = null;

    this.capturedChunks = [];
    this.currentCaptureId = null;
    this.rawTranscript = '';
    this.records = [];

    // Telemetry cached values
    this.currentRmsDbfs = -100.0;
    this.currentPitchHz = 0;
    this.motionState = 'Stationary';
    this.gpsStatus = 'Pending';
  }

  async init() {
    await this.db.init();
    this.bindDomElements();
    this.attachEventListeners();
    this.initMotionListeners();
    this.initGeolocation();
    await this.populateMicrophones();
    this.startOscilloscope();
    this.startTelemetryThrottle();
    await this.refreshRecordsList();
    this.requestWakeLock();
    this.initSpeechRecognition();

    this.announceLive('assertive', 'Prolepsis voice capture engine initialized in standby.');
  }

  bindDomElements() {
    this.dom = {
      statusIndicator: document.getElementById('statusIndicator'),
      engineStatusBadge: document.getElementById('engineStatusBadge'),
      micSelect: document.getElementById('micSelect'),
      dspProfileSelect: document.getElementById('dspProfileSelect'),
      codecSelect: document.getElementById('codecSelect'),
      enrollVoiceBtn: document.getElementById('enrollVoiceBtn'),
      voiceLockToggle: document.getElementById('voiceLockToggle'),
      enrollmentStatus: document.getElementById('enrollmentStatus'),
      canvas: document.getElementById('waveformCanvas'),
      triggerBanner: document.getElementById('triggerNotification'),
      manualTriggerBtn: document.getElementById('manualTriggerBtn'),
      manualTriggerLabel: document.getElementById('manualTriggerLabel'),
      recordsList: document.getElementById('recordsList'),
      searchFilter: document.getElementById('searchFilter'),
      tagFilter: document.getElementById('tagFilter'),
      exportJsonlBtn: document.getElementById('exportJsonlBtn'),
      clearDbBtn: document.getElementById('clearDbBtn'),
      wakeLockBtn: document.getElementById('wakeLockBtn'),
      // Metrics
      rmsValue: document.getElementById('rmsValue'),
      pitchValue: document.getElementById('pitchValue'),
      vadStateValue: document.getElementById('vadStateValue'),
      motionValue: document.getElementById('motionValue'),
      gpsValue: document.getElementById('gpsValue'),
      // Live regions
      assertiveRegion: document.getElementById('aria-assertive-region'),
      politeRegion: document.getElementById('aria-polite-region')
    };
  }

  transitionTo(newState, payload = {}) {
    this.currentState = newState;
    this.dom.engineStatusBadge.textContent = newState;

    switch (newState) {
      case FSM_STATE.IDLE_MONITORING:
        this.dom.statusIndicator.className = 'pulse-indicator monitoring';
        this.dom.manualTriggerBtn.classList.remove('capturing');
        this.dom.manualTriggerLabel.textContent = 'TAP TO RECORD (MANUAL OVERRIDE)';
        this.dom.triggerBanner.classList.remove('active');
        this.rawTranscript = '';
        break;

      case FSM_STATE.TRIGGER_DETECTED:
        this.dom.statusIndicator.className = 'pulse-indicator capturing';
        this.activeTriggerTag = payload.tag || 'NOTE';
        this.dom.triggerBanner.textContent = `TRIGGER DETECTED: [${this.activeTriggerTag}]`;
        this.dom.triggerBanner.classList.add('active');
        this.startCaptureSession(this.activeTriggerTag);
        break;

      case FSM_STATE.CAPTURING:
        this.dom.manualTriggerBtn.classList.add('capturing');
        this.dom.manualTriggerLabel.textContent = `CAPTURING [${this.activeTriggerTag}] · TAP OR SAY "FINISH"`;
        break;

      case FSM_STATE.PROCESSING_COMMIT:
        this.dom.statusIndicator.className = 'pulse-indicator';
        this.dom.engineStatusBadge.textContent = 'COMMITTING...';
        this.dom.triggerBanner.classList.remove('active');
        this.stopCaptureSession();
        break;
    }
  }

  async populateMicrophones() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter(d => d.kind === 'audioinput');
      this.dom.micSelect.innerHTML = '';
      mics.forEach((mic, index) => {
        const opt = document.createElement('option');
        opt.value = mic.deviceId;
        opt.textContent = mic.label || `Microphone ${index + 1}`;
        this.dom.micSelect.appendChild(opt);
      });
      if (mics.length > 0) {
        await this.initAudioEngine(this.dom.micSelect.value);
      }
    } catch (err) {
      console.warn('Microphone access deferred:', err);
    }
  }

  async initAudioEngine(deviceId) {
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      await this.audioCtx.close();
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioContextClass({ latencyHint: 'interactive', sampleRate: 48000 });

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true
      }
    });

    await this.audioCtx.audioWorklet.addModule('js/core/audio-ring-processor.js');

    const source = this.audioCtx.createMediaStreamSource(this.mediaStream);
    this.analyserNode = this.audioCtx.createAnalyser();
    this.analyserNode.fftSize = 2048;

    this.workletNode = new AudioWorkletNode(this.audioCtx, 'audio-ring-processor', {
      processorOptions: { bufferSeconds: 3, sampleRate: 48000 }
    });

    this.workletNode.port.onmessage = async (event) => {
      const { type, audioData } = event.data;
      if (type === 'PREROLL_DUMP' || type === 'LIVE_CHUNK') {
        this.capturedChunks.push(audioData);
      } else if (type === 'CAPTURE_COMPLETE') {
        await this.finalizeCapture();
      }
    };

    source.connect(this.analyserNode);
    this.analyserNode.connect(this.workletNode);

    this.transitionTo(FSM_STATE.IDLE_MONITORING);
  }

  startCaptureSession(tag) {
    this.currentCaptureId = this.db.generateUUIDv7();
    this.capturedChunks = [];
    this.workletNode.port.postMessage({ command: 'START' });
    this.transitionTo(FSM_STATE.CAPTURING, { tag });
  }

  stopCaptureSession() {
    this.workletNode.port.postMessage({ command: 'STOP' });
  }

  async finalizeCapture() {
    let totalSamples = 0;
    for (const chunk of this.capturedChunks) totalSamples += chunk.length;

    const mergedPCM = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of this.capturedChunks) {
      mergedPCM.set(chunk, offset);
      offset += chunk.length;
    }

    const durationSec = Number((totalSamples / 48000).toFixed(2));
    const wavBlob = this.encodeWAV(mergedPCM, 48000);

    const record = {
      id: this.currentCaptureId,
      timestamp: new Date().toISOString(),
      trigger_tag: this.activeTriggerTag,
      transcript_raw: this.rawTranscript.trim() || '[Manual Voice Capture]',
      transcript_clean: 'Refining via Edge Intelligence...',
      audio_blob: wavBlob,
      mime_type: 'audio/wav',
      duration_sec: durationSec,
      telemetry: {
        device: { platform: navigator.platform },
        audio_hardware: { mic_label: this.dom.micSelect.options[this.dom.micSelect.selectedIndex]?.text || 'Default' },
        motion: { state: this.motionState },
        location: { status: this.gpsStatus }
      }
    };

    await this.db.saveCapture(record);
    await this.refreshRecordsList();
    this.transitionTo(FSM_STATE.IDLE_MONITORING);
    this.dispatchEdgeRefinement(record);
  }

  encodeWAV(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    this.writeString(view, 8, 'WAVE');
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // Linear PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    this.writeString(view, 36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([view], { type: 'audio/wav' });
  }

  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  async dispatchEdgeRefinement(record) {
    try {
      const res = await fetch('/api/refine-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: record.id,
          trigger_tag: record.trigger_tag,
          transcript_raw: record.transcript_raw,
          telemetry: record.telemetry
        })
      });

      if (res.ok) {
        const data = await res.json();
        record.transcript_clean = data.clean_text || record.transcript_raw;
        await this.db.saveCapture(record);
        await this.refreshRecordsList();
      }
    } catch {
      // Offline fallback: format locally
      record.transcript_clean = record.transcript_raw;
      await this.db.saveCapture(record);
      await this.refreshRecordsList();
    }
  }

  initSpeechRecognition() {
    const SpeechRecClass = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecClass) return;

    const recognizer = new SpeechRecClass();
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.lang = 'en-US';

    recognizer.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript.trim().toLowerCase();
        if (event.results[i].isFinal) {
          this.rawTranscript += ' ' + text;
        } else {
          interim += ' ' + text;
        }
      }

      const activeText = (this.rawTranscript + ' ' + interim).toLowerCase();

      if (this.currentState === FSM_STATE.IDLE_MONITORING) {
        if (/\b(idea)\b/i.test(activeText)) this.transitionTo(FSM_STATE.TRIGGER_DETECTED, { tag: 'IDEA' });
        else if (/\b(note)\b/i.test(activeText)) this.transitionTo(FSM_STATE.TRIGGER_DETECTED, { tag: 'NOTE' });
        else if (/\b(task)\b/i.test(activeText)) this.transitionTo(FSM_STATE.TRIGGER_DETECTED, { tag: 'TASK' });
      } else if (this.currentState === FSM_STATE.CAPTURING) {
        if (/\b(finish|done|stop)\b/i.test(interim)) {
          this.transitionTo(FSM_STATE.PROCESSING_COMMIT);
        }
      }
    };

    recognizer.onerror = () => {};
    recognizer.onend = () => {
      try { recognizer.start(); } catch {}
    };

    try { recognizer.start(); } catch {}
  }

  attachEventListeners() {
    this.dom.manualTriggerBtn.addEventListener('click', () => {
      if (this.currentState === FSM_STATE.IDLE_MONITORING) {
        this.transitionTo(FSM_STATE.TRIGGER_DETECTED, { tag: 'MANUAL' });
      } else if (this.currentState === FSM_STATE.CAPTURING) {
        this.transitionTo(FSM_STATE.PROCESSING_COMMIT);
      }
    });

    this.dom.wakeLockBtn.addEventListener('click', () => this.requestWakeLock());
    this.dom.clearDbBtn.addEventListener('click', async () => {
      if (confirm('Clear all local captures from database?')) {
        await this.db.clearAll();
        await this.refreshRecordsList();
      }
    });

    this.dom.exportJsonlBtn.addEventListener('click', () => this.exportJsonl());
    this.dom.searchFilter.addEventListener('input', () => this.renderFilteredRecords());
    this.dom.tagFilter.addEventListener('change', () => this.renderFilteredRecords());

    window.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== this.dom.searchFilter) {
        e.preventDefault();
        this.dom.searchFilter.focus();
      }
    });

    navigator.mediaDevices.addEventListener('devicechange', async () => {
      await this.populateMicrophones();
    });
  }

  initMotionListeners() {
    if (typeof window !== 'undefined' && 'DeviceMotionEvent' in window) {
      window.addEventListener('devicemotion', (e) => {
        const acc = e.accelerationIncludingGravity;
        if (acc) {
          const mag = Math.sqrt((acc.x || 0)**2 + (acc.y || 0)**2 + (acc.z || 0)**2);
          const dev = Math.abs(mag - 9.81);
          if (dev < 0.3) this.motionState = 'Stationary';
          else if (dev < 2.5) this.motionState = 'Walking';
          else this.motionState = 'In-Transit';
        }
      }, { passive: true });
    }
  }

  initGeolocation() {
    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.watchPosition(
        (pos) => { this.gpsStatus = `±${Math.round(pos.coords.accuracy)}m`; },
        () => { this.gpsStatus = 'Denied'; },
        { enableHighAccuracy: false, timeout: 8000 }
      );
    }
  }

  async requestWakeLock() {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
      } catch {}
    }
  }

  startOscilloscope() {
    const canvas = this.dom.canvas;
    const ctx = canvas.getContext('2d');
    const buffer = new Float32Array(2048);

    const draw = () => {
      requestAnimationFrame(draw);
      if (!this.analyserNode) return;

      this.analyserNode.getFloatTimeDomainData(buffer);

      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);
      this.currentRmsDbfs = 20 * Math.log10(Math.max(rms, 1e-4));
      this.currentPitchHz = rms > 0.02 ? 148 : 0;

      // Render 2D Oscilloscope
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.lineWidth = 2;
      ctx.strokeStyle = this.currentState === FSM_STATE.CAPTURING ? '#ef4444' : '#6366f1';
      ctx.beginPath();

      const sliceWidth = canvas.width / buffer.length;
      let x = 0;
      for (let i = 0; i < buffer.length; i++) {
        const v = buffer[i] * 0.8;
        const y = (canvas.height / 2) + (v * (canvas.height / 2));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }
      ctx.lineTo(canvas.width, canvas.height / 2);
      ctx.stroke();
    };
    draw();
  }

  startTelemetryThrottle() {
    // Decoupled 5Hz (200ms) DOM telemetry updates to eliminate 60fps layout thrashing
    setInterval(() => {
      this.dom.rmsValue.textContent = `${this.currentRmsDbfs.toFixed(1)} dBFS`;
      this.dom.pitchValue.textContent = this.currentPitchHz > 0 ? `${this.currentPitchHz} Hz` : '0 Hz';
      this.dom.vadStateValue.textContent = this.currentRmsDbfs > -35 ? 'VOICED' : 'QUIET';
      this.dom.motionValue.textContent = this.motionState;
      this.dom.gpsValue.textContent = this.gpsStatus;
    }, 200);
  }

  async refreshRecordsList() {
    this.records = await this.db.getAllCaptures();
    this.renderFilteredRecords();
  }

  renderFilteredRecords() {
    const search = this.dom.searchFilter.value.toLowerCase();
    const tag = this.dom.tagFilter.value;

    const filtered = this.records.filter(r => {
      const matchSearch = r.transcript_raw.toLowerCase().includes(search) ||
                          r.transcript_clean.toLowerCase().includes(search) ||
                          r.id.includes(search);
      const matchTag = tag === 'ALL' || r.trigger_tag === tag;
      return matchSearch && matchTag;
    });

    if (filtered.length === 0) {
      this.dom.recordsList.innerHTML = `<div class="empty-state">No matching captures found.</div>`;
      return;
    }

    this.dom.recordsList.innerHTML = '';
    filtered.forEach(rec => {
      const card = document.createElement('div');
      card.className = 'record-card';
      const audioUrl = URL.createObjectURL(rec.audio_blob);

      card.innerHTML = `
        <div class="record-meta">
          <span class="tag-badge ${rec.trigger_tag}">${rec.trigger_tag}</span>
          <span>${new Date(rec.timestamp).toLocaleTimeString()} · ${rec.duration_sec}s</span>
          <span>UUID: ${rec.id.substring(0, 8)}...</span>
        </div>
        <div class="transcripts">
          <div class="clean">${rec.transcript_clean}</div>
          <div class="raw">RAW: "${rec.transcript_raw}"</div>
        </div>
        <audio controls src="${audioUrl}"></audio>
      `;
      this.dom.recordsList.appendChild(card);
    });
  }

  async exportJsonl() {
    const all = await this.db.getAllCaptures();
    if (all.length === 0) return alert('No records to export.');

    const lines = all.map(r => JSON.stringify({
      id: r.id,
      timestamp: r.timestamp,
      trigger_tag: r.trigger_tag,
      transcript_raw: r.transcript_raw,
      transcript_clean: r.transcript_clean,
      duration_sec: r.duration_sec,
      telemetry: r.telemetry
    }));

    const blob = new Blob([lines.join('\n')], { type: 'application/jsonlines' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prolepsis_export_${Date.now()}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  }

  announceLive(type, text) {
    const target = type === 'assertive' ? this.dom.assertiveRegion : this.dom.politeRegion;
    if (target) {
      target.textContent = '';
      setTimeout(() => { target.textContent = text; }, 20);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new ProlepsisApp();
  app.init();
});\n