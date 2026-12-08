export type ModuleId = 'youtube' | 'iptv' | 'roadmap';

export type YoutubeTabId = 'home' | 'playlists' | 'library' | 'subscriptions';

export type RepeatMode = 'off' | 'track' | 'queue';

export interface YouTubeVideo {
  id: string;
  title: string;
  channelTitle: string;
  channelId?: string;
  thumbnail: string;
  publishedAt: string;
  addedToPlaylistAt?: number;
  duration?: string;
  viewCount?: string;
  description?: string;
}

export interface YouTubePlaylist {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  itemCount: number;
  channelTitle: string;
  publishedAt?: string;
  lastModifiedAt?: number;
  items?: YouTubeVideo[];
}

export interface YouTubeSubscription {
  id: string;
  channelId: string;
  title: string;
  description: string;
  thumbnail: string;
}

export interface GoogleUserProfile {
  sub?: string;
  name: string;
  email?: string;
  picture: string;
  accessToken: string;
  expiresAt: number;
}

export interface CloudConfig {
  googleClientId: string;
  youtubeApiKey: string;
}

export interface ReservedModuleSpec {
  id: 'plex' | 'games' | 'radio';
  title: string;
  subtitle: string;
  badge: string;
  description: string;
  plannedFeatures: string[];
  protocols: string[];
  etaPhase: string;
  hardwareRequirement: string;
}

export type IptvStreamKind = 'hls' | 'ts' | 'mp4' | 'unknown';
export type IptvContentType = 'live' | 'vod';

export interface IptvChannel {
  id: string;
  name: string;
  url: string;
  group: string;
  logo?: string;
  tvgId?: string;
  tvgName?: string;
  userAgent?: string;
  referrer?: string;
  streamKind: IptvStreamKind;
  contentType?: IptvContentType;
}

export interface IptvPlaylistMeta {
  name: string;
  sourceType: 'url' | 'file';
  sourceUrl?: string;
  channelCount: number;
  updatedAt: number;
}

export interface IptvStoredPlaylist {
  meta: IptvPlaylistMeta;
  channels: IptvChannel[];
}
