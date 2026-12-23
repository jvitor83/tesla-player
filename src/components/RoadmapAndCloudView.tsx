import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  KeyRound,
  CheckCircle2,
  Circle,
  Copy,
  Check,
  Shield,
  LogIn,
  LogOut,
  RotateCcw,
  ExternalLink,
  BookOpen,
  AlertTriangle,
  Info,
  ZoomIn,
  X,
  QrCode,
} from 'lucide-react';
import type { CloudConfig, GoogleUserProfile } from '../types/tesla';
import { YOUTUBE_READONLY_SCOPE } from '../services/youtubeApi';
import { isPairingSupported } from '../services/workerPairing';
import { OauthQrPairingPanel } from './OauthQrPairingPanel';
import { RichText, useI18n } from '../i18n';
import step01ProjectSvg from '../assets/google-cloud/step-01-project.svg?raw';
import step02EnableApiSvg from '../assets/google-cloud/step-02-enable-api.svg?raw';
import step03AuthPlatformSvg from '../assets/google-cloud/step-03-auth-platform.svg?raw';
import step04ScopesAudienceSvg from '../assets/google-cloud/step-04-scopes-audience.svg?raw';
import step05OauthClientSvg from '../assets/google-cloud/step-05-oauth-client.svg?raw';
import step06ApiKeySvg from '../assets/google-cloud/step-06-api-key.svg?raw';

const svgToDataUrl = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const STEP_IMAGES = {
  step01: svgToDataUrl(step01ProjectSvg),
  step02: svgToDataUrl(step02EnableApiSvg),
  step03: svgToDataUrl(step03AuthPlatformSvg),
  step04: svgToDataUrl(step04ScopesAudienceSvg),
  step05: svgToDataUrl(step05OauthClientSvg),
  step06: svgToDataUrl(step06ApiKeySvg),
};

interface RoadmapAndCloudViewProps {
  cloudConfig: CloudConfig;
  userProfile: GoogleUserProfile | null;
  authStatusMessage: string | null;
  onSaveCloudConfig: (config: CloudConfig) => void;
  onTriggerGoogleLogin: () => void;
  onLogoutGoogle: () => void;
  onReturnToYoutube: () => void;
}

interface CloudGuideStep {
  id: string;
  number: string;
  shortLabel: string;
  title: string;
  optional?: boolean;
  menuPath: string;
  consoleUrl: string;
  consoleLabel: string;
  secondaryLink?: {
    url: string;
    label: string;
  };
  imageSrc: string;
  imageAlt: string;
  imageCaption: string;
  instructions: Array<{
    pin: string;
    text: string;
  }>;
  copyField?: {
    key: string;
    label: string;
    value: string;
  };
  callout?: {
    variant: 'info' | 'warning';
    title: string;
    body: string;
  };
}

