export type CoreLanguageCode = 'en' | 'am' | 'om' | 'ti' | 'so' | 'aa' | 'sid';

export type LanguageCode = CoreLanguageCode | (string & {});

export type I18nNamespace =
  | 'common'
  | 'navigation'
  | 'auth'
  | 'public'
  | 'errors'
  | 'academic'
  | 'operations';

export const I18N_NAMESPACES: readonly I18nNamespace[] = [
  'common',
  'navigation',
  'auth',
  'public',
  'errors',
  'academic',
  'operations',
] as const;

export const CORE_LANGUAGE_CODES: readonly CoreLanguageCode[] = [
  'en',
  'am',
  'om',
  'ti',
  'so',
  'aa',
  'sid',
] as const;

export interface LanguageMeta {
  code: LanguageCode;
  label: string;
  nativeName: string;
  locale: string;
  direction: 'ltr' | 'rtl';
  calendarDefault: 'ETHIOPIAN' | 'GREGORIAN';
  fontFamily: string;
  isCore?: boolean;
  isDefault?: boolean;
  fallbackCode?: string;
}

export type NamespaceResources = Record<string, string>;
export type LanguagePack = Record<I18nNamespace, NamespaceResources>;

export type ReviewStatus = 'APPROVED' | 'NEEDS_REVIEW' | 'MACHINE_DRAFT';

export interface HumanReviewItem {
  languageCode: CoreLanguageCode;
  namespace: I18nNamespace;
  key: string;
  domain: 'MEDICAL' | 'FINANCIAL_LEGAL' | 'SECURITY_SOC' | 'ACADEMIC_STATUTORY';
  englishSource: string;
  currentText: string;
  status: ReviewStatus;
  reason: string;
}

export interface TranslationCoverageEntry {
  languageCode: string;
  namespace: I18nNamespace;
  totalRequired: number;
  translatedDistinctCount: number;
  fallbackEnglishCount: number;
  missingKeys: string[];
  completenessPct: number;
  needsReviewCount: number;
}
