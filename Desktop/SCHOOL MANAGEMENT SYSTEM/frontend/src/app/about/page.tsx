'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Award, MapPin, ShieldCheck } from 'lucide-react';
import { PublicLayout } from '@/components/PublicLayout';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface AboutData {
  school: {
    code: string;
    name: string;
    region: string;
    zone: string;
    woreda: string;
    motto: string;
    mission: string;
    vision: string;
    address: string;
    phone: string;
    email: string;
    established_year: number;
    principal_name: string;
    academicYear: string;
  };
  departments: Array<{ code: string; name: string; head_name: string }>;
}

export default function AboutSchoolPage() {
  const { t } = useTranslation('public');
  const [data, setData] = useState<AboutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        setData(await apiFetch<AboutData>('/public/school-info'));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, [t]);

  return (
    <PublicLayout>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} />}
        {!loading && data && (
          <>
            <div className="executive-card p-8 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-mono font-semibold text-indigo-600">
                    {data.school.code} • {t('aboutEstablished')}: {data.school.established_year}
                  </span>
                  <h1 className="text-3xl font-bold text-slate-900 mt-1">{t('aboutTitle')}</h1>
                </div>
                <Link href="/apply" className="rounded-xl bg-indigo-600 text-white text-xs font-semibold px-4 py-2.5 hover:bg-indigo-700">
                  {t('ctaApply')}
                </Link>
              </div>
              <p className="text-sm font-medium text-indigo-700">
                {t('aboutMotto')}: “{data.school.motto}”
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-100 text-sm">
                <div className="space-y-1.5">
                  <h2 className="font-bold text-slate-900 flex items-center gap-2">
                    <Award className="w-4 h-4 text-indigo-600" /> {t('aboutMission')}
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">{data.school.mission}</p>
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-bold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" /> {t('aboutVision')}
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">{data.school.vision}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span><strong>{t('aboutLocation')}:</strong> {data.school.address}</span>
                </div>
                <div><strong>{t('aboutPrincipal')}:</strong> {data.school.principal_name}</div>
                <div><strong>{t('auth:publicContact')}:</strong> {data.school.phone} • {data.school.email}</div>
              </div>
            </div>

            <div className="executive-card p-6 space-y-4">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="w-5 h-5 text-indigo-600" /> {t('departmentsTitle')} ({data.departments.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.departments.map((d) => (
                  <div key={d.code} className="rounded-xl border border-slate-100 bg-slate-50 p-4 text-xs">
                    <div className="font-bold text-slate-900">{d.name}</div>
                    <div className="text-slate-500 mt-1">{t('common:departmentLabel')}: {d.head_name}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </PublicLayout>
  );
}
