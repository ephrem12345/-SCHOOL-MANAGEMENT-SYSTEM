import crypto from 'node:crypto';
import { type DbClient } from '../db/connection.js';
import { appendAuditLog, redactSensitiveMetadata, verifyAuditChain } from './auditService.js';
import { socEventBus } from './socEventBus.js';

export function generateSocCode(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export type SocCategory =
  | 'AUTH'
  | 'AUTHZ'
  | 'APP'
  | 'DB'
  | 'INSIDER'
  | 'NETWORK'
  | 'DATA_PROTECTION'
  | 'ENDPOINT'
  | 'SYSTEM';

export type SocSeverity = 'INFORMATIONAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface RecordSecurityEventInput {
  schoolId?: string | null;
  eventCode: string;
  category: SocCategory;
  severity: SocSeverity;
  detectionSource: string;
  actorUserId?: string | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  targetUserId?: string | null;
  targetResource?: string | null;
  targetDomain?: string | null;
  sourceIp?: string | null;
  requestOrigin?: string | null;
  httpMethod?: string | null;
  requestPath?: string | null;
  httpStatus?: number | null;
  userAgent?: string | null;
  correlationKey?: string | null;
  summary: string;
  details?: Record<string, unknown>;
  ruleCodeHint?: string;
}

const SEVERITY_RANK: Record<SocSeverity, number> = {
  INFORMATIONAL: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

function maxSeverity(a: SocSeverity, b: SocSeverity): SocSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

function classifyGeoFromIp(ip: string | null | undefined): { country: string | null; city: string | null } {
  if (!ip) return { country: null, city: null };
  const normalized = ip.replace(/^::ffff:/, '').trim();
  if (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized.startsWith('10.') ||
    normalized.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized)
  ) {
    return { country: 'Local / Campus LAN', city: 'Aykel Campus' };
  }
  return { country: 'External (Approx. Unresolved)', city: null };
}

async function resolveSchoolId(db: DbClient, provided?: string | null): Promise<string | null> {
  if (provided) return provided;
  const res = await db.query<{ id: string }>(`SELECT id FROM schools ORDER BY updated_at DESC LIMIT 1`);
  return res.rows[0]?.id ?? null;
}

export async function createOrGroupSecurityNotification(
  db: DbClient,
  params: {
    schoolId: string;
    category: string;
    severity: SocSeverity;
    title: string;
    message: string;
    dedupKey: string;
    recipientUserId?: string | null;
  }
): Promise<void> {
  const existing = await db.query<{ id: string; group_count: number }>(
    `SELECT id, group_count
     FROM security_notifications
     WHERE school_id = $1
       AND dedup_key = $2
       AND read_at IS NULL
       AND created_at >= NOW() - INTERVAL '15 minutes'
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.schoolId, params.dedupKey]
  );

  if (existing.rows[0]) {
    await db.query(
      `UPDATE security_notifications
       SET group_count = group_count + 1,
           severity = $1,
           message = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [params.severity, params.message, existing.rows[0].id]
    );
    return;
  }

  await db.query(
    `INSERT INTO security_notifications (
       school_id, recipient_user_id, category, severity, title, message, dedup_key, channel, delivery_status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'IN_APP', 'DELIVERED')`,
    [
      params.schoolId,
      params.recipientUserId ?? null,
      params.category,
      params.severity,
      params.title,
      params.message,
      params.dedupKey,
    ]
  );
}

