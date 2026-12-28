import type {
  YouTubeVideo,
  YouTubePlaylist,
  YouTubeSubscription,
  ReservedModuleSpec,
} from '../types/tesla';
import { getCurrentLanguage, translate, type AppLanguage } from '../i18n';

export const LEGACY_VIDEO_ID_MAP: Record<string, string> = {
  jfKfPfyJRdk: 'CFGLoQIhmow',
  CyUg9bC1M1E: 'Qfj4urMF8CU',
  '21X5lGlDOfg': 'usZ9os-5b-M',
  '4xDzrJKXOOY': 'TlWYgGyNnJo',
  'y7e-GC6oGhg': 'WhWc3b3KhnY',
};

export function getDefaultFeaturedVideos(
  lang: AppLanguage = getCurrentLanguage()
): YouTubeVideo[] {
  const tr = (key: Parameters<typeof translate>[0]) =>
    translate(key, undefined, lang);
  return [
    {
      id: 'CFGLoQIhmow',
      title: 'lofi hip hop mix - beats to relax/study/drive to',
      channelTitle: 'Lofi Girl',
      channelId: 'UCSJ4gkVC6NrvII8umztf0Ow',
      thumbnail: 'https://i.ytimg.com/vi/CFGLoQIhmow/hqdefault.jpg',
      publishedAt: tr('mock.video.lofi.published'),
      duration: '2:50:40',
      viewCount: tr('mock.video.lofi.views'),
      description: tr('mock.video.lofi.desc'),
    },
    {
      id: 'Qfj4urMF8CU',
      title: 'Cybercab | The Future is Autonomous (Tesla Official)',
      channelTitle: 'Tesla',
      channelId: 'UC5WjFrtBdufl6CZojX3D8dQ',
      thumbnail: 'https://i.ytimg.com/vi/Qfj4urMF8CU/hqdefault.jpg',
      publishedAt: tr('mock.video.cybercab.published'),
      duration: '00:51',
      viewCount: tr('mock.video.cybercab.views'),
      description: tr('mock.video.cybercab.desc'),
    },
    {
      id: 'usZ9os-5b-M',
      title: 'NASA ISS 4K: Earth From Inside the International Space Station Cupola',
      channelTitle: 'NASA / ISS',
      channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
      thumbnail: 'https://i.ytimg.com/vi/usZ9os-5b-M/hqdefault.jpg',
      publishedAt: tr('mock.video.iss.published'),
      duration: '00:44',
      viewCount: tr('mock.video.iss.views'),
      description: tr('mock.video.iss.desc'),
    },
    {
      id: 'aqz-KE-bpKQ',
      title: 'Big Buck Bunny 60fps 4K - Blender Open Movie Official',
      channelTitle: 'Blender Foundation',
      channelId: 'UC2U53B3f8F6fL8W-K1c-hCw',
      thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
      publishedAt: tr('mock.video.bbb.published'),
      duration: '10:35',
      viewCount: tr('mock.video.bbb.views'),
      description: tr('mock.video.bbb.desc'),
    },
    {
      id: 'eRsGyueVLvQ',
      title: 'Sintel - Third Open Movie by Blender Foundation',
      channelTitle: 'Blender Foundation',
      channelId: 'UC2U53B3f8F6fL8W-K1c-hCw',
      thumbnail: 'https://i.ytimg.com/vi/eRsGyueVLvQ/hqdefault.jpg',
      publishedAt: tr('mock.video.sintel.published'),
      duration: '14:48',
      viewCount: tr('mock.video.sintel.views'),
      description: tr('mock.video.sintel.desc'),
    },
    {
      id: 'R6MlUcmOul8',
      title: 'Tears of Steel - Blender VFX Open Movie (Sci-Fi 1080p)',
      channelTitle: 'Blender Foundation',
      channelId: 'UC2U53B3f8F6fL8W-K1c-hCw',
      thumbnail: 'https://i.ytimg.com/vi/R6MlUcmOul8/hqdefault.jpg',
      publishedAt: tr('mock.video.tos.published'),
      duration: '12:14',
      viewCount: tr('mock.video.tos.views'),
      description: tr('mock.video.tos.desc'),
    },
    {
      id: 'TlWYgGyNnJo',
      title: '1 A.M Chill Session - synthwave / retrobeats to drive to',
      channelTitle: 'Lofi Girl Synthwave',
      channelId: 'UCSJ4gkVC6NrvII8umztf0Ow',
      thumbnail: 'https://i.ytimg.com/vi/TlWYgGyNnJo/hqdefault.jpg',
      publishedAt: tr('mock.video.synth.published'),
      duration: '2:29:12',
      viewCount: tr('mock.video.synth.views'),
      description: tr('mock.video.synth.desc'),
    },
    {
      id: 'WhWc3b3KhnY',
      title: 'Spring - Blender Open Movie (Blender Studio Official)',
      channelTitle: 'Blender Studio',
      channelId: 'UC2U53B3f8F6fL8W-K1c-hCw',
      thumbnail: 'https://i.ytimg.com/vi/WhWc3b3KhnY/hqdefault.jpg',
      publishedAt: tr('mock.video.spring.published'),
      duration: '07:44',
      viewCount: tr('mock.video.spring.views'),
      description: tr('mock.video.spring.desc'),
    },
  ];
}

