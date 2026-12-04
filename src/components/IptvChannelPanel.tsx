import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Link2,
  RefreshCw,
  Trash2,
  Tv,
  X,
  FolderPlus,
  Cloud,
  AlertCircle,
  Radio,
  CheckCircle2,
} from 'lucide-react';
import type { IptvChannel, IptvPlaylistMeta } from '../types/tesla';

interface IptvChannelPanelProps {
  playlistMeta: IptvPlaylistMeta | null;
  channels: IptvChannel[];
  filteredChannels: IptvChannel[];
  groups: Array<{ name: string; count: number }>;
  selectedGroup: string;
  searchQuery: string;
  currentChannel: IptvChannel | null;
  liveOnlyMode: boolean;
  isLoadingList: boolean;
  loadProgressText: string | null;
  listNotice: string | null;
  listError: string | null;
  listErrorNeedsWorker: boolean;
  defaultUrlInput: string;
  onToggleLiveOnlyMode: (liveOnly: boolean) => void;
  onSelectGroup: (group: string) => void;
  onSearchChange: (q: string) => void;
  onSelectChannel: (channel: IptvChannel) => void;
  onLoadFromUrl: (url: string) => Promise<boolean>;
  onLoadFromFile: (file: File) => Promise<boolean>;
  onCancelLoad: () => void;
  onRefreshUrlPlaylist: () => Promise<void>;
  onClearPlaylist: () => Promise<void>;
  onOpenWorkerModal: () => void;
}

const PAGE_SIZE = 120;

