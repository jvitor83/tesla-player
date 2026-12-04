import { useEffect, useRef } from 'react';

export interface UseAutoMaximizeOnPlayOptions {
  /** Unique key representing the current video/channel execution (empty when none) */
  mediaKey: string;
  /** True only while the current video/channel is actually playing (not loading/paused/error) */
  isActivelyPlaying: boolean;
  /** Current CSS 100% viewport maximize state */
  isViewportMaximized: boolean;
  /** Skip auto-maximizing while a modal dialog is open */
  isModalOpen?: boolean;
  /** Delay in milliseconds after playback starts before entering fullscreen (default: 3000) */
  delayMs?: number;
  /** Callback to enter fullscreen (maximized viewport) */
  onAutoMaximize: () => void;
}

/**
 * Automatically enters CSS 100% viewport fullscreen `delayMs` (default 3s) after playback begins.
 * If the user exits fullscreen during a video/channel, auto-fullscreen stays suppressed for that
 * video/channel until the user plays a different video/channel.
 */
export function useAutoMaximizeOnPlay({
  mediaKey,
  isActivelyPlaying,
  isViewportMaximized,
  isModalOpen = false,
  delayMs = 3000,
  onAutoMaximize,
}: UseAutoMaximizeOnPlayOptions): void {
  const onAutoMaximizeRef = useRef(onAutoMaximize);
  const prevMaximizedRef = useRef<boolean>(isViewportMaximized);
  const dismissedMediaKeyRef = useRef<string | null>(null);
  const autoMaximizedMediaKeyRef = useRef<string | null>(null);

  useEffect(() => {
    onAutoMaximizeRef.current = onAutoMaximize;
  }, [onAutoMaximize]);

  // If the user exits fullscreen (true -> false), suppress auto-fullscreen until another video plays
  useEffect(() => {
    const wasMaximized = prevMaximizedRef.current;
    prevMaximizedRef.current = isViewportMaximized;

    if (wasMaximized && !isViewportMaximized && mediaKey) {
      dismissedMediaKeyRef.current = mediaKey;
    }
  }, [isViewportMaximized, mediaKey]);

  // Schedule auto-maximize 3s after playback of the current video/channel begins
  useEffect(() => {
    if (
      !mediaKey ||
      !isActivelyPlaying ||
      isViewportMaximized ||
      isModalOpen ||
      dismissedMediaKeyRef.current === mediaKey ||
      autoMaximizedMediaKeyRef.current === mediaKey
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (
        dismissedMediaKeyRef.current === mediaKey ||
        autoMaximizedMediaKeyRef.current === mediaKey
      ) {
        return;
      }
      autoMaximizedMediaKeyRef.current = mediaKey;
      onAutoMaximizeRef.current();
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [delayMs, isActivelyPlaying, isModalOpen, isViewportMaximized, mediaKey]);
}
