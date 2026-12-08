import { useEffect, useRef } from 'react';
import {
  activateWebAudioKeepAlive,
  suspendWebAudioKeepAlive,
} from '../utils/driveVideoGuard';

export const DEFAULT_DOCUMENT_TITLE =
  'Tesla Play Center — Central Multimídia Automotiva';

const MEDIA_EVENT_DEDUPE_WINDOW_MS = 200;

export interface TeslaMediaSessionMetadata {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
}

export interface TeslaMediaPositionState {
  duration: number;
  position: number;
  playbackRate?: number;
}

export interface UseTeslaMediaSessionOptions {
  /** Whether this player currently owns the active media session */
  enabled: boolean;
  /** Current playback state */
  isPlaying: boolean;
  /** Metadata exposed to OS / Tesla Miniplayer and browser tab title */
  metadata: TeslaMediaSessionMetadata | null;
  /** Optional seekable timeline state (omit or pass null for live streams) */
  positionState?: TeslaMediaPositionState | null;
  /** Transport & track handlers */
  onPlay: () => void;
  onPause: () => void;
  onTogglePlay?: () => void;
  onStop?: () => void;
  onNextTrack?: () => void;
  onPreviousTrack?: () => void;
  onSeekBackward?: (offsetSeconds: number) => void;
  onSeekForward?: (offsetSeconds: number) => void;
  onSeekTo?: (seekTimeSeconds: number) => void;
  /** Document title used when enabled is false (restored to default on unmount) */
  fallbackDocumentTitle?: string;
}

function resolveSafeArtworkUrl(rawUrl?: string): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    trimmed.toLowerCase().startsWith('http://')
  ) {
    return null;
  }
  return trimmed;
}

function safeSetActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Ignore unsupported actions in older Chromium builds
  }
}

function safeClearPositionState(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  if (typeof navigator.mediaSession.setPositionState !== 'function') {
    return;
  }
  try {
    navigator.mediaSession.setPositionState();
  } catch {
    // Ignore if browser rejects clearing position state
  }
}

