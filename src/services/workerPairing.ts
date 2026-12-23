/**
 * Worker, IPTV & Google OAuth pairing via QR code ("configure from your phone").
 *
 * Flow:
 *  1. The web app creates an ephemeral session: a random relay pipe path (`topic`) and a
 *     random AES-256-GCM key. Both go ONLY into the QR code URL fragment (`#...`), which is
 *     never sent to any server.
 *  2. The web app opens a streaming `GET <relay>/<topic>` rendezvous on Piping Server
 *     (`https://ppng.io` by default — free, open-source, zero-storage, full CORS).
 *  3. The phone scans the QR, opens the pairing page (or the Android "Tesla Worker" app),
 *     encrypts the payload with the key and `POST`s the ciphertext to `<relay>/<topic>`.
 *  4. Piping Server streams the ciphertext directly in RAM to the waiting web app and
 *     discards it immediately. The relay only ever sees ciphertext.
 *
 * Wire format of the relay message body: `tpw1.<iv b64url>.<ciphertext+tag b64url>`
 * using AES-256-GCM (128-bit tag) with the topic string as additional authenticated data.
 * The Android app implements the exact same format (see `TeslaPairing.kt`).
 */

export const PAIRING_PROTOCOL_VERSION = 1;
export const DEFAULT_PAIRING_RELAY = 'https://ppng.io';
export const PAIRING_MESSAGE_PREFIX = 'tpw1';
/** A pairing session (QR) stays valid for this long. */
export const PAIRING_SESSION_TTL_MS = 30 * 60 * 1000;
/** How long the sender waits for the player screen to receive the piped payload. */
export const PAIRING_PUBLISH_TIMEOUT_MS = 20 * 1000;

const TOPIC_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const OAUTH_CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{10,256}$/;

export type PairingMode = 'worker' | 'iptv' | 'oauth';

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