async function ensureIncidentForAlert(
  db: DbClient,
  params: {
    schoolId: string;
    alertId: string;
    title: string;
    category: string;
    severity: SocSeverity;
    detectionSource: string;
    affectedAccount: string | null;
    affectedSystem: string | null;
    evidenceRef: Record<string, unknown>;
  }
): Promise<string> {
  // Check if an open incident for the same category + affected target already exists
  const existing = await db.query<{ id: string }>(
    `SELECT id
     FROM security_incidents
     WHERE school_id = $1
       AND category = $2
       AND COALESCE(affected_account, '') = COALESCE($3, '')
       AND status NOT IN ('RESOLVED', 'CLOSED')
       AND last_activity_at >= NOW() - INTERVAL '2 hours'
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.schoolId, params.category, params.affectedAccount]
  );

  if (existing.rows[0]) {
    const incId = existing.rows[0].id;
    await db.query(
      `UPDATE security_incidents
       SET last_activity_at = NOW(),
           severity = CASE
             WHEN $1 IN ('CRITICAL') THEN 'CRITICAL'
             WHEN $1 = 'HIGH' AND severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM') THEN 'HIGH'
             ELSE severity
           END,
           evidence_refs = evidence_refs || $2::jsonb,
           updated_at = NOW()
       WHERE id = $3`,
      [params.severity, JSON.stringify([params.evidenceRef]), incId]
    );
    await db.query(`UPDATE security_alerts SET incident_id = $1 WHERE id = $2`, [incId, params.alertId]);
    return incId;
  }

  const code = generateSocCode('INC');
  const slaHours = params.severity === 'CRITICAL' ? 2 : params.severity === 'HIGH' ? 8 : 24;
  const slaDue = new Date(Date.now() + slaHours * 3600 * 1000).toISOString();

  // Assign default active SECURITY_OFFICER if present
  const officerRes = await db.query<{ id: string }>(
    `SELECT u.id
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.school_id = $1 AND r.code = 'SECURITY_OFFICER' AND u.account_status = 'ACTIVE'
     ORDER BY u.created_at ASC
     LIMIT 1`,
    [params.schoolId]
  );

  const created = await db.query<{ id: string; incident_code: string }>(
    `INSERT INTO security_incidents (
       school_id, incident_code, title, category, severity, detection_source,
       affected_account, affected_system, evidence_refs, assigned_officer_id,
       status, sla_due_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, 'NEW', $11)
     RETURNING id, incident_code`,
    [
      params.schoolId,
      code,
      params.title,
      params.category,
      params.severity,
      params.detectionSource,
      params.affectedAccount,
      params.affectedSystem,
      JSON.stringify([params.evidenceRef]),
      officerRes.rows[0]?.id ?? null,
      slaDue,
    ]
  );

  const incId = created.rows[0]!.id;
  await db.query(
    `INSERT INTO security_incident_history (
       incident_id, actor_name, actor_role, action, from_status, to_status, note, metadata
     ) VALUES ($1, 'AMHSMS Correlation Engine', 'SYSTEM', 'INCIDENT_CREATED', NULL, 'NEW', $2, $3::jsonb)`,
    [
      incId,
      `Automatically correlated from ${params.detectionSource} alert.`,
      JSON.stringify({ alertId: params.alertId, severity: params.severity }),
    ]
  );

  await db.query(`UPDATE security_alerts SET incident_id = $1 WHERE id = $2`, [incId, params.alertId]);

  socEventBus.publish({
    type: 'INCIDENT_UPDATE',
    schoolId: params.schoolId,
    timestamp: new Date().toISOString(),
    data: {
      incidentId: incId,
      incidentCode: created.rows[0]!.incident_code,
      title: params.title,
      severity: params.severity,
      status: 'NEW',
    },
  });

  return incId;
}

async function upsertCorrelatedAlert(
  db: DbClient,
  params: {
    schoolId: string;
    eventId: string;
    userId?: string | null;
    ruleCode: string;
    category: SocCategory;
    severity: SocSeverity;
    source: string;
    title: string;
    description: string;
    fingerprint: string;
    windowSeconds: number;
    signals: string[];
    autoCreateIncident: boolean;
    affectedAccount: string | null;
    affectedSystem: string | null;
    recommendedAction: string;
  }
): Promise<string> {
  const existing = await db.query<{ id: string; severity: string; incident_id: string | null }>(
    `SELECT id, severity, incident_id
     FROM security_alerts
     WHERE school_id = $1
       AND fingerprint = $2
       AND status IN ('OPEN', 'ACKNOWLEDGED')
       AND last_seen_at >= NOW() - ($3::int * INTERVAL '1 second')
     ORDER BY created_at DESC
     LIMIT 1`,
    [params.schoolId, params.fingerprint, params.windowSeconds]
  );

  let alertId: string;
  if (existing.rows[0]) {
    alertId = existing.rows[0].id;
    const upgradedSeverity = maxSeverity(existing.rows[0].severity as SocSeverity, params.severity);
    await db.query(
      `UPDATE security_alerts
       SET occurrence_count = occurrence_count + 1,
           last_seen_at = NOW(),
           severity = $1,
           description = $2,
           event_id = $3
       WHERE id = $4`,
      [upgradedSeverity, params.description, params.eventId, alertId]
    );
  } else {
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO security_alerts (
         school_id, user_id, event_id, severity, alert_type, category, source,
         rule_code, fingerprint, title, description, signals, status, recommended_action
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, 'OPEN', $13)
       RETURNING id`,
      [
        params.schoolId,
        params.userId ?? null,
        params.eventId,
        params.severity,
        params.ruleCode,
        params.category,
        params.source,
        params.ruleCode,
        params.fingerprint,
        params.title,
        params.description,
        JSON.stringify(params.signals),
        params.recommendedAction,
      ]
    );
    alertId = inserted.rows[0]!.id;
  }

  if (params.autoCreateIncident) {
    await ensureIncidentForAlert(db, {
      schoolId: params.schoolId,
      alertId,
      title: params.title,
      category: params.category,
      severity: params.severity,
      detectionSource: params.source,
      affectedAccount: params.affectedAccount,
      affectedSystem: params.affectedSystem,
      evidenceRef: {
        eventId: params.eventId,
        alertId,
        ruleCode: params.ruleCode,
        timestamp: new Date().toISOString(),
      },
    });
  }

  if (params.severity === 'HIGH' || params.severity === 'CRITICAL') {
    await createOrGroupSecurityNotification(db, {
      schoolId: params.schoolId,
      category: params.category,
      severity: params.severity,
      title: params.title,
      message: params.description,
      dedupKey: `ALERT:${params.fingerprint}`,
    });
  }

  socEventBus.publish({
    type: 'SECURITY_ALERT',
    schoolId: params.schoolId,
    timestamp: new Date().toISOString(),
    data: {
      alertId,
      ruleCode: params.ruleCode,
      category: params.category,
      severity: params.severity,
      title: params.title,
      fingerprint: params.fingerprint,
    },
  });

  return alertId;
}

