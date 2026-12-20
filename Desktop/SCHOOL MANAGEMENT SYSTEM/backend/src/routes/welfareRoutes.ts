import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { canAccessStudentRecord } from '../security/portalAccess.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';

const clinicVisitSchema = z.object({
  studentId: z.string().uuid(),
  chiefComplaint: z.string().trim().min(3).max(180),
  clinicalAssessment: z.string().trim().min(5).max(1500),
  treatmentGiven: z.string().trim().min(3).max(1000),
  disposition: z.enum(['RETURN_TO_CLASS', 'REST', 'GUARDIAN_PICKUP', 'HOSPITAL_REFERRAL']),
});

const counselingSessionSchema = z.object({
  studentId: z.string().uuid(),
  referralSource: z.string().trim().min(3).max(80).default('DIRECT_COUNSELING'),
  sessionNotes: z.string().trim().min(5).max(2000),
  followUpPlan: z.string().trim().max(1000).default(''),
});

const accommodationSchema = z.object({
  studentId: z.string().uuid(),
  category: z.string().trim().min(3).max(80),
  planSummary: z.string().trim().min(5).max(240),
  accommodations: z.array(z.string().trim().min(2)).min(1).max(12),
});

const disciplineSchema = z.object({
  studentId: z.string().uuid(),
  category: z.string().trim().min(3).max(80),
  severity: z.enum(['POSITIVE_MERIT', 'MINOR', 'MODERATE', 'MAJOR']),
  description: z.string().trim().min(5).max(1500),
  actionTaken: z.string().trim().min(4).max(1000),
  guardianNotified: z.boolean().default(false),
  referToCounselor: z.boolean().default(false),
});

