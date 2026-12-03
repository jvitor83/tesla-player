# Tesla Player - Remote Browser Host (Docker Compose)

Single-container `x86_64` Google Chrome host built on **`lscr.io/linuxserver/chrome`** (Selkies) for streaming any web media service to the Tesla browser while driving (for passengers).

## How It Works

- **Zero `<video>` tags in the Tesla browser:** Streams **H.264 over WebSockets**, decoded via WebCodecs directly onto an HTML5 **`<canvas>`** with **Opus `AudioWorklet`** audio (so Tesla Chromium does not block playback out of Park).
- **Full DRM support (Widevine L3):** Uses official `amd64` Google Chrome in a virtual display, allowing DRM-protected streaming websites to play with video and audio.
- **LTE-friendly:** Defaults to `1280x720`, `24 fps`, `2500 kbps` CBR with WebSocket congestion control.
- **Persistent profile:** Browser logins, cookies, and bookmarks are stored in the `remote_chrome_config` Docker volume (`/config`), so you sign into your streaming accounts once from a PC and stay logged in across restarts.
- **Low-memory optimized:** Capped at `2g` RAM (`shm_size: 128m`) with `--disable-dev-shm-usage`, single-renderer/process limits, disabled GPU/extensions/background networking, and 1 MB disk/media caches. Remove `--kiosk` via `CHROME_FLAGS` in `.env` if you want the address bar and tabs visible.
- **Authenticated HTTP proxy support:** Includes a lightweight `proxy-relay` sidecar (`gogost/gost:3`, 64 MB cap) on the private Docker network that injects your `UPSTREAM_PROXY_URL` credentials upstream — avoiding Chrome's `ERR_NO_SUPPORTED_PROXIES` / auth popup limitation with `--proxy-server`.

---

## Quick Start

```bash
cd remote-browser
cp .env.example .env
# Edit .env and set CONTAINER_PASSWORD and UPSTREAM_PROXY_URL

docker compose up -d
```

1. **Test locally first:** Open `https://localhost:3001`, accept the self-signed certificate warning, unlock the container with `CONTAINER_USER` / `CONTAINER_PASSWORD`, and test your streaming sites (video + audio).
   - If a DRM site reports a missing/outdated CDM component, open `chrome://components`, click **Check for update** on **Widevine Content Decryption Module**, and reload the page.
2. **Expose with valid HTTPS (required by WebCodecs in the Tesla browser):**
   - On a private Tailnet (e.g. phone hotspot running Tailscale):
     ```bash
     tailscale serve --bg http://127.0.0.1:3000
     ```
   - Directly reachable from the car's built-in LTE browser (keep `CONTAINER_PASSWORD` strong!):
     ```bash
     tailscale funnel --bg http://127.0.0.1:3000
     ```

---

## Optional Hardware GPU Encoding (Intel / AMD)

If your Linux host has an Intel or AMD iGPU (e.g. HP EliteDesk, Intel N100), uncomment the `devices:` section in [`docker-compose.yml`](./docker-compose.yml):

```yaml
devices:
  - /dev/dri:/dev/dri
```

Selkies automatically detects VA-API and offloads H.264 encoding to the GPU.

---

## Running on a Cloud VPS?

If hosted in a datacenter, streaming services may block the cloud IP. To route Chrome through your home IP via your Asuswrt-Merlin router:

1. Advertise your router as a Tailscale Exit Node (`tailscale up --advertise-exit-node`).
2. Run a Tailscale userspace SOCKS5 proxy (`localhost:1055`) using that Exit Node and append `--proxy-server="socks5://127.0.0.1:1055"` to `START_URL` / `CHROME_CLI`.
