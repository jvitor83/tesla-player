import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  IptvChannel,
  IptvContentTab,
  IptvContentType,
  IptvPlaylistMeta,
  IptvSeriesSeason,
} from '../types/tesla';
import {
  getIptvFavoriteKey,
  isFavoritableIptvItem,
  isXtreamSeriesCatalogItem,
  parseM3uPlaylist,
  parseM3uStream,
  resolveIptvContentType,
} from '../services/iptv/m3uParser';
import {
  fetchXtreamChannels,
  fetchXtreamSeriesSeasons,
  parseXtreamGetUrl,
  type XtreamCredentials,
} from '../services/iptv/xtreamLoader';
import {
  clearStoredIptvPlaylist,
  loadIptvFavorites,
  loadLastActiveIptvSource,
  loadLastIptvChannel,
  loadLastIptvChannelId,
  loadLastIptvChannelSearch,
  loadLastIptvContentTab,
  loadLastIptvGlobalSearch,
  loadLastIptvGroup,
  loadLastIptvPlaylistUrl,
  loadLastIptvSelectedSeries,
  loadStoredIptvPlaylist,
  saveIptvFavorites,
  saveLastIptvChannel,
  saveLastIptvChannelSearch,
  saveLastIptvContentTab,
  saveLastIptvGlobalSearch,
  saveLastIptvGroup,
  saveLastIptvSelectedSeries,
  saveStoredIptvPlaylist,
} from '../services/iptv/iptvStorage';
import { iptvFetch, IptvTransportError } from '../services/iptv/iptvTransport';
import { IptvPlayerDeck, type IptvPlayerDeckHandle } from './IptvPlayerDeck';
import { IptvChannelPanel } from './IptvChannelPanel';
import {
  formatLocaleDecimal,
  formatLocaleNumber,
  t as trGlobal,
  useI18n,
} from '../i18n';

interface IptvModuleViewProps {
  isViewportMaximized: boolean;
  workerConfigVersion: number;
  onToggleViewportMaximize: () => void;
  onSetViewportMaximized: (maximized: boolean) => void;
  onOpenWorkerSettings: () => void;
}

function derivePlaylistNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last && last.toLowerCase() !== 'get.php') {
      return decodeURIComponent(last);
    }
    return parsed.hostname;
  } catch {
    return trGlobal('iptv.fallbackPlaylistUrl');
  }
}

function formatMb(bytes: number): string {
  return formatLocaleDecimal(bytes / (1024 * 1024), 1);
}

function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function findMatchingChannel(
  list: IptvChannel[],
  targetId?: string,
  targetUrl?: string
): IptvChannel | null {
  if (targetId) {
    const byId = list.find((c) => c.id === targetId && Boolean(c.url));
    if (byId) return byId;
  }
  if (targetUrl) {
    const byUrl = list.find((c) => c.url === targetUrl);
    if (byUrl) return byUrl;
  }
  return null;
}

