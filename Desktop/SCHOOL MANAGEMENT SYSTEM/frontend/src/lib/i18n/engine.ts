import { enPack } from './packs/en';
import { HUMAN_REVIEW_ITEMS } from './reviewRegistry';
import {
  CORE_LANGUAGE_CODES,
  I18N_NAMESPACES,
  type CoreLanguageCode,
  type I18nNamespace,
  type LanguageCode,
  type LanguageMeta,
  type LanguagePack,
  type TranslationCoverageEntry,
} from './types';

export const CORE_LANGUAGES: LanguageMeta[] = [
  {
    code: 'en',
    label: 'English',
    nativeName: 'English',
    locale: 'en-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    isDefault: true,
    fallbackCode: 'en',
  },
  {
    code: 'am',
    label: 'Amharic',
    nativeName: 'አማርኛ',
    locale: 'am-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'en',
  },
  {
    code: 'om',
    label: 'Afaan Oromo',
    nativeName: 'Afaan Oromoo',
    locale: 'om-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'en',
  },
  {
    code: 'ti',
    label: 'Tigrinya',
    nativeName: 'ትግርኛ',
    locale: 'ti-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'am',
  },
  {
    code: 'so',
    label: 'Somali',
    nativeName: 'Af-Soomaali',
    locale: 'so-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'en',
  },
  {
    code: 'aa',
    label: 'Afar',
    nativeName: 'Qafar af',
    locale: 'aa-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'en',
  },
  {
    code: 'sid',
    label: 'Sidama',
    nativeName: 'Sidaamu Afoo',
    locale: 'sid-ET',
    direction: 'ltr',
    calendarDefault: 'ETHIOPIAN',
    fontFamily: "'Noto Sans Ethiopic', 'Nyala', 'Ebrima', Inter, ui-sans-serif, system-ui, sans-serif",
    isCore: true,
    fallbackCode: 'en',
  },
];

type Listener = (lang: LanguageCode) => void;

const loadedPacks = new Map<string, Partial<LanguagePack>>([['en', enPack]]);
const serverOverrides = new Map<string, Partial<LanguagePack>>();
const missingKeyEvents = new Map<string, { lang: string; ns: string; key: string; count: number }>();
const listeners = new Set<Listener>();

let currentLanguage: LanguageCode = 'en';
let defaultLanguage: LanguageCode = 'en';
let registeredLanguages: LanguageMeta[] = [...CORE_LANGUAGES];
let loadingPromises = new Map<string, Promise<void>>();

async function dynamicImportCorePack(code: string): Promise<LanguagePack | null> {
  switch (code) {
    case 'en':
      return enPack;
    case 'am':
      return (await import('./packs/am')).amPack;
    case 'om':
      return (await import('./packs/om')).omPack;
    case 'ti':
      return (await import('./packs/ti')).tiPack;
    case 'so':
      return (await import('./packs/so')).soPack;
    case 'aa':
      return (await import('./packs/aa')).aaPack;
    case 'sid':
      return (await import('./packs/sid')).sidPack;
    default:
      return null;
  }
}

export function normalizeFrontendLang(raw?: string | null): LanguageCode {
  if (!raw) return defaultLanguage || 'en';
  const cleaned = raw.trim().toLowerCase();
  if (registeredLanguages.some((l) => l.code === cleaned)) {
    return cleaned;
  }
  const base = cleaned.split('-')[0] ?? 'en';
  if (registeredLanguages.some((l) => l.code === base)) {
    return base;
  }
  return defaultLanguage || 'en';
}

export async function ensureLanguageLoaded(code: string): Promise<LanguageMeta | undefined> {
  const normalized = normalizeFrontendLang(code);
  const existingMeta = registeredLanguages.find((l) => l.code === normalized);

  if (!loadedPacks.has(normalized)) {
    let pending = loadingPromises.get(normalized);
    if (!pending) {
      pending = (async () => {
        const pack = await dynamicImportCorePack(normalized);
        if (pack) {
          loadedPacks.set(normalized, pack);
        }
        const fallback = existingMeta?.fallbackCode;
        if (fallback && fallback !== 'en' && !loadedPacks.has(fallback)) {
          const fbPack = await dynamicImportCorePack(fallback);
          if (fbPack) loadedPacks.set(fallback, fbPack);
        }
      })().finally(() => {
        loadingPromises.delete(normalized);
      });
      loadingPromises.set(normalized, pending);
    }
    await pending;
  }

  return existingMeta;
}

export async function loadAllCoreLanguagePacks(): Promise<Record<CoreLanguageCode, LanguagePack>> {
  const entries = await Promise.all(
    CORE_LANGUAGE_CODES.map(async (code) => {
      await ensureLanguageLoaded(code);
      return [code, loadedPacks.get(code) as LanguagePack] as const;
    })
  );
  return Object.fromEntries(entries) as Record<CoreLanguageCode, LanguagePack>;
}

