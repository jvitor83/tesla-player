export type AppLanguage = 'en' | 'pt-BR' | 'es';

export type LanguageSource = 'default' | 'google' | 'manual';

export interface LanguageOption {
  code: AppLanguage;
  nativeName: string;
  englishName: string;
  shortLabel: string;
  regionCode: string;
  htmlLang: string;
}

export const DEFAULT_LANGUAGE: AppLanguage = 'en';

export const LANGUAGE_STORAGE_KEY = 'tesla_play_language_v1';

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  {
    code: 'en',
    nativeName: 'English',
    englishName: 'English',
    shortLabel: 'EN',
    regionCode: 'US',
    htmlLang: 'en',
  },
  {
    code: 'pt-BR',
    nativeName: 'Português (Brasil)',
    englishName: 'Portuguese (Brazil)',
    shortLabel: 'PT',
    regionCode: 'BR',
    htmlLang: 'pt-BR',
  },
  {
    code: 'es',
    nativeName: 'Español',
    englishName: 'Spanish',
    shortLabel: 'ES',
    regionCode: 'ES',
    htmlLang: 'es',
  },
] as const;

export interface StoredLanguagePreference {
  language: AppLanguage;
  source: LanguageSource;
  googleLocale?: string;
}

/**
 * Maps a BCP-47 locale tag (such as Google Account's `locale` claim, e.g.
 * "pt-BR", "pt", "en-US", "es-419") to one of the application's supported languages.
 * Returns null if the locale is empty or not supported.
 */
export function resolveSupportedLanguage(
  rawLocale?: string | null
): AppLanguage | null {
  if (!rawLocale || typeof rawLocale !== 'string') return null;
  const normalized = rawLocale.trim().replace(/_/g, '-').toLowerCase();
  if (!normalized) return null;

  if (normalized === 'en' || normalized.startsWith('en-')) {
    return 'en';
  }
  if (normalized === 'pt' || normalized.startsWith('pt-')) {
    return 'pt-BR';
  }
  if (normalized === 'es' || normalized.startsWith('es-')) {
    return 'es';
  }
  return null;
}

export function getLanguageOption(code: AppLanguage): LanguageOption {
  return (
    SUPPORTED_LANGUAGES.find((item) => item.code === code) ||
    SUPPORTED_LANGUAGES[0]
  );
}
