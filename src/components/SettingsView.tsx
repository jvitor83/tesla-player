import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Globe,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { CloudConfig, GoogleUserProfile } from '../types/tesla';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  RichText,
  getLanguageOption,
  resolveSupportedLanguage,
  useI18n,
} from '../i18n';
import { readDisclaimerAcceptance } from '../services/disclaimerStorage';
import { DisclaimerModal } from './DisclaimerModal';
import { WorkerSettingsModal } from './WorkerSettingsModal';

interface SettingsViewProps {
  userProfile: GoogleUserProfile | null;
  cloudConfig: CloudConfig;
  workerUrl: string;
  hasWorkerToken: boolean;
  isWorkerModalOpen: boolean;
  onOpenWorkerModal: () => void;
  onCloseWorkerModal: () => void;
  onWorkerConfigChanged: () => void;
  onOpenCloudConfig: () => void;
  onReturnToPlayer: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  userProfile,
  cloudConfig,
  workerUrl,
  hasWorkerToken,
  isWorkerModalOpen,
  onOpenWorkerModal,
  onCloseWorkerModal,
  onWorkerConfigChanged,
  onOpenCloudConfig,
  onReturnToPlayer,
}) => {
  const {
    language,
    languageSource,
    googleLocale,
    setLanguage,
    applyGoogleAccountLocale,
    resetToDefaultLanguage,
    t,
  } = useI18n();

  const [showDisclaimerPreview, setShowDisclaimerPreview] = useState(false);
  const workerActive = Boolean(workerUrl);

  const detectedGoogleLocale = userProfile?.locale || googleLocale || null;
  const mappedGoogleLang = resolveSupportedLanguage(detectedGoogleLocale);
  const mappedGoogleOption = mappedGoogleLang
    ? getLanguageOption(mappedGoogleLang)
    : null;

  const disclaimerRecord = useMemo(() => readDisclaimerAcceptance(), []);
  const acceptedDateLabel = useMemo(() => {
    if (!disclaimerRecord?.acceptedAtIso) return null;
    try {
      return new Date(disclaimerRecord.acceptedAtIso).toLocaleString(language);
    } catch {
      return disclaimerRecord.acceptedAtIso;
    }
  }, [disclaimerRecord, language]);

  const currentSourceDescription = useMemo(() => {
    if (languageSource === 'google' && detectedGoogleLocale) {
      return t('settings.language.sourceGoogle', {
        locale: detectedGoogleLocale,
      });
    }
    if (languageSource === 'manual') {
      return t('settings.language.sourceManual');
    }
    return t('settings.language.sourceDefault');
  }, [languageSource, detectedGoogleLocale, t]);

  const googleStatusText = useMemo(() => {
    if (!userProfile) {
      return t('settings.language.googleSignedOut');
    }
    if (detectedGoogleLocale && mappedGoogleOption) {
      return t('settings.language.googleSignedInWithLocale', {
        name: userProfile.name,
        locale: detectedGoogleLocale,
        mapped: mappedGoogleOption.nativeName,
      });
    }
    if (detectedGoogleLocale) {
      return t('settings.language.googleSignedInUnsupportedLocale', {
        name: userProfile.name,
        locale: detectedGoogleLocale,
      });
    }
    return t('settings.language.googleSignedInNoLocale', {
      name: userProfile.name,
    });
  }, [userProfile, detectedGoogleLocale, mappedGoogleOption, t]);

  return (
    <section
      id="settings-view"
      className="settings-view"
      aria-label={t('settings.ariaLabel')}
    >
      <div className="settings-view__inner">
        {/* Header */}
        <div className="settings-view__header">
          <div>
            <span className="section-eyebrow">{t('settings.eyebrow')}</span>
            <h1>{t('settings.title')}</h1>
            <p>{t('settings.subtitle')}</p>
          </div>
          <button
            id="btn-settings-return"
            type="button"
            className="settings-btn"
            onClick={onReturnToPlayer}
          >
            <ArrowLeft size={16} />
            <span>{t('settings.backToPlayer')}</span>
          </button>
        </div>

        {/* Language Configuration Card */}
        <div className="settings-card" id="settings-language-card">
          <div className="settings-card__header">
            <div className="settings-card__icon">
              <Globe size={20} />
            </div>
            <div>
              <h2>{t('settings.language.title')}</h2>
              <span>{t('settings.language.subtitle')}</span>
            </div>
          </div>

          <div
            className="settings-lang-grid"
            role="radiogroup"
            aria-label={t('settings.language.title')}
          >
            {SUPPORTED_LANGUAGES.map((opt) => {
              const isSelected = language === opt.code;
              return (
                <button
                  key={opt.code}
                  id={`btn-lang-${opt.code}`}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`settings-lang-option ${
                    isSelected ? 'settings-lang-option--active' : ''
                  }`}
                  onClick={() => setLanguage(opt.code)}
                >
                  <div className="settings-lang-option__meta">
                    <span className="settings-lang-option__name">
                      {opt.nativeName}
                      <span className="settings-lang-badge">
                        {opt.shortLabel}
                      </span>
                      {opt.code === DEFAULT_LANGUAGE && (
                        <span className="settings-lang-badge">
                          {t('app.defaultBadge')}
                        </span>
                      )}
                    </span>
                    <span className="settings-lang-option__sub">
                      {opt.englishName} · {opt.htmlLang}
                    </span>
                  </div>
                  <span className="settings-lang-option__check" aria-hidden="true">
                    <Check size={15} />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="settings-info-box">
            <div className="settings-info-box__text">
              <div>
                <strong>{t('settings.language.currentSourceLabel')}</strong>{' '}
                {currentSourceDescription}
              </div>
              <div>
                <RichText text={googleStatusText} />
              </div>
            </div>

            <div className="settings-actions">
              {userProfile &&
                mappedGoogleOption &&
                (language !== mappedGoogleOption.code ||
                  languageSource !== 'google') && (
                  <button
                    id="btn-sync-google-language"
                    type="button"
                    className="settings-btn settings-btn--primary"
                    onClick={() =>
                      applyGoogleAccountLocale(detectedGoogleLocale, {
                        force: true,
                      })
                    }
                  >
                    <RefreshCw size={15} />
                    <span>
                      {t('settings.language.useGoogleBtn', {
                        language: mappedGoogleOption.nativeName,
                      })}
                    </span>
                  </button>
                )}

              {(language !== DEFAULT_LANGUAGE ||
                languageSource === 'manual') && (
                <button
                  id="btn-reset-default-language"
                  type="button"
                  className="settings-btn"
                  onClick={resetToDefaultLanguage}
                >
                  <RotateCcw size={15} />
                  <span>{t('settings.language.resetDefaultBtn')}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Stream Worker Gateway (YouTube & IPTV) Card */}
        <div className="settings-card" id="settings-worker-card">
          <div className="settings-card__header">
            <div
              className={`settings-card__icon ${
                workerActive ? 'settings-card__icon--active' : ''
              }`}
            >
              <Cloud size={20} />
            </div>
            <div>
              <h2>{t('settings.worker.title')}</h2>
              <span>{t('settings.worker.subtitle')}</span>
            </div>
          </div>

          <div className="settings-info-box">
            <div className="settings-info-box__text">
              <div>
                <RichText
                  text={
                    workerActive
                      ? t('settings.worker.statusActive', { url: workerUrl })
                      : t('settings.worker.statusMissing')
                  }
                />
              </div>
              {workerActive && (
                <div>
                  <RichText
                    text={
                      hasWorkerToken
                        ? t('settings.worker.tokenConfigured')
                        : t('settings.worker.tokenNotSet')
                    }
                  />
                </div>
              )}
            </div>
            <button
              id="btn-settings-open-worker"
              type="button"
              className={`settings-btn ${
                workerActive ? 'settings-btn--active' : ''
              }`}
              onClick={onOpenWorkerModal}
              title={t('yt.player.workerTitle')}
            >
              <Cloud size={15} />
              <span>
                {workerActive
                  ? t('yt.player.workerActive')
                  : t('yt.player.workerInactive')}
              </span>
            </button>
          </div>
        </div>

        {/* Google Cloud & OAuth Shortcut Card */}
        <div className="settings-card">
          <div className="settings-card__header">
            <div className="settings-card__icon">
              <Cloud size={20} />
            </div>
            <div>
              <h2>{t('settings.cloud.title')}</h2>
              <span>{t('settings.cloud.subtitle')}</span>
            </div>
          </div>

          <div className="settings-info-box">
            <div className="settings-info-box__text">
              <div>
                <RichText
                  text={
                    userProfile
                      ? t('settings.cloud.statusConnected', {
                          name: userProfile.name,
                        })
                      : cloudConfig.googleClientId
                      ? t('settings.cloud.statusConfigured')
                      : t('settings.cloud.statusMissing')
                  }
                />
              </div>
            </div>
            <button
              id="btn-settings-open-cloud"
              type="button"
              className="settings-btn"
              onClick={onOpenCloudConfig}
            >
              <Cloud size={15} />
              <span>{t('settings.cloud.openBtn')}</span>
            </button>
          </div>
        </div>

        {/* Legal Disclaimer Acceptance Record Card */}
        <div className="settings-card">
          <div className="settings-card__header">
            <div className="settings-card__icon settings-card__icon--amber">
              <ShieldAlert size={20} />
            </div>
            <div>
              <h2>{t('settings.legal.title')}</h2>
              <span>{t('settings.legal.subtitle')}</span>
            </div>
          </div>

          <div className="settings-info-box">
            <div className="settings-info-box__text">
              <div>
                <RichText
                  text={
                    disclaimerRecord && acceptedDateLabel
                      ? t('settings.legal.acceptedAt', {
                          date: acceptedDateLabel,
                          version: disclaimerRecord.version,
                          language:
                            disclaimerRecord.appLanguage ||
                            disclaimerRecord.language ||
                            DEFAULT_LANGUAGE,
                        })
                      : t('settings.legal.notAccepted')
                  }
                />
              </div>
            </div>
            <button
              id="btn-settings-read-disclaimer"
              type="button"
              className="settings-btn"
              onClick={() => setShowDisclaimerPreview(true)}
            >
              <ShieldAlert size={15} />
              <span>{t('settings.legal.readBtn')}</span>
            </button>
          </div>
        </div>
      </div>

      {isWorkerModalOpen && (
        <WorkerSettingsModal
          onClose={onCloseWorkerModal}
          onConfigChanged={onWorkerConfigChanged}
        />
      )}

      {showDisclaimerPreview && (
        <DisclaimerModal
          readOnly
          onAccepted={() => setShowDisclaimerPreview(false)}
        />
      )}
    </section>
  );
};
