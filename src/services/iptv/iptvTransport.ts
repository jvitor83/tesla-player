import {
  getSavedCloudflareWorkerUrl,
  getSavedCloudflareWorkerToken,
} from '../corsStreamResolver';

export interface IptvFetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  upstreamTimeoutSec?: number;
  preferWorker?: boolean;
  acceptGzip?: boolean;
  filterLive?: boolean;
  userAgent?: string;
  referrer?: string;
  range?: string;
}

export interface IptvFetchResult {
  response: Response;
  finalUrl: string;
  viaWorker: boolean;
}

export class IptvTransportError extends Error {
  public readonly needsWorker: boolean;
  public readonly statusCode?: number;

  constructor(
    message: string,
    options?: { needsWorker?: boolean; statusCode?: number }
  ) {
    super(message);
    this.name = 'IptvTransportError';
    this.needsWorker = Boolean(options?.needsWorker);
    this.statusCode = options?.statusCode;
  }
}

// Remember origins whose direct HTTPS fetch failed (CORS / network) so subsequent HLS segments skip failed direct retries
const workerRequiredOrigins = new Map<string, number>();
const ORIGIN_HINT_TTL_MS = 10 * 60_000;

function getOriginKey(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin.toLowerCase();
  } catch {
    return '';
  }
}

function isOriginMarkedForWorker(rawUrl: string): boolean {
  const key = getOriginKey(rawUrl);
  if (!key) return false;
  const expiresAt = workerRequiredOrigins.get(key);
  if (!expiresAt) return false;
  if (expiresAt < Date.now()) {
    workerRequiredOrigins.delete(key);
    return false;
  }
  return true;
}

function markOriginForWorker(rawUrl: string): void {
  const key = getOriginKey(rawUrl);
  if (key) {
    workerRequiredOrigins.set(key, Date.now() + ORIGIN_HINT_TTL_MS);
  }
}

export function clearIptvTransportHints(): void {
  workerRequiredOrigins.clear();
}

export function isPageHttps(): boolean {
  return (
    typeof window !== 'undefined' && window.location.protocol === 'https:'
  );
}

export function isHttpOnlyUrl(rawUrl: string): boolean {
  return /^http:\/\//i.test(rawUrl.trim());
}

export function buildWorkerIptvProxyUrl(
  workerBaseUrl: string,
  targetUrl: string,
  options?: { upstreamTimeoutSec?: number; filterLive?: boolean }
): string {
  const base = workerBaseUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (options?.upstreamTimeoutSec && options.upstreamTimeoutSec > 0) {
    params.set('timeout', String(Math.round(options.upstreamTimeoutSec)));
  }
  if (options?.filterLive) {
    params.set('filter', 'live');
  }
  return `${base}/iptv/proxy?${params.toString()}`;
}

