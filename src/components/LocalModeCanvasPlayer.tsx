import {
  useEffect,
  useRef,
  useState,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { createFile, MP4BoxBuffer, DataStream, Endianness } from 'mp4box';
import { RefreshCw } from 'lucide-react';
import {
  resolveCorsStreamsForVideo,
  describeStreamResolutionError,
  getStreamForYouTubeVideoId,
  getSavedCloudflareWorkerUrl,
} from '../services/corsStreamResolver';
import { WebGLYuvRenderer } from '../utils/webglYuvRenderer';
import {
  activateWebAudioKeepAlive,
  suspendWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import { t, useI18n } from '../i18n';

const AV_SYNC_WATCHDOG_MS = 3_000;
const AV_MAX_DRIFT_SEC = 0.35;
const LOAD_RETRY_DELAY_MS = 1_000;
const BUFFER_AHEAD_PAUSE_SEC = 55;
const MAX_RETAINED_SAMPLES = 2400;
const KEEP_BEHIND_SEC = 25;
const MAX_LOAD_ATTEMPTS = 3;
const MAX_INIT_CAPTURE_BYTES = 262_144;
const PLAYBACK_STALL_TIMEOUT_MS = 5_000;
const INITIAL_BUFFER_STALL_TIMEOUT_MS = 12_000;
const PLAYBACK_STALL_CHECK_INTERVAL_MS = 250;
const STALL_RECOVERY_PAUSE_MS = 150;
const MAX_CONSECUTIVE_STALL_RECOVERIES = 3;
const STALL_PROGRESS_EPSILON_SEC = 0.25;

type LoadRetryPhase = 'idle' | 'retrying' | 'skipping' | 'exhausted';

export interface CanvasPlayerHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (targetSeconds: number) => void;
  toggleMute: () => void;
  resync: () => void;
}

interface LocalModeCanvasPlayerProps {
  videoId: string;
  videoTitle: string;
  initialStartSeconds?: number;
  resumeKey?: number;
  isPlaying: boolean;
  isMuted: boolean;
  loopCurrentVideo: boolean;
  canSkipOnLoadError?: boolean;
  onPlayStateChange: (playing: boolean) => void;
  onMuteStateChange: (muted: boolean) => void;
  onTimeUpdate?: (currentTimeSec: number, durationSec: number) => void;
  onBufferUpdate?: (bufferedStartSec: number, bufferedEndSec: number) => void;
  onSeekingStateChange?: (isSeeking: boolean) => void;
  onEnded: () => void;
  onLoadFailedSkip?: () => boolean;
}

interface ExtractedVideoSample {
  ptsSec: number;
  ctsSec: number;
  durationSec: number;
  isSync: boolean;
  avccData: Uint8Array;
  nalus: Uint8Array[];
}

interface SidxSegment {
  startSec: number;
  endSec: number;
  byteStart: number;
  byteSize: number;
}

interface ActiveMp4Session {
  sessionId: number;
  mp4Url: string;
  audioSourceUrl: string;
  mp4boxfile: ReturnType<typeof createFile>;
  videoTrackId: number;
  isFragmented: boolean;
  initSegmentBytes: Uint8Array | null;
  initByteChunks: Uint8Array[];
  initBytesCollected: number;
  sidxSegments: SidxSegment[];
  recreateFragmentedMp4Box: () => ReturnType<typeof createFile> | null;
  rangeAbortController: AbortController | null;
  rangeSeq: number;
  decoderReady: boolean;
  finalizeRangeSeek: () => void;
}

interface WorkerPictureReadyMessage {
  type: 'pictureReady' | 'decoderReady';
  width?: number;
  height?: number;
  renderStateId?: number;
  data?: ArrayBuffer;
}

function formatResumeTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function prependAnnexBStartCode(nalu: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + nalu.byteLength);
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  out[3] = 1;
  out.set(nalu, 4);
  return out;
}

function getH264NaluType(rawNalu: Uint8Array): number {
  return rawNalu.byteLength > 0 ? rawNalu[0] & 0x1f : 0;
}

function isH264IdrNalu(rawNalu: Uint8Array): boolean {
  return getH264NaluType(rawNalu) === 5;
}

function writeBoxPayload(
  box?: { write?: (ds: InstanceType<typeof DataStream>) => void } | null
): Uint8Array | null {
  if (!box || typeof box.write !== 'function') return null;
  try {
    const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
    box.write(ds);
    const pos =
      typeof ds.getPosition === 'function'
        ? ds.getPosition()
        : ds.buffer.byteLength;
    const len = typeof pos === 'number' && pos > 0 ? pos : ds.buffer.byteLength;
    if (ds.buffer && len > 8 && len <= ds.buffer.byteLength) {
      return new Uint8Array(ds.buffer.slice(8, len));
    }
  } catch {
    // ignore malformed box
  }
  return null;
}

function extractSidxSegments(
  mp4boxfile: ReturnType<typeof createFile>
): { baseOffset: number; segments: SidxSegment[] } | null {
  const sidx = (
    mp4boxfile as unknown as {
      sidx?: {
        start?: number;
        size?: number;
        first_offset?: number;
        timescale?: number;
        earliest_presentation_time?: number;
        references?: Array<{
          referenced_size?: number;
          subsegment_duration?: number;
        }>;
      };
    }
  ).sidx;
  if (
    !sidx ||
    !Array.isArray(sidx.references) ||
    sidx.references.length === 0 ||
    typeof sidx.start !== 'number' ||
    typeof sidx.size !== 'number'
  ) {
    return null;
  }
  const baseOffset = sidx.start + sidx.size + (sidx.first_offset || 0);
  if (!Number.isFinite(baseOffset) || baseOffset <= 0) {
    return null;
  }
  const timescale = sidx.timescale || 1;
  let curTime = (sidx.earliest_presentation_time || 0) / timescale;
  let curByte = baseOffset;
  const segments: SidxSegment[] = [];
  for (const ref of sidx.references) {
    const byteSize = ref.referenced_size || 0;
    const durSec = (ref.subsegment_duration || 0) / timescale;
    if (byteSize > 0) {
      segments.push({
        startSec: curTime,
        endSec: curTime + durSec,
        byteStart: curByte,
        byteSize,
      });
    }
    curTime += durSec;
    curByte += byteSize;
  }
  return segments.length > 0 ? { baseOffset, segments } : null;
}

function sliceCapturedInitBytes(
  chunks: Uint8Array[],
  targetLength: number
): Uint8Array | null {
  if (targetLength <= 0) return null;
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  if (total < targetLength) return null;
  const out = new Uint8Array(targetLength);
  let written = 0;
  for (const c of chunks) {
    if (written >= targetLength) break;
    const take = Math.min(c.byteLength, targetLength - written);
    out.set(c.subarray(0, take), written);
    written += take;
  }
  return out;
}

function isVideoBehindAudio(
  samples: ExtractedVideoSample[],
  nextSampleIdx: number,
  mediaSec: number,
  thresholdSec: number
): boolean {
  if (nextSampleIdx < 0 || nextSampleIdx >= samples.length) {
    return false;
  }
  return mediaSec - samples[nextSampleIdx].ptsSec > thresholdSec;
}

function buildSoftwareFallbackWebCodecsConfig(
  cfg: VideoDecoderConfig,
  stripDimensions = false
): VideoDecoderConfig {
  const next: VideoDecoderConfig = {
    codec: cfg.codec,
    hardwareAcceleration: 'prefer-software',
  };
  if (cfg.description) {
    next.description = cfg.description;
  }
  if (!stripDimensions) {
    if (cfg.codedWidth) next.codedWidth = cfg.codedWidth;
    if (cfg.codedHeight) next.codedHeight = cfg.codedHeight;
  }
  return next;
}

async function findSupportedWebCodecsConfig(
  codec: string,
  width: number,
  height: number,
  description: Uint8Array | null,
  isAvc: boolean
): Promise<VideoDecoderConfig | null> {
  if (typeof window.VideoDecoder === 'undefined') return null;

  const candidates: VideoDecoderConfig[] = [];
  if (description) {
    candidates.push(
      {
        codec,
        codedWidth: width,
        codedHeight: height,
        description,
        optimizeForLatency: true,
      },
      { codec, codedWidth: width, codedHeight: height, description },
      {
        codec,
        codedWidth: width,
        codedHeight: height,
        description,
        hardwareAcceleration: 'prefer-software',
        optimizeForLatency: true,
      },
      {
        codec,
        codedWidth: width,
        codedHeight: height,
        description,
        hardwareAcceleration: 'prefer-software',
      }
    );
    if (!isAvc) {
      candidates.push(
        {
          codec,
          codedWidth: width,
          codedHeight: height,
          optimizeForLatency: true,
        },
        { codec, codedWidth: width, codedHeight: height },
        {
          codec,
          codedWidth: width,
          codedHeight: height,
          hardwareAcceleration: 'prefer-software',
        }
      );
    } else {
      candidates.push(
        { codec, description, optimizeForLatency: true },
        { codec, description },
        { codec, description, hardwareAcceleration: 'prefer-software' }
      );
    }
  } else if (!isAvc) {
    candidates.push(
      {
        codec,
        codedWidth: width,
        codedHeight: height,
        optimizeForLatency: true,
      },
      { codec, codedWidth: width, codedHeight: height },
      {
        codec,
        codedWidth: width,
        codedHeight: height,
        hardwareAcceleration: 'prefer-software',
      },
      { codec }
    );
  } else {
    return null;
  }

  for (const cfg of candidates) {
    try {
      const support = await window.VideoDecoder.isConfigSupported(cfg);
      if (support.supported) {
        return cfg;
      }
    } catch {
      // try next config
    }
  }
  return null;
}

