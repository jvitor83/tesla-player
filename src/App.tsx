import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  ModuleId,
  YoutubeTabId,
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
} from './data/mockYoutubeData';
import {
  YOUTUBE_READONLY_SCOPE,
  extractYouTubeVideoId,
  fetchGoogleUserProfile,
  fetchUserPlaylists,
  fetchPlaylistItems,
  fetchLikedVideos,
  fetchUserSubscriptions,
  fetchSubscriptionFeed,
  fetchChannelUploads,
  fetchTrendingVideos,
  searchYouTubeVideos,
} from './services/youtubeApi';
import { TeslaDock } from './components/TeslaDock';
import { YouTubePlayerDeck } from './components/YouTubePlayerDeck';
import {
  YouTubeModulePanel,
  type HomeFeedMode,
} from './components/YouTubeModulePanel';
import { ReservedModuleView } from './components/ReservedModuleView';
import { RoadmapAndCloudView } from './components/RoadmapAndCloudView';

const STORAGE_KEYS = {
  CLOUD_CONFIG: 'tesla_play_cloud_config_v1',
  USER_PROFILE: 'tesla_play_oauth_profile_v1',
  SAVED_ACCOUNTS: 'tesla_play_oauth_accounts_v1',
  WATCH_HISTORY: 'tesla_play_watch_history_v1',
  LIKED_VIDEOS: 'tesla_play_liked_videos_v1',
};

const TOKEN_RENEW_BUFFER_MS = 5 * 60_000; // Renew 5 minutes before 1h expiration
const SILENT_RENEW_COOLDOWN_MS = 2 * 60_000;

function accountMatches(a: GoogleUserProfile, b: GoogleUserProfile): boolean {
  if (a.sub && b.sub) return a.sub === b.sub;
  if (a.email && b.email) {
    return a.email.toLowerCase() === b.email.toLowerCase();
  }
  return a.name.toLowerCase() === b.name.toLowerCase();
}

function normalizeLegacyVideoList(list: YouTubeVideo[]): YouTubeVideo[] {
  return list.map((item) => {
    const mappedId = LEGACY_VIDEO_ID_MAP[item.id] || item.id;
    const catalogMatch = DEFAULT_FEATURED_VIDEOS.find((v) => v.id === mappedId);
    return catalogMatch || { ...item, id: mappedId };
  });
}

