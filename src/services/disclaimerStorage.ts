/**
 * Persistence of the "driving while watching" disclaimer acceptance.
 * The record is stored in localStorage together with as much client context
 * as the browser exposes, so there is evidence of what was accepted, when and where.
 */

import { getCurrentLanguage, translate, type AppLanguage } from '../i18n';

export const DISCLAIMER_STORAGE_KEY = 'tesla_play_disclaimer_acceptance_v1';

/** Bump this when the disclaimer text changes materially to force re-acceptance. */
export const DISCLAIMER_VERSION = '1.0.0';

export function getDisclaimerContent(lang: AppLanguage = getCurrentLanguage()): {
  title: string;
  paragraphs: string[];
  checkboxLabel: string;
} {
  return {
    title: translate('disclaimer.title', undefined, lang),
    paragraphs: [
      translate('disclaimer.p1', undefined, lang),
      translate('disclaimer.p2', undefined, lang),
      translate('disclaimer.p3', undefined, lang),
    ],
    checkboxLabel: translate('disclaimer.checkbox', undefined, lang),
  };
}

export interface DisclaimerAcceptanceRecord {
  accepted: true;
  version: string;
  appLanguage: AppLanguage;
  disclaimerTitle: string;
  disclaimerText: string[];
  checkboxLabel: string;

  acceptedAtIso: string;
  acceptedAtEpochMs: number;
  acceptedAtLocal: string;
  timeZone: string | null;
  timezoneOffsetMinutes: number;

  userAgent: string;
  userAgentData: Record<string, unknown> | null;
  platform: string | null;
  vendor: string | null;
  language: string | null;
  languages: string[];
  cookieEnabled: boolean | null;
  doNotTrack: string | null;
  online: boolean | null;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  maxTouchPoints: number | null;
  connection: Record<string, unknown> | null;

  screen: {
    width: number;
    height: number;
    availWidth: number;
    availHeight: number;
    colorDepth: number;
    pixelDepth: number;
    orientation: string | null;
  } | null;
  viewport: { width: number; height: number; devicePixelRatio: number } | null;
  displayModeStandalone: boolean | null;

  pageUrl: string;
  origin: string;
  referrer: string | null;
  pageTitle: string;
}

interface NavigatorUAData {
  brands?: { brand: string; version: string }[];
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>;
}

type NavigatorExtended = Navigator & {
  userAgentData?: NavigatorUAData;
  deviceMemory?: number;
  connection?: {
    effectiveType?: string;
    downlink?: number;
    rtt?: number;
    saveData?: boolean;
    type?: string;
  };
};

async function collectUserAgentData(
  nav: NavigatorExtended
): Promise<Record<string, unknown> | null> {
  const uaData = nav.userAgentData;
  if (!uaData) return null;

  const base: Record<string, unknown> = {
    brands: uaData.brands ?? [],
    mobile: uaData.mobile ?? null,
    platform: uaData.platform ?? null,
  };

  try {
    if (uaData.getHighEntropyValues) {
      const high = await uaData.getHighEntropyValues([
        'architecture',
        'bitness',
        'model',
        'platformVersion',
        'uaFullVersion',
        'fullVersionList',
        'wow64',
      ]);
      Object.assign(base, high);
    }
  } catch {
    // High-entropy hints may be denied; the low-entropy data is still useful.
  }
  return base;
}

/** Builds the acceptance record with everything the browser exposes. */
export async function buildDisclaimerAcceptanceRecord(
  appLanguage: AppLanguage = getCurrentLanguage()
): Promise<DisclaimerAcceptanceRecord> {
  const now = new Date();
  const nav = navigator as NavigatorExtended;
  const content = getDisclaimerContent(appLanguage);

  let timeZone: string | null = null;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    timeZone = null;
  }

  const conn = nav.connection;

  return {
    accepted: true,
    version: DISCLAIMER_VERSION,
    appLanguage,
    disclaimerTitle: content.title,
    disclaimerText: content.paragraphs,
    checkboxLabel: content.checkboxLabel,

    acceptedAtIso: now.toISOString(),
    acceptedAtEpochMs: now.getTime(),
    acceptedAtLocal: now.toString(),
    timeZone,
    timezoneOffsetMinutes: now.getTimezoneOffset(),

    userAgent: nav.userAgent,
    userAgentData: await collectUserAgentData(nav),
    platform: nav.platform ?? null,
    vendor: nav.vendor ?? null,
    language: nav.language ?? null,
    languages: [...(nav.languages ?? [])],
    cookieEnabled: nav.cookieEnabled ?? null,
    doNotTrack: nav.doNotTrack ?? null,
    online: nav.onLine ?? null,
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemoryGb: nav.deviceMemory ?? null,
    maxTouchPoints: nav.maxTouchPoints ?? null,
    connection: conn
      ? {
          effectiveType: conn.effectiveType ?? null,
          downlink: conn.downlink ?? null,
          rtt: conn.rtt ?? null,
          saveData: conn.saveData ?? null,
          type: conn.type ?? null,
        }
      : null,

    screen:
      typeof screen !== 'undefined'
        ? {
            width: screen.width,
            height: screen.height,
            availWidth: screen.availWidth,
            availHeight: screen.availHeight,
            colorDepth: screen.colorDepth,
            pixelDepth: screen.pixelDepth,
            orientation: screen.orientation?.type ?? null,
          }
        : null,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
    },
    displayModeStandalone:
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)').matches
        : null,

    pageUrl: window.location.href,
    origin: window.location.origin,
    referrer: document.referrer || null,
    pageTitle: document.title,
  };
}

/** Returns the stored acceptance for the current disclaimer version, if any. */
export function readDisclaimerAcceptance(): DisclaimerAcceptanceRecord | null {
  try {
    const raw = localStorage.getItem(DISCLAIMER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DisclaimerAcceptanceRecord>;
    if (parsed?.accepted === true && parsed.version === DISCLAIMER_VERSION) {
      return parsed as DisclaimerAcceptanceRecord;
    }
  } catch {
    // Corrupted entry: treat as not accepted.
  }
  return null;
}

export function hasAcceptedDisclaimer(): boolean {
  return readDisclaimerAcceptance() !== null;
}

/** Collects the context and persists the acceptance in localStorage. */
export async function saveDisclaimerAcceptance(
  appLanguage: AppLanguage = getCurrentLanguage()
): Promise<DisclaimerAcceptanceRecord> {
  const record = await buildDisclaimerAcceptanceRecord(appLanguage);
  localStorage.setItem(DISCLAIMER_STORAGE_KEY, JSON.stringify(record));
  return record;
}
