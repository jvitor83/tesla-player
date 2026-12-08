import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Link2,
  RefreshCw,
  Trash2,
  Tv,
  Film,
  X,
  FolderPlus,
  Cloud,
  AlertCircle,
  CheckCircle2,
  Layers,
  ChevronRight,
} from 'lucide-react';
import type { IptvContentType, IptvPlaylistMeta } from '../types/tesla';

interface IptvChannelPanelProps {
  playlistMeta: IptvPlaylistMeta | null;
  totalChannelCount: number;
  liveCount: number;
  vodCount: number;
  contentTab: IptvContentType;
  groups: Array<{ name: string; count: number }>;
  selectedGroup: string;
  groupSearchQuery: string;
  isRestoringPlaylist: boolean;
  isLoadingList: boolean;
  loadProgressText: string | null;
  listNotice: string | null;
  listError: string | null;
  listErrorNeedsWorker: boolean;
  defaultUrlInput: string;
  onSelectContentTab: (tab: IptvContentType) => void;
  onSelectGroup: (group: string) => void;
  onGroupSearchChange: (q: string) => void;
  onLoadFromUrl: (url: string) => Promise<boolean>;
  onLoadFromFile: (file: File) => Promise<boolean>;
  onCancelLoad: () => void;
  onRefreshUrlPlaylist: () => Promise<void>;
  onClearPlaylist: () => Promise<void>;
  onOpenWorkerModal: () => void;
}

const GROUPS_PAGE_SIZE = 150;

