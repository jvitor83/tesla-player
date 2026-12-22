# Tesla Player - Python Stream Worker (Asuswrt-Merlin / Entware)

Lightweight zero-dependency Python 3 HTTP stream gateway for resolving and proxying YouTube MP4/AAC streams with CORS and `Range` support, designed to run on a home router with **Asuswrt-Merlin** + **Entware**.

## Security Model

- **Fail-closed Bearer Auth**: The worker refuses to start unless `WORKER_TOKEN` or `/opt/etc/tesla-worker/.token` is set.
- **HMAC-SHA256 Signed Proxy URLs**: `GET /info` requires `Authorization: Bearer <token>` and returns time-limited (6h) HMAC-signed `/proxy?url=...&exp=...&sig=...` URLs, so `<audio>` and `fetch()` both work without exposing your master token in media URLs.
- **SSRF Protection**:
  - `/proxy` strictly allows only `https://*.googlevideo.com` targets (YouTube).
  - `/iptv/proxy` allows public `http://` and `https://` IPTV targets while strictly blocking all private, loopback, link-local, Tailnet (`100.64.0.0/10`), multicast, and reserved IPs across both initial requests and every redirect hop.

## Files

- [`server.py`](./server.py): Zero-dependency Python 3 server (`ThreadingHTTPServer`) streaming in 64 KB chunks (32 KB for live IPTV) without buffering videos in RAM.
- [`S99tesla-worker`](./S99tesla-worker): Entware init script for `/opt/etc/init.d/S99tesla-worker`.

## Running in a Container (Docker / PaaS)

The router setup below remains the primary target and is unchanged. For Docker hosts and container platforms (Render, Railway, Fly.io, Cloud Run, Koyeb, VPS, NAS), a thin wrapper ([`container/entrypoint.py`](./container/entrypoint.py)) reuses the **same** `server.py`:

```sh
cd worker
cp .env.example .env   # set WORKER_TOKEN
docker compose up -d --build
```

- [`Dockerfile`](./Dockerfile), [`docker-compose.yml`](./docker-compose.yml) (optional `https` Caddy / `tunnel` Cloudflare profiles), [`docker-compose.tailscale.yml`](./docker-compose.tailscale.yml) (Tailscale Funnel).
- Prebuilt multi-arch image: `ghcr.io/jvitor83/tesla-player-worker:latest`.
- Full step-by-step guide (PT-BR): **[DOCKER.md](./DOCKER.md)**.

## Running on Android (APK + Hotspot + Local HTTPS)

To run the worker directly on your phone while sharing mobile internet via Android's native Wi-Fi Hotspot (keeping a real mobile 4G/5G IP with **1x data usage** and ~2 ms local Wi-Fi latency):

- [`android/`](./android/): Android APK project using **Chaquopy (Python 3.12)** that bundles the exact same `server.py` at build time, wraps it in **valid local HTTPS (Let's Encrypt DNS-01 via DuckDNS or Cloudflare)**, auto-updates the DNS `A` record whenever the Hotspot IP changes, and adds a **Quick Settings Tile**.
- Full step-by-step guide (PT-BR): **[android/README.md](./android/README.md)**.

## Installation on Asuswrt-Merlin (Entware)

```sh
mkdir -p /opt/etc/tesla-worker
cp worker/server.py /opt/etc/tesla-worker/server.py
cp worker/S99tesla-worker /opt/etc/init.d/S99tesla-worker
chmod +x /opt/etc/init.d/S99tesla-worker

# Generate a strong secret token (keep this private!)
/opt/bin/python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > /opt/etc/tesla-worker/.token
chmod 600 /opt/etc/tesla-worker/.token

# View your token so you can put it in your setup link
cat /opt/etc/tesla-worker/.token

# Start the worker
/opt/etc/init.d/S99tesla-worker start
```

Manage the service with:

```sh
/opt/etc/init.d/S99tesla-worker {start|stop|restart|status}
```

## One-Click Setup in the Tesla Browser (No Typing!)

Open this URL once in your Tesla browser (or save it as a private bookmark):

```text
https://jvitor83.github.io/tesla-player/#worker=https://YOUR-HOST.ts.net&token=YOUR_SECRET_TOKEN
```

- Because it uses `#` (URL fragment), the token is **never sent to GitHub Pages** or any server logs.
- The app automatically saves both URL and token to `localStorage` and immediately clears `#...` from the address bar.
- You can also inspect, edit, or copy the setup link anytime from the **Worker** button in the top bar.

## Setup from Your Phone (QR Code Pairing)

Typing a long token on the car screen is painful, so the Tesla Player can receive the settings from your phone:

1. In the Tesla browser: **Worker** button → **Set up from my phone (QR code)**.
2. Scan the QR code with your phone camera and open the link (`.../tesla-player/pair/#...`).
3. Either tap **Open in the Tesla Worker app** (Android APK, sends its own URL + token) or fill in the URL + token of any other worker (router / Docker / Cloudflare — pasting the magic link fills both fields) and tap **Send to the Tesla**.
4. The Tesla screen receives the settings and saves them automatically.

How it works: the QR fragment (`#`, never sent to servers) carries a random relay topic and an AES-256-GCM key. The phone encrypts `{worker, token}` (topic used as AAD) and sends the ciphertext through the public [ppng.io](https://ppng.io) (Piping Server) relay; the waiting browser receives it over HTTPS, decrypts and saves the values. The relay streams ciphertext in memory without storing anything; sessions expire after 30 minutes. Implementation: `src/services/workerPairing.ts` (web) and `worker/android/.../TeslaPairing.kt` (Android).

## Endpoints

- `GET /health`: Public health check (`{"status": "ok", "auth": "required", "iptvProxy": true, ...}`).
- `GET /info?id=VIDEO_ID`: Requires `Authorization: Bearer <token>`. Returns video metadata and HMAC-signed `mp4StreamUrl` / `audioUrl`.
- `GET /stream?id=VIDEO_ID[&type=audio]`: Requires `Authorization: Bearer <token>`. Streams resolved video or audio directly.
- `GET /proxy?url=ENCODED_URL&exp=TS&sig=HMAC`: Requires valid HMAC signature (or Bearer token) and `https://*.googlevideo.com` target host.
- `GET /iptv/proxy?url=ENCODED_URL`: Requires `Authorization: Bearer <token>` (or valid HMAC signature). Proxies public `http://` / `https://` IPTV playlists (`.m3u`/`.m3u8`), HLS segments (`.ts`/`.m4s`), and continuous MPEG-TS live streams with CORS headers, `X-Final-URL`, optional `X-IPTV-User-Agent` / `X-IPTV-Referer`, and per-hop SSRF validation.
