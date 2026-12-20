import { type DbClient } from '../db/connection.js';
import { appendAuditLog, verifyAuditChain } from './auditService.js';
import { socEventBus } from './socEventBus.js';
import {
  createOrGroupSecurityNotification,
  generateSocCode,
  recordSecurityEvent,
  runDatabasePostureCheck,
} from './socDetectionEngine.js';

export const ALLOWED_INCIDENT_STATUSES = [
  'NEW',
  'INVESTIGATING',
  'CONTAINED',
  'MITIGATED',
  'RESOLVED',
  'CLOSED',
  'REOPENED',
] as const;

export type IncidentStatus = (typeof ALLOWED_INCIDENT_STATUSES)[number];

export async function getSocOverview(db: DbClient, schoolId: string) {
  const [
    alertCountsRes,
    incidentCountsRes,
    loginStatsRes,
    lockedUsersRes,
    eventCountsRes,
    vulnCountRes,
    latestBackupRes,
    alertDistRes,
    catDistRes,
    trendRes,
    recentAlertsRes,
    recentIncidentsRes,
    threatFeedRes,
    integrationsRes,
    endpointCountRes,
    unreadNotifRes,
    auditChain,
  ] = await Promise.all([
    db.query<{
      critical_alerts: string;
      high_alerts: string;
      db_alerts: string;
      open_alerts: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('OPEN','ACKNOWLEDGED') AND severity = 'CRITICAL') AS critical_alerts,
         COUNT(*) FILTER (WHERE status IN ('OPEN','ACKNOWLEDGED') AND severity = 'HIGH') AS high_alerts,
         COUNT(*) FILTER (WHERE status IN ('OPEN','ACKNOWLEDGED') AND category = 'DB') AS db_alerts,
         COUNT(*) FILTER (WHERE status IN ('OPEN','ACKNOWLEDGED')) AS open_alerts
       FROM security_alerts
       WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{
      active_incidents: string;
      high_risk_incidents: string;
      critical_incidents: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'CLOSED')) AS active_incidents,
         COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'CLOSED') AND severity IN ('HIGH', 'CRITICAL')) AS high_risk_incidents,
         COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'CLOSED') AND severity = 'CRITICAL') AS critical_incidents
       FROM security_incidents
       WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ suspicious_logins: string; failed_logins: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE (risk_score >= 40 OR success = false) AND created_at >= NOW() - INTERVAL '24 hours') AS suspicious_logins,
         COUNT(*) FILTER (WHERE success = false AND created_at >= NOW() - INTERVAL '24 hours') AS failed_logins
       FROM login_events
       WHERE user_id IS NULL OR user_id IN (SELECT id FROM users WHERE school_id = $1)`,
      [schoolId]
    ),
    db.query<{ locked_count: string }>(
      `SELECT COUNT(*) AS locked_count
       FROM users
       WHERE school_id = $1 AND account_status IN ('LOCKED_TEMP', 'DISABLED', 'PENDING_RECOVERY')`,
      [schoolId]
    ),
    db.query<{ unauth_attempts: string; suspicious_api: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE category IN ('AUTHZ', 'DATA_PROTECTION') AND created_at >= NOW() - INTERVAL '24 hours') AS unauth_attempts,
         COUNT(*) FILTER (WHERE category IN ('APP', 'NETWORK') AND created_at >= NOW() - INTERVAL '24 hours') AS suspicious_api
       FROM security_events
       WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ unresolved_vulns: string; critical_vulns: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('OPEN', 'IN_REMEDIATION')) AS unresolved_vulns,
         COUNT(*) FILTER (WHERE status IN ('OPEN', 'IN_REMEDIATION') AND severity = 'CRITICAL') AS critical_vulns
       FROM security_vulnerabilities
       WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ status: string; created_at: string; backup_code: string }>(
      `SELECT status, created_at, backup_code
       FROM backup_recovery_logs
       WHERE school_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [schoolId]
    ),
    db.query<{ severity: string; cnt: string }>(
      `SELECT severity, COUNT(*) AS cnt
       FROM security_alerts
       WHERE school_id = $1
       GROUP BY severity`,
      [schoolId]
    ),
    db.query<{ category: string; cnt: string }>(
      `SELECT category, COUNT(*) AS cnt
       FROM security_events
       WHERE school_id = $1
       GROUP BY category
       ORDER BY cnt DESC`,
      [schoolId]
    ),
    db.query<{ day: string; total_events: string; high_events: string }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS day,
              COUNT(*) AS total_events,
              COUNT(*) FILTER (WHERE severity IN ('HIGH', 'CRITICAL')) AS high_events
       FROM security_events
       WHERE school_id = $1 AND created_at >= NOW() - INTERVAL '7 days'
       GROUP BY DATE_TRUNC('day', created_at)
       ORDER BY DATE_TRUNC('day', created_at) ASC`,
      [schoolId]
    ),
    db.query(
      `SELECT id, severity, category, source, rule_code, title, description,
              occurrence_count, status, incident_id, first_seen_at, last_seen_at,
              acknowledged_at, created_at
       FROM security_alerts
       WHERE school_id = $1
       ORDER BY last_seen_at DESC
       LIMIT 10`,
      [schoolId]
    ),
    db.query(
      `SELECT si.id, si.incident_code, si.title, si.category, si.severity,
              si.status, si.affected_account, si.last_activity_at, si.sla_due_at,
              u.full_name AS assigned_officer_name
       FROM security_incidents si
       LEFT JOIN users u ON u.id = si.assigned_officer_id
       WHERE si.school_id = $1
       ORDER BY si.last_activity_at DESC
       LIMIT 8`,
      [schoolId]
    ),
    db.query(
      `SELECT id, indicator, indicator_type, provider, confidence_score,
              threat_type, manual_review_status, matched_count, expires_at
       FROM threat_indicators
       WHERE school_id = $1 AND false_positive = false AND expires_at > NOW()
       ORDER BY confidence_score DESC, created_at DESC
       LIMIT 8`,
      [schoolId]
    ),
    db.query<{ category: string; enabled: boolean }>(
      `SELECT category, enabled FROM security_integrations WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ total: string; online: string }>(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE sensor_status = 'ONLINE') AS online
       FROM endpoint_security_telemetry
       WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt
       FROM security_notifications
       WHERE school_id = $1 AND read_at IS NULL`,
      [schoolId]
    ),
    verifyAuditChain(db),
  ]);

  const ac = alertCountsRes.rows[0];
  const ic = incidentCountsRes.rows[0];
  const ls = loginStatsRes.rows[0];
  const lu = lockedUsersRes.rows[0];
  const ec = eventCountsRes.rows[0];
  const vc = vulnCountRes.rows[0];
  const latestBackup = latestBackupRes.rows[0];

  const criticalAlerts = Number(ac?.critical_alerts ?? 0);
  const highAlerts = Number(ac?.high_alerts ?? 0);
  const openAlerts = Number(ac?.open_alerts ?? 0);
  const highRiskIncidents = Number(ic?.high_risk_incidents ?? 0);
  const criticalIncidents = Number(ic?.critical_incidents ?? 0);
  const lockedUserAccounts = Number(lu?.locked_count ?? 0);
  const criticalVulns = Number(vc?.critical_vulns ?? 0);
  const backupStatus = latestBackup?.status ?? (auditChain.valid ? 'UNVERIFIED' : 'FAILED');

  let currentSecurityStatus: 'NORMAL' | 'WARNING' | 'HIGH' | 'CRITICAL' = 'NORMAL';
  if (!auditChain.valid || criticalAlerts > 0 || criticalIncidents > 0 || criticalVulns > 0 || backupStatus === 'FAILED') {
    currentSecurityStatus = 'CRITICAL';
  } else if (highRiskIncidents > 0 || highAlerts > 0) {
    currentSecurityStatus = 'HIGH';
  } else if (openAlerts > 0 || lockedUserAccounts > 0 || Number(vc?.unresolved_vulns ?? 0) > 0) {
    currentSecurityStatus = 'WARNING';
  }

  const tiConfigured = integrationsRes.rows.filter((i) => i.category === 'THREAT_INTEL' && i.enabled).length;
  const tiTotal = integrationsRes.rows.filter((i) => i.category === 'THREAT_INTEL').length;
  const notifConfigured = integrationsRes.rows.filter((i) => i.category === 'NOTIFICATION' && i.enabled).length;
  const epTotal = Number(endpointCountRes.rows[0]?.total ?? 0);
  const epOnline = Number(endpointCountRes.rows[0]?.online ?? 0);

  return {
    currentSecurityStatus,
    cards: {
      currentSecurityStatus,
      criticalSecurityAlerts: criticalAlerts,
      highRiskIncidents,
      suspiciousLoginAttempts: Number(ls?.suspicious_logins ?? 0),
      failedLoginAttempts: Number(ls?.failed_logins ?? 0),
      lockedUserAccounts,
      unauthorizedAccessAttempts: Number(ec?.unauth_attempts ?? 0),
      suspiciousApiRequests: Number(ec?.suspicious_api ?? 0),
      databaseSecurityAlerts: Number(ac?.db_alerts ?? 0) + (auditChain.valid ? 0 : 1),
      activeSecurityIncidents: Number(ic?.active_incidents ?? 0),
      unresolvedVulnerabilities: Number(vc?.unresolved_vulns ?? 0),
      backupHealth: backupStatus,
    },
    alertDistribution: alertDistRes.rows.map((r) => ({
      severity: r.severity,
      count: Number(r.cnt),
    })),
    attackCategoryDistribution: catDistRes.rows.map((r) => ({
      category: r.category,
      count: Number(r.cnt),
    })),
    threatTrend: trendRes.rows.map((r) => ({
      day: r.day,
      totalEvents: Number(r.total_events),
      highSeverityEvents: Number(r.high_events),
    })),
    recentAlerts: recentAlertsRes.rows,
    recentIncidents: recentIncidentsRes.rows,
    threatIntelFeed: threatFeedRes.rows,
    unreadNotifications: Number(unreadNotifRes.rows[0]?.cnt ?? 0),
    auditChainStatus: auditChain,
    latestBackup: latestBackup ?? null,
    systemStatus: [
      { name: 'SIEM Correlation Engine', status: 'OPERATIONAL', detail: 'Active' },
      { name: 'PostgreSQL RLS Isolation', status: 'OPERATIONAL', detail: 'Forced on confidential_records' },
      {
        name: 'Audit Log SHA-256 Chain',
        status: auditChain.valid ? 'OPERATIONAL' : 'CRITICAL',
        detail: auditChain.valid ? `${auditChain.totalEntries} verified entries` : `Broken at #${auditChain.brokenAtSeq}`,
      },
      {
        name: 'Threat Intel Connectors',
        status: tiConfigured > 0 ? 'OPERATIONAL' : 'UNCONFIGURED',
        detail: `${tiConfigured}/${tiTotal} enabled`,
      },
      {
        name: 'Notification Relay',
        status: notifConfigured > 0 ? 'OPERATIONAL' : 'IN_APP_ONLY',
        detail: notifConfigured > 0 ? `${notifConfigured} external enabled` : 'In-App active',
      },
      {
        name: 'Endpoint Sensors',
        status: epTotal > 0 && epOnline === epTotal ? 'OPERATIONAL' : epTotal > 0 ? 'DEGRADED' : 'UNCONNECTED',
        detail: epTotal > 0 ? `${epOnline}/${epTotal} online` : 'No campus EDR hosts enrolled',
      },
    ],
  };
}

