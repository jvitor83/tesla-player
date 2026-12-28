import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ListPlus,
  ListVideo,
  Check,
  Plus,
  RefreshCw,
  Search,
  Lock,
  Link2,
  Globe,
  LogIn,
  Shield,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';
import type {
  GoogleUserProfile,
  YouTubePlaylist,
  YouTubePlaylistPrivacy,
  YouTubeVideo,
} from '../types/tesla';
import { isMockYouTubePlaylist } from '../data/mockYoutubeData';
import {
  YouTubeApiError,
  addVideoToPlaylist,
  checkVideoMembershipAcrossPlaylists,
  createYouTubePlaylist,
  hasYouTubeWriteScope,
  removeVideoFromPlaylist,
} from '../services/youtubeApi';
import { RichText, useI18n } from '../i18n';

export interface YouTubeSaveToPlaylistModalProps {
  /** Target video to add/remove across playlists. If null, opens directly in "Create new playlist" mode. */
  targetVideo: YouTubeVideo | null;
  playlists: YouTubePlaylist[];
  userProfile: GoogleUserProfile | null;
  onClose: () => void;
  onTriggerLogin: () => void;
  onRequestWriteAccess: () => void;
  onPlaylistVideoAdded: (
    playlistId: string,
    video: YouTubeVideo,
    addedAt: number
  ) => void;
  onPlaylistVideoRemoved: (playlistId: string, videoId: string) => void;
  onPlaylistCreated: (
    playlist: YouTubePlaylist,
    addedVideo: YouTubeVideo | null
  ) => void;
}

function renderPrivacyIcon(privacy?: YouTubePlaylistPrivacy) {
  if (privacy === 'private') return <Lock size={12} />;
  if (privacy === 'unlisted') return <Link2 size={12} />;
  if (privacy === 'public') return <Globe size={12} />;
  return null;
}

export const YouTubeSaveToPlaylistModal: React.FC<
  YouTubeSaveToPlaylistModalProps