export function createWelfareRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(['/health', '/counseling', '/discipline'], requireSession);

  // ================= 1. HEALTH CLINIC PORTAL (STRICT RLS ON CLINICAL NOTES) =================
  router.get('/health/overview', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      if (auth.roleCode !== 'NURSE') {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'CLINICAL_HEALTH_ACCESS_DENIED',
          resourceType: 'health_clinic_visits',
          outcome: 'DENIED',
          classification: 'TOP_SECRET_SAFEGUARDING',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'CONFIDENTIAL_RECORD_ACCESS_DENIED',
          category: 'DATA_PROTECTION',
          severity: 'HIGH',
          detectionSource: 'HEALTH_RLS_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: '/api/health/overview',
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Blocked unauthorized clinical health access by ${auth.username} (${auth.roleCode}).`,
        });
        res.status(403).json({
          error: 'Clinical health records are restricted strictly to the School Nurse under PostgreSQL RLS.',
          code: 'CONFIDENTIAL_DATA_RESTRICTED',
        });
        return;
      }

      const [visits, profiles, students] = await Promise.all([
        db.withRlsContext({ userId: auth.userId, userRole: auth.roleCode }, async (tx) => {
          const r = await tx.query(
            `SELECT h.*, st.student_code, st.full_name AS student_name
             FROM health_clinic_visits h
             JOIN students st ON st.id = h.student_id
             WHERE h.school_id = $1
             ORDER BY h.visit_date DESC, h.created_at DESC LIMIT 40`,
            [auth.schoolId]
          );
          return r.rows;
        }),
        db.query(
          `SELECT smp.*, st.student_code, st.full_name AS student_name
           FROM student_medical_profiles smp
           JOIN students st ON st.id = smp.student_id
           WHERE smp.school_id = $1 ORDER BY st.full_name LIMIT 60`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT id, student_code, full_name FROM students WHERE school_id = $1 ORDER BY full_name LIMIT 100`,
          [auth.schoolId]
        ),
      ]);

      res.json({ visits, medicalProfiles: profiles.rows, students: students.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/health/visits', requirePermission('health.records.manage'), async (req, res, next) => {
    try {
      if (req.auth!.roleCode !== 'NURSE') {
        res.status(403).json({ error: 'Only School Nurse may log clinical clinic visits', code: 'CONFIDENTIAL_DATA_RESTRICTED' });
        return;
      }
      const parsed = clinicVisitSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid clinic visit details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const ethDate = gregorianToEthiopian(new Date()).formatted;

      const created = await db.withRlsContext(
        { userId: req.auth!.userId, userRole: req.auth!.roleCode },
        async (tx) => {
          const ins = await tx.query(
            `INSERT INTO health_clinic_visits (
               school_id, student_id, classification, ethiopian_date, chief_complaint,
               clinical_assessment, treatment_given, disposition, nurse_user_id
             ) VALUES ($1, $2, 'TOP_SECRET_SAFEGUARDING', $3, $4, $5, $6, $7, $8) RETURNING *`,
            [
              req.auth!.schoolId,
              d.studentId,
              ethDate,
              d.chiefComplaint,
              d.clinicalAssessment,
              d.treatmentGiven,
              d.disposition,
              req.auth!.userId,
            ]
          );
          return ins.rows[0];
        }
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'CLINICAL_HEALTH_VISIT_RECORDED',
        resourceType: 'health_clinic_visits',
        resourceId: String(created?.id ?? ''),
        outcome: 'SUCCESS',
        classification: 'TOP_SECRET_SAFEGUARDING',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });

      res.status(201).json({ visit: created });
    } catch (err) {
      next(err);
    }
  });

  // Safe non-clinical emergency medical summary for Student self or linked Parent
  router.get('/health/student-summary/:studentId', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const ok = await canAccessStudentRecord(db, req.auth!, req.params.studentId, req, 'student medical allergy flag');
      if (!ok) {
        res.status(403).json({ error: 'Not authorized to view this student medical summary' });
        return;
      }
      const profile = await db.query(
        `SELECT blood_group, allergy_flags, emergency_contact_phone, immunization_status
         FROM student_medical_profiles WHERE school_id = $1 AND student_id = $2`,
        [req.auth!.schoolId, req.params.studentId]
      );
      res.json({ medicalProfile: profile.rows[0] ?? null });
    } catch (err) {
      next(err);
    }
  });

  // ================= 2. COUNSELING PORTAL (STRICT RLS ON SESSION NOTES) =================
  router.get('/counseling/overview', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      if (auth.roleCode !== 'COUNSELOR') {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'COUNSELING_ACCESS_DENIED',
          resourceType: 'counseling_sessions',
          outcome: 'DENIED',
          classification: 'TOP_SECRET_SAFEGUARDING',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'CONFIDENTIAL_RECORD_ACCESS_DENIED',
          category: 'DATA_PROTECTION',
          severity: 'HIGH',
          detectionSource: 'COUNSELING_RLS_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: '/api/counseling/overview',
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Blocked unauthorized counseling access by ${auth.username} (${auth.roleCode}).`,
        });
        res.status(403).json({
          error: 'Confidential counseling case notes are strictly restricted to designated School Counselors.',
          code: 'CONFIDENTIAL_DATA_RESTRICTED',
        });
        return;
      }

      const [sessions, interventions, accommodations, students] = await Promise.all([
        db.withRlsContext({ userId: auth.userId, userRole: auth.roleCode }, async (tx) => {
          const r = await tx.query(
            `SELECT cs.*, st.student_code, st.full_name AS student_name
             FROM counseling_sessions cs
             JOIN students st ON st.id = cs.student_id
             WHERE cs.school_id = $1 ORDER BY cs.session_date DESC, cs.created_at DESC LIMIT 40`,
            [auth.schoolId]
          );
          return r.rows;
        }),
        db.query(
          `SELECT si.*, st.student_code, st.full_name AS student_name
           FROM student_interventions si
           JOIN students st ON st.id = si.student_id
           WHERE si.school_id = $1 ORDER BY si.created_at DESC LIMIT 30`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT sa.*, st.student_code, st.full_name AS student_name
           FROM student_accommodations sa
           JOIN students st ON st.id = sa.student_id
           WHERE sa.school_id = $1 ORDER BY sa.created_at DESC LIMIT 30`,
          [auth.schoolId]
        ),
        db.query(`SELECT id, student_code, full_name FROM students WHERE school_id = $1 ORDER BY full_name LIMIT 100`, [auth.schoolId]),
      ]);

      res.json({
        sessions,
        interventions: interventions.rows,
        accommodations: accommodations.rows,
        students: students.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/counseling/sessions', requirePermission('counseling.manage'), async (req, res, next) => {
    try {
      if (req.auth!.roleCode !== 'COUNSELOR') {
        res.status(403).json({ error: 'Only School Counselor may create counseling sessions' });
        return;
      }
      const parsed = counselingSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid counseling session data' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const ethDate = gregorianToEthiopian(new Date()).formatted;

      const created = await db.withRlsContext(
        { userId: req.auth!.userId, userRole: req.auth!.roleCode },
        async (tx) => {
          const ins = await tx.query(
            `INSERT INTO counseling_sessions (
               school_id, student_id, classification, ethiopian_date, referral_source,
               session_notes, follow_up_plan, counselor_user_id
             ) VALUES ($1, $2, 'TOP_SECRET_SAFEGUARDING', $3, $4, $5, $6, $7) RETURNING *`,
            [
              req.auth!.schoolId,
              d.studentId,
              ethDate,
              d.referralSource,
              d.sessionNotes,
              d.followUpPlan,
              req.auth!.userId,
            ]
          );
          return ins.rows[0];
        }
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'COUNSELING_SESSION_LOGGED',
        resourceType: 'counseling_sessions',
        resourceId: String(created?.id ?? ''),
        outcome: 'SUCCESS',
        classification: 'TOP_SECRET_SAFEGUARDING',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.status(201).json({ session: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/counseling/accommodations', requirePermission('counseling.manage'), async (req, res, next) => {
    try {
      const parsed = accommodationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid SEN accommodation plan' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO student_accommodations (school_id, student_id, category, plan_summary, accommodations_json, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING *`,
        [req.auth!.schoolId, d.studentId, d.category, d.planSummary, JSON.stringify(d.accommodations), req.auth!.userId]
      );
      res.status(201).json({ accommodation: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 3. DISCIPLINE & CONDUCT PORTAL =================
  router.get('/discipline/overview', requirePermission('portal.discipline.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [incidents, students] = await Promise.all([
        db.query(
          `SELECT di.*, st.student_code, st.full_name AS student_name, sec.name AS section_name, u.full_name AS reporter_name
           FROM discipline_incidents di
           JOIN students st ON st.id = di.student_id
           JOIN sections sec ON sec.id = st.section_id
           JOIN users u ON u.id = di.reported_by
           WHERE di.school_id = $1 ORDER BY di.incident_date DESC, di.created_at DESC LIMIT 50`,
          [schoolId]
        ),
        db.query(`SELECT id, student_code, full_name FROM students WHERE school_id = $1 ORDER BY full_name LIMIT 100`, [schoolId]),
      ]);
      res.json({ incidents: incidents.rows, students: students.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/discipline/incidents', requirePermission('discipline.manage'), async (req, res, next) => {
    try {
      const parsed = disciplineSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid discipline incident details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `DISC-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const created = await db.withTransaction(async (tx) => {
        const resD = await tx.query(
          `INSERT INTO discipline_incidents (
             school_id, incident_code, student_id, category, severity, description,
             action_taken, guardian_notified, referred_to_counselor, reported_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [
            req.auth!.schoolId,
            code,
            d.studentId,
            d.category,
            d.severity,
            d.description,
            d.actionTaken,
            d.guardianNotified,
            d.referToCounselor,
            req.auth!.userId,
          ]
        );
        if (d.referToCounselor) {
          await tx.query(
            `INSERT INTO student_interventions (school_id, student_id, risk_level, trigger_reasons, action_plan, status, created_by)
             VALUES ($1, $2, $3, $4::jsonb, $5, 'OPEN', $6)`,
            [
              req.auth!.schoolId,
              d.studentId,
              d.severity === 'MAJOR' ? 'HIGH' : 'MODERATE',
              JSON.stringify([`Discipline referral: ${d.category}`]),
              `Referred from Discipline (${code}): ${d.actionTaken}`,
              req.auth!.userId,
            ]
          );
        }
        return resD.rows[0];
      });

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: `DISCIPLINE_INCIDENT_LOGGED:${d.severity}`,
        resourceType: 'discipline_incidents',
        resourceId: String(created?.id ?? ''),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });

      res.status(201).json({ incident: created });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
