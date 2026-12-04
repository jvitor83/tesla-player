import type { IptvStoredPlaylist } from '../../types/tesla';

const DB_NAME = 'tesla_play_iptv_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'playlists';
const ACTIVE_PLAYLIST_KEY = 'active_playlist';

const LAST_CHANNEL_KEY = 'tesla_play_iptv_last_channel_id_v1';
const LAST_URL_KEY = 'tesla_play_iptv_last_playlist_url_v1';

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
    if (playlist.meta.sourceUrl) {
      saveLastIptvPlaylistUrl(playlist.meta.sourceUrl);
    }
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
