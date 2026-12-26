import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RefreshCw,
  Maximize,
  Minimize,
  Radio,
  ListVideo,
  Search,
  Tv,
  Film,
  Clapperboard,
  Heart,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  IptvChannel,
  IptvContentTab,
  IptvSeriesSeason,
} from '../types/tesla';
import {
  getIptvFavoriteKey,
  isFavoritableIptvItem,
  isXtreamSeriesCatalogItem,
  resolveIptvContentType,
} from '../services/iptv/m3uParser';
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

export interface IptvPlayerDeckHandle {
  preparePlaybackFromGesture: () => void;
}

interface IptvPlayerDeckProps {
  currentChannel: IptvChannel | null;
  currentFavoriteTarget: IptvChannel | null;
  favoriteKeys: ReadonlySet<string>;
  playRequestNonce: number;
  contentTab: IptvContentTab;
  channelsInGroup: IptvChannel[];
  selectedGroupLabel: string;
  channelIndex: number;
  totalChannels: number;
  canNavigateQueue?: boolean;
  channelSearchQuery: string;
  showChannelDrawer: boolean;
  isViewportMaximized: boolean;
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
  onToggleFavorite: (channel: IptvChannel) => void;
  onToggleChannelDrawer: () => void;
  onToggleViewportMaximize: () => void;
  onSetViewportMaximized: (maximized: boolean) => void;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onStreamEnded: () => boolean;
  onOpenWorkerSettings: () => void;
}

export const IptvPlayerDeck = forwardRef<
  IptvPlayerDeckHandle,
  IptvPlayerDeckProps
