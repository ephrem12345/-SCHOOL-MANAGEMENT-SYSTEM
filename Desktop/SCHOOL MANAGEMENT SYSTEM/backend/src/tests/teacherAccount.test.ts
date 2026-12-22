import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { ensureEnterpriseSeedData } from '../db/enterpriseSeed.js';
import { runEnterpriseMigrations } from '../db/enterpriseSchema.js';
import { createApp } from '../app.js';

describe('Teacher Account — Real Settings Update, Session Revocation & Password Change', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  const NEW_PASS = 'Amhsms#Teacher2026!Updated';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seed = await seedDatabase(db);
    await runEnterpriseMigrations(db);
    await ensureEnterpriseSeedData(db, seed.schoolId);
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  it('allows teacher to read and update profile settings (language, calendar, phone, emergency contact, notifications) and persist in DB', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login.status).toBe(200);
    const csrf = login.body.csrfToken as string;

    const before = await agent.get('/api/v1/profile');
    expect(before.status).toBe(200);
    expect(before.body.user.username).toBe('teacher.aykel');
    expect(Array.isArray(before.body.sessions)).toBe(true);

    const patch = await agent
      .patch('/api/v1/profile')
      .set('x-csrf-token', csrf)
      .send({
        phone: '+251-918-998877',
        preferredLanguage: 'am',
        calendarMode: 'GREGORIAN',
        emergencyContactName: 'Abebe Alemu',
        emergencyContactPhone: '+251-911-223344',
        bioNote: 'Grade 12 Math office hours Tue/Thu 3-4pm',
        notifyInApp: true,
        notifyEmail: false,
      });
    expect(patch.status).toBe(200);
    expect(patch.body.ok).toBe(true);

    const after = await agent.get('/api/v1/profile');
    expect(after.status).toBe(200);
    expect(after.body.user.phone).toBe('+251-918-998877');
    expect(after.body.user.preferred_language).toBe('am');
    expect(after.body.profile.calendar_mode).toBe('GREGORIAN');
    expect(after.body.profile.emergency_contact_name).toBe('Abebe Alemu');
    expect(after.body.profile.emergency_contact_phone).toBe('+251-911-223344');
    expect(after.body.profile.bio_note).toContain('office hours');
    expect(after.body.profile.notify_in_app).toBe(true);
    expect(after.body.profile.notify_email).toBe(false);
  });

  it('enforces current password, complexity, password history, revokes other sessions, and allows login with new password', async () => {
    // Open two independent teacher sessions
    const session1 = request.agent(app);
    const login1 = await session1.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login1.status).toBe(200);
    const csrf1 = login1.body.csrfToken as string;

    const session2 = request.agent(app);
    const login2 = await session2.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login2.status).toBe(200);

    // 1. Wrong current password -> 401
    const wrongCurrent = await session1
      .post('/api/v1/auth/change-password')
      .set('x-csrf-token', csrf1)
      .send({ currentPassword: 'WrongPassword123!', newPassword: NEW_PASS });
    expect(wrongCurrent.status).toBe(401);

    // 2. Weak password -> 400
    const weakPw = await session1
      .post('/api/v1/auth/change-password')
      .set('x-csrf-token', csrf1)
      .send({ currentPassword: STAFF_PASS, newPassword: 'onlylowercase' });
    expect(weakPw.status).toBe(400);

    // 3. Reusing current password -> 409
    const samePw = await session1
      .post('/api/v1/auth/change-password')
      .set('x-csrf-token', csrf1)
      .send({ currentPassword: STAFF_PASS, newPassword: STAFF_PASS });
    expect(samePw.status).toBe(409);

    // 4. Valid password change -> 200
    const okChange = await session1
      .post('/api/v1/auth/change-password')
      .set('x-csrf-token', csrf1)
      .send({ currentPassword: STAFF_PASS, newPassword: NEW_PASS });
    expect(okChange.status).toBe(200);
    expect(okChange.body.ok).toBe(true);

    // Current session1 still works
    const stillValid = await session1.get('/api/v1/profile');
    expect(stillValid.status).toBe(200);

    // Other session2 was revoked
    const revokedCheck = await session2.get('/api/v1/profile');
    expect(revokedCheck.status).toBe(401);

    // Reusing previous password from history -> 409
    const reuseHistory = await session1
      .post('/api/v1/auth/change-password')
      .set('x-csrf-token', csrf1)
      .send({ currentPassword: NEW_PASS, newPassword: STAFF_PASS });
    expect(reuseHistory.status).toBe(409);

    // Old password login fails, new password login succeeds
    const oldLogin = await request(app).post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: NEW_PASS,
    });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.status).toBe('AUTHENTICATED');
  });
});
