/**
 * Worker pairing via QR code ("configure from your phone").
 *
 * Flow:
 *  1. The Tesla web app creates an ephemeral session: a random relay topic and a random
 *     AES-256-GCM key. Both go ONLY into the QR code URL fragment (`#...`), which is never
 *     sent to any server.
 *  2. The phone scans the QR, opens the pairing page (or the Android "Tesla Worker" app),
 *     encrypts `{ worker, token }` with the key and publishes the ciphertext to the relay
 *     topic (public ntfy.sh by default).
 *  3. The web app, subscribed to that topic (SSE with polling fallback), decrypts the
 *     message and saves the worker URL + token. The relay only ever sees ciphertext.
 *
 * Wire format of the relay message body: `tpw1.<iv b64url>.<ciphertext+tag b64url>`
 * using AES-256-GCM (128-bit tag) with the topic string as additional authenticated data.
 * The Android app implements the exact same format (see `TeslaPairing.kt`).
 */

export const PAIRING_PROTOCOL_VERSION = 1;
export const DEFAULT_PAIRING_RELAY = 'https://ntfy.sh';
export const PAIRING_MESSAGE_PREFIX = 'tpw1';
/** A pairing session (QR) stays valid for this long. */
export const PAIRING_SESSION_TTL_MS = 30 * 60 * 1000;

const TOPIC_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export type PairingMode = 'worker' | 'iptv';

export interface PairingSession {
  mode: PairingMode;
  topic: string;
  keyB64: string;
  relay: string;
  createdAt: number;
}

export interface PairingPayload {
  worker: string;
  token: string;
  source?: string;
}

export interface IptvPairingPayload {
  playlistUrl: string;
  source?: string;
}

export type PairingStatus = 'connecting' | 'listening' | 'reconnecting' | 'error';

// ---------------------------------------------------------------------------
// base64url helpers
// ---------------------------------------------------------------------------

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

export function isPairingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  );
}

// ---------------------------------------------------------------------------
// Session & URL
// ---------------------------------------------------------------------------

export function normalizeRelay(raw?: string | null): string {
  const value = (raw || '').trim().replace(/\/+$/, '');
  if (!value) return DEFAULT_PAIRING_RELAY;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return DEFAULT_PAIRING_RELAY;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return DEFAULT_PAIRING_RELAY;
  }
}

export function createPairingSession(
  options?: string | { relay?: string; mode?: PairingMode }
): PairingSession {
  const relay = typeof options === 'string' ? options : options?.relay;
  const mode: PairingMode =
    typeof options === 'object' && options?.mode === 'iptv' ? 'iptv' : 'worker';
  return {
    mode,
    // 18 random bytes -> 24 base64url chars (144 bits), valid ntfy topic charset.
    topic: `tp${bytesToBase64Url(randomBytes(18))}`,
    keyB64: bytesToBase64Url(randomBytes(32)),
    relay: normalizeRelay(relay),
    createdAt: Date.now(),
  };
}

export function isPairingSessionExpired(session: PairingSession, now = Date.now()): boolean {
  return now - session.createdAt > PAIRING_SESSION_TTL_MS;
}

/** Base URL of the deployed app directory (e.g. https://jvitor83.github.io/tesla-player/). */
export function getAppBaseUrl(): string {
  if (typeof window === 'undefined') {
    return 'https://jvitor83.github.io/tesla-player/';
  }
  const { origin, pathname } = window.location;
  const dir = pathname.endsWith('/')
    ? pathname
    : pathname.replace(/[^/]*$/, '');
  return `${origin}${dir}`;
}

export function buildPairingFragment(session: PairingSession): string {
  const params = new URLSearchParams();
  params.set('v', String(PAIRING_PROTOCOL_VERSION));
  // Omit `m` for default worker mode so existing Android APK deep links stay identical.
  if (session.mode === 'iptv') {
    params.set('m', 'iptv');
  }
  params.set('t', session.topic);
  params.set('k', session.keyB64);
  if (session.relay !== DEFAULT_PAIRING_RELAY) {
    params.set('r', session.relay);
  }
  return params.toString();
}

/** URL encoded in the QR code. Secrets live only in the `#fragment`. */
export function buildPairingUrl(session: PairingSession, baseUrl = getAppBaseUrl()): string {
  return `${baseUrl}pair/#${buildPairingFragment(session)}`;
}

