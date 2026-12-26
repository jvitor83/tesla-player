import type {
  IptvChannel,
  IptvContentTab,
  IptvStoredPlaylist,
} from '../../types/tesla';
import { t } from '../../i18n';
import {
  getIptvFavoriteKey,
  isFavoritableIptvItem,
} from './m3uParser';

const DB_NAME = 'tesla_play_iptv_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'playlists';
const ACTIVE_PLAYLIST_KEY = 'active_playlist';

const LAST_CHANNEL_KEY = 'tesla_play_iptv_last_channel_id_v1';
const LAST_CHANNEL_SNAPSHOT_KEY = 'tesla_play_iptv_last_channel_v1';
const LAST_GROUP_KEY = 'tesla_play_iptv_last_group_v1';
const LAST_CONTENT_TAB_KEY = 'tesla_play_iptv_last_content_tab_v1';
const LAST_URL_KEY = 'tesla_play_iptv_last_playlist_url_v1';
const LAST_ACTIVE_SOURCE_KEY = 'tesla_play_iptv_active_source_v1';
const LAST_GLOBAL_SEARCH_KEY = 'tesla_play_iptv_last_global_search_v1';
const LAST_CHANNEL_SEARCH_KEY = 'tesla_play_iptv_last_channel_search_v1';
const LAST_SELECTED_SERIES_KEY = 'tesla_play_iptv_last_selected_series_v1';
const FAVORITES_KEY = 'tesla_play_iptv_favorites_v1';
const VOD_PROGRESS_KEY = 'tesla_play_iptv_vod_progress_v1';
const MAX_VOD_PROGRESS_ENTRIES = 120;

export interface StoredIptvActiveSource {
  sourceType: 'url' | 'file';
  sourceUrl?: string;
  name?: string;
}

export interface StoredIptvSelectedSeries {
  series: IptvChannel;
  seasonNumber: number;
}

export interface StoredIptvVodProgress {
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

function openIptvDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IPTV IndexedDB'));
  });
}

export async function loadStoredIptvPlaylist(): Promise<IptvStoredPlaylist | null> {
  try {
    const db = await openIptvDatabase();
    return await new Promise<IptvStoredPlaylist | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(ACTIVE_PLAYLIST_KEY);
      req.onsuccess = () => {
        const value = req.result as IptvStoredPlaylist | undefined;
        if (value && value.meta && Array.isArray(value.channels)) {
          resolve(value);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveStoredIptvPlaylist(
  playlist: IptvStoredPlaylist
): Promise<boolean> {
  // Always persist lightweight source metadata first so reload recovers even if IndexedDB hits quota
  if (playlist.meta.sourceUrl) {
    saveLastIptvPlaylistUrl(playlist.meta.sourceUrl);
  }
  saveLastActiveIptvSource({
    sourceType: playlist.meta.sourceType,
    sourceUrl: playlist.meta.sourceUrl,
    name: playlist.meta.name,
  });

  try {
    const db = await openIptvDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(playlist, ACTIVE_PLAYLIST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB write failed'));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB transaction aborted'));
      };
    });
    return true;
  } catch {
    return false;
  }
}

export async function clearStoredIptvPlaylist(): Promise<void> {
  try {
    const db = await openIptvDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(ACTIVE_PLAYLIST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB delete failed'));
      };
    });
  } catch {
    // ignore storage errors
  }
  try {
    localStorage.removeItem(LAST_CHANNEL_KEY);
    localStorage.removeItem(LAST_CHANNEL_SNAPSHOT_KEY);
    localStorage.removeItem(LAST_GROUP_KEY);
    localStorage.removeItem(LAST_CONTENT_TAB_KEY);
    localStorage.removeItem(LAST_ACTIVE_SOURCE_KEY);
    localStorage.removeItem(LAST_GLOBAL_SEARCH_KEY);
    localStorage.removeItem(LAST_CHANNEL_SEARCH_KEY);
    localStorage.removeItem(LAST_SELECTED_SERIES_KEY);
    localStorage.removeItem(VOD_PROGRESS_KEY);
  } catch {
    // ignore
  }
}

