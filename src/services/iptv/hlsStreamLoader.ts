import { iptvFetch, IptvTransportError } from './iptvTransport';
import { t } from '../../i18n';

export interface HlsVariant {
  url: string;
  bandwidth: number;
  width?: number;
  height?: number;
  codecs?: string;
}

export interface HlsSegment {
  url: string;
  durationSec: number;
  sequence: number;
  discontinuity: boolean;
  mapUrl?: string;
}

export interface ParsedHlsMaster {
  type: 'master';
  variants: HlsVariant[];
}

export interface ParsedHlsMedia {
  type: 'media';
  targetDurationSec: number;
  mediaSequence: number;
  endList: boolean;
  encryptionMethod?: string;
  segments: HlsSegment[];
}

export type ParsedHlsManifest = ParsedHlsMaster | ParsedHlsMedia;

function parseAttributeList(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
  let match: RegExpExecArray | null = regex.exec(raw);
  while (match !== null) {
    const key = match[1].toUpperCase();
    const val = (match[3] ?? match[4] ?? '').trim();
    attrs[key] = val;
    match = regex.exec(raw);
  }
  return attrs;
}

function resolveHlsUrl(uri: string, baseUrl: string): string {
  try {
    return new URL(uri.trim(), baseUrl).toString();
  } catch {
    return uri.trim();
  }
}

export function parseHlsManifest(
  rawText: string,
  baseUrl: string
): ParsedHlsManifest {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const isMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF:'));
  if (isMaster) {
    const variants: HlsVariant[] = [];
    let pendingVariant: Omit<HlsVariant, 'url'> | null = null;

    for (const line of lines) {
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = parseAttributeList(line.slice('#EXT-X-STREAM-INF:'.length));
        const bandwidth = Number.parseInt(attrs.BANDWIDTH || '0', 10) || 0;
        let width: number | undefined;
        let height: number | undefined;
        if (attrs.RESOLUTION && attrs.RESOLUTION.includes('x')) {
          const [wStr, hStr] = attrs.RESOLUTION.split('x');
          const w = Number.parseInt(wStr, 10);
          const h = Number.parseInt(hStr, 10);
          if (Number.isFinite(w) && Number.isFinite(h)) {
            width = w;
            height = h;
          }
        }
        pendingVariant = {
          bandwidth,
          width,
          height,
          codecs: attrs.CODECS,
        };
      } else if (!line.startsWith('#') && pendingVariant) {
        variants.push({
          ...pendingVariant,
          url: resolveHlsUrl(line, baseUrl),
        });
        pendingVariant = null;
      }
    }

    return { type: 'master', variants };
  }

  let targetDurationSec = 6;
  let mediaSequence = 0;
  let endList = false;
  let encryptionMethod: string | undefined;
  let currentMapUrl: string | undefined;
  let pendingDuration: number | null = null;
  let pendingDiscontinuity = false;
  const segments: HlsSegment[] = [];

  for (const line of lines) {
    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      const val = Number.parseFloat(line.slice('#EXT-X-TARGETDURATION:'.length));
      if (Number.isFinite(val) && val > 0) {
        targetDurationSec = val;
      }
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      const val = Number.parseInt(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length), 10);
      if (Number.isFinite(val)) {
        mediaSequence = val;
      }
    } else if (line.startsWith('#EXT-X-ENDLIST')) {
      endList = true;
    } else if (line.startsWith('#EXT-X-DISCONTINUITY')) {
      pendingDiscontinuity = true;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttributeList(line.slice('#EXT-X-KEY:'.length));
      const method = (attrs.METHOD || '').toUpperCase();
      if (method && method !== 'NONE') {
        encryptionMethod = method;
      }
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributeList(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        currentMapUrl = resolveHlsUrl(attrs.URI, baseUrl);
      }
    } else if (line.startsWith('#EXTINF:')) {
      const body = line.slice('#EXTINF:'.length);
      const comma = body.indexOf(',');
      const durStr = comma >= 0 ? body.slice(0, comma) : body;
      const dur = Number.parseFloat(durStr);
      pendingDuration = Number.isFinite(dur) && dur > 0 ? dur : targetDurationSec;
    } else if (!line.startsWith('#')) {
      if (pendingDuration !== null) {
        segments.push({
          url: resolveHlsUrl(line, baseUrl),
          durationSec: pendingDuration,
          sequence: mediaSequence + segments.length,
          discontinuity: pendingDiscontinuity,
          mapUrl: currentMapUrl,
        });
        pendingDuration = null;
        pendingDiscontinuity = false;
      }
    }
  }

  return {
    type: 'media',
    targetDurationSec,
    mediaSequence,
    endList,
    encryptionMethod,
    segments,
  };
}

