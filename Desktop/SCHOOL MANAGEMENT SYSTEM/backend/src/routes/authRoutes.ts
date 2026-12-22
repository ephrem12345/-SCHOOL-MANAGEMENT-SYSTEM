import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import {
  clearSessionCookie,
  createAuthMiddleware,
  getClientMeta,
  setSessionCookie,
} from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  changeDirectorPassword,
  completePasswordReset,
  confirmMfaEnrollment,
  initiateVerifiedRecovery,
  loginWithPassword,
  performStepUpVerification,
  verifyMfaChallenge,
} from '../services/authService.js';
import { appendAuditLog } from '../services/auditService.js';
import { randomTokenHex, sha256Hex } from '../security/crypto.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

const loginSchema = z.object({
  username: z.string().min(3).max(80),
  password: z.string().min(1).max(128),
});

const mfaVerifySchema = z.object({
  challengeToken: z.string().min(16).max(128),
  code: z.string().min(6).max(32),
  isRecoveryCode: z.boolean().optional(),
});

const stepUpSchema = z
  .object({
    password: z.string().min(1).max(128).optional(),
    totpCode: z.string().min(6).max(12).optional(),
  })
  .refine((d) => Boolean(d.password || d.totpCode), {
    message: 'Either password or TOTP code is required.',
  });

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12).max(128),
});

const recoveryInitSchema = z.object({
  username: z.string().min(3).max(80),
  recoveryCode: z.string().min(6).max(32),
});

const recoveryCompleteSchema = z.object({
  resetToken: z.string().min(16).max(128),
  newPassword: z.string().min(12).max(128),
});