export interface OauthPairingPayload {
  clientId: string;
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
  const rawMode = typeof options === 'object' ? options?.mode : undefined;
  const mode: PairingMode =
    rawMode === 'iptv' || rawMode === 'oauth' ? rawMode : 'worker';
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

export const PUBLIC_PAIRING_APP_BASE_URL = 'https://jvitor83.github.io/tesla-player/';

/**
 * Base URL for the mobile `/pair/` page encoded into QR codes.
 * When the app is loaded through a local Worker reverse proxy (e.g.
 * `https://my-tesla.duckdns.org:8787/`), we still point the QR code to the public
 * GitHub Pages `/pair/` page so any phone (on 4G/5G) can open it and Android App Links match.
 */
export function getAppBaseUrl(): string {
  if (typeof window === 'undefined') {
    return PUBLIC_PAIRING_APP_BASE_URL;
  }
  const { protocol, hostname, port, origin, pathname } = window.location;
  const isPublicWebHost =
    protocol === 'https:' &&
    port === '' &&
    (hostname.endsWith('.github.io') ||
      hostname.endsWith('.vercel.app') ||
      hostname.endsWith('.netlify.app'));
  if (!isPublicWebHost) {
    return PUBLIC_PAIRING_APP_BASE_URL;
  }
  const dir = pathname.endsWith('/')
    ? pathname
    : pathname.replace(/[^/]*$/, '');
  return `${origin}${dir}`;
}

export function buildPairingFragment(session: PairingSession): string {
  const params = new URLSearchParams();
  params.set('v', String(PAIRING_PROTOCOL_VERSION));
  // Omit `m` for default worker mode so existing Android APK deep links stay identical.
  if (session.mode !== 'worker') {
    params.set('m', session.mode);
  }
  params.set('t', session.topic);
  params.set('k', session.keyB64);
  // Always include `r` so older Android APKs (which defaulted to ntfy.sh) route to ppng.io.
  params.set('r', session.relay);
  return params.toString();
}

/** URL encoded in the QR code. Secrets live only in the `#fragment`. */
export function buildPairingUrl(session: PairingSession, baseUrl = getAppBaseUrl()): string {
  return `${baseUrl}pair/#${buildPairingFragment(session)}`;
}

/** Parses `v=1[&m=iptv|oauth]&t=...&k=...[&r=...]` (fragment or query string). */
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
        : rawMode === 'oauth'
          ? 'oauth'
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

/** Validates a Google OAuth 2.0 Web Client ID (e.g. `123456-abc.apps.googleusercontent.com`). */
export function isAcceptableOauthClientId(raw: string): boolean {
  const value = raw.trim();
  if (!OAUTH_CLIENT_ID_PATTERN.test(value)) return false;
  return value.includes('.');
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

function sanitizeOauthPayload(value: unknown): OauthPairingPayload | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const clientId = typeof obj.clientId === 'string' ? obj.clientId.trim() : '';
  if (!isAcceptableOauthClientId(clientId)) return null;
  return {
    clientId,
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

export async function encryptOauthPairingPayload(
  session: PairingSession,
  payload: OauthPairingPayload
): Promise<string> {
  return encryptJson(session, {
    v: PAIRING_PROTOCOL_VERSION,
    kind: 'oauth',
    clientId: payload.clientId.trim(),
    source: payload.source || 'phone-web',
    ts: Date.now(),
  });
}

export async function decryptOauthPairingMessage(
  session: PairingSession,
  message: string
): Promise<OauthPairingPayload | null> {
  return sanitizeOauthPayload(await decryptJson(session, message));
}

// ---------------------------------------------------------------------------
// Relay transport (Piping Server — https://ppng.io, full CORS, zero storage)
// ---------------------------------------------------------------------------

export class PairingTimeoutError extends Error {
  constructor() {
    super('PAIRING_TIMEOUT');
    this.name = 'PairingTimeoutError';
  }
}

async function publishEncryptedMessage(session: PairingSession, body: string): Promise<void> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    PAIRING_PUBLISH_TIMEOUT_MS
  );
  try {
    // Simple CORS request (`Content-Type: text/plain`, no extra headers => no preflight).
    const response = await fetch(`${session.relay}/${encodeURIComponent(session.topic)}`, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'text/plain',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Relay HTTP ${response.status}`);
    }
    // Piping Server streams `[INFO] All receiver(s) was/were received successfully.`
    // only after the waiting player screen actually connects and receives the ciphertext.
    await response.text();
  } catch (err) {
    if (controller.signal.aborted) {
      throw new PairingTimeoutError();
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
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

export async function publishOauthPairingPayload(
  session: PairingSession,
  payload: OauthPairingPayload
): Promise<void> {
  await publishEncryptedMessage(session, await encryptOauthPairingPayload(session, payload));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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
  const masterAbort = new AbortController();
  let activeFetchAbort: AbortController | null = null;
  const pipeUrl = `${session.relay}/${encodeURIComponent(session.topic)}`;

  // Recycle idle GET connections periodically to guard against silent proxy/NAT drops.
  const IDLE_RECYCLE_MS = 90 * 1000;
  const LISTENING_CONFIRM_MS = 400;

  const stopAll = () => {
    closed = true;
    masterAbort.abort();
    activeFetchAbort?.abort();
    activeFetchAbort = null;
  };

  handlers.onStatus?.('connecting');

  const listenLoop = async () => {
    let retryDelayMs = 1500;
    while (!closed && !delivered) {
      const attemptAbort = new AbortController();
      activeFetchAbort = attemptAbort;
      let recycled = false;

      // Piping Server holds HTTP headers until the sender connects; if the GET doesn't fail
      // immediately, the connection is open and listening for the phone.
      const listeningTimer = globalThis.setTimeout(() => {
        if (!closed && !delivered && !attemptAbort.signal.aborted) {
          handlers.onStatus?.('listening');
        }
      }, LISTENING_CONFIRM_MS);

      const recycleTimer = globalThis.setTimeout(() => {
        recycled = true;
        attemptAbort.abort();
      }, IDLE_RECYCLE_MS);

      try {
        const response = await fetch(pipeUrl, {
          method: 'GET',
          signal: attemptAbort.signal,
        });
        globalThis.clearTimeout(listeningTimer);
        globalThis.clearTimeout(recycleTimer);

        if (closed || delivered) return;
        if (!response.ok) {
          handlers.onStatus?.('reconnecting');
          await sleep(retryDelayMs, masterAbort.signal);
          retryDelayMs = Math.min(retryDelayMs + 1000, 5000);
          continue;
        }

        const body = (await response.text()).trim();
        retryDelayMs = 1500;
        if (!body) continue;

        const payload = await decrypt(body);
        if (!payload || closed || delivered) continue;

        delivered = true;
        stopAll();
        handlers.onPayload(payload);
        return;
      } catch {
        globalThis.clearTimeout(listeningTimer);
        globalThis.clearTimeout(recycleTimer);
        if (closed || delivered) return;
        if (recycled) {
          // Clean keepalive recycle — reconnect immediately.
          continue;
        }
        handlers.onStatus?.('reconnecting');
        await sleep(retryDelayMs, masterAbort.signal);
        retryDelayMs = Math.min(retryDelayMs + 1000, 5000);
      }
    }
  };

  void listenLoop();

  return () => {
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

/**
 * Subscribes to a Google OAuth 2.0 Client ID pairing topic. Resolves `onPayload` once with the
 * first valid encrypted Client ID sent from another device.
 */
export function subscribeOauthPairing(
  session: PairingSession,
  handlers: {
    onPayload: (payload: OauthPairingPayload) => void;
    onStatus?: (status: PairingStatus) => void;
  }
): () => void {
  return subscribeEncryptedTopic(
    session,
    (msg) => decryptOauthPairingMessage(session, msg),
    handlers
  );
}
