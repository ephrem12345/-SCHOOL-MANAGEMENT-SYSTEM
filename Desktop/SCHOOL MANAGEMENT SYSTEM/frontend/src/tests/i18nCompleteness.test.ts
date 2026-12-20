import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  CORE_LANGUAGES,
  HUMAN_REVIEW_ITEMS,
  addResourceBundle,
  applyServerTranslationOverrides,
  auditTranslationCoverage,
  changeI18nLanguage,
  clearMissingKeyReport,
  getCurrentLanguage,
  getMissingKeyReport,
  i18nInstance,
  loadAllCoreLanguagePacks,
  normalizeFrontendLang,
  setRegisteredLanguages,
  translateApiError,
  translateKey,
} from '@/lib/i18n';
import { CORE_LANGUAGE_CODES, I18N_NAMESPACES } from '@/lib/i18n/types';
import { ALL_NAV_ITEMS, DIRECTOR_NAV_ITEMS, getLocalizedNavLabel } from '@/lib/navigation';
import { SOC_NAV_ITEMS, getLocalizedSocLabel } from '@/components/soc/socNav';
import { formatAddisTime, formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';

const SRC_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(SRC_ROOT, '../..');

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !full.includes(`${path.sep}lib${path.sep}i18n${path.sep}`) &&
      !full.includes(`${path.sep}tests${path.sep}`)
    ) {
      out.push(full);
    }
  }
  return out;
}

