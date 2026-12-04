import type { IptvChannel } from '../../types/tesla';
import { iptvFetch } from './iptvTransport';

export interface XtreamCredentials {
  /** Scheme + host (+ optional base path prefix before /get.php) */
  baseUrl: string;
  hostLabel: string;
  username: string;
  password: string;
  output: 'ts' | 'm3u8';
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

/**
 * Detects standard Xtream Codes `get.php?username=...&password=...` M3U playlist URLs
 * so we can fetch ONLY live TV channels via `player_api.php` (~2-8 MB JSON instead of 400 MB M3U).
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

/**
 * Fetches live TV categories + live channels from Xtream Codes `player_api.php`.
 * Returns null if the server does not support `player_api.php` (allowing seamless M3U fallback).
 */
export async function fetchXtreamLiveChannels(
  creds: XtreamCredentials,
  options?: {
    signal?: AbortSignal;
    onStatus?: (msg: string) => void;
  }
): Promise<IptvChannel[] | null> {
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

  const catMap = new Map<string, string>();
  try {
    const catRes = await iptvFetch(buildApiUrl('get_live_categories'), {
      signal: options?.signal,
      timeoutMs: 45_000,
      upstreamTimeoutSec: 45,
      acceptGzip: true,
    });
    const rawCats = (await catRes.response.json()) as unknown;
    if (Array.isArray(rawCats)) {
      for (const item of rawCats as XtreamCategory[]) {
        if (item && item.category_id !== undefined && item.category_name) {
          catMap.set(String(item.category_id), String(item.category_name).trim());
        }
      }
    }
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    // Categories are optional; still attempt get_live_streams below
  }

  options?.onStatus?.(
    `Baixando lista de canais ao Vivo via API Xtream (${catMap.size} categorias)...`
  );

  const streamsRes = await iptvFetch(buildApiUrl('get_live_streams'), {
    signal: options?.signal,
    timeoutMs: 90_000,
    upstreamTimeoutSec: 90,
    acceptGzip: true,
  });

  let rawStreams: unknown;
  try {
    rawStreams = await streamsRes.response.json();
  } catch {
    return null;
  }

  if (!Array.isArray(rawStreams) || rawStreams.length === 0) {
    return null;
  }

  const ext = creds.output === 'm3u8' ? 'm3u8' : 'ts';
  const streamKind = creds.output === 'm3u8' ? 'hls' : 'ts';
  const encodedUser = encodeURIComponent(creds.username);
  const encodedPass = encodeURIComponent(creds.password);

  const channels: IptvChannel[] = [];
  for (let i = 0; i < rawStreams.length; i++) {
    const item = rawStreams[i] as XtreamLiveStream;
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
        ? catMap.get(String(item.category_id))
        : undefined) || 'TV ao Vivo';
    const name = (item.name || '').trim() || `Canal ${streamId}`;
    const logo =
      item.stream_icon && /^https?:\/\//i.test(item.stream_icon.trim())
        ? item.stream_icon.trim()
        : undefined;

    channels.push({
      id: `xt-${streamId}-${i}`,
      name,
      url,
      group,
      logo,
      tvgId: item.epg_channel_id ? String(item.epg_channel_id) : undefined,
      streamKind,
    });
  }

  return channels.length > 0 ? channels : null;
}
