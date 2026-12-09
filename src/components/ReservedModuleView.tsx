import React, { useState } from 'react';
import {
  Server,
  Gamepad2,
  Radio,
  ArrowLeft,
  Sparkles,
  CheckCircle2,
  Cpu,
  Layers,
  MapPin,
} from 'lucide-react';
import type { ReservedModuleSpec } from '../types/tesla';
import { RESERVED_MODULES } from '../data/mockYoutubeData';
import { useI18n } from '../i18n';

interface ReservedModuleViewProps {
  onReturnToYoutube: () => void;
  onOpenRoadmap: () => void;
}

export const ReservedModuleView: React.FC<ReservedModuleViewProps> = ({
  onReturnToYoutube,
  onOpenRoadmap,
}) => {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<'plex' | 'games' | 'radio'>('plex');
  const spec: ReservedModuleSpec = RESERVED_MODULES[selectedId];

  const moduleOptions: Array<{
    id: 'plex' | 'games' | 'radio';
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'plex', label: t('reserved.tab.plex'), icon: <Server size={20} /> },
    { id: 'games', label: t('reserved.tab.games'), icon: <Gamepad2 size={20} /> },
    { id: 'radio', label: t('reserved.tab.radio'), icon: <Radio size={20} /> },
  ];

  const renderIcon = () => {
    switch (selectedId) {
      case 'plex':
        return <Server size={40} />;
      case 'games':
        return <Gamepad2 size={40} />;
      case 'radio':
        return <Radio size={40} />;
    }
  };

  return (
    <section
      id="reserved-module-more-soon"
      className="reserved-module-view"
      aria-label={t('reserved.ariaLabel')}
    >
      <div className="reserved-module-view__card">
        <div className="yt-library-toggles">
          {moduleOptions.map((opt) => (
            <button
              key={opt.id}
              id={`btn-soon-${opt.id}`}
              type="button"
              className={`touch-pill-btn ${
                selectedId === opt.id ? 'touch-pill-btn--primary' : ''
              }`}
              onClick={() => setSelectedId(opt.id)}
            >
              {opt.icon}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>

        <div className="reserved-module-view__header">
          <div className="reserved-module-view__icon-box">{renderIcon()}</div>
          <div className="reserved-module-view__titles">
            <div className="reserved-module-view__badges">
              <span className="soon-pill">
                <Sparkles size={15} />
                {spec.badge}
              </span>
              <span className="phase-pill">
                <MapPin size={14} />
                {spec.etaPhase}
              </span>
            </div>
            <h1>{spec.title}</h1>
            <p className="reserved-module-view__subtitle">{spec.subtitle}</p>
          </div>
        </div>

        <p className="reserved-module-view__description">{spec.description}</p>

        <div className="reserved-module-view__grid">
          <div className="reserved-module-view__panel">
            <h3>
              <Layers size={18} />
              <span>{t('reserved.plannedFeatures')}</span>
            </h3>
            <ul className="reserved-module-view__feature-list">
              {spec.plannedFeatures.map((feature, index) => (
                <li key={index}>
                  <CheckCircle2 size={18} className="text-accent-blue" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="reserved-module-view__panel">
            <h3>
              <Cpu size={18} />
              <span>{t('reserved.protocols')}</span>
            </h3>
            <div className="protocol-chips">
              {spec.protocols.map((proto) => (
                <span key={proto} className="protocol-chip">
                  {proto}
                </span>
              ))}
            </div>
            <div className="hardware-callout">
              <strong>{t('reserved.hardwareReq')}</strong>
              <p>{spec.hardwareRequirement}</p>
            </div>
          </div>
        </div>

        <div className="reserved-module-view__actions">
          <button
            id="btn-reserved-back-youtube"
            type="button"
            className="tesla-btn tesla-btn--primary"
            onClick={onReturnToYoutube}
          >
            <ArrowLeft size={20} />
            <span>{t('reserved.backToYoutube')}</span>
          </button>

          <button
            id="btn-reserved-open-roadmap"
            type="button"
            className="tesla-btn tesla-btn--secondary"
            onClick={onOpenRoadmap}
          >
            <span>{t('reserved.cloudConfig')}</span>
          </button>
        </div>
      </div>
    </section>
  );
};
