import { type DbExecutor } from '../db/connection.js';

export type ClassificationLevel =
  | 'PUBLIC'
  | 'INTERNAL'
  | 'RESTRICTED'
  | 'CONFIDENTIAL'
  | 'TOP_SECRET_SAFEGUARDING';

const CLASSIFICATION_RANK: Record<ClassificationLevel, number> = {
  PUBLIC: 0,
  INTERNAL: 1,
  RESTRICTED: 2,
  CONFIDENTIAL: 3,
  TOP_SECRET_SAFEGUARDING: 4,
};

export interface EffectivePermission {
  code: string;
  maxClassification: ClassificationLevel;
  requiresStepUp: boolean;
  source: 'ROLE' | 'OVERRIDE' | 'DELEGATION';
}

export interface UserAuthContext {
  userId: string;
  schoolId: string;
  username: string;
  fullName: string;
  email: string;
  roleCode: string;
  roleName: string;
  departmentId: string | null;
  approvalLimitEtb: number;
  dataClassificationCeiling: ClassificationLevel;
  assignedAcademicYear: string;
  preferredLanguage: string;
  isPrivileged: boolean;
  mfaEnabled: boolean;
  accountStatus: string;
  permissions: Map<string, EffectivePermission>;
}

export async function loadUserAuthContext(
  db: DbExecutor,
  userId: string
): Promise<UserAuthContext | null> {
  const userRes = await db.query<{
    id: string;
    school_id: string;
    username: string;
    full_name: string;
    email: string;
    role_id: string;
    role_code: string;
    role_name: string;
    is_privileged: boolean;
    department_id: string | null;
    approval_limit_etb: string;
    data_classification_ceiling: ClassificationLevel;
    assigned_academic_year: string;
    preferred_language: string;
    mfa_enabled: boolean;
    account_status: string;
  }>(
    `SELECT u.id, u.school_id, u.username, u.full_name, u.email,
            u.role_id, r.code AS role_code, r.name AS role_name, r.is_privileged,
            u.department_id, u.approval_limit_etb, u.data_classification_ceiling,
            u.assigned_academic_year, u.preferred_language,
            u.mfa_enabled, u.account_status
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1`,
    [userId]
  );

  const user = userRes.rows[0];
  if (!user) return null;

  const permMap = new Map<string, EffectivePermission>();

  // 1. Role permissions
  const rolePerms = await db.query<{
    code: string;
    max_classification: ClassificationLevel;
    requires_step_up: boolean;
  }>(
    `SELECT p.code, rp.max_classification, p.requires_step_up
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = $1`,
    [user.role_id]
  );

  for (const row of rolePerms.rows) {
    permMap.set(row.code, {
      code: row.code,
      maxClassification: row.max_classification,
      requiresStepUp: row.requires_step_up,
      source: 'ROLE',
    });
  }

  // 2. Active Delegated Authorities
  const delegations = await db.query<{
    permission_codes: string[];
  }>(
    `SELECT permission_codes
     FROM delegated_authorities
     WHERE delegate_id = $1
       AND school_id = $2
       AND status = 'ACTIVE'
       AND starts_at <= NOW()
       AND ends_at > NOW()`,
    [user.id, user.school_id]
  );

  for (const del of delegations.rows) {
    for (const code of del.permission_codes) {
      if (!permMap.has(code)) {
        const meta = await db.query<{ requires_step_up: boolean }>(
          `SELECT requires_step_up FROM permissions WHERE code = $1`,
          [code]
        );
        permMap.set(code, {
          code,
          maxClassification: 'RESTRICTED',
          requiresStepUp: meta.rows[0]?.requires_step_up ?? false,
          source: 'DELEGATION',
        });
      }
    }
  }

  // 3. Explicit user overrides (DENY takes strict precedence)
  const overrides = await db.query<{
    code: string;
    effect: 'ALLOW' | 'DENY';
    requires_step_up: boolean;
    school_id: string | null;
    academic_year: string | null;
  }>(
    `SELECT p.code, o.effect, p.requires_step_up, o.school_id, o.academic_year
     FROM user_permission_overrides o
     JOIN permissions p ON p.id = o.permission_id
     WHERE o.user_id = $1
       AND (o.expires_at IS NULL OR o.expires_at > NOW())`,
    [user.id]
  );

  for (const ov of overrides.rows) {
    if (ov.school_id && ov.school_id !== user.school_id) continue;
    if (ov.academic_year && ov.academic_year !== user.assigned_academic_year) continue;
    if (ov.effect === 'ALLOW' && !permMap.has(ov.code)) {
      permMap.set(ov.code, {
        code: ov.code,
        maxClassification: 'RESTRICTED',
        requiresStepUp: ov.requires_step_up,
        source: 'OVERRIDE',
      });
    }
  }
  for (const ov of overrides.rows) {
    if (ov.effect === 'DENY') {
      permMap.delete(ov.code);
    }
  }

  return {
    userId: user.id,
    schoolId: user.school_id,
    username: user.username,
    fullName: user.full_name,
    email: user.email,
    roleCode: user.role_code,
    roleName: user.role_name,
    departmentId: user.department_id,
    approvalLimitEtb: Number(user.approval_limit_etb),
    dataClassificationCeiling: user.data_classification_ceiling,
    assignedAcademicYear: user.assigned_academic_year,
    preferredLanguage: user.preferred_language,
    isPrivileged: Boolean(user.is_privileged),
    mfaEnabled: user.mfa_enabled,
    accountStatus: user.account_status,
    permissions: permMap,
  };
}

