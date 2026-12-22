import type { Request, Response, NextFunction } from 'express';
import { getDb, type DbClient } from '../db/connection.js';
import { env } from '../config/env.js';
import { constantTimeEqual, sha256Hex } from '../security/crypto.js';
import {
  evaluateAbacPolicy,
  loadUserAuthContext,
  type AbacResourceContext,
  type UserAuthContext,
} from '../security/rbacAbac.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

export const SESSION_COOKIE_NAME = 'amhsms_sid';

export interface AuthenticatedSession {
  sessionId: string;
  csrfTokenHash: string;
  mfaVerified: boolean;
  stepUpVerifiedAt: string | null;
  expiresAt: string;
}

declare global {
  namespace Express {
    interface Request {
      db?: DbClient;
      auth?: UserAuthContext;
      sessionInfo?: AuthenticatedSession;
    }
  }
}

export function getClientMeta(req: Request) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : req.ip;
  return {
    ipAddress: ip || req.socket.remoteAddress || '127.0.0.1',
    userAgent: String(req.headers['user-agent'] || 'Unknown'),
  };
}

export function setSessionCookie(res: Response, rawSessionToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: env.sessionAbsoluteTimeoutMinutes * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/',
  });
}

export function createAuthMiddleware(dbProvider: () => Promise<DbClient> = getDb) {
  const requireSession = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const db = req.db ?? (await dbProvider());
      req.db = db;

      const rawCookie = req.cookies?.[SESSION_COOKIE_NAME];
      if (!rawCookie || typeof rawCookie !== 'string') {
        res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
        return;
      }

      const tokenHash = sha256Hex(rawCookie);
      const sessRes = await db.query<{
        id: string;
        user_id: string;
        csrf_token_hash: string;
        mfa_verified: boolean;
        step_up_verified_at: string | null;
        last_activity_at: string;
        expires_at: string;
        revoked_at: string | null;
      }>(
        `SELECT id, user_id, csrf_token_hash, mfa_verified, step_up_verified_at,
                last_activity_at, expires_at, revoked_at
         FROM sessions
         WHERE token_hash = $1`,
        [tokenHash]
      );

      const session = sessRes.rows[0];
      if (!session || session.revoked_at) {
        clearSessionCookie(res);
        res.status(401).json({ error: 'Session is invalid or revoked', code: 'SESSION_REVOKED' });
        return;
      }

      const nowMs = Date.now();
      if (new Date(session.expires_at).getTime() <= nowMs) {
        await db.query(
          `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'ABSOLUTE_TIMEOUT' WHERE id = $1`,
          [session.id]
        );
        clearSessionCookie(res);
        res.status(401).json({ error: 'Session expired', code: 'SESSION_EXPIRED' });
        return;
      }

      const idleLimitMs = env.sessionIdleTimeoutMinutes * 60 * 1000;
      const lastActMs = new Date(session.last_activity_at).getTime();
      if (nowMs - lastActMs > idleLimitMs) {
        await db.query(
          `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'IDLE_TIMEOUT' WHERE id = $1`,
          [session.id]
        );
        clearSessionCookie(res);
        res.status(401).json({ error: 'Session timed out due to inactivity', code: 'SESSION_IDLE_TIMEOUT' });
        return;
      }

      const authCtx = await loadUserAuthContext(db, session.user_id);
      if (!authCtx || authCtx.accountStatus !== 'ACTIVE') {
        await db.query(
          `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'ACCOUNT_INACTIVE' WHERE id = $1`,
          [session.id]
        );
        clearSessionCookie(res);
        res.status(403).json({ error: 'Account unavailable', code: 'ACCOUNT_INACTIVE' });
        return;
      }

      // Mandatory MFA enforcement for all privileged role sessions
      if (
        authCtx.isPrivileged &&
        (!session.mfa_verified || !authCtx.mfaEnabled)
      ) {
        res.status(403).json({ error: 'MFA verification required', code: 'MFA_REQUIRED' });
        return;
      }

      // CSRF protection on state-changing requests
      const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
      if (mutating) {
        const meta = getClientMeta(req);
        const origin = req.headers.origin;
        if (origin && origin !== env.frontendOrigin) {
          await recordSecurityEvent(db, {
            schoolId: authCtx.schoolId,
            eventCode: 'CSRF_VALIDATION_FAILED',
            category: 'APP',
            severity: 'MEDIUM',
            detectionSource: 'CSRF_MIDDLEWARE',
            actorUserId: authCtx.userId,
            actorUsername: authCtx.username,
            actorRole: authCtx.roleCode,
            sourceIp: meta.ipAddress,
            requestOrigin: origin,
            httpMethod: req.method,
            requestPath: req.originalUrl,
            httpStatus: 403,
            userAgent: meta.userAgent,
            summary: `Origin mismatch rejected on ${req.method} ${req.originalUrl}.`,
          });
          res.status(403).json({ error: 'Invalid request origin', code: 'CSRF_ORIGIN_MISMATCH' });
          return;
        }
        const csrfHeader = String(req.headers['x-csrf-token'] ?? '');
        if (!csrfHeader || !constantTimeEqual(sha256Hex(csrfHeader), session.csrf_token_hash)) {
          await recordSecurityEvent(db, {
            schoolId: authCtx.schoolId,
            eventCode: 'CSRF_VALIDATION_FAILED',
            category: 'APP',
            severity: 'MEDIUM',
            detectionSource: 'CSRF_MIDDLEWARE',
            actorUserId: authCtx.userId,
            actorUsername: authCtx.username,
            actorRole: authCtx.roleCode,
            sourceIp: meta.ipAddress,
            requestOrigin: String(origin || ''),
            httpMethod: req.method,
            requestPath: req.originalUrl,
            httpStatus: 403,
            userAgent: meta.userAgent,
            summary: `Missing or invalid CSRF token on ${req.method} ${req.originalUrl}.`,
          });
          res.status(403).json({ error: 'Invalid or missing CSRF token', code: 'CSRF_INVALID' });
          return;
        }
      }

      // Update sliding activity timestamp
      await db.query(`UPDATE sessions SET last_activity_at = NOW() WHERE id = $1`, [session.id]);

      // Mandatory first-login password change enforcement.
      // Only blocks non-auth routes so the user can still call POST /auth/change-password.
      const mustChangeRow = await db.query<{ must_change_password: boolean }>(
        `SELECT must_change_password FROM users WHERE id = $1`,
        [authCtx.userId]
      );
      if (mustChangeRow.rows[0]?.must_change_password) {
        const isPasswordChangePath =
          req.path === '/change-password' ||
          req.originalUrl.endsWith('/change-password');
        const isLogoutPath = req.path === '/logout' || req.originalUrl.endsWith('/logout');
        if (!isPasswordChangePath && !isLogoutPath) {
          res.status(403).json({
            error: 'You must change your password before continuing.',
            code: 'MUST_CHANGE_PASSWORD',
          });
          return;
        }
      }

      req.auth = authCtx;
      req.sessionInfo = {
        sessionId: session.id,
        csrfTokenHash: session.csrf_token_hash,
        mfaVerified: session.mfa_verified,
        stepUpVerifiedAt: session.step_up_verified_at,
        expiresAt: session.expires_at,
      };
      next();
    } catch (error) {
      next(error);
    }
  };

  const verifyPermission = async (
    req: Request,
    res: Response,
    permissionCode: string,
    options?: {
      forceStepUp?: boolean;
      resourceBuilder?: (req: Request) => AbacResourceContext;
    }
  ): Promise<boolean> => {
    const auth = req.auth;
    const sessionInfo = req.sessionInfo;
    const db = req.db ?? (await dbProvider());
    const meta = getClientMeta(req);

    if (!auth || !sessionInfo) {
      res.status(401).json({ error: 'Unauthenticated', code: 'UNAUTHENTICATED' });
      return false;
    }

    const resourceCtx = options?.resourceBuilder ? options.resourceBuilder(req) : {};
    const decision = evaluateAbacPolicy(
      auth,
      permissionCode,
      resourceCtx,
      env.approvalStepUpThresholdEtb
    );

    if (!decision.allowed) {
      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: `DENIED:${permissionCode}`,
        resourceType: req.baseUrl || 'api',
        outcome: 'DENIED',
        classification: resourceCtx.classification ?? 'RESTRICTED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { reason: decision.reason, path: req.originalUrl },
      });
      await recordSecurityEvent(db, {
        schoolId: auth.schoolId,
        eventCode: 'UNAUTHORIZED_PORTAL_ACCESS',
        category: 'AUTHZ',
        severity: 'HIGH',
        detectionSource: 'RBAC_ABAC_GUARD',
        actorUserId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        targetResource: permissionCode,
        sourceIp: meta.ipAddress,
        httpMethod: req.method,
        requestPath: req.originalUrl,
        httpStatus: 403,
        userAgent: meta.userAgent,
        summary: `Unauthorized access attempt by ${auth.username} (${auth.roleCode}) to ${req.originalUrl} (${permissionCode}).`,
        details: { reason: decision.reason, permissionCode },
      });
      res.status(403).json({
        error: 'Forbidden: insufficient authorized permissions',
        code: 'FORBIDDEN',
        detail: decision.reason,
      });
      return false;
    }

    if (decision.requiresStepUp || options?.forceStepUp) {
      const stepUpTs = sessionInfo.stepUpVerifiedAt
        ? new Date(sessionInfo.stepUpVerifiedAt).getTime()
        : 0;
      const stepUpAgeMs = Date.now() - stepUpTs;
      const maxAgeMs = env.stepUpWindowMinutes * 60 * 1000;
      if (!stepUpTs || stepUpAgeMs > maxAgeMs) {
        res.status(428).json({
          error: 'Fresh step-up authentication required for this sensitive operation.',
          code: 'STEP_UP_REQUIRED',
        });
        return false;
      }
    }

    return true;
  };

  const requirePermission = (
    permissionCode: string,
    options?: {
      forceStepUp?: boolean;
      resourceBuilder?: (req: Request) => AbacResourceContext;
    }
  ) => {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const ok = await verifyPermission(req, res, permissionCode, options);
        if (ok) next();
      } catch (err) {
        next(err);
      }
    };
  };

  return { requireSession, requirePermission, verifyPermission };
}
