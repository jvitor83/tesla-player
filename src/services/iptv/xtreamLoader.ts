import type {
  IptvChannel,
  IptvSeriesSeason,
  IptvStreamKind,
} from '../../types/tesla';
import { iptvFetch } from './iptvTransport';
import { formatLocaleNumber, t } from '../../i18n';

export interface XtreamCredentials {
  /** Scheme + host (+ optional base path prefix before /get.php) */
  baseUrl: string;
  hostLabel: string;
  username: string;
  password: string;
  output: 'ts' | 'm3u8';
}

export interface XtreamLoadResult {
  channels: IptvChannel[];
  liveCount: number;
  vodCount: number;
  seriesCount: number;
}

interface XtreamCategory {
  category_id?: string | number;
  category_name?: string;
}

interface XtreamLiveStream {
  stream_id?: string | number;
  name?: string;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string | number;
  direct_source?: string;
}

interface XtreamVodStream {
  stream_id?: string | number;
  name?: string;
  stream_icon?: string;
  category_id?: string | number;
  container_extension?: string;
  direct_source?: string;
}

interface XtreamSeriesItem {
  series_id?: string | number;
  name?: string;
  cover?: string;
  plot?: string;
  rating?: string | number;
  releaseDate?: string;
  release_date?: string;
  category_id?: string | number;
}

interface XtreamEpisodeRaw {
  id?: string | number;
  episode_num?: string | number;
  season?: string | number;
  title?: string;
  container_extension?: string;
  direct_source?: string;
  info?: {
    movie_image?: string;
    plot?: string;
    duration?: string;
    releasedate?: string;
  };
}

interface XtreamSeasonMetaRaw {
  season_number?: string | number;
  name?: string;
}

interface XtreamSeriesInfoResponse {
  seasons?: XtreamSeasonMetaRaw[];
  info?: {
    name?: string;
    cover?: string;
    plot?: string;
  };
  episodes?: Record<string, XtreamEpisodeRaw[]> | XtreamEpisodeRaw[][];
}

function detectContainerStreamKind(rawExt?: string): IptvStreamKind {
  const containerExt = (rawExt || 'mp4')
    .trim()
    .replace(/^\./, '')
    .toLowerCase();
  if (
    containerExt === 'mp4' ||
    containerExt === 'm4v' ||
    containerExt === 'mov'
  ) {
    return 'mp4';
  }
  if (containerExt === 'm3u8') return 'hls';
  if (containerExt === 'ts') return 'ts';
  return 'unknown';
}

function padTwo(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/**
 * Detects standard Xtream Codes `get.php?username=...&password=...` M3U playlist URLs
 * so we can fetch live channels, VOD movies, and series catalogs via `player_api.php`
 * instead of triggering 400 MB PHP `get.php` timeouts or HTTP 500 crashes.
 */
export function parseXtreamGetUrl(rawUrl: string): XtreamCredentials | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const lowerPath = parsed.pathname.toLowerCase();
    if (!lowerPath.endsWith('/get.php') && lowerPath !== '/get.php') {
      return null;
    }

    const username = (parsed.searchParams.get('username') || '').trim();
    const password = (parsed.searchParams.get('password') || '').trim();
    if (!username || !password) {
      return null;
    }

    const rawOutput = (parsed.searchParams.get('output') || 'ts')
      .trim()
      .toLowerCase();
    const output: 'ts' | 'm3u8' =
      rawOutput === 'm3u8' || rawOutput === 'hls' ? 'm3u8' : 'ts';

    const prefixPath = parsed.pathname.replace(/\/get\.php$/i, '');
    const baseUrl = `${parsed.origin}${prefixPath}`.replace(/\/+$/, '');

    return {
      baseUrl,
      hostLabel: parsed.hostname,
      username,
      password,
      output,
    };
  } catch {
    return null;
  }
}