export function createAuthRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 50,
    keyGenerator: (req) => `${getClientMeta(req).ipAddress}:${String((req.body as { username?: string })?.username ?? '')}`,
  });

  const mfaLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 30,
    keyGenerator: (req) => `${getClientMeta(req).ipAddress}:${req.path}`,
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid credentials payload', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const result = await loginWithPassword(db, {
        username: parsed.data.username,
        password: parsed.data.password,
        meta: getClientMeta(req),
      });

      if (!result.ok) {
        res.status(result.status).json({ error: result.message, code: result.code, lockedUntil: 'lockedUntil' in result ? result.lockedUntil : undefined });
        return;
      }

      if (result.status === 'AUTHENTICATED') {
        setSessionCookie(res, result.sessionToken);
        res.json({
          status: 'AUTHENTICATED',
          csrfToken: result.csrfToken,
          expiresAt: result.expiresAt,
          user: {
            id: result.authContext.userId,
            username: result.authContext.username,
            fullName: result.authContext.fullName,
            roleCode: result.authContext.roleCode,
            roleName: result.authContext.roleName,
            preferredLanguage: result.authContext.preferredLanguage,
            mfaEnabled: result.authContext.mfaEnabled,
          },
          permissions: Array.from(result.authContext.permissions.keys()),
        });
        return;
      }

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/mfa/verify', mfaLimiter, async (req, res, next) => {
    try {
      const parsed = mfaVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid MFA verification payload' });
        return;
      }
      const db = await dbProvider();
      const result = await verifyMfaChallenge(db, {
        challengeToken: parsed.data.challengeToken,
        code: parsed.data.code,
        isRecoveryCode: parsed.data.isRecoveryCode,
        meta: getClientMeta(req),
      });

      if (!result.ok) {
        res.status(result.status).json({ error: result.message, code: result.code });
        return;
      }

      setSessionCookie(res, result.sessionToken);
      res.json({
        status: 'AUTHENTICATED',
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt,
        user: {
          id: result.authContext.userId,
          username: result.authContext.username,
          fullName: result.authContext.fullName,
          email: result.authContext.email,
          roleCode: result.authContext.roleCode,
          roleName: result.authContext.roleName,
          preferredLanguage: result.authContext.preferredLanguage,
          mfaEnabled: result.authContext.mfaEnabled,
        },
        permissions: Array.from(result.authContext.permissions.keys()),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/mfa/enroll/confirm', mfaLimiter, async (req, res, next) => {
    try {
      const parsed = mfaVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid MFA enrollment confirmation payload' });
        return;
      }
      const db = await dbProvider();
      const result = await confirmMfaEnrollment(db, {
        challengeToken: parsed.data.challengeToken,
        code: parsed.data.code,
        meta: getClientMeta(req),
      });

      if (!result.ok) {
        res.status(result.status).json({ error: result.message, code: result.code });
        return;
      }

      setSessionCookie(res, result.sessionToken);
      res.json({
        status: 'AUTHENTICATED',
        recoveryCodes: result.recoveryCodes,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt,
        user: {
          id: result.authContext.userId,
          username: result.authContext.username,
          fullName: result.authContext.fullName,
          email: result.authContext.email,
          roleCode: result.authContext.roleCode,
          roleName: result.authContext.roleName,
          preferredLanguage: result.authContext.preferredLanguage,
          mfaEnabled: result.authContext.mfaEnabled,
        },
        permissions: Array.from(result.authContext.permissions.keys()),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireSession, async (req, res, next) => {
    try {
      const db = await dbProvider();
      const freshCsrf = randomTokenHex(32);
      await db.query(`UPDATE sessions SET csrf_token_hash = $1 WHERE id = $2`, [
        sha256Hex(freshCsrf),
        req.sessionInfo!.sessionId,
      ]);

      const auth = req.auth!;
      res.json({
        csrfToken: freshCsrf,
        session: {
          id: req.sessionInfo!.sessionId,
          mfaVerified: req.sessionInfo!.mfaVerified,
          stepUpVerifiedAt: req.sessionInfo!.stepUpVerifiedAt,
          expiresAt: req.sessionInfo!.expiresAt,
        },
        user: {
          id: auth.userId,
          schoolId: auth.schoolId,
          username: auth.username,
          fullName: auth.fullName,
          email: auth.email,
          roleCode: auth.roleCode,
          roleName: auth.roleName,
          approvalLimitEtb: auth.approvalLimitEtb,
          dataClassificationCeiling: auth.dataClassificationCeiling,
          assignedAcademicYear: auth.assignedAcademicYear,
          preferredLanguage: auth.preferredLanguage,
          mfaEnabled: auth.mfaEnabled,
        },
        permissions: Array.from(auth.permissions.keys()),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/step-up', requireSession, async (req, res, next) => {
    try {
      const parsed = stepUpSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide password or TOTP code for step-up authentication' });
        return;
      }
      const db = await dbProvider();
      const result = await performStepUpVerification(db, {
        sessionId: req.sessionInfo!.sessionId,
        userId: req.auth!.userId,
        password: parsed.data.password,
        totpCode: parsed.data.totpCode,
        meta: getClientMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.message });
        return;
      }
      setSessionCookie(res, result.rotatedSessionToken);
      res.json({
        stepUpVerified: true,
        stepUpVerifiedAt: result.stepUpVerifiedAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/password/change',
    requireSession,
    requirePermission('security_settings.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = passwordChangeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid password change payload', details: parsed.error.flatten() });
          return;
        }
        const db = await dbProvider();
        const result = await changeDirectorPassword(db, {
          userId: req.auth!.userId,
          currentSessionId: req.sessionInfo!.sessionId,
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
          meta: getClientMeta(req),
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.message });
          return;
        }
        setSessionCookie(res, result.rotatedSessionToken);
        res.json({ ok: true, message: 'Password updated and other sessions revoked.' });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/recovery/initiate', mfaLimiter, async (req, res, next) => {
    try {
      const parsed = recoveryInitSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid recovery request payload' });
        return;
      }
      const db = await dbProvider();
      const result = await initiateVerifiedRecovery(db, {
        username: parsed.data.username,
        recoveryCode: parsed.data.recoveryCode,
        meta: getClientMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.message });
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/recovery/complete', mfaLimiter, async (req, res, next) => {
    try {
      const parsed = recoveryCompleteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid password reset payload' });
        return;
      }
      const db = await dbProvider();
      const result = await completePasswordReset(db, {
        resetToken: parsed.data.resetToken,
        newPassword: parsed.data.newPassword,
        meta: getClientMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.message });
        return;
      }
      res.json({ ok: true, message: 'Account recovered cleanly. Please sign in with your new password and MFA.' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireSession, async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'USER_LOGOUT' WHERE id = $1`,
        [req.sessionInfo!.sessionId]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'LOGOUT',
        resourceType: 'sessions',
        resourceId: req.sessionInfo!.sessionId,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      clearSessionCookie(res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Explicitly block any self-registration or role self-assignment attempts
  router.post('/register', async (req, res) => {
    try {
      const db = await dbProvider();
      const meta = getClientMeta(req);
      await recordSecurityEvent(db, {
        eventCode: 'SELF_REGISTRATION_FORBIDDEN',
        category: 'AUTHZ',
        severity: 'CRITICAL',
        detectionSource: 'AUTH_ROUTER',
        actorUsername: String((req.body as { username?: string })?.username || 'anonymous'),
        targetResource: String((req.body as { roleCode?: string })?.roleCode || 'unknown'),
        sourceIp: meta.ipAddress,
        httpMethod: req.method,
        requestPath: req.originalUrl,
        httpStatus: 403,
        userAgent: meta.userAgent,
        summary: `Blocked self-registration / privilege escalation request targeting role '${String((req.body as { roleCode?: string })?.roleCode || 'unknown')}'.`,
      });
    } catch {
      // ensure 403 always returns
    }
    res.status(403).json({
      error: 'Self-registration is prohibited. Director and staff accounts must be provisioned by an audited administrator.',
      code: 'SELF_REGISTRATION_FORBIDDEN',
    });
  });

  /**
   * POST /auth/change-password
   * Mandatory first-login password change.
   * Accepts a valid session (even one with must_change_password=true) so the user
   * is never locked out. After success, clears the flag and audits the change.
   */
  const changePasswordSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(10).max(128),
  });

  router.post('/change-password', requireSession, async (req, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide currentPassword and newPassword (min 10 chars).' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      // Load current hash & identity
      const userRow = await db.query<{
        username: string;
        email: string;
        full_name: string;
        password_hash: string;
        must_change_password: boolean;
      }>(
        `SELECT username, email, full_name, password_hash, must_change_password FROM users WHERE id = $1`,
        [auth.userId]
      );
      const user = userRow.rows[0];
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      // Verify current password (verifyPassword expects (hash, plaintext))
      const { verifyPassword, hashPassword } = await import('../security/passwordPolicy.js');
      const valid = await verifyPassword(user.password_hash, parsed.data.currentPassword);
      if (!valid) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }

      // Prevent reusing current password
      if (await verifyPassword(user.password_hash, parsed.data.newPassword)) {
        res.status(409).json({ error: 'New password cannot be the same as your current password.' });
        return;
      }

      // Enforce character diversity (at least 3 of: uppercase, lowercase, number, symbol)
      let classes = 0;
      if (/[a-z]/.test(parsed.data.newPassword)) classes++;
      if (/[A-Z]/.test(parsed.data.newPassword)) classes++;
      if (/[0-9]/.test(parsed.data.newPassword)) classes++;
      if (/[^a-zA-Z0-9]/.test(parsed.data.newPassword)) classes++;
      if (classes < 3) {
        res.status(400).json({
          error: 'Password must include at least 3 of: uppercase letters, lowercase letters, numbers, and symbols.',
        });
        return;
      }

      // Check password history (last 5)
      const history = await db.query<{ password_hash: string }>(
        `SELECT password_hash FROM password_history WHERE user_id = $1 ORDER BY changed_at DESC LIMIT 5`,
        [auth.userId]
      );
      for (const h of history.rows) {
        const reused = await verifyPassword(h.password_hash, parsed.data.newPassword);
        if (reused) {
          res.status(409).json({ error: 'You cannot reuse a recent password.' });
          return;
        }
      }

      const newHash = await hashPassword(parsed.data.newPassword);
      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE users
           SET password_hash = $1, password_changed_at = NOW(), must_change_password = FALSE, updated_at = NOW()
           WHERE id = $2`,
          [newHash, auth.userId]
        );
        await tx.query(
          `INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`,
          [auth.userId, newHash]
        );
        if (req.sessionInfo?.sessionId) {
          await tx.query(
            `UPDATE sessions
             SET revoked_at = NOW(), revoke_reason = 'PASSWORD_CHANGED'
             WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
            [auth.userId, req.sessionInfo.sessionId]
          );
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'PASSWORD_CHANGED',
        resourceType: 'users',
        resourceId: auth.userId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      res.json({ ok: true, message: 'Password changed successfully.' });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
