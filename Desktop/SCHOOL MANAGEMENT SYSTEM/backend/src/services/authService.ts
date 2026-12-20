import { type DbClient } from '../db/connection.js';
import { env } from '../config/env.js';
import {
  decryptAesGcm,
  encryptAesGcm,
  randomTokenHex,
  sha256Hex,
} from '../security/crypto.js';
import {
  hashPassword,
  validatePasswordStrength,
  verifyPassword,
} from '../security/passwordPolicy.js';
import {
  buildOtpAuthUri,
  generateRecoveryCodeBatch,
  generateTotpQrDataUrl,
  generateTotpSecret,
  hashRecoveryCode,
  verifyRecoveryCodeHash,
  verifyTotpWithReplayGuard,
} from '../security/totp.js';
import { appendAuditLog } from './auditService.js';
import { loadUserAuthContext, type UserAuthContext } from '../security/rbacAbac.js';
import { recordSecurityEvent } from './socDetectionEngine.js';

export interface ClientMeta {
  ipAddress: string;
  userAgent: string;
}

export function deriveDeviceLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  const browser = ua.includes('edg')
    ? 'Edge'
    : ua.includes('chrome')
      ? 'Chrome'
      : ua.includes('firefox')
        ? 'Firefox'
        : ua.includes('safari')
          ? 'Safari'
          : 'API Client';
  const os = ua.includes('windows')
    ? 'Windows'
    : ua.includes('mac')
      ? 'macOS'
      : ua.includes('linux')
        ? 'Linux'
        : ua.includes('android')
          ? 'Android'
          : 'Unknown OS';
  return `${browser} on ${os}`;
}

export async function evaluateLoginRisk(
  db: DbClient,
  userId: string,
  meta: ClientMeta
): Promise<{ score: number; signals: string[] }> {
  const signals: string[] = [];
  let score = 0;

  const recentLogins = await db.query<{
    ip_address: string;
    user_agent: string;
    success: boolean;
  }>(
    `SELECT ip_address, user_agent, success
     FROM login_events
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 10`,
    [userId]
  );

  const priorSuccesses = recentLogins.rows.filter((r) => r.success);
  if (priorSuccesses.length > 0) {
    const knownAgent = priorSuccesses.some((r) => r.user_agent === meta.userAgent);
    const knownIp = priorSuccesses.some((r) => r.ip_address === meta.ipAddress);
    if (!knownAgent) {
      score += 25;
      signals.push('NEW_OR_UNUSUAL_DEVICE');
    }
    if (!knownIp) {
      score += 15;
      signals.push('NEW_NETWORK_ADDRESS');
    }
  }

  const recentFailures = recentLogins.rows.filter((r) => !r.success).length;
  if (recentFailures >= 2) {
    score += 25;
    signals.push('RECENT_FAILED_ATTEMPTS');
  }

  const hourAddis = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: env.schoolTimezone,
      hour: '2-digit',
      hour12: false,
    }).format(new Date())
  );
  if (hourAddis >= 0 && hourAddis < 5) {
    score += 15;
    signals.push('OFF_HOURS_LOGIN_EAT');
  }

  return { score: Math.min(100, score), signals };
}

