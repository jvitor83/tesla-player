import type { IptvChannel, IptvStreamKind } from '../../types/tesla';
import { iptvFetch } from './iptvTransport';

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

/**
 * Detects standard Xtream Codes `get.php?username=...&password=...` M3U playlist URLs
 * so we can fetch live channels (and optionally VOD movies) via `player_api.php`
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
 * Fetches live TV channels (and optionally VOD movies) from Xtream Codes `player_api.php`.
 * Returns null if the server does not support `player_api.php` (allowing M3U fallback).
 */
export async function fetchXtreamChannels(
  creds: XtreamCredentials,
  options?: {
    includeVod?: boolean;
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
    `Servidor Xtream detectado (${creds.hostLabel}) — carregando categorias de TV ao Vivo...`
  );

  const liveCatMap = await fetchCategoryMap(
    buildApiUrl('get_live_categories'),
    options?.signal
  );

  options?.onStatus?.(
    `Baixando canais ao Vivo via API Xtream (${liveCatMap.size} categorias)...`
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
  const usedLiveGroupNames = new Set<string>();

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
        : undefined) || 'TV ao Vivo';
    usedLiveGroupNames.add(group);

    const name = (item.name || '').trim() || `Canal ${streamId}`;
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
    };
    if (logo) entry.logo = logo;
    if (item.epg_channel_id) entry.tvgId = String(item.epg_channel_id);
    channels.push(entry);
  }

  const liveCount = channels.length;
  let vodCount = 0;

  // Always load VOD Movies alongside Live TV via player_api.php (unless explicitly disabled)
  if (options?.includeVod !== false) {
    try {
      options?.onStatus?.(
        `${liveCount.toLocaleString(
          'pt-BR'
        )} canais ao vivo prontos — carregando categorias de Filmes (VOD)...`
      );
      const vodCatMap = await fetchCategoryMap(
        buildApiUrl('get_vod_categories'),
        options?.signal
      );

      options?.onStatus?.(
        `Baixando catálogo de Filmes VOD via API Xtream (${vodCatMap.size} categorias)...`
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

          let group =
            (item.category_id !== undefined
              ? vodCatMap.get(String(item.category_id))
              : undefined) || 'Filmes (VOD)';
          if (usedLiveGroupNames.has(group)) {
            group = `VOD · ${group}`;
          }

          const name = (item.name || '').trim() || `Filme ${streamId}`;
          const logo =
            item.stream_icon && /^https?:\/\//i.test(item.stream_icon.trim())
              ? item.stream_icon.trim()
              : undefined;
          const streamKind: IptvStreamKind =
            containerExt === 'mp4' ||
            containerExt === 'm4v' ||
            containerExt === 'mov'
              ? 'mp4'
              : containerExt === 'm3u8'
              ? 'hls'
              : containerExt === 'ts'
              ? 'ts'
              : 'unknown';

          const entry: IptvChannel = {
            id: `xt-vod-${streamId}-${i}`,
            name,
            url,
            group,
            streamKind,
          };
          if (logo) entry.logo = logo;
          channels.push(entry);
          vodCount += 1;
        }
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      // If VOD fetch fails, still return the live channels we already loaded
    }
  }

  if (channels.length === 0) return null;
  return { channels, liveCount, vodCount };
}
