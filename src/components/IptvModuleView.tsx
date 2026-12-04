import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cloud, KeyRound, Copy, Check } from 'lucide-react';
import type { IptvChannel, IptvPlaylistMeta } from '../types/tesla';
import { parseM3uPlaylist } from '../services/iptv/m3uParser';
import {
  clearStoredIptvPlaylist,
  loadLastIptvChannelId,
  loadLastIptvPlaylistUrl,
  loadStoredIptvPlaylist,
  saveLastIptvChannelId,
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
    if (last) return decodeURIComponent(last);
    return parsed.hostname;
  } catch {
    return 'Lista IPTV (URL)';
  }
}

export const IptvModuleView: React.FC<IptvModuleViewProps> = ({
  isViewportMaximized,
  onToggleViewportMaximize,
}) => {
  const [playlistMeta, setPlaylistMeta] = useState<IptvPlaylistMeta | null>(
    null
  );
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [currentChannel, setCurrentChannel] = useState<IptvChannel | null>(
    null
  );
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoadingList, setIsLoadingList] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listErrorNeedsWorker, setListErrorNeedsWorker] =
    useState<boolean>(false);
  const [defaultUrlInput] = useState<string>(() => loadLastIptvPlaylistUrl());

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

  // Restore saved playlist & last channel from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    loadStoredIptvPlaylist()
      .then((stored) => {
        if (cancelled || !stored) return;
        setPlaylistMeta(stored.meta);
        setChannels(stored.channels);
        const lastId = loadLastIptvChannelId();
        const match =
          stored.channels.find((c) => c.id === lastId) ||
          stored.channels[0] ||
          null;
        setCurrentChannel(match);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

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

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((ch) => {
      if (selectedGroup !== 'ALL' && ch.group !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return (
        ch.name.toLowerCase().includes(q) || ch.group.toLowerCase().includes(q)
      );
    });
  }, [channels, searchQuery, selectedGroup]);

  const activeChannelIndex = useMemo(() => {
    if (!currentChannel) return -1;
    return filteredChannels.findIndex((c) => c.id === currentChannel.id);
  }, [currentChannel, filteredChannels]);

  const handleSelectChannel = useCallback((channel: IptvChannel) => {
    setCurrentChannel(channel);
    saveLastIptvChannelId(channel.id);
  }, []);

  const handleNextChannel = useCallback(() => {
    if (filteredChannels.length === 0) return;
    const nextIdx =
      activeChannelIndex >= 0
        ? (activeChannelIndex + 1) % filteredChannels.length
        : 0;
    const nextCh = filteredChannels[nextIdx];
    if (nextCh) handleSelectChannel(nextCh);
  }, [activeChannelIndex, filteredChannels, handleSelectChannel]);

  const handlePrevChannel = useCallback(() => {
    if (filteredChannels.length === 0) return;
    const prevIdx =
      activeChannelIndex >= 0
        ? (activeChannelIndex - 1 + filteredChannels.length) %
          filteredChannels.length
        : filteredChannels.length - 1;
    const prevCh = filteredChannels[prevIdx];
    if (prevCh) handleSelectChannel(prevCh);
  }, [activeChannelIndex, filteredChannels, handleSelectChannel]);

  const applyParsedPlaylist = useCallback(
    async (
      parsedChannels: IptvChannel[],
      meta: IptvPlaylistMeta
    ): Promise<boolean> => {
      if (parsedChannels.length === 0) {
        setListError(
          'Nenhum canal válido (#EXTINF + URL http/https) foi encontrado nesta lista.'
        );
        setListErrorNeedsWorker(false);
        return false;
      }

      setChannels(parsedChannels);
      setPlaylistMeta(meta);
      setSelectedGroup('ALL');
      setSearchQuery('');
      setListError(null);
      setListErrorNeedsWorker(false);

      const first = parsedChannels[0];
      setCurrentChannel(first);
      saveLastIptvChannelId(first.id);

      await saveStoredIptvPlaylist({ meta, channels: parsedChannels });
      return true;
    },
    []
  );

  const handleLoadFromUrl = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      const cleaned = rawUrl.trim();
      if (!/^https?:\/\//i.test(cleaned)) {
        setListError('Informe uma URL válida começando com http:// ou https://.');
        setListErrorNeedsWorker(false);
        return false;
      }

      setIsLoadingList(true);
      setListError(null);
      setListErrorNeedsWorker(false);

      try {
        const res = await iptvFetch(cleaned, { timeoutMs: 20000 });
        const text = await res.response.text();
        const parsed = parseM3uPlaylist(text, {
          baseUrl: res.finalUrl || cleaned,
        });

        const meta: IptvPlaylistMeta = {
          name: parsed.isDirectHlsStream
            ? parsed.channels[0]?.name || 'Stream Direto HLS'
            : derivePlaylistNameFromUrl(cleaned),
          sourceType: 'url',
          sourceUrl: cleaned,
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
        };
        return await applyParsedPlaylist(parsed.channels, meta);
      } catch (err) {
        const isTransport = err instanceof IptvTransportError;
        setListError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar a lista M3U da URL informada.'
        );
        setListErrorNeedsWorker(isTransport && err.needsWorker);
        return false;
      } finally {
        setIsLoadingList(false);
      }
    },
    [applyParsedPlaylist]
  );

  const handleLoadFromFile = useCallback(
    async (file: File): Promise<boolean> => {
      setIsLoadingList(true);
      setListError(null);
      setListErrorNeedsWorker(false);
      try {
        const text = await file.text();
        const parsed = parseM3uPlaylist(text);
        const meta: IptvPlaylistMeta = {
          name: file.name || 'Arquivo M3U Local',
          sourceType: 'file',
          channelCount: parsed.channels.length,
          updatedAt: Date.now(),
        };
        return await applyParsedPlaylist(parsed.channels, meta);
      } catch (err) {
        setListError(
          err instanceof Error
            ? err.message
            : 'Falha ao ler o arquivo M3U selecionado.'
        );
        return false;
      } finally {
        setIsLoadingList(false);
      }
    },
    [applyParsedPlaylist]
  );

  const handleRefreshUrlPlaylist = useCallback(async () => {
    if (playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl) {
      await handleLoadFromUrl(playlistMeta.sourceUrl);
    }
  }, [handleLoadFromUrl, playlistMeta]);

  const handleClearPlaylist = useCallback(async () => {
    await clearStoredIptvPlaylist();
    setPlaylistMeta(null);
    setChannels([]);
    setCurrentChannel(null);
    setSelectedGroup('ALL');
    setSearchQuery('');
    setListError(null);
    setListErrorNeedsWorker(false);
  }, []);

  return (
    <div className="youtube-cockpit-grid">
      <IptvPlayerDeck
        currentChannel={currentChannel}
        channelIndex={activeChannelIndex}
        totalChannels={filteredChannels.length}
        isViewportMaximized={isViewportMaximized}
        cfWorkerActive={workerActive}
        reconnectNonce={reconnectNonce}
        onToggleViewportMaximize={onToggleViewportMaximize}
        onNextChannel={handleNextChannel}
        onPrevChannel={handlePrevChannel}
        onOpenWorkerModal={() => setShowWorkerModal(true)}
      />

      <IptvChannelPanel
        playlistMeta={playlistMeta}
        channels={channels}
        filteredChannels={filteredChannels}
        groups={groups}
        selectedGroup={selectedGroup}
        searchQuery={searchQuery}
        currentChannel={currentChannel}
        isLoadingList={isLoadingList}
        listError={listError}
        listErrorNeedsWorker={listErrorNeedsWorker}
        defaultUrlInput={defaultUrlInput}
        onSelectGroup={setSelectedGroup}
        onSearchChange={setSearchQuery}
        onSelectChannel={handleSelectChannel}
        onLoadFromUrl={handleLoadFromUrl}
        onLoadFromFile={handleLoadFromFile}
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