export async function issueSessionForUser(
  db: DbClient,
  params: {
    userId: string;
    schoolId: string;
    username: string;
    roleCode: string;
    mfaVerified: boolean;
    meta: ClientMeta;
  }
): Promise<{
  sessionToken: string;
  csrfToken: string;
  expiresAt: string;
  authContext: UserAuthContext;
}> {
  // Enforce concurrent session limit
  const activeSessions = await db.query<{ id: string }>(
    `SELECT id
     FROM sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
     ORDER BY created_at ASC`,
    [params.userId]
  );

  if (activeSessions.rows.length >= env.maxConcurrentDirectorSessions) {
    const overflow =
      activeSessions.rows.length - env.maxConcurrentDirectorSessions + 1;
    const toRevoke = activeSessions.rows.slice(0, overflow).map((r) => r.id);
    for (const sid of toRevoke) {
      await db.query(
        `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'CONCURRENT_SESSION_LIMIT' WHERE id = $1`,
        [sid]
      );
    }
  }

  const sessionToken = randomTokenHex(32);
  const csrfToken = randomTokenHex(32);
  const expiresAt = new Date(
    Date.now() + env.sessionAbsoluteTimeoutMinutes * 60 * 1000
  ).toISOString();

  await db.query(
    `INSERT INTO sessions (
       user_id, token_hash, csrf_token_hash, ip_address, user_agent,
       device_label, mfa_verified, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      params.userId,
      sha256Hex(sessionToken),
      sha256Hex(csrfToken),
      params.meta.ipAddress,
      params.meta.userAgent,
      deriveDeviceLabel(params.meta.userAgent),
      params.mfaVerified,
      expiresAt,
    ]
  );

  const authContext = await loadUserAuthContext(db, params.userId);
  if (!authContext) {
    throw new Error('Failed to load user context after session creation');
  }

  await appendAuditLog(db, {
    schoolId: params.schoolId,
    actorId: params.userId,
    actorUsername: params.username,
    actorRole: params.roleCode,
    action: 'SESSION_CREATED',
    resourceType: 'sessions',
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
    metadata: { mfaVerified: params.mfaVerified },
  });

  return { sessionToken, csrfToken, expiresAt, authContext };
}

export async function loginWithPassword(
  db: DbClient,
  params: { username: string; password: string; meta: ClientMeta }
) {
  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    full_name: string;
    email: string;
    password_hash: string;
    mfa_enabled: boolean;
    mfa_secret_encrypted: string | null;
    account_status: string;
    failed_login_attempts: number;
    locked_until: string | null;
    role_code: string;
    is_privileged: boolean;
  }>(
    `SELECT u.id, u.school_id, u.username, u.full_name, u.email,
            u.password_hash, u.mfa_enabled, u.mfa_secret_encrypted, u.account_status,
            u.failed_login_attempts, u.locked_until, r.code AS role_code,
            r.is_privileged
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.username) = LOWER($1)`,
    [params.username.trim()]
  );

  const user = userRes.rows[0];
  if (!user) {
    await db.query(
      `INSERT INTO login_events (username_attempted, success, failure_reason, ip_address, user_agent, risk_score)
       VALUES ($1, false, 'INVALID_CREDENTIALS', $2, $3, 15)`,
      [params.username, params.meta.ipAddress, params.meta.userAgent]
    );
    await appendAuditLog(db, {
      actorUsername: params.username,
      action: 'LOGIN_FAILED',
      resourceType: 'auth',
      outcome: 'FAILURE',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: { reason: 'INVALID_CREDENTIALS' },
    });
    await recordSecurityEvent(db, {
      eventCode: 'LOGIN_FAILED',
      category: 'AUTH',
      severity: 'LOW',
      detectionSource: 'AUTH_SERVICE',
      actorUsername: params.username.trim(),
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/login',
      httpStatus: 401,
      userAgent: params.meta.userAgent,
      summary: `Failed password login attempt for unknown username '${params.username.trim()}'.`,
      details: { reason: 'INVALID_CREDENTIALS' },
    });
    return { ok: false as const, status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' };
  }

  if (user.account_status === 'DISABLED') {
    await db.query(
      `INSERT INTO login_events (user_id, username_attempted, success, failure_reason, ip_address, user_agent, risk_score)
       VALUES ($1, $2, false, 'ACCOUNT_DISABLED', $3, $4, 30)`,
      [user.id, user.username, params.meta.ipAddress, params.meta.userAgent]
    );
    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: 'LOGIN_BLOCKED_DISABLED',
      resourceType: 'users',
      resourceId: user.id,
      outcome: 'DENIED',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
    });
    return { ok: false as const, status: 403, code: 'ACCOUNT_DISABLED', message: 'This account has been disabled by administration.' };
  }

  if (
    user.account_status === 'LOCKED_TEMP' &&
    user.locked_until &&
    new Date(user.locked_until).getTime() > Date.now()
  ) {
    await db.query(
      `INSERT INTO login_events (user_id, username_attempted, success, failure_reason, ip_address, user_agent, risk_score)
       VALUES ($1, $2, false, 'ACCOUNT_LOCKED', $3, $4, 50)`,
      [user.id, user.username, params.meta.ipAddress, params.meta.userAgent]
    );
    return {
      ok: false as const,
      status: 423,
      code: 'ACCOUNT_LOCKED',
      message: 'Account temporarily locked due to repeated failed login attempts.',
      lockedUntil: user.locked_until,
    };
  }

  // Expired lockout clears automatically
  if (user.account_status === 'LOCKED_TEMP') {
    await db.query(
      `UPDATE users SET account_status = 'ACTIVE', failed_login_attempts = 0, locked_until = NULL WHERE id = $1`,
      [user.id]
    );
  }

  const passwordValid = await verifyPassword(user.password_hash, params.password);
  if (!passwordValid) {
    const newAttempts = user.failed_login_attempts + 1;
    const shouldLock = newAttempts >= 5;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + 15 * 60 * 1000).toISOString()
      : null;

    await db.query(
      `UPDATE users
       SET failed_login_attempts = $1,
           account_status = CASE WHEN $2 THEN 'LOCKED_TEMP' ELSE account_status END,
           locked_until = $3,
           updated_at = NOW()
       WHERE id = $4`,
      [newAttempts, shouldLock, lockedUntil, user.id]
    );

    await db.query(
      `INSERT INTO login_events (user_id, username_attempted, success, failure_reason, ip_address, user_agent, risk_score)
       VALUES ($1, $2, false, $3, $4, $5, $6)`,
      [
        user.id,
        user.username,
        shouldLock ? 'LOCKED_AFTER_FAILURES' : 'INVALID_PASSWORD',
        params.meta.ipAddress,
        params.meta.userAgent,
        shouldLock ? 70 : 25,
      ]
    );

    if (shouldLock) {
      await db.query(
        `INSERT INTO notifications (school_id, user_id, category, title, message, severity)
         VALUES ($1, $2, 'SECURITY', 'Temporary Login Lockout Triggered', '5 failed login attempts occurred on your account. Review Security Center.', 'ALERT')`,
        [user.school_id, user.id]
      );
    }

    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: shouldLock ? 'ACCOUNT_LOCKED_TEMP' : 'LOGIN_FAILED',
      resourceType: 'auth',
      resourceId: user.id,
      outcome: 'FAILURE',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: { attempts: newAttempts, locked: shouldLock },
    });

    await recordSecurityEvent(db, {
      schoolId: user.school_id,
      eventCode: 'LOGIN_FAILED',
      category: 'AUTH',
      severity: shouldLock ? 'HIGH' : 'LOW',
      detectionSource: 'AUTH_SERVICE',
      actorUsername: user.username,
      actorRole: user.role_code,
      targetUserId: user.id,
      targetResource: user.username,
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/login',
      httpStatus: shouldLock ? 423 : 401,
      userAgent: params.meta.userAgent,
      summary: `Invalid password attempt #${newAttempts} for ${user.username}.`,
      details: { attempts: newAttempts, locked: shouldLock },
    });

    if (shouldLock) {
      await recordSecurityEvent(db, {
        schoolId: user.school_id,
        eventCode: 'ACCOUNT_LOCKED_TEMP',
        category: 'AUTH',
        severity: 'HIGH',
        detectionSource: 'AUTH_SERVICE',
        actorUsername: user.username,
        actorRole: user.role_code,
        targetUserId: user.id,
        targetResource: user.username,
        sourceIp: params.meta.ipAddress,
        httpMethod: 'POST',
        requestPath: '/api/auth/login',
        httpStatus: 423,
        userAgent: params.meta.userAgent,
        summary: `Account ${user.username} temporarily locked after 5 consecutive failed password attempts.`,
        details: { attempts: newAttempts },
      });
      return {
        ok: false as const,
        status: 423,
        code: 'ACCOUNT_LOCKED',
        message: 'Too many failed attempts. Account locked for 15 minutes.',
        lockedUntil,
      };
    }

    return { ok: false as const, status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' };
  }

  // Valid password: reset counters
  await db.query(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1`,
    [user.id]
  );

  const risk = await evaluateLoginRisk(db, user.id, params.meta);
  if (risk.score >= 40) {
    await db.query(
      `INSERT INTO security_alerts (school_id, user_id, severity, alert_type, title, description, signals)
       VALUES ($1, $2, 'MEDIUM', 'LOGIN_RISK_SIGNAL', 'Unusual Login Context Detected', $3, $4::jsonb)`,
      [
        user.school_id,
        user.id,
        `Risk signals observed during login for ${user.username}: ${risk.signals.join(', ')}`,
        JSON.stringify(risk.signals),
      ]
    );
    await db.query(
      `INSERT INTO notifications (school_id, user_id, category, title, message, severity)
       VALUES ($1, $2, 'SECURITY', 'Unusual Login Context Alert', $3, 'WARNING')`,
      [
        user.school_id,
        user.id,
        `Sign-in from ${deriveDeviceLabel(params.meta.userAgent)} raised risk signals (${risk.signals.join(', ')}).`,
      ]
    );
    await recordSecurityEvent(db, {
      schoolId: user.school_id,
      eventCode: 'LOGIN_RISK_SIGNAL',
      category: 'AUTH',
      severity: 'MEDIUM',
      detectionSource: 'RISK_ENGINE',
      actorUserId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      targetUserId: user.id,
      targetResource: user.username,
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/login',
      httpStatus: 200,
      userAgent: params.meta.userAgent,
      summary: `Elevated login risk (${risk.score}) for ${user.username}: ${risk.signals.join(', ')}.`,
      details: { riskScore: risk.score, signals: risk.signals },
    });
  }

  // Mandatory MFA for Director (or any MFA-enabled user with an enrolled secret)
  if (user.mfa_enabled && user.mfa_secret_encrypted) {
    const challengeToken = randomTokenHex(24);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    await db.query(
      `INSERT INTO mfa_challenges (
         user_id, challenge_token_hash, purpose, ip_address, user_agent, risk_score, expires_at
       ) VALUES ($1, $2, 'LOGIN', $3, $4, $5, $6)`,
      [
        user.id,
        sha256Hex(challengeToken),
        params.meta.ipAddress,
        params.meta.userAgent,
        risk.score,
        expiresAt,
      ]
    );

    return {
      ok: true as const,
      status: 'MFA_REQUIRED' as const,
      challengeToken,
      expiresAt,
      riskScore: risk.score,
      riskSignals: risk.signals,
      username: user.username,
    };
  }

  // Mandatory MFA enrollment for privileged roles (is_privileged = true)
  if (user.is_privileged) {
    // Invalidate any stale unconsumed enrollment challenges before issuing a fresh QR secret
    await db.query(
      `UPDATE mfa_challenges
       SET consumed_at = NOW()
       WHERE user_id = $1 AND purpose = 'ENROLLMENT' AND consumed_at IS NULL`,
      [user.id]
    );

    const issuer = 'AMHSMS Director Portal';
    const secret = generateTotpSecret();
    const challengeToken = randomTokenHex(24);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const uri = buildOtpAuthUri({
      issuer,
      accountName: user.username,
      secretBase32: secret,
    });
    const qrDataUrl = await generateTotpQrDataUrl(uri);

    await db.query(
      `INSERT INTO mfa_challenges (
         user_id, challenge_token_hash, purpose, pending_secret_encrypted,
         ip_address, user_agent, risk_score, expires_at
       ) VALUES ($1, $2, 'ENROLLMENT', $3, $4, $5, $6, $7)`,
      [
        user.id,
        sha256Hex(challengeToken),
        encryptAesGcm(secret),
        params.meta.ipAddress,
        params.meta.userAgent,
        risk.score,
        expiresAt,
      ]
    );

    return {
      ok: true as const,
      status: 'MFA_ENROLLMENT_REQUIRED' as const,
      challengeToken,
      expiresAt,
      qrDataUrl,
      manualSecret: secret,
      issuer,
      username: user.username,
    };
  }

  // Non-Director non-MFA account (e.g. Teacher testing RBAC boundaries)
  await db.query(
    `INSERT INTO login_events (user_id, username_attempted, success, mfa_used, ip_address, user_agent, risk_score, risk_signals)
     VALUES ($1, $2, true, 'NONE', $3, $4, $5, $6::jsonb)`,
    [
      user.id,
      user.username,
      params.meta.ipAddress,
      params.meta.userAgent,
      risk.score,
      JSON.stringify(risk.signals),
    ]
  );

  const session = await issueSessionForUser(db, {
    userId: user.id,
    schoolId: user.school_id,
    username: user.username,
    roleCode: user.role_code,
    mfaVerified: false,
    meta: params.meta,
  });

  return {
    ok: true as const,
    status: 'AUTHENTICATED' as const,
    ...session,
  };
}

export async function verifyMfaChallenge(
  db: DbClient,
  params: {
    challengeToken: string;
    code: string;
    isRecoveryCode?: boolean;
    meta: ClientMeta;
  }
) {
  const tokenHash = sha256Hex(params.challengeToken);
  const chRes = await db.query<{
    id: string;
    user_id: string;
    purpose: string;
    attempts: number;
    expires_at: string;
    consumed_at: string | null;
  }>(
    `SELECT id, user_id, purpose, attempts, expires_at, consumed_at
     FROM mfa_challenges
     WHERE challenge_token_hash = $1`,
    [tokenHash]
  );

  const challenge = chRes.rows[0];
  if (!challenge || challenge.purpose !== 'LOGIN') {
    return { ok: false as const, status: 401, code: 'INVALID_CHALLENGE', message: 'Invalid MFA challenge.' };
  }
  if (challenge.attempts >= 5) {
    if (!challenge.consumed_at) {
      await db.query(`UPDATE mfa_challenges SET consumed_at = NOW() WHERE id = $1`, [challenge.id]);
    }
    return { ok: false as const, status: 429, code: 'MFA_MAX_ATTEMPTS', message: 'Too many failed MFA attempts. Restart login.' };
  }
  if (challenge.consumed_at) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_CONSUMED', message: 'MFA challenge has already been used.' };
  }
  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_EXPIRED', message: 'MFA challenge expired. Please sign in again.' };
  }

  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    account_status: string;
    mfa_secret_encrypted: string | null;
    mfa_last_used_step: string | number | null;
    role_code: string;
  }>(
    `SELECT u.id, u.school_id, u.username, u.account_status,
            u.mfa_secret_encrypted, u.mfa_last_used_step, r.code AS role_code
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1`,
    [challenge.user_id]
  );

  const user = userRes.rows[0];
  if (!user || user.account_status !== 'ACTIVE') {
    return { ok: false as const, status: 403, code: 'ACCOUNT_UNAVAILABLE', message: 'Account is unavailable.' };
  }

  const recordFailedMfaAttempt = async (opts: {
    failureReason: string;
    mfaUsed: 'TOTP' | 'RECOVERY_CODE';
    riskScore: number;
    auditAction: string;
    errorCode: 'INVALID_RECOVERY_CODE' | 'MFA_CODE_REPLAYED' | 'INVALID_MFA_CODE';
    errorMessage: string;
  }) => {
    const newAttempts = challenge.attempts + 1;
    const lockedOut = newAttempts >= 5;

    await db.query(
      `UPDATE mfa_challenges
       SET attempts = $1,
           consumed_at = CASE WHEN $2 THEN NOW() ELSE consumed_at END
       WHERE id = $3`,
      [newAttempts, lockedOut, challenge.id]
    );
    await db.query(
      `INSERT INTO login_events (user_id, username_attempted, success, failure_reason, mfa_used, ip_address, user_agent, risk_score)
       VALUES ($1, $2, false, $3, $4, $5, $6, $7)`,
      [user.id, user.username, opts.failureReason, opts.mfaUsed, params.meta.ipAddress, params.meta.userAgent, lockedOut ? 70 : opts.riskScore]
    );
    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: lockedOut ? 'MFA_MAX_ATTEMPTS_LOCKOUT' : opts.auditAction,
      resourceType: 'auth',
      resourceId: challenge.id,
      outcome: lockedOut ? 'DENIED' : 'FAILURE',
      classification: 'RESTRICTED',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: { attempts: newAttempts, lockedOut, reason: opts.failureReason },
    });

    await recordSecurityEvent(db, {
      schoolId: user.school_id,
      eventCode: lockedOut ? 'MFA_MAX_ATTEMPTS_LOCKOUT' : opts.auditAction,
      category: 'AUTH',
      severity: lockedOut || opts.failureReason === 'MFA_CODE_REPLAYED' ? 'HIGH' : 'MEDIUM',
      detectionSource: 'MFA_VERIFIER',
      actorUserId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      targetUserId: user.id,
      targetResource: user.username,
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/mfa/verify',
      httpStatus: lockedOut ? 429 : 401,
      userAgent: params.meta.userAgent,
      summary: lockedOut
        ? `MFA challenge locked after 5 failed attempts for ${user.username}.`
        : `MFA verification failed (${opts.failureReason}) for ${user.username}.`,
      details: { attempts: newAttempts, lockedOut, mfaUsed: opts.mfaUsed },
    });

    if (lockedOut) {
      return { ok: false as const, status: 429, code: 'MFA_MAX_ATTEMPTS', message: 'Too many failed MFA attempts. Restart login.' };
    }
    return { ok: false as const, status: 401, code: opts.errorCode, message: opts.errorMessage };
  };

  let mfaMethod = 'TOTP';

  if (params.isRecoveryCode) {
    mfaMethod = 'RECOVERY_CODE';
    const codes = await db.query<{ id: string; code_hash: string }>(
      `SELECT id, code_hash FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
      [user.id]
    );
    const matched = codes.rows.find((c) =>
      verifyRecoveryCodeHash(c.code_hash, params.code)
    );
    if (!matched) {
      return recordFailedMfaAttempt({
        failureReason: 'INVALID_RECOVERY_CODE',
        mfaUsed: 'RECOVERY_CODE',
        riskScore: 45,
        auditAction: 'MFA_RECOVERY_FAILED',
        errorCode: 'INVALID_RECOVERY_CODE',
        errorMessage: 'Invalid or already used recovery code.',
      });
    }
    const usedRes = await db.query<{ id: string }>(
      `UPDATE mfa_recovery_codes SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING id`,
      [matched.id]
    );
    if (usedRes.rowCount === 0) {
      return recordFailedMfaAttempt({
        failureReason: 'RECOVERY_CODE_REUSED',
        mfaUsed: 'RECOVERY_CODE',
        riskScore: 55,
        auditAction: 'MFA_RECOVERY_FAILED',
        errorCode: 'INVALID_RECOVERY_CODE',
        errorMessage: 'Invalid or already used recovery code.',
      });
    }
    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: 'MFA_RECOVERY_CODE_USED',
      resourceType: 'mfa_recovery_codes',
      resourceId: matched.id,
      outcome: 'SUCCESS',
      classification: 'RESTRICTED',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
    });
  } else {
    if (!user.mfa_secret_encrypted) {
      return { ok: false as const, status: 400, code: 'MFA_NOT_ENROLLED', message: 'MFA is not enrolled.' };
    }
    const secretBase32 = decryptAesGcm(user.mfa_secret_encrypted);
    const lastStep =
      user.mfa_last_used_step !== null ? Number(user.mfa_last_used_step) : null;

    const check = verifyTotpWithReplayGuard({
      secretBase32,
      code: params.code,
      lastUsedStep: lastStep,
    });

    if (check.replayed) {
      await db.query(
        `INSERT INTO security_alerts (school_id, user_id, severity, alert_type, title, description, signals)
         VALUES ($1, $2, 'HIGH', 'MFA_REPLAY_ATTEMPT', 'TOTP Code Replay Attempt Blocked', 'A previously consumed 6-digit MFA code was resubmitted.', '["TOTP_REPLAY"]'::jsonb)`,
        [user.school_id, user.id]
      );
      return recordFailedMfaAttempt({
        failureReason: 'MFA_CODE_REPLAYED',
        mfaUsed: 'TOTP',
        riskScore: 60,
        auditAction: 'MFA_REPLAY_BLOCKED',
        errorCode: 'MFA_CODE_REPLAYED',
        errorMessage: 'Verification code already used. Wait for the next 30-second code.',
      });
    }

    if (!check.valid || check.matchedStep === null) {
      return recordFailedMfaAttempt({
        failureReason: 'INVALID_MFA_CODE',
        mfaUsed: 'TOTP',
        riskScore: 35,
        auditAction: 'MFA_VERIFICATION_FAILED',
        errorCode: 'INVALID_MFA_CODE',
        errorMessage: 'Invalid authenticator code.',
      });
    }

    await db.query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [
      check.matchedStep,
      user.id,
    ]);
  }

  const consumedRes = await db.query<{ id: string }>(
    `UPDATE mfa_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`,
    [challenge.id]
  );
  if (consumedRes.rowCount === 0) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_CONSUMED', message: 'MFA challenge has already been used.' };
  }

  await db.query(
    `INSERT INTO login_events (user_id, username_attempted, success, mfa_used, ip_address, user_agent, risk_score)
     VALUES ($1, $2, true, $3, $4, $5, 0)`,
    [user.id, user.username, mfaMethod, params.meta.ipAddress, params.meta.userAgent]
  );

  const session = await issueSessionForUser(db, {
    userId: user.id,
    schoolId: user.school_id,
    username: user.username,
    roleCode: user.role_code,
    mfaVerified: true,
    meta: params.meta,
  });

  await appendAuditLog(db, {
    schoolId: user.school_id,
    actorId: user.id,
    actorUsername: user.username,
    actorRole: user.role_code,
    action: 'MFA_LOGIN_SUCCESS',
    resourceType: 'auth',
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
    metadata: { mfaMethod },
  });

  return { ok: true as const, ...session };
}