export function setRegisteredLanguages(langs: LanguageMeta[], nextDefault?: string): void {
  if (langs.length > 0) {
    registeredLanguages = langs;
  }
  if (nextDefault) {
    defaultLanguage = nextDefault;
  }
  for (const fn of listeners) fn(currentLanguage);
}

export function getRegisteredLanguages(): LanguageMeta[] {
  return registeredLanguages;
}

export function applyServerTranslationOverrides(
  overrides: Record<string, Record<string, Record<string, string>>>
): void {
  serverOverrides.clear();
  for (const [langCode, nsMap] of Object.entries(overrides || {})) {
    const cleanLang = langCode.trim().toLowerCase();
    const pack: Partial<LanguagePack> = {};
    for (const [ns, dict] of Object.entries(nsMap || {})) {
      pack[ns as I18nNamespace] = { ...dict };
    }
    serverOverrides.set(cleanLang, pack);
  }
  for (const fn of listeners) fn(currentLanguage);
}

export function addResourceBundle(
  langCode: string,
  ns: I18nNamespace,
  resources: Record<string, string>
): void {
  const code = langCode.trim().toLowerCase();
  const current = loadedPacks.get(code) ?? {};
  loadedPacks.set(code, {
    ...current,
    [ns]: { ...(current[ns] ?? {}), ...resources },
  });
  for (const fn of listeners) fn(currentLanguage);
}

export async function changeI18nLanguage(langCode: string): Promise<LanguageCode> {
  const normalized = normalizeFrontendLang(langCode);
  await ensureLanguageLoaded(normalized);
  currentLanguage = normalized;
  for (const fn of listeners) fn(currentLanguage);
  return currentLanguage;
}

export function getCurrentLanguage(): LanguageCode {
  return currentLanguage;
}

export function getDefaultLanguage(): LanguageCode {
  return defaultLanguage;
}

export function subscribeI18n(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface TranslateOptions {
  ns?: I18nNamespace;
  lng?: LanguageCode;
  defaultValue?: string;
  [key: string]: unknown;
}

function interpolate(template: string, vars?: Record<string, unknown>): string {
  if (!vars) return template;
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}|\{([\w.-]+)\}/g, (match, k1, k2) => {
    const key = k1 ?? k2;
    if (key in vars && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return match;
  });
}

function lookupRaw(lang: string, ns: I18nNamespace, key: string): string | undefined {
  const overrideVal = serverOverrides.get(lang)?.[ns]?.[key];
  if (typeof overrideVal === 'string' && overrideVal.length > 0) return overrideVal;
  const packVal = loadedPacks.get(lang)?.[ns]?.[key];
  if (typeof packVal === 'string' && packVal.length > 0) return packVal;
  return undefined;
}

