import React, { useState } from 'react';
import {
  Search,
  LogIn,
  RefreshCw,
  Compass,
  ListVideo,
  ListPlus,
  Plus,
  Library,
  Users,
  Play,
  Heart,
  Clock,
  Settings,
  CheckCircle2,
  AlertCircle,
  Flame,
  ChevronDown,
  UserPlus,
  Trash2,
  LogOut,
} from 'lucide-react';
import type {
  YoutubeTabId,
  RepeatMode,
  YouTubeVideo,
  YouTubePlaylist,
  YouTubeSubscription,
  GoogleUserProfile,
} from '../types/tesla';
import { isLiveDurationLabel, useI18n } from '../i18n';

export type HomeFeedMode = 'feed' | 'trending' | 'search';

interface YouTubeModulePanelProps {
  activeTab: YoutubeTabId;
  homeFeedMode: HomeFeedMode;
  videos: YouTubeVideo[];
  playlists: YouTubePlaylist[];
  selectedPlaylist: YouTubePlaylist | null;
  likedVideos: YouTubeVideo[];
  watchHistory: YouTubeVideo[];
  subscriptions: YouTubeSubscription[];
  currentVideo: YouTubeVideo;
  userProfile: GoogleUserProfile | null;
  savedAccounts: GoogleUserProfile[];
  isLoadingApi: boolean;
  apiStatusBanner: string | null;
  onSelectTab: (tab: YoutubeTabId) => void;
  onSelectHomeFeed: () => void;
  onSelectTrending: () => void;
  onSearchSubmit: (query: string) => void;
  onSelectVideo: (
    video: YouTubeVideo,
    customQueue?: YouTubeVideo[],
    playlistTitle?: string,
    options?: { repeatMode?: RepeatMode }
  ) => void;
  onSelectPlaylist: (playlist: YouTubePlaylist) => void;
  onSelectSubscriptionChannel: (sub: YouTubeSubscription) => void;
  onOpenSaveToPlaylist: (video: YouTubeVideo) => void;
  onOpenCreatePlaylist: () => void;
  onTriggerGoogleLogin: () => void;
  onSwitchAccount: (account: GoogleUserProfile) => void;
  onAddAccount: () => void;
  onRemoveAccount: (account: GoogleUserProfile) => void;
  onLogoutGoogle: () => void;
  onSyncUserData: () => void;
  onOpenCloudConfig: () => void;
  onClearHistory: () => void;
}

function isSameAccount(a: GoogleUserProfile, b: GoogleUserProfile): boolean {
  if (a.sub && b.sub) return a.sub === b.sub;
  if (a.email && b.email) {
    return a.email.toLowerCase() === b.email.toLowerCase();
  }
  return a.name.toLowerCase() === b.name.toLowerCase();
}