const EVENT_TO_RULE_MAP: Record<string, string> = {
  LOGIN_FAILED: 'AUTH_BRUTE_FORCE',
  ACCOUNT_LOCKED_TEMP: 'AUTH_LOCKOUT_TRIGGERED',
  MFA_VERIFICATION_FAILED: 'AUTH_MFA_FAILURE_SPIKE',
  MFA_REPLAY_BLOCKED: 'AUTH_MFA_FAILURE_SPIKE',
  MFA_MAX_ATTEMPTS_LOCKOUT: 'AUTH_MFA_FAILURE_SPIKE',
  RECOVERY_FAILED: 'AUTH_RECOVERY_ABUSE',
  UNAUTHORIZED_PORTAL_ACCESS: 'AUTHZ_UNAUTHORIZED_PORTAL',
  CONFIDENTIAL_RECORD_ACCESS_DENIED: 'AUTHZ_CONFIDENTIAL_ACCESS_DENIED',
  IDOR_PROBE_DETECTED: 'AUTHZ_IDOR_PROBE',
  SELF_REGISTRATION_FORBIDDEN: 'AUTHZ_PRIVILEGE_ESCALATION',
  APP_SQLI_INDICATOR: 'APP_SQLI_INDICATOR',
  APP_XSS_INDICATOR: 'APP_XSS_INDICATOR',
  APP_PATH_TRAVERSAL: 'APP_PATH_TRAVERSAL',
  CSRF_VALIDATION_FAILED: 'APP_CSRF_FAILURE',
  RATE_LIMIT_EXCEEDED: 'APP_RATE_LIMIT_BREACH',
  AUDIT_CHAIN_TAMPERED: 'DB_AUDIT_CHAIN_FAILURE',
  DB_POLICY_VIOLATION: 'DB_UNUSUAL_ACCESS_OR_ERROR',
  SEPARATION_OF_DUTIES_VIOLATION: 'INSIDER_SOD_VIOLATION',
  AUTHORIZED_REPORT_EXPORTED: 'INSIDER_BULK_EXPORT',
  FINALIZED_RECORD_MUTATION_ATTEMPT: 'INSIDER_FINALIZED_EXAM_MUTATION',
};

