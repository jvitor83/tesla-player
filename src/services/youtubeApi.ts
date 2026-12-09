import type {
  YouTubeVideo,
  YouTubePlaylist,
  YouTubeSubscription,
  GoogleUserProfile,
} from '../types/tesla';
import {
  formatLocaleNumber,
  getCurrentLanguage,
  getCurrentRegionCode,
  t,
} from '../i18n';

const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
export const YOUTUBE_READONLY_SCOPE =
  'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email';

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            callback: (response: {
              access_token?: string;
              expires_in?: number;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => {
            requestAccessToken: (overrideConfig?: {
              prompt?: string;
              hint?: string;
            }) => void;
          };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.hostname.includes('youtu.be')) {
      const id = url.pathname.replace('/', '').slice(0, 11);
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (url.hostname.includes('youtube.com')) {
      const vParam = url.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }
      const embedMatch = url.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
      if (embedMatch?.[1]) {
        return embedMatch[1];
      }
    }
  } catch {
    // Not a full URL
  }
  return null;
}

export function parseIsoDuration(iso?: string): string {
  if (!iso) return '';
  if (iso === 'P0D' || iso === 'PT0S') return t('yt.video.live');
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return '';
  const hours = parseInt(match[1] || '0', 10);
  const minutes = parseInt(match[2] || '0', 10);
  const seconds = parseInt(match[3] || '0', 10);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatShortDate(isoDate?: string): string {
  if (!isoDate) return '';
  try {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return isoDate;
    return d.toLocaleDateString(getCurrentLanguage(), {
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return isoDate;
  }
}

export function formatRelativeDate(isoDate?: string): string {
  if (!isoDate) return '';
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return isoDate;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return t('yt.api.now');
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('yt.api.minutesAgo', { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t('yt.api.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return t('yt.api.daysAgo', { count: diffDays });
  return formatShortDate(isoDate);
}

async function fetchYouTubeChannelLanguageFallback(
  accessToken: string
): Promise<string | undefined> {
  try {
    const url = new URL(`${YOUTUBE_API_BASE}/channels`);
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('mine', 'true');
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      items?: Array<{ snippet?: { defaultLanguage?: string } }>;
    };
    const defaultLang = data.items?.[0]?.snippet?.defaultLanguage?.trim();
    return defaultLang || undefined;
  } catch {
    return undefined;
  }
}

export async function fetchGoogleUserProfile(
  accessToken: string,
  expiresInSeconds = 3600
): Promise<GoogleUserProfile> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    return {
      name: t('yt.api.fallbackDriverName'),
      picture: '',
      accessToken,
      expiresAt: Date.now() + expiresInSeconds * 1000,
    };
  }

  const data = (await res.json()) as {
    sub?: string;
    name?: string;
    given_name?: string;
    email?: string;
    picture?: string;
    locale?: string;
  };

  let locale = data.locale?.trim() || undefined;
  if (!locale) {
    locale = await fetchYouTubeChannelLanguageFallback(accessToken);
  }

  return {
    sub: data.sub,
    name: data.name || data.given_name || t('yt.api.fallbackUserName'),
    email: data.email,
    picture: data.picture || '',
    locale,
    accessToken,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };
}

interface RawThumbnailMap {
  maxres?: { url: string };
  high?: { url: string };
  medium?: { url: string };
  default?: { url: string };
}

function pickBestThumbnail(thumbnails?: RawThumbnailMap, fallbackId?: string): string {
  return (
    thumbnails?.high?.url ||
    thumbnails?.medium?.url ||
    thumbnails?.maxres?.url ||
    thumbnails?.default?.url ||
    (fallbackId ? `https://i.ytimg.com/vi/${fallbackId}/hqdefault.jpg` : '')
  );
}

/**
 * YouTube Data API v3: playlists.list (mine=true)
 */
export async function fetchUserPlaylists(accessToken: string): Promise<YouTubePlaylist[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/playlists`);
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('mine', 'true');
  url.searchParams.set('maxResults', '50');

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      t('yt.api.errPlaylists', { status: res.status, body: errBody })
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        description?: string;
        channelTitle?: string;
        publishedAt?: string;
        thumbnails?: RawThumbnailMap;
      };
      contentDetails?: {
        itemCount?: number;
      };
    }>;
  };

  return (data.items || []).map((item) => {
    const publishedMs = item.snippet?.publishedAt
      ? Date.parse(item.snippet.publishedAt)
      : NaN;
    return {
      id: item.id,
      title: item.snippet?.title || t('yt.api.untitledPlaylist'),
      description:
        item.snippet?.description || t('yt.api.syncedPlaylistDesc'),
      thumbnail: pickBestThumbnail(item.snippet?.thumbnails),
      itemCount: item.contentDetails?.itemCount ?? 0,
      channelTitle: item.snippet?.channelTitle || t('yt.api.myLibrary'),
      publishedAt: item.snippet?.publishedAt,
      lastModifiedAt: Number.isNaN(publishedMs) ? 0 : publishedMs,
    };
  });
}

/**
 * YouTube Data API v3: playlistItems.list
 */
export async function fetchPlaylistItems(
  playlistId: string,
  accessToken?: string,
  apiKey?: string
): Promise<YouTubeVideo[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/playlistItems`);
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('playlistId', playlistId);
  url.searchParams.set('maxResults', '50');
  if (apiKey && !accessToken) {
    url.searchParams.set('key', apiKey);
  }

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      t('yt.api.errPlaylistItems', { status: res.status, body: errBody })
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      snippet?: {
        title?: string;
        description?: string;
        channelTitle?: string;
        videoOwnerChannelTitle?: string;
        publishedAt?: string;
        thumbnails?: RawThumbnailMap;
        resourceId?: {
          videoId?: string;
        };
      };
      contentDetails?: {
        videoId?: string;
        videoPublishedAt?: string;
      };
    }>;
  };

  return (data.items || [])
    .map((item) => {
      const videoId =
        item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
      const title = item.snippet?.title || '';
      if (!videoId || title === 'Private video' || title === 'Deleted video') {
        return null;
      }
      const addedMs = item.snippet?.publishedAt
        ? Date.parse(item.snippet.publishedAt)
        : NaN;
      return {
        id: videoId,
        title,
        channelTitle:
          item.snippet?.videoOwnerChannelTitle ||
          item.snippet?.channelTitle ||
          'YouTube',
        thumbnail: pickBestThumbnail(item.snippet?.thumbnails, videoId),
        publishedAt: formatShortDate(
          item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt
        ),
        addedToPlaylistAt: Number.isNaN(addedMs) ? undefined : addedMs,
        description: item.snippet?.description || '',
      } as YouTubeVideo;
    })
    .filter((v): v is YouTubeVideo => v !== null);
}

