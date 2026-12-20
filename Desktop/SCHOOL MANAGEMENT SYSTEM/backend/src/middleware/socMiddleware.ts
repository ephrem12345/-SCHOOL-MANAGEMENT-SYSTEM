import type { Request, Response, NextFunction } from 'express';
import { type DbClient } from '../db/connection.js';
import { getClientMeta } from './authMiddleware.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

const PASSWORD_KEYS = /^(password|currentPassword|newPassword|apiKey)$/i;
const INCIDENT_NOTE_KEYS = /^(note|investigationNotes|resolutionSummary|evidenceNotes)$/i;

const PATH_TRAVERSAL_RE = /(\.\.(?:[/\\]|%2f|%5c)|%2e%2e(?:[/\\]|%2f|%5c)|%252e%252e)/i;
const SQLI_RE =
  /(\bunion\s+(?:all\s+)?select\b|\bselect\b.+\bfrom\b\s+\w+|'\s*or\s+'?\d+'?\s*=\s*'?\d+|;\s*(?:drop|truncate|alter|delete)\s+(?:table|database)|\bsleep\s*\(\s*\d+\s*\)|\bwaitfor\s+delay\b)/i;
const XSS_RE = /(<script\b[^>]*>|javascript\s*:|on(?:error|load|mouseover|focus)\s*=)/i;

function collectScannableValues(
  val: unknown,
  keyName = '',
  skipSqliOnNotes = false,
  out: Array<{ text: string; checkSqli: boolean }> = []
): Array<{ text: string; checkSqli: boolean }> {
  if (PASSWORD_KEYS.test(keyName)) return out;
  const checkSqli = !(skipSqliOnNotes && INCIDENT_NOTE_KEYS.test(keyName));
  if (typeof val === 'string') {
    if (val.length > 0 && val.length <= 8000) out.push({ text: val, checkSqli });
  } else if (Array.isArray(val)) {
    for (const item of val) collectScannableValues(item, keyName, skipSqliOnNotes, out);
  } else if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      collectScannableValues(v, k, skipSqliOnNotes, out);
    }
  }
  return out;
}

export function createSocRequestGuard(dbProvider: () => Promise<DbClient>) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const db = req.db ?? (await dbProvider());
      req.db = db;
      const meta = getClientMeta(req);
      const cleanIp = meta.ipAddress.replace(/^::ffff:/, '').trim();

      // 1. Enforce confirmed active IP blocks
      const blocked = await db.query<{ id: string; school_id: string; reason: string }>(
        `SELECT id, school_id, reason
         FROM blocked_ips
         WHERE ip_address = $1
           AND active = true
           AND (expires_at IS NULL OR expires_at > NOW())
         LIMIT 1`,
        [cleanIp]
      );

      if (blocked.rows[0]) {
        await recordSecurityEvent(db, {
          schoolId: blocked.rows[0].school_id,
          eventCode: 'BLOCKED_IP_CONNECTION',
          category: 'NETWORK',
          severity: 'HIGH',
          detectionSource: 'IP_BLOCK_ENFORCER',
          sourceIp: cleanIp,
          requestOrigin: String(req.headers.origin || ''),
          httpMethod: req.method,
          requestPath: req.path,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Blocked source IP ${cleanIp} attempted ${req.method} ${req.path}.`,
          details: { reason: blocked.rows[0].reason },
        });
        res.status(403).json({
          error: 'Access denied: source IP is currently blocked by security policy.',
          code: 'IP_BLOCKED',
        });
        return;
      }

      // 2. Application attack inspection (Path Traversal, SQLi, XSS)
      const rawUrl = req.originalUrl || req.url || '';
      const isSocIncidentRoute = rawUrl.startsWith('/api/security/soc/incidents');
      const valuesToScan = [
        { text: rawUrl, checkSqli: true },
        ...collectScannableValues(req.query, '', false),
        ...collectScannableValues(req.body, '', isSocIncidentRoute),
      ];

      let attackMatch: {
        eventCode: string;
        statusCode: string;
        severity: 'HIGH' | 'CRITICAL';
        summary: string;
      } | null = null;

      for (const candidate of valuesToScan) {
        if (PATH_TRAVERSAL_RE.test(candidate.text)) {
          attackMatch = {
            eventCode: 'APP_PATH_TRAVERSAL',
            statusCode: 'PATH_TRAVERSAL_BLOCKED',
            severity: 'HIGH',
            summary: `Path traversal pattern detected on ${req.method} ${req.path}.`,
          };
          break;
        }
        if (candidate.checkSqli && SQLI_RE.test(candidate.text)) {
          attackMatch = {
            eventCode: 'APP_SQLI_INDICATOR',
            statusCode: 'SQL_INJECTION_BLOCKED',
            severity: 'CRITICAL',
            summary: `SQL injection pattern detected on ${req.method} ${req.path}.`,
          };
          break;
        }
        if (XSS_RE.test(candidate.text)) {
          attackMatch = {
            eventCode: 'APP_XSS_INDICATOR',
            statusCode: 'XSS_PAYLOAD_BLOCKED',
            severity: 'HIGH',
            summary: `Cross-site scripting payload indicator detected on ${req.method} ${req.path}.`,
          };
          break;
        }
      }

      if (attackMatch) {
        await recordSecurityEvent(db, {
          eventCode: attackMatch.eventCode,
          category: 'APP',
          severity: attackMatch.severity,
          detectionSource: 'APP_WAF_INSPECTOR',
          sourceIp: cleanIp,
          requestOrigin: String(req.headers.origin || ''),
          httpMethod: req.method,
          requestPath: req.path,
          httpStatus: 400,
          userAgent: meta.userAgent,
          summary: attackMatch.summary,
          details: { path: req.path, method: req.method },
        });
        res.status(400).json({
          error: 'Request rejected by application input security inspection.',
          code: attackMatch.statusCode,
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
