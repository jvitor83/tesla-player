import {
  useEffect,
  useRef,
  useState,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { RefreshCw, Cloud, Tv } from 'lucide-react';
import type { IptvChannel } from '../types/tesla';
import { WebGLYuvRenderer } from '../utils/webglYuvRenderer';
import {
  activateWebAudioKeepAlive,
  suspendWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import { iptvFetch, IptvTransportError } from '../services/iptv/iptvTransport';
import {
  MpegTsDemuxer,
  type DemuxedAudioFrame,
  type DemuxedVideoFrame,
} from '../services/iptv/mpegTsDemuxer';
import { Fmp4StreamDemuxer } from '../services/iptv/fmp4Demuxer';
import { runHlsPlaybackLoop } from '../services/iptv/hlsStreamLoader';
import { LiveAudioEngine } from '../services/iptv/liveAudioEngine';
import {
  clearIptvVodProgress,
  loadIptvVodProgress,
  saveIptvVodProgress,
} from '../services/iptv/iptvStorage';
import { t, useI18n } from '../i18n';

export interface IptvStreamStatusInfo {
  state: 'idle' | 'loading' | 'playing' | 'reconnecting' | 'error';
  resolution?: string;
  codecLabel?: string;
  streamMode?: 'HLS' | 'MPEG-TS' | 'MP4';
  viaWorker?: boolean;
  audioWarning?: string | null;
  isVodSeekable?: boolean;
  durationSec?: number;
}

export interface IptvCanvasPlayerHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (targetSeconds: number) => void;
  toggleMute: () => void;
  reconnect: () => void;
  preparePlaybackFromGesture: () => void;
}

interface IptvCanvasPlayerProps {
  channel: IptvChannel | null;
  playRequestNonce?: number;
  isPlaying: boolean;
  isMuted: boolean;
  onPlayStateChange: (playing: boolean) => void;
  onMuteStateChange: (muted: boolean) => void;
  onStreamInfoChange?: (info: IptvStreamStatusInfo) => void;
  onTimeUpdate?: (currentTimeSec: number, durationSec: number) => void;
  onBufferUpdate?: (bufferedStartSec: number, bufferedEndSec: number) => void;
  onSeekingStateChange?: (isSeeking: boolean) => void;
  onEnded?: () => boolean | void;
  onOpenWorkerSettings?: () => void;
}

interface ActiveVodMp4Session {
  sessionId: number;
  finalUrl: string;
  viaWorker: boolean;
  userAgent?: string;
  referrer?: string;
  demuxer: Fmp4StreamDemuxer;
  rangeAbortController: AbortController | null;
  rangeSeq: number;
  totalBytes: number;
}

interface WorkerPictureReadyMessage {
  type: 'pictureReady' | 'decoderReady';
  width?: number;
  height?: number;
  renderStateId?: number;
  data?: ArrayBuffer;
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

function parseExpectedResponseTotalBytes(
  response: Response,
  startOffset: number
): number {
  const cr = response.headers.get('content-range');
  if (cr) {
    const match = cr.match(/bytes\s+\d+-(\d+)\/(\d+|\*)/i);
    if (match) {
      if (match[2] && match[2] !== '*') {
        const total = Number.parseInt(match[2], 10);
        if (Number.isFinite(total) && total > 0) return total;
      }
      const end = Number.parseInt(match[1], 10);
      if (Number.isFinite(end) && end >= 0) return end + 1;
    }
  }
  if (!response.headers.get('content-encoding')) {
    const cl = response.headers.get('content-length');
    if (cl) {
      const len = Number.parseInt(cl, 10);
      if (Number.isFinite(len) && len > 0) {
        return startOffset + len;
      }
    }
  }
  return 0;
}

const MAX_ENCODED_VIDEO_QUEUE = 600;
const MAX_ENCODED_AUDIO_QUEUE = 1200;
const MAX_DECODED_VIDEO_QUEUE = 48;
const LIVE_CATCHUP_THRESHOLD_SEC = 10.0;
const LIVE_CATCHUP_TARGET_LAG_SEC = 1.75;
const STALL_WATCHDOG_MS = 12_000;
const MAX_AUTO_RECONNECTS = 4;

function getVideoDecoderConfigKey(frame: DemuxedVideoFrame): string {
  const mode = frame.description
    ? `desc:${frame.description.byteLength}`
    : 'annexb';
  return `${frame.codec}:${frame.codecString}:${mode}`;
}

function looksLikeVodUrl(url: string): boolean {
  return (
    /\/(?:movie|movies|series|vod)\//i.test(url) ||
    /\.(?:mp4|m4v|mov)(?:$|[?#])/i.test(url)
  );
}

function looksLikeTsBytes(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, 188 * 4);
  for (let i = 0; i + 188 < limit; i++) {
    if (bytes[i] === 0x47 && bytes[i + 188] === 0x47) {
      return true;
    }
  }
  return bytes.byteLength >= 4 && bytes[0] === 0x47;
}

function looksLikeMp4Bytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  const tag = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  return tag === 'ftyp' || tag === 'styp' || tag === 'moov' || tag === 'moof';
}

function looksLikeTextPlaylist(bytes: Uint8Array): boolean {
  const len = Math.min(bytes.byteLength, 256);
  let start = 0;
  // Skip UTF-8 BOM
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3;
  }
  let text = '';
  for (let i = start; i < len; i++) {
    text += String.fromCharCode(bytes[i]);
  }
  return text.trimStart().startsWith('#EXTM3U');
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export const IptvCanvasPlayer = forwardRef<
  IptvCanvasPlayerHandle,
  IptvCanvasPlayerProps
>(
  (
    {
      channel,
      playRequestNonce = 0,
      isPlaying,
      isMuted,
      onPlayStateChange,
      onMuteStateChange,
      onStreamInfoChange,
      onTimeUpdate,
      onBufferUpdate,
      onSeekingStateChange,
      onEnded,
      onOpenWorkerSettings,
    },
    ref
  ) => {
    const { t: tr } = useI18n();
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const webglRendererRef = useRef<WebGLYuvRenderer | null>(null);

    const sessionIdRef = useRef<number>(0);
    const abortControllerRef = useRef<AbortController | null>(null);
    const sharedAudioCtxRef = useRef<AudioContext | null>(null);
    const outputAudioRef = useRef<HTMLAudioElement | null>(null);
    const sharedMediaStreamDestRef =
      useRef<MediaStreamAudioDestinationNode | null>(null);
    const sharedKeepLiveSourceRef = useRef<ConstantSourceNode | null>(null);
    const internalAudioPauseRef = useRef<boolean>(false);
    const outputAudioPlayInFlightRef = useRef<boolean>(false);
    const hasOutputAudioPlayedRef = useRef<boolean>(false);
    const lastGestureAudioUnlockAtRef = useRef<number>(0);
    const audioEngineRef = useRef<LiveAudioEngine | null>(null);

    // WebCodecs VideoDecoder & TinyH264 WASM fallback refs
    const videoDecoderRef = useRef<VideoDecoder | null>(null);
    const videoDecoderConfigKeyRef = useRef<string>('');
    const videoDecoderUsesDescriptionRef = useRef<boolean>(false);
    const videoDecoderConfiguringRef = useRef<boolean>(false);
    const videoDecoderSawKeyRef = useRef<boolean>(false);
    const usingTinyH264Ref = useRef<boolean>(false);
    const workerRef = useRef<Worker | null>(null);
    const workerReadyRef = useRef<boolean>(false);
    const renderStateIdRef = useRef<number>(1);

    // Bounded queues
    const encodedVideoQueueRef = useRef<DemuxedVideoFrame[]>([]);
    const encodedAudioQueueRef = useRef<DemuxedAudioFrame[]>([]);
    const decodedVideoFramesRef = useRef<VideoFrame[]>([]);

    // Clock & health tracking
    const alignedStartPtsRef = useRef<number | null>(null);
    const alignedAtMsRef = useRef<number>(0);
    const hadAudioFramesRef = useRef<boolean>(false);
    const audioClockLostAtMsRef = useRef<number>(0);
    const isLiveStreamRef = useRef<boolean>(false);
    const vodStreamEndedRef = useRef<boolean>(false);
    const vodDecoderFlushedRef = useRef<boolean>(false);
    const vodDecoderFlushPendingRef = useRef<boolean>(false);
    const vodAudioFlushedRef = useRef<boolean>(false);
    const vodEndedEmittedRef = useRef<boolean>(false);
    const maxDemuxedPtsSecRef = useRef<number>(0);
    const activeVodMp4Ref = useRef<ActiveVodMp4Session | null>(null);
    const activeSessionChannelRef = useRef<IptvChannel | null>(null);
    const pendingInitialSeekSecRef = useRef<number | null>(null);
    const hlsVodStartOffsetSecRef = useRef<number>(0);
    const allowProgressSaveRef = useRef<boolean>(false);
    const lastSavedVodProgressAtRef = useRef<number>(0);
    const lastSavedVodProgressSecRef = useRef<number>(-1);
    const vodDurationSecRef = useRef<number>(0);
    const vodIsSeekableRef = useRef<boolean>(false);
    const vodCurrentSecRef = useRef<number>(0);
    const isVodSeekingRef = useRef<boolean>(false);
    const lastEmittedVodSecRef = useRef<number>(-1);
    const lastEmittedVodDurRef = useRef<number>(-1);
    const lastEmittedVodBufStartRef = useRef<number>(-1);
    const lastEmittedVodBufEndRef = useRef<number>(-1);
    const fallbackClockAnchorRef = useRef<{
      mediaPtsSec: number;
      perfNowMs: number;
    } | null>(null);
    const lastFrameRenderedAtRef = useRef<number>(0);
    const streamConnectedAtRef = useRef<number>(0);
    const reconnectAttemptsRef = useRef<number>(0);
    const currentResolutionRef = useRef<string>('');
    const currentCodecLabelRef = useRef<string>('');
    const currentStreamModeRef = useRef<'HLS' | 'MPEG-TS' | 'MP4' | undefined>(
      undefined
    );
    const currentViaWorkerRef = useRef<boolean>(false);
    const audioWarningRef = useRef<string | null>(null);

    const isPlayingRef = useRef<boolean>(isPlaying);
    const isMutedRef = useRef<boolean>(isMuted);
    const channelRef = useRef<IptvChannel | null>(channel);
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    const onMuteStateChangeRef = useRef(onMuteStateChange);
    const onStreamInfoChangeRef = useRef(onStreamInfoChange);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onBufferUpdateRef = useRef(onBufferUpdate);
    const onSeekingStateChangeRef = useRef(onSeekingStateChange);
    const onEndedRef = useRef(onEnded);

    const [statusText, setStatusText] = useState<string>(() =>
      t('iptv.canvas.selectToPlay')
    );
    const [streamError, setStreamError] = useState<string | null>(null);
    const [needsWorkerCta, setNeedsWorkerCta] = useState<boolean>(false);
    const [isBuffering, setIsBuffering] = useState<boolean>(false);
    const [audioWarning, setAudioWarning] = useState<string | null>(null);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
      isMutedRef.current = isMuted;
      channelRef.current = channel;
      onPlayStateChangeRef.current = onPlayStateChange;
      onMuteStateChangeRef.current = onMuteStateChange;
      onStreamInfoChangeRef.current = onStreamInfoChange;
      onTimeUpdateRef.current = onTimeUpdate;
      onBufferUpdateRef.current = onBufferUpdate;
      onSeekingStateChangeRef.current = onSeekingStateChange;
      onEndedRef.current = onEnded;
    }, [
      channel,
      isMuted,
      isPlaying,
      onBufferUpdate,
      onEnded,
      onMuteStateChange,
      onPlayStateChange,
      onSeekingStateChange,
      onStreamInfoChange,
      onTimeUpdate,
    ]);

    const emitStreamInfo = useCallback(
      (state: IptvStreamStatusInfo['state']) => {
        onStreamInfoChangeRef.current?.({
          state,
          resolution: currentResolutionRef.current || undefined,
          codecLabel: currentCodecLabelRef.current || undefined,
          streamMode: currentStreamModeRef.current,
          viaWorker: currentViaWorkerRef.current,
          audioWarning: audioWarningRef.current,
          isVodSeekable: vodIsSeekableRef.current,
          durationSec: vodDurationSecRef.current || undefined,
        });
      },
      []
    );

    const emitVodTimeUpdate = useCallback(
      (currentSec: number, durationSec?: number) => {
        if (typeof durationSec === 'number') {
          vodDurationSecRef.current = Math.max(0, durationSec);
        }
        const curFloor = Math.max(0, Math.floor(currentSec));
        const durFloor = Math.max(0, Math.floor(vodDurationSecRef.current));
        if (
          curFloor !== lastEmittedVodSecRef.current ||
          durFloor !== lastEmittedVodDurRef.current
        ) {
          lastEmittedVodSecRef.current = curFloor;
          lastEmittedVodDurRef.current = durFloor;
          onTimeUpdateRef.current?.(curFloor, durFloor);
        }
      },
      []
    );

    const emitVodBufferUpdate = useCallback(
      (startSec: number, endSec: number) => {
        const dur = vodDurationSecRef.current;
        const safeStart = Math.max(0, Math.floor(startSec));
        const clampedEnd = dur > 0 ? Math.min(endSec, dur) : endSec;
        const safeEnd = Math.max(safeStart, Math.ceil(clampedEnd));
        if (
          safeStart !== lastEmittedVodBufStartRef.current ||
          safeEnd !== lastEmittedVodBufEndRef.current
        ) {
          lastEmittedVodBufStartRef.current = safeStart;
          lastEmittedVodBufEndRef.current = safeEnd;
          onBufferUpdateRef.current?.(safeStart, safeEnd);
        }
      },
      []
    );

    // Initialize WebGL renderer on mount
    useEffect(() => {
      if (canvasRef.current && !webglRendererRef.current) {
        webglRendererRef.current = new WebGLYuvRenderer(canvasRef.current);
      }
    }, []);

    const closeAllDecodedVideoFrames = useCallback(() => {
      const frames = decodedVideoFramesRef.current.splice(0);
      for (const vf of frames) {
        try {
          vf.close();
        } catch {
          // ignore
        }
      }
    }, []);

    const getOrCreateSharedAudioContext = useCallback((): AudioContext | null => {
      if (typeof window === 'undefined') return null;
      if (
        sharedAudioCtxRef.current &&
        sharedAudioCtxRef.current.state !== 'closed'
      ) {
        return sharedAudioCtxRef.current;
      }
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioContextClass) return null;
      try {
        sharedAudioCtxRef.current = new AudioContextClass();
      } catch {
        sharedAudioCtxRef.current = null;
      }
      return sharedAudioCtxRef.current;
    }, []);

    // Route Web Audio GainNode -> MediaStreamAudioDestinationNode -> hidden <audio>
    // so Chromium/Tesla registers MediaSession and Miniplayer controls for IPTV.
    const getOrCreateOutputDestination = useCallback(
      (ctx: AudioContext): AudioNode | null => {
        const audioEl = outputAudioRef.current;
        if (
          !audioEl ||
          typeof ctx.createMediaStreamDestination !== 'function'
        ) {
          return null;
        }
        if (
          sharedMediaStreamDestRef.current &&
          sharedMediaStreamDestRef.current.context === ctx
        ) {
          if (audioEl.srcObject !== sharedMediaStreamDestRef.current.stream) {
            audioEl.srcObject = sharedMediaStreamDestRef.current.stream;
          }
          return sharedMediaStreamDestRef.current;
        }
        try {
          const dest = ctx.createMediaStreamDestination();
          // Keep MediaStreamTrack ticking silently during buffering/channel switches
          if (typeof ctx.createConstantSource === 'function') {
            try {
              const keepLive = ctx.createConstantSource();
              keepLive.offset.value = 0;
              keepLive.connect(dest);
              keepLive.start();
              sharedKeepLiveSourceRef.current = keepLive;
            } catch {
              // ignore if ConstantSourceNode is unavailable
            }
          }
          sharedMediaStreamDestRef.current = dest;
          audioEl.srcObject = dest.stream;
          audioEl.muted = false;
          return dest;
        } catch {
          sharedMediaStreamDestRef.current = null;
          return null;
        }
      },
      []
    );

    const syncOutputAudioPlayback = useCallback(
      (shouldPlay: boolean) => {
        const audioEl = outputAudioRef.current;
        if (!audioEl) return;
        if (shouldPlay) {
          const sharedCtx = getOrCreateSharedAudioContext();
          if (sharedCtx) {
            getOrCreateOutputDestination(sharedCtx);
          }
          internalAudioPauseRef.current = false;
          if (audioEl.srcObject && audioEl.paused) {
            audioEl.muted = false;
            outputAudioPlayInFlightRef.current = true;
            audioEl
              .play()
              .then(() => {
                outputAudioPlayInFlightRef.current = false;
                if (internalAudioPauseRef.current && !audioEl.paused) {
                  audioEl.pause();
                } else if (!audioEl.paused) {
                  hasOutputAudioPlayedRef.current = true;
                }
              })
              .catch(() => {
                outputAudioPlayInFlightRef.current = false;
                hasOutputAudioPlayedRef.current = false;
              });
          } else if (audioEl.srcObject && !audioEl.paused) {
            hasOutputAudioPlayedRef.current = true;
          }
        } else {
          internalAudioPauseRef.current = true;
          outputAudioPlayInFlightRef.current = false;
          hasOutputAudioPlayedRef.current = false;
          if (!audioEl.paused) {
            audioEl.pause();
          }
        }
      },
      [getOrCreateOutputDestination, getOrCreateSharedAudioContext]
    );

    const closeVideoDecoder = useCallback(() => {
      if (videoDecoderRef.current) {
        try {
          videoDecoderRef.current.close();
        } catch {
          // ignore
        }
        videoDecoderRef.current = null;
      }
      videoDecoderConfigKeyRef.current = '';
      videoDecoderUsesDescriptionRef.current = false;
      videoDecoderConfiguringRef.current = false;
      videoDecoderSawKeyRef.current = false;
      usingTinyH264Ref.current = false;
    }, []);

    const postNaluToTinyH264 = useCallback(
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

    const ensureTinyH264Worker = useCallback(
      (spsList: Uint8Array[], ppsList: Uint8Array[]): Promise<number> => {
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
                    msg.width,
                    msg.height
                  );
                  lastFrameRenderedAtRef.current = performance.now();
                  if (isVodSeekingRef.current) {
                    isVodSeekingRef.current = false;
                    onSeekingStateChangeRef.current?.(false);
                  }
                  const resStr = `${msg.width}x${msg.height}`;
                  if (currentResolutionRef.current !== resStr) {
                    currentResolutionRef.current = resStr;
                    setIsBuffering(false);
                    emitStreamInfo('playing');
                  }
                }
              }
            );
            workerRef.current = worker;
          }

          const prevId = renderStateIdRef.current;
          if (workerReadyRef.current) {
            workerRef.current.postMessage({
              type: 'release',
              renderStateId: prevId,
            });
          }
          const nextId = prevId + 1;
          renderStateIdRef.current = nextId;

          const sendParams = () => {
            for (const sps of spsList) postNaluToTinyH264(sps, nextId);
            for (const pps of ppsList) postNaluToTinyH264(pps, nextId);
            resolve(nextId);
          };

          if (workerReadyRef.current) {
            sendParams();
          } else {
            const onReady = (e: MessageEvent<WorkerPictureReadyMessage>) => {
              if (e.data?.type === 'decoderReady') {
                workerRef.current?.removeEventListener('message', onReady);
                workerReadyRef.current = true;
                sendParams();
              }
            };
            workerRef.current.addEventListener('message', onReady);
          }
        });
      },
      [emitStreamInfo, postNaluToTinyH264]
    );

    const configureVideoDecoderForFrame = useCallback(
      async (frame: DemuxedVideoFrame, sessionId: number) => {
        videoDecoderConfiguringRef.current = true;
        const configKey = getVideoDecoderConfigKey(frame);

        try {
          if (typeof window.VideoDecoder !== 'undefined') {
            let cfg: VideoDecoderConfig = {
              codec: frame.codecString,
              ...(frame.description ? { description: frame.description } : {}),
            };
            let useDescription = Boolean(frame.description && frame.avccData);
            let support = await window.VideoDecoder.isConfigSupported(cfg);
            if (sessionId !== sessionIdRef.current) return;

            if (!support.supported && frame.description) {
              const annexCfg: VideoDecoderConfig = {
                codec: frame.codecString,
              };
              const annexSupport =
                await window.VideoDecoder.isConfigSupported(annexCfg);
              if (sessionId !== sessionIdRef.current) return;
              if (annexSupport.supported) {
                cfg = annexCfg;
                support = annexSupport;
                useDescription = false;
              }
            }

            if (support.supported) {
              closeVideoDecoder();
              const decoder = new window.VideoDecoder({
                output: (videoFrame) => {
                  if (sessionId !== sessionIdRef.current) {
                    try {
                      videoFrame.close();
                    } catch {
                      // ignore
                    }
                    return;
                  }
                  const queue = decodedVideoFramesRef.current;
                  // Keep decoded queue sorted by PTS for B-frame reordering
                  let inserted = false;
                  for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i].timestamp <= videoFrame.timestamp) {
                      queue.splice(i + 1, 0, videoFrame);
                      inserted = true;
                      break;
                    }
                  }
                  if (!inserted) {
                    queue.unshift(videoFrame);
                  }
                  while (queue.length > MAX_DECODED_VIDEO_QUEUE) {
                    const dropped = queue.shift();
                    try {
                      dropped?.close();
                    } catch {
                      // ignore
                    }
                  }
                },
                error: () => {
                  // WebCodecs transitions VideoDecoder to 'closed' on any decode error.
                  // Clear refs immediately so the RAF loop recreates a fresh decoder on the next keyframe.
                  videoDecoderRef.current = null;
                  videoDecoderConfigKeyRef.current = '';
                  videoDecoderUsesDescriptionRef.current = false;
                  videoDecoderSawKeyRef.current = false;
                },
              });
              decoder.configure(cfg);
              videoDecoderRef.current = decoder;
              videoDecoderConfigKeyRef.current = configKey;
              videoDecoderUsesDescriptionRef.current = useDescription;
              videoDecoderSawKeyRef.current = false;
              usingTinyH264Ref.current = false;
              currentCodecLabelRef.current = `${frame.codec.toUpperCase()} WebCodecs`;
              return;
            }
          }

          // Fallback to TinyH264 WASM worker for H.264 if WebCodecs isn't available
          if (frame.codec === 'h264') {
            closeVideoDecoder();
            await ensureTinyH264Worker(frame.spsList, frame.ppsList);
            if (sessionId !== sessionIdRef.current) return;
            usingTinyH264Ref.current = true;
            videoDecoderConfigKeyRef.current = configKey;
            videoDecoderUsesDescriptionRef.current = false;
            videoDecoderSawKeyRef.current = false;
            currentCodecLabelRef.current = 'H.264 WASM';
          } else {
            throw new IptvTransportError(
              t('iptv.canvas.unsupportedVideoCodec', {
                codec: frame.codec.toUpperCase(),
                codecString: frame.codecString,
              }),
              { nonRetryable: true }
            );
          }
        } catch (err) {
          if (sessionId === sessionIdRef.current) {
            const msg =
              err instanceof Error
                ? err.message
                : t('iptv.canvas.decoderInitFailed');
            setStreamError(msg);
            setIsBuffering(false);
            emitStreamInfo('error');
          }
        } finally {
          videoDecoderConfiguringRef.current = false;
        }
      },
      [closeVideoDecoder, emitStreamInfo, ensureTinyH264Worker]
    );

    const persistCurrentVodProgress = useCallback((force = false) => {
      const ch = activeSessionChannelRef.current;
      const durationSec = vodDurationSecRef.current;
      const positionSec = vodCurrentSecRef.current;
      if (
        !ch ||
        isLiveStreamRef.current ||
        vodEndedEmittedRef.current ||
        durationSec <= 0 ||
        pendingInitialSeekSecRef.current !== null ||
        !allowProgressSaveRef.current
      ) {
        return;
      }
      const roundedSec = Math.floor(positionSec);
      const now = Date.now();
      if (
        !force &&
        lastSavedVodProgressSecRef.current === roundedSec
      ) {
        return;
      }
      if (
        !force &&
        now - lastSavedVodProgressAtRef.current < 3000 &&
        Math.abs(roundedSec - lastSavedVodProgressSecRef.current) < 3
      ) {
        return;
      }
      saveIptvVodProgress(ch, positionSec, durationSec);
      lastSavedVodProgressAtRef.current = now;
      lastSavedVodProgressSecRef.current = roundedSec;
    }, []);

    const teardownSession = useCallback(() => {
      persistCurrentVodProgress(true);
      activeSessionChannelRef.current = null;
      pendingInitialSeekSecRef.current = null;
      hlsVodStartOffsetSecRef.current = 0;
      allowProgressSaveRef.current = false;
      lastSavedVodProgressAtRef.current = 0;
      lastSavedVodProgressSecRef.current = -1;
      if (activeVodMp4Ref.current) {
        activeVodMp4Ref.current.rangeAbortController?.abort();
        activeVodMp4Ref.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      closeVideoDecoder();
      closeAllDecodedVideoFrames();
      encodedVideoQueueRef.current = [];
      encodedAudioQueueRef.current = [];
      alignedStartPtsRef.current = null;
      alignedAtMsRef.current = 0;
      hadAudioFramesRef.current = false;
      audioClockLostAtMsRef.current = 0;
      isLiveStreamRef.current = false;
      vodStreamEndedRef.current = false;
      vodDecoderFlushedRef.current = false;
      vodDecoderFlushPendingRef.current = false;
      vodAudioFlushedRef.current = false;
      vodEndedEmittedRef.current = false;
      maxDemuxedPtsSecRef.current = 0;
      vodDurationSecRef.current = 0;
      vodIsSeekableRef.current = false;
      vodCurrentSecRef.current = 0;
      isVodSeekingRef.current = false;
      lastEmittedVodSecRef.current = -1;
      lastEmittedVodDurRef.current = -1;
      lastEmittedVodBufStartRef.current = -1;
      lastEmittedVodBufEndRef.current = -1;
      onSeekingStateChangeRef.current?.(false);
      emitVodTimeUpdate(0, 0);
      emitVodBufferUpdate(0, 0);
      fallbackClockAnchorRef.current = null;
      lastFrameRenderedAtRef.current = 0;
      streamConnectedAtRef.current = 0;
      currentResolutionRef.current = '';
      currentCodecLabelRef.current = '';
      currentStreamModeRef.current = undefined;
      currentViaWorkerRef.current = false;
      audioWarningRef.current = null;
      setAudioWarning(null);

      if (audioEngineRef.current) {
        audioEngineRef.current.dispose();
        audioEngineRef.current = null;
      }
      webglRendererRef.current?.clearFrame();
    }, [
      closeAllDecodedVideoFrames,
      closeVideoDecoder,
      emitVodBufferUpdate,
      emitVodTimeUpdate,
      persistCurrentVodProgress,
    ]);

    const waitForQueueBackpressure = useCallback(async (signal: AbortSignal) => {
      while (!signal.aborted) {
        const vLen = encodedVideoQueueRef.current.length;
        const aLen = encodedAudioQueueRef.current.length;
        const videoFull =
          vLen > 120 &&
          (aLen > 20 ||
            audioWarningRef.current !== null ||
            lastFrameRenderedAtRef.current > 0);
        const audioFull = aLen > 220 && vLen > 15;
        const hardCap = vLen > 600 || aLen > 1500;
        if (!videoFull && !audioFull && !hardCap) break;
        await sleepAbortable(100, signal);
      }
    }, []);

    // HTTP Range Seek for IPTV VOD MP4 streams using mp4box.seek() + Range: bytes=<offset>-
    const seekVodMp4To = useCallback(
      (
        targetSeconds: number,
        options?: { persistProgress?: boolean }
      ): boolean => {
        const vod = activeVodMp4Ref.current;
        if (
          !vod ||
          vod.sessionId !== sessionIdRef.current ||
          !vodIsSeekableRef.current ||
          vodDurationSecRef.current <= 0
        ) {
          return false;
        }

        const clampedTarget = Math.max(
          0,
          Math.min(targetSeconds, Math.max(0, vodDurationSecRef.current - 0.5))
        );

        vod.rangeAbortController?.abort();

        const seekInfo = vod.demuxer.seek(clampedTarget, () => {
          // Flush decoders, queues & audio timeline cleanly BEFORE mp4boxfile.start() emits any already-buffered samples
          closeAllDecodedVideoFrames();
          encodedVideoQueueRef.current = [];
          encodedAudioQueueRef.current = [];
          closeVideoDecoder();
          renderStateIdRef.current += 1;
          audioEngineRef.current?.resetTimeline();
          alignedStartPtsRef.current = null;
          alignedAtMsRef.current = 0;
          audioClockLostAtMsRef.current = 0;
          fallbackClockAnchorRef.current = null;
          vodStreamEndedRef.current = false;
          vodDecoderFlushedRef.current = false;
          vodDecoderFlushPendingRef.current = false;
          vodAudioFlushedRef.current = false;
          vodEndedEmittedRef.current = false;
          maxDemuxedPtsSecRef.current = 0;
        });
        if (!seekInfo) return false;

        if (seekInfo.timeSec > maxDemuxedPtsSecRef.current) {
          maxDemuxedPtsSecRef.current = seekInfo.timeSec;
        }
        vodCurrentSecRef.current = seekInfo.timeSec;
        emitVodTimeUpdate(seekInfo.timeSec, vodDurationSecRef.current);
        emitVodBufferUpdate(
          seekInfo.timeSec,
          Math.min(
            Math.max(seekInfo.timeSec, maxDemuxedPtsSecRef.current),
            vodDurationSecRef.current
          )
        );
        if (options?.persistProgress !== false) {
          allowProgressSaveRef.current = true;
          persistCurrentVodProgress(true);
        }
        isVodSeekingRef.current = true;
        onSeekingStateChangeRef.current?.(true);

        const myRangeSeq = ++vod.rangeSeq;

        // If MP4Box already has the remaining bytes through EOF in memory, flush directly without an out-of-range HTTP request
        if (vod.totalBytes > 0 && seekInfo.offset >= vod.totalBytes) {
          vod.rangeAbortController = null;
          vod.demuxer.flush();
          vodStreamEndedRef.current = true;
          if (
            isVodSeekingRef.current &&
            encodedVideoQueueRef.current.length === 0 &&
            decodedVideoFramesRef.current.length === 0
          ) {
            isVodSeekingRef.current = false;
            onSeekingStateChangeRef.current?.(false);
          }
          return true;
        }

        const rangeController = new AbortController();
        vod.rangeAbortController = rangeController;
        const parentSignal = abortControllerRef.current?.signal;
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

        void (async () => {
          try {
            let nextRangeOffset = seekInfo.offset;
            let expectedTotalBytes = vod.totalBytes;
            let continuationRetries = 0;

            while (
              !rangeSignal.aborted &&
              vod.sessionId === sessionIdRef.current &&
              myRangeSeq === vod.rangeSeq
            ) {
              if (expectedTotalBytes > 0 && nextRangeOffset >= expectedTotalBytes) {
                vod.demuxer.flush();
                vodStreamEndedRef.current = true;
                break;
              }

              const fetched = await iptvFetch(vod.finalUrl, {
                signal: rangeSignal,
                timeoutMs: 20000,
                preferWorker: vod.viaWorker,
                userAgent: vod.userAgent,
                referrer: vod.referrer,
                range: `bytes=${nextRangeOffset}-`,
              });
              if (
                rangeSignal.aborted ||
                vod.sessionId !== sessionIdRef.current ||
                myRangeSeq !== vod.rangeSeq
              ) {
                return;
              }
              if (nextRangeOffset > seekInfo.offset && fetched.response.status !== 206) {
                break;
              }

              let fileOffset =
                fetched.response.status === 206
                  ? parseContentRangeStart(
                      fetched.response.headers.get('content-range'),
                      nextRangeOffset
                    )
                  : 0;
              const parsedTotal = parseExpectedResponseTotalBytes(
                fetched.response,
                fileOffset
              );
              if (parsedTotal > expectedTotalBytes) {
                expectedTotalBytes = parsedTotal;
                vod.totalBytes = parsedTotal;
              }

              if (!fetched.response.body) {
                const allBytes = new Uint8Array(
                  await fetched.response.arrayBuffer()
                );
                if (
                  rangeSignal.aborted ||
                  vod.sessionId !== sessionIdRef.current ||
                  myRangeSeq !== vod.rangeSeq
                ) {
                  return;
                }
                vod.demuxer.pushAtOffset(allBytes, fileOffset);
                vod.demuxer.flush();
                vodStreamEndedRef.current = true;
                if (
                  isVodSeekingRef.current &&
                  encodedVideoQueueRef.current.length === 0 &&
                  decodedVideoFramesRef.current.length === 0
                ) {
                  isVodSeekingRef.current = false;
                  onSeekingStateChangeRef.current?.(false);
                }
                return;
              }

              const startOffsetForAttempt = fileOffset;
              const reader = fetched.response.body.getReader();
              try {
                while (
                  !rangeSignal.aborted &&
                  vod.sessionId === sessionIdRef.current &&
                  myRangeSeq === vod.rangeSeq
                ) {
                  await waitForQueueBackpressure(rangeSignal);
                  if (
                    rangeSignal.aborted ||
                    vod.sessionId !== sessionIdRef.current ||
                    myRangeSeq !== vod.rangeSeq
                  ) {
                    break;
                  }
                  const { done, value } = await reader.read();
                  if (done || !value) {
                    break;
                  }
                  vod.demuxer.pushAtOffset(value, fileOffset);
                  fileOffset += value.byteLength;
                }
              } finally {
                await reader.cancel().catch(() => undefined);
              }

              if (
                rangeSignal.aborted ||
                vod.sessionId !== sessionIdRef.current ||
                myRangeSeq !== vod.rangeSeq
              ) {
                return;
              }

              if (fileOffset > startOffsetForAttempt) {
                continuationRetries = 0;
              }

              const truncatedEarly =
                expectedTotalBytes > 0 &&
                fileOffset < expectedTotalBytes - 1024 &&
                (vodDurationSecRef.current <= 0 ||
                  maxDemuxedPtsSecRef.current < vodDurationSecRef.current - 10);

              if (truncatedEarly && continuationRetries < MAX_AUTO_RECONNECTS) {
                continuationRetries += 1;
                nextRangeOffset = fileOffset;
                await sleepAbortable(600 * continuationRetries, rangeSignal);
                continue;
              }

              if (!truncatedEarly) {
                vod.demuxer.flush();
                vodStreamEndedRef.current = true;
              }
              if (
                isVodSeekingRef.current &&
                encodedVideoQueueRef.current.length === 0 &&
                decodedVideoFramesRef.current.length === 0
              ) {
                isVodSeekingRef.current = false;
                onSeekingStateChangeRef.current?.(false);
              }
              break;
            }
          } catch (seekErr) {
            if (
              !rangeSignal.aborted &&
              vod.sessionId === sessionIdRef.current &&
              myRangeSeq === vod.rangeSeq
            ) {
              if (
                seekErr instanceof IptvTransportError &&
                seekErr.statusCode === 416
              ) {
                vod.demuxer.flush();
                vodStreamEndedRef.current = true;
              }
              isVodSeekingRef.current = false;
              onSeekingStateChangeRef.current?.(false);
            }
          } finally {
            if (parentSignal) {
              parentSignal.removeEventListener('abort', onParentAbort);
            }
          }
        })();
        return true;
      },
      [
        closeAllDecodedVideoFrames,
        closeVideoDecoder,
        emitVodBufferUpdate,
        emitVodTimeUpdate,
        persistCurrentVodProgress,
        waitForQueueBackpressure,
      ]
    );

    /**
     * Trims BOTH encoded video and encoded audio to the EXACT same keyframe PTS near the live edge
     * so A/V never drifts apart after initial server bursts or transient stalls.
     * Strictly restricted to LIVE streams — never executes on VOD MP4/HLS playback.
     */
    const performCoordinatedLiveCatchup = useCallback(() => {
      if (!isLiveStreamRef.current) return;
      const vq = encodedVideoQueueRef.current;
      const aq = encodedAudioQueueRef.current;
      if (vq.length < 2) return;

      const newestPts = vq[vq.length - 1].ptsSec;
      const desiredPts = newestPts - LIVE_CATCHUP_TARGET_LAG_SEC;

      // Pick the latest keyframe at or before desiredPts (or latest available keyframe if GOP is huge)
      let keyIdx = -1;
      for (let i = vq.length - 1; i >= 0; i--) {
        if (vq[i].isKey && vq[i].ptsSec <= desiredPts) {
          keyIdx = i;
          break;
        }
      }
      if (keyIdx < 0) {
        for (let i = vq.length - 1; i >= 0; i--) {
          if (vq[i].isKey) {
            keyIdx = i;
            break;
          }
        }
      }
      if (keyIdx <= 0) return;

      const targetPts = vq[keyIdx].ptsSec;
      vq.splice(0, keyIdx);

      // Trim audio to match the exact same targetPts
      let audioKeepIdx = 0;
      while (audioKeepIdx < aq.length && aq[audioKeepIdx].ptsSec < targetPts - 0.04) {
        audioKeepIdx += 1;
      }
      if (audioKeepIdx > 0) {
        aq.splice(0, audioKeepIdx);
      }

      closeAllDecodedVideoFrames();
      if (videoDecoderRef.current && videoDecoderRef.current.state === 'configured') {
        try {
          videoDecoderRef.current.reset();
          // Re-trigger clean configure on the new keyframe
          videoDecoderConfigKeyRef.current = '';
          videoDecoderUsesDescriptionRef.current = false;
        } catch {
          closeVideoDecoder();
        }
      }
      videoDecoderSawKeyRef.current = false;
      alignedStartPtsRef.current = targetPts;
      alignedAtMsRef.current = performance.now();
      audioClockLostAtMsRef.current = 0;
      fallbackClockAnchorRef.current = null;
      audioEngineRef.current?.resetTimeline();
    }, [closeAllDecodedVideoFrames, closeVideoDecoder]);

    const pushVideoFrameToQueue = useCallback(
      (frame: DemuxedVideoFrame) => {
        if (frame.ptsSec > maxDemuxedPtsSecRef.current) {
          maxDemuxedPtsSecRef.current = frame.ptsSec;
        }
        const q = encodedVideoQueueRef.current;
        q.push(frame);
        // Only apply live-edge catch-up on LIVE streams; VOD streams rely on backpressure and never drop frames
        if (isLiveStreamRef.current && q.length > MAX_ENCODED_VIDEO_QUEUE) {
          performCoordinatedLiveCatchup();
          // Absolute hard cap only if a live stream has no keyframes at all; re-align audio too so A/V stays locked
          if (q.length > MAX_ENCODED_VIDEO_QUEUE + 120) {
            q.splice(0, q.length - MAX_ENCODED_VIDEO_QUEUE);
            closeAllDecodedVideoFrames();
            alignedStartPtsRef.current = null;
            alignedAtMsRef.current = 0;
            audioClockLostAtMsRef.current = 0;
            fallbackClockAnchorRef.current = null;
            videoDecoderSawKeyRef.current = false;
            audioEngineRef.current?.resetTimeline();
          }
        }
      },
      [closeAllDecodedVideoFrames, performCoordinatedLiveCatchup]
    );

    const pushAudioFrameToQueue = useCallback((frame: DemuxedAudioFrame) => {
      hadAudioFramesRef.current = true;
      const endPts = frame.ptsSec + (frame.durationSec || 0);
      if (endPts > maxDemuxedPtsSecRef.current) {
        maxDemuxedPtsSecRef.current = endPts;
      }
      const q = encodedAudioQueueRef.current;
      q.push(frame);
      if (isLiveStreamRef.current && q.length > MAX_ENCODED_AUDIO_QUEUE) {
        q.splice(0, q.length - MAX_ENCODED_AUDIO_QUEUE);
      }
    }, []);

    const startChannelSession = useCallback(
      async (isAutoReconnect = false) => {
        const activeChannel = channelRef.current;
        const autoReconnectResumeSec =
          isAutoReconnect &&
          activeChannel &&
          activeSessionChannelRef.current?.id === activeChannel.id &&
          !isLiveStreamRef.current &&
          vodCurrentSecRef.current >= 3
            ? vodCurrentSecRef.current
            : null;
        const sessionId = ++sessionIdRef.current;
        teardownSession();

        if (!activeChannel) {
          setIsBuffering(false);
          setStreamError(null);
          setNeedsWorkerCta(false);
          setStatusText(t('iptv.canvas.selectFromList'));
          emitStreamInfo('idle');
          return;
        }

        activeSessionChannelRef.current = activeChannel;
        const savedProgress = loadIptvVodProgress(activeChannel);
        const resumeSec =
          autoReconnectResumeSec !== null
            ? autoReconnectResumeSec
            : savedProgress?.positionSec ?? 0;
        if (resumeSec >= 3) {
          pendingInitialSeekSecRef.current = resumeSec;
          allowProgressSaveRef.current = false;
          vodCurrentSecRef.current = resumeSec;
          if (savedProgress && savedProgress.durationSec > 0) {
            emitVodTimeUpdate(resumeSec, savedProgress.durationSec);
          }
        } else {
          pendingInitialSeekSecRef.current = null;
          allowProgressSaveRef.current = true;
        }

        if (!isAutoReconnect) {
          reconnectAttemptsRef.current = 0;
          if (!isPlayingRef.current) {
            isPlayingRef.current = true;
            onPlayStateChangeRef.current(true);
          }
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;
        const signal = controller.signal;

        const audioEngine = new LiveAudioEngine(
          getOrCreateSharedAudioContext,
          getOrCreateOutputDestination
        );
        audioEngine.setMuted(isMutedRef.current);
        audioEngine.setPaused(!isPlayingRef.current);
        if (isPlayingRef.current) {
          audioEngine.unlockFromGesture();
          syncOutputAudioPlayback(true);
        } else {
          syncOutputAudioPlayback(false);
        }
        audioEngineRef.current = audioEngine;

        setStreamError(null);
        setNeedsWorkerCta(false);
        setIsBuffering(true);
        setStatusText(
          isAutoReconnect
            ? t('iptv.canvas.reconnecting', {
                name: activeChannel.name,
                attempt: reconnectAttemptsRef.current,
                max: MAX_AUTO_RECONNECTS,
              })
            : t('iptv.canvas.connecting', { name: activeChannel.name })
        );
        emitStreamInfo(isAutoReconnect ? 'reconnecting' : 'loading');

        const handleDiscontinuity = () => {
          audioEngine.resetTimeline();
          alignedStartPtsRef.current = null;
          alignedAtMsRef.current = 0;
          audioClockLostAtMsRef.current = 0;
          fallbackClockAnchorRef.current = null;
          videoDecoderSawKeyRef.current = false;
        };

        const handleUnsupportedAudio = (_codec: string, label: string) => {
          if (sessionId !== sessionIdRef.current) return;
          audioWarningRef.current = label;
          setAudioWarning(label);
          emitStreamInfo(
            lastFrameRenderedAtRef.current > 0 ? 'playing' : 'loading'
          );
        };

        const handleHlsManifestInfo = ({
          isLive,
          durationSec,
          startOffsetSec,
        }: {
          isLive: boolean;
          durationSec?: number;
          startOffsetSec?: number;
        }) => {
          if (sessionId !== sessionIdRef.current) return;
          isLiveStreamRef.current = isLive;
          if (!isLive && durationSec && durationSec > 0) {
            vodDurationSecRef.current = durationSec;
            hlsVodStartOffsetSecRef.current = startOffsetSec ?? 0;
            pendingInitialSeekSecRef.current = null;
            vodCurrentSecRef.current = startOffsetSec ?? 0;
            emitVodTimeUpdate(vodCurrentSecRef.current, durationSec);
          } else {
            pendingInitialSeekSecRef.current = null;
          }
        };

        const tsDemuxer = new MpegTsDemuxer({
          onVideoFrame: pushVideoFrameToQueue,
          onAudioFrame: pushAudioFrameToQueue,
          onUnsupportedAudio: handleUnsupportedAudio,
        });

        const fmp4Demuxer = new Fmp4StreamDemuxer({
          onVideoFrame: pushVideoFrameToQueue,
          onAudioFrame: pushAudioFrameToQueue,
          onReady: ({ durationSec, isSeekable }) => {
            if (sessionId !== sessionIdRef.current) return;
            if (currentStreamModeRef.current === 'MP4' && durationSec > 0) {
              vodDurationSecRef.current = durationSec;
              vodIsSeekableRef.current = isSeekable;

              const pendingSeek = pendingInitialSeekSecRef.current;
              const endMargin = durationSec > 10 ? 4 : 1;
              if (
                isSeekable &&
                pendingSeek !== null &&
                pendingSeek >= 3 &&
                pendingSeek < durationSec - endMargin
              ) {
                pendingInitialSeekSecRef.current = null;
                const startedSeek = seekVodMp4To(pendingSeek, {
                  persistProgress: false,
                });
                if (startedSeek) {
                  emitStreamInfo(
                    lastFrameRenderedAtRef.current > 0 ? 'playing' : 'loading'
                  );
                  return { handledStart: true };
                }
              } else if (pendingSeek !== null) {
                pendingInitialSeekSecRef.current = null;
                if (pendingSeek >= durationSec - endMargin) {
                  clearIptvVodProgress(activeChannel);
                }
                vodCurrentSecRef.current = 0;
                allowProgressSaveRef.current = true;
              }

              emitVodTimeUpdate(vodCurrentSecRef.current, durationSec);
              emitStreamInfo(
                lastFrameRenderedAtRef.current > 0 ? 'playing' : 'loading'
              );
            }
          },
          onUnsupportedAudio: handleUnsupportedAudio,
        });

        const waitForBackpressure = () => waitForQueueBackpressure(signal);

        try {
          const initial = await iptvFetch(activeChannel.url, {
            signal,
            timeoutMs: 15000,
            userAgent: activeChannel.userAgent,
            referrer: activeChannel.referrer,
          });
          if (signal.aborted || sessionId !== sessionIdRef.current) return;

          currentViaWorkerRef.current = initial.viaWorker;
          streamConnectedAtRef.current = performance.now();

          const contentType = (
            initial.response.headers.get('content-type') || ''
          ).toLowerCase();
          const finalUrl = initial.finalUrl || activeChannel.url;
          const lowerFinalUrl = finalUrl.toLowerCase();

          const declaredHls =
            contentType.includes('mpegurl') ||
            lowerFinalUrl.includes('.m3u8') ||
            activeChannel.streamKind === 'hls';

          if (declaredHls) {
            const manifestText = await initial.response.text();
            if (signal.aborted || sessionId !== sessionIdRef.current) return;

            if (manifestText.trimStart().startsWith('#EXTM3U')) {
              currentStreamModeRef.current = 'HLS';
              setStatusText(
                initial.viaWorker
                  ? t('iptv.canvas.loadingHlsWorker')
                  : t('iptv.canvas.loadingHlsDirect')
              );
              emitStreamInfo('loading');

              await runHlsPlaybackLoop(manifestText, finalUrl, {
                signal,
                preferWorker: initial.viaWorker,
                userAgent: activeChannel.userAgent,
                referrer: activeChannel.referrer,
                initialStartSeconds: pendingInitialSeekSecRef.current ?? 0,
                callbacks: {
                  onStatus: (msg) => {
                    if (sessionId === sessionIdRef.current) setStatusText(msg);
                  },
                  onViaWorkerChange: (via) => {
                    currentViaWorkerRef.current = via;
                  },
                  onManifestInfo: handleHlsManifestInfo,
                  onDiscontinuity: () => {
                    tsDemuxer.resetDiscontinuity();
                    handleDiscontinuity();
                  },
                  onInitSegment: (initBytes) => {
                    fmp4Demuxer.reset();
                    fmp4Demuxer.push(initBytes);
                  },
                  onSegmentBytes: async (bytes, _seg, segContentType) => {
                    if (signal.aborted || sessionId !== sessionIdRef.current) {
                      return;
                    }
                    await waitForBackpressure();
                    if (signal.aborted || sessionId !== sessionIdRef.current) {
                      return;
                    }
                    if (
                      looksLikeMp4Bytes(bytes) ||
                      segContentType.includes('mp4')
                    ) {
                      fmp4Demuxer.push(bytes);
                      fmp4Demuxer.flush();
                    } else {
                      tsDemuxer.push(bytes);
                      tsDemuxer.flush();
                    }
                  },
                },
              });
              if (!isLiveStreamRef.current) {
                vodStreamEndedRef.current = true;
              }
              return;
            }
          }

          // Unknown or raw binary stream: peek first chunk to distinguish HLS text vs MPEG-TS vs MP4
          if (!initial.response.body) {
            const allBytes = new Uint8Array(
              await initial.response.arrayBuffer()
            );
            if (signal.aborted || sessionId !== sessionIdRef.current) return;

            if (looksLikeTextPlaylist(allBytes)) {
              const manifestText = new TextDecoder().decode(allBytes);
              currentStreamModeRef.current = 'HLS';
              await runHlsPlaybackLoop(manifestText, finalUrl, {
                signal,
                preferWorker: initial.viaWorker,
                userAgent: activeChannel.userAgent,
                referrer: activeChannel.referrer,
                initialStartSeconds: pendingInitialSeekSecRef.current ?? 0,
                callbacks: {
                  onViaWorkerChange: (via) => {
                    currentViaWorkerRef.current = via;
                  },
                  onManifestInfo: handleHlsManifestInfo,
                  onDiscontinuity: () => {
                    tsDemuxer.resetDiscontinuity();
                    handleDiscontinuity();
                  },
                  onInitSegment: (initBytes) => {
                    fmp4Demuxer.reset();
                    fmp4Demuxer.push(initBytes);
                  },
                  onSegmentBytes: async (bytes, _seg, segContentType) => {
                    await waitForBackpressure();
                    if (
                      looksLikeMp4Bytes(bytes) ||
                      segContentType.includes('mp4')
                    ) {
                      fmp4Demuxer.push(bytes);
                      fmp4Demuxer.flush();
                    } else {
                      tsDemuxer.push(bytes);
                      tsDemuxer.flush();
                    }
                  },
                },
              });
              if (!isLiveStreamRef.current) {
                vodStreamEndedRef.current = true;
              }
              return;
            }

            if (looksLikeMp4Bytes(allBytes)) {
              currentStreamModeRef.current = 'MP4';
              isLiveStreamRef.current = false;
              activeVodMp4Ref.current = {
                sessionId,
                finalUrl,
                viaWorker: initial.viaWorker,
                userAgent: activeChannel.userAgent,
                referrer: activeChannel.referrer,
                demuxer: fmp4Demuxer,
                rangeAbortController: null,
                rangeSeq: 0,
                totalBytes: allBytes.byteLength,
              };
              fmp4Demuxer.push(allBytes);
              fmp4Demuxer.flush();
              vodStreamEndedRef.current = true;
              return;
            }

            currentStreamModeRef.current = 'MPEG-TS';
            isLiveStreamRef.current = false;
            tsDemuxer.push(allBytes);
            tsDemuxer.flush();
            vodStreamEndedRef.current = true;
            return;
          }

          const reader = initial.response.body.getReader();
          try {
            const firstRead = await reader.read();
            if (signal.aborted || sessionId !== sessionIdRef.current) {
              await reader.cancel().catch(() => undefined);
              return;
            }
            if (firstRead.done || !firstRead.value) {
              throw new Error(t('iptv.canvas.emptyResponse'));
            }

            const firstChunk = firstRead.value;

            // Check if this URL actually returned an HLS manifest without .m3u8 extension
            if (looksLikeTextPlaylist(firstChunk)) {
              const chunks: Uint8Array[] = [firstChunk];
              while (!signal.aborted) {
                const next = await reader.read();
                if (next.done || !next.value) break;
                chunks.push(next.value);
              }
              let totalLen = 0;
              for (const c of chunks) totalLen += c.byteLength;
              const merged = new Uint8Array(totalLen);
              let pos = 0;
              for (const c of chunks) {
                merged.set(c, pos);
                pos += c.byteLength;
              }
              const manifestText = new TextDecoder().decode(merged);
              currentStreamModeRef.current = 'HLS';
              setStatusText(
                initial.viaWorker
                  ? t('iptv.canvas.loadingHlsWorker')
                  : t('iptv.canvas.loadingHlsDirect')
              );
              emitStreamInfo('loading');

              await runHlsPlaybackLoop(manifestText, finalUrl, {
                signal,
                preferWorker: initial.viaWorker,
                userAgent: activeChannel.userAgent,
                referrer: activeChannel.referrer,
                initialStartSeconds: pendingInitialSeekSecRef.current ?? 0,
                callbacks: {
                  onStatus: (msg) => {
                    if (sessionId === sessionIdRef.current) setStatusText(msg);
                  },
                  onViaWorkerChange: (via) => {
                    currentViaWorkerRef.current = via;
                  },
                  onManifestInfo: handleHlsManifestInfo,
                  onDiscontinuity: () => {
                    tsDemuxer.resetDiscontinuity();
                    handleDiscontinuity();
                  },
                  onInitSegment: (initBytes) => {
                    fmp4Demuxer.reset();
                    fmp4Demuxer.push(initBytes);
                  },
                  onSegmentBytes: async (bytes, _seg, segContentType) => {
                    await waitForBackpressure();
                    if (
                      looksLikeMp4Bytes(bytes) ||
                      segContentType.includes('mp4')
                    ) {
                      fmp4Demuxer.push(bytes);
                      fmp4Demuxer.flush();
                    } else {
                      tsDemuxer.push(bytes);
                      tsDemuxer.flush();
                    }
                  },
                },
              });
              if (!isLiveStreamRef.current) {
                vodStreamEndedRef.current = true;
              }
              return;
            }

            const isMp4 =
              looksLikeMp4Bytes(firstChunk) || contentType.includes('video/mp4');
            if (isMp4) {
              currentStreamModeRef.current = 'MP4';
              isLiveStreamRef.current = false;

              const initialRangeController = new AbortController();
              const onParentAbort = () => initialRangeController.abort();
              signal.addEventListener('abort', onParentAbort, { once: true });

              const initialStartOffset =
                initial.response.status === 206
                  ? parseContentRangeStart(
                      initial.response.headers.get('content-range'),
                      0
                    )
                  : 0;
              let expectedTotalBytes = parseExpectedResponseTotalBytes(
                initial.response,
                initialStartOffset
              );

              const vodSession: ActiveVodMp4Session = {
                sessionId,
                finalUrl,
                viaWorker: initial.viaWorker,
                userAgent: activeChannel.userAgent,
                referrer: activeChannel.referrer,
                demuxer: fmp4Demuxer,
                rangeAbortController: initialRangeController,
                rangeSeq: 0,
                totalBytes: expectedTotalBytes,
              };
              activeVodMp4Ref.current = vodSession;

              setStatusText(
                initial.viaWorker
                  ? t('iptv.canvas.receivingMp4Worker')
                  : t('iptv.canvas.receivingMp4Direct')
              );
              emitStreamInfo('loading');
              let fileOffset = initialStartOffset + firstChunk.byteLength;
              fmp4Demuxer.push(firstChunk);

              try {
                while (
                  !signal.aborted &&
                  !initialRangeController.signal.aborted &&
                  vodSession.rangeSeq === 0
                ) {
                  await waitForQueueBackpressure(initialRangeController.signal);
                  if (
                    signal.aborted ||
                    initialRangeController.signal.aborted ||
                    vodSession.rangeSeq !== 0
                  ) {
                    break;
                  }
                  const { done, value } = await reader.read();
                  if (done || !value) break;
                  if (
                    signal.aborted ||
                    initialRangeController.signal.aborted ||
                    vodSession.rangeSeq !== 0
                  ) {
                    break;
                  }
                  fmp4Demuxer.push(value);
                  fileOffset += value.byteLength;
                }

                // Seamlessly resume via HTTP Range if a long VOD MP4 TCP stream closed mid-episode
                let continuationRetries = 0;
                while (
                  !signal.aborted &&
                  !initialRangeController.signal.aborted &&
                  vodSession.rangeSeq === 0 &&
                  expectedTotalBytes > 0 &&
                  fileOffset < expectedTotalBytes - 1024 &&
                  (vodDurationSecRef.current <= 0 ||
                    maxDemuxedPtsSecRef.current <
                      vodDurationSecRef.current - 10) &&
                  continuationRetries < MAX_AUTO_RECONNECTS
                ) {
                  continuationRetries += 1;
                  await sleepAbortable(
                    600 * continuationRetries,
                    initialRangeController.signal
                  );
                  if (
                    signal.aborted ||
                    initialRangeController.signal.aborted ||
                    vodSession.rangeSeq !== 0
                  ) {
                    break;
                  }
                  const contFetch = await iptvFetch(finalUrl, {
                    signal: initialRangeController.signal,
                    timeoutMs: 20000,
                    preferWorker: initial.viaWorker,
                    userAgent: activeChannel.userAgent,
                    referrer: activeChannel.referrer,
                    range: `bytes=${fileOffset}-`,
                  });
                  if (
                    signal.aborted ||
                    initialRangeController.signal.aborted ||
                    vodSession.rangeSeq !== 0 ||
                    contFetch.response.status !== 206
                  ) {
                    break;
                  }
                  fileOffset = parseContentRangeStart(
                    contFetch.response.headers.get('content-range'),
                    fileOffset
                  );
                  const contTotal = parseExpectedResponseTotalBytes(
                    contFetch.response,
                    fileOffset
                  );
                  if (contTotal > expectedTotalBytes) {
                    expectedTotalBytes = contTotal;
                    vodSession.totalBytes = contTotal;
                  }
                  if (!contFetch.response.body) {
                    const rest = new Uint8Array(
                      await contFetch.response.arrayBuffer()
                    );
                    if (
                      !signal.aborted &&
                      !initialRangeController.signal.aborted &&
                      vodSession.rangeSeq === 0
                    ) {
                      fmp4Demuxer.pushAtOffset(rest, fileOffset);
                      fileOffset += rest.byteLength;
                    }
                    break;
                  }
                  const startAttemptOffset = fileOffset;
                  const contReader = contFetch.response.body.getReader();
                  try {
                    while (
                      !signal.aborted &&
                      !initialRangeController.signal.aborted &&
                      vodSession.rangeSeq === 0
                    ) {
                      await waitForQueueBackpressure(
                        initialRangeController.signal
                      );
                      if (
                        signal.aborted ||
                        initialRangeController.signal.aborted ||
                        vodSession.rangeSeq !== 0
                      ) {
                        break;
                      }
                      const { done: cDone, value: cVal } =
                        await contReader.read();
                      if (cDone || !cVal) break;
                      if (
                        signal.aborted ||
                        initialRangeController.signal.aborted ||
                        vodSession.rangeSeq !== 0
                      ) {
                        break;
                      }
                      fmp4Demuxer.pushAtOffset(cVal, fileOffset);
                      fileOffset += cVal.byteLength;
                    }
                  } finally {
                    await contReader.cancel().catch(() => undefined);
                  }
                  if (fileOffset > startAttemptOffset) {
                    continuationRetries = 0;
                  }
                }

                const stillTruncated =
                  expectedTotalBytes > 0 &&
                  fileOffset < expectedTotalBytes - 1024 &&
                  (vodDurationSecRef.current <= 0 ||
                    maxDemuxedPtsSecRef.current <
                      vodDurationSecRef.current - 10);

                if (
                  !signal.aborted &&
                  !initialRangeController.signal.aborted &&
                  vodSession.rangeSeq === 0 &&
                  !stillTruncated
                ) {
                  if (fileOffset > vodSession.totalBytes) {
                    vodSession.totalBytes = fileOffset;
                  }
                  fmp4Demuxer.flush();
                  vodStreamEndedRef.current = true;
                }
              } catch (rangeErr) {
                // If aborted solely because the user triggered an HTTP Range Seek, exit silently
                if (
                  initialRangeController.signal.aborted &&
                  !signal.aborted &&
                  vodSession.rangeSeq > 0
                ) {
                  return;
                }
                throw rangeErr;
              } finally {
                signal.removeEventListener('abort', onParentAbort);
              }
              return;
            }

            if (
              (firstChunk.byteLength >= 4 &&
                firstChunk[0] === 0x1a &&
                firstChunk[1] === 0x45 &&
                firstChunk[2] === 0xdf &&
                firstChunk[3] === 0xa3) ||
              lowerFinalUrl.includes('.mkv') ||
              contentType.includes('matroska')
            ) {
              throw new IptvTransportError(t('iptv.canvas.mkvUnsupported'), {
                nonRetryable: true,
              });
            }

            if (!looksLikeTsBytes(firstChunk) && !contentType.includes('mp2t')) {
              const preview = new TextDecoder().decode(
                firstChunk.subarray(0, 120)
              );
              if (preview.trimStart().startsWith('<')) {
                throw new Error(t('iptv.canvas.htmlReturned'));
              }
            }

            // Continuous live (or VOD) MPEG-TS stream
            const isDeclaredVodChannel =
              activeChannel.contentType === 'series' ||
              activeChannel.contentType === 'movie' ||
              activeChannel.contentType === 'vod' ||
              Boolean(activeChannel.seriesId) ||
              looksLikeVodUrl(activeChannel.url) ||
              looksLikeVodUrl(finalUrl);
            const isLiveTs = !isDeclaredVodChannel;
            currentStreamModeRef.current = 'MPEG-TS';
            isLiveStreamRef.current = isLiveTs;
            setStatusText(
              isLiveTs
                ? initial.viaWorker
                  ? t('iptv.canvas.receivingTsLiveWorker')
                  : t('iptv.canvas.receivingTsLiveDirect')
                : initial.viaWorker
                ? t('iptv.canvas.receivingTsWorker')
                : t('iptv.canvas.receivingTsDirect')
            );
            emitStreamInfo('loading');
            tsDemuxer.push(firstChunk);

            while (!signal.aborted && sessionId === sessionIdRef.current) {
              if (!isLiveTs) {
                await waitForBackpressure();
              }
              const { done, value } = await reader.read();
              if (done || !value) break;
              tsDemuxer.push(value);
            }
            tsDemuxer.flush();

            if (!isLiveTs) {
              vodStreamEndedRef.current = true;
              return;
            }

            // Live MPEG-TS stream ended unexpectedly -> try auto-reconnect
            if (
              !signal.aborted &&
              sessionId === sessionIdRef.current &&
              isPlayingRef.current &&
              reconnectAttemptsRef.current < MAX_AUTO_RECONNECTS
            ) {
              reconnectAttemptsRef.current += 1;
              const delayMs = Math.min(8000, reconnectAttemptsRef.current * 2000);
              setIsBuffering(true);
              setStatusText(
                t('iptv.canvas.streamEndedReconnecting', {
                  seconds: Math.round(delayMs / 1000),
                })
              );
              emitStreamInfo('reconnecting');
              await sleepAbortable(delayMs, signal);
              if (!signal.aborted && sessionId === sessionIdRef.current) {
                void startChannelSessionRef.current(true);
              }
            }
          } finally {
            await reader.cancel().catch(() => undefined);
          }
        } catch (err) {
          if (signal.aborted || sessionId !== sessionIdRef.current) return;

          const isTransportErr = err instanceof IptvTransportError;
          const msg =
            err instanceof Error
              ? err.message
              : t('iptv.canvas.connectFailed');

          // Auto-retry transient network failures for live channels unless Worker config is missing or error is non-retryable
          if (
            (!isTransportErr || (!err.needsWorker && !err.nonRetryable)) &&
            isPlayingRef.current &&
            reconnectAttemptsRef.current < MAX_AUTO_RECONNECTS
          ) {
            reconnectAttemptsRef.current += 1;
            const delayMs = Math.min(8000, reconnectAttemptsRef.current * 2000);
            setIsBuffering(true);
            setStatusText(
              t('iptv.canvas.retryingError', {
                msg,
                attempt: reconnectAttemptsRef.current,
                max: MAX_AUTO_RECONNECTS,
              })
            );
            emitStreamInfo('reconnecting');
            try {
              await sleepAbortable(delayMs, signal);
              if (!signal.aborted && sessionId === sessionIdRef.current) {
                void startChannelSessionRef.current(true);
                return;
              }
            } catch {
              return;
            }
          }

          setIsBuffering(false);
          setStreamError(msg);
          setNeedsWorkerCta(isTransportErr && err.needsWorker);
          setStatusText(msg);
          emitStreamInfo('error');
        }
      },
      [
        emitStreamInfo,
        emitVodTimeUpdate,
        getOrCreateOutputDestination,
        getOrCreateSharedAudioContext,
        pushAudioFrameToQueue,
        pushVideoFrameToQueue,
        seekVodMp4To,
        syncOutputAudioPlayback,
        teardownSession,
        waitForQueueBackpressure,
      ]
    );

    const startChannelSessionRef = useRef(startChannelSession);
    useEffect(() => {
      startChannelSessionRef.current = startChannelSession;
    }, [startChannelSession]);

    // Trigger session whenever selected channel or explicit play request changes
    useEffect(() => {
      void startChannelSessionRef.current(false);
      return () => {
        sessionIdRef.current += 1;
        teardownSession();
      };
    }, [channel?.id, channel?.url, playRequestNonce, teardownSession]);

    // Flush active VOD timestamp immediately when the browser tab closes or backgrounds
    useEffect(() => {
      const handlePageHide = () => persistCurrentVodProgress(true);
      const handleVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          persistCurrentVodProgress(true);
        }
      };
      window.addEventListener('pagehide', handlePageHide);
      document.addEventListener('visibilitychange', handleVisibilityChange);
      return () => {
        window.removeEventListener('pagehide', handlePageHide);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }, [persistCurrentVodProgress]);

    // Clean up WASM worker, MediaStream audio bridge and shared AudioContext on component unmount
    useEffect(() => {
      const outputAudioEl = outputAudioRef.current;
      return () => {
        if (workerRef.current) {
          workerRef.current.terminate();
          workerRef.current = null;
          workerReadyRef.current = false;
        }
        internalAudioPauseRef.current = true;
        if (outputAudioEl) {
          try {
            outputAudioEl.pause();
            outputAudioEl.srcObject = null;
          } catch {
            // ignore
          }
        }
        if (sharedKeepLiveSourceRef.current) {
          try {
            sharedKeepLiveSourceRef.current.stop();
            sharedKeepLiveSourceRef.current.disconnect();
          } catch {
            // ignore
          }
          sharedKeepLiveSourceRef.current = null;
        }
        sharedMediaStreamDestRef.current = null;
        if (sharedAudioCtxRef.current) {
          try {
            void sharedAudioCtxRef.current.close();
          } catch {
            // ignore
          }
          sharedAudioCtxRef.current = null;
        }
      };
    }, []);

    // Synchronize Play/Pause and Mute with LiveAudioEngine and the hidden <audio> MediaStream bridge
    useEffect(() => {
      const active = Boolean(channel) && isPlaying;
      audioEngineRef.current?.setPaused(!active);
      syncOutputAudioPlayback(active);
      if (active) {
        activateWebAudioKeepAlive();
        fallbackClockAnchorRef.current = null;
        audioClockLostAtMsRef.current = 0;
      } else {
        suspendWebAudioKeepAlive();
        if (
          !channel &&
          sharedAudioCtxRef.current &&
          sharedAudioCtxRef.current.state === 'running'
        ) {
          sharedAudioCtxRef.current.suspend().catch(() => undefined);
        }
      }
    }, [channel, isPlaying, syncOutputAudioPlayback]);

    useEffect(() => {
      audioEngineRef.current?.setMuted(isMuted);
    }, [isMuted]);

    // Unlock shared Web Audio context + MediaStream <audio> synchronously on any touch/click
    useEffect(() => {
      const unlock = () => {
        const shouldUnlock = !channelRef.current || isPlayingRef.current;
        if (!shouldUnlock) return;
        const wasAudioBlocked = Boolean(
          channelRef.current &&
            isPlayingRef.current &&
            ((sharedAudioCtxRef.current &&
              sharedAudioCtxRef.current.state === 'suspended') ||
              (outputAudioRef.current &&
                outputAudioRef.current.srcObject &&
                outputAudioRef.current.paused))
        );
        const sharedCtx = getOrCreateSharedAudioContext();
        if (sharedCtx) {
          getOrCreateOutputDestination(sharedCtx);
          if (sharedCtx.state === 'suspended') {
            sharedCtx.resume().catch(() => undefined);
          }
        }
        if (channelRef.current && isPlayingRef.current) {
          activateWebAudioKeepAlive();
          syncOutputAudioPlayback(true);
          audioEngineRef.current?.unlockFromGesture();
          if (wasAudioBlocked) {
            lastGestureAudioUnlockAtRef.current = performance.now();
          }
        }
      };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('click', unlock, true);
      return () => {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('click', unlock, true);
      };
    }, [
      getOrCreateOutputDestination,
      getOrCreateSharedAudioContext,
      syncOutputAudioPlayback,
    ]);

    // Main 60fps requestAnimationFrame loop: synchronized A/V startup, paced feeding, and PTS-locked rendering
    useEffect(() => {
      let rafId = 0;

      const tick = () => {
        if (isPlayingRef.current && channelRef.current) {
          const audioEngine = audioEngineRef.current;
          const decodedQ = decodedVideoFramesRef.current;
          const encodedVQ = encodedVideoQueueRef.current;
          const audioQ = encodedAudioQueueRef.current;

          // 0. Align initial audio & video startup to the exact same first video keyframe PTS
          if (alignedStartPtsRef.current === null) {
            // Discard leading non-keyframes before first IDR
            while (encodedVQ.length > 0 && !encodedVQ[0].isKey) {
              encodedVQ.shift();
            }
            if (encodedVQ.length > 0 && encodedVQ[0].isKey) {
              const startPts = encodedVQ[0].ptsSec;
              alignedStartPtsRef.current = startPts;
              alignedAtMsRef.current = performance.now();
              audioClockLostAtMsRef.current = 0;
              // Drop pre-keyframe audio so audio never starts earlier than the first video keyframe
              while (
                audioQ.length > 0 &&
                audioQ[0].ptsSec < startPts - 0.04
              ) {
                audioQ.shift();
              }
            } else if (
              streamConnectedAtRef.current > 0 &&
              performance.now() - streamConnectedAtRef.current > 3000 &&
              audioQ.length > 0
            ) {
              // Audio-only stream fallback after 3s without video
              alignedStartPtsRef.current = audioQ[0].ptsSec;
              alignedAtMsRef.current = performance.now();
              audioClockLostAtMsRef.current = 0;
            }
          }

          if (alignedStartPtsRef.current !== null) {
            // 1. Feed Web Audio engine gently (max 4 frames/tick) respecting in-flight async decode duration
            if (audioEngine) {
              // While video is advancing on fallback wall-clock (e.g. autoplay-suspended right after reload),
              // trim already-passed audio frames so audioQ never blocks VOD backpressure and audio snaps
              // instantaneously to the live video position the moment the user taps to unlock Web Audio.
              if (!audioEngine.isRunning() && fallbackClockAnchorRef.current) {
                const currentFallbackSec =
                  fallbackClockAnchorRef.current.mediaPtsSec +
                  (performance.now() - fallbackClockAnchorRef.current.perfNowMs) /
                    1000;
                const trimMargin = audioEngine.isContextRunning() ? 0.04 : 0.25;
                while (
                  audioQ.length > 0 &&
                  audioQ[0].ptsSec < currentFallbackSec - trimMargin
                ) {
                  audioQ.shift();
                }
              }

              let audioFed = 0;
              while (
                audioQ.length > 0 &&
                audioFed < 4 &&
                audioEngine.getBufferedAheadSec() < 1.15
              ) {
                const accepted = audioEngine.enqueue(audioQ[0]);
                if (!accepted) break;
                audioQ.shift();
                audioFed += 1;
              }
            }

            // 2. Determine authoritative master presentation clock (AudioContext hardware clock when active)
            let mediaSec = audioEngine?.getCurrentMediaTimeSec() ?? null;
            const audioCtxRunning = audioEngine?.isContextRunning() ?? false;
            const hasPlayableAudioStream =
              !audioWarningRef.current &&
              (hadAudioFramesRef.current ||
                audioQ.length > 0 ||
                (audioEngine?.getBufferedAheadSec() ?? 0) > 0);

            if (mediaSec !== null) {
              fallbackClockAnchorRef.current = null;
              audioClockLostAtMsRef.current = 0;
            } else {
              const nowMs = performance.now();
              const startupWaitLimitMs = hadAudioFramesRef.current ? 1500 : 900;
              const waitingForAudioInit =
                audioCtxRunning &&
                !audioWarningRef.current &&
                lastFrameRenderedAtRef.current === 0 &&
                alignedAtMsRef.current > 0 &&
                nowMs - alignedAtMsRef.current < startupWaitLimitMs;

              const waitingForAudioRecovery =
                audioCtxRunning &&
                hasPlayableAudioStream &&
                (audioQ.length > 0 ||
                  (audioEngine?.getBufferedAheadSec() ?? 0) > 0);

              if (
                waitingForAudioRecovery &&
                audioClockLostAtMsRef.current === 0
              ) {
                audioClockLostAtMsRef.current = nowMs;
              }
              const withinRecoveryGrace =
                waitingForAudioRecovery &&
                audioClockLostAtMsRef.current > 0 &&
                nowMs - audioClockLostAtMsRef.current < 1200;

              if (!waitingForAudioInit && !withinRecoveryGrace) {
                const firstPts =
                  decodedQ.length > 0
                    ? decodedQ[0].timestamp / 1_000_000
                    : usingTinyH264Ref.current && encodedVQ.length > 0
                    ? encodedVQ[0].ptsSec
                    : null;
                if (firstPts !== null) {
                  if (!fallbackClockAnchorRef.current) {
                    fallbackClockAnchorRef.current = {
                      mediaPtsSec: firstPts,
                      perfNowMs: nowMs,
                    };
                  }
                  const elapsedSec =
                    (nowMs - fallbackClockAnchorRef.current.perfNowMs) / 1000;
                  mediaSec =
                    fallbackClockAnchorRef.current.mediaPtsSec + elapsedSec;
                }
              }
            }

            // 2a. Report VOD playback time & buffered range to the seek bar, MediaSession, and resume storage
            if (
              !isLiveStreamRef.current &&
              vodDurationSecRef.current > 0 &&
              mediaSec !== null
            ) {
              const rawPositionSec =
                currentStreamModeRef.current === 'HLS'
                  ? hlsVodStartOffsetSecRef.current +
                    Math.max(
                      0,
                      mediaSec - (alignedStartPtsRef.current ?? mediaSec)
                    )
                  : mediaSec;
              const clampedMediaSec = Math.max(
                0,
                Math.min(rawPositionSec, vodDurationSecRef.current)
              );
              vodCurrentSecRef.current = clampedMediaSec;
              emitVodTimeUpdate(clampedMediaSec, vodDurationSecRef.current);
              persistCurrentVodProgress(false);

              if (currentStreamModeRef.current === 'MP4') {
                let bufferedEnd = clampedMediaSec;
                if (encodedVQ.length > 0) {
                  bufferedEnd = Math.max(
                    bufferedEnd,
                    encodedVQ[encodedVQ.length - 1].ptsSec
                  );
                }
                if (decodedQ.length > 0) {
                  bufferedEnd = Math.max(
                    bufferedEnd,
                    decodedQ[decodedQ.length - 1].timestamp / 1_000_000
                  );
                }
                emitVodBufferUpdate(
                  clampedMediaSec,
                  Math.min(bufferedEnd, vodDurationSecRef.current)
                );
              }
            }

            // 2b. Coordinated live-edge catch-up ONLY for LIVE MPEG-TS when playback fell far behind
            if (
              isLiveStreamRef.current &&
              currentStreamModeRef.current === 'MPEG-TS' &&
              mediaSec !== null &&
              encodedVQ.length > 60
            ) {
              const newestVideoPts = encodedVQ[encodedVQ.length - 1].ptsSec;
              if (newestVideoPts - mediaSec > LIVE_CATCHUP_THRESHOLD_SEC) {
                performCoordinatedLiveCatchup();
              }
            }

            // 3. Configure & feed VideoDecoder (auto-recreating immediately if decoder closed after error)
            if (
              videoDecoderRef.current &&
              videoDecoderRef.current.state === 'closed'
            ) {
              videoDecoderRef.current = null;
              videoDecoderConfigKeyRef.current = '';
              videoDecoderUsesDescriptionRef.current = false;
              videoDecoderSawKeyRef.current = false;
            }

            if (encodedVQ.length > 0 && !videoDecoderConfiguringRef.current) {
              const peek = encodedVQ[0];
              const desiredKey = getVideoDecoderConfigKey(peek);
              const needsConfigure =
                videoDecoderConfigKeyRef.current !== desiredKey ||
                (!usingTinyH264Ref.current && !videoDecoderRef.current);

              if (needsConfigure) {
                // Skip delta frames until a clean keyframe
                while (encodedVQ.length > 0 && !encodedVQ[0].isKey) {
                  encodedVQ.shift();
                }
                if (encodedVQ.length > 0 && encodedVQ[0].isKey) {
                  void configureVideoDecoderForFrame(
                    encodedVQ[0],
                    sessionIdRef.current
                  );
                }
              } else if (usingTinyH264Ref.current) {
                if (mediaSec !== null) {
                  let decodedThisTick = 0;
                  while (
                    encodedVQ.length > 0 &&
                    encodedVQ[0].ptsSec <= mediaSec + 0.02 &&
                    decodedThisTick < 3
                  ) {
                    const frame = encodedVQ.shift();
                    if (!frame) break;
                    if (!videoDecoderSawKeyRef.current) {
                      if (!frame.isKey) continue;
                      videoDecoderSawKeyRef.current = true;
                    }
                    const stateId = renderStateIdRef.current;
                    for (const nalu of frame.nalus) {
                      postNaluToTinyH264(nalu, stateId);
                    }
                    decodedThisTick += 1;
                  }
                }
              } else if (
                videoDecoderRef.current &&
                videoDecoderRef.current.state === 'configured'
              ) {
                const decoder = videoDecoderRef.current;
                let fed = 0;
                // Keep enough DPB headroom (decodeQueueSize < 24, decodedQ < 16) so High Profile B-frames never deadlock
                while (
                  encodedVQ.length > 0 &&
                  decodedQ.length < 16 &&
                  decoder.decodeQueueSize < 24 &&
                  fed < 4
                ) {
                  if (
                    mediaSec !== null &&
                    decodedQ.length >= 8 &&
                    encodedVQ[0].ptsSec > mediaSec + 1.5
                  ) {
                    break;
                  }
                  const frame = encodedVQ.shift();
                  if (!frame) break;
                  if (!videoDecoderSawKeyRef.current) {
                    if (!frame.isKey) continue;
                    videoDecoderSawKeyRef.current = true;
                  }
                  const chunkData =
                    videoDecoderUsesDescriptionRef.current && frame.avccData
                      ? frame.avccData
                      : frame.annexB;
                  try {
                    decoder.decode(
                      new EncodedVideoChunk({
                        type: frame.isKey ? 'key' : 'delta',
                        timestamp: Math.round(frame.ptsSec * 1_000_000),
                        data: chunkData,
                      })
                    );
                  } catch {
                    videoDecoderRef.current = null;
                    videoDecoderConfigKeyRef.current = '';
                    videoDecoderUsesDescriptionRef.current = false;
                    videoDecoderSawKeyRef.current = false;
                    break;
                  }
                  fed += 1;
                }
              }
            }

            if (
              !isLiveStreamRef.current &&
              vodStreamEndedRef.current &&
              !vodDecoderFlushedRef.current &&
              encodedVQ.length === 0 &&
              videoDecoderRef.current &&
              videoDecoderRef.current.state === 'configured'
            ) {
              // Flush remaining B-frames held in DPB at end of a VOD stream
              vodDecoderFlushedRef.current = true;
              vodDecoderFlushPendingRef.current = true;
              void videoDecoderRef.current
                .flush()
                .catch(() => undefined)
                .finally(() => {
                  vodDecoderFlushPendingRef.current = false;
                });
            }

            if (
              !isLiveStreamRef.current &&
              vodStreamEndedRef.current &&
              !vodAudioFlushedRef.current &&
              audioQ.length === 0
            ) {
              vodAudioFlushedRef.current = true;
              audioEngine?.flush();
            }

            // 4. Present due VideoFrames to WebGL <canvas> locked strictly to mediaSec
            if (mediaSec !== null && decodedQ.length > 0) {
              const earliestPts = decodedQ[0].timestamp / 1_000_000;

              if (
                !audioEngine?.isRunning() &&
                Math.abs(earliestPts - mediaSec) > 2.5
              ) {
                fallbackClockAnchorRef.current = {
                  mediaPtsSec: earliestPts,
                  perfNowMs: performance.now(),
                };
                mediaSec = earliestPts;
              } else if (
                isLiveStreamRef.current &&
                audioEngine?.isRunning() &&
                earliestPts - mediaSec > 3.5 &&
                audioQ.length > 0 &&
                audioQ[audioQ.length - 1].ptsSec >= earliestPts - 0.5
              ) {
                // Live stream splice jumped both tracks ahead of scheduled audio; re-align cleanly
                while (
                  audioQ.length > 0 &&
                  audioQ[0].ptsSec < earliestPts - 0.04
                ) {
                  audioQ.shift();
                }
                audioEngine.resetTimeline();
              } else if (
                audioEngine?.isRunning() &&
                mediaSec - earliestPts > 1.5 &&
                encodedVQ.length > 0
              ) {
                // Video decoding fell >1.5s behind live audio clock; jump cleanly to a closer keyframe if available
                let closerKeyIdx = -1;
                for (let i = encodedVQ.length - 1; i >= 0; i--) {
                  if (
                    encodedVQ[i].isKey &&
                    encodedVQ[i].ptsSec <= mediaSec + 0.1 &&
                    encodedVQ[i].ptsSec > earliestPts + 0.5
                  ) {
                    closerKeyIdx = i;
                    break;
                  }
                }
                if (closerKeyIdx > 0) {
                  encodedVQ.splice(0, closerKeyIdx);
                }
              }

              let frameToRender: VideoFrame | null = null;
              while (decodedQ.length > 0) {
                const candidatePts = decodedQ[0].timestamp / 1_000_000;
                if (candidatePts <= mediaSec + 0.018) {
                  const popped = decodedQ.shift()!;
                  if (frameToRender) {
                    try {
                      frameToRender.close();
                    } catch {
                      // ignore
                    }
                  }
                  frameToRender = popped;
                } else {
                  break;
                }
              }

              if (frameToRender) {
                if (!webglRendererRef.current && canvasRef.current) {
                  webglRendererRef.current = new WebGLYuvRenderer(
                    canvasRef.current
                  );
                }
                const fw = frameToRender.displayWidth || 1280;
                const fh = frameToRender.displayHeight || 720;
                webglRendererRef.current?.renderVideoFrame(
                  frameToRender as unknown as TexImageSource,
                  fw,
                  fh
                );
                try {
                  frameToRender.close();
                } catch {
                  // ignore
                }

                const wasFirstFrame = lastFrameRenderedAtRef.current === 0;
                lastFrameRenderedAtRef.current = performance.now();
                reconnectAttemptsRef.current = 0;
                if (pendingInitialSeekSecRef.current === null) {
                  allowProgressSaveRef.current = true;
                }

                if (isVodSeekingRef.current) {
                  isVodSeekingRef.current = false;
                  onSeekingStateChangeRef.current?.(false);
                }

                const resStr = `${fw}x${fh}`;
                if (wasFirstFrame || currentResolutionRef.current !== resStr) {
                  currentResolutionRef.current = resStr;
                  setIsBuffering(false);
                  setStreamError(null);
                  emitStreamInfo('playing');
                }
              }
            }

            // 5. Detect natural end of VOD / Series episode playback once all decoded video & scheduled audio drain
            if (
              !isLiveStreamRef.current &&
              vodStreamEndedRef.current &&
              !vodEndedEmittedRef.current &&
              !isVodSeekingRef.current &&
              (lastFrameRenderedAtRef.current > 0 || hadAudioFramesRef.current)
            ) {
              const decoderIdle =
                !videoDecoderConfiguringRef.current &&
                !vodDecoderFlushPendingRef.current &&
                (!videoDecoderRef.current ||
                  videoDecoderRef.current.state !== 'configured' ||
                  (vodDecoderFlushedRef.current &&
                    videoDecoderRef.current.decodeQueueSize === 0));
              const videoDone =
                encodedVQ.length === 0 && decoderIdle && decodedQ.length === 0;
              const audioActive = Boolean(
                audioEngine &&
                  audioEngine.isContextRunning() &&
                  !audioWarningRef.current
              );
              const audioDone =
                !audioActive ||
                (audioQ.length === 0 &&
                  vodAudioFlushedRef.current &&
                  !audioEngine!.hasPendingWork());

              if (videoDone && audioDone) {
                vodEndedEmittedRef.current = true;
                clearIptvVodProgress(
                  activeSessionChannelRef.current || channelRef.current
                );
                if (vodDurationSecRef.current > 0) {
                  vodCurrentSecRef.current = vodDurationSecRef.current;
                  emitVodTimeUpdate(
                    vodDurationSecRef.current,
                    vodDurationSecRef.current
                  );
                }
                const advanced = Boolean(onEndedRef.current?.());
                if (!advanced) {
                  syncOutputAudioPlayback(false);
                  audioEngineRef.current?.setPaused(true);
                  suspendWebAudioKeepAlive();
                  isPlayingRef.current = false;
                  onPlayStateChangeRef.current(false);
                }
              }
            }
          }
        } else if (
          !isPlayingRef.current &&
          channelRef.current &&
          !isLiveStreamRef.current &&
          vodDurationSecRef.current > 0
        ) {
          const encodedVQ = encodedVideoQueueRef.current;
          if (encodedVQ.length > 0) {
            const newestPts = encodedVQ[encodedVQ.length - 1].ptsSec;
            emitVodBufferUpdate(
              vodCurrentSecRef.current,
              Math.min(
                Math.max(vodCurrentSecRef.current, newestPts),
                vodDurationSecRef.current
              )
            );
            if (isVodSeekingRef.current && encodedVQ.some((f) => f.isKey)) {
              isVodSeekingRef.current = false;
              onSeekingStateChangeRef.current?.(false);
            }
          }
        }

        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }, [
      configureVideoDecoderForFrame,
      emitStreamInfo,
      emitVodBufferUpdate,
      emitVodTimeUpdate,
      performCoordinatedLiveCatchup,
      persistCurrentVodProgress,
      postNaluToTinyH264,
      syncOutputAudioPlayback,
    ]);

    // Live stall recovery watchdog (strictly for LIVE streams — never interrupts VOD buffering/end)
    useEffect(() => {
      const intervalId = window.setInterval(() => {
        if (
          !isPlayingRef.current ||
          !channelRef.current ||
          !isLiveStreamRef.current
        ) {
          return;
        }
        const now = performance.now();
        const lastActivity =
          lastFrameRenderedAtRef.current || streamConnectedAtRef.current;
        if (
          lastActivity > 0 &&
          now - lastActivity > STALL_WATCHDOG_MS &&
          reconnectAttemptsRef.current < MAX_AUTO_RECONNECTS
        ) {
          reconnectAttemptsRef.current += 1;
          void startChannelSessionRef.current(true);
        }
      }, 2500);
      return () => window.clearInterval(intervalId);
    }, []);

    const preparePlaybackFromGesture = useCallback(() => {
      activateWebAudioKeepAlive();
      const sharedCtx = getOrCreateSharedAudioContext();
      if (sharedCtx) {
        getOrCreateOutputDestination(sharedCtx);
        if (sharedCtx.state === 'suspended') {
          sharedCtx.resume().catch(() => undefined);
        }
      }
      syncOutputAudioPlayback(true);
      audioEngineRef.current?.setPaused(false);
      audioEngineRef.current?.unlockFromGesture();
      lastGestureAudioUnlockAtRef.current = performance.now();
      isPlayingRef.current = true;
      onPlayStateChangeRef.current(true);
    }, [
      getOrCreateOutputDestination,
      getOrCreateSharedAudioContext,
      syncOutputAudioPlayback,
    ]);

    const playSynchronized = useCallback(() => {
      if (!channelRef.current) return;
      preparePlaybackFromGesture();
      if (vodEndedEmittedRef.current) {
        void startChannelSessionRef.current(false);
      }
    }, [preparePlaybackFromGesture]);

    const pauseSynchronized = useCallback(() => {
      persistCurrentVodProgress(true);
      syncOutputAudioPlayback(false);
      audioEngineRef.current?.setPaused(true);
      suspendWebAudioKeepAlive();
      isPlayingRef.current = false;
      onPlayStateChangeRef.current(false);
    }, [persistCurrentVodProgress, syncOutputAudioPlayback]);

    const togglePlaySynchronized = useCallback(() => {
      if (!channelRef.current) return;
      const justUnlockedAudio =
        performance.now() - lastGestureAudioUnlockAtRef.current < 400;
      const needsAudioStart = Boolean(
        isPlayingRef.current &&
          ((sharedAudioCtxRef.current &&
            sharedAudioCtxRef.current.state === 'suspended') ||
            (outputAudioRef.current &&
              outputAudioRef.current.srcObject &&
              outputAudioRef.current.paused))
      );
      if (!isPlayingRef.current || needsAudioStart || justUnlockedAudio) {
        playSynchronized();
      } else {
        pauseSynchronized();
      }
    }, [pauseSynchronized, playSynchronized]);

    useImperativeHandle(
      ref,
      () => ({
        play: playSynchronized,
        pause: pauseSynchronized,
        togglePlay: togglePlaySynchronized,
        preparePlaybackFromGesture,
        toggleMute: () => {
          const next = !isMutedRef.current;
          onMuteStateChangeRef.current(next);
        },
        seekBy: (deltaSeconds: number) => {
          seekVodMp4To(vodCurrentSecRef.current + deltaSeconds);
        },
        seekTo: (targetSeconds: number) => {
          seekVodMp4To(targetSeconds);
        },
        reconnect: () => {
          persistCurrentVodProgress(true);
          preparePlaybackFromGesture();
          void startChannelSessionRef.current(false);
        },
      }),
      [
        pauseSynchronized,
        persistCurrentVodProgress,
        playSynchronized,
        preparePlaybackFromGesture,
        seekVodMp4To,
        togglePlaySynchronized,
      ]
    );

    return (
      <div className="canvas-mode-stage" id="iptv-canvas-stage">
        {/* Pure WebGL HTML5 <canvas> surface (ZERO <video> tags; audio routed via MediaStreamAudioDestinationNode -> <audio>) */}
        <canvas
          ref={canvasRef}
          id="iptv-h264-canvas"
          className="canvas-mode-stage__canvas"
          width={1280}
          height={720}
          onClick={() => {
            if (channelRef.current) {
              togglePlaySynchronized();
            } else {
              const sharedCtx = getOrCreateSharedAudioContext();
              if (sharedCtx) {
                getOrCreateOutputDestination(sharedCtx);
                if (sharedCtx.state === 'suspended') {
                  sharedCtx.resume().catch(() => undefined);
                }
              }
            }
          }}
        />

        {/* Audio codec notice banner (e.g. AC-3 video playing without native browser audio) */}
        {audioWarning && !streamError && !isBuffering && (
          <div className="iptv-audio-warning-pill">{audioWarning}</div>
        )}

        {/* Empty / Loading / Error Overlay */}
        {(!channel || isBuffering || streamError) && (
          <div
            className="iptv-stage-overlay"
            style={{
              pointerEvents: streamError ? 'auto' : 'none',
            }}
          >
            {!channel ? (
              <>
                <Tv size={34} style={{ color: '#6e788c' }} />
                <div className="iptv-stage-overlay__title">
                  {tr('iptv.canvas.noChannelTitle')}
                </div>
                <div className="iptv-stage-overlay__sub">
                  {tr('iptv.canvas.noChannelDesc')}
                </div>
              </>
            ) : (
              <>
                <div className="iptv-stage-overlay__title">{channel.name}</div>
                <div
                  className={`iptv-stage-overlay__sub ${
                    streamError ? 'iptv-stage-overlay__sub--error' : ''
                  }`}
                >
                  {streamError || statusText}
                </div>
                {streamError && (
                  <div className="iptv-stage-overlay__actions">
                    <button
                      type="button"
                      className="canvas-hud-btn canvas-hud-btn--active"
                      onClick={() => {
                        preparePlaybackFromGesture();
                        void startChannelSession(false);
                      }}
                    >
                      <RefreshCw size={12} />
                      <span>{tr('iptv.canvas.reconnectBtn')}</span>
                    </button>
                    {needsWorkerCta && onOpenWorkerSettings && (
                      <button
                        type="button"
                        className="canvas-hud-btn"
                        onClick={onOpenWorkerSettings}
                      >
                        <Cloud size={12} />
                        <span>{tr('iptv.canvas.configureWorkerBtn')}</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Hidden HTML5 <audio> fed by MediaStreamAudioDestinationNode for Tesla Miniplayer & MediaSession */}
        <audio
          ref={outputAudioRef}
          playsInline
          style={{ display: 'none' }}
          onPlaying={() => {
            if (!internalAudioPauseRef.current) {
              hasOutputAudioPlayedRef.current = true;
            }
          }}
          onPause={() => {
            if (
              internalAudioPauseRef.current ||
              outputAudioPlayInFlightRef.current ||
              !hasOutputAudioPlayedRef.current ||
              !isPlayingRef.current ||
              !channelRef.current
            ) {
              return;
            }
            pauseSynchronized();
          }}
          onPlay={() => {
            const audioEl = outputAudioRef.current;
            if (
              !audioEl ||
              audioEl.paused ||
              isPlayingRef.current ||
              !channelRef.current
            ) {
              return;
            }
            playSynchronized();
          }}
        />
      </div>
    );
  }
);