/**
 * Picks an automotive-friendly variant (prefer H.264 up to 1080p for Tesla MCU2/MCU3 + LTE).
 */
export function selectBestHlsVariant(variants: HlsVariant[]): HlsVariant | null {
  if (variants.length === 0) return null;

  const isH264 = (v: HlsVariant) => {
    const c = (v.codecs || '').toLowerCase();
    return !c || c.includes('avc1') || c.includes('avc3');
  };
  const isHevc = (v: HlsVariant) => {
    const c = (v.codecs || '').toLowerCase();
    return c.includes('hvc1') || c.includes('hev1');
  };

  const h264Candidates = variants.filter((v) => isH264(v) && !isHevc(v));
  const pool = h264Candidates.length > 0 ? h264Candidates : variants;

  // Prefer <= 1080p / <= 6.5 Mbps to stay smooth on Tesla LTE and MCU2/MCU3
  const automotiveFriendly = pool.filter((v) => {
    const okHeight = !v.height || v.height <= 1080;
    const okBw = !v.bandwidth || v.bandwidth <= 6_500_000;
    return okHeight && okBw;
  });

  const rankedPool = automotiveFriendly.length > 0 ? automotiveFriendly : pool;
  return [...rankedPool].sort((a, b) => {
    const hDiff = (b.height || 0) - (a.height || 0);
    if (hDiff !== 0) return hDiff;
    return (b.bandwidth || 0) - (a.bandwidth || 0);
  })[0];
}

