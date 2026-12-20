import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase, type SeedCredentialsInfo } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { verifyAndAlertAuditIntegrity } from '../services/socDetectionEngine.js';

describe('AMHSMS SOC — Threat Detection, Correlation, Incidents, Emergency Controls & RBAC/ABAC Suite', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let seedInfo: SeedCredentialsInfo;

  const DIRECTOR_PASS =
    process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS =
    process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  const ROLE_TOTP_SECRETS: Record<string, string> = {
    'director.aykel': process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    'sysadmin.aykel': 'KRSXG5CTMVRXEZLUMNQXEZLOMNQXQ===',
    'secofficer.aykel': process.env.SEED_SECOFFICER_TOTP_SECRET || 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    'auditor.aykel': process.env.SEED_AUDITOR_TOTP_SECRET || 'MZXW6YTBOIYW4ZDPNRQXEZLOMNQXQ===',
  };

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    seedInfo = await seedDatabase(db);
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  async function loginUser(username: string, password: string) {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = $1`, [username]);
    const agent = request.agent(app);
    const step1 = await agent.post('/api/auth/login').send({ username, password });
    expect(step1.status).toBe(200);

    if (step1.body.status === 'AUTHENTICATED') {
      return { agent, csrfToken: step1.body.csrfToken as string, user: step1.body.user };
    }

    expect(step1.body.status).toBe('MFA_REQUIRED');
    const secret = ROLE_TOTP_SECRETS[username] || seedInfo.directorTotpSecret;
    const code = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
    const step2 = await agent.post('/api/auth/mfa/verify').send({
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

  it('1. Detects failed logins, brute-force attacks, and account lockout with alert deduplication & incident creation', async () => {
    for (let i = 0; i < 5; i++) {
      const fail = await request(app)
        .post('/api/auth/login')
        .set('x-forwarded-for', '198.51.100.10')
        .send({ username: 'vicedir.aykel', password: 'WrongPassword123!' });
      expect(fail.status).toBe(i === 4 ? 423 : 401);
    }

    const events = await db.query(
      `SELECT event_code FROM security_events WHERE actor_username = 'vicedir.aykel'`
    );
    expect(events.rows.some((r) => r.event_code === 'LOGIN_FAILED')).toBe(true);
    expect(events.rows.some((r) => r.event_code === 'ACCOUNT_LOCKED_TEMP')).toBe(true);

    const bruteAlerts = await db.query(
      `SELECT id, rule_code, occurrence_count FROM security_alerts WHERE rule_code = 'AUTH_BRUTE_FORCE'`
    );
    expect(bruteAlerts.rows.length).toBe(1);

    const incidents = await db.query(
      `SELECT incident_code, status FROM security_incidents WHERE affected_account = 'vicedir.aykel'`
    );
    expect(incidents.rows.length).toBeGreaterThanOrEqual(1);

    const notifs = await db.query(
      `SELECT group_count FROM security_notifications WHERE dedup_key LIKE 'ALERT:BRUTE_FORCE:vicedir.aykel%'`
    );
    expect(notifs.rows.length).toBe(1);
  });

  it('2. Detects repeated MFA failures and deduplicates correlated MFA alerts', async () => {
    const step1 = await request(app)
      .post('/api/auth/login')
      .set('x-forwarded-for', '198.51.100.22')
      .send({ username: 'auditor.aykel', password: STAFF_PASS });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('MFA_REQUIRED');

    for (let i = 0; i < 4; i++) {
      const mfaFail = await request(app)
        .post('/api/auth/mfa/verify')
        .set('x-forwarded-for', '198.51.100.22')
        .send({ challengeToken: step1.body.challengeToken, code: '000000' });
      expect(mfaFail.status).toBe(401);
    }

    const mfaAlert = await db.query<{ occurrence_count: number }>(
      `SELECT occurrence_count FROM security_alerts WHERE rule_code = 'AUTH_MFA_FAILURE_SPIKE'`
    );
    expect(mfaAlert.rows.length).toBe(1);
    expect(mfaAlert.rows[0]!.occurrence_count).toBeGreaterThanOrEqual(2);
  });

  it('3. Detects unauthorized portal access, IDOR probes, SQLi/XSS/Path Traversal, and suspicious student data access', async () => {
    const teacher = await loginUser('teacher.aykel', STAFF_PASS);

    // Unauthorized portal access
    const dirDeny = await teacher.agent.get('/api/director/overview');
    expect(dirDeny.status).toBe(403);
    const socDeny = await teacher.agent.get('/api/security/soc/overview');
    expect(socDeny.status).toBe(403);

    // Suspicious student/confidential data access
    const dir = await loginUser('director.aykel', DIRECTOR_PASS);
    const confDeny = await dir.agent.get('/api/confidential/records');
    expect(confDeny.status).toBe(403);

    // IDOR probe on non-existent approval ID (2 probes trigger AUTHZ_IDOR_PROBE threshold)
    for (let i = 0; i < 2; i++) {
      const idor = await dir.agent
        .post('/api/approvals/00000000-0000-0000-0000-000000000099/decision')
        .set('x-csrf-token', dir.csrfToken)
        .send({ decision: 'APPROVED', reason: 'Probing external ID' });
      expect(idor.status).toBe(404);
    }

    // Application attack detection: SQLi, XSS, Path Traversal
    const sqli = await dir.agent.get('/api/director/search?q=test%27%20OR%20%271%27=%271');
    expect(sqli.status).toBe(400);
    expect(sqli.body.code).toBe('SQL_INJECTION_BLOCKED');

    const xss = await dir.agent
      .post('/api/director/announcements')
      .set('x-csrf-token', dir.csrfToken)
      .send({ title: '<script>alert(1)</script>', body: 'XSS probe payload test', audience: 'ALL_SCHOOL' });
    expect(xss.status).toBe(400);
    expect(xss.body.code).toBe('XSS_PAYLOAD_BLOCKED');

    const trav = await dir.agent.get('/api/director/modules/..%2F..%2Fetc%2Fpasswd');
    expect(trav.status).toBe(400);
    expect(trav.body.code).toBe('PATH_TRAVERSAL_BLOCKED');

    const evCodes = await db.query<{ event_code: string }>(
      `SELECT DISTINCT event_code FROM security_events`
    );
    const codes = new Set(evCodes.rows.map((r) => r.event_code));
    expect(codes.has('UNAUTHORIZED_PORTAL_ACCESS')).toBe(true);
    expect(codes.has('CONFIDENTIAL_RECORD_ACCESS_DENIED')).toBe(true);
    expect(codes.has('IDOR_PROBE_DETECTED')).toBe(true);
    expect(codes.has('APP_SQLI_INDICATOR')).toBe(true);
    expect(codes.has('APP_XSS_INDICATOR')).toBe(true);
    expect(codes.has('APP_PATH_TRAVERSAL')).toBe(true);
  });

  it('4. Enforces RBAC & ABAC across Director, System Admin, Security Officer, and Read-Only Auditor', async () => {
    const dir = await loginUser('director.aykel', DIRECTOR_PASS);
    const sys = await loginUser('sysadmin.aykel', STAFF_PASS);
    const sec = await loginUser('secofficer.aykel', STAFF_PASS);
    const aud = await loginUser('auditor.aykel', STAFF_PASS);

    // Director can view overview, incidents, and notifications, but cannot modify detection rules or integrations
    const ov = await dir.agent.get('/api/security/soc/overview');
    expect(ov.status).toBe(200);
    expect(ov.body.cards.failedLoginAttempts).toBeGreaterThan(0);

    const ruleRow = await db.query<{ id: string }>(`SELECT id FROM detection_rules LIMIT 1`);
    expect(
      (
        await dir.agent
          .patch(`/api/security/soc/rules/${ruleRow.rows[0]!.id}`)
          .set('x-csrf-token', dir.csrfToken)
          .send({ enabled: true })
      ).status
    ).toBe(403);

    // System Admin CAN manage rules and encrypted integrations, CANNOT access Director executive dashboard
    expect((await sys.agent.get('/api/director/overview')).status).toBe(403);
    expect(
      (
        await sys.agent
          .patch(`/api/security/soc/rules/${ruleRow.rows[0]!.id}`)
          .set('x-csrf-token', sys.csrfToken)
          .send({ thresholdCount: 4 })
      ).status
    ).toBe(200);

    // Store encrypted integration API key and verify key is NEVER returned by GET /threat-intel
    await sys.agent
      .post('/api/auth/step-up')
      .set('x-csrf-token', sys.csrfToken)
      .send({ password: STAFF_PASS });
    const integRes = await sys.agent
      .patch('/api/security/soc/integrations/ABUSEIPDB')
      .set('x-csrf-token', sys.csrfToken)
      .send({ enabled: true, apiKey: 'test-abuseipdb-secret-key-999' });
    expect(integRes.status).toBe(200);

    const tiGet = await dir.agent.get('/api/security/soc/threat-intel');
    expect(tiGet.status).toBe(200);
    expect(JSON.stringify(tiGet.body)).not.toContain('test-abuseipdb-secret-key-999');
    expect(JSON.stringify(tiGet.body)).not.toContain('api_key_encrypted');

    // Auditor is strictly read-only
    expect((await aud.agent.get('/api/security/soc/overview')).status).toBe(200);
    expect((await aud.agent.get('/api/security/audit-logs')).status).toBe(200);
    expect(
      (
        await aud.agent
          .post('/api/security/soc/incidents')
          .set('x-csrf-token', aud.csrfToken)
          .send({ title: 'Blocked Auditor Create', category: 'AUTH', severity: 'LOW' })
      ).status
    ).toBe(403);

    // Security Officer can view & investigate incidents, CANNOT access confidential RLS records
    expect((await sec.agent.get('/api/security/soc/incidents')).status).toBe(200);
    expect((await sec.agent.get('/api/confidential/records')).status).toBe(403);
  });

  it('5. Supports full incident lifecycle: creation, officer assignment, immutable history, and SoD-protected closure', async () => {
    const sys = await loginUser('sysadmin.aykel', STAFF_PASS);
    const sec = await loginUser('secofficer.aykel', STAFF_PASS);
    const dir = await loginUser('director.aykel', DIRECTOR_PASS);

    const createRes = await sys.agent
      .post('/api/security/soc/incidents')
      .set('x-csrf-token', sys.csrfToken)
      .send({
        title: 'Critical Unauthorized Admin Token Probe',
        category: 'AUTHZ',
        severity: 'CRITICAL',
        affectedAccount: 'sysadmin.aykel',
        investigationNotes: 'Detected synthetic probe in isolated test.',
      });
    expect(createRes.status).toBe(201);
    const incId = createRes.body.incident.id as string;

    // Assign to Security Officer & move to INVESTIGATING
    const assignRes = await sys.agent
      .patch(`/api/security/soc/incidents/${incId}`)
      .set('x-csrf-token', sys.csrfToken)
      .send({
        status: 'INVESTIGATING',
        assignedOfficerId: sec.user.id,
        investigationNote: 'Assigned to Security Officer for containment.',
      });
    expect(assignRes.status).toBe(200);

    // System Admin lacks closure approval permission -> blocked from closing CRITICAL incident
    const sysClose = await sys.agent
      .patch(`/api/security/soc/incidents/${incId}`)
      .set('x-csrf-token', sys.csrfToken)
      .send({ status: 'CLOSED', resolutionSummary: 'Attempt unauthorized close' });
    expect(sysClose.status).toBe(403);

    // Independent Director closes the CRITICAL incident cleanly
    const dirClose = await dir.agent
      .patch(`/api/security/soc/incidents/${incId}`)
      .set('x-csrf-token', dir.csrfToken)
      .send({ status: 'CLOSED', resolutionSummary: 'Verified contained and resolved.' });
    expect(dirClose.status).toBe(200);

    const detail = await dir.agent.get(`/api/security/soc/incidents/${incId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.incident.status).toBe('CLOSED');
    expect(detail.body.history.length).toBeGreaterThanOrEqual(3);

    // Verify incident history table is immutable via DB trigger
    await expect(
      db.query(`DELETE FROM security_incident_history WHERE incident_id = $1`, [incId])
    ).rejects.toThrow(/tamper-resistant/i);
  });

  it('6. Executes Step-Up & Dual-Control emergency session revocation and IP blocking, plus reports & audit verification', async () => {
    const sec = await loginUser('secofficer.aykel', STAFF_PASS);
    const dir = await loginUser('director.aykel', DIRECTOR_PASS);
    const teacher = await loginUser('teacher.aykel', STAFF_PASS);

    // Security Officer requests emergency revocation of teacher's session (requires Step-Up)
    const noStepUp = await sec.agent
      .post('/api/security/soc/emergency/request')
      .set('x-csrf-token', sec.csrfToken)
      .send({
        actionType: 'REVOKE_SESSIONS',
        targetType: 'USER',
        targetId: teacher.user.id,
        targetLabel: 'teacher.aykel',
        reason: 'Suspicious activity observed on teacher session.',
        confirmDestructive: true,
      });
    expect(noStepUp.status).toBe(428);

    await sec.agent
      .post('/api/auth/step-up')
      .set('x-csrf-token', sec.csrfToken)
      .send({ password: STAFF_PASS });

    const reqRev = await sec.agent
      .post('/api/security/soc/emergency/request')
      .set('x-csrf-token', sec.csrfToken)
      .send({
        actionType: 'REVOKE_SESSIONS',
        targetType: 'USER',
        targetId: teacher.user.id,
        targetLabel: 'teacher.aykel',
        reason: 'Suspicious activity observed on teacher session.',
        confirmDestructive: true,
      });
    expect(reqRev.status).toBe(201);
    const approvalId = reqRev.body.approval.id as string;

    // SoD blocks Security Officer from approving own request
    const selfApprove = await sec.agent
      .post(`/api/security/soc/approvals/${approvalId}/decide`)
      .set('x-csrf-token', sec.csrfToken)
      .send({ decision: 'APPROVED', decisionReason: 'Self-approve test' });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.code).toBe('SEPARATION_OF_DUTIES_VIOLATION');

    // Director steps up and approves/executes revocation
    await dir.agent
      .post('/api/auth/step-up')
      .set('x-csrf-token', dir.csrfToken)
      .send({ password: DIRECTOR_PASS });

    const dirApprove = await dir.agent
      .post(`/api/security/soc/approvals/${approvalId}/decide`)
      .set('x-csrf-token', dir.csrfToken)
      .send({ decision: 'APPROVED', decisionReason: 'Confirmed containment action.' });
    expect(dirApprove.status).toBe(200);
    expect(dirApprove.body.status).toBe('EXECUTED');

    // Teacher's existing session is immediately revoked
    const revokedCheck = await teacher.agent.get('/api/auth/me');
    expect(revokedCheck.status).toBe(401);
    expect(revokedCheck.body.code).toBe('SESSION_REVOKED');

    // Dual-Control IP Block enforcement: Security Officer requests, Director approves
    const ipBlockReq = await sec.agent
      .post('/api/security/soc/emergency/request')
      .set('x-csrf-token', sec.csrfToken)
      .send({
        actionType: 'BLOCK_IP',
        targetType: 'IP_ADDRESS',
        targetId: '203.0.113.77',
        targetLabel: '203.0.113.77',
        reason: 'Confirmed malicious scanning activity from 203.0.113.77.',
        confirmDestructive: true,
      });
    expect(ipBlockReq.status).toBe(201);

    const ipApprove = await dir.agent
      .post(`/api/security/soc/approvals/${ipBlockReq.body.approval.id}/decide`)
      .set('x-csrf-token', dir.csrfToken)
      .send({ decision: 'APPROVED', decisionReason: 'Confirmed external threat source.' });
    expect(ipApprove.status).toBe(200);
    expect(ipApprove.body.status).toBe('EXECUTED');

    const blockedReq = await request(app)
      .post('/api/auth/login')
      .set('x-forwarded-for', '203.0.113.77')
      .send({ username: 'director.aykel', password: DIRECTOR_PASS });
    expect(blockedReq.status).toBe(403);
    expect(blockedReq.body.code).toBe('IP_BLOCKED');

    // Verify SOC notification read action works
    const postureRes = await dir.agent.get('/api/security/soc/posture');
    expect(postureRes.status).toBe(200);
    expect(postureRes.body.notifications.length).toBeGreaterThan(0);
    const notifRead = await dir.agent
      .post(`/api/security/soc/notifications/${postureRes.body.notifications[0].id}/read`)
      .set('x-csrf-token', dir.csrfToken);
    expect(notifRead.status).toBe(200);

    // Verify backup/database integrity check & audit hash chain
    const backupVerify = await dir.agent
      .post('/api/security/soc/posture/backup-verify')
      .set('x-csrf-token', dir.csrfToken);
    expect(backupVerify.status).toBe(201);
    expect(backupVerify.body.backupRecord.status).toBe('HEALTHY');

    const chain = await verifyAndAlertAuditIntegrity(db, seedInfo.schoolId);
    expect(chain.valid).toBe(true);

    // Authorized CSV & PDF Security Reports (Step-Up verified)
    const csvRes = await dir.agent.get('/api/security/soc/reports/export?format=csv&type=DAILY_ACTIVITY');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('AMHSMS Security Report: DAILY_ACTIVITY');

    const pdfRes = await dir.agent.get('/api/security/soc/reports/export?format=pdf&type=DAILY_ACTIVITY');
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
  });
});
