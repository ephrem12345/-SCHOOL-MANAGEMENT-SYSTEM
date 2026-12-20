import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase, type SeedCredentialsInfo } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { verifyAuditChain } from '../services/auditService.js';

describe('AMHSMS Director Portal — Security, Auth, RBAC/ABAC, RLS & Workflow Suite', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let seedInfo: SeedCredentialsInfo;

  const DIRECTOR_PASS =
    process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS =
    process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    seedInfo = await seedDatabase(db);
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  const VICE_DIR_TOTP = 'MFRGGZDFMZTWQ2LKNNWG23TPOBYG643T';

  async function loginDirector() {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({
      username: seedInfo.directorUsername,
      password: DIRECTOR_PASS,
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('AUTHENTICATED');
    return {
      agent,
      csrfToken: res.body.csrfToken as string,
      user: res.body.user as { id: string },
    };
  }

  async function loginViceDirectorWithMfa(options?: { stepOffset?: number; resetReplayWindow?: boolean }) {
    if (options?.resetReplayWindow) {
      await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = 'vicedir.aykel'`);
    }
    const stepOffset = options?.stepOffset ?? 0;
    const agent = request.agent(app);
    const step1 = await agent.post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('MFA_REQUIRED');

    const step = Math.floor(Date.now() / 1000 / 30) + stepOffset;
    const code = computeTotpCode(VICE_DIR_TOTP, step);
    const step2 = await agent.post('/api/auth/mfa/verify').send({
      challengeToken: step1.body.challengeToken,
      code,
    });
    expect(step2.status).toBe(200);
    expect(step2.body.status).toBe('AUTHENTICATED');
    return {
      agent,
      csrfToken: step2.body.csrfToken as string,
      user: step2.body.user as { id: string },
      step,
    };
  }

  it('1. Rejects unauthenticated access to Director dashboard APIs', async () => {
    const res = await request(app).get('/api/director/overview');
    expect(res.status).toBe(401);
  });

  it('2. Blocks self-registration and role self-assignment', async () => {
    const res = await request(app).post('/api/auth/register').send({
      username: 'attacker',
      roleCode: 'DIRECTOR',
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SELF_REGISTRATION_FORBIDDEN');
  });

  it('3. Password-only step issues MFA challenge on privileged account (no dashboard cookie) and rejects invalid MFA', async () => {
    const agent = request.agent(app);
    const step1 = await agent.post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('MFA_REQUIRED');

    // Partial auth must NOT grant access to dashboard
    const deniedOverview = await agent.get('/api/director/overview');
    expect(deniedOverview.status).toBe(401);

    // Wrong MFA code rejected
    const badMfa = await agent.post('/api/auth/mfa/verify').send({
      challengeToken: step1.body.challengeToken,
      code: '000000',
    });
    expect(badMfa.status).toBe(401);
    expect(badMfa.body.code).toBe('INVALID_MFA_CODE');
  });

  it('4. Rejects expired MFA challenge', async () => {
    const step1 = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    await db.query(
      `UPDATE mfa_challenges SET expires_at = NOW() - INTERVAL '10 minutes'
       WHERE user_id = (SELECT id FROM users WHERE username = 'vicedir.aykel')
         AND consumed_at IS NULL`
    );
    const code = computeTotpCode(
      VICE_DIR_TOTP,
      Math.floor(Date.now() / 1000 / 30)
    );
    const res = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: step1.body.challengeToken,
      code,
    });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('CHALLENGE_EXPIRED');
  });

  it('5. Completes Director password login & privileged TOTP MFA, loads real PostgreSQL data, and blocks TOTP replay', async () => {
    const { agent: dirAgent } = await loginDirector();
    const overview = await dirAgent.get('/api/director/overview');
    expect(overview.status).toBe(200);
    expect(overview.body.school.code).toBe('AMHS-ET-01');
    expect(overview.body.kpis.totalStudents).toBeGreaterThan(100);
    expect(overview.body.kpis.activeTeachers).toBeGreaterThan(20);
    expect(overview.body.attendanceTrend.length).toBeGreaterThan(5);

    const govMod = await dirAgent.get('/api/director/modules/GOVERNANCE');
    expect(govMod.status).toBe(200);
    expect(govMod.body.items.length).toBeGreaterThan(0);

    const libMod = await dirAgent.get('/api/director/modules/LIBRARY');
    expect(libMod.status).toBe(200);
    expect(libMod.body.items.length).toBeGreaterThan(0);

    // Attempt to replay the exact same TOTP step code in a new privileged MFA challenge
    const { step } = await loginViceDirectorWithMfa({ stepOffset: 0, resetReplayWindow: true });
    const step1Again = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    const replayedCode = computeTotpCode(VICE_DIR_TOTP, step);
    const replayRes = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: step1Again.body.challengeToken,
      code: replayedCode,
    });
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.code).toBe('MFA_CODE_REPLAYED');
  });

  it('6. Enforces CSRF token on state-changing Director requests', async () => {
    const { agent } = await loginDirector();
    const noCsrf = await agent
      .patch('/api/director/school-profile')
      .send({ motto: 'Tamper attempt without CSRF token' });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');
  });

  it('7. Denies non-Director (TEACHER) from Director dashboard & approvals', async () => {
    const teacherAgent = request.agent(app);
    const login = await teacherAgent.post('/api/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login.status).toBe(200);
    expect(login.body.status).toBe('AUTHENTICATED');

    const dashRes = await teacherAgent.get('/api/director/overview');
    expect(dashRes.status).toBe(403);
    expect(dashRes.body.code).toBe('FORBIDDEN');

    const secRes = await teacherAgent.get('/api/security/center');
    expect(secRes.status).toBe(403);

    const modRes = await teacherAgent.get('/api/director/modules/GOVERNANCE');
    expect(modRes.status).toBe(403);
  });

  it('8. Protects confidential records via ABAC + PostgreSQL Row-Level Security (blocks Director & SysAdmin; allows Counselor)', async () => {
    const { agent: dirAgent, user: dirUser } = await loginDirector();

    // Director denied via API
    const dirConf = await dirAgent.get('/api/confidential/records');
    expect(dirConf.status).toBe(403);
    expect(dirConf.body.code).toBe('CONFIDENTIAL_DATA_RESTRICTED');

    // Verify PostgreSQL RLS directly at SQL layer for Director & System Admin
    const dirRlsRows = await db.withRlsContext(
      { userId: dirUser.id, userRole: 'DIRECTOR' },
      async (tx) => (await tx.query(`SELECT id FROM confidential_records`)).rows
    );
    expect(dirRlsRows.length).toBe(0);

    const sysAdminRow = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE username = 'sysadmin.aykel'`
    );
    const sysRlsRows = await db.withRlsContext(
      { userId: sysAdminRow.rows[0]!.id, userRole: 'SYSTEM_ADMIN' },
      async (tx) => (await tx.query(`SELECT id FROM confidential_records`)).rows
    );
    expect(sysRlsRows.length).toBe(0);

    // Counselor IS authorized by RLS for welfare/health/safeguarding (NOT bank secrets)
    const counselorRow = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE username = 'counselor.aykel'`
    );
    const counselorRlsRows = await db.withRlsContext(
      { userId: counselorRow.rows[0]!.id, userRole: 'COUNSELOR' },
      async (tx) =>
        (
          await tx.query<{ record_domain: string }>(
            `SELECT record_domain FROM confidential_records`
          )
        ).rows
    );
    expect(counselorRlsRows.length).toBe(3);
    expect(counselorRlsRows.some((r) => r.record_domain === 'BANK_SECRET')).toBe(false);
  });

  it('9. Enforces Separation of Duties & Step-Up Auth on Approvals and Exports', async () => {
    const { agent, csrfToken } = await loginDirector();
    const listRes = await agent.get('/api/approvals');
    expect(listRes.status).toBe(200);
    const approvals = listRes.body.approvals as Array<{
      id: string;
      request_code: string;
      status: string;
    }>;

    // A) Director cannot approve their own request (APR-2018-044)
    const selfReq = approvals.find((a) => a.request_code === 'APR-2018-044')!;
    const selfDecision = await agent
      .post(`/api/approvals/${selfReq.id}/decision`)
      .set('x-csrf-token', csrfToken)
      .send({ decision: 'APPROVED', reason: 'Trying to self-approve' });
    expect(selfDecision.status).toBe(403);
    expect(selfDecision.body.code).toBe('SEPARATION_OF_DUTIES_VIOLATION');

    // B) High-value procurement (>50,000 ETB) requires Step-Up Auth first
    const highProc = approvals.find((a) => a.request_code === 'APR-2018-041')!;
    const noStepUp = await agent
      .post(`/api/approvals/${highProc.id}/decision`)
      .set('x-csrf-token', csrfToken)
      .send({ decision: 'APPROVED', reason: 'Approved ICT lab purchase' });
    expect(noStepUp.status).toBe(428);
    expect(noStepUp.body.code).toBe('STEP_UP_REQUIRED');

    // Export also requires Step-Up Auth
    const exportDenied = await agent.get('/api/reports/export?format=pdf');
    expect(exportDenied.status).toBe(428);

    // Perform fresh Step-Up Auth (rotates session cookie)
    const stepUpRes = await agent
      .post('/api/auth/step-up')
      .set('x-csrf-token', csrfToken)
      .send({ password: DIRECTOR_PASS });
    expect(stepUpRes.status).toBe(200);
    expect(stepUpRes.body.stepUpVerified).toBe(true);

    // Retry high-value approval -> succeeds
    const approved = await agent
      .post(`/api/approvals/${highProc.id}/decision`)
      .set('x-csrf-token', csrfToken)
      .send({ decision: 'APPROVED', reason: 'Verified 3 quotes and ICT budget alignment.' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');

    // Finalized approval cannot be silently mutated
    const silentMutate = await agent
      .post(`/api/approvals/${highProc.id}/decision`)
      .set('x-csrf-token', csrfToken)
      .send({ decision: 'REJECTED', reason: 'Attempting silent reversal' });
    expect(silentMutate.status).toBe(409);
    expect(silentMutate.body.code).toBe('ALREADY_FINALIZED');

    // Authorized PDF & XLSX exports succeed after Step-Up
    const pdfRes = await agent.get('/api/reports/export?format=pdf');
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    const xlsxRes = await agent.get('/api/reports/export?format=xlsx');
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet');
  });

  it('12. Verifies MFA login via single-use recovery code, rejects reuse, and enforces Director-only portal access', async () => {
    const recoveryCode = seedInfo.directorRecoveryCodes[1]!;

    // Step 1: Password login issues MFA challenge on privileged account (vicedir.aykel)
    const agent = request.agent(app);
    const step1 = await agent.post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('MFA_REQUIRED');

    // Step 2: Complete MFA login using valid single-use recovery code
    const mfaRes = await agent.post('/api/auth/mfa/verify').send({
      challengeToken: step1.body.challengeToken,
      code: recoveryCode,
      isRecoveryCode: true,
    });
    expect(mfaRes.status).toBe(200);
    expect(mfaRes.body.status).toBe('AUTHENTICATED');
    expect(mfaRes.body.user.username).toBe('vicedir.aykel');

    const overviewRes = await agent.get('/api/director/overview');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.school.code).toBe('AMHS-ET-01');

    // Director loads security center cleanly via password session
    const dirSession = await loginDirector();
    const secCenterRes = await dirSession.agent.get('/api/security/center');
    expect(secCenterRes.status).toBe(200);

    // Reusing the same recovery code on a new MFA challenge must fail
    const step1Reuse = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(step1Reuse.status).toBe(200);
    const reuseRes = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken: step1Reuse.body.challengeToken,
      code: recoveryCode,
      isRecoveryCode: true,
    });
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.code).toBe('INVALID_RECOVERY_CODE');

    // Non-Director MFA user (SYSTEM_ADMIN) must be denied Director dashboard
    const sysAgent = request.agent(app);
    const sysStep1 = await sysAgent.post('/api/auth/login').send({
      username: 'sysadmin.aykel',
      password: STAFF_PASS,
    });
    expect(sysStep1.status).toBe(200);
    expect(sysStep1.body.status).toBe('MFA_REQUIRED');
    const sysTotp = computeTotpCode(
      'KRSXG5CTMVRXEZLUMNQXEZLOMNQXQ===',
      Math.floor(Date.now() / 1000 / 30)
    );
    const sysMfa = await sysAgent.post('/api/auth/mfa/verify').send({
      challengeToken: sysStep1.body.challengeToken,
      code: sysTotp,
    });
    expect(sysMfa.status).toBe(200);
    expect((await sysAgent.get('/api/director/overview')).status).toBe(403);
    expect((await sysAgent.get('/api/security/center')).status).toBe(403);
  });

  it('13. Locks MFA challenge on 5th failed attempt and enforces endpoint rate limiting', async () => {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = 'vicedir.aykel'`);

    const step1 = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(step1.status).toBe(200);
    const challengeToken = step1.body.challengeToken as string;

    for (let i = 0; i < 5; i++) {
      const attempt = await request(app).post('/api/auth/mfa/verify').send({
        challengeToken,
        code: '999999',
      });
      expect(attempt.status).toBe(i === 4 ? 429 : 401);
      expect(attempt.body.code).toBe(i === 4 ? 'MFA_MAX_ATTEMPTS' : 'INVALID_MFA_CODE');
    }

    // Even a valid TOTP code on the locked challenge must remain rejected
    const validCode = computeTotpCode(
      VICE_DIR_TOTP,
      Math.floor(Date.now() / 1000 / 30)
    );
    const afterLock = await request(app).post('/api/auth/mfa/verify').send({
      challengeToken,
      code: validCode,
    });
    expect(afterLock.status).toBe(429);
    expect(afterLock.body.code).toBe('MFA_MAX_ATTEMPTS');

    // Verify endpoint-level rate limiter on isolated app instance
    const isolatedApp = createApp(() => Promise.resolve(db));
    let rateLimitedStatus = 0;
    let rateLimitedCode = '';
    for (let i = 0; i < 31; i++) {
      const r = await request(isolatedApp).post('/api/auth/mfa/verify').send({
        challengeToken: '0'.repeat(48),
        code: '000000',
      });
      if (r.status === 429) {
        rateLimitedStatus = r.status;
        rateLimitedCode = r.body.code;
        break;
      }
    }
    expect(rateLimitedStatus).toBe(429);
    expect(rateLimitedCode).toBe('RATE_LIMITED');
  });

  it('10. Enforces session idle timeout, logout invalidation, lockout, disabled account & recovery', async () => {
    const { agent, csrfToken } = await loginDirector();

    // Logout invalidates session
    const logoutRes = await agent
      .post('/api/auth/logout')
      .set('x-csrf-token', csrfToken);
    expect(logoutRes.status).toBe(200);

    const postLogout = await agent.get('/api/director/overview');
    expect(postLogout.status).toBe(401);

    // Idle timeout test
    const { agent: idleAgent } = await loginDirector();
    await db.query(
      `UPDATE sessions SET last_activity_at = NOW() - INTERVAL '25 minutes'
       WHERE user_id = (SELECT id FROM users WHERE username = 'director.aykel') AND revoked_at IS NULL`
    );
    const expiredRes = await idleAgent.get('/api/director/overview');
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe('SESSION_IDLE_TIMEOUT');

    // Account lockout after 5 wrong passwords on registrar account
    for (let i = 0; i < 5; i++) {
      const fail = await request(app).post('/api/auth/login').send({
        username: 'registrar.aykel',
        password: 'WrongPassword123!',
      });
      expect(fail.status).toBe(i === 4 ? 423 : 401);
    }

    // Disabled account blocked
    await db.query(`UPDATE users SET account_status = 'DISABLED' WHERE username = 'hr.aykel'`);
    const disRes = await request(app).post('/api/auth/login').send({
      username: 'hr.aykel',
      password: STAFF_PASS,
    });
    expect(disRes.status).toBe(403);
    expect(disRes.body.code).toBe('ACCOUNT_DISABLED');

    // Verified single-use recovery flow for privileged executive deputy
    const recoveryCode = seedInfo.directorRecoveryCodes[0]!;
    const initRec = await request(app).post('/api/auth/recovery/initiate').send({
      username: 'vicedir.aykel',
      recoveryCode,
    });
    expect(initRec.status).toBe(200);
    expect(initRec.body.resetToken).toBeTruthy();

    // Same recovery code cannot be reused
    const reuseRec = await request(app).post('/api/auth/recovery/initiate').send({
      username: 'vicedir.aykel',
      recoveryCode,
    });
    expect(reuseRec.status).toBe(401);

    // Complete password reset with strong new password
    const newPass = 'AykelHead#New2027!Strong';
    const compRec = await request(app).post('/api/auth/recovery/complete').send({
      resetToken: initRec.body.resetToken,
      newPassword: newPass,
    });
    expect(compRec.status).toBe(200);

    // Verify login works with new password
    const newLogin = await request(app).post('/api/auth/login').send({
      username: 'vicedir.aykel',
      password: newPass,
    });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.status).toBe('MFA_REQUIRED');
  });

  it('11. Maintains tamper-resistant hash-chained audit logs', async () => {
    const chain = await verifyAuditChain(db);
    expect(chain.valid).toBe(true);
    expect(chain.totalEntries).toBeGreaterThan(5);

    // Trigger blocks UPDATE and DELETE on audit_logs
    await expect(
      db.query(`UPDATE audit_logs SET outcome = 'SUCCESS' WHERE seq_num = 1`)
    ).rejects.toThrow(/tamper-resistant/i);

    await expect(
      db.query(`DELETE FROM audit_logs WHERE seq_num = 1`)
    ).rejects.toThrow(/tamper-resistant/i);
  });
});
