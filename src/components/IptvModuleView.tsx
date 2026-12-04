import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Cloud, KeyRound, Copy, Check } from 'lucide-react';
import type { IptvChannel, IptvPlaylistMeta } from '../types/tesla';
import { parseM3uPlaylist, parseM3uStream } from '../services/iptv/m3uParser';
import {
  fetchXtreamChannels,
  parseXtreamGetUrl,
} from '../services/iptv/xtreamLoader';
import {
  clearStoredIptvPlaylist,
  loadIptvLiveOnlyMode,
  loadLastActiveIptvSource,
  loadLastIptvChannel,
  loadLastIptvChannelId,
  loadLastIptvGroup,
  loadLastIptvPlaylistUrl,
  loadStoredIptvPlaylist,
  saveIptvLiveOnlyMode,
  saveLastIptvChannel,
  saveLastIptvGroup,
  saveStoredIptvPlaylist,
} from '../services/iptv/iptvStorage';
import {
  clearIptvTransportHints,
  iptvFetch,
  IptvTransportError,
} from '../services/iptv/iptvTransport';
import {
  applyWorkerConfigFromUrlHash,
  buildWorkerMagicLink,
  getSavedCloudflareWorkerToken,
  getSavedCloudflareWorkerUrl,
  setSavedCloudflareWorkerToken,
  setSavedCloudflareWorkerUrl,
} from '../services/corsStreamResolver';
import { IptvPlayerDeck } from './IptvPlayerDeck';
import { IptvChannelPanel } from './IptvChannelPanel';

interface IptvModuleViewProps {
  isViewportMaximized: boolean;
  onToggleViewportMaximize: () => void;
}

function derivePlaylistNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last && last.toLowerCase() !== 'get.php') {
      return decodeURIComponent(last);
    }
    return parsed.hostname;
  } catch {
    return 'Lista IPTV (URL)';
  }
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',');
}

function findMatchingChannel(
  list: IptvChannel[],
  targetId?: string,
  targetUrl?: string
): IptvChannel | null {
  if (targetId) {
    const byId = list.find((c) => c.id === targetId);
    if (byId) return byId;
  }
  if (targetUrl) {
    const byUrl = list.find((c) => c.url === targetUrl);
    if (byUrl) return byUrl;
  }
  return null;
}

