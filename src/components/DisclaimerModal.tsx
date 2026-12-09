import React, { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import {
  DISCLAIMER_CHECKBOX_LABEL,
  DISCLAIMER_PARAGRAPHS,
  DISCLAIMER_TITLE,
  saveDisclaimerAcceptance,
} from '../services/disclaimerStorage';

interface DisclaimerModalProps {
  onAccepted: () => void;
}

export const DisclaimerModal: React.FC<DisclaimerModalProps> = ({
  onAccepted,
}) => {
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleAccept = async () => {
    if (!checked || saving) return;
    setSaving(true);
    try {
      await saveDisclaimerAcceptance();
    } catch (err) {
      // Storage may be unavailable (private mode / quota); still let the user in for this session.
      console.warn('Não foi possível salvar o aceite do aviso legal:', err);
    }
    onAccepted();
  };

  return (
    <div
      className="disclaimer-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="disclaimer-title"
    >
      <div className="disclaimer-modal">
        <div className="disclaimer-modal__header">
          <TriangleAlert size={30} />
          <h2 id="disclaimer-title">{DISCLAIMER_TITLE}</h2>
        </div>

        <div className="disclaimer-modal__body">
          {DISCLAIMER_PARAGRAPHS.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>

        <label className="disclaimer-modal__check" htmlFor="disclaimer-accept">
          <input
            id="disclaimer-accept"
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>{DISCLAIMER_CHECKBOX_LABEL}</span>
        </label>

        <button
          id="disclaimer-accept-btn"
          type="button"
          className="disclaimer-modal__btn"
          disabled={!checked || saving}
          onClick={handleAccept}
        >
          Aceitar e continuar
        </button>
      </div>
    </div>
  );
};
