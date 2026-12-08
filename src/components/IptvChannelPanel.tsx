import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Link2,
  RefreshCw,
  Trash2,
  Tv,
  Film,
  Clapperboard,
  Radio,
  X,
  FolderPlus,
  Cloud,
  AlertCircle,
  CheckCircle2,
  Layers,
  ChevronRight,
} from 'lucide-react';
import type {
  IptvChannel,
  IptvContentType,
  IptvPlaylistMeta,
} from '../types/tesla';
import { isXtreamSeriesCatalogItem } from '../services/iptv/m3uParser';

interface IptvChannelPanelProps {
  playlistMeta: IptvPlaylistMeta | null;
  totalChannelCount: number;
  liveCount: number;
  movieCount: number;
  seriesCount: number;
  liveMatchCount: number;
  movieMatchCount: number;
  seriesMatchCount: number;
  isGlobalSearchActive: boolean;
  globalSearchQuery: string;
  searchResults: IptvChannel[];
  currentChannelId?: string;
  selectedSeriesId?: string;
  contentTab: IptvContentType;
  groups: Array<{ name: string; count: number }>;
  selectedGroup: string;
  isRestoringPlaylist: boolean;
  isLoadingList: boolean;
  loadProgressText: string | null;
  listNotice: string | null;
  listError: string | null;
  listErrorNeedsWorker: boolean;
  defaultUrlInput: string;
  onSelectContentTab: (tab: IptvContentType) => void;
  onSelectGroup: (group: string) => void;
  onSelectChannel: (channel: IptvChannel) => void;
  onGlobalSearchChange: (q: string) => void;
  onLoadFromUrl: (url: string) => Promise<boolean>;
  onLoadFromFile: (file: File) => Promise<boolean>;
  onCancelLoad: () => void;
  onRefreshUrlPlaylist: () => Promise<void>;
  onClearPlaylist: () => Promise<void>;
  onOpenWorkerModal: () => void;
}

const GROUPS_PAGE_SIZE = 150;
const RESULTS_PAGE_SIZE = 150;

const TAB_COPY: Record<
  IptvContentType,
  {
    headerTitle: string;
    tabLabel: string;
    allLabel: string;
    singular: string;
    plural: string;
    emptyTitle: string;
    emptyDesc: string;
    searchEmptyTitle: string;
  }
> = {
  live: {
    headerTitle: 'IPTV · Canais',
    tabLabel: 'Canais',
    allLabel: 'Todos os Canais',
    singular: 'canal',
    plural: 'canais',
    emptyTitle: 'Nenhum canal ao vivo nesta lista',
    emptyDesc:
      'Esta lista não contém canais ao vivo. Alterne para Filmes ou Séries acima.',
    searchEmptyTitle: 'Nenhum canal encontrado',
  },
  movie: {
    headerTitle: 'IPTV · Filmes',
    tabLabel: 'Filmes',
    allLabel: 'Todos os Filmes',
    singular: 'filme',
    plural: 'filmes',
    emptyTitle: 'Nenhum filme nesta lista',
    emptyDesc:
      'Esta lista não contém filmes VOD. Alterne para Canais ou Séries acima.',
    searchEmptyTitle: 'Nenhum filme encontrado',
  },
  series: {
    headerTitle: 'IPTV · Séries',
    tabLabel: 'Séries',
    allLabel: 'Todas as Séries',
    singular: 'série',
    plural: 'séries',
    emptyTitle: 'Nenhuma série nesta lista',
    emptyDesc:
      'Esta lista ainda não contém séries carregadas. Se for um servidor Xtream, toque no botão de atualizar no topo para baixar o catálogo de Séries.',
    searchEmptyTitle: 'Nenhuma série encontrada',
  },
};

function renderTabIcon(tab: IptvContentType, size: number, className?: string) {
  if (tab === 'series') return <Clapperboard size={size} className={className} />;
  if (tab === 'movie') return <Film size={size} className={className} />;
  return <Tv size={size} className={className} />;
}