function parseContentRangeStart(
  header: string | null,
  fallbackOffset: number
): number {
  if (!header) return fallbackOffset;
  const match = header.match(/bytes\s+(\d+)-/i);
  if (!match) return fallbackOffset;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallbackOffset;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const LocalModeCanvasPlayer = forwardRef<
  CanvasPlayerHandle,
  LocalModeCanvasPlayerProps
>(
  (
    {
      videoId,
      videoTitle,
      initialStartSeconds = 0,
      resumeKey = 0,
      isPlaying,
      isMuted,
      loopCurrentVideo,
      canSkipOnLoadError = false,
      onPlayStateChange,
      onMuteStateChange,
      onTimeUpdate,
      onBufferUpdate,
      onSeekingStateChange,
      onEnded,
      onLoadFailedSkip,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const webglRendererRef = useRef<WebGLYuvRenderer | null>(null);

    const workerRef = useRef<Worker | null>(null);
    const workerReadyRef = useRef<boolean>(false);
    const renderStateIdRef = useRef<number>(1);
    const webCodecsDecoderRef = useRef<VideoDecoder | null>(null);
    const webCodecsConfigRef = useRef<VideoDecoderConfig | null>(null);
    const webCodecsNeedsKeyFrameRef = useRef<boolean>(true);
    const webCodecsRecoveryCountRef = useRef<number>(0);
    const webCodecsFallbackStageRef = useRef<number>(0);
    const usingWebCodecsRef = useRef<boolean>(false);

    const samplesRef = useRef<ExtractedVideoSample[]>([]);
    const isStreamCompleteRef = useRef<boolean>(false);
    const firstPtsOffsetRef = useRef<number | null>(null);
    const spsAnnexBRef = useRef<Uint8Array[]>([]);
    const ppsAnnexBRef = useRef<Uint8Array[]>([]);
    const currentSampleIdxRef = useRef<number>(0);
    const displaySizeRef = useRef<{ width: number; height: number }>({
      width: 640,
      height: 360,
    });
    const clockStartRef = useRef<number>(0);
    const pausedMediaTimeRef = useRef<number>(0);
    const durationSecRef = useRef<number>(0);
    const lastEmittedSecRef = useRef<number>(-1);
    const lastEmittedDurRef = useRef<number>(-1);
    const decodedCountRef = useRef<number>(0);
    const loadSessionIdRef = useRef<number>(0);
    const retryTimerRef = useRef<number | null>(null);
    const retryCountRef = useRef<number>(0);
    const stallRecoveryResumeTimerRef = useRef<number | null>(null);
    const stallRecoveryCountRef = useRef<number>(0);
    const lastProgressMediaSecRef = useRef<number>(-1);
    const lastProgressWallMsRef = useRef<number>(0);
    const isResolvingStreamRef = useRef<boolean>(false);
    const fetchAbortControllerRef = useRef<AbortController | null>(null);

    const { t: tr } = useI18n();
    const [statusText, setStatusText] = useState<string>(() =>
      t('localPlayer.init')
    );
    const [streamError, setStreamError] = useState<string | null>(null);
    const streamErrorRef = useRef<string | null>(null);
    const [isBufferingStream, setIsBufferingStream] = useState<boolean>(false);
    const [retryAttempt, setRetryAttempt] = useState<number>(0);
    const [retryPhase, setRetryPhase] = useState<LoadRetryPhase>('idle');

    const clearRetryTimer = useCallback(() => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    }, []);

    const clearStallRecoveryTimer = useCallback(() => {
      if (stallRecoveryResumeTimerRef.current !== null) {
        window.clearTimeout(stallRecoveryResumeTimerRef.current);
        stallRecoveryResumeTimerRef.current = null;
      }
    }, []);

    const resetStallProgressClock = useCallback(
      (mediaSec: number, options?: { resetRecoveryCount?: boolean }) => {
        lastProgressMediaSecRef.current = Number.isFinite(mediaSec)
          ? Math.max(0, mediaSec)
          : 0;
        lastProgressWallMsRef.current = performance.now();
        if (options?.resetRecoveryCount) {
          stallRecoveryCountRef.current = 0;
        }
      },
      []
    );

    const recordPlaybackProgress = useCallback((mediaSec: number) => {
      if (!Number.isFinite(mediaSec) || mediaSec < 0) return;
      if (
        lastProgressMediaSecRef.current < 0 ||
        mediaSec >= lastProgressMediaSecRef.current + STALL_PROGRESS_EPSILON_SEC
      ) {
        lastProgressMediaSecRef.current = mediaSec;
        lastProgressWallMsRef.current = performance.now();
        stallRecoveryCountRef.current = 0;
      }
    }, []);

    const isPlayingRef = useRef<boolean>(isPlaying);
    const isMutedRef = useRef<boolean>(isMuted);
    const loopCurrentVideoRef = useRef<boolean>(loopCurrentVideo);
    const canSkipOnLoadErrorRef = useRef<boolean>(canSkipOnLoadError);
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    const onMuteStateChangeRef = useRef(onMuteStateChange);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onBufferUpdateRef = useRef(onBufferUpdate);
    const onSeekingStateChangeRef = useRef(onSeekingStateChange);
    const onEndedRef = useRef(onEnded);
    const onLoadFailedSkipRef = useRef(onLoadFailedSkip);
    const videoTitleRef = useRef(videoTitle);
    const initialStartSecondsRef = useRef<number>(initialStartSeconds);
    const pendingInitialSeekRef = useRef<number | null>(null);
    const pendingRangeSeekTargetRef = useRef<number | null>(null);
    const activeMp4SessionRef = useRef<ActiveMp4Session | null>(null);
    const lastEmittedBufStartRef = useRef<number>(-1);
    const lastEmittedBufEndRef = useRef<number>(-1);
    const audioAutoplayBlockedRef = useRef<boolean>(false);
    const audioPlayInFlightRef = useRef<boolean>(false);
    const audioPlaySeqRef = useRef<number>(0);
    const lastGestureAudioUnlockAtRef = useRef<number>(0);
    const audioFailedRef = useRef<boolean>(false);
    const audioErrorRetryCountRef = useRef<number>(0);
    const desiredAudioSeekRef = useRef<number | null>(null);
    const activeAudioUrlRef = useRef<string>('');
    const fallbackAudioUrlRef = useRef<string>('');
    const userInitiatedPauseRef = useRef<boolean>(false);
    const hasAudioStartedInSessionRef = useRef<boolean>(false);
    const syncVideoOnlyToSecondsRef = useRef<(targetSec: number) => number>(
      () => 0
    );
    const scheduleLoadRetryRef = useRef<
      ((errorMessage: string, statusMessage?: string) => void) | null
    >(null);
    const startVideoSessionRef = useRef<
      (options?: {
        isRetry?: boolean;
        forceRefresh?: boolean;
        isStallRecovery?: boolean;
        resumeAtSeconds?: number;
      }) => Promise<void>
    >(async () => undefined);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
      isMutedRef.current = isMuted;
      loopCurrentVideoRef.current = loopCurrentVideo;
      canSkipOnLoadErrorRef.current = canSkipOnLoadError;
      onPlayStateChangeRef.current = onPlayStateChange;
      onMuteStateChangeRef.current = onMuteStateChange;
      onTimeUpdateRef.current = onTimeUpdate;
      onBufferUpdateRef.current = onBufferUpdate;
      onSeekingStateChangeRef.current = onSeekingStateChange;
      onEndedRef.current = onEnded;
      onLoadFailedSkipRef.current = onLoadFailedSkip;
      videoTitleRef.current = videoTitle;
      initialStartSecondsRef.current = initialStartSeconds;
      streamErrorRef.current = streamError;
    }, [
      isPlaying,
      isMuted,
      loopCurrentVideo,
      canSkipOnLoadError,
      onPlayStateChange,
      onMuteStateChange,
      onTimeUpdate,
      onBufferUpdate,
      onSeekingStateChange,
      onEnded,
      onLoadFailedSkip,
      videoTitle,
      initialStartSeconds,
      streamError,
    ]);

    const emitTimeUpdate = useCallback(
      (currentSec: number, durationSec?: number) => {
        if (typeof durationSec === 'number') {
          durationSecRef.current = Math.max(0, durationSec);
        }
        const curFloor = Math.max(0, Math.floor(currentSec));
        const durFloor = Math.max(0, Math.floor(durationSecRef.current));
        if (
          curFloor !== lastEmittedSecRef.current ||
          durFloor !== lastEmittedDurRef.current
        ) {
          lastEmittedSecRef.current = curFloor;
          lastEmittedDurRef.current = durFloor;
          onTimeUpdateRef.current?.(curFloor, durFloor);
        }
      },
      []
    );

    const emitBufferUpdate = useCallback(() => {
      const samples = samplesRef.current;
      let startSec = 0;
      let endSec = 0;
      if (samples.length > 0) {
        startSec = Math.max(0, Math.floor(samples[0].ptsSec));
        const last = samples[samples.length - 1];
        const rawEnd = last.ptsSec + last.durationSec;
        const clampedEnd =
          durationSecRef.current > 0
            ? Math.min(rawEnd, durationSecRef.current)
            : rawEnd;
        endSec = Math.max(startSec, Math.ceil(clampedEnd));
      }
      if (
        startSec !== lastEmittedBufStartRef.current ||
        endSec !== lastEmittedBufEndRef.current
      ) {
        lastEmittedBufStartRef.current = startSec;
        lastEmittedBufEndRef.current = endSec;
        onBufferUpdateRef.current?.(startSec, endSec);
      }
    }, []);

    // Keep RAM bounded on long 1h-3h videos while retaining enough history behind playback for instant -15s rewinds
    const trimOldSamplesBehindPlayback = useCallback(() => {
      if (
        pendingInitialSeekRef.current !== null ||
        pendingRangeSeekTargetRef.current !== null
      ) {
        return;
      }
      const samples = samplesRef.current;
      if (samples.length <= MAX_RETAINED_SAMPLES) return;
      const curIdx = currentSampleIdxRef.current;
      if (curIdx <= 30) return;

      const cutoffSec = pausedMediaTimeRef.current - KEEP_BEHIND_SEC;
      if (cutoffSec <= 0) return;

      let trimIdx = 0;
      const maxTrimIdx = Math.min(curIdx - 10, samples.length - 1);
      for (let i = maxTrimIdx; i > 0; i--) {
        if (samples[i].isSync && samples[i].ptsSec <= cutoffSec) {
          trimIdx = i;
          break;
        }
      }

      if (trimIdx > 0) {
        samples.splice(0, trimIdx);
        currentSampleIdxRef.current = Math.max(0, curIdx - trimIdx);
        emitBufferUpdate();
      }
    }, [emitBufferUpdate]);

    // Initialize WebGL YUV420 <canvas> renderer
    useEffect(() => {
      if (canvasRef.current && !webglRendererRef.current) {
        webglRendererRef.current = new WebGLYuvRenderer(canvasRef.current);
      }
    }, []);

    // Send a single Annex-B NAL unit to the TinyH264 WASM Web Worker
    const postNaluToWorker = useCallback(
      (nalu: Uint8Array, stateId: number) => {
        const worker = workerRef.current;
        if (!worker) return;
        const copy = new Uint8Array(nalu.byteLength);
        copy.set(nalu);
        worker.postMessage(
          {
            type: 'decode',
            data: copy.buffer,
            offset: 0,
            length: copy.byteLength,
            renderStateId: stateId,
          },
          [copy.buffer]
        );
      },
      []
    );

    // Ensure TinyH264 C-to-WASM Web Worker is running and initialized
    const ensureTinyH264Worker = useCallback((): Promise<number> => {
      return new Promise((resolve) => {
        if (!workerRef.current) {
          const worker = new Worker(
            new URL('../workers/tinyh264Worker.ts', import.meta.url),
            { type: 'module' }
          );
          worker.addEventListener(
            'message',
            (e: MessageEvent<WorkerPictureReadyMessage>) => {
              const msg = e.data;
              if (msg.type === 'decoderReady') {
                workerReadyRef.current = true;
              } else if (
                msg.type === 'pictureReady' &&
                msg.data &&
                msg.width &&
                msg.height &&
                msg.renderStateId === renderStateIdRef.current
              ) {
                decodedCountRef.current += 1;
                const yuv = new Uint8Array(msg.data);
                if (!webglRendererRef.current && canvasRef.current) {
                  webglRendererRef.current = new WebGLYuvRenderer(
                    canvasRef.current
                  );
                }
                webglRendererRef.current?.renderYuv420Frame(
                  yuv,
                  msg.width,
                  msg.height,
                  displaySizeRef.current.width || msg.width,
                  displaySizeRef.current.height || msg.height
                );
              }
            }
          );
          workerRef.current = worker;
        }

        const prevStateId = renderStateIdRef.current;
        if (workerReadyRef.current) {
          workerRef.current.postMessage({
            type: 'release',
            renderStateId: prevStateId,
          });
        }
        const nextStateId = prevStateId + 1;
        renderStateIdRef.current = nextStateId;

        const feedParameterSets = () => {
          for (const sps of spsAnnexBRef.current) {
            postNaluToWorker(sps, nextStateId);
          }
          for (const pps of ppsAnnexBRef.current) {
            postNaluToWorker(pps, nextStateId);
          }
          resolve(nextStateId);
        };

        if (workerReadyRef.current) {
          feedParameterSets();
        } else {
          const onReady = (e: MessageEvent<WorkerPictureReadyMessage>) => {
            if (e.data?.type === 'decoderReady') {
              workerRef.current?.removeEventListener('message', onReady);
              workerReadyRef.current = true;
              feedParameterSets();
            }
          };
          workerRef.current.addEventListener('message', onReady);
        }
      });
    }, [postNaluToWorker]);

    const createAndConfigureWebCodecsDecoder = useCallback(
      (
        config: VideoDecoderConfig,
        fallbackWidth: number,
        fallbackHeight: number,
        sessionId: number
      ): VideoDecoder | null => {
        if (typeof window.VideoDecoder === 'undefined') return null;
        if (webCodecsDecoderRef.current) {
          try {
            webCodecsDecoderRef.current.close();
          } catch {
            // ignore
          }
          webCodecsDecoderRef.current = null;
        }
        try {
          const wcDecoder = new window.VideoDecoder({
            output: (videoFrame) => {
              decodedCountRef.current += 1;
              if (!webglRendererRef.current && canvasRef.current) {
                webglRendererRef.current = new WebGLYuvRenderer(
                  canvasRef.current
                );
              }
              const fw = videoFrame.displayWidth || fallbackWidth;
              const fh = videoFrame.displayHeight || fallbackHeight;
              webglRendererRef.current?.renderVideoFrame(
                videoFrame as unknown as TexImageSource,
                fw,
                fh
              );
              videoFrame.close();
            },
            error: () => {
              webCodecsNeedsKeyFrameRef.current = true;
              if (
                sessionId !== loadSessionIdRef.current ||
                !webCodecsConfigRef.current ||
                webCodecsRecoveryCountRef.current >= 6
              ) {
                return;
              }
              webCodecsRecoveryCountRef.current += 1;
              const savedCfg = webCodecsConfigRef.current;
              let nextCfg = savedCfg;
              // Escalate immediately from hardware -> prefer-software -> prefer-software without dimensions
              if (
                webCodecsFallbackStageRef.current === 0 &&
                savedCfg.hardwareAcceleration !== 'prefer-software'
              ) {
                webCodecsFallbackStageRef.current = 1;
                nextCfg = buildSoftwareFallbackWebCodecsConfig(savedCfg, false);
              } else if (webCodecsFallbackStageRef.current <= 1) {
                webCodecsFallbackStageRef.current = 2;
                nextCfg = buildSoftwareFallbackWebCodecsConfig(savedCfg, true);
              }
              webCodecsConfigRef.current = nextCfg;
              queueMicrotask(() => {
                if (
                  sessionId === loadSessionIdRef.current &&
                  webCodecsConfigRef.current === nextCfg &&
                  (!webCodecsDecoderRef.current ||
                    webCodecsDecoderRef.current.state === 'closed')
                ) {
                  const recreated = createAndConfigureWebCodecsDecoder(
                    nextCfg,
                    displaySizeRef.current.width || fallbackWidth,
                    displaySizeRef.current.height || fallbackHeight,
                    sessionId
                  );
                  if (
                    recreated &&
                    usingWebCodecsRef.current &&
                    samplesRef.current.length > 0 &&
                    pendingInitialSeekRef.current === null &&
                    pendingRangeSeekTargetRef.current === null
                  ) {
                    syncVideoOnlyToSecondsRef.current(
                      pausedMediaTimeRef.current
                    );
                  }
                }
              });
            },
          });
          wcDecoder.configure(config);
          webCodecsDecoderRef.current = wcDecoder;
          webCodecsConfigRef.current = config;
          webCodecsNeedsKeyFrameRef.current = true;
          return wcDecoder;
        } catch {
          webCodecsDecoderRef.current = null;
          return null;
        }
      },
      []
    );

    // Decode a single sample by index via the TinyH264 WASM Web Worker (or WebCodecs for High/Main/AV1/VP9)
    const decodeSampleAtIndex = useCallback(
      (idx: number) => {
        const sample = samplesRef.current[idx];
        if (!sample) return;

        if (usingWebCodecsRef.current) {
          let wc = webCodecsDecoderRef.current;
          if (
            (!wc || wc.state === 'closed') &&
            webCodecsConfigRef.current &&
            webCodecsRecoveryCountRef.current < 6
          ) {
            webCodecsRecoveryCountRef.current += 1;
            wc = createAndConfigureWebCodecsDecoder(
              webCodecsConfigRef.current,
              displaySizeRef.current.width,
              displaySizeRef.current.height,
              loadSessionIdRef.current
            );
          }
          if (wc && wc.state === 'configured') {
            let chunkType: 'key' | 'delta' = sample.isSync ? 'key' : 'delta';
            if (webCodecsNeedsKeyFrameRef.current && chunkType !== 'key') {
              // If the very first sample lacks a sync flag and no nearby sample is flagged sync, try as key once
              if (
                idx === 0 &&
                !samplesRef.current.slice(0, 10).some((s) => s.isSync)
              ) {
                chunkType = 'key';
              } else {
                return;
              }
            }
            try {
              const displayPts = Number.isFinite(sample.ctsSec)
                ? sample.ctsSec
                : sample.ptsSec;
              const chunk = new EncodedVideoChunk({
                type: chunkType,
                timestamp: Math.round(displayPts * 1_000_000),
                duration: Math.max(1, Math.round(sample.durationSec * 1_000_000)),
                data: sample.avccData,
              });
              wc.decode(chunk);
              if (chunkType === 'key') {
                webCodecsNeedsKeyFrameRef.current = false;
              }
              // For very low-FPS / static Art Track keyframes where the next sample is also a keyframe,
              // flush immediately so the decoded frame paints without waiting for DPB reorder depth.
              const nextSample = samplesRef.current[idx + 1];
              if (
                chunkType === 'key' &&
                sample.durationSec >= 0.1 &&
                (!nextSample || nextSample.isSync)
              ) {
                webCodecsNeedsKeyFrameRef.current = true;
                void wc.flush().catch(() => undefined);
              }
            } catch {
              webCodecsNeedsKeyFrameRef.current = true;
            }
          }
          return;
        }

        const stateId = renderStateIdRef.current;
        if (sample.isSync) {
          for (const sps of spsAnnexBRef.current) {
            postNaluToWorker(sps, stateId);
          }
          for (const pps of ppsAnnexBRef.current) {
            postNaluToWorker(pps, stateId);
          }
        }

        for (const nalu of sample.nalus) {
          postNaluToWorker(nalu, stateId);
        }
      },
      [createAndConfigureWebCodecsDecoder, postNaluToWorker]
    );

    // Decode video frames up to targetSec (from nearest keyframe) without touching <audio>
    const syncVideoOnlyToSeconds = useCallback(
      (targetSec: number): number => {
        const samples = samplesRef.current;
        if (samples.length === 0) return Math.max(0, targetSec);

        const minPts = samples[0].ptsSec;
        const maxDur =
          samples[samples.length - 1].ptsSec +
          samples[samples.length - 1].durationSec;
        const clamped = Math.max(minPts, Math.min(targetSec, maxDur));

        let targetIdx = 0;
        for (let i = 0; i < samples.length; i++) {
          if (samples[i].ptsSec <= clamped) {
            targetIdx = i;
          } else {
            break;
          }
        }

        let syncIdx = targetIdx;
        while (syncIdx > 0 && !samples[syncIdx].isSync) {
          syncIdx--;
        }

        if (usingWebCodecsRef.current && webCodecsConfigRef.current) {
          const wc = webCodecsDecoderRef.current;
          try {
            if (wc && wc.state === 'configured') {
              wc.reset();
              wc.configure(webCodecsConfigRef.current);
              webCodecsNeedsKeyFrameRef.current = true;
            } else if (!wc || wc.state === 'closed') {
              createAndConfigureWebCodecsDecoder(
                webCodecsConfigRef.current,
                displaySizeRef.current.width,
                displaySizeRef.current.height,
                loadSessionIdRef.current
              );
            }
          } catch {
            createAndConfigureWebCodecsDecoder(
              webCodecsConfigRef.current,
              displaySizeRef.current.width,
              displaySizeRef.current.height,
              loadSessionIdRef.current
            );
          }
        }

        for (let i = syncIdx; i <= targetIdx; i++) {
          decodeSampleAtIndex(i);
        }

        currentSampleIdxRef.current = targetIdx + 1;
        pausedMediaTimeRef.current = clamped;
        clockStartRef.current = performance.now() - clamped * 1000;
        emitTimeUpdate(clamped);
        return clamped;
      },
      [createAndConfigureWebCodecsDecoder, decodeSampleAtIndex, emitTimeUpdate]
    );

    useEffect(() => {
      syncVideoOnlyToSecondsRef.current = syncVideoOnlyToSeconds;
    }, [syncVideoOnlyToSeconds]);

    // Align <audio>.currentTime safely (deferring to loadedmetadata if metadata is not loaded yet)
    const syncAudioCurrentTime = useCallback(
      (targetSec: number, force = false) => {
        const audio = audioRef.current;
        if (!audio || !audio.getAttribute('src')) return;
        const target = Math.max(0, targetSec);

        if (audio.readyState >= 1) {
          let clamped = target;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            clamped = Math.min(target, Math.max(0, audio.duration - 0.1));
          }
          desiredAudioSeekRef.current = null;
          if (force || Math.abs(audio.currentTime - clamped) > 0.25) {
            try {
              audio.currentTime = clamped;
            } catch {
              desiredAudioSeekRef.current = clamped;
            }
          }
        } else {
          desiredAudioSeekRef.current = target;
        }
      },
      []
    );

    // Seek both video decoder and <audio> to a specific timestamp in seconds
    const seekToSeconds = useCallback(
      (targetSec: number) => {
        const clamped = syncVideoOnlyToSeconds(targetSec);
        syncAudioCurrentTime(clamped, true);
      },
      [syncAudioCurrentTime, syncVideoOnlyToSeconds]
    );

    // Start <audio> synchronized to targetSec without blocking video or showing any prompt;
    // the 3-second watchdog and first user touch automatically recover audio if browser blocks autoplay.
    const attemptAudioPlaySynced = useCallback(
      (
        targetSec: number,
        sessionId: number,
        options?: { fromUserGesture?: boolean }
      ) => {
        if (sessionId !== loadSessionIdRef.current) return;
        const audio = audioRef.current;
        if (!audio || !audio.getAttribute('src') || audioFailedRef.current) {
          return;
        }
        if (!options?.fromUserGesture && audioPlayInFlightRef.current) {
          return;
        }

        audio.muted = isMutedRef.current;
        userInitiatedPauseRef.current = false;
        syncAudioCurrentTime(targetSec);

        const playSeq = ++audioPlaySeqRef.current;
        audioPlayInFlightRef.current = true;

        let playPromise: Promise<void> | undefined;
        try {
          playPromise = audio.play();
        } catch (err) {
          if (playSeq === audioPlaySeqRef.current) {
            audioPlayInFlightRef.current = false;
          }
          const errName = (err as { name?: string } | null)?.name || '';
          if (errName === 'NotAllowedError') {
            audioAutoplayBlockedRef.current = true;
          }
          return;
        }

        if (!playPromise || typeof playPromise.then !== 'function') {
          if (playSeq === audioPlaySeqRef.current) {
            audioPlayInFlightRef.current = false;
          }
          audioAutoplayBlockedRef.current = false;
          return;
        }

        playPromise
          .then(() => {
            if (playSeq !== audioPlaySeqRef.current) {
              return;
            }
            audioPlayInFlightRef.current = false;
            if (sessionId !== loadSessionIdRef.current) {
              audio.pause();
              return;
            }
            audioAutoplayBlockedRef.current = false;
            if (!isPlayingRef.current) {
              userInitiatedPauseRef.current = true;
              audio.pause();
              return;
            }
            if (desiredAudioSeekRef.current !== null && audio.readyState >= 1) {
              syncAudioCurrentTime(pausedMediaTimeRef.current, true);
            } else if (
              audio.readyState >= 1 &&
              Math.abs(audio.currentTime - pausedMediaTimeRef.current) >
                AV_MAX_DRIFT_SEC
            ) {
              syncAudioCurrentTime(pausedMediaTimeRef.current, true);
            }
            clockStartRef.current =
              performance.now() -
              (audio.currentTime || pausedMediaTimeRef.current) * 1000;
          })
          .catch((err: unknown) => {
            if (playSeq !== audioPlaySeqRef.current) {
              return;
            }
            audioPlayInFlightRef.current = false;
            if (sessionId !== loadSessionIdRef.current) return;
            const errName = (err as { name?: string } | null)?.name || '';
            if (errName === 'NotAllowedError') {
              audioAutoplayBlockedRef.current = true;
            }
            // Watchdog (every 3s) and next user touch will automatically retry and sync
          });
      },
      [syncAudioCurrentTime]
    );

    // Must be called synchronously inside a user click/tap handler to satisfy browser audio activation
    const playSynchronizedFromGesture = useCallback(() => {
      clearStallRecoveryTimer();
      activateWebAudioKeepAlive();
      audioAutoplayBlockedRef.current = false;
      userInitiatedPauseRef.current = false;
      if (
        isStreamCompleteRef.current &&
        samplesRef.current.length > 0 &&
        currentSampleIdxRef.current >= samplesRef.current.length
      ) {
        seekToSeconds(0);
      }
      isPlayingRef.current = true;
      onPlayStateChangeRef.current(true);
      clockStartRef.current =
        performance.now() - pausedMediaTimeRef.current * 1000;
      resetStallProgressClock(pausedMediaTimeRef.current, {
        resetRecoveryCount: true,
      });
      const audio = audioRef.current;
      if (pendingInitialSeekRef.current === null && audio) {
        if (!audio.getAttribute('src') && activeAudioUrlRef.current) {
          audio.src = activeAudioUrlRef.current;
          audio.muted = isMutedRef.current;
          audio.load();
        }
        if (audio.getAttribute('src')) {
          attemptAudioPlaySynced(
            pausedMediaTimeRef.current,
            loadSessionIdRef.current,
            { fromUserGesture: true }
          );
        }
      }
    }, [
      attemptAudioPlaySynced,
      clearStallRecoveryTimer,
      resetStallProgressClock,
      seekToSeconds,
    ]);

    const pauseSynchronized = useCallback(() => {
      clearStallRecoveryTimer();
      userInitiatedPauseRef.current = true;
      isPlayingRef.current = false;
      audioPlaySeqRef.current += 1;
      audioPlayInFlightRef.current = false;
      suspendWebAudioKeepAlive();
      onPlayStateChangeRef.current(false);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    }, [clearStallRecoveryTimer]);

    // Read an MP4 stream (either initial byte-0 response or an HTTP Range response) into mp4box.js
    // with continuous buffer-ahead backpressure so long videos never stop at a fixed byte cap or OOM.
    const pumpMp4RangeStream = useCallback(
      async (
        session: ActiveMp4Session,
        startOffset: number,
        options?: {
          existingResponse?: Response;
          virtualFileStart?: number;
          onChunkProcessed?: () => Promise<void>;
        }
      ): Promise<boolean> => {
        if (session.sessionId !== loadSessionIdRef.current) return false;

        session.rangeAbortController?.abort();
        const rangeController = new AbortController();
        session.rangeAbortController = rangeController;
        const myRangeSeq = ++session.rangeSeq;

        const parentSignal = fetchAbortControllerRef.current?.signal;
        const onParentAbort = () => rangeController.abort();
        if (parentSignal) {
          if (parentSignal.aborted) {
            rangeController.abort();
          } else {
            parentSignal.addEventListener('abort', onParentAbort, {
              once: true,
            });
          }
        }

        const rangeSignal = rangeController.signal;

        const captureInitAndSidx = (chunk: Uint8Array) => {
          if (
            startOffset === 0 &&
            session.initSegmentBytes === null &&
            session.initBytesCollected < MAX_INIT_CAPTURE_BYTES
          ) {
            const remaining = MAX_INIT_CAPTURE_BYTES - session.initBytesCollected;
            const take = chunk.byteLength <= remaining ? chunk : chunk.subarray(0, remaining);
            const saved = new Uint8Array(take.byteLength);
            saved.set(take);
            session.initByteChunks.push(saved);
            session.initBytesCollected += saved.byteLength;
          }
          if (
            startOffset === 0 &&
            session.sidxSegments.length === 0 &&
            session.initSegmentBytes === null
          ) {
            const sidxInfo = extractSidxSegments(session.mp4boxfile);
            if (sidxInfo) {
              const initBytes = sliceCapturedInitBytes(
                session.initByteChunks,
                sidxInfo.baseOffset
              );
              if (initBytes) {
                session.isFragmented = true;
                session.sidxSegments = sidxInfo.segments;
                session.initSegmentBytes = initBytes;
                session.initByteChunks = [];
                const lastSeg =
                  sidxInfo.segments[sidxInfo.segments.length - 1];
                if (
                  lastSeg &&
                  Number.isFinite(lastSeg.endSec) &&
                  lastSeg.endSec > durationSecRef.current
                ) {
                  const displayCur =
                    pendingRangeSeekTargetRef.current ??
                    pendingInitialSeekRef.current ??
                    pausedMediaTimeRef.current;
                  emitTimeUpdate(displayCur, lastSeg.endSec);
                }
              }
            }
          }
        };

        try {
          let res = options?.existingResponse;
          if (!res) {
            const headers: Record<string, string> = {};
            if (startOffset > 0) {
              headers.Range = `bytes=${startOffset}-`;
            }
            res = await fetch(session.mp4Url, {
              mode: 'cors',
              headers,
              signal: rangeSignal,
            });
            if (res.status === 416) {
              if (
                !rangeSignal.aborted &&
                session.sessionId === loadSessionIdRef.current &&
                myRangeSeq === session.rangeSeq
              ) {
                isStreamCompleteRef.current = true;
                session.finalizeRangeSeek();
              }
              return true;
            }
            if (!res.ok) {
              throw new Error(`HTTP ${res.status}`);
            }
          }

          let fileOffset = 0;
          if (startOffset > 0) {
            if (res.status === 206) {
              fileOffset =
                options?.virtualFileStart !== undefined
                  ? options.virtualFileStart
                  : parseContentRangeStart(
                      res.headers.get('content-range'),
                      startOffset
                    );
            } else {
              fileOffset = 0;
            }
          }

          if (!res.body) {
            const ab = await res.arrayBuffer();
            if (
              rangeSignal.aborted ||
              session.sessionId !== loadSessionIdRef.current ||
              myRangeSeq !== session.rangeSeq
            ) {
              return false;
            }
            const chunkView = new Uint8Array(ab);
            const mp4Buf = MP4BoxBuffer.fromArrayBuffer(ab, fileOffset);
            session.mp4boxfile.appendBuffer(mp4Buf);
            captureInitAndSidx(chunkView);
            session.mp4boxfile.flush();
            isStreamCompleteRef.current = true;
            emitBufferUpdate();
            await options?.onChunkProcessed?.();
            session.finalizeRangeSeek();
            return true;
          }

          const reader = res.body.getReader();
          try {
            while (
              !rangeSignal.aborted &&
              session.sessionId === loadSessionIdRef.current &&
              myRangeSeq === session.rangeSeq
            ) {
              // Gentle backpressure: once we have BUFFER_AHEAD_PAUSE_SEC buffered ahead of playback,
              // pause reading until playback advances or user seeks.
              while (
                !rangeSignal.aborted &&
                session.sessionId === loadSessionIdRef.current &&
                myRangeSeq === session.rangeSeq &&
                session.decoderReady &&
                pendingInitialSeekRef.current === null &&
                pendingRangeSeekTargetRef.current === null &&
                samplesRef.current.length > 0 &&
                samplesRef.current[samplesRef.current.length - 1].ptsSec +
                  samplesRef.current[samplesRef.current.length - 1].durationSec -
                  pausedMediaTimeRef.current >
                  BUFFER_AHEAD_PAUSE_SEC
              ) {
                trimOldSamplesBehindPlayback();
                await sleepAbortable(250, rangeSignal);
              }

              if (
                rangeSignal.aborted ||
                session.sessionId !== loadSessionIdRef.current ||
                myRangeSeq !== session.rangeSeq
              ) {
                break;
              }

              const { done, value } = await reader.read();
              if (done || !value) {
                if (
                  !rangeSignal.aborted &&
                  session.sessionId === loadSessionIdRef.current &&
                  myRangeSeq === session.rangeSeq
                ) {
                  isStreamCompleteRef.current = true;
                  try {
                    session.mp4boxfile.flush();
                  } catch {
                    // ignore
                  }
                  emitBufferUpdate();
                  session.finalizeRangeSeek();
                }
                break;
              }

              const copy = new Uint8Array(value.byteLength);
              copy.set(value);
              const mp4Buf = MP4BoxBuffer.fromArrayBuffer(
                copy.buffer,
                fileOffset
              );
              fileOffset += copy.byteLength;
              session.mp4boxfile.appendBuffer(mp4Buf);
              captureInitAndSidx(copy);
              trimOldSamplesBehindPlayback();

              if (options?.onChunkProcessed) {
                await options.onChunkProcessed();
              }
            }
          } finally {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
          }

          return true;
        } catch (err) {
          if (rangeSignal.aborted || session.sessionId !== loadSessionIdRef.current) {
            return false;
          }
          if (myRangeSeq === session.rangeSeq && pendingRangeSeekTargetRef.current !== null) {
            pendingRangeSeekTargetRef.current = null;
            onSeekingStateChangeRef.current?.(false);
          }
          if (options?.existingResponse) {
            throw err;
          }
          return false;
        } finally {
          if (parentSignal) {
            parentSignal.removeEventListener('abort', onParentAbort);
          }
        }
      },
      [emitBufferUpdate, emitTimeUpdate, trimOldSamplesBehindPlayback]
    );

    // Seek to any point in a long MP4 via sidx (fragmented DASH) or mp4box.seek (progressive) + HTTP Range request
    const triggerHttpRangeSeek = useCallback(
      (targetSec: number): boolean => {
        const session = activeMp4SessionRef.current;
        if (
          !session ||
          session.sessionId !== loadSessionIdRef.current ||
          !session.decoderReady ||
          session.videoTrackId < 0
        ) {
          return false;
        }

        const clampedTarget =
          durationSecRef.current > 0
            ? Math.max(
                0,
                Math.min(targetSec, Math.max(0, durationSecRef.current - 0.1))
              )
            : Math.max(0, targetSec);

        // Fragmented DASH MP4 (e.g. VISIONOS / IOS_PRODUCER adaptive streams): seek via sidx subsegments
        if (session.isFragmented) {
          if (
            session.sidxSegments.length === 0 ||
            !session.initSegmentBytes
          ) {
            return false;
          }

          let targetSeg = session.sidxSegments[0];
          for (const seg of session.sidxSegments) {
            if (seg.startSec <= clampedTarget + 0.05) {
              targetSeg = seg;
            } else {
              break;
            }
          }

          session.rangeAbortController?.abort();

          const rebuilt = session.recreateFragmentedMp4Box();
          if (!rebuilt) {
            return false;
          }

          samplesRef.current = [];
          currentSampleIdxRef.current = 0;
          isStreamCompleteRef.current = false;
          emitBufferUpdate();

          pausedMediaTimeRef.current = clampedTarget;
          clockStartRef.current = performance.now() - clampedTarget * 1000;
          emitTimeUpdate(clampedTarget);

          const audio = audioRef.current;
          if (audio && audio.getAttribute('src')) {
            if (!audio.paused) {
              userInitiatedPauseRef.current = true;
              audio.pause();
            }
            syncAudioCurrentTime(clampedTarget, true);
          }

          pendingRangeSeekTargetRef.current = clampedTarget;
          onSeekingStateChangeRef.current?.(true);

          void pumpMp4RangeStream(session, targetSeg.byteStart, {
            virtualFileStart: session.initSegmentBytes.byteLength,
          });
          return true;
        }

        // Progressive MP4 (e.g. itag=18 or catalog files): seek via moov sample table
        session.rangeAbortController?.abort();

        let seekInfo: { offset: number; time: number };
        try {
          const trak = session.mp4boxfile.getTrackById(
            session.videoTrackId
          ) as unknown as {
            lastValidSample?: number;
            samples?: unknown[];
          } | null;
          if (trak && Array.isArray(trak.samples)) {
            trak.lastValidSample = 0;
            session.mp4boxfile.releaseUsedSamples(
              session.videoTrackId,
              trak.samples.length
            );
          }
          seekInfo = session.mp4boxfile.seek(clampedTarget, true);
        } catch {
          return false;
        }

        if (
          !Number.isFinite(seekInfo.offset) ||
          seekInfo.offset < 0
        ) {
          return false;
        }

        // Clear current sample window and hold <audio> cleanly at the target timestamp while fetching keyframe
        samplesRef.current = [];
        currentSampleIdxRef.current = 0;
        isStreamCompleteRef.current = false;
        emitBufferUpdate();

        pausedMediaTimeRef.current = clampedTarget;
        clockStartRef.current = performance.now() - clampedTarget * 1000;
        emitTimeUpdate(clampedTarget);

        const audio = audioRef.current;
        if (audio && audio.getAttribute('src')) {
          if (!audio.paused) {
            userInitiatedPauseRef.current = true;
            audio.pause();
          }
          syncAudioCurrentTime(clampedTarget, true);
        }

        pendingRangeSeekTargetRef.current = clampedTarget;
        onSeekingStateChangeRef.current?.(true);

        try {
          session.mp4boxfile.start();
        } catch {
          // ignore
        }

        // If mp4box already had those bytes in memory, finalize immediately; otherwise stream from seekInfo.offset
        session.finalizeRangeSeek();
        if (pendingRangeSeekTargetRef.current !== null) {
          void pumpMp4RangeStream(session, seekInfo.offset);
        }
        return true;
      },
      [
        emitBufferUpdate,
        emitTimeUpdate,
        pumpMp4RangeStream,
        syncAudioCurrentTime,
      ]
    );

    const performUserSeek = useCallback(
      (targetSeconds: number) => {
        if (pendingInitialSeekRef.current !== null) {
          pendingInitialSeekRef.current = null;
          setIsBufferingStream(false);
        }

        const clamped =
          durationSecRef.current > 0
            ? Math.max(
                0,
                Math.min(targetSeconds, Math.max(0, durationSecRef.current - 0.1))
              )
            : Math.max(0, targetSeconds);

        resetStallProgressClock(clamped, { resetRecoveryCount: true });

        const samples = samplesRef.current;
        const hasInBuffer =
          samples.length > 0 &&
          clamped >= samples[0].ptsSec - 0.15 &&
          clamped <=
            samples[samples.length - 1].ptsSec +
              samples[samples.length - 1].durationSec +
              0.15;

        if (hasInBuffer) {
          pendingRangeSeekTargetRef.current = null;
          onSeekingStateChangeRef.current?.(false);
          seekToSeconds(clamped);
          if (isPlayingRef.current) {
            playSynchronizedFromGesture();
          }
          return;
        }

        if (triggerHttpRangeSeek(clamped)) {
          resetStallProgressClock(clamped, { resetRecoveryCount: true });
          return;
        }

        seekToSeconds(clamped);
        if (isPlayingRef.current) {
          playSynchronizedFromGesture();
        }
      },
      [
        playSynchronizedFromGesture,
        resetStallProgressClock,
        seekToSeconds,
        triggerHttpRangeSeek,
      ]
    );

    // Stream and demux an MP4 URL progressively with mp4box.js -> TinyH264 WASM Worker / WebCodecs -> WebGL <canvas>
    const streamAndDemuxMp4Url = useCallback(
      async (
        mp4Url: string,
        audioSourceUrl: string,
        sessionId: number,
        abortSignal?: AbortSignal,
        streamMeta?: { durationSec?: number; isMuxed?: boolean }
      ): Promise<boolean> => {
        if (sessionId !== loadSessionIdRef.current) return false;

        activeAudioUrlRef.current = audioSourceUrl;
        const initialIsMuxed = Boolean(
          streamMeta?.isMuxed ?? mp4Url === audioSourceUrl
        );
        fallbackAudioUrlRef.current = initialIsMuxed ? mp4Url : '';
        audioFailedRef.current = false;
        audioErrorRetryCountRef.current = 0;

        if (
          typeof streamMeta?.durationSec === 'number' &&
          Number.isFinite(streamMeta.durationSec) &&
          streamMeta.durationSec > durationSecRef.current
        ) {
          emitTimeUpdate(
            pendingInitialSeekRef.current ?? pausedMediaTimeRef.current,
            streamMeta.durationSec
          );
        }

        // Stream URL is now resolved; start tracking progress clock during fetch/demux & playback
        isResolvingStreamRef.current = false;
        resetStallProgressClock(pendingInitialSeekRef.current ?? 0);

        const res = await fetch(mp4Url, { mode: 'cors', signal: abortSignal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        if (sessionId !== loadSessionIdRef.current) return false;

        // Preload separate adaptive <audio> (e.g. fragmented itag=140) in parallel with video demuxing
        // so audio metadata/buffers are already warm when video frame 0 is ready.
        if (
          audioRef.current &&
          audioSourceUrl &&
          pendingInitialSeekRef.current === null
        ) {
          audioRef.current.src = audioSourceUrl;
          audioRef.current.muted = isMutedRef.current;
          try {
            audioRef.current.load();
          } catch {
            // ignore
          }
        }

        const mp4boxfile = createFile();
        let spsList: Uint8Array[] = [];
        let ppsList: Uint8Array[] = [];
        let codecDescriptionBytes: Uint8Array | null = null;
        let codecString = 'avc1.42E01E';
        let isAvcTrack = true;
        let profileIndication = 66;
        let nalLengthSize = 4;
        let trackWidth = 640;
        let trackHeight = 360;
        let playbackStarted = false;
        let wcReadyFlag = false;
        let fatalDemuxError: string | null = null;

        samplesRef.current = [];
        isStreamCompleteRef.current = false;
        firstPtsOffsetRef.current = null;
        pendingRangeSeekTargetRef.current = null;

        const finalizeRangeSeek = () => {
          const target = pendingRangeSeekTargetRef.current;
          if (
            target === null ||
            !session.decoderReady ||
            sessionId !== loadSessionIdRef.current ||
            samplesRef.current.length === 0
          ) {
            return;
          }

          const last = samplesRef.current[samplesRef.current.length - 1];
          const maxLoaded = last.ptsSec + last.durationSec;
          if (maxLoaded < target - 0.15 && !isStreamCompleteRef.current) {
            return;
          }

          pendingRangeSeekTargetRef.current = null;
          setIsBufferingStream(false);
          onSeekingStateChangeRef.current?.(false);

          const appliedSec = syncVideoOnlyToSeconds(target);
          resetStallProgressClock(appliedSec);
          syncAudioCurrentTime(appliedSec, true);

          if (audioRef.current) {
            if (!audioRef.current.getAttribute('src')) {
              audioRef.current.src = audioSourceUrl;
            }
            audioRef.current.muted = isMutedRef.current;
            if (isPlayingRef.current) {
              attemptAudioPlaySynced(appliedSec, sessionId);
            }
          }
        };

        const completePendingInitialSeek = () => {
          if (
            !session.decoderReady ||
            pendingInitialSeekRef.current === null ||
            sessionId !== loadSessionIdRef.current ||
            samplesRef.current.length === 0
          ) {
            return;
          }

          const target = pendingInitialSeekRef.current;
          const last = samplesRef.current[samplesRef.current.length - 1];
          if (last.ptsSec + last.durationSec < target && !isStreamCompleteRef.current) {
            return;
          }

          pendingInitialSeekRef.current = null;
          setIsBufferingStream(false);
          seekToSeconds(target);
          resetStallProgressClock(pausedMediaTimeRef.current);

          const isWebGL = webglRendererRef.current?.isWebGLActive() ?? true;
          setStatusText(
            t('localPlayer.streaming', {
              videoId,
              renderer: isWebGL ? 'WebGL' : '2D',
            })
          );

          if (audioRef.current) {
            if (!audioRef.current.getAttribute('src')) {
              audioRef.current.src = audioSourceUrl;
            }
            audioRef.current.muted = isMutedRef.current;
            if (isPlayingRef.current) {
              attemptAudioPlaySynced(pausedMediaTimeRef.current, sessionId);
            } else {
              syncAudioCurrentTime(pausedMediaTimeRef.current, true);
            }
          }

          if (isAvcTrack && profileIndication === 66 && wcReadyFlag) {
            window.setTimeout(() => {
              if (
                sessionId === loadSessionIdRef.current &&
                decodedCountRef.current === 0 &&
                webCodecsDecoderRef.current?.state === 'configured'
              ) {
                usingWebCodecsRef.current = true;
                syncVideoOnlyToSeconds(pausedMediaTimeRef.current);
              }
            }, 450);
          }
        };

        const attachMp4Handlers = (
          targetMp4: ReturnType<typeof createFile>,
          isSeekRebuild: boolean
        ) => {
          targetMp4.onError = (_module, message) => {
            if (sessionId !== loadSessionIdRef.current) return;
            if (targetMp4 !== session.mp4boxfile) return;
            if (!playbackStarted && !fatalDemuxError) {
              fatalDemuxError = message || 'MP4 demux error';
              session.rangeAbortController?.abort();
            }
          };

          targetMp4.onReady = (info) => {
            const vTrack = info.videoTracks?.[0];
            if (!vTrack) {
              if (!isSeekRebuild && !fatalDemuxError) {
                fatalDemuxError = 'No video track found in MP4 stream';
                session.rangeAbortController?.abort();
              }
              return;
            }

            session.videoTrackId = vTrack.id;
            const infoAny = info as unknown as {
              isFragmented?: boolean;
              fragment_duration?: { num?: number; den?: number };
            };
            const mp4Any = targetMp4 as unknown as { isFragmented?: boolean };
            if (infoAny.isFragmented || mp4Any.isFragmented) {
              session.isFragmented = true;
            }

            if (!isSeekRebuild) {
              // Only allow mp4Url as an <audio> fallback when the MP4 container actually has an audio track
              const containerHasAudio = Boolean(
                info.audioTracks && info.audioTracks.length > 0
              );
              if (containerHasAudio) {
                fallbackAudioUrlRef.current = mp4Url;
              } else if (audioSourceUrl !== mp4Url) {
                fallbackAudioUrlRef.current = '';
              }

              codecString = vTrack.codec || 'avc1.42E01E';
              trackWidth = vTrack.video?.width || vTrack.track_width || 640;
              trackHeight = vTrack.video?.height || vTrack.track_height || 360;

              let knownDuration = 0;
              if (info.duration && info.timescale) {
                knownDuration = Math.max(1, info.duration / info.timescale);
              } else if (
                infoAny.fragment_duration?.num &&
                infoAny.fragment_duration?.den
              ) {
                knownDuration = Math.max(
                  1,
                  infoAny.fragment_duration.num / infoAny.fragment_duration.den
                );
              } else if (vTrack.duration && vTrack.timescale) {
                knownDuration = Math.max(1, vTrack.duration / vTrack.timescale);
              } else if (
                typeof streamMeta?.durationSec === 'number' &&
                streamMeta.durationSec > 0
              ) {
                knownDuration = streamMeta.durationSec;
              }

              const trak = targetMp4.getTrackById(vTrack.id);

              // Anchor firstPtsOffsetRef from track sample 0 when available (progressive MP4).
              // For fragmented MP4s, trak.samples is empty during onReady, so leave null until
              // the first moof sample arrives in onSamples (preserves non-zero tfdt normalization).
              if (firstPtsOffsetRef.current === null) {
                const firstSample = (
                  trak as unknown as {
                    samples?: Array<{
                      dts?: number;
                      cts?: number;
                      timescale?: number;
                    }>;
                  }
                )?.samples?.[0];
                if (firstSample) {
                  const ts = firstSample.timescale || vTrack.timescale || 1000;
                  const rawFirst = (firstSample.dts ?? firstSample.cts ?? 0) / ts;
                  firstPtsOffsetRef.current = rawFirst > 0.2 ? rawFirst : 0;
                }
              }

              if (knownDuration > 0) {
                if (pendingInitialSeekRef.current !== null) {
                  if (stallRecoveryCountRef.current > 0) {
                    pendingInitialSeekRef.current = Math.min(
                      pendingInitialSeekRef.current,
                      Math.max(0, knownDuration - 0.5)
                    );
                  } else if (
                    knownDuration > 10 &&
                    pendingInitialSeekRef.current >= knownDuration - 5
                  ) {
                    pendingInitialSeekRef.current = null;
                  }
                }
                const displayCur =
                  pendingInitialSeekRef.current !== null
                    ? Math.min(pendingInitialSeekRef.current, knownDuration)
                    : pausedMediaTimeRef.current;
                emitTimeUpdate(
                  displayCur,
                  Math.max(durationSecRef.current, knownDuration)
                );
                if (pendingInitialSeekRef.current !== null) {
                  setStatusText(
                    t('localPlayer.resumingAt', {
                      time: formatResumeTime(pendingInitialSeekRef.current),
                    })
                  );
                }
              }

              const lowerCodec = codecString.toLowerCase();
              if (lowerCodec.startsWith('encv')) {
                fatalDemuxError = 'DRM encrypted video stream (encv) cannot be decoded';
                session.rangeAbortController?.abort();
                return;
              }
              isAvcTrack =
                lowerCodec.startsWith('avc1') || lowerCodec.startsWith('avc3');

              const entries = trak?.mdia?.minf?.stbl?.stsd?.entries || [];
              for (const entry of entries) {
                const typedEntry = entry as unknown as {
                  type?: string;
                  sinf?: unknown;
                  sinfs?: unknown[];
                  avcC?: {
                    AVCProfileIndication?: number;
                    lengthSizeMinusOne?: number;
                    SPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
                    PPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
                    write?: (ds: InstanceType<typeof DataStream>) => void;
                  };
                  av1C?: {
                    write?: (ds: InstanceType<typeof DataStream>) => void;
                  };
                  vpcC?: {
                    write?: (ds: InstanceType<typeof DataStream>) => void;
                  };
                  hvcC?: {
                    write?: (ds: InstanceType<typeof DataStream>) => void;
                  };
                };

                if (
                  typedEntry.type === 'encv' ||
                  Boolean(typedEntry.sinf) ||
                  Boolean(typedEntry.sinfs && typedEntry.sinfs.length > 0)
                ) {
                  fatalDemuxError = 'DRM encrypted video stream (encv) cannot be decoded';
                  session.rangeAbortController?.abort();
                  return;
                }

                if (typedEntry.avcC) {
                  isAvcTrack = true;
                  const avcC = typedEntry.avcC;
                  profileIndication = avcC.AVCProfileIndication ?? 66;
                  nalLengthSize = (avcC.lengthSizeMinusOne ?? 3) + 1;
                  spsList = (avcC.SPS || [])
                    .map((s) => s.data || s.nalu)
                    .filter((x): x is Uint8Array => Boolean(x))
                    .map(prependAnnexBStartCode);
                  ppsList = (avcC.PPS || [])
                    .map((p) => p.data || p.nalu)
                    .filter((x): x is Uint8Array => Boolean(x))
                    .map(prependAnnexBStartCode);
                  codecDescriptionBytes = writeBoxPayload(avcC);
                } else if (typedEntry.av1C) {
                  isAvcTrack = false;
                  codecDescriptionBytes = writeBoxPayload(typedEntry.av1C);
                } else if (typedEntry.vpcC) {
                  isAvcTrack = false;
                  codecDescriptionBytes = writeBoxPayload(typedEntry.vpcC);
                } else if (typedEntry.hvcC) {
                  isAvcTrack = false;
                  codecDescriptionBytes = writeBoxPayload(typedEntry.hvcC);
                }
              }
            }

            // nbSamples: 1 ensures mp4box.js emits samples immediately as chunks stream in
            targetMp4.setExtractionOptions(vTrack.id, null, {
              nbSamples: 1,
            });
            targetMp4.start();
          };

          targetMp4.onSamples = (trackId, _user, samples) => {
            if (sessionId !== loadSessionIdRef.current) return;
            if (targetMp4 !== session.mp4boxfile) return;

            for (const sample of samples) {
              if (!sample.data || sample.data.byteLength === 0) continue;
              const data = sample.data;
              const timescale = sample.timescale || 1000;
              const rawDts = (sample.dts ?? sample.cts ?? 0) / timescale;
              const rawCts = (sample.cts ?? sample.dts ?? 0) / timescale;
              if (firstPtsOffsetRef.current === null) {
                firstPtsOffsetRef.current = rawDts > 0.2 ? rawDts : 0;
              }
              const offsetBase = firstPtsOffsetRef.current || 0;
              const normalizedPts = Math.max(0, rawDts - offsetBase);
              const normalizedCts = Math.max(0, rawCts - offsetBase);

              if (isAvcTrack) {
                const view = new DataView(
                  data.buffer,
                  data.byteOffset,
                  data.byteLength
                );
                let offset = 0;
                const sampleNalus: Uint8Array[] = [];
                let hasIdrNalu = false;
                let hasNonIdrSlice = false;
                let hasInlineSps = false;

                while (offset + nalLengthSize <= data.byteLength) {
                  let naluLen = 0;
                  for (let i = 0; i < nalLengthSize; i++) {
                    naluLen = (naluLen << 8) | view.getUint8(offset + i);
                  }
                  offset += nalLengthSize;
                  if (naluLen > 0 && offset + naluLen <= data.byteLength) {
                    const rawNalu = data.subarray(offset, offset + naluLen);
                    const naluType = getH264NaluType(rawNalu);
                    if (isH264IdrNalu(rawNalu)) {
                      hasIdrNalu = true;
                    } else if (naluType >= 1 && naluType <= 4) {
                      hasNonIdrSlice = true;
                    } else if (naluType === 7) {
                      hasInlineSps = true;
                      if (spsList.length === 0) {
                        spsList.push(prependAnnexBStartCode(rawNalu));
                      }
                    } else if (naluType === 8 && ppsList.length === 0) {
                      ppsList.push(prependAnnexBStartCode(rawNalu));
                    }
                    sampleNalus.push(prependAnnexBStartCode(rawNalu));
                  }
                  offset += naluLen;
                }

                if (sampleNalus.length > 0) {
                  // In fragmented MP4s without explicit sample_flags, mp4box marks every frame is_sync=true.
                  // Rely on actual H.264 IDR/slice NALU types so non-IDR P/B frames are never fed as type:'key'.
                  const sampleIsSync =
                    hasIdrNalu ||
                    (Boolean(sample.is_sync) &&
                      (!hasNonIdrSlice || hasInlineSps));
                  samplesRef.current.push({
                    ptsSec: normalizedPts,
                    ctsSec: normalizedCts,
                    durationSec: (sample.duration || 33) / timescale,
                    isSync: sampleIsSync,
                    avccData: new Uint8Array(data),
                    nalus: sampleNalus,
                  });
                }
              } else {
                // Non-AVC MP4 codecs (e.g. AV1 av01 / VP9 vp09) decoded directly via WebCodecs
                samplesRef.current.push({
                  ptsSec: normalizedPts,
                  ctsSec: normalizedCts,
                  durationSec: (sample.duration || 33) / timescale,
                  isSync: Boolean(sample.is_sync),
                  avccData: new Uint8Array(data),
                  nalus: [],
                });
              }
            }

            // Free mp4box internal sample data immediately so long videos stay light on RAM
            if (samples.length > 0) {
              const lastSampleNum = samples[samples.length - 1].number;
              if (typeof lastSampleNum === 'number') {
                try {
                  targetMp4.releaseUsedSamples(trackId, lastSampleNum + 1);
                } catch {
                  // ignore
                }
              }
            }

            if (samplesRef.current.length > 0) {
              emitBufferUpdate();
              if (
                !playbackStarted ||
                pendingInitialSeekRef.current !== null ||
                pendingRangeSeekTargetRef.current !== null
              ) {
                lastProgressWallMsRef.current = performance.now();
              }
            }

            if (playbackStarted && samplesRef.current.length > 0) {
              const last = samplesRef.current[samplesRef.current.length - 1];
              const loadedDur = Math.max(0.5, last.ptsSec + last.durationSec);
              if (loadedDur > durationSecRef.current) {
                const displayCur =
                  pendingRangeSeekTargetRef.current ??
                  pendingInitialSeekRef.current ??
                  pausedMediaTimeRef.current;
                emitTimeUpdate(displayCur, loadedDur);
              }
              if (session.decoderReady) {
                if (pendingRangeSeekTargetRef.current !== null) {
                  finalizeRangeSeek();
                } else if (pendingInitialSeekRef.current !== null) {
                  completePendingInitialSeek();
                }
              }
            }
          };
        };

        const session: ActiveMp4Session = {
          sessionId,
          mp4Url,
          audioSourceUrl,
          mp4boxfile,
          videoTrackId: -1,
          isFragmented: false,
          initSegmentBytes: null,
          initByteChunks: [],
          initBytesCollected: 0,
          sidxSegments: [],
          recreateFragmentedMp4Box: () => {
            if (!session.initSegmentBytes) return null;
            const freshMp4 = createFile();
            session.mp4boxfile = freshMp4;
            attachMp4Handlers(freshMp4, true);
            const initCopy = new Uint8Array(session.initSegmentBytes.byteLength);
            initCopy.set(session.initSegmentBytes);
            freshMp4.appendBuffer(
              MP4BoxBuffer.fromArrayBuffer(initCopy.buffer, 0)
            );
            return freshMp4;
          },
          rangeAbortController: null,
          rangeSeq: 0,
          decoderReady: false,
          finalizeRangeSeek,
        };
        activeMp4SessionRef.current = session;
        attachMp4Handlers(mp4boxfile, false);

        const initializeDecoderAndStartPlayback = async () => {
          if (playbackStarted || sessionId !== loadSessionIdRef.current) return;
          if (samplesRef.current.length === 0) return;

          displaySizeRef.current = { width: trackWidth, height: trackHeight };
          spsAnnexBRef.current = spsList;
          ppsAnnexBRef.current = ppsList;

          if (webCodecsDecoderRef.current) {
            try {
              webCodecsDecoderRef.current.close();
            } catch {
              // ignore
            }
            webCodecsDecoderRef.current = null;
          }
          webCodecsConfigRef.current = null;
          webCodecsNeedsKeyFrameRef.current = true;
          webCodecsRecoveryCountRef.current = 0;
          webCodecsFallbackStageRef.current = 0;
          usingWebCodecsRef.current = false;
          decodedCountRef.current = 0;

          // Prepare WebCodecs decoder when supported (for Main/High profile H.264, AV1/VP9, or TinyH264 standby)
          let wcReady = false;
          if (typeof window.VideoDecoder !== 'undefined') {
            const supportedConfig = await findSupportedWebCodecsConfig(
              codecString,
              trackWidth,
              trackHeight,
              codecDescriptionBytes,
              isAvcTrack
            );
            if (sessionId !== loadSessionIdRef.current) return;
            if (supportedConfig) {
              wcReady = Boolean(
                createAndConfigureWebCodecsDecoder(
                  supportedConfig,
                  trackWidth,
                  trackHeight,
                  sessionId
                )
              );
            }
          }

          wcReadyFlag = wcReady;

          if (!isAvcTrack) {
            if (!wcReady) {
              fatalDemuxError = `Unsupported video codec (${codecString}) for WebCodecs`;
              session.rangeAbortController?.abort();
              return;
            }
            usingWebCodecsRef.current = true;
          } else if (profileIndication === 66) {
            await ensureTinyH264Worker();
            if (sessionId !== loadSessionIdRef.current) return;
          } else if (wcReady) {
            usingWebCodecsRef.current = true;
          } else {
            await ensureTinyH264Worker();
            if (sessionId !== loadSessionIdRef.current) return;
          }

          playbackStarted = true;
          clearRetryTimer();
          retryCountRef.current = 0;
          setRetryAttempt(0);
          setRetryPhase('idle');
          streamErrorRef.current = null;
          setStreamError(null);
          session.decoderReady = true;

          // If resuming from a saved timestamp, jump directly via HTTP Range Seek if not yet buffered
          if (pendingInitialSeekRef.current !== null) {
            const targetResume = pendingInitialSeekRef.current;
            if (audioRef.current) {
              desiredAudioSeekRef.current = targetResume;
              if (audioRef.current.getAttribute('src') !== audioSourceUrl) {
                audioRef.current.src = audioSourceUrl;
              }
              audioRef.current.muted = isMutedRef.current;
            }
            const last = samplesRef.current[samplesRef.current.length - 1];
            if (last && last.ptsSec + last.durationSec >= targetResume) {
              completePendingInitialSeek();
              return;
            }
            pendingInitialSeekRef.current = null;
            setStatusText(
              t('localPlayer.resumingAt', {
                time: formatResumeTime(targetResume),
              })
            );
            if (triggerHttpRangeSeek(targetResume)) {
              setIsBufferingStream(false);
              resetStallProgressClock(targetResume);
              return;
            }
            // Fallback to sequential wait if Range Seek wasn't possible
            pendingInitialSeekRef.current = targetResume;
            setIsBufferingStream(true);
            resetStallProgressClock(targetResume);
            return;
          }

          setIsBufferingStream(false);

          // If a stream tagged profile 66 uses extended features not supported by tinyh264, switch to WebCodecs automatically
          if (isAvcTrack && profileIndication === 66 && wcReady) {
            window.setTimeout(() => {
              if (
                sessionId === loadSessionIdRef.current &&
                pendingInitialSeekRef.current === null &&
                pendingRangeSeekTargetRef.current === null &&
                decodedCountRef.current === 0 &&
                webCodecsDecoderRef.current?.state === 'configured'
              ) {
                usingWebCodecsRef.current = true;
                webCodecsNeedsKeyFrameRef.current = true;
                decodeSampleAtIndex(0);
              }
            }, 450);
          }

          currentSampleIdxRef.current = 0;
          pausedMediaTimeRef.current = 0;
          clockStartRef.current = performance.now();

          const last = samplesRef.current[samplesRef.current.length - 1];
          const totalDur = Math.max(0.5, last.ptsSec + last.durationSec);
          emitTimeUpdate(0, Math.max(durationSecRef.current, totalDur));

          decodeSampleAtIndex(0);
          currentSampleIdxRef.current = 1;

          // For Main/High Profile B-frame streams or low-FPS Art Tracks on WebCodecs:
          // 1) After 250ms, if frame 0 is still held in DPB reorder buffer, prime up to 3 lookahead frames.
          // 2) After 1000ms, if hardware WebCodecs still emitted 0 frames (e.g. square 360x360 GPU issue),
          //    automatically switch to prefer-software and re-decode from frame 0.
          if (usingWebCodecsRef.current) {
            window.setTimeout(() => {
              if (
                sessionId !== loadSessionIdRef.current ||
                !usingWebCodecsRef.current ||
                decodedCountRef.current > 0 ||
                pendingInitialSeekRef.current !== null ||
                pendingRangeSeekTargetRef.current !== null
              ) {
                return;
              }
              const primeLimit = Math.min(samplesRef.current.length, 4);
              while (currentSampleIdxRef.current < primeLimit) {
                decodeSampleAtIndex(currentSampleIdxRef.current);
                currentSampleIdxRef.current += 1;
              }
            }, 250);

            window.setTimeout(() => {
              if (
                sessionId !== loadSessionIdRef.current ||
                !usingWebCodecsRef.current ||
                decodedCountRef.current > 0 ||
                pendingInitialSeekRef.current !== null ||
                pendingRangeSeekTargetRef.current !== null ||
                !webCodecsConfigRef.current
              ) {
                return;
              }
              const curCfg = webCodecsConfigRef.current;
              if (curCfg.hardwareAcceleration !== 'prefer-software') {
                webCodecsFallbackStageRef.current = 1;
                const swCfg = buildSoftwareFallbackWebCodecsConfig(
                  curCfg,
                  false
                );
                const recreated = createAndConfigureWebCodecsDecoder(
                  swCfg,
                  displaySizeRef.current.width,
                  displaySizeRef.current.height,
                  sessionId
                );
                if (recreated) {
                  syncVideoOnlyToSecondsRef.current(pausedMediaTimeRef.current);
                }
              }
            }, 1000);
          }

          const isWebGL = webglRendererRef.current?.isWebGLActive() ?? true;
          setStatusText(
            t('localPlayer.streaming', {
              videoId,
              renderer: isWebGL ? 'WebGL' : '2D',
            })
          );

          if (audioRef.current) {
            if (audioRef.current.getAttribute('src') !== audioSourceUrl) {
              audioRef.current.src = audioSourceUrl;
            }
            audioRef.current.muted = isMutedRef.current;
            if (isPlayingRef.current) {
              attemptAudioPlaySynced(0, sessionId);
            } else {
              syncAudioCurrentTime(0, true);
            }
          }

          resetStallProgressClock(0);
        };

        await pumpMp4RangeStream(session, 0, {
          existingResponse: res,
          onChunkProcessed: async () => {
            if (!playbackStarted && samplesRef.current.length > 0) {
              const first = samplesRef.current[0];
              const last = samplesRef.current[samplesRef.current.length - 1];
              const bufferedSpan =
                last.ptsSec + last.durationSec - first.ptsSec;
              if (samplesRef.current.length >= 25 || bufferedSpan >= 1.5) {
                await initializeDecoderAndStartPlayback();
              }
            }
          },
        });

        if (!playbackStarted && fatalDemuxError) {
          throw new Error(fatalDemuxError);
        }

        if (!playbackStarted && samplesRef.current.length > 0) {
          await initializeDecoderAndStartPlayback();
        } else if (session.decoderReady && pendingInitialSeekRef.current !== null) {
          completePendingInitialSeek();
        }

        if (!playbackStarted && fatalDemuxError) {
          throw new Error(fatalDemuxError);
        }

        return playbackStarted;
      },
      [
        attemptAudioPlaySynced,
        clearRetryTimer,
        createAndConfigureWebCodecsDecoder,
        decodeSampleAtIndex,
        emitBufferUpdate,
        emitTimeUpdate,
        ensureTinyH264Worker,
        pumpMp4RangeStream,
        resetStallProgressClock,
        seekToSeconds,
        syncAudioCurrentTime,
        syncVideoOnlyToSeconds,
        triggerHttpRangeSeek,
        videoId,
      ]
    );

    // Stop previous playback and clear <canvas> + <audio> immediately when switching videos
    const resetActivePlayback = useCallback(() => {
      activeMp4SessionRef.current?.rangeAbortController?.abort();
      activeMp4SessionRef.current = null;
      samplesRef.current = [];
      isStreamCompleteRef.current = false;
      pendingInitialSeekRef.current = null;
      pendingRangeSeekTargetRef.current = null;
      onSeekingStateChangeRef.current?.(false);
      audioAutoplayBlockedRef.current = false;
      audioPlaySeqRef.current += 1;
      audioPlayInFlightRef.current = false;
      lastGestureAudioUnlockAtRef.current = 0;
      audioFailedRef.current = false;
      audioErrorRetryCountRef.current = 0;
      desiredAudioSeekRef.current = null;
      activeAudioUrlRef.current = '';
      fallbackAudioUrlRef.current = '';
      userInitiatedPauseRef.current = true;
      hasAudioStartedInSessionRef.current = false;
      lastProgressMediaSecRef.current = -1;
      lastProgressWallMsRef.current = 0;
      currentSampleIdxRef.current = 0;
      pausedMediaTimeRef.current = 0;
      durationSecRef.current = 0;
      lastEmittedSecRef.current = -1;
      lastEmittedDurRef.current = -1;
      lastEmittedBufStartRef.current = -1;
      lastEmittedBufEndRef.current = -1;
      decodedCountRef.current = 0;
      webCodecsConfigRef.current = null;
      webCodecsNeedsKeyFrameRef.current = true;
      webCodecsRecoveryCountRef.current = 0;
      webCodecsFallbackStageRef.current = 0;
      emitTimeUpdate(0, 0);
      emitBufferUpdate();
      streamErrorRef.current = null;
      setStreamError(null);
      if (audioRef.current) {
        try {
          audioRef.current.pause();
          audioRef.current.removeAttribute('src');
          audioRef.current.load();
        } catch {
          // ignore
        }
      }
      webglRendererRef.current?.clearFrame();
    }, [emitBufferUpdate, emitTimeUpdate]);

    // Stream the selected YouTube video (youtube.com/watch?v=VIDEO_ID) into mp4box.js + tinyh264 Web Worker
    const startVideoSession = useCallback(
      async (options?: {
        isRetry?: boolean;
        forceRefresh?: boolean;
        isStallRecovery?: boolean;
        resumeAtSeconds?: number;
      }) => {
        const isRetry = Boolean(options?.isRetry);
        const isStallRecovery = Boolean(options?.isStallRecovery);
        const forceRefresh = Boolean(
          options?.forceRefresh || isRetry || isStallRecovery
        );

        clearRetryTimer();
        clearStallRecoveryTimer();
        fetchAbortControllerRef.current?.abort();
        const abortController = new AbortController();
        fetchAbortControllerRef.current = abortController;

        const sessionId = ++loadSessionIdRef.current;
        if (!isRetry) {
          retryCountRef.current = 0;
          setRetryAttempt(0);
        }
        if (!isStallRecovery) {
          stallRecoveryCountRef.current = 0;
        }
        setRetryPhase('idle');
        const attemptPrefix =
          retryCountRef.current > 0
            ? t('localPlayer.attemptPrefix', {
                attempt: retryCountRef.current + 1,
                max: MAX_LOAD_ATTEMPTS,
              })
            : '';

        resetActivePlayback();
        const explicitResume =
          typeof options?.resumeAtSeconds === 'number' &&
          Number.isFinite(options.resumeAtSeconds)
            ? Math.max(0, options.resumeAtSeconds)
            : null;
        const targetStart =
          explicitResume !== null
            ? explicitResume
            : Math.max(0, Math.floor(initialStartSecondsRef.current || 0));
        const shouldUseInitialSeek =
          explicitResume !== null ? explicitResume >= 1 : targetStart > 2;
        if (shouldUseInitialSeek) {
          pendingInitialSeekRef.current = targetStart;
          pausedMediaTimeRef.current = targetStart;
          emitTimeUpdate(targetStart, 0);
        }
        setIsBufferingStream(true);
        isPlayingRef.current = true;
        onPlayStateChangeRef.current(true);

        const scheduleLoadRetry = (
          errorMessage: string,
          statusMessage?: string,
          _errorCode?: string
        ) => {
          if (sessionId !== loadSessionIdRef.current) return;
          isResolvingStreamRef.current = false;
          clearStallRecoveryTimer();
          const failedAttempts = retryCountRef.current + 1;
          retryCountRef.current = failedAttempts;
          setRetryAttempt(failedAttempts);
          setIsBufferingStream(false);
          streamErrorRef.current = errorMessage;
          setStreamError(errorMessage);
          clearRetryTimer();

          if (failedAttempts < MAX_LOAD_ATTEMPTS) {
            setRetryPhase('retrying');
            setStatusText(
              statusMessage ||
                t('localPlayer.retryingIn1s', {
                  message: errorMessage,
                  attempt: failedAttempts + 1,
                  max: MAX_LOAD_ATTEMPTS,
                })
            );
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              if (sessionId !== loadSessionIdRef.current) return;
              void startVideoSessionRef.current({
                isRetry: true,
                forceRefresh: true,
              });
            }, LOAD_RETRY_DELAY_MS);
            return;
          }

          if (canSkipOnLoadErrorRef.current && onLoadFailedSkipRef.current) {
            setRetryPhase('skipping');
            setStatusText(
              t('localPlayer.skippingNext', { max: MAX_LOAD_ATTEMPTS })
            );
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              if (sessionId !== loadSessionIdRef.current) return;
              const skipped = onLoadFailedSkipRef.current?.();
              if (!skipped && sessionId === loadSessionIdRef.current) {
                setRetryPhase('exhausted');
                setStatusText(
                  t('localPlayer.exhausted', { max: MAX_LOAD_ATTEMPTS })
                );
                pauseSynchronized();
              }
            }, LOAD_RETRY_DELAY_MS);
            return;
          }

          setRetryPhase('exhausted');
          setStatusText(t('localPlayer.exhausted', { max: MAX_LOAD_ATTEMPTS }));
          pauseSynchronized();
        };
        scheduleLoadRetryRef.current = scheduleLoadRetry;

        try {
          const cfWorkerUrl = getSavedCloudflareWorkerUrl();
          const catalogEntry = getStreamForYouTubeVideoId(videoId);

          // 1. If Stream Worker Gateway is configured, resolve dynamic stream for ANY videoId immediately!
          if (cfWorkerUrl) {
            setStatusText(
              t('localPlayer.connectingWorker', {
                prefix: attemptPrefix,
                videoId,
              })
            );
            isResolvingStreamRef.current = true;
            const resolved = await resolveCorsStreamsForVideo(
              videoId,
              forceRefresh
            );
            if (sessionId !== loadSessionIdRef.current) return;
            isResolvingStreamRef.current = false;

            if (!resolved.isFallback && resolved.mp4Url) {
              const ok = await streamAndDemuxMp4Url(
                resolved.mp4Url,
                resolved.audioUrl || resolved.mp4Url,
                sessionId,
                abortController.signal,
                {
                  durationSec: resolved.durationSec,
                  isMuxed: resolved.isMuxed,
                }
              );
              if (
                !ok &&
                sessionId === loadSessionIdRef.current &&
                !abortController.signal.aborted
              ) {
                scheduleLoadRetry(t('localPlayer.workerNoH264', { videoId }));
              }
              return;
            }

            if (!catalogEntry) {
              const specific = describeStreamResolutionError(resolved);
              scheduleLoadRetry(
                specific ||
                  t('localPlayer.workerResolveFailed', {
                    title: videoTitleRef.current,
                    videoId,
                  }),
                specific
                  ? t('localPlayer.streamUnavailableRetry', { videoId })
                  : undefined,
                resolved.errorCode
              );
              return;
            }
          }

          // 2. Check if videoId is one of the 8 pre-packaged catalog streams
          if (catalogEntry) {
            isResolvingStreamRef.current = false;
            setStatusText(
              t('localPlayer.connectingDirect', {
                prefix: attemptPrefix,
                title: videoTitleRef.current.slice(0, 38),
                videoId,
              })
            );
            const ok = await streamAndDemuxMp4Url(
              catalogEntry.mp4Url,
              catalogEntry.mp4Url,
              sessionId,
              abortController.signal,
              { isMuxed: true }
            );
            if (
              !ok &&
              sessionId === loadSessionIdRef.current &&
              !abortController.signal.aborted
            ) {
              scheduleLoadRetry(
                t('localPlayer.loadFailed', {
                  title: videoTitleRef.current,
                  videoId,
                })
              );
            }
            return;
          }

          // 3. User selected a video from their logged-in playlist, liked videos, subscriptions, or search:
          // NEVER play a default catalog video! Resolve the exact YouTube videoId via CORS instances.
          setStatusText(
            t('localPlayer.resolvingPublic', {
              prefix: attemptPrefix,
              title: videoTitleRef.current.slice(0, 36),
              videoId,
            })
          );

          isResolvingStreamRef.current = true;
          const resolved = await resolveCorsStreamsForVideo(
            videoId,
            forceRefresh
          );
          if (sessionId !== loadSessionIdRef.current) return;
          isResolvingStreamRef.current = false;

          if (!resolved.isFallback && resolved.mp4Url) {
            setStatusText(
              t('localPlayer.connectingInstance', {
                prefix: attemptPrefix,
                videoId,
                instance: resolved.instanceName,
              })
            );
            const ok = await streamAndDemuxMp4Url(
              resolved.mp4Url,
              resolved.audioUrl || resolved.mp4Url,
              sessionId,
              abortController.signal,
              {
                durationSec: resolved.durationSec,
                isMuxed: resolved.isMuxed,
              }
            );
            if (
              !ok &&
              sessionId === loadSessionIdRef.current &&
              !abortController.signal.aborted
            ) {
              scheduleLoadRetry(
                t('localPlayer.noCompatibleH264', {
                  title: videoTitleRef.current,
                  videoId,
                }),
                t('localPlayer.demuxFailedRetry', { videoId })
              );
            }
          } else {
            const specific = describeStreamResolutionError(resolved);
            scheduleLoadRetry(
              specific ||
                t('localPlayer.publicBlocked', {
                  title: videoTitleRef.current,
                  videoId,
                }),
              specific
                ? t('localPlayer.streamUnavailableRetry', { videoId })
                : t('localPlayer.publicUnavailableRetry', { videoId }),
              resolved.errorCode
            );
          }
        } catch (err) {
          if (sessionId === loadSessionIdRef.current) {
            isResolvingStreamRef.current = false;
          }
          if (
            sessionId === loadSessionIdRef.current &&
            !abortController.signal.aborted
          ) {
            const msg =
              err instanceof Error ? err.message : t('localPlayer.demuxError');
            scheduleLoadRetry(
              t('localPlayer.videoLoadError', {
                title: videoTitleRef.current,
                videoId,
                msg,
              }),
              t('localPlayer.streamError', { videoId, msg })
            );
          }
        }
      },
      [
        clearRetryTimer,
        clearStallRecoveryTimer,
        emitTimeUpdate,
        pauseSynchronized,
        resetActivePlayback,
        streamAndDemuxMp4Url,
        videoId,
      ]
    );

    useEffect(() => {
      startVideoSessionRef.current = startVideoSession;
    }, [startVideoSession]);

    useEffect(() => {
      void startVideoSessionRef.current({ isRetry: false });
      return () => {
        clearRetryTimer();
        clearStallRecoveryTimer();
        isResolvingStreamRef.current = false;
        scheduleLoadRetryRef.current = null;
        activeMp4SessionRef.current?.rangeAbortController?.abort();
        activeMp4SessionRef.current = null;
        pendingRangeSeekTargetRef.current = null;
        fetchAbortControllerRef.current?.abort();
        fetchAbortControllerRef.current = null;
        loadSessionIdRef.current += 1;
        if (webCodecsDecoderRef.current) {
          try {
            webCodecsDecoderRef.current.close();
          } catch {
            // ignore
          }
        }
      };
    }, [clearRetryTimer, clearStallRecoveryTimer, videoId, resumeKey]);

    // Clean up Web Worker on unmount
    useEffect(() => {
      return () => {
        if (workerRef.current) {
          workerRef.current.terminate();
          workerRef.current = null;
          workerReadyRef.current = false;
        }
      };
    }, []);

    // Synchronize Play/Pause state from parent deck
    useEffect(() => {
      const audio = audioRef.current;
      if (isPlaying) {
        activateWebAudioKeepAlive();
        if (
          pendingInitialSeekRef.current !== null ||
          pendingRangeSeekTargetRef.current !== null
        ) {
          return;
        }
        clockStartRef.current =
          performance.now() - pausedMediaTimeRef.current * 1000;
        resetStallProgressClock(pausedMediaTimeRef.current);
        if (
          audio &&
          audio.getAttribute('src') &&
          audio.paused &&
          !audioPlayInFlightRef.current
        ) {
          attemptAudioPlaySynced(
            pausedMediaTimeRef.current,
            loadSessionIdRef.current
          );
        }
      } else {
        userInitiatedPauseRef.current = true;
        suspendWebAudioKeepAlive();
        if (audio && !audio.paused) {
          audio.pause();
        }
      }
    }, [attemptAudioPlaySynced, isPlaying, resetStallProgressClock]);

    // Continuous silent 5-second playback-stall watchdog:
    // whenever playback is active (at 0s or any point during the video) and the playback clock
    // stops advancing for 5 seconds without throwing an error, perform a stop -> play cycle
    // and resume right from where playback froze.
    useEffect(() => {
      const triggerStallStopAndPlayRecovery = (sessionId: number) => {
        if (
          sessionId !== loadSessionIdRef.current ||
          !isPlayingRef.current ||
          streamErrorRef.current ||
          isResolvingStreamRef.current ||
          stallRecoveryResumeTimerRef.current !== null
        ) {
          return;
        }

        const audio = audioRef.current;
        const liveAudioSec =
          audio &&
          audio.getAttribute('src') &&
          audio.readyState >= 1 &&
          desiredAudioSeekRef.current === null &&
          Number.isFinite(audio.currentTime)
            ? audio.currentTime
            : 0;
        const stalledAtSec = Math.max(
          0,
          pendingRangeSeekTargetRef.current ??
            pendingInitialSeekRef.current ??
            Math.max(pausedMediaTimeRef.current, liveAudioSec)
        );
        pausedMediaTimeRef.current = stalledAtSec;

        const recoveryAttempt = stallRecoveryCountRef.current + 1;
        stallRecoveryCountRef.current = recoveryAttempt;

        const session = activeMp4SessionRef.current;
        const isDecoderActive = Boolean(
          session &&
            session.sessionId === sessionId &&
            session.decoderReady &&
            samplesRef.current.length > 0 &&
            pendingInitialSeekRef.current === null &&
            pendingRangeSeekTargetRef.current === null
        );

        // After exhausting consecutive internal stop/play recoveries at the same stalled position,
        // escalate cleanly to the standard load-failure flow (skip next track / manual retry).
        if (recoveryAttempt > MAX_CONSECUTIVE_STALL_RECOVERIES) {
          retryCountRef.current = Math.max(
            retryCountRef.current,
            MAX_LOAD_ATTEMPTS - 1
          );
          session?.rangeAbortController?.abort();
          fetchAbortControllerRef.current?.abort();
          scheduleLoadRetryRef.current?.(
            t('localPlayer.loadFailed', {
              title: videoTitleRef.current,
              videoId,
            })
          );
          return;
        }

        // 1. STOP: pause audio & playback state cleanly so the media pipeline resets
        userInitiatedPauseRef.current = true;
        isPlayingRef.current = false;
        audioPlaySeqRef.current += 1;
        audioPlayInFlightRef.current = false;
        audioAutoplayBlockedRef.current = false;
        suspendWebAudioKeepAlive();

        const needsFullSessionRestart =
          !isDecoderActive ||
          recoveryAttempt >= MAX_CONSECUTIVE_STALL_RECOVERIES;
        const shouldReloadAudio =
          !needsFullSessionRestart &&
          Boolean(audio && (audio.readyState < 2 || recoveryAttempt >= 2));

        if (audio) {
          try {
            if (!audio.paused) {
              audio.pause();
            }
            if (shouldReloadAudio) {
              if (
                recoveryAttempt >= 2 &&
                fallbackAudioUrlRef.current &&
                activeAudioUrlRef.current !== fallbackAudioUrlRef.current
              ) {
                activeAudioUrlRef.current = fallbackAudioUrlRef.current;
              }
              audio.removeAttribute('src');
              audio.load();
            }
          } catch {
            // ignore
          }
        }

        if (needsFullSessionRestart) {
          session?.rangeAbortController?.abort();
          fetchAbortControllerRef.current?.abort();
        }

        // Schedule PLAY step before notifying parent of paused state so the isPlaying effect
        // recognizes this stop as part of internal recovery rather than a user pause.
        clearStallRecoveryTimer();
        stallRecoveryResumeTimerRef.current = window.setTimeout(() => {
          stallRecoveryResumeTimerRef.current = null;
          if (sessionId !== loadSessionIdRef.current) return;

          if (needsFullSessionRestart) {
            void startVideoSessionRef.current({
              isRetry: false,
              forceRefresh: true,
              isStallRecovery: true,
              resumeAtSeconds: stalledAtSec,
            });
            return;
          }

          // 2. PLAY: resume playback right from where it froze
          activateWebAudioKeepAlive();
          audioAutoplayBlockedRef.current = false;
          userInitiatedPauseRef.current = false;
          isPlayingRef.current = true;
          onPlayStateChangeRef.current(true);
          resetStallProgressClock(stalledAtSec);

          const samples = samplesRef.current;
          const hasVideoSampleAtTarget =
            samples.length > 0 &&
            stalledAtSec >= samples[0].ptsSec - 0.5 &&
            stalledAtSec <=
              samples[samples.length - 1].ptsSec +
                samples[samples.length - 1].durationSec +
                0.5;

          if (!hasVideoSampleAtTarget) {
            if (triggerHttpRangeSeek(stalledAtSec)) {
              return;
            }
            void startVideoSessionRef.current({
              isRetry: false,
              forceRefresh: true,
              isStallRecovery: true,
              resumeAtSeconds: stalledAtSec,
            });
            return;
          }

          syncVideoOnlyToSeconds(stalledAtSec);

          const activeAudio = audioRef.current;
          if (activeAudio && activeAudioUrlRef.current) {
            if (!activeAudio.getAttribute('src')) {
              activeAudio.src = activeAudioUrlRef.current;
              activeAudio.muted = isMutedRef.current;
              activeAudio.load();
            }
            desiredAudioSeekRef.current = stalledAtSec > 0 ? stalledAtSec : null;
            syncAudioCurrentTime(stalledAtSec, true);
            attemptAudioPlaySynced(stalledAtSec, sessionId);
          }
        }, STALL_RECOVERY_PAUSE_MS);

        onPlayStateChangeRef.current(false);
      };

      const checkPlaybackStall = () => {
        if (
          !isPlayingRef.current ||
          streamErrorRef.current ||
          isResolvingStreamRef.current ||
          stallRecoveryResumeTimerRef.current !== null ||
          lastProgressWallMsRef.current <= 0
        ) {
          return;
        }

        const audio = audioRef.current;
        if (audio?.ended) {
          return;
        }
        const samples = samplesRef.current;
        const hasMoreTrackDuration =
          durationSecRef.current > 0 &&
          pausedMediaTimeRef.current < durationSecRef.current - 0.5;
        if (
          isStreamCompleteRef.current &&
          samples.length > 0 &&
          currentSampleIdxRef.current >= samples.length &&
          pendingInitialSeekRef.current === null &&
          pendingRangeSeekTargetRef.current === null &&
          !hasMoreTrackDuration
        ) {
          return;
        }

        // Refresh live progress (also covers background tabs when rAF is throttled)
        if (
          audio &&
          audio.getAttribute('src') &&
          !audio.paused &&
          !audio.seeking &&
          audio.readyState >= 2 &&
          desiredAudioSeekRef.current === null
        ) {
          recordPlaybackProgress(audio.currentTime);
        }
        if (
          pendingInitialSeekRef.current === null &&
          pendingRangeSeekTargetRef.current === null &&
          pausedMediaTimeRef.current > 0
        ) {
          recordPlaybackProgress(pausedMediaTimeRef.current);
        }

        const isStartingUp =
          !activeMp4SessionRef.current?.decoderReady ||
          (!hasAudioStartedInSessionRef.current &&
            pausedMediaTimeRef.current === 0);
        const stallTimeoutMs = isStartingUp
          ? INITIAL_BUFFER_STALL_TIMEOUT_MS
          : PLAYBACK_STALL_TIMEOUT_MS;

        if (
          performance.now() - lastProgressWallMsRef.current >=
          stallTimeoutMs
        ) {
          triggerStallStopAndPlayRecovery(loadSessionIdRef.current);
        }
      };

      const stallWatchdogId = window.setInterval(
        checkPlaybackStall,
        PLAYBACK_STALL_CHECK_INTERVAL_MS
      );
      return () => {
        window.clearInterval(stallWatchdogId);
      };
    }, [
      attemptAudioPlaySynced,
      clearStallRecoveryTimer,
      recordPlaybackProgress,
      resetStallProgressClock,
      syncAudioCurrentTime,
      syncVideoOnlyToSeconds,
      triggerHttpRangeSeek,
      videoId,
    ]);

    // Automatic 3-second A/V synchronization watchdog + focus/pageshow recovery + silent first-touch audio unlock
    useEffect(() => {
      const checkAndSyncAudioVideo = (fromUserGesture = false) => {
        if (
          !isPlayingRef.current ||
          !activeMp4SessionRef.current?.decoderReady ||
          pendingInitialSeekRef.current !== null ||
          pendingRangeSeekTargetRef.current !== null ||
          samplesRef.current.length === 0 ||
          audioFailedRef.current
        ) {
          return;
        }
        const audio = audioRef.current;
        if (!audio) return;

        // Re-attach audio src if missing for the current stream
        if (!audio.getAttribute('src') && activeAudioUrlRef.current) {
          audio.src = activeAudioUrlRef.current;
          audio.muted = isMutedRef.current;
        }
        if (!audio.getAttribute('src')) return;

        // 1. If <audio> is paused while video is playing, align to live video time and start <audio>
        if (audio.paused && !audio.ended) {
          if (fromUserGesture) {
            activateWebAudioKeepAlive();
            lastGestureAudioUnlockAtRef.current = performance.now();
          }
          if (fromUserGesture || !audioPlayInFlightRef.current) {
            attemptAudioPlaySynced(
              pausedMediaTimeRef.current,
              loadSessionIdRef.current,
              { fromUserGesture }
            );
          }
          return;
        }

        // 2. Apply any deferred seek once metadata is ready
        if (desiredAudioSeekRef.current !== null && audio.readyState >= 1) {
          syncAudioCurrentTime(pausedMediaTimeRef.current, true);
          return;
        }

        // 3. If both are running, verify tight A/V sync and resync video if drift exceeds threshold
        if (!audio.paused && !audio.seeking && audio.readyState >= 2) {
          const prevIdx = currentSampleIdxRef.current - 1;
          const lastVideoPts =
            prevIdx >= 0 && prevIdx < samplesRef.current.length
              ? samplesRef.current[prevIdx].ptsSec
              : samplesRef.current[0]?.ptsSec ?? 0;
          const videoAhead =
            currentSampleIdxRef.current > 0 &&
            audio.currentTime < lastVideoPts - AV_MAX_DRIFT_SEC;
          const videoBehind = isVideoBehindAudio(
            samplesRef.current,
            currentSampleIdxRef.current,
            audio.currentTime,
            AV_MAX_DRIFT_SEC
          );
          if (videoAhead || videoBehind) {
            syncVideoOnlyToSeconds(audio.currentTime);
          }
        }
      };

      const watchdogId = window.setInterval(
        () => checkAndSyncAudioVideo(false),
        AV_SYNC_WATCHDOG_MS
      );
      const handleWindowRecover = () => checkAndSyncAudioVideo(false);
      const handleSilentGestureUnlock = (evt: Event) => {
        if ('key' in evt && typeof (evt as KeyboardEvent).key === 'string') {
          const kbEvt = evt as KeyboardEvent;
          const lower = kbEvt.key.toLowerCase();
          if (
            kbEvt.key.startsWith('Media') ||
            kbEvt.key === ' ' ||
            kbEvt.code === 'Space' ||
            lower === 'k'
          ) {
            return;
          }
        }
        const audio = audioRef.current;
        if (
          isPlayingRef.current &&
          pendingInitialSeekRef.current === null &&
          pendingRangeSeekTargetRef.current === null &&
          audio &&
          audio.getAttribute('src') &&
          audio.paused &&
          !audio.ended &&
          !audioFailedRef.current
        ) {
          checkAndSyncAudioVideo(true);
        }
      };

      window.addEventListener('focus', handleWindowRecover);
      window.addEventListener('pageshow', handleWindowRecover);
      window.addEventListener('pointerdown', handleSilentGestureUnlock, true);
      window.addEventListener('click', handleSilentGestureUnlock, true);
      window.addEventListener('keydown', handleSilentGestureUnlock, true);

      return () => {
        window.clearInterval(watchdogId);
        window.removeEventListener('focus', handleWindowRecover);
        window.removeEventListener('pageshow', handleWindowRecover);
        window.removeEventListener(
          'pointerdown',
          handleSilentGestureUnlock,
          true
        );
        window.removeEventListener('click', handleSilentGestureUnlock, true);
        window.removeEventListener('keydown', handleSilentGestureUnlock, true);
      };
    }, [attemptAudioPlaySynced, syncAudioCurrentTime, syncVideoOnlyToSeconds]);

    // Synchronize Mute state from parent deck
    useEffect(() => {
      if (audioRef.current) {
        audioRef.current.muted = isMuted;
      }
    }, [isMuted]);

    // Main 30fps requestAnimationFrame loop locked to <audio> master clock whenever audio is active
    useEffect(() => {
      let rafId = 0;

      const renderLoop = () => {
        const samples = samplesRef.current;
        if (
          isPlayingRef.current &&
          samples.length > 0 &&
          pendingInitialSeekRef.current === null &&
          pendingRangeSeekTargetRef.current === null
        ) {
          const audio = audioRef.current;
          const hasActiveAudio = Boolean(
            audio && audio.getAttribute('src') && !audioFailedRef.current
          );
          let mediaSec: number;

          if (hasActiveAudio && audio && !audio.paused) {
            // While <audio> is actively playing but seeking/buffering, hold video in lockstep
            if (
              audio.seeking ||
              audio.readyState < 2 ||
              desiredAudioSeekRef.current !== null
            ) {
              rafId = window.requestAnimationFrame(renderLoop);
              return;
            }
            mediaSec = audio.currentTime;
            clockStartRef.current = performance.now() - mediaSec * 1000;
          } else {
            // While <audio> is paused (e.g. autoplay policy pending watchdog/touch), keep video advancing smoothly
            mediaSec = (performance.now() - clockStartRef.current) / 1000;
          }

          // Recover cleanly if video drifted ahead or far behind the master clock
          // (comparing behind-drift against the NEXT sample so low-FPS / Art Track videos don't thrash)
          const prevIdx = currentSampleIdxRef.current - 1;
          const lastVideoPts =
            prevIdx >= 0 && prevIdx < samples.length
              ? samples[prevIdx].ptsSec
              : samples[0]?.ptsSec ?? 0;
          const videoAhead =
            currentSampleIdxRef.current > 0 && mediaSec < lastVideoPts - 0.5;
          const videoBehind = isVideoBehindAudio(
            samples,
            currentSampleIdxRef.current,
            mediaSec,
            1.25
          );

          if (videoAhead || videoBehind) {
            syncVideoOnlyToSeconds(mediaSec);
            recordPlaybackProgress(mediaSec);
          } else {
            pausedMediaTimeRef.current = mediaSec;
            emitTimeUpdate(mediaSec);
            recordPlaybackProgress(mediaSec);

            while (
              currentSampleIdxRef.current < samples.length &&
              samples[currentSampleIdxRef.current].ptsSec <= mediaSec + 0.015
            ) {
              decodeSampleAtIndex(currentSampleIdxRef.current);
              currentSampleIdxRef.current += 1;
            }
          }

          if (
            isStreamCompleteRef.current &&
            currentSampleIdxRef.current >= samples.length
          ) {
            const lastSample = samples[samples.length - 1];
            const lastDur =
              Number.isFinite(lastSample.durationSec) &&
              lastSample.durationSec > 0
                ? lastSample.durationSec
                : 0.033;
            const videoEndSec = Math.max(
              lastSample.ptsSec + lastDur,
              durationSecRef.current
            );
            const audioStillPlaying = Boolean(
              hasActiveAudio && audio && !audio.paused && !audio.ended
            );
            const reachedEnd = audioStillPlaying
              ? false
              : mediaSec >= videoEndSec - 0.05 ||
                Boolean(hasActiveAudio && audio?.ended);

            if (reachedEnd) {
              if (loopCurrentVideoRef.current) {
                performUserSeek(0);
              } else {
                pauseSynchronized();
                onEndedRef.current();
              }
            }
          }
        }

        rafId = window.requestAnimationFrame(renderLoop);
      };

      rafId = window.requestAnimationFrame(renderLoop);
      return () => window.cancelAnimationFrame(rafId);
    }, [
      decodeSampleAtIndex,
      emitTimeUpdate,
      pauseSynchronized,
      performUserSeek,
      recordPlaybackProgress,
      syncVideoOnlyToSeconds,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          playSynchronizedFromGesture();
        },
        pause: () => {
          pauseSynchronized();
        },
        togglePlay: () => {
          const audio = audioRef.current;
          const justUnlockedAudio =
            performance.now() - lastGestureAudioUnlockAtRef.current < 400;
          const needsAudioStart =
            audioAutoplayBlockedRef.current ||
            Boolean(
              isPlayingRef.current &&
                audio &&
                audio.getAttribute('src') &&
                audio.paused &&
                !audioFailedRef.current
            );
          if (!isPlayingRef.current || needsAudioStart || justUnlockedAudio) {
            playSynchronizedFromGesture();
          } else {
            pauseSynchronized();
          }
        },
        seekBy: (deltaSeconds: number) => {
          performUserSeek(pausedMediaTimeRef.current + deltaSeconds);
        },
        seekTo: (targetSeconds: number) => {
          performUserSeek(targetSeconds);
        },
        toggleMute: () => {
          const next = !isMutedRef.current;
          onMuteStateChangeRef.current(next);
        },
        resync: () => {
          if (samplesRef.current.length > 0) {
            seekToSeconds(pausedMediaTimeRef.current);
            playSynchronizedFromGesture();
          } else {
            void startVideoSession({ isRetry: false, forceRefresh: true });
          }
        },
      }),
      [
        pauseSynchronized,
        performUserSeek,
        playSynchronizedFromGesture,
        seekToSeconds,
        startVideoSession,
      ]
    );

    return (
      <div className="canvas-mode-stage" id="local-mode-canvas-stage">
        {/* Pure WebGL HTML5 <canvas> surface (NO <video> element in DOM) */}
        <canvas
          ref={canvasRef}
          id="local-mode-h264-canvas"
          className="canvas-mode-stage__canvas"
          width={640}
          height={360}
          onClick={() => {
            const audio = audioRef.current;
            const justUnlockedAudio =
              performance.now() - lastGestureAudioUnlockAtRef.current < 400;
            const needsAudioStart =
              audioAutoplayBlockedRef.current ||
              Boolean(
                isPlayingRef.current &&
                  audio &&
                  audio.getAttribute('src') &&
                  audio.paused &&
                  !audioFailedRef.current
              );
            if (!isPlayingRef.current || needsAudioStart || justUnlockedAudio) {
              playSynchronizedFromGesture();
            } else {
              pauseSynchronized();
            }
          }}
        />

        {/* Loading or Error status overlay for non-catalog YouTube streams so user never sees a wrong video */}
        {(isBufferingStream || streamError) && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              padding: '24px',
              textAlign: 'center',
              background: 'rgba(8, 11, 16, 0.82)',
              pointerEvents: streamError ? 'auto' : 'none',
              zIndex: 4,
            }}
          >
            <div
              style={{
                fontSize: '14px',
                fontWeight: 600,
                color: '#f4f6fb',
                maxWidth: '520px',
              }}
            >
              {videoTitle} ({videoId})
            </div>
            <div
              style={{
                fontSize: '12px',
                color: streamError ? '#ff8a8a' : '#9fb0c7',
                maxWidth: '540px',
                lineHeight: 1.45,
              }}
            >
              {streamError || statusText}
            </div>
            {streamError && retryPhase === 'retrying' && retryAttempt > 0 && (
              <div
                style={{
                  fontSize: '12px',
                  color: '#9fb0c7',
                }}
              >
                {tr('localPlayer.retryingLabel', {
                  attempt: retryAttempt + 1,
                  max: MAX_LOAD_ATTEMPTS,
                })}
              </div>
            )}
            {streamError && retryPhase === 'skipping' && (
              <div
                style={{
                  fontSize: '12px',
                  color: '#9fb0c7',
                }}
              >
                {tr('localPlayer.skippingNext', { max: MAX_LOAD_ATTEMPTS })}
              </div>
            )}
            {streamError && retryPhase === 'exhausted' && (
              <div
                style={{
                  fontSize: '12px',
                  color: '#9fb0c7',
                }}
              >
                {tr('localPlayer.exhausted', { max: MAX_LOAD_ATTEMPTS })}
              </div>
            )}
            {streamError && (
              <button
                type="button"
                className="canvas-hud-btn canvas-hud-btn--active"
                onClick={() =>
                  void startVideoSession({ isRetry: false, forceRefresh: true })
                }
              >
                <RefreshCw size={12} />
                <span>{tr('localPlayer.retryBtn', { videoId })}</span>
              </button>
            )}
          </div>
        )}

        {/* Pure HTML5 <audio> element as master clock for synchronized playback in Drive mode */}
        <audio
          ref={audioRef}
          preload="auto"
          style={{ display: 'none' }}
          onLoadedMetadata={() => {
            const audio = audioRef.current;
            if (
              audio &&
              Number.isFinite(audio.duration) &&
              audio.duration > durationSecRef.current + 0.5
            ) {
              emitTimeUpdate(
                pendingInitialSeekRef.current ?? pausedMediaTimeRef.current,
                audio.duration
              );
            }
            if (desiredAudioSeekRef.current !== null) {
              const target = isPlayingRef.current
                ? pausedMediaTimeRef.current
                : desiredAudioSeekRef.current;
              syncAudioCurrentTime(target, true);
            }
            if (
              isPlayingRef.current &&
              Boolean(activeMp4SessionRef.current?.decoderReady) &&
              pendingInitialSeekRef.current === null &&
              pendingRangeSeekTargetRef.current === null &&
              audio?.paused
            ) {
              attemptAudioPlaySynced(
                pausedMediaTimeRef.current,
                loadSessionIdRef.current
              );
            }
          }}
          onDurationChange={() => {
            const audio = audioRef.current;
            if (
              audio &&
              Number.isFinite(audio.duration) &&
              audio.duration > durationSecRef.current + 0.5
            ) {
              emitTimeUpdate(
                pendingInitialSeekRef.current ?? pausedMediaTimeRef.current,
                audio.duration
              );
            }
          }}
          onCanPlay={() => {
            if (
              isPlayingRef.current &&
              Boolean(activeMp4SessionRef.current?.decoderReady) &&
              pendingInitialSeekRef.current === null &&
              pendingRangeSeekTargetRef.current === null &&
              audioRef.current?.paused &&
              !audioAutoplayBlockedRef.current &&
              !audioPlayInFlightRef.current
            ) {
              attemptAudioPlaySynced(
                pausedMediaTimeRef.current,
                loadSessionIdRef.current
              );
            }
          }}
          onSeeked={() => {
            if (
              isPlayingRef.current &&
              Boolean(activeMp4SessionRef.current?.decoderReady) &&
              pendingInitialSeekRef.current === null &&
              pendingRangeSeekTargetRef.current === null &&
              audioRef.current?.paused &&
              !audioAutoplayBlockedRef.current &&
              !audioPlayInFlightRef.current
            ) {
              attemptAudioPlaySynced(
                pausedMediaTimeRef.current,
                loadSessionIdRef.current
              );
            }
          }}
          onPlay={() => {
            const audio = audioRef.current;
            if (
              !audio ||
              !audio.getAttribute('src') ||
              audioPlayInFlightRef.current ||
              pendingInitialSeekRef.current !== null ||
              pendingRangeSeekTargetRef.current !== null
            ) {
              return;
            }
            if (!isPlayingRef.current && !audio.paused) {
              userInitiatedPauseRef.current = false;
              isPlayingRef.current = true;
              activateWebAudioKeepAlive();
              const cur = audio.currentTime || pausedMediaTimeRef.current;
              clockStartRef.current = performance.now() - cur * 1000;
              resetStallProgressClock(cur, { resetRecoveryCount: true });
              onPlayStateChangeRef.current(true);
            }
          }}
          onPlaying={() => {
            const audio = audioRef.current;
            if (!audio) return;
            hasAudioStartedInSessionRef.current = true;
            audioAutoplayBlockedRef.current = false;
            if (desiredAudioSeekRef.current !== null) {
              syncAudioCurrentTime(pausedMediaTimeRef.current, true);
              return;
            }
            clockStartRef.current =
              performance.now() - audio.currentTime * 1000;
            if (
              samplesRef.current.length > 0 &&
              pendingInitialSeekRef.current === null &&
              pendingRangeSeekTargetRef.current === null
            ) {
              const prevIdx = currentSampleIdxRef.current - 1;
              const lastVideoPts =
                prevIdx >= 0 && prevIdx < samplesRef.current.length
                  ? samplesRef.current[prevIdx].ptsSec
                  : samplesRef.current[0]?.ptsSec ?? 0;
              const videoAhead =
                currentSampleIdxRef.current > 0 &&
                audio.currentTime < lastVideoPts - AV_MAX_DRIFT_SEC;
              const videoBehind = isVideoBehindAudio(
                samplesRef.current,
                currentSampleIdxRef.current,
                audio.currentTime,
                AV_MAX_DRIFT_SEC
              );
              if (videoAhead || videoBehind) {
                syncVideoOnlyToSeconds(audio.currentTime);
              }
            }
          }}
          onTimeUpdate={() => {
            const audio = audioRef.current;
            if (
              audio &&
              audio.getAttribute('src') &&
              !audio.paused &&
              !audio.seeking &&
              audio.readyState >= 2 &&
              desiredAudioSeekRef.current === null
            ) {
              recordPlaybackProgress(audio.currentTime);
            }
          }}
          onPause={() => {
            const audio = audioRef.current;
            const atTrackEnd =
              Boolean(audio?.ended) ||
              Boolean(
                audio &&
                  Number.isFinite(audio.duration) &&
                  audio.duration > 0 &&
                  audio.currentTime >= audio.duration - 0.25
              );
            if (
              !audio ||
              !audio.getAttribute('src') ||
              atTrackEnd ||
              userInitiatedPauseRef.current ||
              !isPlayingRef.current ||
              pendingInitialSeekRef.current !== null ||
              pendingRangeSeekTargetRef.current !== null
            ) {
              return;
            }
            // When <audio> was already actively playing and not seeking/buffering,
            // treat an external pause as an intentional Tesla Miniplayer / Steering Wheel / OS pause
            // instead of fighting the car by forcing play back.
            if (
              hasAudioStartedInSessionRef.current &&
              !audio.seeking &&
              audio.readyState >= 2 &&
              desiredAudioSeekRef.current === null
            ) {
              pauseSynchronized();
              return;
            }
            const sessionId = loadSessionIdRef.current;
            window.setTimeout(() => {
              if (
                sessionId === loadSessionIdRef.current &&
                isPlayingRef.current &&
                !userInitiatedPauseRef.current &&
                pendingRangeSeekTargetRef.current === null &&
                audioRef.current?.paused
              ) {
                attemptAudioPlaySynced(pausedMediaTimeRef.current, sessionId);
              }
            }, 150);
          }}
          onError={() => {
            const audio = audioRef.current;
            if (!audio || !audio.getAttribute('src')) return;
            const currentSrc = audio.getAttribute('src') || '';
            const fallbackUrl = fallbackAudioUrlRef.current;
            if (fallbackUrl && currentSrc !== fallbackUrl) {
              activeAudioUrlRef.current = fallbackUrl;
              desiredAudioSeekRef.current = pausedMediaTimeRef.current;
              audio.src = fallbackUrl;
              audio.muted = isMutedRef.current;
              audio.load();
              if (
                isPlayingRef.current &&
                Boolean(activeMp4SessionRef.current?.decoderReady)
              ) {
                attemptAudioPlaySynced(
                  pausedMediaTimeRef.current,
                  loadSessionIdRef.current
                );
              }
            } else if (
              activeAudioUrlRef.current &&
              audioErrorRetryCountRef.current < 1
            ) {
              audioErrorRetryCountRef.current += 1;
              const retrySessionId = loadSessionIdRef.current;
              const retryUrl = activeAudioUrlRef.current;
              window.setTimeout(() => {
                if (
                  retrySessionId !== loadSessionIdRef.current ||
                  !audioRef.current ||
                  activeAudioUrlRef.current !== retryUrl
                ) {
                  return;
                }
                desiredAudioSeekRef.current = pausedMediaTimeRef.current;
                audioRef.current.src = retryUrl;
                audioRef.current.muted = isMutedRef.current;
                audioRef.current.load();
                if (
                  isPlayingRef.current &&
                  Boolean(activeMp4SessionRef.current?.decoderReady)
                ) {
                  attemptAudioPlaySynced(
                    pausedMediaTimeRef.current,
                    retrySessionId
                  );
                }
              }, 400);
            } else {
              audioFailedRef.current = true;
            }
          }}
        />
      </div>
    );
  }
);

LocalModeCanvasPlayer.displayName = 'LocalModeCanvasPlayer';
