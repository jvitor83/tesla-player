import {
  useEffect,
  useRef,
  useState,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { RefreshCw } from 'lucide-react';
import { LEGACY_VIDEO_ID_MAP } from '../data/mockYoutubeData';
import type { CanvasPlayerHandle } from './LocalModeCanvasPlayer';
import {
  activateWebAudioKeepAlive,
  suspendWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import { t, useI18n } from '../i18n';

const YT_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';
const YT_API_LOAD_TIMEOUT_MS = 12_000;
const TIME_POLL_INTERVAL_MS = 250;
const AUTOPLAY_CHECK_DELAY_MS = 1_800;
const ERROR_AUTO_SKIP_DELAY_MS = 2_500;
const TRANSIENT_RETRY_DELAY_MS = 1_500;

const YT_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

interface YTPlayerInstance {
  loadVideoById: (
    options:
      | string
      | {
          videoId: string;
          startSeconds?: number;
        }
  ) => void;
  cueVideoById: (
    options:
      | string
      | {
          videoId: string;
          startSeconds?: number;
        }
  ) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  getCurrentTime: () => number;
  getDuration: () => number;
  getVideoLoadedFraction: () => number;
  getPlayerState: () => number;
  getIframe: () => HTMLIFrameElement;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      host?: string;
      playerVars?: Record<string, string | number | undefined>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: {
          target: YTPlayerInstance;
          data: number;
        }) => void;
        onError?: (event: { target: YTPlayerInstance; data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;

    const cleanup = (pollTimer: number, timeoutTimer: number) => {
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
    };

    const finishResolve = (yt: YTNamespace) => {
      if (settled) return;
      settled = true;
      cleanup(pollTimer, timeoutTimer);
      resolve(yt);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup(pollTimer, timeoutTimer);
      ytApiPromise = null;
      reject(err);
    };

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') {
        try {
          prevReady();
        } catch {
          // ignore third-party callback errors
        }
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        finishResolve(window.YT);
      }
    };

    const pollTimer = window.setInterval(() => {
      if (window.YT && typeof window.YT.Player === 'function') {
        finishResolve(window.YT);
      }
    }, 100);

    const timeoutTimer = window.setTimeout(() => {
      finishReject(new Error('YouTube IFrame API load timeout'));
    }, YT_API_LOAD_TIMEOUT_MS);

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${YT_IFRAME_API_SRC}"], script[src*="youtube.com/iframe_api"]`
    );

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = YT_IFRAME_API_SRC;
      script.async = true;
      script.onerror = () => {
        script.remove();
        finishReject(new Error('Failed to load YouTube IFrame API script'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function getSafeOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const { protocol, origin } = window.location;
  if (
    (protocol === 'https:' || protocol === 'http:') &&
    origin &&
    origin !== 'null'
  ) {
    return origin;
  }
  return undefined;
}

function configureIframeAttributes(
  iframe: HTMLIFrameElement | null | undefined,
  title: string
): void {
  if (!iframe) return;
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.setAttribute(
    'allow',
    'autoplay; encrypted-media; picture-in-picture; fullscreen'
  );
  iframe.setAttribute('allowfullscreen', '');
  iframe.title = title;
  iframe.className = 'yt-iframe-stage__frame';
}

function describeYouTubeIframeError(
  code: number,
  title: string,
  videoId: string
): { message: string; isTransient: boolean } {
  switch (code) {
    case 101:
    case 150:
      return {
        message: t('iframePlayer.embedDisabled', { title, videoId }),
        isTransient: false,
      };
    case 100:
      return {
        message: t('iframePlayer.videoUnavailable', { title, videoId }),
        isTransient: false,
      };
    case 153:
      return {
        message: t('iframePlayer.configError', { title, videoId }),
        isTransient: true,
      };
    case 2:
      return {
        message: t('iframePlayer.invalidVideo', { title, videoId }),
        isTransient: false,
      };
    case 5:
      return {
        message: t('iframePlayer.html5Error', { title, videoId }),
        isTransient: true,
      };
    default:
      return {
        message: t('iframePlayer.playbackError', {
          title,
          videoId,
          code,
        }),
        isTransient: true,
      };
  }
}

export interface YouTubeIframePlayerProps {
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
  onApiUnavailableFallback?: () => void;
}

export const YouTubeIframePlayer = forwardRef<
  CanvasPlayerHandle,
  YouTubeIframePlayerProps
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
      onApiUnavailableFallback,
    },
    ref
  ) => {
    const { t: tr } = useI18n();
    const normalizedVideoId = LEGACY_VIDEO_ID_MAP[videoId] || videoId;

    const hostRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const playerReadyRef = useRef<boolean>(false);
    const mountedRef = useRef<boolean>(true);
    const sessionSeqRef = useRef<number>(0);
    const endedHandledSeqRef = useRef<number>(-1);
    const isTransitioningVideoRef = useRef<boolean>(true);
    const transientRetryUsedRef = useRef<boolean>(false);

    const lastEmittedSecRef = useRef<number>(-1);
    const lastEmittedDurRef = useRef<number>(-1);
    const lastEmittedBufEndRef = useRef<number>(-1);
    const lastKnownTimeSecRef = useRef<number>(0);
    const lastKnownDurationSecRef = useRef<number>(0);

    const autoplayCheckTimerRef = useRef<number | null>(null);
    const errorTimerRef = useRef<number | null>(null);
    const seekingTimerRef = useRef<number | null>(null);

    const desiredVideoRef = useRef<{
      videoId: string;
      startSeconds: number;
      resumeKey: number;
    }>({
      videoId: normalizedVideoId,
      startSeconds: Math.max(0, Math.floor(initialStartSeconds || 0)),
      resumeKey,
    });
    const initializedVideoIdRef = useRef<string>(normalizedVideoId);

    const isPlayingRef = useRef<boolean>(isPlaying);
    const isMutedRef = useRef<boolean>(isMuted);
    const loopCurrentVideoRef = useRef<boolean>(loopCurrentVideo);
    const canSkipOnLoadErrorRef = useRef<boolean>(canSkipOnLoadError);
    const videoTitleRef = useRef<string>(videoTitle);
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    const onMuteStateChangeRef = useRef(onMuteStateChange);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onBufferUpdateRef = useRef(onBufferUpdate);
    const onSeekingStateChangeRef = useRef(onSeekingStateChange);
    const onEndedRef = useRef(onEnded);
    const onLoadFailedSkipRef = useRef(onLoadFailedSkip);
    const onApiUnavailableFallbackRef = useRef(onApiUnavailableFallback);

    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [playerError, setPlayerError] = useState<string | null>(null);
    const playerErrorRef = useRef<string | null>(null);
    const [isSkippingNext, setIsSkippingNext] = useState<boolean>(false);
    const [reloadNonce, setReloadNonce] = useState<number>(0);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
      isMutedRef.current = isMuted;
      loopCurrentVideoRef.current = loopCurrentVideo;
      canSkipOnLoadErrorRef.current = canSkipOnLoadError;
      videoTitleRef.current = videoTitle;
      playerErrorRef.current = playerError;
      onPlayStateChangeRef.current = onPlayStateChange;
      onMuteStateChangeRef.current = onMuteStateChange;
      onTimeUpdateRef.current = onTimeUpdate;
      onBufferUpdateRef.current = onBufferUpdate;
      onSeekingStateChangeRef.current = onSeekingStateChange;
      onEndedRef.current = onEnded;
      onLoadFailedSkipRef.current = onLoadFailedSkip;
      onApiUnavailableFallbackRef.current = onApiUnavailableFallback;
    }, [
      canSkipOnLoadError,
      isMuted,
      isPlaying,
      loopCurrentVideo,
      onApiUnavailableFallback,
      onBufferUpdate,
      onEnded,
      onLoadFailedSkip,
      onMuteStateChange,
      onPlayStateChange,
      onSeekingStateChange,
      onTimeUpdate,
      playerError,
      videoTitle,
    ]);

    const clearAutoplayCheckTimer = useCallback(() => {
      if (autoplayCheckTimerRef.current !== null) {
        window.clearTimeout(autoplayCheckTimerRef.current);
        autoplayCheckTimerRef.current = null;
      }
    }, []);

    const clearErrorTimer = useCallback(() => {
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current);
        errorTimerRef.current = null;
      }
    }, []);

    const clearSeekingTimer = useCallback(() => {
      if (seekingTimerRef.current !== null) {
        window.clearTimeout(seekingTimerRef.current);
        seekingTimerRef.current = null;
      }
    }, []);

    const emitTimeUpdate = useCallback(
      (currentSec: number, durationSec: number) => {
        const safeCur = Number.isFinite(currentSec)
          ? Math.max(0, currentSec)
          : 0;
        const safeDur = Number.isFinite(durationSec)
          ? Math.max(0, durationSec)
          : 0;
        lastKnownTimeSecRef.current = safeCur;
        if (safeDur > 0) {
          lastKnownDurationSecRef.current = safeDur;
        }
        const curFloor = Math.floor(safeCur);
        const durFloor = Math.floor(safeDur);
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

    const emitBufferUpdate = useCallback(
      (loadedFraction: number, durationSec: number) => {
        if (
          !Number.isFinite(loadedFraction) ||
          loadedFraction < 0 ||
          !Number.isFinite(durationSec) ||
          durationSec <= 0
        ) {
          return;
        }
        const endSec = Math.max(
          0,
          Math.min(Math.ceil(durationSec), Math.ceil(loadedFraction * durationSec))
        );
        if (endSec !== lastEmittedBufEndRef.current) {
          lastEmittedBufEndRef.current = endSec;
          onBufferUpdateRef.current?.(0, endSec);
        }
      },
      []
    );

    const scheduleAutoplayCheck = useCallback(
      (seq: number) => {
        clearAutoplayCheckTimer();
        autoplayCheckTimerRef.current = window.setTimeout(() => {
          autoplayCheckTimerRef.current = null;
          if (!mountedRef.current || seq !== sessionSeqRef.current) return;
          const player = playerRef.current;
          if (!player || !playerReadyRef.current) return;
          try {
            const state = player.getPlayerState();
            if (state === YT_STATE.UNSTARTED || state === YT_STATE.CUED) {
              setIsLoading(false);
              isTransitioningVideoRef.current = false;
              if (isPlayingRef.current) {
                isPlayingRef.current = false;
                onPlayStateChangeRef.current(false);
              }
            }
          } catch {
            // ignore
          }
        }, AUTOPLAY_CHECK_DELAY_MS);
      },
      [clearAutoplayCheckTimer]
    );

    const loadVideoIntoReadyPlayer = useCallback(
      (targetVideoId: string, startSeconds: number, autoPlay: boolean) => {
        const player = playerRef.current;
        if (!player || !playerReadyRef.current) return;

        sessionSeqRef.current += 1;
        const seq = sessionSeqRef.current;
        endedHandledSeqRef.current = -1;
        transientRetryUsedRef.current = false;
        isTransitioningVideoRef.current = true;
        lastEmittedSecRef.current = -1;
        lastEmittedDurRef.current = -1;
        lastEmittedBufEndRef.current = -1;
        lastKnownTimeSecRef.current = startSeconds;
        lastKnownDurationSecRef.current = 0;

        clearErrorTimer();
        clearAutoplayCheckTimer();
        clearSeekingTimer();
        playerErrorRef.current = null;
        setPlayerError(null);
        setIsSkippingNext(false);
        setIsLoading(false);
        onSeekingStateChangeRef.current?.(false);

        const safeStart = startSeconds > 2 ? startSeconds : 0;
        try {
          if (isMutedRef.current) {
            player.mute();
          } else {
            player.unMute();
          }
          if (autoPlay) {
            isPlayingRef.current = true;
            onPlayStateChangeRef.current(true);
            player.loadVideoById({
              videoId: targetVideoId,
              startSeconds: safeStart,
            });
            scheduleAutoplayCheck(seq);
          } else {
            isPlayingRef.current = false;
            onPlayStateChangeRef.current(false);
            player.cueVideoById({
              videoId: targetVideoId,
              startSeconds: safeStart,
            });
          }
          configureIframeAttributes(
            player.getIframe?.(),
            videoTitleRef.current
          );
        } catch (err) {
          isTransitioningVideoRef.current = false;
          const msg =
            err instanceof Error
              ? err.message
              : t('iframePlayer.apiLoadFailed', {
                  title: videoTitleRef.current,
                  videoId: targetVideoId,
                });
          playerErrorRef.current = msg;
          setPlayerError(msg);
        }
      },
      [
        clearAutoplayCheckTimer,
        clearErrorTimer,
        clearSeekingTimer,
        scheduleAutoplayCheck,
      ]
    );

    // Mount / initialize single reusable YT.Player instance (re-runs only on explicit reloadNonce)
    useEffect(() => {
      mountedRef.current = true;
      let cancelled = false;
      const hostEl = hostRef.current;
      if (!hostEl) return;

      playerReadyRef.current = false;
      playerRef.current = null;
      hostEl.innerHTML = '';

      sessionSeqRef.current += 1;
      const initSeq = sessionSeqRef.current;
      endedHandledSeqRef.current = -1;
      transientRetryUsedRef.current = false;
      isTransitioningVideoRef.current = true;

      setIsLoading(true);
      playerErrorRef.current = null;
      setPlayerError(null);
      setIsSkippingNext(false);

      const initialVideoId = desiredVideoRef.current.videoId;
      const initialStart = desiredVideoRef.current.startSeconds;
      initializedVideoIdRef.current = initialVideoId;

      loadYouTubeIframeApi()
        .then((YT) => {
          if (cancelled || !mountedRef.current || !hostRef.current) return;

          const mountEl = document.createElement('div');
          mountEl.className = 'yt-iframe-stage__mount';
          hostRef.current.innerHTML = '';
          hostRef.current.appendChild(mountEl);

          const origin = getSafeOrigin();
          const safeStart = initialStart > 2 ? initialStart : undefined;

          const player = new YT.Player(mountEl, {
            width: '100%',
            height: '100%',
            videoId: initialVideoId,
            host: 'https://www.youtube.com',
            playerVars: {
              autoplay: 1,
              controls: 0,
              disablekb: 1,
              enablejsapi: 1,
              fs: 0,
              iv_load_policy: 3,
              modestbranding: 1,
              origin,
              playsinline: 1,
              rel: 0,
              ...(safeStart !== undefined ? { start: safeStart } : {}),
            },
            events: {
              onReady: ({ target }) => {
                if (cancelled || !mountedRef.current) return;
                playerRef.current = target;
                playerReadyRef.current = true;
                setIsLoading(false);

                try {
                  configureIframeAttributes(
                    target.getIframe?.(),
                    videoTitleRef.current
                  );
                } catch {
                  // ignore
                }

                // If videoId or resumeKey changed while YT.Player was initializing, load the latest target now.
                const latest = desiredVideoRef.current;
                if (
                  latest.videoId !== initializedVideoIdRef.current ||
                  latest.startSeconds !== initialStart
                ) {
                  initializedVideoIdRef.current = latest.videoId;
                  loadVideoIntoReadyPlayer(
                    latest.videoId,
                    latest.startSeconds,
                    true
                  );
                  return;
                }

                try {
                  if (isMutedRef.current) {
                    target.mute();
                  } else {
                    target.unMute();
                  }
                  if (isPlayingRef.current) {
                    target.playVideo();
                    scheduleAutoplayCheck(initSeq);
                  } else {
                    isTransitioningVideoRef.current = false;
                  }
                } catch {
                  isTransitioningVideoRef.current = false;
                }
              },
              onStateChange: ({ target, data }) => {
                if (cancelled || !mountedRef.current) return;

                if (data === YT_STATE.PLAYING) {
                  clearAutoplayCheckTimer();
                  clearErrorTimer();
                  clearSeekingTimer();
                  isTransitioningVideoRef.current = false;
                  transientRetryUsedRef.current = false;
                  setIsLoading(false);
                  playerErrorRef.current = null;
                  setPlayerError(null);
                  setIsSkippingNext(false);
                  onSeekingStateChangeRef.current?.(false);
                  activateWebAudioKeepAlive();

                  if (!isPlayingRef.current) {
                    isPlayingRef.current = true;
                    onPlayStateChangeRef.current(true);
                  }

                  try {
                    const cur = target.getCurrentTime();
                    const dur = target.getDuration();
                    if (Number.isFinite(dur) && dur > 0) {
                      emitTimeUpdate(cur, dur);
                      emitBufferUpdate(target.getVideoLoadedFraction(), dur);
                    }
                  } catch {
                    // ignore
                  }
                  return;
                }

                if (data === YT_STATE.BUFFERING) {
                  clearAutoplayCheckTimer();
                  setIsLoading(false);
                  playerErrorRef.current = null;
                  setPlayerError(null);
                  setIsSkippingNext(false);
                  try {
                    const cur = target.getCurrentTime();
                    const dur = target.getDuration();
                    if (Number.isFinite(dur) && dur > 0) {
                      emitTimeUpdate(cur, dur);
                    }
                  } catch {
                    // ignore
                  }
                  return;
                }

                if (data === YT_STATE.PAUSED) {
                  clearAutoplayCheckTimer();
                  setIsLoading(false);
                  if (isTransitioningVideoRef.current) {
                    return;
                  }
                  suspendWebAudioKeepAlive();
                  if (isPlayingRef.current) {
                    isPlayingRef.current = false;
                    onPlayStateChangeRef.current(false);
                  }
                  return;
                }

                if (data === YT_STATE.CUED) {
                  setIsLoading(false);
                  return;
                }

                if (data === YT_STATE.ENDED) {
                  clearAutoplayCheckTimer();
                  clearSeekingTimer();
                  setIsLoading(false);
                  isTransitioningVideoRef.current = false;
                  const activeSeq = sessionSeqRef.current;
                  if (endedHandledSeqRef.current === activeSeq) {
                    return;
                  }
                  endedHandledSeqRef.current = activeSeq;

                  if (loopCurrentVideoRef.current) {
                    endedHandledSeqRef.current = -1;
                    try {
                      target.seekTo(0, true);
                      target.playVideo();
                    } catch {
                      // ignore
                    }
                    return;
                  }

                  onEndedRef.current();
                }
              },
              onError: ({ data: errorCode }) => {
                if (cancelled || !mountedRef.current) return;
                clearAutoplayCheckTimer();
                clearErrorTimer();
                clearSeekingTimer();
                isTransitioningVideoRef.current = false;
                setIsLoading(false);
                onSeekingStateChangeRef.current?.(false);
                suspendWebAudioKeepAlive();

                const activeVideoId = desiredVideoRef.current.videoId;
                const activeTitle = videoTitleRef.current;
                const { message, isTransient } = describeYouTubeIframeError(
                  errorCode,
                  activeTitle,
                  activeVideoId
                );

                // Retry transient HTML5/config glitches once automatically before surfacing failure
                if (isTransient && !transientRetryUsedRef.current) {
                  transientRetryUsedRef.current = true;
                  const retrySeq = sessionSeqRef.current;
                  playerErrorRef.current = message;
                  setPlayerError(message);
                  errorTimerRef.current = window.setTimeout(() => {
                    errorTimerRef.current = null;
                    if (
                      cancelled ||
                      !mountedRef.current ||
                      retrySeq !== sessionSeqRef.current
                    ) {
                      return;
                    }
                    if (playerRef.current && playerReadyRef.current) {
                      try {
                        playerRef.current.loadVideoById({
                          videoId: activeVideoId,
                          startSeconds: Math.floor(lastKnownTimeSecRef.current),
                        });
                        playerErrorRef.current = null;
                        setPlayerError(null);
                        scheduleAutoplayCheck(retrySeq);
                        return;
                      } catch {
                        // fall through to reload
                      }
                    }
                    setReloadNonce((n) => n + 1);
                  }, TRANSIENT_RETRY_DELAY_MS);
                  return;
                }

                isPlayingRef.current = false;
                onPlayStateChangeRef.current(false);
                playerErrorRef.current = message;
                setPlayerError(message);

                if (canSkipOnLoadErrorRef.current && onLoadFailedSkipRef.current) {
                  setIsSkippingNext(true);
                  const errSeq = sessionSeqRef.current;
                  errorTimerRef.current = window.setTimeout(() => {
                    errorTimerRef.current = null;
                    if (
                      cancelled ||
                      !mountedRef.current ||
                      errSeq !== sessionSeqRef.current
                    ) {
                      return;
                    }
                    const skipped = onLoadFailedSkipRef.current?.() ?? false;
                    if (!skipped) {
                      setIsSkippingNext(false);
                    }
                  }, ERROR_AUTO_SKIP_DELAY_MS);
                }
              },
            },
          });

          playerRef.current = player;
          try {
            configureIframeAttributes(
              player.getIframe?.(),
              videoTitleRef.current
            );
          } catch {
            // iframe may not be attached until onReady
          }
        })
        .catch(() => {
          if (cancelled || !mountedRef.current) return;
          isTransitioningVideoRef.current = false;
          setIsLoading(false);
          isPlayingRef.current = false;
          onPlayStateChangeRef.current(false);
          if (onApiUnavailableFallbackRef.current) {
            onApiUnavailableFallbackRef.current();
            return;
          }
          const msg = t('iframePlayer.apiLoadFailed', {
            title: videoTitleRef.current,
            videoId: desiredVideoRef.current.videoId,
          });
          playerErrorRef.current = msg;
          setPlayerError(msg);
        });

      return () => {
        cancelled = true;
        mountedRef.current = false;
        clearAutoplayCheckTimer();
        clearErrorTimer();
        clearSeekingTimer();
        playerReadyRef.current = false;
        const player = playerRef.current;
        playerRef.current = null;
        if (player) {
          try {
            player.destroy();
          } catch {
            // ignore destroy errors on unmount
          }
        }
        if (hostEl) {
          hostEl.innerHTML = '';
        }
      };
    }, [
      clearAutoplayCheckTimer,
      clearErrorTimer,
      clearSeekingTimer,
      emitBufferUpdate,
      emitTimeUpdate,
      loadVideoIntoReadyPlayer,
      reloadNonce,
      scheduleAutoplayCheck,
    ]);

    // Switch videos smoothly by reusing the existing YT.Player (preserves browser autoplay activation!)
    useEffect(() => {
      const startSec = Math.max(0, Math.floor(initialStartSeconds || 0));
      const prev = desiredVideoRef.current;
      const changed =
        prev.videoId !== normalizedVideoId || prev.resumeKey !== resumeKey;

      desiredVideoRef.current = {
        videoId: normalizedVideoId,
        startSeconds: startSec,
        resumeKey,
      };

      if (!changed) return;

      initializedVideoIdRef.current = normalizedVideoId;
      if (playerReadyRef.current && playerRef.current) {
        loadVideoIntoReadyPlayer(normalizedVideoId, startSec, true);
      }
    }, [
      initialStartSeconds,
      loadVideoIntoReadyPlayer,
      normalizedVideoId,
      resumeKey,
    ]);

    // Poll current time, duration, buffered fraction, and mute state from YT.Player
    useEffect(() => {
      const timer = window.setInterval(() => {
        const player = playerRef.current;
        if (!player || !playerReadyRef.current) return;
        try {
          const dur = player.getDuration();
          const cur = player.getCurrentTime();
          if (Number.isFinite(dur) && dur > 0) {
            emitTimeUpdate(cur, dur);
            const frac = player.getVideoLoadedFraction();
            emitBufferUpdate(frac, dur);
          }
          if (typeof player.isMuted === 'function') {
            const mutedNow = Boolean(player.isMuted());
            if (mutedNow !== isMutedRef.current) {
              isMutedRef.current = mutedNow;
              onMuteStateChangeRef.current(mutedNow);
            }
          }
        } catch {
          // ignore transient postMessage/iframe read errors
        }
      }, TIME_POLL_INTERVAL_MS);

      return () => window.clearInterval(timer);
    }, [emitBufferUpdate, emitTimeUpdate]);

    const handleRetry = useCallback(() => {
      clearErrorTimer();
      playerErrorRef.current = null;
      setPlayerError(null);
      setIsSkippingNext(false);
      if (playerRef.current && playerReadyRef.current) {
        loadVideoIntoReadyPlayer(
          desiredVideoRef.current.videoId,
          Math.floor(lastKnownTimeSecRef.current),
          true
        );
      } else {
        setReloadNonce((n) => n + 1);
      }
    }, [clearErrorTimer, loadVideoIntoReadyPlayer]);

    const seekToSeconds = useCallback(
      (targetSeconds: number) => {
        const player = playerRef.current;
        if (!player || !playerReadyRef.current) return;
        try {
          const rawDur = player.getDuration();
          const dur =
            Number.isFinite(rawDur) && rawDur > 0
              ? rawDur
              : lastKnownDurationSecRef.current;
          const clamped =
            dur > 0
              ? Math.max(0, Math.min(targetSeconds, Math.max(0, dur - 0.5)))
              : Math.max(0, targetSeconds);

          onSeekingStateChangeRef.current?.(true);
          clearSeekingTimer();
          seekingTimerRef.current = window.setTimeout(() => {
            seekingTimerRef.current = null;
            onSeekingStateChangeRef.current?.(false);
          }, 500);

          player.seekTo(clamped, true);
          if (dur > 0) {
            emitTimeUpdate(clamped, dur);
          }
        } catch {
          onSeekingStateChangeRef.current?.(false);
        }
      },
      [clearSeekingTimer, emitTimeUpdate]
    );

    useImperativeHandle(
      ref,
      () => ({
        play: () => {
          const player = playerRef.current;
          if (!player || !playerReadyRef.current || playerErrorRef.current) {
            handleRetry();
            return;
          }
          clearErrorTimer();
          setIsSkippingNext(false);
          activateWebAudioKeepAlive();
          isPlayingRef.current = true;
          onPlayStateChangeRef.current(true);
          try {
            player.playVideo();
          } catch {
            // ignore
          }
        },
        pause: () => {
          const player = playerRef.current;
          clearAutoplayCheckTimer();
          isTransitioningVideoRef.current = false;
          suspendWebAudioKeepAlive();
          isPlayingRef.current = false;
          onPlayStateChangeRef.current(false);
          if (!player || !playerReadyRef.current) return;
          try {
            player.pauseVideo();
          } catch {
            // ignore
          }
        },
        togglePlay: () => {
          const player = playerRef.current;
          if (!player || !playerReadyRef.current || playerErrorRef.current) {
            handleRetry();
            return;
          }
          let activePlaying = isPlayingRef.current;
          try {
            const state = player.getPlayerState();
            if (state === YT_STATE.PLAYING) {
              activePlaying = true;
            } else if (state === YT_STATE.PAUSED || state === YT_STATE.ENDED) {
              activePlaying = false;
            }
          } catch {
            // fallback to ref
          }

          if (activePlaying) {
            clearAutoplayCheckTimer();
            isTransitioningVideoRef.current = false;
            suspendWebAudioKeepAlive();
            isPlayingRef.current = false;
            onPlayStateChangeRef.current(false);
            try {
              player.pauseVideo();
            } catch {
              // ignore
            }
          } else {
            clearErrorTimer();
            setIsSkippingNext(false);
            activateWebAudioKeepAlive();
            isPlayingRef.current = true;
            onPlayStateChangeRef.current(true);
            try {
              player.playVideo();
            } catch {
              // ignore
            }
          }
        },
        seekBy: (deltaSeconds: number) => {
          const player = playerRef.current;
          if (!player || !playerReadyRef.current) return;
          let cur = lastKnownTimeSecRef.current;
          try {
            const rawCur = player.getCurrentTime();
            if (Number.isFinite(rawCur) && rawCur >= 0) {
              cur = rawCur;
            }
          } catch {
            // use fallback
          }
          seekToSeconds(cur + deltaSeconds);
        },
        seekTo: (targetSeconds: number) => {
          seekToSeconds(targetSeconds);
        },
        toggleMute: () => {
          const player = playerRef.current;
          if (!player || !playerReadyRef.current) {
            const next = !isMutedRef.current;
            isMutedRef.current = next;
            onMuteStateChangeRef.current(next);
            return;
          }
          try {
            const currentlyMuted =
              typeof player.isMuted === 'function'
                ? Boolean(player.isMuted())
                : isMutedRef.current;
            const next = !currentlyMuted;
            if (next) {
              player.mute();
            } else {
              player.unMute();
            }
            isMutedRef.current = next;
            onMuteStateChangeRef.current(next);
          } catch {
            // ignore
          }
        },
        resync: () => {
          handleRetry();
        },
      }),
      [clearAutoplayCheckTimer, clearErrorTimer, handleRetry, seekToSeconds]
    );

    return (
      <div className="yt-iframe-stage" data-testid="youtube-iframe-player">
        <div ref={hostRef} className="yt-iframe-stage__host" />

        {(isLoading || playerError) && (
          <div
            className="yt-iframe-stage__overlay"
            style={{
              pointerEvents: playerError ? 'auto' : 'none',
            }}
          >
            <div className="yt-iframe-stage__overlay-title">
              {videoTitle} ({normalizedVideoId})
            </div>
            <div
              className="yt-iframe-stage__overlay-message"
              style={{
                color: playerError ? '#ff8a8a' : '#9fb0c7',
              }}
            >
              {playerError ||
                tr('iframePlayer.loading', {
                  title: videoTitle.slice(0, 42),
                  videoId: normalizedVideoId,
                })}
            </div>
            {playerError && isSkippingNext && (
              <div className="yt-iframe-stage__overlay-sub">
                {tr('iframePlayer.skippingNext')}
              </div>
            )}
            {playerError && (
              <button
                type="button"
                className="canvas-hud-btn canvas-hud-btn--active"
                onClick={handleRetry}
              >
                <RefreshCw size={12} />
                <span>
                  {tr('localPlayer.retryBtn', { videoId: normalizedVideoId })}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);

YouTubeIframePlayer.displayName = 'YouTubeIframePlayer';
