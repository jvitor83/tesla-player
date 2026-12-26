import type { DemuxedAudioFrame } from './mpegTsDemuxer';

const INITIAL_LATENCY_BUFFER_SEC = 0.45;
const MAX_AUDIO_LEAD_SEC = 2.2;
const FALLBACK_BATCH_FRAMES = 8;
const MAX_CONSECUTIVE_DECODER_ERRORS = 5;

interface ClockAnchor {
  mediaPtsSec: number;
  audioCtxTime: number;
}

function bytesToHexKey(bytes: Uint8Array | undefined): string {
  if (!bytes || bytes.byteLength === 0) return '';
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Pure Web Audio + WebCodecs AudioDecoder engine for live/VOD IPTV playback in Tesla Drive Mode.
 * Uses ZERO <video> elements and supports routing GainNode output to an external
 * MediaStreamAudioDestinationNode -> <audio> bridge (for Chromium/Tesla MediaSession),
 * falling back to AudioContext.destination when no external destination is supplied.
 */
export class LiveAudioEngine {
  private getSharedContext?: () => AudioContext | null;
  private getOutputDestination?: (ctx: AudioContext) => AudioNode | null;
  private audioCtx: AudioContext | null = null;
  private ownsContext = true;
  private gainNode: GainNode | null = null;
  private decoder: AudioDecoder | null = null;
  private activeConfigKey = '';
  private webCodecsSupported: boolean | null = null;
  private configuring = false;
  private flushing = false;
  private consecutiveDecodeErrors = 0;

  private isMuted = false;
  private isPaused = false;
  private closed = false;
  private timelineEpoch = 0;

  private clockAnchor: ClockAnchor | null = null;
  private nextPlayTimeSec = 0;
  private webCodecsInFlightDurations: number[] = [];
  private fallbackInFlightDurationSec = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private fallbackBatch: DemuxedAudioFrame[] = [];
  private pendingFrames: DemuxedAudioFrame[] = [];

  constructor(
    getSharedContext?: () => AudioContext | null,
    getOutputDestination?: (ctx: AudioContext) => AudioNode | null
  ) {
    this.getSharedContext = getSharedContext;
    this.getOutputDestination = getOutputDestination;
  }

  private ensureContext(): AudioContext | null {
    if (this.closed || typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const shared = this.getSharedContext?.() ?? null;
      if (shared && shared.state !== 'closed') {
        this.audioCtx = shared;
        this.ownsContext = false;
      } else {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioContextClass) return null;
        this.audioCtx = new AudioContextClass();
        this.ownsContext = true;
      }
      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.isMuted ? 0 : 1;
      const externalDest = this.getOutputDestination?.(this.audioCtx) ?? null;
      if (externalDest && externalDest.context === this.audioCtx) {
        this.gainNode.connect(externalDest);
      } else {
        this.gainNode.connect(this.audioCtx.destination);
      }
    }
    return this.audioCtx;
  }

  public unlockFromGesture(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.isPaused && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setValueAtTime(
        muted ? 0 : 1,
        this.audioCtx.currentTime
      );
    }
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    const ctx = this.audioCtx;
    if (!ctx) return;
    if (paused && ctx.state === 'running') {
      ctx.suspend().catch(() => undefined);
    } else if (!paused && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
  }

  public isContextRunning(): boolean {
    const ctx = this.audioCtx ?? this.ensureContext();
    return Boolean(ctx && ctx.state === 'running');
  }

  public isRunning(): boolean {
    return Boolean(
      this.audioCtx &&
        this.audioCtx.state === 'running' &&
        this.clockAnchor !== null
    );
  }

  public getScheduledAheadSec(): number {
    if (!this.audioCtx || this.nextPlayTimeSec <= 0) return 0;
    return Math.max(0, this.nextPlayTimeSec - this.audioCtx.currentTime);
  }

  /**
   * Includes BOTH already-scheduled AudioBufferSourceNodes AND frames currently in-flight
   * inside async WebCodecs AudioDecoder / pending config queue so callers never over-drain.
   */
  public getBufferedAheadSec(): number {
    let pendingDur = 0;
    for (let i = 0; i < this.pendingFrames.length; i++) {
      pendingDur += this.pendingFrames[i].durationSec;
    }
    let wcInFlightDur = 0;
    if (
      this.decoder &&
      this.decoder.state === 'configured' &&
      this.decoder.decodeQueueSize > 0
    ) {
      for (let i = 0; i < this.webCodecsInFlightDurations.length; i++) {
        wcInFlightDur += this.webCodecsInFlightDurations[i];
      }
    } else if (this.webCodecsInFlightDurations.length > 0) {
      this.webCodecsInFlightDurations.length = 0;
    }
    return (
      this.getScheduledAheadSec() +
      wcInFlightDur +
      Math.max(0, this.fallbackInFlightDurationSec) +
      pendingDur
    );
  }

  /**
   * Returns current live media presentation time (in seconds, aligned to stream PTS)
   * driven by the Web Audio hardware clock, or null if audio is not actively playing.
   */
  public getCurrentMediaTimeSec(): number | null {
    if (!this.audioCtx || !this.clockAnchor) return null;
    if (this.audioCtx.state !== 'running') return null;
    const now = this.audioCtx.currentTime;
    // If scheduled audio ran dry > 350ms ago, signal underrun so video does not run indefinitely without audio
    if (this.nextPlayTimeSec > 0 && now > this.nextPlayTimeSec + 0.35) {
      return null;
    }
    return (
      this.clockAnchor.mediaPtsSec + (now - this.clockAnchor.audioCtxTime)
    );
  }

  public hasPendingWork(): boolean {
    if (this.closed) return false;
    if (this.configuring || this.flushing || this.pendingFrames.length > 0) {
      return true;
    }
    if (this.fallbackBatch.length > 0 || this.fallbackInFlightDurationSec > 0.01) {
      return true;
    }
    if (
      this.decoder &&
      this.decoder.state === 'configured' &&
      this.decoder.decodeQueueSize > 0
    ) {
      return true;
    }
    if (this.getScheduledAheadSec() > 0.02) {
      return true;
    }
    if (
      this.audioCtx &&
      this.audioCtx.state === 'running' &&
      this.activeSources.size > 0 &&
      this.nextPlayTimeSec > 0 &&
      this.audioCtx.currentTime < this.nextPlayTimeSec + 0.25
    ) {
      return true;
    }
    return false;
  }

  public flush(): void {
    if (this.closed) return;
    if (this.fallbackBatch.length > 0) {
      this.flushFallbackBatch();
    }
    if (
      this.decoder &&
      this.decoder.state === 'configured' &&
      !this.flushing
    ) {
      const epoch = this.timelineEpoch;
      this.flushing = true;
      void this.decoder
        .flush()
        .catch(() => undefined)
        .finally(() => {
          if (epoch === this.timelineEpoch) {
            this.flushing = false;
          }
        });
    }
  }

  public resetTimeline(): void {
    this.timelineEpoch += 1;
    this.flushing = false;
    this.stopScheduledSources();
    this.clockAnchor = null;
    this.nextPlayTimeSec = 0;
    this.webCodecsInFlightDurations = [];
    this.fallbackInFlightDurationSec = 0;
    this.fallbackBatch = [];
    this.pendingFrames = [];
    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // ignore
      }
      this.decoder = null;
      this.activeConfigKey = '';
      this.configuring = false;
    }
  }

  /**
   * Enqueues one encoded audio frame for decoding and playback.
   * Returns `false` if the AudioContext is suspended or the decoder is temporarily saturated
   * so the caller keeps the frame queued instead of dropping or scheduling it against a frozen clock.
   */
  public enqueue(frame: DemuxedAudioFrame): boolean {
    if (this.closed) return true;
    if (this.isPaused) return false;
    const ctx = this.ensureContext();
    if (!ctx) return true;

    if (ctx.state !== 'running') {
      ctx.resume().catch(() => undefined);
      return false;
    }

    if (this.getBufferedAheadSec() >= MAX_AUDIO_LEAD_SEC) {
      return false;
    }

    const configKey = `${frame.codec}:${frame.codecString}:${frame.sampleRate}:${frame.channels}:${bytesToHexKey(
      frame.description
    )}`;

    if (
      typeof window.AudioDecoder !== 'undefined' &&
      this.webCodecsSupported !== false
    ) {
      const decoderClosed =
        this.decoder !== null && this.decoder.state === 'closed';
      if (decoderClosed) {
        this.decoder = null;
        this.activeConfigKey = '';
        this.webCodecsInFlightDurations = [];
      }

      if (this.activeConfigKey !== configKey || !this.decoder) {
        if (this.pendingFrames.length >= 48) {
          return false;
        }
        this.pendingFrames.push(frame);
        if (!this.configuring) {
          void this.configureWebCodecsDecoder(frame, configKey);
        }
        return true;
      }

      return this.decodeViaWebCodecs(frame);
    }

    // Fallback: batch ADTS/MP3 frames and decode via AudioContext.decodeAudioData
    this.enqueueFallbackBatch(frame);
    return true;
  }

  private async configureWebCodecsDecoder(
    sampleFrame: DemuxedAudioFrame,
    configKey: string
  ): Promise<void> {
    this.configuring = true;
    const epoch = this.timelineEpoch;
    try {
      let config: AudioDecoderConfig = {
        codec: sampleFrame.codecString,
        sampleRate: sampleFrame.sampleRate,
        numberOfChannels: sampleFrame.channels,
        ...(sampleFrame.description
          ? { description: sampleFrame.description }
          : {}),
      };

      let support = await window.AudioDecoder.isConfigSupported(config);
      if (this.closed || epoch !== this.timelineEpoch) return;

      // Retry with standard AAC-LC codec identifier when container uses mp4a.40.5 / mp4a.40.29 with esds description
      if (
        !support.supported &&
        sampleFrame.codec === 'aac' &&
        sampleFrame.codecString !== 'mp4a.40.2'
      ) {
        const altConfig: AudioDecoderConfig = {
          ...config,
          codec: 'mp4a.40.2',
        };
        const altSupport = await window.AudioDecoder.isConfigSupported(altConfig);
        if (this.closed || epoch !== this.timelineEpoch) return;
        if (altSupport.supported) {
          config = altConfig;
          support = altSupport;
        }
      }

      if (!support.supported) {
        this.webCodecsSupported = false;
        const queued = this.pendingFrames.splice(0);
        for (const f of queued) {
          this.enqueueFallbackBatch(f);
        }
        return;
      }

      if (this.decoder) {
        try {
          this.decoder.close();
        } catch {
          // ignore
        }
        this.decoder = null;
      }
      this.webCodecsInFlightDurations = [];

      const decoder = new window.AudioDecoder({
        output: (audioData) => {
          if (this.closed || epoch !== this.timelineEpoch) {
            try {
              audioData.close();
            } catch {
              // ignore
            }
            return;
          }
          this.consecutiveDecodeErrors = 0;
          this.handleDecodedAudioData(audioData);
        },
        error: () => {
          if (epoch !== this.timelineEpoch) return;
          // Recover from single corrupted live MPEG-TS audio packets by re-creating AudioDecoder
          // instead of permanently abandoning WebCodecs.
          this.consecutiveDecodeErrors += 1;
          this.webCodecsInFlightDurations = [];
          this.decoder = null;
          this.activeConfigKey = '';
          if (this.consecutiveDecodeErrors >= MAX_CONSECUTIVE_DECODER_ERRORS) {
            this.webCodecsSupported = false;
          }
        },
      });
      decoder.configure(config);
      this.decoder = decoder;
      this.activeConfigKey = configKey;
      this.webCodecsSupported = true;

      const queued = this.pendingFrames.splice(0);
      for (const f of queued) {
        if (!this.decodeViaWebCodecs(f)) {
          this.pendingFrames.push(f);
        }
      }
    } catch {
      if (epoch !== this.timelineEpoch) return;
      this.webCodecsSupported = false;
      const queued = this.pendingFrames.splice(0);
      for (const f of queued) {
        this.enqueueFallbackBatch(f);
      }
    } finally {
      this.configuring = false;
    }
  }

  private decodeViaWebCodecs(frame: DemuxedAudioFrame): boolean {
    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return false;
    if (decoder.decodeQueueSize >= 24) return false;

    try {
      const chunk = new EncodedAudioChunk({
        type: 'key',
        timestamp: Math.round(frame.ptsSec * 1_000_000),
        duration: Math.round(frame.durationSec * 1_000_000),
        data: frame.data,
      });
      this.webCodecsInFlightDurations.push(frame.durationSec);
      decoder.decode(chunk);
      return true;
    } catch {
      // Malformed frame; consume so queue doesn't stall forever on one bad frame
      return true;
    }
  }

  private handleDecodedAudioData(audioData: AudioData): void {
    try {
      if (this.webCodecsInFlightDurations.length > 0) {
        this.webCodecsInFlightDurations.shift();
      }
      if (this.decoder && this.decoder.decodeQueueSize === 0) {
        this.webCodecsInFlightDurations.length = 0;
      }

      const ctx = this.audioCtx;
      if (this.closed || !ctx || !this.gainNode || ctx.state !== 'running') {
        return;
      }

      const numFrames = audioData.numberOfFrames;
      const numChannels = Math.max(1, audioData.numberOfChannels);
      const sampleRate = audioData.sampleRate;
      if (numFrames <= 0 || sampleRate <= 0) return;

      const audioBuffer = ctx.createBuffer(numChannels, numFrames, sampleRate);
      const isPlanar = (audioData.format || '').includes('planar');

      if (isPlanar) {
        for (let ch = 0; ch < numChannels; ch++) {
          const chData = new Float32Array(numFrames);
          try {
            audioData.copyTo(chData, {
              planeIndex: ch,
              format: 'f32-planar',
            });
          } catch {
            audioData.copyTo(chData, { planeIndex: ch });
          }
          audioBuffer.copyToChannel(chData, ch);
        }
      } else {
        let converted = true;
        for (let ch = 0; ch < numChannels; ch++) {
          const chData = new Float32Array(numFrames);
          try {
            audioData.copyTo(chData, {
              planeIndex: ch,
              format: 'f32-planar',
            });
            audioBuffer.copyToChannel(chData, ch);
          } catch {
            converted = false;
            break;
          }
        }
        if (!converted) {
          const interleaved = new Float32Array(numFrames * numChannels);
          audioData.copyTo(interleaved, { planeIndex: 0, format: 'f32' });
          for (let ch = 0; ch < numChannels; ch++) {
            const chData = new Float32Array(numFrames);
            for (let i = 0; i < numFrames; i++) {
              chData[i] = interleaved[i * numChannels + ch];
            }
            audioBuffer.copyToChannel(chData, ch);
          }
        }
      }

      const ptsSec = audioData.timestamp / 1_000_000;
      this.scheduleAudioBuffer(audioBuffer, ptsSec);
    } catch {
      // ignore transient decode error
    } finally {
      try {
        audioData.close();
      } catch {
        // ignore
      }
    }
  }

  private enqueueFallbackBatch(frame: DemuxedAudioFrame): void {
    this.fallbackBatch.push(frame);
    if (this.fallbackBatch.length < FALLBACK_BATCH_FRAMES) return;
    this.flushFallbackBatch();
  }

  private flushFallbackBatch(): void {
    if (this.fallbackBatch.length === 0) return;
    const batch = this.fallbackBatch.splice(0);
    const firstPtsSec = batch[0].ptsSec;
    let totalLen = 0;
    let totalDur = 0;
    for (const f of batch) {
      totalLen += f.rawFrame.byteLength;
      totalDur += f.durationSec;
    }
    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const f of batch) {
      combined.set(f.rawFrame, offset);
      offset += f.rawFrame.byteLength;
    }

    const ctx = this.audioCtx;
    if (!ctx || this.closed || ctx.state !== 'running') return;
    const epoch = this.timelineEpoch;
    this.fallbackInFlightDurationSec += totalDur;
    ctx
      .decodeAudioData(combined.buffer.slice(0))
      .then((audioBuffer) => {
        if (epoch === this.timelineEpoch) {
          this.fallbackInFlightDurationSec = Math.max(
            0,
            this.fallbackInFlightDurationSec - totalDur
          );
          if (!this.closed && this.audioCtx?.state === 'running') {
            this.scheduleAudioBuffer(audioBuffer, firstPtsSec);
          }
        }
      })
      .catch(() => {
        if (epoch === this.timelineEpoch) {
          this.fallbackInFlightDurationSec = Math.max(
            0,
            this.fallbackInFlightDurationSec - totalDur
          );
        }
      });
  }

  private scheduleAudioBuffer(audioBuffer: AudioBuffer, ptsSec: number): void {
    const ctx = this.audioCtx;
    const gain = this.gainNode;
    if (!ctx || !gain || this.closed || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    let startAt: number;

    if (!this.clockAnchor || this.nextPlayTimeSec < now + 0.01) {
      // Initial startup or recovery from a genuine audio buffer underrun
      startAt = now + (this.clockAnchor ? 0.22 : INITIAL_LATENCY_BUFFER_SEC);
      this.clockAnchor = {
        mediaPtsSec: ptsSec,
        audioCtxTime: startAt,
      };
    } else {
      const targetAt =
        this.clockAnchor.audioCtxTime + (ptsSec - this.clockAnchor.mediaPtsSec);
      const drift = targetAt - this.nextPlayTimeSec;

      if (Math.abs(drift) > 2.0) {
        // Major stream PTS discontinuity: flush stale queued audio and re-anchor cleanly
        this.stopScheduledSources();
        startAt = now + 0.25;
        this.clockAnchor = {
          mediaPtsSec: ptsSec,
          audioCtxTime: startAt,
        };
      } else if (drift > 0.12) {
        // Stream skipped/lost audio packets: leave an honest silence gap so A/V stays locked
        startAt = Math.max(now + 0.02, targetAt);
      } else if (drift < -0.12) {
        // Frame arrived significantly behind scheduled audio (e.g. duplicate/overlap): drop cleanly
        return;
      } else {
        // Normal gapless playback (within ±120ms): keep zero-click continuity and smoothly absorb skew
        startAt = this.nextPlayTimeSec;
        if (Math.abs(drift) > 0.015) {
          this.clockAnchor.audioCtxTime -= drift * 0.04;
        }
      }
    }

    if (startAt - now > MAX_AUDIO_LEAD_SEC + 2.0) {
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gain);
    source.onended = () => {
      this.activeSources.delete(source);
    };
    this.activeSources.add(source);
    source.start(startAt);
    this.nextPlayTimeSec = startAt + audioBuffer.duration;
  }

  private stopScheduledSources(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
  }

  public dispose(): void {
    this.closed = true;
    this.timelineEpoch += 1;
    this.stopScheduledSources();
    this.clockAnchor = null;
    this.webCodecsInFlightDurations = [];
    this.fallbackInFlightDurationSec = 0;
    this.pendingFrames = [];
    this.fallbackBatch = [];

    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // ignore
      }
      this.decoder = null;
    }

    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // ignore
      }
      this.gainNode = null;
    }

    if (this.audioCtx) {
      if (this.ownsContext) {
        try {
          void this.audioCtx.close();
        } catch {
          // ignore
        }
      }
      this.audioCtx = null;
    }
  }
}