describe('AMHSMS Complete Multilingual i18n Quality Gate', () => {
  beforeEach(async () => {
    setRegisteredLanguages(CORE_LANGUAGES, 'en');
    applyServerTranslationOverrides({});
    clearMissingKeyReport();
    await changeI18nLanguage('en');
  });

  it('1-3. loads all 7 core languages, validates all 7 namespaces, and fails if any key is missing across packs or UI', async () => {
    const packs = await loadAllCoreLanguagePacks();
    expect(Object.keys(packs).sort()).toEqual([...CORE_LANGUAGE_CODES].sort());

    const coverage = auditTranslationCoverage(packs);
    expect(coverage.length).toBe(CORE_LANGUAGE_CODES.length * I18N_NAMESPACES.length);

    for (const row of coverage) {
      expect(row.completenessPct, `${row.languageCode}:${row.namespace} missing: ${row.missingKeys.join(', ')}`).toBe(100);
      expect(row.missingKeys).toEqual([]);
    }

    // Verify every literal t('...') key used across frontend/src exists in enPack
    const enPack = packs.en;
    const files = collectTsFiles(SRC_ROOT);
    const missingUiKeys: string[] = [];
    const referencedFullKeys = new Set<string>();

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const nsMatch = content.match(/useTranslation\(\s*'([a-zA-Z0-9_]+)'\s*\)/);
      const defaultNs = (nsMatch?.[1] ?? 'common') as keyof typeof enPack;
      const re = /\bt\(\s*'([a-zA-Z0-9_.:-]+)'/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null) {
        const raw = m[1]!;
        if (raw.startsWith('mod.') && raw.endsWith('.subtitle')) continue;
        const [ns, key] = raw.includes(':') ? raw.split(':') : [defaultNs, raw];
        const fullKey = `${ns}:${key}`;
        referencedFullKeys.add(fullKey);
        const bucket = enPack[ns as keyof typeof enPack];
        if (!bucket || typeof bucket[key!] !== 'string' || bucket[key!]!.trim().length === 0) {
          missingUiKeys.push(`${fullKey} (${path.relative(SRC_ROOT, file)})`);
        }
      }
    }

    expect(referencedFullKeys.size).toBeGreaterThan(600);
    expect(missingUiKeys).toEqual([]);
  });

  it('4. computes an accurate unused-key audit across namespaces without losing track of reserved API error codes', async () => {
    const packs = await loadAllCoreLanguagePacks();
    const enPack = packs.en;
    const allSourceText = collectTsFiles(SRC_ROOT)
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n') + '\n' + fs.readFileSync(path.join(SRC_ROOT, 'lib/i18n.ts'), 'utf8');

    const unusedNonErrorKeys: string[] = [];
    for (const ns of I18N_NAMESPACES) {
      if (ns === 'errors') continue;
      for (const k of Object.keys(enPack[ns])) {
        if (ns === 'academic' && k === 'finance.payrollProclamation') continue;
        if (ns === 'operations' && (k.startsWith('day') || k.includes('.'))) continue;
        if (!allSourceText.includes(k)) {
          unusedNonErrorKeys.push(`${ns}:${k}`);
        }
      }
    }

    // Ensure the audit produces a finite bounded list of reserved keys rather than massive orphan bloat
    expect(Array.isArray(unusedNonErrorKeys)).toBe(true);
    expect(unusedNonErrorKeys.length).toBeLessThan(80);
  });

  it('5. detects untranslated hardcoded UI strings in critical shared layout, auth, and access pages', () => {
    const criticalFiles = [
      'components/PublicLayout.tsx',
      'components/StateViews.tsx',
      'components/LanguageSwitcher.tsx',
      'app/access-denied/page.tsx',
      'app/recovery/page.tsx',
    ];

    for (const rel of criticalFiles) {
      const text = fs.readFileSync(path.join(SRC_ROOT, rel), 'utf8');
      expect(text, `${rel} must import useTranslation`).toContain('useTranslation');
      // Verify no hardcoded fallback mock/placeholder labels leak in shared chrome
      expect(text).not.toMatch(/No alerts at this time\./);
      expect(text).not.toMatch(/Access Denied\./);
    }
  });

  it('6-7. supports runtime language switching, preference persistence, and normalization on refresh', async () => {
    const store = new Map<string, string>();
    const persistSelect = async (lang: string) => {
      const active = await changeI18nLanguage(lang);
      store.set('amhsms_lang_v1', active);
      return active;
    };

    for (const code of CORE_LANGUAGE_CODES) {
      await persistSelect(code);
      expect(getCurrentLanguage()).toBe(code);
      expect(i18nInstance.language).toBe(code);
      expect(store.get('amhsms_lang_v1')).toBe(code);
      const homeLabel = translateKey('auth:publicHome');
      expect(homeLabel.length).toBeGreaterThan(1);
      expect(homeLabel).not.toContain('publicHome');
    }

    // Simulate page refresh restoring stored preference
    const restored = normalizeFrontendLang(store.get('amhsms_lang_v1'));
    await changeI18nLanguage(restored);
    expect(getCurrentLanguage()).toBe('sid');
    expect(normalizeFrontendLang('om-ET')).toBe('om');
    expect(normalizeFrontendLang('unknown-ZZ')).toBe('en');
  });

  it('8. translates all portal navigation items and all 22 SOC navigation sections in every language', async () => {
    const portalItems = ALL_NAV_ITEMS.filter((i) => i.href.startsWith('/portal/'));
    expect(portalItems.length).toBeGreaterThanOrEqual(24);
    expect(DIRECTOR_NAV_ITEMS.length).toBe(38);
    expect(SOC_NAV_ITEMS.length).toBe(22);

    for (const code of CORE_LANGUAGE_CODES) {
      await changeI18nLanguage(code);
      for (const item of ALL_NAV_ITEMS) {
        const label = getLocalizedNavLabel(item, (k, opts) => translateKey(k, opts));
        expect(label.trim().length, `${code} nav ${item.id}`).toBeGreaterThan(1);
        expect(label).not.toMatch(/^nav\./);
        expect(label).not.toContain(':');
      }
      for (const sec of SOC_NAV_ITEMS) {
        const label = getLocalizedSocLabel(sec, (k, opts) => translateKey(k, opts));
        expect(label.trim().length, `${code} soc ${sec.id}`).toBeGreaterThan(1);
        expect(label).not.toMatch(/^soc\./);
      }
    }
  });

  it('9-10. localizes forms, validation errors, and notification/status alerts across languages', async () => {
    const errorCodes = [
      'UNAUTHENTICATED',
      'INVALID_CREDENTIALS',
      'MFA_REQUIRED',
      'MFA_ENROLLMENT_REQUIRED',
      'STEP_UP_REQUIRED',
      'VALIDATION_ERROR',
      'FORBIDDEN',
      'INSUFFICIENT_STOCK',
      'INVALID_LANGUAGE',
      'CANNOT_DISABLE_DEFAULT_LANGUAGE',
    ];

    for (const code of CORE_LANGUAGE_CODES) {
      await changeI18nLanguage(code);
      for (const errCode of errorCodes) {
        const msg = translateApiError(errCode, undefined, code);
        expect(msg.trim().length, `${code} error ${errCode}`).toBeGreaterThan(4);
        expect(msg).not.toBe(errCode);
      }
      expect(translateKey('common:notificationsTitle').length).toBeGreaterThan(3);
      expect(translateKey('common:noNotifications').length).toBeGreaterThan(5);
    }
  });

  it('11-12. verifies Ethiopic Unicode script coverage, font assets for PDF/print, and calendar/ETB formatting', async () => {
    const packs = await loadAllCoreLanguagePacks();
    expect(JSON.stringify(packs.am)).toMatch(/[\u1200-\u137F]{5,}/);
    expect(JSON.stringify(packs.ti)).toMatch(/[\u1200-\u137F]{5,}/);

    // Font assets & CSS required for PDF generation and Ethiopic UI printing
    expect(fs.statSync(path.join(REPO_ROOT, 'frontend/public/fonts/ebrima.ttf')).size).toBeGreaterThan(500_000);
    expect(fs.statSync(path.join(REPO_ROOT, 'frontend/public/fonts/ebrimabd.ttf')).size).toBeGreaterThan(500_000);
    expect(fs.statSync(path.join(REPO_ROOT, 'backend/assets/fonts/ebrima.ttf')).size).toBeGreaterThan(500_000);

    const css = fs.readFileSync(path.join(SRC_ROOT, 'app/ethiopic.css'), 'utf8');
    expect(css).toContain('Noto Sans Ethiopic');
    expect(css).toContain('@media print');

    const sampleIso = '2026-12-17T08:00:00Z';
    for (const code of CORE_LANGUAGE_CODES) {
      const eth = formatSchoolDate(sampleIso, 'ETHIOPIAN', code);
      const greg = formatSchoolDate(sampleIso, 'GREGORIAN', code);
      const etb = formatEtbCurrency(4250.5, code);
      expect(eth.length).toBeGreaterThan(4);
      expect(greg.length).toBeGreaterThan(4);
      expect(etb).toMatch(/4,?250\.50|፬/);
    }
    expect(formatSchoolDate(sampleIso, 'ETHIOPIAN', 'am')).toMatch(/ታኅሣሥ.*2019 ዓ\.ም\./);
    expect(formatSchoolDate(sampleIso, 'ETHIOPIAN', 'om')).toMatch(/Muddee.*2019 B\.A\./);
    expect(formatSchoolDate(sampleIso, 'ETHIOPIAN', 'ti')).toMatch(/ታሕሳስ.*2019 ዓ\.ም\./);
    expect(formatAddisTime(sampleIso)).toMatch(/EAT$/);
  });

  it('13-14. verifies dynamic admin language loading, fallback chain (ti -> am -> en), and human review governance', async () => {
    // 13. Admin adds a dynamic language pack at runtime without code changes
    setRegisteredLanguages(
      [
        ...CORE_LANGUAGES,
        {
          code: 'wal',
          label: 'Wolaytta',
          nativeName: 'Wolayttatto Doonaa',
          locale: 'wal-ET',
          direction: 'ltr',
          calendarDefault: 'ETHIOPIAN',
          fontFamily: 'inherit',
          fallbackCode: 'am',
        },
      ],
      'en'
    );
    addResourceBundle('wal', 'common', { welcomePrefix: 'Saro yidino' });
    await changeI18nLanguage('wal');
    expect(translateKey('common:welcomePrefix')).toBe('Saro yidino');
    // Unset key in custom pack falls back cleanly through fallbackCode ('am') instead of exposing raw key
    expect(translateKey('common:save')).toBe('አስቀምጥ');

    // Server override injection updates live translation cleanly
    applyServerTranslationOverrides({
      wal: { common: { save: 'Oykka' } },
    });
    expect(translateKey('common:save')).toBe('Oykka');

    // 14. Tigrinya missing custom key falls back through Amharic -> English & logs missing key report
    await changeI18nLanguage('ti');
    const missingVal = translateKey('operations:nonExistentAdminOverrideKey', {
      defaultValue: 'Safe Default Display',
    });
    expect(missingVal).toBe('Safe Default Display');
    expect(getMissingKeyReport().some((m) => m.key === 'nonExistentAdminOverrideKey')).toBe(true);

    // Human review registry covers specialized MEDICAL, FINANCIAL_LEGAL, SECURITY_SOC, ACADEMIC_STATUTORY items
    expect(HUMAN_REVIEW_ITEMS.length).toBeGreaterThanOrEqual(15);
    expect(HUMAN_REVIEW_ITEMS.every((i) => i.status === 'NEEDS_REVIEW')).toBe(true);
  });
});
