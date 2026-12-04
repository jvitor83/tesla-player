import type { DemuxedAudioFrame } from './mpegTsDemuxer';

const INITIAL_LATENCY_BUFFER_SEC = 0.5;
const MAX_AUDIO_LEAD_SEC = 2.5;
const FALLBACK_BATCH_FRAMES = 10;

interface ClockAnchor {
  mediaPtsSec: number;
  audioCtxTime: number;
}

/**
 * Pure Web Audio + WebCodecs AudioDecoder engine for live IPTV playback in Tesla Drive Mode.
 * Uses ZERO <video> and ZERO <audio> elements, providing a monotonic AudioContext master clock.
 */
export class LiveAudioEngine {
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private decoder: AudioDecoder | null = null;
  private activeConfigKey = '';
  private webCodecsSupported: boolean | null = null;
  private configuring = false;

  private isMuted = false;
  private isPaused = false;
  private closed = false;

  private clockAnchor: ClockAnchor | null = null;
  private nextPlayTimeSec = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private fallbackBatch: DemuxedAudioFrame[] = [];
  private pendingFrames: DemuxedAudioFrame[] = [];

  private ensureContext(): AudioContext | null {
    if (this.closed || typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextClass) return null;
      this.audioCtx = new AudioContextClass();
      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.isMuted ? 0 : 1;
      this.gainNode.connect(this.audioCtx.destination);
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

  public isRunning(): boolean {
    return Boolean(
      this.audioCtx &&
        this.audioCtx.state === 'running' &&
        this.clockAnchor !== null
    );
  }

  public getBufferedAheadSec(): number {
    if (!this.audioCtx || this.nextPlayTimeSec <= 0) return 0;
    return Math.max(0, this.nextPlayTimeSec - this.audioCtx.currentTime);
  }

  /**
   * Returns current live media presentation time (in seconds, aligned to stream PTS)
   * driven by the Web Audio hardware clock, or null if audio has not started yet.
   */
  public getCurrentMediaTimeSec(): number | null {
    if (!this.audioCtx || !this.clockAnchor) return null;
    if (this.audioCtx.state !== 'running') return null;
    const now = this.audioCtx.currentTime;
    // If audio is severely starved (> 0.6s past last scheduled sample), let fallback clock take over
    if (this.nextPlayTimeSec > 0 && now > this.nextPlayTimeSec + 0.6) {
      return null;
    }
    return (
      this.clockAnchor.mediaPtsSec + (now - this.clockAnchor.audioCtxTime)
    );
  }

  public resetTimeline(): void {
    this.stopScheduledSources();
    this.clockAnchor = null;
    this.nextPlayTimeSec = 0;
    this.fallbackBatch = [];
    this.pendingFrames = [];
  }

  public enqueue(frame: DemuxedAudioFrame): void {
    if (this.closed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (!this.isPaused && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }

    // Drop oldest queued frames if AudioContext already has plenty scheduled ahead
    if (this.getBufferedAheadSec() > MAX_AUDIO_LEAD_SEC) {
      return;
    }

    const configKey = `${frame.codec}:${frame.codecString}:${frame.sampleRate}:${frame.channels}`;

    if (
      typeof window.AudioDecoder !== 'undefined' &&
      this.webCodecsSupported !== false
    ) {
      if (this.activeConfigKey !== configKey || !this.decoder) {
        this.pendingFrames.push(frame);
        if (this.pendingFrames.length > 60) {
          this.pendingFrames.splice(0, this.pendingFrames.length - 60);
        }
        if (!this.configuring) {
          void this.configureWebCodecsDecoder(frame, configKey);
        }
        return;
      }

      this.decodeViaWebCodecs(frame);
      return;
    }

    // Fallback: batch ADTS/MP3 frames and decode via AudioContext.decodeAudioData
    this.enqueueFallbackBatch(frame);
  }

  private async configureWebCodecsDecoder(
    sampleFrame: DemuxedAudioFrame,
    configKey: string
  ): Promise<void> {
    this.configuring = true;
    try {
      const config: AudioDecoderConfig = {
        codec: sampleFrame.codecString,
        sampleRate: sampleFrame.sampleRate,
        numberOfChannels: sampleFrame.channels,
        ...(sampleFrame.description
          ? { description: sampleFrame.description }
          : {}),
      };

      const support = await window.AudioDecoder.isConfigSupported(config);
      if (this.closed) return;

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

      const decoder = new window.AudioDecoder({
        output: (audioData) => {
          this.handleDecodedAudioData(audioData);
        },
        error: () => {
          // Fallback cleanly if hardware/software AudioDecoder fails mid-stream
          this.webCodecsSupported = false;
        },
      });
      decoder.configure(config);
      this.decoder = decoder;
      this.activeConfigKey = configKey;
      this.webCodecsSupported = true;

      const queued = this.pendingFrames.splice(0);
      for (const f of queued) {
        this.decodeViaWebCodecs(f);
      }
    } catch {
      this.webCodecsSupported = false;
      const queued = this.pendingFrames.splice(0);
      for (const f of queued) {
        this.enqueueFallbackBatch(f);
      }
    } finally {
      this.configuring = false;
    }
  }

  private decodeViaWebCodecs(frame: DemuxedAudioFrame): void {
    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return;
    if (decoder.decodeQueueSize > 40) return;

    try {
      const chunk = new EncodedAudioChunk({
        type: 'key',
        timestamp: Math.round(frame.ptsSec * 1_000_000),
        duration: Math.round(frame.durationSec * 1_000_000),
        data: frame.data,
      });
      decoder.decode(chunk);
    } catch {
      // ignore corrupted frame
    }
  }

  private handleDecodedAudioData(audioData: AudioData): void {
    try {
      const ctx = this.audioCtx;
      if (this.closed || !ctx || !this.gainNode) return;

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
        // Interleaved AudioData -> try format conversion first, else manual deinterleave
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

    const batch = this.fallbackBatch.splice(0);
    const firstPtsSec = batch[0].ptsSec;
    let totalLen = 0;
    for (const f of batch) totalLen += f.rawFrame.byteLength;
    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const f of batch) {
      combined.set(f.rawFrame, offset);
      offset += f.rawFrame.byteLength;
    }

    const ctx = this.audioCtx;
    if (!ctx || this.closed) return;
    ctx
      .decodeAudioData(combined.buffer.slice(0))
      .then((audioBuffer) => {
        if (!this.closed) {
          this.scheduleAudioBuffer(audioBuffer, firstPtsSec);
        }
      })
      .catch(() => {
        // ignore malformed fallback chunk
      });
  }

  private scheduleAudioBuffer(audioBuffer: AudioBuffer, ptsSec: number): void {
    const ctx = this.audioCtx;
    const gain = this.gainNode;
    if (!ctx || !gain || this.closed) return;

    const now = ctx.currentTime;
    let startAt: number;

    if (!this.clockAnchor || this.nextPlayTimeSec < now + 0.015) {
      // First audio packet or recovery from buffer underrun
      startAt = now + (this.clockAnchor ? 0.14 : INITIAL_LATENCY_BUFFER_SEC);
      this.clockAnchor = {
        mediaPtsSec: ptsSec,
        audioCtxTime: startAt,
      };
    } else {
      startAt = this.nextPlayTimeSec;
      const expectedAt =
        this.clockAnchor.audioCtxTime + (ptsSec - this.clockAnchor.mediaPtsSec);
      // Keep audio gapless while re-aligning video anchor if stream had a PTS jump
      if (Math.abs(expectedAt - startAt) > 0.25) {
        this.clockAnchor = {
          mediaPtsSec: ptsSec,
          audioCtxTime: startAt,
        };
      }
    }

    // Avoid scheduling excessively far into the future
    if (startAt - now > MAX_AUDIO_LEAD_SEC + 1.0) {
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
    this.stopScheduledSources();
    this.clockAnchor = null;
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

    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
      this.gainNode = null;
    }
  }
}
