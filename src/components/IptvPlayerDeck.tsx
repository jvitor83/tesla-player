import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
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
  X,
} from 'lucide-react';
import type { IptvChannel } from '../types/tesla';
import {
  installDriveVideoGuard,
  activateWebAudioKeepAlive,
} from '../utils/driveVideoGuard';
import {
  IptvCanvasPlayer,
  type IptvCanvasPlayerHandle,
  type IptvStreamStatusInfo,
} from './IptvCanvasPlayer';
import { useAutoMaximizeOnPlay } from '../hooks/useAutoMaximizeOnPlay';

const DRAWER_PAGE_SIZE = 120;

interface IptvPlayerDeckProps {
  currentChannel: IptvChannel | null;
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
  onChannelSearchChange,
  onSelectChannel,
  onToggleChannelDrawer,
  onToggleViewportMaximize,
  onSetViewportMaximized,
  onNextChannel,
  onPrevChannel,
  onOpenWorkerModal,
}) => {
  const playerRef = useRef<IptvCanvasPlayerHandle | null>(null);
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawerScrollRef = useRef<HTMLDivElement | null>(null);

  const channelKey = currentChannel
    ? `${currentChannel.id}\0${currentChannel.url}`
    : '';

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const [streamState, setStreamState] = useState<{
    key: string;
    info: IptvStreamStatusInfo;
  }>({
    key: channelKey,
    info: { state: 'idle' },
  });
  const streamInfo: IptvStreamStatusInfo =
    streamState.key === channelKey ? streamState.info : { state: 'idle' };

  const handleStreamInfoChange = useCallback(
    (info: IptvStreamStatusInfo) => {
      setStreamState({ key: channelKey, info });
    },
    [channelKey]
  );

  const filterKey = `${selectedGroupLabel}\0${channelSearchQuery}`;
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

  // Install Drive Video Guard & WebAudio Keep-Alive
  useEffect(() => {
    installDriveVideoGuard();

    const handleFirstInteraction = () => {
      activateWebAudioKeepAlive();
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

  const handleTogglePlay = useCallback(() => {
    activateWebAudioKeepAlive();
    playerRef.current?.togglePlay();
  }, []);

  const handleToggleMute = useCallback(() => {
    playerRef.current?.toggleMute();
  }, []);

  const handleReconnect = useCallback(() => {
    activateWebAudioKeepAlive();
    playerRef.current?.reconnect();
  }, []);

  const handleAutoMaximize = useCallback(() => {
    onSetViewportMaximized(true);
  }, [onSetViewportMaximized]);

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
      aria-label="Reprodutor IPTV em Drive Mode"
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
          aria-label={isViewportMaximized ? 'Reduzir vídeo' : 'Maximizar vídeo'}
          title={isViewportMaximized ? 'Reduzir' : 'Maximizar'}
        >
          {isViewportMaximized ? (
            <Minimize size={22} strokeWidth={2.2} />
          ) : (
            <Maximize size={22} strokeWidth={2.2} />
          )}
        </button>
      </div>

      {/* Compact Automotive Touch Controls Bar */}
      <div className="player-deck__controls-bar">
        <div className="player-deck__now-playing-info">
          <div className="player-deck__title-row">
            <h2
              className="player-deck__video-title"
              title={currentChannel?.name || 'IPTV Drive Player'}
            >
              {currentChannel?.name || 'IPTV Drive Player'}
            </h2>
          </div>
          <div className="player-deck__subtitle-row">
            <span className="player-deck__channel">
              {currentChannel?.group || 'Nenhuma lista ativa'}
            </span>
            {totalChannels > 0 && channelIndex >= 0 && (
              <span className="player-deck__playlist-badge">
                {channelIndex + 1}/{totalChannels}
              </span>
            )}
            {isLivePlaying && (
              <span className="iptv-live-badge">
                <Radio size={11} />
                <span>AO VIVO</span>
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
                {streamInfo.viaWorker ? 'Worker' : 'Direto'}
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
            aria-label="Canal anterior"
            title="Canal Anterior"
          >
            <SkipBack size={16} />
          </button>

          <button
            id="btn-iptv-play-pause"
            type="button"
            className="transport-btn transport-btn--primary"
            onClick={handleTogglePlay}
            disabled={!currentChannel}
            aria-label={isPlaying ? 'Pausar canal' : 'Reproduzir canal'}
            title={isPlaying ? 'Pausar' : 'Reproduzir'}
          >
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>

          <button
            id="btn-iptv-next"
            type="button"
            className="transport-btn"
            onClick={onNextChannel}
            disabled={totalChannels <= 1}
            aria-label="Próximo canal"
            title="Próximo Canal"
          >
            <SkipForward size={16} />
          </button>

          <button
            id="btn-iptv-reconnect"
            type="button"
            className="transport-btn"
            onClick={handleReconnect}
            disabled={!currentChannel}
            aria-label="Reconectar canal"
            title="Reconectar stream"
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
            aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
            title={isMuted ? 'Ativar Som' : 'Silenciar'}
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
            aria-label="Exibir canais do agrupamento"
            title="Canais do Agrupamento"
          >
            <ListVideo size={16} />
            <span className="transport-btn__badge">
              {channelsInGroup.length.toLocaleString('pt-BR')}
            </span>
          </button>

          <button
            id="btn-iptv-worker-settings"
            type="button"
            className={`touch-pill-btn ${
              cfWorkerActive ? 'touch-pill-btn--mode-local' : ''
            }`}
            onClick={onOpenWorkerModal}
            title="Configurar Stream Worker Gateway (proxy CORS / HTTP para IPTV)"
          >
            <Cloud size={14} />
            <span>{cfWorkerActive ? 'Worker Ativo' : 'Stream Worker'}</span>
          </button>
        </div>
      </div>

      {/* Left Channel Drawer (same slot & behavior as YouTube Queue Drawer) */}
      {drawerVisible && (
        <div
          id="iptv-left-channel-drawer"
          className="player-deck__queue-drawer iptv-channel-drawer"
        >
          <div className="iptv-channel-drawer__header">
            <div className="iptv-channel-drawer__heading">
              <strong title={selectedGroupLabel}>{selectedGroupLabel}</strong>
              <span>
                {channelsInGroup.length.toLocaleString('pt-BR')}{' '}
                {channelsInGroup.length === 1 ? 'canal' : 'canais'}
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
                  placeholder="Filtrar canal..."
                  className="iptv-drawer-search__input"
                />
                {channelSearchQuery && (
                  <button
                    type="button"
                    className="iptv-drawer-search__clear"
                    onClick={() => onChannelSearchChange('')}
                    aria-label="Limpar busca de canal"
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
                Fechar
              </button>
            </div>
          </div>

          <div
            ref={drawerScrollRef}
            className="iptv-channel-drawer__list"
            role="list"
          >
            {channelsInGroup.length === 0 ? (
              <div className="iptv-drawer-empty">
                <Tv size={22} />
                <span>
                  {channelSearchQuery
                    ? 'Nenhum canal encontrado neste agrupamento.'
                    : 'Carregue uma lista e selecione um agrupamento à direita.'}
                </span>
              </div>
            ) : (
              <>
                {visibleDrawerChannels.map((ch, idx) => {
                  const isActive = currentChannel?.id === ch.id;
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
                      <span className="iptv-drawer-row__index">{idx + 1}</span>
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
                          {ch.group}
                          {ch.streamKind !== 'unknown'
                            ? ` · ${ch.streamKind.toUpperCase()}`
                            : ''}
                        </small>
                      </div>
                      {isActive && (
                        <span className="iptv-channel-row__live-pill">
                          <Radio size={11} />
                          <span>Tocando</span>
                        </span>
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
                      Mostrar mais canais ({visibleCount.toLocaleString('pt-BR')}{' '}
                      de {channelsInGroup.length.toLocaleString('pt-BR')})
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
