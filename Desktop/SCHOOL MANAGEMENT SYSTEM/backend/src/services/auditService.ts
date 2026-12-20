import { type DbClient, type DbExecutor } from '../db/connection.js';
import { sha256Hex } from '../security/crypto.js';

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|cookie|csrf|recovery|totp|otp|authorization|key)/i;

export function redactSensitiveMetadata(
  input: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!input) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      clean[key] = redactSensitiveMetadata(value as Record<string, unknown>);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export interface AuditEntryInput {
  schoolId?: string | null;
  actorId?: string | null;
  actorUsername?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  classification?: 'PUBLIC' | 'INTERNAL' | 'RESTRICTED' | 'CONFIDENTIAL' | 'TOP_SECRET_SAFEGUARDING';
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const GENESIS_HASH = '0'.repeat(64);

function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(canonicalizeValue);
  }
  if (val && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      const entry = (val as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return val;
}

function canonicalJson(val: Record<string, unknown> | undefined): string {
  return JSON.stringify(canonicalizeValue(val ?? {}));
}

function computeAuditHash(params: {
  prevHash: string;
  schoolId: string | null;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  classification: string;
  metadataJson: string;
}): string {
  const canonical = JSON.stringify({
    prevHash: params.prevHash,
    schoolId: params.schoolId,
    actorId: params.actorId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    outcome: params.outcome,
    classification: params.classification,
    metadata: params.metadataJson,
  });
  return sha256Hex(canonical);
}

export async function appendAuditLog(
  db: DbClient | DbExecutor,
  entry: AuditEntryInput
): Promise<void> {
  const safeMetadata = redactSensitiveMetadata(entry.metadata);
  const metadataJson = canonicalJson(safeMetadata);
  const classification = entry.classification ?? 'INTERNAL';

  const runInsert = async (exec: DbExecutor) => {
    await exec.query(`SELECT pg_advisory_xact_lock(918273645)`);
    const lastRes = await exec.query<{ entry_hash: string }>(
      `SELECT entry_hash FROM audit_logs ORDER BY seq_num DESC LIMIT 1`
    );
    const prevHash = lastRes.rows[0]?.entry_hash ?? GENESIS_HASH;
    const entryHash = computeAuditHash({
      prevHash,
      schoolId: entry.schoolId ?? null,
      actorId: entry.actorId ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      outcome: entry.outcome,
      classification,
      metadataJson,
    });

    await exec.query(
      `INSERT INTO audit_logs (
         school_id, actor_id, actor_username, actor_role, action,
         resource_type, resource_id, outcome, classification,
         ip_address, user_agent, metadata, prev_hash, entry_hash
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14)`,
      [
        entry.schoolId ?? null,
        entry.actorId ?? null,
        entry.actorUsername ?? null,
        entry.actorRole ?? null,
        entry.action,
        entry.resourceType,
        entry.resourceId ?? null,
        entry.outcome,
        classification,
        entry.ipAddress ?? null,
        entry.userAgent ?? null,
        metadataJson,
        prevHash,
        entryHash,
      ]
    );
  };

  if ('withTransaction' in db) {
    await db.withTransaction(runInsert);
  } else {
    await runInsert(db);
  }
}

export async function verifyAuditChain(db: DbExecutor): Promise<{
  valid: boolean;
  totalEntries: number;
  brokenAtSeq: number | null;
}> {
  const { rows } = await db.query<{
    seq_num: string | number;
    school_id: string | null;
    actor_id: string | null;
    action: string;
    resource_type: string;
    resource_id: string | null;
    outcome: string;
    classification: string;
    metadata: Record<string, unknown>;
    prev_hash: string;
    entry_hash: string;
  }>(
    `SELECT seq_num, school_id, actor_id, action, resource_type, resource_id,
            outcome, classification, metadata, prev_hash, entry_hash
     FROM audit_logs
     ORDER BY seq_num ASC`
  );

  let expectedPrev = GENESIS_HASH;
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtSeq: Number(row.seq_num),
      };
    }
    const recomputed = computeAuditHash({
      prevHash: row.prev_hash,
      schoolId: row.school_id,
      actorId: row.actor_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      outcome: row.outcome,
      classification: row.classification,
      metadataJson: canonicalJson(row.metadata ?? {}),
    });
    if (recomputed !== row.entry_hash) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtSeq: Number(row.seq_num),
      };
    }
    expectedPrev = row.entry_hash;
  }

  return { valid: true, totalEntries: rows.length, brokenAtSeq: null };
}
