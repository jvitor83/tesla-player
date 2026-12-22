import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Cloud, KeyRound, Copy, Check } from 'lucide-react';
import type {
  IptvChannel,
  IptvContentType,
  IptvPlaylistMeta,
  IptvSeriesSeason,
} from '../types/tesla';
import {
  isXtreamSeriesCatalogItem,
  parseM3uPlaylist,
  parseM3uStream,
  resolveIptvContentType,
} from '../services/iptv/m3uParser';
import {
  fetchXtreamChannels,
  fetchXtreamSeriesSeasons,
  parseXtreamGetUrl,
} from '../services/iptv/xtreamLoader';
import {
  clearStoredIptvPlaylist,
  loadLastActiveIptvSource,
  loadLastIptvChannel,
  loadLastIptvChannelId,
  loadLastIptvContentTab,
  loadLastIptvGroup,
  loadLastIptvPlaylistUrl,
  loadStoredIptvPlaylist,
  saveLastIptvChannel,
  saveLastIptvContentTab,
  saveLastIptvGroup,
  saveStoredIptvPlaylist,
} from '../services/iptv/iptvStorage';
import {
  clearIptvTransportHints,
  iptvFetch,
  IptvTransportError,
} from '../services/iptv/iptvTransport';
import {
  applyWorkerConfigFromUrlHash,
  buildWorkerMagicLink,
  getSavedCloudflareWorkerToken,
  getSavedCloudflareWorkerUrl,
  setSavedCloudflareWorkerToken,
  setSavedCloudflareWorkerUrl,
} from '../services/corsStreamResolver';
import { IptvPlayerDeck } from './IptvPlayerDeck';
import { WorkerPairingPanel } from './WorkerPairingPanel';
import { IptvChannelPanel } from './IptvChannelPanel';
import {
  RichText,
  formatLocaleDecimal,
  formatLocaleNumber,
  t as trGlobal,
  useI18n,
} from '../i18n';

