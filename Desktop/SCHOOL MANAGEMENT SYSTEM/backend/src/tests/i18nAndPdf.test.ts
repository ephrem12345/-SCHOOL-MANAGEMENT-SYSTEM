import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import {
  I18N_MIGRATION_ID,
  rollbackI18nMigrations,
  runI18nMigrations,
} from '../db/enterpriseSchema.js';
import { ensureI18nSeedData } from '../db/enterpriseSeed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { verifyAuditChain } from '../services/auditService.js';
import {
  ETHIOPIAN_MONTHS_AM,
  ETHIOPIAN_MONTHS_OM,
  ETHIOPIAN_MONTHS_TI,
  formatAddisAbabaTimestamp,
  formatEtbCurrency,
  gregorianToEthiopian,
} from '../utils/ethiopianCalendar.js';

describe('AMHSMS Multilingual Governance, Error Localization, Ethiopian Calendar & PDF Font Suite', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';

  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seedInfo = await seedDatabase(db);
    schoolId = seedInfo.schoolId;
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  async function loginStandard(username: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('AUTHENTICATED');
    return {
      agent,
      csrfToken: res.body.csrfToken as string,
      user: res.body.user as { id: string; roleCode: string },
    };
  }

  const ROLE_TOTP_SECRETS: Record<string, string> = {
    'director.aykel': process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    'sysadmin.aykel': 'KRSXG5CTMVRXEZLUMNQXEZLOMNQXQ===',
    'secofficer.aykel': process.env.SEED_SECOFFICER_TOTP_SECRET || 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    'auditor.aykel': process.env.SEED_AUDITOR_TOTP_SECRET || 'MZXW6YTBOIYW4ZDPNRQXEZLOMNQXQ===',
  };

  async function enrollAndLoginPrivileged(username: string, password: string) {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = $1`, [username]);
    const agent = request.agent(app);
    const step1 = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(step1.status).toBe(200);
    if (step1.body.status === 'AUTHENTICATED') {
      return {
        agent,
        csrfToken: step1.body.csrfToken as string,
        user: step1.body.user as { id: string; roleCode: string },
      };
    }
    if (step1.body.status === 'MFA_ENROLLMENT_REQUIRED') {
      const code = computeTotpCode(step1.body.manualSecret, Math.floor(Date.now() / 1000 / 30));
      const step2 = await agent.post('/api/v1/auth/mfa/enroll/confirm').send({
        challengeToken: step1.body.challengeToken,
        code,
      });
      expect(step2.status).toBe(200);
      return {
        agent,
        csrfToken: step2.body.csrfToken as string,
        user: step2.body.user as { id: string; roleCode: string },
      };
    }
    if (step1.body.status === 'MFA_REQUIRED') {
      const seededSecret = ROLE_TOTP_SECRETS[username] || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
      const code = computeTotpCode(seededSecret, Math.floor(Date.now() / 1000 / 30));
      const step2 = await agent.post('/api/v1/auth/mfa/verify').send({
        challengeToken: step1.body.challengeToken,
        code,
      });
      expect(step2.status).toBe(200);
      return {
        agent,
        csrfToken: step2.body.csrfToken as string,
        user: step2.body.user as { id: string; roleCode: string },
      };
    }
    throw new Error(`Unexpected login status ${String(step1.body.status)} for ${username}`);
  }

  it('1. Exposes all 7 core languages via public endpoint & supports 7-language Ethiopian calendar + ETB formatting', async () => {
    const res = await request(app).get('/api/v1/public/languages');
    expect(res.status).toBe(200);
    expect(res.body.defaultLanguage).toBe('en');
    const codes = (res.body.languages as Array<{ code: string }>).map((l) => l.code);
    expect(codes).toEqual(expect.arrayContaining(['en', 'am', 'om', 'ti', 'so', 'aa', 'sid']));

    const testDate = new Date('2026-12-17T09:30:00Z');
    const ethEn = gregorianToEthiopian(testDate, 'en');
    const ethAm = gregorianToEthiopian(testDate, 'am');
    const ethOm = gregorianToEthiopian(testDate, 'om');
    const ethTi = gregorianToEthiopian(testDate, 'ti');
    expect(ethAm.monthNameAm).toBe(ETHIOPIAN_MONTHS_AM[ethAm.month - 1]);
    expect(ethOm.monthNameLocalized).toBe(ETHIOPIAN_MONTHS_OM[ethOm.month - 1]);
    expect(ethTi.monthNameLocalized).toBe(ETHIOPIAN_MONTHS_TI[ethTi.month - 1]);
    expect(ethEn.formatted).toContain('E.C.');
    expect(ethAm.formattedLocalized).toContain('ዓ.ም.');

    const tsAm = formatAddisAbabaTimestamp(testDate, 'am');
    expect(tsAm.ethiopian).toContain('ዓ.ም.');
    expect(tsAm.timeAddis).toContain('EAT');
    expect(formatEtbCurrency(1450.5, 'am')).toContain('ብር');
    expect(formatEtbCurrency(1450.5, 'en')).toContain('ETB');
  });

  it('2. Localizes API error messages while preserving stable machine error codes', async () => {
    const unauthAm = await request(app).get('/api/v1/profile?lang=am');
    expect(unauthAm.status).toBe(401);
    expect(unauthAm.body.code).toBe('UNAUTHENTICATED');
    expect(unauthAm.body.language).toBe('am');
    expect(unauthAm.body.error).toContain('መግባት');

    const unauthOm = await request(app)
      .get('/api/v1/profile')
      .set('x-amhsms-lang', 'om');
    expect(unauthOm.status).toBe(401);
    expect(unauthOm.body.code).toBe('UNAUTHENTICATED');
    expect(unauthOm.body.language).toBe('om');
    expect(unauthOm.body.error).toContain('Mirkaneessuun');

    const badCredTi = await request(app)
      .post('/api/v1/auth/login?lang=ti')
      .send({ username: 'nonexistent.user', password: 'WrongPassword!123' });
    expect(badCredTi.status).toBe(401);
    expect(badCredTi.body.code).toBe('INVALID_CREDENTIALS');
    expect(badCredTi.body.error).toContain('ዘይቅኑዕ');
  });

  it('3. Enforces System Admin RBAC + Step-Up for dynamic language CRUD, review queue & profile sync', async () => {
    const teacher = await loginStandard('teacher.aykel', STAFF_PASS);
    expect((await teacher.agent.get('/api/v1/system/languages')).status).toBe(403);
    expect(
      (
        await teacher.agent
          .put('/api/v1/system/translations')
          .set('x-csrf-token', teacher.csrfToken)
          .send({
            languageCode: 'om',
            namespace: 'operations',
            translationKey: 'medical.rlsBanner',
            translationValue: 'Unauthorized change attempt',
          })
      ).status
    ).toBe(403);

    const sysadmin = await enrollAndLoginPrivileged('sysadmin.aykel', STAFF_PASS);

    // Step-Up required before modifying languages
    const noStepUp = await sysadmin.agent
      .post('/api/v1/system/languages')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({ code: 'wal', name: 'Wolaytta', nativeName: 'Wolayttattuwaa', locale: 'wal-ET' });
    expect(noStepUp.status).toBe(428);
    expect(noStepUp.body.code).toBe('STEP_UP_REQUIRED');

    const stepUp = await sysadmin.agent
      .post('/api/v1/auth/step-up')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({ password: STAFF_PASS });
    expect(stepUp.status).toBe(200);

    // Add new language dynamically
    const added = await sysadmin.agent
      .post('/api/v1/system/languages')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({ code: 'wal', name: 'Wolaytta', nativeName: 'Wolayttattuwaa', locale: 'wal-ET' });
    expect(added.status).toBe(201);
    expect(added.body.language.code).toBe('wal');

    // User can now save newly added language to profile
    const teacherProf = await teacher.agent
      .patch('/api/v1/profile')
      .set('x-csrf-token', teacher.csrfToken)
      .send({ preferredLanguage: 'wal' });
    expect(teacherProf.status).toBe(200);

    // Disabling core default English is rejected
    const disableEn = await sysadmin.agent
      .patch('/api/v1/system/languages/en')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({ isEnabled: false });
    expect(disableEn.status).toBe(409);
    expect(disableEn.body.code).toBe('CANNOT_DISABLE_DEFAULT_LANGUAGE');

    // Disable newly added language -> profile rejects switching to disabled language
    const disableWal = await sysadmin.agent
      .patch('/api/v1/system/languages/wal')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({ isEnabled: false });
    expect(disableWal.status).toBe(200);

    const invalidProf = await teacher.agent
      .patch('/api/v1/profile')
      .set('x-csrf-token', teacher.csrfToken)
      .send({ preferredLanguage: 'wal' });
    expect(invalidProf.status).toBe(400);
    expect(invalidProf.body.code).toBe('INVALID_LANGUAGE');

    // Seeded NEEDS_REVIEW items appear and admin can approve an updated translation into public overrides
    const reviewQueue = await sysadmin.agent.get('/api/v1/system/translations?reviewStatus=NEEDS_REVIEW');
    expect(reviewQueue.status).toBe(200);
    expect((reviewQueue.body.translations as unknown[]).length).toBeGreaterThanOrEqual(5);

    const approvedEdit = await sysadmin.agent
      .put('/api/v1/system/translations')
      .set('x-csrf-token', sysadmin.csrfToken)
      .send({
        languageCode: 'om',
        namespace: 'navigation',
        translationKey: 'portal.home',
        translationValue: 'Mana Barumsaa Aykel',
        reviewStatus: 'APPROVED',
        reviewNote: 'Verified by Oromo Academic Desk',
      });
    expect(approvedEdit.status).toBe(200);
    expect(approvedEdit.body.translation.review_status).toBe('APPROVED');

    const pubAfter = await request(app).get('/api/v1/public/languages');
    expect(pubAfter.body.overrides.om.navigation['portal.home']).toBe('Mana Barumsaa Aykel');

    const auditRes = await verifyAuditChain(db);
    expect(auditRes.valid).toBe(true);
  });

  it('4. Renders valid Ethiopic-font PDF documents across report cards, IDs, certificates & executive reports', async () => {
    const registrar = await enrollAndLoginPrivileged('registrar.aykel', STAFF_PASS);
    const stuRes = await db.query<{ id: string }>(`SELECT id FROM students WHERE school_id = $1 LIMIT 1`, [schoolId]);
    const studentId = stuRes.rows[0]!.id;

    const idCardRes = await registrar.agent.get(`/api/v1/registrar/students/${studentId}/id-card.pdf?lang=am`);
    expect(idCardRes.status).toBe(200);
    expect(idCardRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(idCardRes.body).toString('utf8', 0, 5)).toBe('%PDF-');

    const certRes = await registrar.agent.get(`/api/v1/registrar/students/${studentId}/certificate.pdf?lang=ti`);
    expect(certRes.status).toBe(200);
    expect(Buffer.from(certRes.body).toString('utf8', 0, 5)).toBe('%PDF-');

    const teacher = await loginStandard('teacher.aykel', STAFF_PASS);
    const rcRes = await db.query<{ id: string }>(`SELECT id FROM report_cards WHERE school_id = $1 LIMIT 1`, [schoolId]);
    if (rcRes.rows[0]) {
      const rcPdf = await teacher.agent.get(`/api/v1/academics/report-cards/${rcRes.rows[0].id}/pdf?lang=am`);
      expect(rcPdf.status).toBe(200);
      expect(Buffer.from(rcPdf.body).toString('utf8', 0, 5)).toBe('%PDF-');
    }

    const dir = await loginStandard('director.aykel', process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure');
    await dir.agent
      .post('/api/v1/auth/step-up')
      .set('x-csrf-token', dir.csrfToken)
      .send({ password: process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure' });
    const execPdf = await dir.agent.get('/api/v1/reports/export?format=pdf&lang=am');
    expect(execPdf.status).toBe(200);
    expect(Buffer.from(execPdf.body).toString('utf8', 0, 5)).toBe('%PDF-');
  });

  it('5. Supports reversible Migration 003 rollback and idempotent re-application without data loss', async () => {
    const migDb = await createDbClient({ inMemory: true });
    await runMigrations(migDb);
    const info = await seedDatabase(migDb);

    const migRow = await migDb.query(
      `SELECT migration_id FROM schema_migrations WHERE migration_id = $1`,
      [I18N_MIGRATION_ID]
    );
    expect(migRow.rows).toHaveLength(1);

    await rollbackI18nMigrations(migDb);
    const gone = await migDb.query(`SELECT to_regclass('public.system_languages') AS tbl`);
    expect(gone.rows[0]?.tbl).toBeNull();
    const stuCount = await migDb.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM students`);
    expect(stuCount.rows[0]?.c).toBe(160);

    await runI18nMigrations(migDb);
    await ensureI18nSeedData(migDb, info.schoolId);
    const restored = await migDb.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM system_languages WHERE school_id = $1`,
      [info.schoolId]
    );
    expect(restored.rows[0]?.c).toBe(7);

    await migDb.close();
  }, 60000);
});