/**
 * Computes the most recent modification timestamp (epoch ms) for a playlist,
 * using the latest item addition (`playlistItems.snippet.publishedAt`) or
 * falling back to the playlist creation date (`playlists.snippet.publishedAt`).
 */
export function getPlaylistLastModifiedAt(
  playlist: Pick<YouTubePlaylist, 'publishedAt' | 'lastModifiedAt' | 'items'>,
  items?: YouTubeVideo[]
): number {
  let latest =
    typeof playlist.lastModifiedAt === 'number' &&
    Number.isFinite(playlist.lastModifiedAt)
      ? playlist.lastModifiedAt
      : 0;

  if (playlist.publishedAt) {
    const createdMs = Date.parse(playlist.publishedAt);
    if (!Number.isNaN(createdMs) && createdMs > latest) {
      latest = createdMs;
    }
  }

  const list = items ?? playlist.items ?? [];
  for (const video of list) {
    if (
      typeof video.addedToPlaylistAt === 'number' &&
      Number.isFinite(video.addedToPlaylistAt) &&
      video.addedToPlaylistAt > latest
    ) {
      latest = video.addedToPlaylistAt;
    }
  }

  return latest;
}

export function sortPlaylistsByRecentlyModified(
  playlists: YouTubePlaylist[]
): YouTubePlaylist[] {
  return [...playlists].sort(
    (a, b) => getPlaylistLastModifiedAt(b) - getPlaylistLastModifiedAt(a)
  );
}

/**
 * Fetches the first page (up to 50 items, without pagination) of each user playlist
 * in parallel batches, computes `lastModifiedAt`, and returns playlists ordered from
 * most recently modified to oldest.
 */
