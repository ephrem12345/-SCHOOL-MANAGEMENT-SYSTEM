import { type DbClient } from './connection.js';
import { hashPassword } from '../security/passwordPolicy.js';
import { encryptAesGcm } from '../security/crypto.js';

const DEFAULT_STAFF_PASS =
  process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

const SOC_ROLES = [
  {
    code: 'SECURITY_OFFICER',
    name: 'Security Officer',
    desc: 'Investigates assigned cybersecurity incidents, records evidence, and coordinates containment',
    priv: true,
    limit: 0,
  },
  {
    code: 'AUDITOR',
    name: 'Security & Compliance Auditor',
    desc: 'Read-only audit, compliance, and security posture reviewer',
    priv: true,
    limit: 0,
  },
];

const SOC_PERMISSIONS: Array<{ code: string; cat: string; desc: string; stepUp?: boolean }> = [
  { code: 'security_soc.overview.view', cat: 'Security', desc: 'View executive SOC security overview and posture metrics' },
  { code: 'security_soc.events.view', cat: 'Security', desc: 'View live threat stream, login, API, and network security events' },
  { code: 'security_soc.incidents.view', cat: 'Security', desc: 'View security incidents and immutable case history' },
  { code: 'security_soc.incidents.investigate', cat: 'Security', desc: 'Create, assign, investigate, and update security incidents' },
  { code: 'security_soc.rules.manage', cat: 'Security', desc: 'Configure intrusion detection rules and thresholds' },
  { code: 'security_soc.threat_intel.manage', cat: 'Security', desc: 'Manage threat intelligence indicators and false positives' },
  { code: 'security_soc.integrations.manage', cat: 'Security', desc: 'Configure approved external threat-intel and notification integrations', stepUp: true },
  { code: 'security_soc.emergency.request', cat: 'Security', desc: 'Propose emergency containment or security response actions', stepUp: true },
  { code: 'security_soc.approvals.decide', cat: 'Security', desc: 'Approve or reject emergency security containment actions', stepUp: true },
  { code: 'security_soc.emergency.execute', cat: 'Security', desc: 'Execute approved emergency security controls and break-glass actions', stepUp: true },
  { code: 'security_soc.reports.view', cat: 'Security', desc: 'View cybersecurity posture and incident reports' },
  { code: 'security_soc.reports.export', cat: 'Security', desc: 'Export authorized cybersecurity PDF and CSV reports', stepUp: true },
  { code: 'security_soc.posture.manage', cat: 'Security', desc: 'Update vulnerability remediation, endpoint telemetry, and backup verification records' },
];

const ROLE_SOC_GRANTS: Record<string, string[]> = {
  DIRECTOR: [
    'security_soc.overview.view',
    'security_soc.events.view',
    'security_soc.incidents.view',
    'security_soc.emergency.request',
    'security_soc.approvals.decide',
    'security_soc.emergency.execute',
    'security_soc.reports.view',
    'security_soc.reports.export',
  ],
  SYSTEM_ADMIN: [
    'security_soc.overview.view',
    'security_soc.events.view',
    'security_soc.incidents.view',
    'security_soc.incidents.investigate',
    'security_soc.rules.manage',
    'security_soc.threat_intel.manage',
    'security_soc.integrations.manage',
    'security_soc.emergency.request',
    'security_soc.posture.manage',
    'security_soc.reports.view',
    'security_soc.reports.export',
    'audit_reports.view_authorized',
    'security_settings.manage',
  ],
  SECURITY_OFFICER: [
    'security_soc.overview.view',
    'security_soc.events.view',
    'security_soc.incidents.view',
    'security_soc.incidents.investigate',
    'security_soc.threat_intel.manage',
    'security_soc.emergency.request',
    'security_soc.approvals.decide',
    'security_soc.posture.manage',
    'security_soc.reports.view',
    'security_soc.reports.export',
    'audit_reports.view_authorized',
    'security_settings.manage',
  ],
  AUDITOR: [
    'security_soc.overview.view',
    'security_soc.events.view',
    'security_soc.incidents.view',
    'security_soc.reports.view',
    'security_soc.reports.export',
    'audit_reports.view_authorized',
    'compliance.view',
    'security_settings.manage',
  ],
};