>(
  (
    {
      currentChannel,
      currentFavoriteTarget,
      favoriteKeys,
      playRequestNonce,
      contentTab,
      channelsInGroup,
      selectedGroupLabel,
      channelIndex,
      totalChannels,
      canNavigateQueue,
      channelSearchQuery,
      showChannelDrawer,
      isViewportMaximized,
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
      onToggleFavorite,
      onToggleChannelDrawer,
      onToggleViewportMaximize,
      onSetViewportMaximized,
      onNextChannel,
      onPrevChannel,
      onStreamEnded,
      onOpenWorkerSettings,
    },
    ref
  ) => {
    const { t, formatNumber } = useI18n();
    const playerRef = useRef<IptvCanvasPlayerHandle | null>(null);
    const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawerScrollRef = useRef<HTMLDivElement | null>(null);

    const channelKey = currentChannel
      ? `${currentChannel.id}\0${currentChannel.url}\0${playRequestNonce}`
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

  useImperativeHandle(
    ref,
    () => ({
      preparePlaybackFromGesture: () => {
        setIsPlaying(true);
        isPlayingRef.current = true;
        playerRef.current?.preparePlaybackFromGesture();
      },
    }),
    []
  );

  // Scroll drawer back to top when switching selected group or search
  const prevFilterKeyRef = useRef<string>(filterKey);
  useEffect(() => {
    if (prevFilterKeyRef.current !== filterKey) {
      prevFilterKeyRef.current = filterKey;
      if (drawerScrollRef.current && channelIndex < 0) {
        drawerScrollRef.current.scrollTop = 0;
      }
    }
  }, [channelIndex, filterKey]);

  const drawerVisible = showChannelDrawer && !isViewportMaximized;

  // Keep active queue item scrolled into view when restoring queue or advancing episodes
  useEffect(() => {
    if (
      !drawerVisible ||
      channelIndex < 0 ||
      !currentChannel?.id ||
      !drawerScrollRef.current
    ) {
      return;
    }
    const activeEl = drawerScrollRef.current.querySelector<HTMLElement>(
      '.iptv-drawer-row--active'
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [
    channelIndex,
    channelsInGroup.length,
    currentChannel?.id,
    drawerVisible,
  ]);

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

  const canNavigate = canNavigateQueue ?? totalChannels > 1;

  useTeslaMediaSession({
    enabled: Boolean(currentChannel),
    isPlaying,
    metadata: mediaMetadata,
    positionState: mediaPositionState,
    onPlay: handlePlay,
    onPause: handlePause,
    onTogglePlay: handleTogglePlay,
    onStop: handlePause,
    onNextTrack: canNavigate ? onNextChannel : undefined,
    onPreviousTrack: canNavigate ? onPrevChannel : undefined,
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

  useAutoMaximizeOnPlay({
    mediaKey: channelKey,
    isActivelyPlaying: isLivePlaying,
    isViewportMaximized,
    isModalOpen: false,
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
          playRequestNonce={playRequestNonce}
          isPlaying={isPlaying}
          isMuted={isMuted}
          onPlayStateChange={setIsPlaying}
          onMuteStateChange={setIsMuted}
          onStreamInfoChange={handleStreamInfoChange}
          onTimeUpdate={handleVodTimeUpdate}
          onBufferUpdate={handleVodBufferUpdate}
          onSeekingStateChange={handleVodSeekingChange}
          onEnded={onStreamEnded}
          onOpenWorkerSettings={onOpenWorkerSettings}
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
            disabled={!canNavigate}
            aria-label={t('iptv.deck.prevAria')}
            title={t('iptv.deck.prevTitle')}
          >
            <SkipBack size={16} />
          </button>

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

          <button
            id="btn-iptv-next"
            type="button"
            className="transport-btn"
            onClick={onNextChannel}
            disabled={!canNavigate}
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
          {(!currentChannel || currentFavoriteTarget) && (() => {
            const favKey = currentFavoriteTarget
              ? getIptvFavoriteKey(currentFavoriteTarget)
              : '';
            const isCurrentFav = Boolean(favKey && favoriteKeys.has(favKey));
            const isSeriesTarget = Boolean(
              currentFavoriteTarget &&
                isXtreamSeriesCatalogItem(currentFavoriteTarget)
            );
            const labelText = currentFavoriteTarget
              ? isSeriesTarget
                ? t(
                    isCurrentFav
                      ? 'iptv.favorite.removeSeriesTitle'
                      : 'iptv.favorite.addSeriesTitle',
                    { name: currentFavoriteTarget.name }
                  )
                : t(
                    isCurrentFav
                      ? 'iptv.favorite.removeAria'
                      : 'iptv.favorite.addAria',
                    { name: currentFavoriteTarget.name }
                  )
              : t('iptv.favorite.addTitle');

            return (
              <button
                id="btn-iptv-favorite-current"
                type="button"
                className={`transport-btn ${
                  isCurrentFav ? 'transport-btn--favorite' : ''
                }`}
                disabled={!currentFavoriteTarget}
                aria-pressed={isCurrentFav}
                aria-label={labelText}
                title={labelText}
                onClick={() => {
                  if (currentFavoriteTarget) {
                    onToggleFavorite(currentFavoriteTarget);
                  }
                }}
              >
                <Heart
                  size={16}
                  fill={isCurrentFav ? 'currentColor' : 'none'}
                />
              </button>
            );
          })()}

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
        </div>
      </div>

      {/* Left Channel / Movie / Series Episodes / Favorites Drawer */}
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

            <div className="iptv-channel-drawer__title-group">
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
                        contentTab === 'favorites'
                          ? channelsInGroup.length === 1
                            ? t('iptv.tab.favorites.singular')
                            : t('iptv.tab.favorites.plural')
                          : contentTab === 'series'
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

              {selectedSeries && isFavoritableIptvItem(selectedSeries) && (() => {
                const seriesFavKey = getIptvFavoriteKey(selectedSeries);
                const isSeriesFav = Boolean(
                  seriesFavKey && favoriteKeys.has(seriesFavKey)
                );
                const seriesFavLabel = t(
                  isSeriesFav
                    ? 'iptv.favorite.removeSeriesTitle'
                    : 'iptv.favorite.addSeriesTitle',
                  { name: selectedSeries.name }
                );
                return (
                  <button
                    id="btn-iptv-favorite-series"
                    type="button"
                    className={`iptv-fav-btn ${
                      isSeriesFav ? 'iptv-fav-btn--active' : ''
                    }`}
                    onClick={() => onToggleFavorite(selectedSeries)}
                    aria-pressed={isSeriesFav}
                    aria-label={seriesFavLabel}
                    title={seriesFavLabel}
                  >
                    <Heart
                      size={15}
                      fill={isSeriesFav ? 'currentColor' : 'none'}
                    />
                  </button>
                );
              })()}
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
                      : contentTab === 'favorites'
                      ? t('iptv.deck.filterFavorite')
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
                {selectedSeries || contentTab === 'series' ? (
                  <Clapperboard size={22} />
                ) : contentTab === 'favorites' ? (
                  <Heart size={22} />
                ) : contentTab === 'movie' ? (
                  <Film size={22} />
                ) : (
                  <Tv size={22} />
                )}
                <span>
                  {channelSearchQuery
                    ? selectedSeries
                      ? t('iptv.deck.emptyFilteredEpisodes')
                      : contentTab === 'favorites'
                      ? t('iptv.deck.emptyFilteredFavorites')
                      : contentTab === 'series'
                      ? t('iptv.deck.emptyFilteredSeries')
                      : contentTab === 'movie'
                      ? t('iptv.deck.emptyFilteredMovies')
                      : t('iptv.deck.emptyFilteredChannels')
                    : contentTab === 'favorites'
                    ? t('iptv.deck.emptyFavoritesSelection')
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
                  const itemKind = resolveIptvContentType(ch);
                  const isActive = isSeriesCatalog
                    ? Boolean(ch.seriesId && currentChannel?.seriesId === ch.seriesId)
                    : currentChannel?.id === ch.id;
                  const showLogo = Boolean(ch.logo && !failedLogos.has(ch.id));
                  // Never render a heart button on series episodes
                  const canFavorite =
                    !selectedSeries && isFavoritableIptvItem(ch);
                  const favKey = canFavorite ? getIptvFavoriteKey(ch) : '';
                  const isFav = Boolean(favKey && favoriteKeys.has(favKey));
                  const showTypePrefix =
                    !selectedSeries && contentTab === 'favorites';
                  const kindLabel =
                    itemKind === 'series'
                      ? t('iptv.tab.favorites.typeSeries')
                      : itemKind === 'movie'
                      ? t('iptv.tab.favorites.typeMovie')
                      : t('iptv.tab.favorites.typeLive');

                  return (
                    <div
                      key={ch.id}
                      role="listitem"
                      className={`iptv-drawer-row ${
                        isActive ? 'iptv-drawer-row--active' : ''
                      } ${!canFavorite ? 'iptv-drawer-row--no-action' : ''}`}
                    >
                      <button
                        type="button"
                        className="iptv-drawer-row__main"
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
                          ) : selectedSeries || itemKind === 'series' ? (
                            <Clapperboard
                              size={15}
                              className="iptv-channel-row__logo-fallback"
                            />
                          ) : itemKind === 'movie' ? (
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
                              : `${showTypePrefix ? `${kindLabel} · ` : ''}${ch.group}${
                                  isSeriesCatalog
                                    ? ch.rating
                                      ? ` · ★ ${ch.rating}`
                                      : !showTypePrefix
                                      ? t('iptv.panel.seriesMetaFallback')
                                      : ''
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
                              {selectedSeries || itemKind === 'series' ? (
                                <Clapperboard size={11} />
                              ) : itemKind === 'movie' ? (
                                <Film size={11} />
                              ) : (
                                <Radio size={11} />
                              )}
                              <span>{t('iptv.panel.playingBadge')}</span>
                            </span>
                          )
                        )}
                      </button>

                      {canFavorite && (
                        <button
                          type="button"
                          className={`iptv-fav-btn ${
                            isFav ? 'iptv-fav-btn--active' : ''
                          }`}
                          onClick={() => onToggleFavorite(ch)}
                          aria-pressed={isFav}
                          aria-label={t(
                            isFav
                              ? 'iptv.favorite.removeAria'
                              : 'iptv.favorite.addAria',
                            { name: ch.name }
                          )}
                          title={t(
                            isFav
                              ? 'iptv.favorite.removeTitle'
                              : 'iptv.favorite.addTitle'
                          )}
                        >
                          <Heart
                            size={15}
                            fill={isFav ? 'currentColor' : 'none'}
                          />
                        </button>
                      )}
                    </div>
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
                        : contentTab === 'favorites'
                        ? t('iptv.deck.showMoreFavorites')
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
  }
);

IptvPlayerDeck.displayName = 'IptvPlayerDeck';