export async function hydrateAndSortPlaylistsByRecent(
  playlists: YouTubePlaylist[],
  accessToken: string,
  concurrency = 6
): Promise<YouTubePlaylist[]> {
  if (playlists.length === 0) return [];

  const hydrated: YouTubePlaylist[] = playlists.map((pl) => ({ ...pl }));
  let cursor = 0;

  const worker = async () => {
    while (cursor < hydrated.length) {
      const idx = cursor++;
      const pl = hydrated[idx];
      if (!pl || pl.itemCount === 0) {
        if (pl) {
          hydrated[idx] = {
            ...pl,
            lastModifiedAt: getPlaylistLastModifiedAt(pl),
          };
        }
        continue;
      }
      try {
        const items = await fetchPlaylistItems(pl.id, accessToken);
        hydrated[idx] = {
          ...pl,
          items,
          lastModifiedAt: getPlaylistLastModifiedAt(pl, items),
        };
      } catch {
        hydrated[idx] = {
          ...pl,
          lastModifiedAt: getPlaylistLastModifiedAt(pl),
        };
      }
    }
  };

  const workerCount = Math.min(concurrency, hydrated.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return sortPlaylistsByRecentlyModified(hydrated);
}

/**
 * YouTube Data API v3: videos.list (myRating=like)
 */
export async function fetchLikedVideos(accessToken: string): Promise<YouTubeVideo[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/videos`);
  url.searchParams.set('part', 'snippet,contentDetails,statistics');
  url.searchParams.set('myRating', 'like');
  url.searchParams.set('maxResults', '24');

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(t('yt.api.errLiked', { status: res.status, body: errBody }));
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        channelId?: string;
        publishedAt?: string;
        description?: string;
        thumbnails?: RawThumbnailMap;
      };
      contentDetails?: {
        duration?: string;
      };
      statistics?: {
        viewCount?: string;
      };
    }>;
  };

  return (data.items || []).map((item) => ({
    id: item.id,
    title: item.snippet?.title || t('yt.api.untitledVideo'),
    channelTitle: item.snippet?.channelTitle || 'YouTube',
    channelId: item.snippet?.channelId,
    thumbnail: pickBestThumbnail(item.snippet?.thumbnails, item.id),
    publishedAt: formatShortDate(item.snippet?.publishedAt),
    duration: parseIsoDuration(item.contentDetails?.duration),
    viewCount: item.statistics?.viewCount
      ? t('yt.api.views', {
          count: formatLocaleNumber(Number(item.statistics.viewCount)),
        })
      : undefined,
    description: item.snippet?.description,
  }));
}

/**
 * YouTube Data API v3: subscriptions.list (mine=true)
 */
export async function fetchUserSubscriptions(
  accessToken: string
): Promise<YouTubeSubscription[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/subscriptions`);
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('mine', 'true');
  url.searchParams.set('order', 'relevance');
  url.searchParams.set('maxResults', '30');

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      t('yt.api.errSubscriptions', { status: res.status, body: errBody })
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        description?: string;
        thumbnails?: RawThumbnailMap;
        resourceId?: {
          channelId?: string;
        };
      };
    }>;
  };

  return (data.items || []).map((item) => ({
    id: item.id,
    channelId: item.snippet?.resourceId?.channelId || '',
    title: item.snippet?.title || t('yt.api.subscribedChannel'),
    description: item.snippet?.description || '',
    thumbnail: pickBestThumbnail(item.snippet?.thumbnails),
  }));
}

interface RawUploadsPlaylistItem {
  snippet?: {
    title?: string;
    description?: string;
    channelTitle?: string;
    channelId?: string;
    videoOwnerChannelTitle?: string;
    videoOwnerChannelId?: string;
    publishedAt?: string;
    thumbnails?: RawThumbnailMap;
    resourceId?: {
      videoId?: string;
    };
  };
  contentDetails?: {
    videoId?: string;
    videoPublishedAt?: string;
  };
}