export async function confirmMfaEnrollment(
  db: DbClient,
  params: { challengeToken: string; code: string; meta: ClientMeta }
) {
  const tokenHash = sha256Hex(params.challengeToken);
  const chRes = await db.query<{
    id: string;
    user_id: string;
    purpose: string;
    pending_secret_encrypted: string | null;
    attempts: number;
    expires_at: string;
    consumed_at: string | null;
  }>(
    `SELECT id, user_id, purpose, pending_secret_encrypted, attempts, expires_at, consumed_at
     FROM mfa_challenges WHERE challenge_token_hash = $1`,
    [tokenHash]
  );

  const ch = chRes.rows[0];
  if (!ch || ch.purpose !== 'ENROLLMENT' || !ch.pending_secret_encrypted) {
    return { ok: false as const, status: 400, code: 'INVALID_ENROLLMENT', message: 'Invalid MFA enrollment challenge.' };
  }
  if (ch.attempts >= 5) {
    if (!ch.consumed_at) {
      await db.query(`UPDATE mfa_challenges SET consumed_at = NOW() WHERE id = $1`, [ch.id]);
    }
    return { ok: false as const, status: 429, code: 'MFA_MAX_ATTEMPTS', message: 'Too many failed MFA enrollment attempts. Restart sign-in.' };
  }
  if (ch.consumed_at) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_CONSUMED', message: 'Enrollment challenge has already been used.' };
  }
  if (new Date(ch.expires_at).getTime() <= Date.now()) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_EXPIRED', message: 'Enrollment challenge expired. Please sign in again.' };
  }

  const userRes = await db.query<{
    school_id: string;
    username: string;
    account_status: string;
    role_code: string;
  }>(
    `SELECT u.school_id, u.username, u.account_status, r.code AS role_code
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [ch.user_id]
  );
  const u = userRes.rows[0];
  if (!u || u.account_status !== 'ACTIVE') {
    return { ok: false as const, status: 403, code: 'ACCOUNT_UNAVAILABLE', message: 'Account is unavailable.' };
  }

  const secretBase32 = decryptAesGcm(ch.pending_secret_encrypted);
  const check = verifyTotpWithReplayGuard({
    secretBase32,
    code: params.code,
    lastUsedStep: null,
  });

  if (!check.valid || check.matchedStep === null) {
    const newAttempts = ch.attempts + 1;
    const lockedOut = newAttempts >= 5;
    await db.query(
      `UPDATE mfa_challenges
       SET attempts = $1,
           consumed_at = CASE WHEN $2 THEN NOW() ELSE consumed_at END
       WHERE id = $3`,
      [newAttempts, lockedOut, ch.id]
    );
    await db.query(
      `INSERT INTO login_events (user_id, username_attempted, success, failure_reason, mfa_used, ip_address, user_agent, risk_score)
       VALUES ($1, $2, false, $3, 'TOTP_ENROLLMENT', $4, $5, $6)`,
      [ch.user_id, u.username, lockedOut ? 'MFA_ENROLLMENT_MAX_ATTEMPTS' : 'INVALID_ENROLLMENT_TOTP', params.meta.ipAddress, params.meta.userAgent, lockedOut ? 65 : 30]
    );
    await appendAuditLog(db, {
      schoolId: u.school_id,
      actorId: ch.user_id,
      actorUsername: u.username,
      actorRole: u.role_code,
      action: lockedOut ? 'MFA_ENROLLMENT_LOCKOUT' : 'MFA_ENROLLMENT_FAILED',
      resourceType: 'mfa_challenges',
      resourceId: ch.id,
      outcome: lockedOut ? 'DENIED' : 'FAILURE',
      classification: 'RESTRICTED',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: { attempts: newAttempts, lockedOut },
    });
    await recordSecurityEvent(db, {
      schoolId: u.school_id,
      eventCode: lockedOut ? 'MFA_MAX_ATTEMPTS_LOCKOUT' : 'MFA_VERIFICATION_FAILED',
      category: 'AUTH',
      severity: lockedOut ? 'HIGH' : 'MEDIUM',
      detectionSource: 'MFA_ENROLLMENT_VERIFIER',
      actorUserId: ch.user_id,
      actorUsername: u.username,
      actorRole: u.role_code,
      targetUserId: ch.user_id,
      targetResource: u.username,
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/mfa/enroll/confirm',
      httpStatus: lockedOut ? 429 : 401,
      userAgent: params.meta.userAgent,
      summary: lockedOut
        ? `MFA enrollment challenge locked after 5 failed confirmation attempts for ${u.username}.`
        : `Invalid 6-digit TOTP entered during MFA enrollment confirmation for ${u.username}.`,
      details: { attempts: newAttempts, lockedOut },
    });
    if (lockedOut) {
      return { ok: false as const, status: 429, code: 'MFA_MAX_ATTEMPTS', message: 'Too many failed MFA enrollment attempts. Restart sign-in.' };
    }
    return { ok: false as const, status: 401, code: 'INVALID_MFA_CODE', message: 'Invalid confirmation code from authenticator.' };
  }

  const recoveryCodes = generateRecoveryCodeBatch(10);

  const enrolled = await db.withTransaction(async (tx) => {
    const consumedRes = await tx.query<{ id: string }>(
      `UPDATE mfa_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`,
      [ch.id]
    );
    if (consumedRes.rowCount === 0) {
      return false;
    }

    await tx.query(
      `UPDATE users
       SET mfa_enabled = true,
           mfa_enrolled_at = NOW(),
           mfa_secret_encrypted = $1,
           mfa_last_used_step = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [ch.pending_secret_encrypted, check.matchedStep, ch.user_id]
    );
    await tx.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [ch.user_id]);
    for (const rc of recoveryCodes) {
      await tx.query(
        `INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
        [ch.user_id, hashRecoveryCode(rc)]
      );
    }
    await tx.query(
      `INSERT INTO login_events (user_id, username_attempted, success, mfa_used, ip_address, user_agent, risk_score)
       VALUES ($1, $2, true, 'TOTP_ENROLLMENT', $3, $4, 0)`,
      [ch.user_id, u.username, params.meta.ipAddress, params.meta.userAgent]
    );
    await appendAuditLog(tx, {
      schoolId: u.school_id,
      actorId: ch.user_id,
      actorUsername: u.username,
      actorRole: u.role_code,
      action: 'MFA_ENROLLED',
      resourceType: 'users',
      resourceId: ch.user_id,
      outcome: 'SUCCESS',
      classification: 'RESTRICTED',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: { recoveryCodesIssued: recoveryCodes.length },
    });
    return true;
  });

  if (!enrolled) {
    return { ok: false as const, status: 401, code: 'CHALLENGE_CONSUMED', message: 'Enrollment challenge has already been used.' };
  }

  const session = await issueSessionForUser(db, {
    userId: ch.user_id,
    schoolId: u.school_id,
    username: u.username,
    roleCode: u.role_code,
    mfaVerified: true,
    meta: params.meta,
  });

  return {
    ok: true as const,
    recoveryCodes,
    ...session,
  };
}

export async function performStepUpVerification(
  db: DbClient,
  params: {
    sessionId: string;
    userId: string;
    password?: string;
    totpCode?: string;
    meta: ClientMeta;
  }
) {
  const userRes = await db.query<{
    school_id: string;
    username: string;
    password_hash: string;
    mfa_secret_encrypted: string | null;
    mfa_last_used_step: string | number | null;
    role_code: string;
  }>(
    `SELECT u.school_id, u.username, u.password_hash, u.mfa_secret_encrypted,
            u.mfa_last_used_step, r.code AS role_code
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [params.userId]
  );
  const user = userRes.rows[0];
  if (!user) {
    return { ok: false as const, status: 404, message: 'User not found.' };
  }

  let verified = false;
  let method = '';

  if (params.totpCode && user.mfa_secret_encrypted) {
    const secret = decryptAesGcm(user.mfa_secret_encrypted);
    const check = verifyTotpWithReplayGuard({
      secretBase32: secret,
      code: params.totpCode,
      lastUsedStep:
        user.mfa_last_used_step !== null ? Number(user.mfa_last_used_step) : null,
    });
    if (check.valid && check.matchedStep !== null) {
      verified = true;
      method = 'TOTP';
      await db.query(`UPDATE users SET mfa_last_used_step = $1 WHERE id = $2`, [
        check.matchedStep,
        params.userId,
      ]);
    }
  } else if (params.password) {
    verified = await verifyPassword(user.password_hash, params.password);
    method = 'PASSWORD';
  }

  if (!verified) {
    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: params.userId,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: 'STEP_UP_FAILED',
      resourceType: 'sessions',
      resourceId: params.sessionId,
      outcome: 'FAILURE',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
    });
    return { ok: false as const, status: 401, message: 'Step-up verification failed.' };
  }

  // Rotate session ID on privilege elevation
  const rotatedToken = randomTokenHex(32);
  await db.query(
    `UPDATE sessions
     SET token_hash = $1, step_up_verified_at = NOW(), last_activity_at = NOW()
     WHERE id = $2 AND revoked_at IS NULL`,
    [sha256Hex(rotatedToken), params.sessionId]
  );

  await appendAuditLog(db, {
    schoolId: user.school_id,
    actorId: params.userId,
    actorUsername: user.username,
    actorRole: user.role_code,
    action: 'STEP_UP_VERIFIED',
    resourceType: 'sessions',
    resourceId: params.sessionId,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
    metadata: { method },
  });

  return {
    ok: true as const,
    rotatedSessionToken: rotatedToken,
    stepUpVerifiedAt: new Date().toISOString(),
  };
}

