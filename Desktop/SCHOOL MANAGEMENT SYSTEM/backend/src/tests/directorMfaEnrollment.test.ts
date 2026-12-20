import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { decryptAesGcm } from '../security/crypto.js';
import { verifyAuditChain } from '../services/auditService.js';
import { evaluateAbacPolicy, loadUserAuthContext } from '../security/rbacAbac.js';
import { assertProductionSecurityConfig, env, getMfaEncryptionKey } from '../config/env.js';

function extractSessionCookie(setCookieHeader: string[] | string | undefined): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const raw of list) {
    const m = raw.match(/amhsms_sid=([^;]+)/);
    if (m?.[1]) return m[1];
  }
  return '';
}

describe('AMHSMS Director First-Time MFA Enrollment, Recovery Codes, Session Rotation & Portal Gating', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let viceDirId = '';
  let schoolId = '';

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seedInfo = await seedDatabase(db);
    schoolId = seedInfo.schoolId;
    app = createApp(() => Promise.resolve(db));

    // Reset privileged executive deputy (vicedir.aykel) to test first-time QR MFA enrollment workflow
    const vdRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE username = 'vicedir.aykel'`
    );
    viceDirId = vdRes.rows[0]!.id;

    await db.query(
      `UPDATE users
       SET mfa_enabled = false,
           mfa_secret_encrypted = NULL,
           mfa_enrolled_at = NULL,
           mfa_last_used_step = NULL
       WHERE id = $1`,
      [viceDirId]
    );
    await db.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [viceDirId]);
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  it('1. Rejects unauthenticated Executive Portal requests and unverified sessions on privileged MFA accounts', async () => {
    const unauthDash = await request(app).get('/api/director/overview');
    expect(unauthDash.status).toBe(401);
    expect(unauthDash.body.code).toBe('UNAUTHENTICATED');

    const unauthMe = await request(app).get('/api/auth/me');
    expect(unauthMe.status).toBe(401);

    // Even if an unverified session row existed for a privileged MFA account while un-enrolled, middleware & ABAC must reject it
    const fakeRawToken = 'unverified-vicedir-session-token-test-0001';
    const { sha256Hex } = await import('../security/crypto.js');
    await db.query(
      `INSERT INTO sessions (
         user_id, token_hash, csrf_token_hash, ip_address, user_agent, device_label, mfa_verified, expires_at
       ) VALUES ($1, $2, $3, '127.0.0.1', 'Vitest', 'Test Device', false, NOW() + INTERVAL '1 hour')`,
      [viceDirId, sha256Hex(fakeRawToken), sha256Hex('fake-csrf')]
    );

    const unverifiedRes = await request(app)
      .get('/api/director/overview')
      .set('Cookie', [`amhsms_sid=${fakeRawToken}`]);
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.code).toBe('MFA_REQUIRED');

    const ctx = await loadUserAuthContext(db, viceDirId);
    const abac = evaluateAbacPolicy(ctx!, 'dashboard.view');
    expect(abac.allowed).toBe(false);
    expect(abac.reason).toMatch(/MFA/i);

    await db.query(`DELETE FROM sessions WHERE token_hash = $1`, [sha256Hex(fakeRawToken)]);
  });

  it('2. Director logs in via password-only without 6-digit MFA prompt; privileged account still requires QR MFA enrollment', async () => {
    const dirAgent = request.agent(app);
    const dirLogin = await dirAgent.post('/api/auth/login').send({
      username: 'director.aykel',
      password: DIRECTOR_PASS,
    });
    expect(dirLogin.status).toBe(200);
    expect(dirLogin.body.status).toBe('AUTHENTICATED');
    expect(dirLogin.body.challengeToken).toBeUndefined();
    expect(dirLogin.body.qrDataUrl).toBeUndefined();
    expect((await dirAgent.get('/api/director/overview')).status).toBe(200);

    // Privileged executive account (vicedir.aykel) still enforces first-time QR MFA enrollment
    const res = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('MFA_ENROLLMENT_REQUIRED');
    expect(res.body.challengeToken).toBeTruthy();
    expect(res.body.manualSecret).toMatch(/^[A-Z2-7]{32}$/);
    expect(res.body.issuer).toBe('AMHSMS Director Portal');
    expect(res.headers['set-cookie']).toBeUndefined();

    // Verify valid PNG QR image data URL
    expect(typeof res.body.qrDataUrl).toBe('string');
    expect(res.body.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const pngBuf = Buffer.from(
      String(res.body.qrDataUrl).replace(/^data:image\/png;base64,/, ''),
      'base64'
    );
    expect(
      pngBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toBe(true);

    // Enrollment challenge token must NOT work against /mfa/verify
    const step = Math.floor(Date.now() / 1000 / 30);
    const code = computeTotpCode(res.body.manualSecret, step);
    const wrongEndpoint = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: res.body.challengeToken,
      code,
    });
    expect(wrongEndpoint.status).toBe(401);
    expect(wrongEndpoint.body.code).toBe('INVALID_CHALLENGE');
  });

  it('3. Rejects invalid TOTP during enrollment confirmation and locks after 5 failed attempts on privileged account', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(loginRes.body.status).toBe('MFA_ENROLLMENT_REQUIRED');
    const challengeToken = loginRes.body.challengeToken as string;
    const secret = loginRes.body.manualSecret as string;

    for (let i = 0; i < 5; i++) {
      const bad = await request(app).post('/api/auth/mfa/enroll/confirm').send({
        challengeToken,
        code: '000000',
      });
      expect(bad.status).toBe(i === 4 ? 429 : 401);
      expect(bad.body.code).toBe(i === 4 ? 'MFA_MAX_ATTEMPTS' : 'INVALID_MFA_CODE');
    }

    // Even a valid code on the locked enrollment challenge must be rejected
    const validCode = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
    const afterLock = await request(app).post('/api/auth/mfa/enroll/confirm').send({
      challengeToken,
      code: validCode,
    });
    expect(afterLock.status).toBe(429);
    expect(afterLock.body.code).toBe('MFA_MAX_ATTEMPTS');

    // Account remains un-enrolled
    const userCheck = await db.query<{ mfa_enabled: boolean }>(
      `SELECT mfa_enabled FROM users WHERE id = $1`,
      [viceDirId]
    );
    expect(userCheck.rows[0]!.mfa_enabled).toBe(false);
  });

  it('4. Confirms enrollment with valid TOTP on privileged account, stores encrypted secret & 10 hashed recovery codes, blocks replay, tests recovery & session rotation', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(loginRes.body.status).toBe('MFA_ENROLLMENT_REQUIRED');
    const enrollToken = loginRes.body.challengeToken as string;
    const enrolledSecret = loginRes.body.manualSecret as string;

    const enrollStep = Math.floor(Date.now() / 1000 / 30);
    const enrollTotp = computeTotpCode(enrolledSecret, enrollStep);

    const agent = request.agent(app);
    const confirmRes = await agent.post('/api/auth/mfa/enroll/confirm').send({
      challengeToken: enrollToken,
      code: enrollTotp,
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.status).toBe('AUTHENTICATED');
    expect(confirmRes.body.user.mfaEnabled).toBe(true);
    expect(Array.isArray(confirmRes.body.recoveryCodes)).toBe(true);
    expect(confirmRes.body.recoveryCodes).toHaveLength(10);

    const initialCookie = extractSessionCookie(confirmRes.headers['set-cookie']);
    expect(initialCookie.length).toBeGreaterThan(20);
    const csrfToken = confirmRes.body.csrfToken as string;

    // Reusing the enrollment challenge token must fail
    const reuseEnroll = await request(app).post('/api/auth/mfa/enroll/confirm').send({
      challengeToken: enrollToken,
      code: enrollTotp,
    });
    expect(reuseEnroll.status).toBe(401);
    expect(reuseEnroll.body.code).toBe('CHALLENGE_CONSUMED');

    // Database persisted encrypted secret, timestamp, step, and 10 hashed recovery codes
    const dbUser = await db.query<{
      mfa_enabled: boolean;
      mfa_enrolled_at: string | null;
      mfa_secret_encrypted: string | null;
      mfa_last_used_step: string | null;
    }>(
      `SELECT mfa_enabled, mfa_enrolled_at, mfa_secret_encrypted, mfa_last_used_step::text
       FROM users WHERE id = $1`,
      [viceDirId]
    );
    expect(dbUser.rows[0]!.mfa_enabled).toBe(true);
    expect(dbUser.rows[0]!.mfa_enrolled_at).toBeTruthy();
    expect(dbUser.rows[0]!.mfa_secret_encrypted).toBeTruthy();
    expect(decryptAesGcm(dbUser.rows[0]!.mfa_secret_encrypted!)).toBe(enrolledSecret);
    expect(Number(dbUser.rows[0]!.mfa_last_used_step)).toBe(enrollStep);

    const dbRc = await db.query<{ code_hash: string; used_at: string | null }>(
      `SELECT code_hash, used_at FROM mfa_recovery_codes WHERE user_id = $1`,
      [viceDirId]
    );
    expect(dbRc.rows).toHaveLength(10);
    const firstRecoveryCode = confirmRes.body.recoveryCodes[0] as string;
    expect(dbRc.rows.every((r) => r.code_hash !== firstRecoveryCode && r.used_at === null)).toBe(true);

    // Executive overview is accessible now that MFA is enrolled & verified
    const overviewRes = await agent.get('/api/director/overview');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.school.code).toBe('AMHS-ET-01');

    // Session rotation on Step-Up Auth: old session token is rotated and invalidated
    const stepUpRes = await agent
      .post('/api/auth/step-up')
      .set('x-csrf-token', csrfToken)
      .send({ password: STAFF_PASS });
    expect(stepUpRes.status).toBe(200);
    expect(stepUpRes.body.stepUpVerified).toBe(true);
    const rotatedCookie = extractSessionCookie(stepUpRes.headers['set-cookie']);
    expect(rotatedCookie).toBeTruthy();
    expect(rotatedCookie).not.toBe(initialCookie);

    const staleCookieAttempt = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [`amhsms_sid=${initialCookie}`]);
    expect(staleCookieAttempt.status).toBe(401);

    const rotatedCookieAttempt = await agent.get('/api/auth/me');
    expect(rotatedCookieAttempt.status).toBe(200);

    // Subsequent privileged login MUST require MFA (never bypass or re-enroll)
    const nextLogin = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(nextLogin.status).toBe(200);
    expect(nextLogin.body.status).toBe('MFA_REQUIRED');

    // Replaying the TOTP code accepted during enrollment must be rejected
    const replayAttempt = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: nextLogin.body.challengeToken,
      code: enrollTotp,
    });
    expect(replayAttempt.status).toBe(401);
    expect(replayAttempt.body.code).toBe('MFA_CODE_REPLAYED');

    // Recovery code works once
    const recLoginAgent = request.agent(app);
    const recVerify = await recLoginAgent.post('/api/auth/mfa/verify').send({
      challengeToken: nextLogin.body.challengeToken,
      code: firstRecoveryCode,
      isRecoveryCode: true,
    });
    expect(recVerify.status).toBe(200);
    expect(recVerify.body.status).toBe('AUTHENTICATED');
    expect((await recLoginAgent.get('/api/director/overview')).status).toBe(200);

    // Reusing the consumed recovery code on a subsequent login must be rejected
    const thirdLogin = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(thirdLogin.status).toBe(200);
    expect(thirdLogin.body.status).toBe('MFA_REQUIRED');

    const reuseRecovery = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: thirdLogin.body.challengeToken,
      code: firstRecoveryCode,
      isRecoveryCode: true,
    });
    expect(reuseRecovery.status).toBe(401);
    expect(reuseRecovery.body.code).toBe('INVALID_RECOVERY_CODE');

    // Verify audit events and hash-chain integrity
    const audits = await db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE school_id = $1 ORDER BY seq_num ASC`,
      [schoolId]
    );
    const actionSet = new Set(audits.rows.map((a) => a.action));
    expect(actionSet.has('MFA_ENROLLMENT_FAILED')).toBe(true);
    expect(actionSet.has('MFA_ENROLLMENT_LOCKOUT')).toBe(true);
    expect(actionSet.has('MFA_ENROLLED')).toBe(true);
    expect(actionSet.has('SESSION_CREATED')).toBe(true);
    expect(actionSet.has('STEP_UP_VERIFIED')).toBe(true);
    expect(actionSet.has('MFA_REPLAY_BLOCKED')).toBe(true);
    expect(actionSet.has('MFA_RECOVERY_CODE_USED')).toBe(true);
    expect(actionSet.has('MFA_RECOVERY_FAILED')).toBe(true);

    const chain = await verifyAuditChain(db);
    expect(chain.valid).toBe(true);
  });

  it('5. Requires explicit non-default MFA_ENCRYPTION_KEY in production', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevKey = process.env.MFA_ENCRYPTION_KEY;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.MFA_ENCRYPTION_KEY;
      expect(() => getMfaEncryptionKey()).toThrow(/MFA_ENCRYPTION_KEY/i);
      expect(() => assertProductionSecurityConfig()).toThrow(/MFA_ENCRYPTION_KEY/i);

      // Re-using the development fallback key in production must also throw
      process.env.MFA_ENCRYPTION_KEY = env.mfaEncryptionKeyHex;
      expect(() => assertProductionSecurityConfig()).toThrow(/default development key/i);

      process.env.MFA_ENCRYPTION_KEY = 'a'.repeat(64);
      expect(getMfaEncryptionKey().length).toBe(32);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevKey === undefined) delete process.env.MFA_ENCRYPTION_KEY;
      else process.env.MFA_ENCRYPTION_KEY = prevKey;
    }
  });
});
