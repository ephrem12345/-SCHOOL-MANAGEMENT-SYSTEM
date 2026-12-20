'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface AcademicsData {
  grades: Array<{ id: string; name: string; stream: string; sections_count: number; target_pass_rate: string; avg_score: string }>;
  subjects: Array<{ id: string; code: string; name: string; department_name: string; grade_level: number; pass_rate: string; avg_score: string; continuous_assessment_progress: string }>;
  atRiskStudents: Array<{ id: string; student_code: string; full_name: string; grade_name: string; section_name: string; gpa_avg: string; attendance_rate: string; at_academic_risk: boolean; support_required: boolean }>;
  teacherWorkload: Array<{ id: string; employee_code: string; full_name: string; department_name: string; weekly_periods: number; max_weekly_periods: number; performance_rating: string }>;
}

function pct(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, n));
}

function fmtPct(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(1).replace(/\.0$/, '');
}

function workloadStatus(weekly: number, maxWeekly: number): string {
  if (!maxWeekly || maxWeekly <= 0) return 'ACTIVE';
  const ratio = weekly / maxWeekly;
  if (ratio > 1) return 'CRITICAL';
  if (ratio >= 0.9) return 'ATTENTION';
  return 'ON_TRACK';
}

export default function AcademicsPage() {
  const [data, setData] = useState<AcademicsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<AcademicsData>('/director/academics'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load academic reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { t } = useTranslation('academic');
  const grades = data?.grades ?? [];
  const subjects = data?.subjects ?? [];
  const atRiskStudents = data?.atRiskStudents ?? [];
  const teacherWorkload = data?.teacherWorkload ?? [];

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:nav.academics')}</h1>
          <p className="text-xs text-slate-500 mt-1">
            {t('grades912')} • {t('academicPerformance')}
          </p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && !error && data && (
          <div className="space-y-6">
            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">{t('grades912')}</h2>
              {grades.length === 0 ? (
                <EmptyState />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {grades.map((g) => (
                    <div key={g.id} className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{g.name}</div>
                          <div className="text-[11px] text-slate-500">{g.stream} • {g.sections_count} {t('section')}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-bold text-indigo-700">{fmtPct(g.avg_score)}%</div>
                          <div className="text-[11px] text-slate-500">{t('gpa')}</div>
                        </div>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
                          style={{ width: `${pct(g.avg_score)}%` }}
                        />
                      </div>
                      <div className="mt-2 text-[11px] text-slate-500">
                        {t('examPerformance')}: <span className="font-semibold text-slate-700">{fmtPct(g.target_pass_rate)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">{t('subject')}</h2>
              {subjects.length === 0 ? (
                <EmptyState />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-2 pr-4">{t('subject')}</th>
                        <th className="py-2 pr-4">{t('common:departmentLabel')}</th>
                        <th className="py-2 pr-4">{t('gpa')}</th>
                        <th className="py-2 pr-4">{t('examPerformance')}</th>
                        <th className="py-2">{t('assessmentScore')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {subjects.slice(0, 14).map((s) => {
                        const ca = pct(s.continuous_assessment_progress);
                        return (
                          <tr key={s.id}>
                            <td className="py-2.5 pr-4 font-semibold text-slate-900">
                              {s.name}
                              <span className="ml-2 text-[11px] font-normal text-slate-400">G{s.grade_level}</span>
                            </td>
                            <td className="py-2.5 pr-4 text-slate-600">{s.department_name}</td>
                            <td className="py-2.5 pr-4">{fmtPct(s.avg_score)}%</td>
                            <td className="py-2.5 pr-4 font-semibold text-emerald-700">{fmtPct(s.pass_rate)}%</td>
                            <td className="py-2.5">
                              <div className="flex items-center gap-2">
                                <div className="w-24 h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div className="h-full bg-indigo-600" style={{ width: `${ca}%` }} />
                                </div>
                                <span>{fmtPct(ca)}%</span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-4">{t('earlyWarningTitle')}</h2>
                {atRiskStudents.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="space-y-2.5">
                    {atRiskStudents.slice(0, 8).map((st) => (
                      <div key={st.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{st.full_name}</div>
                          <div className="text-slate-500">{st.student_code} • {st.section_name}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold text-rose-600">{t('gpa')} {fmtPct(st.gpa_avg)}%</div>
                          <div className="text-[11px] text-slate-500">{t('attendancePct')} {fmtPct(st.attendance_rate)}%</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-4">{t('navigation:nav.teachers')}</h2>
                {teacherWorkload.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="space-y-2.5">
                    {teacherWorkload.slice(0, 8).map((tw) => (
                      <div key={tw.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{tw.full_name}</div>
                          <div className="text-slate-500">{tw.department_name}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-800">{tw.weekly_periods}/{tw.max_weekly_periods} periods</span>
                          <StatusBadge status={workloadStatus(Number(tw.weekly_periods), Number(tw.max_weekly_periods))} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
