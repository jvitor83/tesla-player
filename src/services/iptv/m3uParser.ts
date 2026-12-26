import type {
  IptvChannel,
  IptvContentType,
  IptvStreamKind,
} from '../../types/tesla';
import { t } from '../../i18n';

export interface ParsedM3uResult {
  channels: IptvChannel[];
  /** True when the fetched document was actually a direct HLS media/master playlist rather than a channel list. */
  isDirectHlsStream: boolean;
  /** Number of VOD (movie/series) entries skipped when `liveOnly` was enabled. */
  skippedVodCount: number;
  /** True when parsing stopped early at `maxChannels` to protect browser RAM. */
  truncated: boolean;
}

export interface M3uParseOptions {
  baseUrl?: string;
  fallbackChannelName?: string;
  /** Skip VOD movie/series URLs (/movie/, /series/, .mkv, .mp4, etc.) while streaming. */
  liveOnly?: boolean;
  /** Safety cap on stored channels to avoid browser OOM on massive playlists (default 60,000). */
  maxChannels?: number;
}

export interface M3uStreamProgress {
  bytesRead: number;
  channelsFound: number;
  skippedVod: number;
}

const DEFAULT_MAX_CHANNELS = 60_000;
const SERIES_PATH_REGEX = /\/series\//i;
const SERIES_EPISODE_TITLE_REGEX = /\b[ST]\d{1,2}\s*E\d{1,3}\b/i;
const MOVIE_PATH_REGEX = /\/(?:movie|movies|vod)\//i;
const VOD_PATH_REGEX = /\/(?:movie|movies|series|vod)\//i;
const VOD_EXT_REGEX = /\.(?:mkv|mp4|avi|mov|m4v|wmv|flv|webm)(?:$|[?|])/i;
const VOD_GROUP_PREFIX_REGEX = /^vod(?:\s*[·|:\-/]|\s*$)/i;
const SERIES_GROUP_PREFIX_REGEX = /^(?:s[eé]ries?|series)(?:\s*[·|:\-/]|\s*$)/i;

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function isLikelyVodUrl(rawUrl: string): boolean {
  const clean = rawUrl.split('|')[0].trim();
  if (!clean) return false;
  return VOD_PATH_REGEX.test(clean) || VOD_EXT_REGEX.test(clean);
}

export function isXtreamSeriesCatalogItem(
  channel: Pick<IptvChannel, 'seriesId' | 'url'>
): boolean {
  return Boolean(channel.seriesId && !channel.url);
}

export function resolveIptvContentType(
  channel: Pick<
    IptvChannel,
    'id' | 'url' | 'group' | 'streamKind' | 'contentType' | 'seriesId'
  > & { name?: string }
): IptvContentType {
  if (channel.contentType === 'live') return 'live';
  if (channel.contentType === 'series') return 'series';
  if (channel.contentType === 'movie' || channel.contentType === 'vod') {
    return 'movie';
  }
  if (channel.seriesId || channel.id.startsWith('xt-series-')) {
    return 'series';
  }
  if (channel.id.startsWith('xt-vod-')) return 'movie';
  if (channel.id.startsWith('xt-live-')) return 'live';

  const cleanUrl = channel.url.split('|')[0].trim();
  const trimmedGroup = channel.group.trim();
  if (SERIES_PATH_REGEX.test(cleanUrl)) return 'series';
  if (
    (channel.streamKind === 'mp4' || VOD_EXT_REGEX.test(cleanUrl)) &&
    ((channel.name && SERIES_EPISODE_TITLE_REGEX.test(channel.name)) ||
      SERIES_GROUP_PREFIX_REGEX.test(trimmedGroup))
  ) {
    return 'series';
  }
  if (channel.streamKind === 'mp4') return 'movie';
  if (MOVIE_PATH_REGEX.test(cleanUrl) || VOD_EXT_REGEX.test(cleanUrl)) {
    return 'movie';
  }
  if (VOD_GROUP_PREFIX_REGEX.test(trimmedGroup)) return 'movie';
  return 'live';
}

/**
 * Returns true when an IPTV entry represents an individual series episode
 * rather than a live channel, VOD movie, or series catalog item.
 */
