import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { type DbClient, type DbExecutor } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { canAccessStudentRecord } from '../security/portalAccess.js';
import { gregorianToEthiopian, formatAddisAbabaTimestamp } from '../utils/ethiopianCalendar.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import { generateVerificationCode } from '../utils/schoolDomain.js';

const publicAdmissionSchema = z.object({
  applicantFullName: z.string().trim().min(3).max(160),
  gender: z.enum(['M', 'F']),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  applyingGradeId: z.string().uuid(),
  preferredStream: z.enum(['GENERAL', 'NATURAL_SCIENCE', 'SOCIAL_SCIENCE']).default('GENERAL'),
  shiftPreference: z.enum(['REGULAR_FULL_DAY', 'MORNING_HALF_DAY', 'AFTERNOON_HALF_DAY']).default('REGULAR_FULL_DAY'),
  medium: z.enum(['ENGLISH', 'AMHARIC', 'AFAN_OROMO', 'TIGRINYA', 'SOMALI']).default('ENGLISH'),
  previousSchool: z.string().trim().min(2).max(200).optional().default('Previous Feeder School'),
  previousAvgScore: z.number().min(0).max(100).optional(),
  faydaIdMasked: z.string().trim().max(32).optional(),
  address: z.string().trim().min(3).max(300),
  guardianName: z.string().trim().min(3).max(160),
  guardianPhone: z.string().trim().min(7).max(40),
  guardianEmail: z.string().email().optional().or(z.literal('')),
  guardianRelationship: z.enum(['FATHER', 'MOTHER', 'GUARDIAN', 'PARENT']).default('PARENT'),
  documents: z
    .array(z.object({ name: z.string().trim().min(2).max(120), verified: z.boolean().optional() }))
    .max(5)
    .optional(),
});

const applicationDecisionSchema = z.object({
  decision: z.enum(['UNDER_REVIEW', 'WAITLISTED', 'ADMIT_AND_ENROLL', 'REJECTED']),
  sectionId: z.string().uuid().optional(),
  reviewNotes: z.string().trim().max(500).optional().default('Reviewed by Registrar'),
});

const createStudentSchema = z.object({
  fullName: z.string().trim().min(3).max(160),
  gender: z.enum(['M', 'F']),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  gradeId: z.string().uuid(),
  sectionId: z.string().uuid(),
  enrollmentStatus: z.enum(['ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN']).default('NEW_ADMISSION'),
  shiftType: z.enum(['REGULAR_FULL_DAY', 'MORNING_HALF_DAY', 'AFTERNOON_HALF_DAY']).default('REGULAR_FULL_DAY'),
  medium: z.enum(['ENGLISH', 'AMHARIC', 'AFAN_OROMO', 'TIGRINYA', 'SOMALI']).default('ENGLISH'),
  faydaIdMasked: z.string().trim().max(32).optional(),
  address: z.string().trim().max(300).optional(),
  previousSchool: z.string().trim().max(200).optional(),
  guardianName: z.string().trim().min(3).max(160),
  guardianPhone: z.string().trim().min(7).max(40),
  siblingDiscountPct: z.number().min(0).max(50).optional().default(0),
});

const updateStudentSchema = z.object({
  fullName: z.string().trim().min(3).max(160).optional(),
  sectionId: z.string().uuid().optional(),
  gradeId: z.string().uuid().optional(),
  enrollmentStatus: z
    .enum(['ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN', 'TRANSFERRED_OUT', 'WITHDRAWN', 'GRADUATED'])
    .optional(),
  shiftType: z.enum(['REGULAR_FULL_DAY', 'MORNING_HALF_DAY', 'AFTERNOON_HALF_DAY']).optional(),
  medium: z.enum(['ENGLISH', 'AMHARIC', 'AFAN_OROMO', 'TIGRINYA', 'SOMALI']).optional(),
  conductStatus: z.enum(['GOOD_STANDING', 'COUNSELING_FOLLOWUP', 'PROBATION']).optional(),
  guardianName: z.string().trim().min(3).max(160).optional(),
  guardianPhone: z.string().trim().min(7).max(40).optional(),
  siblingDiscountPct: z.number().min(0).max(50).optional(),
});

const promoteCohortSchema = z.object({
  fromSectionId: z.string().uuid(),
  targetGradeId: z.string().uuid().optional(),
  targetSectionId: z.string().uuid().optional(),
  targetAcademicYear: z.string().trim().min(4).max(20).default('2019 E.C.'),
  graduate: z.boolean().default(false),
  studentIds: z.array(z.string().uuid()).min(1).optional(),
});

