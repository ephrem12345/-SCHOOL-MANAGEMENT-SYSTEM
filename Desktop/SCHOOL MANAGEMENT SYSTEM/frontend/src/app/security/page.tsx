'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import * as Icons from 'lucide-react';
import { API_BASE, ApiError, apiFetch } from '@/lib/api';
import { usePortal } from '@/components/PortalContext';
import { formatAddisTime, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { SOC_NAV_ITEMS, getLocalizedSocLabel, postureAccent, type SocSectionId } from '@/components/soc/socNav';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useTranslation } from '@/lib/i18n';
import { SocOverviewView, type SocOverviewData } from '@/components/soc/SocOverviewView';
import {
  SocMonitoringViews,
  type DetectionRuleRow,
  type SocEventsData,
  type SocTelemetryData,
} from '@/components/soc/SocMonitoringViews';
import {
  SocOperationsViews,
  type ApprovalsData,
  type IncidentRow,
  type PostureData,
  type SecurityTeamData,
  type ThreatIntelData,
} from '@/components/soc/SocOperationsViews';

function DynamicSocIcon({ name, className }: { name: string; className?: string }) {
  const IconComp =
    (Icons as unknown as Record<string, React.ComponentType<{ className?: string }>>)[name] ||
    Icons.Shield;
  return <IconComp className={className} />;
}