export const IptvChannelPanel: React.FC<IptvChannelPanelProps> = ({
  playlistMeta,
  totalChannelCount,
  liveCount,
  movieCount,
  seriesCount,
  liveMatchCount,
  movieMatchCount,
  seriesMatchCount,
  isGlobalSearchActive,
  globalSearchQuery,
  searchResults,
  currentChannelId,
  selectedSeriesId,
  contentTab,
  groups,
  selectedGroup,
  isRestoringPlaylist,
  isLoadingList,
  loadProgressText,
  listNotice,
  listError,
  listErrorNeedsWorker,
  defaultUrlInput,
  onSelectContentTab,
  onSelectGroup,
  onSelectChannel,
  onGlobalSearchChange,
  onLoadFromUrl,
  onLoadFromFile,
  onCancelLoad,
  onRefreshUrlPlaylist,
  onClearPlaylist,
  onOpenWorkerModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState<string>(defaultUrlInput);
  const [showLoaderBox, setShowLoaderBox] = useState<boolean>(false);
  const [failedLogos, setFailedLogos] = useState<Set<string>>(() => new Set());

  const paginationKey = `${contentTab}\0${
    isGlobalSearchActive ? globalSearchQuery : ''
  }`;
  const [groupPagination, setGroupPagination] = useState<{
    key: string;
    count: number;
  }>({ key: paginationKey, count: GROUPS_PAGE_SIZE });
  const visibleGroupsCount =
    groupPagination.key === paginationKey
      ? groupPagination.count
      : GROUPS_PAGE_SIZE;

  const [resultsPagination, setResultsPagination] = useState<{
    key: string;
    count: number;
  }>({ key: paginationKey, count: RESULTS_PAGE_SIZE });
  const visibleResultsCount =
    resultsPagination.key === paginationKey
      ? resultsPagination.count
      : RESULTS_PAGE_SIZE;

  const tabMeta = TAB_COPY[contentTab];
  const activeTabItemCount =
    contentTab === 'series'
      ? seriesCount
      : contentTab === 'movie'
      ? movieCount
      : liveCount;

  const totalMatches = liveMatchCount + movieMatchCount + seriesMatchCount;

  const tabsConfig: Array<{
    id: IptvContentType;
    domId: string;
    label: string;
    total: number;
    matched: number;
  }> = [
    {
      id: 'live',
      domId: 'btn-iptv-tab-live',
      label: 'Canais',
      total: liveCount,
      matched: liveMatchCount,
    },
    {
      id: 'movie',
      domId: 'btn-iptv-tab-movie',
      label: 'Filmes',
      total: movieCount,
      matched: movieMatchCount,
    },
    {
      id: 'series',
      domId: 'btn-iptv-tab-series',
      label: 'Séries',
      total: seriesCount,
      matched: seriesMatchCount,
    },
  ];

  const otherTabsWithMatches = tabsConfig.filter(
    (t) => t.id !== contentTab && t.matched > 0
  );

  const isLoaderVisible =
    showLoaderBox || (totalChannelCount === 0 && !isRestoringPlaylist);

  const visibleGroups = useMemo(
    () => groups.slice(0, visibleGroupsCount),
    [groups, visibleGroupsCount]
  );

  const visibleSearchResults = useMemo(
    () => searchResults.slice(0, visibleResultsCount),
    [searchResults, visibleResultsCount]
  );

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    const ok = await onLoadFromUrl(trimmed);
    if (ok) {
      setShowLoaderBox(false);
      setGroupPagination({ key: paginationKey, count: GROUPS_PAGE_SIZE });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ok = await onLoadFromFile(file);
    if (ok) {
      setShowLoaderBox(false);
      setGroupPagination({ key: paginationKey, count: GROUPS_PAGE_SIZE });
    }
  };

  const handleClearGlobalSearch = () => {
    onGlobalSearchChange('');
    searchInputRef.current?.focus();
  };

  return (
    <section
      id="tesla-iptv-groups-panel"
      className="iptv-panel"
      aria-label="Agrupamentos IPTV"
    >
      {/* Top Header Bar */}
      <header className="iptv-panel__header">
        <div className="iptv-panel__heading">
          <div className="iptv-panel__title-row">
            {renderTabIcon(contentTab, 18, 'iptv-panel__title-icon')}
            <h1>{tabMeta.headerTitle}</h1>
            {playlistMeta && (
              <span className="iptv-panel__count-badge">
                {isGlobalSearchActive ? (
                  <>
                    {totalMatches.toLocaleString('pt-BR')}{' '}
                    {totalMatches === 1 ? 'resultado' : 'resultados'}
                  </>
                ) : (
                  <>
                    {groups.length.toLocaleString('pt-BR')} grupos ·{' '}
                    {activeTabItemCount.toLocaleString('pt-BR')}{' '}
                    {activeTabItemCount === 1
                      ? tabMeta.singular
                      : tabMeta.plural}
                  </>
                )}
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

          {totalChannelCount > 0 && (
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

      {/* Background progress notice when silently upgrading cached Xtream list */}
      {isLoadingList && loadProgressText && !isLoaderVisible && (
        <div className="iptv-notice-banner">
          <RefreshCw size={14} className="spin-icon" />
          <span>{loadProgressText}</span>
        </div>
      )}

      {/* Optional info banner */}
      {listNotice && totalChannelCount > 0 && !isLoadingList && (
        <div className="iptv-notice-banner">
          <CheckCircle2 size={14} />
          <span>{listNotice}</span>
        </div>
      )}

      {/* Global Search Bar (above Canais | Filmes | Séries tabs, searches all 3 globally) */}
      {totalChannelCount > 0 && (
        <div className="iptv-filters">
          <div className="iptv-search-bar">
            <Search size={15} className="iptv-search-bar__icon" />
            <input
              ref={searchInputRef}
              id="iptv-global-search"
              type="text"
              value={globalSearchQuery}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Buscar globalmente em Canais, Filmes e Séries..."
              aria-label="Busca global em Canais, Filmes e Séries"
              className="iptv-search-bar__input"
            />
            {globalSearchQuery && (
              <button
                id="btn-iptv-clear-global-search"
                type="button"
                className="iptv-search-bar__clear"
                onClick={handleClearGlobalSearch}
                aria-label="Limpar pesquisa"
                title="Limpar pesquisa"
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3 Primary Tabs: Canais | Filmes | Séries (shows total or live search match hint) */}
      {totalChannelCount > 0 && (
        <div
          id="iptv-content-tabs"
          className="iptv-content-tabs"
          role="tablist"
          aria-label="Separar Canais, Filmes e Séries"
        >
          {tabsConfig.map((tab) => {
            const isActive = contentTab === tab.id;
            const displayedCount = isGlobalSearchActive
              ? tab.matched
              : tab.total;
            return (
              <button
                key={tab.id}
                id={tab.domId}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`iptv-content-tab ${
                  isActive ? 'iptv-content-tab--active' : ''
                }`}
                onClick={() => onSelectContentTab(tab.id)}
              >
                {renderTabIcon(tab.id, 15)}
                <span>{tab.label}</span>
                <span
                  className={`iptv-content-tab__count ${
                    isGlobalSearchActive
                      ? displayedCount > 0
                        ? 'iptv-content-tab__count--matched'
                        : 'iptv-content-tab__count--zero'
                      : ''
                  }`}
                  title={
                    isGlobalSearchActive
                      ? `${displayedCount.toLocaleString('pt-BR')} resultados em ${tab.label}`
                      : `${tab.total.toLocaleString('pt-BR')} em ${tab.label}`
                  }
                >
                  {displayedCount.toLocaleString('pt-BR')}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Results List (when global search is active) OR Groups Grid (default browse mode) */}
      <div
        className="iptv-groups-scroll"
        role={isGlobalSearchActive ? 'region' : 'tablist'}
        aria-label={
          isGlobalSearchActive
            ? `Resultados da busca em ${tabMeta.tabLabel}`
            : `Categorias de ${tabMeta.tabLabel}`
        }
      >
        {totalChannelCount === 0 && isRestoringPlaylist ? (
          <div className="iptv-empty-state">
            <RefreshCw size={28} className="spin-icon" />
            <h3>Restaurando última lista IPTV...</h3>
            <p>
              {loadProgressText ||
                'Carregando agrupamentos e canais salvos localmente.'}
            </p>
          </div>
        ) : totalChannelCount === 0 ? (
          <div className="iptv-empty-state">
            <Tv size={36} />
            <h3>Carregue sua lista IPTV</h3>
            <p>
              Cole a URL da sua lista <code>.m3u</code> / <code>get.php</code>{' '}
              ou envie um arquivo acima. O conteúdo aparece separado em{' '}
              <strong>Canais</strong>, <strong>Filmes</strong> e{' '}
              <strong>Séries</strong> aqui, e os itens do grupo selecionado
              aparecem abaixo do player à esquerda.
            </p>
          </div>
        ) : isGlobalSearchActive ? (
          searchResults.length === 0 ? (
            <div className="iptv-empty-state">
              <Search size={28} />
              <h3>{tabMeta.searchEmptyTitle}</h3>
              <p>
                Nenhum resultado em <strong>{tabMeta.tabLabel}</strong> para{' '}
                <code>{globalSearchQuery.trim()}</code>.
              </p>
              <div className="iptv-empty-state__actions">
                {otherTabsWithMatches.map((other) => (
                  <button
                    key={other.id}
                    type="button"
                    className="touch-pill-btn touch-pill-btn--primary"
                    onClick={() => onSelectContentTab(other.id)}
                  >
                    {renderTabIcon(other.id, 14)}
                    <span>
                      Ver {other.matched.toLocaleString('pt-BR')} em{' '}
                      {other.label}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  className="touch-pill-btn"
                  onClick={handleClearGlobalSearch}
                >
                  <X size={14} />
                  <span>Limpar pesquisa</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                id="iptv-global-search-results"
                className="iptv-search-results-list"
                role="list"
              >
                {visibleSearchResults.map((ch, idx) => {
                  const isSeriesCatalog = isXtreamSeriesCatalogItem(ch);
                  const isActive = isSeriesCatalog
                    ? Boolean(ch.seriesId && selectedSeriesId === ch.seriesId)
                    : currentChannelId === ch.id;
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
                          renderTabIcon(
                            contentTab,
                            15,
                            'iptv-channel-row__logo-fallback'
                          )
                        )}
                      </div>
                      <div className="iptv-drawer-row__info">
                        <strong>{ch.name}</strong>
                        <small>
                          {ch.group}
                          {isSeriesCatalog
                            ? ch.rating
                              ? ` · ★ ${ch.rating}`
                              : ' · Série'
                            : ch.streamKind !== 'unknown'
                            ? ` · ${ch.streamKind.toUpperCase()}`
                            : ''}
                        </small>
                      </div>
                      {isSeriesCatalog ? (
                        <span className="iptv-series-catalog-badge">
                          <span>Episódios</span>
                          <ChevronRight size={12} />
                        </span>
                      ) : (
                        isActive && (
                          <span className="iptv-channel-row__live-pill">
                            {contentTab === 'live' ? (
                              <Radio size={11} />
                            ) : (
                              renderTabIcon(contentTab, 11)
                            )}
                            <span>Tocando</span>
                          </span>
                        )
                      )}
                    </button>
                  );
                })}
              </div>

              {visibleResultsCount < searchResults.length && (
                <div className="iptv-load-more">
                  <button
                    type="button"
                    className="touch-pill-btn touch-pill-btn--primary"
                    onClick={() =>
                      setResultsPagination({
                        key: paginationKey,
                        count: visibleResultsCount + RESULTS_PAGE_SIZE,
                      })
                    }
                  >
                    Mostrar mais resultados (
                    {visibleResultsCount.toLocaleString('pt-BR')} de{' '}
                    {searchResults.length.toLocaleString('pt-BR')})
                  </button>
                </div>
              )}
            </>
          )
        ) : activeTabItemCount === 0 ? (
          <div className="iptv-empty-state">
            {renderTabIcon(contentTab, 32)}
            <h3>{tabMeta.emptyTitle}</h3>
            <p>{tabMeta.emptyDesc}</p>
            {contentTab === 'series' &&
              playlistMeta?.sourceType === 'url' &&
              playlistMeta.sourceUrl && (
                <div className="iptv-empty-state__actions">
                  <button
                    type="button"
                    className="touch-pill-btn touch-pill-btn--primary"
                    disabled={isLoadingList}
                    onClick={() => void onRefreshUrlPlaylist()}
                  >
                    <RefreshCw
                      size={14}
                      className={isLoadingList ? 'spin-icon' : ''}
                    />
                    <span>Atualizar lista</span>
                  </button>
                </div>
              )}
          </div>
        ) : (
          <>
            <div className="iptv-groups-grid">
              <button
                type="button"
                role="tab"
                aria-selected={selectedGroup === 'ALL'}
                className={`iptv-group-card ${
                  selectedGroup === 'ALL' ? 'iptv-group-card--active' : ''
                }`}
                onClick={() => onSelectGroup('ALL')}
              >
                <div className="iptv-group-card__icon">
                  <Layers size={18} />
                </div>
                <div className="iptv-group-card__info">
                  <strong className="iptv-group-card__name">
                    {tabMeta.allLabel}
                  </strong>
                  <span className="iptv-group-card__count">
                    {activeTabItemCount.toLocaleString('pt-BR')}{' '}
                    {activeTabItemCount === 1
                      ? tabMeta.singular
                      : tabMeta.plural}
                  </span>
                </div>
                <ChevronRight size={16} className="iptv-group-card__chevron" />
              </button>

              {visibleGroups.map((grp) => {
                const active = selectedGroup === grp.name;
                return (
                  <button
                    key={grp.name}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`iptv-group-card ${
                      active ? 'iptv-group-card--active' : ''
                    }`}
                    onClick={() => onSelectGroup(grp.name)}
                    title={grp.name}
                  >
                    <div className="iptv-group-card__icon">
                      {renderTabIcon(contentTab, 17)}
                    </div>
                    <div className="iptv-group-card__info">
                      <strong className="iptv-group-card__name">
                        {grp.name}
                      </strong>
                      <span className="iptv-group-card__count">
                        {grp.count.toLocaleString('pt-BR')}{' '}
                        {grp.count === 1 ? tabMeta.singular : tabMeta.plural}
                      </span>
                    </div>
                    <ChevronRight
                      size={16}
                      className="iptv-group-card__chevron"
                    />
                  </button>
                );
              })}
            </div>

            {visibleGroupsCount < groups.length && (
              <div className="iptv-load-more">
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={() =>
                    setGroupPagination({
                      key: paginationKey,
                      count: visibleGroupsCount + GROUPS_PAGE_SIZE,
                    })
                  }
                >
                  Mostrar mais agrupamentos (
                  {visibleGroupsCount.toLocaleString('pt-BR')} de{' '}
                  {groups.length.toLocaleString('pt-BR')})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
