import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { QrCodeSvg } from './WorkerPairingPanel';
import {
  buildPairingUrl,
  createPairingSession,
  isPairingSessionExpired,
  subscribeOauthPairing,
  type PairingSession,
  type PairingStatus,
} from '../services/workerPairing';

interface OauthQrPairingPanelProps {
  onReceivedClientId: (clientId: string) => void;
  onCancel: () => void;
}

export const OauthQrPairingPanel: React.FC<OauthQrPairingPanelProps> = ({
  onReceivedClientId,
  onCancel,
}) => {
  const { t } = useI18n();
  const [session, setSession] = useState<PairingSession>(() =>
    createPairingSession({ mode: 'oauth' })
  );
  const [status, setStatus] = useState<PairingStatus>('connecting');
  const [expired, setExpired] = useState(false);
  const onReceivedRef = useRef(onReceivedClientId);

  useEffect(() => {
    onReceivedRef.current = onReceivedClientId;
  }, [onReceivedClientId]);

  useEffect(() => {
    if (expired) return undefined;
    const unsubscribe = subscribeOauthPairing(session, {
      onStatus: setStatus,
      onPayload: (payload) => {
        onReceivedRef.current(payload.clientId);
      },
    });
    const expiryTimer = window.setInterval(() => {
      if (isPairingSessionExpired(session)) {
        setExpired(true);
      }
    }, 15000);
    return () => {
      window.clearInterval(expiryTimer);
      unsubscribe();
    };
  }, [session, expired]);

  const regenerate = () => {
    setExpired(false);
    setStatus('connecting');
    setSession(createPairingSession({ mode: 'oauth' }));
  };

  if (expired) {
    return (
      <div className="worker-pairing worker-pairing--idle">
        <span className="cf-modal-hint">{t('pairing.expired')}</span>
        <div className="worker-pairing-actions">
          <button type="button" className="touch-pill-btn" onClick={regenerate}>
            <RefreshCw size={13} />
            <span>{t('pairing.newQr')}</span>
          </button>
          <button type="button" className="touch-pill-btn" onClick={onCancel}>
            <X size={13} />
            <span>{t('app.cancel')}</span>
          </button>
        </div>
      </div>
    );
  }

  const pairingUrl = buildPairingUrl(session);
  const statusLabel =
    status === 'listening'
      ? t('pairing.statusListening')
      : status === 'reconnecting'
        ? t('pairing.statusReconnecting')
        : status === 'error'
          ? t('pairing.statusError')
          : t('pairing.statusConnecting');

  return (
    <div className="worker-pairing worker-pairing--waiting worker-pairing--compact">
      <div className="worker-pairing-qr-wrap">
        <QrCodeSvg value={pairingUrl} size={190} />
      </div>
      <div className="worker-pairing-body">
        <strong className="worker-pairing-title">{t('cloud.qr.title')}</strong>
        <ol className="worker-pairing-steps">
          <li>{t('cloud.qr.step1')}</li>
          <li>{t('cloud.qr.step2')}</li>
          <li>{t('cloud.qr.step3')}</li>
        </ol>
        <div className="worker-pairing-status">
          <Loader2 size={14} className="worker-pairing-spin" />
          <span>{statusLabel}</span>
        </div>
        <span className="cf-modal-hint">{t('pairing.privacy')}</span>
        <div className="worker-pairing-actions">
          <button type="button" className="touch-pill-btn" onClick={regenerate}>
            <RefreshCw size={13} />
            <span>{t('pairing.newQr')}</span>
          </button>
          <button type="button" className="touch-pill-btn" onClick={onCancel}>
            <X size={13} />
            <span>{t('app.cancel')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default OauthQrPairingPanel;