async function fetchWithAbortAndTimeout(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  timeoutMs?: number
): Promise<Response> {
  if (!timeoutMs || timeoutMs <= 0) {
    return fetch(url, { ...init, signal });
  }

  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(`Tempo esgotado após ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

/**
 * Fetches an IPTV playlist, HLS manifest, HLS segment, or continuous MPEG-TS stream.
 * - Uses direct CORS fetch when HTTPS + CORS allows.
 * - Automatically routes http:// (mixed content) or CORS-blocked URLs through the user's
 *   configured Python Stream Worker (`/iptv/proxy`).
 */
export async function iptvFetch(
  targetUrl: string,
  options: IptvFetchOptions = {}
): Promise<IptvFetchResult> {
  const cleanedUrl = targetUrl.trim();
  const workerUrl = getSavedCloudflareWorkerUrl();
  const workerToken = getSavedCloudflareWorkerToken();
  const httpMixedContent = isPageHttps() && isHttpOnlyUrl(cleanedUrl);
  const customHeadersNeeded = Boolean(options.userAgent || options.referrer);

  const shouldUseWorkerFirst =
    Boolean(workerUrl) &&
    (httpMixedContent ||
      customHeadersNeeded ||
      Boolean(options.preferWorker) ||
      Boolean(options.filterLive) ||
      isOriginMarkedForWorker(cleanedUrl));

  // If page is HTTPS and stream is HTTP without Worker, fail immediately with actionable message
  if (httpMixedContent && !workerUrl) {
    throw new IptvTransportError(
      'Este link usa HTTP (não seguro) e é bloqueado pelo navegador HTTPS da Tesla. Configure o Stream Worker (botão Worker) para fazer proxy seguro.',
      { needsWorker: true }
    );
  }

  const runWorkerFetch = async (
    allowGzip = Boolean(options.acceptGzip)
  ): Promise<IptvFetchResult> => {
    if (!workerUrl) {
      throw new IptvTransportError(
        'O servidor IPTV bloqueou o acesso direto (CORS). Configure o Stream Worker para reproduzir este canal.',
        { needsWorker: true }
      );
    }

    const proxyUrl = buildWorkerIptvProxyUrl(workerUrl, cleanedUrl, {
      upstreamTimeoutSec: options.upstreamTimeoutSec,
      filterLive: options.filterLive,
    });
    const headers: Record<string, string> = {};
    if (workerToken) {
      headers.Authorization = `Bearer ${workerToken}`;
    }
    if (options.userAgent) {
      headers['X-IPTV-User-Agent'] = options.userAgent;
    }
    if (options.referrer) {
      headers['X-IPTV-Referer'] = options.referrer;
    }
    if (options.range) {
      headers.Range = options.range;
    }
    if (allowGzip) {
      headers['X-IPTV-Accept-Gzip'] = '1';
    }

    let res: Response;
    try {
      res = await fetchWithAbortAndTimeout(
        proxyUrl,
        { method: 'GET', mode: 'cors', headers },
        options.signal,
        options.timeoutMs
      );
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new IptvTransportError(
        `Falha ao contatar o Stream Worker (${msg}). Verifique se o Worker está atualizado e acessível.`,
        { needsWorker: false }
      );
    }

    if (res.status === 401) {
      throw new IptvTransportError(
        'Token do Stream Worker inválido ou ausente (HTTP 401). Verifique a configuração do Worker.',
        { needsWorker: true, statusCode: 401 }
      );
    }

    if (res.status === 404) {
      throw new IptvTransportError(
        'O Stream Worker respondeu HTTP 404 em /iptv/proxy. Atualize o worker/server.py no seu roteador para ativar o suporte a IPTV.',
        { needsWorker: true, statusCode: 404 }
      );
    }

    // Some IPTV PHP panels fail with HTTP 500/406 when Accept-Encoding: gzip is sent on huge files
    if (allowGzip && (res.status === 500 || res.status === 406)) {
      return runWorkerFetch(false);
    }

    if (!res.ok) {
      let workerDetails = '';
      try {
        const errJson = (await res.clone().json()) as {
          details?: string;
          error?: string;
        };
        if (errJson.details || errJson.error) {
          workerDetails = `${errJson.error || ''}${
            errJson.error && errJson.details ? ': ' : ''
          }${errJson.details || ''}`.trim();
        }
      } catch {
        // non-JSON body means the HTTP error came directly from the upstream IPTV server
      }
      throw new IptvTransportError(
        workerDetails
          ? `Erro no proxy IPTV (${workerDetails}).`
          : `O servidor IPTV retornou HTTP ${res.status} (o painel pode ter falhado ao gerar uma lista muito grande).`,
        { statusCode: res.status }
      );
    }

    const finalUrl = res.headers.get('X-Final-URL') || cleanedUrl;
    return {
      response: res,
      finalUrl,
      viaWorker: true,
    };
  };

  if (shouldUseWorkerFirst) {
    return runWorkerFetch();
  }

  // Try direct CORS fetch first for HTTPS streams
  try {
    const directHeaders: Record<string, string> = {};
    if (options.range) {
      directHeaders.Range = options.range;
    }
    const directRes = await fetchWithAbortAndTimeout(
      cleanedUrl,
      {
        method: 'GET',
        mode: 'cors',
        ...(options.range ? { headers: directHeaders } : {}),
      },
      options.signal,
      options.timeoutMs
    );

    if (directRes.ok) {
      return {
        response: directRes,
        finalUrl: directRes.url || cleanedUrl,
        viaWorker: false,
      };
    }

    // Some IPTV hosts return 403/405 for browser User-Agent but accept VLC UA via Worker
    if (workerUrl && (directRes.status === 403 || directRes.status === 405)) {
      markOriginForWorker(cleanedUrl);
      return runWorkerFetch();
    }

    throw new IptvTransportError(
      `Servidor IPTV retornou HTTP ${directRes.status}.`,
      { statusCode: directRes.status }
    );
  } catch (err) {
    if (options.signal?.aborted) throw err;
    if (err instanceof IptvTransportError) throw err;

    // TypeError from fetch usually means CORS block or unreachable direct endpoint
    if (workerUrl) {
      markOriginForWorker(cleanedUrl);
      return runWorkerFetch();
    }

    throw new IptvTransportError(
      'Acesso direto bloqueado por CORS ou rede indisponível. Configure o Stream Worker (com /iptv/proxy) para carregar esta origem.',
      { needsWorker: true }
    );
  }
}
