'use client';

import React, { useState } from 'react';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { severityClasses, type SocSectionId } from './socNav';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { usePortal } from '@/components/PortalContext';
import { useTranslation } from '@/lib/i18n';

export interface IncidentRow {
  id: string;
  incident_code: string;
  title: string;
  category: string;
  severity: string;
  detection_source: string;
  first_detected_at: string;
  last_activity_at: string;
  affected_account: string | null;
  affected_system: string | null;
  assigned_officer_id: string | null;
  assigned_officer_name: string | null;
  status: string;
  investigation_notes: string;
  response_actions: Array<{ action: string; actor: string; at: string }>;
  resolution_summary: string;
  closure_approved_by_name: string | null;
  sla_due_at: string | null;
}

export interface ThreatIntelData {
  indicators: Array<{
    id: string;
    indicator: string;
    indicator_type: string;
    provider: string;
    confidence_score: number;
    threat_type: string;
    description: string;
    false_positive: boolean;
    false_positive_reason: string | null;
    manual_review_status: string;
    matched_count: number;
    expires_at: string;
  }>;
  integrations: Array<{
    id: string;
    provider: string;
    category: string;
    display_name: string;
    endpoint_url: string;
    hasApiKey: boolean;
    enabled: boolean;
    last_status: string;
  }>;
}

export interface SecurityTeamData {
  team: Array<{
    id: string;
    full_name: string;
    role_code: string;
    role_name: string;
    account_status: string;
    mfa_enabled: boolean;
    open_investigations: number;
    completed_reviews: number;
    overdue_incidents: number;
  }>;
  summary: {
    avgResolutionMinutes: number | null;
    overdueIncidents: number;
    openIncidents: number;
    pendingApprovalsCount: number;
  };
}

export interface PostureData {
  vulnerabilities: Array<{
    id: string;
    vuln_code: string;
    title: string;
    component: string;
    severity: string;
    cvss_score: number | null;
    status: string;
    remediation_plan: string;
  }>;
  backups: Array<{
    id: string;
    backup_code: string;
    backup_type: string;
    storage_engine: string;
    records_verified: number;
    status: string;
    details: string;
    initiated_by_name: string | null;
    created_at: string;
  }>;
  policies: Array<{
    id: string;
    policy_code: string;
    title: string;
    category: string;
    enforcement_mode: string;
    summary: string;
    owner_role: string;
  }>;
}

export interface ApprovalsData {
  approvals: Array<{
    id: string;
    request_code: string;
    action_type: string;
    target_label: string;
    reason: string;
    requested_by: string;
    requested_by_name: string;
    status: string;
    approved_by_name: string | null;
    decision_reason: string | null;
    execution_outcome: string | null;
    created_at: string;
  }>;
  users: Array<{ id: string; username: string; full_name: string; role_code: string; account_status: string }>;
  apiCredentials: Array<{ id: string; name: string; key_prefix: string; status: string }>;
}

const REPORT_TYPES = [
  { code: 'DAILY_ACTIVITY', label: 'Daily Security Activity' },
  { code: 'WEEKLY_THREAT', label: 'Weekly Threat Summary' },
  { code: 'MONTHLY_POSTURE', label: 'Monthly Security Posture' },
  { code: 'FAILED_AUTH', label: 'Failed Authentication' },
  { code: 'ACCOUNT_COMPROMISE', label: 'Account Compromise Incidents' },
  { code: 'UNAUTHORIZED_ACCESS', label: 'Unauthorized Access' },
  { code: 'STUDENT_DATA_VIOLATIONS', label: 'Student Data Access Violations' },
  { code: 'VULNERABILITIES', label: 'Vulnerability Status' },
  { code: 'INCIDENT_RESPONSE', label: 'Incident Response Performance' },
  { code: 'BACKUP_DR', label: 'Backup & Disaster Recovery' },
];