export function isIptvSeriesEpisode(
  channel: Pick<
    IptvChannel,
    | 'id'
    | 'url'
    | 'group'
    | 'streamKind'
    | 'contentType'
    | 'seriesId'
    | 'seasonNumber'
    | 'episodeNumber'
  > & { name?: string }
): boolean {
  if (isXtreamSeriesCatalogItem(channel)) return false;
  if (
    channel.episodeNumber !== undefined ||
    channel.seasonNumber !== undefined ||
    channel.id.startsWith('xt-ep-')
  ) {
    return true;
  }
  return resolveIptvContentType(channel) === 'series';
}

/**
 * Only live channels, VOD movies, and series catalog entries (never individual episodes)
 * can be added to the IPTV Favorites list.
 */
export function isFavoritableIptvItem(
  channel: IptvChannel | null | undefined
): boolean {
  if (!channel) return false;
  if (isIptvSeriesEpisode(channel)) return false;
  if (isXtreamSeriesCatalogItem(channel)) return true;
  return Boolean(channel.url && channel.url.trim());
}

function extractUrlHostKey(rawUrl: string): string {
  try {
    const clean = rawUrl.split('|')[0].trim();
    if (!clean) return '';
    return new URL(clean).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Computes a stable favorite key across playlist refreshes (ignoring transient array indices).
 * Returns an empty string for episodes or invalid items.
 */
export function getIptvFavoriteKey(
  channel: IptvChannel | null | undefined
): string {
  if (!channel || !isFavoritableIptvItem(channel)) return '';

  if (isXtreamSeriesCatalogItem(channel) && channel.seriesId) {
    return `series:${channel.seriesId.trim()}`;
  }

  const xtLiveMatch = /^xt-live-(.+)-\d+$/.exec(channel.id);
  if (xtLiveMatch) {
    const host = extractUrlHostKey(channel.url);
    return host ? `xt-live:${host}:${xtLiveMatch[1]}` : `xt-live:${xtLiveMatch[1]}`;
  }

  const xtVodMatch = /^xt-vod-(.+)-\d+$/.exec(channel.id);
  if (xtVodMatch) {
    const host = extractUrlHostKey(channel.url);
    return host ? `xt-vod:${host}:${xtVodMatch[1]}` : `xt-vod:${xtVodMatch[1]}`;
  }

  const kind = resolveIptvContentType(channel);
  const cleanUrl = channel.url.split('|')[0].trim();
  return cleanUrl ? `${kind}:${cleanUrl}` : `${kind}:${channel.id}`;
}

export function detectStreamKindFromUrl(rawUrl: string): IptvStreamKind {
  try {
    const parsed = new URL(rawUrl, 'https://example.invalid');
    const path = parsed.pathname.toLowerCase();
    const full = `${path}${parsed.search.toLowerCase()}`;
    if (
      path.endsWith('.m3u8') ||
      path.endsWith('.m3u') ||
      full.includes('format=m3u8') ||
      full.includes('output=m3u8')
    ) {
      return 'hls';
    }
    if (
      path.endsWith('.ts') ||
      path.endsWith('.m2ts') ||
      full.includes('output=ts') ||
      full.includes('type=ts')
    ) {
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
  const fallback = t('iptv.fallbackChannelName', { id: fallbackIndex });
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      return (
        decodeURIComponent(last).replace(/\.(m3u8|m3u|ts|mp4)$/i, '') || fallback
      );
    }
    return parsed.hostname || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Incremental line-by-line M3U/M3U8 parser capable of handling multi-hundred-MB playlists
 * without loading the full text into a single JS string.
 */
export class StreamingM3uParser {
  private baseUrl?: string;
  private fallbackChannelName?: string;
  private liveOnly: boolean;
  private maxChannels: number;

  private residual = '';
  private channels: IptvChannel[] = [];
  private isDirectHlsStream = false;
  private checkedFirstLines = 0;
  private skippedVodCount = 0;
  private truncated = false;

  private pendingAttrs: Record<string, string> | null = null;
  private pendingName = '';
  private pendingGroup = '';
  private pendingUserAgent = '';
  private pendingReferrer = '';

  constructor(options: M3uParseOptions = {}) {
    this.baseUrl = options.baseUrl;
    this.fallbackChannelName = options.fallbackChannelName;
    this.liveOnly = Boolean(options.liveOnly);
    this.maxChannels = options.maxChannels ?? DEFAULT_MAX_CHANNELS;
  }

  public get channelsFound(): number {
    return this.channels.length;
  }

  public get skippedVod(): number {
    return this.skippedVodCount;
  }

  public get isDoneEarly(): boolean {
    return this.isDirectHlsStream || this.truncated;
  }

  public pushChunk(textChunk: string): void {
    if (!textChunk || this.isDoneEarly) return;

    const cleanChunk =
      this.checkedFirstLines === 0 && this.residual.length === 0
        ? textChunk.replace(/^\uFEFF/, '')
        : textChunk;
    const combined = this.residual + cleanChunk;

    let start = 0;
    let nlIdx = combined.indexOf('\n', start);
    while (nlIdx !== -1) {
      const line = combined.slice(start, nlIdx).replace(/\r$/, '');
      this.processLine(line);
      if (this.isDoneEarly) {
        this.residual = '';
        return;
      }
      start = nlIdx + 1;
      nlIdx = combined.indexOf('\n', start);
    }

    this.residual = start < combined.length ? combined.slice(start) : '';
  }

  public finish(): ParsedM3uResult {
    if (this.residual && !this.isDoneEarly) {
      this.processLine(this.residual.replace(/\r$/, ''));
      this.residual = '';
    }

    if (this.isDirectHlsStream && this.baseUrl) {
      const url = this.baseUrl.trim();
      const name =
        this.fallbackChannelName?.trim() || deriveChannelNameFromUrl(url, 1);
      return {
        isDirectHlsStream: true,
        skippedVodCount: 0,
        truncated: false,
        channels: [
          {
            id: `ch-${fnv1aHash(url)}-0`,
            name,
            url,
            group: t('iptv.defaultGroupDirect'),
            streamKind: 'hls',
            contentType: 'live',
          },
        ],
      };
    }

    return {
      channels: this.channels,
      isDirectHlsStream: false,
      skippedVodCount: this.skippedVodCount,
      truncated: this.truncated,
    };
  }

  private resetPending(): void {
    this.pendingAttrs = null;
    this.pendingName = '';
    this.pendingGroup = '';
    this.pendingUserAgent = '';
    this.pendingReferrer = '';
  }

  private processLine(rawLine: string): void {
    const line = rawLine.trim();
    if (!line) return;

    if (this.checkedFirstLines < 20) {
      this.checkedFirstLines += 1;
      if (this.baseUrl) {
        const upperHead = line.toUpperCase();
        if (
          upperHead.startsWith('#EXT-X-TARGETDURATION:') ||
          upperHead.startsWith('#EXT-X-STREAM-INF:') ||
          upperHead.startsWith('#EXT-X-MEDIA-SEQUENCE:')
        ) {
          this.isDirectHlsStream = true;
          return;
        }
      }
    }

    if (line.startsWith('#')) {
      const upper = line.toUpperCase();
      if (upper.startsWith('#EXTINF:')) {
        const parsed = parseExtInfLine(line);
        this.pendingAttrs = parsed.attrs;
        this.pendingName = parsed.displayName;
        if (parsed.attrs['group-title']) {
          this.pendingGroup = parsed.attrs['group-title'];
        }
        if (parsed.attrs['http-user-agent']) {
          this.pendingUserAgent = parsed.attrs['http-user-agent'];
        }
        if (parsed.attrs['http-referrer'] || parsed.attrs['http-referer']) {
          this.pendingReferrer =
            parsed.attrs['http-referrer'] || parsed.attrs['http-referer'];
        }
      } else if (upper.startsWith('#EXTGRP:')) {
        const grp = line.slice('#EXTGRP:'.length).trim();
        if (grp) this.pendingGroup = grp;
      } else if (upper.startsWith('#EXTVLCOPT:')) {
        const opt = line.slice('#EXTVLCOPT:'.length).trim();
        const eqIdx = opt.indexOf('=');
        if (eqIdx > 0) {
          const optKey = opt.slice(0, eqIdx).trim().toLowerCase();
          const optVal = opt.slice(eqIdx + 1).trim();
          if (optKey === 'http-user-agent' && optVal) {
            this.pendingUserAgent = optVal;
          } else if (
            (optKey === 'http-referrer' || optKey === 'http-referer') &&
            optVal
          ) {
            this.pendingReferrer = optVal;
          }
        }
      }
      return;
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
        if (k === 'user-agent' && v && !this.pendingUserAgent) {
          this.pendingUserAgent = v;
        } else if (
          (k === 'referer' || k === 'referrer') &&
          v &&
          !this.pendingReferrer
        ) {
          this.pendingReferrer = v;
        }
      }
    }

    const resolvedUrl = resolveMaybeRelativeUrl(rawUrlPart, this.baseUrl);
    if (!/^https?:\/\//i.test(resolvedUrl)) {
      this.resetPending();
      return;
    }

    if (this.liveOnly && isLikelyVodUrl(resolvedUrl)) {
      this.skippedVodCount += 1;
      this.resetPending();
      return;
    }

    if (this.channels.length >= this.maxChannels) {
      this.truncated = true;
      this.resetPending();
      return;
    }

    const idx = this.channels.length;
    const attrs = this.pendingAttrs || {};
    const name =
      this.pendingName ||
      attrs['tvg-name'] ||
      deriveChannelNameFromUrl(resolvedUrl, idx + 1);
    const group =
      this.pendingGroup ||
      attrs['group-title'] ||
      t('iptv.defaultGroupUncategorized');
    const logo = attrs['tvg-logo'] || undefined;
    const streamKind = detectStreamKindFromUrl(resolvedUrl);
    const id = `ch-${fnv1aHash(`${resolvedUrl}#${idx}`)}`;
    const contentType = resolveIptvContentType({
      id,
      name,
      url: resolvedUrl,
      group,
      streamKind,
    });

    this.channels.push({
      id,
      name,
      url: resolvedUrl,
      group,
      logo,
      tvgId: attrs['tvg-id'] || undefined,
      tvgName: attrs['tvg-name'] || undefined,
      userAgent: this.pendingUserAgent || undefined,
      referrer: this.pendingReferrer || undefined,
      streamKind,
      contentType,
    });

    this.resetPending();
  }
}

export function parseM3uPlaylist(
  rawText: string,
  options?: M3uParseOptions
): ParsedM3uResult {
  const parser = new StreamingM3uParser(options);
  parser.pushChunk(rawText);
  return parser.finish();
}

/**
 * Incrementally parses a ReadableStream (HTTP response body or File.stream()) line-by-line
 * so even 400 MB M3U playlists do not crash the browser with out-of-memory string allocations.
 */
export async function parseM3uStream(
  stream: ReadableStream<Uint8Array>,
  options: M3uParseOptions & {
    signal?: AbortSignal;
    onProgress?: (progress: M3uStreamProgress) => void;
  } = {}
): Promise<ParsedM3uResult> {
  const parser = new StreamingM3uParser(options);
  const decoder = new TextDecoder('utf-8');
  const reader = stream.getReader();

  let bytesRead = 0;
  let lastProgressAt = 0;

  try {
    while (true) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (done || !value) break;

      bytesRead += value.byteLength;
      const chunkText = decoder.decode(value, { stream: true });
      parser.pushChunk(chunkText);

      const now = performance.now();
      if (options.onProgress && now - lastProgressAt >= 200) {
        lastProgressAt = now;
        options.onProgress({
          bytesRead,
          channelsFound: parser.channelsFound,
          skippedVod: parser.skippedVod,
        });
      }

      if (parser.isDoneEarly) {
        break;
      }
    }

    const tail = decoder.decode();
    if (tail && !parser.isDoneEarly) {
      parser.pushChunk(tail);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  const result = parser.finish();
  options.onProgress?.({
    bytesRead,
    channelsFound: result.channels.length,
    skippedVod: result.skippedVodCount,
  });
  return result;
}