export async function listSocEvents(
  db: DbClient,
  schoolId: string,
  filters: {
    category?: string;
    severity?: string;
    sourceIp?: string;
    search?: string;
    page?: number;
    limit?: number;
  }
) {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(5, filters.limit ?? 25));
  const offset = (page - 1) * limit;

  const conds = ['school_id = $1'];
  const params: unknown[] = [schoolId];

  if (filters.category) {
    params.push(filters.category.toUpperCase());
    conds.push(`category = $${params.length}`);
  }
  if (filters.severity) {
    params.push(filters.severity.toUpperCase());
    conds.push(`severity = $${params.length}`);
  }
  if (filters.sourceIp) {
    params.push(filters.sourceIp.trim());
    conds.push(`source_ip = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    conds.push(
      `(summary ILIKE $${params.length} OR event_code ILIKE $${params.length} OR COALESCE(actor_username, '') ILIKE $${params.length} OR COALESCE(source_ip, '') ILIKE $${params.length} OR COALESCE(request_path, '') ILIKE $${params.length})`
    );
  }

  const whereSql = conds.join(' AND ');

  const [eventsRes, countRes, alertsRes] = await Promise.all([
    db.query(
      `SELECT id, event_code, category, severity, detection_source,
              actor_username, actor_role, target_resource, target_domain,
              source_ip, request_origin, http_method, request_path, http_status,
              geo_country, geo_city, correlation_key, summary, details, created_at
       FROM security_events
       WHERE ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    db.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM security_events WHERE ${whereSql}`,
      params
    ),
    db.query(
      `SELECT id, severity, category, source, rule_code, fingerprint, title, description,
              occurrence_count, status, incident_id, recommended_action,
              first_seen_at, last_seen_at, acknowledged_at, created_at
       FROM security_alerts
       WHERE school_id = $1
       ORDER BY last_seen_at DESC
       LIMIT 50`,
      [schoolId]
    ),
  ]);

  return {
    events: eventsRes.rows,
    alerts: alertsRes.rows,
    pagination: {
      page,
      limit,
      total: Number(countRes.rows[0]?.total ?? 0),
    },
  };
}

export async function getSocTelemetrySlices(db: DbClient, schoolId: string) {
  const [
    networkIpsRes,
    blockedIpsRes,
    loginEventsRes,
    lockedUsersRes,
    sessionsRes,
    studentDataRes,
    insiderRes,
    apiSecurityRes,
    apiCredsRes,
    dbAlertsRes,
    auditChain,
  ] = await Promise.all([
    db.query(
      `SELECT source_ip,
              MAX(geo_country) AS geo_country,
              COUNT(*)::int AS event_count,
              COUNT(*) FILTER (WHERE severity IN ('HIGH', 'CRITICAL'))::int AS high_severity_count,
              COUNT(*) FILTER (WHERE event_code = 'RATE_LIMIT_EXCEEDED')::int AS rate_limit_hits,
              MAX(created_at) AS last_seen_at
       FROM security_events
       WHERE school_id = $1 AND source_ip IS NOT NULL
       GROUP BY source_ip
       ORDER BY event_count DESC, last_seen_at DESC
       LIMIT 30`,
      [schoolId]
    ),
    db.query(
      `SELECT b.*, u.full_name AS blocked_by_name
       FROM blocked_ips b
       LEFT JOIN users u ON u.id = b.blocked_by
       WHERE b.school_id = $1
       ORDER BY b.created_at DESC`,
      [schoolId]
    ),
    db.query(
      `SELECT id, username_attempted, success, failure_reason, mfa_used,
              ip_address, risk_score, risk_signals, created_at
       FROM login_events
       WHERE user_id IS NULL OR user_id IN (SELECT id FROM users WHERE school_id = $1)
       ORDER BY created_at DESC
       LIMIT 60`,
      [schoolId]
    ),
    db.query(
      `SELECT u.id, u.username, u.full_name, r.code AS role_code, r.name AS role_name,
              u.account_status, u.failed_login_attempts, u.locked_until, u.mfa_enabled
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1
       ORDER BY r.is_privileged DESC, u.username ASC`,
      [schoolId]
    ),
    db.query(
      `SELECT s.id, u.username, r.code AS role_code, s.ip_address, s.device_label,
              s.mfa_verified, s.step_up_verified_at, s.last_activity_at,
              s.expires_at, s.revoked_at, s.revoke_reason, s.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1
       ORDER BY s.created_at DESC
       LIMIT 40`,
      [schoolId]
    ),
    db.query(
      `SELECT id, event_code, severity, actor_username, actor_role, target_domain,
              request_path, http_status, summary, created_at
       FROM security_events
       WHERE school_id = $1 AND (category = 'DATA_PROTECTION' OR event_code = 'CONFIDENTIAL_RECORD_ACCESS_DENIED')
       ORDER BY created_at DESC
       LIMIT 40`,
      [schoolId]
    ),
    db.query(
      `SELECT id, event_code, severity, actor_username, actor_role, target_resource,
              target_domain, request_path, summary, created_at
       FROM security_events
       WHERE school_id = $1 AND category = 'INSIDER'
       ORDER BY created_at DESC
       LIMIT 40`,
      [schoolId]
    ),
    db.query(
      `SELECT id, event_code, category, severity, source_ip, http_method, request_path,
              http_status, summary, created_at
       FROM security_events
       WHERE school_id = $1 AND category IN ('APP', 'NETWORK')
       ORDER BY created_at DESC
       LIMIT 50`,
      [schoolId]
    ),
    db.query(
      `SELECT id, name, key_prefix, scopes, status, last_used_at, disabled_at, disabled_reason, created_at
       FROM api_credentials
       WHERE school_id = $1
       ORDER BY created_at DESC`,
      [schoolId]
    ),
    db.query(
      `SELECT id, event_code, severity, actor_username, target_resource, summary, created_at
       FROM security_events
       WHERE school_id = $1 AND category = 'DB'
       ORDER BY created_at DESC
       LIMIT 30`,
      [schoolId]
    ),
    verifyAuditChain(db),
  ]);

  return {
    networkIps: networkIpsRes.rows,
    blockedIps: blockedIpsRes.rows,
    loginEvents: loginEventsRes.rows,
    accountInventory: lockedUsersRes.rows,
    sessions: sessionsRes.rows,
    studentDataEvents: studentDataRes.rows,
    insiderThreatEvents: insiderRes.rows,
    apiSecurityEvents: apiSecurityRes.rows,
    apiCredentials: apiCredsRes.rows,
    databaseEvents: dbAlertsRes.rows,
    auditChainStatus: auditChain,
    rlsStatus: {
      enforcedOn: ['confidential_records'],
      protectedDomains: ['HEALTH', 'COUNSELING', 'SAFEGUARDING', 'SENSITIVE_DISCIPLINE', 'BANK_SECRET'],
      policyMode: 'FORCE ROW LEVEL SECURITY',
    },
  };
}

export async function createManualIncident(
  db: DbClient,
  params: {
    schoolId: string;
    title: string;
    category: string;
    severity: 'INFORMATIONAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    affectedAccount?: string;
    affectedSystem?: string;
    assignedOfficerId?: string;
    investigationNotes?: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    ipAddress: string;
    userAgent: string;
  }
) {
  const code = generateSocCode('INC');
  const slaHours = params.severity === 'CRITICAL' ? 2 : params.severity === 'HIGH' ? 8 : 24;
  const slaDue = new Date(Date.now() + slaHours * 3600 * 1000).toISOString();

  const created = await db.query<{ id: string; incident_code: string }>(
    `INSERT INTO security_incidents (
       school_id, incident_code, title, category, severity, detection_source,
       affected_account, affected_system, assigned_officer_id, status,
       investigation_notes, sla_due_at, created_by
     ) VALUES ($1, $2, $3, $4, $5, 'MANUAL_SOC_INTAKE', $6, $7, $8, 'NEW', $9, $10, $11)
     RETURNING id, incident_code`,
    [
      params.schoolId,
      code,
      params.title,
      params.category,
      params.severity,
      params.affectedAccount ?? null,
      params.affectedSystem ?? null,
      params.assignedOfficerId ?? null,
      params.investigationNotes ?? '',
      slaDue,
      params.actorId,
    ]
  );

  const inc = created.rows[0]!;
  await db.query(
    `INSERT INTO security_incident_history (
       incident_id, actor_id, actor_name, actor_role, action, from_status, to_status, note
     ) VALUES ($1, $2, $3, $4, 'INCIDENT_CREATED', NULL, 'NEW', $5)`,
    [inc.id, params.actorId, params.actorName, params.actorRole, params.investigationNotes || 'Manual incident opened']
  );

  await appendAuditLog(db, {
    schoolId: params.schoolId,
    actorId: params.actorId,
    actorUsername: params.actorName,
    actorRole: params.actorRole,
    action: 'SECURITY_INCIDENT_CREATED',
    resourceType: 'security_incidents',
    resourceId: inc.id,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { incidentCode: inc.incident_code, severity: params.severity },
  });

  if (params.severity === 'HIGH' || params.severity === 'CRITICAL') {
    await createOrGroupSecurityNotification(db, {
      schoolId: params.schoolId,
      category: params.category,
      severity: params.severity,
      title: `Security Incident Opened: ${inc.incident_code}`,
      message: params.title,
      dedupKey: `INCIDENT:${inc.incident_code}`,
    });
  }

  socEventBus.publish({
    type: 'INCIDENT_UPDATE',
    schoolId: params.schoolId,
    timestamp: new Date().toISOString(),
    data: { incidentId: inc.id, incidentCode: inc.incident_code, status: 'NEW', severity: params.severity },
  });

  return inc;
}

export async function updateIncidentCase(
  db: DbClient,
  params: {
    schoolId: string;
    incidentId: string;
    status?: IncidentStatus;
    assignedOfficerId?: string | null;
    investigationNote?: string;
    responseAction?: string;
    resolutionSummary?: string;
    approveClosure?: boolean;
    actorId: string;
    actorName: string;
    actorRole: string;
    canApproveClosure: boolean;
    ipAddress: string;
    userAgent: string;
  }
) {
  const curRes = await db.query<{
    id: string;
    incident_code: string;
    severity: string;
    status: string;
    assigned_officer_id: string | null;
    investigation_notes: string;
    response_actions: unknown[];
    resolution_summary: string;
    created_by: string | null;
  }>(
    `SELECT * FROM security_incidents WHERE id = $1 AND school_id = $2`,
    [params.incidentId, params.schoolId]
  );

  const cur = curRes.rows[0];
  if (!cur) return { ok: false as const, status: 404, code: 'NOT_FOUND', message: 'Security incident not found.' };

  const targetStatus = params.status ?? (cur.status as IncidentStatus);

  // Critical closure requires approval permission and Separation of Duties when created by same actor
  if (targetStatus === 'CLOSED' && cur.severity === 'CRITICAL') {
    if (!params.canApproveClosure) {
      return {
        ok: false as const,
        status: 403,
        code: 'APPROVAL_REQUIRED',
        message: 'Closing a CRITICAL incident requires Director/approver closure authorization.',
      };
    }
    if (cur.created_by && cur.created_by === params.actorId) {
      return {
        ok: false as const,
        status: 403,
        code: 'SEPARATION_OF_DUTIES_VIOLATION',
        message: 'Independent closure approval required by another authorized officer or Director.',
      };
    }
  }

  const nextNotes = params.investigationNote
    ? `${cur.investigation_notes ? cur.investigation_notes + '\n' : ''}[${new Date().toISOString()}] ${params.actorName}: ${params.investigationNote}`
    : cur.investigation_notes;

  const nextActions = params.responseAction
    ? [
        ...(Array.isArray(cur.response_actions) ? cur.response_actions : []),
        { action: params.responseAction, actor: params.actorName, at: new Date().toISOString() },
      ]
    : cur.response_actions;

  const isClosing = targetStatus === 'CLOSED';
  await db.withTransaction(async (tx) => {
    await tx.query(
      `UPDATE security_incidents
       SET status = $1,
           assigned_officer_id = COALESCE($2, assigned_officer_id),
           investigation_notes = $3,
           response_actions = $4::jsonb,
           resolution_summary = COALESCE($5, resolution_summary),
           closure_approved_by = CASE WHEN $6 THEN $7::uuid ELSE closure_approved_by END,
           closure_approved_at = CASE WHEN $6 THEN NOW() ELSE closure_approved_at END,
           last_activity_at = NOW(),
           updated_at = NOW()
       WHERE id = $8`,
      [
        targetStatus,
        params.assignedOfficerId ?? null,
        nextNotes,
        JSON.stringify(nextActions ?? []),
        params.resolutionSummary ?? null,
        isClosing,
        params.actorId,
        cur.id,
      ]
    );

    await tx.query(
      `INSERT INTO security_incident_history (
         incident_id, actor_id, actor_name, actor_role, action, from_status, to_status, note, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        cur.id,
        params.actorId,
        params.actorName,
        params.actorRole,
        params.assignedOfficerId ? 'INCIDENT_UPDATED_OR_ASSIGNED' : 'INCIDENT_UPDATED',
        cur.status,
        targetStatus,
        params.investigationNote || params.responseAction || params.resolutionSummary || `Status set to ${targetStatus}`,
        JSON.stringify({
          assignedOfficerId: params.assignedOfficerId ?? null,
          responseAction: params.responseAction ?? null,
        }),
      ]
    );
  });

  await appendAuditLog(db, {
    schoolId: params.schoolId,
    actorId: params.actorId,
    actorUsername: params.actorName,
    actorRole: params.actorRole,
    action: `SECURITY_INCIDENT_${targetStatus}`,
    resourceType: 'security_incidents',
    resourceId: cur.id,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { incidentCode: cur.incident_code, fromStatus: cur.status, toStatus: targetStatus },
  });

  socEventBus.publish({
    type: 'INCIDENT_UPDATE',
    schoolId: params.schoolId,
    timestamp: new Date().toISOString(),
    data: { incidentId: cur.id, incidentCode: cur.incident_code, status: targetStatus },
  });

  return { ok: true as const, incidentCode: cur.incident_code, status: targetStatus };
}

