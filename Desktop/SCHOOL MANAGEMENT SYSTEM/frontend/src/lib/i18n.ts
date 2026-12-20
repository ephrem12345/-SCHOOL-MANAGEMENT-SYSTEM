'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CORE_LANGUAGES,
  addResourceBundle,
  applyServerTranslationOverrides,
  auditTranslationCoverage,
  changeI18nLanguage,
  clearMissingKeyReport,
  ensureLanguageLoaded,
  getCurrentLanguage,
  getDefaultLanguage,
  getLoadedPackSync,
  getMissingKeyReport,
  getRegisteredLanguages,
  i18nInstance,
  loadAllCoreLanguagePacks,
  normalizeFrontendLang,
  setRegisteredLanguages,
  subscribeI18n,
  translateApiError,
  translateKey,
  type TranslateOptions,
} from './i18n/engine';
import { HUMAN_REVIEW_ITEMS } from './i18n/reviewRegistry';
import { enPack } from './i18n/packs/en';
import { amPack } from './i18n/packs/am';
import { omPack } from './i18n/packs/om';
import { tiPack } from './i18n/packs/ti';
import { soPack } from './i18n/packs/so';
import { aaPack } from './i18n/packs/aa';
import { sidPack } from './i18n/packs/sid';
import {
  CORE_LANGUAGE_CODES,
  I18N_NAMESPACES,
  type I18nNamespace,
  type LanguageCode,
  type LanguagePack,
} from './i18n/types';

export type {
  CoreLanguageCode,
  HumanReviewItem,
  I18nNamespace,
  LanguageCode,
  LanguageMeta,
  LanguagePack,
  ReviewStatus,
  TranslationCoverageEntry,
} from './i18n/types';

export {
  CORE_LANGUAGE_CODES,
  CORE_LANGUAGES,
  HUMAN_REVIEW_ITEMS,
  I18N_NAMESPACES,
  addResourceBundle,
  applyServerTranslationOverrides,
  auditTranslationCoverage,
  changeI18nLanguage,
  clearMissingKeyReport,
  ensureLanguageLoaded,
  getCurrentLanguage,
  getDefaultLanguage,
  getMissingKeyReport,
  getRegisteredLanguages,
  i18nInstance,
  loadAllCoreLanguagePacks,
  normalizeFrontendLang,
  setRegisteredLanguages,
  subscribeI18n,
  translateApiError,
  translateKey,
};

const SYNC_PACKS: Record<string, LanguagePack> = {
  en: enPack,
  am: amPack,
  om: omPack,
  ti: tiPack,
  so: soPack,
  aa: aaPack,
  sid: sidPack,
};

export const LANGUAGES = CORE_LANGUAGES.map((l) => ({
  code: l.code,
  label: l.label,
  nativeName: l.nativeName,
}));

export interface TranslationDict {
  brandTitle: string;
  executiveSubtitle: string;
  welcomePrefix: string;
  ethiopianDateLabel: string;
  gregorianDateLabel: string;
  notificationsTitle: string;
  noNotifications: string;
  signOut: string;
  schoolHeadSignIn: string;
  mfaTitle: string;
  mfaEnrollTitle: string;
  mfaSubtitle: string;
  mfaVerifySubtitle: string;
  mfaEnrollSubtitle: string;
  username: string;
  password: string;
  mfaCode: string;
  mfaRecoveryCode: string;
  signInBtn: string;
  verifyBtn: string;
  mfaConfirmEnrollBtn: string;
  mfaScanPrompt: string;
  mfaManualSetupTitle: string;
  mfaSecretLabel: string;
  mfaEnrollSteps: readonly string[];
  recoveryCodesTitle: string;
  recoveryCodesSubtitle: string;
  recoveryCodesWarning: string;
  copyCodes: string;
  copiedCodes: string;
  downloadCodes: string;
  printCodes: string;
  continueToPortal: string;
  useRecoveryCode: string;
  totalStudents: string;
  totalTeachers: string;
  pendingApprovals: string;
  auditIntegrity: string;
  securityStatus: string;
  overview: string;
  students: string;
  staff: string;
  academics: string;
  exams: string;
  finance: string;
  approvals: string;
  departments: string;
  announcements: string;
  reports: string;
  security: string;
  settings: string;
  approve: string;
  reject: string;
  exportPdf: string;
  exportXlsx: string;
}