async function fetchVideoMetadataBatch(
  videoIds: string[],
  accessToken?: string,
  apiKey?: string
): Promise<Map<string, { duration?: string; viewCount?: string }>> {
  const map = new Map<string, { duration?: string; viewCount?: string }>();
  if (videoIds.length === 0) return map;

  const url = new URL(`${YOUTUBE_API_BASE}/videos`);
  url.searchParams.set('part', 'contentDetails,statistics');
  url.searchParams.set('id', videoIds.slice(0, 50).join(','));
  if (apiKey && !accessToken) {
    url.searchParams.set('key', apiKey);
  }

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  try {
    const res = await fetch(url.toString(), { headers });
    if (!res.ok) return map;
    const data = (await res.json()) as {
      items?: Array<{
        id: string;
        contentDetails?: { duration?: string };
        statistics?: { viewCount?: string };
      }>;
    };
    for (const item of data.items || []) {
      map.set(item.id, {
        duration: parseIsoDuration(item.contentDetails?.duration),
        viewCount: item.statistics?.viewCount
          ? t('yt.api.views', {
              count: formatLocaleNumber(Number(item.statistics.viewCount)),
            })
          : undefined,
      });
    }
  } catch {
    // Non-fatal metadata enrichment failure
  }
  return map;
}

/**
 * Fetches latest uploads for a single channel via its native UU... uploads playlist (1 quota unit).
 */
export async function fetchChannelUploads(
  channelId: string,
  accessToken?: string,
  apiKey?: string,
  maxResults = 16
): Promise<YouTubeVideo[]> {
  if (!channelId.startsWith('UC') || channelId.length < 4) {
    return searchYouTubeVideos('', accessToken, apiKey, channelId);
  }
  const uploadsPlaylistId = `UU${channelId.slice(2)}`;
  const url = new URL(`${YOUTUBE_API_BASE}/playlistItems`);
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('playlistId', uploadsPlaylistId);
  url.searchParams.set('maxResults', String(maxResults));
  if (apiKey && !accessToken) {
    url.searchParams.set('key', apiKey);
  }

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    return searchYouTubeVideos('', accessToken, apiKey, channelId);
  }

  const data = (await res.json()) as { items?: RawUploadsPlaylistItem[] };
  const videos: YouTubeVideo[] = [];
  for (const item of data.items || []) {
    const videoId =
      item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
    const title = item.snippet?.title || '';
    if (!videoId || title === 'Private video' || title === 'Deleted video') {
      continue;
    }
    const isoDate =
      item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt;
    videos.push({
      id: videoId,
      title,
      channelTitle:
        item.snippet?.videoOwnerChannelTitle ||
        item.snippet?.channelTitle ||
        'YouTube',
      channelId:
        item.snippet?.videoOwnerChannelId ||
        item.snippet?.channelId ||
        channelId,
      thumbnail: pickBestThumbnail(item.snippet?.thumbnails, videoId),
      publishedAt: formatRelativeDate(isoDate),
      description: item.snippet?.description || '',
    });
  }

  const meta = await fetchVideoMetadataBatch(
    videos.map((v) => v.id),
    accessToken,
    apiKey
  );
  return videos.map((v) => {
    const extra = meta.get(v.id);
    return extra ? { ...v, ...extra } : v;
  });
}

/**
 * Builds a chronological Home feed from the latest uploads of the user's subscribed channels.
 * Uses each channel's native UU... uploads playlist (1 quota unit/channel + 1 batched videos.list call).
 */
export async function fetchSubscriptionFeed(
  subscriptions: YouTubeSubscription[],
  accessToken: string,
  maxChannels = 20,
  perChannel = 3
): Promise<YouTubeVideo[]> {
  const eligible = subscriptions
    .filter((s) => s.channelId.startsWith('UC') && s.channelId.length >= 4)
    .slice(0, maxChannels);

  if (eligible.length === 0) return [];

  const results = await Promise.allSettled(
    eligible.map(async (sub) => {
      const uploadsPlaylistId = `UU${sub.channelId.slice(2)}`;
      const url = new URL(`${YOUTUBE_API_BASE}/playlistItems`);
      url.searchParams.set('part', 'snippet,contentDetails');
      url.searchParams.set('playlistId', uploadsPlaylistId);
      url.searchParams.set('maxResults', String(perChannel));

      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return [];

      const data = (await res.json()) as { items?: RawUploadsPlaylistItem[] };
      const entries: Array<{ video: YouTubeVideo; publishedMs: number }> = [];
      for (const item of data.items || []) {
        const videoId =
          item.contentDetails?.videoId ||
          item.snippet?.resourceId?.videoId ||
          '';
        const title = item.snippet?.title || '';
        if (!videoId || title === 'Private video' || title === 'Deleted video') {
          continue;
        }
        const isoDate =
          item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt;
        const parsedMs = isoDate ? Date.parse(isoDate) : 0;
        entries.push({
          publishedMs: Number.isNaN(parsedMs) ? 0 : parsedMs,
          video: {
            id: videoId,
            title,
            channelTitle:
              item.snippet?.videoOwnerChannelTitle ||
              item.snippet?.channelTitle ||
              sub.title,
            channelId: sub.channelId,
            thumbnail: pickBestThumbnail(item.snippet?.thumbnails, videoId),
            publishedAt: formatRelativeDate(isoDate),
            description: item.snippet?.description || '',
          },
        });
      }
      return entries;
    })
  );

  const seen = new Set<string>();
  const collected: Array<{ video: YouTubeVideo; publishedMs: number }> = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const entry of r.value) {
      if (seen.has(entry.video.id)) continue;
      seen.add(entry.video.id);
      collected.push(entry);
    }
  }

  collected.sort((a, b) => b.publishedMs - a.publishedMs);
  const topVideos = collected.slice(0, 32).map((e) => e.video);

  const meta = await fetchVideoMetadataBatch(
    topVideos.map((v) => v.id),
    accessToken
  );
  return topVideos.map((v) => {
    const extra = meta.get(v.id);
    return extra ? { ...v, ...extra } : v;
  });
}