export function SocOperationsViews({
  section,
  incidents,
  threatIntel,
  auditLogs,
  teamData,
  posture,
  approvalsData,
  legacyCenter,
  onRefresh,
  calendarMode,
  language,
}: {
  section: SocSectionId;
  incidents: IncidentRow[];
  threatIntel: ThreatIntelData | null;
  auditLogs: {
    logs: Array<{
      id: string;
      seq_num: number;
      actor_username: string | null;
      actor_role: string | null;
      action: string;
      resource_type: string;
      outcome: string;
      ip_address: string | null;
      created_at: string;
    }>;
    chainVerification: { valid: boolean; totalEntries: number; brokenAtSeq: number | null };
  } | null;
  teamData: SecurityTeamData | null;
  posture: PostureData | null;
  approvalsData: ApprovalsData | null;
  legacyCenter: {
    currentSessionId: string;
    mfaStatus: { enabled: boolean; remainingRecoveryCodes: number };
    sessions: Array<{ id: string; ip_address: string; device_label: string; last_activity_at: string; revoked_at: string | null }>;
  } | null;
  onRefresh: () => Promise<void>;
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN';
  language: string;
}) {
  const { user, hasPermission, requestStepUp } = usePortal();
  const { t } = useTranslation('operations');

  // Incident Workbench State
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('');
  const [incidentHistory, setIncidentHistory] = useState<Array<{ id: string; actor_name: string; action: string; to_status: string | null; note: string; created_at: string }>>([]);
  const [newIncTitle, setNewIncTitle] = useState('');
  const [newIncCategory, setNewIncCategory] = useState<'AUTH' | 'AUTHZ' | 'APP' | 'DB' | 'INSIDER' | 'NETWORK' | 'DATA_PROTECTION'>('AUTH');
  const [newIncSeverity, setNewIncSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [newIncTarget, setNewIncTarget] = useState('');
  const [caseStatus, setCaseStatus] = useState('INVESTIGATING');
  const [caseNote, setCaseNote] = useState('');
  const [caseAction, setCaseAction] = useState('');
  const [caseOfficerId, setCaseOfficerId] = useState('');
  const [incMsg, setIncMsg] = useState('');

  // Threat Intel State
  const [tiIndicator, setTiIndicator] = useState('');
  const [tiType, setTiType] = useState<'IP' | 'DOMAIN' | 'URL' | 'HASH'>('IP');
  const [tiProvider, setTiProvider] = useState<'ABUSEIPDB' | 'ALIENVAULT_OTX' | 'VIRUSTOTAL' | 'OPENCTI' | 'MISP' | 'INTERNAL'>('INTERNAL');
  const [tiScore, setTiScore] = useState(75);
  const [tiThreatType, setTiThreatType] = useState('Brute Force Source');
  const [tiMsg, setTiMsg] = useState('');
  const [integUrl, setIntegUrl] = useState<Record<string, string>>({});
  const [integKey, setIntegKey] = useState<Record<string, string>>({});

  // Vulnerability & Backup State
  const [vulnCode, setVulnCode] = useState('');
  const [vulnTitle, setVulnTitle] = useState('');
  const [vulnComp, setVulnComp] = useState('');
  const [vulnSev, setVulnSev] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [postureMsg, setPostureMsg] = useState('');

  // Reports State
  const [reportType, setReportType] = useState('DAILY_ACTIVITY');
  const [reportPeriod, setReportPeriod] = useState('WEEKLY');
  const [reportSev, setReportSev] = useState('');
  const [reportMsg, setReportMsg] = useState('');

  // Personal MFA / Password State
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');

  // Emergency Controls State
  const [emAction, setEmAction] = useState<'REVOKE_SESSIONS' | 'SUSPEND_ACCOUNT' | 'FORCE_PASSWORD_RESET' | 'REQUIRE_MFA_REENROLL' | 'BLOCK_IP' | 'DISABLE_API_CREDENTIAL' | 'ESCALATE_INCIDENT' | 'BREAK_GLASS_EMERGENCY'>('REVOKE_SESSIONS');
  const [emTargetId, setEmTargetId] = useState('');
  const [emTargetLabel, setEmTargetLabel] = useState('');
  const [emReason, setEmReason] = useState('');
  const [emConfirm, setEmConfirm] = useState(false);
  const [emMsg, setEmMsg] = useState('');
  const [decisionReason, setDecisionReason] = useState('');

  const loadIncidentDetail = async (id: string) => {
    setSelectedIncidentId(id);
    const res = await apiFetch<{
      incident: IncidentRow;
      history: Array<{ id: string; actor_name: string; action: string; to_status: string | null; note: string; created_at: string }>;
    }>(`/security/soc/incidents/${id}`);
    setCaseStatus(res.incident.status);
    setCaseOfficerId(res.incident.assigned_officer_id || '');
    setIncidentHistory(res.history);
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setIncMsg('');
    try {
      await apiFetch('/security/soc/incidents', {
        method: 'POST',
        body: JSON.stringify({
          title: newIncTitle,
          category: newIncCategory,
          severity: newIncSeverity,
          affectedAccount: newIncTarget || undefined,
        }),
      });
      setNewIncTitle('');
      setNewIncTarget('');
      setIncMsg(t('common:createdSuccess'));
      await onRefresh();
    } catch (err) {
      setIncMsg(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleUpdateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncidentId) return;
    setIncMsg('');
    try {
      await apiFetch(`/security/soc/incidents/${selectedIncidentId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: caseStatus,
          assignedOfficerId: caseOfficerId || null,
          investigationNote: caseNote || undefined,
          responseAction: caseAction || undefined,
        }),
      });
      setCaseNote('');
      setCaseAction('');
      setIncMsg(t('common:updatedSuccess'));
      await loadIncidentDetail(selectedIncidentId);
      await onRefresh();
    } catch (err) {
      setIncMsg(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  if (section === 'incidents') {
    const selected = incidents.find((i) => i.id === selectedIncidentId) || null;
    const canInvestigate = hasPermission('security_soc.incidents.investigate');
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-bold text-white">{t('socIncidentMgmtTitle')}</h2>
            {incidents.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">{t('socNoIncidents')}</p>
            ) : (
              <div className="space-y-2.5">
                {incidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => loadIncidentDetail(inc.id)}
                    className={`w-full text-left rounded-xl border p-3.5 transition ${
                      selectedIncidentId === inc.id
                        ? 'bg-sky-950/30 border-sky-500/60'
                        : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-sky-400">{inc.incident_code}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(inc.severity)}`}>{inc.severity}</span>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(inc.status)}`}>{inc.status}</span>
                    </div>
                    <div className="text-xs font-semibold text-white mt-1.5">{inc.title}</div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      Source: {inc.detection_source} • Target: {inc.affected_account || inc.affected_system || 'System'} • Officer: {inc.assigned_officer_name || 'Unassigned'}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="xl:col-span-5 space-y-5">
            {selected ? (
              <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
                <div>
                  <span className="font-mono text-xs text-sky-400">{selected.incident_code}</span>
                  <h3 className="text-sm font-bold text-white mt-0.5">{selected.title}</h3>
                  <p className="text-[11px] text-slate-400 mt-1">
                    First detected: {formatSchoolDate(selected.first_detected_at, calendarMode, language)}
                  </p>
                </div>

                {canInvestigate && (
                  <form onSubmit={handleUpdateIncident} className="space-y-3 border-t border-slate-800 pt-3">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={caseStatus}
                        onChange={(e) => setCaseStatus(e.target.value)}
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                      >
                        {['NEW', 'INVESTIGATING', 'CONTAINED', 'MITIGATED', 'RESOLVED', 'CLOSED', 'REOPENED'].map((st) => (
                          <option key={st} value={st}>{st}</option>
                        ))}
                      </select>
                      <select
                        value={caseOfficerId}
                        onChange={(e) => setCaseOfficerId(e.target.value)}
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                      >
                        <option value="">Unassigned</option>
                        {(teamData?.team || []).map((o) => (
                          <option key={o.id} value={o.id}>{o.full_name} ({o.role_code})</option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={caseNote}
                      onChange={(e) => setCaseNote(e.target.value)}
                      placeholder="Add investigation note..."
                      className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={caseAction}
                      onChange={(e) => setCaseAction(e.target.value)}
                      placeholder="Response action taken (optional)..."
                      className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <button type="submit" className="w-full py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500">
                      {t('common:save')}
                    </button>
                  </form>
                )}

                <div className="border-t border-slate-800 pt-3 space-y-2">
                  <h4 className="text-xs font-semibold text-slate-300">{t('socCaseHistoryTitle')}</h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {incidentHistory.map((h) => (
                      <div key={h.id} className="text-[11px] bg-slate-900/80 border border-slate-800 rounded-lg p-2.5">
                        <div className="flex justify-between text-slate-400">
                          <span className="font-semibold text-slate-200">{h.actor_name} • {h.action}</span>
                          <span>{h.to_status || ''}</span>
                        </div>
                        <p className="text-slate-300 mt-0.5">{h.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-6 text-xs text-slate-400 text-center">
                Select an incident to view investigation details and immutable case history.
              </div>
            )}

            {canInvestigate && (
              <form onSubmit={handleCreateIncident} className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-bold text-white">{t('socOpenIncidentTitle')}</h3>
                <input
                  type="text"
                  required
                  value={newIncTitle}
                  onChange={(e) => setNewIncTitle(e.target.value)}
                  placeholder={t('common:title')}
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select value={newIncCategory} onChange={(e) => setNewIncCategory(e.target.value as 'AUTH')} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
                    {['AUTH', 'AUTHZ', 'APP', 'DB', 'INSIDER', 'NETWORK', 'DATA_PROTECTION'].map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select value={newIncSeverity} onChange={(e) => setNewIncSeverity(e.target.value as 'MEDIUM')} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
                    {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <input
                  type="text"
                  value={newIncTarget}
                  onChange={(e) => setNewIncTarget(e.target.value)}
                  placeholder={t('resourceCol')}
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                />
                {incMsg && <p className="text-xs text-sky-300">{incMsg}</p>}
                <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500">
                  {t('common:create')}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'threat-intel' && threatIntel) {
    const canManageTI = hasPermission('security_soc.threat_intel.manage');
    const canManageInteg = hasPermission('security_soc.integrations.manage');
    const addIndicator = async (e: React.FormEvent) => {
      e.preventDefault();
      setTiMsg('');
      await apiFetch('/security/soc/threat-intel/indicators', {
        method: 'POST',
        body: JSON.stringify({
          indicator: tiIndicator,
          indicatorType: tiType,
          provider: tiProvider,
          confidenceScore: Number(tiScore),
          threatType: tiThreatType,
        }),
      });
      setTiIndicator('');
      setTiMsg('Indicator added (manual review required before IP blocking).');
      await onRefresh();
    };

    const reviewIndicator = async (id: string, status: 'REVIEWED_SAFE' | 'APPROVED_FOR_BLOCK', fp = false) => {
      await apiFetch(`/security/soc/threat-intel/indicators/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          falsePositive: fp,
          falsePositiveReason: fp ? 'Reviewed as benign / false positive' : undefined,
          manualReviewStatus: status,
        }),
      });
      await onRefresh();
    };

    const saveIntegration = async (provider: string, enabled: boolean) => {
      setTiMsg('');
      try {
        await apiFetch(`/security/soc/integrations/${provider}`, {
          method: 'PATCH',
          body: JSON.stringify({
            endpointUrl: integUrl[provider] || undefined,
            apiKey: integKey[provider] || undefined,
            enabled,
          }),
        });
        setIntegKey((prev) => ({ ...prev, [provider]: '' }));
        setTiMsg(`Integration ${provider} updated (API key encrypted at rest).`);
        await onRefresh();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
          requestStepUp(() => saveIntegration(provider, enabled));
        } else {
          setTiMsg(err instanceof ApiError ? err.message : 'Integration update failed.');
        }
      }
    };

    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Threat Indicators & False-Positive Review</h2>
          <p className="text-xs text-slate-400">
            Supports AbuseIPDB, AlienVault OTX, VirusTotal, OpenCTI, MISP, and internal feeds. Sensitive school data is never sent externally.
          </p>
          {tiMsg && <p className="text-xs text-emerald-300">{tiMsg}</p>}
          {threatIntel.indicators.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No threat indicators stored yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3">Indicator</th>
                    <th className="py-2 pr-3">Provider</th>
                    <th className="py-2 pr-3">Confidence</th>
                    <th className="py-2 pr-3">Review Status</th>
                    <th className="py-2 pr-3">Matches</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {threatIntel.indicators.map((ind) => (
                    <tr key={ind.id}>
                      <td className="py-2 pr-3 font-mono text-sky-300">{ind.indicator} ({ind.indicator_type})</td>
                      <td className="py-2 pr-3 text-slate-300">{ind.provider}</td>
                      <td className="py-2 pr-3 text-white font-semibold">{ind.confidence_score}%</td>
                      <td className="py-2 pr-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ind.false_positive ? 'RESOLVED' : ind.manual_review_status)}`}>
                          {ind.false_positive ? 'FALSE_POSITIVE' : ind.manual_review_status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-300">{ind.matched_count}</td>
                      <td className="py-2 flex gap-2">
                        {canManageTI && (
                          <>
                            <button type="button" onClick={() => reviewIndicator(ind.id, 'APPROVED_FOR_BLOCK', false)} className="text-amber-300 hover:underline">
                              Approve Block Review
                            </button>
                            <button type="button" onClick={() => reviewIndicator(ind.id, 'REVIEWED_SAFE', true)} className="text-slate-400 hover:underline">
                              Mark False Positive
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canManageTI && (
            <form onSubmit={addIndicator} className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 pt-3 border-t border-slate-800">
              <input type="text" required value={tiIndicator} onChange={(e) => setTiIndicator(e.target.value)} placeholder="Indicator (IP/Domain/Hash)" className="sm:col-span-2 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white" />
              <select value={tiType} onChange={(e) => setTiType(e.target.value as 'IP')} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
                {['IP', 'DOMAIN', 'URL', 'HASH'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={tiProvider} onChange={(e) => setTiProvider(e.target.value as 'INTERNAL')} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
                {['ABUSEIPDB', 'ALIENVAULT_OTX', 'VIRUSTOTAL', 'OPENCTI', 'MISP', 'INTERNAL'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input type="number" min={0} max={100} value={tiScore} onChange={(e) => setTiScore(Number(e.target.value))} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white" />
              <button type="submit" className="rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 px-3 py-2">
                Add Indicator
              </button>
            </form>
          )}
        </div>

        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Configured Security Integrations (API Keys Encrypted via AES-256-GCM)</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {threatIntel.integrations.map((integ) => (
              <div key={integ.id} className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{integ.display_name}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(integ.enabled ? 'ACTIVE' : 'WARNING')}`}>
                    {integ.enabled ? 'ENABLED' : integ.last_status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  API Key stored: {integ.hasApiKey ? 'Encrypted (Write-Only)' : 'None'}
                </div>
                {canManageInteg && (
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={integKey[integ.provider] || ''}
                      onChange={(e) => setIntegKey((p) => ({ ...p, [integ.provider]: e.target.value }))}
                      placeholder="Set/rotate API key..."
                      className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-[11px] text-white"
                    />
                    <input
                      type="text"
                      value={integUrl[integ.provider] ?? integ.endpoint_url}
                      onChange={(e) => setIntegUrl((p) => ({ ...p, [integ.provider]: e.target.value }))}
                      placeholder="Endpoint URL"
                      className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() => saveIntegration(integ.provider, !integ.enabled)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold"
                    >
                      {integ.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'audit-logs' && auditLogs) {
    return (
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">{t('socAuditLogsTitle')}</h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-400">{t('auditChainTitle')}</p>
            </div>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold ${severityClasses(auditLogs.chainVerification.valid ? 'HEALTHY' : 'CRITICAL')}`}>
              {auditLogs.chainVerification.valid ? t('common:verified') : 'BROKEN'} ({auditLogs.chainVerification.totalEntries})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('seqCol')}</th>
                  <th className="py-2 pr-3">{t('actorCol')}</th>
                  <th className="py-2 pr-3">{t('actionCol')}</th>
                  <th className="py-2 pr-3">{t('resourceCol')}</th>
                  <th className="py-2 pr-3">{t('outcomeCol')}</th>
                  <th className="py-2">{t('common:date')}</th>
                </tr>
              </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditLogs.logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 pr-3 font-mono text-sky-400">#{l.seq_num}</td>
                  <td className="py-2 pr-3 text-slate-200">{l.actor_username || 'system'} ({l.actor_role || '—'})</td>
                  <td className="py-2 pr-3 font-mono text-slate-200">{l.action}</td>
                  <td className="py-2 pr-3 text-slate-400">{l.resource_type}</td>
                  <td className="py-2 pr-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(l.outcome)}`}>{l.outcome}</span>
                  </td>
                  <td className="py-2 text-slate-400">{formatSchoolDate(l.created_at, calendarMode, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'vulnerabilities' && posture) {
    const canManagePosture = hasPermission('security_soc.posture.manage');
    const createVuln = async (e: React.FormEvent) => {
      e.preventDefault();
      await apiFetch('/security/soc/posture/vulnerabilities', {
        method: 'POST',
        body: JSON.stringify({ vulnCode, title: vulnTitle, component: vulnComp, severity: vulnSev }),
      });
      setVulnCode('');
      setVulnTitle('');
      setVulnComp('');
      setPostureMsg('Vulnerability finding recorded.');
      await onRefresh();
    };
    const resolveVuln = async (id: string) => {
      await apiFetch(`/security/soc/posture/vulnerabilities/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'RESOLVED' }),
      });
      await onRefresh();
    };
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Vulnerability Management</h2>
          {postureMsg && <p className="text-xs text-emerald-300">{postureMsg}</p>}
          {posture.vulnerabilities.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No open vulnerabilities tracked.</p>
          ) : (
            <div className="space-y-2">
              {posture.vulnerabilities.map((v) => (
                <div key={v.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono text-sky-400 mr-2">{v.vuln_code}</span>
                    <span className="font-semibold text-white">{v.title}</span>
                    <div className="text-[11px] text-slate-400">Component: {v.component}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(v.severity)}`}>{v.severity}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(v.status)}`}>{v.status}</span>
                    {canManagePosture && v.status === 'OPEN' && (
                      <button type="button" onClick={() => resolveVuln(v.id)} className="text-emerald-400 hover:underline">Mark Resolved</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {canManagePosture && (
          <form onSubmit={createVuln} className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 grid grid-cols-1 sm:grid-cols-5 gap-2.5">
            <input type="text" required value={vulnCode} onChange={(e) => setVulnCode(e.target.value)} placeholder="Code (e.g. CVE-2026-001)" className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white" />
            <input type="text" required value={vulnTitle} onChange={(e) => setVulnTitle(e.target.value)} placeholder="Finding title" className="sm:col-span-2 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white" />
            <input type="text" required value={vulnComp} onChange={(e) => setVulnComp(e.target.value)} placeholder="Affected component" className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white" />
            <div className="flex gap-2">
              <select value={vulnSev} onChange={(e) => setVulnSev(e.target.value as 'MEDIUM')} className="rounded-xl bg-slate-900 border border-slate-700 px-2 py-2 text-xs text-white">
                {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <button type="submit" className="px-3 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold">Add</button>
            </div>
          </form>
        )}
      </div>
    );
  }

  if (section === 'security-team' && teamData) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-4">
            <div className="text-[11px] text-slate-400">Open Investigations</div>
            <div className="text-2xl font-bold text-white mt-1">{teamData.summary.openIncidents}</div>
          </div>
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-4">
            <div className="text-[11px] text-slate-400">Overdue Incidents</div>
            <div className="text-2xl font-bold text-rose-400 mt-1">{teamData.summary.overdueIncidents}</div>
          </div>
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-4">
            <div className="text-[11px] text-slate-400">Pending Approvals</div>
            <div className="text-2xl font-bold text-amber-300 mt-1">{teamData.summary.pendingApprovalsCount}</div>
          </div>
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-4">
            <div className="text-[11px] text-slate-400">Avg Resolution Time</div>
            <div className="text-2xl font-bold text-emerald-300 mt-1">
              {teamData.summary.avgResolutionMinutes !== null ? `${teamData.summary.avgResolutionMinutes}m` : 'N/A'}
            </div>
          </div>
        </div>
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Security Team Workload & Governance</h2>
          <p className="text-xs text-slate-400">Displays officer workload and SLA tracking without exposing credentials or authentication secrets.</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {teamData.team.map((m) => (
              <div key={m.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-white">{m.full_name}</div>
                  <div className="text-[11px] text-slate-400">{m.role_name}</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Open: {m.open_investigations} • Completed: {m.completed_reviews} • Overdue: {m.overdue_incidents}
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(m.mfa_enabled ? 'ACTIVE' : 'WARNING')}`}>
                  {m.mfa_enabled ? 'MFA ON' : 'NO MFA'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'backup-recovery' && posture) {
    const runVerify = async () => {
      setPostureMsg('');
      await apiFetch('/security/soc/posture/backup-verify', { method: 'POST' });
      setPostureMsg('Database integrity and audit hash-chain verification completed.');
      await onRefresh();
    };
    return (
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">{t('backupVerificationTitle')}</h2>
              <p className="text-xs text-slate-400">{t('auditChainTitle')}</p>
            </div>
            {(hasPermission('security_soc.posture.manage') || hasPermission('security_soc.approvals.decide')) && (
              <button type="button" onClick={runVerify} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500">
                {t('verifyAuditIntegrity')}
              </button>
            )}
          </div>
        {postureMsg && <p className="text-xs text-emerald-300">{postureMsg}</p>}
        {posture.backups.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">No integrity checks recorded yet. Click Run Integrity Verification Now to execute a live check.</p>
        ) : (
          <div className="space-y-2">
            {posture.backups.map((b) => (
              <div key={b.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 flex items-center justify-between text-xs">
                <div>
                  <div className="font-mono text-sky-300">{b.backup_code} ({b.storage_engine})</div>
                  <div className="text-slate-300 mt-0.5">{b.details}</div>
                  <div className="text-[11px] text-slate-500">Records verified: {b.records_verified} • {formatSchoolDate(b.created_at, calendarMode, language)}</div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(b.status)}`}>{b.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (section === 'reports') {
    const doExport = async (format: 'pdf' | 'csv') => {
      setReportMsg('');
      try {
        const q = new URLSearchParams({ format, type: reportType, period: reportPeriod, severity: reportSev }).toString();
        const { blob, filename } = await apiDownloadBlob(`/security/soc/reports/export?${q}`);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        setReportMsg(`Exported ${filename} and logged to audit trail.`);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
          requestStepUp(() => doExport(format));
        } else {
          setReportMsg(err instanceof ApiError ? err.message : 'Report export failed.');
        }
      }
    };

    return (
      <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-white">{t('navigation:soc.reports')}</h2>
          <p className="text-xs text-slate-400">
            {t('socReportsSubtitle')}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
            {REPORT_TYPES.map((rt) => <option key={rt.code} value={rt.code}>{rt.label}</option>)}
          </select>
          <select value={reportPeriod} onChange={(e) => setReportPeriod(e.target.value)} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
            <option value="DAILY">Daily (24 Hours)</option>
            <option value="WEEKLY">Weekly (7 Days)</option>
            <option value="MONTHLY">Monthly (30 Days)</option>
          </select>
          <select value={reportSev} onChange={(e) => setReportSev(e.target.value)} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
            <option value="">{t('common:all')}</option>
            {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {reportMsg && <p className="text-xs text-emerald-300">{reportMsg}</p>}
        {hasPermission('security_soc.reports.export') && (
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => doExport('pdf')} className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500">
              {t('exportSocPdf')}
            </button>
            <button type="button" onClick={() => doExport('csv')} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500">
              {t('common:exportCsv')}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (section === 'policies' && posture) {
    const regenCodes = async () => {
      try {
        const res = await apiFetch<{ recoveryCodes: string[] }>('/security/mfa/regenerate-recovery-codes', { method: 'POST' });
        setNewCodes(res.recoveryCodes);
        await onRefresh();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') requestStepUp(() => regenCodes());
      }
    };
    const changePw = async (e: React.FormEvent) => {
      e.preventDefault();
      setPwMsg('');
      try {
        await apiFetch('/auth/password/change', { method: 'POST', body: JSON.stringify({ currentPassword: curPw, newPassword: newPw }) });
        setCurPw('');
        setNewPw('');
        setPwMsg('Password rotated cleanly.');
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') requestStepUp(() => changePw(e));
        else setPwMsg(err instanceof ApiError ? err.message : 'Failed to change password.');
      }
    };

    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Institutional Cybersecurity Policies</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {posture.policies.map((p) => (
              <div key={p.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sky-400">{p.policy_code}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(p.enforcement_mode)}`}>
                    {p.enforcement_mode}
                  </span>
                </div>
                <div className="font-semibold text-white">{p.title}</div>
                <p className="text-slate-400">{p.summary}</p>
              </div>
            ))}
          </div>
        </div>

        {legacyCenter && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-white">{t('auth:mfaTitle')}</h3>
              <p className="text-slate-300">{t('common:records')}: <strong>{legacyCenter.mfaStatus.remainingRecoveryCodes}</strong></p>
              <button type="button" onClick={regenCodes} className="px-4 py-2 rounded-xl bg-sky-600 text-white font-semibold hover:bg-sky-500">
                {t('socRegenCodesBtn')}
              </button>
              {newCodes.length > 0 && (
                <div className="grid grid-cols-2 gap-2 bg-slate-950 text-emerald-300 p-3 rounded-xl font-mono">
                  {newCodes.map((c) => <div key={c}>{c}</div>)}
                </div>
              )}
            </div>
            <form onSubmit={changePw} className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-white">{t('auth:changePasswordTitle')}</h3>
              <input type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)} placeholder={t('auth:currentPassword')} className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white" />
              <input type="password" required minLength={12} value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder={t('auth:newPassword')} className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white" />
              {pwMsg && <p className="text-sky-300">{pwMsg}</p>}
              <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-500">{t('auth:updatePasswordBtn')}</button>
            </form>
          </div>
        )}
      </div>
    );
  }

  if (section === 'emergency-controls' && approvalsData) {
    const canRequest = hasPermission('security_soc.emergency.request');
    const canDecide = hasPermission('security_soc.approvals.decide');

    const submitEmergencyRequest = async (e: React.FormEvent) => {
      e.preventDefault();
      setEmMsg('');
      const targetType =
        emAction === 'BLOCK_IP'
          ? 'IP_ADDRESS'
          : emAction === 'DISABLE_API_CREDENTIAL'
            ? 'API_CREDENTIAL'
            : emAction === 'ESCALATE_INCIDENT'
              ? 'INCIDENT'
              : 'USER';
      try {
        await apiFetch('/security/soc/emergency/request', {
          method: 'POST',
          body: JSON.stringify({
            actionType: emAction,
            targetType,
            targetId: emTargetId || undefined,
            targetLabel: emTargetLabel || emTargetId || 'AMHSMS Security Target',
            reason: emReason,
            incidentId: emAction === 'ESCALATE_INCIDENT' ? emTargetId : undefined,
            confirmDestructive: emConfirm,
          }),
        });
        setEmReason('');
        setEmConfirm(false);
        setEmMsg('Emergency containment request submitted for independent Dual-Control approval.');
        await onRefresh();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
          requestStepUp(() => submitEmergencyRequest(e));
        } else {
          setEmMsg(err instanceof ApiError ? err.message : 'Emergency request failed.');
        }
      }
    };

    const decideApproval = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
      setEmMsg('');
      const reasonText = decisionReason.trim().length >= 5 ? decisionReason.trim() : `${decision} after independent SOC review.`;
      try {
        const res = await apiFetch<{ outcome: string }>(`/security/soc/approvals/${id}/decide`, {
          method: 'POST',
          body: JSON.stringify({ decision, decisionReason: reasonText }),
        });
        setEmMsg(res.outcome);
        setDecisionReason('');
        await onRefresh();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
          requestStepUp(() => decideApproval(id, decision));
        } else {
          setEmMsg(err instanceof ApiError ? err.message : 'Decision failed.');
        }
      }
    };

    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-rose-500/30 p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-white">{t('socEmergencyTitle')}</h2>
            <p className="text-xs text-slate-400">
              {t('security.socContainmentHold')}
            </p>
          </div>
          {emMsg && <p className="text-xs text-sky-300 bg-slate-900 border border-slate-700 px-3 py-2 rounded-lg">{emMsg}</p>}

          {canRequest && (
            <form onSubmit={submitEmergencyRequest} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <select value={emAction} onChange={(e) => { setEmAction(e.target.value as 'REVOKE_SESSIONS'); setEmTargetId(''); setEmTargetLabel(''); }} className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white">
                  <option value="REVOKE_SESSIONS">Revoke Compromised User Sessions</option>
                  <option value="SUSPEND_ACCOUNT">Temporarily Suspend Account</option>
                  <option value="FORCE_PASSWORD_RESET">Force Password Reset</option>
                  <option value="REQUIRE_MFA_REENROLL">Require MFA Re-Enrollment</option>
                  <option value="BLOCK_IP">Block Confirmed Malicious IP</option>
                  <option value="DISABLE_API_CREDENTIAL">Disable Compromised API Credential</option>
                  <option value="ESCALATE_INCIDENT">Escalate Security Incident</option>
                  <option value="BREAK_GLASS_EMERGENCY">Initiate Break-Glass Procedure</option>
                </select>

                {['REVOKE_SESSIONS', 'SUSPEND_ACCOUNT', 'FORCE_PASSWORD_RESET', 'REQUIRE_MFA_REENROLL'].includes(emAction) ? (
                  <select
                    required
                    value={emTargetId}
                    onChange={(e) => {
                      const u = approvalsData.users.find((x) => x.id === e.target.value);
                      setEmTargetId(e.target.value);
                      setEmTargetLabel(u ? `${u.username} (${u.role_code})` : '');
                    }}
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Select Target User...</option>
                    {approvalsData.users.map((u) => (
                      <option key={u.id} value={u.id}>{u.username} — {u.role_code} ({u.account_status})</option>
                    ))}
                  </select>
                ) : emAction === 'DISABLE_API_CREDENTIAL' ? (
                  <select
                    required
                    value={emTargetId}
                    onChange={(e) => {
                      const c = approvalsData.apiCredentials.find((x) => x.id === e.target.value);
                      setEmTargetId(e.target.value);
                      setEmTargetLabel(c ? c.name : '');
                    }}
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Select API Credential...</option>
                    {approvalsData.apiCredentials.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.status})</option>
                    ))}
                  </select>
                ) : emAction === 'ESCALATE_INCIDENT' ? (
                  <select
                    required
                    value={emTargetId}
                    onChange={(e) => {
                      const inc = incidents.find((x) => x.id === e.target.value);
                      setEmTargetId(e.target.value);
                      setEmTargetLabel(inc ? inc.incident_code : '');
                    }}
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Select Incident...</option>
                    {incidents.map((inc) => (
                      <option key={inc.id} value={inc.id}>{inc.incident_code} — {inc.title}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={emTargetLabel}
                    onChange={(e) => { setEmTargetLabel(e.target.value); setEmTargetId(e.target.value); }}
                    placeholder={emAction === 'BLOCK_IP' ? 'IP Address (e.g. 203.0.113.45)' : 'Scope / System Target'}
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                )}

                <input
                  type="text"
                  required
                  minLength={10}
                  value={emReason}
                  onChange={(e) => setEmReason(e.target.value)}
                  placeholder="Audited justification (min 10 chars)..."
                  className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                <input type="checkbox" checked={emConfirm} onChange={(e) => setEmConfirm(e.target.checked)} />
                <span>I confirm this emergency security action is evidence-backed and will be permanently audited.</span>
              </label>

              <button type="submit" disabled={!emConfirm} className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-40">
                Submit Emergency Request (Step-Up MFA)
              </button>
            </form>
          )}
        </div>

        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-white">{t('socDualControlQueue')}</h3>
            {canDecide && (
              <input
                type="text"
                value={decisionReason}
                onChange={(e) => setDecisionReason(e.target.value)}
                placeholder={t('common:notes')}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white w-72"
              />
            )}
          </div>
          {approvalsData.approvals.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">{t('common:emptyTitle')}</p>
          ) : (
            <div className="space-y-2.5">
              {approvalsData.approvals.map((ap) => {
                const isOwn = ap.requested_by === user?.id;
                return (
                  <div key={ap.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sky-400">{ap.request_code}</span>
                        <span className="font-semibold text-white">{ap.action_type}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ap.status)}`}>{ap.status}</span>
                      </div>
                      <div className="text-slate-300 mt-1">{ap.target_label} • {ap.requested_by_name}</div>
                      <div className="text-[11px] text-slate-400">{ap.reason}</div>
                      {ap.execution_outcome && <div className="text-[11px] text-emerald-300 mt-0.5">{ap.execution_outcome}</div>}
                    </div>
                    {ap.status === 'PENDING' && canDecide && (
                      <div className="flex items-center gap-2">
                        {isOwn ? (
                          <span className="text-[11px] text-amber-300">{t('socSodNote')}</span>
                        ) : (
                          <>
                            <button type="button" onClick={() => decideApproval(ap.id, 'APPROVED')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-500">
                              {t('common:approve')}
                            </button>
                            <button type="button" onClick={() => decideApproval(ap.id, 'REJECTED')} className="px-3 py-1.5 rounded-lg bg-slate-700 text-slate-200 font-semibold hover:bg-slate-600">
                              {t('common:reject')}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
}