export async function changeDirectorPassword(
  db: DbClient,
  params: {
    userId: string;
    currentSessionId: string;
    currentPassword: string;
    newPassword: string;
    meta: ClientMeta;
  }
) {
  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    full_name: string;
    email: string;
    password_hash: string;
    role_code: string;
  }>(
    `SELECT u.id, u.school_id, u.username, u.full_name, u.email, u.password_hash, r.code AS role_code
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [params.userId]
  );
  const user = userRes.rows[0];
  if (!user) return { ok: false as const, status: 404, message: 'User not found.' };

  const currentOk = await verifyPassword(user.password_hash, params.currentPassword);
  if (!currentOk) {
    return { ok: false as const, status: 401, message: 'Current password is incorrect.' };
  }

  const strength = validatePasswordStrength(params.newPassword, {
    username: user.username,
    email: user.email,
    fullName: user.full_name,
  });
  if (!strength.valid) {
    return { ok: false as const, status: 400, message: strength.errors.join(' ') };
  }

  // Prevent reusing any of last 5 passwords
  const hist = await db.query<{ password_hash: string }>(
    `SELECT password_hash FROM password_history WHERE user_id = $1 ORDER BY changed_at DESC LIMIT 5`,
    [user.id]
  );
  for (const row of hist.rows) {
    if (await verifyPassword(row.password_hash, params.newPassword)) {
      return { ok: false as const, status: 400, message: 'New password cannot match any of your last 5 passwords.' };
    }
  }

  const newHash = await hashPassword(params.newPassword);
  const rotatedToken = randomTokenHex(32);

  await db.withTransaction(async (tx) => {
    await tx.query(
      `UPDATE users SET password_hash = $1, password_changed_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [newHash, user.id]
    );
    await tx.query(
      `INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`,
      [user.id, newHash]
    );
    // Rotate current session and revoke all other sessions
    await tx.query(
      `UPDATE sessions SET token_hash = $1, last_activity_at = NOW() WHERE id = $2`,
      [sha256Hex(rotatedToken), params.currentSessionId]
    );
    await tx.query(
      `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'PASSWORD_CHANGED' WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [user.id, params.currentSessionId]
    );
  });

  await appendAuditLog(db, {
    schoolId: user.school_id,
    actorId: user.id,
    actorUsername: user.username,
    actorRole: user.role_code,
    action: 'PASSWORD_CHANGED',
    resourceType: 'users',
    resourceId: user.id,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
  });

  return { ok: true as const, rotatedSessionToken: rotatedToken };
}

export async function initiateVerifiedRecovery(
  db: DbClient,
  params: { username: string; recoveryCode: string; meta: ClientMeta }
) {
  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    role_code: string;
  }>(
    `SELECT u.id, u.school_id, u.username, r.code AS role_code
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.username) = LOWER($1)`,
    [params.username.trim()]
  );
  const user = userRes.rows[0];
  if (!user) {
    return { ok: false as const, status: 400, message: 'Recovery verification failed.' };
  }

  const codes = await db.query<{ id: string; code_hash: string }>(
    `SELECT id, code_hash FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL`,
    [user.id]
  );
  const matched = codes.rows.find((c) =>
    verifyRecoveryCodeHash(c.code_hash, params.recoveryCode)
  );
  if (!matched) {
    await appendAuditLog(db, {
      schoolId: user.school_id,
      actorId: user.id,
      actorUsername: user.username,
      actorRole: user.role_code,
      action: 'RECOVERY_FAILED',
      resourceType: 'users',
      resourceId: user.id,
      outcome: 'FAILURE',
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
    });
    await recordSecurityEvent(db, {
      schoolId: user.school_id,
      eventCode: 'RECOVERY_FAILED',
      category: 'AUTH',
      severity: 'MEDIUM',
      detectionSource: 'ACCOUNT_RECOVERY',
      actorUsername: user.username,
      actorRole: user.role_code,
      targetUserId: user.id,
      targetResource: user.username,
      sourceIp: params.meta.ipAddress,
      httpMethod: 'POST',
      requestPath: '/api/auth/recovery/initiate',
      httpStatus: 401,
      userAgent: params.meta.userAgent,
      summary: `Invalid or reused recovery code submitted for ${user.username}.`,
    });
    return { ok: false as const, status: 401, message: 'Invalid or already consumed recovery code.' };
  }

  const resetToken = randomTokenHex(24);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await db.withTransaction(async (tx) => {
    await tx.query(`UPDATE mfa_recovery_codes SET used_at = NOW() WHERE id = $1`, [matched.id]);
    await tx.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, verified_recovery_method, expires_at)
       VALUES ($1, $2, 'VERIFIED_RECOVERY_CODE', $3)`,
      [user.id, sha256Hex(resetToken), expiresAt]
    );
  });

  await appendAuditLog(db, {
    schoolId: user.school_id,
    actorId: user.id,
    actorUsername: user.username,
    actorRole: user.role_code,
    action: 'ACCOUNT_RECOVERY_INITIATED',
    resourceType: 'password_reset_tokens',
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
  });

  return { ok: true as const, resetToken, expiresAt };
}