export interface AbacResourceContext {
  schoolId?: string;
  academicYear?: string;
  classification?: ClassificationLevel;
  amountEtb?: number;
  departmentId?: string;
  requesterId?: string;
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  reason: string;
  requiresStepUp: boolean;
}

export function evaluateAbacPolicy(
  user: UserAuthContext,
  requiredPermission: string,
  resource: AbacResourceContext = {},
  stepUpThresholdEtb = 50000
): PolicyEvaluationResult {
  if (user.accountStatus !== 'ACTIVE') {
    return {
      allowed: false,
      reason: `Account status is ${user.accountStatus}`,
      requiresStepUp: false,
    };
  }

  // Mandatory MFA gate: privileged-MFA roles require enrolled MFA
  if (!user.mfaEnabled && user.isPrivileged) {
    return {
      allowed: false,
      reason: 'Mandatory MFA is not enrolled on this privileged account',
      requiresStepUp: false,
    };
  }

  const perm = user.permissions.get(requiredPermission);
  if (!perm) {
    return {
      allowed: false,
      reason: `Missing required permission: ${requiredPermission}`,
      requiresStepUp: false,
    };
  }

  if (resource.schoolId && resource.schoolId !== user.schoolId) {
    return {
      allowed: false,
      reason: 'School assignment mismatch (ABAC boundary)',
      requiresStepUp: false,
    };
  }

  if (
    resource.academicYear &&
    resource.academicYear !== user.assignedAcademicYear
  ) {
    return {
      allowed: false,
      reason: 'Academic year scope mismatch (ABAC boundary)',
      requiresStepUp: false,
    };
  }

  // Data classification enforcement: lowest of user ceiling and permission max
  const requestedClass = resource.classification ?? 'INTERNAL';
  const effectiveCeiling = Math.min(
    CLASSIFICATION_RANK[user.dataClassificationCeiling],
    CLASSIFICATION_RANK[perm.maxClassification]
  );

  if (CLASSIFICATION_RANK[requestedClass] > effectiveCeiling) {
    return {
      allowed: false,
      reason: `Data classification '${requestedClass}' exceeds authorized clearance`,
      requiresStepUp: false,
    };
  }

  // Separation of duties check
  if (resource.requesterId && resource.requesterId === user.userId) {
    return {
      allowed: false,
      reason: 'Separation of duties prohibits deciding your own request',
      requiresStepUp: false,
    };
  }

  // Approval monetary limit check
  if (
    typeof resource.amountEtb === 'number' &&
    resource.amountEtb > user.approvalLimitEtb
  ) {
    return {
      allowed: false,
      reason: `Amount ${resource.amountEtb} ETB exceeds delegated approval limit of ${user.approvalLimitEtb} ETB`,
      requiresStepUp: false,
    };
  }

  const amountTriggersStepUp =
    typeof resource.amountEtb === 'number' &&
    resource.amountEtb >= stepUpThresholdEtb;

  return {
    allowed: true,
    reason: 'Authorized',
    requiresStepUp: perm.requiresStepUp || amountTriggersStepUp,
  };
}
