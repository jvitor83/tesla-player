import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { I18nProvider } from './i18n';
import { applyWorkerConfigFromUrlHash } from './services/corsStreamResolver';

// Apply #worker=...&token=... before React mounts and immediately clear the hash from the URL bar
applyWorkerConfigFromUrlHash();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>
);