const DETECTION_RULES: Array<{
  code: string;
  name: string;
  category: 'AUTH' | 'AUTHZ' | 'APP' | 'DB' | 'INSIDER' | 'DATA_PROTECTION' | 'NETWORK';
  description: string;
  severity: 'INFORMATIONAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  threshold: number;
  windowSeconds: number;
  autoIncident: boolean;
}> = [
  {
    code: 'AUTH_BRUTE_FORCE',
    name: 'Brute-Force Login Attempts',
    category: 'AUTH',
    description: 'Detects 5 or more failed password attempts targeting a single account within 10 minutes.',
    severity: 'HIGH',
    threshold: 5,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTH_PASSWORD_SPRAY',
    name: 'Password Spraying Indicator',
    category: 'AUTH',
    description: 'Detects failed logins from a single IP across 3 or more distinct accounts within 10 minutes.',
    severity: 'HIGH',
    threshold: 3,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTH_MFA_FAILURE_SPIKE',
    name: 'Repeated Invalid MFA Verification',
    category: 'AUTH',
    description: 'Detects 3 or more failed TOTP or recovery-code verification attempts within 5 minutes.',
    severity: 'HIGH',
    threshold: 3,
    windowSeconds: 300,
    autoIncident: true,
  },
  {
    code: 'AUTH_ACCOUNT_ENUMERATION',
    name: 'Account Enumeration Probing',
    category: 'AUTH',
    description: 'Detects 5 or more failed logins against non-existent usernames from the same source IP.',
    severity: 'MEDIUM',
    threshold: 5,
    windowSeconds: 600,
    autoIncident: false,
  },
  {
    code: 'AUTH_LOCKOUT_TRIGGERED',
    name: 'Account Temporary Lockout Triggered',
    category: 'AUTH',
    description: 'Flags accounts automatically locked due to repeated invalid authentication attempts.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTH_RECOVERY_ABUSE',
    name: 'Suspicious Password Reset / Recovery Attempts',
    category: 'AUTH',
    description: 'Detects repeated failed recovery-code verification attempts within 10 minutes.',
    severity: 'HIGH',
    threshold: 3,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTHZ_UNAUTHORIZED_PORTAL',
    name: 'Unauthorized Executive Portal Access',
    category: 'AUTHZ',
    description: 'Detects repeated RBAC/ABAC denials on Director or SOC protected routes.',
    severity: 'HIGH',
    threshold: 2,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTHZ_CONFIDENTIAL_ACCESS_DENIED',
    name: 'Restricted Student / Safeguarding Access Attempt',
    category: 'DATA_PROTECTION',
    description: 'Flags denied attempts to query confidential health, counseling, safeguarding, or bank records.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTHZ_IDOR_PROBE',
    name: 'Potential IDOR / Cross-Resource Probing',
    category: 'AUTHZ',
    description: 'Detects repeated out-of-scope or invalid identifier access attempts across protected resources.',
    severity: 'HIGH',
    threshold: 2,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'AUTHZ_PRIVILEGE_ESCALATION',
    name: 'Privilege Escalation / Self-Registration Attempt',
    category: 'AUTHZ',
    description: 'Detects blocked role self-assignment, self-registration, or unauthorized privilege escalation calls.',
    severity: 'CRITICAL',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'APP_SQLI_INDICATOR',
    name: 'SQL Injection Pattern Indicator',
    category: 'APP',
    description: 'Detects observable SQL injection syntax patterns in API query parameters or JSON payloads.',
    severity: 'CRITICAL',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'APP_XSS_INDICATOR',
    name: 'Cross-Site Scripting (XSS) Indicator',
    category: 'APP',
    description: 'Detects script tags or inline event-handler payloads submitted to API endpoints.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'APP_PATH_TRAVERSAL',
    name: 'Path Traversal Indicator',
    category: 'APP',
    description: 'Detects directory traversal sequences (../ or encoded variants) in request paths or parameters.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'APP_CSRF_FAILURE',
    name: 'CSRF Origin or Token Validation Failure',
    category: 'APP',
    description: 'Detects state-changing API requests rejected for missing/invalid CSRF tokens or mismatched origin.',
    severity: 'MEDIUM',
    threshold: 2,
    windowSeconds: 600,
    autoIncident: false,
  },
  {
    code: 'APP_RATE_LIMIT_BREACH',
    name: 'API Rate-Limit Violation Spike',
    category: 'NETWORK',
    description: 'Detects repeated HTTP 429 rate-limit triggers from a single source IP.',
    severity: 'MEDIUM',
    threshold: 2,
    windowSeconds: 300,
    autoIncident: false,
  },
  {
    code: 'DB_AUDIT_CHAIN_FAILURE',
    name: 'Audit Log Hash-Chain Integrity Failure',
    category: 'DB',
    description: 'Raises a critical incident immediately if SHA-256 audit log chain verification detects tampering.',
    severity: 'CRITICAL',
    threshold: 1,
    windowSeconds: 60,
    autoIncident: true,
  },
  {
    code: 'DB_UNUSUAL_ACCESS_OR_ERROR',
    name: 'Database Policy or Unexpected Error Spike',
    category: 'DB',
    description: 'Detects repeated database query errors or RLS/immutability trigger violations.',
    severity: 'HIGH',
    threshold: 2,
    windowSeconds: 600,
    autoIncident: false,
  },
  {
    code: 'INSIDER_SOD_VIOLATION',
    name: 'Separation of Duties Violation Attempt',
    category: 'INSIDER',
    description: 'Detects attempts by a requester to approve their own financial, administrative, or emergency request.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
  {
    code: 'INSIDER_BULK_EXPORT',
    name: 'Unusual Bulk Report Export Frequency',
    category: 'DATA_PROTECTION',
    description: 'Detects 3 or more authorized PDF/XLSX/CSV institutional data exports within 15 minutes.',
    severity: 'MEDIUM',
    threshold: 3,
    windowSeconds: 900,
    autoIncident: false,
  },
  {
    code: 'INSIDER_FINALIZED_EXAM_MUTATION',
    name: 'Finalized Examination Record Mutation Attempt',
    category: 'INSIDER',
    description: 'Detects attempts to silently alter or reverse finalized examination or approval decisions.',
    severity: 'HIGH',
    threshold: 1,
    windowSeconds: 600,
    autoIncident: true,
  },
];

const INTEGRATIONS = [
  { provider: 'ABUSEIPDB', category: 'THREAT_INTEL', displayName: 'AbuseIPDB Reputation API', endpointUrl: 'https://api.abuseipdb.com/api/v2/check' },
  { provider: 'ALIENVAULT_OTX', category: 'THREAT_INTEL', displayName: 'AlienVault OTX Pulse Feed', endpointUrl: 'https://otx.alienvault.com/api/v1/indicators' },
  { provider: 'VIRUSTOTAL', category: 'THREAT_INTEL', displayName: 'VirusTotal Intelligence v3', endpointUrl: 'https://www.virustotal.com/api/v3' },
  { provider: 'OPENCTI', category: 'THREAT_INTEL', displayName: 'OpenCTI GraphQL Connector', endpointUrl: '' },
  { provider: 'MISP', category: 'THREAT_INTEL', displayName: 'MISP Threat Sharing Feed', endpointUrl: '' },
  { provider: 'EMAIL_WEBHOOK', category: 'NOTIFICATION', displayName: 'Institutional Email Alert Relay', endpointUrl: '' },
  { provider: 'SMS_GATEWAY', category: 'NOTIFICATION', displayName: 'Emergency SMS Alert Gateway', endpointUrl: '' },
];

const POLICIES = [
  { code: 'POL-AUTH-01', title: 'Mandatory Argon2id & RFC 6238 TOTP MFA', category: 'Authentication', mode: 'ENFORCED', owner: 'SYSTEM_ADMIN', summary: 'Privileged accounts require 12+ character non-breached passwords hashed with Argon2id and verified TOTP MFA.' },
  { code: 'POL-SESS-02', title: 'Opaque Session Lifecycle & Idle Timeout', category: 'Sessions', mode: 'ENFORCED', owner: 'SYSTEM_ADMIN', summary: 'HttpOnly SameSite=Lax sessions expire after 15 minutes of inactivity or 8 hours absolute lifetime, capped at 3 concurrent sessions.' },
  { code: 'POL-RLS-03', title: 'Student Safeguarding & Health RLS Isolation', category: 'Data Protection', mode: 'ENFORCED', owner: 'COUNSELOR', summary: 'Raw counseling, health, safeguarding, and bank secret rows are enforced by PostgreSQL Row-Level Security and excluded from Director general views.' },
  { code: 'POL-SOD-04', title: 'Dual-Control Separation of Duties on Emergency Controls', category: 'Governance', mode: 'APPROVAL_REQUIRED', owner: 'DIRECTOR', summary: 'High-impact containment (account suspension, IP block, API credential disable, critical closure) requires Step-Up MFA and independent approval.' },
  { code: 'POL-AUDIT-05', title: 'Immutable SHA-256 Hash-Chained Audit Trail', category: 'Auditability', mode: 'ENFORCED', owner: 'AUDITOR', summary: 'Audit logs and incident histories block UPDATE/DELETE via database triggers and maintain cryptographic hash continuity.' },
  { code: 'POL-TI-06', title: 'Manual Review Before Threat-Intel IP Blocking', category: 'Threat Intelligence', mode: 'APPROVAL_REQUIRED', owner: 'SECURITY_OFFICER', summary: 'External threat indicators require confidence verification, false-positive screening, and manual approval before blocking.' },
];

export async function ensureSocSeedData(db: DbClient, schoolId: string): Promise<void> {
  // 1. Ensure SOC roles exist
  for (const r of SOC_ROLES) {
    await db.query(
      `INSERT INTO roles (code, name, description, is_privileged, max_approval_limit_etb)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING`,
      [r.code, r.name, r.desc, r.priv, r.limit]
    );
  }

  // 2. Ensure SOC permissions exist
  for (const p of SOC_PERMISSIONS) {
    await db.query(
      `INSERT INTO permissions (code, category, description, requires_step_up)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO NOTHING`,
      [p.code, p.cat, p.desc, Boolean(p.stepUp)]
    );
  }

  // 3. Grant role permissions idempotently
  const rolesRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM roles`);
  const permsRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM permissions`);
  const roleMap = new Map(rolesRes.rows.map((r) => [r.code, r.id]));
  const permMap = new Map(permsRes.rows.map((p) => [p.code, p.id]));

  for (const [roleCode, codes] of Object.entries(ROLE_SOC_GRANTS)) {
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    for (const permCode of codes) {
      const permId = permMap.get(permCode);
      if (!permId) continue;
      await db.query(
        `INSERT INTO role_permissions (role_id, permission_id, max_classification)
         VALUES ($1, $2, 'RESTRICTED')
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [roleId, permId]
      );
    }
  }

  // 4. Ensure dedicated Security Officer and Auditor accounts exist
  const ictDeptRes = await db.query<{ id: string }>(
    `SELECT id FROM departments WHERE school_id = $1 AND code = 'ICT'`,
    [schoolId]
  );
  const qaDeptRes = await db.query<{ id: string }>(
    `SELECT id FROM departments WHERE school_id = $1 AND code = 'QUALITY_ASSURANCE'`,
    [schoolId]
  );
  const ictDeptId = ictDeptRes.rows[0]?.id ?? null;
  const qaDeptId = qaDeptRes.rows[0]?.id ?? ictDeptId;

  const extraUsers = [
    {
      username: 'secofficer.aykel',
      email: 'secofficer@aykelmesenado.edu.et',
      fullName: 'Ato Dawit Alemu',
      roleCode: 'SECURITY_OFFICER',
      deptId: ictDeptId,
      totpSecret: process.env.SEED_SECOFFICER_TOTP_SECRET || 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    },
    {
      username: 'auditor.aykel',
      email: 'auditor@aykelmesenado.edu.et',
      fullName: 'W/ro Hanna Tsegaye',
      roleCode: 'AUDITOR',
      deptId: qaDeptId,
      totpSecret: process.env.SEED_AUDITOR_TOTP_SECRET || 'MZXW6YTBOIYW4ZDPNRQXEZLOMNQXQ===',
    },
  ];

  let staffHash: string | null = null;
  for (const eu of extraUsers) {
    const exists = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE username = $1`,
      [eu.username]
    );
    if (exists.rows[0]) continue;
    if (!staffHash) {
      staffHash = await hashPassword(DEFAULT_STAFF_PASS);
    }
    const roleId = roleMap.get(eu.roleCode);
    if (!roleId) continue;
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO users (
         school_id, username, email, full_name, role_id, department_id,
         password_hash, mfa_enabled, mfa_enrolled_at, mfa_secret_encrypted,
         approval_limit_etb, data_classification_ceiling, phone
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, NOW(), $8, 0, 'RESTRICTED', '+251-918-001199')
       RETURNING id`,
      [
        schoolId,
        eu.username,
        eu.email,
        eu.fullName,
        roleId,
        eu.deptId,
        staffHash,
        encryptAesGcm(eu.totpSecret),
      ]
    );
    await db.query(
      `INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`,
      [inserted.rows[0]!.id, staffHash]
    );
  }

  // 5. Detection rules configuration (no synthetic/fake alerts)
  for (const r of DETECTION_RULES) {
    await db.query(
      `INSERT INTO detection_rules (
         school_id, rule_code, name, category, description, severity,
         threshold_count, window_seconds, enabled, auto_create_incident
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9)
       ON CONFLICT (school_id, rule_code) DO NOTHING`,
      [schoolId, r.code, r.name, r.category, r.description, r.severity, r.threshold, r.windowSeconds, r.autoIncident]
    );
  }

  // 6. External threat-intel & notification integration placeholders (disabled until configured)
  for (const integ of INTEGRATIONS) {
    await db.query(
      `INSERT INTO security_integrations (
         school_id, provider, category, display_name, endpoint_url, enabled, last_status
       ) VALUES ($1, $2, $3, $4, $5, false, 'UNCONFIGURED')
       ON CONFLICT (school_id, provider) DO NOTHING`,
      [schoolId, integ.provider, integ.category, integ.displayName, integ.endpointUrl]
    );
  }

  // 7. Institutional security policy catalog
  for (const pol of POLICIES) {
    await db.query(
      `INSERT INTO security_policies (
         school_id, policy_code, title, category, enforcement_mode, summary, owner_role
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (school_id, policy_code) DO NOTHING`,
      [schoolId, pol.code, pol.title, pol.category, pol.mode, pol.summary, pol.owner]
    );
  }
}