export const IptvChannelPanel: React.FC<IptvChannelPanelProps> = ({
  playlistMeta,
  channels,
  filteredChannels,
  groups,
  selectedGroup,
  searchQuery,
  currentChannel,
  liveOnlyMode,
  isLoadingList,
  loadProgressText,
  listNotice,
  listError,
  listErrorNeedsWorker,
  defaultUrlInput,
  onToggleLiveOnlyMode,
  onSelectGroup,
  onSearchChange,
  onSelectChannel,
  onLoadFromUrl,
  onLoadFromFile,
  onCancelLoad,
  onRefreshUrlPlaylist,
  onClearPlaylist,
  onOpenWorkerModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState<string>(defaultUrlInput);
  const [showLoaderBox, setShowLoaderBox] = useState<boolean>(
    channels.length === 0
  );
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [failedLogos, setFailedLogos] = useState<Set<string>>(() => new Set());

  const isLoaderVisible = showLoaderBox || channels.length === 0;

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  );

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    const ok = await onLoadFromUrl(trimmed);
    if (ok) {
      setShowLoaderBox(false);
      setVisibleCount(PAGE_SIZE);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ok = await onLoadFromFile(file);
    if (ok) {
      setShowLoaderBox(false);
      setVisibleCount(PAGE_SIZE);
    }
  };

  const handleGroupClick = (groupName: string) => {
    onSelectGroup(groupName);
    setVisibleCount(PAGE_SIZE);
  };

  const handleSearchInput = (val: string) => {
    onSearchChange(val);
    setVisibleCount(PAGE_SIZE);
  };

  return (
    <section
      id="tesla-iptv-channel-panel"
      className="iptv-panel"
      aria-label="Lista de Canais IPTV"
    >
      {/* Top Header Bar */}
      <header className="iptv-panel__header">
        <div className="iptv-panel__heading">
          <div className="iptv-panel__title-row">
            <Tv size={18} className="iptv-panel__title-icon" />
            <h1>IPTV</h1>
            {playlistMeta && (
              <span className="iptv-panel__count-badge">
                {playlistMeta.channelCount.toLocaleString('pt-BR')} canais
              </span>
            )}
          </div>
          {playlistMeta && (
            <p
              className="iptv-panel__subtitle"
              title={playlistMeta.sourceUrl || playlistMeta.name}
            >
              {playlistMeta.name}
            </p>
          )}
        </div>

        <div className="iptv-panel__header-actions">
          <button
            id="btn-iptv-toggle-loader"
            type="button"
            className={`touch-pill-btn ${
              isLoaderVisible ? 'touch-pill-btn--primary' : ''
            }`}
            onClick={() => setShowLoaderBox((v) => !v)}
          >
            <FolderPlus size={14} />
            <span>Carregar Lista</span>
          </button>

          {playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl && (
            <button
              id="btn-iptv-refresh-list"
              type="button"
              className="touch-pill-btn"
              disabled={isLoadingList}
              onClick={() => void onRefreshUrlPlaylist()}
              title="Recarregar lista da URL"
            >
              <RefreshCw
                size={14}
                className={isLoadingList ? 'spin-icon' : ''}
              />
            </button>
          )}

          {channels.length > 0 && (
            <button
              id="btn-iptv-clear-list"
              type="button"
              className="touch-pill-btn touch-pill-btn--danger"
              onClick={() => {
                void onClearPlaylist();
                setShowLoaderBox(true);
              }}
              title="Remover lista salva"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </header>

      {/* Collapsible Playlist Loader (URL or Local File) */}
      {isLoaderVisible && (
        <div className="iptv-loader-card">
          <form
            className="iptv-loader-card__url-form"
            onSubmit={handleUrlSubmit}
          >
            <div className="iptv-loader-card__input-wrap">
              <Link2 size={15} className="iptv-loader-card__input-icon" />
              <input
                id="iptv-m3u-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Cole a URL M3U/M3U8 ou link Xtream get.php"
                className="iptv-loader-card__input"
                disabled={isLoadingList}
              />
              {urlInput && !isLoadingList && (
                <button
                  type="button"
                  className="iptv-loader-card__clear-input"
                  onClick={() => setUrlInput('')}
                  aria-label="Limpar URL"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            {isLoadingList ? (
              <button
                id="btn-iptv-cancel-load"
                type="button"
                className="touch-pill-btn touch-pill-btn--danger iptv-loader-card__submit"
                onClick={onCancelLoad}
              >
                <X size={14} />
                <span>Cancelar</span>
              </button>
            ) : (
              <button
                id="btn-iptv-load-url"
                type="submit"
                className="touch-pill-btn touch-pill-btn--primary iptv-loader-card__submit"
                disabled={!urlInput.trim()}
              >
                <span>Carregar URL</span>
              </button>
            )}
          </form>

          <div className="iptv-loader-card__file-row">
            <input
              ref={fileInputRef}
              id="iptv-m3u-file-input"
              type="file"
              accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              id="btn-iptv-upload-file"
              type="button"
              className="touch-pill-btn iptv-loader-card__upload-btn"
              disabled={isLoadingList}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>Enviar arquivo .m3u / .m3u8</span>
            </button>

            <label className="iptv-live-only-toggle">
              <input
                id="iptv-live-only-checkbox"
                type="checkbox"
                checked={liveOnlyMode}
                disabled={isLoadingList}
                onChange={(e) => onToggleLiveOnlyMode(e.target.checked)}
              />
              <span>Apenas TV ao Vivo (rápido para listas grandes)</span>
            </label>
          </div>

          {isLoadingList && loadProgressText && (
            <div className="iptv-loader-card__progress">
              <RefreshCw size={14} className="spin-icon" />
              <span>{loadProgressText}</span>
            </div>
          )}

          {listError && (
            <div className="iptv-loader-card__error">
              <AlertCircle size={16} />
              <div className="iptv-loader-card__error-text">{listError}</div>
              {listErrorNeedsWorker && (
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={onOpenWorkerModal}
                >
                  <Cloud size={13} />
                  <span>Configurar Worker</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Optional info banner (e.g., Xtream fast mode active or VOD skipped count) */}
      {listNotice && channels.length > 0 && (
        <div className="iptv-notice-banner">
          <CheckCircle2 size={14} />
          <span>{listNotice}</span>
        </div>
      )}

      {/* Search + Category Pills (shown when a playlist is loaded) */}
      {channels.length > 0 && (
        <div className="iptv-filters">
          <div className="iptv-search-bar">
            <Search size={15} className="iptv-search-bar__icon" />
            <input
              id="iptv-channel-search"
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchInput(e.target.value)}
              placeholder={`Buscar entre ${channels.length.toLocaleString(
                'pt-BR'
              )} canais...`}
              className="iptv-search-bar__input"
            />
            {searchQuery && (
              <button
                type="button"
                className="iptv-search-bar__clear"
                onClick={() => handleSearchInput('')}
                aria-label="Limpar busca"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {groups.length > 1 && (
            <div
              className="iptv-group-pills"
              role="tablist"
              aria-label="Categorias IPTV"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroup === 'ALL'}
                className={`touch-pill-btn ${
                  selectedGroup === 'ALL' ? 'touch-pill-btn--primary' : ''
                }`}
                onClick={() => handleGroupClick('ALL')}
              >
                Todos ({channels.length.toLocaleString('pt-BR')})
              </button>
              {groups.map((grp) => (
                <button
                  key={grp.name}
                  type="button"
                  role="tab"
                  aria-selected={selectedGroup === grp.name}
                  className={`touch-pill-btn ${
                    selectedGroup === grp.name ? 'touch-pill-btn--primary' : ''
                  }`}
                  onClick={() => handleGroupClick(grp.name)}
                >
                  {grp.name} ({grp.count.toLocaleString('pt-BR')})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Channel List */}
      <div className="iptv-channel-list" role="list">
        {channels.length === 0 ? (
          <div className="iptv-empty-state">
            <Tv size={36} />
            <h3>Carregue sua lista IPTV</h3>
            <p>
              Cole a URL da sua lista <code>.m3u</code> / <code>get.php</code>{' '}
              ou envie um arquivo acima. Para listas Xtream grandes (400 MB+), o
              modo <strong>Apenas TV ao Vivo</strong> usa a API rápida
              automaticamente.
            </p>
          </div>
        ) : filteredChannels.length === 0 ? (
          <div className="iptv-empty-state">
            <Search size={28} />
            <h3>Nenhum canal encontrado</h3>
            <p>Tente outro termo de busca ou volte para a categoria Todos.</p>
          </div>
        ) : (
          <>
            {visibleChannels.map((ch) => {
              const isActive = currentChannel?.id === ch.id;
              const showLogo = Boolean(ch.logo && !failedLogos.has(ch.id));

              return (
                <button
                  key={ch.id}
                  type="button"
                  role="listitem"
                  className={`iptv-channel-row ${
                    isActive ? 'iptv-channel-row--active' : ''
                  }`}
                  onClick={() => onSelectChannel(ch)}
                >
                  <div className="iptv-channel-row__logo-box">
                    {showLogo ? (
                      <img
                        src={ch.logo}
                        alt=""
                        loading="lazy"
                        className="iptv-channel-row__logo"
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
                        size={18}
                        className="iptv-channel-row__logo-fallback"
                      />
                    )}
                  </div>

                  <div className="iptv-channel-row__info">
                    <strong className="iptv-channel-row__name">{ch.name}</strong>
                    <span className="iptv-channel-row__meta">
                      {ch.group}
                      {ch.streamKind !== 'unknown'
                        ? ` · ${ch.streamKind.toUpperCase()}`
                        : ''}
                    </span>
                  </div>

                  {isActive && (
                    <span className="iptv-channel-row__live-pill">
                      <Radio size={12} />
                      <span>Tocando</span>
                    </span>
                  )}
                </button>
              );
            })}

            {visibleCount < filteredChannels.length && (
              <div className="iptv-load-more">
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                >
                  Mostrar mais canais ({visibleCount.toLocaleString('pt-BR')} de{' '}
                  {filteredChannels.length.toLocaleString('pt-BR')})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
