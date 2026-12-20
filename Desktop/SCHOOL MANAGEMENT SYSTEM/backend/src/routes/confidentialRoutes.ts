import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

const emergencyGrantSchema = z.object({
  granteeId: z.string().uuid(),
  recordId: z.string().uuid(),
  justification: z.string().min(15).max(500),
  minutesValid: z.number().min(5).max(120).default(30),
});

export function createConfidentialRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  // Protected by Object-Level Authorization + ABAC + PostgreSQL Row-Level Security
  router.get('/records', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const hasDirectRolePerm =
        auth.permissions.has('confidential_welfare.view') ||
        auth.permissions.has('confidential_finance_secrets.view');

      // Check active time-limited emergency access grant
      const activeGrants = await db.query<{ record_id: string }>(
        `SELECT record_id
         FROM emergency_access_grants
         WHERE grantee_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
        [auth.userId]
      );

      if (!hasDirectRolePerm && activeGrants.rows.length === 0) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'CONFIDENTIAL_RECORD_ACCESS_DENIED',
          resourceType: 'confidential_records',
          outcome: 'DENIED',
          classification: 'TOP_SECRET_SAFEGUARDING',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: 'Minimum necessary / classification isolation boundary enforced' },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'CONFIDENTIAL_RECORD_ACCESS_DENIED',
          category: 'DATA_PROTECTION',
          severity: 'HIGH',
          detectionSource: 'CONFIDENTIAL_RLS_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: 'confidential_records',
          targetDomain: 'SAFEGUARDING_HEALTH_BANK',
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Denied attempt by ${auth.username} (${auth.roleCode}) to access confidential student/counseling/health/bank records.`,
        });
        res.status(403).json({
          error: 'Access denied: confidential health, counseling, safeguarding, and banking secret records are restricted.',
          code: 'CONFIDENTIAL_DATA_RESTRICTED',
        });
        return;
      }

      // Query strictly inside PostgreSQL RLS context as non-superuser role amhsms_app
      const rows = await db.withRlsContext(
        { userId: auth.userId, userRole: auth.roleCode },
        async (tx) => {
          const r = await tx.query(
            `SELECT id, record_domain, classification, title, restricted_payload, created_at
             FROM confidential_records
             WHERE school_id = $1`,
            [auth.schoolId]
          );
          return r.rows;
        }
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: hasDirectRolePerm ? 'CONFIDENTIAL_RECORDS_VIEWED' : 'EMERGENCY_CONFIDENTIAL_ACCESS',
        resourceType: 'confidential_records',
        outcome: 'SUCCESS',
        classification: 'TOP_SECRET_SAFEGUARDING',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { recordCount: rows.length },
      });

      res.json({ records: rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/emergency-grants', async (req, res, next) => {
    try {
      const auth = req.auth!;
      // Only Counselor or Finance Officer (domain custodian) may approve emergency access to confidential records
      if (auth.roleCode !== 'COUNSELOR' && auth.roleCode !== 'FINANCE_OFFICER') {
        res.status(403).json({ error: 'Only authorized data custodians may grant emergency access.' });
        return;
      }

      const parsed = emergencyGrantSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid emergency access grant request' });
        return;
      }
      if (parsed.data.granteeId === auth.userId) {
        res.status(400).json({ error: 'Cannot approve emergency access for yourself' });
        return;
      }

      const db = await dbProvider();
      const expiresAt = new Date(Date.now() + parsed.data.minutesValid * 60 * 1000).toISOString();
      const grant = await db.query(
        `INSERT INTO emergency_access_grants (
           school_id, grantee_id, record_id, justification, approved_by, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          auth.schoolId,
          parsed.data.granteeId,
          parsed.data.recordId,
          parsed.data.justification,
          auth.userId,
          expiresAt,
        ]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'EMERGENCY_ACCESS_GRANTED',
        resourceType: 'emergency_access_grants',
        resourceId: String(grant.rows[0]?.id ?? ''),
        outcome: 'SUCCESS',
        classification: 'TOP_SECRET_SAFEGUARDING',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { granteeId: parsed.data.granteeId, expiresAt },
      });

      res.status(201).json({ grant: grant.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
