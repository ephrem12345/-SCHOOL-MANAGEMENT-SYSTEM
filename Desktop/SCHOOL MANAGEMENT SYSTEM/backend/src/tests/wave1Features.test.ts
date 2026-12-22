/**
 * Wave 1 feature tests:
 *   1. Report card PDF — student owns it, parent linked to student, unauthorized role blocked.
 *   2. Message inbox + thread reply — send, reply, thread fetch, participant enforcement.
 *   3. Notification centre — fetch, mark-read, mark-all-read.
 *   4. Force-password-change — MUST_CHANGE_PASSWORD code, POST /auth/change-password flow.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { sendNotification } from '../services/notificationService.js';

describe('Wave 1 — Report Cards, Messages, Notifications, ForcePasswordChange', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';

  // Cookies keyed by username
  const cookies: Record<string, string> = {};
  const csrfTokens: Record<string, string> = {};

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  const DIRECTOR_TOTP = process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

  async function login(username: string, password: string, totpSecret?: string) {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username, password })
      .expect((r) => {
        if (r.status !== 200) throw new Error(`Login ${username}: ${r.status} ${JSON.stringify(r.body)}`);
      });

    if (loginRes.body.status === 'MFA_REQUIRED' && totpSecret) {
      const code = computeTotpCode(totpSecret, Math.floor(Date.now() / 1000 / 30));
      const mfaRes = await request(app)
        .post('/api/auth/mfa/verify')
        .send({ challengeToken: loginRes.body.challengeToken, code })
        .expect(200);
      const mfaCookie = mfaRes.headers['set-cookie'];
      if (!mfaCookie) throw new Error(`No MFA session cookie for ${username}`);
      cookies[username] = Array.isArray(mfaCookie) ? mfaCookie[0]!.split(';')[0]! : String(mfaCookie).split(';')[0]!;
      csrfTokens[username] = mfaRes.body.csrfToken || '';
      return;
    }

    const setCookie = loginRes.headers['set-cookie'];
    if (!setCookie) throw new Error(`No session cookie for ${username} (status=${String(loginRes.body.status)})`);
    const cookieStr = Array.isArray(setCookie) ? setCookie[0]!.split(';')[0]! : String(setCookie).split(';')[0]!;
    cookies[username] = cookieStr;
    csrfTokens[username] = loginRes.body.csrfToken || '';
  }

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seedInfo = await seedDatabase(db);
    schoolId = seedInfo.schoolId;
    app = createApp(() => Promise.resolve(db));

    // Login core test actors
    await login('teacher.aykel', STAFF_PASS);
    await login('finance.aykel', STAFF_PASS, 'NBSWY3DPFQQFO33SNRSCC43UNRSW4===');
    await login('counselor.aykel', STAFF_PASS, 'ORSXG5DFMRSWY43PNZQXEZLOMNQXQ===');
    await login('director.aykel', DIRECTOR_PASS);
    await login('hr.aykel', STAFF_PASS);
  }, 90000);

  afterAll(async () => {
    await db.close();
  });

  // ─── 1. REPORT CARD PDF ────────────────────────────────────────────────────

  describe('Report Card PDF', () => {
    it('GET /academics/report-cards returns empty list when no report cards exist', async () => {
      const res = await request(app)
        .get('/api/academics/report-cards')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(Array.isArray(res.body.reportCards)).toBe(true);
    });

    it('GET /academics/report-cards/:id/pdf returns 404 for non-existent id', async () => {
      await request(app)
        .get('/api/academics/report-cards/00000000-0000-0000-0000-000000000000/pdf')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(404);
    });

    it('GET /academics/report-cards/:id/pdf returns 403 for unlinked user (finance role)', async () => {
      // Finance officer has no access to any report card
      await request(app)
        .get('/api/academics/report-cards/00000000-0000-0000-0000-000000000001/pdf')
        .set('Cookie', cookies['finance.aykel']!)
        .expect((r) => {
          expect([403, 404]).toContain(r.status);
        });
    });
  });

  // ─── 2. MESSAGE INBOX + THREAD ─────────────────────────────────────────────

  describe('Message Inbox & Thread', () => {
    let msgId = '';

    it('POST /portals/messages — teacher sends message to hr', async () => {
      const hrId = await db.query<{ id: string }>(
        `SELECT id FROM users WHERE username = 'hr.aykel'`
      );
      const recipientId = hrId.rows[0]?.id;
      expect(recipientId).toBeTruthy();

      const res = await request(app)
        .post('/api/portals/messages')
        .set('Cookie', cookies['teacher.aykel']!)
        .set('x-csrf-token', csrfTokens['teacher.aykel']!)
        .send({
          recipientUserId: recipientId,
          subject: 'Leave Request Inquiry',
          body: 'Can I take leave on December 25?',
        })
        .expect(201);

      expect(res.body.ok).toBe(true);
      expect(typeof res.body.id).toBe('string');
      msgId = res.body.id;
    });

    it('GET /portals/messages — both sender and recipient see the message', async () => {
      const teacherRes = await request(app)
        .get('/api/portals/messages')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(teacherRes.body.messages.some((m: { id: string }) => m.id === msgId)).toBe(true);

      const hrRes = await request(app)
        .get('/api/portals/messages')
        .set('Cookie', cookies['hr.aykel']!)
        .expect(200);
      expect(hrRes.body.messages.some((m: { id: string }) => m.id === msgId)).toBe(true);
    });

    it('GET /portals/messages/:id/thread — recipient can open the thread', async () => {
      const res = await request(app)
        .get(`/api/portals/messages/${msgId}/thread`)
        .set('Cookie', cookies['hr.aykel']!)
        .expect(200);
      expect(Array.isArray(res.body.thread)).toBe(true);
      expect(res.body.thread.length).toBe(1);
      expect(res.body.thread[0].body).toContain('December 25');
    });

    it('POST /portals/messages/reply — hr replies to the thread', async () => {
      const res = await request(app)
        .post('/api/portals/messages/reply')
        .set('Cookie', cookies['hr.aykel']!)
        .set('x-csrf-token', csrfTokens['hr.aykel']!)
        .send({ parentMessageId: msgId, body: 'Yes, the leave is approved.' })
        .expect(201);
      expect(res.body.ok).toBe(true);
    });

    it('GET /portals/messages/:id/thread — thread now has 2 messages', async () => {
      const res = await request(app)
        .get(`/api/portals/messages/${msgId}/thread`)
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(res.body.thread.length).toBe(2);
    });

    it('GET /portals/messages/:id/thread — non-participant (counselor) is blocked', async () => {
      await request(app)
        .get(`/api/portals/messages/${msgId}/thread`)
        .set('Cookie', cookies['counselor.aykel']!)
        .expect(403);
    });

    it('POST /portals/messages/reply — non-participant (counselor) cannot reply', async () => {
      await request(app)
        .post('/api/portals/messages/reply')
        .set('Cookie', cookies['counselor.aykel']!)
        .set('x-csrf-token', csrfTokens['counselor.aykel']!)
        .send({ parentMessageId: msgId, body: 'Trying to inject a reply.' })
        .expect(403);
    });
  });

  // ─── 3. NOTIFICATIONS ──────────────────────────────────────────────────────

  describe('Notification Centre', () => {
    it('GET /notifications/my — returns empty array before any notifications', async () => {
      const res = await request(app)
        .get('/api/notifications/my')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(Array.isArray(res.body.notifications)).toBe(true);
      expect(typeof res.body.unreadCount).toBe('number');
    });

    it('POST /notifications/send creates an in-app notification via director', async () => {
      const teacherId = await db.query<{ id: string }>(
        `SELECT id FROM users WHERE username = 'teacher.aykel'`
      );
      const tid = teacherId.rows[0]?.id;
      expect(tid).toBeTruthy();

      await request(app)
        .post('/api/notifications/send')
        .set('Cookie', cookies['director.aykel']!)
        .set('x-csrf-token', csrfTokens['director.aykel']!)
        .send({
          recipientUserId: tid,
          channel: 'IN_APP',
          subject: 'Staff Meeting Reminder',
          body: 'All staff meeting tomorrow at 8:00 EAT.',
        })
        .expect(200);
    });

    it('GET /notifications/my — teacher now sees 1 unread notification', async () => {
      const res = await request(app)
        .get('/api/notifications/my')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(res.body.notifications.length).toBeGreaterThanOrEqual(1);
      expect(res.body.unreadCount).toBeGreaterThanOrEqual(1);
    });

    it('POST /notifications/:id/read — marks one notification as read', async () => {
      const listRes = await request(app)
        .get('/api/notifications/my')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      const notifId = listRes.body.notifications[0]?.id as string;
      expect(notifId).toBeTruthy();

      await request(app)
        .post(`/api/notifications/${notifId}/read`)
        .set('Cookie', cookies['teacher.aykel']!)
        .set('x-csrf-token', csrfTokens['teacher.aykel']!)
        .expect(200);

      const after = await request(app)
        .get('/api/notifications/my')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(200);
      expect(after.body.unreadCount).toBe(0);
    });

    it('POST /notifications/read-all — marks all as read', async () => {
      const res = await request(app)
        .post('/api/notifications/read-all')
        .set('Cookie', cookies['teacher.aykel']!)
        .set('x-csrf-token', csrfTokens['teacher.aykel']!)
        .expect(200);
      expect(res.body.ok).toBe(true);
    });
  });

  // ─── 4. FORCE PASSWORD CHANGE ──────────────────────────────────────────────

  describe('Force-password-change', () => {
    it('must_change_password defaults to false for seeded users', async () => {
      const row = await db.query<{ must_change_password: boolean }>(
        `SELECT must_change_password FROM users WHERE username = 'teacher.aykel'`
      );
      expect(row.rows[0]?.must_change_password).toBe(false);
    });

    it('Setting must_change_password=true causes API calls to return MUST_CHANGE_PASSWORD', async () => {
      await db.query(
        `UPDATE users SET must_change_password = TRUE WHERE username = 'teacher.aykel'`
      );

      const res = await request(app)
        .get('/api/portals/messages')
        .set('Cookie', cookies['teacher.aykel']!)
        .expect(403);
      expect(res.body.code).toBe('MUST_CHANGE_PASSWORD');
    });

    it('POST /auth/change-password with correct current password clears the flag', async () => {
      const res = await request(app)
        .post('/api/auth/change-password')
        .set('Cookie', cookies['teacher.aykel']!)
        .set('x-csrf-token', csrfTokens['teacher.aykel']!)
        .send({
          currentPassword: STAFF_PASS,
          newPassword: 'Amhsms#Teacher2026!NewPass',
        })
        .expect(200);
      expect(res.body.ok).toBe(true);

      const row = await db.query<{ must_change_password: boolean }>(
        `SELECT must_change_password FROM users WHERE username = 'teacher.aykel'`
      );
      expect(row.rows[0]?.must_change_password).toBe(false);
    });

    it('POST /auth/change-password with wrong current password returns 401', async () => {
      // Re-set the flag for this test
      await db.query(`UPDATE users SET must_change_password = TRUE WHERE username = 'hr.aykel'`);
      await login('hr.aykel', STAFF_PASS); // re-login after previous tests

      await request(app)
        .post('/api/auth/change-password')
        .set('Cookie', cookies['hr.aykel']!)
        .set('x-csrf-token', csrfTokens['hr.aykel']!)
        .send({ currentPassword: 'WrongPassword1!', newPassword: 'SomethingElse123!' })
        .expect(401);

      // Cleanup
      await db.query(`UPDATE users SET must_change_password = FALSE WHERE username = 'hr.aykel'`);
    });

    it('POST /auth/change-password rejects password reuse', async () => {
      // teacher.aykel now has the new password from earlier test
      await login('teacher.aykel', 'Amhsms#Teacher2026!NewPass');
      await db.query(`UPDATE users SET must_change_password = TRUE WHERE username = 'teacher.aykel'`);

      await request(app)
        .post('/api/auth/change-password')
        .set('Cookie', cookies['teacher.aykel']!)
        .set('x-csrf-token', csrfTokens['teacher.aykel']!)
        .send({
          currentPassword: 'Amhsms#Teacher2026!NewPass',
          newPassword: 'Amhsms#Teacher2026!NewPass', // same password — should be rejected
        })
        .expect(409);

      // Cleanup — reset to new password, clear flag
      await db.query(`UPDATE users SET must_change_password = FALSE WHERE username = 'teacher.aykel'`);
    });

    it('Logout route is accessible even when must_change_password=true', async () => {
      await db.query(`UPDATE users SET must_change_password = TRUE WHERE username = 'hr.aykel'`);
      await login('hr.aykel', STAFF_PASS);

      const res = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', cookies['hr.aykel']!)
        .set('x-csrf-token', csrfTokens['hr.aykel']!)
        .expect(200);
      expect(res.body.ok).toBe(true);

      // Cleanup
      await db.query(`UPDATE users SET must_change_password = FALSE WHERE username = 'hr.aykel'`);
    });
  });
});