> = ({
  targetVideo,
  playlists,
  userProfile,
  onClose,
  onTriggerLogin,
  onRequestWriteAccess,
  onPlaylistVideoAdded,
  onPlaylistVideoRemoved,
  onPlaylistCreated,
}) => {
  const { t, formatNumber } = useI18n();
  const isCreateOnlyMode = targetVideo === null;

  const userPlaylists = useMemo(
    () => playlists.filter((pl) => !isMockYouTubePlaylist(pl)),
    [playlists]
  );
  const userPlaylistsRef = useRef<YouTubePlaylist[]>(userPlaylists);
  useEffect(() => {
    userPlaylistsRef.current = userPlaylists;
  }, [userPlaylists]);

  const [membershipMap, setMembershipMap] = useState<Record<string, string[]>>(
    () => {
      if (!targetVideo) return {};
      const initial: Record<string, string[]> = {};
      for (const pl of playlists) {
        if (isMockYouTubePlaylist(pl)) continue;
        if (pl.items?.some((item) => item.id === targetVideo.id)) {
          initial[pl.id] = [`local:${pl.id}:${targetVideo.id}`];
        }
      }
      return initial;
    }
  );

  const [checkedTargetKey, setCheckedTargetKey] = useState<string | null>(null);
  const [pendingPlaylistIds, setPendingPlaylistIds] = useState<Set<string>>(
    () => new Set()
  );
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [showCreateForm, setShowCreateForm] = useState<boolean>(
    isCreateOnlyMode
  );
  const [newPlaylistTitle, setNewPlaylistTitle] = useState<string>('');
  const [newPlaylistPrivacy, setNewPlaylistPrivacy] =
    useState<YouTubePlaylistPrivacy>('private');
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    token: string;
    message: string;
  } | null>(null);
  const [scopeErrorForToken, setScopeErrorForToken] = useState<string | null>(
    null
  );

  const manuallyToggledRef = useRef<Set<string>>(new Set());
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const accessToken = userProfile?.accessToken || '';
  const [initialHasUserPlaylists] = useState<boolean>(() =>
    playlists.some((pl) => !isMockYouTubePlaylist(pl))
  );
  const checkTargetKey =
    targetVideo?.id && accessToken && initialHasUserPlaylists
      ? `${accessToken}:${targetVideo.id}`
      : null;
  const isCheckingMembership =
    checkTargetKey !== null && checkedTargetKey !== checkTargetKey;

  const errorMessage =
    errorState && errorState.token === accessToken ? errorState.message : null;
  const scopeErrorDetected = Boolean(
    accessToken && scopeErrorForToken === accessToken
  );
  const hasKnownMissingScope = Boolean(
    userProfile &&
      userProfile.grantedScope &&
      !hasYouTubeWriteScope(userProfile.grantedScope)
  );
  const needsWritePermission = hasKnownMissingScope || scopeErrorDetected;

  const setErrorForCurrentToken = (message: string | null) => {
    if (!message) {
      setErrorState(null);
      return;
    }
    setErrorState({ token: accessToken, message });
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (showCreateForm) {
      const id = window.setTimeout(() => {
        titleInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(id);
    }
  }, [showCreateForm]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isCreatingPlaylist) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCreatingPlaylist, onClose]);

  // Verify exact membership & playlistItemIds via YouTube Data API v3 on open
  useEffect(() => {
    if (!targetVideo?.id || !accessToken) {
      return;
    }
    const targetPlaylists = userPlaylistsRef.current;
    if (targetPlaylists.length === 0) {
      return;
    }

    const currentKey = `${accessToken}:${targetVideo.id}`;
    const controller = new AbortController();

    checkVideoMembershipAcrossPlaylists(
      targetPlaylists,
      targetVideo.id,
      accessToken,
      {
        signal: controller.signal,
        concurrency: 6,
        onPlaylistChecked: (playlistId, itemIds) => {
          if (manuallyToggledRef.current.has(playlistId)) {
            return;
          }
          setMembershipMap((prev) => ({
            ...prev,
            [playlistId]: itemIds,
          }));
        },
      }
    )
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof YouTubeApiError && err.isInsufficientScope) {
          setScopeErrorForToken(accessToken);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCheckedTargetKey(currentKey);
        }
      });

    return () => {
      controller.abort();
    };
  }, [accessToken, targetVideo?.id]);

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  };

  const filteredPlaylists = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return userPlaylists;
    return userPlaylists.filter((pl) => pl.title.toLowerCase().includes(q));
  }, [filterQuery, userPlaylists]);

  const handleTogglePlaylist = async (playlist: YouTubePlaylist) => {
    if (!targetVideo || !accessToken) return;
    if (pendingPlaylistIds.has(playlist.id)) return;

    manuallyToggledRef.current.add(playlist.id);
    setErrorForCurrentToken(null);
    setPendingPlaylistIds((prev) => {
      const next = new Set(prev);
      next.add(playlist.id);
      return next;
    });

    const currentIds = membershipMap[playlist.id] || [];
    const isChecked = currentIds.length > 0;

    try {
      if (!isChecked) {
        const added = await addVideoToPlaylist(
          accessToken,
          playlist.id,
          targetVideo.id
        );
        const storedId =
          added.playlistItemId || `added:${playlist.id}:${Date.now()}`;
        setMembershipMap((prev) => ({
          ...prev,
          [playlist.id]: [storedId],
        }));
        onPlaylistVideoAdded(playlist.id, targetVideo, added.addedAt);
        showToast(
          t('yt.playlistModal.addedToast', { title: playlist.title })
        );
      } else {
        await removeVideoFromPlaylist(
          accessToken,
          playlist.id,
          targetVideo.id,
          currentIds
        );
        setMembershipMap((prev) => ({
          ...prev,
          [playlist.id]: [],
        }));
        onPlaylistVideoRemoved(playlist.id, targetVideo.id);
        showToast(
          t('yt.playlistModal.removedToast', { title: playlist.title })
        );
      }
    } catch (err) {
      if (err instanceof YouTubeApiError) {
        if (err.isInsufficientScope) {
          setScopeErrorForToken(accessToken);
        } else if (err.isUnauthorized) {
          setScopeErrorForToken(accessToken);
          setErrorForCurrentToken(err.message);
        } else {
          setErrorForCurrentToken(err.message);
        }
      } else {
        setErrorForCurrentToken(
          err instanceof Error ? err.message : t('yt.status.apiQueryFailed')
        );
      }
    } finally {
      setPendingPlaylistIds((prev) => {
        const next = new Set(prev);
        next.delete(playlist.id);
        return next;
      });
    }
  };

  const handleCreatePlaylistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = newPlaylistTitle.trim();
    if (!trimmedTitle || !accessToken || isCreatingPlaylist) return;

    setIsCreatingPlaylist(true);
    setErrorForCurrentToken(null);

    try {
      const created = await createYouTubePlaylist(accessToken, {
        title: trimmedTitle,
        privacyStatus: newPlaylistPrivacy,
      });

      if (targetVideo) {
        const added = await addVideoToPlaylist(
          accessToken,
          created.id,
          targetVideo.id
        );
        const storedId =
          added.playlistItemId || `added:${created.id}:${Date.now()}`;
        manuallyToggledRef.current.add(created.id);
        setMembershipMap((prev) => ({
          ...prev,
          [created.id]: [storedId],
        }));

        const enrichedVideo: YouTubeVideo = {
          ...targetVideo,
          addedToPlaylistAt: added.addedAt,
        };
        const hydratedPlaylist: YouTubePlaylist = {
          ...created,
          thumbnail: targetVideo.thumbnail || created.thumbnail,
          itemCount: 1,
          lastModifiedAt: added.addedAt,
          items: [enrichedVideo],
        };

        onPlaylistCreated(hydratedPlaylist, enrichedVideo);
        setNewPlaylistTitle('');
        setShowCreateForm(false);
        showToast(
          t('yt.playlistModal.createdAndSavedToast', {
            title: hydratedPlaylist.title,
          })
        );
        window.setTimeout(() => {
          listScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        }, 40);
      } else {
        onPlaylistCreated(created, null);
        onClose();
      }
    } catch (err) {
      if (err instanceof YouTubeApiError) {
        if (err.isInsufficientScope || err.isUnauthorized) {
          setScopeErrorForToken(accessToken);
        }
        setErrorForCurrentToken(err.message);
      } else {
        setErrorForCurrentToken(
          err instanceof Error ? err.message : t('yt.status.apiQueryFailed')
        );
      }
    } finally {
      setIsCreatingPlaylist(false);
    }
  };

  const privacyOptions: Array<{
    id: YouTubePlaylistPrivacy;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'private',
      label: t('yt.playlistModal.privacyPrivate'),
      icon: <Lock size={13} />,
    },
    {
      id: 'unlisted',
      label: t('yt.playlistModal.privacyUnlisted'),
      icon: <Link2 size={13} />,
    },
    {
      id: 'public',
      label: t('yt.playlistModal.privacyPublic'),
      icon: <Globe size={13} />,
    },
  ];

  return (
    <div
      id="yt-save-to-playlist-modal"
      className="cf-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isCreatingPlaylist) {
          onClose();
        }
      }}
    >
      <div
        className="cf-modal-card yt-playlist-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="yt-playlist-modal-heading"
      >
        <div className="cf-modal-header">
          <div className="cf-modal-title">
            <ListPlus size={20} className="cf-modal-icon" />
            <h3 id="yt-playlist-modal-heading">
              {isCreateOnlyMode
                ? t('yt.playlistModal.createOnlyTitle')
                : t('yt.playlistModal.title')}
            </h3>
            {isCheckingMembership && (
              <span className="yt-playlist-modal__checking">
                <RefreshCw size={12} className="spin-icon" />
                <span>{t('yt.playlistModal.checking')}</span>
              </span>
            )}
          </div>
          <button
            id="btn-close-playlist-modal"
            type="button"
            className="cf-modal-close-btn"
            onClick={onClose}
            aria-label={t('yt.playlistModal.closeAria')}
          >
            ✕
          </button>
        </div>

        {/* Target Video Preview Strip */}
        {targetVideo && (
          <div className="yt-playlist-modal__video-preview">
            <img
              src={targetVideo.thumbnail}
              alt={targetVideo.title}
              className="yt-playlist-modal__video-thumb"
            />
            <div className="yt-playlist-modal__video-meta">
              <strong>{targetVideo.title}</strong>
              <span>{targetVideo.channelTitle}</span>
            </div>
          </div>
        )}

        {/* Signed-out Prompt */}
        {!userProfile || !accessToken ? (
          <div className="yt-playlist-modal__auth-card">
            <p>{t('yt.playlistModal.signInRequired')}</p>
            <button
              id="btn-playlist-modal-login"
              type="button"
              className="tesla-btn tesla-btn--oauth"
              onClick={() => {
                onClose();
                onTriggerLogin();
              }}
            >
              <LogIn size={15} />
              <span>{t('yt.playlistModal.signInBtn')}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Scope Upgrade Prompt (if active token only has youtube.readonly) */}
            {needsWritePermission && (
              <div className="yt-playlist-modal__scope-banner">
                <div className="yt-playlist-modal__scope-text">
                  <Shield size={16} />
                  <div>
                    <RichText text={t('yt.playlistModal.writeScopeRequired')} />
                  </div>
                </div>
                <button
                  id="btn-playlist-modal-authorize-write"
                  type="button"
                  className="tesla-btn tesla-btn--oauth"
                  onClick={onRequestWriteAccess}
                >
                  <Shield size={14} />
                  <span>{t('yt.playlistModal.authorizeWriteBtn')}</span>
                </button>
              </div>
            )}

            {/* Live Action Feedback Toast */}
            {toastMessage && (
              <div className="yt-playlist-modal__toast" role="status">
                <CheckCircle2 size={15} />
                <span>{toastMessage}</span>
              </div>
            )}

            {/* API Error Banner */}
            {errorMessage && (
              <div className="yt-playlist-modal__error" role="alert">
                <AlertCircle size={15} />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Playlist Filter + Checkbox List (shown when saving a video) */}
            {!isCreateOnlyMode && (
              <>
                {userPlaylists.length > 5 && (
                  <div className="yt-playlist-modal__filter">
                    <Search
                      size={14}
                      className="yt-playlist-modal__filter-icon"
                    />
                    <input
                      id="input-filter-modal-playlists"
                      type="text"
                      value={filterQuery}
                      onChange={(e) => setFilterQuery(e.target.value)}
                      placeholder={t('yt.playlistModal.filterPlaceholder')}
                      className="yt-playlist-modal__filter-input"
                    />
                    {filterQuery && (
                      <button
                        type="button"
                        className="yt-playlist-modal__filter-clear"
                        onClick={() => setFilterQuery('')}
                        aria-label={t('app.clear')}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                )}

                <div
                  ref={listScrollRef}
                  id="yt-playlist-modal-list"
                  className="yt-playlist-modal__list"
                  role="group"
                  aria-label={t('yt.playlistModal.title')}
                >
                  {userPlaylists.length === 0 ? (
                    <div className="account-switcher-empty">
                      {t('yt.playlistModal.empty')}
                    </div>
                  ) : filteredPlaylists.length === 0 ? (
                    <div className="account-switcher-empty">
                      {t('yt.playlistModal.noFilterMatches', {
                        query: filterQuery.trim(),
                      })}
                    </div>
                  ) : (
                    filteredPlaylists.map((pl) => {
                      const isChecked =
                        (membershipMap[pl.id]?.length ?? 0) > 0;
                      const isPending = pendingPlaylistIds.has(pl.id);

                      return (
                        <button
                          key={pl.id}
                          id={`btn-toggle-playlist-${pl.id}`}
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          disabled={isPending}
                          className={`yt-playlist-check-row ${
                            isChecked ? 'yt-playlist-check-row--checked' : ''
                          }`}
                          onClick={() => void handleTogglePlaylist(pl)}
                        >
                          <span
                            className={`yt-playlist-check-row__box ${
                              isChecked
                                ? 'yt-playlist-check-row__box--checked'
                                : ''
                            }`}
                            aria-hidden="true"
                          >
                            {isPending ? (
                              <RefreshCw size={13} className="spin-icon" />
                            ) : isChecked ? (
                              <Check size={14} strokeWidth={3} />
                            ) : null}
                          </span>

                          <div className="yt-playlist-check-row__thumb-box">
                            {pl.thumbnail ? (
                              <img
                                src={pl.thumbnail}
                                alt=""
                                loading="lazy"
                                className="yt-playlist-check-row__thumb"
                              />
                            ) : (
                              <ListVideo size={15} />
                            )}
                          </div>

                          <div className="yt-playlist-check-row__info">
                            <strong>{pl.title}</strong>
                            <span>
                              {t('yt.playlists.videoCount', {
                                count: formatNumber(pl.itemCount),
                              })}
                            </span>
                          </div>

                          {pl.privacyStatus && (
                            <span
                              className="yt-playlist-check-row__privacy"
                              title={
                                pl.privacyStatus === 'private'
                                  ? t('yt.playlistModal.privacyPrivate')
                                  : pl.privacyStatus === 'unlisted'
                                  ? t('yt.playlistModal.privacyUnlisted')
                                  : t('yt.playlistModal.privacyPublic')
                              }
                            >
                              {renderPrivacyIcon(pl.privacyStatus)}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {/* Create New Playlist Section */}
            {showCreateForm ? (
              <form
                id="yt-create-playlist-form"
                className="yt-playlist-modal__create-form"
                onSubmit={(e) => void handleCreatePlaylistSubmit(e)}
              >
                <div className="cf-modal-form-group">
                  <label htmlFor="input-new-playlist-title">
                    {t('yt.playlistModal.newTitleLabel')}
                  </label>
                  <input
                    ref={titleInputRef}
                    id="input-new-playlist-title"
                    type="text"
                    maxLength={150}
                    value={newPlaylistTitle}
                    onChange={(e) => setNewPlaylistTitle(e.target.value)}
                    placeholder={t('yt.playlistModal.newTitlePlaceholder')}
                    className="cf-modal-input"
                    disabled={isCreatingPlaylist}
                  />
                </div>

                <div className="cf-modal-form-group">
                  <label>{t('yt.playlistModal.privacyLabel')}</label>
                  <div
                    className="yt-playlist-modal__privacy-pills"
                    role="radiogroup"
                    aria-label={t('yt.playlistModal.privacyLabel')}
                  >
                    {privacyOptions.map((opt) => {
                      const active = newPlaylistPrivacy === opt.id;
                      return (
                        <button
                          key={opt.id}
                          id={`btn-playlist-privacy-${opt.id}`}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={isCreatingPlaylist}
                          className={`touch-pill-btn ${
                            active ? 'touch-pill-btn--primary' : ''
                          }`}
                          onClick={() => setNewPlaylistPrivacy(opt.id)}
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="yt-playlist-modal__create-actions">
                  {!isCreateOnlyMode && (
                    <button
                      type="button"
                      className="touch-pill-btn"
                      disabled={isCreatingPlaylist}
                      onClick={() => {
                        setShowCreateForm(false);
                        setNewPlaylistTitle('');
                      }}
                    >
                      {t('app.cancel')}
                    </button>
                  )}
                  <button
                    id="btn-submit-create-playlist"
                    type="submit"
                    className="tesla-btn tesla-btn--primary"
                    disabled={!newPlaylistTitle.trim() || isCreatingPlaylist}
                  >
                    {isCreatingPlaylist ? (
                      <>
                        <RefreshCw size={14} className="spin-icon" />
                        <span>{t('yt.playlistModal.creatingBtn')}</span>
                      </>
                    ) : (
                      <>
                        <Plus size={15} />
                        <span>
                          {isCreateOnlyMode
                            ? t('yt.playlistModal.createBtn')
                            : t('yt.playlistModal.createAndAddBtn')}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <div className="yt-playlist-modal__footer">
                <button
                  id="btn-open-create-playlist"
                  type="button"
                  className="tesla-btn tesla-btn--secondary"
                  onClick={() => setShowCreateForm(true)}
                >
                  <Plus size={15} />
                  <span>{t('yt.playlistModal.newBtn')}</span>
                </button>

                <button
                  type="button"
                  className="touch-pill-btn"
                  onClick={onClose}
                >
                  {t('app.close')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