export interface HlsSessionCallbacks {
  onStatus?: (message: string) => void;
  onViaWorkerChange?: (viaWorker: boolean) => void;
  onManifestInfo?: (info: {
    isLive: boolean;
    durationSec?: number;
    startOffsetSec?: number;
  }) => void;
  onInitSegment?: (bytes: Uint8Array, mapUrl: string) => void;
  onSegmentBytes: (
    bytes: Uint8Array,
    segment: HlsSegment,
    contentType: string
  ) => Promise<void> | void;
  onDiscontinuity?: () => void;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Runs a live (or VOD) HLS manifest polling + sequential segment fetch loop until aborted or ended.
 */
export async function runHlsPlaybackLoop(
  initialManifestText: string,
  initialManifestUrl: string,
  options: {
    signal: AbortSignal;
    preferWorker: boolean;
    userAgent?: string;
    referrer?: string;
    initialStartSeconds?: number;
    callbacks: HlsSessionCallbacks;
  }
): Promise<void> {
  const { signal, userAgent, referrer, initialStartSeconds = 0, callbacks } = options;
  let preferWorker = options.preferWorker;
  let mediaPlaylistUrl = initialManifestUrl;
  let currentManifest = parseHlsManifest(initialManifestText, initialManifestUrl);

  // Resolve master playlist -> chosen variant media playlist
  if (currentManifest.type === 'master') {
    const chosen = selectBestHlsVariant(currentManifest.variants);
    if (!chosen) {
      throw new Error(t('iptv.hls.noVariants'));
    }
    const resLabel = chosen.height ? `${chosen.height}p` : 'auto';
    callbacks.onStatus?.(t('iptv.hls.selectingVariant', { res: resLabel }));
    const variantFetch = await iptvFetch(chosen.url, {
      signal,
      timeoutMs: 12000,
      preferWorker,
      userAgent,
      referrer,
    });
    preferWorker = preferWorker || variantFetch.viaWorker;
    callbacks.onViaWorkerChange?.(preferWorker);
    const variantText = await variantFetch.response.text();
    mediaPlaylistUrl = variantFetch.finalUrl || chosen.url;
    currentManifest = parseHlsManifest(variantText, mediaPlaylistUrl);
    if (currentManifest.type !== 'media') {
      throw new Error(t('iptv.hls.invalidMediaManifest'));
    }
  }

  let vodDurationSec = 0;
  let vodStartIdx = 0;
  let vodStartOffsetSec = 0;
  if (currentManifest.endList && currentManifest.segments.length > 0) {
    for (const seg of currentManifest.segments) {
      vodDurationSec += seg.durationSec;
    }
    const endMargin = vodDurationSec > 10 ? 4 : 1;
    if (
      initialStartSeconds >= 3 &&
      vodDurationSec > 0 &&
      initialStartSeconds < vodDurationSec - endMargin
    ) {
      let acc = 0;
      for (let i = 0; i < currentManifest.segments.length; i++) {
        const segDur = currentManifest.segments[i].durationSec;
        if (acc + segDur > initialStartSeconds) {
          vodStartIdx = i;
          vodStartOffsetSec = acc;
          break;
        }
        acc += segDur;
      }
    }
  }

  callbacks.onManifestInfo?.({
    isLive: !currentManifest.endList,
    durationSec: currentManifest.endList ? vodDurationSec : 0,
    startOffsetSec: vodStartOffsetSec,
  });

  const seenUrls = new Set<string>();
  const seenUrlOrder: string[] = [];
  let lastSequence = -1;
  let loadedMapUrl = '';
  let firstBatch = true;
  let consecutiveEmptyPolls = 0;

  const rememberSegment = (seg: HlsSegment) => {
    seenUrls.add(seg.url);
    seenUrlOrder.push(seg.url);
    if (seenUrlOrder.length > 200) {
      const oldest = seenUrlOrder.shift();
      if (oldest) seenUrls.delete(oldest);
    }
    if (seg.sequence > lastSequence) {
      lastSequence = seg.sequence;
    }
  };

  while (!signal.aborted) {
    if (currentManifest.encryptionMethod) {
      throw new IptvTransportError(
        t('iptv.hls.encryptedUnsupported', {
          method: currentManifest.encryptionMethod,
        }),
        { nonRetryable: true }
      );
    }

    const segments = currentManifest.segments;
    let queue: HlsSegment[] = [];

    if (firstBatch) {
      firstBatch = false;
      if (!currentManifest.endList && segments.length > 3) {
        // Start near the live edge with 3 segments for smooth LTE jitter buffering
        queue = segments.slice(-3);
      } else if (currentManifest.endList && vodStartIdx > 0) {
        queue = segments.slice(vodStartIdx);
      } else {
        queue = segments;
      }
    } else {
      queue = segments.filter(
        (seg) => !seenUrls.has(seg.url) && seg.sequence > lastSequence
      );
      if (queue.length === 0) {
        // Fallback when provider forgets to bump EXT-X-MEDIA-SEQUENCE
        queue = segments.filter((seg) => !seenUrls.has(seg.url));
      }
    }

    if (queue.length > 0) {
      consecutiveEmptyPolls = 0;
      for (const seg of queue) {
        if (signal.aborted) return;

        if (seg.discontinuity) {
          callbacks.onDiscontinuity?.();
        }

        // Load fMP4 init segment (#EXT-X-MAP) if changed
        if (seg.mapUrl && seg.mapUrl !== loadedMapUrl) {
          const mapRes = await iptvFetch(seg.mapUrl, {
            signal,
            timeoutMs: 12000,
            preferWorker,
            userAgent,
            referrer,
          });
          preferWorker = preferWorker || mapRes.viaWorker;
          callbacks.onViaWorkerChange?.(preferWorker);
          const mapBytes = new Uint8Array(await mapRes.response.arrayBuffer());
          loadedMapUrl = seg.mapUrl;
          callbacks.onInitSegment?.(mapBytes, seg.mapUrl);
        }

        const segRes = await iptvFetch(seg.url, {
          signal,
          timeoutMs: 15000,
          preferWorker,
          userAgent,
          referrer,
        });
        preferWorker = preferWorker || segRes.viaWorker;
        callbacks.onViaWorkerChange?.(preferWorker);
        const contentType = (
          segRes.response.headers.get('content-type') || ''
        ).toLowerCase();
        const bytes = new Uint8Array(await segRes.response.arrayBuffer());
        if (signal.aborted) return;

        rememberSegment(seg);
        await callbacks.onSegmentBytes(bytes, seg, contentType);
      }
    } else {
      consecutiveEmptyPolls += 1;
      if (consecutiveEmptyPolls >= 8) {
        throw new Error(t('iptv.hls.liveStalled'));
      }
    }

    if (currentManifest.endList) {
      return;
    }

    const pollDelayMs = Math.max(
      1500,
      Math.min(5000, Math.round((currentManifest.targetDurationSec * 1000) / 2))
    );
    await sleepAbortable(pollDelayMs, signal);
    if (signal.aborted) return;

    const refreshRes = await iptvFetch(mediaPlaylistUrl, {
      signal,
      timeoutMs: 12000,
      preferWorker,
      userAgent,
      referrer,
    });
    preferWorker = preferWorker || refreshRes.viaWorker;
    callbacks.onViaWorkerChange?.(preferWorker);
    const refreshText = await refreshRes.response.text();
    const refreshed = parseHlsManifest(
      refreshText,
      refreshRes.finalUrl || mediaPlaylistUrl
    );
    if (refreshed.type === 'media') {
      currentManifest = refreshed;
      callbacks.onManifestInfo?.({ isLive: !currentManifest.endList });
    }
  }
}