export async function recordSecurityEvent(
  db: DbClient,
  input: RecordSecurityEventInput
): Promise<string | null> {
  const schoolId = await resolveSchoolId(db, input.schoolId);
  if (!schoolId) return null;

  const safeDetails = redactSensitiveMetadata(input.details);
  const geo = classifyGeoFromIp(input.sourceIp);
  const corrKey =
    input.correlationKey ??
    `${input.eventCode}:${input.sourceIp || 'local'}:${input.actorUsername || input.targetResource || 'system'}`;

  const inserted = await db.query<{ id: string }>(
    `INSERT INTO security_events (
       school_id, event_code, category, severity, detection_source,
       actor_user_id, actor_username, actor_role, target_user_id,
       target_resource, target_domain, source_ip, request_origin,
       http_method, request_path, http_status, user_agent,
       geo_country, geo_city, correlation_key, summary, details
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8, $9,
       $10, $11, $12, $13,
       $14, $15, $16, $17,
       $18, $19, $20, $21, $22::jsonb
     ) RETURNING id`,
    [
      schoolId,
      input.eventCode,
      input.category,
      input.severity,
      input.detectionSource,
      input.actorUserId ?? null,
      input.actorUsername ?? null,
      input.actorRole ?? null,
      input.targetUserId ?? null,
      input.targetResource ?? null,
      input.targetDomain ?? null,
      input.sourceIp ?? null,
      input.requestOrigin ?? null,
      input.httpMethod ?? null,
      input.requestPath ?? null,
      input.httpStatus ?? null,
      input.userAgent ?? null,
      geo.country,
      geo.city,
      corrKey,
      input.summary,
      JSON.stringify(safeDetails),
    ]
  );

  const eventId = inserted.rows[0]!.id;

  // Match against active threat indicators (non-false-positive, unexpired)
  if (input.sourceIp) {
    const cleanIp = input.sourceIp.replace(/^::ffff:/, '').trim();
    const tiMatch = await db.query<{
      id: string;
      provider: string;
      confidence_score: number;
      threat_type: string;
    }>(
      `SELECT id, provider, confidence_score, threat_type
       FROM threat_indicators
       WHERE school_id = $1
         AND indicator_type = 'IP'
         AND indicator = $2
         AND false_positive = false
         AND expires_at > NOW()
       ORDER BY confidence_score DESC
       LIMIT 1`,
      [schoolId, cleanIp]
    );
    if (tiMatch.rows[0]) {
      const m = tiMatch.rows[0];
      await db.query(
        `UPDATE threat_indicators SET matched_count = matched_count + 1, last_matched_at = NOW() WHERE id = $1`,
        [m.id]
      );
      await upsertCorrelatedAlert(db, {
        schoolId,
        eventId,
        userId: input.targetUserId ?? input.actorUserId,
        ruleCode: 'THREAT_INTEL_IP_MATCH',
        category: 'NETWORK',
        severity: m.confidence_score >= 80 ? 'HIGH' : 'MEDIUM',
        source: `THREAT_INTEL:${m.provider}`,
        title: `Source IP Matched Threat Indicator (${m.provider})`,
        description: `Source IP ${cleanIp} matched indicator (${m.threat_type}, confidence ${m.confidence_score}/100). Manual review required before blocking.`,
        fingerprint: `TI_IP:${cleanIp}:${m.provider}`,
        windowSeconds: 900,
        signals: ['THREAT_INTEL_MATCH', m.provider],
        autoCreateIncident: m.confidence_score >= 80,
        affectedAccount: input.actorUsername ?? null,
        affectedSystem: input.requestPath ?? 'AMHSMS API',
        recommendedAction: 'Review indicator confidence and false-positive context before approving IP block.',
      });
    }
  }

  // Evaluate mapped detection rules
  await evaluateCorrelationRules(db, schoolId, eventId, input);

  socEventBus.publish({
    type: 'SECURITY_EVENT',
    schoolId,
    timestamp: new Date().toISOString(),
    data: {
      id: eventId,
      eventCode: input.eventCode,
      category: input.category,
      severity: input.severity,
      detectionSource: input.detectionSource,
      actorUsername: input.actorUsername ?? null,
      targetResource: input.targetResource ?? null,
      sourceIp: input.sourceIp ?? null,
      requestPath: input.requestPath ?? null,
      summary: input.summary,
    },
  });

  return eventId;
}