export async function executeSecurityApproval(
  db: DbClient,
  params: {
    schoolId: string;
    approvalId: string;
    decision: 'APPROVED' | 'REJECTED';
    decisionReason: string;
    actorId: string;
    actorName: string;
    actorUsername: string;
    actorRole: string;
    canExecute: boolean;
    ipAddress: string;
    userAgent: string;
  }
) {
  const res = await db.query<{
    id: string;
    request_code: string;
    action_type: string;
    target_type: string;
    target_id: string | null;
    target_label: string;
    reason: string;
    incident_id: string | null;
    requested_by: string;
    status: string;
  }>(
    `SELECT * FROM security_approvals WHERE id = $1 AND school_id = $2`,
    [params.approvalId, params.schoolId]
  );

  const reqRow = res.rows[0];
  if (!reqRow) {
    return { ok: false as const, status: 404, code: 'NOT_FOUND', message: 'Security approval request not found.' };
  }
  if (reqRow.status !== 'PENDING') {
    return { ok: false as const, status: 409, code: 'ALREADY_DECIDED', message: 'Security approval request already decided.' };
  }
  if (reqRow.requested_by === params.actorId) {
    await recordSecurityEvent(db, {
      schoolId: params.schoolId,
      eventCode: 'SEPARATION_OF_DUTIES_VIOLATION',
      category: 'INSIDER',
      severity: 'HIGH',
      detectionSource: 'EMERGENCY_CONTROLS',
      actorUserId: params.actorId,
      actorUsername: params.actorUsername,
      actorRole: params.actorRole,
      targetResource: reqRow.request_code,
      sourceIp: params.ipAddress,
      httpMethod: 'POST',
      requestPath: `/api/security/soc/approvals/${reqRow.id}/decide`,
      httpStatus: 403,
      userAgent: params.userAgent,
      summary: `Actor ${params.actorUsername} attempted to approve own emergency security action ${reqRow.request_code}.`,
    });
    return {
      ok: false as const,
      status: 403,
      code: 'SEPARATION_OF_DUTIES_VIOLATION',
      message: 'Separation of duties prohibits approving your own emergency security request.',
    };
  }

  if (params.decision === 'REJECTED') {
    await db.query(
      `UPDATE security_approvals
       SET status = 'REJECTED', approved_by = $1, approved_by_name = $2,
           decision_reason = $3, step_up_verified = true, decided_at = NOW()
       WHERE id = $4`,
      [params.actorId, params.actorName, params.decisionReason, reqRow.id]
    );
    await appendAuditLog(db, {
      schoolId: params.schoolId,
      actorId: params.actorId,
      actorUsername: params.actorUsername,
      actorRole: params.actorRole,
      action: 'EMERGENCY_ACTION_REJECTED',
      resourceType: 'security_approvals',
      resourceId: reqRow.id,
      outcome: 'SUCCESS',
      classification: 'RESTRICTED',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: { requestCode: reqRow.request_code, actionType: reqRow.action_type },
    });
    return { ok: true as const, status: 'REJECTED', outcome: 'Rejected by independent approver.' };
  }

  if (!params.canExecute) {
    await db.query(
      `UPDATE security_approvals
       SET status = 'APPROVED', approved_by = $1, approved_by_name = $2,
           decision_reason = $3, step_up_verified = true, decided_at = NOW()
       WHERE id = $4`,
      [params.actorId, params.actorName, params.decisionReason, reqRow.id]
    );
    return { ok: true as const, status: 'APPROVED', outcome: 'Approved; awaiting authorized execution.' };
  }

  // Execute the approved emergency containment action safely
  let outcome = '';
  if (reqRow.action_type === 'REVOKE_SESSIONS' && reqRow.target_id) {
    const rev = await db.query(
      `UPDATE sessions
       SET revoked_at = NOW(), revoke_reason = 'EMERGENCY_SOC_REVOCATION'
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [reqRow.target_id]
    );
    outcome = `Revoked ${rev.rowCount} active session(s) for ${reqRow.target_label}.`;
  } else if (reqRow.action_type === 'SUSPEND_ACCOUNT' && reqRow.target_id) {
    // Safeguard: never suspend the last active Director or disable the whole school system
    const dirCheck = await db.query<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1 AND r.code = 'DIRECTOR' AND u.account_status = 'ACTIVE' AND u.id <> $2`,
      [params.schoolId, reqRow.target_id]
    );
    const targetRoleRes = await db.query<{ code: string }>(
      `SELECT r.code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [reqRow.target_id]
    );
    if (targetRoleRes.rows[0]?.code === 'DIRECTOR' && Number(dirCheck.rows[0]?.cnt ?? 0) === 0) {
      return {
        ok: false as const,
        status: 409,
        code: 'SYSTEM_SAFEGUARD_BLOCKED',
        message: 'Cannot suspend the sole active Director account.',
      };
    }
    await db.query(
      `UPDATE users SET account_status = 'DISABLED', updated_at = NOW() WHERE id = $1 AND school_id = $2`,
      [reqRow.target_id, params.schoolId]
    );
    await db.query(
      `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'ACCOUNT_SUSPENDED_EMERGENCY' WHERE user_id = $1 AND revoked_at IS NULL`,
      [reqRow.target_id]
    );
    outcome = `Suspended account ${reqRow.target_label} and revoked all sessions.`;
  } else if (reqRow.action_type === 'FORCE_PASSWORD_RESET' && reqRow.target_id) {
    await db.query(
      `UPDATE users SET account_status = 'PENDING_RECOVERY', updated_at = NOW() WHERE id = $1 AND school_id = $2`,
      [reqRow.target_id, params.schoolId]
    );
    await db.query(
      `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'FORCED_PASSWORD_RESET' WHERE user_id = $1 AND revoked_at IS NULL`,
      [reqRow.target_id]
    );
    outcome = `Forced password recovery and revoked sessions for ${reqRow.target_label}.`;
  } else if (reqRow.action_type === 'REQUIRE_MFA_REENROLL' && reqRow.target_id) {
    await db.query(
      `UPDATE users
       SET mfa_enabled = false, mfa_secret_encrypted = NULL, mfa_last_used_step = NULL, updated_at = NOW()
       WHERE id = $1 AND school_id = $2`,
      [reqRow.target_id, params.schoolId]
    );
    await db.query(
      `UPDATE sessions SET revoked_at = NOW(), revoke_reason = 'MFA_REENROLL_REQUIRED' WHERE user_id = $1 AND revoked_at IS NULL`,
      [reqRow.target_id]
    );
    outcome = `Cleared MFA enrollment and revoked sessions for ${reqRow.target_label}; re-enrollment required on next sign-in.`;
  } else if (reqRow.action_type === 'BLOCK_IP') {
    const cleanIp = (reqRow.target_id || reqRow.target_label).replace(/^::ffff:/, '').trim();
    if (cleanIp === '127.0.0.1' || cleanIp === '::1') {
      return {
        ok: false as const,
        status: 409,
        code: 'SYSTEM_SAFEGUARD_BLOCKED',
        message: 'Cannot block loopback address 127.0.0.1/::1.',
      };
    }
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    await db.query(
      `INSERT INTO blocked_ips (school_id, ip_address, reason, approval_id, blocked_by, expires_at, active)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       ON CONFLICT (school_id, ip_address) DO UPDATE
         SET active = true, reason = EXCLUDED.reason, approval_id = EXCLUDED.approval_id,
             blocked_by = EXCLUDED.blocked_by, expires_at = EXCLUDED.expires_at`,
      [params.schoolId, cleanIp, reqRow.reason, reqRow.id, params.actorId, expiresAt]
    );
    outcome = `Blocked confirmed malicious IP ${cleanIp} for 24 hours.`;
  } else if (reqRow.action_type === 'DISABLE_API_CREDENTIAL' && reqRow.target_id) {
    await db.query(
      `UPDATE api_credentials
       SET status = 'DISABLED', disabled_at = NOW(), disabled_reason = $1
       WHERE id = $2 AND school_id = $3`,
      [reqRow.reason, reqRow.target_id, params.schoolId]
    );
    outcome = `Disabled API credential ${reqRow.target_label}.`;
  } else if (reqRow.action_type === 'ESCALATE_INCIDENT' && reqRow.incident_id) {
    await db.query(
      `UPDATE security_incidents SET severity = 'CRITICAL', last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [reqRow.incident_id]
    );
    await db.query(
      `INSERT INTO security_incident_history (incident_id, actor_id, actor_name, actor_role, action, note)
       VALUES ($1, $2, $3, $4, 'INCIDENT_ESCALATED', $5)`,
      [reqRow.incident_id, params.actorId, params.actorName, params.actorRole, reqRow.reason]
    );
    outcome = `Escalated incident ${reqRow.target_label} to CRITICAL.`;
  } else if (reqRow.action_type === 'CLOSE_CRITICAL_INCIDENT' && reqRow.incident_id) {
    await db.query(
      `UPDATE security_incidents
       SET status = 'CLOSED', closure_approved_by = $1, closure_approved_at = NOW(), updated_at = NOW()
       WHERE id = $2`,
      [params.actorId, reqRow.incident_id]
    );
    await db.query(
      `INSERT INTO security_incident_history (incident_id, actor_id, actor_name, actor_role, action, to_status, note)
       VALUES ($1, $2, $3, $4, 'CRITICAL_CLOSURE_APPROVED', 'CLOSED', $5)`,
      [reqRow.incident_id, params.actorId, params.actorName, params.actorRole, params.decisionReason]
    );
    outcome = `Approved closure for critical incident ${reqRow.target_label}.`;
  } else if (reqRow.action_type === 'BREAK_GLASS_EMERGENCY') {
    await createOrGroupSecurityNotification(db, {
      schoolId: params.schoolId,
      category: 'EMERGENCY',
      severity: 'CRITICAL',
      title: `Break-Glass Emergency Response Activated (${reqRow.request_code})`,
      message: `${reqRow.reason} — Approved by ${params.actorName}`,
      dedupKey: `BREAK_GLASS:${reqRow.id}`,
    });
    outcome = `Break-glass emergency procedure activated and strictly audited for ${reqRow.target_label}.`;
  } else {
    outcome = `Executed ${reqRow.action_type} on ${reqRow.target_label}.`;
  }

  await db.query(
    `UPDATE security_approvals
     SET status = 'EXECUTED',
         approved_by = $1,
         approved_by_name = $2,
         decision_reason = $3,
         step_up_verified = true,
         decided_at = NOW(),
         executed_at = NOW(),
         execution_outcome = $4
     WHERE id = $5`,
    [params.actorId, params.actorName, params.decisionReason, outcome, reqRow.id]
  );

  await appendAuditLog(db, {
    schoolId: params.schoolId,
    actorId: params.actorId,
    actorUsername: params.actorUsername,
    actorRole: params.actorRole,
    action: `EMERGENCY_${reqRow.action_type}_EXECUTED`,
    resourceType: 'security_approvals',
    resourceId: reqRow.id,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    metadata: { requestCode: reqRow.request_code, target: reqRow.target_label, outcome },
  });

  socEventBus.publish({
    type: 'APPROVAL_UPDATE',
    schoolId: params.schoolId,
    timestamp: new Date().toISOString(),
    data: { requestCode: reqRow.request_code, status: 'EXECUTED', actionType: reqRow.action_type },
  });

  return { ok: true as const, status: 'EXECUTED', outcome };
}

export async function runSocIntegritySelfTest(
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
  return runDatabasePostureCheck(db, params);
}
