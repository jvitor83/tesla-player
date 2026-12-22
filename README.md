# Tesla Play Center

Web multimedia player (YouTube & IPTV) built for the Tesla in-car browser, paired with a companion Worker for streaming.

**Web App:** https://jvitor83.github.io/tesla-player/

---

## Download the Android APK (Tesla Worker)

Run the streaming worker directly on your Android phone while sharing your Mobile Hotspot with the car (local HTTPS with automatic Let's Encrypt certificate).

1. Open the [**Worker Android APK** workflow](https://github.com/jvitor83/tesla-player/actions/workflows/worker-android-apk.yml) *(sign in to GitHub — required to download Actions artifacts)*.
2. Click the latest green (**✓**) run at the top of the list.
3. Scroll down to **Artifacts** and download **`tesla-player-worker-android-apk`**.
4. Unzip the downloaded file, open **`app-debug.apk`** on your Android phone, and install it *(allow "Install unknown apps" if prompted)*.

> Tagged builds, when published, are also available on the [Releases](https://github.com/jvitor83/tesla-player/releases) page.

---

## Quick Setup (No Typing on the Car Screen)

1. Open the **Tesla Worker** app on your phone and complete the 5-step setup wizard until everything is green.
2. Turn on your phone's **Mobile Hotspot**, start the Worker, and connect the car's Wi-Fi.
3. Open your Worker URL directly in the Tesla browser (`https://<your-domain>:8787/` — Same-Origin, bypasses Tesla's local network block) or open the **Magic Link** copied from the app:
   - **Pair Worker:** click **Worker** → **Set up from my phone (QR code)** → scan with your phone and tap **Send**.
   - **Load IPTV:** open **IPTV** → **Send URL via QR Code** → scan with your phone and send your M3U/M3U8 or Xtream link.

---

## Worker Guides

- **Android APK (Hotspot + Local HTTPS):** [worker/android/README.md](worker/android/README.md)
- **Docker / PaaS:** [worker/DOCKER.md](worker/DOCKER.md)
- **Asuswrt-Merlin Router:** [worker/README.md](worker/README.md)

---

## Local Development

```bash
npm install
npm run dev
```