async function syncSectionCounts(db: DbExecutor, schoolId: string): Promise<void> {
  await db.query(
    `UPDATE sections s
     SET enrolled_count = COALESCE(sub.total, 0),
         male_count = COALESCE(sub.males, 0),
         female_count = COALESCE(sub.females, 0)
     FROM (
       SELECT sec.id AS section_id,
              COUNT(st.id) FILTER (WHERE st.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN'))::int AS total,
              COUNT(st.id) FILTER (WHERE st.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND st.gender = 'M')::int AS males,
              COUNT(st.id) FILTER (WHERE st.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND st.gender = 'F')::int AS females
       FROM sections sec
       LEFT JOIN students st ON st.section_id = sec.id
       WHERE sec.school_id = $1
       GROUP BY sec.id
     ) sub
     WHERE s.id = sub.section_id AND s.school_id = $1`,
    [schoolId]
  );
}

function renderPdfBuffer(build: (doc: PDFKit.PDFDocument) => void | Promise<void>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    Promise.resolve(build(doc))
      .then(() => doc.end())
      .catch(reject);
  });
}

export function createPublicRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();

  router.get('/languages', async (_req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolRes = await db.query<{ id: string }>(`SELECT id FROM schools LIMIT 1`);
      const schoolId = schoolRes.rows[0]?.id;
      if (!schoolId) {
        res.json({ defaultLanguage: 'en', languages: [], overrides: {} });
        return;
      }

      const [langsRes, transRes] = await Promise.all([
        db.query<{
          code: string;
          name: string;
          native_name: string;
          locale: string;
          direction: 'ltr' | 'rtl';
          calendar_default: 'ETHIOPIAN' | 'GREGORIAN';
          font_family: string;
          is_core: boolean;
          is_enabled: boolean;
          is_default: boolean;
          fallback_code: string;
          sort_order: number;
        }>(
          `SELECT code, name, native_name, locale, direction, calendar_default, font_family,
                  is_core, is_enabled, is_default, fallback_code, sort_order
           FROM system_languages
           WHERE school_id = $1 AND is_enabled = true
           ORDER BY sort_order ASC, code ASC`,
          [schoolId]
        ),
        db.query<{
          language_code: string;
          namespace: string;
          translation_key: string;
          translation_value: string;
          review_status: string;
        }>(
          `SELECT st.language_code, st.namespace, st.translation_key, st.translation_value, st.review_status
           FROM system_translations st
           JOIN system_languages sl ON sl.school_id = st.school_id AND sl.code = st.language_code
           WHERE st.school_id = $1 AND sl.is_enabled = true AND st.review_status = 'APPROVED'`,
          [schoolId]
        ),
      ]);

      const defaultRow = langsRes.rows.find((l) => l.is_default) ?? langsRes.rows[0];
      const overrides: Record<string, Record<string, Record<string, string>>> = {};
      for (const row of transRes.rows) {
        overrides[row.language_code] ??= {};
        overrides[row.language_code]![row.namespace] ??= {};
        overrides[row.language_code]![row.namespace]![row.translation_key] = row.translation_value;
      }

      res.json({
        defaultLanguage: defaultRow?.code ?? 'en',
        languages: langsRes.rows.map((l) => ({
          code: l.code,
          label: l.name,
          nativeName: l.native_name,
          locale: l.locale,
          direction: l.direction,
          calendarDefault: l.calendar_default,
          fontFamily: l.font_family,
          isCore: l.is_core,
          isDefault: l.is_default,
          fallbackCode: l.fallback_code,
        })),
        overrides,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/school-info', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolRes = await db.query<{
        id: string;
        code: string;
        name: string;
        region: string;
        zone: string;
        woreda: string;
        motto: string;
        mission: string;
        vision: string;
        phone: string;
        email: string;
        address: string;
        established_year: number;
        principal_name: string;
      }>(
        `SELECT id, code, name, region, zone, woreda, motto, mission, vision,
                phone, email, address, established_year, principal_name
         FROM schools LIMIT 1`
      );
      const school = schoolRes.rows[0];
      if (!school) {
        res.status(404).json({ error: 'School profile not initialized' });
        return;
      }

      const [gradesRes, annRes, statsRes, deptsRes] = await Promise.all([
        db.query(
          `SELECT id, level, name, stream, sections_count
           FROM grades WHERE school_id = $1 ORDER BY level, stream`,
          [school.id]
        ),
        db.query(
          `SELECT id, title, body, audience, priority, published_at
           FROM announcements
           WHERE school_id = $1 AND status = 'PUBLISHED' AND audience IN ('ALL_SCHOOL', 'PARENTS', 'STUDENTS')
           ORDER BY published_at DESC NULLS LAST, created_at DESC LIMIT 6`,
          [school.id]
        ),
        db.query<{ students: string; teachers: string; sections: string; departments: string }>(
          `SELECT
             (SELECT COUNT(*) FROM students WHERE school_id = $1 AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN'))::text AS students,
             (SELECT COUNT(*) FROM teachers_staff WHERE school_id = $1 AND staff_category = 'TEACHER' AND status = 'ACTIVE')::text AS teachers,
             (SELECT COUNT(*) FROM sections WHERE school_id = $1)::text AS sections,
             (SELECT COUNT(*) FROM departments WHERE school_id = $1)::text AS departments`,
          [school.id]
        ),
        db.query(
          `SELECT code, name, head_name FROM departments WHERE school_id = $1 ORDER BY name`,
          [school.id]
        ),
      ]);

      const reqLang = resolveRequestLang(req);
      res.json({
        school: {
          ...school,
          academicYear: '2018 E.C.',
          admissionsOpenFor: '2019 E.C.',
          ethiopianDateToday: gregorianToEthiopian(new Date(), reqLang).formattedLocalized,
          stats: statsRes.rows[0],
        },
        grades: gradesRes.rows,
        announcements: annRes.rows,
        departments: deptsRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/contact', async (req, res, next) => {
    try {
      const contactSchema = z.object({
        senderName: z.string().trim().min(3).max(160),
        senderEmail: z.string().trim().email().max(160),
        senderPhone: z.string().trim().max(40).optional().default(''),
        subject: z.string().trim().min(4).max(180),
        message: z.string().trim().min(10).max(2000),
      });
      const parsed = contactSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid contact inquiry fields', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const schoolRes = await db.query<{ id: string }>(`SELECT id FROM schools LIMIT 1`);
      const schoolId = schoolRes.rows[0]?.id;
      if (!schoolId) {
        res.status(404).json({ error: 'School not initialized' });
        return;
      }
      const d = parsed.data;
      const ticketCode = `INQ-${new Date().getUTCFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const ins = await db.query<{ id: string; ticket_code: string }>(
        `INSERT INTO contact_inquiries (school_id, ticket_code, sender_name, sender_email, sender_phone, subject, message)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, ticket_code`,
        [schoolId, ticketCode, d.senderName, d.senderEmail, d.senderPhone, d.subject, d.message]
      );
      res.status(201).json({ ok: true, ticketCode: ins.rows[0]!.ticket_code });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admissions/apply', async (req, res, next) => {
    try {
      const parsed = publicAdmissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid admission application fields', issues: parsed.error.issues });
        return;
      }
      const db = await dbProvider();
      const meta = getClientMeta(req);
      const data = parsed.data;

      const gradeRes = await db.query<{ id: string; school_id: string; name: string }>(
        `SELECT id, school_id, name FROM grades WHERE id = $1`,
        [data.applyingGradeId]
      );
      const grade = gradeRes.rows[0];
      if (!grade) {
        res.status(400).json({ error: 'Selected applying grade was not found' });
        return;
      }

      const appCode = `APP-2019-${String(Math.floor(1000 + Math.random() * 9000))}-${Date.now().toString().slice(-3)}`;
      const ins = await db.query<{ id: string; application_code: string; status: string; submitted_at: string }>(
        `INSERT INTO admission_applications (
           school_id, application_code, academic_year, applicant_full_name, gender, dob,
           applying_grade_id, preferred_stream, shift_preference, medium, previous_school,
           previous_avg_score, fayda_id_masked, address, guardian_name, guardian_phone,
           guardian_email, guardian_relationship, documents_summary, status
         ) VALUES (
           $1, $2, '2019 E.C.', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, 'SUBMITTED'
         ) RETURNING id, application_code, status, submitted_at`,
        [
          grade.school_id,
          appCode,
          data.applicantFullName,
          data.gender,
          data.dob,
          data.applyingGradeId,
          data.preferredStream,
          data.shiftPreference,
          data.medium,
          data.previousSchool,
          data.previousAvgScore ?? null,
          data.faydaIdMasked ?? null,
          data.address,
          data.guardianName,
          data.guardianPhone,
          data.guardianEmail || null,
          data.guardianRelationship,
          JSON.stringify(
            data.documents && data.documents.length > 0
              ? data.documents
              : [{ name: 'Online_Application_Declaration.pdf', verified: false }]
          ),
        ]
      );

      await appendAuditLog(db, {
        schoolId: grade.school_id,
        actorId: null,
        actorUsername: 'public.applicant',
        actorRole: 'PUBLIC',
        action: 'PUBLIC_ADMISSION_SUBMITTED',
        resourceType: 'admission_applications',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'PUBLIC',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { applicationCode: appCode, gradeName: grade.name },
      });

      res.status(201).json({
        ok: true,
        applicationCode: ins.rows[0]!.application_code,
        status: ins.rows[0]!.status,
        submittedAt: ins.rows[0]!.submitted_at,
        applyingGrade: grade.name,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admissions/status/:code', async (req, res, next) => {
    try {
      const code = String(req.params.code || '').trim().toUpperCase();
      if (!code || code.length < 6) {
        res.status(400).json({ error: 'Valid application tracking code is required' });
        return;
      }
      const db = await dbProvider();
      const rowRes = await db.query<{
        application_code: string;
        applicant_full_name: string;
        status: string;
        preferred_stream: string;
        submitted_at: string;
        reviewed_at: string | null;
        review_notes: string | null;
        grade_name: string;
        section_name: string | null;
      }>(
        `SELECT a.application_code, a.applicant_full_name, a.status, a.preferred_stream,
                a.submitted_at, a.reviewed_at, a.review_notes,
                g.name AS grade_name, sec.name AS section_name
         FROM admission_applications a
         JOIN grades g ON g.id = a.applying_grade_id
         LEFT JOIN sections sec ON sec.id = a.assigned_section_id
         WHERE UPPER(a.application_code) = $1
         LIMIT 1`,
        [code]
      );
      const row = rowRes.rows[0];
      if (!row) {
        res.status(404).json({ error: 'Application tracking code not found' });
        return;
      }
      // Redact full personal details on unauthenticated public lookup
      const parts = row.applicant_full_name.split(/\s+/);
      const maskedName = parts.map((p, idx) => (idx === 0 ? p : `${p[0] ?? ''}***`)).join(' ');
      res.json({
        applicationCode: row.application_code,
        applicantMasked: maskedName,
        applyingGrade: row.grade_name,
        preferredStream: row.preferred_stream,
        assignedSection: row.section_name,
        status: row.status,
        submittedAt: row.submitted_at,
        reviewedAt: row.reviewed_at,
        reviewNotes: row.review_notes,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createRegistrarRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  router.get('/overview', requirePermission('student_records.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;

      const [countsRes, gradesRes, sectionsRes, appsSummaryRes] = await Promise.all([
        db.query(
          `SELECT
             COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN'))::int AS active_students,
             COUNT(*) FILTER (WHERE enrollment_status = 'NEW_ADMISSION')::int AS new_admissions,
             COUNT(*) FILTER (WHERE enrollment_status = 'TRANSFERRED_IN')::int AS transferred_in,
             COUNT(*) FILTER (WHERE enrollment_status = 'TRANSFERRED_OUT')::int AS transferred_out,
             COUNT(*) FILTER (WHERE enrollment_status = 'GRADUATED')::int AS graduated
           FROM students WHERE school_id = $1`,
          [schoolId]
        ),
        db.query(`SELECT id, level, name, stream FROM grades WHERE school_id = $1 ORDER BY level, stream`, [schoolId]),
        db.query(
          `SELECT sec.id, sec.name, sec.grade_id, g.name AS grade_name, sec.capacity, sec.enrolled_count,
                  sec.male_count, sec.female_count, COALESCE(ts.full_name, 'Unassigned') AS homeroom_teacher
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff ts ON ts.id = sec.homeroom_teacher_id
           WHERE sec.school_id = $1
           ORDER BY g.level, sec.name`,
          [schoolId]
        ),
        db.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'SUBMITTED')::int AS submitted,
             COUNT(*) FILTER (WHERE status = 'UNDER_REVIEW')::int AS under_review,
             COUNT(*) FILTER (WHERE status = 'WAITLISTED')::int AS waitlisted,
             COUNT(*) FILTER (WHERE status IN ('ADMITTED', 'ENROLLED'))::int AS enrolled
           FROM admission_applications WHERE school_id = $1`,
          [schoolId]
        ),
      ]);

      res.json({
        studentSummary: countsRes.rows[0],
        applicationSummary: appsSummaryRes.rows[0],
        grades: gradesRes.rows,
        sections: sectionsRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/applications', requirePermission('registrar.admissions.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const params: unknown[] = [req.auth!.schoolId];
      let filter = '';
      if (status) {
        params.push(status);
        filter = ` AND a.status = $2`;
      }
      const rows = await db.query(
        `SELECT a.*, g.name AS grade_name, sec.name AS section_name
         FROM admission_applications a
         JOIN grades g ON g.id = a.applying_grade_id
         LEFT JOIN sections sec ON sec.id = a.assigned_section_id
         WHERE a.school_id = $1${filter}
         ORDER BY a.submitted_at DESC`,
        params
      );
      res.json({ applications: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/applications/:id/decision', requirePermission('registrar.admissions.manage'), async (req, res, next) => {
    try {
      const parsed = applicationDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid admission decision payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { decision, sectionId, reviewNotes } = parsed.data;

      const appRes = await db.query<{
        id: string;
        application_code: string;
        applicant_full_name: string;
        gender: string;
        dob: string;
        applying_grade_id: string;
        shift_preference: string;
        medium: string;
        previous_school: string | null;
        fayda_id_masked: string | null;
        address: string;
        guardian_name: string;
        guardian_phone: string;
        status: string;
      }>(`SELECT * FROM admission_applications WHERE id = $1 AND school_id = $2`, [req.params.id, auth.schoolId]);
      const appRow = appRes.rows[0];
      if (!appRow) {
        res.status(404).json({ error: 'Admission application not found' });
        return;
      }
      if (appRow.status === 'ENROLLED') {
        res.status(400).json({ error: 'Application has already been enrolled into SIS' });
        return;
      }

      if (decision === 'ADMIT_AND_ENROLL') {
        if (!sectionId) {
          res.status(400).json({ error: 'Target sectionId is required to admit and enroll a student' });
          return;
        }
        const secCheck = await db.query<{ id: string; grade_id: string; name: string }>(
          `SELECT id, grade_id, name FROM sections WHERE id = $1 AND school_id = $2`,
          [sectionId, auth.schoolId]
        );
        const sec = secCheck.rows[0];
        if (!sec) {
          res.status(404).json({ error: 'Assigned section not found' });
          return;
        }

        const result = await db.withTransaction(async (tx) => {
          const stuCode = `AMHS-STU-${Date.now().toString().slice(-7)}`;
          const stuIns = await tx.query<{ id: string; student_code: string }>(
            `INSERT INTO students (
               school_id, student_code, full_name, gender, grade_id, section_id,
               enrollment_status, academic_year, attendance_rate, gpa_avg,
               at_academic_risk, support_required, conduct_status, admission_date,
               guardian_name, guardian_phone, dob, address, previous_school,
               fayda_id_masked, shift_type, medium
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               'NEW_ADMISSION', '2018 E.C.', 100.00, 75.00,
               false, false, 'GOOD_STANDING', CURRENT_DATE,
               $7, $8, $9, $10, $11, $12, $13, $14
             ) RETURNING id, student_code`,
            [
              auth.schoolId,
              stuCode,
              appRow.applicant_full_name,
              appRow.gender,
              sec.grade_id,
              sec.id,
              appRow.guardian_name,
              appRow.guardian_phone,
              appRow.dob,
              appRow.address,
              appRow.previous_school,
              appRow.fayda_id_masked,
              appRow.shift_preference,
              appRow.medium,
            ]
          );
          const createdStu = stuIns.rows[0]!;

          await tx.query(
            `UPDATE admission_applications
             SET status = 'ENROLLED', assigned_section_id = $1, created_student_id = $2,
                 reviewed_by = $3, review_notes = $4, reviewed_at = NOW()
             WHERE id = $5`,
            [sec.id, createdStu.id, auth.userId, reviewNotes, appRow.id]
          );

          await syncSectionCounts(tx, auth.schoolId);

          // Automatically generate initial Semester registration/tuition invoice if active fee exists
          const feeRes = await tx.query<{ id: string; amount_etb: string }>(
            `SELECT id, amount_etb FROM fee_structures
             WHERE school_id = $1 AND is_active = true AND fee_category = 'TUITION'
             ORDER BY created_at ASC LIMIT 1`,
            [auth.schoolId]
          );
          if (feeRes.rows[0]) {
            const fee = feeRes.rows[0];
            const dueDt = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
            await tx.query(
              `INSERT INTO student_fee_invoices (
                 school_id, invoice_number, student_id, fee_structure_id, academic_year,
                 term_label, gross_amount_etb, discount_etb, paid_amount_etb,
                 due_date, ethiopian_due_date, status, created_by
               ) VALUES ($1, $2, $3, $4, '2018 E.C.', 'Semester 2', $5, 0, 0, $6, $7, 'UNPAID', $8)`,
              [
                auth.schoolId,
                `INV-ADM-${createdStu.student_code.slice(-6)}`,
                createdStu.id,
                fee.id,
                Number(fee.amount_etb),
                dueDt,
                gregorianToEthiopian(dueDt).formatted,
                auth.userId,
              ]
            );
          }

          return { studentId: createdStu.id, studentCode: createdStu.student_code, sectionName: sec.name };
        });

        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'ADMISSION_ENROLLED',
          resourceType: 'admission_applications',
          resourceId: appRow.id,
          outcome: 'SUCCESS',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { applicationCode: appRow.application_code, ...result },
        });

        res.json({ ok: true, status: 'ENROLLED', ...result });
        return;
      }

      await db.query(
        `UPDATE admission_applications
         SET status = $1, reviewed_by = $2, review_notes = $3, reviewed_at = NOW()
         WHERE id = $4`,
        [decision, auth.userId, reviewNotes, appRow.id]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: `ADMISSION_${decision}`,
        resourceType: 'admission_applications',
        resourceId: appRow.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { applicationCode: appRow.application_code, reviewNotes },
      });

      res.json({ ok: true, status: decision });
    } catch (err) {
      next(err);
    }
  });

  router.get('/students', requirePermission('student_records.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';

      const params: unknown[] = [req.auth!.schoolId];
      let where = 'WHERE s.school_id = $1';
      if (status) {
        params.push(status);
        where += ` AND s.enrollment_status = $${params.length}`;
      }
      if (sectionId) {
        params.push(sectionId);
        where += ` AND s.section_id = $${params.length}`;
      }
      if (search) {
        params.push(`%${search}%`);
        where += ` AND (s.full_name ILIKE $${params.length} OR s.student_code ILIKE $${params.length} OR s.guardian_name ILIKE $${params.length})`;
      }

      const rows = await db.query(
        `SELECT s.id, s.student_code, s.full_name, s.gender, s.dob, s.grade_id, g.name AS grade_name,
                s.section_id, sec.name AS section_name, s.enrollment_status, s.academic_year,
                s.attendance_rate, s.gpa_avg, s.conduct_status, s.shift_type, s.medium,
                s.fayda_id_masked, s.guardian_name, s.guardian_phone, s.sibling_discount_pct
         FROM students s
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         ${where}
         ORDER BY g.level, sec.name, s.full_name
         LIMIT 200`,
        params
      );
      res.json({ students: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/students', requirePermission('registrar.students.manage'), async (req, res, next) => {
    try {
      const parsed = createStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid student enrollment data', issues: parsed.error.issues });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const d = parsed.data;

      const secCheck = await db.query<{ id: string }>(
        `SELECT id FROM sections WHERE id = $1 AND grade_id = $2 AND school_id = $3`,
        [d.sectionId, d.gradeId, auth.schoolId]
      );
      if (!secCheck.rows[0]) {
        res.status(400).json({ error: 'Section does not belong to selected grade/school' });
        return;
      }

      const code = `AMHS-STU-${Date.now().toString().slice(-7)}`;
      const created = await db.withTransaction(async (tx) => {
        const ins = await tx.query<{ id: string; student_code: string }>(
          `INSERT INTO students (
             school_id, student_code, full_name, gender, grade_id, section_id,
             enrollment_status, academic_year, attendance_rate, gpa_avg,
             at_academic_risk, support_required, conduct_status, admission_date,
             guardian_name, guardian_phone, dob, address, previous_school,
             fayda_id_masked, shift_type, medium, sibling_discount_pct
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, '2018 E.C.', 100.00, 75.00,
             false, false, 'GOOD_STANDING', CURRENT_DATE,
             $8, $9, $10, $11, $12, $13, $14, $15, $16
           ) RETURNING id, student_code`,
          [
            auth.schoolId,
            code,
            d.fullName,
            d.gender,
            d.gradeId,
            d.sectionId,
            d.enrollmentStatus,
            d.guardianName,
            d.guardianPhone,
            d.dob ?? null,
            d.address ?? null,
            d.previousSchool ?? null,
            d.faydaIdMasked ?? null,
            d.shiftType,
            d.medium,
            d.siblingDiscountPct,
          ]
        );
        await syncSectionCounts(tx, auth.schoolId);
        return ins.rows[0]!;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'REGISTRAR_STUDENT_CREATED',
        resourceType: 'students',
        resourceId: created.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { studentCode: created.student_code, fullName: d.fullName },
      });

      res.status(201).json({ ok: true, student: created });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/students/:id', requirePermission('registrar.students.manage'), async (req, res, next) => {
    try {
      const parsed = updateStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid student update payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const d = parsed.data;

      const existing = await db.query<{ id: string; student_code: string }>(
        `SELECT id, student_code FROM students WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      if (!existing.rows[0]) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      if (d.sectionId) {
        const secCheck = await db.query<{ grade_id: string }>(
          `SELECT grade_id FROM sections WHERE id = $1 AND school_id = $2`,
          [d.sectionId, auth.schoolId]
        );
        if (!secCheck.rows[0]) {
          res.status(400).json({ error: 'Target section not found' });
          return;
        }
        if (!d.gradeId) d.gradeId = secCheck.rows[0].grade_id;
      }

      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE students
           SET full_name = COALESCE($1, full_name),
               grade_id = COALESCE($2, grade_id),
               section_id = COALESCE($3, section_id),
               enrollment_status = COALESCE($4, enrollment_status),
               shift_type = COALESCE($5, shift_type),
               medium = COALESCE($6, medium),
               conduct_status = COALESCE($7, conduct_status),
               guardian_name = COALESCE($8, guardian_name),
               guardian_phone = COALESCE($9, guardian_phone),
               sibling_discount_pct = COALESCE($10, sibling_discount_pct)
           WHERE id = $11 AND school_id = $12`,
          [
            d.fullName ?? null,
            d.gradeId ?? null,
            d.sectionId ?? null,
            d.enrollmentStatus ?? null,
            d.shiftType ?? null,
            d.medium ?? null,
            d.conductStatus ?? null,
            d.guardianName ?? null,
            d.guardianPhone ?? null,
            d.siblingDiscountPct ?? null,
            req.params.id,
            auth.schoolId,
          ]
        );
        await syncSectionCounts(tx, auth.schoolId);
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'REGISTRAR_STUDENT_UPDATED',
        resourceType: 'students',
        resourceId: existing.rows[0].id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { studentCode: existing.rows[0].student_code, updates: Object.keys(d) },
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/promote', requirePermission('registrar.promote'), async (req, res, next) => {
    try {
      const parsed = promoteCohortSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid cohort promotion payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { fromSectionId, targetSectionId, targetAcademicYear, graduate, studentIds } = parsed.data;

      if (!graduate && !targetSectionId) {
        res.status(400).json({ error: 'targetSectionId is required when promoting to next grade' });
        return;
      }

      let resolvedGradeId = parsed.data.targetGradeId ?? null;
      if (!graduate && targetSectionId) {
        const targetSec = await db.query<{ grade_id: string }>(
          `SELECT grade_id FROM sections WHERE id = $1 AND school_id = $2`,
          [targetSectionId, auth.schoolId]
        );
        if (!targetSec.rows[0]) {
          res.status(404).json({ error: 'Target section not found' });
          return;
        }
        resolvedGradeId = targetSec.rows[0].grade_id;
      }

      const promotedCount = await db.withTransaction(async (tx) => {
        const params: unknown[] = [auth.schoolId, fromSectionId];
        let idFilter = '';
        if (studentIds && studentIds.length > 0) {
          params.push(studentIds);
          idFilter = ` AND id = ANY($3::uuid[])`;
        }

        const updated = graduate
          ? await tx.query<{ id: string }>(
              `UPDATE students
               SET enrollment_status = 'GRADUATED', academic_year = $${params.length + 1}
               WHERE school_id = $1 AND section_id = $2 AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')${idFilter}
               RETURNING id`,
              [...params, targetAcademicYear]
            )
          : await tx.query<{ id: string }>(
              `UPDATE students
               SET grade_id = $${params.length + 1}, section_id = $${params.length + 2},
                   enrollment_status = 'ENROLLED', academic_year = $${params.length + 3}
               WHERE school_id = $1 AND section_id = $2 AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')${idFilter}
               RETURNING id`,
              [...params, resolvedGradeId, targetSectionId, targetAcademicYear]
            );

        await syncSectionCounts(tx, auth.schoolId);
        return updated.rows.length;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: graduate ? 'REGISTRAR_COHORT_GRADUATED' : 'REGISTRAR_COHORT_PROMOTED',
        resourceType: 'sections',
        resourceId: fromSectionId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { promotedCount, targetAcademicYear, targetSectionId: targetSectionId ?? null },
      });

      res.json({ ok: true, promotedCount, graduate, targetAcademicYear });
    } catch (err) {
      next(err);
    }
  });

  // Official CR80-style Printable PDF ID Card & Transfer/Enrollment Certificate with QR verification
  router.get('/students/:id/id-card.pdf', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const allowed = await canAccessStudentRecord(db, auth, req.params.id, req, 'student ID card');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to generate ID card for this student' });
        return;
      }

      const stuRes = await db.query<{
        id: string;
        student_code: string;
        full_name: string;
        gender: string;
        grade_name: string;
        section_name: string;
        academic_year: string;
        shift_type: string;
        guardian_name: string;
        guardian_phone: string;
      }>(
        `SELECT s.id, s.student_code, s.full_name, s.gender, g.name AS grade_name, sec.name AS section_name,
                s.academic_year, COALESCE(s.shift_type, 'REGULAR_FULL_DAY') AS shift_type,
                s.guardian_name, s.guardian_phone
         FROM students s
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         WHERE s.id = $1 AND s.school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const stu = stuRes.rows[0];
      if (!stu) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      const verifyCode = generateVerificationCode(`ID-${stu.student_code.slice(-4)}`);
      const qrPng = await QRCode.toBuffer(`AMHSMS|ID|${stu.student_code}|${stu.academic_year}|${verifyCode}`, {
        width: 110,
        margin: 1,
      });
      const reqLang = resolveRequestLang(req);
      const pdfLabels = getPdfLabels(reqLang);
      const ts = formatAddisAbabaTimestamp(new Date(), reqLang);

      const pdf = await renderPdfBuffer((doc) => {
        configureEthiopicPdfDocument(doc);
        doc.rect(40, 40, 320, 200).lineWidth(1.5).strokeColor('#312e81').stroke();
        doc.rect(40, 40, 320, 42).fill('#312e81');
        doc.fillColor('#ffffff').fontSize(11).text(pdfLabels.schoolTitle, 52, 50);
        doc.fontSize(8).text(pdfLabels.idCardSubtitle, 52, 65);

        doc.fillColor('#0f172a').fontSize(11).text(stu.full_name, 52, 95);
        doc.fontSize(9).fillColor('#334155');
        doc.text(`${pdfLabels.studentIdLabel}: ${stu.student_code}`, 52, 114);
        doc.text(`${pdfLabels.gradeSectionLabel}: ${stu.grade_name} • ${stu.section_name}`, 52, 129);
        doc.text(`${pdfLabels.academicYear}: ${stu.academic_year} (${stu.shift_type})`, 52, 144);
        doc.text(`${pdfLabels.guardianLabel}: ${stu.guardian_name}`, 52, 159);
        doc.text(`${pdfLabels.emergencyPhoneLabel}: ${stu.guardian_phone}`, 52, 174);
        doc.fontSize(7).fillColor('#64748b').text(`${pdfLabels.issuedLabel}: ${ts.ethiopian} | Ref: ${verifyCode}`, 52, 215);

        doc.image(qrPng, 265, 112, { width: 82 });
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stu.student_code}_ID_Card.pdf"`);
      res.send(pdf);
    } catch (err) {
      next(err);
    }
  });

  router.get('/students/:id/certificate.pdf', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const allowed = await canAccessStudentRecord(db, auth, req.params.id, req, 'official certificate');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to download certificate for this student' });
        return;
      }

      const stuRes = await db.query<{
        student_code: string;
        full_name: string;
        grade_name: string;
        section_name: string;
        enrollment_status: string;
        academic_year: string;
        gpa_avg: string;
        attendance_rate: string;
        conduct_status: string;
      }>(
        `SELECT s.student_code, s.full_name, g.name AS grade_name, sec.name AS section_name,
                s.enrollment_status, s.academic_year, s.gpa_avg, s.attendance_rate, s.conduct_status
         FROM students s
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         WHERE s.id = $1 AND s.school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const stu = stuRes.rows[0];
      if (!stu) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      const verifyCode = generateVerificationCode(`CERT-${stu.student_code.slice(-4)}`);
      const qrPng = await QRCode.toBuffer(`AMHSMS|CERT|${stu.student_code}|${stu.enrollment_status}|${verifyCode}`, {
        width: 110,
        margin: 1,
      });
      const reqLang = resolveRequestLang(req);
      const pdfLabels = getPdfLabels(reqLang);
      const ts = formatAddisAbabaTimestamp(new Date(), reqLang);

      const pdf = await renderPdfBuffer((doc) => {
        configureEthiopicPdfDocument(doc);
        doc.rect(32, 32, 530, 760).lineWidth(2).strokeColor('#1e1b4b').stroke();
        doc.fontSize(17).fillColor('#1e1b4b').text(pdfLabels.schoolTitle, { align: 'center' });
        doc.fontSize(11).fillColor('#475569').text(pdfLabels.ministrySubtitle, { align: 'center' });
        doc.moveDown(1.5);
        doc.fontSize(14).fillColor('#0f172a').text(pdfLabels.certificateTitle, { align: 'center' });
        doc.moveDown(1.5);
        doc.fontSize(11).text(
          `${pdfLabels.certBodyPrefix} ${stu.full_name} (${pdfLabels.studentIdLabel}: ${stu.student_code}) — ${stu.academic_year} — ${stu.grade_name} (${stu.section_name}).`
        );
        doc.moveDown();
        doc.text(`${pdfLabels.certEnrollmentStatus}: ${stu.enrollment_status}`);
        doc.text(`${pdfLabels.certGpa}: ${stu.gpa_avg}%`);
        doc.text(`${pdfLabels.certAttendance}: ${stu.attendance_rate}%`);
        doc.text(`${pdfLabels.certConduct}: ${stu.conduct_status}`);
        doc.moveDown(2);
        doc.text(`${pdfLabels.issuedLabel} (E.C.): ${ts.ethiopian} (${ts.gregorian})`);
        doc.text(`${pdfLabels.verificationCode}: ${verifyCode}`);
        doc.moveDown(2);
        doc.image(qrPng, 430, 560, { width: 100 });
        doc.text(pdfLabels.registrarSeal, 60, 620);
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stu.student_code}_Certificate.pdf"`);
      res.send(pdf);
    } catch (err) {
      next(err);
    }
  });

  // Alumni directory & recording
  router.get('/alumni', requirePermission('student_records.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT * FROM alumni_records WHERE school_id = $1 ORDER BY graduation_year_ec DESC, full_name ASC`,
        [req.auth!.schoolId]
      );
      res.json({ alumni: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/alumni', requirePermission('registrar.promote'), async (req, res, next) => {
    try {
      const schema = z.object({
        studentCode: z.string().trim().min(3).max(40),
        fullName: z.string().trim().min(3).max(160),
        graduationYearEc: z.string().trim().min(4).max(24),
        stream: z.string().trim().min(3).max(40),
        destination: z.string().trim().max(180).optional().default('University / Career Track'),
        contactInfo: z.string().trim().max(160).optional().default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid alumni record' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const stu = await db.query<{ id: string }>(
        `SELECT id FROM students WHERE school_id = $1 AND student_code = $2`,
        [req.auth!.schoolId, d.studentCode]
      );
      const created = await db.query(
        `INSERT INTO alumni_records (school_id, student_id, student_code, full_name, graduation_year_ec, stream, destination, contact_info, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (school_id, student_code) DO UPDATE SET destination = EXCLUDED.destination, contact_info = EXCLUDED.contact_info
         RETURNING *`,
        [req.auth!.schoolId, stu.rows[0]?.id ?? null, d.studentCode, d.fullName, d.graduationYearEc, d.stream, d.destination, d.contactInfo, req.auth!.userId]
      );
      res.status(201).json({ alumni: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