interface IptvModuleViewProps {
  isViewportMaximized: boolean;
  onToggleViewportMaximize: () => void;
  onSetViewportMaximized: (maximized: boolean) => void;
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
  onToggleViewportMaximize,
  onSetViewportMaximized,
}) => {
  const { language, t } = useI18n();
  const [playlistMeta, setPlaylistMeta] = useState<IptvPlaylistMeta | null>(
    null
  );
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [currentChannel, setCurrentChannel] = useState<IptvChannel | null>(() => {
    const saved = loadLastIptvChannel();
    return saved && saved.url ? saved : null;
  });
  const [contentTab, setContentTab] = useState<IptvContentType>(() => {
    const savedTab = loadLastIptvContentTab();
    if (savedTab) return savedTab;
    const lastCh = loadLastIptvChannel();
    return lastCh ? resolveIptvContentType(lastCh) : 'live';
  });
  const [selectedGroupByTab, setSelectedGroupByTab] = useState<{
    live: string;
    movie: string;
    series: string;
  }>(() => {
    const savedTab = loadLastIptvContentTab();
    const lastCh = loadLastIptvChannel();
    const initialTab: IptvContentType =
      savedTab || (lastCh ? resolveIptvContentType(lastCh) : 'live');
    const initialGroup = loadLastIptvGroup() || lastCh?.group || 'ALL';
    return {
      live: initialTab === 'live' ? initialGroup : 'ALL',
      movie: initialTab === 'movie' ? initialGroup : 'ALL',
      series: initialTab === 'series' ? initialGroup : 'ALL',
    };
  });
  const selectedGroup = selectedGroupByTab[contentTab];
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const deferredGlobalSearch = useDeferredValue(globalSearchQuery);
  const [channelSearchQuery, setChannelSearchQuery] = useState<string>('');
  const deferredChannelSearch = useDeferredValue(channelSearchQuery);
  const [showChannelDrawer, setShowChannelDrawer] = useState<boolean>(true);

  // On-demand Xtream Series drill-down state (Seasons & Episodes)
  const [selectedSeries, setSelectedSeries] = useState<IptvChannel | null>(
    null
  );
  const [seriesSeasons, setSeriesSeasons] = useState<IptvSeriesSeason[]>([]);
  const [selectedSeasonNumber, setSelectedSeasonNumber] = useState<number>(1);
  const [isLoadingSeries, setIsLoadingSeries] = useState<boolean>(false);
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
  const currentChannelRef = useRef<IptvChannel | null>(currentChannel);
  const contentTabRef = useRef<IptvContentType>(contentTab);
  const selectedGroupByTabRef = useRef(selectedGroupByTab);

  useEffect(() => {
    currentChannelRef.current = currentChannel;
  }, [currentChannel]);

  useEffect(() => {
    contentTabRef.current = contentTab;
  }, [contentTab]);

  useEffect(() => {
    selectedGroupByTabRef.current = selectedGroupByTab;
  }, [selectedGroupByTab]);

  // Shared Stream Worker Gateway modal state
  const [showWorkerModal, setShowWorkerModal] = useState<boolean>(false);
  const [workerUrlInput, setWorkerUrlInput] = useState<string>(() =>
    getSavedCloudflareWorkerUrl()
  );
  const [workerTokenInput, setWorkerTokenInput] = useState<string>(() =>
    getSavedCloudflareWorkerToken()
  );
  const [workerActive, setWorkerActive] = useState<boolean>(() =>
    Boolean(getSavedCloudflareWorkerUrl())
  );
  const [copiedMagicLink, setCopiedMagicLink] = useState<boolean>(false);
  const [reconnectNonce, setReconnectNonce] = useState<number>(0);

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

  // Support #worker=...&token=... magic links while IPTV module is open
  useEffect(() => {
    const onHashChange = () => {
      const result = applyWorkerConfigFromUrlHash();
      if (result.applied) {
        setWorkerUrlInput(result.workerUrl);
        setWorkerTokenInput(result.workerToken);
        setWorkerActive(Boolean(result.workerUrl));
        clearIptvTransportHints();
        setReconnectNonce((n) => n + 1);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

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

  const channelsInActiveTab =
    contentTab === 'series'
      ? seriesChannels
      : contentTab === 'movie'
      ? movieChannels
      : liveChannels;

  const activeSearchResults =
    contentTab === 'series'
      ? seriesSearchResults
      : contentTab === 'movie'
      ? movieSearchResults
      : liveSearchResults;

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of channelsInActiveTab) {
      counts.set(ch.group, (counts.get(ch.group) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, language));
  }, [channelsInActiveTab, language]);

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
      : selectedGroup === 'ALL'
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
    : selectedGroup === 'ALL'
    ? contentTab === 'series'
      ? t('iptv.tab.series.all')
      : contentTab === 'movie'
      ? t('iptv.tab.movie.all')
      : t('iptv.tab.live.all')
    : selectedGroup;

  const closeSelectedSeries = useCallback(() => {
    seriesAbortRef.current?.abort();
    seriesAbortRef.current = null;
    setSelectedSeries(null);
    setSeriesSeasons([]);
    setSeriesError(null);
    setIsLoadingSeries(false);
  }, []);

  const openSeriesEpisodes = useCallback(
    async (series: IptvChannel, forceReload = false) => {
      seriesAbortRef.current?.abort();
      setSelectedSeries(series);
      setSeriesError(null);
      setChannelSearchQuery('');
      setShowChannelDrawer(true);

      const seriesId = series.seriesId;
      if (!seriesId) {
        setSeriesSeasons([]);
        setIsLoadingSeries(false);
        return;
      }

      if (!forceReload) {
        const cached = seriesCacheRef.current.get(seriesId);
        if (cached && cached.length > 0) {
          setSeriesSeasons(cached);
          setSelectedSeasonNumber(cached[0].seasonNumber);
          setIsLoadingSeries(false);
          return;
        }
      }

      if (!activeXtreamCreds) {
        setSeriesSeasons([]);
        setIsLoadingSeries(false);
        setSeriesError(t('iptv.status.xtreamNoCreds'));
        return;
      }

      const controller = new AbortController();
      seriesAbortRef.current = controller;
      setSeriesSeasons([]);
      setIsLoadingSeries(true);

      try {
        const seasons = await fetchXtreamSeriesSeasons(
          activeXtreamCreds,
          series,
          controller.signal
        );
        if (controller.signal.aborted) return;
        if (seasons.length === 0) {
          setSeriesSeasons([]);
          setSeriesError(t('iptv.status.seriesNoEpisodes'));
        } else {
          seriesCacheRef.current.set(seriesId, seasons);
          setSeriesSeasons(seasons);
          setSelectedSeasonNumber(seasons[0].seasonNumber);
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

  const handleSelectContentTab = useCallback(
    (nextTab: IptvContentType) => {
      closeSelectedSeries();
      setContentTab(nextTab);
      saveLastIptvContentTab(nextTab);
      saveLastIptvGroup(selectedGroupByTabRef.current[nextTab] || 'ALL');
      setChannelSearchQuery('');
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
      setShowChannelDrawer(true);
    },
    [closeSelectedSeries]
  );

  const handleSelectChannel = useCallback(
    (channel: IptvChannel) => {
      if (isXtreamSeriesCatalogItem(channel)) {
        void openSeriesEpisodes(channel);
        return;
      }
      setCurrentChannel(channel);
      saveLastIptvChannel(channel);
    },
    [openSeriesEpisodes]
  );

  const playableDrawerItems = useMemo(
    () => channelsInSelectedGroup.filter((c) => !isXtreamSeriesCatalogItem(c)),
    [channelsInSelectedGroup]
  );

  const handleNextChannel = useCallback(() => {
    if (playableDrawerItems.length === 0) return;
    const curIdx = currentChannel
      ? playableDrawerItems.findIndex((c) => c.id === currentChannel.id)
      : -1;
    const nextIdx =
      curIdx >= 0 ? (curIdx + 1) % playableDrawerItems.length : 0;
    const nextCh = playableDrawerItems[nextIdx];
    if (nextCh) handleSelectChannel(nextCh);
  }, [currentChannel, handleSelectChannel, playableDrawerItems]);

  const handlePrevChannel = useCallback(() => {
    if (playableDrawerItems.length === 0) return;
    const curIdx = currentChannel
      ? playableDrawerItems.findIndex((c) => c.id === currentChannel.id)
      : -1;
    const prevIdx =
      curIdx >= 0
        ? (curIdx - 1 + playableDrawerItems.length) % playableDrawerItems.length
        : playableDrawerItems.length - 1;
    const prevCh = playableDrawerItems[prevIdx];
    if (prevCh) handleSelectChannel(prevCh);
  }, [currentChannel, handleSelectChannel, playableDrawerItems]);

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

      const countForTab = (tab: IptvContentType) =>
        tab === 'live'
          ? parsedLive.length
          : tab === 'movie'
          ? parsedMovies.length
          : parsedSeries.length;

      let chosenTab: IptvContentType;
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
        chosenTab === 'series'
          ? parsedSeries
          : chosenTab === 'movie'
          ? parsedMovies
          : parsedLive;
      const desiredGroup = shouldPreserve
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
      closeSelectedSeries();

      setChannels(parsedChannels);
      setPlaylistMeta(meta);
      setContentTab(chosenTab);
      saveLastIptvContentTab(chosenTab);
      setSelectedGroupByTab({
        live: chosenTab === 'live' ? chosenGroup : 'ALL',
        movie: chosenTab === 'movie' ? chosenGroup : 'ALL',
        series: chosenTab === 'series' ? chosenGroup : 'ALL',
      });
      saveLastIptvGroup(chosenGroup);
      setGlobalSearchQuery('');
      setChannelSearchQuery('');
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

          const countForTab = (t: IptvContentType) =>
            t === 'live'
              ? storedLive.length
              : t === 'movie'
              ? storedMovies.length
              : storedSeries.length;

          const savedTab = loadLastIptvContentTab();
          const matchTab: IptvContentType = match
            ? resolveIptvContentType(match)
            : 'live';
          let resolvedTab: IptvContentType;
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
            resolvedTab === 'series'
              ? storedSeries
              : resolvedTab === 'movie'
              ? storedMovies
              : storedLive;
          const savedGroup = loadLastIptvGroup();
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
          });
          saveLastIptvGroup(resolvedGroup);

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
          await handleLoadFromUrlRef.current(activeSource.sourceUrl, {
            preserveSelection: true,
          });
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
  }, []);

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
    closeSelectedSeries();
    await clearStoredIptvPlaylist();
    setPlaylistMeta(null);
    setChannels([]);
    setCurrentChannel(null);
    setContentTab('live');
    setSelectedGroupByTab({ live: 'ALL', movie: 'ALL', series: 'ALL' });
    setGlobalSearchQuery('');
    setChannelSearchQuery('');
    setListNotice(null);
    setListError(null);
    setListErrorNeedsWorker(false);
  }, [closeSelectedSeries]);

  return (
    <div className="youtube-cockpit-grid">
      <IptvPlayerDeck
        currentChannel={currentChannel}
        contentTab={contentTab}
        channelsInGroup={channelsInSelectedGroup}
        selectedGroupLabel={selectedGroupLabel}
        channelIndex={activeChannelIndex}
        totalChannels={playableDrawerItems.length}
        channelSearchQuery={channelSearchQuery}
        showChannelDrawer={showChannelDrawer}
        isViewportMaximized={isViewportMaximized}
        isWorkerModalOpen={showWorkerModal}
        cfWorkerActive={workerActive}
        reconnectNonce={reconnectNonce}
        selectedSeries={selectedSeries}
        seriesSeasons={seriesSeasons}
        selectedSeasonNumber={selectedSeasonNumber}
        isLoadingSeries={isLoadingSeries}
        seriesError={seriesError}
        onSelectSeason={setSelectedSeasonNumber}
        onCloseSeries={closeSelectedSeries}
        onRetrySeries={() => {
          if (selectedSeries) {
            void openSeriesEpisodes(selectedSeries, true);
          }
        }}
        onChannelSearchChange={setChannelSearchQuery}
        onSelectChannel={handleSelectChannel}
        onToggleChannelDrawer={() => setShowChannelDrawer((v) => !v)}
        onToggleViewportMaximize={handleToggleViewportMaximize}
        onSetViewportMaximized={onSetViewportMaximized}
        onNextChannel={handleNextChannel}
        onPrevChannel={handlePrevChannel}
        onOpenWorkerModal={() => setShowWorkerModal(true)}
      />

      <IptvChannelPanel
        playlistMeta={playlistMeta}
        totalChannelCount={channels.length}
        liveCount={liveChannels.length}
        movieCount={movieChannels.length}
        seriesCount={seriesChannels.length}
        liveMatchCount={liveSearchResults.length}
        movieMatchCount={movieSearchResults.length}
        seriesMatchCount={seriesSearchResults.length}
        isGlobalSearchActive={isGlobalSearchActive}
        globalSearchQuery={globalSearchQuery}
        searchResults={activeSearchResults}
        currentChannelId={currentChannel?.id}
        selectedSeriesId={selectedSeries?.seriesId}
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
        onGlobalSearchChange={setGlobalSearchQuery}
        onLoadFromUrl={handleLoadFromUrl}
        onLoadFromFile={handleLoadFromFile}
        onCancelLoad={handleCancelLoad}
        onRefreshUrlPlaylist={handleRefreshUrlPlaylist}
        onClearPlaylist={handleClearPlaylist}
        onOpenWorkerModal={() => setShowWorkerModal(true)}
      />

      {/* Shared Stream Worker Gateway Settings Modal */}
      {showWorkerModal && (
        <div
          className="cf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWorkerModal(false);
          }}
        >
          <div className="cf-modal-card">
            <div className="cf-modal-header">
              <div className="cf-modal-title">
                <Cloud size={20} className="cf-modal-icon" />
                <h3>{t('iptv.workerModal.title')}</h3>
              </div>
              <button
                type="button"
                className="cf-modal-close-btn"
                onClick={() => setShowWorkerModal(false)}
                aria-label={t('app.close')}
              >
                ✕
              </button>
            </div>

            <p className="cf-modal-desc">
              <RichText text={t('iptv.workerModal.desc')} />
            </p>

            <WorkerPairingPanel
              onPaired={(pairedUrl, pairedToken) => {
                const cleanedUrl = pairedUrl.trim().replace(/\/+$/, '');
                const cleanedToken = pairedToken.trim();
                setWorkerUrlInput(cleanedUrl);
                setWorkerTokenInput(cleanedToken);
                setSavedCloudflareWorkerUrl(cleanedUrl);
                setSavedCloudflareWorkerToken(cleanedToken);
                setWorkerActive(Boolean(cleanedUrl));
                clearIptvTransportHints();
                setReconnectNonce((n) => n + 1);
              }}
            />

            <div className="cf-modal-form-group">
              <label htmlFor="iptv-worker-url-input">
                {t('yt.workerModal.urlLabel')}
              </label>
              <input
                id="iptv-worker-url-input"
                type="url"
                placeholder={t('yt.workerModal.urlPlaceholder')}
                value={workerUrlInput}
                onChange={(e) => setWorkerUrlInput(e.target.value)}
                className="cf-modal-input"
              />
            </div>

            <div className="cf-modal-form-group">
              <label htmlFor="iptv-worker-token-input">
                <KeyRound
                  size={12}
                  style={{ verticalAlign: 'middle', marginRight: 5 }}
                />
                {t('yt.workerModal.tokenLabel')}
              </label>
              <input
                id="iptv-worker-token-input"
                type="password"
                placeholder={t('yt.workerModal.tokenPlaceholder')}
                value={workerTokenInput}
                onChange={(e) => setWorkerTokenInput(e.target.value)}
                className="cf-modal-input"
                autoComplete="off"
              />
            </div>

            <div className="cf-modal-actions">
              {workerUrlInput.trim() && (
                <button
                  type="button"
                  className="touch-pill-btn"
                  onClick={() => {
                    const link = buildWorkerMagicLink(
                      workerUrlInput,
                      workerTokenInput
                    );
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(link).catch(() => undefined);
                      setCopiedMagicLink(true);
                      window.setTimeout(() => setCopiedMagicLink(false), 2500);
                    }
                  }}
                >
                  {copiedMagicLink ? <Check size={13} /> : <Copy size={13} />}
                  <span>
                    {copiedMagicLink
                      ? t('yt.workerModal.linkCopied')
                      : t('yt.workerModal.copyLink')}
                  </span>
                </button>
              )}

              <button
                type="button"
                className="touch-pill-btn touch-pill-btn--danger"
                onClick={() => {
                  setSavedCloudflareWorkerUrl('');
                  setSavedCloudflareWorkerToken('');
                  setWorkerUrlInput('');
                  setWorkerTokenInput('');
                  setWorkerActive(false);
                  clearIptvTransportHints();
                  setShowWorkerModal(false);
                  setReconnectNonce((n) => n + 1);
                }}
              >
                {t('app.remove')}
              </button>

              <button
                type="button"
                className="touch-pill-btn touch-pill-btn--primary"
                onClick={() => {
                  const cleanedUrl = workerUrlInput.trim().replace(/\/+$/, '');
                  const cleanedToken = workerTokenInput.trim();
                  setSavedCloudflareWorkerUrl(cleanedUrl);
                  setSavedCloudflareWorkerToken(cleanedToken);
                  setWorkerActive(Boolean(cleanedUrl));
                  clearIptvTransportHints();
                  setShowWorkerModal(false);
                  setReconnectNonce((n) => n + 1);
                }}
              >
                {t('iptv.workerModal.saveAndReconnect')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
