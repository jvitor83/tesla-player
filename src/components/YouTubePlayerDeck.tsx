import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Maximize,
  Minimize,
  ListMusic,
  ListPlus,
  ExternalLink,
  Repeat,
  Repeat1,
} from 'lucide-react';
import type { RepeatMode, YouTubeVideo } from '../types/tesla';
import {
  installDriveVideoGuard,
  activateWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import {
  LocalModeCanvasPlayer,
  type CanvasPlayerHandle,
} from './LocalModeCanvasPlayer';
import { YouTubeIframePlayer } from './YouTubeIframePlayer';
import {
  getSavedCloudflareWorkerUrl,
  getStreamForYouTubeVideoId,
} from '../services/corsStreamResolver';
import { useAutoMaximizeOnPlay } from '../hooks/useAutoMaximizeOnPlay';
import { useTeslaMediaSession } from '../hooks/useTeslaMediaSession';
import { MediaSeekBar } from './MediaSeekBar';
import { useI18n } from '../i18n';

interface YouTubePlayerDeckProps {
  currentVideo: YouTubeVideo;
  queue: YouTubeVideo[];
  currentQueueIndex: number;
  activePlaylistTitle?: string;
  initialStartSeconds?: number;
  resumeKey?: number;
  workerConfigVersion?: number;
  isViewportMaximized: boolean;
  isModalOpen?: boolean;
  repeatMode: RepeatMode;
  canSkipOnLoadError: boolean;
  onToggleViewportMaximize: () => void;
  onSetViewportMaximized: (maximized: boolean) => void;
  onSelectQueueVideo: (video: YouTubeVideo, index: number) => void;
  onNextVideo: () => void;
  onPrevVideo: () => void;
  onVideoEnded: () => void;
  onLoadFailedSkip: () => boolean;
  onCycleRepeatMode: () => void;
  onOpenSaveToPlaylist?: (video: YouTubeVideo) => void;
  onPlaybackProgress?: (currentTimeSec: number, durationSec: number) => void;
}

export const YouTubePlayerDeck: React.FC<YouTubePlayerDeckProps> = ({
  currentVideo,
  queue,
  currentQueueIndex,
  activePlaylistTitle,
  initialStartSeconds = 0,
  resumeKey = 0,
  workerConfigVersion = 0,
  isViewportMaximized,
  isModalOpen = false,
  repeatMode,
  canSkipOnLoadError,
  onToggleViewportMaximize,
  onSetViewportMaximized,
  onSelectQueueVideo,
  onNextVideo,
  onPrevVideo,
  onVideoEnded,
  onLoadFailedSkip,
  onCycleRepeatMode,
  onOpenSaveToPlaylist,
  onPlaybackProgress,
}) => {
  const { t } = useI18n();
  const canvasPlayerRef = useRef<CanvasPlayerHandle | null>(null);
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [showQueueDrawer, setShowQueueDrawer] = useState<boolean>(true);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [playbackState, setPlaybackState] = useState<{
    videoId: string;
    current: number;
    duration: number;
  }>({ videoId: currentVideo.id, current: 0, duration: 0 });
  const [bufferState, setBufferState] = useState<{
    videoId: string;
    start: number;
    end: number;
  }>({ videoId: currentVideo.id, start: 0, end: 0 });
  const [seekingState, setSeekingState] = useState<{
    videoId: string;
    active: boolean;
  }>({ videoId: currentVideo.id, active: false });

  const playbackTime =
    playbackState.videoId === currentVideo.id
      ? playbackState
      : { videoId: currentVideo.id, current: 0, duration: 0 };
  const bufferedRange =
    bufferState.videoId === currentVideo.id
      ? bufferState
      : { videoId: currentVideo.id, start: 0, end: 0 };
  const isRangeSeeking =
    seekingState.videoId === currentVideo.id ? seekingState.active : false;

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const formatPlaybackTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handlePlayerTimeUpdate = useCallback(
    (current: number, duration: number) => {
      setPlaybackState({ videoId: currentVideo.id, current, duration });
      onPlaybackProgress?.(current, duration);
    },
    [currentVideo.id, onPlaybackProgress]
  );

  const handlePlayerBufferUpdate = useCallback(
    (start: number, end: number) => {
      setBufferState({ videoId: currentVideo.id, start, end });
    },
    [currentVideo.id]
  );

  const handlePlayerSeekingChange = useCallback(
    (active: boolean) => {
      setSeekingState({ videoId: currentVideo.id, active });
    },
    [currentVideo.id]
  );

  const [iframeApiUnavailable, setIframeApiUnavailable] =
    useState<boolean>(false);

  const hasWorkerConfigured = useMemo(() => {
    void workerConfigVersion;
    return Boolean(getSavedCloudflareWorkerUrl());
  }, [workerConfigVersion]);

  const hasLocalCatalogFallback = useMemo(
    () => Boolean(getStreamForYouTubeVideoId(currentVideo.id)),
    [currentVideo.id]
  );

  // Use LocalModeCanvasPlayer whenever Stream Worker is configured (untouched Worker pipeline),
  // or if offline/blocked YouTube IFrame API falls back to one of the 8 bundled catalog MP4s.
  const useCanvasPlayer =
    hasWorkerConfigured || (iframeApiUnavailable && hasLocalCatalogFallback);

  const handleIframeApiUnavailableFallback = useCallback(() => {
    if (getStreamForYouTubeVideoId(currentVideo.id)) {
      setIframeApiUnavailable(true);
    }
  }, [currentVideo.id]);

  // Resync stream if Worker config changes while Canvas player remains mounted (e.g. URL/token updated via #worker=... hash)
  const prevWorkerConfigVersionRef = useRef<number>(workerConfigVersion);
  const prevUseCanvasPlayerRef = useRef<boolean>(useCanvasPlayer);
  useEffect(() => {
    const playerSwapped = prevUseCanvasPlayerRef.current !== useCanvasPlayer;
    prevUseCanvasPlayerRef.current = useCanvasPlayer;
    if (workerConfigVersion !== prevWorkerConfigVersionRef.current) {
      prevWorkerConfigVersionRef.current = workerConfigVersion;
      if (!playerSwapped && useCanvasPlayer) {
        canvasPlayerRef.current?.resync();
      }
    }
  }, [useCanvasPlayer, workerConfigVersion]);

  // Install OS/Browser Drive Video Guard & WebAudio Keep-Alive (only while playing)
  useEffect(() => {
    installDriveVideoGuard();

    const handleFirstInteraction = () => {
      if (isPlayingRef.current) {
        activateWebAudioKeepAlive();
      }
    };
    window.addEventListener('pointerdown', handleFirstInteraction, {
      passive: true,
    });

    return () => {
      window.removeEventListener('pointerdown', handleFirstInteraction);
    };
  }, []);

  // Continuous Canvas Compositor Heartbeat (active only in Canvas/Worker Drive Mode)
  useEffect(() => {
    if (!useCanvasPlayer) return;
    let rafId = 0;
    let tick = 0;
    const canvas = compositorCanvasRef.current;
    const ctx = canvas ? canvas.getContext('2d') : null;

    const renderHeartbeat = () => {
      tick = (tick + 1) % 60;
      if (ctx && canvas) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle =
          tick % 2 === 0
            ? 'rgba(255, 255, 255, 0.004)'
            : 'rgba(232, 33, 39, 0.004)';
        ctx.fillRect(tick % 8, 0, 2, 2);
      }
      rafId = window.requestAnimationFrame(renderHeartbeat);
    };

    rafId = window.requestAnimationFrame(renderHeartbeat);
    return () => window.cancelAnimationFrame(rafId);
  }, [useCanvasPlayer]);

  // Request Screen Wake Lock for continuous playback in Tesla browser
  useEffect(() => {
    let wakeLockObj: WakeLockSentinel | null = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLockObj = await navigator.wakeLock.request('screen');
          setWakeLockActive(true);
          wakeLockObj.addEventListener('release', () => {
            setWakeLockActive(false);
          });
        }
      } catch {
        setWakeLockActive(false);
      }
    };
    requestWakeLock();
    return () => {
      if (wakeLockObj) {
        wakeLockObj.release().catch(() => undefined);
      }
    };
  }, []);

  const handlePlay = useCallback(() => {
    canvasPlayerRef.current?.play();
  }, []);

  const handlePause = useCallback(() => {
    canvasPlayerRef.current?.pause();
  }, []);

  const handleTogglePlay = useCallback(() => {
    canvasPlayerRef.current?.togglePlay();
  }, []);

  const handleSeekBackward = useCallback((offsetSeconds: number) => {
    canvasPlayerRef.current?.seekBy(-Math.abs(offsetSeconds));
  }, []);

  const handleSeekForward = useCallback((offsetSeconds: number) => {
    canvasPlayerRef.current?.seekBy(Math.abs(offsetSeconds));
  }, []);

  const handleSeekTo = useCallback((targetSeconds: number) => {
    canvasPlayerRef.current?.seekTo(targetSeconds);
  }, []);

  const handleToggleMute = useCallback(() => {
    canvasPlayerRef.current?.toggleMute();
  }, []);

  const mediaMetadata = useMemo(
    () => ({
      title: currentVideo.title,
      artist: currentVideo.channelTitle || 'YouTube',
      album: activePlaylistTitle || 'Tesla Play Center',
      artworkUrl: currentVideo.thumbnail,
    }),
    [
      activePlaylistTitle,
      currentVideo.channelTitle,
      currentVideo.thumbnail,
      currentVideo.title,
    ]
  );

  const playbackCurrentSec = playbackTime.current;
  const playbackDurationSec = playbackTime.duration;

  const mediaPositionState = useMemo(
    () =>
      playbackDurationSec > 0
        ? {
            duration: playbackDurationSec,
            position: playbackCurrentSec,
            playbackRate: 1,
          }
        : null,
    [playbackCurrentSec, playbackDurationSec]
  );

  const handleToggleViewportMaximize = useCallback(() => {
    setShowQueueDrawer(isViewportMaximized);
    onToggleViewportMaximize();
  }, [isViewportMaximized, onToggleViewportMaximize]);

  useTeslaMediaSession({
    enabled: Boolean(currentVideo.id),
    isPlaying,
    metadata: mediaMetadata,
    positionState: mediaPositionState,
    onPlay: handlePlay,
    onPause: handlePause,
    onTogglePlay: handleTogglePlay,
    onStop: handlePause,
    onNextTrack: queue.length > 1 ? onNextVideo : undefined,
    onPreviousTrack: queue.length > 1 ? onPrevVideo : undefined,
    onSeekBackward: handleSeekBackward,
    onSeekForward: handleSeekForward,
    onSeekTo: handleSeekTo,
    onToggleMute: handleToggleMute,
    onToggleMaximize: handleToggleViewportMaximize,
  });

  const handleAutoMaximize = useCallback(() => {
    setShowQueueDrawer(false);
    onSetViewportMaximized(true);
  }, [onSetViewportMaximized]);

  useAutoMaximizeOnPlay({
    mediaKey: currentVideo.id,
    isActivelyPlaying: isPlaying && playbackTime.duration > 0,
    isViewportMaximized,
    isModalOpen,
    delayMs: 3000,
    onAutoMaximize: handleAutoMaximize,
  });

  // Also reopen playlist queue when exiting maximized mode via Escape key
  useEffect(() => {
    if (!isViewportMaximized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowQueueDrawer(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewportMaximized]);

  const shouldLoopCurrentVideo =
    repeatMode === 'track' || (repeatMode === 'queue' && queue.length <= 1);

  const repeatButtonConfig =
    repeatMode === 'queue'
      ? {
          className: 'transport-btn transport-btn--active',
          ariaLabel: t('yt.player.repeatQueueAria'),
          title: t('yt.player.repeatQueueTitle'),
          label: t('yt.player.repeatQueueLabel'),
        }
      : repeatMode === 'track'
      ? {
          className: 'transport-btn transport-btn--repeat-track',
          ariaLabel: t('yt.player.repeatTrackAria'),
          title: t('yt.player.repeatTrackTitle'),
          label: t('yt.player.repeatTrackLabel'),
        }
      : {
          className: 'transport-btn',
          ariaLabel: t('yt.player.repeatOffAria'),
          title: t('yt.player.repeatOffTitle'),
          label: null,
        };

  const queueRepeatStatusText =
    repeatMode === 'queue'
      ? t('yt.player.repeatQueueStatus')
      : repeatMode === 'track'
      ? t('yt.player.repeatTrackStatus')
      : t('yt.player.repeatOffStatus');

  return (
    <section
      id="tesla-youtube-player-deck"
      className={`player-deck ${
        isViewportMaximized
          ? 'player-deck--maximized'
          : showQueueDrawer
          ? 'player-deck--queue-open'
          : ''
      }`}
      aria-label={t('yt.player.ariaLabel')}
    >
      {/* Main Video Stage: Canvas + Audio Player when Worker is active; YouTube IFrame Player otherwise */}
      <div
        className={`player-deck__stage ${
          useCanvasPlayer ? 'player-deck__stage--drive-compositor' : ''
        }`}
      >
        {useCanvasPlayer ? (
          <>
            <LocalModeCanvasPlayer
              ref={canvasPlayerRef}
              videoId={currentVideo.id}
              videoTitle={currentVideo.title}
              initialStartSeconds={initialStartSeconds}
              resumeKey={resumeKey}
              isPlaying={isPlaying}
              isMuted={isMuted}
              loopCurrentVideo={shouldLoopCurrentVideo}
              canSkipOnLoadError={canSkipOnLoadError}
              onPlayStateChange={(playing) => setIsPlaying(playing)}
              onMuteStateChange={(muted) => setIsMuted(muted)}
              onTimeUpdate={handlePlayerTimeUpdate}
              onBufferUpdate={handlePlayerBufferUpdate}
              onSeekingStateChange={handlePlayerSeekingChange}
              onEnded={onVideoEnded}
              onLoadFailedSkip={onLoadFailedSkip}
            />

            {/* Transparent Canvas Heartbeat */}
            <canvas
              ref={compositorCanvasRef}
              width={16}
              height={16}
              className="player-deck__compositor-canvas"
              aria-hidden="true"
            />
          </>
        ) : (
          <YouTubeIframePlayer
            ref={canvasPlayerRef}
            videoId={currentVideo.id}
            videoTitle={currentVideo.title}
            initialStartSeconds={initialStartSeconds}
            resumeKey={resumeKey}
            isPlaying={isPlaying}
            isMuted={isMuted}
            loopCurrentVideo={shouldLoopCurrentVideo}
            canSkipOnLoadError={canSkipOnLoadError}
            onPlayStateChange={(playing) => setIsPlaying(playing)}
            onMuteStateChange={(muted) => setIsMuted(muted)}
            onTimeUpdate={handlePlayerTimeUpdate}
            onBufferUpdate={handlePlayerBufferUpdate}
            onSeekingStateChange={handlePlayerSeekingChange}
            onEnded={onVideoEnded}
            onLoadFailedSkip={onLoadFailedSkip}
            onApiUnavailableFallback={
              hasLocalCatalogFallback
                ? handleIframeApiUnavailableFallback
                : undefined
            }
          />
        )}

        {/* Transparent YouTube-style Fullscreen / Maximize Icon Button */}
        <button
          id="btn-maximize-css-viewport"
          type="button"
          className="player-deck__stage-maximize-btn"
          onClick={(e) => {
            e.stopPropagation();
            handleToggleViewportMaximize();
          }}
          aria-label={
            isViewportMaximized
              ? t('yt.player.minimizeAria')
              : t('yt.player.maximizeAria')
          }
          title={
            isViewportMaximized
              ? t('yt.player.minimizeTitle')
              : t('yt.player.maximizeTitle')
          }
        >
          {isViewportMaximized ? (
            <Minimize size={22} strokeWidth={2.2} />
          ) : (
            <Maximize size={22} strokeWidth={2.2} />
          )}
        </button>
      </div>

      {/* High-Contrast Touch Seek Bar (with buffered range, drag preview & HTTP Range Seek) */}
      <MediaSeekBar
        id="youtube-media-seek-bar"
        currentTimeSec={playbackTime.current}
        durationSec={playbackTime.duration}
        bufferedStartSec={bufferedRange.start}
        bufferedEndSec={bufferedRange.end}
        isSeeking={isRangeSeeking}
        ariaLabel={t('yt.player.seekAria')}
        onSeek={handleSeekTo}
      />

      {/* Compact Touch Controls Bar */}
      <div className="player-deck__controls-bar">
        <div className="player-deck__now-playing-info player-deck__now-playing-info--with-action">
          <div className="player-deck__now-playing-meta">
            <div className="player-deck__title-row">
              <h2 className="player-deck__video-title" title={currentVideo.title}>
                {currentVideo.title}
              </h2>
            </div>
            <div className="player-deck__subtitle-row">
              <span className="player-deck__channel">
                {currentVideo.channelTitle}
              </span>
              {activePlaylistTitle && (
                <span className="player-deck__playlist-badge">
                  {currentQueueIndex + 1}/{queue.length}
                </span>
              )}
              {wakeLockActive && (
                <span className="player-deck__wakelock-tag">WakeLock</span>
              )}
              <span className="player-deck__time-badge">
                {formatPlaybackTime(playbackTime.current)} /{' '}
                {formatPlaybackTime(playbackTime.duration)}
              </span>
            </div>
          </div>

          <a
            id="link-open-embed-tab"
            href={`https://www.youtube.com/watch?v=${currentVideo.id}`}
            target="_blank"
            rel="noreferrer"
            className="transport-btn player-deck__external-link"
            aria-label={t('yt.player.openExternalTitle')}
            title={t('yt.player.openExternalTitle')}
          >
            <ExternalLink size={15} />
          </a>
        </div>

        <div className="player-deck__transport-buttons">
          <button
            id="btn-player-prev"
            type="button"
            className="transport-btn"
            onClick={onPrevVideo}
            aria-label={t('yt.player.prevAria')}
            title={t('yt.player.prevTitle')}
          >
            <SkipBack size={16} />
          </button>

          <button
            id="btn-player-play-pause"
            type="button"
            className="transport-btn transport-btn--primary"
            onClick={handleTogglePlay}
            aria-label={
              isPlaying ? t('yt.player.pauseAria') : t('yt.player.playAria')
            }
            title={
              isPlaying ? t('yt.player.pauseTitle') : t('yt.player.playTitle')
            }
          >
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>

          <button
            id="btn-player-next"
            type="button"
            className="transport-btn"
            onClick={onNextVideo}
            aria-label={t('yt.player.nextAria')}
            title={t('yt.player.nextTitle')}
          >
            <SkipForward size={16} />
          </button>
        </div>

        <div className="player-deck__utility-buttons">
          {onOpenSaveToPlaylist && (
            <button
              id="btn-player-save-to-playlist"
              type="button"
              className="transport-btn"
              onClick={() => onOpenSaveToPlaylist(currentVideo)}
              aria-label={t('yt.video.saveToPlaylistAria', {
                title: currentVideo.title,
              })}
              title={t('yt.video.saveToPlaylistTitle')}
            >
              <ListPlus size={16} />
            </button>
          )}

          <button
            id="btn-player-repeat-mode"
            type="button"
            className={repeatButtonConfig.className}
            onClick={onCycleRepeatMode}
            aria-label={repeatButtonConfig.ariaLabel}
            title={repeatButtonConfig.title}
            data-repeat-mode={repeatMode}
          >
            {repeatMode === 'track' ? (
              <Repeat1 size={16} />
            ) : (
              <Repeat size={16} />
            )}
            {repeatButtonConfig.label && (
              <span className="transport-btn__sub">
                {repeatButtonConfig.label}
              </span>
            )}
          </button>

          <button
            id="btn-player-toggle-queue"
            type="button"
            className={`transport-btn ${
              showQueueDrawer ? 'transport-btn--active' : ''
            }`}
            onClick={() => setShowQueueDrawer((v) => !v)}
            aria-label={t('yt.player.queueAria')}
            title={t('yt.player.queueTitle')}
          >
            <ListMusic size={16} />
            <span className="transport-btn__badge">{queue.length}</span>
          </button>
        </div>
      </div>

      {/* Expandable Continuous Playlist Queue Drawer */}
      {showQueueDrawer && (
        <div className="player-deck__queue-drawer">
          <div className="player-deck__queue-header">
            <div>
              <strong>
                {t('yt.player.queueHeading', {
                  title: activePlaylistTitle || t('yt.player.currentSelection'),
                })}
              </strong>
              <span>{queueRepeatStatusText}</span>
            </div>
            <button
              id="btn-close-queue-drawer"
              type="button"
              className="touch-pill-btn"
              onClick={() => setShowQueueDrawer(false)}
            >
              {t('yt.player.closeQueue')}
            </button>
          </div>
          <div className="player-deck__queue-list">
            {queue.map((item, idx) => {
              const active =
                queue[currentQueueIndex]?.id === currentVideo.id
                  ? idx === currentQueueIndex
                  : item.id === currentVideo.id;
              return (
                <button
                  key={`${item.id}-${idx}`}
                  id={`btn-queue-item-${idx}`}
                  type="button"
                  className={`queue-item-card ${
                    active ? 'queue-item-card--active' : ''
                  }`}
                  onClick={() => onSelectQueueVideo(item, idx)}
                >
                  <span className="queue-item-card__index">{idx + 1}</span>
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    loading="lazy"
                    className="queue-item-card__thumb"
                  />
                  <div className="queue-item-card__info">
                    <strong>{item.title}</strong>
                    <small>{item.channelTitle}</small>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
