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
import { activateWebAudioKeepAlive } from '../utils/driveVideoGuard';

const AV_SYNC_WATCHDOG_MS = 3_000;
const AV_MAX_DRIFT_SEC = 0.35;
const LOAD_RETRY_DELAY_MS = 1_000;

export interface CanvasPlayerHandle {
  togglePlay: () => void;
  seekBy: (deltaSeconds: number) => void;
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
  onPlayStateChange: (playing: boolean) => void;
  onMuteStateChange: (muted: boolean) => void;
  onTimeUpdate?: (currentTimeSec: number, durationSec: number) => void;
  onEnded: () => void;
}

interface ExtractedVideoSample {
  ptsSec: number;
  durationSec: number;
  isSync: boolean;
  avccData: Uint8Array;
  nalus: Uint8Array[];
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
      onPlayStateChange,
      onMuteStateChange,
      onTimeUpdate,
      onEnded,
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
    const fetchAbortControllerRef = useRef<AbortController | null>(null);

    const [statusText, setStatusText] = useState<string>(
      'Inicializando MP4Box.js + TinyH264 WASM Web Worker...'
    );
    const [streamError, setStreamError] = useState<string | null>(null);
    const [isBufferingStream, setIsBufferingStream] = useState<boolean>(false);
    const [retryAttempt, setRetryAttempt] = useState<number>(0);

