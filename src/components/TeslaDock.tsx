import React from 'react';
import { PlayCircle, Tv, TriangleAlert } from 'lucide-react';
import type { ModuleId } from '../types/tesla';
import {
  DISCLAIMER_DOCK_TEXT,
  DISCLAIMER_DOCK_TOOLTIP,
} from '../services/disclaimerStorage';

interface TeslaDockProps {
  activeModule: ModuleId;
  onSelectModule: (module: ModuleId) => void;
}

export const TeslaDock: React.FC<TeslaDockProps> = ({
  activeModule,
  onSelectModule,
}) => {
  return (
    <aside
      id="tesla-left-dock"
      className="tesla-dock"
      aria-label="Menu Lateral Fixo (Dock Automotivo)"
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
          <span className="tesla-dock__label">YouTube</span>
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
          <span className="tesla-dock__label">IPTV</span>
        </button>
      </nav>

      {/* Legal notice: driving while watching */}
      <div
        id="dock-disclaimer"
        className="tesla-dock__disclaimer"
        role="note"
        title={DISCLAIMER_DOCK_TOOLTIP}
      >
        <TriangleAlert size={16} />
        <span>{DISCLAIMER_DOCK_TEXT}</span>
      </div>
    </aside>
  );
};
