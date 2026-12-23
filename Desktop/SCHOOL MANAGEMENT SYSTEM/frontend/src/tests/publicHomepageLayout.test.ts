import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { translateKey, changeI18nLanguage } from '../lib/i18n';
import { CORE_LANGUAGE_CODES } from '../lib/i18n/types';

const SRC_ROOT = path.resolve(__dirname, '..');
const FRONTEND_ROOT = path.resolve(SRC_ROOT, '..');

describe('Public Homepage CSS Root Cause, Layout Structure & Admission Arrangement', () => {
  it('configures dev/prod Next.js distDir isolation and workspace tracing root in next.config.ts', () => {
    const nextCfg = fs.readFileSync(path.join(FRONTEND_ROOT, 'next.config.ts'), 'utf8');
    expect(nextCfg).toContain('PHASE_DEVELOPMENT_SERVER');
    expect(nextCfg).toContain("'.next-dev'");
    expect(nextCfg).toContain("'.next'");
    expect(nextCfg).toContain('outputFileTracingRoot');
  });

  it('scopes Tailwind v4 base & component rules cleanly in globals.css and ethiopic.css', () => {
    const globals = fs.readFileSync(path.join(SRC_ROOT, 'app/globals.css'), 'utf8');
    const ethiopic = fs.readFileSync(path.join(SRC_ROOT, 'app/ethiopic.css'), 'utf8');

    expect(globals).toContain('@import "tailwindcss";');
    expect(globals).toContain('@layer base');
    expect(globals).toContain('@layer components');
    expect(globals).toContain('.amhsms-hero-banner');
    expect(globals).toContain('.amhsms-card');
    expect(globals).toContain('.amhsms-section-panel');
    expect(globals).toContain('.amhsms-footer');
    expect(ethiopic).toContain('@layer base');
  });

  it('arranges header, welcome banner, 4-section responsive admission card, separate tracker, announcements and footer', () => {
    const layoutSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/PublicLayout.tsx'), 'utf8');
    const portalSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/PublicAdmissionsPortal.tsx'), 'utf8');
    const homeSrc = fs.readFileSync(path.join(SRC_ROOT, 'app/home/page.tsx'), 'utf8');
    const applySrc = fs.readFileSync(path.join(SRC_ROOT, 'app/apply/page.tsx'), 'utf8');

    expect(layoutSrc).toContain('SchoolCrestLogo');
    expect(layoutSrc).toContain('schoolLocation');
    expect(layoutSrc).toContain('amhsms-footer');

    expect(portalSrc).toContain('/public/school-info');
    expect(portalSrc).toContain('/public/admissions/apply');
    expect(portalSrc).toContain('/public/admissions/status/');
    expect(portalSrc).toContain('sectionPersonalInfo');
    expect(portalSrc).toContain('sectionAcademicInfo');
    expect(portalSrc).toContain('sectionPreviousEducation');
    expect(portalSrc).toContain('sectionGuardianInfo');
    expect(portalSrc).toContain('grid-cols-1 md:grid-cols-2');
    expect(portalSrc).toContain('id="admission-application"');
    expect(portalSrc).toContain('id="application-tracker"');
    expect(portalSrc).toContain('id="announcements"');

    expect(homeSrc).toContain('PublicLayout');
    expect(homeSrc).toContain('PublicAdmissionsPortal');
    expect(applySrc).toContain('PublicLayout');
    expect(applySrc).toContain('PublicAdmissionsPortal');
  });

  it('provides all new homepage & admission section translations across all 7 languages', async () => {
    const keys = [
      'schoolLocation',
      'sectionPersonalInfo',
      'sectionAcademicInfo',
      'sectionPreviousEducation',
      'sectionGuardianInfo',
      'navTrackStatus',
      'navAnnouncements',
      'ctaTrackApp',
      'quickLinksTitle',
      'contactInfoTitle',
    ];

    for (const lang of CORE_LANGUAGE_CODES) {
      await changeI18nLanguage(lang);
      for (const k of keys) {
        const val = translateKey(`public:${k}`, { lng: lang });
        expect(val.trim().length, `${lang}:public:${k}`).toBeGreaterThan(2);
        expect(val).not.toBe(k);
      }
    }
  });
});
