import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { QrCodeSvg } from './WorkerPairingPanel';
import {
  buildPairingUrl,
  createPairingSession,
  isPairingSessionExpired,
  subscribeIptvPairing,
  type PairingSession,
  type PairingStatus,
} from '../services/workerPairing';

interface IptvQrPairingPanelProps {
  onReceivedUrl: (playlistUrl: string) => void;
  onCancel: () => void;
}

export const IptvQrPairingPanel: React.FC<IptvQrPairingPanelProps> = ({
  onReceivedUrl,
  onCancel,
}) => {
  const { t } = useI18n();
  const [session, setSession] = useState<PairingSession>(() =>
    createPairingSession({ mode: 'iptv' })
  );
  const [status, setStatus] = useState<PairingStatus>('connecting');
  const [expired, setExpired] = useState(false);
  const onReceivedRef = useRef(onReceivedUrl);

  useEffect(() => {
    onReceivedRef.current = onReceivedUrl;
  }, [onReceivedUrl]);

  useEffect(() => {
    if (expired) return undefined;
    const unsubscribe = subscribeIptvPairing(session, {
      onStatus: setStatus,
      onPayload: (payload) => {
        onReceivedRef.current(payload.playlistUrl);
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
    setSession(createPairingSession({ mode: 'iptv' }));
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
    <div className="worker-pairing worker-pairing--waiting">
      <div className="worker-pairing-qr-wrap">
        <QrCodeSvg value={pairingUrl} size={190} />
      </div>
      <div className="worker-pairing-body">
        <strong className="worker-pairing-title">{t('iptv.qr.title')}</strong>
        <ol className="worker-pairing-steps">
          <li>{t('iptv.qr.step1')}</li>
          <li>{t('iptv.qr.step2')}</li>
          <li>{t('iptv.qr.step3')}</li>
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

export default IptvQrPairingPanel;
