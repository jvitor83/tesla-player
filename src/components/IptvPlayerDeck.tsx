import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  RefreshCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Cloud,
  Radio,
  ListVideo,
  Search,
  Tv,
  Film,
  Clapperboard,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  IptvChannel,
  IptvContentType,
  IptvSeriesSeason,
} from '../types/tesla';
import { isXtreamSeriesCatalogItem } from '../services/iptv/m3uParser';
import {
  installDriveVideoGuard,
  activateWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import {
  IptvCanvasPlayer,
  type IptvCanvasPlayerHandle,
  type IptvStreamStatusInfo,
} from './IptvCanvasPlayer';
import { MediaSeekBar } from './MediaSeekBar';
import { useAutoMaximizeOnPlay } from '../hooks/useAutoMaximizeOnPlay';
import { useTeslaMediaSession } from '../hooks/useTeslaMediaSession';
import { useI18n } from '../i18n';

const DRAWER_PAGE_SIZE = 120;

const formatPlaybackTime = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

interface IptvPlayerDeckProps {
  currentChannel: IptvChannel | null;
  contentTab: IptvContentType;
  channelsInGroup: IptvChannel[];
  selectedGroupLabel: string;
  channelIndex: number;
  totalChannels: number;
  channelSearchQuery: string;
  showChannelDrawer: boolean;
  isViewportMaximized: boolean;
  isWorkerModalOpen: boolean;
  cfWorkerActive: boolean;
  reconnectNonce: number;
  selectedSeries: IptvChannel | null;
  seriesSeasons: IptvSeriesSeason[];
  selectedSeasonNumber: number;
  isLoadingSeries: boolean;
  seriesError: string | null;
  onSelectSeason: (seasonNumber: number) => void;
  onCloseSeries: () => void;
  onRetrySeries: () => void;
  onChannelSearchChange: (q: string) => void;
  onSelectChannel: (channel: IptvChannel) => void;
  onToggleChannelDrawer: () => void;
  onToggleViewportMaximize: () => void;
  onSetViewportMaximized: (maximized: boolean) => void;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onOpenWorkerModal: () => void;
}

export const IptvPlayerDeck: React.FC<IptvPlayerDeckProps> = ({
  currentChannel,
  contentTab,
  channelsInGroup,
  selectedGroupLabel,
  channelIndex,
  totalChannels,
  channelSearchQuery,
  showChannelDrawer,
  isViewportMaximized,
  isWorkerModalOpen,
  cfWorkerActive,
  reconnectNonce,
  selectedSeries,
  seriesSeasons,
  selectedSeasonNumber,
  isLoadingSeries,
  seriesError,
  onSelectSeason,
  onCloseSeries,
  onRetrySeries,
  onChannelSearchChange,
  onSelectChannel,
  onToggleChannelDrawer,
  onToggleViewportMaximize,
  onSetViewportMaximized,
  onNextChannel,
  onPrevChannel,
  onOpenWorkerModal,
}) => {
  const { t, formatNumber } = useI18n();
  const playerRef = useRef<IptvCanvasPlayerHandle | null>(null);
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawerScrollRef = useRef<HTMLDivElement | null>(null);

  const channelKey = currentChannel
    ? `${currentChannel.id}\0${currentChannel.url}`
    : '';

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const currentChannelRef = useRef<IptvChannel | null>(currentChannel);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [streamState, setStreamState] = useState<{
    key: string;
    info: IptvStreamStatusInfo;
  }>({
    key: channelKey,
    info: { state: 'idle' },
  });
  const [vodPlaybackState, setVodPlaybackState] = useState<{
    key: string;
    current: number;
    duration: number;
  }>({ key: channelKey, current: 0, duration: 0 });
  const [vodBufferState, setVodBufferState] = useState<{
    key: string;
    start: number;
    end: number;
  }>({ key: channelKey, start: 0, end: 0 });
  const [vodSeekingState, setVodSeekingState] = useState<{
    key: string;
    active: boolean;
  }>({ key: channelKey, active: false });

  const streamInfo: IptvStreamStatusInfo =
    streamState.key === channelKey ? streamState.info : { state: 'idle' };
  const vodPlaybackTime =
    vodPlaybackState.key === channelKey
      ? vodPlaybackState
      : { key: channelKey, current: 0, duration: 0 };
  const vodBufferedRange =
    vodBufferState.key === channelKey
      ? vodBufferState
      : { key: channelKey, start: 0, end: 0 };
  const isVodSeeking =
    vodSeekingState.key === channelKey ? vodSeekingState.active : false;

  const vodCurrentSec = vodPlaybackTime.current;
  const vodDurationSec = vodPlaybackTime.duration;
  const isVodSeekable = Boolean(streamInfo.isVodSeekable && vodDurationSec > 0);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    currentChannelRef.current = currentChannel;
  }, [currentChannel, isPlaying]);

  const handleStreamInfoChange = useCallback(
    (info: IptvStreamStatusInfo) => {
      setStreamState({ key: channelKey, info });
    },
    [channelKey]
  );

  const handleVodTimeUpdate = useCallback(
    (current: number, duration: number) => {
      setVodPlaybackState({ key: channelKey, current, duration });
    },
    [channelKey]
  );

  const handleVodBufferUpdate = useCallback(
    (start: number, end: number) => {
      setVodBufferState({ key: channelKey, start, end });
    },
    [channelKey]
  );

  const handleVodSeekingChange = useCallback(
    (active: boolean) => {
      setVodSeekingState({ key: channelKey, active });
    },
    [channelKey]
  );

  const filterKey = `${contentTab}\0${selectedSeries?.id || ''}\0${selectedSeasonNumber}\0${selectedGroupLabel}\0${channelSearchQuery}`;
  const [pagination, setPagination] = useState<{ key: string; count: number }>({
    key: filterKey,
    count: DRAWER_PAGE_SIZE,
  });
  const minVisibleForActive =
    channelIndex >= 0
      ? Math.max(DRAWER_PAGE_SIZE, channelIndex + 20)
      : DRAWER_PAGE_SIZE;
  const visibleCount =
    pagination.key === filterKey
      ? Math.max(pagination.count, minVisibleForActive)
      : minVisibleForActive;
  const [failedLogos, setFailedLogos] = useState<Set<string>>(() => new Set());

  // Scroll drawer back to top when switching selected group or search
  useEffect(() => {
    if (drawerScrollRef.current) {
      drawerScrollRef.current.scrollTop = 0;
    }
  }, [filterKey]);

  // Trigger reconnect when parent bumps reconnectNonce (e.g. after saving Worker settings)
  const prevReconnectNonceRef = useRef<number>(reconnectNonce);
  useEffect(() => {
    if (reconnectNonce !== prevReconnectNonceRef.current) {
      prevReconnectNonceRef.current = reconnectNonce;
      playerRef.current?.reconnect();
    }
  }, [reconnectNonce]);

  // Install Drive Video Guard & WebAudio Keep-Alive (only while actively playing a channel)
  useEffect(() => {
    installDriveVideoGuard();

    const handleFirstInteraction = () => {
      if (isPlayingRef.current && currentChannelRef.current) {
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

  // Continuous 16x16 Canvas Compositor Heartbeat (keeps Tesla Chromium surface alive in Drive)
  useEffect(() => {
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
  }, []);

  // Request Screen Wake Lock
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
    void requestWakeLock();
    return () => {
      if (wakeLockObj) {
        wakeLockObj.release().catch(() => undefined);
      }
    };
  }, []);

  const handlePlay = useCallback(() => {
    playerRef.current?.play();
  }, []);

  const handlePause = useCallback(() => {
    playerRef.current?.pause();
  }, []);

  const handleTogglePlay = useCallback(() => {
    playerRef.current?.togglePlay();
  }, []);

  const handleToggleMute = useCallback(() => {
    playerRef.current?.toggleMute();
  }, []);

  const handleSeekOffset = useCallback((deltaSeconds: number) => {
    playerRef.current?.seekBy(deltaSeconds);
  }, []);

  const handleSeekBackward = useCallback((offsetSeconds: number) => {
    playerRef.current?.seekBy(-Math.abs(offsetSeconds));
  }, []);

  const handleSeekForward = useCallback((offsetSeconds: number) => {
    playerRef.current?.seekBy(Math.abs(offsetSeconds));
  }, []);

  const handleSeekTo = useCallback((targetSeconds: number) => {
    playerRef.current?.seekTo(targetSeconds);
  }, []);

  const handleReconnect = useCallback(() => {
    activateWebAudioKeepAlive();
    playerRef.current?.reconnect();
  }, []);

  const handleAutoMaximize = useCallback(() => {
    onSetViewportMaximized(true);
  }, [onSetViewportMaximized]);

  const mediaMetadata = useMemo(
    () =>
      currentChannel
        ? {
            title: currentChannel.name,
            artist: currentChannel.group || t('iptv.deck.mediaArtistFallback'),
            album: selectedGroupLabel || t('iptv.deck.mediaAlbumFallback'),
            artworkUrl:
              currentChannel.logo && !failedLogos.has(currentChannel.id)
                ? currentChannel.logo
                : undefined,
          }
        : null,
    [currentChannel, failedLogos, selectedGroupLabel, t]
  );

  const mediaPositionState = useMemo(
    () =>
      isVodSeekable
        ? {
            duration: vodDurationSec,
            position: vodCurrentSec,
            playbackRate: 1,
          }
        : null,
    [isVodSeekable, vodCurrentSec, vodDurationSec]
  );

  useTeslaMediaSession({
    enabled: Boolean(currentChannel),
    isPlaying,
    metadata: mediaMetadata,
    positionState: mediaPositionState,
    onPlay: handlePlay,
    onPause: handlePause,
    onTogglePlay: handleTogglePlay,
    onStop: handlePause,
    onNextTrack: totalChannels > 1 ? onNextChannel : undefined,
    onPreviousTrack: totalChannels > 1 ? onPrevChannel : undefined,
    onSeekBackward: isVodSeekable ? handleSeekBackward : undefined,
    onSeekForward: isVodSeekable ? handleSeekForward : undefined,
    onSeekTo: isVodSeekable ? handleSeekTo : undefined,
    onToggleMute: handleToggleMute,
    onToggleMaximize: onToggleViewportMaximize,
    fallbackDocumentTitle: t('iptv.deck.documentTitle'),
  });

  const visibleDrawerChannels = useMemo(
    () => channelsInGroup.slice(0, visibleCount),
    [channelsInGroup, visibleCount]
  );

  const isLivePlaying = streamInfo.state === 'playing' && isPlaying;
  const drawerVisible = showChannelDrawer && !isViewportMaximized;

  useAutoMaximizeOnPlay({
    mediaKey: channelKey,
    isActivelyPlaying: isLivePlaying,
    isViewportMaximized,
    isModalOpen: isWorkerModalOpen,
    delayMs: 3000,
    onAutoMaximize: handleAutoMaximize,
  });

  return (
    <section
      id="tesla-iptv-player-deck"
      className={`player-deck ${
        isViewportMaximized
          ? 'player-deck--maximized'
          : drawerVisible
          ? 'player-deck--queue-open'
          : ''
      }`}
      aria-label={t('iptv.deck.ariaLabel')}
    >
      {/* Main Video Stage: Canvas + Web Audio (ZERO <video> tag) */}
      <div className="player-deck__stage player-deck__stage--drive-compositor">
        <IptvCanvasPlayer
          ref={playerRef}
          channel={currentChannel}
          isPlaying={isPlaying}
          isMuted={isMuted}
          onPlayStateChange={setIsPlaying}
          onMuteStateChange={setIsMuted}
          onStreamInfoChange={handleStreamInfoChange}
          onTimeUpdate={handleVodTimeUpdate}
          onBufferUpdate={handleVodBufferUpdate}
          onSeekingStateChange={handleVodSeekingChange}
          onOpenWorkerSettings={onOpenWorkerModal}
        />

        {/* Transparent Canvas Heartbeat */}
        <canvas
          ref={compositorCanvasRef}
          width={16}
          height={16}
          className="player-deck__compositor-canvas"
          aria-hidden="true"
        />

        {/* CSS 100% Viewport Maximize Button (never triggers Tesla Theater fullscreen) */}
        <button
          id="btn-iptv-maximize-viewport"
          type="button"
          className="player-deck__stage-maximize-btn"
          onClick={(e) => {
            e.stopPropagation();
            onToggleViewportMaximize();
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

      {/* High-Contrast Touch Seek Bar (shown only for seekable VOD MP4 streams) */}
      {isVodSeekable && (
        <MediaSeekBar
          id="iptv-media-seek-bar"
          currentTimeSec={vodCurrentSec}
          durationSec={vodDurationSec}
          bufferedStartSec={vodBufferedRange.start}
          bufferedEndSec={vodBufferedRange.end}
          isSeeking={isVodSeeking}
          ariaLabel={t('iptv.deck.seekAria')}
          onSeek={handleSeekTo}
        />
      )}

      {/* Compact Automotive Touch Controls Bar */}
      <div className="player-deck__controls-bar">
        <div className="player-deck__now-playing-info">
          <div className="player-deck__title-row">
            <h2
              className="player-deck__video-title"
              title={currentChannel?.name || t('iptv.deck.defaultTitle')}
            >
              {currentChannel?.name || t('iptv.deck.defaultTitle')}
            </h2>
          </div>
          <div className="player-deck__subtitle-row">
            <span className="player-deck__channel">
              {currentChannel?.group || t('iptv.deck.noActiveList')}
            </span>
            {totalChannels > 0 && channelIndex >= 0 && (
              <span className="player-deck__playlist-badge">
                {channelIndex + 1}/{totalChannels}
              </span>
            )}
            {isLivePlaying && !isVodSeekable && (
              <span className="iptv-live-badge">
                <Radio size={11} />
                <span>{t('iptv.deck.liveBadge')}</span>
              </span>
            )}
            {isVodSeekable && (
              <span className="player-deck__time-badge">
                {formatPlaybackTime(vodCurrentSec)} /{' '}
                {formatPlaybackTime(vodDurationSec)}
              </span>
            )}
            {streamInfo.streamMode && (
              <span className="player-deck__time-badge">
                {streamInfo.streamMode}
                {streamInfo.resolution ? ` · ${streamInfo.resolution}` : ''}
              </span>
            )}
            {streamInfo.state === 'playing' && (
              <span className="player-deck__time-badge">
                {streamInfo.viaWorker
                  ? t('iptv.deck.viaWorker')
                  : t('iptv.deck.direct')}
              </span>
            )}
            {wakeLockActive && (
              <span className="player-deck__wakelock-tag">WakeLock</span>
            )}
          </div>
        </div>

        <div className="player-deck__transport-buttons">
          <button
            id="btn-iptv-prev"
            type="button"
            className="transport-btn"
            onClick={onPrevChannel}
            disabled={totalChannels <= 1}
            aria-label={t('iptv.deck.prevAria')}
            title={t('iptv.deck.prevTitle')}
          >
            <SkipBack size={16} />
          </button>

          {isVodSeekable && (
            <button
              id="btn-iptv-rewind-15"
              type="button"
              className="transport-btn"
              onClick={() => handleSeekOffset(-15)}
              aria-label={t('yt.player.rewindAria')}
              title={t('yt.player.rewindTitle')}
            >
              <RotateCcw size={15} />
              <span className="transport-btn__sub">-15s</span>
            </button>
          )}

          <button
            id="btn-iptv-play-pause"
            type="button"
            className="transport-btn transport-btn--primary"
            onClick={handleTogglePlay}
            disabled={!currentChannel}
            aria-label={
              isPlaying ? t('iptv.deck.pauseAria') : t('iptv.deck.playAria')
            }
            title={
              isPlaying ? t('yt.player.pauseTitle') : t('yt.player.playTitle')
            }
          >
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>

          {isVodSeekable && (
            <button
              id="btn-iptv-forward-15"
              type="button"
              className="transport-btn"
              onClick={() => handleSeekOffset(15)}
              aria-label={t('yt.player.forwardAria')}
              title={t('yt.player.forwardTitle')}
            >
              <RotateCw size={15} />
              <span className="transport-btn__sub">+15s</span>
            </button>
          )}

          <button
            id="btn-iptv-next"
            type="button"
            className="transport-btn"
            onClick={onNextChannel}
            disabled={totalChannels <= 1}
            aria-label={t('iptv.deck.nextAria')}
            title={t('iptv.deck.nextTitle')}
          >
            <SkipForward size={16} />
          </button>

          <button
            id="btn-iptv-reconnect"
            type="button"
            className="transport-btn"
            onClick={handleReconnect}
            disabled={!currentChannel}
            aria-label={t('iptv.deck.reconnectAria')}
            title={t('iptv.deck.reconnectTitle')}
          >
            <RefreshCw size={15} />
          </button>
        </div>

        <div className="player-deck__utility-buttons">
          <button
            id="btn-iptv-mute"
            type="button"
            className={`transport-btn ${isMuted ? 'transport-btn--alert' : ''}`}
            onClick={handleToggleMute}
            aria-label={
              isMuted ? t('yt.player.unmuteAria') : t('yt.player.muteAria')
            }
            title={
              isMuted ? t('yt.player.unmuteTitle') : t('yt.player.muteTitle')
            }
          >
            {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>

          <button
            id="btn-iptv-toggle-channels"
            type="button"
            className={`transport-btn ${
              drawerVisible ? 'transport-btn--active' : ''
            }`}
            onClick={onToggleChannelDrawer}
            aria-label={t('iptv.deck.toggleChannelsAria')}
            title={t('iptv.deck.toggleChannelsTitle')}
          >
            <ListVideo size={16} />
            <span className="transport-btn__badge">
              {formatNumber(channelsInGroup.length)}
            </span>
          </button>

          <button
            id="btn-iptv-worker-settings"
            type="button"
            className={`touch-pill-btn ${
              cfWorkerActive ? 'touch-pill-btn--mode-local' : ''
            }`}
            onClick={onOpenWorkerModal}
            title={t('iptv.deck.workerTitle')}
          >
            <Cloud size={14} />
            <span>
              {cfWorkerActive
                ? t('yt.player.workerActive')
                : t('yt.player.workerInactive')}
            </span>
          </button>
        </div>
      </div>

      {/* Left Channel / Movie / Series Episodes Drawer */}
      {drawerVisible && (
        <div
          id="iptv-left-channel-drawer"
          className="player-deck__queue-drawer iptv-channel-drawer"
        >
          <div className="iptv-channel-drawer__header">
            {selectedSeries && (
              <button
                id="btn-iptv-series-back"
                type="button"
                className="iptv-drawer-back-btn"
                onClick={onCloseSeries}
                title={t('iptv.deck.backToSeriesTitle')}
              >
                <ChevronLeft size={14} />
                <span>{t('app.back')}</span>
              </button>
            )}

            <div className="iptv-channel-drawer__heading">
              <strong title={selectedGroupLabel}>{selectedGroupLabel}</strong>
              <span>
                {selectedSeries
                  ? isLoadingSeries
                    ? t('iptv.deck.loadingEpisodes')
                    : `${formatNumber(channelsInGroup.length)} ${
                        channelsInGroup.length === 1
                          ? t('iptv.deck.episodeSingular')
                          : t('iptv.deck.episodePlural')
                      }`
                  : `${formatNumber(channelsInGroup.length)} ${
                      contentTab === 'series'
                        ? channelsInGroup.length === 1
                          ? t('iptv.tab.series.singular')
                          : t('iptv.tab.series.plural')
                        : contentTab === 'movie'
                        ? channelsInGroup.length === 1
                          ? t('iptv.tab.movie.singular')
                          : t('iptv.tab.movie.plural')
                        : channelsInGroup.length === 1
                        ? t('iptv.tab.live.singular')
                        : t('iptv.tab.live.plural')
                    }`}
              </span>
            </div>

            <div className="iptv-channel-drawer__controls">
              <div className="iptv-drawer-search">
                <Search size={13} className="iptv-drawer-search__icon" />
                <input
                  id="iptv-channel-search"
                  type="text"
                  value={channelSearchQuery}
                  onChange={(e) => onChannelSearchChange(e.target.value)}
                  placeholder={
                    selectedSeries
                      ? t('iptv.deck.filterEpisode')
                      : contentTab === 'series'
                      ? t('iptv.deck.filterSeries')
                      : contentTab === 'movie'
                      ? t('iptv.deck.filterMovie')
                      : t('iptv.deck.filterChannel')
                  }
                  className="iptv-drawer-search__input"
                />
                {channelSearchQuery && (
                  <button
                    type="button"
                    className="iptv-drawer-search__clear"
                    onClick={() => onChannelSearchChange('')}
                    aria-label={t('iptv.deck.clearFilterAria')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <button
                id="btn-close-iptv-channel-drawer"
                type="button"
                className="touch-pill-btn"
                onClick={onToggleChannelDrawer}
              >
                {t('app.close')}
              </button>
            </div>
          </div>

          {/* Season Selector Pills when viewing an Xtream Series */}
          {selectedSeries && seriesSeasons.length > 0 && (
            <div
              id="iptv-series-seasons-bar"
              className="iptv-series-seasons-bar"
              role="tablist"
              aria-label={t('iptv.deck.seasonsAria')}
            >
              {seriesSeasons.map((season) => {
                const active = season.seasonNumber === selectedSeasonNumber;
                return (
                  <button
                    key={season.seasonNumber}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`iptv-series-season-pill ${
                      active ? 'iptv-series-season-pill--active' : ''
                    }`}
                    onClick={() => onSelectSeason(season.seasonNumber)}
                  >
                    {season.name} ({season.episodes.length})
                  </button>
                );
              })}
            </div>
          )}

          <div
            ref={drawerScrollRef}
            className="iptv-channel-drawer__list"
            role="list"
          >
            {selectedSeries && isLoadingSeries ? (
              <div className="iptv-drawer-empty">
                <RefreshCw size={22} className="spin-icon" />
                <span>
                  {t('iptv.deck.loadingSeriesInfo', {
                    name: selectedSeries.name,
                  })}
                </span>
              </div>
            ) : selectedSeries && seriesError ? (
              <div className="iptv-drawer-empty">
                <Clapperboard size={22} />
                <span>{seriesError}</span>
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={onRetrySeries}
                >
                  <RefreshCw size={13} />
                  <span>{t('app.retry')}</span>
                </button>
              </div>
            ) : channelsInGroup.length === 0 ? (
              <div className="iptv-drawer-empty">
                {contentTab === 'series' || selectedSeries ? (
                  <Clapperboard size={22} />
                ) : contentTab === 'movie' ? (
                  <Film size={22} />
                ) : (
                  <Tv size={22} />
                )}
                <span>
                  {channelSearchQuery
                    ? selectedSeries
                      ? t('iptv.deck.emptyFilteredEpisodes')
                      : contentTab === 'series'
                      ? t('iptv.deck.emptyFilteredSeries')
                      : contentTab === 'movie'
                      ? t('iptv.deck.emptyFilteredMovies')
                      : t('iptv.deck.emptyFilteredChannels')
                    : contentTab === 'series'
                    ? t('iptv.deck.emptySeriesSelection')
                    : contentTab === 'movie'
                    ? t('iptv.deck.emptyMoviesSelection')
                    : t('iptv.deck.emptyLiveSelection')}
                </span>
              </div>
            ) : (
              <>
                {visibleDrawerChannels.map((ch, idx) => {
                  const isSeriesCatalog = isXtreamSeriesCatalogItem(ch);
                  const isActive = !isSeriesCatalog && currentChannel?.id === ch.id;
                  const showLogo = Boolean(ch.logo && !failedLogos.has(ch.id));

                  return (
                    <button
                      key={ch.id}
                      type="button"
                      role="listitem"
                      className={`iptv-drawer-row ${
                        isActive ? 'iptv-drawer-row--active' : ''
                      }`}
                      onClick={() => onSelectChannel(ch)}
                    >
                      <span className="iptv-drawer-row__index">
                        {ch.episodeNumber
                          ? `E${String(ch.episodeNumber).padStart(2, '0')}`
                          : idx + 1}
                      </span>
                      <div className="iptv-drawer-row__logo-box">
                        {showLogo ? (
                          <img
                            src={ch.logo}
                            alt=""
                            loading="lazy"
                            className="iptv-drawer-row__logo"
                            onError={() => {
                              setFailedLogos((prev) => {
                                const next = new Set(prev);
                                next.add(ch.id);
                                return next;
                              });
                            }}
                          />
                        ) : contentTab === 'series' || selectedSeries ? (
                          <Clapperboard
                            size={15}
                            className="iptv-channel-row__logo-fallback"
                          />
                        ) : contentTab === 'movie' ? (
                          <Film
                            size={15}
                            className="iptv-channel-row__logo-fallback"
                          />
                        ) : (
                          <Tv
                            size={15}
                            className="iptv-channel-row__logo-fallback"
                          />
                        )}
                      </div>
                      <div className="iptv-drawer-row__info">
                        <strong>{ch.name}</strong>
                        <small>
                          {selectedSeries && ch.seasonNumber
                            ? `${t('iptv.seasonName', { num: ch.seasonNumber })}${
                                ch.streamKind !== 'unknown'
                                  ? ` · ${ch.streamKind.toUpperCase()}`
                                  : ''
                              }`
                            : `${ch.group}${
                                isSeriesCatalog
                                  ? ch.rating
                                    ? ` · ★ ${ch.rating}`
                                    : t('iptv.panel.seriesMetaFallback')
                                  : ch.streamKind !== 'unknown'
                                  ? ` · ${ch.streamKind.toUpperCase()}`
                                  : ''
                              }`}
                        </small>
                      </div>
                      {isSeriesCatalog ? (
                        <span className="iptv-series-catalog-badge">
                          <span>{t('iptv.panel.episodesBadge')}</span>
                          <ChevronRight size={12} />
                        </span>
                      ) : (
                        isActive && (
                          <span className="iptv-channel-row__live-pill">
                            {selectedSeries || contentTab === 'series' ? (
                              <Clapperboard size={11} />
                            ) : contentTab === 'movie' ? (
                              <Film size={11} />
                            ) : (
                              <Radio size={11} />
                            )}
                            <span>{t('iptv.panel.playingBadge')}</span>
                          </span>
                        )
                      )}
                    </button>
                  );
                })}

                {visibleCount < channelsInGroup.length && (
                  <div className="iptv-load-more">
                    <button
                      type="button"
                      className="touch-pill-btn touch-pill-btn--primary"
                      onClick={() =>
                        setPagination({
                          key: filterKey,
                          count: visibleCount + DRAWER_PAGE_SIZE,
                        })
                      }
                    >
                      {selectedSeries
                        ? t('iptv.deck.showMoreEpisodes')
                        : contentTab === 'series'
                        ? t('iptv.deck.showMoreSeries')
                        : contentTab === 'movie'
                        ? t('iptv.deck.showMoreMovies')
                        : t('iptv.deck.showMoreChannels')}{' '}
                      {t('iptv.deck.countOf', {
                        visible: formatNumber(visibleCount),
                        total: formatNumber(channelsInGroup.length),
                      })}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