function humanizeKey(key: string): string {
  const tail = key.includes('.') ? key.split('.').pop() || key : key;
  return tail
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Resolves a translation key across `overrides -> targetPack -> fallbackLang -> defaultLang -> en -> defaultValue`
 * using `i18next`-style syntax (`ns:key.subkey` or `(key, { ns })`). Tracks missing keys without exposing raw keys to users.
 */
export function translateKey(keyOrNamespaced: string, options?: TranslateOptions): string {
  let ns: I18nNamespace = options?.ns ?? 'common';
  let key = keyOrNamespaced;
  if (keyOrNamespaced.includes(':')) {
    const idx = keyOrNamespaced.indexOf(':');
    const candidateNs = keyOrNamespaced.slice(0, idx) as I18nNamespace;
    if (I18N_NAMESPACES.includes(candidateNs)) {
      ns = candidateNs;
      key = keyOrNamespaced.slice(idx + 1);
    }
  }

  const targetLang = normalizeFrontendLang(options?.lng ?? currentLanguage);
  const meta = registeredLanguages.find((l) => l.code === targetLang);
  const candidateLangs = Array.from(
    new Set([targetLang, meta?.fallbackCode || 'en', defaultLanguage || 'en', 'en'])
  );

  for (let i = 0; i < candidateLangs.length; i++) {
    const candidate = candidateLangs[i]!;
    const hit = lookupRaw(candidate, ns, key);
    if (hit !== undefined) {
      if (i > 0 && targetLang !== 'en') {
        const eventKey = `${targetLang}:${ns}:${key}`;
        const prev = missingKeyEvents.get(eventKey);
        missingKeyEvents.set(eventKey, {
          lang: targetLang,
          ns,
          key,
          count: (prev?.count ?? 0) + 1,
        });
      }
      return interpolate(hit, options);
    }
  }

  const eventKey = `${targetLang}:${ns}:${key}`;
  const prev = missingKeyEvents.get(eventKey);
  missingKeyEvents.set(eventKey, {
    lang: targetLang,
    ns,
    key,
    count: (prev?.count ?? 0) + 1,
  });

  if (options?.defaultValue) {
    return interpolate(options.defaultValue, options);
  }
  return humanizeKey(key);
}

export function getMissingKeyReport(): Array<{ lang: string; ns: string; key: string; count: number }> {
  return Array.from(missingKeyEvents.values());
}

export function clearMissingKeyReport(): void {
  missingKeyEvents.clear();
}

export function translateApiError(
  code?: string | null,
  serverMessage?: string | null,
  lng?: LanguageCode,
  detail?: string | null
): string {
  const normalizedCode = (code || '').trim().toUpperCase();
  const lang = normalizeFrontendLang(lng ?? currentLanguage);
  const trimmedMsg = (serverMessage || '').trim();
  const trimmedDetail = (detail || '').trim();
  const genericForbiddenMessages = new Set([
    'forbidden',
    'forbidden: insufficient authorized permissions',
    'access denied',
    'access forbidden: you lack required permissions for this action.',
  ]);
  const genericValidationMessages = new Set([
    'validation error',
    'validation failed',
    'invalid input',
    'bad request',
    'invalid request',
    'request validation failed',
    'please review the highlighted input fields and try again.',
  ]);

  if (normalizedCode) {
    const key = `errors:${normalizedCode}`;
    const hit = lookupRaw(lang, 'errors', normalizedCode) ?? lookupRaw('en', 'errors', normalizedCode);
    if (hit) {
      if (normalizedCode === 'FORBIDDEN') {
        const hasSpecificServerMessage =
          Boolean(trimmedMsg) && !genericForbiddenMessages.has(trimmedMsg.toLowerCase());
        if (lang === 'en' && hasSpecificServerMessage) {
          return trimmedMsg;
        }
        if (lang === 'en' && trimmedDetail) {
          return `${hit} (${trimmedDetail})`;
        }
      }
      if (normalizedCode === 'VALIDATION_ERROR') {
        if (trimmedDetail) {
          return lang === 'en' ? trimmedDetail : `${hit} (${trimmedDetail})`;
        }
        const hasSpecificValidationMessage =
          Boolean(trimmedMsg) && !genericValidationMessages.has(trimmedMsg.toLowerCase());
        if (lang === 'en' && hasSpecificValidationMessage) {
          return trimmedMsg;
        }
      }
      return hit;
    }
    void translateKey(key, { lng: lang, defaultValue: serverMessage || 'Request failed.' });
  }
  if (trimmedMsg) return trimmedMsg;
  return translateKey('errors:UNKNOWN_ERROR', { lng });
}

export function getLoadedPackSync(code: string): Partial<LanguagePack> {
  return loadedPacks.get(code) ?? enPack;
}

export function auditTranslationCoverage(
  packs: Record<string, LanguagePack>
): TranslationCoverageEntry[] {
  const results: TranslationCoverageEntry[] = [];
  for (const [langCode, pack] of Object.entries(packs)) {
    for (const ns of I18N_NAMESPACES) {
      const enNs = enPack[ns];
      const langNs = pack[ns] ?? {};
      const requiredKeys = Object.keys(enNs);
      const missingKeys: string[] = [];
      let translatedDistinctCount = 0;
      let fallbackEnglishCount = 0;

      for (const k of requiredKeys) {
        const val = langNs[k];
        if (typeof val !== 'string' || val.trim().length === 0 || val === `${ns}:${k}` || val === k) {
          missingKeys.push(k);
        } else if (langCode === 'en' || val !== enNs[k]) {
          translatedDistinctCount++;
        } else {
          fallbackEnglishCount++;
        }
      }

      const needsReviewCount = HUMAN_REVIEW_ITEMS.filter(
        (item) => item.languageCode === langCode && item.namespace === ns
      ).length;

      results.push({
        languageCode: langCode,
        namespace: ns,
        totalRequired: requiredKeys.length,
        translatedDistinctCount,
        fallbackEnglishCount,
        missingKeys,
        completenessPct:
          requiredKeys.length === 0
            ? 100
            : Math.round(((requiredKeys.length - missingKeys.length) / requiredKeys.length) * 100),
        needsReviewCount,
      });
    }
  }
  return results;
}

export const i18nInstance = {
  get language() {
    return currentLanguage;
  },
  get defaultLanguage() {
    return defaultLanguage;
  },
  get languages() {
    return registeredLanguages;
  },
  t: translateKey,
  changeLanguage: changeI18nLanguage,
  loadNamespaces: async (_ns: I18nNamespace | I18nNamespace[]) => ensureLanguageLoaded(currentLanguage),
  hasResourceBundle: (lang: string, ns: I18nNamespace) => Boolean(loadedPacks.get(lang)?.[ns]),
  addResourceBundle,
};
