import type { IptvChannel, IptvStreamKind } from '../../types/tesla';

export interface ParsedM3uResult {
  channels: IptvChannel[];
  /** True when the fetched document was actually a direct HLS media/master playlist rather than a channel list. */
  isDirectHlsStream: boolean;
}

const DEFAULT_GROUP = 'Sem Categoria';

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function detectStreamKindFromUrl(rawUrl: string): IptvStreamKind {
  try {
    const parsed = new URL(rawUrl, 'https://example.invalid');
    const path = parsed.pathname.toLowerCase();
    const full = `${path}${parsed.search.toLowerCase()}`;
    if (path.endsWith('.m3u8') || path.endsWith('.m3u') || full.includes('format=m3u8') || full.includes('output=m3u8')) {
      return 'hls';
    }
    if (path.endsWith('.ts') || path.endsWith('.m2ts') || full.includes('output=ts') || full.includes('type=ts')) {
      return 'ts';
    }
    if (path.endsWith('.mp4') || path.endsWith('.m4v') || path.endsWith('.mov')) {
      return 'mp4';
    }
  } catch {
    // ignore malformed URL
  }
  return 'unknown';
}

function resolveMaybeRelativeUrl(rawUrl: string, baseUrl?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (baseUrl) {
    try {
      return new URL(trimmed, baseUrl).toString();
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/**
 * Splits `#EXTINF:-1 attr="val" attr2="val2",Channel Name` while ignoring commas inside quoted values.
 */
function parseExtInfLine(line: string): {
  attrs: Record<string, string>;
  displayName: string;
} {
  const body = line.slice('#EXTINF:'.length);
  let inQuotes = false;
  let commaIdx = -1;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      commaIdx = i;
      break;
    }
  }

  const metaPart = commaIdx >= 0 ? body.slice(0, commaIdx) : body;
  const displayName = commaIdx >= 0 ? body.slice(commaIdx + 1).trim() : '';

  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
  let match: RegExpExecArray | null = attrRegex.exec(metaPart);
  while (match !== null) {
    const key = match[1].toLowerCase();
    const val = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (val) {
      attrs[key] = val;
    }
    match = attrRegex.exec(metaPart);
  }

  return { attrs, displayName };
}

function deriveChannelNameFromUrl(url: string, fallbackIndex: number): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      return decodeURIComponent(last).replace(/\.(m3u8|m3u|ts|mp4)$/i, '') || `Canal ${fallbackIndex}`;
    }
    return parsed.hostname || `Canal ${fallbackIndex}`;
  } catch {
    return `Canal ${fallbackIndex}`;
  }
}

/**
 * Checks whether an M3U8 text is a direct HLS stream manifest (master or media playlist)
 * instead of an IPTV channel catalog.
 */
function looksLikeHlsStreamManifest(text: string): boolean {
  const sample = text.slice(0, 8192);
  return (
    /(?:^|\n)#EXT-X-TARGETDURATION:/i.test(sample) ||
    /(?:^|\n)#EXT-X-STREAM-INF:/i.test(sample) ||
    /(?:^|\n)#EXT-X-MEDIA-SEQUENCE:/i.test(sample)
  );
}