export const MOCK_PLAYLIST_IDS = new Set<string>([
  'PL_TESLA_NIGHT_DRIVE',
  'PL_CINEMA_BENCHMARK',
  'PL_SPACE_TECH',
]);

export function isMockYouTubePlaylist(
  playlist: Pick<YouTubePlaylist, 'id' | 'isMock'>
): boolean {
  return Boolean(playlist.isMock || MOCK_PLAYLIST_IDS.has(playlist.id));
}

export function getDefaultPlaylists(
  lang: AppLanguage = getCurrentLanguage()
): YouTubePlaylist[] {
  const tr = (key: Parameters<typeof translate>[0]) =>
    translate(key, undefined, lang);
  const videos = getDefaultFeaturedVideos(lang);
  return [
    {
      id: 'PL_TESLA_NIGHT_DRIVE',
      title: tr('mock.pl.night.title'),
      description: tr('mock.pl.night.desc'),
      thumbnail: 'https://i.ytimg.com/vi/TlWYgGyNnJo/hqdefault.jpg',
      itemCount: 4,
      channelTitle: tr('mock.pl.night.channel'),
      isMock: true,
      items: [videos[6], videos[0], videos[2], videos[1]],
    },
    {
      id: 'PL_CINEMA_BENCHMARK',
      title: tr('mock.pl.cinema.title'),
      description: tr('mock.pl.cinema.desc'),
      thumbnail: 'https://i.ytimg.com/vi/eRsGyueVLvQ/hqdefault.jpg',
      itemCount: 4,
      channelTitle: tr('mock.pl.cinema.channel'),
      isMock: true,
      items: [videos[4], videos[5], videos[3], videos[7]],
    },
    {
      id: 'PL_SPACE_TECH',
      title: tr('mock.pl.space.title'),
      description: tr('mock.pl.space.desc'),
      thumbnail: 'https://i.ytimg.com/vi/usZ9os-5b-M/hqdefault.jpg',
      itemCount: 3,
      channelTitle: tr('mock.pl.space.channel'),
      isMock: true,
      items: [videos[2], videos[1], videos[5]],
    },
  ];
}

export function getDefaultLikedVideos(
  lang: AppLanguage = getCurrentLanguage()
): YouTubeVideo[] {
  const videos = getDefaultFeaturedVideos(lang);
  return [videos[6], videos[1], videos[4], videos[0]];
}

export function getDefaultSubscriptions(
  lang: AppLanguage = getCurrentLanguage()
): YouTubeSubscription[] {
  const tr = (key: Parameters<typeof translate>[0]) =>
    translate(key, undefined, lang);
  return [
    {
      id: 'sub-tesla',
      channelId: 'UC5WjFrtBdufl6CZojX3D8dQ',
      title: 'Tesla',
      description: tr('mock.sub.tesla.desc'),
      thumbnail: 'https://i.ytimg.com/vi/Qfj4urMF8CU/hqdefault.jpg',
    },
    {
      id: 'sub-lofigirl',
      channelId: 'UCSJ4gkVC6NrvII8umztf0Ow',
      title: 'Lofi Girl',
      description: tr('mock.sub.lofi.desc'),
      thumbnail: 'https://i.ytimg.com/vi/CFGLoQIhmow/hqdefault.jpg',
    },
    {
      id: 'sub-nasa',
      channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
      title: 'NASA',
      description: tr('mock.sub.nasa.desc'),
      thumbnail: 'https://i.ytimg.com/vi/usZ9os-5b-M/hqdefault.jpg',
    },
    {
      id: 'sub-blender',
      channelId: 'UC2U53B3f8F6fL8W-K1c-hCw',
      title: 'Blender Studio',
      description: tr('mock.sub.blender.desc'),
      thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
    },
  ];
}

