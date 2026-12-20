'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FileDown, FileSpreadsheet } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface ReportSummary {
  period: string;
  category: string;
  generatedAt: { ethiopian: string; gregorian: string; timeAddis: string };
  grades: Array<{ name: string; stream: string; avg_score: string; target_pass_rate: string }>;
  departments: Array<{
    code: string;
    name: string;
    head_name: string;
    staff_count: number;
    performance_score: string;
    budget_allocated_etb: string;
    budget_utilized_etb: string;
  }>;
  studentBreakdown: Array<{
    enrollment_status: string;
    count: number;
    avg_gpa: string;
    avg_att: string;
  }>;
}

export default function ReportsAnalyticsPage() {
  const { language, calendarMode, requestStepUp } = usePortal();
  const { t } = useTranslation('navigation');

  const [period, setPeriod] = useState('TERM');
  const [category, setCategory] = useState('SCHOOL_PERFORMANCE');
  const [data, setData] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exportErr, setExportErr] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ReportSummary>(
        `/reports/summary?period=${period}&category=${category}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, [period, category]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleExport = async (format: 'pdf' | 'xlsx') => {
    setExportErr('');
    try {
      const { blob, filename } = await apiDownloadBlob(
        `/reports/export?format=${format}&category=${category}`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
        requestStepUp(() => handleExport(format));
      } else {
        setExportErr(err instanceof ApiError ? err.message : 'Export failed.');
      }
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('nav.reports')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('common:brandFull')} • {t('common:exportPdf')} / {t('common:exportXlsx')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="DAILY">Daily Report</option>
              <option value="WEEKLY">Weekly Report</option>
              <option value="MONTHLY">Monthly Report</option>
              <option value="TERM">Term Report</option>
              <option value="ANNUAL">Annual Report</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="SCHOOL_PERFORMANCE">School Performance</option>
              <option value="ACADEMIC">Academic</option>
              <option value="ATTENDANCE">Attendance</option>
              <option value="FINANCE">Financial</option>
              <option value="HR">Human Resources</option>
              <option value="QUALITY_ASSURANCE">Quality Assurance</option>
            </select>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
            >
              <FileDown className="w-4 h-4" /> {t('common:exportPdf')}
            </button>
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              <FileSpreadsheet className="w-4 h-4" /> {t('common:exportXlsx')}
            </button>
          </div>
        </div>

        {exportErr && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 px-4 py-2.5 rounded-xl">
            {exportErr}
          </div>
        )}

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={loadReport} />}

        {!loading && data && (
          <div className="space-y-6">
            <div className="executive-card p-6">
              <div className="flex flex-wrap justify-between items-center mb-4">
                <h2 className="text-base font-bold text-slate-900">
                  {t('academic:totalStudents')}
                </h2>
                <span className="text-xs text-slate-500">
                  {formatSchoolDate(new Date(), calendarMode, language)} ({data.generatedAt.timeAddis})
                </span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                {data.studentBreakdown.map((s) => (
                  <div key={s.enrollment_status} className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
                    <StatusBadge status={s.enrollment_status} />
                    <div className="text-xl font-bold text-slate-900 mt-2">{s.count}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {t('academic:gpa')} {s.avg_gpa}% • {t('academic:attendancePct')} {s.avg_att}%
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">
                {t('academic:deptScorecard')}
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('common:departmentLabel')}</th>
                      <th className="py-2 pr-4">{t('academic:fullName')}</th>
                      <th className="py-2 pr-4">{t('academic:totalStaff')}</th>
                      <th className="py-2 pr-4">{t('academic:academicPerformance')}</th>
                      <th className="py-2 pr-4">{t('operations:allocatedBudget')}</th>
                      <th className="py-2">{t('operations:utilizedBudget')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.departments.map((d) => (
                      <tr key={d.code}>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">{d.name}</td>
                        <td className="py-2.5 pr-4 text-slate-600">{d.head_name}</td>
                        <td className="py-2.5 pr-4">{d.staff_count}</td>
                        <td className="py-2.5 pr-4 font-semibold text-indigo-600">
                          {d.performance_score}%
                        </td>
                        <td className="py-2.5 pr-4">
                          {formatEtbCurrency(d.budget_allocated_etb, language)}
                        </td>
                        <td className="py-2.5 font-medium">
                          {formatEtbCurrency(d.budget_utilized_etb, language)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
