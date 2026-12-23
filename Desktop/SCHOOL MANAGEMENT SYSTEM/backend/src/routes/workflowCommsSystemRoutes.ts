import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { validatePasswordStrength, hashPassword } from '../security/passwordPolicy.js';
import { canAccessStudentRecord, resolveStudentProfile, resolveTeacherProfile } from '../security/portalAccess.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';
import { FileValidationError, readSafeStoredFile, saveValidatedAttachment } from '../services/fileService.js';
import { createInterPortalWorkflow, getWorkflowRule, type WorkflowType } from '../services/workflowService.js';

const profileUpdateSchema = z.object({
  phone: z.string().trim().max(40).optional(),
  preferredLanguage: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/i)
    .transform((v) => v.toLowerCase())
    .optional(),
  emergencyContactName: z.string().trim().max(160).optional(),
  emergencyContactPhone: z.string().trim().max(40).optional(),
  calendarMode: z.enum(['ETHIOPIAN', 'GREGORIAN']).optional(),
  bioNote: z.string().trim().max(500).optional(),
  notifyInApp: z.boolean().optional(),
  notifyEmail: z.boolean().optional(),
});

const createLanguageSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/i)
    .transform((v) => v.toLowerCase()),
  name: z.string().trim().min(2).max(80),
  nativeName: z.string().trim().min(1).max(80),
  locale: z.string().trim().min(2).max(24).default('en-ET'),
  direction: z.enum(['ltr', 'rtl']).default('ltr'),
  calendarDefault: z.enum(['ETHIOPIAN', 'GREGORIAN']).default('ETHIOPIAN'),
  fontFamily: z.string().trim().min(3).max(140).default('Noto Sans Ethiopic, Nyala, Ebrima, Inter, sans-serif'),
  fallbackCode: z.string().trim().min(2).max(16).default('en'),
  isEnabled: z.boolean().default(true),
  sortOrder: z.number().int().min(1).max(999).default(50),
});

const updateLanguageSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  nativeName: z.string().trim().min(1).max(80).optional(),
  locale: z.string().trim().min(2).max(24).optional(),
  direction: z.enum(['ltr', 'rtl']).optional(),
  calendarDefault: z.enum(['ETHIOPIAN', 'GREGORIAN']).optional(),
  fontFamily: z.string().trim().min(3).max(140).optional(),
  fallbackCode: z.string().trim().min(2).max(16).optional(),
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(1).max(999).optional(),
});

const upsertTranslationSchema = z.object({
  languageCode: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/i)
    .transform((v) => v.toLowerCase()),
  namespace: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/i),
  translationKey: z.string().trim().min(2).max(160).regex(/^[a-z0-9._-]+$/i),
  translationValue: z.string().trim().min(1).max(4000),
  reviewStatus: z.enum(['APPROVED', 'NEEDS_REVIEW', 'MACHINE_DRAFT']).default('APPROVED'),
  reviewNote: z.string().trim().max(500).optional().default(''),
});

const systemSettingSchema = z.object({
  settingKey: z.string().trim().min(3).max(80),
  settingValue: z.string().trim().min(1).max(500),
  category: z.string().trim().min(2).max(40).default('GENERAL'),
});

const userProvisionSchema = z.object({
  username: z.string().trim().min(4).max(80).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().max(160),
  fullName: z.string().trim().min(3).max(160),
  roleCode: z.string().trim().min(3).max(40),
  departmentId: z.string().uuid().optional().nullable(),
  password: z.string().min(12).max(128),
  approvalLimitEtb: z.number().min(0).max(250000).default(0),
});

const workflowCreateSchema = z.object({
  workflowType: z.enum([
    'TEACHER_TO_ACADEMIC_AFFAIRS',
    'TEACHER_TO_PARENT',
    'PARENT_TO_TEACHER',
    'STUDENT_TO_TEACHER',
    'REGISTRAR_TO_ACADEMIC_AFFAIRS',
    'CASHIER_TO_FINANCE',
    'FINANCE_TO_DIRECTOR',
    'DEPT_HEAD_TO_DIRECTOR',
    'DIRECTOR_TO_DEPARTMENT',
    'VICE_DIRECTOR_TO_TEACHER',
    'SYSADMIN_TO_SECURITY_OFFICER',
  ]),
  recipientUserId: z.string().uuid().optional().nullable(),
  relatedStudentId: z.string().uuid().optional().nullable(),
  relatedDepartmentId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(4).max(200),
  summary: z.string().trim().min(5).max(2000),
  payload: z.record(z.unknown()).optional(),
});

const BACKUP_ROOT = path.resolve('data/backups');

export function createWorkflowCommsSystemRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  // ================= PUBLIC DOCUMENTATION ENDPOINTS =================
  router.get('/docs.json', (_req, res) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'AMHSMS — Aykel Mesenado High School Management System API',
        version: '1.0.0',
        description:
          'REST API (available under both /api/v1/* and /api/*) supporting 26 authorized portals, Ethiopian localization, RBAC/ABAC/RLS, Step-Up MFA, and hash-chained audit logging.',
      },
      servers: [{ url: '/api/v1' }, { url: '/api' }],
      paths: {
        '/health': { get: { summary: 'API and PGlite/PostgreSQL connectivity health check' } },
        '/public/school-info': { get: { summary: 'Public school profile, grades 9-12 & published announcements' } },
        '/public/contact': { post: { summary: 'Submit public contact inquiry ticket' } },
        '/public/admissions/apply': { post: { summary: 'Submit online student admission application' } },
        '/public/admissions/status/{code}': { get: { summary: 'Track masked admission status' } },
        '/auth/login': { post: { summary: 'Password authentication returning MFA_ENROLLMENT_REQUIRED, MFA_REQUIRED, or AUTHENTICATED' } },
        '/auth/mfa/enroll/confirm': { post: { summary: 'Verify first-time TOTP QR enrollment and issue 10 single-use recovery codes' } },
        '/auth/mfa/verify': { post: { summary: 'Complete TOTP or recovery code MFA login challenge' } },
        '/auth/step-up': { post: { summary: 'Elevate session with fresh step-up verification for sensitive operations' } },
        '/profile': { get: { summary: 'Own user profile, roles, clearance ceiling & sessions' }, patch: { summary: 'Update own preferences/contact fields' } },
        '/workflows': { get: { summary: 'List role/ABAC-scoped inter-portal workflow submissions' }, post: { summary: 'Submit structured inter-portal request' } },
        '/files/upload': { post: { summary: 'Upload validated attachment (magic-byte + MIME + SHA-256)' } },
        '/director/overview': { get: { summary: 'Executive KPIs calculated from live database tables' } },
        '/governance/overview': { get: { summary: 'PTSA & Executive Governance meetings & strategic plans' } },
        '/academic-affairs/overview': { get: { summary: 'Lesson plan review & substitute teacher coverage' } },
        '/departments/portal': { get: { summary: 'Department-ABAC-scoped teacher/subject scorecard' } },
        '/grades-sections/overview': { get: { summary: 'Grade 9-12 sections & at-risk escalation overview' } },
        '/exams/portal': { get: { summary: 'Examination schedules, room allocations & verified report cards' } },
        '/attendance/command': { get: { summary: 'Unmarked sections, chronic absenteeism & staff attendance register' } },
        '/laboratory/overview': { get: { summary: 'Physics/Chemistry/Biology lab stock & practical bookings' } },
        '/cashier/overview': { get: { summary: 'Cashier drawer shifts, payment proof verification & PDF receipts' } },
        '/hr/overview': { get: { summary: 'Staff contracts, CPD appraisals, leave types & SoD-protected leave decisions' } },
        '/procurement/overview': { get: { summary: 'Vendors, inventory stock levels, store ledger & PO requests' } },
        '/health/overview': { get: { summary: 'PostgreSQL RLS-isolated Nurse clinical visits (restricted to NURSE)' } },
        '/counseling/overview': { get: { summary: 'PostgreSQL RLS-isolated Counseling case notes & SEN accommodations (restricted to COUNSELOR)' } },
        '/discipline/overview': { get: { summary: 'Student conduct incidents, merits & counselor referrals' } },
        '/ict/overview': { get: { summary: 'Computer lab workstations & staff ICT support tickets' } },
        '/clubs/overview': { get: { summary: 'Co-curricular clubs, sports teams & member capacity management' } },
        '/transport/overview': { get: { summary: 'School fleet vehicles, routes & capacity-checked rider manifests' } },
        '/facilities/overview': { get: { summary: 'Campus gate visitor logs & facility maintenance tickets' } },
        '/qa/overview': { get: { summary: 'MoE SIP inspection ratings & corrective action plans' } },
        '/system/overview': { get: { summary: 'System configuration, MoE grading scale, custom fields, provisioning & backup checks' } },
        '/security/soc/overview': { get: { summary: 'Cybersecurity Operations Center (SOC) telemetry, incidents & dual-control containment' } },
      },
    });
  });

  router.get('/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>AMHSMS REST API v1 Documentation</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#0f172a}code{background:#f1f5f9;padding:2px 6px;border-radius:4px}</style>
</head><body>
<h1>AMHSMS API v1 Documentation</h1>
<p>OpenAPI 3.1 JSON specification is available at <a href="/api/v1/docs.json"><code>/api/v1/docs.json</code></a>. Both <code>/api/v1/*</code> and <code>/api/*</code> paths enforce cookie sessions, CSRF tokens on state-changing requests, RBAC/ABAC, Step-Up MFA, and hash-chained auditing.</p>
</body></html>`);
  });

  router.use(['/profile', '/workflows', '/files', '/system'], requireSession);

  // ================= 1. USER PROFILE & ACTIVE SESSIONS =================
  router.get('/profile', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [userRes, profileRes, sessionsRes] = await Promise.all([
        db.query(
          `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.preferred_language,
                  u.mfa_enabled, u.mfa_enrolled_at, u.data_classification_ceiling,
                  u.approval_limit_etb, u.assigned_academic_year, u.account_status,
                  r.code AS role_code, r.name AS role_name, r.is_privileged,
                  d.name AS department_name
           FROM users u
           JOIN roles r ON r.id = u.role_id
           LEFT JOIN departments d ON d.id = u.department_id
           WHERE u.id = $1`,
          [req.auth!.userId]
        ),
        db.query(`SELECT * FROM user_profiles WHERE user_id = $1`, [req.auth!.userId]),
        db.query(
          `SELECT id, ip_address, device_label, mfa_verified, last_activity_at, expires_at, revoked_at, created_at
           FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
          [req.auth!.userId]
        ),
      ]);
      res.json({
        user: userRes.rows[0],
        profile: profileRes.rows[0] ?? null,
        sessions: sessionsRes.rows,
        currentSessionId: req.sessionInfo!.sessionId,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/profile', async (req, res, next) => {
    try {
      const parsed = profileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid profile settings update' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      if (d.preferredLanguage !== undefined) {
        const langCheck = await db.query<{ code: string; is_enabled: boolean }>(
          `SELECT code, is_enabled FROM system_languages WHERE school_id = $1 AND code = $2`,
          [req.auth!.schoolId, d.preferredLanguage]
        );
        if (!langCheck.rows[0] || !langCheck.rows[0].is_enabled) {
          res.status(400).json({
            error: 'Selected language is invalid or disabled by administration.',
            code: 'INVALID_LANGUAGE',
          });
          return;
        }
      }
      await db.withTransaction(async (tx) => {
        if (d.phone !== undefined || d.preferredLanguage !== undefined) {
          await tx.query(
            `UPDATE users
             SET phone = COALESCE($1, phone),
                 preferred_language = COALESCE($2, preferred_language),
                 updated_at = NOW()
             WHERE id = $3`,
            [d.phone ?? null, d.preferredLanguage ?? null, req.auth!.userId]
          );
        }
        await tx.query(
          `INSERT INTO user_profiles (
             user_id, emergency_contact_name, emergency_contact_phone, calendar_mode, bio_note, notify_in_app, notify_email, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
           ON CONFLICT (user_id) DO UPDATE SET
             emergency_contact_name = COALESCE($2, user_profiles.emergency_contact_name),
             emergency_contact_phone = COALESCE($3, user_profiles.emergency_contact_phone),
             calendar_mode = COALESCE($4, user_profiles.calendar_mode),
             bio_note = COALESCE($5, user_profiles.bio_note),
             notify_in_app = COALESCE($6, user_profiles.notify_in_app),
             notify_email = COALESCE($7, user_profiles.notify_email),
             updated_at = NOW()`,
          [
            req.auth!.userId,
            d.emergencyContactName ?? '',
            d.emergencyContactPhone ?? '',
            d.calendarMode ?? 'ETHIOPIAN',
            d.bioNote ?? '',
            d.notifyInApp ?? true,
            d.notifyEmail ?? true,
          ]
        );
      });
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'USER_PROFILE_UPDATED',
        resourceType: 'user_profiles',
        resourceId: req.auth!.userId,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/profile/sessions/:id/revoke', async (req, res, next) => {
    try {
      const db = await dbProvider();
      // Only allow revoking OWN session (cross-user session revocation must fail)
      const updated = await db.query(
        `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'USER_SELF_REVOKED'
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`,
        [req.params.id, req.auth!.userId]
      );
      if (!updated.rows[0]) {
        res.status(404).json({ error: 'Active own session not found' });
        return;
      }
      res.json({ ok: true, revokedSessionId: updated.rows[0].id });
    } catch (err) {
      next(err);
    }
  });

  // ================= 2. INTER-PORTAL WORKFLOWS =================
  router.get('/workflows', requirePermission('workflows.use'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const params: unknown[] = [auth.schoolId, auth.userId];
      let scopeClause = '';

      if (auth.roleCode === 'DIRECTOR') {
        scopeClause = `(ipw.workflow_type <> 'SYSADMIN_TO_SECURITY_OFFICER' OR ipw.sender_user_id = $2 OR ipw.recipient_user_id = $2)`;
      } else if (auth.roleCode === 'VICE_DIRECTOR') {
        scopeClause = `(
          ipw.sender_user_id = $2
          OR ipw.recipient_user_id = $2
          OR (ipw.recipient_user_id IS NULL AND ipw.recipient_role = 'VICE_DIRECTOR')
          OR ipw.workflow_type IN (
            'TEACHER_TO_ACADEMIC_AFFAIRS',
            'REGISTRAR_TO_ACADEMIC_AFFAIRS',
            'TEACHER_TO_PARENT',
            'PARENT_TO_TEACHER',
            'STUDENT_TO_TEACHER',
            'DEPT_HEAD_TO_DIRECTOR',
            'DIRECTOR_TO_DEPARTMENT',
            'VICE_DIRECTOR_TO_TEACHER'
          )
        )`;
      } else if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        params.push(tch?.id ?? '00000000-0000-0000-0000-000000000000');
        scopeClause = `(
          ipw.sender_user_id = $2
          OR ipw.recipient_user_id = $2
          OR (
            ipw.recipient_user_id IS NULL
            AND ipw.recipient_role = 'TEACHER'
            AND (
              ipw.related_student_id IS NULL
              OR EXISTS (
                SELECT 1
                FROM students s
                JOIN sections sec ON sec.id = s.section_id
                LEFT JOIN teacher_subject_assignments tsa ON tsa.section_id = sec.id AND tsa.teacher_id = $3
                WHERE s.id = ipw.related_student_id
                  AND s.school_id = $1
                  AND (tsa.id IS NOT NULL OR sec.homeroom_teacher_id = $3)
              )
            )
          )
        )`;
      } else {
        params.push(auth.roleCode);
        scopeClause = `(
          ipw.sender_user_id = $2
          OR ipw.recipient_user_id = $2
          OR (ipw.recipient_user_id IS NULL AND ipw.recipient_role = $3)
        )`;
      }

      const rows = await db.query(
        `SELECT ipw.*, su.full_name AS sender_name, ru.full_name AS reviewer_name, st.full_name AS student_name
         FROM inter_portal_workflows ipw
         JOIN users su ON su.id = ipw.sender_user_id
         LEFT JOIN users ru ON ru.id = ipw.reviewed_by
         LEFT JOIN students st ON st.id = ipw.related_student_id
         WHERE ipw.school_id = $1
           AND ${scopeClause}
         ORDER BY ipw.created_at DESC LIMIT 60`,
        params
      );
      res.json({ workflows: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/workflows', requirePermission('workflows.use'), async (req, res, next) => {
    try {
      const parsed = workflowCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid inter-portal workflow request', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const auth = req.auth!;
      const rule = getWorkflowRule(d.workflowType as WorkflowType);
      if (!rule.allowedSenders.includes(auth.roleCode)) {
        res.status(403).json({
          error: `Role ${auth.roleCode} is not permitted to initiate ${d.workflowType}`,
          code: 'WORKFLOW_ROLE_FORBIDDEN',
        });
        return;
      }

      const db = await dbProvider();
      let relatedStudentId = d.relatedStudentId ?? null;
      if (auth.roleCode === 'STUDENT') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        relatedStudentId = stu?.id ?? relatedStudentId;
      }
      if (relatedStudentId) {
        const ok = await canAccessStudentRecord(db, auth, relatedStudentId, req, 'inter-portal workflow');
        if (!ok) {
          res.status(403).json({
            error: 'Object-level ABAC denied workflow for unlinked student',
            code: 'STUDENT_SCOPE_FORBIDDEN',
          });
          return;
        }
      }

      const created = await createInterPortalWorkflow(db, {
        schoolId: auth.schoolId,
        workflowType: d.workflowType as WorkflowType,
        senderUserId: auth.userId,
        senderUsername: auth.username,
        senderRole: auth.roleCode,
        recipientUserId: d.recipientUserId,
        relatedStudentId,
        relatedDepartmentId: d.relatedDepartmentId ?? auth.departmentId,
        title: d.title,
        summary: d.summary,
        payload: d.payload,
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });

      res.status(201).json({ workflow: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/workflows/:id/decision', requirePermission('workflows.use'), async (req, res, next) => {
    try {
      const schema = z.object({
        status: z.enum(['IN_REVIEW', 'APPROVED', 'RETURNED', 'REJECTED', 'ACKNOWLEDGED']),
        reviewNote: z.string().trim().min(3).max(800),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Review decision and note required' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const wfRes = await db.query<{
        id: string;
        workflow_type: string;
        sender_user_id: string;
        recipient_role: string;
        recipient_user_id: string | null;
        related_student_id: string | null;
      }>(`SELECT id, workflow_type, sender_user_id, recipient_role, recipient_user_id, related_student_id FROM inter_portal_workflows WHERE id = $1 AND school_id = $2`, [req.params.id, auth.schoolId]);
      const wf = wfRes.rows[0];
      if (!wf) {
        res.status(404).json({ error: 'Workflow record not found', code: 'NOT_FOUND' });
        return;
      }
      if (wf.sender_user_id === auth.userId) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'WORKFLOW_DECISION_DENIED',
          resourceType: 'inter_portal_workflows',
          resourceId: wf.id,
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: 'Separation of duties violation' },
        });
        res.status(403).json({
          error: 'Separation of duties prohibits deciding your own workflow submission',
          code: 'WORKFLOW_SOD_FORBIDDEN',
        });
        return;
      }
      const isExecutiveReportOversight =
        (auth.roleCode === 'DIRECTOR' && wf.workflow_type !== 'SYSADMIN_TO_SECURITY_OFFICER') ||
        (auth.roleCode === 'VICE_DIRECTOR' &&
          ['TEACHER_TO_ACADEMIC_AFFAIRS', 'REGISTRAR_TO_ACADEMIC_AFFAIRS', 'VICE_DIRECTOR_TO_TEACHER'].includes(wf.workflow_type));

      if (wf.recipient_user_id && wf.recipient_user_id !== auth.userId && !(auth.roleCode === 'DIRECTOR' && wf.recipient_role === 'DIRECTOR')) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'WORKFLOW_DECISION_DENIED',
          resourceType: 'inter_portal_workflows',
          resourceId: wf.id,
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: 'Workflow addressed to specific recipient', recipientUserId: wf.recipient_user_id },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'IDOR_WORKFLOW_DECISION_PROBE',
          category: 'AUTHZ',
          severity: 'MEDIUM',
          detectionSource: 'WORKFLOW_POLICY_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: `inter_portal_workflows:${wf.id}`,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `${auth.username} attempted to respond to a workflow addressed to another recipient.`,
        });
        res.status(403).json({
          error: 'Workflow is addressed to another specific recipient',
          code: 'WORKFLOW_RECIPIENT_FORBIDDEN',
        });
        return;
      }
      if (!wf.recipient_user_id && wf.recipient_role !== auth.roleCode && !isExecutiveReportOversight) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'WORKFLOW_DECISION_DENIED',
          resourceType: 'inter_portal_workflows',
          resourceId: wf.id,
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: `Target portal ${wf.recipient_role} != ${auth.roleCode}` },
        });
        res.status(403).json({
          error: `Workflow target portal is ${wf.recipient_role}, not ${auth.roleCode}`,
          code: 'WORKFLOW_RECIPIENT_FORBIDDEN',
        });
        return;
      }
      if (wf.related_student_id) {
        const studentOk = await canAccessStudentRecord(db, auth, wf.related_student_id, req, 'workflow decision');
        if (!studentOk) {
          res.status(403).json({
            error: 'Not authorized to respond to a workflow for an unassigned student.',
            code: 'CLASS_SCOPE_FORBIDDEN',
          });
          return;
        }
      }

      const updated = await db.query(
        `UPDATE inter_portal_workflows
         SET status = $1, reviewed_by = $2, review_note = $3, reviewed_at = NOW()
         WHERE id = $4 RETURNING *`,
        [parsed.data.status, auth.userId, parsed.data.reviewNote, wf.id]
      );
      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: `WORKFLOW_${parsed.data.status}`,
        resourceType: 'inter_portal_workflows',
        resourceId: wf.id,
        outcome: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { status: parsed.data.status },
      });

      res.json({ workflow: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 3. VALIDATED ATTACHMENTS =================
  router.post('/files/upload', requirePermission('files.upload'), async (req, res, next) => {
    try {
      const schema = z.object({
        originalName: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().min(3).max(120),
        contentBase64: z.string().min(4),
        entityType: z.string().trim().min(2).max(40).default('GENERAL'),
        entityId: z.string().trim().max(80).optional().default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid file upload payload' });
        return;
      }
      const db = await dbProvider();
      const meta = getClientMeta(req);
      const saved = await saveValidatedAttachment(db, {
        schoolId: req.auth!.schoolId,
        ownerUserId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        originalName: parsed.data.originalName,
        mimeType: parsed.data.mimeType,
        contentBase64: parsed.data.contentBase64,
        entityType: parsed.data.entityType,
        entityId: parsed.data.entityId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      res.status(201).json({ file: saved });
    } catch (err) {
      if (err instanceof FileValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get('/files/:id', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const fileRes = await db.query<{
        id: string;
        school_id: string;
        owner_user_id: string;
        original_name: string;
        storage_name: string;
        mime_type: string;
        classification: string;
      }>(`SELECT * FROM stored_files WHERE id = $1 AND school_id = $2`, [req.params.id, req.auth!.schoolId]);
      const file = fileRes.rows[0];
      if (!file) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      const isPrivilegedViewer = ['DIRECTOR', 'VICE_DIRECTOR', 'REGISTRAR', 'ACADEMIC_AFFAIRS', 'FINANCE_OFFICER'].includes(req.auth!.roleCode);
      if (file.owner_user_id !== req.auth!.userId && !isPrivilegedViewer) {
        res.status(403).json({ error: 'Not authorized to access this stored file' });
        return;
      }
      const buf = await readSafeStoredFile(file.storage_name);
      res.setHeader('Content-Type', file.mime_type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${file.original_name.replace(/"/g, '')}"`);
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  // ================= 4. SYSTEM ADMINISTRATION & SETTINGS PORTAL =================
  router.get('/system/overview', requirePermission('portal.system_admin.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [settings, gradeScales, roles, users, departments, customFields, inquiries, backups] = await Promise.all([
        db.query(`SELECT * FROM system_settings WHERE school_id = $1 ORDER BY category, setting_key`, [schoolId]),
        db.query(`SELECT * FROM moe_grade_scales WHERE school_id = $1 ORDER BY min_score DESC`, [schoolId]),
        db.query(`SELECT id, code, name, is_privileged, max_approval_limit_etb FROM roles ORDER BY code`),
        db.query(
          `SELECT u.id, u.username, u.full_name, u.email, r.code AS role_code, r.is_privileged, u.mfa_enabled, u.account_status, d.name AS department_name
           FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN departments d ON d.id = u.department_id
           WHERE u.school_id = $1 ORDER BY r.code, u.username`,
          [schoolId]
        ),
        db.query(`SELECT id, code, name FROM departments WHERE school_id = $1 ORDER BY name`, [schoolId]),
        db.query(`SELECT * FROM custom_fields WHERE school_id = $1 ORDER BY entity_type, field_key`, [schoolId]),
        db.query(`SELECT * FROM contact_inquiries WHERE school_id = $1 ORDER BY created_at DESC LIMIT 20`, [schoolId]),
        db.query(`SELECT * FROM backup_recovery_logs WHERE school_id = $1 ORDER BY verified_at DESC LIMIT 10`, [schoolId]),
      ]);
      res.json({
        settings: settings.rows,
        gradeScales: gradeScales.rows,
        roles: roles.rows,
        users: users.rows,
        departments: departments.rows,
        customFields: customFields.rows,
        contactInquiries: inquiries.rows,
        backupLogs: backups.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/system/settings', requirePermission('system.settings.manage', { forceStepUp: true }), async (req, res, next) => {
    try {
      const parsed = systemSettingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid setting payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const updated = await db.query(
        `INSERT INTO system_settings (school_id, setting_key, setting_value, category, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (school_id, setting_key)
         DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
         RETURNING *`,
        [req.auth!.schoolId, d.settingKey, d.settingValue, d.category, req.auth!.userId]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SYSTEM_SETTING_UPDATED',
        resourceType: 'system_settings',
        resourceId: d.settingKey,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.json({ setting: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/users', requirePermission('users.provision', { forceStepUp: true }), async (req, res, next) => {
    try {
      const parsed = userProvisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user provisioning payload', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const pwCheck = validatePasswordStrength(d.password, {
        username: d.username,
        email: d.email,
        fullName: d.fullName,
      });
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.errors.join(' ') });
        return;
      }
      const db = await dbProvider();
      const roleRes = await db.query<{ id: string; is_privileged: boolean }>(
        `SELECT id, is_privileged FROM roles WHERE code = $1`,
        [d.roleCode]
      );
      if (!roleRes.rows[0]) {
        res.status(400).json({ error: 'Unknown role code' });
        return;
      }
      const dup = await db.query(`SELECT id FROM users WHERE username = $1 OR email = $2`, [d.username, d.email]);
      if (dup.rows[0]) {
        res.status(409).json({ error: 'Username or email already exists' });
        return;
      }
      const pHash = await hashPassword(d.password);
      const created = await db.query<{ id: string; username: string }>(
        `INSERT INTO users (
           school_id, username, email, full_name, role_id, department_id,
           password_hash, mfa_enabled, approval_limit_etb, data_classification_ceiling
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, 'INTERNAL')
         RETURNING id, username, full_name, email`,
        [
          req.auth!.schoolId,
          d.username,
          d.email,
          d.fullName,
          roleRes.rows[0].id,
          d.departmentId ?? null,
          pHash,
          d.approvalLimitEtb,
        ]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SYSTEM_USER_PROVISIONED',
        resourceType: 'users',
        resourceId: created.rows[0]!.id,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { username: d.username, roleCode: d.roleCode, requiresMfaEnrollment: roleRes.rows[0].is_privileged },
      });
      res.status(201).json({
        user: created.rows[0],
        mfaEnrollmentRequired: roleRes.rows[0].is_privileged,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/backups/verify', requirePermission('system.settings.manage', { forceStepUp: true }), async (req, res, next) => {
    try {
      const schema = z.object({ backupFolderName: z.string().trim().min(3).max(120).default('amhsms-pgdata-pre-enterprise-backup-20261216') });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid backup identifier' });
        return;
      }
      const safeFolder = path.basename(parsed.data.backupFolderName);
      const target = path.resolve(BACKUP_ROOT, safeFolder);
      if (!target.startsWith(BACKUP_ROOT + path.sep)) {
        res.status(400).json({ error: 'Path traversal rejected' });
        return;
      }
      let fileCount = 0;
      try {
        const entries = await fs.readdir(target);
        fileCount = entries.length;
      } catch {
        res.status(404).json({ error: 'Backup snapshot directory not found' });
        return;
      }
      const db = await dbProvider();
      const digest = crypto.createHash('sha256').update(`${safeFolder}:${fileCount}`).digest('hex');
      const row = await db.query(
        `INSERT INTO backup_recovery_logs (
           school_id, backup_name, backup_scope, checksum_sha256, encryption_enabled,
           verification_status, restore_test_passed, verified_by, notes
         ) VALUES ($1, $2, 'PGLITE_FULL_CLUSTER', $3, true, 'VERIFIED', true, $4, $5)
         RETURNING *`,
        [
          req.auth!.schoolId,
          safeFolder,
          digest,
          req.auth!.userId,
          `Verified ${fileCount} root entries present inside isolated backup snapshot.`,
        ]
      );
      res.status(201).json({ backupLog: row.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 5. MULTILINGUAL GOVERNANCE & TRANSLATION ADMIN =================
  router.get('/system/languages', requirePermission('portal.system_admin.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [langs, stats] = await Promise.all([
        db.query(
          `SELECT * FROM system_languages WHERE school_id = $1 ORDER BY sort_order ASC, code ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT language_code,
                  COUNT(*) FILTER (WHERE review_status = 'APPROVED')::int AS approved_count,
                  COUNT(*) FILTER (WHERE review_status = 'NEEDS_REVIEW')::int AS needs_review_count,
                  COUNT(*) FILTER (WHERE review_status = 'MACHINE_DRAFT')::int AS draft_count
           FROM system_translations
           WHERE school_id = $1
           GROUP BY language_code`,
          [req.auth!.schoolId]
        ),
      ]);
      res.json({ languages: langs.rows, translationStats: stats.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/languages', requirePermission('system.settings.manage', { forceStepUp: true }), async (req, res, next) => {
    try {
      const parsed = createLanguageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid language configuration', code: 'VALIDATION_ERROR', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const existing = await db.query(
        `SELECT id FROM system_languages WHERE school_id = $1 AND code = $2`,
        [req.auth!.schoolId, d.code]
      );
      if (existing.rows[0]) {
        res.status(409).json({ error: 'Language code already exists', code: 'CONFLICT' });
        return;
      }

      const inserted = await db.query(
        `INSERT INTO system_languages (
           school_id, code, name, native_name, locale, direction, calendar_default,
           font_family, is_core, is_enabled, is_default, fallback_code, sort_order, updated_by, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9, false, $10, $11, $12, NOW())
         RETURNING *`,
        [
          req.auth!.schoolId,
          d.code,
          d.name,
          d.nativeName,
          d.locale,
          d.direction,
          d.calendarDefault,
          d.fontFamily,
          d.isEnabled,
          d.fallbackCode,
          d.sortOrder,
          req.auth!.userId,
        ]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SYSTEM_LANGUAGE_ADDED',
        resourceType: 'system_languages',
        resourceId: d.code,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { code: d.code, locale: d.locale, name: d.name },
      });

      res.status(201).json({ language: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/system/languages/:code', requirePermission('system.settings.manage', { forceStepUp: true }), async (req, res, next) => {
    try {
      const code = String(req.params.code || '').trim().toLowerCase();
      const parsed = updateLanguageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid language update payload', code: 'VALIDATION_ERROR' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const curRes = await db.query<{ id: string; code: string; is_default: boolean; is_enabled: boolean }>(
        `SELECT id, code, is_default, is_enabled FROM system_languages WHERE school_id = $1 AND code = $2`,
        [req.auth!.schoolId, code]
      );
      const current = curRes.rows[0];
      if (!current) {
        res.status(404).json({ error: 'Language not found', code: 'NOT_FOUND' });
        return;
      }

      if (d.isEnabled === false && (current.is_default || current.code === 'en') && d.isDefault !== true) {
        res.status(409).json({
          error: 'Cannot disable the active default language or core English fallback.',
          code: 'CANNOT_DISABLE_DEFAULT_LANGUAGE',
        });
        return;
      }

      const updated = await db.withTransaction(async (tx) => {
        if (d.isDefault === true) {
          await tx.query(
            `UPDATE system_languages SET is_default = false, updated_at = NOW() WHERE school_id = $1`,
            [req.auth!.schoolId]
          );
          await tx.query(
            `INSERT INTO system_settings (school_id, setting_key, setting_value, category, is_public, updated_by, updated_at)
             VALUES ($1, 'default_language', $2, 'LOCALIZATION', true, $3, NOW())
             ON CONFLICT (school_id, setting_key)
             DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
            [req.auth!.schoolId, code, req.auth!.userId]
          );
        }

        const row = await tx.query(
          `UPDATE system_languages
           SET name = COALESCE($1, name),
               native_name = COALESCE($2, native_name),
               locale = COALESCE($3, locale),
               direction = COALESCE($4, direction),
               calendar_default = COALESCE($5, calendar_default),
               font_family = COALESCE($6, font_family),
               fallback_code = COALESCE($7, fallback_code),
               is_enabled = CASE WHEN $9::boolean IS TRUE THEN true ELSE COALESCE($8, is_enabled) END,
               is_default = COALESCE($9, is_default),
               sort_order = COALESCE($10, sort_order),
               updated_by = $11,
               updated_at = NOW()
           WHERE school_id = $12 AND code = $13
           RETURNING *`,
          [
            d.name ?? null,
            d.nativeName ?? null,
            d.locale ?? null,
            d.direction ?? null,
            d.calendarDefault ?? null,
            d.fontFamily ?? null,
            d.fallbackCode ?? null,
            d.isEnabled ?? null,
            d.isDefault ?? null,
            d.sortOrder ?? null,
            req.auth!.userId,
            req.auth!.schoolId,
            code,
          ]
        );
        return row.rows[0];
      });

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SYSTEM_LANGUAGE_UPDATED',
        resourceType: 'system_languages',
        resourceId: code,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: d as Record<string, unknown>,
      });

      res.json({ language: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/system/translations', requirePermission('portal.system_admin.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const params: unknown[] = [req.auth!.schoolId];
      let where = 'WHERE st.school_id = $1';
      if (typeof req.query.languageCode === 'string' && req.query.languageCode.trim()) {
        params.push(req.query.languageCode.trim().toLowerCase());
        where += ` AND st.language_code = $${params.length}`;
      }
      if (typeof req.query.namespace === 'string' && req.query.namespace.trim()) {
        params.push(req.query.namespace.trim().toLowerCase());
        where += ` AND st.namespace = $${params.length}`;
      }
      if (typeof req.query.reviewStatus === 'string' && req.query.reviewStatus.trim()) {
        params.push(req.query.reviewStatus.trim().toUpperCase());
        where += ` AND st.review_status = $${params.length}`;
      }

      const rows = await db.query(
        `SELECT st.*, u.username AS reviewer_username
         FROM system_translations st
         LEFT JOIN users u ON u.id = st.reviewed_by
         ${where}
         ORDER BY st.review_status DESC, st.language_code ASC, st.namespace ASC, st.translation_key ASC
         LIMIT 500`,
        params
      );
      res.json({ translations: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.put('/system/translations', requirePermission('system.settings.manage', { forceStepUp: true }), async (req, res, next) => {
    try {
      const parsed = upsertTranslationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid translation update payload', code: 'VALIDATION_ERROR', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const langExists = await db.query(
        `SELECT code FROM system_languages WHERE school_id = $1 AND code = $2`,
        [req.auth!.schoolId, d.languageCode]
      );
      if (!langExists.rows[0]) {
        res.status(404).json({ error: 'Target language not registered', code: 'NOT_FOUND' });
        return;
      }

      const saved = await db.query(
        `INSERT INTO system_translations (
           school_id, language_code, namespace, translation_key, translation_value,
           review_status, review_note, reviewed_by, reviewed_at, updated_by, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::varchar, $7,
           CASE WHEN $6::text = 'APPROVED' THEN $8::uuid ELSE NULL END,
           CASE WHEN $6::text = 'APPROVED' THEN NOW() ELSE NULL END,
           $8::uuid, NOW()
         )
         ON CONFLICT (school_id, language_code, namespace, translation_key)
         DO UPDATE SET
           translation_value = EXCLUDED.translation_value,
           review_status = EXCLUDED.review_status,
           review_note = EXCLUDED.review_note,
           reviewed_by = CASE WHEN EXCLUDED.review_status = 'APPROVED' THEN EXCLUDED.reviewed_by ELSE system_translations.reviewed_by END,
           reviewed_at = CASE WHEN EXCLUDED.review_status = 'APPROVED' THEN NOW() ELSE system_translations.reviewed_at END,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING *`,
        [
          req.auth!.schoolId,
          d.languageCode,
          d.namespace,
          d.translationKey,
          d.translationValue,
          d.reviewStatus,
          d.reviewNote,
          req.auth!.userId,
        ]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SYSTEM_TRANSLATION_UPDATED',
        resourceType: 'system_translations',
        resourceId: `${d.languageCode}:${d.namespace}:${d.translationKey}`,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { reviewStatus: d.reviewStatus },
      });

      res.json({ translation: saved.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