export default function SecuritySocDashboardPage() {
  const { user, loading: authLoading, hasPermission, calendarMode, setCalendarMode, language, logout } = usePortal();
  const { t } = useTranslation('navigation');
  const [section, setSection] = useState<SocSectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sseConnected, setSseConnected] = useState(false);

  const [overview, setOverview] = useState<SocOverviewData | null>(null);
  const [eventsData, setEventsData] = useState<SocEventsData | null>(null);
  const [telemetry, setTelemetry] = useState<SocTelemetryData | null>(null);
  const [rules, setRules] = useState<DetectionRuleRow[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [threatIntel, setThreatIntel] = useState<ThreatIntelData | null>(null);
  const [teamData, setTeamData] = useState<SecurityTeamData | null>(null);
  const [posture, setPosture] = useState<(PostureData & { endpoints: Array<{ id: string; host_name: string; device_role: string; os_platform: string; sensor_status: string; malware_alerts_count: number; last_heartbeat_at: string | null; notes: string }> }) | null>(null);
  const [approvalsData, setApprovalsData] = useState<ApprovalsData | null>(null);
  const [auditLogs, setAuditLogs] = useState<{
    logs: Array<{ id: string; seq_num: number; actor_username: string | null; actor_role: string | null; action: string; resource_type: string; outcome: string; ip_address: string | null; created_at: string }>;
    chainVerification: { valid: boolean; totalEntries: number; brokenAtSeq: number | null };
  } | null>(null);
  const [legacyCenter, setLegacyCenter] = useState<{
    currentSessionId: string;
    mfaStatus: { enabled: boolean; remainingRecoveryCodes: number };
    sessions: Array<{ id: string; ip_address: string; device_label: string; last_activity_at: string; revoked_at: string | null }>;
  } | null>(null);

  const [filters, setFilters] = useState({ category: '', severity: '', search: '', page: 1 });

  const authorizedNav = useMemo(
    () => SOC_NAV_ITEMS.filter((item) => hasPermission(item.permission)),
    [hasPermission]
  );

  const groupedNav = useMemo(() => {
    const map = new Map<string, typeof SOC_NAV_ITEMS>();
    for (const item of authorizedNav) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [authorizedNav]);

  const loadSocData = useCallback(async () => {
    if (!user) return;
    setError('');
    try {
      const ov = await apiFetch<SocOverviewData>('/security/soc/overview');
      setOverview(ov);

      const tasks: Promise<void>[] = [];
      if (hasPermission('security_soc.events.view')) {
        const q = new URLSearchParams({
          page: String(filters.page),
          limit: '25',
          ...(filters.category ? { category: filters.category } : {}),
          ...(filters.severity ? { severity: filters.severity } : {}),
          ...(filters.search ? { search: filters.search } : {}),
        }).toString();
        tasks.push(
          apiFetch<SocEventsData>(`/security/soc/events?${q}`).then(setEventsData),
          apiFetch<SocTelemetryData>('/security/soc/telemetry').then(setTelemetry),
          apiFetch<{ rules: DetectionRuleRow[] }>('/security/soc/rules').then((r) => setRules(r.rules)),
          apiFetch<ThreatIntelData>('/security/soc/threat-intel').then(setThreatIntel)
        );
      }
      if (hasPermission('security_soc.incidents.view')) {
        tasks.push(
          apiFetch<{ incidents: IncidentRow[] }>('/security/soc/incidents').then((r) => setIncidents(r.incidents)),
          apiFetch<SecurityTeamData>('/security/soc/team').then(setTeamData),
          apiFetch<ApprovalsData>('/security/soc/approvals').then(setApprovalsData)
        );
      }
      if (hasPermission('audit_reports.view_authorized')) {
        tasks.push(
          apiFetch<{
            logs: Array<{ id: string; seq_num: number; actor_username: string | null; actor_role: string | null; action: string; resource_type: string; outcome: string; ip_address: string | null; created_at: string }>;
            chainVerification: { valid: boolean; totalEntries: number; brokenAtSeq: number | null };
          }>('/security/audit-logs').then(setAuditLogs)
        );
      }
      if (hasPermission('security_reports.view_authorized')) {
        tasks.push(
          apiFetch<{
            currentSessionId: string;
            mfaStatus: { enabled: boolean; remainingRecoveryCodes: number };
            sessions: Array<{ id: string; ip_address: string; device_label: string; last_activity_at: string; revoked_at: string | null }>;
          }>('/security/center').then(setLegacyCenter)
        );
      }
      tasks.push(
        apiFetch<PostureData & { endpoints: Array<{ id: string; host_name: string; device_role: string; os_platform: string; sensor_status: string; malware_alerts_count: number; last_heartbeat_at: string | null; notes: string }> }>('/security/soc/posture').then(setPosture)
      );

      await Promise.all(tasks);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load SOC dashboard.');
    } finally {
      setLoading(false);
    }
  }, [user, hasPermission, filters]);

  useEffect(() => {
    if (user && hasPermission('security_soc.overview.view')) {
      loadSocData();
    } else if (!authLoading && user) {
      setLoading(false);
      setError('Access denied: your role is not authorized for the Cybersecurity Monitoring Center.');
    }
  }, [user, authLoading, hasPermission, loadSocData]);

  // Live Server-Sent Events (SSE) Subscription
  useEffect(() => {
    if (!user || !hasPermission('security_soc.events.view')) return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(`${API_BASE}/security/soc/stream`, { withCredentials: true });
      source.addEventListener('connected', () => setSseConnected(true));
      source.addEventListener('soc_event', () => {
        loadSocData();
      });
      source.onerror = () => setSseConnected(false);
    } catch {
      setSseConnected(false);
    }
    return () => {
      source?.close();
      setSseConnected(false);
    };
  }, [user, hasPermission, loadSocData]);

  const handleAcknowledgeAlert = async (id: string) => {
    await apiFetch(`/security/soc/alerts/${id}/acknowledge`, { method: 'POST' });
    await loadSocData();
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center text-slate-300 text-sm">
        Initializing AMHSMS Security Operations Center...
      </div>
    );
  }

  const canAcknowledge =
    hasPermission('security_soc.incidents.investigate') || hasPermission('security_soc.approvals.decide');
  const postureBadge = postureAccent(overview?.currentSecurityStatus ?? 'NORMAL');

  const sidebarBody = (
    <div className="flex flex-col h-full bg-[#090e1a] border-r border-slate-800/80 text-slate-300 select-none">
      <div className="px-4 py-4 border-b border-slate-800/80 flex items-center gap-3">
        <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-sky-500/20">
          <Icons.ShieldAlert className="w-5 h-5 text-white" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-white truncate">{t('common:brandTitle')} SOC</div>
          <div className="text-[11px] text-slate-400 truncate">{t('securityCenter')}</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto sidebar-scroll px-3 py-3 space-y-4">
        {groupedNav.map(([group, items]) => (
          <div key={group}>
            <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {group}
            </div>
            <div className="space-y-0.5">
              {items.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition text-left ${
                      active
                        ? 'bg-sky-600/20 text-sky-300 border border-sky-500/40'
                        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent'
                    }`}
                  >
                    <DynamicSocIcon name={item.iconName} className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{getLocalizedSocLabel(item, t)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-800/80 space-y-2 text-[11px]">
        {hasPermission('dashboard.view') && (
          <Link
            href="/dashboard"
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold transition"
          >
            <Icons.ArrowLeft className="w-3.5 h-3.5" /> {t('nav.dashboard')}
          </Link>
        )}
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 font-semibold transition"
        >
          <Icons.LogOut className="w-3.5 h-3.5" /> {t('signOut')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#070b14] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 sticky top-0 h-screen">
        {sidebarBody}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">{sidebarBody}</aside>
        </div>
      )}

      {/* Main SOC Surface */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-[#090e1a]/90 backdrop-blur-md border-b border-slate-800/80 px-4 lg:px-7 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300"
              aria-label="Open SOC menu"
            >
              <Icons.Menu className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-sm lg:text-base font-bold text-white">
                {(() => {
                  const found = SOC_NAV_ITEMS.find((i) => i.id === section);
                  return found ? getLocalizedSocLabel(found, t) : t('securityCenter');
                })()}
              </h1>
              <p className="text-[11px] text-slate-400">
                {t('common:brandFull')} • {user.fullName} ({user.roleName})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <LanguageSwitcher compact className="bg-slate-800 rounded-lg px-2 py-0.5 text-slate-900" />
            <span className={`px-2.5 py-1 rounded-full font-semibold border inline-flex items-center gap-1.5 ${postureBadge.badge}`}>
              <span className={`h-2 w-2 rounded-full ${postureBadge.dot}`} />
              {t('operations:socStatusLabel')}: {postureBadge.label}
            </span>
            <span
              className={`px-2.5 py-1 rounded-full font-medium border ${
                sseConnected
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {sseConnected ? 'SSE Live' : 'SSE Standby'}
            </span>
            <button
              type="button"
              onClick={() => setCalendarMode(calendarMode === 'ETHIOPIAN' ? 'GREGORIAN' : 'ETHIOPIAN')}
              className="px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
            >
              {formatSchoolDate(new Date(), calendarMode, language)} • {formatAddisTime(new Date())}
            </button>
            <button
              type="button"
              onClick={loadSocData}
              className="px-2.5 py-1 rounded-xl bg-sky-600/20 border border-sky-500/40 text-sky-300 hover:bg-sky-600/30"
            >
              {t('common:refresh')}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-7 max-w-[1600px] w-full mx-auto">
          {loading && (
            <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-10 text-center text-xs text-slate-400">
              {t('common:loading')}
            </div>
          )}

          {!loading && error && (
            <div className="rounded-2xl bg-rose-950/30 border border-rose-500/40 p-6 text-xs text-rose-200 flex items-center justify-between gap-4">
              <span>{error}</span>
              <button type="button" onClick={loadSocData} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold">
                {t('common:retry')}
              </button>
            </div>
          )}

          {!loading && !error && overview && (
            <>
              {section === 'overview' && (
                <SocOverviewView
                  overview={overview}
                  calendarMode={calendarMode}
                  language={language}
                  canAcknowledge={canAcknowledge}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                  onNavigate={setSection}
                />
              )}

              {[
                'live-threat',
                'intrusion-detection',
                'login-monitoring',
                'failed-auth',
                'account-compromise',
                'unauthorized-access',
                'student-data-protection',
                'insider-threat',
                'network-security',
                'api-security',
                'database-security',
                'endpoint-security',
              ].includes(section) && (
                <SocMonitoringViews
                  section={section}
                  eventsData={eventsData}
                  telemetry={telemetry}
                  rules={rules}
                  endpoints={posture?.endpoints || []}
                  sseConnected={sseConnected}
                  filters={filters}
                  onFilterChange={setFilters}
                  canAcknowledge={canAcknowledge}
                  canManageRules={hasPermission('security_soc.rules.manage')}
                  canManagePosture={hasPermission('security_soc.posture.manage')}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                  onRefresh={loadSocData}
                  calendarMode={calendarMode}
                  language={language}
                />
              )}

              {[
                'incidents',
                'threat-intel',
                'audit-logs',
                'vulnerabilities',
                'security-team',
                'backup-recovery',
                'reports',
                'policies',
                'emergency-controls',
              ].includes(section) && (
                <SocOperationsViews
                  section={section}
                  incidents={incidents}
                  threatIntel={threatIntel}
                  auditLogs={auditLogs}
                  teamData={teamData}
                  posture={posture}
                  approvalsData={approvalsData}
                  legacyCenter={legacyCenter}
                  onRefresh={loadSocData}
                  calendarMode={calendarMode}
                  language={language}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
