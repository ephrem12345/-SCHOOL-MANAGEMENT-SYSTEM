export type SocSectionId =
  | 'overview'
  | 'live-threat'
  | 'intrusion-detection'
  | 'login-monitoring'
  | 'failed-auth'
  | 'account-compromise'
  | 'unauthorized-access'
  | 'student-data-protection'
  | 'insider-threat'
  | 'network-security'
  | 'api-security'
  | 'database-security'
  | 'endpoint-security'
  | 'incidents'
  | 'threat-intel'
  | 'audit-logs'
  | 'vulnerabilities'
  | 'security-team'
  | 'backup-recovery'
  | 'reports'
  | 'policies'
  | 'emergency-controls';

export interface SocNavItem {
  id: SocSectionId;
  label: string;
  group: 'Monitoring' | 'Detection & Domains' | 'Operations & Intel' | 'Governance & Response';
  permission: string;
  iconName: string;
}

export const SOC_NAV_ITEMS: SocNavItem[] = [
  { id: 'overview', label: '1. Security Overview', group: 'Monitoring', permission: 'security_soc.overview.view', iconName: 'LayoutDashboard' },
  { id: 'live-threat', label: '2. Live Threat Monitoring', group: 'Monitoring', permission: 'security_soc.events.view', iconName: 'Activity' },
  { id: 'intrusion-detection', label: '3. Hacker / Intrusion Detection', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'Radar' },
  { id: 'login-monitoring', label: '4. Login Monitoring', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'LogIn' },
  { id: 'failed-auth', label: '5. Failed Authentication', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'KeyRound' },
  { id: 'account-compromise', label: '6. Account Compromise Detection', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'UserX' },
  { id: 'unauthorized-access', label: '7. Unauthorized Access Monitoring', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'ShieldBan' },
  { id: 'student-data-protection', label: '8. Student Data Protection', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'GraduationCap' },
  { id: 'insider-threat', label: '9. Insider Threat Monitoring', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'Eye' },
  { id: 'network-security', label: '10. Network Security', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'Globe' },
  { id: 'api-security', label: '11. API Security', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'Webhook' },
  { id: 'database-security', label: '12. Database Security', group: 'Detection & Domains', permission: 'security_soc.events.view', iconName: 'Database' },
  { id: 'endpoint-security', label: '13. Malware & Endpoint Security', group: 'Detection & Domains', permission: 'security_soc.overview.view', iconName: 'Laptop' },
  { id: 'incidents', label: '14. Security Incident Management', group: 'Operations & Intel', permission: 'security_soc.incidents.view', iconName: 'Siren' },
  { id: 'threat-intel', label: '15. Threat Intelligence', group: 'Operations & Intel', permission: 'security_soc.events.view', iconName: 'Crosshair' },
  { id: 'audit-logs', label: '16. Security Audit Logs', group: 'Operations & Intel', permission: 'audit_reports.view_authorized', iconName: 'FileSearch' },
  { id: 'vulnerabilities', label: '17. Vulnerability Management', group: 'Operations & Intel', permission: 'security_soc.overview.view', iconName: 'Bug' },
  { id: 'security-team', label: '18. Security Team Monitoring', group: 'Operations & Intel', permission: 'security_soc.incidents.view', iconName: 'Users' },
  { id: 'backup-recovery', label: '19. Backup & Recovery Monitoring', group: 'Governance & Response', permission: 'security_soc.overview.view', iconName: 'HardDrive' },
  { id: 'reports', label: '20. Security Reports', group: 'Governance & Response', permission: 'security_soc.reports.view', iconName: 'FileBarChart2' },
  { id: 'policies', label: '21. Security Policies', group: 'Governance & Response', permission: 'security_soc.overview.view', iconName: 'Scale' },
  { id: 'emergency-controls', label: '22. Emergency Security Controls', group: 'Governance & Response', permission: 'security_soc.incidents.view', iconName: 'ShieldAlert' },
];

export function severityClasses(sev: string): string {
  const s = (sev || '').toUpperCase();
  if (s === 'CRITICAL' || s === 'FAILED' || s === 'BROKEN') {
    return 'bg-rose-500/15 text-rose-300 border border-rose-500/40';
  }
  if (s === 'HIGH' || s === 'HIGH_RISK') {
    return 'bg-orange-500/15 text-orange-300 border border-orange-500/40';
  }
  if (s === 'MEDIUM' || s === 'WARNING' || s === 'PENDING' || s === 'DEGRADED' || s === 'IN_REMEDIATION') {
    return 'bg-amber-500/15 text-amber-300 border border-amber-500/40';
  }
  if (s === 'NORMAL' || s === 'HEALTHY' || s === 'OPERATIONAL' || s === 'RESOLVED' || s === 'CLOSED' || s === 'EXECUTED' || s === 'ONLINE' || s === 'ACTIVE' || s === 'ENFORCED' || s === 'SUCCESS') {
    return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40';
  }
  return 'bg-sky-500/15 text-sky-300 border border-sky-500/35';
}

export function getLocalizedSocLabel(
  item: SocNavItem,
  tr: (key: string, opts?: { defaultValue?: string }) => string
): string {
  const numPrefix = item.label.match(/^\d+\.\s*/)?.[0] ?? '';
  const map: Partial<Record<SocSectionId, string>> = {
    overview: 'soc.overview',
    'live-threat': 'soc.live-events',
    'login-monitoring': 'soc.auth-monitoring',
    'failed-auth': 'soc.alerts',
    'unauthorized-access': 'soc.rbac-violations',
    'database-security': 'soc.database-security',
    'api-security': 'soc.api-monitoring',
    'intrusion-detection': 'soc.intrusion',
    'insider-threat': 'soc.insider-threat',
    incidents: 'soc.incidents',
    'audit-logs': 'soc.audit-logs',
    'student-data-protection': 'soc.data-protection',
    vulnerabilities: 'soc.vulnerabilities',
    'backup-recovery': 'soc.backup-recovery',
    reports: 'soc.reports',
    policies: 'soc.playbooks',
    'emergency-controls': 'soc.settings',
  };
  const key = map[item.id];
  if (!key) return item.label;
  return `${numPrefix}${tr(`navigation:${key}`, { defaultValue: item.label.replace(/^\d+\.\s*/, '') })}`;
}

export function postureAccent(status: 'NORMAL' | 'WARNING' | 'HIGH' | 'CRITICAL' | string): {
  label: string;
  badge: string;
  border: string;
  dot: string;
} {
  if (status === 'CRITICAL') {
    return {
      label: 'Critical',
      badge: 'bg-rose-500/20 text-rose-300 border-rose-500/50',
      border: 'border-rose-500/40',
      dot: 'bg-rose-500',
    };
  }
  if (status === 'HIGH') {
    return {
      label: 'High Risk',
      badge: 'bg-orange-500/20 text-orange-300 border-orange-500/50',
      border: 'border-orange-500/40',
      dot: 'bg-orange-500',
    };
  }
  if (status === 'WARNING') {
    return {
      label: 'Warning',
      badge: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
      border: 'border-amber-500/40',
      dot: 'bg-amber-400',
    };
  }
  return {
    label: 'Normal',
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
    border: 'border-emerald-500/35',
    dot: 'bg-emerald-400',
  };
}
