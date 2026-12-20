/**
 * QR Code Attendance API — Phase 7
 * - Teachers generate a time-limited QR token for a section/date
 * - Students scan and self-mark PRESENT (duplicate prevention)
 * - Admin can verify and override
 */
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function createQrAttendanceRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);
  router.use(requireSession);

  /**
   * POST /qr-attendance/generate
   * Teacher generates a QR token valid for a session window.
   */
  router.post('/generate', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const schema = z.object({
        sectionId: z.string().uuid(),
        attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        windowMinutes: z.number().int().min(5).max(90).default(20),
        maxScans: z.number().int().min(5).max(200).default(60),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid QR generation request', issues: parsed.error.issues });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      // Verify section belongs to school
      const sec = await db.query(
        `SELECT id, name FROM sections WHERE id = $1 AND school_id = $2`,
        [d.sectionId, req.auth!.schoolId]
      );
      if (!sec.rows[0]) {
        res.status(404).json({ error: 'Section not found' });
        return;
      }

      // Revoke any existing active token for the same section+date
      await db.query(
        `UPDATE qr_attendance_tokens SET revoked = TRUE
         WHERE school_id = $1 AND section_id = $2 AND attendance_date = $3::date AND revoked = FALSE`,
        [req.auth!.schoolId, d.sectionId, d.attendanceDate]
      );

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashToken(rawToken);
      const validFrom = new Date();
      const validUntil = new Date(validFrom.getTime() + d.windowMinutes * 60 * 1000);

      await db.query(
        `INSERT INTO qr_attendance_tokens (school_id, token_hash, section_id, attendance_date, valid_from, valid_until, generated_by, max_scans)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)`,
        [req.auth!.schoolId, tokenHash, d.sectionId, d.attendanceDate, validFrom.toISOString(), validUntil.toISOString(), req.auth!.userId, d.maxScans]
      );

      // Generate QR code as data URL (the payload contains the raw token + date + sectionId)
      const payload = JSON.stringify({ t: rawToken, s: d.sectionId, d: d.attendanceDate });
      const qrDataUrl = await QRCode.toDataURL(payload, { width: 300, margin: 2 });

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId, actorId: req.auth!.userId,
        actorUsername: req.auth!.username, actorRole: req.auth!.roleCode,
        action: 'QR_ATTENDANCE_TOKEN_GENERATED', resourceType: 'qr_attendance_tokens',
        outcome: 'SUCCESS',
        metadata: { sectionId: d.sectionId, attendanceDate: d.attendanceDate, windowMinutes: d.windowMinutes },
      });

      res.json({
        qrDataUrl,
        validFrom: validFrom.toISOString(),
        validUntil: validUntil.toISOString(),
        sectionName: sec.rows[0]!.name,
        attendanceDate: d.attendanceDate,
        windowMinutes: d.windowMinutes,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /qr-attendance/scan
   * Student (or scanning device) submits a token to self-mark PRESENT.
   */
  router.post('/scan', async (req, res, next) => {
    try {
      const schema = z.object({
        token: z.string().min(10),
        sectionId: z.string().uuid(),
        attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid scan payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const meta = getClientMeta(req);

      const tokenHash = hashToken(d.token);

      // Validate token
      const tokenRow = await db.query<{
        id: string; revoked: boolean; valid_from: string; valid_until: string;
        scans_count: number; max_scans: number;
      }>(        `SELECT id, revoked, valid_from, valid_until, scans_count, max_scans
         FROM qr_attendance_tokens
         WHERE token_hash = $1 AND section_id = $2 AND attendance_date = $3::date AND school_id = $4`,
        [tokenHash, d.sectionId, d.attendanceDate, req.auth!.schoolId]
      );

      const tok = tokenRow.rows[0];
      if (!tok) {
        res.status(404).json({ error: 'QR code not recognised. Ask your teacher to regenerate.' });
        return;
      }
      if (tok.revoked) {
        res.status(410).json({ error: 'This QR code has been revoked.' });
        return;
      }
      const now = new Date();
      if (now < new Date(tok.valid_from) || now > new Date(tok.valid_until)) {
        res.status(410).json({ error: 'QR code has expired. Ask your teacher to generate a new one.' });
        return;
      }
      if (tok.scans_count >= tok.max_scans) {
        res.status(409).json({ error: 'Maximum scan limit reached for this session.' });
        return;
      }

      // Resolve student profile
      const stuRes = await db.query<{ id: string; full_name: string; student_code: string }>(
        `SELECT s.id, s.full_name, s.student_code
         FROM students s WHERE s.user_id = $1 AND s.school_id = $2 AND s.status = 'ACTIVE'`,
        [req.auth!.userId, req.auth!.schoolId]
      );
      const student = stuRes.rows[0];
      if (!student) {
        res.status(403).json({ error: 'No active student profile linked to your account.' });
        return;
      }

      // Duplicate check
      const dupCheck = await db.query(
        `SELECT id FROM qr_attendance_scans WHERE token_id = $1 AND student_id = $2`,
        [tok.id, student.id]
      );

      if (dupCheck.rows[0]) {
        res.status(409).json({ error: 'You have already scanned for this session.', alreadyMarked: true });
        return;
      }

      // Record scan + mark attendance in a transaction
      await db.withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO qr_attendance_scans (token_id, student_id, ip_address, user_agent, duplicate_flag)
           VALUES ($1, $2, $3, $4, FALSE)`,
          [tok.id, student.id, meta.ipAddress, meta.userAgent]
        );
        await tx.query(
          `UPDATE qr_attendance_tokens SET scans_count = scans_count + 1 WHERE id = $1`,
          [tok.id]
        );

        // Insert or update student attendance record
        const ethiopianDate = gregorianToEthiopian(new Date(d.attendanceDate)).formatted;
        await tx.query(
          `INSERT INTO student_attendance_records
             (school_id, student_id, section_id, attendance_date, ethiopian_date, status, remarks, recorded_by)
           VALUES ($1, $2, $3, $4::date, $5, 'PRESENT', 'QR self-mark', $6)
           ON CONFLICT (school_id, student_id, section_id, attendance_date)
           DO UPDATE SET status = 'PRESENT', remarks = 'QR self-mark (updated)', recorded_by = EXCLUDED.recorded_by`,
          [req.auth!.schoolId, student.id, d.sectionId, d.attendanceDate, ethiopianDate, req.auth!.userId]
        );
      });

      res.json({
        ok: true,
        message: `Attendance marked PRESENT for ${student.full_name} (${student.student_code})`,
        studentName: student.full_name,
        studentCode: student.student_code,
        date: d.attendanceDate,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /qr-attendance/session-status
   * Teacher views scan progress for a live session.
   */
  router.get('/session-status', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const { sectionId, attendanceDate } = req.query;
      if (typeof sectionId !== 'string' || typeof attendanceDate !== 'string') {
        res.status(400).json({ error: 'sectionId and attendanceDate query params required' });
        return;
      }
      const db = await dbProvider();

      const tokenRow = await db.query<{
        id: string; valid_from: string; valid_until: string;
        scans_count: number; max_scans: number; revoked: boolean;
      }>(
        `SELECT id, valid_from, valid_until, scans_count, max_scans, revoked
         FROM qr_attendance_tokens
         WHERE school_id = $1 AND section_id = $2 AND attendance_date = $3::date AND revoked = FALSE
         ORDER BY created_at DESC LIMIT 1`,
        [req.auth!.schoolId, sectionId, attendanceDate]
      );
      const tok = tokenRow.rows[0];

      const scans = tok
        ? await db.query(
            `SELECT qs.scanned_at, s.full_name AS student_name, s.student_code
             FROM qr_attendance_scans qs
             JOIN students s ON s.id = qs.student_id
             WHERE qs.token_id = $1
             ORDER BY qs.scanned_at`,
            [tok.id]
          )
        : { rows: [] };

      // Count total students in section
      const totalRes = await db.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM student_section_enrollments WHERE section_id = $1 AND status = 'ACTIVE'`,
        [sectionId]
      );

      res.json({
        token: tok ?? null,
        scans: scans.rows,
        totalStudents: totalRes.rows[0]?.c ?? 0,
        isExpired: tok ? new Date() > new Date(tok.valid_until) : true,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /qr-attendance/tokens/:id/revoke
   * Teacher revokes an active QR token.
   */
  router.post('/tokens/:id/revoke', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE qr_attendance_tokens SET revoked = TRUE WHERE id = $1 AND school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
