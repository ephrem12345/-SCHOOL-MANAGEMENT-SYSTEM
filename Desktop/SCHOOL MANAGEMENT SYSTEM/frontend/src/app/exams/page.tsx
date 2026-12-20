'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FileDown, CheckCircle2 } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface ExamRow {
  id: string;
  title: string;
  exam_type: string;
  grade_name: string;
  subject_name: string;
  scheduled_date: string;
  ethiopian_date: string;
  status: string;
  marks_submitted_pct: string;
  pending_verification_count: number;
  pass_rate: string | null;
  avg_score: string | null;
}

interface ReportCardRow {
  id: string;
  student_code: string;
  student_name: string;
  grade_name: string;
  section_name: string;
  term: string;
  version_no: number;
  avg_score: string;
  letter_grade: string;
  rank_in_section: number | null;
  status: string;
  verification_code: string;
}

export default function ExamsPage() {
  const { hasPermission } = usePortal();
  const canVerify = hasPermission('academics.grades.verify');

  const [exams, setExams] = useState<ExamRow[]>([]);
  const [sections, setSections] = useState<Array<{ id: string; name: string; grade_name: string }>>([]);
  const [reportCards, setReportCards] = useState<ReportCardRow[]>([]);
  const [genSectionId, setGenSectionId] = useState('');
  const [genTerm, setGenTerm] = useState('Semester 2');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, metaRes, rcRes] = await Promise.all([
        apiFetch<{ examinations: ExamRow[] }>('/director/exams'),
        canVerify ? apiFetch<{ sections: typeof sections }>('/academics/meta').catch(() => ({ sections: [] })) : Promise.resolve({ sections: [] }),
        canVerify ? apiFetch<{ reportCards: ReportCardRow[] }>('/academics/report-cards').catch(() => ({ reportCards: [] })) : Promise.resolve({ reportCards: [] }),
      ]);
      setExams(res.examinations);
      setSections(metaRes.sections);
      setReportCards(rcRes.reportCards);
      if (metaRes.sections[0] && !genSectionId) setGenSectionId(metaRes.sections[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load examinations.');
    } finally {
      setLoading(false);
    }
  }, [canVerify]);

  useEffect(() => {
    load();
  }, [load]);

  const { t } = useTranslation('academic');
  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ generatedCount: number }>('/academics/report-cards/generate', {
        method: 'POST',
        body: JSON.stringify({ sectionId: genSectionId, term: genTerm }),
      });
      setNotice(`Generated ${res.generatedCount} draft report card(s) ready for verification & publishing.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Generation failed.');
    }
  };

  const handlePublish = async (id: string) => {
    try {
      await apiFetch(`/academics/report-cards/${id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ principalComment: 'Verified and approved for official family release.' }),
      });
      setNotice('Official report card published cleanly with immutable version snapshot.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Publication failed.');
    }
  };

  const downloadPdf = async (id: string) => {
    const { blob, filename } = await apiDownloadBlob(`/academics/report-cards/${id}/pdf`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('examScheduleTitle')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('examPerformance')} • {t('publishReportCards')}
            </p>
          </div>
          {hasPermission('dashboard.view') && (
            <Link
              href="/approvals"
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
            >
              {t('navigation:nav.approvals')}
            </Link>
          )}
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && (
          <div className="space-y-6">
            <div className="executive-card p-6">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('navigation:nav.exams')}</th>
                      <th className="py-2 pr-4">{t('common:category')}</th>
                      <th className="py-2 pr-4">{t('gradeLevel')} / {t('subject')}</th>
                      <th className="py-2 pr-4">{t('common:ethiopianDateLabel')}</th>
                      <th className="py-2 pr-4">{t('assessmentScore')}</th>
                      <th className="py-2 pr-4">{t('examPerformance')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exams.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">{ex.title}</td>
                        <td className="py-2.5 pr-4">{ex.exam_type}</td>
                        <td className="py-2.5 pr-4">{ex.grade_name} • {ex.subject_name}</td>
                        <td className="py-2.5 pr-4">{ex.ethiopian_date}</td>
                        <td className="py-2.5 pr-4">{ex.marks_submitted_pct}%</td>
                        <td className="py-2.5 pr-4">{ex.pass_rate ? `${ex.pass_rate}% / ${ex.avg_score}%` : t('common:pending')}</td>
                        <td className="py-2.5"><StatusBadge status={ex.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {canVerify && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{t('publishReportCards')}</h2>
                    <p className="text-xs text-slate-500">{t('navigation:portal.examination')}</p>
                  </div>
                  <form onSubmit={handleGenerate} className="flex flex-wrap gap-2 text-xs">
                    <select value={genSectionId} onChange={(e) => setGenSectionId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                      {sections.map((s) => (
                        <option key={s.id} value={s.id}>{s.grade_name} • {s.name}</option>
                      ))}
                    </select>
                    <input type="text" value={genTerm} onChange={(e) => setGenTerm(e.target.value)} className="w-32 rounded-xl border border-slate-200 px-3 py-2" />
                    <button type="submit" disabled={!genSectionId} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('common:create')}
                    </button>
                  </form>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-2 pr-3">{t('fullName')}</th>
                        <th className="py-2 pr-3">{t('section')}</th>
                        <th className="py-2 pr-3">{t('gpa')} / {t('letterGrade')}</th>
                        <th className="py-2 pr-3">v#</th>
                        <th className="py-2 pr-3">{t('common:status')}</th>
                        <th className="py-2">{t('common:actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reportCards.slice(0, 25).map((rc) => (
                        <tr key={rc.id}>
                          <td className="py-2 pr-3 font-semibold text-slate-900">{rc.student_name} ({rc.student_code})</td>
                          <td className="py-2 pr-3">{rc.section_name} • {rc.term}</td>
                          <td className="py-2 pr-3 font-bold text-indigo-700">{rc.avg_score}% ({rc.letter_grade})</td>
                          <td className="py-2 pr-3 font-mono">v{rc.version_no}</td>
                          <td className="py-2 pr-3"><StatusBadge status={rc.status} /></td>
                          <td className="py-2 flex gap-2">
                            {rc.status !== 'PUBLISHED' && (
                              <button type="button" onClick={() => handlePublish(rc.id)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700">
                                {t('common:published')}
                              </button>
                            )}
                            <button type="button" onClick={() => downloadPdf(rc.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-semibold hover:bg-slate-200">
                              <FileDown className="w-3 h-3" /> PDF
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
