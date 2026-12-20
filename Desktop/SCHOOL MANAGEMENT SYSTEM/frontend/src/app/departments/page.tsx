'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface DeptRow {
  id: string;
  code: string;
  name: string;
  head_name: string;
  staff_count: number;
  performance_score: string;
  budget_allocated_etb: string;
  budget_utilized_etb: string;
  status: string;
  summary: string;
}

export default function DepartmentsPage() {
  const { t } = useTranslation('navigation');
  const [departments, setDepartments] = useState<DeptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ departments: DeptRow[] }>('/director/departments');
      setDepartments(res.departments);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load departments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('nav.departments')}</h1>
          <p className="text-xs text-slate-500 mt-1">
            {t('common:brandFull')}
          </p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {departments.map((d) => {
              const alloc = Number(d.budget_allocated_etb);
              const util = Number(d.budget_utilized_etb);
              const utilPct = alloc > 0 ? Math.round((util / alloc) * 100) : 0;
              return (
                <div key={d.id} className="executive-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{d.name}</h3>
                      <p className="text-xs text-slate-500">{t('common:departmentLabel')}: {d.head_name}</p>
                    </div>
                    <StatusBadge status={d.status} />
                  </div>
                  <p className="text-xs text-slate-600">{d.summary}</p>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div>
                      <div className="text-slate-400">{t('academic:academicPerformance')}</div>
                      <div className="font-bold text-indigo-600">{d.performance_score}%</div>
                    </div>
                    <div>
                      <div className="text-slate-400">{t('nav.staff')}</div>
                      <div className="font-bold text-slate-900">{d.staff_count}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">{t('operations:utilizedBudget')}</div>
                      <div className="font-bold text-slate-900">{utilPct}%</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
