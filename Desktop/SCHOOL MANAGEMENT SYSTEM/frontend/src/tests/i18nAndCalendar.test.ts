import { describe, it, expect } from 'vitest';
import { DIRECTOR_NAV_ITEMS } from '../lib/navigation';
import { SOC_NAV_ITEMS } from '../components/soc/socNav';
import { LANGUAGES, t } from '../lib/i18n';
import { formatSchoolDate, formatAddisTime } from '../lib/ethiopianCalendar';

describe('AMHSMS Frontend Localization, Navigation & Ethiopian Calendar', () => {
  it('defines all 38 required Director sidebar navigation items with unique IDs and permissions', () => {
    expect(DIRECTOR_NAV_ITEMS.length).toBe(38);
    const ids = new Set(DIRECTOR_NAV_ITEMS.map((i) => i.id));
    expect(ids.size).toBe(38);
    for (const item of DIRECTOR_NAV_ITEMS) {
      expect(item.permission.length).toBeGreaterThan(3);
      expect(item.href.startsWith('/')).toBe(true);
    }
  });

  it('supports all 7 required Ethiopian and English localization packs', () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(codes).toEqual(['en', 'am', 'om', 'ti', 'so', 'aa', 'sid']);
    for (const code of codes) {
      const dict = t(code);
      expect(dict.brandTitle).toBe('AMHSMS');
      expect(dict.welcomePrefix.length).toBeGreaterThan(1);
      expect(dict.mfaTitle.length).toBeGreaterThan(3);
      expect(dict.approve.length).toBeGreaterThan(1);
      expect(dict.signInBtn).not.toBe('Continue to MFA Verification');
      expect(dict.mfaEnrollSteps).toHaveLength(7);
      expect(dict.mfaConfirmEnrollBtn.length).toBeGreaterThan(2);
      expect(dict.recoveryCodesWarning.length).toBeGreaterThan(5);
    }

    const enDict = t('en');
    const amDict = t('am');
    expect(enDict.mfaEnrollSteps[0]).toBe('Open Google Authenticator.');
    expect(enDict.mfaEnrollSteps[6]).toBe('Click Confirm Enrollment.');
    expect(amDict.mfaEnrollTitle.length).toBeGreaterThan(5);
    expect(amDict.recoveryCodesTitle.length).toBeGreaterThan(5);
  });

  it('accurately converts Gregorian timestamps to Ethiopian Calendar and EAT timezone', () => {
    // Sep 11, 2023 G.C. = Pagume 6, 2015 E.C. (Ethiopian leap day)
    expect(formatSchoolDate('2023-09-11T10:00:00Z', 'ETHIOPIAN', 'en')).toBe('Pagume 6, 2015 E.C.');
    // Sep 11, 2025 G.C. = Meskerem 1, 2018 E.C.
    const eth = formatSchoolDate('2025-09-11T10:00:00Z', 'ETHIOPIAN', 'en');
    expect(eth).toBe('Meskerem 1, 2018 E.C.');
    // Dec 14, 2026 G.C. = Tahsas 5, 2019 E.C.
    expect(formatSchoolDate('2026-12-14T10:00:00Z', 'ETHIOPIAN', 'en')).toBe('Tahsas 5, 2019 E.C.');

    const ethAm = formatSchoolDate('2025-09-11T10:00:00Z', 'ETHIOPIAN', 'am');
    expect(ethAm).toBe('መስከረም 1፣ 2018 ዓ.ም.');

    const gc = formatSchoolDate('2025-09-11T10:00:00Z', 'GREGORIAN', 'en');
    expect(gc).toContain('2025');

    const eat = formatAddisTime('2025-09-11T10:00:00Z');
    expect(eat).toBe('13:00 EAT');
  });

  it('defines all 22 required SOC Cybersecurity Monitoring navigation items', () => {
    expect(SOC_NAV_ITEMS.length).toBe(22);
    const ids = new Set(SOC_NAV_ITEMS.map((i) => i.id));
    expect(ids.size).toBe(22);
    for (const item of SOC_NAV_ITEMS) {
      expect(item.permission.length).toBeGreaterThan(3);
    }
  });
});