function buildLegacyDict(code: LanguageCode): TranslationDict {
  const normalized = normalizeFrontendLang(code);
  const pack = SYNC_PACKS[normalized] ?? getLoadedPackSync(normalized);
  const common = { ...enPack.common, ...(pack.common ?? {}) };
  const nav = { ...enPack.navigation, ...(pack.navigation ?? {}) };
  const auth = { ...enPack.auth, ...(pack.auth ?? {}) };
  const academic = { ...enPack.academic, ...(pack.academic ?? {}) };
  const ops = { ...enPack.operations, ...(pack.operations ?? {}) };

  return {
    brandTitle: common.brandTitle,
    executiveSubtitle: common.executiveSubtitle,
    welcomePrefix: common.welcomePrefix,
    ethiopianDateLabel: common.ethiopianDateLabel,
    gregorianDateLabel: common.gregorianDateLabel,
    notificationsTitle: common.notificationsTitle,
    noNotifications: common.noNotifications,
    signOut: nav.signOut,
    schoolHeadSignIn: auth.schoolHeadSignIn,
    mfaTitle: auth.mfaTitle,
    mfaEnrollTitle: auth.mfaEnrollTitle,
    mfaSubtitle: auth.mfaSubtitle,
    mfaVerifySubtitle: auth.mfaVerifySubtitle,
    mfaEnrollSubtitle: auth.mfaEnrollSubtitle,
    username: auth.username,
    password: auth.password,
    mfaCode: auth.mfaCode,
    mfaRecoveryCode: auth.mfaRecoveryCode,
    signInBtn: auth.signInBtn,
    verifyBtn: auth.verifyBtn,
    mfaConfirmEnrollBtn: auth.mfaConfirmEnrollBtn,
    mfaScanPrompt: auth.mfaScanPrompt,
    mfaManualSetupTitle: auth.mfaManualSetupTitle,
    mfaSecretLabel: auth.mfaSecretLabel,
    mfaEnrollSteps: [
      auth.mfaEnrollStep1,
      auth.mfaEnrollStep2,
      auth.mfaEnrollStep3,
      auth.mfaEnrollStep4,
      auth.mfaEnrollStep5,
      auth.mfaEnrollStep6,
      auth.mfaEnrollStep7,
    ],
    recoveryCodesTitle: auth.recoveryCodesTitle,
    recoveryCodesSubtitle: auth.recoveryCodesSubtitle,
    recoveryCodesWarning: auth.recoveryCodesWarning,
    copyCodes: auth.copyCodes,
    copiedCodes: auth.copiedCodes,
    downloadCodes: auth.downloadCodes,
    printCodes: auth.printCodes,
    continueToPortal: auth.continueToPortal,
    useRecoveryCode: auth.useRecoveryCode,
    totalStudents: academic.totalStudents,
    totalTeachers: academic.totalTeachers,
    pendingApprovals: ops.pendingApprovals,
    auditIntegrity: ops.auditChainTitle,
    securityStatus: ops.socStatusLabel,
    overview: nav['nav.overview'],
    students: nav['nav.students'],
    staff: nav['nav.staff'],
    academics: nav['nav.academics'],
    exams: nav['nav.exams'],
    finance: nav['nav.finance'],
    approvals: nav['nav.approvals'],
    departments: nav['nav.departments'],
    announcements: nav['nav.announcements'],
    reports: nav['nav.reports'],
    security: nav['nav.security'],
    settings: nav.settingsLink,
    approve: common.approve,
    reject: common.reject,
    exportPdf: common.exportPdf,
    exportXlsx: common.exportXlsx,
  };
}

export function t(lang: LanguageCode): TranslationDict {
  return buildLegacyDict(lang);
}

export function useTranslation(defaultNs: I18nNamespace = 'common') {
  const [language, setLanguage] = useState<LanguageCode>(() => getCurrentLanguage());
  const [, setVersion] = useState(0);

  useEffect(() => {
    return subscribeI18n((nextLang) => {
      setLanguage(nextLang);
      setVersion((v) => v + 1);
    });
  }, []);

  const tr = useCallback(
    (key: string, opts?: Omit<TranslateOptions, 'ns'> & { ns?: I18nNamespace }) =>
      translateKey(key, { ns: defaultNs, lng: language, ...opts }),
    [defaultNs, language]
  );

  return {
    t: tr,
    i18n: i18nInstance,
    language,
    ready: true,
  };
}