/**
 * YouTube Data API v3: videos.list (chart=mostPopular) — 1 quota unit.
 */
export async function fetchTrendingVideos(
  accessToken?: string,
  apiKey?: string,
  regionCode = getCurrentRegionCode(),
  maxResults = 24
): Promise<YouTubeVideo[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/videos`);
  url.searchParams.set('part', 'snippet,contentDetails,statistics');
  url.searchParams.set('chart', 'mostPopular');
  url.searchParams.set('regionCode', regionCode);
  url.searchParams.set('maxResults', String(maxResults));
  if (apiKey && !accessToken) {
    url.searchParams.set('key', apiKey);
  }

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      t('yt.api.errTrending', { status: res.status, body: errBody })
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        channelId?: string;
        publishedAt?: string;
        description?: string;
        thumbnails?: RawThumbnailMap;
      };
      contentDetails?: {
        duration?: string;
      };
      statistics?: {
        viewCount?: string;
      };
    }>;
  };

  return (data.items || []).map((item) => ({
    id: item.id,
    title: item.snippet?.title || t('yt.api.trendingVideo'),
    channelTitle: item.snippet?.channelTitle || 'YouTube',
    channelId: item.snippet?.channelId,
    thumbnail: pickBestThumbnail(item.snippet?.thumbnails, item.id),
    publishedAt: formatRelativeDate(item.snippet?.publishedAt),
    duration: parseIsoDuration(item.contentDetails?.duration),
    viewCount: item.statistics?.viewCount
      ? t('yt.api.views', {
          count: formatLocaleNumber(Number(item.statistics.viewCount)),
        })
      : undefined,
    description: item.snippet?.description,
  }));
}

/**
 * YouTube Data API v3: search.list (type=video&videoEmbeddable=true)
 */
export async function searchYouTubeVideos(
  query: string,
  accessToken?: string,
  apiKey?: string,
  channelId?: string
): Promise<YouTubeVideo[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/search`);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoEmbeddable', 'true');
  url.searchParams.set('maxResults', '16');
  if (query.trim()) {
    url.searchParams.set('q', query.trim());
  }
  if (channelId) {
    url.searchParams.set('channelId', channelId);
    url.searchParams.set('order', 'date');
  }
  if (apiKey && !accessToken) {
    url.searchParams.set('key', apiKey);
  }

  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(
      t('yt.api.errSearch', { status: res.status, body: errBody })
    );
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: { videoId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        channelId?: string;
        publishedAt?: string;
        description?: string;
        thumbnails?: RawThumbnailMap;
      };
    }>;
  };

  return (data.items || [])
    .map((item) => {
      const videoId = item.id?.videoId;
      if (!videoId) return null;
      return {
        id: videoId,
        title: item.snippet?.title || t('yt.api.youtubeVideo'),
        channelTitle: item.snippet?.channelTitle || 'YouTube',
        channelId: item.snippet?.channelId,
        thumbnail: pickBestThumbnail(item.snippet?.thumbnails, videoId),
        publishedAt: formatShortDate(item.snippet?.publishedAt),
        description: item.snippet?.description || '',
      } as YouTubeVideo;
    })
    .filter((v): v is YouTubeVideo => v !== null);
}