export function useTeslaMediaSession({
  enabled,
  isPlaying,
  metadata,
  positionState = null,
  onPlay,
  onPause,
  onTogglePlay,
  onStop,
  onNextTrack,
  onPreviousTrack,
  onSeekBackward,
  onSeekForward,
  onSeekTo,
  fallbackDocumentTitle,
}: UseTeslaMediaSessionOptions): void {
  const callbacksRef = useRef({
    onPlay,
    onPause,
    onTogglePlay,
    onStop,
    onNextTrack,
    onPreviousTrack,
    onSeekBackward,
    onSeekForward,
    onSeekTo,
  });
  const isPlayingRef = useRef(isPlaying);

  // De-duplicate simultaneous MediaSession + DOM keydown dispatches for hardware media keys
  const lastTransportEventAtRef = useRef(0);
  const lastTrackEventAtRef = useRef(0);

  useEffect(() => {
    callbacksRef.current = {
      onPlay,
      onPause,
      onTogglePlay,
      onStop,
      onNextTrack,
      onPreviousTrack,
      onSeekBackward,
      onSeekForward,
      onSeekTo,
    };
    isPlayingRef.current = isPlaying;
  }, [
    isPlaying,
    onNextTrack,
    onPause,
    onPlay,
    onPreviousTrack,
    onSeekBackward,
    onSeekForward,
    onSeekTo,
    onStop,
    onTogglePlay,
  ]);

  const title = metadata?.title?.trim() || '';
  const artist = metadata?.artist?.trim() || '';
  const album = metadata?.album?.trim() || '';
  const artworkUrl = resolveSafeArtworkUrl(metadata?.artworkUrl);

  const hasNextTrack = Boolean(onNextTrack);
  const hasPrevTrack = Boolean(onPreviousTrack);
  const hasSeekBackward = Boolean(onSeekBackward);
  const hasSeekForward = Boolean(onSeekForward);
  const hasSeekTo = Boolean(onSeekTo);

  // 1. Keep browser tab title synchronized with the active video/channel (used by Tesla Miniplayer)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (enabled && title) {
      document.title = artist
        ? `${title} — ${artist} | Tesla Play Center`
        : `${title} | Tesla Play Center`;
    } else {
      document.title = fallbackDocumentTitle || DEFAULT_DOCUMENT_TITLE;
    }
  }, [artist, enabled, fallbackDocumentTitle, title]);

  // 2. Suspend inaudible WebAudio keep-alive when paused/inactive so Tesla audio focus stays clean
  useEffect(() => {
    if (enabled && isPlaying) {
      activateWebAudioKeepAlive();
    } else {
      suspendWebAudioKeepAlive();
    }
  }, [enabled, isPlaying]);

  // 3. Synchronize MediaSession metadata
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    if (!enabled || !title || typeof MediaMetadata === 'undefined') {
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // ignore
      }
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: artist || 'Tesla Play Center',
        album: album || 'Tesla Play Center',
        artwork: artworkUrl ? [{ src: artworkUrl }] : [],
      });
    } catch {
      // ignore
    }
  }, [album, artist, artworkUrl, enabled, title]);

  // 4. Synchronize MediaSession playbackState
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.playbackState = !enabled
        ? 'none'
        : isPlaying
        ? 'playing'
        : 'paused';
    } catch {
      // ignore
    }
  }, [enabled, isPlaying]);

  // 5. Synchronize MediaSession positionState for seekable media (clear for live streams)
  const duration = positionState?.duration ?? 0;
  const position = positionState?.position ?? 0;
  const playbackRate = positionState?.playbackRate ?? 1;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    if (typeof navigator.mediaSession.setPositionState !== 'function') {
      return;
    }
    if (
      !enabled ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      !Number.isFinite(position)
    ) {
      safeClearPositionState();
      return;
    }
    const clampedPosition = Math.max(0, Math.min(position, duration));
    const safeRate =
      Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        position: clampedPosition,
        playbackRate: safeRate,
      });
    } catch {
      // ignore
    }
  }, [duration, enabled, playbackRate, position]);

  // 6. Register MediaSession action handlers
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    if (!enabled) {
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('stop', null);
      safeSetActionHandler('nexttrack', null);
      safeSetActionHandler('previoustrack', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('seekto', null);
      return;
    }

    const consumeTransportEvent = (): boolean => {
      const now = performance.now();
      if (now - lastTransportEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
        return false;
      }
      lastTransportEventAtRef.current = now;
      return true;
    };

    const consumeTrackEvent = (): boolean => {
      const now = performance.now();
      if (now - lastTrackEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
        return false;
      }
      lastTrackEventAtRef.current = now;
      return true;
    };

    safeSetActionHandler('play', () => {
      if (!consumeTransportEvent()) return;
      callbacksRef.current.onPlay();
    });
    safeSetActionHandler('pause', () => {
      if (!consumeTransportEvent()) return;
      callbacksRef.current.onPause();
    });
    safeSetActionHandler('stop', () => {
      if (!consumeTransportEvent()) return;
      (callbacksRef.current.onStop ?? callbacksRef.current.onPause)();
    });
    safeSetActionHandler(
      'nexttrack',
      hasNextTrack
        ? () => {
            if (!consumeTrackEvent()) return;
            callbacksRef.current.onNextTrack?.();
          }
        : null
    );
    safeSetActionHandler(
      'previoustrack',
      hasPrevTrack
        ? () => {
            if (!consumeTrackEvent()) return;
            callbacksRef.current.onPreviousTrack?.();
          }
        : null
    );
    safeSetActionHandler(
      'seekbackward',
      hasSeekBackward
        ? (details) => {
            callbacksRef.current.onSeekBackward?.(details.seekOffset || 15);
          }
        : null
    );
    safeSetActionHandler(
      'seekforward',
      hasSeekForward
        ? (details) => {
            callbacksRef.current.onSeekForward?.(details.seekOffset || 15);
          }
        : null
    );
    safeSetActionHandler(
      'seekto',
      hasSeekTo
        ? (details) => {
            if (
              typeof details.seekTime === 'number' &&
              Number.isFinite(details.seekTime)
            ) {
              callbacksRef.current.onSeekTo?.(details.seekTime);
            }
          }
        : null
    );

    return () => {
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('stop', null);
      safeSetActionHandler('nexttrack', null);
      safeSetActionHandler('previoustrack', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('seekto', null);
    };
  }, [
    enabled,
    hasNextTrack,
    hasPrevTrack,
    hasSeekBackward,
    hasSeekForward,
    hasSeekTo,
  ]);

  // 7. Hardware media keyboard shortcuts fallback (MediaPlayPause, MediaTrackNext, MediaTrackPrevious, etc.)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleMediaKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;

      const key = e.key;
      const code = e.code;
      const now = performance.now();

      if (key === 'MediaPlayPause' || code === 'MediaPlayPause') {
        e.preventDefault();
        if (
          now - lastTransportEventAtRef.current <
          MEDIA_EVENT_DEDUPE_WINDOW_MS
        ) {
          return;
        }
        lastTransportEventAtRef.current = now;
        if (callbacksRef.current.onTogglePlay) {
          callbacksRef.current.onTogglePlay();
        } else if (isPlayingRef.current) {
          callbacksRef.current.onPause();
        } else {
          callbacksRef.current.onPlay();
        }
        return;
      }

      if (key === 'MediaPlay' || code === 'MediaPlay') {
        e.preventDefault();
        if (
          now - lastTransportEventAtRef.current <
          MEDIA_EVENT_DEDUPE_WINDOW_MS
        ) {
          return;
        }
        lastTransportEventAtRef.current = now;
        callbacksRef.current.onPlay();
        return;
      }

      if (key === 'MediaPause' || code === 'MediaPause') {
        e.preventDefault();
        if (
          now - lastTransportEventAtRef.current <
          MEDIA_EVENT_DEDUPE_WINDOW_MS
        ) {
          return;
        }
        lastTransportEventAtRef.current = now;
        callbacksRef.current.onPause();
        return;
      }

      if (key === 'MediaStop' || code === 'MediaStop') {
        e.preventDefault();
        if (
          now - lastTransportEventAtRef.current <
          MEDIA_EVENT_DEDUPE_WINDOW_MS
        ) {
          return;
        }
        lastTransportEventAtRef.current = now;
        (callbacksRef.current.onStop ?? callbacksRef.current.onPause)();
        return;
      }

      if (key === 'MediaTrackNext' || code === 'MediaTrackNext') {
        if (!callbacksRef.current.onNextTrack) return;
        e.preventDefault();
        if (now - lastTrackEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
          return;
        }
        lastTrackEventAtRef.current = now;
        callbacksRef.current.onNextTrack();
        return;
      }

      if (key === 'MediaTrackPrevious' || code === 'MediaTrackPrevious') {
        if (!callbacksRef.current.onPreviousTrack) return;
        e.preventDefault();
        if (now - lastTrackEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
          return;
        }
        lastTrackEventAtRef.current = now;
        callbacksRef.current.onPreviousTrack();
        return;
      }

      if (key === 'MediaFastForward' && callbacksRef.current.onSeekForward) {
        e.preventDefault();
        callbacksRef.current.onSeekForward(15);
        return;
      }

      if (key === 'MediaRewind' && callbacksRef.current.onSeekBackward) {
        e.preventDefault();
        callbacksRef.current.onSeekBackward(15);
      }
    };

    window.addEventListener('keydown', handleMediaKeyDown);
    return () => {
      window.removeEventListener('keydown', handleMediaKeyDown);
    };
  }, [enabled]);

  // 8. Clean up MediaSession, document.title and keep-alive on unmount
  useEffect(() => {
    return () => {
      suspendWebAudioKeepAlive();
      if (typeof document !== 'undefined') {
        document.title = DEFAULT_DOCUMENT_TITLE;
      }
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // ignore
        }
        safeClearPositionState();
      }
    };
  }, []);
}