/** Parses `v=1[&m=iptv]&t=...&k=...[&r=...]` (fragment or query string). */
export function parsePairingParams(raw: string): PairingSession | null {
  const cleaned = raw.replace(/^[#?]/, '');
  if (!cleaned) return null;
  const params = new URLSearchParams(cleaned);
  const version = Number(params.get('v') || '1');
  const rawMode = (params.get('m') || '').trim().toLowerCase();
  const mode: PairingMode | null =
    rawMode === '' || rawMode === 'worker'
      ? 'worker'
      : rawMode === 'iptv'
        ? 'iptv'
        : null;
  const topic = (params.get('t') || '').trim();
  const keyB64 = (params.get('k') || '').trim();
  if (version !== PAIRING_PROTOCOL_VERSION || !mode) return null;
  if (!TOPIC_PATTERN.test(topic)) return null;
  try {
    if (base64UrlToBytes(keyB64).length !== 32) return null;
  } catch {
    return null;
  }
  return {
    mode,
    topic,
    keyB64,
    relay: normalizeRelay(params.get('r')),
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function normalizeWorkerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/** Worker must be HTTPS (Tesla page is HTTPS => mixed content otherwise). */
export function isAcceptableWorkerUrl(raw: string): boolean {
  const value = normalizeWorkerUrl(raw);
  if (!value || value.length > 512) return false;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') return true;
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/** IPTV M3U/M3U8 or Xtream get.php URLs can be http:// or https:// (Worker proxies http). */
export function isAcceptablePlaylistUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function sanitizePayload(value: unknown): PairingPayload | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const worker = typeof obj.worker === 'string' ? normalizeWorkerUrl(obj.worker) : '';
  const token = typeof obj.token === 'string' ? obj.token.trim() : '';
  if (!isAcceptableWorkerUrl(worker)) return null;
  if (token.length > 512) return null;
  return {
    worker,
    token,
    source: typeof obj.source === 'string' ? obj.source.slice(0, 32) : undefined,
  };
}

function sanitizeIptvPayload(value: unknown): IptvPairingPayload | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const rawUrl =
    typeof obj.playlistUrl === 'string'
      ? obj.playlistUrl
      : typeof obj.url === 'string'
        ? obj.url
        : '';
  const playlistUrl = rawUrl.trim();
  if (!isAcceptablePlaylistUrl(playlistUrl)) return null;
  return {
    playlistUrl,
    source: typeof obj.source === 'string' ? obj.source.slice(0, 32) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Crypto (AES-256-GCM, AAD = topic)
// ---------------------------------------------------------------------------

async function importKey(session: PairingSession, usage: KeyUsage): Promise<CryptoKey> {
  const raw = base64UrlToBytes(session.keyB64);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, [usage]);
}

async function encryptJson(session: PairingSession, body: Record<string, unknown>): Promise<string> {
  const key = await importKey(session, 'encrypt');
  const iv = randomBytes(12);
  const plaintext = new TextEncoder().encode(JSON.stringify(body));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: new TextEncoder().encode(session.topic) as BufferSource,
        tagLength: 128,
      },
      key,
      plaintext as BufferSource
    )
  );
  return `${PAIRING_MESSAGE_PREFIX}.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
}

async function decryptJson(session: PairingSession, message: string): Promise<unknown> {
  const parts = message.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PAIRING_MESSAGE_PREFIX) return null;
  try {
    const key = await importKey(session, 'decrypt');
    const iv = base64UrlToBytes(parts[1]);
    const ciphertext = base64UrlToBytes(parts[2]);
    if (iv.length !== 12 || ciphertext.length < 17) return null;
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: new TextEncoder().encode(session.topic) as BufferSource,
        tagLength: 128,
      },
      key,
      ciphertext as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    // Wrong key / tampered / foreign message on the topic: ignore silently.
    return null;
  }
}

export async function encryptPairingPayload(
  session: PairingSession,
  payload: PairingPayload
): Promise<string> {
  return encryptJson(session, {
    v: PAIRING_PROTOCOL_VERSION,
    worker: normalizeWorkerUrl(payload.worker),
    token: payload.token.trim(),
    source: payload.source || 'web',
    ts: Date.now(),
  });
}

export async function decryptPairingMessage(
  session: PairingSession,
  message: string
): Promise<PairingPayload | null> {
  return sanitizePayload(await decryptJson(session, message));
}

export async function encryptIptvPairingPayload(
  session: PairingSession,
  payload: IptvPairingPayload
): Promise<string> {
  return encryptJson(session, {
    v: PAIRING_PROTOCOL_VERSION,
    kind: 'iptv',
    playlistUrl: payload.playlistUrl.trim(),
    source: payload.source || 'phone-web',
    ts: Date.now(),
  });
}

export async function decryptIptvPairingMessage(
  session: PairingSession,
  message: string
): Promise<IptvPairingPayload | null> {
  return sanitizeIptvPayload(await decryptJson(session, message));
}

// ---------------------------------------------------------------------------
// Relay transport (ntfy-compatible)
// ---------------------------------------------------------------------------

async function publishEncryptedMessage(session: PairingSession, body: string): Promise<void> {
  const response = await fetch(`${session.relay}/${encodeURIComponent(session.topic)}`, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'text/plain',
    },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Relay HTTP ${response.status}`);
  }
}

export async function publishPairingPayload(
  session: PairingSession,
  payload: PairingPayload
): Promise<void> {
  await publishEncryptedMessage(session, await encryptPairingPayload(session, payload));
}

export async function publishIptvPairingPayload(
  session: PairingSession,
  payload: IptvPairingPayload
): Promise<void> {
  await publishEncryptedMessage(session, await encryptIptvPairingPayload(session, payload));
}

