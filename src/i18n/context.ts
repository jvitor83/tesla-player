import { createContext, useContext } from 'react';
import type { AppLanguage, LanguageSource } from './types';
import type { TranslationKey } from './locales/en';

export interface I18nContextValue {
  language: AppLanguage;
  languageSource: LanguageSource;
  googleLocale: string | null;
  setLanguage: (lang: AppLanguage) => void;
  applyGoogleAccountLocale: (
    googleLocale?: string | null,
    options?: { force?: boolean }
  ) => AppLanguage;
  clearGoogleAccountLocale: () => void;
  resetToDefaultLanguage: () => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  formatNumber: (value: number) => string;
  formatDecimal: (value: number, fractionDigits?: number) => string;
}

export const I18nContext = createContext<I18nContextValue | null>(null);

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
