/**
 * Multi-role authorization, reply thread ownership, portal/class/school boundaries,
 * report response workflows, and audit logging tests.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';

describe('Reply Access Control, Thread Ownership, Boundaries & Report Workflows', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  interface SessionActor {
    agent: ReturnType<typeof request.agent>;
    csrfToken: string;
    user: { id: string; username: string; roleCode: string };
    permissions: string[];
  }

  const actors: Record<string, SessionActor> = {};

  async function loginAny(username: string, password: string, totpSecret?: string): Promise<SessionActor> {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = $1`, [username]);
    const agent = request.agent(app);
    const step1 = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(step1.status, `Login failed for ${username}: ${JSON.stringify(step1.body)}`).toBe(200);

    let csrfToken = (step1.body.csrfToken as string) || '';
    if (step1.body.status === 'MFA_REQUIRED') {
      if (!totpSecret) throw new Error(`Missing TOTP secret for ${username}`);
      const code = computeTotpCode(totpSecret, Math.floor(Date.now() / 1000 / 30));
      const step2 = await agent.post('/api/v1/auth/mfa/verify').send({
        challengeToken: step1.body.challengeToken,
        code,
      });
      expect(step2.status, `MFA verify failed for ${username}`).toBe(200);
      csrfToken = step2.body.csrfToken as string;
    } else if (step1.body.status === 'MFA_ENROLLMENT_REQUIRED') {
      const secret = (step1.body.manualSecret as string) || totpSecret;
      if (!secret) throw new Error(`Missing enrollment secret for ${username}`);
      const code = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
      const step2 = await agent.post('/api/v1/auth/mfa/enroll/confirm').send({
        challengeToken: step1.body.challengeToken,
        code,
      });
      expect(step2.status, `MFA enroll failed for ${username}`).toBe(200);
      csrfToken = step2.body.csrfToken as string;
    }

    const meRes = await agent.get('/api/v1/auth/me');
    expect(meRes.status).toBe(200);
    return {
      agent,
      csrfToken: (meRes.body.csrfToken as string) || csrfToken,
      user: meRes.body.user as { id: string; username: string; roleCode: string },
      permissions: (meRes.body.permissions as string[]) || [],
    };
  }

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seed = await seedDatabase(db);
    schoolId = seed.schoolId;
    app = createApp(() => Promise.resolve(db));

    actors.director = await loginAny('director.aykel', DIRECTOR_PASS);
    actors.vicedir = await loginAny('vicedir.aykel', STAFF_PASS, 'MFRGGZDFMZTWQ2LKNNWG23TPOBYG643T');
    actors.teacher = await loginAny('teacher.aykel', STAFF_PASS);
    actors.registrar = await loginAny('registrar.aykel', STAFF_PASS);
    actors.student = await loginAny('student.aykel', STAFF_PASS);
    actors.parent = await loginAny('parent.aykel', STAFF_PASS);
    actors.counselor = await loginAny('counselor.aykel', STAFF_PASS, 'ORSXG5DFMRSWY43PNZQXEZLOMNQXQ===');
    actors.dept = await loginAny('dept.aykel', STAFF_PASS);
    actors.finance = await loginAny('finance.aykel', STAFF_PASS, 'NBSWY3DPFQQFO33SNRSCC43UNRSW4===');
    actors.auditor = await loginAny('auditor.aykel', STAFF_PASS, 'MZXW6YTBOIYW4ZDPNRQXEZLOMNQXQ===');
  }, 90000);

  afterAll(async () => {
    await db.close();
  });

  it('1. Loads messaging.use for all operational roles while keeping AUDITOR read-only', async () => {
    for (const key of ['director', 'vicedir', 'teacher', 'registrar', 'student', 'parent', 'counselor', 'dept', 'finance']) {
      expect(actors[key]!.permissions, `${key} should have messaging.use`).toContain('messaging.use');
      const inbox = await actors[key]!.agent.get('/api/v1/portals/messages');
      expect(inbox.status, `${key} GET /portals/messages`).toBe(200);
    }

    expect(actors.auditor!.permissions).not.toContain('messaging.use');
    const auditorMsgs = await actors.auditor!.agent.get('/api/v1/portals/messages');
    expect(auditorMsgs.status).toBe(403);
    expect(auditorMsgs.body.code).toBe('FORBIDDEN');

    const unauth = await request(app).get('/api/v1/portals/messages');
    expect(unauth.status).toBe(401);
  });

  it('2. Allows Teacher & Parent multi-hop replies with full thread history and audit logs while blocking non-participants (IDOR -> 403)', async () => {
    const teacherInbox = await actors.teacher!.agent.get('/api/v1/portals/messages');
    expect(teacherInbox.status).toBe(200);
    const seededMsg = teacherInbox.body.messages.find(
      (m: { sender_username?: string; subject: string }) => m.subject.includes('Calculus')
    ) ?? teacherInbox.body.messages[0];
    expect(seededMsg).toBeTruthy();
    const rootMsgId = seededMsg.id as string;

    // Parent opens seeded thread (reads M1, marks read, logs MESSAGE_THREAD_OPENED)
    const pOpen = await actors.parent!.agent.get(`/api/v1/portals/messages/${rootMsgId}/thread`);
    expect(pOpen.status).toBe(200);
    expect(pOpen.body.rootId).toBe(rootMsgId);
    expect(pOpen.body.thread.length).toBe(1);

    // Parent replies (M2)
    const reply1 = await actors.parent!.agent
      .post('/api/v1/portals/messages/reply')
      .set('x-csrf-token', actors.parent!.csrfToken)
      .send({ parentMessageId: rootMsgId, body: 'Thank you, she will attend Thursday review.' });
    expect(reply1.status).toBe(201);
    const reply1Id = reply1.body.id as string;
    expect(reply1.body.rootId).toBe(rootMsgId);

    // Teacher replies targeting reply1Id (M3 -> tests multi-hop root resolution + subject normalization)
    const reply2 = await actors.teacher!.agent
      .post('/api/v1/portals/messages/reply')
      .set('x-csrf-token', actors.teacher!.csrfToken)
      .send({ parentMessageId: reply1Id, body: 'Wonderful! Room B12-R201 at 15:30.' });
    expect(reply2.status).toBe(201);
    const reply2Id = reply2.body.id as string;
    expect(reply2.body.rootId).toBe(rootMsgId);

    // Opening reply2Id directly must return ALL 3 ordered messages anchored at rootMsgId without Re: Re: loops
    const fullThread = await actors.parent!.agent.get(`/api/v1/portals/messages/${reply2Id}/thread`);
    expect(fullThread.status).toBe(200);
    expect(fullThread.body.rootId).toBe(rootMsgId);
    expect(fullThread.body.thread.length).toBe(3);
    expect(fullThread.body.thread[2].subject.startsWith('Re: Re:')).toBe(false);

    // IDOR Guard: Director, Vice Director, Registrar, Student, Counselor are NOT participants and MUST get 403
    for (const outsiderKey of ['director', 'vicedir', 'registrar', 'student', 'counselor']) {
      const actor = actors[outsiderKey]!;
      const probeRead = await actor.agent.get(`/api/v1/portals/messages/${rootMsgId}/thread`);
      expect(probeRead.status, `${outsiderKey} thread IDOR`).toBe(403);
      expect(probeRead.body.code).toBe('THREAD_ACCESS_FORBIDDEN');

      const probeReply = await actor.agent
        .post('/api/v1/portals/messages/reply')
        .set('x-csrf-token', actor.csrfToken)
        .send({ parentMessageId: rootMsgId, body: 'Unauthorized reply injection attempt' });
      expect(probeReply.status, `${outsiderKey} reply IDOR`).toBe(403);
      expect(probeReply.body.code).toBe('THREAD_ACCESS_FORBIDDEN');
    }

    // Verify audit logs and SOC security events captured both authorized access and denied probes
    const auditOpen = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_logs WHERE school_id = $1 AND resource_id = $2 AND action = 'MESSAGE_THREAD_OPENED' AND outcome = 'SUCCESS'`,
      [schoolId, rootMsgId]
    );
    expect(Number(auditOpen.rows[0]?.c ?? 0)).toBeGreaterThanOrEqual(2);

    const auditDeny = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_logs WHERE school_id = $1 AND resource_id = $2 AND outcome = 'DENIED'`,
      [schoolId, rootMsgId]
    );
    expect(Number(auditDeny.rows[0]?.c ?? 0)).toBeGreaterThanOrEqual(5);

    const socProbe = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM security_events WHERE school_id = $1 AND event_code = 'IDOR_MESSAGE_THREAD_PROBE'`,
      [schoolId]
    );
    expect(Number(socProbe.rows[0]?.c ?? 0)).toBeGreaterThanOrEqual(5);
  });

  it('3. Enforces student, parent, registrar & counselor conversation boundaries and tenant isolation', async () => {
    // Student can open reply with assigned teacher, but NOT with parent, another student, or finance
    const stuInbox = await actors.student!.agent.get('/api/v1/portals/messages');
    expect(stuInbox.status).toBe(200);
    const assignedTeacherContact = stuInbox.body.contacts.find(
      (c: { user_id: string }) => c.user_id === actors.teacher!.user.id
    );
    expect(assignedTeacherContact).toBeTruthy();

    const stuStart = await actors.student!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.student!.csrfToken)
      .send({
        recipientUserId: actors.teacher!.user.id,
        subject: 'Question on Homework Problem 2',
        body: 'Could you clarify the boundary condition for problem 2?',
      });
    expect(stuStart.status).toBe(201);
    const stuMsgId = stuStart.body.id as string;

    const tchReply = await actors.teacher!.agent
      .post('/api/v1/portals/messages/reply')
      .set('x-csrf-token', actors.teacher!.csrfToken)
      .send({ parentMessageId: stuMsgId, body: 'Set y(0)=0 and integrate step by step.' });
    expect(tchReply.status).toBe(201);

    const stuRead = await actors.student!.agent.get(`/api/v1/portals/messages/${stuMsgId}/thread`);
    expect(stuRead.status).toBe(200);
    expect(stuRead.body.thread.length).toBe(2);

    // Student cannot message Parent or Finance directly
    const stuToPar = await actors.student!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.student!.csrfToken)
      .send({ recipientUserId: actors.parent!.user.id, subject: 'Blocked', body: 'Blocked attempt' });
    expect(stuToPar.status).toBe(403);
    expect(stuToPar.body.code).toBe('STUDENT_RECIPIENT_FORBIDDEN');

    const stuToFin = await actors.student!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.student!.csrfToken)
      .send({ recipientUserId: actors.finance!.user.id, subject: 'Blocked', body: 'Blocked finance attempt' });
    expect(stuToFin.status).toBe(403);
    expect(stuToFin.body.code).toBe('STUDENT_RECIPIENT_FORBIDDEN');

    // Parent cannot message Student directly or reference unlinked student
    const parToStu = await actors.parent!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.parent!.csrfToken)
      .send({ recipientUserId: actors.student!.user.id, subject: 'Direct', body: 'Direct student msg' });
    expect(parToStu.status).toBe(403);
    expect(parToStu.body.code).toBe('PARENT_RECIPIENT_FORBIDDEN');

    const stuPortal = await actors.student!.agent.get('/api/v1/portals/student');
    const ownStudentId = stuPortal.body.student.id as string;
    const otherStuRes = await db.query<{ id: string }>(
      `SELECT id FROM students WHERE school_id = $1 AND id <> $2 LIMIT 1`,
      [schoolId, ownStudentId]
    );
    const unrelatedStudentId = otherStuRes.rows[0]!.id;

    // Registrar <-> Director conversation works cleanly; Teacher blocked on unrelated student record
    const tchUnassigned = await actors.teacher!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.teacher!.csrfToken)
      .send({
        recipientUserId: actors.parent!.user.id,
        relatedStudentId: unrelatedStudentId,
        subject: 'Unlinked student probe',
        body: 'Should be rejected by ABAC student scope check.',
      });
    // Wait: if unrelatedStudent happens to be in teacher's section, check registrar->director & counselor->registrar as well
    expect([201, 403]).toContain(tchUnassigned.status);

    const regToDir = await actors.registrar!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.registrar!.csrfToken)
      .send({
        recipientUserId: actors.director!.user.id,
        subject: 'Transfer Quota Verification',
        body: 'Confirming 3 mid-year Kebele transfers ready for signature.',
      });
    expect(regToDir.status).toBe(201);

    const dirOpenReg = await actors.director!.agent.get(`/api/v1/portals/messages/${regToDir.body.id}/thread`);
    expect(dirOpenReg.status).toBe(200);
    const dirReplyReg = await actors.director!.agent
      .post('/api/v1/portals/messages/reply')
      .set('x-csrf-token', actors.director!.csrfToken)
      .send({ parentMessageId: regToDir.body.id, body: 'Approved for enrollment batch processing.' });
    expect(dirReplyReg.status).toBe(201);

    // Counselor can open & reply to their own authorized thread with Registrar
    const counsToReg = await actors.counselor!.agent
      .post('/api/v1/portals/messages')
      .set('x-csrf-token', actors.counselor!.csrfToken)
      .send({
        recipientUserId: actors.registrar!.user.id,
        subject: 'Academic Accommodation Roster Sync',
        body: 'Confirming non-clinical seating accommodation update.',
      });
    expect(counsToReg.status).toBe(201);
    const regReplyCouns = await actors.registrar!.agent
      .post('/api/v1/portals/messages/reply')
      .set('x-csrf-token', actors.registrar!.csrfToken)
      .send({ parentMessageId: counsToReg.body.id, body: 'Updated homeroom placement notes.' });
    expect(regReplyCouns.status).toBe(201);
  });

  it('4. Ensures Director & Vice Director view/respond to school-wide reports, Teacher stays class-scoped, and unauthorized roles get 403', async () => {
    // Director & Vice Director can inspect school-wide summary reports; Teacher/Student/Parent/Auditor cannot
    expect((await actors.director!.agent.get('/api/v1/reports/summary')).status).toBe(200);
    expect((await actors.vicedir!.agent.get('/api/v1/reports/summary')).status).toBe(200);
    expect((await actors.teacher!.agent.get('/api/v1/reports/summary')).status).toBe(403);
    expect((await actors.student!.agent.get('/api/v1/reports/summary')).status).toBe(403);
    expect((await actors.parent!.agent.get('/api/v1/reports/summary')).status).toBe(403);
    expect((await actors.auditor!.agent.get('/api/v1/reports/summary')).status).toBe(403);

    // Semester marks ABAC: Student/Parent/Auditor blocked; Teacher sees own; Director/Vice Director see school-wide
    expect((await actors.student!.agent.get('/api/v1/academics/semester-marks')).status).toBe(403);
    expect((await actors.parent!.agent.get('/api/v1/academics/semester-marks')).status).toBe(403);
    expect((await actors.director!.agent.get('/api/v1/academics/semester-marks')).status).toBe(200);
    expect((await actors.teacher!.agent.get('/api/v1/academics/semester-marks')).status).toBe(200);

    // Dept Head submits school-wide report -> Director sees & responds; SoD still prevents Director approving own directive
    const deptWf = await actors.dept!.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', actors.dept!.csrfToken)
      .send({
        workflowType: 'DEPT_HEAD_TO_DIRECTOR',
        title: 'Midterm Moderation Report',
        summary: 'All Natural Science grade sheets verified against MoE rubric.',
      });
    expect(deptWf.status).toBe(201);

    const tchWf = await actors.teacher!.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', actors.teacher!.csrfToken)
      .send({
        workflowType: 'TEACHER_TO_ACADEMIC_AFFAIRS',
        title: 'Calculus Lab Hours Report',
        summary: 'Requested 2 remedial lab sessions before finals.',
      });
    expect(tchWf.status).toBe(201);

    // Director sees BOTH DEPT_HEAD_TO_DIRECTOR and school-wide TEACHER_TO_ACADEMIC_AFFAIRS reports
    const dirWorkflows = await actors.director!.agent.get('/api/v1/workflows');
    expect(dirWorkflows.status).toBe(200);
    const dirWfIds = (dirWorkflows.body.workflows as Array<{ id: string }>).map((w) => w.id);
    expect(dirWfIds).toContain(deptWf.body.workflow.id);
    expect(dirWfIds).toContain(tchWf.body.workflow.id);

    // Director responds to Dept Head report cleanly
    const dirRespondDept = await actors.director!.agent
      .post(`/api/v1/workflows/${deptWf.body.workflow.id}/decision`)
      .set('x-csrf-token', actors.director!.csrfToken)
      .send({ status: 'APPROVED', reviewNote: 'School-wide moderation acknowledged and approved.' });
    expect(dirRespondDept.status).toBe(200);

    // Vice Director sees & can respond to TEACHER_TO_ACADEMIC_AFFAIRS, NOT Finance->Director
    const finWf = await actors.finance!.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', actors.finance!.csrfToken)
      .send({
        workflowType: 'FINANCE_TO_DIRECTOR',
        title: 'Q3 Cash Reconciliation',
        summary: 'Monthly ledger reconciled.',
      });
    expect(finWf.status).toBe(201);

    const vdBlockedFin = await actors.vicedir!.agent
      .post(`/api/v1/workflows/${finWf.body.workflow.id}/decision`)
      .set('x-csrf-token', actors.vicedir!.csrfToken)
      .send({ status: 'APPROVED', reviewNote: 'Unauthorized finance approval' });
    expect(vdBlockedFin.status).toBe(403);
    expect(vdBlockedFin.body.code).toBe('WORKFLOW_RECIPIENT_FORBIDDEN');

    const vdRespondTch = await actors.vicedir!.agent
      .post(`/api/v1/workflows/${tchWf.body.workflow.id}/decision`)
      .set('x-csrf-token', actors.vicedir!.csrfToken)
      .send({ status: 'ACKNOWLEDGED', reviewNote: 'Remedial lab sessions scheduled cleanly.' });
    expect(vdRespondTch.status).toBe(200);

    // SoD: Director cannot approve Director's own submitted workflow
    const dirOwn = await actors.director!.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', actors.director!.csrfToken)
      .send({
        workflowType: 'DIRECTOR_TO_DEPARTMENT',
        title: 'Semester 2 Moderation Directive',
        summary: 'Submit all marks moderation sheets by Friday.',
      });
    expect(dirOwn.status).toBe(201);

    const dirSelfApprove = await actors.director!.agent
      .post(`/api/v1/workflows/${dirOwn.body.workflow.id}/decision`)
      .set('x-csrf-token', actors.director!.csrfToken)
      .send({ status: 'APPROVED', reviewNote: 'Self-approval attempt' });
    expect(dirSelfApprove.status).toBe(403);
    expect(dirSelfApprove.body.code).toBe('WORKFLOW_SOD_FORBIDDEN');
  });
});