export function loadLastIptvChannelId(): string {
  try {
    return localStorage.getItem(LAST_CHANNEL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastIptvChannelId(channelId: string): void {
  try {
    if (channelId) {
      localStorage.setItem(LAST_CHANNEL_KEY, channelId);
    } else {
      localStorage.removeItem(LAST_CHANNEL_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvChannel(): IptvChannel | null {
  try {
    const raw = localStorage.getItem(LAST_CHANNEL_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IptvChannel> | null;
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      parsed.id &&
      typeof parsed.url === 'string' &&
      parsed.url &&
      typeof parsed.name === 'string'
    ) {
      return {
        id: parsed.id,
        name: parsed.name,
        url: parsed.url,
        group:
          typeof parsed.group === 'string' && parsed.group
            ? parsed.group
            : t('iptv.defaultGroupGeneral'),
        logo: typeof parsed.logo === 'string' ? parsed.logo : undefined,
        tvgId: typeof parsed.tvgId === 'string' ? parsed.tvgId : undefined,
        tvgName: typeof parsed.tvgName === 'string' ? parsed.tvgName : undefined,
        userAgent: typeof parsed.userAgent === 'string' ? parsed.userAgent : undefined,
        referrer: typeof parsed.referrer === 'string' ? parsed.referrer : undefined,
        streamKind:
          parsed.streamKind === 'hls' ||
          parsed.streamKind === 'ts' ||
          parsed.streamKind === 'mp4'
            ? parsed.streamKind
            : 'unknown',
        contentType:
          parsed.contentType === 'live' ||
          parsed.contentType === 'movie' ||
          parsed.contentType === 'series'
            ? parsed.contentType
            : parsed.contentType === 'vod'
            ? 'movie'
            : undefined,
        seriesId:
          typeof parsed.seriesId === 'string' ? parsed.seriesId : undefined,
        seasonNumber:
          typeof parsed.seasonNumber === 'number'
            ? parsed.seasonNumber
            : undefined,
        episodeNumber:
          typeof parsed.episodeNumber === 'number'
            ? parsed.episodeNumber
            : undefined,
        seriesName:
          typeof parsed.seriesName === 'string' ? parsed.seriesName : undefined,
      };
    }
  } catch {
    // ignore malformed storage
  }
  return null;
}

export function saveLastIptvChannel(channel: IptvChannel | null): void {
  try {
    if (channel) {
      localStorage.setItem(LAST_CHANNEL_KEY, channel.id);
      localStorage.setItem(LAST_CHANNEL_SNAPSHOT_KEY, JSON.stringify(channel));
    } else {
      localStorage.removeItem(LAST_CHANNEL_KEY);
      localStorage.removeItem(LAST_CHANNEL_SNAPSHOT_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvGroup(): string {
  try {
    return localStorage.getItem(LAST_GROUP_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastIptvGroup(group: string): void {
  try {
    if (group) {
      localStorage.setItem(LAST_GROUP_KEY, group);
    } else {
      localStorage.removeItem(LAST_GROUP_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvContentTab(): IptvContentTab | '' {
  try {
    const val = localStorage.getItem(LAST_CONTENT_TAB_KEY);
    if (
      val === 'live' ||
      val === 'movie' ||
      val === 'series' ||
      val === 'favorites'
    ) {
      return val;
    }
    if (val === 'vod') return 'movie';
    return '';
  } catch {
    return '';
  }
}

export function saveLastIptvContentTab(tab: IptvContentTab): void {
  try {
    localStorage.setItem(LAST_CONTENT_TAB_KEY, tab);
  } catch {
    // ignore
  }
}

export function loadLastIptvPlaylistUrl(): string {
  try {
    return localStorage.getItem(LAST_URL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastIptvPlaylistUrl(url: string): void {
  try {
    if (url.trim()) {
      localStorage.setItem(LAST_URL_KEY, url.trim());
    }
  } catch {
    // ignore
  }
}

export function loadLastActiveIptvSource(): StoredIptvActiveSource | null {
  try {
    const raw = localStorage.getItem(LAST_ACTIVE_SOURCE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredIptvActiveSource> | null;
    if (
      parsed &&
      (parsed.sourceType === 'url' || parsed.sourceType === 'file')
    ) {
      return {
        sourceType: parsed.sourceType,
        sourceUrl:
          typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : undefined,
        name: typeof parsed.name === 'string' ? parsed.name : undefined,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLastActiveIptvSource(
  source: StoredIptvActiveSource | null
): void {
  try {
    if (source) {
      localStorage.setItem(LAST_ACTIVE_SOURCE_KEY, JSON.stringify(source));
    } else {
      localStorage.removeItem(LAST_ACTIVE_SOURCE_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvGlobalSearch(): string {
  try {
    return localStorage.getItem(LAST_GLOBAL_SEARCH_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastIptvGlobalSearch(query: string): void {
  try {
    if (query) {
      localStorage.setItem(LAST_GLOBAL_SEARCH_KEY, query);
    } else {
      localStorage.removeItem(LAST_GLOBAL_SEARCH_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvChannelSearch(): string {
  try {
    return localStorage.getItem(LAST_CHANNEL_SEARCH_KEY) || '';
  } catch {
    return '';
  }
}

export function saveLastIptvChannelSearch(query: string): void {
  try {
    if (query) {
      localStorage.setItem(LAST_CHANNEL_SEARCH_KEY, query);
    } else {
      localStorage.removeItem(LAST_CHANNEL_SEARCH_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadLastIptvSelectedSeries(): StoredIptvSelectedSeries | null {
  try {
    const raw = localStorage.getItem(LAST_SELECTED_SERIES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredIptvSelectedSeries> | null;
    const s = parsed?.series as Partial<IptvChannel> | undefined;
    if (
      s &&
      typeof s.id === 'string' &&
      s.id &&
      typeof s.name === 'string' &&
      typeof s.seriesId === 'string' &&
      s.seriesId
    ) {
      const seasonNum =
        typeof parsed?.seasonNumber === 'number' &&
        Number.isFinite(parsed.seasonNumber) &&
        parsed.seasonNumber > 0
          ? Math.floor(parsed.seasonNumber)
          : 1;
      return {
        series: {
          id: s.id,
          name: s.name,
          url: typeof s.url === 'string' ? s.url : '',
          group:
            typeof s.group === 'string' && s.group
              ? s.group
              : t('iptv.defaultGroupSeries'),
          logo: typeof s.logo === 'string' ? s.logo : undefined,
          streamKind:
            s.streamKind === 'hls' ||
            s.streamKind === 'ts' ||
            s.streamKind === 'mp4'
              ? s.streamKind
              : 'unknown',
          contentType: 'series',
          seriesId: s.seriesId,
          plot: typeof s.plot === 'string' ? s.plot : undefined,
          rating: typeof s.rating === 'string' ? s.rating : undefined,
          releaseDate:
            typeof s.releaseDate === 'string' ? s.releaseDate : undefined,
        },
        seasonNumber: seasonNum,
      };
    }
  } catch {
    // ignore malformed storage
  }
  return null;
}

export function saveLastIptvSelectedSeries(
  state: StoredIptvSelectedSeries | null
): void {
  try {
    if (state && state.series?.seriesId) {
      localStorage.setItem(LAST_SELECTED_SERIES_KEY, JSON.stringify(state));
    } else {
      localStorage.removeItem(LAST_SELECTED_SERIES_KEY);
    }
  } catch {
    // ignore
  }
}

function getIptvVodProgressKey(
  channel: Pick<IptvChannel, 'id' | 'url'> | null
): string {
  if (!channel) return '';
  if (channel.id && (channel.id.startsWith('xt-ep-') || channel.id.startsWith('xt-vod-'))) {
    return channel.id;
  }
  const trimmedUrl = channel.url?.trim();
  if (trimmedUrl) return trimmedUrl;
  return channel.id || '';
}

function readIptvVodProgressMap(): Record<string, StoredIptvVodProgress> {
  try {
    const raw = localStorage.getItem(VOD_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<StoredIptvVodProgress>> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, StoredIptvVodProgress> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (
        val &&
        typeof val.positionSec === 'number' &&
        Number.isFinite(val.positionSec) &&
        val.positionSec > 0 &&
        typeof val.durationSec === 'number' &&
        Number.isFinite(val.durationSec) &&
        val.durationSec > 0
      ) {
        clean[key] = {
          positionSec: val.positionSec,
          durationSec: val.durationSec,
          updatedAt:
            typeof val.updatedAt === 'number' && Number.isFinite(val.updatedAt)
              ? val.updatedAt
              : 0,
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeIptvVodProgressMap(
  map: Record<string, StoredIptvVodProgress>
): void {
  try {
    const entries = Object.entries(map);
    if (entries.length === 0) {
      localStorage.removeItem(VOD_PROGRESS_KEY);
      return;
    }
    if (entries.length > MAX_VOD_PROGRESS_ENTRIES) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const trimmed: Record<string, StoredIptvVodProgress> = {};
      for (const [k, v] of entries.slice(0, MAX_VOD_PROGRESS_ENTRIES)) {
        trimmed[k] = v;
      }
      localStorage.setItem(VOD_PROGRESS_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(VOD_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadIptvVodProgress(
  channel: Pick<IptvChannel, 'id' | 'url'> | null
): StoredIptvVodProgress | null {
  const key = getIptvVodProgressKey(channel);
  if (!key) return null;
  const map = readIptvVodProgressMap();
  const entry = map[key];
  if (!entry) return null;
  const endMargin = entry.durationSec > 10 ? 4 : 1;
  if (entry.positionSec < 3 || entry.positionSec >= entry.durationSec - endMargin) {
    return null;
  }
  return entry;
}

export function saveIptvVodProgress(
  channel: Pick<IptvChannel, 'id' | 'url'> | null,
  positionSec: number,
  durationSec: number
): void {
  const key = getIptvVodProgressKey(channel);
  if (!key || !Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return;
  }
  const map = readIptvVodProgressMap();
  const endMargin = durationSec > 10 ? 4 : 1;
  const clampedPos = Math.max(0, Math.min(positionSec, durationSec));
  if (clampedPos < 3 || clampedPos >= durationSec - endMargin) {
    if (key in map) {
      delete map[key];
      writeIptvVodProgressMap(map);
    }
    return;
  }
  map[key] = {
    positionSec: Math.floor(clampedPos),
    durationSec: Math.floor(durationSec),
    updatedAt: Date.now(),
  };
  writeIptvVodProgressMap(map);
}

export function clearIptvVodProgress(
  channel: Pick<IptvChannel, 'id' | 'url'> | null
): void {
  const key = getIptvVodProgressKey(channel);
  if (!key) return;
  const map = readIptvVodProgressMap();
  if (key in map) {
    delete map[key];
    writeIptvVodProgressMap(map);
  }
}

function sanitizeStoredFavoriteItem(raw: unknown): IptvChannel | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<IptvChannel>;
  if (
    typeof item.id !== 'string' ||
    !item.id ||
    typeof item.name !== 'string' ||
    !item.name
  ) {
    return null;
  }

  const candidate: IptvChannel = {
    id: item.id,
    name: item.name,
    url: typeof item.url === 'string' ? item.url : '',
    group:
      typeof item.group === 'string' && item.group
        ? item.group
        : t('iptv.defaultGroupGeneral'),
    logo: typeof item.logo === 'string' ? item.logo : undefined,
    tvgId: typeof item.tvgId === 'string' ? item.tvgId : undefined,
    tvgName: typeof item.tvgName === 'string' ? item.tvgName : undefined,
    userAgent: typeof item.userAgent === 'string' ? item.userAgent : undefined,
    referrer: typeof item.referrer === 'string' ? item.referrer : undefined,
    streamKind:
      item.streamKind === 'hls' ||
      item.streamKind === 'ts' ||
      item.streamKind === 'mp4'
        ? item.streamKind
        : 'unknown',
    contentType:
      item.contentType === 'live' ||
      item.contentType === 'movie' ||
      item.contentType === 'series'
        ? item.contentType
        : item.contentType === 'vod'
        ? 'movie'
        : undefined,
    seriesId: typeof item.seriesId === 'string' ? item.seriesId : undefined,
    plot: typeof item.plot === 'string' ? item.plot : undefined,
    rating: typeof item.rating === 'string' ? item.rating : undefined,
    releaseDate:
      typeof item.releaseDate === 'string' ? item.releaseDate : undefined,
  };

  // Never allow series episodes in stored favorites
  if (
    typeof item.episodeNumber === 'number' ||
    typeof item.seasonNumber === 'number'
  ) {
    return null;
  }

  return isFavoritableIptvItem(candidate) ? candidate : null;
}

export function loadIptvFavorites(): IptvChannel[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    const result: IptvChannel[] = [];
    const seen = new Set<string>();
    for (const entry of parsed) {
      const sanitized = sanitizeStoredFavoriteItem(entry);
      if (!sanitized) continue;
      const key = getIptvFavoriteKey(sanitized);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(sanitized);
    }
    return result;
  } catch {
    return [];
  }
}

export function saveIptvFavorites(favorites: IptvChannel[]): void {
  try {
    const clean: IptvChannel[] = [];
    const seen = new Set<string>();
    for (const item of favorites) {
      if (!isFavoritableIptvItem(item)) continue;
      const key = getIptvFavoriteKey(item);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      clean.push({
        id: item.id,
        name: item.name,
        url: item.url,
        group: item.group,
        logo: item.logo,
        tvgId: item.tvgId,
        tvgName: item.tvgName,
        userAgent: item.userAgent,
        referrer: item.referrer,
        streamKind: item.streamKind,
        contentType: item.contentType,
        seriesId: item.seriesId,
        plot: item.plot,
        rating: item.rating,
        releaseDate: item.releaseDate,
      });
    }

    if (clean.length === 0) {
      localStorage.removeItem(FAVORITES_KEY);
    } else {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota errors
  }
}
