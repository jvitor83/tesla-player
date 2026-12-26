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
  Heart,
  Radio,
  X,
  FolderPlus,
  Cloud,
  AlertCircle,
  CheckCircle2,
  Layers,
  ChevronRight,
  QrCode,
} from 'lucide-react';
import type {
  IptvChannel,
  IptvContentTab,
  IptvContentType,
  IptvPlaylistMeta,
} from '../types/tesla';
import {
  getIptvFavoriteKey,
  isFavoritableIptvItem,
  isXtreamSeriesCatalogItem,
  resolveIptvContentType,
} from '../services/iptv/m3uParser';
import { isPairingSupported } from '../services/workerPairing';
import { IptvQrPairingPanel } from './IptvQrPairingPanel';
import { RichText, useI18n } from '../i18n';

interface IptvChannelPanelProps {
  playlistMeta: IptvPlaylistMeta | null;
  totalChannelCount: number;
  liveCount: number;
  movieCount: number;
  seriesCount: number;
  favoritesCount: number;
  liveMatchCount: number;
  movieMatchCount: number;
  seriesMatchCount: number;
  favoritesMatchCount: number;
  isGlobalSearchActive: boolean;
  globalSearchQuery: string;
  searchResults: IptvChannel[];
  favorites: IptvChannel[];
  favoriteKeys: ReadonlySet<string>;
  currentChannelId?: string;
  selectedSeriesId?: string;
  contentTab: IptvContentTab;
  groups: Array<{ name: string; count: number }>;
  selectedGroup: string;
  isRestoringPlaylist: boolean;
  isLoadingList: boolean;
  loadProgressText: string | null;
  listNotice: string | null;
  listError: string | null;
  listErrorNeedsWorker: boolean;
  defaultUrlInput: string;
  onSelectContentTab: (tab: IptvContentTab) => void;
  onSelectGroup: (group: string) => void;
  onSelectChannel: (channel: IptvChannel) => void;
  onToggleFavorite: (channel: IptvChannel) => void;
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

function renderTabIcon(
  tab: IptvContentTab,
  size: number,
  className?: string,
  filledHeart?: boolean
) {
  if (tab === 'favorites') {
    return (
      <Heart
        size={size}
        className={className}
        fill={filledHeart ? 'currentColor' : 'none'}
      />
    );
  }
  if (tab === 'series') return <Clapperboard size={size} className={className} />;
  if (tab === 'movie') return <Film size={size} className={className} />;
  return <Tv size={size} className={className} />;
}

function renderMediaKindIcon(
  kind: IptvContentType,
  size: number,
  className?: string
) {
  if (kind === 'series') return <Clapperboard size={size} className={className} />;
  if (kind === 'movie') return <Film size={size} className={className} />;
  return <Tv size={size} className={className} />;
}

export const IptvChannelPanel: React.FC<IptvChannelPanelProps> = ({
  playlistMeta,
  totalChannelCount,
  liveCount,
  movieCount,
  seriesCount,
  favoritesCount,
  liveMatchCount,
  movieMatchCount,
  seriesMatchCount,
  favoritesMatchCount,
  isGlobalSearchActive,
  globalSearchQuery,
  searchResults,
  favorites,
  favoriteKeys,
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
  onToggleFavorite,
  onGlobalSearchChange,
  onLoadFromUrl,
  onLoadFromFile,
  onCancelLoad,
  onRefreshUrlPlaylist,
  onClearPlaylist,
  onOpenWorkerModal,
}) => {
  const { t, formatNumber } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState<string>(defaultUrlInput);
  const [showLoaderBox, setShowLoaderBox] = useState<boolean>(false);
  const [showQrLoader, setShowQrLoader] = useState<boolean>(false);
  const [failedLogos, setFailedLogos] = useState<Set<string>>(() => new Set());

  const tabCopy: Record<
    IptvContentTab,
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
      headerTitle: t('iptv.tab.live.headerTitle'),
      tabLabel: t('iptv.tab.live.label'),
      allLabel: t('iptv.tab.live.all'),
      singular: t('iptv.tab.live.singular'),
      plural: t('iptv.tab.live.plural'),
      emptyTitle: t('iptv.tab.live.emptyTitle'),
      emptyDesc: t('iptv.tab.live.emptyDesc'),
      searchEmptyTitle: t('iptv.tab.live.searchEmptyTitle'),
    },
    movie: {
      headerTitle: t('iptv.tab.movie.headerTitle'),
      tabLabel: t('iptv.tab.movie.label'),
      allLabel: t('iptv.tab.movie.all'),
      singular: t('iptv.tab.movie.singular'),
      plural: t('iptv.tab.movie.plural'),
      emptyTitle: t('iptv.tab.movie.emptyTitle'),
      emptyDesc: t('iptv.tab.movie.emptyDesc'),
      searchEmptyTitle: t('iptv.tab.movie.searchEmptyTitle'),
    },
    series: {
      headerTitle: t('iptv.tab.series.headerTitle'),
      tabLabel: t('iptv.tab.series.label'),
      allLabel: t('iptv.tab.series.all'),
      singular: t('iptv.tab.series.singular'),
      plural: t('iptv.tab.series.plural'),
      emptyTitle: t('iptv.tab.series.emptyTitle'),
      emptyDesc: t('iptv.tab.series.emptyDesc'),
      searchEmptyTitle: t('iptv.tab.series.searchEmptyTitle'),
    },
    favorites: {
      headerTitle: t('iptv.tab.favorites.headerTitle'),
      tabLabel: t('iptv.tab.favorites.label'),
      allLabel: t('iptv.tab.favorites.all'),
      singular: t('iptv.tab.favorites.singular'),
      plural: t('iptv.tab.favorites.plural'),
      emptyTitle: t('iptv.tab.favorites.emptyTitle'),
      emptyDesc: t('iptv.tab.favorites.emptyDesc'),
      searchEmptyTitle: t('iptv.tab.favorites.searchEmptyTitle'),
    },
  };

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

  const isFlatListView = isGlobalSearchActive || contentTab === 'favorites';
  const activeFlatList = isGlobalSearchActive ? searchResults : favorites;

  const activeResultIndex = useMemo(() => {
    if (!isFlatListView) return -1;
    return activeFlatList.findIndex((ch) =>
      isXtreamSeriesCatalogItem(ch)
        ? Boolean(ch.seriesId && selectedSeriesId === ch.seriesId)
        : Boolean(currentChannelId && currentChannelId === ch.id)
    );
  }, [activeFlatList, currentChannelId, isFlatListView, selectedSeriesId]);

  const minVisibleResults =
    activeResultIndex >= 0
      ? Math.max(RESULTS_PAGE_SIZE, activeResultIndex + 20)
      : RESULTS_PAGE_SIZE;

  const [resultsPagination, setResultsPagination] = useState<{
    key: string;
    count: number;
  }>({ key: paginationKey, count: RESULTS_PAGE_SIZE });
  const visibleResultsCount =
    resultsPagination.key === paginationKey
      ? Math.max(resultsPagination.count, minVisibleResults)
      : minVisibleResults;

  const tabMeta = tabCopy[contentTab];
  const activeTabItemCount =
    contentTab === 'favorites'
      ? favoritesCount
      : contentTab === 'series'
      ? seriesCount
      : contentTab === 'movie'
      ? movieCount
      : liveCount;

  const totalMatches =
    totalChannelCount > 0
      ? liveMatchCount + movieMatchCount + seriesMatchCount
      : favoritesMatchCount;

  const tabsConfig: Array<{
    id: IptvContentTab;
    domId: string;
    label: string;
    total: number;
    matched: number;
  }> = [
    {
      id: 'live',
      domId: 'btn-iptv-tab-live',
      label: t('iptv.tab.live.label'),
      total: liveCount,
      matched: liveMatchCount,
    },
    {
      id: 'movie',
      domId: 'btn-iptv-tab-movie',
      label: t('iptv.tab.movie.label'),
      total: movieCount,
      matched: movieMatchCount,
    },
    {
      id: 'series',
      domId: 'btn-iptv-tab-series',
      label: t('iptv.tab.series.label'),
      total: seriesCount,
      matched: seriesMatchCount,
    },
    {
      id: 'favorites',
      domId: 'btn-iptv-tab-favorites',
      label: t('iptv.tab.favorites.label'),
      total: favoritesCount,
      matched: favoritesMatchCount,
    },
  ];

  const otherTabsWithMatches = tabsConfig.filter(
    (tab) => tab.id !== contentTab && tab.matched > 0
  );

  const hasAnyIptvContent = totalChannelCount > 0 || favoritesCount > 0;
  const isLoaderVisible =
    showLoaderBox || (!hasAnyIptvContent && !isRestoringPlaylist);

  const visibleGroups = useMemo(
    () => groups.slice(0, visibleGroupsCount),
    [groups, visibleGroupsCount]
  );

  const visibleFlatListItems = useMemo(
    () => activeFlatList.slice(0, visibleResultsCount),
    [activeFlatList, visibleResultsCount]
  );

  const loadPlaylistUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    setShowQrLoader(false);
    const ok = await onLoadFromUrl(trimmed);
    if (ok) {
      setShowLoaderBox(false);
      setGroupPagination({ key: paginationKey, count: GROUPS_PAGE_SIZE });
    }
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await loadPlaylistUrl(urlInput);
  };

  const handleReceivedQrUrl = (playlistUrl: string) => {
    setUrlInput(playlistUrl);
    void loadPlaylistUrl(playlistUrl);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setShowQrLoader(false);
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

  const renderFlatItemRows = (
    items: IptvChannel[],
    listDomId: string,
    showTypePrefix: boolean
  ) => (
    <>
      <div id={listDomId} className="iptv-search-results-list" role="list">
        {items.map((ch, idx) => {
          const isSeriesCatalog = isXtreamSeriesCatalogItem(ch);
          const itemKind = resolveIptvContentType(ch);
          const isActive = isSeriesCatalog
            ? Boolean(ch.seriesId && selectedSeriesId === ch.seriesId)
            : currentChannelId === ch.id;
          const showLogo = Boolean(ch.logo && !failedLogos.has(ch.id));
          const canFavorite = isFavoritableIptvItem(ch);
          const favKey = canFavorite ? getIptvFavoriteKey(ch) : '';
          const isFav = Boolean(favKey && favoriteKeys.has(favKey));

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
                    renderMediaKindIcon(
                      itemKind,
                      15,
                      'iptv-channel-row__logo-fallback'
                    )
                  )}
                </div>
                <div className="iptv-drawer-row__info">
                  <strong>{ch.name}</strong>
                  <small>
                    {showTypePrefix ? `${kindLabel} · ` : ''}
                    {ch.group}
                    {isSeriesCatalog
                      ? ch.rating
                        ? ` · ★ ${ch.rating}`
                        : !showTypePrefix
                        ? t('iptv.panel.seriesMetaFallback')
                        : ''
                      : ch.streamKind !== 'unknown'
                      ? ` · ${ch.streamKind.toUpperCase()}`
                      : ''}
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
                      {itemKind === 'live' ? (
                        <Radio size={11} />
                      ) : (
                        renderMediaKindIcon(itemKind, 11)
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
                  <Heart size={15} fill={isFav ? 'currentColor' : 'none'} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {visibleResultsCount < activeFlatList.length && (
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
            {t('iptv.panel.showMoreResults', {
              visible: formatNumber(visibleResultsCount),
              total: formatNumber(activeFlatList.length),
            })}
          </button>
        </div>
      )}
    </>
  );

  return (
    <section
      id="tesla-iptv-groups-panel"
      className="iptv-panel"
      aria-label={t('iptv.panel.ariaLabel')}
    >
      {/* Top Header Bar */}
      <header className="iptv-panel__header">
        <div className="iptv-panel__heading">
          <div className="iptv-panel__title-row">
            {renderTabIcon(
              contentTab,
              18,
              'iptv-panel__title-icon',
              contentTab === 'favorites'
            )}
            <h1>{tabMeta.headerTitle}</h1>
            {(playlistMeta || contentTab === 'favorites') && (
              <span className="iptv-panel__count-badge">
                {isGlobalSearchActive ? (
                  <>
                    {formatNumber(totalMatches)}{' '}
                    {totalMatches === 1
                      ? t('iptv.panel.resultSingular')
                      : t('iptv.panel.resultPlural')}
                  </>
                ) : contentTab === 'favorites' ? (
                  <>
                    {formatNumber(favoritesCount)}{' '}
                    {favoritesCount === 1 ? tabMeta.singular : tabMeta.plural}
                  </>
                ) : (
                  t('iptv.panel.groupsAndItems', {
                    groups: formatNumber(groups.length),
                    items: formatNumber(activeTabItemCount),
                    unit:
                      activeTabItemCount === 1
                        ? tabMeta.singular
                        : tabMeta.plural,
                  })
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
            onClick={() => {
              setShowLoaderBox((v) => {
                if (v) setShowQrLoader(false);
                return !v;
              });
            }}
          >
            <FolderPlus size={14} />
            <span>{t('iptv.panel.loadListBtn')}</span>
          </button>

          {playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl && (
            <button
              id="btn-iptv-refresh-list"
              type="button"
              className="touch-pill-btn"
              disabled={isLoadingList}
              onClick={() => void onRefreshUrlPlaylist()}
              title={t('iptv.panel.refreshTooltip')}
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
              title={t('iptv.panel.clearTooltip')}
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
                placeholder={t('iptv.panel.urlPlaceholder')}
                className="iptv-loader-card__input"
                disabled={isLoadingList}
              />
              {urlInput && !isLoadingList && (
                <button
                  type="button"
                  className="iptv-loader-card__clear-input"
                  onClick={() => setUrlInput('')}
                  aria-label={t('iptv.panel.clearUrlAria')}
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
                <span>{t('app.cancel')}</span>
              </button>
            ) : (
              <button
                id="btn-iptv-load-url"
                type="submit"
                className="touch-pill-btn touch-pill-btn--primary iptv-loader-card__submit"
                disabled={!urlInput.trim()}
              >
                <span>{t('iptv.panel.loadUrlBtn')}</span>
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
              <span>{t('iptv.panel.uploadFileBtn')}</span>
            </button>

            {isPairingSupported() && (
              <button
                id="btn-iptv-qr-url"
                type="button"
                className={`touch-pill-btn iptv-loader-card__upload-btn${
                  showQrLoader ? ' touch-pill-btn--primary' : ''
                }`}
                disabled={isLoadingList}
                onClick={() => setShowQrLoader((open) => !open)}
              >
                <QrCode size={14} />
                <span>{t('iptv.panel.loadQrBtn')}</span>
              </button>
            )}
          </div>

          {showQrLoader && !isLoadingList && (
            <IptvQrPairingPanel
              onReceivedUrl={handleReceivedQrUrl}
              onCancel={() => setShowQrLoader(false)}
            />
          )}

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
                  <span>{t('iptv.panel.configureWorkerBtn')}</span>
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

      {/* Global Search Bar (above Channels | Movies | Series | Favorites tabs) */}
      {hasAnyIptvContent && (
        <div className="iptv-filters">
          <div className="iptv-search-bar">
            <Search size={15} className="iptv-search-bar__icon" />
            <input
              ref={searchInputRef}
              id="iptv-global-search"
              type="text"
              value={globalSearchQuery}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder={t('iptv.panel.globalSearchPlaceholder')}
              aria-label={t('iptv.panel.globalSearchAria')}
              className="iptv-search-bar__input"
            />
            {globalSearchQuery && (
              <button
                id="btn-iptv-clear-global-search"
                type="button"
                className="iptv-search-bar__clear"
                onClick={handleClearGlobalSearch}
                aria-label={t('iptv.panel.clearSearchAria')}
                title={t('iptv.panel.clearSearchAria')}
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4 Primary Tabs: Channels | Movies | Series | Favorites */}
      {hasAnyIptvContent && (
        <div
          id="iptv-content-tabs"
          className="iptv-content-tabs"
          role="tablist"
          aria-label={t('iptv.panel.tabsAria')}
        >
          {tabsConfig.map((tab) => {
            const isActive = contentTab === tab.id;
            const displayedCount = isGlobalSearchActive
              ? tab.matched
              : tab.total;
            const isFilledFavHeart =
              tab.id === 'favorites' && (isActive || tab.total > 0);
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
                {renderTabIcon(
                  tab.id,
                  15,
                  isFilledFavHeart
                    ? 'iptv-content-tab__heart--filled'
                    : undefined,
                  isFilledFavHeart
                )}
                <span className="iptv-content-tab__label">{tab.label}</span>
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
                      ? t('iptv.panel.tabMatchesTitle', {
                          count: formatNumber(displayedCount),
                          label: tab.label,
                        })
                      : t('iptv.panel.tabTotalTitle', {
                          count: formatNumber(tab.total),
                          label: tab.label,
                        })
                  }
                >
                  {formatNumber(displayedCount)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Results List (global search), Favorites Flat List, OR Groups Grid */}
      <div
        className="iptv-groups-scroll"
        role={isFlatListView ? 'region' : 'tablist'}
        aria-label={
          isGlobalSearchActive
            ? t('iptv.panel.searchResultsAria', { label: tabMeta.tabLabel })
            : contentTab === 'favorites'
            ? t('iptv.panel.favoritesListAria')
            : t('iptv.panel.categoriesAria', { label: tabMeta.tabLabel })
        }
      >
        {totalChannelCount === 0 && isRestoringPlaylist ? (
          <div className="iptv-empty-state">
            <RefreshCw size={28} className="spin-icon" />
            <h3>{t('iptv.panel.restoringTitle')}</h3>
            <p>{loadProgressText || t('iptv.panel.restoringDesc')}</p>
          </div>
        ) : !hasAnyIptvContent ? (
          <div className="iptv-empty-state">
            <Tv size={36} />
            <h3>{t('iptv.panel.emptyTitle')}</h3>
            <p>
              <RichText text={t('iptv.panel.emptyDesc')} />
            </p>
          </div>
        ) : isGlobalSearchActive ? (
          searchResults.length === 0 ? (
            <div className="iptv-empty-state">
              <Search size={28} />
              <h3>{tabMeta.searchEmptyTitle}</h3>
              <p>
                <RichText
                  text={t('iptv.panel.noSearchResults', {
                    tab: tabMeta.tabLabel,
                    query: globalSearchQuery.trim(),
                  })}
                />
              </p>
              <div className="iptv-empty-state__actions">
                {otherTabsWithMatches.map((other) => (
                  <button
                    key={other.id}
                    type="button"
                    className="touch-pill-btn touch-pill-btn--primary"
                    onClick={() => onSelectContentTab(other.id)}
                  >
                    {renderTabIcon(
                      other.id,
                      14,
                      undefined,
                      other.id === 'favorites'
                    )}
                    <span>
                      {t('iptv.panel.seeOtherMatches', {
                        count: formatNumber(other.matched),
                        label: other.label,
                      })}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  className="touch-pill-btn"
                  onClick={handleClearGlobalSearch}
                >
                  <X size={14} />
                  <span>{t('iptv.panel.clearSearchBtn')}</span>
                </button>
              </div>
            </div>
          ) : (
            renderFlatItemRows(
              visibleFlatListItems,
              'iptv-global-search-results',
              contentTab === 'favorites'
            )
          )
        ) : contentTab === 'favorites' ? (
          favorites.length === 0 ? (
            <div className="iptv-empty-state">
              <Heart size={32} />
              <h3>{tabMeta.emptyTitle}</h3>
              <p>{tabMeta.emptyDesc}</p>
            </div>
          ) : (
            renderFlatItemRows(
              visibleFlatListItems,
              'iptv-favorites-list',
              true
            )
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
                    <span>{t('iptv.panel.refreshListBtn')}</span>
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
                    {formatNumber(activeTabItemCount)}{' '}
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
                        {formatNumber(grp.count)}{' '}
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
                  {t('iptv.panel.showMoreGroups', {
                    visible: formatNumber(visibleGroupsCount),
                    total: formatNumber(groups.length),
                  })}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
