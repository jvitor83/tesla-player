import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  ModuleId,
  YoutubeTabId,
  RepeatMode,
  YouTubeVideo,
  YouTubePlaylist,
  YouTubeSubscription,
  GoogleUserProfile,
  CloudConfig,
} from './types/tesla';
import {
  DEFAULT_FEATURED_VIDEOS,
  DEFAULT_PLAYLISTS,
  DEFAULT_LIKED_VIDEOS,
  DEFAULT_SUBSCRIPTIONS,
  LEGACY_VIDEO_ID_MAP,
  getDefaultFeaturedVideos,
  getDefaultPlaylists,
  getDefaultSubscriptions,
  isMockYouTubePlaylist,
} from './data/mockYoutubeData';
import {
  YOUTUBE_OAUTH_SCOPES,
  extractYouTubeVideoId,
  fetchGoogleUserProfile,
  fetchUserPlaylists,
  fetchPlaylistItems,
  getPlaylistLastModifiedAt,
  hydrateAndSortPlaylistsByRecent,
  sortPlaylistsByRecentlyModified,
  fetchLikedVideos,
  fetchUserSubscriptions,
  fetchSubscriptionFeed,
  fetchChannelUploads,
  fetchTrendingVideos,
  searchYouTubeVideos,
} from './services/youtubeApi';
import { TeslaDock } from './components/TeslaDock';
import { DisclaimerModal } from './components/DisclaimerModal';
import { hasAcceptedDisclaimer } from './services/disclaimerStorage';
import { YouTubePlayerDeck } from './components/YouTubePlayerDeck';
import {
  YouTubeModulePanel,
  type HomeFeedMode,
} from './components/YouTubeModulePanel';
import { YouTubeSaveToPlaylistModal } from './components/YouTubeSaveToPlaylistModal';
import { RoadmapAndCloudView } from './components/RoadmapAndCloudView';
import { IptvModuleView } from './components/IptvModuleView';
import { SettingsView } from './components/SettingsView';
import {
  applyWorkerConfigFromUrlHash,
  getSavedCloudflareWorkerToken,
  getSavedCloudflareWorkerUrl,
} from './services/corsStreamResolver';
import { clearIptvTransportHints } from './services/iptv/iptvTransport';
import { getCurrentRegionCode, t, useI18n } from './i18n';

const STORAGE_KEYS = {
  CLOUD_CONFIG: 'tesla_play_cloud_config_v1',
  USER_PROFILE: 'tesla_play_oauth_profile_v1',
  SAVED_ACCOUNTS: 'tesla_play_oauth_accounts_v1',
  WATCH_HISTORY: 'tesla_play_watch_history_v1',
  LIKED_VIDEOS: 'tesla_play_liked_videos_v1',
  RESUME_STATE: 'tesla_play_resume_state_v1',
  ACTIVE_MODULE: 'tesla_play_active_module_v1',
  ACTIVE_YOUTUBE_TAB: 'tesla_play_youtube_tab_v1',
};

const TOKEN_RENEW_BUFFER_MS = 5 * 60_000; // Renew 5 minutes before 1h expiration
const SILENT_RENEW_COOLDOWN_MS = 2 * 60_000;
const RESUME_PERSIST_INTERVAL_MS = 3_000;
const MAX_RESUME_QUEUE_ITEMS = 50;

interface AccountResumeState {
  video: YouTubeVideo;
  queue: YouTubeVideo[];
  queueIndex: number;
  playlistTitle: string;
  currentTimeSec: number;
  updatedAt: number;
}

type AccountResumeMap = Record<string, AccountResumeState>;

function accountMatches(a: GoogleUserProfile, b: GoogleUserProfile): boolean {
  if (a.sub && b.sub) return a.sub === b.sub;
  if (a.email && b.email) {
    return a.email.toLowerCase() === b.email.toLowerCase();
  }
  return a.name.toLowerCase() === b.name.toLowerCase();
}

function getAccountResumeKeys(profile: GoogleUserProfile | null): string[] {
  if (!profile) return ['guest'];
  const keys: string[] = [];
  if (profile.sub) keys.push(`sub:${profile.sub}`);
  if (profile.email) keys.push(`email:${profile.email.toLowerCase()}`);
  if (profile.name) keys.push(`name:${profile.name.toLowerCase()}`);
  return keys.length > 0 ? keys : ['guest'];
}

function normalizeLegacyVideoList(list: YouTubeVideo[]): YouTubeVideo[] {
  return list.map((item) => {
    const mappedId = LEGACY_VIDEO_ID_MAP[item.id] || item.id;
    const catalogMatch = DEFAULT_FEATURED_VIDEOS.find((v) => v.id === mappedId);
    return catalogMatch || { ...item, id: mappedId };
  });
}

function readResumeMap(): AccountResumeMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RESUME_STATE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as AccountResumeMap;
    }
  } catch {
    // ignore malformed localStorage
  }
  return {};
}

function loadResumeStateForProfile(
  profile: GoogleUserProfile | null
): AccountResumeState | null {
  const map = readResumeMap();
  const keys = getAccountResumeKeys(profile);

  for (const key of keys) {
    const entry = map[key];
    if (!entry || !entry.video || typeof entry.video.id !== 'string' || !entry.video.id) {
      continue;
    }

    const [normalizedVideo] = normalizeLegacyVideoList([entry.video]);
    const rawQueue =
      Array.isArray(entry.queue) && entry.queue.length > 0
        ? normalizeLegacyVideoList(entry.queue).filter((v) => Boolean(v?.id))
        : [normalizedVideo];
    const safeQueue = rawQueue.length > 0 ? rawQueue : [normalizedVideo];

    let safeIndex =
      typeof entry.queueIndex === 'number' && Number.isFinite(entry.queueIndex)
        ? Math.max(0, Math.min(Math.floor(entry.queueIndex), safeQueue.length - 1))
        : 0;
    if (safeQueue[safeIndex]?.id !== normalizedVideo.id) {
      const foundIdx = safeQueue.findIndex((v) => v.id === normalizedVideo.id);
      if (foundIdx >= 0) {
        safeIndex = foundIdx;
      } else {
        safeQueue.unshift(normalizedVideo);
        safeIndex = 0;
      }
    }

    const safeTime =
      typeof entry.currentTimeSec === 'number' &&
      Number.isFinite(entry.currentTimeSec)
        ? Math.max(0, Math.floor(entry.currentTimeSec))
        : 0;

    return {
      video: normalizedVideo,
      queue: safeQueue,
      queueIndex: safeIndex,
      playlistTitle:
        typeof entry.playlistTitle === 'string' && entry.playlistTitle.trim()
          ? entry.playlistTitle
          : t('app.lastPlayback'),
      currentTimeSec: safeTime,
      updatedAt:
        typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
          ? entry.updatedAt
          : 0,
    };
  }

  return null;
}

