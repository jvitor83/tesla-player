import { LEGACY_VIDEO_ID_MAP } from '../data/mockYoutubeData';
import { t } from '../i18n';

export interface PublicStreamInstance {
  id: string;
  name: string;
  type: 'piped' | 'invidious';
  baseUrl: string;
}

export const PUBLIC_CORS_INSTANCES: PublicStreamInstance[] = [
  {
    id: 'piped-privatecoffee',
    name: 'Piped (api.piped.private.coffee)',
    type: 'piped',
    baseUrl: 'https://api.piped.private.coffee',
  },
  {
    id: 'piped-ducksparty',
    name: 'Piped (pipedapi.ducks.party)',
    type: 'piped',
    baseUrl: 'https://pipedapi.ducks.party',
  },
  {
    id: 'invidious-nadeko',
    name: 'Invidious (inv.nadeko.net)',
    type: 'invidious',
    baseUrl: 'https://inv.nadeko.net',
  },
  {
    id: 'invidious-f5si',
    name: 'Invidious (invidious.f5.si)',
    type: 'invidious',
    baseUrl: 'https://invidious.f5.si',
  },
  {
    id: 'invidious-nerdvpn',
    name: 'Invidious (invidious.nerdvpn.de)',
    type: 'invidious',
    baseUrl: 'https://invidious.nerdvpn.de',
  },
  {
    id: 'invidious-yewtu',
    name: 'Invidious (yewtu.be)',
    type: 'invidious',
    baseUrl: 'https://yewtu.be',
  },
];

export const CF_WORKER_URL_STORAGE_KEY = 'tesla_player_cf_worker_url';
export const CF_WORKER_TOKEN_STORAGE_KEY = 'tesla_player_cf_worker_token';

const inFlightResolutions = new Map<string, Promise<ResolvedCorsStream>>();
const recentResolutionCache = new Map<
  string,
  { expiresAt: number; result: ResolvedCorsStream }
>();

export function clearStreamResolutionCache(): void {
  recentResolutionCache.clear();
}