async function fetchCategoryMap(
  url: string,
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const res = await iptvFetch(url, {
      signal,
      timeoutMs: 45_000,
      upstreamTimeoutSec: 45,
      acceptGzip: true,
    });
    const raw = (await res.response.json()) as unknown;
    if (Array.isArray(raw)) {
      for (const item of raw as XtreamCategory[]) {
        if (item && item.category_id !== undefined && item.category_name) {
          map.set(String(item.category_id), String(item.category_name).trim());
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // Categories are optional; streams can still load into fallback group
  }
  return map;
}

/**
 * Fetches live TV channels, VOD movies, and Series catalogs from Xtream Codes `player_api.php`.
 * Returns null if the server does not support `player_api.php` (allowing M3U fallback).
 */
export async function fetchXtreamChannels(
  creds: XtreamCredentials,
  options?: {
    includeVod?: boolean;
    includeSeries?: boolean;
    signal?: AbortSignal;
    onStatus?: (msg: string) => void;
  }
): Promise<XtreamLoadResult | null> {
  const buildApiUrl = (action: string) => {
    const params = new URLSearchParams({
      username: creds.username,
      password: creds.password,
      action,
    });
    return `${creds.baseUrl}/player_api.php?${params.toString()}`;
  };

  options?.onStatus?.(
    t('iptv.xtream.loadingLiveCats', { host: creds.hostLabel })
  );

  const liveCatMap = await fetchCategoryMap(
    buildApiUrl('get_live_categories'),
    options?.signal
  );

  options?.onStatus?.(
    t('iptv.xtream.downloadingLive', { count: liveCatMap.size })
  );

  const liveRes = await iptvFetch(buildApiUrl('get_live_streams'), {
    signal: options?.signal,
    timeoutMs: 90_000,
    upstreamTimeoutSec: 90,
    acceptGzip: true,
  });

  let rawLive: unknown;
  try {
    rawLive = await liveRes.response.json();
  } catch {
    return null;
  }

  if (!Array.isArray(rawLive)) {
    return null;
  }

  const ext = creds.output === 'm3u8' ? 'm3u8' : 'ts';
  const liveStreamKind: IptvStreamKind =
    creds.output === 'm3u8' ? 'hls' : 'ts';
  const encodedUser = encodeURIComponent(creds.username);
  const encodedPass = encodeURIComponent(creds.password);

  const channels: IptvChannel[] = [];

  for (let i = 0; i < rawLive.length; i++) {
    const item = rawLive[i] as XtreamLiveStream;
    if (!item || item.stream_id === undefined || item.stream_id === null) {
      continue;
    }
    const streamId = String(item.stream_id).trim();
    if (!streamId) continue;

    const url =
      item.direct_source && /^https?:\/\//i.test(item.direct_source.trim())
        ? item.direct_source.trim()
        : `${creds.baseUrl}/live/${encodedUser}/${encodedPass}/${streamId}.${ext}`;

    const group =
      (item.category_id !== undefined
        ? liveCatMap.get(String(item.category_id))
        : undefined) || t('iptv.defaultGroupLive');

    const name =
      (item.name || '').trim() ||
      t('iptv.fallbackChannelName', { id: streamId });
    const logo =
      item.stream_icon && /^https?:\/\//i.test(item.stream_icon.trim())
        ? item.stream_icon.trim()
        : undefined;

    const entry: IptvChannel = {
      id: `xt-live-${streamId}-${i}`,
      name,
      url,
      group,
      streamKind: liveStreamKind,
      contentType: 'live',
    };
    if (logo) entry.logo = logo;
    if (item.epg_channel_id) entry.tvgId = String(item.epg_channel_id);
    channels.push(entry);
  }

  const liveCount = channels.length;
  let vodCount = 0;
  let seriesCount = 0;

  // Load VOD Movies alongside Live TV via player_api.php
  if (options?.includeVod !== false) {
    try {
      options?.onStatus?.(
        t('iptv.xtream.loadingVodCats', {
          live: formatLocaleNumber(liveCount),
        })
      );
      const vodCatMap = await fetchCategoryMap(
        buildApiUrl('get_vod_categories'),
        options?.signal
      );

      options?.onStatus?.(
        t('iptv.xtream.downloadingVod', { count: vodCatMap.size })
      );

      const vodRes = await iptvFetch(buildApiUrl('get_vod_streams'), {
        signal: options?.signal,
        timeoutMs: 120_000,
        upstreamTimeoutSec: 120,
        acceptGzip: true,
      });

      const rawVod = (await vodRes.response.json()) as unknown;
      if (Array.isArray(rawVod)) {
        for (let i = 0; i < rawVod.length; i++) {
          const item = rawVod[i] as XtreamVodStream;
          if (!item || item.stream_id === undefined || item.stream_id === null) {
            continue;
          }
          const streamId = String(item.stream_id).trim();
          if (!streamId) continue;

          const rawExt = (item.container_extension || 'mp4')
            .trim()
            .replace(/^\./, '')
            .toLowerCase();
          const containerExt = rawExt || 'mp4';

          const url =
            item.direct_source &&
            /^https?:\/\//i.test(item.direct_source.trim())
              ? item.direct_source.trim()
              : `${creds.baseUrl}/movie/${encodedUser}/${encodedPass}/${streamId}.${containerExt}`;

          const group =
            (item.category_id !== undefined
              ? vodCatMap.get(String(item.category_id))
              : undefined) || t('iptv.defaultGroupMovies');

          const name =
            (item.name || '').trim() ||
            t('iptv.fallbackMovieName', { id: streamId });
          const logo =
            item.stream_icon && /^https?:\/\//i.test(item.stream_icon.trim())
              ? item.stream_icon.trim()
              : undefined;
          const streamKind = detectContainerStreamKind(containerExt);

          const entry: IptvChannel = {
            id: `xt-vod-${streamId}-${i}`,
            name,
            url,
            group,
            streamKind,
            contentType: 'movie',
          };
          if (logo) entry.logo = logo;
          channels.push(entry);
          vodCount += 1;
        }
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      // If VOD fetch fails, still return live channels & continue to series
    }
  }

  // Load Series catalog (seasons/episodes load lazily on demand via get_series_info)
  if (options?.includeSeries !== false) {
    try {
      options?.onStatus?.(
        t('iptv.xtream.loadingSeriesCats', {
          live: formatLocaleNumber(liveCount),
          vod: formatLocaleNumber(vodCount),
        })
      );
      const seriesCatMap = await fetchCategoryMap(
        buildApiUrl('get_series_categories'),
        options?.signal
      );

      options?.onStatus?.(
        t('iptv.xtream.downloadingSeries', { count: seriesCatMap.size })
      );

      const seriesRes = await iptvFetch(buildApiUrl('get_series'), {
        signal: options?.signal,
        timeoutMs: 120_000,
        upstreamTimeoutSec: 120,
        acceptGzip: true,
      });

      const rawSeries = (await seriesRes.response.json()) as unknown;
      if (Array.isArray(rawSeries)) {
        for (let i = 0; i < rawSeries.length; i++) {
          const item = rawSeries[i] as XtreamSeriesItem;
          if (!item || item.series_id === undefined || item.series_id === null) {
            continue;
          }
          const seriesId = String(item.series_id).trim();
          if (!seriesId) continue;

          const group =
            (item.category_id !== undefined
              ? seriesCatMap.get(String(item.category_id))
              : undefined) || t('iptv.defaultGroupSeries');
          const name =
            (item.name || '').trim() ||
            t('iptv.fallbackSeriesName', { id: seriesId });
          const logo =
            item.cover && /^https?:\/\//i.test(item.cover.trim())
              ? item.cover.trim()
              : undefined;
          const plot =
            typeof item.plot === 'string' && item.plot.trim()
              ? item.plot.trim()
              : undefined;
          const rating =
            item.rating !== undefined && String(item.rating).trim()
              ? String(item.rating).trim()
              : undefined;
          const releaseDate =
            (typeof item.releaseDate === 'string' && item.releaseDate.trim()) ||
            (typeof item.release_date === 'string' && item.release_date.trim()) ||
            undefined;

          const entry: IptvChannel = {
            id: `xt-series-${seriesId}-${i}`,
            name,
            url: '',
            group,
            streamKind: 'unknown',
            contentType: 'series',
            seriesId,
          };
          if (logo) entry.logo = logo;
          if (plot) entry.plot = plot;
          if (rating) entry.rating = rating;
          if (releaseDate) entry.releaseDate = releaseDate;
          channels.push(entry);
          seriesCount += 1;
        }
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      // If series fetch fails, still return live & VOD channels already loaded
    }
  }

  if (channels.length === 0) return null;
  return { channels, liveCount, vodCount, seriesCount };
}

/**
 * Fetches seasons and playable episodes for a single Xtream Series on demand via `get_series_info`.
 */
export async function fetchXtreamSeriesSeasons(
  creds: XtreamCredentials,
  series: IptvChannel,
  signal?: AbortSignal
): Promise<IptvSeriesSeason[]> {
  if (!series.seriesId) return [];

  const params = new URLSearchParams({
    username: creds.username,
    password: creds.password,
    action: 'get_series_info',
    series_id: series.seriesId,
  });
  const infoUrl = `${creds.baseUrl}/player_api.php?${params.toString()}`;

  const res = await iptvFetch(infoUrl, {
    signal,
    timeoutMs: 30_000,
    upstreamTimeoutSec: 30,
    acceptGzip: true,
  });

  const data = (await res.response.json()) as XtreamSeriesInfoResponse | null;
  if (!data || !data.episodes) {
    return [];
  }

  const seasonNameMap = new Map<number, string>();
  if (Array.isArray(data.seasons)) {
    for (const s of data.seasons) {
      const num = Number(s?.season_number);
      if (Number.isFinite(num) && s?.name && String(s.name).trim()) {
        seasonNameMap.set(num, String(s.name).trim());
      }
    }
  }

  const encodedUser = encodeURIComponent(creds.username);
  const encodedPass = encodeURIComponent(creds.password);
  const seriesTitle =
    (typeof data.info?.name === 'string' && data.info.name.trim()) ||
    series.name;
  const fallbackCover =
    (typeof data.info?.cover === 'string' &&
      /^https?:\/\//i.test(data.info.cover.trim()) &&
      data.info.cover.trim()) ||
    series.logo;

  const seasonEntries: Array<[number, XtreamEpisodeRaw[]]> = [];
  if (Array.isArray(data.episodes)) {
    data.episodes.forEach((epList, idx) => {
      if (!Array.isArray(epList) || epList.length === 0) return;
      const inferredSeason = Number(epList[0]?.season);
      const seasonNum =
        Number.isFinite(inferredSeason) && inferredSeason > 0
          ? inferredSeason
          : idx + 1;
      seasonEntries.push([seasonNum, epList]);
    });
  } else if (typeof data.episodes === 'object') {
    for (const [seasonKey, epList] of Object.entries(data.episodes)) {
      if (!Array.isArray(epList) || epList.length === 0) continue;
      const parsedNum = Number(seasonKey);
      const seasonNum = Number.isFinite(parsedNum) ? parsedNum : 1;
      seasonEntries.push([seasonNum, epList]);
    }
  }

  const seasons: IptvSeriesSeason[] = [];
  for (const [seasonNumber, rawEpisodes] of seasonEntries) {
    const episodes: IptvChannel[] = [];
    for (let i = 0; i < rawEpisodes.length; i++) {
      const ep = rawEpisodes[i];
      if (!ep || ep.id === undefined || ep.id === null) continue;
      const epId = String(ep.id).trim();
      if (!epId) continue;

      const parsedEpNum = Number(ep.episode_num);
      const episodeNumber =
        Number.isFinite(parsedEpNum) && parsedEpNum > 0 ? parsedEpNum : i + 1;
      const rawExt = (ep.container_extension || 'mp4')
        .trim()
        .replace(/^\./, '')
        .toLowerCase();
      const containerExt = rawExt || 'mp4';

      const url =
        ep.direct_source && /^https?:\/\//i.test(ep.direct_source.trim())
          ? ep.direct_source.trim()
          : `${creds.baseUrl}/series/${encodedUser}/${encodedPass}/${epId}.${containerExt}`;

      const rawEpTitle = (ep.title || '').trim();
      const codeTag = `S${padTwo(seasonNumber)}E${padTwo(episodeNumber)}`;
      const epName = rawEpTitle
        ? rawEpTitle.toLowerCase().includes(codeTag.toLowerCase()) ||
          rawEpTitle.toLowerCase().includes(seriesTitle.toLowerCase())
          ? rawEpTitle
          : `${seriesTitle} · ${codeTag} · ${rawEpTitle}`
        : `${seriesTitle} · ${codeTag}`;

      const epLogo =
        (ep.info?.movie_image &&
          /^https?:\/\//i.test(ep.info.movie_image.trim()) &&
          ep.info.movie_image.trim()) ||
        fallbackCover;

      const episodeChannel: IptvChannel = {
        id: `xt-ep-${series.seriesId}-${seasonNumber}-${epId}`,
        name: epName,
        url,
        group: series.group,
        streamKind: detectContainerStreamKind(containerExt),
        contentType: 'series',
        seriesId: series.seriesId,
        seriesName: seriesTitle,
        seasonNumber,
        episodeNumber,
      };
      if (epLogo) episodeChannel.logo = epLogo;
      if (ep.info?.plot && ep.info.plot.trim()) {
        episodeChannel.plot = ep.info.plot.trim();
      }
      episodes.push(episodeChannel);
    }

    if (episodes.length > 0) {
      episodes.sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0));
      seasons.push({
        seasonNumber,
        name:
          seasonNameMap.get(seasonNumber) ||
          t('iptv.seasonName', { num: seasonNumber }),
        episodes,
      });
    }
  }

  seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);
  return seasons;
}
