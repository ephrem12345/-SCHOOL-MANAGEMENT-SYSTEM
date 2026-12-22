'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck, Users, AlertTriangle, Building2, Bell, Eye, Lock, ClipboardList,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { KpiCard } from '@/components/KpiCard';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface SecurityData {
  school: { name: string; current_academic_year: string; current_term: string };
  serverTime: { ethiopian: string };
  kpis: {
    visitorLogsToday: number;
    openIncidents: number;
    pendingMaintenanceTickets: number;
    securityAlertsToday: number;
  };
  recentVisitors: Array<{
    id: string;
    visitor_name: string;
    purpose: string;
    checked_in_at: string;
    checked_out_at: string | null;
    host_staff_name: string;
  }>;
  openIncidents: Array<{
    id: string;
    incident_type: string;
    description: string;
    reported_at: string;
    status: string;
    location: string;
  }>;
}

const REQUIRED_ROLES = ['SECURITY_OFFICER', 'FACILITY_SECURITY_OFFICER', 'SYSTEM_ADMIN'];

export default function SecurityPortalPage() {
  const { t } = useTranslation();
  const { user, hasPermission, calendarMode, language } = usePortal();
  const [data, setData] = useState<SecurityData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canAccess =
    hasPermission('portal.security_officer.view') ||
    hasPermission('portal.facilities.view') ||
    REQUIRED_ROLES.includes(user?.roleCode ?? '');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<SecurityData>('/portals/security');
      setData(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess, load]);

  if (!canAccess) {
    return (
      <PortalShell>
        <ErrorState message={t('accessDeniedTitle')} />
      </PortalShell>
    );
  }

  return (
    <PortalShell>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-blue-600" />
            {t('navigation:portal.security', { defaultValue: 'Security & Facilities Portal' })}
          </h1>
          {data && (
            <p className="text-xs text-slate-500 mt-1">
              {data.school.name} &mdash; {data.serverTime.ethiopian}
            </p>
          )}
        </div>

        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <>
            {/* KPI Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                icon={<Users className="w-4 h-4" />}
                title="Visitors Today"
                value={data.kpis.visitorLogsToday}
                tone="sky"
              />
              <KpiCard
                icon={<AlertTriangle className="w-4 h-4" />}
                title="Open Incidents"
                value={data.kpis.openIncidents}
                tone={data.kpis.openIncidents > 0 ? 'amber' : 'emerald'}
              />
              <KpiCard
                icon={<Building2 className="w-4 h-4" />}
                title="Maintenance Tickets"
                value={data.kpis.pendingMaintenanceTickets}
                tone="violet"
              />
              <KpiCard
                icon={<Bell className="w-4 h-4" />}
                title="Security Alerts"
                value={data.kpis.securityAlertsToday}
                tone={data.kpis.securityAlertsToday > 0 ? 'amber' : 'emerald'}
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Visitor Log */}
              <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-sky-600" /> Visitor Log — Today
                </h2>
                {data.recentVisitors.length === 0 ? (
                  <p className="text-xs text-slate-500">No visitors recorded today.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.recentVisitors.map((v) => (
                      <div key={v.id} className="flex items-start justify-between p-2.5 rounded-xl bg-slate-50 gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{v.visitor_name}</div>
                          <div className="text-slate-500 truncate">{v.purpose}</div>
                          <div className="text-slate-400 mt-0.5">
                            Host: {v.host_staff_name} &bull;{' '}
                            {formatSchoolDate(v.checked_in_at, calendarMode, language)}
                          </div>
                        </div>
                        <StatusBadge status={v.checked_out_at ? 'CHECKED_OUT' : 'ON_CAMPUS'} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Open Incidents */}
              <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-600" /> Recent Incidents
                </h2>
                {data.openIncidents.length === 0 ? (
                  <p className="text-xs text-slate-500">No incidents recorded.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.openIncidents.map((inc) => (
                      <div key={inc.id} className="p-2.5 rounded-xl bg-slate-50">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-medium text-slate-900">{inc.incident_type}</span>
                          <StatusBadge status={inc.status} />
                        </div>
                        <p className="text-slate-500 mt-0.5 truncate">{inc.description}</p>
                        <p className="text-slate-400 mt-0.5">
                          {inc.location} &bull; {formatSchoolDate(inc.reported_at, calendarMode, language)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Workflow Inbox */}
            <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-4">
                <ClipboardList className="w-4 h-4 text-indigo-600" /> Workflow Inbox
              </h2>
              <WorkflowInboxPanel />
            </div>
          </>
        )}
      </div>
    </PortalShell>
  );
}
