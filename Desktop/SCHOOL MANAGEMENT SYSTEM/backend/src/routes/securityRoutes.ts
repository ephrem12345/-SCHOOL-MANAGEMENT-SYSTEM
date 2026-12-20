import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog, verifyAuditChain } from '../services/auditService.js';
import { generateRecoveryCodeBatch, hashRecoveryCode } from '../security/totp.js';

const delegationSchema = z.object({
  delegateUserId: z.string().uuid(),
  permissionCodes: z.array(z.string().min(3)).min(1),
  approvalLimitEtb: z.number().min(0).max(250000),
  hoursValid: z.number().min(1).max(720),
  reason: z.string().min(5).max(500),
});

export function createSecurityRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  router.get('/center', requirePermission('security_reports.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const userId = req.auth!.userId;
      const schoolId = req.auth!.schoolId;

      const [sessions, loginEvents, alerts, recoveryCount, privilegedUsers, delegations, chainStatus] =
        await Promise.all([
          db.query(
            `SELECT id, ip_address, device_label, mfa_verified, step_up_verified_at,
                    last_activity_at, expires_at, revoked_at, revoke_reason, created_at
             FROM sessions
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 20`,
            [userId]
          ),
          db.query(
            `SELECT id, username_attempted, success, failure_reason, mfa_used,
                    ip_address, user_agent, risk_score, risk_signals, created_at
             FROM login_events
             WHERE user_id = $1 OR username_attempted = $2
             ORDER BY created_at DESC
             LIMIT 25`,
            [userId, req.auth!.username]
          ),
          db.query(
            `SELECT * FROM security_alerts WHERE school_id = $1 ORDER BY created_at DESC LIMIT 25`,
            [schoolId]
          ),
          db.query<{ remaining: string }>(
            `SELECT COUNT(*) AS remaining FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
            [userId]
          ),
          db.query(
            `SELECT u.id, u.username, u.full_name, r.code AS role_code, r.name AS role_name,
                    u.mfa_enabled, u.account_status, u.approval_limit_etb, u.password_changed_at
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE u.school_id = $1 AND r.is_privileged = true
             ORDER BY r.code ASC`,
            [schoolId]
          ),
          db.query(
            `SELECT da.*, u.full_name AS delegate_name, u.username AS delegate_username
             FROM delegated_authorities da
             JOIN users u ON u.id = da.delegate_id
             WHERE da.school_id = $1
             ORDER BY da.created_at DESC`,
            [schoolId]
          ),
          verifyAuditChain(db),
        ]);

      res.json({
        currentSessionId: req.sessionInfo!.sessionId,
        mfaStatus: {
          enabled: req.auth!.mfaEnabled,
          remainingRecoveryCodes: Number(recoveryCount.rows[0]?.remaining ?? 0),
        },
        sessions: sessions.rows,
        loginHistory: loginEvents.rows,
        securityAlerts: alerts.rows,
        privilegedInventory: privilegedUsers.rows,
        delegatedAuthorities: delegations.rows,
        auditChainStatus: chainStatus,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/alerts/:id/acknowledge',
    requirePermission('security_reports.view_authorized'),
    async (req, res, next) => {
      try {
        const db = await dbProvider();
        await db.query(
          `UPDATE security_alerts
           SET acknowledged_at = NOW(), acknowledged_by = $1
           WHERE id = $2 AND school_id = $3`,
          [req.auth!.userId, req.params.id, req.auth!.schoolId]
        );
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/sessions/:id/revoke',
    requirePermission('security_settings.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const db = await dbProvider();
        await db.query(
          `UPDATE sessions
           SET revoked_at = NOW(), revoke_reason = 'MANUAL_DIRECTOR_REVOKE'
           WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
          [req.params.id, req.auth!.userId]
        );
        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'SESSION_REVOKED_MANUALLY',
          resourceType: 'sessions',
          resourceId: String(req.params.id),
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/sessions/revoke-all',
    requirePermission('security_settings.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const db = await dbProvider();
        await db.query(
          `UPDATE sessions
           SET revoked_at = NOW(), revoke_reason = 'REVOKE_ALL_OTHER_SESSIONS'
           WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
          [req.auth!.userId, req.sessionInfo!.sessionId]
        );
        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'ALL_OTHER_SESSIONS_REVOKED',
          resourceType: 'sessions',
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/mfa/regenerate-recovery-codes',
    requirePermission('security_settings.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const db = await dbProvider();
        const codes = generateRecoveryCodeBatch(10);
        await db.withTransaction(async (tx) => {
          await tx.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [req.auth!.userId]);
          for (const c of codes) {
            await tx.query(
              `INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
              [req.auth!.userId, hashRecoveryCode(c)]
            );
          }
        });

        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'MFA_RECOVERY_CODES_REGENERATED',
          resourceType: 'mfa_recovery_codes',
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
        });

        res.json({ recoveryCodes: codes });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/audit-logs', requirePermission('audit_reports.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [logs, chain] = await Promise.all([
        db.query(
          `SELECT id, seq_num, actor_username, actor_role, action, resource_type,
                  resource_id, outcome, classification, ip_address, metadata,
                  prev_hash, entry_hash, created_at
           FROM audit_logs
           WHERE school_id = $1 OR school_id IS NULL
           ORDER BY seq_num DESC
           LIMIT 100`,
          [req.auth!.schoolId]
        ),
        verifyAuditChain(db),
      ]);
      res.json({ logs: logs.rows, chainVerification: chain });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/delegations',
    requirePermission('delegated_authority.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = delegationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid delegation payload', details: parsed.error.flatten() });
          return;
        }
        if (parsed.data.delegateUserId === req.auth!.userId) {
          res.status(400).json({ error: 'Cannot delegate authority to yourself' });
          return;
        }

        const db = await dbProvider();
        const endsAt = new Date(Date.now() + parsed.data.hoursValid * 3600 * 1000).toISOString();
        const created = await db.query(
          `INSERT INTO delegated_authorities (
             school_id, grantor_id, delegate_id, permission_codes,
             approval_limit_etb, starts_at, ends_at, reason
           ) VALUES ($1, $2, $3, $4, $5, NOW(), $6, $7) RETURNING *`,
          [
            req.auth!.schoolId,
            req.auth!.userId,
            parsed.data.delegateUserId,
            parsed.data.permissionCodes,
            parsed.data.approvalLimitEtb,
            endsAt,
            parsed.data.reason,
          ]
        );

        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'DELEGATED_AUTHORITY_GRANTED',
          resourceType: 'delegated_authorities',
          resourceId: String(created.rows[0]?.id ?? ''),
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
          metadata: parsed.data,
        });

        res.status(201).json({ delegation: created.rows[0] });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