export const YouTubeModulePanel: React.FC<YouTubeModulePanelProps> = ({
  activeTab,
  homeFeedMode,
  videos,
  playlists,
  selectedPlaylist,
  likedVideos,
  watchHistory,
  subscriptions,
  currentVideo,
  userProfile,
  savedAccounts,
  isLoadingApi,
  apiStatusBanner,
  onSelectTab,
  onSelectHomeFeed,
  onSelectTrending,
  onSearchSubmit,
  onSelectVideo,
  onSelectPlaylist,
  onSelectSubscriptionChannel,
  onOpenSaveToPlaylist,
  onOpenCreatePlaylist,
  onTriggerGoogleLogin,
  onSwitchAccount,
  onAddAccount,
  onRemoveAccount,
  onLogoutGoogle,
  onSyncUserData,
  onOpenCloudConfig,
  onClearHistory,
}) => {
  const { t } = useI18n();
  const [searchText, setSearchText] = useState('');
  const [librarySubView, setLibrarySubView] = useState<'liked' | 'history'>('liked');
  const [showAccountsModal, setShowAccountsModal] = useState(false);
  const [accountsCheckTs, setAccountsCheckTs] = useState(0);

  const openAccountsModal = () => {
    setAccountsCheckTs(Date.now());
    setShowAccountsModal(true);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchSubmit(searchText);
  };

  return (
    <section
      id="youtube-catalog-panel"
      className="yt-panel"
      aria-label={t('yt.panel.ariaLabel')}
    >
      {/* Search Bar & Google OAuth 2.0 Profile Header */}
      <header className="yt-panel__header">
        <form onSubmit={handleFormSubmit} className="yt-search-form">
          <div className="yt-search-form__input-wrap">
            <Search size={16} className="yt-search-form__icon" />
            <input
              id="input-youtube-search"
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('yt.search.placeholder')}
              className="yt-search-form__input"
              aria-label={t('yt.search.ariaLabel')}
            />
          </div>
          <button
            id="btn-youtube-search-submit"
            type="submit"
            className="tesla-btn tesla-btn--primary yt-search-form__btn"
            disabled={isLoadingApi}
            aria-label={t('yt.search.button')}
            title={t('yt.search.button')}
          >
            {isLoadingApi ? <RefreshCw size={15} className="spin-icon" /> : <Search size={15} />}
          </button>
        </form>

        {/* Google Identity Services Profile / Multi-Account Switcher Area */}
        <div className="yt-panel__auth-box">
          {userProfile ? (
            <div className="auth-profile-pill">
              <button
                id="btn-open-account-switcher"
                type="button"
                className="auth-profile-pill__switch-trigger"
                onClick={openAccountsModal}
                title={t('yt.account.switchTooltip')}
              >
                {userProfile.picture ? (
                  <img
                    src={userProfile.picture}
                    alt={userProfile.name}
                    className="auth-profile-pill__avatar"
                  />
                ) : (
                  <div className="auth-profile-pill__avatar-fallback">
                    {userProfile.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="auth-profile-pill__meta">
                  <strong>{userProfile.name}</strong>
                  <span>
                    <CheckCircle2 size={11} />{' '}
                    {!userProfile.accessToken
                      ? t('yt.account.renewing')
                      : savedAccounts.length > 1
                      ? t('yt.account.count', { count: savedAccounts.length })
                      : t('yt.account.switchLabel')}
                  </span>
                </div>
                <ChevronDown size={14} className="auth-profile-pill__chevron" />
              </button>
              <button
                id="btn-sync-youtube-api"
                type="button"
                className="transport-btn"
                onClick={onSyncUserData}
                title={t('yt.account.syncTooltip')}
              >
                <RefreshCw size={15} className={isLoadingApi ? 'spin-icon' : ''} />
              </button>
            </div>
          ) : savedAccounts.length > 0 ? (
            <button
              id="btn-open-saved-accounts"
              type="button"
              className="tesla-btn tesla-btn--oauth"
              onClick={openAccountsModal}
              title={t('yt.account.selectTooltip')}
            >
              <Users size={15} />
              <span>{t('yt.account.accountsBtn', { count: savedAccounts.length })}</span>
            </button>
          ) : (
            <button
              id="btn-google-oauth-login"
              type="button"
              className="tesla-btn tesla-btn--oauth"
              onClick={onTriggerGoogleLogin}
              title={t('yt.account.loginTooltip')}
            >
              <LogIn size={15} />
              <span>{t('yt.account.loginBtn')}</span>
            </button>
          )}

          <button
            id="btn-open-cloud-settings"
            type="button"
            className="transport-btn"
            onClick={onOpenCloudConfig}
            title={t('yt.cloud.configTooltip')}
            aria-label={t('yt.cloud.configAriaLabel')}
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {/* Primary Module Tabs */}
      <div className="yt-tabs" role="tablist" aria-label={t('yt.tabs.ariaLabel')}>
        <button
          id="tab-yt-home"
          type="button"
          role="tab"
          aria-selected={activeTab === 'home'}
          className={`yt-tab-btn ${activeTab === 'home' ? 'yt-tab-btn--active' : ''}`}
          onClick={() => onSelectTab('home')}
        >
          <Compass size={16} />
          <span>{t('yt.tabs.home')}</span>
        </button>

        <button
          id="tab-yt-playlists"
          type="button"
          role="tab"
          aria-selected={activeTab === 'playlists'}
          className={`yt-tab-btn ${activeTab === 'playlists' ? 'yt-tab-btn--active' : ''}`}
          onClick={() => onSelectTab('playlists')}
        >
          <ListVideo size={16} />
          <span>{t('yt.tabs.playlists', { count: playlists.length })}</span>
        </button>

        <button
          id="tab-yt-library"
          type="button"
          role="tab"
          aria-selected={activeTab === 'library'}
          className={`yt-tab-btn ${activeTab === 'library' ? 'yt-tab-btn--active' : ''}`}
          onClick={() => onSelectTab('library')}
        >
          <Library size={16} />
          <span>{t('yt.tabs.library')}</span>
        </button>

        <button
          id="tab-yt-subscriptions"
          type="button"
          role="tab"
          aria-selected={activeTab === 'subscriptions'}
          className={`yt-tab-btn ${activeTab === 'subscriptions' ? 'yt-tab-btn--active' : ''}`}
          onClick={() => onSelectTab('subscriptions')}
        >
          <Users size={16} />
          <span>{t('yt.tabs.subscriptions')}</span>
        </button>
      </div>

      {/* API Status or Info Banner */}
      {apiStatusBanner && (
        <div className="yt-api-banner" role="status">
          <AlertCircle size={17} />
          <span>{apiStatusBanner}</span>
        </div>
      )}

      {/* Tab Content Area */}
      <div className="yt-panel__content">
        {/* TAB 1: HOME (SUBSCRIPTION FEED / TRENDING / SEARCH RESULTS) */}
        {activeTab === 'home' && (
          <div className="yt-library-view">
            <div className="yt-library-subbar">
              <div className="yt-library-toggles">
                <button
                  id="btn-home-feed"
                  type="button"
                  className={`touch-pill-btn ${
                    homeFeedMode === 'feed' ? 'touch-pill-btn--primary' : ''
                  }`}
                  onClick={onSelectHomeFeed}
                >
                  <Compass size={16} />
                  <span>{t('yt.home.subscriptionFeed')}</span>
                </button>
                <button
                  id="btn-home-trending"
                  type="button"
                  className={`touch-pill-btn ${
                    homeFeedMode === 'trending' ? 'touch-pill-btn--primary' : ''
                  }`}
                  onClick={onSelectTrending}
                  disabled={isLoadingApi}
                >
                  <Flame size={16} />
                  <span>{t('yt.home.trending')}</span>
                </button>
              </div>
            </div>

            <div className="yt-video-grid">
              {videos.map((video) => {
                const isPlayingNow = video.id === currentVideo.id;
                const queueTitle =
                  homeFeedMode === 'trending'
                    ? t('yt.home.trending')
                    : homeFeedMode === 'search'
                    ? t('yt.home.searchResults')
                    : t('yt.home.subscriptionFeed');
                const isLive = isLiveDurationLabel(video.duration);
                return (
                  <article
                    key={video.id}
                    className={`yt-video-card ${
                      isPlayingNow ? 'yt-video-card--playing' : ''
                    }`}
                  >
                    <button
                      id={`btn-play-video-${video.id}`}
                      type="button"
                      className="yt-video-card__touch-area"
                      onClick={() => onSelectVideo(video, videos, queueTitle)}
                    >
                      <div className="yt-video-card__thumb-wrap">
                        <img
                          src={video.thumbnail}
                          alt={video.title}
                          loading="lazy"
                          className="yt-video-card__thumb"
                        />
                        {video.duration && (
                          <span
                            className={`yt-video-card__duration ${
                              isLive ? 'yt-video-card__duration--live' : ''
                            }`}
                          >
                            {isLive ? t('yt.video.live') : video.duration}
                          </span>
                        )}
                        <div className="yt-video-card__play-overlay">
                          <Play size={24} fill="currentColor" />
                          <span>
                            {isPlayingNow ? t('yt.video.playing') : t('yt.video.play')}
                          </span>
                        </div>
                      </div>

                      <div className="yt-video-card__body">
                        <h3 className="yt-video-card__title">{video.title}</h3>
                        <div className="yt-video-card__meta">
                          <span className="yt-video-card__channel">
                            {video.channelTitle}
                          </span>
                          {video.publishedAt && (
                            <span>· {video.publishedAt}</span>
                          )}
                          {video.viewCount && <span>· {video.viewCount}</span>}
                        </div>
                      </div>
                    </button>
                    <button
                      id={`btn-save-playlist-home-${video.id}`}
                      type="button"
                      className="yt-video-card__playlist-btn"
                      onClick={() => onOpenSaveToPlaylist(video)}
                      aria-label={t('yt.video.saveToPlaylistAria', {
                        title: video.title,
                      })}
                      title={t('yt.video.saveToPlaylistTitle')}
                    >
                      <ListPlus size={15} />
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: PLAYLISTS (playlists.list + playlistItems.list) */}
        {activeTab === 'playlists' && (
          <div className="yt-playlists-view">
            <div className="yt-playlists-toolbar">
              <button
                id="btn-playlists-tab-create"
                type="button"
                className="tesla-btn tesla-btn--secondary"
                onClick={onOpenCreatePlaylist}
              >
                <Plus size={15} />
                <span>{t('yt.playlists.newPlaylistBtn')}</span>
              </button>
            </div>

            <div className="yt-playlists-grid">
              {playlists.map((pl) => {
                const isSelected = selectedPlaylist?.id === pl.id;
                return (
                  <button
                    key={pl.id}
                    id={`btn-playlist-${pl.id}`}
                    type="button"
                    className={`yt-playlist-card ${
                      isSelected ? 'yt-playlist-card--active' : ''
                    }`}
                    onClick={() => onSelectPlaylist(pl)}
                  >
                    <div className="yt-playlist-card__thumb-wrap">
                      <img
                        src={pl.thumbnail}
                        alt={pl.title}
                        loading="lazy"
                        className="yt-playlist-card__thumb"
                      />
                      <span className="yt-playlist-card__count">
                        {t('yt.playlists.videoCount', { count: pl.itemCount })}
                      </span>
                    </div>
                    <div className="yt-playlist-card__info">
                      <h3>{pl.title}</h3>
                      <p>{pl.description}</p>
                      <span className="yt-playlist-card__cta">
                        <Play size={15} fill="currentColor" />{' '}
                        {t('yt.playlists.playContinuous')}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedPlaylist && selectedPlaylist.items && (
              <div className="selected-playlist-items">
                <div className="selected-playlist-items__header">
                  <div>
                    <span className="section-eyebrow">
                      {t('yt.playlists.itemsEyebrow')}
                    </span>
                    <h3>
                      {t('yt.playlists.itemsHeading', {
                        title: selectedPlaylist.title,
                      })}
                    </h3>
                  </div>
                  <button
                    id="btn-play-all-playlist"
                    type="button"
                    className="tesla-btn tesla-btn--primary"
                    disabled={selectedPlaylist.items.length === 0}
                    onClick={() => {
                      if (selectedPlaylist.items?.[0]) {
                        onSelectVideo(
                          selectedPlaylist.items[0],
                          selectedPlaylist.items,
                          selectedPlaylist.title,
                          { repeatMode: 'queue' }
                        );
                      }
                    }}
                  >
                    <Play size={18} fill="currentColor" />
                    <span>{t('yt.playlists.playAll')}</span>
                  </button>
                </div>

                <div className="playlist-tracks-list">
                  {selectedPlaylist.items.map((item, idx) => {
                    const active = item.id === currentVideo.id;
                    return (
                      <div
                        key={`${item.id}-${idx}`}
                        className={`playlist-track-row ${
                          active ? 'playlist-track-row--active' : ''
                        }`}
                      >
                        <button
                          id={`btn-playlist-track-${idx}`}
                          type="button"
                          className="playlist-track-row__main"
                          onClick={() =>
                            onSelectVideo(
                              item,
                              selectedPlaylist.items,
                              selectedPlaylist.title
                            )
                          }
                        >
                          <span className="playlist-track-row__num">{idx + 1}</span>
                          <img
                            src={item.thumbnail}
                            alt={item.title}
                            loading="lazy"
                            className="playlist-track-row__thumb"
                          />
                          <div className="playlist-track-row__text">
                            <strong>{item.title}</strong>
                            <small>{item.channelTitle}</small>
                          </div>
                          {item.duration && (
                            <span className="playlist-track-row__dur">
                              {item.duration}
                            </span>
                          )}
                        </button>
                        <button
                          id={`btn-save-playlist-track-${idx}`}
                          type="button"
                          className="yt-row-playlist-btn"
                          onClick={() => onOpenSaveToPlaylist(item)}
                          aria-label={t('yt.video.saveToPlaylistAria', {
                            title: item.title,
                          })}
                          title={t('yt.video.saveToPlaylistTitle')}
                        >
                          <ListPlus size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: LIBRARY (LIKED VIDEOS & VEHICLE WATCH HISTORY) */}
        {activeTab === 'library' && (
          <div className="yt-library-view">
            <div className="yt-library-subbar">
              <div className="yt-library-toggles">
                <button
                  id="btn-lib-liked"
                  type="button"
                  className={`touch-pill-btn ${
                    librarySubView === 'liked' ? 'touch-pill-btn--primary' : ''
                  }`}
                  onClick={() => setLibrarySubView('liked')}
                >
                  <Heart size={17} />
                  <span>
                    {t('yt.library.likedBtn', { count: likedVideos.length })}
                  </span>
                </button>
                <button
                  id="btn-lib-history"
                  type="button"
                  className={`touch-pill-btn ${
                    librarySubView === 'history' ? 'touch-pill-btn--primary' : ''
                  }`}
                  onClick={() => setLibrarySubView('history')}
                >
                  <Clock size={17} />
                  <span>
                    {t('yt.library.historyBtn', { count: watchHistory.length })}
                  </span>
                </button>
              </div>

              {librarySubView === 'history' && watchHistory.length > 0 && (
                <button
                  id="btn-clear-watch-history"
                  type="button"
                  className="touch-pill-btn"
                  onClick={onClearHistory}
                >
                  {t('yt.library.clearHistory')}
                </button>
              )}
            </div>

            <div className="yt-video-grid">
              {(librarySubView === 'liked' ? likedVideos : watchHistory).map(
                (video, idx) => {
                  const isPlayingNow = video.id === currentVideo.id;
                  const sourceList =
                    librarySubView === 'liked' ? likedVideos : watchHistory;
                  const sourceTitle =
                    librarySubView === 'liked'
                      ? t('yt.library.likedTitle')
                      : t('yt.library.historyTitle');
                  return (
                    <article
                      key={`${video.id}-${idx}`}
                      className={`yt-video-card ${
                        isPlayingNow ? 'yt-video-card--playing' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="yt-video-card__touch-area"
                        onClick={() =>
                          onSelectVideo(video, sourceList, sourceTitle)
                        }
                      >
                        <div className="yt-video-card__thumb-wrap">
                          <img
                            src={video.thumbnail}
                            alt={video.title}
                            loading="lazy"
                            className="yt-video-card__thumb"
                          />
                          {video.duration && (
                            <span className="yt-video-card__duration">
                              {isLiveDurationLabel(video.duration)
                                ? t('yt.video.live')
                                : video.duration}
                            </span>
                          )}
                        </div>
                        <div className="yt-video-card__body">
                          <h3 className="yt-video-card__title">{video.title}</h3>
                          <div className="yt-video-card__meta">
                            <span className="yt-video-card__channel">
                              {video.channelTitle}
                            </span>
                          </div>
                        </div>
                      </button>
                      <button
                        id={`btn-save-playlist-lib-${video.id}-${idx}`}
                        type="button"
                        className="yt-video-card__playlist-btn"
                        onClick={() => onOpenSaveToPlaylist(video)}
                        aria-label={t('yt.video.saveToPlaylistAria', {
                          title: video.title,
                        })}
                        title={t('yt.video.saveToPlaylistTitle')}
                      >
                        <ListPlus size={15} />
                      </button>
                    </article>
                  );
                }
              )}
            </div>
          </div>
        )}

        {/* TAB 4: SUBSCRIPTIONS (subscriptions.list) */}
        {activeTab === 'subscriptions' && (
          <div className="yt-subscriptions-grid">
            {subscriptions.map((sub) => (
              <button
                key={sub.id}
                id={`btn-subscription-${sub.id}`}
                type="button"
                className="yt-sub-card"
                onClick={() => onSelectSubscriptionChannel(sub)}
              >
                <img
                  src={sub.thumbnail}
                  alt={sub.title}
                  loading="lazy"
                  className="yt-sub-card__avatar"
                />
                <div className="yt-sub-card__body">
                  <h3>{sub.title}</h3>
                  <p>{sub.description}</p>
                  <span className="yt-sub-card__action">
                    {t('yt.subscriptions.viewChannelVideos')}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Multi-Account Switcher Modal */}
      {showAccountsModal && (
        <div
          className="cf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAccountsModal(false);
          }}
        >
          <div className="cf-modal-card account-switcher-modal">
            <div className="cf-modal-header">
              <div className="cf-modal-title">
                <Users size={20} className="cf-modal-icon" />
                <h3>{t('yt.accountsModal.title')}</h3>
              </div>
              <button
                type="button"
                className="cf-modal-close-btn"
                onClick={() => setShowAccountsModal(false)}
                aria-label={t('yt.accountsModal.closeAria')}
              >
                ✕
              </button>
            </div>

            <p className="cf-modal-desc">{t('yt.accountsModal.desc')}</p>

            <div className="account-switcher-list">
              {savedAccounts.length === 0 ? (
                <div className="account-switcher-empty">
                  {t('yt.accountsModal.empty')}
                </div>
              ) : (
                savedAccounts.map((acc, idx) => {
                  const isActive = Boolean(
                    userProfile && isSameAccount(userProfile, acc)
                  );
                  const isTokenValid = Boolean(
                    acc.accessToken && acc.expiresAt > accountsCheckTs + 30_000
                  );
                  return (
                    <div
                      key={`${acc.sub || acc.email || acc.name}-${idx}`}
                      className={`account-switcher-row ${
                        isActive ? 'account-switcher-row--active' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="account-switcher-row__select"
                        onClick={() => {
                          setShowAccountsModal(false);
                          onSwitchAccount(acc);
                        }}
                      >
                        {acc.picture ? (
                          <img
                            src={acc.picture}
                            alt={acc.name}
                            className="account-switcher-row__avatar"
                          />
                        ) : (
                          <div className="account-switcher-row__avatar-fallback">
                            {acc.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="account-switcher-row__info">
                          <strong>{acc.name}</strong>
                          {acc.email && <small>{acc.email}</small>}
                          <span
                            className={`account-status-chip ${
                              isActive && isTokenValid
                                ? 'account-status-chip--active'
                                : isTokenValid
                                ? 'account-status-chip--ready'
                                : 'account-status-chip--expired'
                            }`}
                          >
                            {isActive && isTokenValid
                              ? t('yt.accountsModal.activeAutoRenew')
                              : isActive
                              ? t('yt.accountsModal.selectedTapRenew')
                              : isTokenValid
                              ? t('yt.accountsModal.validInstant')
                              : t('yt.accountsModal.expiredTapAuth')}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="account-switcher-row__remove"
                        onClick={() => onRemoveAccount(acc)}
                        title={t('yt.accountsModal.removeTitle', {
                          name: acc.name,
                        })}
                        aria-label={t('yt.accountsModal.removeAria', {
                          name: acc.name,
                        })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="cf-modal-actions">
              {userProfile && (
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--danger"
                  onClick={() => {
                    setShowAccountsModal(false);
                    onLogoutGoogle();
                  }}
                >
                  <LogOut size={14} />
                  <span>{t('yt.accountsModal.signOut')}</span>
                </button>
              )}

              <button
                id="btn-add-google-account"
                type="button"
                className="touch-pill-btn touch-pill-btn--primary"
                onClick={() => {
                  setShowAccountsModal(false);
                  onAddAccount();
                }}
              >
                <UserPlus size={14} />
                <span>{t('yt.accountsModal.addAccount')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
