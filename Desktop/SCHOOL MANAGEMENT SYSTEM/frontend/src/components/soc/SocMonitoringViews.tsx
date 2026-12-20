'use client';

import React, { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { severityClasses, type SocSectionId } from './socNav';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

export interface SocEventsData {
  events: Array<{
    id: string;
    event_code: string;
    category: string;
    severity: string;
    detection_source: string;
    actor_username: string | null;
    actor_role: string | null;
    target_resource: string | null;
    target_domain: string | null;
    source_ip: string | null;
    request_origin: string | null;
    http_method: string | null;
    request_path: string | null;
    http_status: number | null;
    geo_country: string | null;
    correlation_key: string | null;
    summary: string;
    created_at: string;
  }>;
  alerts: Array<{
    id: string;
    severity: string;
    category: string;
    source: string;
    rule_code: string | null;
    title: string;
    description: string;
    occurrence_count: number;
    status: string;
    recommended_action: string | null;
    last_seen_at: string;
    acknowledged_at: string | null;
  }>;
  pagination: { page: number; limit: number; total: number };
}

export interface SocTelemetryData {
  networkIps: Array<{
    source_ip: string;
    geo_country: string | null;
    event_count: number;
    high_severity_count: number;
    rate_limit_hits: number;
    last_seen_at: string;
  }>;
  blockedIps: Array<{
    id: string;
    ip_address: string;
    reason: string;
    active: boolean;
    expires_at: string | null;
    blocked_by_name: string | null;
  }>;
  loginEvents: Array<{
    id: string;
    username_attempted: string;
    success: boolean;
    failure_reason: string | null;
    mfa_used: string | null;
    ip_address: string;
    risk_score: number;
    created_at: string;
  }>;
  accountInventory: Array<{
    id: string;
    username: string;
    full_name: string;
    role_code: string;
    role_name: string;
    account_status: string;
    failed_login_attempts: number;
    mfa_enabled: boolean;
  }>;
  sessions: Array<{
    id: string;
    username: string;
    role_code: string;
    ip_address: string;
    device_label: string;
    mfa_verified: boolean;
    last_activity_at: string;
    revoked_at: string | null;
    revoke_reason: string | null;
  }>;
  studentDataEvents: Array<{
    id: string;
    event_code: string;
    severity: string;
    actor_username: string | null;
    actor_role: string | null;
    target_domain: string | null;
    request_path: string | null;
    summary: string;
    created_at: string;
  }>;
  insiderThreatEvents: Array<{
    id: string;
    event_code: string;
    severity: string;
    actor_username: string | null;
    actor_role: string | null;
    target_resource: string | null;
    summary: string;
    created_at: string;
  }>;
  apiSecurityEvents: Array<{
    id: string;
    event_code: string;
    category: string;
    severity: string;
    source_ip: string | null;
    http_method: string | null;
    request_path: string | null;
    http_status: number | null;
    summary: string;
    created_at: string;
  }>;
  apiCredentials: Array<{
    id: string;
    name: string;
    key_prefix: string;
    scopes: string[];
    status: string;
    created_at: string;
  }>;
  databaseEvents: Array<{
    id: string;
    event_code: string;
    severity: string;
    actor_username: string | null;
    target_resource: string | null;
    summary: string;
    created_at: string;
  }>;
  auditChainStatus: { valid: boolean; totalEntries: number; brokenAtSeq: number | null };
  rlsStatus: { enforcedOn: string[]; protectedDomains: string[]; policyMode: string };
}

export interface DetectionRuleRow {
  id: string;
  rule_code: string;
  name: string;
  category: string;
  description: string;
  severity: string;
  threshold_count: number;
  window_seconds: number;
  enabled: boolean;
  auto_create_incident: boolean;
}

export function SocMonitoringViews({
  section,
  eventsData,
  telemetry,
  rules,
  endpoints,
  sseConnected,
  filters,
  onFilterChange,
  canAcknowledge,
  canManageRules,
  canManagePosture,
  onAcknowledgeAlert,
  onRefresh,
  calendarMode,
  language,
}: {
  section: SocSectionId;
  eventsData: SocEventsData | null;
  telemetry: SocTelemetryData | null;
  rules: DetectionRuleRow[];
  endpoints: Array<{
    id: string;
    host_name: string;
    device_role: string;
    os_platform: string;
    sensor_status: string;
    malware_alerts_count: number;
    last_heartbeat_at: string | null;
    notes: string;
  }>;
  sseConnected: boolean;
  filters: { category: string; severity: string; search: string; page: number };
  onFilterChange: (next: { category: string; severity: string; search: string; page: number }) => void;
  canAcknowledge: boolean;
  canManageRules: boolean;
  canManagePosture: boolean;
  onAcknowledgeAlert: (id: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN';
  language: string;
}) {
  const { t } = useTranslation('operations');
  const [hostName, setHostName] = useState('');
  const [deviceRole, setDeviceRole] = useState('Computer Lab Workstation');
  const [osPlatform, setOsPlatform] = useState('Windows 11 / Ubuntu');
  const [sensorStatus, setSensorStatus] = useState<'ONLINE' | 'DEGRADED' | 'OFFLINE'>('ONLINE');
  const [epMsg, setEpMsg] = useState('');

  const toggleRule = async (r: DetectionRuleRow) => {
    await apiFetch(`/security/soc/rules/${r.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !r.enabled }),
    });
    await onRefresh();
  };

  const registerEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setEpMsg('');
    await apiFetch('/security/soc/posture/endpoints', {
      method: 'POST',
      body: JSON.stringify({ hostName, deviceRole, osPlatform, sensorStatus, malwareAlertsCount: 0 }),
    });
    setHostName('');
    setEpMsg('Campus endpoint sensor telemetry recorded.');
    await onRefresh();
  };

  if (section === 'live-threat' && eventsData) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">{t('socLiveThreatTitle')}</h2>
              <p className="text-xs text-slate-400">
                {t('socLiveThreatSubtitle')}
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                sseConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              {sseConnected ? t('socSseConnected') : t('socSsePolling')}
            </span>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onFilterChange({ ...filters, search: e.target.value, page: 1 })}
              placeholder={t('common:searchPlaceholder')}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
            />
            <select
              value={filters.category}
              onChange={(e) => onFilterChange({ ...filters, category: e.target.value, page: 1 })}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white outline-none"
            >
              <option value="">{t('common:all')}</option>
              {['AUTH', 'AUTHZ', 'APP', 'DB', 'INSIDER', 'NETWORK', 'DATA_PROTECTION', 'ENDPOINT'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={filters.severity}
              onChange={(e) => onFilterChange({ ...filters, severity: e.target.value, page: 1 })}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white outline-none"
            >
              <option value="">{t('common:severity')}</option>
              {['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <div className="text-xs text-slate-400 flex items-center justify-end">
              {t('common:total')}: <strong className="ml-1 text-white">{eventsData.pagination.total}</strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('common:time')}</th>
                  <th className="py-2 pr-3">{t('socEventCol')}</th>
                  <th className="py-2 pr-3">{t('common:category')}</th>
                  <th className="py-2 pr-3">{t('common:severity')}</th>
                  <th className="py-2 pr-3">{t('actorCol')}</th>
                  <th className="py-2">{t('common:summary')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {eventsData.events.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No matching security events recorded.
                    </td>
                  </tr>
                ) : (
                  eventsData.events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">
                        {formatSchoolDate(ev.created_at, calendarMode, language)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-sky-300">{ev.event_code}</td>
                      <td className="py-2.5 pr-3 text-slate-300">{ev.category}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ev.severity)}`}>
                          {ev.severity}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300 font-mono">
                        {ev.actor_username || '—'} @ {ev.source_ip || 'local'}
                      </td>
                      <td className="py-2.5 text-slate-300">{ev.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
            <span>{eventsData.pagination.page}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={filters.page <= 1}
                onClick={() => onFilterChange({ ...filters, page: filters.page - 1 })}
                className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40"
              >
                {t('common:previous')}
              </button>
              <button
                type="button"
                disabled={filters.page * eventsData.pagination.limit >= eventsData.pagination.total}
                onClick={() => onFilterChange({ ...filters, page: filters.page + 1 })}
                className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 disabled:opacity-40"
              >
                {t('common:next')}
              </button>
            </div>
          </div>
        </div>

        {/* Deduplicated Alerts */}
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">{t('socDeduplicatedAlerts')}</h3>
          {eventsData.alerts.length === 0 ? (
            <p className="text-xs text-slate-500">{t('socNoAlerts')}</p>
          ) : (
            <div className="space-y-2.5">
              {eventsData.alerts.map((al) => (
                <div key={al.id} className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(al.severity)}`}>
                        {al.severity}
                      </span>
                      <span className="text-xs font-bold text-white">{al.title}</span>
                      <span className="text-[11px] font-mono text-sky-400">({al.occurrence_count}x)</span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">{al.description}</p>
                    {al.recommended_action && (
                      <p className="text-[11px] text-slate-500 mt-1">Action: {al.recommended_action}</p>
                    )}
                  </div>
                  {!al.acknowledged_at && canAcknowledge ? (
                    <button
                      type="button"
                      onClick={() => onAcknowledgeAlert(al.id)}
                      className="px-3 py-1 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 shrink-0"
                    >
                      {t('common:acknowledge')}
                    </button>
                  ) : (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(al.status)}`}>
                      {al.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (section === 'intrusion-detection') {
    return (
      <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-white">{t('socIdsRulesTitle')}</h2>
          <p className="text-xs text-slate-400">
            {t('socIdsRulesSubtitle')}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3">{t('socRuleCol')}</th>
                <th className="py-2 pr-3">{t('common:category')}</th>
                <th className="py-2 pr-3">{t('common:severity')}</th>
                <th className="py-2 pr-3">{t('socThresholdCol')}</th>
                <th className="py-2 pr-3">{t('socAutoIncidentCol')}</th>
                <th className="py-2">{t('common:status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-white">{r.name}</div>
                    <div className="text-[11px] text-slate-500">{r.description}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-300">{r.category}</td>
                  <td className="py-2.5 pr-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(r.severity)}`}>
                      {r.severity}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-300">
                    {r.threshold_count} / {Math.round(r.window_seconds / 60)}m
                  </td>
                  <td className="py-2.5 pr-3 text-slate-300">{r.auto_create_incident ? 'Yes' : 'Alert Only'}</td>
                  <td className="py-2.5">
                    {canManageRules ? (
                      <button
                        type="button"
                        onClick={() => toggleRule(r)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                          r.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {r.enabled ? t('common:enabled') : t('common:disabled')}
                      </button>
                    ) : (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(r.enabled ? 'ACTIVE' : 'WARNING')}`}>
                        {r.enabled ? t('common:enabled') : t('common:disabled')}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (telemetry && (section === 'login-monitoring' || section === 'failed-auth' || section === 'account-compromise')) {
    const filteredLogins =
      section === 'failed-auth'
        ? telemetry.loginEvents.filter((l) => !l.success)
        : section === 'account-compromise'
          ? telemetry.loginEvents.filter((l) => !l.success || l.risk_score >= 40)
          : telemetry.loginEvents;

    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">
            {section === 'login-monitoring'
              ? 'Login Activity & Session Telemetry'
              : section === 'failed-auth'
                ? 'Failed Authentication Events'
                : 'Account Compromise & Lockout Indicators'}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('common:usernameLabel')}</th>
                  <th className="py-2 pr-3">{t('outcomeCol')}</th>
                  <th className="py-2 pr-3">{t('common:mfaStatusLabel')}</th>
                  <th className="py-2 pr-3">{t('common:ipAddress')}</th>
                  <th className="py-2 pr-3">{t('socRiskScoreCol')}</th>
                  <th className="py-2">{t('common:date')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredLogins.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 font-medium text-white">{ev.username_attempted}</td>
                    <td className="py-2 pr-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ev.success ? 'SUCCESS' : 'HIGH')}`}>
                        {ev.success ? 'SUCCESS' : ev.failure_reason || 'FAILED'}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-300">{ev.mfa_used || '—'}</td>
                    <td className="py-2 pr-3 font-mono text-slate-400">{ev.ip_address}</td>
                    <td className="py-2 pr-3 text-slate-200">{ev.risk_score}</td>
                    <td className="py-2 text-slate-400">{formatSchoolDate(ev.created_at, calendarMode, language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Account Lockout & MFA Status Inventory</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {telemetry.accountInventory.map((u) => (
              <div key={u.id} className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 text-xs flex items-center justify-between">
                <div>
                  <div className="font-semibold text-white">{u.username}</div>
                  <div className="text-[11px] text-slate-400">
                    {u.role_name} • Failed attempts: {u.failed_login_attempts}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(u.account_status)}`}>
                    {u.account_status}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(u.mfa_enabled ? 'ACTIVE' : 'WARNING')}`}>
                    {u.mfa_enabled ? 'MFA ON' : 'NO MFA'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (telemetry && (section === 'unauthorized-access' || section === 'student-data-protection' || section === 'insider-threat')) {
    const rawRows: Array<{
      id: string;
      event_code: string;
      severity: string;
      actor_username: string | null;
      actor_role: string | null;
      target_domain?: string | null;
      target_resource?: string | null;
      request_path?: string | null;
      summary: string;
    }> =
      section === 'student-data-protection'
        ? telemetry.studentDataEvents
        : section === 'insider-threat'
          ? telemetry.insiderThreatEvents
          : (eventsData?.events || []).filter((e) => e.category === 'AUTHZ' || e.category === 'DATA_PROTECTION');

    return (
      <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-white">
            {section === 'student-data-protection'
              ? 'Student Data Protection & Safeguarding Boundary Monitor'
              : section === 'insider-threat'
                ? 'Insider Threat & Separation-of-Duties Monitor'
                : 'Unauthorized Access & Privilege Escalation Monitoring'}
          </h2>
          <p className="text-xs text-slate-400">
            Strictly aggregated security telemetry — private student medical, counseling, safeguarding, and financial payloads remain protected by PostgreSQL RLS and are never exposed here.
          </p>
        </div>
        {rawRows.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">No violations recorded in this category.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('socEventCol')}</th>
                  <th className="py-2 pr-3">{t('common:severity')}</th>
                  <th className="py-2 pr-3">{t('actorCol')}</th>
                  <th className="py-2 pr-3">{t('resourceCol')}</th>
                  <th className="py-2">{t('common:summary')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {rawRows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-3 font-mono text-sky-300">{r.event_code}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(r.severity)}`}>
                        {r.severity}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-200">{r.actor_username || 'anonymous'} ({r.actor_role || '—'})</td>
                    <td className="py-2.5 pr-3 text-slate-400">{r.target_domain || r.target_resource || r.request_path || '—'}</td>
                    <td className="py-2.5 text-slate-300">{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (telemetry && section === 'network-security') {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Network & Source IP Telemetry</h2>
          <p className="text-xs text-slate-400">
            IP geolocation is approximate; external IPs are never attributed to an individual or labeled malicious without supporting evidence.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('common:ipAddress')}</th>
                  <th className="py-2 pr-3">{t('socApproxOriginCol')}</th>
                  <th className="py-2 pr-3">{t('socCountCol')}</th>
                  <th className="py-2 pr-3">{t('socHighCritical')}</th>
                  <th className="py-2 pr-3">{t('socRateLimitsCol')}</th>
                  <th className="py-2">{t('socLastSeenCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {telemetry.networkIps.length === 0 ? (
                  <tr><td colSpan={6} className="py-6 text-center text-slate-500">No network telemetry recorded yet.</td></tr>
                ) : (
                  telemetry.networkIps.map((ip) => (
                    <tr key={ip.source_ip}>
                      <td className="py-2 pr-3 font-mono text-sky-300">{ip.source_ip}</td>
                      <td className="py-2 pr-3 text-slate-300">{ip.geo_country || 'Unresolved'}</td>
                      <td className="py-2 pr-3 text-white font-semibold">{ip.event_count}</td>
                      <td className="py-2 pr-3 text-orange-300">{ip.high_severity_count}</td>
                      <td className="py-2 pr-3 text-amber-300">{ip.rate_limit_hits}</td>
                      <td className="py-2 text-slate-400">{formatSchoolDate(ip.last_seen_at, calendarMode, language)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Active Confirmed IP Blocks</h3>
          {telemetry.blockedIps.length === 0 ? (
            <p className="text-xs text-slate-500">No IP addresses currently blocked.</p>
          ) : (
            <div className="space-y-2">
              {telemetry.blockedIps.map((b) => (
                <div key={b.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono text-rose-300 font-semibold">{b.ip_address}</span>
                    <span className="text-slate-400 ml-3">{b.reason}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(b.active ? 'CRITICAL' : 'RESOLVED')}`}>
                    {b.active ? 'BLOCKED' : 'EXPIRED'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (telemetry && section === 'api-security') {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">API Security & Input Attack Telemetry</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">{t('socEventCol')}</th>
                  <th className="py-2 pr-3">{t('common:severity')}</th>
                  <th className="py-2 pr-3">{t('resourceCol')}</th>
                  <th className="py-2 pr-3">{t('common:status')}</th>
                  <th className="py-2">{t('common:summary')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {telemetry.apiSecurityEvents.length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-500">No suspicious API activity detected.</td></tr>
                ) : (
                  telemetry.apiSecurityEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pr-3 font-mono text-sky-300">{ev.event_code}</td>
                      <td className="py-2 pr-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ev.severity)}`}>{ev.severity}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-300">{ev.http_method} {ev.request_path}</td>
                      <td className="py-2 pr-3 text-slate-400">{ev.http_status}</td>
                      <td className="py-2 text-slate-300">{ev.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Registered Service API Credentials (Hashed at Rest)</h3>
          {telemetry.apiCredentials.length === 0 ? (
            <p className="text-xs text-slate-500">No external API credentials issued.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {telemetry.apiCredentials.map((c) => (
                <div key={c.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-white">{c.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{c.key_prefix}*** • {c.scopes.join(', ')}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(c.status)}`}>{c.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (telemetry && section === 'database-security') {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-2">
            <h2 className="text-sm font-bold text-white">PostgreSQL Row-Level Security (RLS)</h2>
            <p className="text-xs text-slate-400">Mode: <strong className="text-emerald-300">{telemetry.rlsStatus.policyMode}</strong></p>
            <p className="text-xs text-slate-400">Protected Tables: {telemetry.rlsStatus.enforcedOn.join(', ')}</p>
            <p className="text-xs text-slate-500">Domains: {telemetry.rlsStatus.protectedDomains.join(', ')}</p>
          </div>
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-2">
            <h2 className="text-sm font-bold text-white">Audit Log Cryptographic Integrity</h2>
            <p className="text-xs text-slate-300">
              Status:{' '}
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(telemetry.auditChainStatus.valid ? 'HEALTHY' : 'CRITICAL')}`}>
                {telemetry.auditChainStatus.valid ? 'VERIFIED INTACT' : 'BROKEN'}
              </span>
            </p>
            <p className="text-xs text-slate-400">Verified Entries: {telemetry.auditChainStatus.totalEntries}</p>
          </div>
        </div>
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Database Security Events</h3>
          {telemetry.databaseEvents.length === 0 ? (
            <p className="text-xs text-slate-500">Zero database security violations detected.</p>
          ) : (
            telemetry.databaseEvents.map((ev) => (
              <div key={ev.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 text-xs">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold mr-2 ${severityClasses(ev.severity)}`}>{ev.severity}</span>
                <span className="font-mono text-sky-300 mr-2">{ev.event_code}</span>
                <span className="text-slate-200">{ev.summary}</span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (section === 'endpoint-security') {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-bold text-white">Malware & Campus Endpoint Security Telemetry</h2>
          <p className="text-xs text-slate-400">
            Displays real registered campus hosts/sensors. Unconnected campus labs show honestly until an endpoint agent reports heartbeats.
          </p>
          {endpoints.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No endpoint sensors registered yet.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {endpoints.map((ep) => (
                <div key={ep.id} className="rounded-xl bg-slate-900/70 border border-slate-800 p-3.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-white">{ep.host_name}</div>
                    <div className="text-[11px] text-slate-400">{ep.device_role} • {ep.os_platform}</div>
                    <div className="text-[11px] text-slate-500">Malware alerts: {ep.malware_alerts_count}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(ep.sensor_status)}`}>
                    {ep.sensor_status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {canManagePosture && (
          <form onSubmit={registerEndpoint} className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Register / Heartbeat Campus Endpoint Sensor</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                placeholder="Host name (e.g. ICT-LAB1-PC01)"
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                required
                value={deviceRole}
                onChange={(e) => setDeviceRole(e.target.value)}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                required
                value={osPlatform}
                onChange={(e) => setOsPlatform(e.target.value)}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
              />
              <select
                value={sensorStatus}
                onChange={(e) => setSensorStatus(e.target.value as 'ONLINE' | 'DEGRADED' | 'OFFLINE')}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
              >
                <option value="ONLINE">ONLINE</option>
                <option value="DEGRADED">DEGRADED</option>
                <option value="OFFLINE">OFFLINE</option>
              </select>
            </div>
            {epMsg && <p className="text-xs text-emerald-300">{epMsg}</p>}
            <button type="submit" className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500">
              Record Endpoint Telemetry
            </button>
          </form>
        )}
      </div>
    );
  }

  return null;
}
