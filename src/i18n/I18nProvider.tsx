import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_LANGUAGE,
  getLanguageOption,
  resolveSupportedLanguage,
  type AppLanguage,
  type StoredLanguagePreference,
} from './types';
import type { TranslationKey } from './locales/en';
import {
  ALL_DEFAULT_TITLES,
  formatLocaleDecimal,
  formatLocaleNumber,
  persistPreference,
  readStoredPreference,
  setActiveLanguage,
  translate,
} from './translator';
import { I18nContext, type I18nContextValue } from './context';

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [pref, setPref] = useState<StoredLanguagePreference>(() =>
    readStoredPreference()
  );

  const prefRef = useRef<StoredLanguagePreference>(pref);

  useEffect(() => {
    prefRef.current = pref;
    setActiveLanguage(pref.language);
    const opt = getLanguageOption(pref.language);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = opt.htmlLang;
      if (!document.title || ALL_DEFAULT_TITLES.has(document.title)) {
        document.title = translate('app.documentTitle', undefined, pref.language);
      }
    }
  }, [pref]);

  const commitPref = useCallback((next: StoredLanguagePreference) => {
    prefRef.current = next;
    setActiveLanguage(next.language);
    persistPreference(next);
    setPref(next);
  }, []);

  const setLanguage = useCallback(
    (lang: AppLanguage) => {
      const prev = prefRef.current;
      commitPref({
        ...prev,
        language: lang,
        source: 'manual',
      });
    },
    [commitPref]
  );

  const applyGoogleAccountLocale = useCallback(
    (
      rawLocale?: string | null,
      options?: { force?: boolean }
    ): AppLanguage => {
      const cleaned =
        typeof rawLocale === 'string' && rawLocale.trim()
          ? rawLocale.trim()
          : undefined;
      const resolved = resolveSupportedLanguage(cleaned);
      const prev = prefRef.current;

      // Respect a manual override unless the user explicitly clicked "Use Google language"
      if (!options?.force && prev.source === 'manual') {
        commitPref({
          ...prev,
          googleLocale: cleaned,
        });
        return prev.language;
      }

      const next: StoredLanguagePreference = resolved
        ? {
            language: resolved,
            source: 'google',
            googleLocale: cleaned,
          }
        : {
            language: DEFAULT_LANGUAGE,
            source: 'default',
            googleLocale: cleaned,
          };

      commitPref(next);
      return next.language;
    },
    [commitPref]
  );

  const clearGoogleAccountLocale = useCallback(() => {
    const prev = prefRef.current;
    const next: StoredLanguagePreference =
      prev.source === 'google'
        ? { language: DEFAULT_LANGUAGE, source: 'default' }
        : { language: prev.language, source: prev.source };
    commitPref(next);
  }, [commitPref]);

  const resetToDefaultLanguage = useCallback(() => {
    const prev = prefRef.current;
    commitPref({
      language: DEFAULT_LANGUAGE,
      source: 'default',
      googleLocale: prev.googleLocale,
    });
  }, [commitPref]);

  const boundT = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(key, params, pref.language),
    [pref.language]
  );

  const formatNumber = useCallback(
    (value: number) => formatLocaleNumber(value, pref.language),
    [pref.language]
  );

  const formatDecimal = useCallback(
    (value: number, fractionDigits = 1) =>
      formatLocaleDecimal(value, fractionDigits, pref.language),
    [pref.language]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language: pref.language,
      languageSource: pref.source,
      googleLocale: pref.googleLocale ?? null,
      setLanguage,
      applyGoogleAccountLocale,
      clearGoogleAccountLocale,
      resetToDefaultLanguage,
      t: boundT,
      formatNumber,
      formatDecimal,
    }),
    [
      pref.language,
      pref.source,
      pref.googleLocale,
      setLanguage,
      applyGoogleAccountLocale,
      clearGoogleAccountLocale,
      resetToDefaultLanguage,
      boundT,
      formatNumber,
      formatDecimal,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};