interface NtfyEvent {
  id?: string;
  event?: string;
  message?: string;
}

function subscribeEncryptedTopic<T>(
  session: PairingSession,
  decrypt: (message: string) => Promise<T | null>,
  handlers: {
    onPayload: (payload: T) => void;
    onStatus?: (status: PairingStatus) => void;
  }
): () => void {
  let closed = false;
  let delivered = false;
  let eventSource: EventSource | null = null;
  let pollTimer: number | null = null;
  let pollIntervalMs = 0;
  let backoffUntil = 0;
  const seenIds = new Set<string>();
  const topicUrl = `${session.relay}/${encodeURIComponent(session.topic)}`;

  // ntfy.sh rate limit is ~60 requests / 300s per IP. Keep polling well under that
  // even if the user keeps the QR open for 15-30 min while finishing setup.
  const SSE_SAFETY_POLL_MS = 15000;
  const FALLBACK_POLL_MS = 8000;
  const RATE_LIMIT_BACKOFF_MS = 30000;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
      pollIntervalMs = 0;
    }
  };

  const stopAll = () => {
    closed = true;
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    stopPolling();
  };

  const handleEvent = async (evt: NtfyEvent) => {
    if (closed || delivered) return;
    if (evt.event && evt.event !== 'message') return;
    if (!evt.message) return;
    if (evt.id) {
      if (seenIds.has(evt.id)) return;
      seenIds.add(evt.id);
    }
    const payload = await decrypt(evt.message);
    if (!payload || closed || delivered) return;
    delivered = true;
    stopAll();
    handlers.onPayload(payload);
  };

  const pollOnce = async () => {
    if (closed || Date.now() < backoffUntil) return;
    try {
      // `since=all` is safe on a fresh 144-bit random topic and immune to car clock skew.
      const response = await fetch(`${topicUrl}/json?poll=1&since=all`, {
        cache: 'no-store',
      });
      if (response.status === 429) {
        backoffUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
        return;
      }
      if (!response.ok) return;
      const text = await response.text();
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          await handleEvent(JSON.parse(line) as NtfyEvent);
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // network hiccup: next tick retries
    }
  };

  const setPolling = (intervalMs: number, immediate: boolean) => {
    if (closed) return;
    if (pollTimer !== null && pollIntervalMs === intervalMs) return;
    stopPolling();
    pollIntervalMs = intervalMs;
    if (immediate) void pollOnce();
    pollTimer = window.setInterval(() => void pollOnce(), intervalMs);
  };

  handlers.onStatus?.('connecting');

  if (typeof EventSource !== 'undefined') {
    try {
      eventSource = new EventSource(`${topicUrl}/sse?since=all`);
      eventSource.onopen = () => {
        if (closed) return;
        handlers.onStatus?.('listening');
        // Slow back down to gentle safety poll once SSE is healthy again.
        if (pollTimer !== null) setPolling(SSE_SAFETY_POLL_MS, false);
      };
      eventSource.onmessage = (e: MessageEvent<string>) => {
        try {
          void handleEvent(JSON.parse(e.data) as NtfyEvent);
        } catch {
          // ignore
        }
      };
      eventSource.onerror = () => {
        if (closed) return;
        handlers.onStatus?.('reconnecting');
        // EventSource retries by itself; polling makes sure we never miss the message.
        setPolling(FALLBACK_POLL_MS, true);
      };
    } catch {
      setPolling(FALLBACK_POLL_MS, true);
    }
  } else {
    setPolling(FALLBACK_POLL_MS, true);
  }

  // Safety net: a gentle poll even when SSE is healthy (covers silent proxy buffering).
  const safetyTimer = window.setTimeout(() => {
    if (pollTimer === null) setPolling(SSE_SAFETY_POLL_MS, true);
  }, SSE_SAFETY_POLL_MS);

  return () => {
    window.clearTimeout(safetyTimer);
    stopAll();
  };
}

/**
 * Subscribes to the worker pairing topic. Resolves `onPayload` once with the first message
 * that decrypts correctly. Returns an unsubscribe function.
 */
export function subscribePairing(
  session: PairingSession,
  handlers: {
    onPayload: (payload: PairingPayload) => void;
    onStatus?: (status: PairingStatus) => void;
  }
): () => void {
  return subscribeEncryptedTopic(
    session,
    (msg) => decryptPairingMessage(session, msg),
    handlers
  );
}

/**
 * Subscribes to an IPTV playlist URL pairing topic. Resolves `onPayload` once with the first
 * valid encrypted playlist URL sent from the phone.
 */
export function subscribeIptvPairing(
  session: PairingSession,
  handlers: {
    onPayload: (payload: IptvPairingPayload) => void;
    onStatus?: (status: PairingStatus) => void;
  }
): () => void {
  return subscribeEncryptedTopic(
    session,
    (msg) => decryptIptvPairingMessage(session, msg),
    handlers
  );
}
