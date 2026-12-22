import React, { useEffect, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { CheckCircle2, Loader2, RefreshCw, Smartphone, X } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  buildPairingUrl,
  createPairingSession,
  isPairingSessionExpired,
  isPairingSupported,
  subscribePairing,
  type PairingSession,
  type PairingStatus,
} from '../services/workerPairing';

/** Renders a QR code as a crisp, scalable SVG (single path, no canvas). */
export const QrCodeSvg: React.FC<{ value: string; size?: number }> = ({
  value,
  size = 220,
}) => {
  const { path, dimension } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value, 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    let d = '';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) {
          d += `M${col + quiet} ${row + quiet}h1v1h-1z`;
        }
      }
    }
    return { path: d, dimension: count + quiet * 2 };
  }, [value]);

  return (
    <svg
      className="worker-pairing-qr"
      width={size}
      height={size}
      viewBox={`0 0 ${dimension} ${dimension}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code"
    >
      <rect width={dimension} height={dimension} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
};

interface WorkerPairingPanelProps {
  /** Called once when the phone delivers a valid worker URL + token. */
  onPaired: (workerUrl: string, token: string) => void;
}

type PanelState = 'idle' | 'waiting' | 'expired' | 'success';

export const WorkerPairingPanel: React.FC<WorkerPairingPanelProps> = ({ onPaired }) => {
  const { t } = useI18n();
  const [state, setState] = useState<PanelState>('idle');
  const [session, setSession] = useState<PairingSession | null>(null);
  const [status, setStatus] = useState<PairingStatus>('connecting');
  const [pairedUrl, setPairedUrl] = useState('');
  const onPairedRef = useRef(onPaired);

  useEffect(() => {
    onPairedRef.current = onPaired;
  }, [onPaired]);

  useEffect(() => {
    if (!session) return undefined;
    const unsubscribe = subscribePairing(session, {
      onStatus: setStatus,
      onPayload: (payload) => {
        setPairedUrl(payload.worker);
        setState('success');
        setSession(null);
        onPairedRef.current(payload.worker, payload.token);
      },
    });
    const expiryTimer = window.setInterval(() => {
      if (isPairingSessionExpired(session)) {
        setState('expired');
        setSession(null);
      }
    }, 15000);
    return () => {
      window.clearInterval(expiryTimer);
      unsubscribe();
    };
  }, [session]);

  if (!isPairingSupported()) {
    return null;
  }

  const startSession = () => {
    setStatus('connecting');
    setPairedUrl('');
    setSession(createPairingSession());
    setState('waiting');
  };

  const cancel = () => {
    setSession(null);
    setState('idle');
  };

  if (state === 'idle') {
    return (
      <div className="worker-pairing worker-pairing--idle">
        <button
          type="button"
          className="touch-pill-btn touch-pill-btn--primary worker-pairing-start"
          onClick={startSession}
        >
          <Smartphone size={15} />
          <span>{t('pairing.start')}</span>
        </button>
        <span className="cf-modal-hint">{t('pairing.startHint')}</span>
      </div>
    );
  }

  if (state === 'success') {
    return (
      <div className="worker-pairing worker-pairing--success" role="status">
        <CheckCircle2 size={22} />
        <div>
          <strong>{t('pairing.successTitle')}</strong>
          <div className="worker-pairing-success-url">{pairedUrl}</div>
          <span className="cf-modal-hint">{t('pairing.successHint')}</span>
        </div>
      </div>
    );
  }

  if (state === 'expired' || !session) {
    return (
      <div className="worker-pairing worker-pairing--idle">
        <span className="cf-modal-hint">{t('pairing.expired')}</span>
        <button type="button" className="touch-pill-btn" onClick={startSession}>
          <RefreshCw size={13} />
          <span>{t('pairing.newQr')}</span>
        </button>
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
        <QrCodeSvg value={pairingUrl} />
      </div>
      <div className="worker-pairing-body">
        <strong className="worker-pairing-title">{t('pairing.scanTitle')}</strong>
        <ol className="worker-pairing-steps">
          <li>{t('pairing.step1')}</li>
          <li>{t('pairing.step2')}</li>
          <li>{t('pairing.step3')}</li>
        </ol>
        <div className="worker-pairing-status">
          <Loader2 size={14} className="worker-pairing-spin" />
          <span>{statusLabel}</span>
        </div>
        <span className="cf-modal-hint">{t('pairing.privacy')}</span>
        <div className="worker-pairing-actions">
          <button type="button" className="touch-pill-btn" onClick={startSession}>
            <RefreshCw size={13} />
            <span>{t('pairing.newQr')}</span>
          </button>
          <button type="button" className="touch-pill-btn" onClick={cancel}>
            <X size={13} />
            <span>{t('app.cancel')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default WorkerPairingPanel;
