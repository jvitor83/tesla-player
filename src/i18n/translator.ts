import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  getLanguageOption,
  type AppLanguage,
  type LanguageSource,
  type StoredLanguagePreference,
} from './types';
import { en, type TranslationKey } from './locales/en';
import { ptBR } from './locales/ptBR';
import { es } from './locales/es';

const DICTIONARIES: Record<AppLanguage, Record<TranslationKey, string>> = {
  en,
  'pt-BR': ptBR,
  es,
};

export const ALL_DEFAULT_TITLES = new Set<string>(
  SUPPORTED_LANGUAGES.map((l) => DICTIONARIES[l.code]['app.documentTitle'])
);

function isValidAppLanguage(val: unknown): val is AppLanguage {
  return val === 'en' || val === 'pt-BR' || val === 'es';
}

export function readStoredPreference(): StoredLanguagePreference {
  if (typeof window === 'undefined') {
    return { language: DEFAULT_LANGUAGE, source: 'default' };
  }
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (!raw) {
      return { language: DEFAULT_LANGUAGE, source: 'default' };
    }
    const parsed = JSON.parse(raw) as Partial<StoredLanguagePreference>;
    if (isValidAppLanguage(parsed?.language)) {
      const source: LanguageSource =
        parsed.source === 'manual' ||
        parsed.source === 'google' ||
        parsed.source === 'default'
          ? parsed.source
          : 'manual';
      return {
        language: parsed.language,
        source,
        googleLocale:
          typeof parsed.googleLocale === 'string' && parsed.googleLocale.trim()
            ? parsed.googleLocale.trim()
            : undefined,
      };
    }
  } catch {
    // Ignore malformed localStorage entries and fall back to English default
  }
  return { language: DEFAULT_LANGUAGE, source: 'default' };
}

export function persistPreference(pref: StoredLanguagePreference): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

// Module-level active language mirror so non-React services/helpers always use the current language
let activeLanguage: AppLanguage = readStoredPreference().language;

export function setActiveLanguage(lang: AppLanguage): void {
  activeLanguage = lang;
}

export function getCurrentLanguage(): AppLanguage {
  return activeLanguage;
}

export function getCurrentRegionCode(): string {
  return getLanguageOption(activeLanguage).regionCode;
}

export function translate(
  key: TranslationKey,
  params?: Record<string, string | number>,
  langOverride?: AppLanguage
): string {
  const lang = langOverride ?? activeLanguage;
  const dict = DICTIONARIES[lang] ?? DICTIONARIES[DEFAULT_LANGUAGE];
  const template = dict[key] ?? DICTIONARIES[DEFAULT_LANGUAGE][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, token: string) => {
    const val = params[token];
    return val !== undefined ? String(val) : `{${token}}`;
  });
}

/** Alias for non-React modules (services, parsers, error formatters). */
export const t = translate;

export function formatLocaleNumber(
  value: number,
  langOverride?: AppLanguage
): string {
  const lang = langOverride ?? activeLanguage;
  try {
    return value.toLocaleString(lang);
  } catch {
    return String(value);
  }
}

export function formatLocaleDecimal(
  value: number,
  fractionDigits = 1,
  langOverride?: AppLanguage
): string {
  const lang = langOverride ?? activeLanguage;
  try {
    return value.toLocaleString(lang, {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
  } catch {
    return value.toFixed(fractionDigits);
  }
}

export function isLiveDurationLabel(duration?: string): boolean {
  if (!duration) return false;
  return (
    duration === DICTIONARIES.en['yt.video.live'] ||
    duration === DICTIONARIES['pt-BR']['yt.video.live'] ||
    duration === DICTIONARIES.es['yt.video.live']
  );
}
