import React from 'react';
import { PlayCircle, Tv, TriangleAlert, Settings } from 'lucide-react';
import type { ModuleId } from '../types/tesla';
import { useI18n } from '../i18n';

interface TeslaDockProps {
  activeModule: ModuleId;
  onSelectModule: (module: ModuleId) => void;
}

export const TeslaDock: React.FC<TeslaDockProps> = ({
  activeModule,
  onSelectModule,
}) => {
  const { t } = useI18n();

  return (
    <aside
      id="tesla-left-dock"
      className="tesla-dock"
      aria-label={t('dock.ariaLabel')}
    >
      {/* Brand Emblem */}
      <div className="tesla-dock__brand">
        <div className="tesla-dock__logo" title="Tesla Play Center">
          <span className="tesla-dock__logo-mark">T</span>
        </div>
        <div className="tesla-dock__brand-text">
          <strong>PLAY</strong>
          <span>CENTER</span>
        </div>
      </div>

      {/* Primary Modules Navigation */}
      <nav className="tesla-dock__nav">
        <button
          id="dock-nav-youtube"
          type="button"
          className={`tesla-dock__item ${
            activeModule === 'youtube' ? 'tesla-dock__item--active' : ''
          }`}
          onClick={() => onSelectModule('youtube')}
          aria-current={activeModule === 'youtube' ? 'page' : undefined}
        >
          <div className="tesla-dock__icon-wrap">
            <PlayCircle size={26} />
          </div>
          <span className="tesla-dock__label">{t('dock.youtube')}</span>
        </button>

        <button
          id="dock-nav-iptv"
          type="button"
          className={`tesla-dock__item ${
            activeModule === 'iptv' ? 'tesla-dock__item--active' : ''
          }`}
          onClick={() => onSelectModule('iptv')}
          aria-current={activeModule === 'iptv' ? 'page' : undefined}
        >
          <div className="tesla-dock__icon-wrap">
            <Tv size={25} />
          </div>
          <span className="tesla-dock__label">{t('dock.iptv')}</span>
        </button>
      </nav>

      {/* Bottom section: highlighted legal disclaimer + configuration section below it */}
      <div className="tesla-dock__bottom">
        {/* Legal notice: driving while watching */}
        <div
          id="dock-disclaimer"
          className="tesla-dock__disclaimer"
          role="note"
          title={t('dock.disclaimerTooltip')}
        >
          <TriangleAlert size={16} />
          <span>{t('dock.disclaimerText')}</span>
        </div>

        {/* Configuration section below the disclaimer */}
        <div id="dock-config-section" className="tesla-dock__config">
          <button
            id="dock-nav-settings"
            type="button"
            className={`tesla-dock__item tesla-dock__config-btn ${
              activeModule === 'settings' ? 'tesla-dock__item--active' : ''
            }`}
            onClick={() => onSelectModule('settings')}
            aria-current={activeModule === 'settings' ? 'page' : undefined}
            title={t('dock.settingsTooltip')}
          >
            <div className="tesla-dock__icon-wrap">
              <Settings size={22} />
            </div>
            <span className="tesla-dock__label">{t('dock.settings')}</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