export async function completePasswordReset(
  db: DbClient,
  params: { resetToken: string; newPassword: string; meta: ClientMeta }
) {
  const tokenRes = await db.query<{
    id: string;
    user_id: string;
    expires_at: string;
    used_at: string | null;
  }>(
    `SELECT id, user_id, expires_at, used_at
     FROM password_reset_tokens WHERE token_hash = $1`,
    [sha256Hex(params.resetToken)]
  );
  const tokenRow = tokenRes.rows[0];
  if (!tokenRow || tokenRow.used_at || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
    return { ok: false as const, status: 400, message: 'Reset token is invalid, expired, or already used.' };
  }

  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    full_name: string;
    email: string;
    role_code: string;
  }>(
    `SELECT u.id, u.school_id, u.username, u.full_name, u.email, r.code AS role_code
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [tokenRow.user_id]
  );
  const user = userRes.rows[0]!;

  const strength = validatePasswordStrength(params.newPassword, {
    username: user.username,
    email: user.email,
    fullName: user.full_name,
  });
  if (!strength.valid) {
    return { ok: false as const, status: 400, message: strength.errors.join(' ') };
  }

  const newHash = await hashPassword(params.newPassword);

  await db.withTransaction(async (tx) => {
    await tx.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [tokenRow.id]);
    await tx.query(
      `UPDATE users
       SET password_hash = $1,
           password_changed_at = NOW(),
           account_status = 'ACTIVE',
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [newHash, user.id]
    );
    await tx.query(`INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`, [user.id, newHash]);
    await tx.query(
      `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'ACCOUNT_RECOVERY_RESET' WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id]
    );
  });

  await db.query(
    `INSERT INTO security_alerts (school_id, user_id, severity, alert_type, title, description)
     VALUES ($1, $2, 'HIGH', 'ACCOUNT_RECOVERY_COMPLETED', 'Account Recovery Password Reset Completed', 'Director credentials were reset via verified recovery procedure and all prior sessions were revoked.')`,
    [user.school_id, user.id]
  );

  await appendAuditLog(db, {
    schoolId: user.school_id,
    actorId: user.id,
    actorUsername: user.username,
    actorRole: user.role_code,
    action: 'ACCOUNT_RECOVERY_COMPLETED',
    resourceType: 'users',
    resourceId: user.id,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.meta.ipAddress,
    userAgent: params.meta.userAgent,
  });

  return { ok: true as const };
}