    const clearRetryTimer = useCallback(() => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    }, []);

    const isPlayingRef = useRef<boolean>(isPlaying);
    const isMutedRef = useRef<boolean>(isMuted);
    const loopCurrentVideoRef = useRef<boolean>(loopCurrentVideo);
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    const onMuteStateChangeRef = useRef(onMuteStateChange);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onEndedRef = useRef(onEnded);
    const videoTitleRef = useRef(videoTitle);
    const initialStartSecondsRef = useRef<number>(initialStartSeconds);
    const pendingInitialSeekRef = useRef<number | null>(null);
    const audioAutoplayBlockedRef = useRef<boolean>(false);
    const audioPlayInFlightRef = useRef<boolean>(false);
    const lastGestureAudioUnlockAtRef = useRef<number>(0);
    const audioFailedRef = useRef<boolean>(false);
    const desiredAudioSeekRef = useRef<number | null>(null);
    const activeAudioUrlRef = useRef<string>('');
    const fallbackAudioUrlRef = useRef<string>('');
    const userInitiatedPauseRef = useRef<boolean>(false);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
      isMutedRef.current = isMuted;
      loopCurrentVideoRef.current = loopCurrentVideo;
      onPlayStateChangeRef.current = onPlayStateChange;
      onMuteStateChangeRef.current = onMuteStateChange;
      onTimeUpdateRef.current = onTimeUpdate;
      onEndedRef.current = onEnded;
      videoTitleRef.current = videoTitle;
      initialStartSecondsRef.current = initialStartSeconds;
    }, [
      isPlaying,
      isMuted,
      loopCurrentVideo,
      onPlayStateChange,
      onMuteStateChange,
      onTimeUpdate,
      onEnded,
      videoTitle,
      initialStartSeconds,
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

    // Decode a single sample by index via the TinyH264 WASM Web Worker (or WebCodecs fallback for High/Main profile)
    const decodeSampleAtIndex = useCallback(
      (idx: number) => {
        const sample = samplesRef.current[idx];
        if (!sample) return;

        if (usingWebCodecsRef.current && webCodecsDecoderRef.current) {
          const wc = webCodecsDecoderRef.current;
          if (wc.state === 'configured') {
            try {
              const chunk = new EncodedVideoChunk({
                type: sample.isSync ? 'key' : 'delta',
                timestamp: Math.round(sample.ptsSec * 1_000_000),
                duration: Math.round(sample.durationSec * 1_000_000),
                data: sample.avccData,
              });
              wc.decode(chunk);
            } catch {
              // ignore delta frame before keyframe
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
      [postNaluToWorker]
    );

    // Decode video frames up to targetSec (from nearest keyframe) without touching <audio>
    const syncVideoOnlyToSeconds = useCallback(
      (targetSec: number): number => {
        const samples = samplesRef.current;
        if (samples.length === 0) return Math.max(0, targetSec);

        const maxDur =
          samples[samples.length - 1].ptsSec +
          samples[samples.length - 1].durationSec;
        const clamped = Math.max(0, Math.min(targetSec, maxDur));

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

        for (let i = syncIdx; i <= targetIdx; i++) {
          decodeSampleAtIndex(i);
        }

        currentSampleIdxRef.current = targetIdx + 1;
        pausedMediaTimeRef.current = clamped;
        clockStartRef.current = performance.now() - clamped * 1000;
        emitTimeUpdate(clamped);
        return clamped;
      },
      [decodeSampleAtIndex, emitTimeUpdate]
    );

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

        audioPlayInFlightRef.current = true;

        let playPromise: Promise<void> | undefined;
        try {
          playPromise = audio.play();
        } catch (err) {
          audioPlayInFlightRef.current = false;
          const errName = (err as { name?: string } | null)?.name || '';
          if (errName === 'NotAllowedError') {
            audioAutoplayBlockedRef.current = true;
          }
          return;
        }

        if (!playPromise || typeof playPromise.then !== 'function') {
          audioPlayInFlightRef.current = false;
          audioAutoplayBlockedRef.current = false;
          return;
        }

        playPromise
          .then(() => {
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
      if (
        pendingInitialSeekRef.current === null &&
        audioRef.current?.getAttribute('src')
      ) {
        attemptAudioPlaySynced(
          pausedMediaTimeRef.current,
          loadSessionIdRef.current,
          { fromUserGesture: true }
        );
      }
    }, [attemptAudioPlaySynced, seekToSeconds]);

    const pauseSynchronized = useCallback(() => {
      userInitiatedPauseRef.current = true;
      isPlayingRef.current = false;
      onPlayStateChangeRef.current(false);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    }, []);

    // Stream and demux an MP4 (itag=18) URL progressively with mp4box.js -> TinyH264 WASM Worker / WebCodecs -> WebGL <canvas>
    const streamAndDemuxMp4Url = useCallback(
      async (
        mp4Url: string,
        audioSourceUrl: string,
        sessionId: number,
        abortSignal?: AbortSignal,
        maxBytes = 24 * 1024 * 1024
      ): Promise<boolean> => {
        if (sessionId !== loadSessionIdRef.current) return false;

        activeAudioUrlRef.current = audioSourceUrl;
        fallbackAudioUrlRef.current = mp4Url;
        audioFailedRef.current = false;

        const res = await fetch(mp4Url, { mode: 'cors', signal: abortSignal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const mp4boxfile = createFile();
        let spsList: Uint8Array[] = [];
        let ppsList: Uint8Array[] = [];
        let avcDescriptionBytes: Uint8Array | null = null;
        let codecString = 'avc1.42E01E';
        let profileIndication = 66;
        let nalLengthSize = 4;
        let trackWidth = 640;
        let trackHeight = 360;
        let playbackStarted = false;
        let decoderReady = false;
        let wcReadyFlag = false;
        let fileOffset = 0;
        let byteLimit = maxBytes;

        samplesRef.current = [];
        isStreamCompleteRef.current = false;
        firstPtsOffsetRef.current = null;

        const completePendingInitialSeek = () => {
          if (
            !decoderReady ||
            pendingInitialSeekRef.current === null ||
            sessionId !== loadSessionIdRef.current ||
            samplesRef.current.length === 0
          ) {
            return;
          }

          const target = pendingInitialSeekRef.current;
          const last = samplesRef.current[samplesRef.current.length - 1];
          if (last.ptsSec < target && !isStreamCompleteRef.current) {
            return;
          }

          pendingInitialSeekRef.current = null;
          byteLimit = Math.max(
            byteLimit,
            Math.min(fileOffset + maxBytes, 96 * 1024 * 1024)
          );
          setIsBufferingStream(false);
          seekToSeconds(target);

          const isWebGL = webglRendererRef.current?.isWebGLActive() ?? true;
          setStatusText(
            `Streaming YouTube (${videoId}) • MP4Box.js + WASM Worker -> ${
              isWebGL ? 'WebGL' : '2D'
            } <canvas> @ 30fps + <audio>`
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

          if (profileIndication === 66 && wcReadyFlag) {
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

        mp4boxfile.onReady = (info) => {
          const vTrack = info.videoTracks?.[0];
          if (!vTrack) {
            return;
          }

          codecString = vTrack.codec || 'avc1.42E01E';
          trackWidth = vTrack.video?.width || vTrack.track_width || 640;
          trackHeight = vTrack.video?.height || vTrack.track_height || 360;

          let knownDuration = 0;
          if (info.duration && info.timescale) {
            knownDuration = Math.max(1, info.duration / info.timescale);
          } else if (vTrack.duration && vTrack.timescale) {
            knownDuration = Math.max(1, vTrack.duration / vTrack.timescale);
          }

          if (knownDuration > 0) {
            if (
              pendingInitialSeekRef.current !== null &&
              knownDuration > 10 &&
              pendingInitialSeekRef.current >= knownDuration - 5
            ) {
              pendingInitialSeekRef.current = null;
            }
            const displayCur =
              pendingInitialSeekRef.current !== null
                ? Math.min(pendingInitialSeekRef.current, knownDuration)
                : pausedMediaTimeRef.current;
            emitTimeUpdate(displayCur, knownDuration);
            if (pendingInitialSeekRef.current !== null) {
              setStatusText(
                `Retomando reprodução em ${formatResumeTime(
                  pendingInitialSeekRef.current
                )}...`
              );
            }
          }

          const trak = mp4boxfile.getTrackById(vTrack.id);
          const entries = trak?.mdia?.minf?.stbl?.stsd?.entries || [];
          for (const entry of entries) {
            const avcC = (
              entry as unknown as {
                avcC?: {
                  AVCProfileIndication?: number;
                  lengthSizeMinusOne?: number;
                  SPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
                  PPS?: Array<{ data?: Uint8Array; nalu?: Uint8Array }>;
                  write?: (ds: InstanceType<typeof DataStream>) => void;
                };
              }
            ).avcC;
            if (avcC) {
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

              if (typeof avcC.write === 'function') {
                try {
                  const ds = new DataStream(
                    undefined,
                    0,
                    Endianness.BIG_ENDIAN
                  );
                  avcC.write(ds);
                  if (ds.buffer && ds.buffer.byteLength > 8) {
                    avcDescriptionBytes = new Uint8Array(ds.buffer, 8);
                  }
                } catch {
                  // ignore
                }
              }
            }
          }

          // nbSamples: 1 ensures mp4box.js emits samples immediately as chunks stream in
          mp4boxfile.setExtractionOptions(vTrack.id, null, {
            nbSamples: 1,
          });
          mp4boxfile.start();
        };

        mp4boxfile.onSamples = (_id, _user, samples) => {
          if (sessionId !== loadSessionIdRef.current) return;

          for (const sample of samples) {
            if (!sample.data) continue;
            const data = sample.data;
            const view = new DataView(
              data.buffer,
              data.byteOffset,
              data.byteLength
            );
            let offset = 0;
            const sampleNalus: Uint8Array[] = [];

            while (offset + nalLengthSize <= data.byteLength) {
              let naluLen = 0;
              for (let i = 0; i < nalLengthSize; i++) {
                naluLen = (naluLen << 8) | view.getUint8(offset + i);
              }
              offset += nalLengthSize;
              if (naluLen > 0 && offset + naluLen <= data.byteLength) {
                const rawNalu = data.subarray(offset, offset + naluLen);
                sampleNalus.push(prependAnnexBStartCode(rawNalu));
              }
              offset += naluLen;
            }

            if (sampleNalus.length > 0) {
              const timescale = sample.timescale || 1000;
              const rawPts = (sample.dts ?? sample.cts ?? 0) / timescale;
              if (firstPtsOffsetRef.current === null) {
                firstPtsOffsetRef.current = rawPts > 0.2 ? rawPts : 0;
              }
              const normalizedPts = Math.max(
                0,
                rawPts - (firstPtsOffsetRef.current || 0)
              );
              samplesRef.current.push({
                ptsSec: normalizedPts,
                durationSec: (sample.duration || 33) / timescale,
                isSync: Boolean(sample.is_sync),
                avccData: new Uint8Array(data),
                nalus: sampleNalus,
              });
            }
          }

          if (playbackStarted && samplesRef.current.length > 0) {
            const last = samplesRef.current[samplesRef.current.length - 1];
            const loadedDur = Math.max(0.5, last.ptsSec + last.durationSec);
            if (loadedDur > durationSecRef.current) {
              const displayCur =
                pendingInitialSeekRef.current ?? pausedMediaTimeRef.current;
              emitTimeUpdate(displayCur, loadedDur);
            }
            if (decoderReady && pendingInitialSeekRef.current !== null) {
              completePendingInitialSeek();
            }
          }
        };

        const initializeDecoderAndStartPlayback = async () => {
          if (playbackStarted || sessionId !== loadSessionIdRef.current) return;
          if (samplesRef.current.length === 0) return;
          playbackStarted = true;
          clearRetryTimer();
          retryCountRef.current = 0;
          setRetryAttempt(0);
          setStreamError(null);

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
          usingWebCodecsRef.current = false;
          decodedCountRef.current = 0;

          // Prepare WebCodecs decoder when supported (for Main/High profile or if TinyH264 needs standby)
          let wcReady = false;
          if (
            typeof window.VideoDecoder !== 'undefined' &&
            avcDescriptionBytes
          ) {
            try {
              const support = await window.VideoDecoder.isConfigSupported({
                codec: codecString,
                codedWidth: trackWidth,
                codedHeight: trackHeight,
                description: avcDescriptionBytes,
              });
              if (support.supported) {
                const wcDecoder = new window.VideoDecoder({
                  output: (videoFrame) => {
                    decodedCountRef.current += 1;
                    if (!webglRendererRef.current && canvasRef.current) {
                      webglRendererRef.current = new WebGLYuvRenderer(
                        canvasRef.current
                      );
                    }
                    const fw = videoFrame.displayWidth || trackWidth;
                    const fh = videoFrame.displayHeight || trackHeight;
                    webglRendererRef.current?.renderVideoFrame(
                      videoFrame as unknown as TexImageSource,
                      fw,
                      fh
                    );
                    videoFrame.close();
                  },
                  error: () => undefined,
                });
                wcDecoder.configure({
                  codec: codecString,
                  codedWidth: trackWidth,
                  codedHeight: trackHeight,
                  description: avcDescriptionBytes,
                });
                webCodecsDecoderRef.current = wcDecoder;
                wcReady = true;
              }
            } catch {
              wcReady = false;
            }
          }

          wcReadyFlag = wcReady;

          if (profileIndication === 66) {
            await ensureTinyH264Worker();
            if (sessionId !== loadSessionIdRef.current) return;
          } else if (wcReady) {
            usingWebCodecsRef.current = true;
          } else {
            await ensureTinyH264Worker();
            if (sessionId !== loadSessionIdRef.current) return;
          }

          decoderReady = true;

          // If resuming from a saved timestamp, defer starting from 0:00 until target samples arrive
          if (pendingInitialSeekRef.current !== null) {
            if (audioRef.current) {
              desiredAudioSeekRef.current = pendingInitialSeekRef.current;
              audioRef.current.src = audioSourceUrl;
              audioRef.current.muted = isMutedRef.current;
            }
            completePendingInitialSeek();
            if (pendingInitialSeekRef.current !== null) {
              setIsBufferingStream(true);
              setStatusText(
                `Retomando reprodução em ${formatResumeTime(
                  pendingInitialSeekRef.current
                )}...`
              );
            }
            return;
          }

          setIsBufferingStream(false);

          // If a stream tagged profile 66 uses extended features not supported by tinyh264, switch to WebCodecs automatically
          if (profileIndication === 66 && wcReady) {
            window.setTimeout(() => {
              if (
                sessionId === loadSessionIdRef.current &&
                pendingInitialSeekRef.current === null &&
                decodedCountRef.current === 0 &&
                webCodecsDecoderRef.current?.state === 'configured'
              ) {
                usingWebCodecsRef.current = true;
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

          const isWebGL = webglRendererRef.current?.isWebGLActive() ?? true;
          setStatusText(
            `Streaming YouTube (${videoId}) • MP4Box.js + WASM Worker -> ${
              isWebGL ? 'WebGL' : '2D'
            } <canvas> @ 30fps + <audio>`
          );

          if (audioRef.current) {
            audioRef.current.src = audioSourceUrl;
            audioRef.current.muted = isMutedRef.current;
            if (isPlayingRef.current) {
              attemptAudioPlaySynced(0, sessionId);
            } else {
              syncAudioCurrentTime(0, true);
            }
          }
        };

        if (!res.body) {
          const ab = await res.arrayBuffer();
          if (sessionId !== loadSessionIdRef.current) return false;
          const mp4Buf = MP4BoxBuffer.fromArrayBuffer(ab, 0);
          mp4boxfile.appendBuffer(mp4Buf);
          mp4boxfile.flush();
          isStreamCompleteRef.current = true;
          await initializeDecoderAndStartPlayback();
          return samplesRef.current.length > 0;
        }

        const reader = res.body.getReader();
        try {
          while (
            fileOffset <
            (pendingInitialSeekRef.current !== null
              ? Math.max(byteLimit, 96 * 1024 * 1024)
              : byteLimit)
          ) {
            if (sessionId !== loadSessionIdRef.current) {
              await reader.cancel().catch(() => undefined);
              return false;
            }
            const { done, value } = await reader.read();
            if (done || !value) break;

            const copy = new Uint8Array(value.byteLength);
            copy.set(value);
            const mp4Buf = MP4BoxBuffer.fromArrayBuffer(
              copy.buffer,
              fileOffset
            );
            fileOffset += copy.byteLength;
            mp4boxfile.appendBuffer(mp4Buf);

            if (!playbackStarted && samplesRef.current.length >= 25) {
              await initializeDecoderAndStartPlayback();
            }
          }
        } finally {
          isStreamCompleteRef.current = true;
          try {
            mp4boxfile.flush();
          } catch {
            // ignore
          }
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
        }

        if (!playbackStarted && samplesRef.current.length > 0) {
          await initializeDecoderAndStartPlayback();
        } else if (decoderReady && pendingInitialSeekRef.current !== null) {
          completePendingInitialSeek();
        }

        return samplesRef.current.length > 0;
      },
      [
        attemptAudioPlaySynced,
        clearRetryTimer,
        decodeSampleAtIndex,
        emitTimeUpdate,
        ensureTinyH264Worker,
        seekToSeconds,
        syncAudioCurrentTime,
        syncVideoOnlyToSeconds,
        videoId,
      ]
    );

    // Stop previous playback and clear <canvas> + <audio> immediately when switching videos
    const resetActivePlayback = useCallback(() => {
      samplesRef.current = [];
      isStreamCompleteRef.current = false;
      pendingInitialSeekRef.current = null;
      audioAutoplayBlockedRef.current = false;
      audioPlayInFlightRef.current = false;
      lastGestureAudioUnlockAtRef.current = 0;
      audioFailedRef.current = false;
      desiredAudioSeekRef.current = null;
      activeAudioUrlRef.current = '';
      fallbackAudioUrlRef.current = '';
      userInitiatedPauseRef.current = true;
      currentSampleIdxRef.current = 0;
      pausedMediaTimeRef.current = 0;
      durationSecRef.current = 0;
      lastEmittedSecRef.current = -1;
      lastEmittedDurRef.current = -1;
      decodedCountRef.current = 0;
      emitTimeUpdate(0, 0);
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
    }, [emitTimeUpdate]);

    // Stream the selected YouTube video (youtube.com/watch?v=VIDEO_ID) into mp4box.js + tinyh264 Web Worker
    const startVideoSession = useCallback(
      async (options?: { isRetry?: boolean; forceRefresh?: boolean }) => {
        const isRetry = Boolean(options?.isRetry);
        const forceRefresh = Boolean(options?.forceRefresh || isRetry);

        clearRetryTimer();
        fetchAbortControllerRef.current?.abort();
        const abortController = new AbortController();
        fetchAbortControllerRef.current = abortController;

        const sessionId = ++loadSessionIdRef.current;
        if (!isRetry) {
          retryCountRef.current = 0;
          setRetryAttempt(0);
        }
        const attemptPrefix =
          retryCountRef.current > 0
            ? `Tentativa ${retryCountRef.current + 1}: `
            : '';

        resetActivePlayback();
        const targetStart = Math.max(
          0,
          Math.floor(initialStartSecondsRef.current || 0)
        );
        if (targetStart > 2) {
          pendingInitialSeekRef.current = targetStart;
          emitTimeUpdate(targetStart, 0);
        }
        setIsBufferingStream(true);
        onPlayStateChangeRef.current(true);

        const scheduleLoadRetry = (
          errorMessage: string,
          statusMessage?: string
        ) => {
          if (sessionId !== loadSessionIdRef.current) return;
          const nextRetry = retryCountRef.current + 1;
          retryCountRef.current = nextRetry;
          setRetryAttempt(nextRetry);
          setIsBufferingStream(false);
          setStreamError(errorMessage);
          setStatusText(
            statusMessage ||
              `${errorMessage} Tentando novamente em 1s... (tentativa ${
                nextRetry + 1
              })`
          );
          clearRetryTimer();
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            if (sessionId !== loadSessionIdRef.current) return;
            void startVideoSessionRef.current({
              isRetry: true,
              forceRefresh: true,
            });
          }, LOAD_RETRY_DELAY_MS);
        };

        try {
          const cfWorkerUrl = getSavedCloudflareWorkerUrl();
          const catalogEntry = getStreamForYouTubeVideoId(videoId);

          // 1. If Stream Worker Gateway is configured, resolve dynamic stream for ANY videoId immediately!
          if (cfWorkerUrl) {
            setStatusText(
              `${attemptPrefix}Conectando stream YouTube (${videoId}) via Stream Worker Gateway...`
            );
            const resolved = await resolveCorsStreamsForVideo(
              videoId,
              forceRefresh
            );
            if (sessionId !== loadSessionIdRef.current) return;

            if (!resolved.isFallback && resolved.mp4Url) {
              const ok = await streamAndDemuxMp4Url(
                resolved.mp4Url,
                resolved.audioUrl || resolved.mp4Url,
                sessionId,
                abortController.signal
              );
              if (!ok && sessionId === loadSessionIdRef.current) {
                scheduleLoadRetry(
                  `Não foi possível extrair átomos H.264 do stream (${videoId}) via Stream Worker.`
                );
              }
              return;
            }

            if (!catalogEntry) {
              const specific = describeStreamResolutionError(resolved);
              scheduleLoadRetry(
                specific ||
                  `O Stream Worker não conseguiu resolver "${videoTitleRef.current}" (${videoId}).`,
                specific
                  ? `Stream indisponível para (${videoId}). Tentando novamente em 1s...`
                  : undefined
              );
              return;
            }
          }

          // 2. Check if videoId is one of the 8 pre-packaged catalog streams
          if (catalogEntry) {
            setStatusText(
              `${attemptPrefix}Conectando stream YouTube "${videoTitleRef.current.slice(
                0,
                38
              )}" (${videoId})...`
            );
            const ok = await streamAndDemuxMp4Url(
              catalogEntry.mp4Url,
              catalogEntry.mp4Url,
              sessionId,
              abortController.signal
            );
            if (!ok && sessionId === loadSessionIdRef.current) {
              scheduleLoadRetry(
                `Não foi possível carregar o stream de "${videoTitleRef.current}" (${videoId}).`
              );
            }
            return;
          }

          // 3. User selected a video from their logged-in playlist, liked videos, subscriptions, or search:
          // NEVER play a default catalog video! Resolve the exact YouTube videoId via CORS instances.
          setStatusText(
            `${attemptPrefix}Resolvendo stream YouTube "${videoTitleRef.current.slice(
              0,
              36
            )}" (${videoId}) via Piped / Invidious CORS...`
          );

          const resolved = await resolveCorsStreamsForVideo(
            videoId,
            forceRefresh
          );
          if (sessionId !== loadSessionIdRef.current) return;

          if (!resolved.isFallback && resolved.mp4Url) {
            setStatusText(
              `${attemptPrefix}Conectando MP4Box.js + WASM ao stream YouTube (${videoId}) via ${resolved.instanceName}...`
            );
            const ok = await streamAndDemuxMp4Url(
              resolved.mp4Url,
              resolved.audioUrl || resolved.mp4Url,
              sessionId,
              abortController.signal
            );
            if (!ok && sessionId === loadSessionIdRef.current) {
              scheduleLoadRetry(
                `O stream retornado para "${videoTitleRef.current}" (${videoId}) não contém átomos MP4 H.264 compatíveis.`,
                `Falha ao demuxar MP4 (${videoId}). Tentando novamente em 1s...`
              );
            }
          } else {
            const specific = describeStreamResolutionError(resolved);
            scheduleLoadRetry(
              specific ||
                `As instâncias públicas CORS (Piped / Invidious) bloquearam ou limitaram temporariamente a extração direta de "${videoTitleRef.current}" (${videoId}). Configure o Cloudflare Worker para tentar novamente.`,
              specific
                ? `Stream indisponível para (${videoId}). Tentando novamente em 1s...`
                : `Stream direto indisponível nas instâncias públicas para (${videoId}). Tentando novamente em 1s...`
            );
          }
        } catch (err) {
          if (
            sessionId === loadSessionIdRef.current &&
            !abortController.signal.aborted
          ) {
            const msg =
              err instanceof Error ? err.message : 'Erro ao demuxar stream MP4';
            scheduleLoadRetry(
              `Erro ao carregar o vídeo "${videoTitleRef.current}" (${videoId}): ${msg}`,
              `Erro no stream (${videoId}): ${msg}`
            );
          }
        }
      },
      [
        clearRetryTimer,
        emitTimeUpdate,
        resetActivePlayback,
        streamAndDemuxMp4Url,
        videoId,
      ]
    );

    const startVideoSessionRef = useRef(startVideoSession);
    useEffect(() => {
      startVideoSessionRef.current = startVideoSession;
    }, [startVideoSession]);

    useEffect(() => {
      void startVideoSessionRef.current({ isRetry: false });
      return () => {
        clearRetryTimer();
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
    }, [clearRetryTimer, videoId, resumeKey]);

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
        if (pendingInitialSeekRef.current !== null) {
          return;
        }
        clockStartRef.current =
          performance.now() - pausedMediaTimeRef.current * 1000;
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
        if (audio && !audio.paused) {
          audio.pause();
        }
      }
    }, [attemptAudioPlaySynced, isPlaying]);

    // Automatic 3-second A/V synchronization watchdog + focus/pageshow recovery + silent first-touch audio unlock
    useEffect(() => {
      const checkAndSyncAudioVideo = (fromUserGesture = false) => {
        if (
          !isPlayingRef.current ||
          pendingInitialSeekRef.current !== null ||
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
              : 0;
          const audioAheadOfLastSample =
            currentSampleIdxRef.current >= samplesRef.current.length &&
            audio.currentTime >= lastVideoPts;
          if (
            !audioAheadOfLastSample &&
            Math.abs(audio.currentTime - lastVideoPts) > AV_MAX_DRIFT_SEC
          ) {
            syncVideoOnlyToSeconds(audio.currentTime);
          }
        }
      };

      const watchdogId = window.setInterval(
        () => checkAndSyncAudioVideo(false),
        AV_SYNC_WATCHDOG_MS
      );
      const handleWindowRecover = () => checkAndSyncAudioVideo(false);
      const handleSilentGestureUnlock = () => {
        const audio = audioRef.current;
        if (
          isPlayingRef.current &&
          pendingInitialSeekRef.current === null &&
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
          pendingInitialSeekRef.current === null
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
          const prevIdx = currentSampleIdxRef.current - 1;
          const lastVideoPts =
            prevIdx >= 0 && prevIdx < samples.length
              ? samples[prevIdx].ptsSec
              : 0;
          const drift = mediaSec - lastVideoPts;

          if (
            (currentSampleIdxRef.current > 0 && drift < -0.5) ||
            (currentSampleIdxRef.current < samples.length && drift > 1.25)
          ) {
            syncVideoOnlyToSeconds(mediaSec);
          } else {
            pausedMediaTimeRef.current = mediaSec;
            emitTimeUpdate(mediaSec);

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
                ? Math.min(lastSample.durationSec, 15)
                : 0.033;
            const videoEndSec = lastSample.ptsSec + lastDur;
            const reachedEnd =
              mediaSec >= videoEndSec - 0.05 ||
              Boolean(hasActiveAudio && audio?.ended);

            if (reachedEnd) {
              if (loopCurrentVideoRef.current) {
                seekToSeconds(0);
                if (audioRef.current && audioRef.current.getAttribute('src')) {
                  attemptAudioPlaySynced(0, loadSessionIdRef.current);
                }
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
      attemptAudioPlaySynced,
      decodeSampleAtIndex,
      emitTimeUpdate,
      pauseSynchronized,
      seekToSeconds,
      syncVideoOnlyToSeconds,
    ]);

    useImperativeHandle(
      ref,
      () => ({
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
          if (pendingInitialSeekRef.current !== null) {
            pendingInitialSeekRef.current = null;
            setIsBufferingStream(false);
          }
          seekToSeconds(pausedMediaTimeRef.current + deltaSeconds);
          if (isPlayingRef.current) {
            playSynchronizedFromGesture();
          }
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
            {streamError && retryAttempt > 0 && (
              <div
                style={{
                  fontSize: '12px',
                  color: '#9fb0c7',
                }}
              >
                Tentando novamente em 1s... (tentativa {retryAttempt + 1})
              </div>
            )}
            {streamError && (
              <button
                type="button"
                className="canvas-hud-btn canvas-hud-btn--active"
                onClick={() =>
                  void startVideoSession({ isRetry: true, forceRefresh: true })
                }
              >
                <RefreshCw size={12} />
                <span>Tentar Novamente ({videoId})</span>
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
            if (desiredAudioSeekRef.current !== null) {
              const target = isPlayingRef.current
                ? pausedMediaTimeRef.current
                : desiredAudioSeekRef.current;
              syncAudioCurrentTime(target, true);
            }
            if (
              isPlayingRef.current &&
              pendingInitialSeekRef.current === null &&
              audioRef.current?.paused
            ) {
              attemptAudioPlaySynced(
                pausedMediaTimeRef.current,
                loadSessionIdRef.current
              );
            }
          }}
          onCanPlay={() => {
            if (
              isPlayingRef.current &&
              pendingInitialSeekRef.current === null &&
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
              pendingInitialSeekRef.current === null &&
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
          onPlaying={() => {
            const audio = audioRef.current;
            if (!audio) return;
            audioAutoplayBlockedRef.current = false;
            if (desiredAudioSeekRef.current !== null) {
              syncAudioCurrentTime(pausedMediaTimeRef.current, true);
              return;
            }
            clockStartRef.current =
              performance.now() - audio.currentTime * 1000;
            if (
              samplesRef.current.length > 0 &&
              pendingInitialSeekRef.current === null
            ) {
              const prevIdx = currentSampleIdxRef.current - 1;
              const lastVideoPts =
                prevIdx >= 0 && prevIdx < samplesRef.current.length
                  ? samplesRef.current[prevIdx].ptsSec
                  : 0;
              if (Math.abs(audio.currentTime - lastVideoPts) > AV_MAX_DRIFT_SEC) {
                syncVideoOnlyToSeconds(audio.currentTime);
              }
            }
          }}
          onPause={() => {
            const audio = audioRef.current;
            if (
              !audio ||
              !audio.getAttribute('src') ||
              audio.ended ||
              userInitiatedPauseRef.current ||
              !isPlayingRef.current ||
              pendingInitialSeekRef.current !== null
            ) {
              return;
            }
            const sessionId = loadSessionIdRef.current;
            window.setTimeout(() => {
              if (
                sessionId === loadSessionIdRef.current &&
                isPlayingRef.current &&
                !userInitiatedPauseRef.current &&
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
              if (isPlayingRef.current) {
                attemptAudioPlaySynced(
                  pausedMediaTimeRef.current,
                  loadSessionIdRef.current
                );
              }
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