export function App() {
  // Navigation State (Drive mode is always standard, 1080p default)
  const [activeModule, setActiveModule] = useState<ModuleId>('youtube');
  const [activeYoutubeTab, setActiveYoutubeTab] = useState<YoutubeTabId>('home');
  const [isViewportMaximized, setIsViewportMaximized] = useState<boolean>(false);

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

  // Player & Queue State
  const [queue, setQueue] = useState<YouTubeVideo[]>(
    DEFAULT_PLAYLISTS[0].items || DEFAULT_FEATURED_VIDEOS
  );
  const [currentQueueIndex, setCurrentQueueIndex] = useState<number>(0);
  const [currentVideo, setCurrentVideo] = useState<YouTubeVideo>(
    (DEFAULT_PLAYLISTS[0].items && DEFAULT_PLAYLISTS[0].items[0]) ||
      DEFAULT_FEATURED_VIDEOS[0]
  );
  const [activePlaylistTitle, setActivePlaylistTitle] = useState<string>(
    DEFAULT_PLAYLISTS[0].title
  );

  // API Loading & Status Feedback
  const [isLoadingApi, setIsLoadingApi] = useState<boolean>(false);
  const [apiStatusBanner, setApiStatusBanner] = useState<string | null>(null);

  // Keyboard Escape handler to exit CSS Viewport Maximization
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isViewportMaximized) {
        setIsViewportMaximized(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewportMaximized]);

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
      playlistTitle?: string
    ) => {
      setCurrentVideo(video);
      pushToWatchHistory(video);
      if (customQueue && customQueue.length > 0) {
        setQueue(customQueue);
        const idx = customQueue.findIndex((item) => item.id === video.id);
        setCurrentQueueIndex(idx >= 0 ? idx : 0);
      }
      if (playlistTitle) {
        setActivePlaylistTitle(playlistTitle);
      }
    },
    [pushToWatchHistory]
  );

  // Next / Prev in Continuous Playlist Queue
  const handleNextVideo = useCallback(() => {
    if (queue.length === 0) return;
    const nextIdx = (currentQueueIndex + 1) % queue.length;
    const nextVid = queue[nextIdx];
    if (nextVid) {
      setCurrentQueueIndex(nextIdx);
      setCurrentVideo(nextVid);
      pushToWatchHistory(nextVid);
    }
  }, [queue, currentQueueIndex, pushToWatchHistory]);

  const handlePrevVideo = useCallback(() => {
    if (queue.length === 0) return;
    const prevIdx = (currentQueueIndex - 1 + queue.length) % queue.length;
    const prevVid = queue[prevIdx];
    if (prevVid) {
      setCurrentQueueIndex(prevIdx);
      setCurrentVideo(prevVid);
      pushToWatchHistory(prevVid);
    }
  }, [queue, currentQueueIndex, pushToWatchHistory]);

  // Toggle Like in Library
  const handleToggleLike = useCallback((video: YouTubeVideo) => {
    setLikedVideos((prev) => {
      const exists = prev.some((v) => v.id === video.id);
      const updated = exists
        ? prev.filter((v) => v.id !== video.id)
        : [video, ...prev];
      localStorage.setItem(STORAGE_KEYS.LIKED_VIDEOS, JSON.stringify(updated));
      return updated;
    });
  }, []);

  // Synchronize playlists.list, videos.list (myRating=like), subscriptions.list and Home subscription feed via YouTube Data API v3
  const syncYoutubeAccountData = useCallback(async (accessToken: string) => {
    setIsLoadingApi(true);
    setApiStatusBanner(
      'Sincronizando feed de inscrições, playlists e vídeos com Gostei via YouTube Data API v3...'
    );
    try {
      const [userPlaylists, userLiked, userSubs] = await Promise.allSettled([
        fetchUserPlaylists(accessToken),
        fetchLikedVideos(accessToken),
        fetchUserSubscriptions(accessToken),
      ]);

      const allUnauthorized = [userPlaylists, userLiked, userSubs].every(
        (r) =>
          r.status === 'rejected' &&
          String(r.reason instanceof Error ? r.reason.message : r.reason).includes(
            '(401)'
          )
      );
      if (allUnauthorized) {
        hasSyncedAccountRef.current = false;
        setUserProfile((prev) =>
          prev ? { ...prev, accessToken: '', expiresAt: 0 } : null
        );
        setApiStatusBanner(
          'Token expirado. Renovando autenticação automaticamente...'
        );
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

      let loadedPlayerQueue = false;
      let fallbackHomeVideos: YouTubeVideo[] = [];

      if (
        userPlaylists.status === 'fulfilled' &&
        userPlaylists.value.length > 0
      ) {
        let activePl = userPlaylists.value[0];
        for (const pl of userPlaylists.value.slice(0, 4)) {
          try {
            const items = await fetchPlaylistItems(pl.id, accessToken);
            pl.items = items;
            if (
              items.length > 0 &&
              (!activePl.items || activePl.items.length === 0)
            ) {
              activePl = pl;
            }
          } catch {
            // ignore individual playlist error
          }
        }
        setPlaylists([...userPlaylists.value, ...DEFAULT_PLAYLISTS]);
        setSelectedPlaylist(activePl);
        if (activePl.items && activePl.items.length > 0) {
          fallbackHomeVideos = activePl.items;
          setQueue(activePl.items);
          setCurrentQueueIndex(0);
          setCurrentVideo(activePl.items[0]);
          setActivePlaylistTitle(activePl.title);
          loadedPlayerQueue = true;
        }
      }

      if (userLiked.status === 'fulfilled' && userLiked.value.length > 0) {
        setLikedVideos(userLiked.value);
        if (fallbackHomeVideos.length === 0) {
          fallbackHomeVideos = userLiked.value;
        }
        if (!loadedPlayerQueue) {
          setQueue(userLiked.value);
          setCurrentQueueIndex(0);
          setCurrentVideo(userLiked.value[0]);
          setActivePlaylistTitle('Vídeos com Gostei');
          loadedPlayerQueue = true;
        }
      }

      const feedVideos = await feedPromise;
      setTrendingVideos([]);
      setHomeFeedMode('feed');
      if (feedVideos.length > 0) {
        setSubscriptionFeed(feedVideos);
        setVideos(feedVideos);
        if (!loadedPlayerQueue) {
          setQueue(feedVideos);
          setCurrentQueueIndex(0);
          setCurrentVideo(feedVideos[0]);
          setActivePlaylistTitle('Feed de Inscrições');
        }
      } else if (fallbackHomeVideos.length > 0) {
        setVideos(fallbackHomeVideos);
      }

      hasSyncedAccountRef.current = true;
      setApiStatusBanner(
        feedVideos.length > 0
          ? `Conta sincronizada: ${feedVideos.length} vídeos recentes das suas inscrições no Início.`
          : 'Conta Google sincronizada com sucesso via YouTube Data API v3 (escopo youtube.readonly).'
      );
      setTimeout(() => setApiStatusBanner(null), 5000);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Falha ao consultar YouTube Data API v3';
      setApiStatusBanner(msg);
    } finally {
      setIsLoadingApi(false);
    }
  }, []);

  // Automatically sync user playlists on initial mount if a valid OAuth token is present
  useEffect(() => {
    if (userProfile?.accessToken && userProfile.expiresAt > Date.now()) {
      syncYoutubeAccountData(userProfile.accessToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          setApiStatusBanner(
            'Informe seu Google OAuth 2.0 Client ID no painel abaixo para iniciar o fluxo Google Identity Services (youtube.readonly).'
          );
        }
        return;
      }

      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        if (!options.silent) {
          setApiStatusBanner(
            'Aguardando script Google Identity Services (accounts.google.com/gsi/client). Verifique a conexão HTTPS.'
          );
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
          scope: YOUTUBE_READONLY_SCOPE,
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
                  setApiStatusBanner(
                    'Sessão Google expirou. Toque na sua conta no topo para reconectar.'
                  );
                }
                return;
              }
              setApiStatusBanner(
                `Erro OAuth 2.0: ${response.error_description || response.error || 'Acesso negado'}`
              );
              return;
            }

            pendingGestureRenewRef.current = null;
            silentRenewBlockedUntilRef.current = 0;

            const profile = await fetchGoogleUserProfile(
              response.access_token,
              response.expires_in
            );
            if (requestEpoch !== authEpochRef.current) {
              return;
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
              await syncYoutubeAccountData(response.access_token);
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
              `Popup OAuth interrompido: ${err.message || err.type || 'Verifique a origem autorizada'}`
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
    [cloudConfig.googleClientId, syncYoutubeAccountData, upsertSavedAccount]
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
    hasSyncedAccountRef.current = false;
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    requestGoogleAccessToken({ prompt: 'select_account', syncAfter: true });
  }, [requestGoogleAccessToken]);

  const handleAddAccount = useCallback(() => {
    hasSyncedAccountRef.current = false;
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    requestGoogleAccessToken({ prompt: 'select_account', syncAfter: true });
  }, [requestGoogleAccessToken]);

  // Switch to a persisted account (instant if token still valid, otherwise re-auth with hint)
  const handleSwitchAccount = useCallback(
    (account: GoogleUserProfile) => {
      authEpochRef.current += 1;
      hasSyncedAccountRef.current = false;
      pendingGestureRenewRef.current = null;
      silentRenewBlockedUntilRef.current = 0;

      if (account.accessToken && account.expiresAt > Date.now() + 30_000) {
        upsertSavedAccount(account);
        setUserProfile(account);
        localStorage.setItem(
          STORAGE_KEYS.USER_PROFILE,
          JSON.stringify(account)
        );
        setActiveModule('youtube');
        syncYoutubeAccountData(account.accessToken);
        return;
      }

      const hint = account.email || account.sub;
      setApiStatusBanner(
        `Renovando sessão Google para ${account.name}...`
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
    [requestGoogleAccessToken, syncYoutubeAccountData, upsertSavedAccount]
  );

  // Sync active account (auto-renews first if token expired or near expiry)
  const handleSyncUserData = useCallback(() => {
    if (!userProfile) return;
    if (userProfile.accessToken && userProfile.expiresAt > Date.now() + 60_000) {
      syncYoutubeAccountData(userProfile.accessToken);
      return;
    }
    pendingGestureRenewRef.current = null;
    silentRenewBlockedUntilRef.current = 0;
    const hint = userProfile.email || userProfile.sub;
    setApiStatusBanner(`Renovando sessão Google para ${userProfile.name}...`);
    requestGoogleAccessToken({
      prompt: hint ? '' : 'select_account',
      hint,
      allowInteractiveFallback: true,
      syncAfter: true,
    });
  }, [userProfile, syncYoutubeAccountData, requestGoogleAccessToken]);

  // Logout active session (keeps account saved in vehicle list for quick reconnection)
  const handleLogoutGoogle = useCallback(() => {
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
    setUserProfile(null);
    localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
    setSubscriptionFeed([]);
    setTrendingVideos([]);
    setHomeFeedMode('feed');
    setVideos(DEFAULT_FEATURED_VIDEOS);
    setPlaylists(DEFAULT_PLAYLISTS);
    setSubscriptions(DEFAULT_SUBSCRIPTIONS);
    setApiStatusBanner('Sessão encerrada. Suas contas continuam salvas no seletor.');
  }, [userProfile]);

  // Permanently remove a saved account from the vehicle
  const handleRemoveAccount = useCallback(
    (account: GoogleUserProfile) => {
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
        setUserProfile(null);
        localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
        setSubscriptionFeed([]);
        setTrendingVideos([]);
        setHomeFeedMode('feed');
        setVideos(DEFAULT_FEATURED_VIDEOS);
        setPlaylists(DEFAULT_PLAYLISTS);
        setSubscriptions(DEFAULT_SUBSCRIPTIONS);
        setApiStatusBanner(`Conta "${account.name}" removida do veículo.`);
      }
    },
    [userProfile]
  );

  // Select Playlist & load playlistItems.list if needed
  const handleSelectPlaylist = useCallback(
    async (playlist: YouTubePlaylist) => {
      if (playlist.items && playlist.items.length > 0) {
        setSelectedPlaylist(playlist);
        handleSelectVideo(playlist.items[0], playlist.items, playlist.title);
        return;
      }

      setIsLoadingApi(true);
      setApiStatusBanner(
        `Carregando playlistItems.list para "${playlist.title}"...`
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
        };
        setPlaylists((prev) =>
          prev.map((p) => (p.id === playlist.id ? hydrated : p))
        );
        setSelectedPlaylist(hydrated);
        if (hydrated.items && hydrated.items[0]) {
          handleSelectVideo(
            hydrated.items[0],
            hydrated.items,
            hydrated.title
          );
        }
        setApiStatusBanner(null);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao consultar playlistItems.list';
        setApiStatusBanner(msg);
      } finally {
        setIsLoadingApi(false);
      }
    },
    [userProfile, cloudConfig.youtubeApiKey, handleSelectVideo]
  );

  // Load any custom YouTube Playlist ID via playlistItems.list
  const handleLoadCustomPlaylistId = useCallback(
    async (rawInput: string) => {
      let playlistId = rawInput.trim();
      try {
        const url = new URL(playlistId);
        const listParam = url.searchParams.get('list');
        if (listParam) playlistId = listParam;
      } catch {
        // already a raw playlist ID
      }

      if (!userProfile?.accessToken && !cloudConfig.youtubeApiKey) {
        setApiStatusBanner(
          'Para importar um ID de Playlist externo via playlistItems.list, configure sua YouTube API Key ou faça login OAuth 2.0.'
        );
        return;
      }

      setIsLoadingApi(true);
      try {
        const items = await fetchPlaylistItems(
          playlistId,
          userProfile?.accessToken,
          cloudConfig.youtubeApiKey
        );
        if (items.length === 0) {
          setApiStatusBanner(
            `Nenhum vídeo público retornado para a playlist ${playlistId}.`
          );
          return;
        }
        const customPl: YouTubePlaylist = {
          id: playlistId,
          title: `Playlist Importada (${playlistId.slice(0, 10)})`,
          description: 'Carregada diretamente via endpoint playlistItems.list',
          thumbnail: items[0].thumbnail,
          itemCount: items.length,
          channelTitle: items[0].channelTitle,
          items,
        };
        setPlaylists((prev) => [customPl, ...prev]);
        setSelectedPlaylist(customPl);
        handleSelectVideo(items[0], items, customPl.title);
        setApiStatusBanner(null);
      } catch (err) {
        setApiStatusBanner(
          err instanceof Error
            ? err.message
            : 'Falha ao carregar playlistItems.list'
        );
      } finally {
        setIsLoadingApi(false);
      }
    },
    [userProfile, cloudConfig.youtubeApiKey, handleSelectVideo]
  );

  // Switch Home tab to Subscription Feed
  const handleSelectHomeFeed = useCallback(() => {
    setActiveYoutubeTab('home');
    setHomeFeedMode('feed');
    setVideos(
      subscriptionFeed.length > 0 ? subscriptionFeed : DEFAULT_FEATURED_VIDEOS
    );
    setApiStatusBanner(null);
  }, [subscriptionFeed]);

  // Switch Home tab to Em Alta (mostPopular)
  const handleSelectTrending = useCallback(async () => {
    setActiveYoutubeTab('home');
    setHomeFeedMode('trending');

    if (trendingVideos.length > 0) {
      setVideos(trendingVideos);
      setApiStatusBanner(null);
      return;
    }

    if (!userProfile?.accessToken && !cloudConfig.youtubeApiKey) {
      setApiStatusBanner(
        'Faça login com o Google OAuth ou configure uma YouTube API Key para carregar os vídeos Em Alta.'
      );
      return;
    }

    setIsLoadingApi(true);
    setApiStatusBanner('Carregando vídeos Em Alta no YouTube...');
    try {
      const results = await fetchTrendingVideos(
        userProfile?.accessToken,
        cloudConfig.youtubeApiKey,
        'BR'
      );
      if (results.length > 0) {
        setTrendingVideos(results);
        setVideos(results);
        setApiStatusBanner(null);
      } else {
        setApiStatusBanner('Nenhum vídeo Em Alta retornado no momento.');
      }
    } catch (err) {
      setApiStatusBanner(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar vídeos Em Alta.'
      );
    } finally {
      setIsLoadingApi(false);
    }
  }, [trendingVideos, userProfile?.accessToken, cloudConfig.youtubeApiKey]);

  // Search Videos or Direct Video URL / ID
  const handleSearchSubmit = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) {
        setHomeFeedMode('feed');
        setVideos(
          subscriptionFeed.length > 0
            ? subscriptionFeed
            : DEFAULT_FEATURED_VIDEOS
        );
        setApiStatusBanner(null);
        return;
      }

      // Check if user pasted a direct YouTube Video URL or 11-char Video ID
      const directVideoId = extractYouTubeVideoId(trimmed);
      if (directVideoId) {
        const customVideo: YouTubeVideo = {
          id: directVideoId,
          title: `Vídeo Direto YouTube (${directVideoId})`,
          channelTitle: 'Carregamento Direto YouTube',
          thumbnail: `https://i.ytimg.com/vi/${directVideoId}/hqdefault.jpg`,
          publishedAt: 'Agora',
          duration: '1080p',
        };
        setVideos((prev) => [
          customVideo,
          ...prev.filter((v) => v.id !== directVideoId),
        ]);
        handleSelectVideo(customVideo, [customVideo, ...queue], 'Link Direto');
        setActiveYoutubeTab('home');
        setHomeFeedMode('search');
        setApiStatusBanner(`Reproduzindo vídeo direto (${directVideoId}).`);
        return;
      }

      setActiveYoutubeTab('home');
      setHomeFeedMode('search');

      if (userProfile?.accessToken || cloudConfig.youtubeApiKey) {
        setIsLoadingApi(true);
        setApiStatusBanner(`Buscando "${trimmed}" na YouTube Data API v3...`);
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
              : 'Erro na busca da API. Exibindo catálogo local filtrado.'
          );
        } finally {
          setIsLoadingApi(false);
        }
      }

      const baseCatalog =
        subscriptionFeed.length > 0
          ? subscriptionFeed
          : DEFAULT_FEATURED_VIDEOS;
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
            : `Exibindo ${filtered.length} resultado(s) do catálogo embarcado. Conecte o Google OAuth ou API Key para buscar em todo o YouTube.`
        );
      } else {
        setVideos(baseCatalog);
        setApiStatusBanner(
          `Dica: Cole qualquer link ou ID de vídeo do YouTube na busca para tocá-lo imediatamente, ou configure sua API Key nas configurações.`
        );
      }
    },
    [
      userProfile,
      cloudConfig.youtubeApiKey,
      handleSelectVideo,
      queue,
      subscriptionFeed,
    ]
  );

  // Load videos from a subscribed channel (uses low-quota UU... uploads playlist)
  const handleSelectSubscriptionChannel = useCallback(
    async (sub: YouTubeSubscription) => {
      setActiveYoutubeTab('home');
      setHomeFeedMode('search');
      if (userProfile?.accessToken || cloudConfig.youtubeApiKey) {
        setIsLoadingApi(true);
        setApiStatusBanner(`Carregando envios de ${sub.title}...`);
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

      const matching = DEFAULT_FEATURED_VIDEOS.filter(
        (v) =>
          v.channelId === sub.channelId ||
          v.channelTitle.toLowerCase().includes(sub.title.toLowerCase())
      );
      const list = matching.length > 0 ? matching : DEFAULT_FEATURED_VIDEOS;
      setVideos(list);
      handleSelectVideo(list[0], list, sub.title);
    },
    [userProfile, cloudConfig.youtubeApiKey, handleSelectVideo]
  );

  // Save Cloud Config
  const handleSaveCloudConfig = useCallback((newConfig: CloudConfig) => {
    setCloudConfig(newConfig);
    localStorage.setItem(STORAGE_KEYS.CLOUD_CONFIG, JSON.stringify(newConfig));
  }, []);

  const isCurrentVideoLiked = likedVideos.some((v) => v.id === currentVideo.id);

  return (
    <div className="tesla-shell tesla-shell--drive-active">
      {/* Left Navigation Dock (YouTube & More soon) */}
      <TeslaDock
        activeModule={activeModule}
        onSelectModule={(mod) => setActiveModule(mod)}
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
              isViewportMaximized={isViewportMaximized}
              isLiked={isCurrentVideoLiked}
              onToggleViewportMaximize={() =>
                setIsViewportMaximized((prev) => !prev)
              }
              onSelectQueueVideo={(video, index) => {
                setCurrentQueueIndex(index);
                setCurrentVideo(video);
                pushToWatchHistory(video);
              }}
              onNextVideo={handleNextVideo}
              onPrevVideo={handlePrevVideo}
              onToggleLike={handleToggleLike}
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
              onLoadCustomPlaylistId={handleLoadCustomPlaylistId}
              onSelectSubscriptionChannel={handleSelectSubscriptionChannel}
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

        {/* More Soon Modules View */}
        {activeModule === 'more_soon' && (
          <ReservedModuleView
            onReturnToYoutube={() => setActiveModule('youtube')}
            onOpenRoadmap={() => setActiveModule('roadmap')}
          />
        )}

        {/* Cloud Configuration & Roadmap Module */}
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
      </main>
    </div>
  );
}

export default App;