export const IptvChannelPanel: React.FC<IptvChannelPanelProps> = ({
  playlistMeta,
  totalChannelCount,
  liveCount,
  vodCount,
  contentTab,
  groups,
  selectedGroup,
  groupSearchQuery,
  isRestoringPlaylist,
  isLoadingList,
  loadProgressText,
  listNotice,
  listError,
  listErrorNeedsWorker,
  defaultUrlInput,
  onSelectContentTab,
  onSelectGroup,
  onGroupSearchChange,
  onLoadFromUrl,
  onLoadFromFile,
  onCancelLoad,
  onRefreshUrlPlaylist,
  onClearPlaylist,
  onOpenWorkerModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState<string>(defaultUrlInput);
  const [showLoaderBox, setShowLoaderBox] = useState<boolean>(false);
  const paginationKey = `${contentTab}\0${groupSearchQuery}`;
  const [groupPagination, setGroupPagination] = useState<{
    key: string;
    count: number;
  }>({ key: paginationKey, count: GROUPS_PAGE_SIZE });
  const visibleGroupsCount =
    groupPagination.key === paginationKey
      ? groupPagination.count
      : GROUPS_PAGE_SIZE;

  const isVodTab = contentTab === 'vod';
  const activeTabItemCount = isVodTab ? vodCount : liveCount;

  const isLoaderVisible =
    showLoaderBox || (totalChannelCount === 0 && !isRestoringPlaylist);

  const filteredGroups = useMemo(() => {
    const q = groupSearchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, groupSearchQuery]);

  const visibleGroups = useMemo(
    () => filteredGroups.slice(0, visibleGroupsCount),
    [filteredGroups, visibleGroupsCount]
  );

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    const ok = await onLoadFromUrl(trimmed);
    if (ok) {
      setShowLoaderBox(false);
      setGroupPagination({ key: paginationKey, count: GROUPS_PAGE_SIZE });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ok = await onLoadFromFile(file);
    if (ok) {
      setShowLoaderBox(false);
      setGroupPagination({ key: paginationKey, count: GROUPS_PAGE_SIZE });
    }
  };

  const handleGroupSearch = (val: string) => {
    onGroupSearchChange(val);
  };

  return (
    <section
      id="tesla-iptv-groups-panel"
      className="iptv-panel"
      aria-label="Agrupamentos IPTV"
    >
      {/* Top Header Bar */}
      <header className="iptv-panel__header">
        <div className="iptv-panel__heading">
          <div className="iptv-panel__title-row">
            {isVodTab ? (
              <Film size={18} className="iptv-panel__title-icon" />
            ) : (
              <Tv size={18} className="iptv-panel__title-icon" />
            )}
            <h1>{isVodTab ? 'IPTV · VOD' : 'IPTV · Canais'}</h1>
            {playlistMeta && (
              <span className="iptv-panel__count-badge">
                {groups.length.toLocaleString('pt-BR')} grupos ·{' '}
                {activeTabItemCount.toLocaleString('pt-BR')}{' '}
                {isVodTab
                  ? activeTabItemCount === 1
                    ? 'VOD'
                    : 'VODs'
                  : activeTabItemCount === 1
                  ? 'canal'
                  : 'canais'}
              </span>
            )}
          </div>
          {playlistMeta && (
            <p
              className="iptv-panel__subtitle"
              title={playlistMeta.sourceUrl || playlistMeta.name}
            >
              {playlistMeta.name}
            </p>
          )}
        </div>

        <div className="iptv-panel__header-actions">
          <button
            id="btn-iptv-toggle-loader"
            type="button"
            className={`touch-pill-btn ${
              isLoaderVisible ? 'touch-pill-btn--primary' : ''
            }`}
            onClick={() => setShowLoaderBox((v) => !v)}
          >
            <FolderPlus size={14} />
            <span>Carregar Lista</span>
          </button>

          {playlistMeta?.sourceType === 'url' && playlistMeta.sourceUrl && (
            <button
              id="btn-iptv-refresh-list"
              type="button"
              className="touch-pill-btn"
              disabled={isLoadingList}
              onClick={() => void onRefreshUrlPlaylist()}
              title="Recarregar lista da URL"
            >
              <RefreshCw
                size={14}
                className={isLoadingList ? 'spin-icon' : ''}
              />
            </button>
          )}

          {totalChannelCount > 0 && (
            <button
              id="btn-iptv-clear-list"
              type="button"
              className="touch-pill-btn touch-pill-btn--danger"
              onClick={() => {
                void onClearPlaylist();
                setShowLoaderBox(true);
              }}
              title="Remover lista salva"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </header>

      {/* Primary Canais / VOD Segmented Tabs */}
      {totalChannelCount > 0 && (
        <div
          id="iptv-content-tabs"
          className="iptv-content-tabs"
          role="tablist"
          aria-label="Separar Canais ao Vivo e VOD"
        >
          <button
            id="btn-iptv-tab-live"
            type="button"
            role="tab"
            aria-selected={!isVodTab}
            className={`iptv-content-tab ${
              !isVodTab ? 'iptv-content-tab--active' : ''
            }`}
            onClick={() => onSelectContentTab('live')}
          >
            <Tv size={15} />
            <span>Canais</span>
            <span className="iptv-content-tab__count">
              {liveCount.toLocaleString('pt-BR')}
            </span>
          </button>

          <button
            id="btn-iptv-tab-vod"
            type="button"
            role="tab"
            aria-selected={isVodTab}
            className={`iptv-content-tab ${
              isVodTab ? 'iptv-content-tab--active' : ''
            }`}
            onClick={() => onSelectContentTab('vod')}
          >
            <Film size={15} />
            <span>VOD</span>
            <span className="iptv-content-tab__count">
              {vodCount.toLocaleString('pt-BR')}
            </span>
          </button>
        </div>
      )}

      {/* Collapsible Playlist Loader (URL or Local File) */}
      {isLoaderVisible && (
        <div className="iptv-loader-card">
          <form
            className="iptv-loader-card__url-form"
            onSubmit={handleUrlSubmit}
          >
            <div className="iptv-loader-card__input-wrap">
              <Link2 size={15} className="iptv-loader-card__input-icon" />
              <input
                id="iptv-m3u-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Cole a URL M3U/M3U8 ou link Xtream get.php"
                className="iptv-loader-card__input"
                disabled={isLoadingList}
              />
              {urlInput && !isLoadingList && (
                <button
                  type="button"
                  className="iptv-loader-card__clear-input"
                  onClick={() => setUrlInput('')}
                  aria-label="Limpar URL"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            {isLoadingList ? (
              <button
                id="btn-iptv-cancel-load"
                type="button"
                className="touch-pill-btn touch-pill-btn--danger iptv-loader-card__submit"
                onClick={onCancelLoad}
              >
                <X size={14} />
                <span>Cancelar</span>
              </button>
            ) : (
              <button
                id="btn-iptv-load-url"
                type="submit"
                className="touch-pill-btn touch-pill-btn--primary iptv-loader-card__submit"
                disabled={!urlInput.trim()}
              >
                <span>Carregar URL</span>
              </button>
            )}
          </form>

          <div className="iptv-loader-card__file-row">
            <input
              ref={fileInputRef}
              id="iptv-m3u-file-input"
              type="file"
              accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              id="btn-iptv-upload-file"
              type="button"
              className="touch-pill-btn iptv-loader-card__upload-btn"
              disabled={isLoadingList}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>Enviar arquivo .m3u / .m3u8</span>
            </button>
          </div>

          {isLoadingList && loadProgressText && (
            <div className="iptv-loader-card__progress">
              <RefreshCw size={14} className="spin-icon" />
              <span>{loadProgressText}</span>
            </div>
          )}

          {listError && (
            <div className="iptv-loader-card__error">
              <AlertCircle size={16} />
              <div className="iptv-loader-card__error-text">{listError}</div>
              {listErrorNeedsWorker && (
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={onOpenWorkerModal}
                >
                  <Cloud size={13} />
                  <span>Configurar Worker</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Optional info banner */}
      {listNotice && totalChannelCount > 0 && (
        <div className="iptv-notice-banner">
          <CheckCircle2 size={14} />
          <span>{listNotice}</span>
        </div>
      )}

      {/* Search Groups Bar */}
      {activeTabItemCount > 0 && (
        <div className="iptv-filters">
          <div className="iptv-search-bar">
            <Search size={15} className="iptv-search-bar__icon" />
            <input
              id="iptv-group-search"
              type="text"
              value={groupSearchQuery}
              onChange={(e) => handleGroupSearch(e.target.value)}
              placeholder={`Buscar entre ${groups.length.toLocaleString(
                'pt-BR'
              )} categorias de ${isVodTab ? 'VOD' : 'canais'}...`}
              className="iptv-search-bar__input"
            />
            {groupSearchQuery && (
              <button
                type="button"
                className="iptv-search-bar__clear"
                onClick={() => handleGroupSearch('')}
                aria-label="Limpar busca de agrupamento"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Groups Grid (Right Side) */}
      <div
        className="iptv-groups-scroll"
        role="tablist"
        aria-label={isVodTab ? 'Categorias de VOD' : 'Agrupamentos de Canais'}
      >
        {totalChannelCount === 0 && isRestoringPlaylist ? (
          <div className="iptv-empty-state">
            <RefreshCw size={28} className="spin-icon" />
            <h3>Restaurando última lista IPTV...</h3>
            <p>
              {loadProgressText ||
                'Carregando agrupamentos e canais salvos localmente.'}
            </p>
          </div>
        ) : totalChannelCount === 0 ? (
          <div className="iptv-empty-state">
            <Tv size={36} />
            <h3>Carregue sua lista IPTV</h3>
            <p>
              Cole a URL da sua lista <code>.m3u</code> / <code>get.php</code>{' '}
              ou envie um arquivo acima. Os agrupamentos aparecem separados em{' '}
              <strong>Canais</strong> e <strong>VOD</strong> aqui, e os itens do
              grupo selecionado aparecem abaixo do player à esquerda.
            </p>
          </div>
        ) : activeTabItemCount === 0 ? (
          <div className="iptv-empty-state">
            {isVodTab ? <Film size={32} /> : <Tv size={32} />}
            <h3>
              {isVodTab
                ? 'Nenhum VOD nesta lista'
                : 'Nenhum canal ao vivo nesta lista'}
            </h3>
            <p>
              {isVodTab
                ? 'Esta lista contém apenas canais ao vivo. Alterne para a aba Canais acima para assisti-los.'
                : 'Esta lista contém apenas itens VOD (filmes/séries). Alterne para a aba VOD acima para acessá-los.'}
            </p>
          </div>
        ) : filteredGroups.length === 0 && groupSearchQuery.trim() ? (
          <div className="iptv-empty-state">
            <Search size={28} />
            <h3>Nenhum agrupamento encontrado</h3>
            <p>
              Tente outro termo de busca ou limpe o filtro para ver todas as{' '}
              {groups.length.toLocaleString('pt-BR')} categorias de{' '}
              {isVodTab ? 'VOD' : 'canais'}.
            </p>
          </div>
        ) : (
          <>
            <div className="iptv-groups-grid">
              {!groupSearchQuery.trim() && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedGroup === 'ALL'}
                  className={`iptv-group-card ${
                    selectedGroup === 'ALL' ? 'iptv-group-card--active' : ''
                  }`}
                  onClick={() => onSelectGroup('ALL')}
                >
                  <div className="iptv-group-card__icon">
                    <Layers size={18} />
                  </div>
                  <div className="iptv-group-card__info">
                    <strong className="iptv-group-card__name">
                      {isVodTab ? 'Todos os VODs' : 'Todos os Canais'}
                    </strong>
                    <span className="iptv-group-card__count">
                      {activeTabItemCount.toLocaleString('pt-BR')}{' '}
                      {isVodTab
                        ? activeTabItemCount === 1
                          ? 'VOD'
                          : 'VODs'
                        : activeTabItemCount === 1
                        ? 'canal'
                        : 'canais'}
                    </span>
                  </div>
                  <ChevronRight size={16} className="iptv-group-card__chevron" />
                </button>
              )}

              {visibleGroups.map((grp) => {
                const active = selectedGroup === grp.name;
                return (
                  <button
                    key={grp.name}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`iptv-group-card ${
                      active ? 'iptv-group-card--active' : ''
                    }`}
                    onClick={() => onSelectGroup(grp.name)}
                    title={grp.name}
                  >
                    <div className="iptv-group-card__icon">
                      {isVodTab ? <Film size={17} /> : <Tv size={17} />}
                    </div>
                    <div className="iptv-group-card__info">
                      <strong className="iptv-group-card__name">
                        {grp.name}
                      </strong>
                      <span className="iptv-group-card__count">
                        {grp.count.toLocaleString('pt-BR')}{' '}
                        {isVodTab
                          ? grp.count === 1
                            ? 'VOD'
                            : 'VODs'
                          : grp.count === 1
                          ? 'canal'
                          : 'canais'}
                      </span>
                    </div>
                    <ChevronRight
                      size={16}
                      className="iptv-group-card__chevron"
                    />
                  </button>
                );
              })}
            </div>

            {visibleGroupsCount < filteredGroups.length && (
              <div className="iptv-load-more">
                <button
                  type="button"
                  className="touch-pill-btn touch-pill-btn--primary"
                  onClick={() =>
                    setGroupPagination({
                      key: paginationKey,
                      count: visibleGroupsCount + GROUPS_PAGE_SIZE,
                    })
                  }
                >
                  Mostrar mais agrupamentos (
                  {visibleGroupsCount.toLocaleString('pt-BR')} de{' '}
                  {filteredGroups.length.toLocaleString('pt-BR')})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
