'use client';

import React from 'react';
import {
  ShieldCheck,
  AlertOctagon,
  Flame,
  UserCheck,
  KeyRound,
  Lock,
  ShieldBan,
  Webhook,
  Database,
  Siren,
  Bug,
  HardDrive,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import { SocAlertDonut, SocTrendChart } from './SocCharts';
import { postureAccent, severityClasses, type SocSectionId } from './socNav';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

export interface SocOverviewData {
  generatedAt: { ethiopian: string; gregorian: string; timeAddis: string };
  currentSecurityStatus: 'NORMAL' | 'WARNING' | 'HIGH' | 'CRITICAL';
  cards: {
    currentSecurityStatus: 'NORMAL' | 'WARNING' | 'HIGH' | 'CRITICAL';
    criticalSecurityAlerts: number;
    highRiskIncidents: number;
    suspiciousLoginAttempts: number;
    failedLoginAttempts: number;
    lockedUserAccounts: number;
    unauthorizedAccessAttempts: number;
    suspiciousApiRequests: number;
    databaseSecurityAlerts: number;
    activeSecurityIncidents: number;
    unresolvedVulnerabilities: number;
    backupHealth: string;
  };
  alertDistribution: Array<{ severity: string; count: number }>;
  attackCategoryDistribution: Array<{ category: string; count: number }>;
  threatTrend: Array<{ day: string; totalEvents: number; highSeverityEvents: number }>;
  recentAlerts: Array<{
    id: string;
    severity: string;
    category: string;
    source: string;
    title: string;
    description: string;
    occurrence_count: number;
    status: string;
    last_seen_at: string;
    acknowledged_at: string | null;
  }>;
  recentIncidents: Array<{
    id: string;
    incident_code: string;
    title: string;
    category: string;
    severity: string;
    status: string;
    affected_account: string | null;
    assigned_officer_name: string | null;
    last_activity_at: string;
  }>;
  threatIntelFeed: Array<{
    id: string;
    indicator: string;
    indicator_type: string;
    provider: string;
    confidence_score: number;
    threat_type: string;
    manual_review_status: string;
  }>;
  systemStatus: Array<{ name: string; status: string; detail: string }>;
  auditChainStatus: { valid: boolean; totalEntries: number; brokenAtSeq: number | null };
  unreadNotifications: number;
}

export function SocOverviewView({
  overview,
  calendarMode,
  language,
  canAcknowledge,
  onAcknowledgeAlert,
  onNavigate,
}: {
  overview: SocOverviewData;
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN';
  language: string;
  canAcknowledge: boolean;
  onAcknowledgeAlert: (id: string) => Promise<void>;
  onNavigate: (section: SocSectionId) => void;
}) {
  const { t } = useTranslation('operations');
  const c = overview.cards;
  const posture = postureAccent(c.currentSecurityStatus);

  const summaryCards: Array<{
    label: string;
    value: string | number;
    tone: string;
    icon: React.ReactNode;
    target: SocSectionId;
  }> = [
    { label: t('socCardPosture'), value: posture.label, tone: posture.border, icon: <ShieldCheck className="w-4 h-4 text-emerald-400" />, target: 'overview' },
    { label: t('socCardCriticalAlerts'), value: c.criticalSecurityAlerts, tone: c.criticalSecurityAlerts > 0 ? 'border-rose-500/50' : 'border-slate-800', icon: <AlertOctagon className="w-4 h-4 text-rose-400" />, target: 'live-threat' },
    { label: t('socCardHighIncidents'), value: c.highRiskIncidents, tone: c.highRiskIncidents > 0 ? 'border-orange-500/50' : 'border-slate-800', icon: <Flame className="w-4 h-4 text-orange-400" />, target: 'incidents' },
    { label: t('socCardSuspiciousLogins'), value: c.suspiciousLoginAttempts, tone: c.suspiciousLoginAttempts > 0 ? 'border-amber-500/40' : 'border-slate-800', icon: <UserCheck className="w-4 h-4 text-amber-400" />, target: 'login-monitoring' },
    { label: t('socCardFailedLogins'), value: c.failedLoginAttempts, tone: c.failedLoginAttempts > 0 ? 'border-amber-500/40' : 'border-slate-800', icon: <KeyRound className="w-4 h-4 text-sky-400" />, target: 'failed-auth' },
    { label: t('socCardLockedAccounts'), value: c.lockedUserAccounts, tone: c.lockedUserAccounts > 0 ? 'border-orange-500/40' : 'border-slate-800', icon: <Lock className="w-4 h-4 text-orange-400" />, target: 'account-compromise' },
    { label: t('socCardUnauth24h'), value: c.unauthorizedAccessAttempts, tone: c.unauthorizedAccessAttempts > 0 ? 'border-rose-500/40' : 'border-slate-800', icon: <ShieldBan className="w-4 h-4 text-rose-400" />, target: 'unauthorized-access' },
    { label: t('socCardSuspiciousApi'), value: c.suspiciousApiRequests, tone: c.suspiciousApiRequests > 0 ? 'border-amber-500/40' : 'border-slate-800', icon: <Webhook className="w-4 h-4 text-cyan-400" />, target: 'api-security' },
    { label: t('socCardDbAlerts'), value: c.databaseSecurityAlerts, tone: c.databaseSecurityAlerts > 0 ? 'border-rose-500/50' : 'border-slate-800', icon: <Database className="w-4 h-4 text-violet-400" />, target: 'database-security' },
    { label: t('socCardActiveIncidents'), value: c.activeSecurityIncidents, tone: c.activeSecurityIncidents > 0 ? 'border-orange-500/40' : 'border-slate-800', icon: <Siren className="w-4 h-4 text-indigo-400" />, target: 'incidents' },
    { label: t('socCardUnresolvedVulns'), value: c.unresolvedVulnerabilities, tone: c.unresolvedVulnerabilities > 0 ? 'border-amber-500/40' : 'border-slate-800', icon: <Bug className="w-4 h-4 text-amber-400" />, target: 'vulnerabilities' },
    { label: t('socCardBackupHealth'), value: c.backupHealth, tone: c.backupHealth === 'FAILED' ? 'border-rose-500/50' : 'border-slate-800', icon: <HardDrive className="w-4 h-4 text-emerald-400" />, target: 'backup-recovery' },
  ];

  return (
    <div className="space-y-6">
      {/* 12 Executive Security Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
        {summaryCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => onNavigate(card.target)}
            className={`text-left rounded-2xl bg-[#0d1424] border ${card.tone} p-4 hover:border-sky-500/50 transition`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-400">{card.label}</span>
              <span className="h-7 w-7 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center">
                {card.icon}
              </span>
            </div>
            <div className="mt-2 text-2xl font-bold text-white tracking-tight">{card.value}</div>
          </button>
        ))}
      </div>

      {/* Main Analytics Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Threat Trend & Category Distribution */}
        <div className="xl:col-span-8 rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">{t('socSubtitleOverview')}</h2>
              <p className="text-[11px] text-slate-400">
                {overview.generatedAt.ethiopian}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-sky-400" /> {t('socTotalEvents')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-orange-500" /> {t('socHighCritical')}
              </span>
            </div>
          </div>

          <SocTrendChart data={overview.threatTrend} />

          <div className="pt-3 border-t border-slate-800/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              {t('socAttackCategories')}
            </h3>
            {overview.attackCategoryDistribution.length === 0 ? (
              <p className="text-xs text-slate-500">{t('socNoAttackCats')}</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {overview.attackCategoryDistribution.map((cat) => (
                  <div
                    key={cat.category}
                    className="rounded-xl bg-slate-900/70 border border-slate-800 px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <span className="text-slate-300 font-medium">{cat.category}</span>
                    <span className="font-bold text-sky-300">{cat.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Alert Distribution + System Status */}
        <div className="xl:col-span-4 space-y-5">
          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">{t('socAlertDistribution')}</h2>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${posture.badge}`}>
                {posture.label}
              </span>
            </div>
            <SocAlertDonut distribution={overview.alertDistribution} />
          </div>

          <div className="rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
            <h2 className="text-sm font-bold text-white">{t('socSystemStatus')}</h2>
            <div className="space-y-2">
              {overview.systemStatus.map((sys) => (
                <div
                  key={sys.name}
                  className="flex items-center justify-between text-xs bg-slate-900/70 border border-slate-800/80 rounded-xl px-3 py-2"
                >
                  <div>
                    <div className="font-medium text-slate-200">{sys.name}</div>
                    <div className="text-[11px] text-slate-500">{sys.detail}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(sys.status)}`}>
                    {sys.status.replace(/_/g, ' ')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Alerts & Recent Incidents */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">{t('socRecentAlerts')}</h2>
            <button
              type="button"
              onClick={() => onNavigate('live-threat')}
              className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1"
            >
              {t('socViewLiveStream')} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {overview.recentAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              {t('socNoAlerts')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-3">{t('socAlertCol')}</th>
                    <th className="py-2 pr-3">{t('common:severity')}</th>
                    <th className="py-2 pr-3">{t('socCountCol')}</th>
                    <th className="py-2 pr-3">{t('socLastSeenCol')}</th>
                    <th className="py-2">{t('common:actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {overview.recentAlerts.map((al) => (
                    <tr key={al.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-200">{al.title}</div>
                        <div className="text-[11px] text-slate-500 line-clamp-1">{al.description}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(al.severity)}`}>
                          {al.severity}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300 font-mono">{al.occurrence_count}x</td>
                      <td className="py-2.5 pr-3 text-slate-400">
                        {formatSchoolDate(al.last_seen_at, calendarMode, language)}
                      </td>
                      <td className="py-2.5">
                        {!al.acknowledged_at && canAcknowledge ? (
                          <button
                            type="button"
                            onClick={() => onAcknowledgeAlert(al.id)}
                            className="text-sky-400 hover:underline font-semibold"
                          >
                            {t('common:acknowledge')}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-400 text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {al.acknowledged_at ? t('common:acknowledge') : al.status}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-2xl bg-[#0d1424] border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">{t('socRecentIncidents')}</h2>
            <button
              type="button"
              onClick={() => onNavigate('incidents')}
              className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1"
            >
              {t('socManageCases')} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {overview.recentIncidents.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">{t('socNoIncidents')}</p>
          ) : (
            <div className="space-y-2.5">
              {overview.recentIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-sky-400">{inc.incident_code}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${severityClasses(inc.severity)}`}>
                        {inc.severity}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-200 mt-1 truncate">{inc.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {inc.affected_account || inc.category} • {inc.assigned_officer_name || 'Unassigned'}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${severityClasses(inc.status)}`}>
                    {inc.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Threat Intelligence Feed Strip */}
      <div className="rounded-2xl bg-[#0d1424] border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 font-semibold text-[11px]">
            {t('socThreatIntelBadge')}
          </span>
          {overview.threatIntelFeed.length === 0 ? (
            <span className="text-slate-400">
              {t('socNoThreatIntel')}
            </span>
          ) : (
            <span className="text-slate-300">
              {overview.threatIntelFeed
                .slice(0, 3)
                .map((ti) => `${ti.indicator} (${ti.provider}, conf ${ti.confidence_score}%)`)
                .join('  •  ')}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onNavigate('threat-intel')}
          className="text-sky-400 hover:underline font-semibold"
        >
          {t('socManageIndicators')}
        </button>
      </div>
    </div>
  );
}
