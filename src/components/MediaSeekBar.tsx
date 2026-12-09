import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

export interface MediaSeekBarProps {
  id?: string;
  currentTimeSec: number;
  durationSec: number;
  bufferedStartSec?: number;
  bufferedEndSec?: number;
  isSeeking?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  onSeek: (targetSeconds: number) => void;
}

function formatSeekTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const MediaSeekBar: React.FC<MediaSeekBarProps> = ({
  id,
  currentTimeSec,
  durationSec,
  bufferedStartSec = 0,
  bufferedEndSec = 0,
  isSeeking = false,
  disabled = false,
  ariaLabel,
  onSeek,
}) => {
  const { t } = useI18n();
  const resolvedAriaLabel = ariaLabel || t('seekbar.defaultAriaLabel');
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [dragState, setDragState] = useState<{
    active: boolean;
    pointerId: number | null;
    ratio: number;
    timeSec: number;
  }>({
    active: false,
    pointerId: null,
    ratio: 0,
    timeSec: 0,
  });

  const [hoverState, setHoverState] = useState<{
    active: boolean;
    ratio: number;
    timeSec: number;
  }>({
    active: false,
    ratio: 0,
    timeSec: 0,
  });

  // Short optimistic hold after releasing finger so the thumb never snaps back while HTTP Range Seek starts
  const [optimisticSeek, setOptimisticSeek] = useState<{
    timeSec: number;
    expiresAt: number;
  } | null>(null);

  const safeDuration =
    Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeCurrent =
    safeDuration > 0
      ? Math.max(0, Math.min(currentTimeSec || 0, safeDuration))
      : 0;
  const isInteractive = !disabled && safeDuration > 0;

  const optimisticSettled = Boolean(
    optimisticSeek &&
      !isSeeking &&
      Math.abs(safeCurrent - optimisticSeek.timeSec) <= 2.5
  );

  useEffect(() => {
    if (!optimisticSeek) return;
    const delayMs = optimisticSettled
      ? 0
      : Math.max(50, optimisticSeek.expiresAt - Date.now());
    const timer = window.setTimeout(() => {
      setOptimisticSeek(null);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [optimisticSeek, optimisticSettled]);

  const computeRatioFromClientX = useCallback((clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const commitSeek = useCallback(
    (targetSec: number) => {
      if (!isInteractive) return;
      const clamped = Math.max(0, Math.min(targetSec, safeDuration));
      setOptimisticSeek({
        timeSec: clamped,
        expiresAt: Date.now() + 2500,
      });
      onSeek(clamped);
    },
    [isInteractive, onSeek, safeDuration]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isInteractive) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const ratio = computeRatioFromClientX(e.clientX);
    const timeSec = ratio * safeDuration;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    setDragState({
      active: true,
      pointerId: e.pointerId,
      ratio,
      timeSec,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isInteractive) return;
    const ratio = computeRatioFromClientX(e.clientX);
    const timeSec = ratio * safeDuration;
    if (dragState.active && dragState.pointerId === e.pointerId) {
      e.preventDefault();
      setDragState({
        active: true,
        pointerId: e.pointerId,
        ratio,
        timeSec,
      });
    } else if (e.pointerType === 'mouse') {
      setHoverState({
        active: true,
        ratio,
        timeSec,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.active || dragState.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    const ratio = computeRatioFromClientX(e.clientX);
    const targetSec = ratio * safeDuration;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setDragState({
      active: false,
      pointerId: null,
      ratio,
      timeSec: targetSec,
    });
    commitSeek(targetSec);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState.active || dragState.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setDragState({
      active: false,
      pointerId: null,
      ratio: 0,
      timeSec: 0,
    });
  };

  const handlePointerLeave = () => {
    if (hoverState.active) {
      setHoverState({ active: false, ratio: 0, timeSec: 0 });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isInteractive) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      commitSeek(safeCurrent + 5);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      commitSeek(safeCurrent - 5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      commitSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      commitSeek(Math.max(0, safeDuration - 0.5));
    }
  };

  const displayedSec = dragState.active
    ? dragState.timeSec
    : optimisticSeek && !optimisticSettled
    ? optimisticSeek.timeSec
    : safeCurrent;

  const playedPct =
    safeDuration > 0
      ? Math.max(0, Math.min(100, (displayedSec / safeDuration) * 100))
      : 0;

  const clampedBufStart =
    safeDuration > 0
      ? Math.max(0, Math.min(bufferedStartSec || 0, safeDuration))
      : 0;
  const clampedBufEnd =
    safeDuration > 0
      ? Math.max(clampedBufStart, Math.min(bufferedEndSec || 0, safeDuration))
      : 0;
  const bufferedLeftPct =
    safeDuration > 0 ? (clampedBufStart / safeDuration) * 100 : 0;
  const bufferedWidthPct =
    safeDuration > 0
      ? Math.max(0, ((clampedBufEnd - clampedBufStart) / safeDuration) * 100)
      : 0;

  const showPreview = isInteractive && (dragState.active || hoverState.active);
  const previewRatio = dragState.active ? dragState.ratio : hoverState.ratio;
  const previewTimeSec = dragState.active
    ? dragState.timeSec
    : hoverState.timeSec;
  const previewLeftPct = Math.max(6, Math.min(94, previewRatio * 100));

  return (
    <div
      id={id}
      className={`media-seek-bar ${
        dragState.active ? 'media-seek-bar--dragging' : ''
      } ${isSeeking ? 'media-seek-bar--seeking' : ''} ${
        !isInteractive ? 'media-seek-bar--disabled' : ''
      }`}
    >
      <span className="media-seek-bar__time media-seek-bar__time--current">
        {formatSeekTime(displayedSec)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={isInteractive ? 0 : -1}
        aria-label={resolvedAriaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.floor(safeDuration)}
        aria-valuenow={Math.floor(displayedSec)}
        aria-valuetext={t('seekbar.valueText', {
          current: formatSeekTime(displayedSec),
          duration: formatSeekTime(safeDuration),
        })}
        aria-disabled={!isInteractive}
        className="media-seek-bar__hit-area"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        onKeyDown={handleKeyDown}
      >
        {showPreview && (
          <div
            className="media-seek-bar__preview-pill"
            style={{ left: `${previewLeftPct}%` }}
          >
            {formatSeekTime(previewTimeSec)}
          </div>
        )}

        <div className="media-seek-bar__track">
          {/* Buffered range (supports sliding window & HTTP Range Seek offsets) */}
          {bufferedWidthPct > 0 && (
            <div
              className="media-seek-bar__buffered"
              style={{
                left: `${bufferedLeftPct}%`,
                width: `${bufferedWidthPct}%`,
              }}
            />
          )}

          {/* Played progress */}
          <div
            className="media-seek-bar__played"
            style={{ width: `${playedPct}%` }}
          />

          {/* Seeking shimmer overlay while HTTP Range Seek fetches target keyframe */}
          {isSeeking && <div className="media-seek-bar__seeking-pulse" />}
        </div>

        {/* High-contrast touch thumb */}
        {isInteractive && (
          <div
            className="media-seek-bar__thumb"
            style={{ left: `${playedPct}%` }}
          />
        )}
      </div>

      <span className="media-seek-bar__time media-seek-bar__time--duration">
        {isSeeking ? t('seekbar.seeking') : formatSeekTime(safeDuration)}
      </span>
    </div>
  );
};