function saveResumeStateForProfile(
  profile: GoogleUserProfile | null,
  state: AccountResumeState
): void {
  if (!state.video?.id) return;
  const keys = getAccountResumeKeys(profile);
  const primaryKey = keys[0];

  let trimmedQueue = state.queue.length > 0 ? state.queue : [state.video];
  let trimmedIndex = Math.max(
    0,
    Math.min(state.queueIndex, trimmedQueue.length - 1)
  );
  if (trimmedQueue.length > MAX_RESUME_QUEUE_ITEMS) {
    const half = Math.floor(MAX_RESUME_QUEUE_ITEMS / 2);
    let start = Math.max(0, trimmedIndex - half);
    if (start + MAX_RESUME_QUEUE_ITEMS > trimmedQueue.length) {
      start = trimmedQueue.length - MAX_RESUME_QUEUE_ITEMS;
    }
    trimmedQueue = trimmedQueue.slice(start, start + MAX_RESUME_QUEUE_ITEMS);
    trimmedIndex = trimmedIndex - start;
  }

  const sanitized: AccountResumeState = {
    video: state.video,
    queue: trimmedQueue,
    queueIndex: trimmedIndex,
    playlistTitle: state.playlistTitle || t('app.lastPlayback'),
    currentTimeSec: Math.max(0, Math.floor(state.currentTimeSec || 0)),
    updatedAt: state.updatedAt || Date.now(),
  };

  try {
    const map = readResumeMap();
    for (const fallbackKey of keys.slice(1)) {
      if (fallbackKey !== primaryKey && fallbackKey in map) {
        delete map[fallbackKey];
      }
    }
    map[primaryKey] = sanitized;
    localStorage.setItem(STORAGE_KEYS.RESUME_STATE, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function removeResumeStateForProfile(profile: GoogleUserProfile): void {
  try {
    const map = readResumeMap();
    const keys = getAccountResumeKeys(profile);
    let changed = false;
    for (const key of keys) {
      if (key in map) {
        delete map[key];
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(STORAGE_KEYS.RESUME_STATE, JSON.stringify(map));
    }
  } catch {
    // ignore
  }
}

export function App() {
  const {
    language,
    t,
    applyGoogleAccountLocale,
    clearGoogleAccountLocale,
  } = useI18n();
  const [disclaimerAccepted, setDisclaimerAccepted] = useState<boolean>(() =>
    hasAcceptedDisclaimer()
  );
  // Navigation State (persisted across reloads so user returns right where they left off)
  const [activeModule, setActiveModule] = useState<ModuleId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_MODULE);
      if (saved === 'iptv' || saved === 'youtube') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'youtube';
  });
  const lastMediaModuleRef = useRef<'youtube' | 'iptv'>(
    activeModule === 'iptv' ? 'iptv' : 'youtube'
  );
  const [activeYoutubeTab, setActiveYoutubeTab] = useState<YoutubeTabId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_YOUTUBE_TAB);
      if (
        saved === 'home' ||
        saved === 'playlists' ||
        saved === 'library' ||
        saved === 'subscriptions'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'home';
  });
  const [isViewportMaximized, setIsViewportMaximized] = useState<boolean>(false);

  // Global Stream Worker Gateway state (shared by YouTube & IPTV, configured in Settings)
  const [workerUrl, setWorkerUrl] = useState<string>(() =>
    getSavedCloudflareWorkerUrl()
  );
  const [hasWorkerToken, setHasWorkerToken] = useState<boolean>(() =>
    Boolean(getSavedCloudflareWorkerToken())
  );
  const [workerConfigVersion, setWorkerConfigVersion] = useState<number>(0);
  const [isWorkerModalOpen, setIsWorkerModalOpen] = useState<boolean>(false);

  const handleWorkerConfigChanged = useCallback(() => {
    setWorkerUrl(getSavedCloudflareWorkerUrl());
    setHasWorkerToken(Boolean(getSavedCloudflareWorkerToken()));
    setWorkerConfigVersion((v) => v + 1);
  }, []);

  const handleOpenWorkerSettings = useCallback(() => {
    setIsViewportMaximized(false);
    setIsWorkerModalOpen(true);
    setActiveModule('settings');
  }, []);

  // Support applying #worker=...&token=... dynamically on any screen
  useEffect(() => {
    const onHashChange = () => {
      const result = applyWorkerConfigFromUrlHash();
      if (result.applied) {
        clearIptvTransportHints();
        setWorkerUrl(result.workerUrl);
        setHasWorkerToken(Boolean(result.workerToken));
        setWorkerConfigVersion((v) => v + 1);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (activeModule === 'youtube' || activeModule === 'iptv') {
      lastMediaModuleRef.current = activeModule;
      try {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_MODULE, activeModule);
      } catch {
        // ignore
      }
    }
  }, [activeModule]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_YOUTUBE_TAB, activeYoutubeTab);
    } catch {
      // ignore
    }
  }, [activeYoutubeTab]);

  // Cloud Config (Environment variables or localStorage)
  const [cloudConfig, setCloudConfig] = useState<CloudConfig>(() => {
    const envClientId =
      (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
    const envApiKey =
      (import.meta.env.VITE_YOUTUBE_API_KEY as string | undefined) || '';
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CLOUD_CONFIG);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CloudConfig>;
        return {
          googleClientId: parsed.googleClientId || envClientId,
          youtubeApiKey: parsed.youtubeApiKey || envApiKey,
        };
      }
    } catch {
      // ignore
    }
    return {
      googleClientId: envClientId,
      youtubeApiKey: envApiKey,
    };
  });

  // Persisted Google OAuth 2.0 Accounts List (survives token expiration)
  const [savedAccounts, setSavedAccounts] = useState<GoogleUserProfile[]>(() => {
    try {
      const rawList = localStorage.getItem(STORAGE_KEYS.SAVED_ACCOUNTS);
      if (rawList) {
        const parsed = JSON.parse(rawList) as GoogleUserProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
      // Migrate existing single profile if present
      const rawSingle = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
      if (rawSingle) {
        const single = JSON.parse(rawSingle) as GoogleUserProfile;
        if (single?.name) {
          localStorage.setItem(
            STORAGE_KEYS.SAVED_ACCOUNTS,
            JSON.stringify([single])
          );
          return [single];
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Active Google OAuth 2.0 User Profile (keeps selected account identity even if token expired so auto-renewal runs)
  const [userProfile, setUserProfile] = useState<GoogleUserProfile | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
      if (raw) {
        const parsed = JSON.parse(raw) as GoogleUserProfile;
        if (parsed?.name) {
          if (parsed.accessToken && parsed.expiresAt > Date.now()) {
            return parsed;
          }
          return { ...parsed, accessToken: '', expiresAt: 0 };
        }
      }
    } catch {
      // ignore
    }
    return null;
  });

  // Refs for safe, loop-free automatic token renewal
  const hasSyncedAccountRef = useRef<boolean>(false);
  const isRenewingRef = useRef<boolean>(false);
  const authEpochRef = useRef<number>(0);
  const silentRenewBlockedUntilRef = useRef<number>(0);
  const pendingGestureRenewRef = useRef<{
    hint: string;
    syncAfter: boolean;
  } | null>(null);

  // YouTube Data State
  const [videos, setVideos] = useState<YouTubeVideo[]>(DEFAULT_FEATURED_VIDEOS);
  const [subscriptionFeed, setSubscriptionFeed] = useState<YouTubeVideo[]>([]);
  const [trendingVideos, setTrendingVideos] = useState<YouTubeVideo[]>([]);
  const [homeFeedMode, setHomeFeedMode] = useState<HomeFeedMode>('feed');
  const [playlists, setPlaylists] = useState<YouTubePlaylist[]>(DEFAULT_PLAYLISTS);
  const [selectedPlaylist, setSelectedPlaylist] = useState<YouTubePlaylist | null>(
    DEFAULT_PLAYLISTS[0]
  );
  const [likedVideos, setLikedVideos] = useState<YouTubeVideo[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LIKED_VIDEOS);
      if (raw) {
        return normalizeLegacyVideoList(JSON.parse(raw) as YouTubeVideo[]);
      }
    } catch {
      // ignore
    }
    return DEFAULT_LIKED_VIDEOS;
  });
  const [watchHistory, setWatchHistory] = useState<YouTubeVideo[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WATCH_HISTORY);
      if (raw) {
        return normalizeLegacyVideoList(JSON.parse(raw) as YouTubeVideo[]);
      }
    } catch {
      // ignore
    }
    return [DEFAULT_FEATURED_VIDEOS[0], DEFAULT_FEATURED_VIDEOS[1]];
  });
  const [subscriptions, setSubscriptions] = useState<YouTubeSubscription[]>(
    DEFAULT_SUBSCRIPTIONS
  );

  // Player & Queue State (restored from per-account localStorage resume state when available)
  const [initialResume] = useState<AccountResumeState | null>(() =>
    loadResumeStateForProfile(userProfile)
  );
  const defaultQueue = DEFAULT_PLAYLISTS[0].items || DEFAULT_FEATURED_VIDEOS;
  const defaultVideo = defaultQueue[0] || DEFAULT_FEATURED_VIDEOS[0];
  const [queue, setQueue] = useState<YouTubeVideo[]>(
    initialResume?.queue || defaultQueue
  );
  const [currentQueueIndex, setCurrentQueueIndex] = useState<number>(
    initialResume?.queueIndex ?? 0
  );
  const [currentVideo, setCurrentVideo] = useState<YouTubeVideo>(
    initialResume?.video || defaultVideo
  );
  const [activePlaylistTitle, setActivePlaylistTitle] = useState<string>(
    initialResume?.playlistTitle || DEFAULT_PLAYLISTS[0].title
  );
  const [resumeStartSeconds, setResumeStartSeconds] = useState<number>(
    initialResume?.currentTimeSec ?? 0
  );
  const [resumeKey, setResumeKey] = useState<number>(0);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [consecutiveLoadSkips, setConsecutiveLoadSkips] = useState<number>(0);
  const consecutiveLoadSkipsRef = useRef<number>(0);

  const resetConsecutiveLoadSkips = useCallback(() => {
    if (consecutiveLoadSkipsRef.current !== 0) {
      consecutiveLoadSkipsRef.current = 0;
      setConsecutiveLoadSkips(0);
    }
  }, []);

  // Refs for per-account playback resume persistence
  const hasRestoredResumeRef = useRef<boolean>(Boolean(initialResume));
  const activeProfileRef = useRef<GoogleUserProfile | null>(userProfile);
  const latestPlaybackRef = useRef<{
    video: YouTubeVideo;
    queue: YouTubeVideo[];
    queueIndex: number;
    playlistTitle: string;
    currentTimeSec: number;
    durationSec: number;
    dirty: boolean;
  }>({
    video: initialResume?.video || defaultVideo,
    queue: initialResume?.queue || defaultQueue,
    queueIndex: initialResume?.queueIndex ?? 0,
    playlistTitle: initialResume?.playlistTitle || DEFAULT_PLAYLISTS[0].title,
    currentTimeSec: initialResume?.currentTimeSec ?? 0,
    durationSec: 0,
    dirty: false,
  });
  const lastResumePersistAtRef = useRef<number>(0);

  useEffect(() => {
    activeProfileRef.current = userProfile;
  }, [userProfile]);

  const persistResumeSnapshot = useCallback(
    (
      profile: GoogleUserProfile | null,
      snapshot: {
        video: YouTubeVideo;
        queue: YouTubeVideo[];
        queueIndex: number;
        playlistTitle: string;
        currentTimeSec: number;
        durationSec: number;
      }
    ) => {
      const effectiveTime =
        snapshot.durationSec > 10 &&
        snapshot.currentTimeSec >= snapshot.durationSec - 4
          ? 0
          : Math.max(0, Math.floor(snapshot.currentTimeSec || 0));
      saveResumeStateForProfile(profile, {
        video: snapshot.video,
        queue: snapshot.queue,
        queueIndex: snapshot.queueIndex,
        playlistTitle: snapshot.playlistTitle,
        currentTimeSec: effectiveTime,
        updatedAt: Date.now(),
      });
      lastResumePersistAtRef.current = Date.now();
      latestPlaybackRef.current.dirty = false;
    },
    []
  );

  const flushActiveAccountResume = useCallback(() => {
    if (!latestPlaybackRef.current.dirty) return;
    persistResumeSnapshot(activeProfileRef.current, latestPlaybackRef.current);
  }, [persistResumeSnapshot]);

  const restorePlaybackForProfile = useCallback(
    (profile: GoogleUserProfile | null): boolean => {
      resetConsecutiveLoadSkips();
      const saved = loadResumeStateForProfile(profile);
      if (saved) {
        setQueue(saved.queue);
        setCurrentQueueIndex(saved.queueIndex);
        setCurrentVideo(saved.video);
        setActivePlaylistTitle(saved.playlistTitle);
        setResumeStartSeconds(saved.currentTimeSec);
        setResumeKey((k) => k + 1);
        hasRestoredResumeRef.current = true;
        latestPlaybackRef.current = {
          video: saved.video,
          queue: saved.queue,
          queueIndex: saved.queueIndex,
          playlistTitle: saved.playlistTitle,
          currentTimeSec: saved.currentTimeSec,
          durationSec: 0,
          dirty: false,
        };
        return true;
      }
      setResumeStartSeconds(0);
      hasRestoredResumeRef.current = false;
      return false;
    },
    [resetConsecutiveLoadSkips]
  );

  const resetPlaybackToDefaultCatalog = useCallback(() => {
    resetConsecutiveLoadSkips();
    const fallbackQueue = DEFAULT_PLAYLISTS[0].items || DEFAULT_FEATURED_VIDEOS;
    const fallbackVideo = fallbackQueue[0] || DEFAULT_FEATURED_VIDEOS[0];
    setQueue(fallbackQueue);
    setCurrentQueueIndex(0);
    setCurrentVideo(fallbackVideo);
    setActivePlaylistTitle(DEFAULT_PLAYLISTS[0].title);
    setResumeStartSeconds(0);
    setResumeKey((k) => k + 1);
    hasRestoredResumeRef.current = false;
    latestPlaybackRef.current = {
      video: fallbackVideo,
      queue: fallbackQueue,
      queueIndex: 0,
      playlistTitle: DEFAULT_PLAYLISTS[0].title,
      currentTimeSec: 0,
      durationSec: 0,
      dirty: false,
    };
  }, [resetConsecutiveLoadSkips]);

  // Persist active account playback progress (throttled every ~3s, immediately when reaching end)
  const handlePlaybackProgress = useCallback(
    (currentTimeSec: number, durationSec: number) => {
      // Ignore reset/loading ticks before stream duration is known so we never clobber a saved timestamp
      if (durationSec <= 0) return;

      resetConsecutiveLoadSkips();

      const reachedEnd =
        durationSec > 10 && currentTimeSec >= durationSec - 4;
      const effectiveTime = reachedEnd
        ? 0
        : Math.max(0, Math.floor(currentTimeSec));

      latestPlaybackRef.current.currentTimeSec = effectiveTime;
      latestPlaybackRef.current.durationSec = durationSec;
      latestPlaybackRef.current.dirty = true;

      const now = Date.now();
      if (
        reachedEnd ||
        now - lastResumePersistAtRef.current >= RESUME_PERSIST_INTERVAL_MS
      ) {
        persistResumeSnapshot(
          activeProfileRef.current,
          latestPlaybackRef.current
        );
      }
    },
    [persistResumeSnapshot, resetConsecutiveLoadSkips]
  );

  // Flush exact playback timestamp on page unload, sleep, or tab hide (important for Tesla browser)
  useEffect(() => {
    const handleFlush = () => {
      flushActiveAccountResume();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushActiveAccountResume();
      }
    };
    window.addEventListener('beforeunload', handleFlush);
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', handleFlush);
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushActiveAccountResume]);

  // API Loading & Status Feedback
  const [isLoadingApi, setIsLoadingApi] = useState<boolean>(false);
  const [apiStatusBanner, setApiStatusBanner] = useState<string | null>(null);

  // YouTube Save-to-Playlist / Create-Playlist Modal State
  const [playlistModalState, setPlaylistModalState] = useState<{
    open: boolean;
    video: YouTubeVideo | null;
  }>({
    open: false,
    video: null,
  });
  const playlistOrderDirtyRef = useRef<boolean>(false);

  // Keyboard Escape handler to exit CSS Viewport Maximization
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        isViewportMaximized &&
        !playlistModalState.open
      ) {
        setIsViewportMaximized(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewportMaximized, playlistModalState.open]);

  // Record video to local Watch History
  const pushToWatchHistory = useCallback((video: YouTubeVideo) => {
    setWatchHistory((prev) => {
      const filtered = prev.filter((v) => v.id !== video.id);
      const updated = [video, ...filtered].slice(0, 30);
      localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(updated));
      return updated;
    });
  }, []);

  // Select a video & optional queue
  const handleSelectVideo = useCallback(
    (
      video: YouTubeVideo,
      customQueue?: YouTubeVideo[],
      playlistTitle?: string,
      options?: { repeatMode?: RepeatMode }
    ) => {
      const nextQueue =
        customQueue && customQueue.length > 0 ? customQueue : queue;
      const foundIdx = nextQueue.findIndex((item) => item.id === video.id);
      const nextIndex =
        customQueue && customQueue.length > 0
          ? foundIdx >= 0
            ? foundIdx
            : 0
          : foundIdx >= 0
          ? foundIdx
          : currentQueueIndex;
      const nextTitle = playlistTitle || activePlaylistTitle;

      setResumeStartSeconds(0);
      resetConsecutiveLoadSkips();
      setCurrentVideo(video);
      pushToWatchHistory(video);
      if (customQueue && customQueue.length > 0) {
        setQueue(customQueue);
        setCurrentQueueIndex(nextIndex);
      }
      if (playlistTitle) {
        setActivePlaylistTitle(playlistTitle);
      }
      if (options?.repeatMode) {
        setRepeatMode(options.repeatMode);
      }

      hasRestoredResumeRef.current = true;
      latestPlaybackRef.current = {
        video,
        queue: nextQueue,
        queueIndex: nextIndex,
        playlistTitle: nextTitle,
        currentTimeSec: 0,
        durationSec: 0,
        dirty: true,
      };
      persistResumeSnapshot(
        activeProfileRef.current,
        latestPlaybackRef.current
      );
    },
    [
      activePlaylistTitle,
      currentQueueIndex,
      persistResumeSnapshot,
      pushToWatchHistory,
      queue,
      resetConsecutiveLoadSkips,
    ]
  );

  // Select a specific video from the active playlist queue drawer
  const handleSelectQueueVideo = useCallback(
    (video: YouTubeVideo, index: number) => {
      setResumeStartSeconds(0);
      resetConsecutiveLoadSkips();
      setCurrentQueueIndex(index);
      setCurrentVideo(video);
      pushToWatchHistory(video);

      hasRestoredResumeRef.current = true;
      latestPlaybackRef.current = {
        video,
        queue,
        queueIndex: index,
        playlistTitle: activePlaylistTitle,
        currentTimeSec: 0,
        durationSec: 0,
        dirty: true,
      };
      persistResumeSnapshot(
        activeProfileRef.current,
        latestPlaybackRef.current
      );
    },
    [
      activePlaylistTitle,
      persistResumeSnapshot,
      pushToWatchHistory,
      queue,
      resetConsecutiveLoadSkips,
    ]
  );

  // Advance playback to a specific index in the current queue
  const advanceToQueueIndex = useCallback(
    (targetIdx: number) => {
      const targetVid = queue[targetIdx];
      if (!targetVid) return;
      setResumeStartSeconds(0);
      setCurrentQueueIndex(targetIdx);
      setCurrentVideo(targetVid);
      if (targetVid.id === currentVideo.id) {
        setResumeKey((k) => k + 1);
      }
      pushToWatchHistory(targetVid);

      hasRestoredResumeRef.current = true;
      latestPlaybackRef.current = {
        video: targetVid,
        queue,
        queueIndex: targetIdx,
        playlistTitle: activePlaylistTitle,
        currentTimeSec: 0,
        durationSec: 0,
        dirty: true,
      };
      persistResumeSnapshot(
        activeProfileRef.current,
        latestPlaybackRef.current
      );
    },
    [
      activePlaylistTitle,
      currentVideo.id,
      persistResumeSnapshot,
      pushToWatchHistory,
      queue,
    ]
  );

  // Cycle repeat mode: off -> queue -> track -> off
  const handleCycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) =>
      prev === 'off' ? 'queue' : prev === 'queue' ? 'track' : 'off'
    );
  }, []);

  // Next / Prev in Continuous Playlist Queue
  const handleNextVideo = useCallback(() => {
    if (queue.length === 0) return;
    resetConsecutiveLoadSkips();
    const nextIdx = (currentQueueIndex + 1) % queue.length;
    advanceToQueueIndex(nextIdx);
  }, [
    advanceToQueueIndex,
    currentQueueIndex,
    queue.length,
    resetConsecutiveLoadSkips,
  ]);

  const handlePrevVideo = useCallback(() => {
    if (queue.length === 0) return;
    resetConsecutiveLoadSkips();
    const prevIdx = (currentQueueIndex - 1 + queue.length) % queue.length;
    advanceToQueueIndex(prevIdx);
  }, [
    advanceToQueueIndex,
    currentQueueIndex,
    queue.length,
    resetConsecutiveLoadSkips,
  ]);

  // End-of-video behavior according to active repeatMode
  const handleVideoEnded = useCallback(() => {
    if (queue.length === 0) return;
    resetConsecutiveLoadSkips();
    if (repeatMode === 'track') {
      setResumeStartSeconds(0);
      setResumeKey((k) => k + 1);
      return;
    }
    if (repeatMode === 'queue') {
      const nextIdx = (currentQueueIndex + 1) % queue.length;
      advanceToQueueIndex(nextIdx);
      return;
    }
    // repeatMode === 'off': advance through the queue and stop after the last item
    const nextIdx = currentQueueIndex + 1;
    if (nextIdx < queue.length) {
      advanceToQueueIndex(nextIdx);
    }
  }, [
    advanceToQueueIndex,
    currentQueueIndex,
    queue.length,
    repeatMode,
    resetConsecutiveLoadSkips,
  ]);

  // Skip to the next track in the queue after a video fails all auto-retry attempts,
  // stopping if the whole queue fails consecutively (e.g. offline) or at the end when repeat is off.
  const handleVideoLoadFailed = useCallback((): boolean => {
    if (queue.length <= 1) return false;
    if (consecutiveLoadSkipsRef.current >= queue.length - 1) return false;

    const nextIdx =
      repeatMode === 'off'
        ? currentQueueIndex + 1
        : (currentQueueIndex + 1) % queue.length;

    if (nextIdx >= queue.length || nextIdx === currentQueueIndex) {
      return false;
    }

    const nextSkipCount = consecutiveLoadSkipsRef.current + 1;
    consecutiveLoadSkipsRef.current = nextSkipCount;
    setConsecutiveLoadSkips(nextSkipCount);
    advanceToQueueIndex(nextIdx);
    return true;
  }, [advanceToQueueIndex, currentQueueIndex, queue.length, repeatMode]);

  // Keep built-in demo catalog localized when switching languages while logged out
  useEffect(() => {
    if (userProfile) return;
    const localizedVideos = getDefaultFeaturedVideos(language);
    const localizedPlaylists = getDefaultPlaylists(language);
    const localizedSubs = getDefaultSubscriptions(language);
    setVideos((prev) =>
      prev.length > 0 && prev.every((v) => localizedVideos.some((d) => d.id === v.id))
        ? localizedVideos
        : prev
    );
    setPlaylists((prev) =>
      prev.every((p) => localizedPlaylists.some((d) => d.id === p.id))
        ? localizedPlaylists
        : prev
    );
    setSubscriptions((prev) =>
      prev.every((s) => localizedSubs.some((d) => d.id === s.id))
        ? localizedSubs
        : prev
    );
  }, [language, userProfile]);

  // Synchronize playlists.list, videos.list (myRating=like), subscriptions.list and Home subscription feed via YouTube Data API v3
  const syncYoutubeAccountData = useCallback(
    async (
      accessToken: string,
      options?: { preserveActivePlayback?: boolean }
    ) => {
      setIsLoadingApi(true);
      setApiStatusBanner(t('yt.status.syncing'));
      try {
        const [userPlaylists, userLiked, userSubs] = await Promise.allSettled([
          fetchUserPlaylists(accessToken),
          fetchLikedVideos(accessToken),
          fetchUserSubscriptions(accessToken),
        ]);

        const allUnauthorized = [userPlaylists, userLiked, userSubs].every(
          (r) =>
            r.status === 'rejected' &&
            String(
              r.reason instanceof Error ? r.reason.message : r.reason
            ).includes('(401)')
        );
        if (allUnauthorized) {
          hasSyncedAccountRef.current = false;
          setUserProfile((prev) =>
            prev ? { ...prev, accessToken: '', expiresAt: 0 } : null
          );
          setApiStatusBanner(t('yt.status.tokenExpiredRenewing'));
          return;
        }

        // Start building chronological subscription feed immediately in parallel with playlist hydration
        const feedPromise: Promise<YouTubeVideo[]> =
          userSubs.status === 'fulfilled' && userSubs.value.length > 0
            ? fetchSubscriptionFeed(userSubs.value, accessToken).catch(() => [])
            : Promise.resolve([]);

        if (userSubs.status === 'fulfilled' && userSubs.value.length > 0) {
          setSubscriptions(userSubs.value);
        }

        const shouldPreservePlayback =
          Boolean(options?.preserveActivePlayback) ||
          hasRestoredResumeRef.current;
        let loadedPlayerQueue = shouldPreservePlayback;
        let fallbackHomeVideos: YouTubeVideo[] = [];

        if (
          userPlaylists.status === 'fulfilled' &&
          userPlaylists.value.length > 0
        ) {
          const sortedUserPlaylists = await hydrateAndSortPlaylistsByRecent(
            userPlaylists.value,
            accessToken
          );
          const activePl =
            sortedUserPlaylists.find((pl) => pl.items && pl.items.length > 0) ||
            sortedUserPlaylists[0];
          setPlaylists([...sortedUserPlaylists, ...getDefaultPlaylists()]);
          setSelectedPlaylist(activePl);
          if (activePl.items && activePl.items.length > 0) {
            fallbackHomeVideos = activePl.items;
            if (!loadedPlayerQueue && !hasRestoredResumeRef.current) {
              setResumeStartSeconds(0);
              setQueue(activePl.items);
              setCurrentQueueIndex(0);
              setCurrentVideo(activePl.items[0]);
              setActivePlaylistTitle(activePl.title);
              latestPlaybackRef.current = {
                video: activePl.items[0],
                queue: activePl.items,
                queueIndex: 0,
                playlistTitle: activePl.title,
                currentTimeSec: 0,
                durationSec: 0,
                dirty: false,
              };
              loadedPlayerQueue = true;
            }
          }
        }

        if (userLiked.status === 'fulfilled' && userLiked.value.length > 0) {
          setLikedVideos(userLiked.value);
          if (fallbackHomeVideos.length === 0) {
            fallbackHomeVideos = userLiked.value;
          }
          if (!loadedPlayerQueue && !hasRestoredResumeRef.current) {
            const likedTitle = t('yt.library.likedTitle');
            setResumeStartSeconds(0);
            setQueue(userLiked.value);
            setCurrentQueueIndex(0);
            setCurrentVideo(userLiked.value[0]);
            setActivePlaylistTitle(likedTitle);
            latestPlaybackRef.current = {
              video: userLiked.value[0],
              queue: userLiked.value,
              queueIndex: 0,
              playlistTitle: likedTitle,
              currentTimeSec: 0,
              durationSec: 0,
              dirty: false,
            };
            loadedPlayerQueue = true;
          }
        }

        const feedVideos = await feedPromise;
        setTrendingVideos([]);
        setHomeFeedMode('feed');
        if (feedVideos.length > 0) {
          setSubscriptionFeed(feedVideos);
          setVideos(feedVideos);
          if (!loadedPlayerQueue && !hasRestoredResumeRef.current) {
            const feedTitle = t('yt.home.subscriptionFeed');
            setResumeStartSeconds(0);
            setQueue(feedVideos);
            setCurrentQueueIndex(0);
            setCurrentVideo(feedVideos[0]);
            setActivePlaylistTitle(feedTitle);
            latestPlaybackRef.current = {
              video: feedVideos[0],
              queue: feedVideos,
              queueIndex: 0,
              playlistTitle: feedTitle,
              currentTimeSec: 0,
              durationSec: 0,
              dirty: false,
            };
          }
        } else if (fallbackHomeVideos.length > 0) {
          setVideos(fallbackHomeVideos);
        }

        hasSyncedAccountRef.current = true;
        setApiStatusBanner(
          feedVideos.length > 0
            ? t('yt.status.syncedWithFeed', { count: feedVideos.length })
            : t('yt.status.syncedGeneric')
        );
        setTimeout(() => setApiStatusBanner(null), 5000);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : t('yt.status.apiQueryFailed');
        setApiStatusBanner(msg);
      } finally {
        setIsLoadingApi(false);
      }
    },
    [t]
  );

  const upsertSavedAccount = useCallback((profile: GoogleUserProfile) => {
    setSavedAccounts((prev) => {
      const filtered = prev.filter((acc) => !accountMatches(acc, profile));
      const updated = [profile, ...filtered];
      localStorage.setItem(
        STORAGE_KEYS.SAVED_ACCOUNTS,
        JSON.stringify(updated)
      );
      return updated;
    });
  }, []);

  // Automatically sync user playlists and Google account locale on initial mount if a valid OAuth token is present
  useEffect(() => {
    if (userProfile?.accessToken && userProfile.expiresAt > Date.now()) {
      if (userProfile.locale) {
        applyGoogleAccountLocale(userProfile.locale);
      } else {
        // Hydrate locale for accounts persisted before i18n support
        void fetchGoogleUserProfile(
          userProfile.accessToken,
          Math.max(
            60,
            Math.floor((userProfile.expiresAt - Date.now()) / 1000)
          )
        )
          .then((fresh) => {
            if (fresh.locale) {
              const enriched: GoogleUserProfile = {
                ...userProfile,
                locale: fresh.locale,
              };
              activeProfileRef.current = enriched;
              setUserProfile(enriched);
              upsertSavedAccount(enriched);
              localStorage.setItem(
                STORAGE_KEYS.USER_PROFILE,
                JSON.stringify(enriched)
              );
              applyGoogleAccountLocale(fresh.locale);
            }
          })
          .catch(() => {
            // Non-fatal locale lookup failure
          });
      }
      syncYoutubeAccountData(userProfile.accessToken, {
        preserveActivePlayback: hasRestoredResumeRef.current,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reusable Google Identity Services OAuth 2.0 Token Request (supports silent auto-renewal & fallback)
  const requestGoogleAccessToken = useCallback(
    (options: {
      prompt?: string;
      hint?: string;
      allowInteractiveFallback?: boolean;
      silent?: boolean;
      syncAfter?: boolean;
    }) => {
      if (!cloudConfig.googleClientId) {
        if (!options.silent) {
          setActiveModule('roadmap');
          setApiStatusBanner(t('yt.status.missingClientId'));
        }
        return;
      }

      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        if (!options.silent) {
          setApiStatusBanner(t('yt.status.waitingGsi'));
        }
        return;
      }

      if (options.silent && isRenewingRef.current) {
        return;
      }

      const requestEpoch = options.silent
        ? authEpochRef.current
        : ++authEpochRef.current;

      const runRequest = (prompt: string, hint?: string, canFallback = false) => {
        isRenewingRef.current = true;
        const safetyTimer = window.setTimeout(() => {
          isRenewingRef.current = false;
        }, 30_000);

        const finishAttempt = () => {
          window.clearTimeout(safetyTimer);
          isRenewingRef.current = false;
        };

        const tokenClient = oauth2.initTokenClient({
          client_id: cloudConfig.googleClientId,
          scope: YOUTUBE_OAUTH_SCOPES,
          hint,
          callback: async (response) => {
            finishAttempt();
            if (requestEpoch !== authEpochRef.current) {
              return;
            }

            if (response.error || !response.access_token) {
              const needsInteraction =
                response.error === 'interaction_required' ||
                response.error === 'consent_required' ||
                response.error === 'login_required';
              if (canFallback && needsInteraction) {
                runRequest('select_account', hint, false);
                return;
              }
              if (options.silent) {
                silentRenewBlockedUntilRef.current =
                  Date.now() + SILENT_RENEW_COOLDOWN_MS;
                if (options.syncAfter) {
                  setApiStatusBanner(t('yt.status.sessionExpiredTapTop'));
                }
                return;
              }
              setApiStatusBanner(
                t('yt.status.oauthError', {
                  detail:
                    response.error_description ||
                    response.error ||
                    t('yt.status.accessDenied'),
                })
              );
              return;
            }

            pendingGestureRenewRef.current = null;
            silentRenewBlockedUntilRef.current = 0;

            const profile = await fetchGoogleUserProfile(
              response.access_token,
              response.expires_in,
              response.scope
            );
            if (requestEpoch !== authEpochRef.current) {
              return;
            }

            // Apply Google Account language setting if present (otherwise keep default English)
            applyGoogleAccountLocale(profile.locale);

            const prevProfile = activeProfileRef.current;
            const isSameAccount = Boolean(
              prevProfile && accountMatches(prevProfile, profile)
            );

            let preserveActivePlayback = hasRestoredResumeRef.current;
            if (!isSameAccount) {
              flushActiveAccountResume();
              activeProfileRef.current = profile;
              preserveActivePlayback = restorePlaybackForProfile(profile);
            } else {
              activeProfileRef.current = profile;
            }

            upsertSavedAccount(profile);
            setUserProfile(profile);
            localStorage.setItem(
              STORAGE_KEYS.USER_PROFILE,
              JSON.stringify(profile)
            );
            if (!options.silent) {
              setActiveModule('youtube');
            }
            if (options.syncAfter !== false) {
              await syncYoutubeAccountData(response.access_token, {
                preserveActivePlayback,
              });
            }
          },
          error_callback: (err) => {
            finishAttempt();
            if (requestEpoch !== authEpochRef.current) {
              return;
            }
            if (options.silent) {
              if (err.type === 'popup_failed_to_open' && hint) {
                // Browser blocked background popup: arm one-shot renewal on next user click
                pendingGestureRenewRef.current = {
                  hint,
                  syncAfter: Boolean(options.syncAfter),
                };
              } else {
                silentRenewBlockedUntilRef.current =
                  Date.now() + SILENT_RENEW_COOLDOWN_MS;
              }
              return;
            }
            setApiStatusBanner(
              t('yt.status.oauthPopupInterrupted', {
                detail:
                  err.message ||
                  err.type ||
                  t('yt.status.checkAuthorizedOrigin'),
              })
            );
          },
        });

        tokenClient.requestAccessToken({ prompt, hint });
      };

      runRequest(
        options.prompt ?? 'select_account',
        options.hint,
        Boolean(options.allowInteractiveFallback)
      );
    },
    [
      applyGoogleAccountLocale,
      cloudConfig.googleClientId,
      flushActiveAccountResume,
      restorePlaybackForProfile,
      syncYoutubeAccountData,
      t,
      upsertSavedAccount,
    ]
  );

  // Proactive automatic token renewal for the currently selected account:
  // 1) Renews 5 minutes before 1h expiry (without interrupting playback)
  // 2) Renews on startup if the selected account expired while the app was closed
  // 3) Checks again on window focus / online / every 60s (handles vehicle sleep/wake)
  useEffect(() => {
    if (!userProfile || !cloudConfig.googleClientId) {
      return;
    }
    const hint = userProfile.email || userProfile.sub;
    if (!hint) {
      return;
    }

    let cancelled = false;
    let renewTimer: number | null = null;
    let gisPollTimer: number | null = null;

    const triggerSilentRenew = () => {
      if (cancelled || isRenewingRef.current) return;
      if (Date.now() < silentRenewBlockedUntilRef.current) return;

      const attempt = (retriesLeft: number) => {
        if (cancelled) return;
        if (window.google?.accounts?.oauth2) {
          requestGoogleAccessToken({
            prompt: '',
            hint,
            silent: true,
            allowInteractiveFallback: false,
            syncAfter: !hasSyncedAccountRef.current,
          });
          return;
        }
        if (retriesLeft > 0) {
          gisPollTimer = window.setTimeout(() => attempt(retriesLeft - 1), 350);
        }
      };

      attempt(30);
    };

    const remainingMs = userProfile.accessToken
      ? userProfile.expiresAt - Date.now()
      : 0;
    const delayMs = remainingMs - TOKEN_RENEW_BUFFER_MS;

    if (delayMs <= 0) {
      triggerSilentRenew();
    } else {
      renewTimer = window.setTimeout(triggerSilentRenew, delayMs);
    }

    const checkIfRenewalDue = () => {
      if (!userProfile.accessToken) {
        triggerSilentRenew();
        return;
      }
      if (userProfile.expiresAt - Date.now() <= TOKEN_RENEW_BUFFER_MS) {
        triggerSilentRenew();
      }
    };

    const watchdogInterval = window.setInterval(checkIfRenewalDue, 60_000);
    window.addEventListener('focus', checkIfRenewalDue);
    window.addEventListener('online', checkIfRenewalDue);

    return () => {
      cancelled = true;
      if (renewTimer !== null) window.clearTimeout(renewTimer);
      if (gisPollTimer !== null) window.clearTimeout(gisPollTimer);
      window.clearInterval(watchdogInterval);
      window.removeEventListener('focus', checkIfRenewalDue);
      window.removeEventListener('online', checkIfRenewalDue);
    };
  }, [userProfile, cloudConfig.googleClientId, requestGoogleAccessToken]);

  // If a background renewal popup was blocked by browser policy, complete it seamlessly on next click
  useEffect(() => {
    const handleGestureAutoRenew = () => {
      const pending = pendingGestureRenewRef.current;
      if (!pending || isRenewingRef.current) return;
      pendingGestureRenewRef.current = null;
      requestGoogleAccessToken({
        prompt: '',
        hint: pending.hint,
        silent: true,
        allowInteractiveFallback: false,
        syncAfter: pending.syncAfter,
      });
    };

    window.addEventListener('click', handleGestureAutoRenew, true);
    return () => {
      window.removeEventListener('click', handleGestureAutoRenew, true);
    };
  }, [requestGoogleAccessToken]);

  // Trigger Google Identity Services OAuth 2.0 Login / Add Account
  const handleTriggerGoogleLogin = useCallback(() => {
    flushActiveAccountResume();
    hasSyncedAccountRef.current = false;
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    requestGoogleAccessToken({ prompt: 'select_account', syncAfter: true });
  }, [flushActiveAccountResume, requestGoogleAccessToken]);

  const handleAddAccount = useCallback(() => {
    flushActiveAccountResume();
    hasSyncedAccountRef.current = false;
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    requestGoogleAccessToken({ prompt: 'select_account', syncAfter: true });
  }, [flushActiveAccountResume, requestGoogleAccessToken]);

  // Switch to a persisted account (instant if token still valid, otherwise re-auth with hint)
  const handleSwitchAccount = useCallback(
    (account: GoogleUserProfile) => {
      const isSameAccount = Boolean(
        userProfile && accountMatches(userProfile, account)
      );
      flushActiveAccountResume();
      authEpochRef.current += 1;
      hasSyncedAccountRef.current = false;
      pendingGestureRenewRef.current = null;
      silentRenewBlockedUntilRef.current = 0;

      if (account.accessToken && account.expiresAt > Date.now() + 30_000) {
        activeProfileRef.current = account;
        const preserveActivePlayback = isSameAccount
          ? true
          : restorePlaybackForProfile(account);

        applyGoogleAccountLocale(account.locale);
        upsertSavedAccount(account);
        setUserProfile(account);
        localStorage.setItem(
          STORAGE_KEYS.USER_PROFILE,
          JSON.stringify(account)
        );
        setActiveModule('youtube');
        syncYoutubeAccountData(account.accessToken, {
          preserveActivePlayback,
        });
        return;
      }

      const hint = account.email || account.sub;
      setApiStatusBanner(
        t('yt.status.renewingForAccount', { name: account.name })
      );
      if (hint) {
        requestGoogleAccessToken({
          prompt: '',
          hint,
          allowInteractiveFallback: true,
          syncAfter: true,
        });
      } else {
        requestGoogleAccessToken({ prompt: 'select_account', syncAfter: true });
      }
    },
    [
      applyGoogleAccountLocale,
      flushActiveAccountResume,
      requestGoogleAccessToken,
      restorePlaybackForProfile,
      syncYoutubeAccountData,
      t,
      upsertSavedAccount,
      userProfile,
    ]
  );

  // Sync active account (auto-renews first if token expired or near expiry)
  const handleSyncUserData = useCallback(() => {
    if (!userProfile) return;
    if (userProfile.accessToken && userProfile.expiresAt > Date.now() + 60_000) {
      syncYoutubeAccountData(userProfile.accessToken, {
        preserveActivePlayback: true,
      });
      return;
    }
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    const hint = userProfile.email || userProfile.sub;
    setApiStatusBanner(
      t('yt.status.renewingForAccount', { name: userProfile.name })
    );
    requestGoogleAccessToken({
      prompt: hint ? '' : 'select_account',
      hint,
      allowInteractiveFallback: true,
      syncAfter: true,
    });
  }, [userProfile, syncYoutubeAccountData, requestGoogleAccessToken, t]);

  // Logout active session (keeps account saved in vehicle list for quick reconnection)
  const handleLogoutGoogle = useCallback(() => {
    flushActiveAccountResume();
    authEpochRef.current += 1;
    hasSyncedAccountRef.current = false;
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    if (userProfile?.accessToken && window.google?.accounts?.oauth2?.revoke) {
      window.google.accounts.oauth2.revoke(userProfile.accessToken);
    }
    if (userProfile) {
      setSavedAccounts((prev) => {
        const updated = prev.map((acc) =>
          accountMatches(acc, userProfile)
            ? { ...acc, accessToken: '', expiresAt: 0 }
            : acc
        );
        localStorage.setItem(
          STORAGE_KEYS.SAVED_ACCOUNTS,
          JSON.stringify(updated)
        );
        return updated;
      });
    }
    clearGoogleAccountLocale();
    activeProfileRef.current = null;
    setUserProfile(null);
    localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
    setSubscriptionFeed([]);
    setTrendingVideos([]);
    setHomeFeedMode('feed');
    setVideos(getDefaultFeaturedVideos());
    setPlaylists(getDefaultPlaylists());
    setSubscriptions(getDefaultSubscriptions());
    if (!restorePlaybackForProfile(null)) {
      resetPlaybackToDefaultCatalog();
    }
    setApiStatusBanner(t('yt.status.loggedOut'));
  }, [
    clearGoogleAccountLocale,
    flushActiveAccountResume,
    resetPlaybackToDefaultCatalog,
    restorePlaybackForProfile,
    t,
    userProfile,
  ]);

  // Permanently remove a saved account from the vehicle
  const handleRemoveAccount = useCallback(
    (account: GoogleUserProfile) => {
      removeResumeStateForProfile(account);
      setSavedAccounts((prev) => {
        const updated = prev.filter((acc) => !accountMatches(acc, account));
        localStorage.setItem(
          STORAGE_KEYS.SAVED_ACCOUNTS,
          JSON.stringify(updated)
        );
        return updated;
      });

      if (userProfile && accountMatches(userProfile, account)) {
        authEpochRef.current += 1;
        hasSyncedAccountRef.current = false;
        pendingGestureRenewRef.current = null;
        if (userProfile.accessToken && window.google?.accounts?.oauth2?.revoke) {
          window.google.accounts.oauth2.revoke(userProfile.accessToken);
        }
        clearGoogleAccountLocale();
        activeProfileRef.current = null;
        setUserProfile(null);
        localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
        setSubscriptionFeed([]);
        setTrendingVideos([]);
        setHomeFeedMode('feed');
        setVideos(getDefaultFeaturedVideos());
        setPlaylists(getDefaultPlaylists());
        setSubscriptions(getDefaultSubscriptions());
        if (!restorePlaybackForProfile(null)) {
          resetPlaybackToDefaultCatalog();
        }
        setApiStatusBanner(t('yt.status.accountRemoved', { name: account.name }));
      }
    },
    [
      clearGoogleAccountLocale,
      resetPlaybackToDefaultCatalog,
      restorePlaybackForProfile,
      t,
      userProfile,
    ]
  );

  // Select Playlist & load playlistItems.list if needed
  const handleSelectPlaylist = useCallback(
    async (playlist: YouTubePlaylist) => {
      setRepeatMode('queue');
      if (playlist.items && playlist.items.length > 0) {
        setSelectedPlaylist(playlist);
        handleSelectVideo(playlist.items[0], playlist.items, playlist.title, {
          repeatMode: 'queue',
        });
        return;
      }

      setIsLoadingApi(true);
      setApiStatusBanner(
        t('yt.status.loadingPlaylist', { title: playlist.title })
      );
      try {
        const items = await fetchPlaylistItems(
          playlist.id,
          userProfile?.accessToken,
          cloudConfig.youtubeApiKey
        );
        const hydrated: YouTubePlaylist = {
          ...playlist,
          items,
          itemCount: items.length || playlist.itemCount,
          lastModifiedAt: getPlaylistLastModifiedAt(playlist, items),
        };
        setPlaylists((prev) =>
          prev.map((p) => (p.id === playlist.id ? hydrated : p))
        );
        setSelectedPlaylist(hydrated);
        if (hydrated.items && hydrated.items[0]) {
          handleSelectVideo(
            hydrated.items[0],
            hydrated.items,
            hydrated.title,
            { repeatMode: 'queue' }
          );
        }
        setApiStatusBanner(null);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : t('yt.status.playlistQueryError');
        setApiStatusBanner(msg);
      } finally {
        setIsLoadingApi(false);
      }
    },
    [userProfile, cloudConfig.youtubeApiKey, handleSelectVideo, t]
  );

  // Switch Home tab to Subscription Feed
  const handleSelectHomeFeed = useCallback(() => {
    setActiveYoutubeTab('home');
    setHomeFeedMode('feed');
    setVideos(
      subscriptionFeed.length > 0
        ? subscriptionFeed
        : getDefaultFeaturedVideos()
    );
    setApiStatusBanner(null);
  }, [subscriptionFeed]);

  // Switch Home tab to Trending (mostPopular)
  const handleSelectTrending = useCallback(async () => {
    setActiveYoutubeTab('home');
    setHomeFeedMode('trending');

    if (trendingVideos.length > 0) {
      setVideos(trendingVideos);
      setApiStatusBanner(null);
      return;
    }

    if (!userProfile?.accessToken && !cloudConfig.youtubeApiKey) {
      setApiStatusBanner(t('yt.status.trendingRequiresAuth'));
      return;
    }

    setIsLoadingApi(true);
    setApiStatusBanner(t('yt.status.loadingTrending'));
    try {
      const results = await fetchTrendingVideos(
        userProfile?.accessToken,
        cloudConfig.youtubeApiKey,
        getCurrentRegionCode()
      );
      if (results.length > 0) {
        setTrendingVideos(results);
        setVideos(results);
        setApiStatusBanner(null);
      } else {
        setApiStatusBanner(t('yt.status.trendingEmpty'));
      }
    } catch (err) {
      setApiStatusBanner(
        err instanceof Error ? err.message : t('yt.status.trendingError')
      );
    } finally {
      setIsLoadingApi(false);
    }
  }, [trendingVideos, userProfile?.accessToken, cloudConfig.youtubeApiKey, t]);

  // Search Videos or Direct Video URL / ID
  const handleSearchSubmit = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) {
        setHomeFeedMode('feed');
        setVideos(
          subscriptionFeed.length > 0
            ? subscriptionFeed
            : getDefaultFeaturedVideos()
        );
        setApiStatusBanner(null);
        return;
      }

      // Check if user pasted a direct YouTube Video URL or 11-char Video ID
      const directVideoId = extractYouTubeVideoId(trimmed);
      if (directVideoId) {
        const customVideo: YouTubeVideo = {
          id: directVideoId,
          title: t('yt.status.directVideoTitle', { id: directVideoId }),
          channelTitle: t('yt.status.directVideoChannel'),
          thumbnail: `https://i.ytimg.com/vi/${directVideoId}/hqdefault.jpg`,
          publishedAt: t('yt.api.now'),
          duration: '1080p',
        };
        setVideos((prev) => [
          customVideo,
          ...prev.filter((v) => v.id !== directVideoId),
        ]);
        handleSelectVideo(
          customVideo,
          [customVideo, ...queue],
          t('yt.status.directVideoQueue')
        );
        setActiveYoutubeTab('home');
        setHomeFeedMode('search');
        setApiStatusBanner(
          t('yt.status.playingDirectVideo', { id: directVideoId })
        );
        return;
      }

      setActiveYoutubeTab('home');
      setHomeFeedMode('search');

      if (userProfile?.accessToken || cloudConfig.youtubeApiKey) {
        setIsLoadingApi(true);
        setApiStatusBanner(t('yt.status.searchingApi', { query: trimmed }));
        try {
          const results = await searchYouTubeVideos(
            trimmed,
            userProfile?.accessToken,
            cloudConfig.youtubeApiKey
          );
          if (results.length > 0) {
            setVideos(results);
            setApiStatusBanner(null);
            return;
          }
        } catch (err) {
          setApiStatusBanner(
            err instanceof Error
              ? err.message
              : t('yt.status.searchApiFallback')
          );
        } finally {
          setIsLoadingApi(false);
        }
      }

      const baseCatalog =
        subscriptionFeed.length > 0
          ? subscriptionFeed
          : getDefaultFeaturedVideos();
      const lower = trimmed.toLowerCase();
      const filtered = baseCatalog.filter(
        (v) =>
          v.title.toLowerCase().includes(lower) ||
          v.channelTitle.toLowerCase().includes(lower) ||
          (v.description && v.description.toLowerCase().includes(lower))
      );

      if (filtered.length > 0) {
        setVideos(filtered);
        setApiStatusBanner(
          userProfile?.accessToken || cloudConfig.youtubeApiKey
            ? null
            : t('yt.status.searchLocalCount', { count: filtered.length })
        );
      } else {
        setVideos(baseCatalog);
        setApiStatusBanner(t('yt.status.searchTip'));
      }
    },
    [
      userProfile,
      cloudConfig.youtubeApiKey,
      handleSelectVideo,
      queue,
      subscriptionFeed,
      t,
    ]
  );

  // Load videos from a subscribed channel (uses low-quota UU... uploads playlist)
  const handleSelectSubscriptionChannel = useCallback(
    async (sub: YouTubeSubscription) => {
      setActiveYoutubeTab('home');
      setHomeFeedMode('search');
      if (userProfile?.accessToken || cloudConfig.youtubeApiKey) {
        setIsLoadingApi(true);
        setApiStatusBanner(
          t('yt.status.loadingChannelUploads', { title: sub.title })
        );
        try {
          const channelVideos = await fetchChannelUploads(
            sub.channelId,
            userProfile?.accessToken,
            cloudConfig.youtubeApiKey
          );
          if (channelVideos.length > 0) {
            setVideos(channelVideos);
            handleSelectVideo(channelVideos[0], channelVideos, sub.title);
            setApiStatusBanner(null);
            return;
          }
        } catch {
          // fallback below
        } finally {
          setIsLoadingApi(false);
        }
      }

      const defaultCatalog = getDefaultFeaturedVideos();
      const matching = defaultCatalog.filter(
        (v) =>
          v.channelId === sub.channelId ||
          v.channelTitle.toLowerCase().includes(sub.title.toLowerCase())
      );
      const list = matching.length > 0 ? matching : defaultCatalog;
      setVideos(list);
      handleSelectVideo(list[0], list, sub.title);
    },
    [userProfile, cloudConfig.youtubeApiKey, handleSelectVideo, t]
  );

  // YouTube Playlist Modal Handlers (live checkbox add/remove + create new playlist)
  const handleOpenSaveToPlaylist = useCallback((video: YouTubeVideo) => {
    playlistOrderDirtyRef.current = false;
    setPlaylistModalState({ open: true, video });
  }, []);

  const handleOpenCreatePlaylist = useCallback(() => {
    playlistOrderDirtyRef.current = false;
    setPlaylistModalState({ open: true, video: null });
  }, []);

  const handleClosePlaylistModal = useCallback(() => {
    setPlaylistModalState({ open: false, video: null });
    if (playlistOrderDirtyRef.current) {
      playlistOrderDirtyRef.current = false;
      setPlaylists((prev) => {
        const realPlaylists = sortPlaylistsByRecentlyModified(
          prev.filter((pl) => !isMockYouTubePlaylist(pl))
        );
        const mockPlaylists = prev.filter((pl) => isMockYouTubePlaylist(pl));
        return [...realPlaylists, ...mockPlaylists];
      });
    }
  }, []);

  const handleRequestYouTubeWriteAccess = useCallback(() => {
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    const hint = userProfile?.email || userProfile?.sub;
    requestGoogleAccessToken({
      prompt: 'consent',
      hint,
      syncAfter: true,
    });
  }, [requestGoogleAccessToken, userProfile]);

  const handlePlaylistVideoAdded = useCallback(
    (playlistId: string, video: YouTubeVideo, addedAt: number) => {
      playlistOrderDirtyRef.current = true;
      const enrichedVideo: YouTubeVideo = {
        ...video,
        addedToPlaylistAt: addedAt,
      };
      const applyAdd = (pl: YouTubePlaylist): YouTubePlaylist => {
        const alreadyInItems = pl.items?.some((item) => item.id === video.id);
        const nextItems = pl.items
          ? alreadyInItems
            ? pl.items
            : [...pl.items, enrichedVideo]
          : undefined;
        const nextCount = nextItems
          ? Math.max(
              pl.itemCount + (alreadyInItems ? 0 : 1),
              nextItems.length
            )
          : pl.itemCount + 1;
        const hasRealThumb =
          Boolean(pl.thumbnail) &&
          !pl.thumbnail.includes('/vi/default/') &&
          !pl.thumbnail.startsWith('data:');
        return {
          ...pl,
          itemCount: nextCount,
          thumbnail: hasRealThumb
            ? pl.thumbnail
            : video.thumbnail || pl.thumbnail,
          lastModifiedAt: Math.max(pl.lastModifiedAt ?? 0, addedAt),
          items: nextItems,
        };
      };

      setPlaylists((prev) =>
        prev.map((pl) => (pl.id === playlistId ? applyAdd(pl) : pl))
      );
      setSelectedPlaylist((prev) =>
        prev && prev.id === playlistId ? applyAdd(prev) : prev
      );
    },
    []
  );

  const handlePlaylistVideoRemoved = useCallback(
    (playlistId: string, videoId: string) => {
      const applyRemove = (pl: YouTubePlaylist): YouTubePlaylist => {
        const nextItems = pl.items
          ? pl.items.filter((item) => item.id !== videoId)
          : undefined;
        const removedCount =
          pl.items && nextItems ? pl.items.length - nextItems.length : 1;
        const nextCount = nextItems
          ? nextItems.length
          : Math.max(0, pl.itemCount - Math.max(1, removedCount));
        return {
          ...pl,
          itemCount: nextCount,
          items: nextItems,
        };
      };

      setPlaylists((prev) =>
        prev.map((pl) => (pl.id === playlistId ? applyRemove(pl) : pl))
      );
      setSelectedPlaylist((prev) =>
        prev && prev.id === playlistId ? applyRemove(prev) : prev
      );
    },
    []
  );

  const handlePlaylistCreated = useCallback(
    (newPlaylist: YouTubePlaylist, addedVideo: YouTubeVideo | null) => {
      setPlaylists((prev) => {
        const withoutDup = prev.filter((pl) => pl.id !== newPlaylist.id);
        const realPlaylists = [
          newPlaylist,
          ...withoutDup.filter((pl) => !isMockYouTubePlaylist(pl)),
        ];
        const mockPlaylists = withoutDup.filter((pl) =>
          isMockYouTubePlaylist(pl)
        );
        return [...realPlaylists, ...mockPlaylists];
      });
      setSelectedPlaylist((prev) => {
        if (addedVideo === null || !prev || isMockYouTubePlaylist(prev)) {
          return newPlaylist;
        }
        return prev;
      });
    },
    []
  );

  // Save Cloud Config
  const handleSaveCloudConfig = useCallback((newConfig: CloudConfig) => {
    setCloudConfig(newConfig);
    localStorage.setItem(STORAGE_KEYS.CLOUD_CONFIG, JSON.stringify(newConfig));
  }, []);

  const canSkipOnLoadError =
    queue.length > 1 &&
    consecutiveLoadSkips < queue.length - 1 &&
    (repeatMode !== 'off' || currentQueueIndex + 1 < queue.length);

  return (
    <div className="tesla-shell tesla-shell--drive-active">
      {/* Left Navigation Dock (YouTube, IPTV, Disclaimer & Configuration) */}
      <TeslaDock
        activeModule={activeModule}
        onSelectModule={(mod) => {
          if (activeModule === 'youtube' && mod !== 'youtube') {
            flushActiveAccountResume();
          }
          setIsViewportMaximized(false);
          setIsWorkerModalOpen(false);
          handleClosePlaylistModal();
          setActiveModule(mod);
        }}
      />

      {/* Main Content Workspace */}
      <main className="tesla-workspace">
        {/* Active Module: YouTube (Split Cockpit or CSS Full Viewport) */}
        {activeModule === 'youtube' && (
          <div className="youtube-cockpit-grid">
            <YouTubePlayerDeck
              currentVideo={currentVideo}
              queue={queue}
              currentQueueIndex={currentQueueIndex}
              activePlaylistTitle={activePlaylistTitle}
              initialStartSeconds={resumeStartSeconds}
              resumeKey={resumeKey}
              workerConfigVersion={workerConfigVersion}
              isViewportMaximized={isViewportMaximized}
              isModalOpen={playlistModalState.open}
              repeatMode={repeatMode}
              canSkipOnLoadError={canSkipOnLoadError}
              onToggleViewportMaximize={() =>
                setIsViewportMaximized((prev) => !prev)
              }
              onSetViewportMaximized={setIsViewportMaximized}
              onSelectQueueVideo={handleSelectQueueVideo}
              onNextVideo={handleNextVideo}
              onPrevVideo={handlePrevVideo}
              onVideoEnded={handleVideoEnded}
              onLoadFailedSkip={handleVideoLoadFailed}
              onCycleRepeatMode={handleCycleRepeatMode}
              onOpenSaveToPlaylist={handleOpenSaveToPlaylist}
              onPlaybackProgress={handlePlaybackProgress}
            />

            <YouTubeModulePanel
              activeTab={activeYoutubeTab}
              homeFeedMode={homeFeedMode}
              videos={videos}
              playlists={playlists}
              selectedPlaylist={selectedPlaylist}
              likedVideos={likedVideos}
              watchHistory={watchHistory}
              subscriptions={subscriptions}
              currentVideo={currentVideo}
              userProfile={userProfile}
              savedAccounts={savedAccounts}
              isLoadingApi={isLoadingApi}
              apiStatusBanner={apiStatusBanner}
              onSelectTab={(tab) => {
                if (tab === 'home') {
                  if (homeFeedMode === 'trending' && trendingVideos.length > 0) {
                    setVideos(trendingVideos);
                  } else if (subscriptionFeed.length > 0) {
                    setHomeFeedMode('feed');
                    setVideos(subscriptionFeed);
                  }
                }
                setActiveYoutubeTab(tab);
              }}
              onSelectHomeFeed={handleSelectHomeFeed}
              onSelectTrending={handleSelectTrending}
              onSearchSubmit={handleSearchSubmit}
              onSelectVideo={handleSelectVideo}
              onSelectPlaylist={handleSelectPlaylist}
              onSelectSubscriptionChannel={handleSelectSubscriptionChannel}
              onOpenSaveToPlaylist={handleOpenSaveToPlaylist}
              onOpenCreatePlaylist={handleOpenCreatePlaylist}
              onTriggerGoogleLogin={handleTriggerGoogleLogin}
              onSwitchAccount={handleSwitchAccount}
              onAddAccount={handleAddAccount}
              onRemoveAccount={handleRemoveAccount}
              onLogoutGoogle={handleLogoutGoogle}
              onSyncUserData={handleSyncUserData}
              onOpenCloudConfig={() => setActiveModule('roadmap')}
              onClearHistory={() => {
                setWatchHistory([]);
                localStorage.removeItem(STORAGE_KEYS.WATCH_HISTORY);
              }}
            />
          </div>
        )}

        {/* Active Module: IPTV Live Drive Player */}
        {activeModule === 'iptv' && (
          <IptvModuleView
            isViewportMaximized={isViewportMaximized}
            workerConfigVersion={workerConfigVersion}
            onToggleViewportMaximize={() =>
              setIsViewportMaximized((prev) => !prev)
            }
            onSetViewportMaximized={setIsViewportMaximized}
            onOpenWorkerSettings={handleOpenWorkerSettings}
          />
        )}

        {/* Cloud Configuration Module */}
        {activeModule === 'roadmap' && (
          <RoadmapAndCloudView
            cloudConfig={cloudConfig}
            userProfile={userProfile}
            authStatusMessage={apiStatusBanner}
            onSaveCloudConfig={handleSaveCloudConfig}
            onTriggerGoogleLogin={handleTriggerGoogleLogin}
            onLogoutGoogle={handleLogoutGoogle}
            onReturnToYoutube={() => setActiveModule('youtube')}
          />
        )}

        {/* Application Configuration / Language Settings Module */}
        {activeModule === 'settings' && (
          <SettingsView
            userProfile={userProfile}
            cloudConfig={cloudConfig}
            workerUrl={workerUrl}
            hasWorkerToken={hasWorkerToken}
            isWorkerModalOpen={isWorkerModalOpen}
            onOpenWorkerModal={() => setIsWorkerModalOpen(true)}
            onCloseWorkerModal={() => setIsWorkerModalOpen(false)}
            onWorkerConfigChanged={handleWorkerConfigChanged}
            onOpenCloudConfig={() => {
              setIsWorkerModalOpen(false);
              setActiveModule('roadmap');
            }}
            onReturnToPlayer={() => {
              setIsWorkerModalOpen(false);
              setActiveModule(lastMediaModuleRef.current);
            }}
          />
        )}
      </main>

      {/* YouTube Save-to-Playlist & Create-Playlist Modal */}
      {playlistModalState.open && (
        <YouTubeSaveToPlaylistModal
          targetVideo={playlistModalState.video}
          playlists={playlists}
          userProfile={userProfile}
          onClose={handleClosePlaylistModal}
          onTriggerLogin={handleTriggerGoogleLogin}
          onRequestWriteAccess={handleRequestYouTubeWriteAccess}
          onPlaylistVideoAdded={handlePlaylistVideoAdded}
          onPlaylistVideoRemoved={handlePlaylistVideoRemoved}
          onPlaylistCreated={handlePlaylistCreated}
        />
      )}

      {/* Driving-while-watching disclaimer (asked only until accepted) */}
      {!disclaimerAccepted && (
        <DisclaimerModal onAccepted={() => setDisclaimerAccepted(true)} />
      )}
    </div>
  );
}

export default App;