export const IptvModuleView: React.FC<IptvModuleViewProps> = ({
  isViewportMaximized,
  workerConfigVersion,
  onToggleViewportMaximize,
  onSetViewportMaximized,
  onOpenWorkerSettings,
}) => {
  const { language, t } = useI18n();
  const deckRef = useRef<IptvPlayerDeckHandle | null>(null);
  const [playlistMeta, setPlaylistMeta] = useState<IptvPlaylistMeta | null>(
    null
  );
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<IptvChannel[]>(() =>
    loadIptvFavorites()
  );
  const [currentChannel, setCurrentChannel] = useState<IptvChannel | null>(() => {
    const saved = loadLastIptvChannel();
    return saved && saved.url ? saved : null;
  });
  const [playRequestNonce, setPlayRequestNonce] = useState<number>(0);
  const [contentTab, setContentTab] = useState<IptvContentTab>(() => {
    const savedTab = loadLastIptvContentTab();
    if (savedTab === 'favorites') {
      if (loadIptvFavorites().length > 0) return 'favorites';
    } else if (savedTab) {
      return savedTab;
    }
    const lastCh = loadLastIptvChannel();
    return lastCh ? resolveIptvContentType(lastCh) : 'live';
  });
  const [selectedGroupByTab, setSelectedGroupByTab] = useState<{
    live: string;
    movie: string;
    series: string;
    favorites: string;
  }>(() => {
    const savedTab = loadLastIptvContentTab();
    const lastCh = loadLastIptvChannel();
    const initialTab: IptvContentTab =
      savedTab || (lastCh ? resolveIptvContentType(lastCh) : 'live');
    const initialGroup = loadLastIptvGroup() || lastCh?.group || 'ALL';
    return {
      live: initialTab === 'live' ? initialGroup : 'ALL',
      movie: initialTab === 'movie' ? initialGroup : 'ALL',
      series: initialTab === 'series' ? initialGroup : 'ALL',
      favorites: 'ALL',
    };
  });
  const selectedGroup = selectedGroupByTab[contentTab];
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>(() =>
    loadLastIptvGlobalSearch()
  );
  const deferredGlobalSearch = useDeferredValue(globalSearchQuery);
  const [channelSearchQuery, setChannelSearchQuery] = useState<string>(() =>
    loadLastIptvChannelSearch()
  );
  const deferredChannelSearch = useDeferredValue(channelSearchQuery);
  const [showChannelDrawer, setShowChannelDrawer] = useState<boolean>(true);

  // On-demand Xtream Series drill-down state (Seasons & Episodes)
  const [selectedSeries, setSelectedSeries] = useState<IptvChannel | null>(
    () => loadLastIptvSelectedSeries()?.series ?? null
  );
  const [seriesSeasons, setSeriesSeasons] = useState<IptvSeriesSeason[]>([]);
  const [selectedSeasonNumber, setSelectedSeasonNumber] = useState<number>(
    () => loadLastIptvSelectedSeries()?.seasonNumber ?? 1
  );
  const [isLoadingSeries, setIsLoadingSeries] = useState<boolean>(() =>
    Boolean(loadLastIptvSelectedSeries()?.series?.seriesId)
  );
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const seriesCacheRef = useRef<Map<string, IptvSeriesSeason[]>>(new Map());
  const seriesAbortRef = useRef<AbortController | null>(null);

  const [isRestoringPlaylist, setIsRestoringPlaylist] = useState<boolean>(true);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(false);
  const [loadProgressText, setLoadProgressText] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listErrorNeedsWorker, setListErrorNeedsWorker] =
    useState<boolean>(false);
  const [defaultUrlInput] = useState<string>(() => loadLastIptvPlaylistUrl());

  const loadAbortRef = useRef<AbortController | null>(null);
  const favoriteItemsRef = useRef<IptvChannel[]>(favoriteItems);
  const currentChannelRef = useRef<IptvChannel | null>(currentChannel);
  const contentTabRef = useRef<IptvContentTab>(contentTab);
  const selectedGroupByTabRef = useRef(selectedGroupByTab);
  const selectedSeriesRef = useRef<IptvChannel | null>(selectedSeries);
  const seriesSeasonsRef = useRef<IptvSeriesSeason[]>(seriesSeasons);
  const selectedSeasonNumberRef = useRef<number>(selectedSeasonNumber);
  const channelSearchQueryRef = useRef<string>(channelSearchQuery);
  const playableDrawerItemsRef = useRef<IptvChannel[]>([]);
  const activeQueueSnapshotRef = useRef<IptvChannel[]>([]);

  useEffect(() => {
    favoriteItemsRef.current = favoriteItems;
  }, [favoriteItems]);

  useEffect(() => {
    currentChannelRef.current = currentChannel;
  }, [currentChannel]);

  useEffect(() => {
    contentTabRef.current = contentTab;
  }, [contentTab]);

  useEffect(() => {
    selectedGroupByTabRef.current = selectedGroupByTab;
  }, [selectedGroupByTab]);

  useEffect(() => {
    selectedSeriesRef.current = selectedSeries;
  }, [selectedSeries]);

  useEffect(() => {
    seriesSeasonsRef.current = seriesSeasons;
  }, [seriesSeasons]);

  useEffect(() => {
    selectedSeasonNumberRef.current = selectedSeasonNumber;
  }, [selectedSeasonNumber]);

  useEffect(() => {
    channelSearchQueryRef.current = channelSearchQuery;
  }, [channelSearchQuery]);

  // Cancel any in-flight playlist/series download on unmount
  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
      seriesAbortRef.current?.abort();
    };
  }, []);

  // Reopen channel drawer when exiting maximized mode via Escape
  useEffect(() => {
    if (!isViewportMaximized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowChannelDrawer(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewportMaximized]);

  const playlistSourceType = playlistMeta?.sourceType;
  const playlistSourceUrl = playlistMeta?.sourceUrl;
  const activeXtreamCreds = useMemo(() => {
    if (playlistSourceType === 'url' && playlistSourceUrl) {
      return parseXtreamGetUrl(playlistSourceUrl);
    }
    return null;
  }, [playlistSourceType, playlistSourceUrl]);

  const {
    liveChannels,
    movieChannels,
    seriesChannels,
    indexedLive,
    indexedMovie,
    indexedSeries,
  } = useMemo(() => {
    const live: IptvChannel[] = [];
    const movies: IptvChannel[] = [];
    const series: IptvChannel[] = [];
    const idxLive: Array<{ channel: IptvChannel; searchKey: string }> = [];
    const idxMovie: Array<{ channel: IptvChannel; searchKey: string }> = [];
    const idxSeries: Array<{ channel: IptvChannel; searchKey: string }> = [];

    for (const ch of channels) {
      const searchKey = normalizeSearchText(`${ch.name} ${ch.group}`);
      const kind = resolveIptvContentType(ch);
      if (kind === 'series') {
        series.push(ch);
        idxSeries.push({ channel: ch, searchKey });
      } else if (kind === 'movie') {
        movies.push(ch);
        idxMovie.push({ channel: ch, searchKey });
      } else {
        live.push(ch);
        idxLive.push({ channel: ch, searchKey });
      }
    }
    return {
      liveChannels: live,
      movieChannels: movies,
      seriesChannels: series,
      indexedLive: idxLive,
      indexedMovie: idxMovie,
      indexedSeries: idxSeries,
    };
  }, [channels]);

  const channelByFavoriteKey = useMemo(() => {
    const map = new Map<string, IptvChannel>();
    for (const ch of channels) {
      if (!isFavoritableIptvItem(ch)) continue;
      const key = getIptvFavoriteKey(ch);
      if (key && !map.has(key)) {
        map.set(key, ch);
      }
    }
    return map;
  }, [channels]);

  const resolvedFavorites = useMemo(() => {
    const list: IptvChannel[] = [];
    const seen = new Set<string>();
    for (const fav of favoriteItems) {
      if (!isFavoritableIptvItem(fav)) continue;
      const key = getIptvFavoriteKey(fav);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(channelByFavoriteKey.get(key) ?? fav);
    }
    return list;
  }, [channelByFavoriteKey, favoriteItems]);

  const favoriteKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const fav of resolvedFavorites) {
      const key = getIptvFavoriteKey(fav);
      if (key) keys.add(key);
    }
    return keys;
  }, [resolvedFavorites]);

  const indexedFavorites = useMemo(
    () =>
      resolvedFavorites.map((channel) => ({
        channel,
        searchKey: normalizeSearchText(`${channel.name} ${channel.group}`),
      })),
    [resolvedFavorites]
  );

  const normalizedGlobalQuery = useMemo(
    () => normalizeSearchText(deferredGlobalSearch.trim()),
    [deferredGlobalSearch]
  );
  const isGlobalSearchActive = normalizedGlobalQuery.length > 0;

  const liveSearchResults = useMemo(() => {
    if (!isGlobalSearchActive) return liveChannels;
    const tokens = normalizedGlobalQuery.split(/\s+/).filter(Boolean);
    const matches: IptvChannel[] = [];
    for (const item of indexedLive) {
      if (tokens.every((token) => item.searchKey.includes(token))) {
        matches.push(item.channel);
      }
    }
    return matches;
  }, [indexedLive, isGlobalSearchActive, liveChannels, normalizedGlobalQuery]);

  const movieSearchResults = useMemo(() => {
    if (!isGlobalSearchActive) return movieChannels;
    const tokens = normalizedGlobalQuery.split(/\s+/).filter(Boolean);
    const matches: IptvChannel[] = [];
    for (const item of indexedMovie) {
      if (tokens.every((token) => item.searchKey.includes(token))) {
        matches.push(item.channel);
      }
    }
    return matches;
  }, [indexedMovie, isGlobalSearchActive, movieChannels, normalizedGlobalQuery]);

  const seriesSearchResults = useMemo(() => {
    if (!isGlobalSearchActive) return seriesChannels;
    const tokens = normalizedGlobalQuery.split(/\s+/).filter(Boolean);
    const matches: IptvChannel[] = [];
    for (const item of indexedSeries) {
      if (tokens.every((token) => item.searchKey.includes(token))) {
        matches.push(item.channel);
      }
    }
    return matches;
  }, [
    indexedSeries,
    isGlobalSearchActive,
    normalizedGlobalQuery,
    seriesChannels,
  ]);

  const favoritesSearchResults = useMemo(() => {
    if (!isGlobalSearchActive) return resolvedFavorites;
    const tokens = normalizedGlobalQuery.split(/\s+/).filter(Boolean);
    const matches: IptvChannel[] = [];
    for (const item of indexedFavorites) {
      if (tokens.every((token) => item.searchKey.includes(token))) {
        matches.push(item.channel);
      }
    }
    return matches;
  }, [
    indexedFavorites,
    isGlobalSearchActive,
    normalizedGlobalQuery,
    resolvedFavorites,
  ]);

  const channelsInActiveTab =
    contentTab === 'favorites'
      ? resolvedFavorites
      : contentTab === 'series'
      ? seriesChannels
      : contentTab === 'movie'
      ? movieChannels
      : liveChannels;

  const activeSearchResults =
    contentTab === 'favorites'
      ? favoritesSearchResults
      : contentTab === 'series'
      ? seriesSearchResults
      : contentTab === 'movie'
      ? movieSearchResults
      : liveSearchResults;

  const groups = useMemo(() => {
    if (contentTab === 'favorites') return [];
    const counts = new Map<string, number>();
    for (const ch of channelsInActiveTab) {
      counts.set(ch.group, (counts.get(ch.group) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, language));
  }, [channelsInActiveTab, contentTab, language]);

  const activeSeasonEpisodes = useMemo(() => {
    if (!selectedSeries || seriesSeasons.length === 0) return [];
    const activeSeason =
      seriesSeasons.find((s) => s.seasonNumber === selectedSeasonNumber) ||
      seriesSeasons[0];
    return activeSeason ? activeSeason.episodes : [];
  }, [selectedSeasonNumber, selectedSeries, seriesSeasons]);

  const channelsInSelectedGroup = useMemo(() => {
    const baseList = selectedSeries
      ? activeSeasonEpisodes
      : isGlobalSearchActive
      ? activeSearchResults
      : contentTab === 'favorites' || selectedGroup === 'ALL'
      ? channelsInActiveTab
      : channelsInActiveTab.filter((ch) => ch.group === selectedGroup);

    const q = normalizeSearchText(deferredChannelSearch.trim());
    if (!q) return baseList;
    return baseList.filter((ch) =>
      normalizeSearchText(`${ch.name} ${ch.group}`).includes(q)
    );
  }, [
    activeSearchResults,
    activeSeasonEpisodes,
    channelsInActiveTab,
    contentTab,
    deferredChannelSearch,
    isGlobalSearchActive,
    selectedGroup,
    selectedSeries,
  ]);

  const activeChannelIndex = useMemo(() => {
    if (!currentChannel) return -1;
    return channelsInSelectedGroup.findIndex((c) => c.id === currentChannel.id);
  }, [currentChannel, channelsInSelectedGroup]);

  const selectedGroupLabel = selectedSeries
    ? selectedSeries.name
    : isGlobalSearchActive
    ? t('iptv.status.searchGroupLabel', { query: deferredGlobalSearch.trim() })
    : contentTab === 'favorites'
    ? t('iptv.tab.favorites.all')
    : selectedGroup === 'ALL'
    ? contentTab === 'series'
      ? t('iptv.tab.series.all')
      : contentTab === 'movie'
      ? t('iptv.tab.movie.all')
      : t('iptv.tab.live.all')
    : selectedGroup;

  // Resolves current playback item to a favoritable target (live channel, movie, or parent series — never an episode)
  const currentFavoriteTarget = useMemo<IptvChannel | null>(() => {
    if (!currentChannel) return null;
    if (isFavoritableIptvItem(currentChannel)) {
      const key = getIptvFavoriteKey(currentChannel);
      return (key && channelByFavoriteKey.get(key)) || currentChannel;
    }
    if (currentChannel.seriesId) {
      if (
        selectedSeries &&
        selectedSeries.seriesId === currentChannel.seriesId &&
        isFavoritableIptvItem(selectedSeries)
      ) {
        return selectedSeries;
      }
      const catalogSeries = seriesChannels.find(
        (s) =>
          s.seriesId === currentChannel.seriesId &&
          isXtreamSeriesCatalogItem(s)
      );
      if (catalogSeries) return catalogSeries;
      const savedFavSeries = resolvedFavorites.find(
        (s) =>
          s.seriesId === currentChannel.seriesId &&
          isXtreamSeriesCatalogItem(s)
      );
      if (savedFavSeries) return savedFavSeries;
      if (currentChannel.seriesName) {
        return {
          id: `xt-series-${currentChannel.seriesId}-0`,
          name: currentChannel.seriesName,
          url: '',
          group: currentChannel.group,
          logo: currentChannel.logo,
          streamKind: 'unknown',
          contentType: 'series',
          seriesId: currentChannel.seriesId,
        };
      }
    }
    return null;
  }, [
    channelByFavoriteKey,
    currentChannel,
    resolvedFavorites,
    selectedSeries,
    seriesChannels,
  ]);

  const handleToggleFavorite = useCallback(
    (item: IptvChannel) => {
      if (!isFavoritableIptvItem(item)) return;
      const targetKey = getIptvFavoriteKey(item);
      if (!targetKey) return;

      const latestItem = channelByFavoriteKey.get(targetKey) ?? item;
      setFavoriteItems((prev) => {
        const exists = prev.some(
          (entry) => getIptvFavoriteKey(entry) === targetKey
        );
        const next = exists
          ? prev.filter((entry) => getIptvFavoriteKey(entry) !== targetKey)
          : [...prev, latestItem];
        favoriteItemsRef.current = next;
        saveIptvFavorites(next);
        return next;
      });
    },
    [channelByFavoriteKey]
  );

  const handleGlobalSearchChange = useCallback((query: string) => {
    setGlobalSearchQuery(query);
    saveLastIptvGlobalSearch(query);
  }, []);

  const handleChannelSearchChange = useCallback((query: string) => {
    setChannelSearchQuery(query);
    channelSearchQueryRef.current = query;
    saveLastIptvChannelSearch(query);
  }, []);

  const handleSelectSeason = useCallback((seasonNumber: number) => {
    setSelectedSeasonNumber(seasonNumber);
    selectedSeasonNumberRef.current = seasonNumber;
    if (selectedSeriesRef.current) {
      saveLastIptvSelectedSeries({
        series: selectedSeriesRef.current,
        seasonNumber,
      });
    }
  }, []);

  const closeSelectedSeries = useCallback(() => {
    seriesAbortRef.current?.abort();
    seriesAbortRef.current = null;
    setSelectedSeries(null);
    selectedSeriesRef.current = null;
    setSeriesSeasons([]);
    seriesSeasonsRef.current = [];
    setSeriesError(null);
    setIsLoadingSeries(false);
    saveLastIptvSelectedSeries(null);
  }, []);

  const openSeriesEpisodes = useCallback(
    async (
      series: IptvChannel,
      options?: {
        forceReload?: boolean;
        preferredSeasonNumber?: number;
        preserveChannelSearch?: boolean;
        credsOverride?: XtreamCredentials | null;
      }
    ) => {
      const forceReload = Boolean(options?.forceReload);
      const preferredSeason = options?.preferredSeasonNumber;
      const preserveChannelSearch = Boolean(options?.preserveChannelSearch);

      seriesAbortRef.current?.abort();
      setSelectedSeries(series);
      selectedSeriesRef.current = series;
      setSeriesError(null);
      if (!preserveChannelSearch) {
        setChannelSearchQuery('');
        channelSearchQueryRef.current = '';
        saveLastIptvChannelSearch('');
      }
      setShowChannelDrawer(true);

      const seriesId = series.seriesId;
      if (!seriesId) {
        setSeriesSeasons([]);
        seriesSeasonsRef.current = [];
        setIsLoadingSeries(false);
        saveLastIptvSelectedSeries(null);
        return;
      }

      if (!forceReload) {
        const cached = seriesCacheRef.current.get(seriesId);
        if (cached && cached.length > 0) {
          const resolvedSeason =
            preferredSeason !== undefined &&
            cached.some((s) => s.seasonNumber === preferredSeason)
              ? preferredSeason
              : cached[0].seasonNumber;
          setSeriesSeasons(cached);
          seriesSeasonsRef.current = cached;
          setSelectedSeasonNumber(resolvedSeason);
          selectedSeasonNumberRef.current = resolvedSeason;
          setIsLoadingSeries(false);
          saveLastIptvSelectedSeries({
            series,
            seasonNumber: resolvedSeason,
          });
          return;
        }
      }

      const creds =
        options?.credsOverride !== undefined
          ? options.credsOverride
          : activeXtreamCreds;
      if (!creds) {
        setSeriesSeasons([]);
        seriesSeasonsRef.current = [];
        setIsLoadingSeries(false);
        setSeriesError(t('iptv.status.xtreamNoCreds'));
        return;
      }

      saveLastIptvSelectedSeries({
        series,
        seasonNumber: preferredSeason ?? 1,
      });

      const controller = new AbortController();
      seriesAbortRef.current = controller;
      setSeriesSeasons([]);
      seriesSeasonsRef.current = [];
      setIsLoadingSeries(true);

      try {
        const seasons = await fetchXtreamSeriesSeasons(
          creds,
          series,
          controller.signal
        );
        if (controller.signal.aborted) return;
        if (seasons.length === 0) {
          setSeriesSeasons([]);
          seriesSeasonsRef.current = [];
          setSeriesError(t('iptv.status.seriesNoEpisodes'));
        } else {
          const resolvedSeason =
            preferredSeason !== undefined &&
            seasons.some((s) => s.seasonNumber === preferredSeason)
              ? preferredSeason
              : seasons[0].seasonNumber;
          seriesCacheRef.current.set(seriesId, seasons);
          setSeriesSeasons(seasons);
          seriesSeasonsRef.current = seasons;
          setSelectedSeasonNumber(resolvedSeason);
          selectedSeasonNumberRef.current = resolvedSeason;
          saveLastIptvSelectedSeries({
            series,
            seasonNumber: resolvedSeason,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setSeriesError(
          err instanceof Error ? err.message : t('iptv.status.seriesLoadFailed')
        );
      } finally {
        if (seriesAbortRef.current === controller) {
          seriesAbortRef.current = null;
        }
        if (!controller.signal.aborted) {
          setIsLoadingSeries(false);
        }
      }
    },
    [activeXtreamCreds, t]
  );

  const openSeriesEpisodesRef = useRef(openSeriesEpisodes);
  useEffect(() => {
    openSeriesEpisodesRef.current = openSeriesEpisodes;
  }, [openSeriesEpisodes]);

  const handleSelectContentTab = useCallback(
    (nextTab: IptvContentTab) => {
      closeSelectedSeries();
      setContentTab(nextTab);
      saveLastIptvContentTab(nextTab);
      saveLastIptvGroup(selectedGroupByTabRef.current[nextTab] || 'ALL');
      setChannelSearchQuery('');
      channelSearchQueryRef.current = '';
      saveLastIptvChannelSearch('');
      setShowChannelDrawer(true);
    },
    [closeSelectedSeries]
  );

  const handleSelectGroup = useCallback(
    (group: string) => {
      closeSelectedSeries();
      const activeTab = contentTabRef.current;
      setSelectedGroupByTab((prev) => ({ ...prev, [activeTab]: group }));
      saveLastIptvGroup(group);
      setChannelSearchQuery('');
      channelSearchQueryRef.current = '';
      saveLastIptvChannelSearch('');
      setShowChannelDrawer(true);
    },
    [closeSelectedSeries]
  );

  const playableDrawerItems = useMemo(
    () => channelsInSelectedGroup.filter((c) => !isXtreamSeriesCatalogItem(c)),
    [channelsInSelectedGroup]
  );

  useEffect(() => {
    playableDrawerItemsRef.current = playableDrawerItems;
    if (
      currentChannel &&
      playableDrawerItems.some((c) => c.id === currentChannel.id)
    ) {
      activeQueueSnapshotRef.current = playableDrawerItems;
    }
  }, [currentChannel, playableDrawerItems]);

  const totalSeriesEpisodesCount = useMemo(
    () =>
      selectedSeries
        ? seriesSeasons.reduce((sum, s) => sum + s.episodes.length, 0)
        : 0,
    [selectedSeries, seriesSeasons]
  );
  const canNavigateQueue =
    playableDrawerItems.length > 1 ||
    (!channelSearchQuery.trim() && totalSeriesEpisodesCount > 1);

  const selectPlayableChannel = useCallback(
    (channel: IptvChannel, options?: { fromUserGesture?: boolean }) => {
      if (options?.fromUserGesture) {
        deckRef.current?.preparePlaybackFromGesture();
      }
      if (
        selectedSeriesRef.current &&
        channel.seriesId !== selectedSeriesRef.current.seriesId
      ) {
        closeSelectedSeries();
      }
      if (playableDrawerItemsRef.current.some((c) => c.id === channel.id)) {
        activeQueueSnapshotRef.current = playableDrawerItemsRef.current;
      }
      setCurrentChannel(channel);
      currentChannelRef.current = channel;
      saveLastIptvChannel(channel);
      setPlayRequestNonce((n) => n + 1);
    },
    [closeSelectedSeries]
  );

  const handleSelectChannel = useCallback(
    (channel: IptvChannel) => {
      if (isXtreamSeriesCatalogItem(channel)) {
        void openSeriesEpisodes(channel);
        return;
      }
      selectPlayableChannel(channel, { fromUserGesture: true });
    },
    [openSeriesEpisodes, selectPlayableChannel]
  );

  const handleNextChannel = useCallback(() => {
    const curIdx = currentChannel
      ? playableDrawerItems.findIndex((c) => c.id === currentChannel.id)
      : -1;

    if (curIdx >= 0 && curIdx + 1 < playableDrawerItems.length) {
      const nextCh = playableDrawerItems[curIdx + 1];
      if (nextCh) selectPlayableChannel(nextCh, { fromUserGesture: true });
      return;
    }

    // Wrap or cross seasons seamlessly when viewing a multi-season Xtream series
    if (
      selectedSeries &&
      !channelSearchQuery.trim() &&
      seriesSeasons.length > 1
    ) {
      const nonEmptySeasons = seriesSeasons.filter(
        (s) => s.episodes.length > 0
      );
      if (nonEmptySeasons.length > 0) {
        const sIdx = nonEmptySeasons.findIndex(
          (s) => s.seasonNumber === selectedSeasonNumber
        );
        const nextSeason =
          nonEmptySeasons[
            sIdx >= 0 ? (sIdx + 1) % nonEmptySeasons.length : 0
          ];
        if (nextSeason && nextSeason.episodes[0]) {
          handleSelectSeason(nextSeason.seasonNumber);
          activeQueueSnapshotRef.current = nextSeason.episodes;
          selectPlayableChannel(nextSeason.episodes[0], {
            fromUserGesture: true,
          });
          return;
        }
      }
    }

    if (playableDrawerItems.length === 0) return;
    const nextIdx =
      curIdx >= 0 ? (curIdx + 1) % playableDrawerItems.length : 0;
    const nextCh = playableDrawerItems[nextIdx];
    if (nextCh) selectPlayableChannel(nextCh, { fromUserGesture: true });
  }, [
    channelSearchQuery,
    currentChannel,
    handleSelectSeason,
    playableDrawerItems,
     selectPlayableChannel,
    selectedSeasonNumber,
    selectedSeries,
    seriesSeasons,
  ]);

  const handlePrevChannel = useCallback(() => {
    const curIdx = currentChannel
      ? playableDrawerItems.findIndex((c) => c.id === currentChannel.id)
      : -1;

    if (curIdx > 0) {
      const prevCh = playableDrawerItems[curIdx - 1];
      if (prevCh) selectPlayableChannel(prevCh, { fromUserGesture: true });
      return;
    }

    if (
      selectedSeries &&
      !channelSearchQuery.trim() &&
      seriesSeasons.length > 1
    ) {
      const nonEmptySeasons = seriesSeasons.filter(
        (s) => s.episodes.length > 0
      );
      if (nonEmptySeasons.length > 0) {
        const sIdx = nonEmptySeasons.findIndex(
          (s) => s.seasonNumber === selectedSeasonNumber
        );
        const prevSeason =
          nonEmptySeasons[
            sIdx >= 0
              ? (sIdx - 1 + nonEmptySeasons.length) % nonEmptySeasons.length
              : nonEmptySeasons.length - 1
          ];
        const lastEp =
          prevSeason?.episodes[prevSeason.episodes.length - 1];
        if (prevSeason && lastEp) {
          handleSelectSeason(prevSeason.seasonNumber);
          activeQueueSnapshotRef.current = prevSeason.episodes;
          selectPlayableChannel(lastEp, { fromUserGesture: true });
          return;
        }
      }
    }

    if (playableDrawerItems.length === 0) return;
    const prevIdx =
      curIdx >= 0
        ? (curIdx - 1 + playableDrawerItems.length) % playableDrawerItems.length
        : playableDrawerItems.length - 1;
    const prevCh = playableDrawerItems[prevIdx];
    if (prevCh) selectPlayableChannel(prevCh, { fromUserGesture: true });
  }, [
    channelSearchQuery,
    currentChannel,
    handleSelectSeason,
    playableDrawerItems,
    selectPlayableChannel,
    selectedSeasonNumber,
    selectedSeries,
    seriesSeasons,
  ]);

  // Automatically play the next item in the queue when a Series episode / VOD stream ends (like YouTube playlists)
  const handleStreamEnded = useCallback((): boolean => {
    const activeCh = currentChannelRef.current;
    if (!activeCh) return false;

    const drawerQueue = playableDrawerItemsRef.current;
    const curIdx = drawerQueue.findIndex((c) => c.id === activeCh.id);

    // 1. Advance to the next episode/item in the active drawer queue
    if (curIdx >= 0 && curIdx + 1 < drawerQueue.length) {
      const nextCh = drawerQueue[curIdx + 1];
      if (nextCh) {
        selectPlayableChannel(nextCh, { fromUserGesture: false });
        return true;
      }
    }

    // 2. Reached end of the current season in an Xtream series -> advance to next season's Episode 1
    if (
      curIdx >= 0 &&
      curIdx === drawerQueue.length - 1 &&
      selectedSeriesRef.current &&
      !channelSearchQueryRef.current.trim() &&
      seriesSeasonsRef.current.length > 1
    ) {
      const seasons = seriesSeasonsRef.current;
      const curSeasonIdx = seasons.findIndex(
        (s) => s.seasonNumber === selectedSeasonNumberRef.current
      );
      for (
        let sIdx = curSeasonIdx >= 0 ? curSeasonIdx + 1 : 0;
        sIdx < seasons.length;
        sIdx++
      ) {
        const nextSeason = seasons[sIdx];
        if (nextSeason && nextSeason.episodes.length > 0) {
          setSelectedSeasonNumber(nextSeason.seasonNumber);
          selectedSeasonNumberRef.current = nextSeason.seasonNumber;
          saveLastIptvSelectedSeries({
            series: selectedSeriesRef.current,
            seasonNumber: nextSeason.seasonNumber,
          });
          activeQueueSnapshotRef.current = nextSeason.episodes;
          selectPlayableChannel(nextSeason.episodes[0], {
            fromUserGesture: false,
          });
          return true;
        }
      }
      return false;
    }

    // 3. Fallback when user browsed another tab/group while letting the episode finish
    if (curIdx < 0) {
      if (activeCh.seriesId) {
        const cachedSeasons = seriesCacheRef.current.get(activeCh.seriesId);
        if (cachedSeasons && cachedSeasons.length > 0) {
          for (let sIdx = 0; sIdx < cachedSeasons.length; sIdx++) {
            const season = cachedSeasons[sIdx];
            const epIdx = season.episodes.findIndex(
              (ep) => ep.id === activeCh.id
            );
            if (epIdx >= 0) {
              if (epIdx + 1 < season.episodes.length) {
                selectPlayableChannel(season.episodes[epIdx + 1], {
                  fromUserGesture: false,
                });
                return true;
              }
              for (
                let nextS = sIdx + 1;
                nextS < cachedSeasons.length;
                nextS++
              ) {
                if (cachedSeasons[nextS].episodes.length > 0) {
                  if (
                    selectedSeriesRef.current?.seriesId === activeCh.seriesId
                  ) {
                    const nextSeasonNum = cachedSeasons[nextS].seasonNumber;
                    setSelectedSeasonNumber(nextSeasonNum);
                    selectedSeasonNumberRef.current = nextSeasonNum;
                    saveLastIptvSelectedSeries({
                      series: selectedSeriesRef.current,
                      seasonNumber: nextSeasonNum,
                    });
                  }
                  selectPlayableChannel(cachedSeasons[nextS].episodes[0], {
                    fromUserGesture: false,
                  });
                  return true;
                }
              }
              return false;
            }
          }
        }
      }

      const snapQueue = activeQueueSnapshotRef.current;
      const snapIdx = snapQueue.findIndex((c) => c.id === activeCh.id);
      if (snapIdx >= 0 && snapIdx + 1 < snapQueue.length) {
        selectPlayableChannel(snapQueue[snapIdx + 1], {
          fromUserGesture: false,
        });
        return true;
      }
    }

    return false;
  }, [selectPlayableChannel]);

  const handleToggleViewportMaximize = useCallback(() => {
    setShowChannelDrawer(isViewportMaximized);
    onToggleViewportMaximize();
  }, [isViewportMaximized, onToggleViewportMaximize]);

  const handleCancelLoad = useCallback(() => {
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    setIsLoadingList(false);
    setLoadProgressText(null);
  }, []);

  const applyParsedPlaylist = useCallback(
    async (
      parsedChannels: IptvChannel[],
      meta: IptvPlaylistMeta,
      notice?: string | null,
      options?: { preserveSelection?: boolean }
    ): Promise<boolean> => {
      if (parsedChannels.length === 0) {
        setListError(t('iptv.status.noValidChannels'));
        setListErrorNeedsWorker(false);
        return false;
      }

      const prevSource = loadLastActiveIptvSource();
      const sameSourceUrl = Boolean(
        meta.sourceUrl && prevSource?.sourceUrl === meta.sourceUrl
      );
      const shouldPreserve = Boolean(options?.preserveSelection) || sameSourceUrl;

      const parsedLive: IptvChannel[] = [];
      const parsedMovies: IptvChannel[] = [];
      const parsedSeries: IptvChannel[] = [];
      for (const ch of parsedChannels) {
        const kind = resolveIptvContentType(ch);
        if (kind === 'series') {
          parsedSeries.push(ch);
        } else if (kind === 'movie') {
          parsedMovies.push(ch);
        } else {
          parsedLive.push(ch);
        }
      }

      const existingChannel = currentChannelRef.current || loadLastIptvChannel();
      const matched = shouldPreserve
        ? findMatchingChannel(
            parsedChannels,
            existingChannel?.id || loadLastIptvChannelId(),
            existingChannel?.url
          )
        : null;
      const firstPlayable =
        parsedLive[0] ||
        parsedMovies[0] ||
        parsedSeries.find((c) => !isXtreamSeriesCatalogItem(c)) ||
        null;
      const chosenChannel =
        matched ||
        (shouldPreserve && existingChannel?.url ? existingChannel : firstPlayable);
      const chosenChannelTab: IptvContentType = chosenChannel
        ? resolveIptvContentType(chosenChannel)
        : parsedLive.length > 0
        ? 'live'
        : parsedMovies.length > 0
        ? 'movie'
        : 'series';

      const countForTab = (tab: IptvContentTab) =>
        tab === 'favorites'
          ? favoriteItemsRef.current.length
          : tab === 'live'
          ? parsedLive.length
          : tab === 'movie'
          ? parsedMovies.length
          : parsedSeries.length;

      let chosenTab: IptvContentTab;
      if (shouldPreserve && countForTab(contentTabRef.current) > 0) {
        chosenTab = contentTabRef.current;
      } else if (countForTab(chosenChannelTab) > 0) {
        chosenTab = chosenChannelTab;
      } else if (parsedLive.length > 0) {
        chosenTab = 'live';
      } else if (parsedMovies.length > 0) {
        chosenTab = 'movie';
      } else {
        chosenTab = 'series';
      }

      const tabItems =
        chosenTab === 'favorites'
          ? favoriteItemsRef.current
          : chosenTab === 'series'
          ? parsedSeries
          : chosenTab === 'movie'
          ? parsedMovies
          : parsedLive;
      const desiredGroup =
        chosenTab === 'favorites'
          ? 'ALL'
          : shouldPreserve
          ? selectedGroupByTabRef.current[chosenTab] || loadLastIptvGroup()
          : '';
      const hasDesiredGroup =
        desiredGroup === 'ALL' ||
        (Boolean(desiredGroup) &&
          tabItems.some((c) => c.group === desiredGroup));
      const chosenGroup = hasDesiredGroup
        ? desiredGroup
        : chosenChannel &&
          chosenChannelTab === chosenTab &&
          chosenChannel.group &&
          tabItems.some((c) => c.group === chosenChannel.group)
        ? chosenChannel.group
        : 'ALL';

      seriesCacheRef.current.clear();

      setChannels(parsedChannels);
      setPlaylistMeta(meta);
      setContentTab(chosenTab);
      saveLastIptvContentTab(chosenTab);
      setSelectedGroupByTab({
        live: chosenTab === 'live' ? chosenGroup : 'ALL',
        movie: chosenTab === 'movie' ? chosenGroup : 'ALL',
        series: chosenTab === 'series' ? chosenGroup : 'ALL',
        favorites: 'ALL',
      });
      saveLastIptvGroup(chosenGroup);

      if (shouldPreserve) {
        const savedSeries = loadLastIptvSelectedSeries();
        const xtreamCreds =
          meta.sourceType === 'url' && meta.sourceUrl
            ? parseXtreamGetUrl(meta.sourceUrl)
            : null;
        const matchedSeries = savedSeries?.series?.seriesId
          ? parsedSeries.find(
              (c) =>
                c.seriesId === savedSeries.series.seriesId &&
                isXtreamSeriesCatalogItem(c)
            )
          : null;
        if (savedSeries && matchedSeries && xtreamCreds) {
          void openSeriesEpisodesRef.current(matchedSeries, {
            forceReload: true,
            preferredSeasonNumber: savedSeries.seasonNumber,
            preserveChannelSearch: true,
            credsOverride: xtreamCreds,
          });
        } else {
          closeSelectedSeries();
        }
      } else {
        closeSelectedSeries();
        setGlobalSearchQuery('');
        saveLastIptvGlobalSearch('');
        setChannelSearchQuery('');
        channelSearchQueryRef.current = '';
        saveLastIptvChannelSearch('');
      }

      setShowChannelDrawer(true);
      setListError(null);
      setListErrorNeedsWorker(false);
      setListNotice(notice || null);

      if (chosenChannel) {
        const alreadyPlayingSame =
          currentChannelRef.current &&
          currentChannelRef.current.id === chosenChannel.id &&
          currentChannelRef.current.url === chosenChannel.url;
        if (!alreadyPlayingSame) {
          setCurrentChannel(chosenChannel);
        }
        saveLastIptvChannel(chosenChannel);
      }

      setLoadProgressText(t('iptv.status.savingLocal'));
      await saveStoredIptvPlaylist({ meta, channels: parsedChannels });
      return true;
    },
    [closeSelectedSeries, t]
  );

  const handleLoadFromUrl = useCallback(
    async (
      rawUrl: string,
      options?: { preserveSelection?: boolean }
    ): Promise<boolean> => {
      const cleaned = rawUrl.trim();
      if (!/^https?:\/\//i.test(cleaned)) {
        setListError(t('iptv.status.invalidUrl'));
        setListErrorNeedsWorker(false);
        return false;
      }

      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      setIsLoadingList(true);
      setLoadProgressText(t('iptv.status.connectingServer'));
      setListNotice(null);
      setListError(null);
      setListErrorNeedsWorker(false);

      try {
        // 1. Fast path for Xtream Codes `get.php` playlists (uses player_api.php so huge servers never crash with HTTP 500)
        const xtreamCreds = parseXtreamGetUrl(cleaned);
        if (xtreamCreds) {
          try {
            const xtreamResult = await fetchXtreamChannels(xtreamCreds, {
              includeVod: true,
              includeSeries: true,
              signal: controller.signal,
              onStatus: (msg) => setLoadProgressText(msg),
            });
            if (controller.signal.aborted) return false;
            if (xtreamResult && xtreamResult.channels.length > 0) {
              const parts: string[] = [];
              if (xtreamResult.liveCount > 0) {
                parts.push(
                  `${formatLocaleNumber(xtreamResult.liveCount)} ${
                    xtreamResult.liveCount === 1
                      ? t('iptv.tab.live.singular')
                      : t('iptv.tab.live.plural')
                  }`
                );
              }
              if (xtreamResult.vodCount > 0) {
                parts.push(
                  `${formatLocaleNumber(xtreamResult.vodCount)} ${
                    xtreamResult.vodCount === 1
                      ? t('iptv.tab.movie.singular')
                      : t('iptv.tab.movie.plural')
                  }`
                );
              }
              if (xtreamResult.seriesCount > 0) {
                parts.push(
                  `${formatLocaleNumber(xtreamResult.seriesCount)} ${
                    xtreamResult.seriesCount === 1
                      ? t('iptv.tab.series.singular')
                      : t('iptv.tab.series.plural')
                  }`
                );
              }
              const meta: IptvPlaylistMeta = {
                name: t('iptv.status.xtreamMetaName', {
                  host: xtreamCreds.hostLabel,
                }),
                sourceType: 'url',
                sourceUrl: cleaned,
                channelCount: xtreamResult.channels.length,
                updatedAt: Date.now(),
                includesSeries: true,
              };
              const notice = t('iptv.status.xtreamFastNotice', {
                parts: parts.join(' + '),
              });
              return await applyParsedPlaylist(
                xtreamResult.channels,
                meta,
                notice,
                options
              );
            }
          } catch (xtErr) {
            if (controller.signal.aborted) return false;
            if (xtErr instanceof IptvTransportError && xtErr.needsWorker) {
              throw xtErr;
            }
            setLoadProgressText(t('iptv.status.xtreamFallbackM3u'));
          }
        }

        // 2. Streaming M3U fetch (always loading full list including movies & series)
        setLoadProgressText(t('iptv.status.downloadingM3u'));

        const res = await iptvFetch(cleaned, {
          signal: controller.signal,
          timeoutMs: 120_000,
          upstreamTimeoutSec: 120,
          acceptGzip: true,
        });
        if (controller.signal.aborted) return false;

        const baseUrl = res.finalUrl || cleaned;
        const parsed = res.response.body
          ? await parseM3uStream(res.response.body, {
              baseUrl,
              liveOnly: false,
              signal: controller.signal,
              onProgress: (p) => {
                setLoadProgressText(
                  t('iptv.status.receivedProgress', {
                    mb: formatMb(p.bytesRead),
                    count: formatLocaleNumber(p.channelsFound),
                  })
                );
              },
            })
          : parseM3uPlaylist(await res.response.text(), {
              baseUrl,
              liveOnly: false,
            });

        if (controller.signal.aborted) return false;

        const notice = parsed.truncated
          ? t('iptv.status.memoryCapNotice', {
              count: formatLocaleNumber(parsed.channels.length),
            })
          : null;

        const meta: IptvPlaylistMeta = {
          name: parsed.isDirectHlsStream
            ? parsed.channels[0]?.name || t('iptv.fallbackDirectHls')
            : derivePlaylistNameFromUrl(cleaned),
          sourceType: 'url',
          sourceUrl: cleaned,
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
          includesSeries: true,
        };
        return await applyParsedPlaylist(
          parsed.channels,
          meta,
          notice,
          options
        );
      } catch (err) {
        if (controller.signal.aborted) return false;
        const isTransport = err instanceof IptvTransportError;
        setListError(
          err instanceof Error ? err.message : t('iptv.status.loadUrlFailed')
        );
        setListErrorNeedsWorker(isTransport && err.needsWorker);
        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        setIsLoadingList(false);
        setLoadProgressText(null);
      }
    },
    [applyParsedPlaylist, t]
  );

  const handleLoadFromUrlRef = useRef(handleLoadFromUrl);
  useEffect(() => {
    handleLoadFromUrlRef.current = handleLoadFromUrl;
  }, [handleLoadFromUrl]);

  // Restore saved playlist, active tab, group & last channel from IndexedDB on mount (with auto URL fallback / Xtream series upgrade)
  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      try {
        const stored = await loadStoredIptvPlaylist();
        if (cancelled) return;

        if (stored && stored.channels.length > 0) {
          setPlaylistMeta(stored.meta);
          setChannels(stored.channels);

          const storedLive: IptvChannel[] = [];
          const storedMovies: IptvChannel[] = [];
          const storedSeries: IptvChannel[] = [];
          for (const ch of stored.channels) {
            const kind = resolveIptvContentType(ch);
            if (kind === 'series') {
              storedSeries.push(ch);
            } else if (kind === 'movie') {
              storedMovies.push(ch);
            } else {
              storedLive.push(ch);
            }
          }

          const savedSnapshot = loadLastIptvChannel();
          const lastId = savedSnapshot?.id || loadLastIptvChannelId();
          const firstPlayable =
            storedLive[0] ||
            storedMovies[0] ||
            storedSeries.find((c) => !isXtreamSeriesCatalogItem(c)) ||
            null;
          const match =
            findMatchingChannel(stored.channels, lastId, savedSnapshot?.url) ||
            (savedSnapshot?.url ? savedSnapshot : firstPlayable);

          if (match) {
            const alreadyActive =
              currentChannelRef.current &&
              currentChannelRef.current.id === match.id &&
              currentChannelRef.current.url === match.url;
            if (!alreadyActive) {
              setCurrentChannel(match);
            }
            saveLastIptvChannel(match);
          }

          const countForTab = (tab: IptvContentTab) =>
            tab === 'favorites'
              ? favoriteItemsRef.current.length
              : tab === 'live'
              ? storedLive.length
              : tab === 'movie'
              ? storedMovies.length
              : storedSeries.length;

          const savedTab = loadLastIptvContentTab();
          const matchTab: IptvContentType = match
            ? resolveIptvContentType(match)
            : 'live';
          let resolvedTab: IptvContentTab;
          if (savedTab && countForTab(savedTab) > 0) {
            resolvedTab = savedTab;
          } else if (countForTab(matchTab) > 0) {
            resolvedTab = matchTab;
          } else if (storedLive.length > 0) {
            resolvedTab = 'live';
          } else if (storedMovies.length > 0) {
            resolvedTab = 'movie';
          } else {
            resolvedTab = 'series';
          }

          const tabItems =
            resolvedTab === 'favorites'
              ? favoriteItemsRef.current
              : resolvedTab === 'series'
              ? storedSeries
              : resolvedTab === 'movie'
              ? storedMovies
              : storedLive;
          const savedGroup = resolvedTab === 'favorites' ? 'ALL' : loadLastIptvGroup();
          const savedGroupExists =
            savedGroup === 'ALL' ||
            (Boolean(savedGroup) &&
              tabItems.some((c) => c.group === savedGroup));
          const resolvedGroup = savedGroupExists
            ? savedGroup
            : match &&
              matchTab === resolvedTab &&
              match.group &&
              tabItems.some((c) => c.group === match.group)
            ? match.group
            : 'ALL';

          setContentTab(resolvedTab);
          saveLastIptvContentTab(resolvedTab);
          setSelectedGroupByTab({
            live: resolvedTab === 'live' ? resolvedGroup : 'ALL',
            movie: resolvedTab === 'movie' ? resolvedGroup : 'ALL',
            series: resolvedTab === 'series' ? resolvedGroup : 'ALL',
            favorites: 'ALL',
          });
          saveLastIptvGroup(resolvedGroup);

          const savedSeries = loadLastIptvSelectedSeries();
          if (savedSeries?.series?.seriesId) {
            const xtreamCreds =
              stored.meta.sourceType === 'url' && stored.meta.sourceUrl
                ? parseXtreamGetUrl(stored.meta.sourceUrl)
                : null;
            const matchedSeries =
              storedSeries.find(
                (c) =>
                  c.seriesId === savedSeries.series.seriesId &&
                  isXtreamSeriesCatalogItem(c)
              ) || savedSeries.series;
            if (xtreamCreds) {
              void openSeriesEpisodesRef.current(matchedSeries, {
                preferredSeasonNumber: savedSeries.seasonNumber,
                preserveChannelSearch: true,
                credsOverride: xtreamCreds,
              });
            } else {
              closeSelectedSeries();
            }
          }

          // Silently upgrade legacy cached Xtream playlists once so Séries appear automatically
          if (
            stored.meta.sourceType === 'url' &&
            stored.meta.sourceUrl &&
            parseXtreamGetUrl(stored.meta.sourceUrl) &&
            !stored.meta.includesSeries
          ) {
            void handleLoadFromUrlRef.current(stored.meta.sourceUrl, {
              preserveSelection: true,
            });
          }
          return;
        }

        // IndexedDB had no saved channels (e.g., storage quota eviction); recover from last active URL if available
        const activeSource = loadLastActiveIptvSource();
        if (activeSource?.sourceType === 'url' && activeSource.sourceUrl) {
          const ok = await handleLoadFromUrlRef.current(
            activeSource.sourceUrl,
            {
              preserveSelection: true,
            }
          );
          if (!ok && !cancelled) {
            setIsLoadingSeries(false);
          }
        } else {
          closeSelectedSeries();
        }
      } catch {
        // ignore restore errors
      } finally {
        if (!cancelled) {
          setIsRestoringPlaylist(false);
        }
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [closeSelectedSeries]);

  const handleLoadFromFile = useCallback(
    async (file: File): Promise<boolean> => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      setIsLoadingList(true);
      setLoadProgressText(
        t('iptv.status.readingFile', {
          name: file.name,
          mb: formatMb(file.size),
        })
      );
      setListNotice(null);
      setListError(null);
      setListErrorNeedsWorker(false);

      try {
        const parsed =
          typeof file.stream === 'function'
            ? await parseM3uStream(file.stream(), {
                liveOnly: false,
                signal: controller.signal,
                onProgress: (p) => {
                  setLoadProgressText(
                    t('iptv.status.processedFile', {
                      readMb: formatMb(p.bytesRead),
                      totalMb: formatMb(file.size),
                      count: formatLocaleNumber(p.channelsFound),
                    })
                  );
                },
              })
            : parseM3uPlaylist(await file.text(), {
                liveOnly: false,
              });

        if (controller.signal.aborted) return false;

        const notice = parsed.truncated
          ? t('iptv.status.memoryCapNotice', {
              count: formatLocaleNumber(parsed.channels.length),
            })
          : null;

        const meta: IptvPlaylistMeta = {
          name: file.name || t('iptv.fallbackLocalFile'),
          sourceType: 'file',
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
          includesSeries: true,
        };
        return await applyParsedPlaylist(parsed.channels, meta, notice);
      } catch (err) {
        if (controller.signal.aborted) return false;
        setListError(
          err instanceof Error ? err.message : t('iptv.status.readFileFailed')
        );
        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        setIsLoadingList(false);
        setLoadProgressText(null);
      }
    },
    [applyParsedPlaylist, t]
  );

  const handleRefreshUrlPlaylist = useCallback(async () => {
    if (playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl) {
      await handleLoadFromUrl(playlistMeta.sourceUrl, {
        preserveSelection: true,
      });
    }
  }, [handleLoadFromUrl, playlistMeta]);

  const handleClearPlaylist = useCallback(async () => {
    loadAbortRef.current?.abort();
    seriesCacheRef.current.clear();
    activeQueueSnapshotRef.current = [];
    closeSelectedSeries();
    await clearStoredIptvPlaylist();
    setPlaylistMeta(null);
    setChannels([]);
    setCurrentChannel(null);
    currentChannelRef.current = null;
    setContentTab(favoriteItemsRef.current.length > 0 ? 'favorites' : 'live');
    setSelectedGroupByTab({
      live: 'ALL',
      movie: 'ALL',
      series: 'ALL',
      favorites: 'ALL',
    });
    setGlobalSearchQuery('');
    setChannelSearchQuery('');
    channelSearchQueryRef.current = '';
    setListNotice(null);
    setListError(null);
    setListErrorNeedsWorker(false);
  }, [closeSelectedSeries]);

  return (
    <div className="youtube-cockpit-grid">
      <IptvPlayerDeck
        ref={deckRef}
        currentChannel={currentChannel}
        currentFavoriteTarget={currentFavoriteTarget}
        favoriteKeys={favoriteKeys}
        playRequestNonce={playRequestNonce}
        contentTab={contentTab}
        channelsInGroup={channelsInSelectedGroup}
        selectedGroupLabel={selectedGroupLabel}
        channelIndex={activeChannelIndex}
        totalChannels={playableDrawerItems.length}
        canNavigateQueue={canNavigateQueue}
        channelSearchQuery={channelSearchQuery}
        showChannelDrawer={showChannelDrawer}
        isViewportMaximized={isViewportMaximized}
        reconnectNonce={workerConfigVersion}
        selectedSeries={selectedSeries}
        seriesSeasons={seriesSeasons}
        selectedSeasonNumber={selectedSeasonNumber}
        isLoadingSeries={isLoadingSeries}
        seriesError={seriesError}
        onSelectSeason={handleSelectSeason}
        onCloseSeries={closeSelectedSeries}
        onRetrySeries={() => {
          if (selectedSeries) {
            void openSeriesEpisodes(selectedSeries, {
              forceReload: true,
              preferredSeasonNumber: selectedSeasonNumber,
              preserveChannelSearch: true,
            });
          }
        }}
        onChannelSearchChange={handleChannelSearchChange}
        onSelectChannel={handleSelectChannel}
        onToggleFavorite={handleToggleFavorite}
        onToggleChannelDrawer={() => setShowChannelDrawer((v) => !v)}
        onToggleViewportMaximize={handleToggleViewportMaximize}
        onSetViewportMaximized={onSetViewportMaximized}
        onNextChannel={handleNextChannel}
        onPrevChannel={handlePrevChannel}
        onStreamEnded={handleStreamEnded}
        onOpenWorkerSettings={onOpenWorkerSettings}
      />

      <IptvChannelPanel
        playlistMeta={playlistMeta}
        totalChannelCount={channels.length}
        liveCount={liveChannels.length}
        movieCount={movieChannels.length}
        seriesCount={seriesChannels.length}
        favoritesCount={resolvedFavorites.length}
        liveMatchCount={liveSearchResults.length}
        movieMatchCount={movieSearchResults.length}
        seriesMatchCount={seriesSearchResults.length}
        favoritesMatchCount={favoritesSearchResults.length}
        isGlobalSearchActive={isGlobalSearchActive}
        globalSearchQuery={globalSearchQuery}
        searchResults={activeSearchResults}
        favorites={resolvedFavorites}
        favoriteKeys={favoriteKeys}
        currentChannelId={currentChannel?.id}
        selectedSeriesId={selectedSeries?.seriesId || currentChannel?.seriesId}
        contentTab={contentTab}
        groups={groups}
        selectedGroup={selectedGroup}
        isRestoringPlaylist={isRestoringPlaylist}
        isLoadingList={isLoadingList}
        loadProgressText={loadProgressText}
        listNotice={listNotice}
        listError={listError}
        listErrorNeedsWorker={listErrorNeedsWorker}
        defaultUrlInput={defaultUrlInput}
        onSelectContentTab={handleSelectContentTab}
        onSelectGroup={handleSelectGroup}
        onSelectChannel={handleSelectChannel}
        onToggleFavorite={handleToggleFavorite}
        onGlobalSearchChange={handleGlobalSearchChange}
        onLoadFromUrl={handleLoadFromUrl}
        onLoadFromFile={handleLoadFromFile}
        onCancelLoad={handleCancelLoad}
        onRefreshUrlPlaylist={handleRefreshUrlPlaylist}
        onClearPlaylist={handleClearPlaylist}
        onOpenWorkerModal={onOpenWorkerSettings}
      />
    </div>
  );
};