export function getSavedCloudflareWorkerUrl(): string {
  try {
    return (localStorage.getItem(CF_WORKER_URL_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedCloudflareWorkerUrl(url: string): void {
  try {
    if (url.trim()) {
      localStorage.setItem(
        CF_WORKER_URL_STORAGE_KEY,
        url.trim().replace(/\/+$/, '')
      );
    } else {
      localStorage.removeItem(CF_WORKER_URL_STORAGE_KEY);
    }
    clearStreamResolutionCache();
  } catch {
    // ignore
  }
}

export function getSavedCloudflareWorkerToken(): string {
  try {
    return (localStorage.getItem(CF_WORKER_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedCloudflareWorkerToken(token: string): void {
  try {
    if (token.trim()) {
      localStorage.setItem(CF_WORKER_TOKEN_STORAGE_KEY, token.trim());
    } else {
      localStorage.removeItem(CF_WORKER_TOKEN_STORAGE_KEY);
    }
    clearStreamResolutionCache();
  } catch {
    // ignore
  }
}

/**
 * Reads `#worker=https://...&token=...` from the URL hash fragment (never sent to servers),
 * persists the values into localStorage, and immediately scrubs the hash from the address bar.
 */
export function applyWorkerConfigFromUrlHash(): {
  applied: boolean;
  workerUrl: string;
  workerToken: string;
} {
  if (typeof window === 'undefined') {
    return { applied: false, workerUrl: '', workerToken: '' };
  }
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash) {
    return {
      applied: false,
      workerUrl: getSavedCloudflareWorkerUrl(),
      workerToken: getSavedCloudflareWorkerToken(),
    };
  }

  const params = new URLSearchParams(rawHash);
  const hashWorker = (
    params.get('worker') ||
    params.get('workerUrl') ||
    ''
  ).trim();
  const hashToken = (params.get('token') || '').trim();

  if (!hashWorker && !hashToken) {
    return {
      applied: false,
      workerUrl: getSavedCloudflareWorkerUrl(),
      workerToken: getSavedCloudflareWorkerToken(),
    };
  }

  if (hashWorker) {
    setSavedCloudflareWorkerUrl(hashWorker);
  } else if (
    hashToken &&
    !getSavedCloudflareWorkerUrl() &&
    window.location.protocol === 'https:' &&
    !window.location.hostname.endsWith('.github.io')
  ) {
    // Same-origin reverse proxy shortcut: https://my-tesla.duckdns.org:8787/#token=...
    setSavedCloudflareWorkerUrl(window.location.origin);
  }
  if (hashToken) {
    setSavedCloudflareWorkerToken(hashToken);
  }

  // Immediately wipe credentials from the browser address bar
  try {
    window.history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search
    );
  } catch {
    // ignore
  }

  return {
    applied: true,
    workerUrl: getSavedCloudflareWorkerUrl(),
    workerToken: getSavedCloudflareWorkerToken(),
  };
}

export function buildWorkerMagicLink(workerUrl: string, token: string): string {
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://jvitor83.github.io/tesla-player/';
  const params = new URLSearchParams();
  const cleanedUrl = workerUrl.trim().replace(/\/+$/, '');
  const cleanedToken = token.trim();
  if (cleanedUrl) params.set('worker', cleanedUrl);
  if (cleanedToken) params.set('token', cleanedToken);
  const qs = params.toString();
  return qs ? `${base}#${qs}` : base;
}

export interface CatalogStreamEntry {
  videoId: string;
  title: string;
  mp4Url: string;
}

export const YOUTUBE_VIDEO_STREAM_MAP: Record<string, CatalogStreamEntry> = {
  CFGLoQIhmow: {
    videoId: 'CFGLoQIhmow',
    title: 'lofi hip hop mix - beats to relax/study/drive to',
    mp4Url: './media/videos/CFGLoQIhmow.mp4',
  },
  Qfj4urMF8CU: {
    videoId: 'Qfj4urMF8CU',
    title: 'Cybercab | The Future is Autonomous (Tesla Official)',
    mp4Url: './media/videos/Qfj4urMF8CU.mp4',
  },
  'usZ9os-5b-M': {
    videoId: 'usZ9os-5b-M',
    title:
      'NASA ISS 4K: Earth From Inside the International Space Station Cupola',
    mp4Url: './media/videos/usZ9os-5b-M.mp4',
  },
  'aqz-KE-bpKQ': {
    videoId: 'aqz-KE-bpKQ',
    title: 'Big Buck Bunny 60fps 4K - Blender Open Movie Official',
    mp4Url: './media/videos/aqz-KE-bpKQ.mp4',
  },
  eRsGyueVLvQ: {
    videoId: 'eRsGyueVLvQ',
    title: 'Sintel - Third Open Movie by Blender Foundation',
    mp4Url: './media/videos/eRsGyueVLvQ.mp4',
  },
  R6MlUcmOul8: {
    videoId: 'R6MlUcmOul8',
    title: 'Tears of Steel - Blender VFX Open Movie (Sci-Fi 1080p)',
    mp4Url: './media/videos/R6MlUcmOul8.mp4',
  },
  TlWYgGyNnJo: {
    videoId: 'TlWYgGyNnJo',
    title: '1 A.M Chill Session - synthwave / retrobeats to drive to',
    mp4Url: './media/videos/TlWYgGyNnJo.mp4',
  },
  WhWc3b3KhnY: {
    videoId: 'WhWc3b3KhnY',
    title: 'Spring - Blender Open Movie (Blender Studio Official)',
    mp4Url: './media/videos/WhWc3b3KhnY.mp4',
  },
};

/**
 * Returns the pre-packaged stream entry ONLY if videoId is one of the 8 catalog IDs.
 * Returns null for any other YouTube video ID (e.g. user playlists, liked videos, search results)
 * so we NEVER play a default video in place of a user-selected video.
 */
export function getStreamForYouTubeVideoId(
  videoId: string
): CatalogStreamEntry | null {
  const normalizedId = LEGACY_VIDEO_ID_MAP[videoId] || videoId;
  return YOUTUBE_VIDEO_STREAM_MAP[normalizedId] || null;
}

export interface ResolvedCorsStream {
  videoId: string;
  youtubeUrl: string;
  title?: string;
  mp4Url: string;
  audioUrl?: string;
  durationSec?: number;
  isMuxed?: boolean;
  codecLabel: string;
  instanceName: string;
  isFallback: boolean;
  logs: string[];
  /** Machine-readable failure code (e.g. YOUTUBE_BOT_CHECK) when resolution failed. */
  errorCode?: string;
  /** Human-readable failure message when resolution failed. */
  errorMessage?: string;
}

/**
 * Returns a localized user-facing explanation when stream resolution failed with a known
 * error code, or null when there is no specific explanation.
 */
export function describeStreamResolutionError(
  resolved: Pick<ResolvedCorsStream, 'errorCode' | 'errorMessage'>
): string | null {
  switch (resolved.errorCode) {
    case 'WORKER_UNAUTHORIZED':
    case 'HTTP_401':
      return t('cors.workerUnauthorized');
    case 'YOUTUBE_BOT_CHECK':
      return t('cors.youtubeBotCheck');
    case 'YOUTUBE_UNPLAYABLE':
    case 'YOUTUBE_ERROR':
      return t('cors.youtubeUnplayable', {
        detail: resolved.errorMessage || resolved.errorCode,
      });
    case 'STREAM_FORBIDDEN':
      return t('cors.streamForbidden');
    case 'WORKER_UNREACHABLE':
      return t('cors.workerUnreachable', {
        detail: resolved.errorMessage || 'timeout',
      });
    case undefined:
      return null;
    default:
      return t('cors.workerFailed', {
        detail: resolved.errorMessage || resolved.errorCode,
      });
  }
}

interface PipedStreamItem {
  url?: string;
  format?: string;
  quality?: string;
  mimeType?: string;
  codec?: string;
  videoOnly?: boolean;
  itag?: number;
  bitrate?: number;
  audioTrackId?: string | null;
  audioTrackName?: string | null;
  audioTrackType?: string | null;
  audioTrackLocale?: string | null;
}

interface PipedResponse {
  title?: string;
  error?: string;
  message?: string;
  videoStreams?: PipedStreamItem[];
  audioStreams?: PipedStreamItem[];
}

interface InvidiousAudioTrack {
  displayName?: string;
  id?: string;
  audioIsDefault?: boolean;
}

interface InvidiousStreamItem {
  url?: string;
  itag?: string | number;
  type?: string;
  container?: string;
  encoding?: string;
  qualityLabel?: string;
  bitrate?: string | number;
  audioTrack?: InvidiousAudioTrack;
}

interface InvidiousResponse {
  title?: string;
  error?: string;
  formatStreams?: InvidiousStreamItem[];
  adaptiveFormats?: InvidiousStreamItem[];
}

function parseXtagsAcontFromUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl, 'https://example.com');
    const xtags = parsed.searchParams.get('xtags') || '';
    for (const part of xtags.split(':')) {
      if (part.startsWith('acont=')) {
        return part.slice(6).trim().toLowerCase();
      }
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

function scoreOriginalAudioTrack(opts: {
  url?: string;
  trackId?: string | null;
  trackName?: string | null;
  trackType?: string | null;
  isDefault?: boolean;
}): number {
  const acont = parseXtagsAcontFromUrl(opts.url);
  if (acont === 'original') return 100;

  const trackType = (opts.trackType || '').trim().toUpperCase();
  if (trackType === 'ORIGINAL') return 100;

  const trackId = (opts.trackId || '').trim().toLowerCase();
  const trackName = (opts.trackName || '').trim().toLowerCase();
  if (
    trackId.endsWith('.4') ||
    trackId.includes('.4.') ||
    trackName.includes('original')
  ) {
    return 95;
  }

  const isNonOriginal =
    acont === 'dubbed' ||
    acont === 'dubbed-auto' ||
    acont === 'descriptive' ||
    acont === 'secondary' ||
    trackType === 'DUBBED' ||
    trackType === 'DUBBED_AUTO' ||
    trackType === 'DESCRIPTIVE' ||
    trackId.endsWith('.3') ||
    trackId.endsWith('.10') ||
    trackId.endsWith('.2') ||
    trackName.includes('dubbed') ||
    trackName.includes('dublado') ||
    trackName.includes('descriptive') ||
    trackName.includes('description');
  if (isNonOriginal) return 10;

  if (!trackId && !trackName && !trackType && !acont) {
    return 80;
  }

  if (opts.isDefault) return 50;
  return 30;
}

function pickBestOriginalPipedAudio(
  streams: PipedStreamItem[]
): PipedStreamItem | undefined {
  const valid = streams.filter((a) => Boolean(a.url));
  if (valid.length === 0) return undefined;
  const mp4Audio = valid.filter(
    (a) =>
      a.itag === 140 ||
      a.itag === 139 ||
      Boolean(a.mimeType?.toLowerCase().includes('mp4'))
  );
  const candidates = mp4Audio.length > 0 ? mp4Audio : valid;
  return [...candidates].sort((a, b) => {
    const origDiff =
      scoreOriginalAudioTrack({
        url: b.url,
        trackId: b.audioTrackId,
        trackName: b.audioTrackName,
        trackType: b.audioTrackType,
      }) -
      scoreOriginalAudioTrack({
        url: a.url,
        trackId: a.audioTrackId,
        trackName: a.audioTrackName,
        trackType: a.audioTrackType,
      });
    if (origDiff !== 0) return origDiff;
    const rankA = a.itag === 140 ? 3 : a.itag === 139 ? 2 : 1;
    const rankB = b.itag === 140 ? 3 : b.itag === 139 ? 2 : 1;
    if (rankB !== rankA) return rankB - rankA;
    return (b.bitrate || 0) - (a.bitrate || 0);
  })[0];
}

function pickBestOriginalInvidiousAudio(
  adaptiveFormats: InvidiousStreamItem[]
): InvidiousStreamItem | undefined {
  const mp4Audio = adaptiveFormats.filter(
    (f) =>
      Boolean(f.url) &&
      (String(f.itag) === '140' ||
        String(f.itag) === '139' ||
        Boolean(f.type?.toLowerCase().includes('audio/mp4')))
  );
  const candidates =
    mp4Audio.length > 0
      ? mp4Audio
      : adaptiveFormats.filter(
          (f) => Boolean(f.url) && Boolean(f.type?.toLowerCase().includes('audio/'))
        );
  if (candidates.length === 0) return undefined;

  return [...candidates].sort((a, b) => {
    const origDiff =
      scoreOriginalAudioTrack({
        url: b.url,
        trackId: b.audioTrack?.id,
        trackName: b.audioTrack?.displayName,
        isDefault: b.audioTrack?.audioIsDefault,
      }) -
      scoreOriginalAudioTrack({
        url: a.url,
        trackId: a.audioTrack?.id,
        trackName: a.audioTrack?.displayName,
        isDefault: a.audioTrack?.audioIsDefault,
      });
    if (origDiff !== 0) return origDiff;
    const rankA =
      String(a.itag) === '140' ? 3 : String(a.itag) === '139' ? 2 : 1;
    const rankB =
      String(b.itag) === '140' ? 3 : String(b.itag) === '139' ? 2 : 1;
    if (rankB !== rankA) return rankB - rankA;
    return Number(b.bitrate || 0) - Number(a.bitrate || 0);
  })[0];
}

function withLocalCorsParam(rawUrl: string, instanceBaseUrl: string): string {
  try {
    const parsed = new URL(rawUrl, instanceBaseUrl);
    if (!parsed.searchParams.has('local')) {
      parsed.searchParams.set('local', 'true');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 8000,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      mode: 'cors',
    });
  } finally {
    window.clearTimeout(timer);
  }
}

async function querySingleInstance(
  instance: PublicStreamInstance,
  videoId: string,
  logs: string[]
): Promise<ResolvedCorsStream> {
  const normalizedId = LEGACY_VIDEO_ID_MAP[videoId] || videoId;
  const youtubeUrl = `https://www.youtube.com/watch?v=${normalizedId}`;

  if (instance.type === 'piped') {
    const endpoint = `${instance.baseUrl}/streams/${encodeURIComponent(
      normalizedId
    )}`;
    logs.push(`GET ${endpoint} (source: ${youtubeUrl})`);
    const res = await fetchWithTimeout(endpoint, 8000, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      logs.push(`${instance.name}: HTTP ${res.status}`);
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as PipedResponse;
    if (data.error) {
      logs.push(`${instance.name}: ${data.message || data.error}`);
      throw new Error(data.error);
    }

    const allVStreams = (data.videoStreams || []).filter((s) => Boolean(s.url));
    const nonLbryStreams = allVStreams.filter(
      (s) =>
        !s.quality?.toUpperCase().includes('LBRY') &&
        !s.url?.includes('odycdn.com')
    );
    const vStreams = nonLbryStreams.length > 0 ? nonLbryStreams : allVStreams;
    const aStreams = data.audioStreams || [];

    const isMp4Piped = (s: PipedStreamItem) =>
      Boolean(
        s.mimeType?.toLowerCase().includes('mp4') ||
          s.format?.toUpperCase().includes('MPEG_4')
      );
    const isAvcPiped = (s: PipedStreamItem) => {
      const codec = (s.codec || s.mimeType || '').toLowerCase();
      return (
        s.itag === 18 ||
        s.itag === 22 ||
        s.itag === 133 ||
        s.itag === 134 ||
        s.itag === 135 ||
        s.itag === 136 ||
        s.itag === 137 ||
        s.itag === 160 ||
        s.itag === 298 ||
        s.itag === 299 ||
        codec.includes('avc1') ||
        codec.includes('avc3')
      );
    };

    // Prefer itag=18 (360p muxed H.264 MP4), then muxed H.264 MP4, then adaptive H.264 MP4, then other MP4
    const preferredAdaptiveItags = [134, 135, 136, 298, 133, 137, 299, 160];
    const mp4Stream =
      vStreams.find((s) => s.itag === 18) ||
      vStreams.find((s) => isMp4Piped(s) && isAvcPiped(s) && !s.videoOnly) ||
      preferredAdaptiveItags
        .map((itag) => vStreams.find((s) => s.itag === itag))
        .find((s): s is PipedStreamItem => Boolean(s)) ||
      vStreams.find((s) => isMp4Piped(s) && isAvcPiped(s)) ||
      vStreams.find((s) => isMp4Piped(s) && !s.videoOnly) ||
      vStreams.find((s) => isMp4Piped(s));

    const bestAudio = pickBestOriginalPipedAudio(aStreams);

    if (!mp4Stream?.url) {
      logs.push(`${instance.name}: No direct MP4 streams available.`);
      throw new Error('No direct MP4 streams');
    }

    const probe = await fetchWithTimeout(mp4Stream.url, 6000, {
      headers: { Range: 'bytes=0-32767' },
    });
    if (!probe.ok && probe.status !== 206) {
      logs.push(`${instance.name} proxy: HTTP ${probe.status}`);
      throw new Error(`Proxy HTTP ${probe.status}`);
    }

    const hasMultiAudioTracks = aStreams.some(
      (a) => Boolean(a.audioTrackId || a.audioTrackType || a.audioTrackName)
    );
    const resolvedAudioUrl =
      mp4Stream.videoOnly || (hasMultiAudioTracks && bestAudio?.url)
        ? bestAudio?.url || mp4Stream.url
        : mp4Stream.url;

    logs.push(
      `${instance.name}: YouTube stream (${normalizedId}) active via CORS.`
    );
    return {
      videoId: normalizedId,
      youtubeUrl,
      title: data.title,
      mp4Url: mp4Stream.url,
      audioUrl: resolvedAudioUrl,
      codecLabel: mp4Stream.codec || 'itag=18 H.264 / AAC (MP4)',
      instanceName: `${instance.name} • YouTube (${normalizedId})`,
      isFallback: false,
      logs,
    };
  } else {
    const endpoint = `${instance.baseUrl}/api/v1/videos/${encodeURIComponent(
      normalizedId
    )}?local=true`;
    logs.push(`GET ${endpoint}`);

    const res = await fetchWithTimeout(endpoint, 6000, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      logs.push(`${instance.name}: HTTP ${res.status}`);
      throw new Error(`HTTP ${res.status}`);
    }

    const data = (await res.json()) as InvidiousResponse;
    if (data.error) {
      logs.push(`${instance.name}: ${data.error}`);
      throw new Error(data.error);
    }

    const formatStreams = data.formatStreams || [];
    const adaptiveFormats = data.adaptiveFormats || [];

    const isMp4Invidious = (f: InvidiousStreamItem) =>
      Boolean(
        f.url &&
          (f.container?.toLowerCase() === 'mp4' ||
            f.type?.toLowerCase().includes('video/mp4'))
      );
    const isAvcInvidious = (f: InvidiousStreamItem) => {
      const desc = `${f.type || ''} ${f.encoding || ''}`.toLowerCase();
      const itag = String(f.itag || '');
      return (
        ['18', '22', '133', '134', '135', '136', '137', '160', '298', '299'].includes(
          itag
        ) ||
        desc.includes('avc1') ||
        desc.includes('avc3') ||
        desc.includes('h264')
      );
    };

    const preferredInvidiousItags = ['134', '135', '136', '298', '133', '137', '299', '160'];
    const selectedVideo =
      formatStreams.find((f) => f.url && String(f.itag) === '18') ||
      formatStreams.find((f) => isMp4Invidious(f) && isAvcInvidious(f)) ||
      formatStreams.find((f) => isMp4Invidious(f)) ||
      preferredInvidiousItags
        .map((itag) => adaptiveFormats.find((f) => f.url && String(f.itag) === itag))
        .find((f): f is InvidiousStreamItem => Boolean(f)) ||
      adaptiveFormats.find((f) => isMp4Invidious(f) && isAvcInvidious(f)) ||
      adaptiveFormats.find((f) => isMp4Invidious(f));

    const audioCandidate = pickBestOriginalInvidiousAudio(adaptiveFormats);

    if (!selectedVideo?.url) {
      logs.push(`${instance.name}: No compatible MP4 streams available.`);
      throw new Error('No MP4 formatStreams');
    }

    const resolvedMp4 = withLocalCorsParam(selectedVideo.url, instance.baseUrl);
    const resolvedAudio = audioCandidate?.url
      ? withLocalCorsParam(audioCandidate.url, instance.baseUrl)
      : resolvedMp4;

    const probe = await fetchWithTimeout(resolvedMp4, 6000, {
      headers: { Range: 'bytes=0-32767' },
    });
    const contentType = (probe.headers.get('content-type') || '').toLowerCase();
    if (
      (!probe.ok && probe.status !== 206) ||
      contentType.includes('text/html') ||
      contentType.includes('application/json')
    ) {
      logs.push(
        `${instance.name} stream: HTTP ${probe.status} (${
          contentType || 'no-video'
        })`
      );
      throw new Error(`Stream HTTP ${probe.status}`);
    }

    logs.push(
      `${instance.name}: YouTube stream (${normalizedId}) local=true active.`
    );
    return {
      videoId: normalizedId,
      youtubeUrl,
      title: data.title,
      mp4Url: resolvedMp4,
      audioUrl: resolvedAudio,
      codecLabel:
        selectedVideo.encoding ||
        selectedVideo.type ||
        'itag=18 H.264 / AAC (local=true)',
      instanceName: `${instance.name} • YouTube (${normalizedId})`,
      isFallback: false,
      logs,
    };
  }
}

export async function resolveCorsStreamsForVideo(
  videoId: string,
  forceRefresh = false
): Promise<ResolvedCorsStream> {
  const normalizedId = LEGACY_VIDEO_ID_MAP[videoId] || videoId;
  const cacheKey = normalizedId;

  if (!forceRefresh) {
    const inFlight = inFlightResolutions.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }
    const cached = recentResolutionCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }

  const task = (async (): Promise<ResolvedCorsStream> => {
    const youtubeUrl = `https://www.youtube.com/watch?v=${normalizedId}`;
    const catalogEntry = getStreamForYouTubeVideoId(normalizedId);
    const logs: string[] = [`Source YouTube URL: ${youtubeUrl}`];
    const cfWorkerUrl = getSavedCloudflareWorkerUrl();
    const cfWorkerToken = getSavedCloudflareWorkerToken();
    let cfErrorCode: string | undefined;
    let cfErrorMessage: string | undefined;

    // 1. If user configured a Stream Worker Gateway, prioritize it!
    if (cfWorkerUrl) {
      try {
        logs.push(`Querying Stream Worker Gateway: ${cfWorkerUrl}/info?id=${normalizedId}`);
        const workerHeaders: Record<string, string> = {
          Accept: 'application/json',
        };
        if (cfWorkerToken) {
          workerHeaders.Authorization = `Bearer ${cfWorkerToken}`;
        }
        const cfRes = await fetchWithTimeout(`${cfWorkerUrl}/info?id=${normalizedId}`, 35000, {
          headers: workerHeaders,
        });
        if (cfRes.ok) {
          const cfData = (await cfRes.json()) as {
            title?: string;
            mp4StreamUrl?: string;
            audioUrl?: string;
            durationSec?: number;
            isMuxed?: boolean;
            codec?: string;
            source?: string;
          };
          if (cfData.mp4StreamUrl) {
            logs.push(`Worker resolved stream: ${cfData.mp4StreamUrl}`);
            const cfResult: ResolvedCorsStream = {
              videoId: normalizedId,
              youtubeUrl,
              title: cfData.title || `YouTube (${normalizedId})`,
              mp4Url: cfData.mp4StreamUrl,
              audioUrl: cfData.audioUrl || cfData.mp4StreamUrl,
              durationSec:
                typeof cfData.durationSec === 'number' &&
                Number.isFinite(cfData.durationSec) &&
                cfData.durationSec > 0
                  ? cfData.durationSec
                  : undefined,
              isMuxed:
                typeof cfData.isMuxed === 'boolean'
                  ? cfData.isMuxed
                  : cfData.audioUrl
                    ? cfData.audioUrl === cfData.mp4StreamUrl
                    : undefined,
              codecLabel: cfData.codec || 'itag=18 H.264 / AAC (Stream Worker)',
              instanceName: 'Stream Worker Gateway',
              isFallback: false,
              logs,
            };
            recentResolutionCache.set(cacheKey, {
              expiresAt: Date.now() + 30000,
              result: cfResult,
            });
            return cfResult;
          }
        } else {
          let code = `HTTP_${cfRes.status}`;
          let details = t('cors.workerHttpStatus', { status: cfRes.status });
          try {
            const errData = (await cfRes.json()) as { code?: string; details?: string; error?: string };
            code = errData.code || code;
            details = errData.details || errData.error || details;
          } catch {
            // non-JSON error body
          }
          cfErrorCode = code;
          cfErrorMessage = details;
          logs.push(`Stream Worker returned error (${code}): ${details}`);
        }
      } catch (cfErr) {
        cfErrorCode = 'WORKER_UNREACHABLE';
        cfErrorMessage = cfErr instanceof Error ? cfErr.message : String(cfErr);
        logs.push(`Stream Worker failed: ${cfErrorMessage}`);
      }
    }

    // Try instances sequentially (max 3) to avoid flooding the browser network queue.
    // Skip them entirely when a Cloudflare Worker is configured (it already reported the outcome).
    for (const inst of cfWorkerUrl ? [] : PUBLIC_CORS_INSTANCES.slice(0, 3)) {
      try {
        const winner = await querySingleInstance(inst, normalizedId, logs);
        recentResolutionCache.set(cacheKey, {
          expiresAt: Date.now() + 15000,
          result: winner,
        });
        return winner;
      } catch {
        // try next instance
      }
    }

    if (catalogEntry) {
      logs.push(
        `YouTube stream (${normalizedId}) served via embedded CORS proxy (itag=18 H.264).`
      );
      const catalogResult: ResolvedCorsStream = {
        videoId: normalizedId,
        youtubeUrl,
        title: catalogEntry.title,
        mp4Url: catalogEntry.mp4Url,
        audioUrl: catalogEntry.mp4Url,
        codecLabel: 'YouTube itag=18 (H.264 WASM)',
        instanceName: `YouTube Stream (${normalizedId})`,
        isFallback: false,
        logs,
      };
      recentResolutionCache.set(cacheKey, {
        expiresAt: Date.now() + 15000,
        result: catalogResult,
      });
      return catalogResult;
    }

    logs.push(
      cfErrorCode
        ? `Stream Worker could not resolve video (${normalizedId}): ${cfErrorMessage}`
        : `All public CORS instances failed or blocked video (${normalizedId}).`
    );
    const failedResult: ResolvedCorsStream = {
      videoId: normalizedId,
      youtubeUrl,
      title: undefined,
      mp4Url: '',
      audioUrl: '',
      codecLabel: cfErrorCode
        ? t('cors.blockedWorker')
        : t('cors.unavailablePublic'),
      instanceName: t('cors.noStreamAvailable', { id: normalizedId }),
      isFallback: true,
      logs,
      errorCode: cfErrorCode,
      errorMessage: cfErrorMessage,
    };
    recentResolutionCache.set(cacheKey, {
      // Bot-check blocks won't clear in seconds; avoid re-hitting the worker on every re-render.
      expiresAt: Date.now() + (cfErrorCode === 'YOUTUBE_BOT_CHECK' ? 120000 : 10000),
      result: failedResult,
    });
    return failedResult;
  })();

  inFlightResolutions.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightResolutions.delete(cacheKey);
  }
}
