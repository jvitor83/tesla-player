import { useEffect, useRef } from 'react';
import {
  activateWebAudioKeepAlive,
  suspendWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import { t } from '../i18n';

export const DEFAULT_DOCUMENT_TITLE =
  'Tesla Play Center — Automotive Multimedia Center';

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
  onToggleMute?: () => void;
  onToggleMaximize?: () => void;
  /** Document title used when enabled is false (restored to default on unmount) */
  fallbackDocumentTitle?: string;
}

const KEY_REPEAT_SEEK_THROTTLE_MS = 220;

function isEditableOrModalEventTarget(target: EventTarget | null): boolean {
  if (typeof document !== 'undefined') {
    if (document.querySelector('[role="dialog"], .cf-modal-backdrop')) {
      return true;
    }
  }
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable], [contenteditable="true"], [role="textbox"]'
    )
  );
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
  onToggleMute,
  onToggleMaximize,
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
    onToggleMute,
    onToggleMaximize,
  });
  const isPlayingRef = useRef(isPlaying);
  const durationRef = useRef(positionState?.duration ?? 0);

  // De-duplicate simultaneous MediaSession + DOM keydown dispatches for hardware media keys
  const lastTransportEventAtRef = useRef(0);
  const lastTrackEventAtRef = useRef(0);
  const lastRepeatSeekAtRef = useRef(0);

  const duration = positionState?.duration ?? 0;
  const position = positionState?.position ?? 0;
  const playbackRate = positionState?.playbackRate ?? 1;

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
      onToggleMute,
      onToggleMaximize,
    };
    isPlayingRef.current = isPlaying;
    durationRef.current = Number.isFinite(duration) && duration > 0 ? duration : 0;
  }, [
    duration,
    isPlaying,
    onNextTrack,
    onPause,
    onPlay,
    onPreviousTrack,
    onSeekBackward,
    onSeekForward,
    onSeekTo,
    onStop,
    onToggleMaximize,
    onToggleMute,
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
      document.title = fallbackDocumentTitle || t('app.documentTitle');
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

  // 7. Hardware media keys & YouTube-style desktop keyboard shortcuts
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleMediaKeyDown = (e: KeyboardEvent) => {
      const key = e.key;
      const code = e.code;
      const now = performance.now();

      // --- 7a. Hardware media keys (work regardless of focus/modal) ---
      if (key === 'MediaPlayPause' || code === 'MediaPlayPause') {
        if (e.repeat) return;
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
        if (e.repeat) return;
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
        if (e.repeat) return;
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
        if (e.repeat) return;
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
        if (e.repeat || !callbacksRef.current.onNextTrack) return;
        e.preventDefault();
        if (now - lastTrackEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
          return;
        }
        lastTrackEventAtRef.current = now;
        callbacksRef.current.onNextTrack();
        return;
      }

      if (key === 'MediaTrackPrevious' || code === 'MediaTrackPrevious') {
        if (e.repeat || !callbacksRef.current.onPreviousTrack) return;
        e.preventDefault();
        if (now - lastTrackEventAtRef.current < MEDIA_EVENT_DEDUPE_WINDOW_MS) {
          return;
        }
        lastTrackEventAtRef.current = now;
        callbacksRef.current.onPreviousTrack();
        return;
      }

      if (key === 'MediaFastForward' && callbacksRef.current.onSeekForward) {
        if (e.repeat) return;
        e.preventDefault();
        callbacksRef.current.onSeekForward(15);
        return;
      }

      if (key === 'MediaRewind' && callbacksRef.current.onSeekBackward) {
        if (e.repeat) return;
        e.preventDefault();
        callbacksRef.current.onSeekBackward(15);
        return;
      }

      // --- 7b. YouTube-style desktop keyboard shortcuts ---
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        isEditableOrModalEventTarget(e.target)
      ) {
        return;
      }

      const lowerKey = key.toLowerCase();

      // Shift+N (next) and Shift+P (previous) — standard YouTube shortcuts
      if (e.shiftKey) {
        if (lowerKey === 'n' && callbacksRef.current.onNextTrack) {
          e.preventDefault();
          if (!e.repeat) {
            callbacksRef.current.onNextTrack();
          }
          return;
        }
        if (lowerKey === 'p' && callbacksRef.current.onPreviousTrack) {
          e.preventDefault();
          if (!e.repeat) {
            callbacksRef.current.onPreviousTrack();
          }
          return;
        }
        return;
      }

      // Space or K: Play / Pause
      if (key === ' ' || code === 'Space' || lowerKey === 'k') {
        e.preventDefault();
        if (e.repeat) return;
        if (isPlayingRef.current) {
          callbacksRef.current.onPause();
        } else {
          callbacksRef.current.onPlay();
        }
        return;
      }

      // ArrowLeft / ArrowRight: -5s / +5s (same as YouTube; throttled while held)
      if (key === 'ArrowLeft' && callbacksRef.current.onSeekBackward) {
        e.preventDefault();
        if (
          e.repeat &&
          now - lastRepeatSeekAtRef.current < KEY_REPEAT_SEEK_THROTTLE_MS
        ) {
          return;
        }
        lastRepeatSeekAtRef.current = now;
        callbacksRef.current.onSeekBackward(5);
        return;
      }

      if (key === 'ArrowRight' && callbacksRef.current.onSeekForward) {
        e.preventDefault();
        if (
          e.repeat &&
          now - lastRepeatSeekAtRef.current < KEY_REPEAT_SEEK_THROTTLE_MS
        ) {
          return;
        }
        lastRepeatSeekAtRef.current = now;
        callbacksRef.current.onSeekForward(5);
        return;
      }

      // J / L: -10s / +10s (same as YouTube; throttled while held)
      if (lowerKey === 'j' && callbacksRef.current.onSeekBackward) {
        e.preventDefault();
        if (
          e.repeat &&
          now - lastRepeatSeekAtRef.current < KEY_REPEAT_SEEK_THROTTLE_MS
        ) {
          return;
        }
        lastRepeatSeekAtRef.current = now;
        callbacksRef.current.onSeekBackward(10);
        return;
      }

      if (lowerKey === 'l' && callbacksRef.current.onSeekForward) {
        e.preventDefault();
        if (
          e.repeat &&
          now - lastRepeatSeekAtRef.current < KEY_REPEAT_SEEK_THROTTLE_MS
        ) {
          return;
        }
        lastRepeatSeekAtRef.current = now;
        callbacksRef.current.onSeekForward(10);
        return;
      }

      // M: Toggle Mute
      if (lowerKey === 'm' && callbacksRef.current.onToggleMute) {
        e.preventDefault();
        if (!e.repeat) {
          callbacksRef.current.onToggleMute();
        }
        return;
      }

      // F: Toggle Maximize / Fullscreen Viewport
      if (lowerKey === 'f' && callbacksRef.current.onToggleMaximize) {
        e.preventDefault();
        if (!e.repeat) {
          callbacksRef.current.onToggleMaximize();
        }
        return;
      }

      // Home / End and 0-9 percentage jumps for seekable media
      const dur = durationRef.current;
      if (callbacksRef.current.onSeekTo && dur > 0) {
        if (key === 'Home') {
          e.preventDefault();
          if (!e.repeat) {
            callbacksRef.current.onSeekTo(0);
          }
          return;
        }
        if (key === 'End') {
          e.preventDefault();
          if (!e.repeat) {
            callbacksRef.current.onSeekTo(Math.max(0, dur - 0.5));
          }
          return;
        }
        if (key.length === 1 && key >= '0' && key <= '9') {
          e.preventDefault();
          if (!e.repeat) {
            const pct = Number(key) / 10;
            callbacksRef.current.onSeekTo(dur * pct);
          }
        }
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
        document.title = t('app.documentTitle');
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
