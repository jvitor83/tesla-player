import React, { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  getDisclaimerContent,
  saveDisclaimerAcceptance,
} from '../services/disclaimerStorage';

interface DisclaimerModalProps {
  onAccepted: () => void;
  readOnly?: boolean;
}

export const DisclaimerModal: React.FC<DisclaimerModalProps> = ({
  onAccepted,
  readOnly = false,
}) => {
  const { language, t } = useI18n();
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);

  const content = getDisclaimerContent(language);

  const handleAccept = async () => {
    if (readOnly) {
      onAccepted();
      return;
    }
    if (!checked || saving) return;
    setSaving(true);
    try {
      await saveDisclaimerAcceptance(language);
    } catch (err) {
      // Storage may be unavailable (private mode / quota); still let the user in for this session.
      console.warn('Could not save disclaimer acceptance:', err);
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
          <h2 id="disclaimer-title">{content.title}</h2>
        </div>

        <div className="disclaimer-modal__body">
          {content.paragraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
        </div>

        {!readOnly && (
          <label className="disclaimer-modal__check" htmlFor="disclaimer-accept">
            <input
              id="disclaimer-accept"
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{content.checkboxLabel}</span>
          </label>
        )}

        <button
          id="disclaimer-accept-btn"
          type="button"
          className="disclaimer-modal__btn"
          disabled={!readOnly && (!checked || saving)}
          onClick={handleAccept}
        >
          {readOnly ? t('disclaimer.viewCloseBtn') : t('disclaimer.acceptBtn')}
        </button>
      </div>
    </div>
  );
};