export const RoadmapAndCloudView: React.FC<RoadmapAndCloudViewProps> = ({
  cloudConfig,
  userProfile,
  authStatusMessage,
  onSaveCloudConfig,
  onTriggerGoogleLogin,
  onLogoutGoogle,
  onReturnToYoutube,
}) => {
  const { t } = useI18n();
  const [clientId, setClientId] = useState(cloudConfig.googleClientId);
  const [apiKey, setApiKey] = useState(cloudConfig.youtubeApiKey);
  const [savedBannerMessage, setSavedBannerMessage] = useState<string | null>(
    null
  );
  const [showClientIdQr, setShowClientIdQr] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [zoomedStepId, setZoomedStepId] = useState<string | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const currentOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://jvitor83.github.io';
  const youtubeReadonlyScope = YOUTUBE_READONLY_SCOPE.split(' ')[0];
  const isHttpsOrLocalhost =
    currentOrigin.startsWith('https://') ||
    currentOrigin.startsWith('http://localhost') ||
    currentOrigin.startsWith('http://127.0.0.1');

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!zoomedStepId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomedStepId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomedStepId]);

  const showSavedBanner = (message: string, durationMs = 4000) => {
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
    }
    setSavedBannerMessage(message);
    bannerTimerRef.current = window.setTimeout(() => {
      setSavedBannerMessage(null);
      bannerTimerRef.current = null;
    }, durationMs);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveCloudConfig({
      googleClientId: clientId.trim(),
      youtubeApiKey: apiKey.trim(),
    });
    showSavedBanner(t('cloud.savedBanner'));
  };

  const handleReceivedQrClientId = (receivedClientId: string) => {
    const cleaned = receivedClientId.trim();
    setClientId(cleaned);
    setShowClientIdQr(false);
    onSaveCloudConfig({
      googleClientId: cleaned,
      youtubeApiKey: apiKey.trim(),
    });
    showSavedBanner(t('cloud.qr.receivedBanner'), 6000);
  };

  const handleCopyText = (key: string, value: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  const scrollToStep = (stepId: string) => {
    const el = document.getElementById(stepId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const guideSteps: CloudGuideStep[] = [
    {
      id: 'gcloud-step-1',
      number: '01',
      shortLabel: t('cloud.step01.short'),
      title: t('cloud.step01.title'),
      menuPath: t('cloud.step01.menuPath'),
      consoleUrl: 'https://console.cloud.google.com/projectcreate',
      consoleLabel: t('cloud.step01.consoleLabel'),
      imageSrc: STEP_IMAGES.step01,
      imageAlt: t('cloud.step01.imgAlt'),
      imageCaption: t('cloud.step01.imgCaption'),
      instructions: [
        { pin: '1', text: t('cloud.step01.i1') },
        { pin: '2', text: t('cloud.step01.i2') },
        { pin: '3', text: t('cloud.step01.i3') },
      ],
    },
    {
      id: 'gcloud-step-2',
      number: '02',
      shortLabel: t('cloud.step02.short'),
      title: t('cloud.step02.title'),
      menuPath: t('cloud.step02.menuPath'),
      consoleUrl:
        'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
      consoleLabel: t('cloud.step02.consoleLabel'),
      imageSrc: STEP_IMAGES.step02,
      imageAlt: t('cloud.step02.imgAlt'),
      imageCaption: t('cloud.step02.imgCaption'),
      instructions: [
        { pin: '1', text: t('cloud.step02.i1') },
        { pin: '2', text: t('cloud.step02.i2') },
        { pin: '3', text: t('cloud.step02.i3') },
      ],
      callout: {
        variant: 'info',
        title: t('cloud.step02.calloutTitle'),
        body: t('cloud.step02.calloutBody'),
      },
    },
    {
      id: 'gcloud-step-3',
      number: '03',
      shortLabel: t('cloud.step03.short'),
      title: t('cloud.step03.title'),
      menuPath: t('cloud.step03.menuPath'),
      consoleUrl: 'https://console.cloud.google.com/auth/overview',
      consoleLabel: t('cloud.step03.consoleLabel'),
      imageSrc: STEP_IMAGES.step03,
      imageAlt: t('cloud.step03.imgAlt'),
      imageCaption: t('cloud.step03.imgCaption'),
      instructions: [
        { pin: '1', text: t('cloud.step03.i1') },
        { pin: '2', text: t('cloud.step03.i2') },
        { pin: '3', text: t('cloud.step03.i3') },
      ],
    },
    {
      id: 'gcloud-step-4',
      number: '04',
      shortLabel: t('cloud.step04.short'),
      title: t('cloud.step04.title'),
      menuPath: t('cloud.step04.menuPath'),
      consoleUrl: 'https://console.cloud.google.com/auth/scopes',
      consoleLabel: t('cloud.step04.consoleLabel'),
      secondaryLink: {
        url: 'https://console.cloud.google.com/auth/audience',
        label: t('cloud.step04.secondaryLabel'),
      },
      imageSrc: STEP_IMAGES.step04,
      imageAlt: t('cloud.step04.imgAlt'),
      imageCaption: t('cloud.step04.imgCaption'),
      instructions: [
        {
          pin: '1',
          text: t('cloud.step04.i1', { scope: youtubeReadonlyScope }),
        },
        { pin: '2', text: t('cloud.step04.i2') },
        { pin: '3', text: t('cloud.step04.i3') },
      ],
      copyField: {
        key: 'scope',
        label: t('cloud.step04.copyLabel'),
        value: youtubeReadonlyScope,
      },
      callout: {
        variant: 'warning',
        title: t('cloud.step04.calloutTitle'),
        body: t('cloud.step04.calloutBody'),
      },
    },
    {
      id: 'gcloud-step-5',
      number: '05',
      shortLabel: t('cloud.step05.short'),
      title: t('cloud.step05.title'),
      menuPath: t('cloud.step05.menuPath'),
      consoleUrl: 'https://console.cloud.google.com/auth/clients/create',
      consoleLabel: t('cloud.step05.consoleLabel'),
      imageSrc: STEP_IMAGES.step05,
      imageAlt: t('cloud.step05.imgAlt'),
      imageCaption: t('cloud.step05.imgCaption'),
      instructions: [
        { pin: '1', text: t('cloud.step05.i1') },
        { pin: '2', text: t('cloud.step05.i2') },
        { pin: '3', text: t('cloud.step05.i3') },
        { pin: '4', text: t('cloud.step05.i4') },
      ],
      copyField: {
        key: 'origin-step-5',
        label: t('cloud.step05.copyLabel'),
        value: currentOrigin,
      },
      callout: {
        variant: 'warning',
        title: t('cloud.step05.calloutTitle'),
        body: t('cloud.step05.calloutBody', { origin: currentOrigin }),
      },
    },
    {
      id: 'gcloud-step-6',
      number: '06',
      shortLabel: t('cloud.step06.short'),
      title: t('cloud.step06.title'),
      optional: true,
      menuPath: t('cloud.step06.menuPath'),
      consoleUrl: 'https://console.cloud.google.com/apis/credentials',
      consoleLabel: t('cloud.step06.consoleLabel'),
      imageSrc: STEP_IMAGES.step06,
      imageAlt: t('cloud.step06.imgAlt'),
      imageCaption: t('cloud.step06.imgCaption'),
      instructions: [
        { pin: '1', text: t('cloud.step06.i1') },
        { pin: '2', text: t('cloud.step06.i2') },
        { pin: '3', text: t('cloud.step06.i3', { origin: currentOrigin }) },
      ],
      callout: {
        variant: 'info',
        title: t('cloud.step06.calloutTitle'),
        body: t('cloud.step06.calloutBody'),
      },
    },
  ];

  const zoomedStep = zoomedStepId
    ? guideSteps.find((s) => s.id === zoomedStepId) || null
    : null;
  const hasClientId = Boolean(clientId.trim());
  const isAuthenticated = Boolean(userProfile);

  return (
    <section
      id="roadmap-and-cloud-view"
      className="roadmap-view"
      aria-label={t('cloud.ariaLabel')}
    >
      <div className="roadmap-view__header">
        <div>
          <span className="section-eyebrow">{t('cloud.eyebrow')}</span>
          <h1>{t('cloud.title')}</h1>
          <p>{t('cloud.subtitle')}</p>
        </div>

        <button
          id="btn-roadmap-return-youtube"
          type="button"
          className="tesla-btn tesla-btn--primary"
          onClick={onReturnToYoutube}
        >
          <span>{t('cloud.goToYoutube')}</span>
        </button>
      </div>

      <div className="roadmap-view__columns">
        {/* Left Column: Cloud Credentials Form Card (sticky on desktop) */}
        <div className="cloud-config-card">
          <div className="cloud-config-card__header">
            <Cloud size={24} className="text-accent-blue" />
            <div>
              <h2>{t('cloud.cardTitle')}</h2>
              <span>
                <RichText text={t('cloud.cardSubtitle')} />
              </span>
            </div>
          </div>

          <form onSubmit={handleSave} className="cloud-config-form">
            <div className="form-group">
              <div className="form-group__label-row">
                <label htmlFor="input-google-client-id">
                  <KeyRound size={16} />
                  <span>{t('cloud.clientIdLabel')}</span>
                </label>
                {isPairingSupported() && (
                  <button
                    id="btn-cloud-client-id-qr"
                    type="button"
                    className={`touch-pill-btn${
                      showClientIdQr ? ' touch-pill-btn--primary' : ''
                    }`}
                    onClick={() => setShowClientIdQr((open) => !open)}
                  >
                    <QrCode size={14} />
                    <span>{t('cloud.qr.openBtn')}</span>
                  </button>
                )}
              </div>
              <input
                id="input-google-client-id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder={t('cloud.clientIdPlaceholder')}
                className="tesla-input"
              />
              {showClientIdQr && (
                <OauthQrPairingPanel
                  onReceivedClientId={handleReceivedQrClientId}
                  onCancel={() => setShowClientIdQr(false)}
                />
              )}
              <small>
                <RichText
                  text={t('cloud.clientIdHint', {
                    scope: youtubeReadonlyScope,
                  })}
                />
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="input-youtube-api-key">
                <Shield size={16} />
                <span>{t('cloud.apiKeyLabel')}</span>
              </label>
              <input
                id="input-youtube-api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={t('cloud.apiKeyPlaceholder')}
                className="tesla-input"
              />
              <small>
                <RichText text={t('cloud.apiKeyHint')} />
              </small>
            </div>

            <div className="origin-helper-box">
              <div>
                <strong>{t('cloud.originLabel')}</strong>
                <code>{currentOrigin}</code>
              </div>
              <button
                id="btn-copy-oauth-origin"
                type="button"
                className="touch-pill-btn"
                onClick={() => handleCopyText('origin', currentOrigin)}
              >
                {copiedKey === 'origin' ? (
                  <Check size={16} />
                ) : (
                  <Copy size={16} />
                )}
                <span>
                  {copiedKey === 'origin'
                    ? t('app.copied')
                    : t('cloud.copyOrigin')}
                </span>
              </button>
            </div>

            <div className="cloud-config-form__actions">
              <button
                id="btn-save-cloud-config"
                type="submit"
                className="tesla-btn tesla-btn--primary"
              >
                <CheckCircle2 size={20} />
                <span>{t('cloud.saveCredentials')}</span>
              </button>

              {userProfile ? (
                <button
                  id="btn-cloud-logout"
                  type="button"
                  className="tesla-btn tesla-btn--danger"
                  onClick={onLogoutGoogle}
                >
                  <LogOut size={20} />
                  <span>
                    {t('cloud.disconnect', { name: userProfile.name })}
                  </span>
                </button>
              ) : (
                <button
                  id="btn-cloud-test-oauth"
                  type="button"
                  className="tesla-btn tesla-btn--secondary"
                  onClick={onTriggerGoogleLogin}
                >
                  <LogIn size={20} />
                  <span>{t('cloud.authenticate')}</span>
                </button>
              )}

              <button
                id="btn-reset-cloud-config"
                type="button"
                className="touch-pill-btn"
                onClick={() => {
                  setClientId('');
                  setApiKey('');
                  setShowClientIdQr(false);
                  onSaveCloudConfig({ googleClientId: '', youtubeApiKey: '' });
                }}
              >
                <RotateCcw size={16} />
                <span>{t('app.clear')}</span>
              </button>
            </div>

            {savedBannerMessage && (
              <div
                className="config-toast config-toast--success"
                role="status"
              >
                {savedBannerMessage}
              </div>
            )}

            {authStatusMessage && (
              <div className="config-toast" role="status">
                {authStatusMessage}
              </div>
            )}
          </form>

          {/* Compact Live Configuration Checklist */}
          <div className="cloud-checklist">
            <h3>{t('cloud.statusHeading')}</h3>
            <ul>
              <li
                className={
                  isHttpsOrLocalhost
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {isHttpsOrLocalhost ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  <RichText
                    text={t('cloud.statusOrigin', { origin: currentOrigin })}
                  />
                </span>
              </li>
              <li
                className={
                  hasClientId
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {hasClientId ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  {hasClientId
                    ? t('cloud.statusClientIdSet')
                    : t('cloud.statusClientIdMissing')}
                </span>
              </li>
              <li
                className={
                  isAuthenticated
                    ? 'cloud-checklist__item--done'
                    : 'cloud-checklist__item--pending'
                }
              >
                {isAuthenticated ? (
                  <CheckCircle2 size={15} className="text-accent-green" />
                ) : (
                  <Circle size={15} />
                )}
                <span>
                  {userProfile
                    ? t('cloud.statusConnectedAs', { name: userProfile.name })
                    : t('cloud.statusWaitingAuth')}
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right Column: Detailed Illustrated Step-by-Step Google Cloud Console Guide */}
        <div className="cloud-guide-card" aria-label={t('cloud.guideAria')}>
          <div className="cloud-guide-card__header">
            <BookOpen size={22} className="text-accent-blue" />
            <div>
              <h2>{t('cloud.guideTitle')}</h2>
              <span>{t('cloud.guideSubtitle')}</span>
            </div>
          </div>

          {/* Step Quick Jump Pills */}
          <nav
            className="cloud-guide-nav"
            aria-label={t('cloud.guideShortcutsAria')}
          >
            {guideSteps.map((step) => (
              <button
                key={step.id}
                type="button"
                className="cloud-guide-nav__pill"
                onClick={() => scrollToStep(step.id)}
              >
                <span className="cloud-guide-nav__num">{step.number}</span>
                <span>{step.shortLabel}</span>
              </button>
            ))}
          </nav>

          {/* Detailed Illustrated Steps */}
          <div className="cloud-guide-steps">
            {guideSteps.map((step) => (
              <article
                key={step.id}
                id={step.id}
                className="cloud-guide-step"
              >
                <div className="cloud-guide-step__header">
                  <div className="cloud-guide-step__heading">
                    <span className="cloud-guide-step__num">{step.number}</span>
                    <div>
                      <div className="cloud-guide-step__title-row">
                        <h3>{step.title}</h3>
                        <span
                          className={`cloud-guide-step__tag ${
                            step.optional
                              ? 'cloud-guide-step__tag--optional'
                              : ''
                          }`}
                        >
                          {step.optional
                            ? t('app.optional')
                            : t('app.required')}
                        </span>
                      </div>
                      <span className="cloud-guide-step__path">
                        {step.menuPath}
                      </span>
                    </div>
                  </div>

                  <div className="cloud-guide-step__links">
                    <a
                      href={step.consoleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="touch-pill-btn cloud-guide-step__link"
                    >
                      <span>{step.consoleLabel}</span>
                      <ExternalLink size={13} />
                    </a>
                    {step.secondaryLink && (
                      <a
                        href={step.secondaryLink.url}
                        target="_blank"
                        rel="noreferrer"
                        className="touch-pill-btn cloud-guide-step__link"
                      >
                        <span>{step.secondaryLink.label}</span>
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                </div>

                {/* Screen Reference Image (click to enlarge) */}
                <figure className="cloud-guide-step__figure">
                  <button
                    type="button"
                    className="cloud-guide-step__image-btn"
                    onClick={() => setZoomedStepId(step.id)}
                    aria-label={t('cloud.zoomAria', {
                      number: step.number,
                      title: step.title,
                    })}
                  >
                    <img
                      src={step.imageSrc}
                      alt={step.imageAlt}
                      className="cloud-guide-step__image"
                    />
                    <span className="cloud-guide-step__zoom-pill">
                      <ZoomIn size={13} />
                      <span>{t('cloud.zoomPill')}</span>
                    </span>
                  </button>
                  <figcaption>{step.imageCaption}</figcaption>
                </figure>

                {/* Numbered sub-steps matching red pins in the image */}
                <ol className="cloud-guide-step__list">
                  {step.instructions.map((item) => (
                    <li key={item.pin}>
                      <span
                        className="cloud-guide-step__pin"
                        aria-hidden="true"
                      >
                        {item.pin}
                      </span>
                      <div className="cloud-guide-step__text">
                        <RichText text={item.text} />
                      </div>
                    </li>
                  ))}
                </ol>

                {/* Optional inline 1-click copy field */}
                {step.copyField && (
                  <div className="cloud-guide-step__copy-box">
                    <div>
                      <strong>{step.copyField.label}</strong>
                      <code>{step.copyField.value}</code>
                    </div>
                    <button
                      type="button"
                      className="touch-pill-btn"
                      onClick={() =>
                        handleCopyText(
                          step.copyField!.key,
                          step.copyField!.value
                        )
                      }
                    >
                      {copiedKey === step.copyField.key ? (
                        <Check size={15} />
                      ) : (
                        <Copy size={15} />
                      )}
                      <span>
                        {copiedKey === step.copyField.key
                          ? t('app.copied')
                          : t('app.copy')}
                      </span>
                    </button>
                  </div>
                )}

                {/* Optional tip or warning callout */}
                {step.callout && (
                  <div
                    className={`cloud-guide-callout cloud-guide-callout--${step.callout.variant}`}
                  >
                    {step.callout.variant === 'warning' ? (
                      <AlertTriangle size={16} />
                    ) : (
                      <Info size={16} />
                    )}
                    <div>
                      <strong>{step.callout.title}</strong>
                      <p>
                        <RichText text={step.callout.body} />
                      </p>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        </div>
      </div>

      {/* Fullscreen Image Lightbox Modal */}
      {zoomedStep && (
        <div
          className="cloud-guide-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t('cloud.lightboxAria', {
            number: zoomedStep.number,
            title: zoomedStep.title,
          })}
          onClick={(e) => {
            if (e.target === e.currentTarget) setZoomedStepId(null);
          }}
        >
          <div className="cloud-guide-lightbox__card">
            <div className="cloud-guide-lightbox__header">
              <div>
                <strong>
                  {t('cloud.lightboxTitle', {
                    number: zoomedStep.number,
                    title: zoomedStep.title,
                  })}
                </strong>
                <span>{zoomedStep.menuPath}</span>
              </div>
              <button
                type="button"
                className="cf-modal-close-btn"
                onClick={() => setZoomedStepId(null)}
                aria-label={t('cloud.lightboxCloseAria')}
              >
                <X size={16} />
              </button>
            </div>
            <img
              src={zoomedStep.imageSrc}
              alt={zoomedStep.imageAlt}
              className="cloud-guide-lightbox__img"
            />
          </div>
        </div>
      )}
    </section>
  );
};