async function evaluateCorrelationRules(
  db: DbClient,
  schoolId: string,
  eventId: string,
  input: RecordSecurityEventInput
): Promise<void> {
  const rulesRes = await db.query<{
    rule_code: string;
    name: string;
    category: SocCategory;
    severity: SocSeverity;
    threshold_count: number;
    window_seconds: number;
    enabled: boolean;
    auto_create_incident: boolean;
  }>(`SELECT * FROM detection_rules WHERE school_id = $1 AND enabled = true`, [schoolId]);
  const ruleByCode = new Map(rulesRes.rows.map((r) => [r.rule_code, r]));

  // Special multi-dimensional correlation for LOGIN_FAILED (Brute Force, Spray, Enumeration)
  if (input.eventCode === 'LOGIN_FAILED') {
    const targetUser = input.actorUsername || input.targetResource || 'unknown';
    const bruteRule = ruleByCode.get('AUTH_BRUTE_FORCE');
    if (bruteRule) {
      const cntRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt
         FROM security_events
         WHERE school_id = $1
           AND event_code = 'LOGIN_FAILED'
           AND actor_username = $2
           AND created_at >= NOW() - ($3::int * INTERVAL '1 second')`,
        [schoolId, targetUser, bruteRule.window_seconds]
      );
      const cnt = Number(cntRes.rows[0]?.cnt ?? 0);
      if (cnt >= bruteRule.threshold_count) {
        await upsertCorrelatedAlert(db, {
          schoolId,
          eventId,
          userId: input.targetUserId,
          ruleCode: bruteRule.rule_code,
          category: bruteRule.category,
          severity: bruteRule.severity,
          source: 'AUTH_CORRELATION',
          title: `Brute-Force Login Pattern Detected (${targetUser})`,
          description: `${cnt} failed login attempts observed targeting '${targetUser}' within ${Math.round(bruteRule.window_seconds / 60)} minutes.`,
          fingerprint: `BRUTE_FORCE:${targetUser}`,
          windowSeconds: bruteRule.window_seconds,
          signals: ['BRUTE_FORCE_LOGIN', `COUNT_${cnt}`],
          autoCreateIncident: bruteRule.auto_create_incident,
          affectedAccount: targetUser,
          affectedSystem: '/api/auth/login',
          recommendedAction: 'Verify account lockout status, notify account owner, and inspect source IP activity.',
        });
      }
    }

    if (input.sourceIp) {
      const sprayRule = ruleByCode.get('AUTH_PASSWORD_SPRAY');
      if (sprayRule) {
        const distinctRes = await db.query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT actor_username) AS cnt
           FROM security_events
           WHERE school_id = $1
             AND event_code = 'LOGIN_FAILED'
             AND source_ip = $2
             AND actor_username IS NOT NULL
             AND created_at >= NOW() - ($3::int * INTERVAL '1 second')`,
          [schoolId, input.sourceIp, sprayRule.window_seconds]
        );
        const distinctUsers = Number(distinctRes.rows[0]?.cnt ?? 0);
        if (distinctUsers >= sprayRule.threshold_count) {
          await upsertCorrelatedAlert(db, {
            schoolId,
            eventId,
            ruleCode: sprayRule.rule_code,
            category: sprayRule.category,
            severity: sprayRule.severity,
            source: 'AUTH_CORRELATION',
            title: `Password Spraying Indicator from ${input.sourceIp}`,
            description: `Failed login attempts against ${distinctUsers} distinct accounts observed from ${input.sourceIp}.`,
            fingerprint: `SPRAY:${input.sourceIp}`,
            windowSeconds: sprayRule.window_seconds,
            signals: ['PASSWORD_SPRAY', `DISTINCT_ACCOUNTS_${distinctUsers}`],
            autoCreateIncident: sprayRule.auto_create_incident,
            affectedAccount: `Multiple (${distinctUsers} accounts)`,
            affectedSystem: '/api/auth/login',
            recommendedAction: 'Review source IP traffic and evaluate approved temporary IP block if unauthorized.',
          });
        }
      }

      const enumRule = ruleByCode.get('AUTH_ACCOUNT_ENUMERATION');
      if (enumRule && !input.targetUserId) {
        const enumRes = await db.query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT actor_username) AS cnt
           FROM security_events
           WHERE school_id = $1
             AND event_code = 'LOGIN_FAILED'
             AND source_ip = $2
             AND target_user_id IS NULL
             AND created_at >= NOW() - ($3::int * INTERVAL '1 second')`,
          [schoolId, input.sourceIp, enumRule.window_seconds]
        );
        const unknownCount = Number(enumRes.rows[0]?.cnt ?? 0);
        if (unknownCount >= enumRule.threshold_count) {
          await upsertCorrelatedAlert(db, {
            schoolId,
            eventId,
            ruleCode: enumRule.rule_code,
            category: enumRule.category,
            severity: enumRule.severity,
            source: 'AUTH_CORRELATION',
            title: `Account Enumeration Probing from ${input.sourceIp}`,
            description: `${unknownCount} unknown usernames probed from ${input.sourceIp} within ${Math.round(enumRule.window_seconds / 60)} minutes.`,
            fingerprint: `ENUM:${input.sourceIp}`,
            windowSeconds: enumRule.window_seconds,
            signals: ['ACCOUNT_ENUMERATION'],
            autoCreateIncident: enumRule.auto_create_incident,
            affectedAccount: null,
            affectedSystem: '/api/auth/login',
            recommendedAction: 'Monitor source IP for continued credential probing.',
          });
        }
      }
    }
    return;
  }

  const mappedCode = input.ruleCodeHint ?? EVENT_TO_RULE_MAP[input.eventCode];
  if (!mappedCode) return;
  const rule = ruleByCode.get(mappedCode);
  if (!rule) return;

  let count = 1;
  if (rule.threshold_count > 1) {
    const scopeIp = input.sourceIp || '';
    const scopeUser = input.actorUsername || '';
    const cntRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt
       FROM security_events
       WHERE school_id = $1
         AND event_code = $2
         AND created_at >= NOW() - ($3::int * INTERVAL '1 second')
         AND ($4 = '' OR source_ip = $4 OR actor_username = $5)`,
      [schoolId, input.eventCode, rule.window_seconds, scopeIp, scopeUser]
    );
    count = Number(cntRes.rows[0]?.cnt ?? 1);
  }

  if (count >= rule.threshold_count) {
    const targetAccount = input.actorUsername || input.targetResource || null;
    await upsertCorrelatedAlert(db, {
      schoolId,
      eventId,
      userId: input.targetUserId ?? input.actorUserId,
      ruleCode: rule.rule_code,
      category: rule.category,
      severity: maxSeverity(rule.severity, input.severity),
      source: input.detectionSource,
      title: `${rule.name}${targetAccount ? ` (${targetAccount})` : ''}`,
      description: `${input.summary}${count > 1 ? ` [${count} correlated events in window]` : ''}`,
      fingerprint: `${rule.rule_code}:${input.sourceIp || 'local'}:${targetAccount || input.requestPath || 'global'}`,
      windowSeconds: rule.window_seconds,
      signals: [input.eventCode, rule.rule_code],
      autoCreateIncident: rule.auto_create_incident,
      affectedAccount: targetAccount,
      affectedSystem: input.requestPath || input.targetDomain || 'AMHSMS',
      recommendedAction: 'Investigate observable event details and verify actor authorization.',
    });
  }
}