export function parseM3uPlaylist(
  rawText: string,
  options?: { baseUrl?: string; fallbackChannelName?: string }
): ParsedM3uResult {
  const normalizedText = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  // If the user pasted a direct HLS stream URL (.m3u8) instead of a channel list, wrap it as 1 live channel
  if (options?.baseUrl && looksLikeHlsStreamManifest(normalizedText)) {
    const url = options.baseUrl.trim();
    const name =
      options.fallbackChannelName?.trim() || deriveChannelNameFromUrl(url, 1);
    return {
      isDirectHlsStream: true,
      channels: [
        {
          id: `ch-${fnv1aHash(url)}-0`,
          name,
          url,
          group: 'Stream Direto',
          streamKind: 'hls',
        },
      ],
    };
  }

  const lines = normalizedText.split('\n');
  const channels: IptvChannel[] = [];

  let pendingAttrs: Record<string, string> | null = null;
  let pendingName = '';
  let pendingGroup = '';
  let pendingUserAgent = '';
  let pendingReferrer = '';

  const resetPending = () => {
    pendingAttrs = null;
    pendingName = '';
    pendingGroup = '';
    pendingUserAgent = '';
    pendingReferrer = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      const upper = line.toUpperCase();
      if (upper.startsWith('#EXTINF:')) {
        const parsed = parseExtInfLine(line);
        pendingAttrs = parsed.attrs;
        pendingName = parsed.displayName;
        if (parsed.attrs['group-title']) {
          pendingGroup = parsed.attrs['group-title'];
        }
        if (parsed.attrs['http-user-agent']) {
          pendingUserAgent = parsed.attrs['http-user-agent'];
        }
        if (parsed.attrs['http-referrer'] || parsed.attrs['http-referer']) {
          pendingReferrer =
            parsed.attrs['http-referrer'] || parsed.attrs['http-referer'];
        }
      } else if (upper.startsWith('#EXTGRP:')) {
        const grp = line.slice('#EXTGRP:'.length).trim();
        if (grp) pendingGroup = grp;
      } else if (upper.startsWith('#EXTVLCOPT:')) {
        const opt = line.slice('#EXTVLCOPT:'.length).trim();
        const eqIdx = opt.indexOf('=');
        if (eqIdx > 0) {
          const optKey = opt.slice(0, eqIdx).trim().toLowerCase();
          const optVal = opt.slice(eqIdx + 1).trim();
          if (optKey === 'http-user-agent' && optVal) {
            pendingUserAgent = optVal;
          } else if ((optKey === 'http-referrer' || optKey === 'http-referer') && optVal) {
            pendingReferrer = optVal;
          }
        }
      }
      continue;
    }

    // Stream URL line (supports optional Kodi-style `|User-Agent=...&Referer=...` suffix)
    let rawUrlPart = line;
    const pipeIdx = line.indexOf('|');
    if (pipeIdx > 0) {
      rawUrlPart = line.slice(0, pipeIdx).trim();
      const pipeParams = line.slice(pipeIdx + 1);
      for (const pair of pipeParams.split('&')) {
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const k = pair.slice(0, eq).trim().toLowerCase();
        const v = decodeURIComponent(pair.slice(eq + 1).trim());
        if (k === 'user-agent' && v && !pendingUserAgent) {
          pendingUserAgent = v;
        } else if ((k === 'referer' || k === 'referrer') && v && !pendingReferrer) {
          pendingReferrer = v;
        }
      }
    }

    const resolvedUrl = resolveMaybeRelativeUrl(rawUrlPart, options?.baseUrl);
    if (!/^https?:\/\//i.test(resolvedUrl)) {
      resetPending();
      continue;
    }

    const idx = channels.length;
    const attrs = pendingAttrs || {};
    const name =
      pendingName ||
      attrs['tvg-name'] ||
      deriveChannelNameFromUrl(resolvedUrl, idx + 1);
    const group = pendingGroup || attrs['group-title'] || DEFAULT_GROUP;
    const logo = attrs['tvg-logo'] || undefined;

    channels.push({
      id: `ch-${fnv1aHash(`${resolvedUrl}#${idx}`)}`,
      name,
      url: resolvedUrl,
      group,
      logo,
      tvgId: attrs['tvg-id'] || undefined,
      tvgName: attrs['tvg-name'] || undefined,
      userAgent: pendingUserAgent || undefined,
      referrer: pendingReferrer || undefined,
      streamKind: detectStreamKindFromUrl(resolvedUrl),
    });

    resetPending();
  }

  return {
    channels,
    isDirectHlsStream: false,
  };
}