export const IptvModuleView: React.FC<IptvModuleViewProps> = ({
  isViewportMaximized,
  onToggleViewportMaximize,
}) => {
  const [playlistMeta, setPlaylistMeta] = useState<IptvPlaylistMeta | null>(
    null
  );
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [currentChannel, setCurrentChannel] = useState<IptvChannel | null>(() =>
    loadLastIptvChannel()
  );
  const [selectedGroup, setSelectedGroup] = useState<string>(
    () => loadLastIptvGroup() || loadLastIptvChannel()?.group || 'ALL'
  );
  const [groupSearchQuery, setGroupSearchQuery] = useState<string>('');
  const [channelSearchQuery, setChannelSearchQuery] = useState<string>('');
  const deferredChannelSearch = useDeferredValue(channelSearchQuery);
  const [showChannelDrawer, setShowChannelDrawer] = useState<boolean>(true);

  const [liveOnlyMode, setLiveOnlyMode] = useState<boolean>(() =>
    loadIptvLiveOnlyMode()
  );
  const [isRestoringPlaylist, setIsRestoringPlaylist] = useState<boolean>(true);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(false);
  const [loadProgressText, setLoadProgressText] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [listErrorNeedsWorker, setListErrorNeedsWorker] =
    useState<boolean>(false);
  const [defaultUrlInput] = useState<string>(() => loadLastIptvPlaylistUrl());

  const loadAbortRef = useRef<AbortController | null>(null);
  const currentChannelRef = useRef<IptvChannel | null>(currentChannel);
  const selectedGroupRef = useRef<string>(selectedGroup);

  useEffect(() => {
    currentChannelRef.current = currentChannel;
  }, [currentChannel]);

  useEffect(() => {
    selectedGroupRef.current = selectedGroup;
  }, [selectedGroup]);

  // Shared Stream Worker Gateway modal state
  const [showWorkerModal, setShowWorkerModal] = useState<boolean>(false);
  const [workerUrlInput, setWorkerUrlInput] = useState<string>(() =>
    getSavedCloudflareWorkerUrl()
  );
  const [workerTokenInput, setWorkerTokenInput] = useState<string>(() =>
    getSavedCloudflareWorkerToken()
  );
  const [workerActive, setWorkerActive] = useState<boolean>(() =>
    Boolean(getSavedCloudflareWorkerUrl())
  );
  const [copiedMagicLink, setCopiedMagicLink] = useState<boolean>(false);
  const [reconnectNonce, setReconnectNonce] = useState<number>(0);

  // Cancel any in-flight playlist download on unmount
  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
    };
  }, []);

  // Reopen channel drawer when exiting maximized mode via Escape
  useEffect(() => {
    if (!isViewportMaximized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowChannelDrawer(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isViewportMaximized]);

  // Support #worker=...&token=... magic links while IPTV module is open
  useEffect(() => {
    const onHashChange = () => {
      const result = applyWorkerConfigFromUrlHash();
      if (result.applied) {
        setWorkerUrlInput(result.workerUrl);
        setWorkerTokenInput(result.workerToken);
        setWorkerActive(Boolean(result.workerUrl));
        clearIptvTransportHints();
        setReconnectNonce((n) => n + 1);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of channels) {
      counts.set(ch.group, (counts.get(ch.group) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [channels]);

  const channelsInSelectedGroup = useMemo(() => {
    const q = deferredChannelSearch.trim().toLowerCase();
    return channels.filter((ch) => {
      if (selectedGroup !== 'ALL' && ch.group !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return (
        ch.name.toLowerCase().includes(q) || ch.group.toLowerCase().includes(q)
      );
    });
  }, [channels, deferredChannelSearch, selectedGroup]);

  const activeChannelIndex = useMemo(() => {
    if (!currentChannel) return -1;
    return channelsInSelectedGroup.findIndex((c) => c.id === currentChannel.id);
  }, [currentChannel, channelsInSelectedGroup]);

  const selectedGroupLabel =
    selectedGroup === 'ALL' ? 'Todos os Canais' : selectedGroup;

  const handleToggleLiveOnlyMode = useCallback((liveOnly: boolean) => {
    setLiveOnlyMode(liveOnly);
    saveIptvLiveOnlyMode(liveOnly);
  }, []);

  const handleSelectGroup = useCallback((group: string) => {
    setSelectedGroup(group);
    saveLastIptvGroup(group);
    setChannelSearchQuery('');
    setShowChannelDrawer(true);
  }, []);

  const handleSelectChannel = useCallback((channel: IptvChannel) => {
    setCurrentChannel(channel);
    saveLastIptvChannel(channel);
  }, []);

  const handleNextChannel = useCallback(() => {
    if (channelsInSelectedGroup.length === 0) return;
    const nextIdx =
      activeChannelIndex >= 0
        ? (activeChannelIndex + 1) % channelsInSelectedGroup.length
        : 0;
    const nextCh = channelsInSelectedGroup[nextIdx];
    if (nextCh) handleSelectChannel(nextCh);
  }, [activeChannelIndex, channelsInSelectedGroup, handleSelectChannel]);

  const handlePrevChannel = useCallback(() => {
    if (channelsInSelectedGroup.length === 0) return;
    const prevIdx =
      activeChannelIndex >= 0
        ? (activeChannelIndex - 1 + channelsInSelectedGroup.length) %
          channelsInSelectedGroup.length
        : channelsInSelectedGroup.length - 1;
    const prevCh = channelsInSelectedGroup[prevIdx];
    if (prevCh) handleSelectChannel(prevCh);
  }, [activeChannelIndex, channelsInSelectedGroup, handleSelectChannel]);

  const handleToggleViewportMaximize = useCallback(() => {
    setShowChannelDrawer(isViewportMaximized);
    onToggleViewportMaximize();
  }, [isViewportMaximized, onToggleViewportMaximize]);

  const handleCancelLoad = useCallback(() => {
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    setIsLoadingList(false);
    setLoadProgressText(null);
  }, []);

  const applyParsedPlaylist = useCallback(
    async (
      parsedChannels: IptvChannel[],
      meta: IptvPlaylistMeta,
      notice?: string | null,
      options?: { preserveSelection?: boolean }
    ): Promise<boolean> => {
      if (parsedChannels.length === 0) {
        setListError(
          'Nenhum canal válido (#EXTINF + URL http/https) foi encontrado nesta lista.'
        );
        setListErrorNeedsWorker(false);
        return false;
      }

      const prevSource = loadLastActiveIptvSource();
      const sameSourceUrl = Boolean(
        meta.sourceUrl && prevSource?.sourceUrl === meta.sourceUrl
      );
      const shouldPreserve = Boolean(options?.preserveSelection) || sameSourceUrl;

      const existingChannel = currentChannelRef.current || loadLastIptvChannel();
      const matched = shouldPreserve
        ? findMatchingChannel(
            parsedChannels,
            existingChannel?.id || loadLastIptvChannelId(),
            existingChannel?.url
          )
        : null;
      const chosenChannel = matched || parsedChannels[0];

      const desiredGroup = shouldPreserve
        ? selectedGroupRef.current || loadLastIptvGroup()
        : '';
      const hasDesiredGroup =
        desiredGroup === 'ALL' ||
        (Boolean(desiredGroup) &&
          parsedChannels.some((c) => c.group === desiredGroup));
      const chosenGroup = hasDesiredGroup
        ? desiredGroup
        : chosenChannel.group || 'ALL';

      setChannels(parsedChannels);
      setPlaylistMeta(meta);
      setSelectedGroup(chosenGroup);
      saveLastIptvGroup(chosenGroup);
      setGroupSearchQuery('');
      setChannelSearchQuery('');
      setShowChannelDrawer(true);
      setListError(null);
      setListErrorNeedsWorker(false);
      setListNotice(notice || null);

      const alreadyPlayingSame =
        currentChannelRef.current &&
        currentChannelRef.current.id === chosenChannel.id &&
        currentChannelRef.current.url === chosenChannel.url;
      if (!alreadyPlayingSame) {
        setCurrentChannel(chosenChannel);
      }
      saveLastIptvChannel(chosenChannel);

      setLoadProgressText('Salvando canais localmente (IndexedDB)...');
      await saveStoredIptvPlaylist({ meta, channels: parsedChannels });
      return true;
    },
    []
  );

  const handleLoadFromUrl = useCallback(
    async (
      rawUrl: string,
      options?: { preserveSelection?: boolean }
    ): Promise<boolean> => {
      const cleaned = rawUrl.trim();
      if (!/^https?:\/\//i.test(cleaned)) {
        setListError(
          'Informe uma URL válida começando com http:// ou https://.'
        );
        setListErrorNeedsWorker(false);
        return false;
      }

      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      setIsLoadingList(true);
      setLoadProgressText('Conectando ao servidor IPTV...');
      setListNotice(null);
      setListError(null);
      setListErrorNeedsWorker(false);

      try {
        // 1. Fast path for Xtream Codes `get.php` playlists (uses player_api.php so huge servers never crash with HTTP 500)
        const xtreamCreds = parseXtreamGetUrl(cleaned);
        if (xtreamCreds) {
          try {
            const includeVod = !liveOnlyMode;
            const xtreamResult = await fetchXtreamChannels(xtreamCreds, {
              includeVod,
              signal: controller.signal,
              onStatus: (msg) => setLoadProgressText(msg),
            });
            if (controller.signal.aborted) return false;
            if (xtreamResult && xtreamResult.channels.length > 0) {
              const hasVod = xtreamResult.vodCount > 0;
              const meta: IptvPlaylistMeta = {
                name: hasVod
                  ? `${xtreamCreds.hostLabel} (TV + Filmes VOD)`
                  : `${xtreamCreds.hostLabel} (TV ao Vivo)`,
                sourceType: 'url',
                sourceUrl: cleaned,
                channelCount: xtreamResult.channels.length,
                updatedAt: Date.now(),
              };
              const notice = hasVod
                ? `Modo rápido Xtream: ${xtreamResult.liveCount.toLocaleString(
                    'pt-BR'
                  )} canais ao vivo + ${xtreamResult.vodCount.toLocaleString(
                    'pt-BR'
                  )} filmes VOD carregados via player_api.php.`
                : `Modo rápido Xtream: ${xtreamResult.liveCount.toLocaleString(
                    'pt-BR'
                  )} canais ao vivo carregados via player_api.php.`;
              return await applyParsedPlaylist(
                xtreamResult.channels,
                meta,
                notice,
                options
              );
            }
          } catch (xtErr) {
            if (controller.signal.aborted) return false;
            if (xtErr instanceof IptvTransportError && xtErr.needsWorker) {
              throw xtErr;
            }
            setLoadProgressText(
              'API Xtream indisponível — baixando lista M3U em modo streaming...'
            );
          }
        }

        // 2. Streaming M3U fetch (with generous 120s timeout, gzip, and optional router-side live filter)
        setLoadProgressText(
          liveOnlyMode
            ? 'Baixando e filtrando canais ao vivo (modo streaming)...'
            : 'Baixando lista M3U completa (modo streaming)...'
        );

        const res = await iptvFetch(cleaned, {
          signal: controller.signal,
          timeoutMs: 120_000,
          upstreamTimeoutSec: 120,
          acceptGzip: true,
          filterLive: liveOnlyMode,
        });
        if (controller.signal.aborted) return false;

        const baseUrl = res.finalUrl || cleaned;
        const parsed = res.response.body
          ? await parseM3uStream(res.response.body, {
              baseUrl,
              liveOnly: liveOnlyMode,
              signal: controller.signal,
              onProgress: (p) => {
                const vodNote =
                  p.skippedVod > 0
                    ? ` · ${p.skippedVod.toLocaleString('pt-BR')} VOD ignorados`
                    : '';
                setLoadProgressText(
                  `Recebido ${formatMb(p.bytesRead)} MB · ${p.channelsFound.toLocaleString(
                    'pt-BR'
                  )} canais${vodNote}...`
                );
              },
            })
          : parseM3uPlaylist(await res.response.text(), {
              baseUrl,
              liveOnly: liveOnlyMode,
            });

        if (controller.signal.aborted) return false;

        const noticeParts: string[] = [];
        if (parsed.skippedVodCount > 0) {
          noticeParts.push(
            `${parsed.skippedVodCount.toLocaleString('pt-BR')} filmes/séries VOD ignorados`
          );
        }
        if (parsed.truncated) {
          noticeParts.push(
            `limitado a ${parsed.channels.length.toLocaleString('pt-BR')} canais para proteger a memória do navegador`
          );
        }

        const meta: IptvPlaylistMeta = {
          name: parsed.isDirectHlsStream
            ? parsed.channels[0]?.name || 'Stream Direto HLS'
            : derivePlaylistNameFromUrl(cleaned),
          sourceType: 'url',
          sourceUrl: cleaned,
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
        };
        return await applyParsedPlaylist(
          parsed.channels,
          meta,
          noticeParts.length > 0 ? noticeParts.join(' · ') : null,
          options
        );
      } catch (err) {
        if (controller.signal.aborted) return false;
        const isTransport = err instanceof IptvTransportError;
        setListError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar a lista M3U da URL informada.'
        );
        setListErrorNeedsWorker(isTransport && err.needsWorker);
        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        setIsLoadingList(false);
        setLoadProgressText(null);
      }
    },
    [applyParsedPlaylist, liveOnlyMode]
  );

  const handleLoadFromUrlRef = useRef(handleLoadFromUrl);
  useEffect(() => {
    handleLoadFromUrlRef.current = handleLoadFromUrl;
  }, [handleLoadFromUrl]);

  // Restore saved playlist, group & last channel from IndexedDB on mount (with auto URL fallback if IDB evicted)
  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      try {
        const stored = await loadStoredIptvPlaylist();
        if (cancelled) return;

        if (stored && stored.channels.length > 0) {
          setPlaylistMeta(stored.meta);
          setChannels(stored.channels);

          const savedSnapshot = loadLastIptvChannel();
          const lastId = savedSnapshot?.id || loadLastIptvChannelId();
          const match =
            findMatchingChannel(stored.channels, lastId, savedSnapshot?.url) ||
            stored.channels[0] ||
            null;

          if (match) {
            const alreadyActive =
              currentChannelRef.current &&
              currentChannelRef.current.id === match.id &&
              currentChannelRef.current.url === match.url;
            if (!alreadyActive) {
              setCurrentChannel(match);
            }
            saveLastIptvChannel(match);
          }

          const savedGroup = loadLastIptvGroup();
          const savedGroupExists =
            savedGroup === 'ALL' ||
            (Boolean(savedGroup) &&
              stored.channels.some((c) => c.group === savedGroup));
          const resolvedGroup = savedGroupExists
            ? savedGroup
            : match?.group || 'ALL';
          setSelectedGroup(resolvedGroup);
          saveLastIptvGroup(resolvedGroup);
          return;
        }

        // IndexedDB had no saved channels (e.g., storage quota eviction); recover from last active URL if available
        const activeSource = loadLastActiveIptvSource();
        if (activeSource?.sourceType === 'url' && activeSource.sourceUrl) {
          await handleLoadFromUrlRef.current(activeSource.sourceUrl, {
            preserveSelection: true,
          });
        }
      } catch {
        // ignore restore errors
      } finally {
        if (!cancelled) {
          setIsRestoringPlaylist(false);
        }
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoadFromFile = useCallback(
    async (file: File): Promise<boolean> => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;

      setIsLoadingList(true);
      setLoadProgressText(`Lendo ${file.name} (${formatMb(file.size)} MB)...`);
      setListNotice(null);
      setListError(null);
      setListErrorNeedsWorker(false);

      try {
        const parsed =
          typeof file.stream === 'function'
            ? await parseM3uStream(file.stream(), {
                liveOnly: liveOnlyMode,
                signal: controller.signal,
                onProgress: (p) => {
                  setLoadProgressText(
                    `Processado ${formatMb(p.bytesRead)} / ${formatMb(
                      file.size
                    )} MB · ${p.channelsFound.toLocaleString('pt-BR')} canais...`
                  );
                },
              })
            : parseM3uPlaylist(await file.text(), {
                liveOnly: liveOnlyMode,
              });

        if (controller.signal.aborted) return false;

        const noticeParts: string[] = [];
        if (parsed.skippedVodCount > 0) {
          noticeParts.push(
            `${parsed.skippedVodCount.toLocaleString('pt-BR')} filmes/séries VOD ignorados`
          );
        }
        if (parsed.truncated) {
          noticeParts.push(
            `limitado a ${parsed.channels.length.toLocaleString('pt-BR')} canais para proteger a memória`
          );
        }

        const meta: IptvPlaylistMeta = {
          name: file.name || 'Arquivo M3U Local',
          sourceType: 'file',
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
        };
        return await applyParsedPlaylist(
          parsed.channels,
          meta,
          noticeParts.length > 0 ? noticeParts.join(' · ') : null
        );
      } catch (err) {
        if (controller.signal.aborted) return false;
        setListError(
          err instanceof Error
            ? err.message
            : 'Falha ao ler o arquivo M3U selecionado.'
        );
        return false;
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        setIsLoadingList(false);
        setLoadProgressText(null);
      }
    },
    [applyParsedPlaylist, liveOnlyMode]
  );

  const handleRefreshUrlPlaylist = useCallback(async () => {
    if (playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl) {
      await handleLoadFromUrl(playlistMeta.sourceUrl, {
        preserveSelection: true,
      });
    }
  }, [handleLoadFromUrl, playlistMeta]);

  const handleClearPlaylist = useCallback(async () => {
    loadAbortRef.current?.abort();
    await clearStoredIptvPlaylist();
    setPlaylistMeta(null);
    setChannels([]);
    setCurrentChannel(null);
    setSelectedGroup('ALL');
    setGroupSearchQuery('');
    setChannelSearchQuery('');
    setListNotice(null);
    setListError(null);
    setListErrorNeedsWorker(false);
  }, []);

  return (
    <div className="youtube-cockpit-grid">
      <IptvPlayerDeck
        currentChannel={currentChannel}
        channelsInGroup={channelsInSelectedGroup}
        selectedGroupLabel={selectedGroupLabel}
        channelIndex={activeChannelIndex}
        totalChannels={channelsInSelectedGroup.length}
        channelSearchQuery={channelSearchQuery}
        showChannelDrawer={showChannelDrawer}
        isViewportMaximized={isViewportMaximized}
        cfWorkerActive={workerActive}
        reconnectNonce={reconnectNonce}
        onChannelSearchChange={setChannelSearchQuery}
        onSelectChannel={handleSelectChannel}
        onToggleChannelDrawer={() => setShowChannelDrawer((v) => !v)}
        onToggleViewportMaximize={handleToggleViewportMaximize}
        onNextChannel={handleNextChannel}
        onPrevChannel={handlePrevChannel}
        onOpenWorkerModal={() => setShowWorkerModal(true)}
      />

      <IptvChannelPanel
        playlistMeta={playlistMeta}
        totalChannelCount={channels.length}
        groups={groups}
        selectedGroup={selectedGroup}
        groupSearchQuery={groupSearchQuery}
        liveOnlyMode={liveOnlyMode}
        isRestoringPlaylist={isRestoringPlaylist}
        isLoadingList={isLoadingList}
        loadProgressText={loadProgressText}
        listNotice={listNotice}
        listError={listError}
        listErrorNeedsWorker={listErrorNeedsWorker}
        defaultUrlInput={defaultUrlInput}
        onToggleLiveOnlyMode={handleToggleLiveOnlyMode}
        onSelectGroup={handleSelectGroup}
        onGroupSearchChange={setGroupSearchQuery}
        onLoadFromUrl={handleLoadFromUrl}
        onLoadFromFile={handleLoadFromFile}
        onCancelLoad={handleCancelLoad}
        onRefreshUrlPlaylist={handleRefreshUrlPlaylist}
        onClearPlaylist={handleClearPlaylist}
        onOpenWorkerModal={() => setShowWorkerModal(true)}
      />

      {/* Shared Stream Worker Gateway Settings Modal */}
      {showWorkerModal && (
        <div
          className="cf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWorkerModal(false);
          }}
        >
          <div className="cf-modal-card">
            <div className="cf-modal-header">
              <div className="cf-modal-title">
                <Cloud size={20} className="cf-modal-icon" />
                <h3>Stream Worker Gateway (IPTV &amp; YouTube)</h3>
              </div>
              <button
                type="button"
                className="cf-modal-close-btn"
                onClick={() => setShowWorkerModal(false)}
              >
                ✕
              </button>
            </div>

            <p className="cf-modal-desc">
              Use o mesmo Worker Python (<code>worker/server.py</code>) para
              contornar bloqueios de CORS e canais <code>http://</code> no
              navegador HTTPS da Tesla via <code>/iptv/proxy</code>.
            </p>

            <div className="cf-modal-form-group">
              <label htmlFor="iptv-worker-url-input">URL do Worker:</label>
              <input
                id="iptv-worker-url-input"
                type="url"
                placeholder="https://seu-roteador.ts.net"
                value={workerUrlInput}
                onChange={(e) => setWorkerUrlInput(e.target.value)}
                className="cf-modal-input"
              />
            </div>

            <div className="cf-modal-form-group">
              <label htmlFor="iptv-worker-token-input">
                <KeyRound
                  size={12}
                  style={{ verticalAlign: 'middle', marginRight: 5 }}
                />
                Token de Acesso (Bearer Auth):
              </label>
              <input
                id="iptv-worker-token-input"
                type="password"
                placeholder="Conteúdo de /opt/etc/tesla-worker/.token"
                value={workerTokenInput}
                onChange={(e) => setWorkerTokenInput(e.target.value)}
                className="cf-modal-input"
                autoComplete="off"
              />
            </div>

            <div className="cf-modal-actions">
              {workerUrlInput.trim() && (
                <button
                  type="button"
                  className="touch-pill-btn"
                  onClick={() => {
                    const link = buildWorkerMagicLink(
                      workerUrlInput,
                      workerTokenInput
                    );
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(link).catch(() => undefined);
                      setCopiedMagicLink(true);
                      window.setTimeout(() => setCopiedMagicLink(false), 2500);
                    }
                  }}
                >
                  {copiedMagicLink ? <Check size={13} /> : <Copy size={13} />}
                  <span>
                    {copiedMagicLink ? 'Link Copiado!' : 'Copiar Link (#)'}
                  </span>
                </button>
              )}

              <button
                type="button"
                className="touch-pill-btn touch-pill-btn--danger"
                onClick={() => {
                  setSavedCloudflareWorkerUrl('');
                  setSavedCloudflareWorkerToken('');
                  setWorkerUrlInput('');
                  setWorkerTokenInput('');
                  setWorkerActive(false);
                  clearIptvTransportHints();
                  setShowWorkerModal(false);
                  setReconnectNonce((n) => n + 1);
                }}
              >
                Remover
              </button>

              <button
                type="button"
                className="touch-pill-btn touch-pill-btn--primary"
                onClick={() => {
                  const cleanedUrl = workerUrlInput.trim().replace(/\/+$/, '');
                  const cleanedToken = workerTokenInput.trim();
                  setSavedCloudflareWorkerUrl(cleanedUrl);
                  setSavedCloudflareWorkerToken(cleanedToken);
                  setWorkerActive(Boolean(cleanedUrl));
                  clearIptvTransportHints();
                  setShowWorkerModal(false);
                  setReconnectNonce((n) => n + 1);
                }}
              >
                Salvar &amp; Reconectar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
