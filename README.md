# Tesla Play Center

Web multimedia player (YouTube & IPTV) built for the Tesla in-car browser, paired with a companion Worker for streaming.

**Web App:** https://jvitor83.github.io/tesla-player/

---

## Download the Android APK (Tesla Worker)

Run the streaming worker directly on your Android phone with a built-in **Cloudflare Tunnel** (1-click free Quick Tunnel or fixed-domain Named Tunnel — gives a public HTTPS URL on port 443 that works in every Tesla browser without private IP blocks).

1. Open the [**Worker Android APK** workflow](https://github.com/jvitor83/tesla-player/actions/workflows/worker-android-apk.yml) *(sign in to GitHub — required to download Actions artifacts)*.
2. Click the latest green (**✓**) run at the top of the list.
3. Scroll down to **Artifacts** and download **`tesla-player-worker-android-apk`**.
4. Unzip the downloaded file, open **`app-debug.apk`** on your Android phone, and install it *(allow "Install unknown apps" if prompted)*.

> Tagged builds, when published, are also available on the [Releases](https://github.com/jvitor83/tesla-player/releases) page.

---

## Quick Setup (No Typing on the Car Screen)

1. Open **Tesla Worker** on your phone and pick **Cloudflare Quick Tunnel (1-Click · Free)** — or **Cloudflare Tunnel (Fixed URL)** with your Cloudflare Zero Trust token.
2. Tap **Start** to get your public `https://...` URL (works on Tesla LTE/Wi-Fi or phone Hotspot).
3. Open [**https://jvitor83.github.io/tesla-player/**](https://jvitor83.github.io/tesla-player/) (or open your Tunnel URL directly) in the Tesla browser:
   - **Pair Worker:** click **Worker** → **Set up from my phone (QR code)** → scan with your phone and tap **Send**.
   - **Load IPTV:** open **IPTV** → **Send URL via QR Code** → scan with your phone and send your M3U/M3U8 or Xtream link.

---

## Worker Guides

- **Android APK (Cloudflare Tunnel + Local HTTPS):** [worker/android/README.md](worker/android/README.md)
- **Docker / PaaS:** [worker/DOCKER.md](worker/DOCKER.md)
- **Asuswrt-Merlin Router:** [worker/README.md](worker/README.md)

---

## Local Development

```bash
npm install
npm run dev
```
