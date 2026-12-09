export * from './types';
export type { TranslationKey } from './locales/en';
export {
  getCurrentLanguage,
  getCurrentRegionCode,
  translate,
  t,
  formatLocaleNumber,
  formatLocaleDecimal,
  isLiveDurationLabel,
} from './translator';
export { useI18n, type I18nContextValue } from './context';
export { I18nProvider } from './I18nProvider';
export { RichText } from './RichText';