export async function verifyAndAlertAuditIntegrity(
  db: DbClient,
  schoolId: string
): Promise<{ valid: boolean; totalEntries: number; brokenAtSeq: number | null }> {
  const chain = await verifyAuditChain(db);
  if (!chain.valid) {
    await recordSecurityEvent(db, {
      schoolId,
      eventCode: 'AUDIT_CHAIN_TAMPERED',
      category: 'DB',
      severity: 'CRITICAL',
      detectionSource: 'AUDIT_VERIFIER',
      targetResource: `audit_logs:seq_${chain.brokenAtSeq ?? 'unknown'}`,
      targetDomain: 'audit_logs',
      summary: `Cryptographic hash-chain break detected in audit_logs at sequence #${chain.brokenAtSeq ?? 'unknown'}.`,
      details: chain,
    });
  }
  return chain;
}

export async function runDatabasePostureCheck(
  db: DbClient,
  params: {
    schoolId: string;
    actorId: string;
    actorUsername: string;
    actorRole: string;
    ipAddress: string;
    userAgent: string;
  }
) {
  const chain = await verifyAndAlertAuditIntegrity(db, params.schoolId);
  const [countsRes, noMfaRes] = await Promise.all([
    db.query<{ users_cnt: string; students_cnt: string; audit_cnt: string }>(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE school_id = $1) AS users_cnt,
         (SELECT COUNT(*) FROM students WHERE school_id = $1) AS students_cnt,
         (SELECT COUNT(*) FROM audit_logs WHERE school_id = $1 OR school_id IS NULL) AS audit_cnt`,
      [params.schoolId]
    ),
    db.query<{ active_no_mfa: string; pending_first_enroll: string }>(
      `SELECT
         COUNT(*) FILTER (
           WHERE u.mfa_enabled = false
             AND (
               EXISTS (SELECT 1 FROM login_events le WHERE le.user_id = u.id AND le.success = true)
               OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
             )
         ) AS active_no_mfa,
         COUNT(*) FILTER (
           WHERE u.mfa_enabled = false
             AND NOT EXISTS (SELECT 1 FROM login_events le WHERE le.user_id = u.id AND le.success = true)
             AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
         ) AS pending_first_enroll
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1 AND r.is_privileged = true`,
      [params.schoolId]
    ),
  ]);

  const totalVerified =
    Number(countsRes.rows[0]?.users_cnt ?? 0) +
    Number(countsRes.rows[0]?.students_cnt ?? 0) +
    Number(countsRes.rows[0]?.audit_cnt ?? 0);
  const privWithoutMfa = Number(noMfaRes.rows[0]?.active_no_mfa ?? 0);
  const privPendingEnroll = Number(noMfaRes.rows[0]?.pending_first_enroll ?? 0);

  const code = generateSocCode('BKP');
  const status = chain.valid ? (privWithoutMfa > 0 ? 'WARNING' : 'HEALTHY') : 'FAILED';
  const details = chain.valid
    ? `Audit hash chain verified (${chain.totalEntries} entries). Active privileged accounts without MFA: ${privWithoutMfa}; pending initial enrollment: ${privPendingEnroll}.`
    : `Audit chain verification failed at seq #${chain.brokenAtSeq}.`;

  const row = await db.query(
    `INSERT INTO backup_recovery_logs (
       school_id, backup_code, backup_type, storage_engine, records_verified, status, details, initiated_by
     ) VALUES ($1, $2, 'INTEGRITY_VERIFY', $3, $4, $5, $6, $7)
     RETURNING *`,
    [params.schoolId, code, db.engine, totalVerified, status, details, params.actorId]
  );

  await appendAuditLog(db, {
    schoolId: params.schoolId,
    actorId: params.actorId,
    actorUsername: params.actorUsername,
    actorRole: params.actorRole,
    action: 'DATABASE_INTEGRITY_VERIFIED',
    resourceType: 'backup_recovery_logs',
    resourceId: String(row.rows[0]?.id ?? ''),
    outcome: chain.valid ? 'SUCCESS' : 'FAILURE',
    classification: 'RESTRICTED',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { status, totalVerified, auditChainValid: chain.valid },
  });

  return row.rows[0];
}
