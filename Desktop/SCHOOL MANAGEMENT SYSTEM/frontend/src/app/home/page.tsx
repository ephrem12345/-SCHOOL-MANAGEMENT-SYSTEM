'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { GraduationCap, Users, Building2, ArrowRight, Megaphone, Calendar, BookOpen } from 'lucide-react';
import { PublicLayout } from '@/components/PublicLayout';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { usePortal } from '@/components/PortalContext';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface PublicInfo {
  school: {
    code: string;
    name: string;
    region: string;
    zone: string;
    woreda: string;
    motto: string;
    academicYear: string;
    admissionsOpenFor: string;
    ethiopianDateToday: string;
    stats: { students: string; teachers: string; sections: string; departments: string };
  };
  grades: Array<{ id: string; level: number; name: string; stream: string; sections_count: number }>;
  announcements: Array<{ id: string; title: string; body: string; priority: string; published_at: string | null }>;
}

export default function PublicHomePage() {
  const { language, calendarMode } = usePortal();
  const { t } = useTranslation('public');
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        setInfo(await apiFetch<PublicInfo>(`/public/school-info?lang=${encodeURIComponent(language)}`));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, [language, t]);

  return (
    <PublicLayout>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-10">
        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} />}
        {!loading && info && (
          <>
            <section className="rounded-3xl sidebar-gradient text-white p-8 sm:p-12 shadow-xl">
              <div className="flex flex-wrap items-center gap-2 text-xs text-indigo-200 font-semibold mb-3">
                <Calendar className="w-4 h-4" />
                <span>{formatSchoolDate(new Date(), calendarMode, language)}</span>
                <span>•</span>
                <span>{t('common:academicYearLabel')}: {info.school.academicYear}</span>
                <span>•</span>
                <span>{info.school.code}</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight max-w-3xl">
                {t('heroTitle')}
              </h1>
              <p className="mt-3 text-sm sm:text-base text-slate-200 max-w-2xl">
                {t('heroSubtitle')}
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href="/apply"
                  className="inline-flex items-center gap-2 rounded-xl bg-white text-indigo-700 px-5 py-2.5 text-sm font-bold hover:bg-indigo-50 transition"
                >
                  {t('ctaApply')} <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-500/30 border border-indigo-300/40 text-white px-5 py-2.5 text-sm font-semibold hover:bg-indigo-500/50 transition"
                >
                  {t('ctaPortalLogin')}
                </Link>
                <Link
                  href="/about"
                  className="inline-flex items-center gap-2 rounded-xl bg-white/10 text-slate-100 px-4 py-2.5 text-sm font-medium hover:bg-white/20 transition"
                >
                  {t('ctaAbout')}
                </Link>
              </div>
            </section>

            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="executive-card p-5">
                <GraduationCap className="w-5 h-5 text-indigo-600 mb-2" />
                <div className="text-2xl font-bold text-slate-900">{info.school.stats.students}</div>
                <div className="text-xs text-slate-500">{t('statsStudents')}</div>
              </div>
              <div className="executive-card p-5">
                <Users className="w-5 h-5 text-emerald-600 mb-2" />
                <div className="text-2xl font-bold text-slate-900">{info.school.stats.teachers}</div>
                <div className="text-xs text-slate-500">{t('statsTeachers')}</div>
              </div>
              <div className="executive-card p-5">
                <BookOpen className="w-5 h-5 text-violet-600 mb-2" />
                <div className="text-2xl font-bold text-slate-900">{info.school.stats.sections}</div>
                <div className="text-xs text-slate-500">{t('statsSections')}</div>
              </div>
              <div className="executive-card p-5">
                <Building2 className="w-5 h-5 text-amber-600 mb-2" />
                <div className="text-2xl font-bold text-slate-900">{info.school.stats.departments}</div>
                <div className="text-xs text-slate-500">{t('statsDepartments')}</div>
              </div>
            </section>

            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-4">
                <h2 className="text-lg font-bold text-slate-900">{t('gradesOfferedTitle')}</h2>
                <div className="space-y-2.5">
                  {info.grades.map((g) => (
                    <div key={g.id} className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-100 px-4 py-3 text-xs">
                      <div>
                        <div className="font-bold text-slate-900">{g.name}</div>
                        <div className="text-slate-500">{g.stream.replace(/_/g, ' ')}</div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                        {g.sections_count} {t('academic:section')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-indigo-600" /> {t('announcementsTitle')}
                  </h2>
                  <Link href="/contact" className="text-xs font-semibold text-indigo-600 hover:underline">
                    {t('ctaContact')} →
                  </Link>
                </div>
                <div className="space-y-3">
                  {info.announcements.map((a) => (
                    <div key={a.id} className="rounded-xl bg-slate-50 border border-slate-100 p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{a.title}</span>
                        <StatusBadge status={a.priority} />
                      </div>
                      <p className="text-slate-600 leading-relaxed">{a.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </PublicLayout>
  );
}
