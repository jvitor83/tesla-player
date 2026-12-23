import React, { useEffect, useState } from 'react';
import { Check, Cloud, Copy, KeyRound } from 'lucide-react';
import {
  buildWorkerMagicLink,
  getSavedCloudflareWorkerToken,
  getSavedCloudflareWorkerUrl,
  setSavedCloudflareWorkerToken,
  setSavedCloudflareWorkerUrl,
} from '../services/corsStreamResolver';
import { clearIptvTransportHints } from '../services/iptv/iptvTransport';
import { WorkerPairingPanel } from './WorkerPairingPanel';
import { RichText, useI18n } from '../i18n';

interface WorkerSettingsModalProps {
  onClose: () => void;
  onConfigChanged: () => void;
}

export const WorkerSettingsModal: React.FC<WorkerSettingsModalProps> = ({
  onClose,
  onConfigChanged,
}) => {
  const { t } = useI18n();
  const [workerUrlInput, setWorkerUrlInput] = useState<string>(() =>
    getSavedCloudflareWorkerUrl()
  );
  const [workerTokenInput, setWorkerTokenInput] = useState<string>(() =>
    getSavedCloudflareWorkerToken()
  );
  const [copiedMagicLink, setCopiedMagicLink] = useState<boolean>(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSave = () => {
    const cleanedUrl = workerUrlInput.trim().replace(/\/+$/, '');
    const cleanedToken = workerTokenInput.trim();
    setSavedCloudflareWorkerUrl(cleanedUrl);
    setSavedCloudflareWorkerToken(cleanedToken);
    clearIptvTransportHints();
    onConfigChanged();
    onClose();
  };

  const handleRemove = () => {
    setSavedCloudflareWorkerUrl('');
    setSavedCloudflareWorkerToken('');
    setWorkerUrlInput('');
    setWorkerTokenInput('');
    clearIptvTransportHints();
    onConfigChanged();
    onClose();
  };

  return (
    <div
      className="cf-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cf-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="worker-settings-modal-title"
      >
        <div className="cf-modal-header">
          <div className="cf-modal-title">
            <Cloud size={20} className="cf-modal-icon" />
            <h3 id="worker-settings-modal-title">
              {t('iptv.workerModal.title')}
            </h3>
          </div>
          <button
            type="button"
            className="cf-modal-close-btn"
            onClick={onClose}
            aria-label={t('app.close')}
          >
            ✕
          </button>
        </div>

        <p className="cf-modal-desc">
          <RichText text={t('settings.worker.modalDesc')} />
        </p>

        <WorkerPairingPanel
          onPaired={(pairedUrl, pairedToken) => {
            const cleanedUrl = pairedUrl.trim().replace(/\/+$/, '');
            const cleanedToken = pairedToken.trim();
            setWorkerUrlInput(cleanedUrl);
            setWorkerTokenInput(cleanedToken);
            setSavedCloudflareWorkerUrl(cleanedUrl);
            setSavedCloudflareWorkerToken(cleanedToken);
            clearIptvTransportHints();
            onConfigChanged();
          }}
        />

        <div className="cf-modal-form-group">
          <label htmlFor="settings-worker-url-input">
            {t('yt.workerModal.urlLabel')}
          </label>
          <input
            id="settings-worker-url-input"
            type="url"
            placeholder={t('yt.workerModal.urlPlaceholder')}
            value={workerUrlInput}
            onChange={(e) => setWorkerUrlInput(e.target.value)}
            className="cf-modal-input"
          />
        </div>

        <div className="cf-modal-form-group">
          <label htmlFor="settings-worker-token-input">
            <KeyRound
              size={12}
              style={{ verticalAlign: 'middle', marginRight: 5 }}
            />
            {t('yt.workerModal.tokenLabel')}
          </label>
          <input
            id="settings-worker-token-input"
            type="password"
            placeholder={t('yt.workerModal.tokenPlaceholder')}
            value={workerTokenInput}
            onChange={(e) => setWorkerTokenInput(e.target.value)}
            className="cf-modal-input"
            autoComplete="off"
          />
          <span className="cf-modal-hint">
            <RichText text={t('yt.workerModal.hint')} />
          </span>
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
              title={t('yt.workerModal.copyMagicLinkTitle')}
            >
              {copiedMagicLink ? <Check size={13} /> : <Copy size={13} />}
              <span>
                {copiedMagicLink
                  ? t('yt.workerModal.linkCopied')
                  : t('yt.workerModal.copyLink')}
              </span>
            </button>
          )}

          <button
            type="button"
            className="touch-pill-btn touch-pill-btn--danger"
            onClick={handleRemove}
          >
            {t('app.remove')}
          </button>

          <button
            type="button"
            className="touch-pill-btn touch-pill-btn--primary"
            onClick={handleSave}
          >
            {t('yt.workerModal.saveAndConnect')}
          </button>
        </div>
      </div>
    </div>
  );
};