export const DEFAULT_FEATURED_VIDEOS: YouTubeVideo[] = getDefaultFeaturedVideos();
export const DEFAULT_PLAYLISTS: YouTubePlaylist[] = getDefaultPlaylists();
export const DEFAULT_LIKED_VIDEOS: YouTubeVideo[] = getDefaultLikedVideos();
export const DEFAULT_SUBSCRIPTIONS: YouTubeSubscription[] =
  getDefaultSubscriptions();

export const RESERVED_MODULES: Record<
  Exclude<ReservedModuleSpec['id'], never>,
  ReservedModuleSpec
> = {
  plex: {
    id: 'plex',
    title: 'Plex & Jellyfin Direct Server',
    subtitle: 'Direct access to your personal movies, series, and FLAC library',
    badge: 'COMING SOON · PHASE 2',
    description:
      'Client integration via X-Plex-Token to browse home media libraries with transcoding tuned for the vehicle processor.',
    plannedFeatures: [
      'PIN authentication (plex.tv/link) without lengthy typing on the Tesla virtual keyboard',
      'H.264 Level 4.0 AAC 2.0 transcoding profile to avoid stutters on MCU2',
      '"Continue Watching" (On Deck) sync between home and vehicle',
      'Hybrid support for Plex Media Server, Jellyfin, and Emby over HTTPS',
    ],
    protocols: ['Plex Direct Play / HLS Transcode', 'X-Plex-Token Auth', 'Jellyfin REST API'],
    etaPhase: 'Roadmap Phase 2',
    hardwareRequirement: 'Recommended HTTPS via Cloudflare Tunnel or Tailscale Funnel',
  },
  games: {
    id: 'games',
    title: 'Web Games & Cloud Arcade',
    subtitle: 'HTML5 Canvas/WebGL catalog with Bluetooth/USB controller support',
    badge: 'COMING SOON · PHASE 3',
    description:
      'Lightweight game portal optimized for the 15"/17" touchscreen and Gamepad API for passengers or Supercharger stops.',
    plannedFeatures: [
      'Automatic controller detection via W3C Gamepad API (DualSense, Xbox, 8BitDo)',
      'Eco-FPS mode (30/60 FPS lock) to preserve Chromium browser RAM',
      'Touch-first casual games with instant startup and no page reloads',
      'Shortcuts to WebRTC-compatible Cloud Gaming portals',
    ],
    protocols: ['HTML5 Canvas / WebGL 2', 'W3C Gamepad API', 'Full-Viewport CSS Lock'],
    etaPhase: 'Roadmap Phase 3',
    hardwareRequirement: 'Optimized for AMD RDNA2 (MCU3) and Intel Gordon Peak (MCU2) GPUs',
  },
  radio: {
    id: 'radio',
    title: 'Global Radio & Podcasts',
    subtitle: 'Low-power audio streaming designed for driving',
    badge: 'COMING SOON · PHASE 3',
    description:
      'Global FM/Web station tuner via Radio Browser API with automotive safety mode and minimalist visual equalizer.',
    plannedFeatures: [
      'Directory of 30,000+ worldwide stations via open API (AAC / MP3 Icecast)',
      'Quick favorites with large touch buttons (64x64px) for 1-tap switching',
      'Automatic audio buffer reconnection when switching between Wi-Fi and LTE',
      'Near-zero GPU usage with audio-only playback',
    ],
    protocols: ['Icecast / Shoutcast Stream', 'HLS Audio-Only', 'MediaSession API'],
    etaPhase: 'Roadmap Phase 3',
    hardwareRequirement: 'Ultra-lightweight — < 3% CPU usage on MCU2 and MCU3',
  },
};
