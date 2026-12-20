import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog, verifyAuditChain } from '../services/auditService.js';
import { encryptAesGcm, randomTokenHex, sha256Hex } from '../security/crypto.js';
import { formatAddisAbabaTimestamp } from '../utils/ethiopianCalendar.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import { socEventBus, type SocStreamPayload } from '../services/socEventBus.js';
import { generateSocCode } from '../services/socDetectionEngine.js';
import {
  ALLOWED_INCIDENT_STATUSES,
  createManualIncident,
  executeSecurityApproval,
  getSocOverview,
  getSocTelemetrySlices,
  listSocEvents,
  runSocIntegritySelfTest,
  updateIncidentCase,
} from '../services/socService.js';

const createIncidentSchema = z.object({
  title: z.string().min(4).max(200),
  category: z.enum(['AUTH', 'AUTHZ', 'APP', 'DB', 'INSIDER', 'NETWORK', 'DATA_PROTECTION', 'ENDPOINT', 'SYSTEM']),
  severity: z.enum(['INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  affectedAccount: z.string().max(120).optional(),
  affectedSystem: z.string().max(120).optional(),
  assignedOfficerId: z.string().uuid().optional(),
  investigationNotes: z.string().max(2000).optional(),
});

const updateIncidentSchema = z.object({
  status: z.enum(ALLOWED_INCIDENT_STATUSES).optional(),
  assignedOfficerId: z.string().uuid().nullable().optional(),
  investigationNote: z.string().min(2).max(2000).optional(),
  responseAction: z.string().min(2).max(500).optional(),
  resolutionSummary: z.string().max(2000).optional(),
});

const updateRuleSchema = z.object({
  enabled: z.boolean().optional(),
  thresholdCount: z.number().int().min(1).max(1000).optional(),
  windowSeconds: z.number().int().min(10).max(86400).optional(),
  severity: z.enum(['INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  autoCreateIncident: z.boolean().optional(),
});

const createIndicatorSchema = z.object({
  indicator: z.string().min(3).max(255),
  indicatorType: z.enum(['IP', 'DOMAIN', 'URL', 'HASH']),
  provider: z.enum(['ABUSEIPDB', 'ALIENVAULT_OTX', 'VIRUSTOTAL', 'OPENCTI', 'MISP', 'INTERNAL']),
  confidenceScore: z.number().int().min(0).max(100),
  threatType: z.string().min(2).max(80),
  description: z.string().max(500).optional(),
  expiresDays: z.number().int().min(1).max(365).default(30),
});

const reviewIndicatorSchema = z.object({
  falsePositive: z.boolean().optional(),
  falsePositiveReason: z.string().max(300).optional(),
  manualReviewStatus: z.enum(['PENDING_REVIEW', 'REVIEWED_SAFE', 'APPROVED_FOR_BLOCK']).optional(),
});

const updateIntegrationSchema = z.object({
  endpointUrl: z.string().max(255).optional(),
  enabled: z.boolean(),
  apiKey: z.string().min(8).max(512).optional(),
});

const emergencyRequestSchema = z.object({
  actionType: z.enum([
    'REVOKE_SESSIONS',
    'SUSPEND_ACCOUNT',
    'FORCE_PASSWORD_RESET',
    'REQUIRE_MFA_REENROLL',
    'BLOCK_IP',
    'DISABLE_API_CREDENTIAL',
    'ESCALATE_INCIDENT',
    'BREAK_GLASS_EMERGENCY',
    'CLOSE_CRITICAL_INCIDENT',
  ]),
  targetType: z.string().min(2).max(40),
  targetId: z.string().max(120).optional(),
  targetLabel: z.string().min(2).max(200),
  reason: z.string().min(10).max(1000),
  incidentId: z.string().uuid().optional(),
  confirmDestructive: z.literal(true),
});

const emergencyDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  decisionReason: z.string().min(5).max(1000),
});

const vulnCreateSchema = z.object({
  vulnCode: z.string().min(3).max(40),
  title: z.string().min(4).max(200),
  component: z.string().min(2).max(120),
  severity: z.enum(['INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  cvssScore: z.number().min(0).max(10).optional(),
  remediationPlan: z.string().max(1000).optional(),
  dueDate: z.string().optional(),
});

const vulnUpdateSchema = z.object({
  status: z.enum(['OPEN', 'IN_REMEDIATION', 'MITIGATED', 'RESOLVED', 'ACCEPTED']),
  remediationPlan: z.string().max(1000).optional(),
});

const endpointUpsertSchema = z.object({
  hostName: z.string().min(2).max(120),
  deviceRole: z.string().min(2).max(60),
  osPlatform: z.string().min(2).max(80),
  sensorStatus: z.enum(['ONLINE', 'DEGRADED', 'OFFLINE', 'UNCONNECTED']),
  malwareAlertsCount: z.number().int().min(0).max(1000).default(0),
  notes: z.string().max(500).optional(),
});

const apiCredentialSchema = z.object({
  name: z.string().min(3).max(120),
  scopes: z.array(z.string().min(2)).min(1),
});

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function createSocRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  // 1. Executive SOC Overview
  router.get('/overview', requirePermission('security_soc.overview.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const overview = await getSocOverview(db, req.auth!.schoolId);
      res.json({
        generatedAt: formatAddisAbabaTimestamp(new Date()),
        actorRole: req.auth!.roleCode,
        ...overview,
      });
    } catch (err) {
      next(err);
    }
  });

  // 2. Real-Time Server-Sent Events (SSE) Stream
  router.get('/stream', requirePermission('security_soc.events.view'), (req, res) => {
    const schoolId = req.auth!.schoolId;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, payload: unknown) => {
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent('connected', {
      status: 'connected',
      schoolId,
      timestamp: new Date().toISOString(),
    });

    const listener = (payload: SocStreamPayload) => {
      if (payload.schoolId !== schoolId) return;
      sendEvent('soc_event', payload);
    };

    socEventBus.on('soc_event', listener);
    const heartbeat = setInterval(() => {
      res.write(`: keepalive ${Date.now()}\n\n`);
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      socEventBus.off('soc_event', listener);
    });
  });

  // 3. Live Threat Monitoring & Paginated Events
  router.get('/events', requirePermission('security_soc.events.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const result = await listSocEvents(db, req.auth!.schoolId, {
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
        sourceIp: typeof req.query.sourceIp === 'string' ? req.query.sourceIp : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Acknowledge SOC alert (Director, Security Officer, System Admin — NOT read-only Auditor)
  router.post('/alerts/:id/acknowledge', async (req, res, next) => {
    try {
      const perms = req.auth!.permissions;
      if (!perms.has('security_soc.incidents.investigate') && !perms.has('security_soc.approvals.decide')) {
        res.status(403).json({ error: 'Read-only roles cannot acknowledge alerts.', code: 'FORBIDDEN' });
        return;
      }
      const db = await dbProvider();
      const upd = await db.query(
        `UPDATE security_alerts
         SET acknowledged_at = NOW(),
             acknowledged_by = $1,
             status = CASE WHEN status = 'OPEN' THEN 'ACKNOWLEDGED' ELSE status END
         WHERE id = $2 AND school_id = $3
         RETURNING id`,
        [req.auth!.userId, req.params.id, req.auth!.schoolId]
      );
      if (upd.rowCount === 0) {
        res.status(404).json({ error: 'Alert not found' });
        return;
      }
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SOC_ALERT_ACKNOWLEDGED',
        resourceType: 'security_alerts',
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
  });

  // 4. Network, Login, Student Data, Insider, API, Database Telemetry Slices
  router.get('/telemetry', requirePermission('security_soc.events.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const slices = await getSocTelemetrySlices(db, req.auth!.schoolId);
      res.json(slices);
    } catch (err) {
      next(err);
    }
  });

  // 5. Detection Rules
  router.get('/rules', requirePermission('security_soc.events.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rules = await db.query(
        `SELECT * FROM detection_rules WHERE school_id = $1 ORDER BY category ASC, rule_code ASC`,
        [req.auth!.schoolId]
      );
      res.json({ rules: rules.rows });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/rules/:id', requirePermission('security_soc.rules.manage'), async (req, res, next) => {
    try {
      const parsed = updateRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid detection rule update', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const upd = await db.query(
        `UPDATE detection_rules
         SET enabled = COALESCE($1, enabled),
             threshold_count = COALESCE($2, threshold_count),
             window_seconds = COALESCE($3, window_seconds),
             severity = COALESCE($4, severity),
             auto_create_incident = COALESCE($5, auto_create_incident),
             updated_by = $6,
             updated_at = NOW()
         WHERE id = $7 AND school_id = $8
         RETURNING *`,
        [
          d.enabled ?? null,
          d.thresholdCount ?? null,
          d.windowSeconds ?? null,
          d.severity ?? null,
          d.autoCreateIncident ?? null,
          req.auth!.userId,
          req.params.id,
          req.auth!.schoolId,
        ]
      );
      if (!upd.rows[0]) {
        res.status(404).json({ error: 'Detection rule not found' });
        return;
      }
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'DETECTION_RULE_UPDATED',
        resourceType: 'detection_rules',
        resourceId: String(req.params.id),
        outcome: 'SUCCESS',
        classification: 'RESTRICTED',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: d,
      });
      res.json({ rule: upd.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // 6. Security Incident Management
  router.get('/incidents', requirePermission('security_soc.incidents.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const conds = ['si.school_id = $1'];
      const params: unknown[] = [req.auth!.schoolId];
      if (typeof req.query.status === 'string' && req.query.status) {
        params.push(req.query.status.toUpperCase());
        conds.push(`si.status = $${params.length}`);
      }
      if (typeof req.query.severity === 'string' && req.query.severity) {
        params.push(req.query.severity.toUpperCase());
        conds.push(`si.severity = $${params.length}`);
      }
      const rows = await db.query(
        `SELECT si.*, u.full_name AS assigned_officer_name, u.username AS assigned_officer_username,
                approver.full_name AS closure_approved_by_name
         FROM security_incidents si
         LEFT JOIN users u ON u.id = si.assigned_officer_id
         LEFT JOIN users approver ON approver.id = si.closure_approved_by
         WHERE ${conds.join(' AND ')}
         ORDER BY
           CASE WHEN si.status IN ('NEW', 'INVESTIGATING', 'REOPENED') THEN 0 ELSE 1 END,
           si.last_activity_at DESC`,
        params
      );
      res.json({ incidents: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/incidents/:id', requirePermission('security_soc.incidents.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [incRes, histRes] = await Promise.all([
        db.query(
          `SELECT si.*, u.full_name AS assigned_officer_name, approver.full_name AS closure_approved_by_name
           FROM security_incidents si
           LEFT JOIN users u ON u.id = si.assigned_officer_id
           LEFT JOIN users approver ON approver.id = si.closure_approved_by
           WHERE si.id = $1 AND si.school_id = $2`,
          [req.params.id, req.auth!.schoolId]
        ),
        db.query(
          `SELECT * FROM security_incident_history WHERE incident_id = $1 ORDER BY created_at ASC`,
          [req.params.id]
        ),
      ]);
      if (!incRes.rows[0]) {
        res.status(404).json({ error: 'Security incident not found' });
        return;
      }
      res.json({ incident: incRes.rows[0], history: histRes.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/incidents', requirePermission('security_soc.incidents.investigate'), async (req, res, next) => {
    try {
      const parsed = createIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid incident payload', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const meta = getClientMeta(req);
      const created = await createManualIncident(db, {
        schoolId: req.auth!.schoolId,
        ...parsed.data,
        actorId: req.auth!.userId,
        actorName: req.auth!.fullName,
        actorRole: req.auth!.roleCode,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      res.status(201).json({ incident: created });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/incidents/:id', async (req, res, next) => {
    try {
      const parsed = updateIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid incident update', details: parsed.error.flatten() });
        return;
      }
      const perms = req.auth!.permissions;
      const isAuthorizedClosureOnly =
        parsed.data.status === 'CLOSED' &&
        perms.has('security_soc.approvals.decide') &&
        !parsed.data.assignedOfficerId &&
        !parsed.data.investigationNote &&
        !parsed.data.responseAction;

      if (!perms.has('security_soc.incidents.investigate') && !isAuthorizedClosureOnly) {
        res.status(403).json({
          error: 'Forbidden: insufficient authorized permissions',
          code: 'FORBIDDEN',
        });
        return;
      }
      const db = await dbProvider();
      const meta = getClientMeta(req);
      const result = await updateIncidentCase(db, {
        schoolId: req.auth!.schoolId,
        incidentId: String(req.params.id),
        status: parsed.data.status,
        assignedOfficerId: parsed.data.assignedOfficerId,
        investigationNote: parsed.data.investigationNote,
        responseAction: parsed.data.responseAction,
        resolutionSummary: parsed.data.resolutionSummary,
        actorId: req.auth!.userId,
        actorName: req.auth!.fullName,
        actorRole: req.auth!.roleCode,
        canApproveClosure: req.auth!.permissions.has('security_soc.approvals.decide'),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.message, code: result.code });
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // 7. Threat Intelligence & Encrypted Integrations
  router.get('/threat-intel', requirePermission('security_soc.events.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [indicators, integrations, blockedIps] = await Promise.all([
        db.query(
          `SELECT ti.*, u.full_name AS reviewed_by_name
           FROM threat_indicators ti
           LEFT JOIN users u ON u.id = ti.reviewed_by
           WHERE ti.school_id = $1
           ORDER BY ti.created_at DESC`,
          [req.auth!.schoolId]
        ),
        db.query<{
          id: string;
          provider: string;
          category: string;
          display_name: string;
          endpoint_url: string;
          api_key_encrypted: string | null;
          enabled: boolean;
          last_sync_at: string | null;
          last_status: string;
          updated_at: string;
        }>(
          `SELECT id, provider, category, display_name, endpoint_url, api_key_encrypted,
                  enabled, last_sync_at, last_status, updated_at
           FROM security_integrations
           WHERE school_id = $1
           ORDER BY category ASC, provider ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT * FROM blocked_ips WHERE school_id = $1 ORDER BY created_at DESC`,
          [req.auth!.schoolId]
        ),
      ]);

      // Never return raw or encrypted API keys to clients
      const safeIntegrations = integrations.rows.map((i) => ({
        id: i.id,
        provider: i.provider,
        category: i.category,
        display_name: i.display_name,
        endpoint_url: i.endpoint_url,
        hasApiKey: Boolean(i.api_key_encrypted),
        enabled: i.enabled,
        last_sync_at: i.last_sync_at,
        last_status: i.last_status,
        updated_at: i.updated_at,
      }));

      res.json({
        indicators: indicators.rows,
        integrations: safeIntegrations,
        blockedIps: blockedIps.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/threat-intel/indicators', requirePermission('security_soc.threat_intel.manage'), async (req, res, next) => {
    try {
      const parsed = createIndicatorSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid threat indicator payload', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const expiresAt = new Date(Date.now() + d.expiresDays * 24 * 3600 * 1000).toISOString();
      const inserted = await db.query(
        `INSERT INTO threat_indicators (
           school_id, indicator, indicator_type, provider, confidence_score,
           threat_type, description, expires_at, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (school_id, indicator, provider) DO UPDATE
           SET confidence_score = EXCLUDED.confidence_score,
               threat_type = EXCLUDED.threat_type,
               description = EXCLUDED.description,
               expires_at = EXCLUDED.expires_at,
               false_positive = false
         RETURNING *`,
        [
          req.auth!.schoolId,
          d.indicator.trim(),
          d.indicatorType,
          d.provider,
          d.confidenceScore,
          d.threatType,
          d.description ?? '',
          expiresAt,
          req.auth!.userId,
        ]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'THREAT_INDICATOR_ADDED',
        resourceType: 'threat_indicators',
        resourceId: String(inserted.rows[0]?.id ?? ''),
        outcome: 'SUCCESS',
        classification: 'RESTRICTED',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { indicator: d.indicator, provider: d.provider, confidence: d.confidenceScore },
      });
      res.status(201).json({ indicator: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/threat-intel/indicators/:id', requirePermission('security_soc.threat_intel.manage'), async (req, res, next) => {
    try {
      const parsed = reviewIndicatorSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid indicator review payload' });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const upd = await db.query(
        `UPDATE threat_indicators
         SET false_positive = COALESCE($1, false_positive),
             false_positive_reason = COALESCE($2, false_positive_reason),
             manual_review_status = COALESCE($3, manual_review_status),
             reviewed_by = $4,
             reviewed_at = NOW()
         WHERE id = $5 AND school_id = $6
         RETURNING *`,
        [
          d.falsePositive ?? null,
          d.falsePositiveReason ?? null,
          d.manualReviewStatus ?? null,
          req.auth!.userId,
          req.params.id,
          req.auth!.schoolId,
        ]
      );
      if (!upd.rows[0]) {
        res.status(404).json({ error: 'Threat indicator not found' });
        return;
      }
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'THREAT_INDICATOR_REVIEWED',
        resourceType: 'threat_indicators',
        resourceId: String(req.params.id),
        outcome: 'SUCCESS',
        classification: 'RESTRICTED',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: d,
      });
      res.json({ indicator: upd.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/integrations/:provider',
    requirePermission('security_soc.integrations.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = updateIntegrationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid integration settings', details: parsed.error.flatten() });
          return;
        }
        const db = await dbProvider();
        const provider = String(req.params.provider ?? '').toUpperCase();
        const encKey = parsed.data.apiKey ? encryptAesGcm(parsed.data.apiKey) : null;
        const upd = await db.query<{
          id: string;
          provider: string;
          enabled: boolean;
          endpoint_url: string;
          last_status: string;
        }>(
          `UPDATE security_integrations
           SET endpoint_url = COALESCE($1, endpoint_url),
               enabled = $2,
               api_key_encrypted = COALESCE($3, api_key_encrypted),
               last_status = CASE WHEN $2 THEN 'CONFIGURED' ELSE 'DISABLED' END,
               updated_by = $4,
               updated_at = NOW()
           WHERE provider = $5 AND school_id = $6
           RETURNING id, provider, enabled, endpoint_url, last_status`,
          [
            parsed.data.endpointUrl ?? null,
            parsed.data.enabled,
            encKey,
            req.auth!.userId,
            provider,
            req.auth!.schoolId,
          ]
        );
        if (!upd.rows[0]) {
          res.status(404).json({ error: 'Integration provider not found' });
          return;
        }
        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'SECURITY_INTEGRATION_UPDATED',
          resourceType: 'security_integrations',
          resourceId: upd.rows[0].id,
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
          metadata: { provider, enabled: parsed.data.enabled, keyRotated: Boolean(encKey) },
        });
        res.json({ integration: upd.rows[0] });
      } catch (err) {
        next(err);
      }
    }
  );

  // 8. Emergency Security Controls & Dual-Control Separation of Duties
  router.get('/approvals', requirePermission('security_soc.incidents.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [approvals, users, blockedIps, apiCreds] = await Promise.all([
        db.query(
          `SELECT * FROM security_approvals WHERE school_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT u.id, u.username, u.full_name, r.code AS role_code, u.account_status, u.mfa_enabled
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1
           ORDER BY u.username ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT id, ip_address, reason, active, expires_at FROM blocked_ips WHERE school_id = $1 ORDER BY created_at DESC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT id, name, key_prefix, status FROM api_credentials WHERE school_id = $1 ORDER BY created_at DESC`,
          [req.auth!.schoolId]
        ),
      ]);
      res.json({
        approvals: approvals.rows,
        users: users.rows,
        blockedIps: blockedIps.rows,
        apiCredentials: apiCreds.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/emergency/request',
    requirePermission('security_soc.emergency.request', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = emergencyRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: 'Explicit confirmation and detailed justification (>= 10 chars) are required.',
            details: parsed.error.flatten(),
          });
          return;
        }
        const db = await dbProvider();
        const d = parsed.data;
        const code = generateSocCode('SEC-APR');
        const meta = getClientMeta(req);

        const created = await db.query(
          `INSERT INTO security_approvals (
             school_id, request_code, action_type, target_type, target_id, target_label,
             reason, incident_id, requested_by, requested_by_name, status, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING', true)
           RETURNING *`,
          [
            req.auth!.schoolId,
            code,
            d.actionType,
            d.targetType,
            d.targetId ?? null,
            d.targetLabel,
            d.reason,
            d.incidentId ?? null,
            req.auth!.userId,
            req.auth!.fullName,
          ]
        );

        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: `EMERGENCY_${d.actionType}_REQUESTED`,
          resourceType: 'security_approvals',
          resourceId: String(created.rows[0]?.id ?? ''),
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { requestCode: code, target: d.targetLabel, reason: d.reason },
        });

        socEventBus.publish({
          type: 'APPROVAL_UPDATE',
          schoolId: req.auth!.schoolId,
          timestamp: new Date().toISOString(),
          data: { requestCode: code, actionType: d.actionType, status: 'PENDING' },
        });

        res.status(201).json({ approval: created.rows[0] });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/approvals/:id/decide',
    requirePermission('security_soc.approvals.decide', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = emergencyDecisionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Decision and detailed reason (>= 5 chars) are required.' });
          return;
        }
        const db = await dbProvider();
        const meta = getClientMeta(req);
        const result = await executeSecurityApproval(db, {
          schoolId: req.auth!.schoolId,
          approvalId: String(req.params.id),
          decision: parsed.data.decision,
          decisionReason: parsed.data.decisionReason,
          actorId: req.auth!.userId,
          actorName: req.auth!.fullName,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          canExecute: req.auth!.permissions.has('security_soc.emergency.execute') || parsed.data.decision === 'REJECTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.message, code: result.code });
          return;
        }
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Create API credential (for API Security & Credential Disable testing)
  router.post(
    '/api-credentials',
    requirePermission('security_soc.integrations.manage', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = apiCredentialSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid API credential request' });
          return;
        }
        const db = await dbProvider();
        const rawSecret = `amhs_${randomTokenHex(20)}`;
        const prefix = rawSecret.slice(0, 12);
        const created = await db.query(
          `INSERT INTO api_credentials (school_id, name, key_prefix, key_hash, scopes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, name, key_prefix, scopes, status, created_at`,
          [
            req.auth!.schoolId,
            parsed.data.name,
            prefix,
            sha256Hex(rawSecret),
            parsed.data.scopes,
            req.auth!.userId,
          ]
        );
        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'API_CREDENTIAL_ISSUED',
          resourceType: 'api_credentials',
          resourceId: String(created.rows[0]?.id ?? ''),
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
          metadata: { name: parsed.data.name, prefix },
        });
        res.status(201).json({ credential: created.rows[0], oneTimeToken: rawSecret });
      } catch (err) {
        next(err);
      }
    }
  );

  // 9. Security Team Monitoring
  router.get('/team', requirePermission('security_soc.incidents.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [officers, metrics, pendingApprovals] = await Promise.all([
        db.query(
          `SELECT u.id, u.full_name, r.code AS role_code, r.name AS role_name,
                  u.account_status, u.mfa_enabled,
                  COUNT(si.id) FILTER (WHERE si.status NOT IN ('RESOLVED', 'CLOSED'))::int AS open_investigations,
                  COUNT(si.id) FILTER (WHERE si.status IN ('RESOLVED', 'CLOSED'))::int AS completed_reviews,
                  COUNT(si.id) FILTER (WHERE si.status NOT IN ('RESOLVED', 'CLOSED') AND si.sla_due_at < NOW())::int AS overdue_incidents
           FROM users u
           JOIN roles r ON r.id = u.role_id
           LEFT JOIN security_incidents si ON si.assigned_officer_id = u.id AND si.school_id = u.school_id
           WHERE u.school_id = $1 AND r.code IN ('SECURITY_OFFICER', 'SYSTEM_ADMIN', 'AUDITOR', 'DIRECTOR')
           GROUP BY u.id, u.full_name, r.code, r.name, u.account_status, u.mfa_enabled
           ORDER BY open_investigations DESC, u.full_name ASC`,
          [schoolId]
        ),
        db.query<{ avg_response_minutes: string | null; overdue_total: string; open_total: string }>(
          `SELECT
             ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(closure_approved_at, updated_at) - first_detected_at)) / 60.0) FILTER (WHERE status IN ('RESOLVED', 'CLOSED')), 1) AS avg_response_minutes,
             COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'CLOSED') AND sla_due_at < NOW()) AS overdue_total,
             COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'CLOSED')) AS open_total
           FROM security_incidents
           WHERE school_id = $1`,
          [schoolId]
        ),
        db.query(
          `SELECT id, request_code, action_type, target_label, requested_by_name, status, created_at
           FROM security_approvals
           WHERE school_id = $1 AND status = 'PENDING'
           ORDER BY created_at DESC`,
          [schoolId]
        ),
      ]);

      res.json({
        team: officers.rows,
        summary: {
          avgResolutionMinutes: metrics.rows[0]?.avg_response_minutes ? Number(metrics.rows[0].avg_response_minutes) : null,
          overdueIncidents: Number(metrics.rows[0]?.overdue_total ?? 0),
          openIncidents: Number(metrics.rows[0]?.open_total ?? 0),
          pendingApprovalsCount: pendingApprovals.rows.length,
        },
        pendingApprovals: pendingApprovals.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // 10. Vulnerabilities, Endpoints, Backups, Policies, Notifications
  router.get('/posture', requirePermission('security_soc.overview.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [vulns, backups, endpoints, policies, notifications, chain] = await Promise.all([
        db.query(`SELECT * FROM security_vulnerabilities WHERE school_id = $1 ORDER BY created_at DESC`, [schoolId]),
        db.query(
          `SELECT b.*, u.full_name AS initiated_by_name
           FROM backup_recovery_logs b
           LEFT JOIN users u ON u.id = b.initiated_by
           WHERE b.school_id = $1
           ORDER BY b.created_at DESC
           LIMIT 25`,
          [schoolId]
        ),
        db.query(`SELECT * FROM endpoint_security_telemetry WHERE school_id = $1 ORDER BY host_name ASC`, [schoolId]),
        db.query(`SELECT * FROM security_policies WHERE school_id = $1 ORDER BY policy_code ASC`, [schoolId]),
        db.query(
          `SELECT * FROM security_notifications WHERE school_id = $1 ORDER BY created_at DESC LIMIT 30`,
          [schoolId]
        ),
        verifyAuditChain(db),
      ]);
      res.json({
        vulnerabilities: vulns.rows,
        backups: backups.rows,
        endpoints: endpoints.rows,
        policies: policies.rows,
        notifications: notifications.rows,
        auditChainStatus: chain,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/posture/backup-verify', async (req, res, next) => {
    try {
      const perms = req.auth!.permissions;
      if (!perms.has('security_soc.posture.manage') && !perms.has('security_soc.approvals.decide')) {
        res.status(403).json({ error: 'Insufficient permissions to trigger integrity verification.', code: 'FORBIDDEN' });
        return;
      }
      const db = await dbProvider();
      const meta = getClientMeta(req);
      const record = await runSocIntegritySelfTest(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      res.status(201).json({ backupRecord: record });
    } catch (err) {
      next(err);
    }
  });

  router.post('/posture/vulnerabilities', requirePermission('security_soc.posture.manage'), async (req, res, next) => {
    try {
      const parsed = vulnCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid vulnerability payload', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const inserted = await db.query(
        `INSERT INTO security_vulnerabilities (
           school_id, vuln_code, title, component, severity, cvss_score, remediation_plan, due_date
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          req.auth!.schoolId,
          d.vulnCode,
          d.title,
          d.component,
          d.severity,
          d.cvssScore ?? null,
          d.remediationPlan ?? '',
          d.dueDate ?? null,
        ]
      );
      res.status(201).json({ vulnerability: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/posture/vulnerabilities/:id', requirePermission('security_soc.posture.manage'), async (req, res, next) => {
    try {
      const parsed = vulnUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid vulnerability update' });
        return;
      }
      const db = await dbProvider();
      const resolved = parsed.data.status === 'RESOLVED' || parsed.data.status === 'MITIGATED';
      const upd = await db.query(
        `UPDATE security_vulnerabilities
         SET status = $1,
             remediation_plan = COALESCE($2, remediation_plan),
             resolved_at = CASE WHEN $3 THEN NOW() ELSE NULL END
         WHERE id = $4 AND school_id = $5
         RETURNING *`,
        [parsed.data.status, parsed.data.remediationPlan ?? null, resolved, req.params.id, req.auth!.schoolId]
      );
      if (!upd.rows[0]) {
        res.status(404).json({ error: 'Vulnerability record not found' });
        return;
      }
      res.json({ vulnerability: upd.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/posture/endpoints', requirePermission('security_soc.posture.manage'), async (req, res, next) => {
    try {
      const parsed = endpointUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid endpoint telemetry payload' });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const row = await db.query(
        `INSERT INTO endpoint_security_telemetry (
           school_id, host_name, device_role, os_platform, sensor_status,
           malware_alerts_count, last_heartbeat_at, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
         ON CONFLICT (school_id, host_name) DO UPDATE
           SET device_role = EXCLUDED.device_role,
               os_platform = EXCLUDED.os_platform,
               sensor_status = EXCLUDED.sensor_status,
               malware_alerts_count = EXCLUDED.malware_alerts_count,
               last_heartbeat_at = NOW(),
               notes = EXCLUDED.notes,
               updated_at = NOW()
         RETURNING *`,
        [req.auth!.schoolId, d.hostName, d.deviceRole, d.osPlatform, d.sensorStatus, d.malwareAlertsCount, d.notes ?? '']
      );
      res.status(201).json({ endpoint: row.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/read', requirePermission('security_soc.overview.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE security_notifications SET read_at = NOW() WHERE id = $1 AND school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // 11. Security Reports (10 Report Types + PDF / CSV Export)
  async function buildSecurityReportData(
    db: DbClient,
    schoolId: string,
    reportType: string,
    period: string,
    severityFilter: string
  ) {
    const interval = period === 'DAILY' ? '24 hours' : period === 'WEEKLY' ? '7 days' : '30 days';
    const [overview, events, incidents, vulns, backups, logins] = await Promise.all([
      getSocOverview(db, schoolId),
      db.query(
        `SELECT event_code, category, severity, detection_source, actor_username, source_ip, request_path, summary, created_at
         FROM security_events
         WHERE school_id = $1
           AND created_at >= NOW() - ($2::interval)
           AND ($3 = '' OR severity = $3)
         ORDER BY created_at DESC
         LIMIT 100`,
        [schoolId, interval, severityFilter]
      ),
      db.query(
        `SELECT incident_code, title, category, severity, status, affected_account, first_detected_at, last_activity_at
         FROM security_incidents
         WHERE school_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [schoolId]
      ),
      db.query(
        `SELECT vuln_code, title, component, severity, status, cvss_score FROM security_vulnerabilities WHERE school_id = $1`,
        [schoolId]
      ),
      db.query(
        `SELECT backup_code, backup_type, storage_engine, records_verified, status, created_at FROM backup_recovery_logs WHERE school_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [schoolId]
      ),
      db.query(
        `SELECT username_attempted, success, failure_reason, mfa_used, ip_address, risk_score, created_at
         FROM login_events
         WHERE (user_id IS NULL OR user_id IN (SELECT id FROM users WHERE school_id = $1))
           AND created_at >= NOW() - ($2::interval)
         ORDER BY created_at DESC
         LIMIT 60`,
        [schoolId, interval]
      ),
    ]);

    return {
      reportType,
      period,
      filters: { severity: severityFilter || 'ALL' },
      source: 'AMHSMS PostgreSQL SOC & Audit Store',
      generatedAt: formatAddisAbabaTimestamp(new Date()),
      overview,
      events: events.rows,
      incidents: incidents.rows,
      vulnerabilities: vulns.rows,
      backups: backups.rows,
      logins: logins.rows,
    };
  }

  router.get('/reports/summary', requirePermission('security_soc.reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const reportType = String(req.query.type ?? 'DAILY_ACTIVITY').toUpperCase();
      const period = String(req.query.period ?? 'WEEKLY').toUpperCase();
      const severity = typeof req.query.severity === 'string' ? req.query.severity.toUpperCase() : '';
      const data = await buildSecurityReportData(db, req.auth!.schoolId, reportType, period, severity);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/reports/export',
    requirePermission('security_soc.reports.export', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const format = String(req.query.format ?? 'csv').toLowerCase();
        const reportType = String(req.query.type ?? 'DAILY_ACTIVITY').toUpperCase();
        const period = String(req.query.period ?? 'WEEKLY').toUpperCase();
        const severity = typeof req.query.severity === 'string' ? req.query.severity.toUpperCase() : '';
        const db = await dbProvider();
        const data = await buildSecurityReportData(db, req.auth!.schoolId, reportType, period, severity);
        const meta = getClientMeta(req);

        await appendAuditLog(db, {
          schoolId: req.auth!.schoolId,
          actorId: req.auth!.userId,
          actorUsername: req.auth!.username,
          actorRole: req.auth!.roleCode,
          action: 'SOC_SECURITY_REPORT_EXPORTED',
          resourceType: 'security_reports',
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { format, reportType, period, severity: severity || 'ALL' },
        });

        if (format === 'csv') {
          const lines = [
            `# AMHSMS Security Report: ${reportType}`,
            `# Period: ${period} | Filter Severity: ${data.filters.severity} | Source: ${data.source}`,
            `# Generated: ${data.generatedAt.ethiopian} (${data.generatedAt.gregorian}) ${data.generatedAt.timeAddis}`,
            ['Timestamp', 'Event Code', 'Category', 'Severity', 'Source', 'Actor', 'IP', 'Path', 'Summary'].map(csvCell).join(','),
            ...(data.events as Array<Record<string, unknown>>).map((ev) =>
              [
                ev.created_at,
                ev.event_code,
                ev.category,
                ev.severity,
                ev.detection_source,
                ev.actor_username || '',
                ev.source_ip || '',
                ev.request_path || '',
                ev.summary,
              ]
                .map(csvCell)
                .join(',')
            ),
          ];
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="AMHSMS_SOC_${reportType}.csv"`
          );
          res.send(lines.join('\n'));
          return;
        }

        const reqLang = resolveRequestLang(req);
        const pdfLabels = getPdfLabels(reqLang);
        const tsLocalized = formatAddisAbabaTimestamp(new Date(), reqLang);
        const doc = new PDFDocument({ margin: 48, size: 'A4' });
        configureEthiopicPdfDocument(doc);
        const chunks: Buffer[] = [];
        doc.on('data', (chunk: Buffer) => chunks.push(chunk));
        doc.on('end', () => {
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="AMHSMS_SOC_${reportType}.pdf"`
          );
          res.send(Buffer.concat(chunks));
        });

        doc.fontSize(16).text(pdfLabels.socReportTitle);
        doc.fontSize(11).text(`${reportType} | ${period} | ${data.filters.severity}`);
        doc.fontSize(9).text(`Source: ${data.source}`);
        doc.text(`${pdfLabels.generatedLabel}: ${tsLocalized.ethiopian} (${tsLocalized.gregorian}) - ${tsLocalized.timeAddis}`);
        doc.text(`${pdfLabels.authorizedBy}: ${req.auth!.fullName} (${req.auth!.roleName})`);
        doc.moveDown();

        const c = data.overview.cards;
        doc.fontSize(12).text(pdfLabels.socExecPosture, { underline: true });
        doc.fontSize(10).text(
          `Status: ${c.currentSecurityStatus} | Critical: ${c.criticalSecurityAlerts} | Incidents: ${c.activeSecurityIncidents} | Failed Logins (24h): ${c.failedLoginAttempts} | Unauth (24h): ${c.unauthorizedAccessAttempts} | Chain: ${data.overview.auditChainStatus.valid ? 'VERIFIED' : 'BROKEN'}`
        );
        doc.moveDown();

        doc.fontSize(12).text(pdfLabels.socRecentIncidents, { underline: true });
        for (const inc of (data.incidents as Array<Record<string, unknown>>).slice(0, 12)) {
          doc.fontSize(9).text(`- [${inc.severity}] ${inc.incident_code} (${inc.status}): ${inc.title}`);
        }
        doc.moveDown();

        doc.fontSize(12).text(pdfLabels.socObservableEvents, { underline: true });
        for (const ev of (data.events as Array<Record<string, unknown>>).slice(0, 20)) {
          doc.fontSize(9).text(`- [${ev.severity}] ${ev.event_code} (${ev.source_ip || 'local'}): ${ev.summary}`);
        }
        doc.end();
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
