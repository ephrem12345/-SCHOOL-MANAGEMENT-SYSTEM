'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface AcademicAffairsData {
  lessonPlans: Array<{ id: string; teacher_name: string; section_name: string; subject_name: string; unit_title: string; lesson_topic: string; ethiopian_week: string; status: string; review_comment: string | null }>;
  substitutions: Array<{ id: string; absent_teacher_name: string; substitute_teacher_name: string; section_name: string; subject_name: string; ethiopian_date: string; period_number: number; status: string }>;
  subjects: Array<{ id: string; code: string; name: string; grade_level: number; department_name: string; avg_score: string; continuous_assessment_progress: string }>;
  teachers: Array<{ id: string; full_name: string; employee_code: string }>;
  sections: Array<{ id: string; name: string; grade_name: string }>;
}

export default function AcademicAffairsPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('academic');
  const canManage = hasPermission('academics.curriculum.manage');
  const [data, setData] = useState<AcademicAffairsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [absentTeacherId, setAbsentTeacherId] = useState('');
  const [substituteTeacherId, setSubstituteTeacherId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [dutyDate, setDutyDate] = useState(new Date().toISOString().slice(0, 10));
  const [periodNumber, setPeriodNumber] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<AcademicAffairsData>('/academic-affairs/overview');
      setData(res);
      if (res.teachers[0] && !absentTeacherId) setAbsentTeacherId(res.teachers[0].id);
      if (res.teachers[1] && !substituteTeacherId) setSubstituteTeacherId(res.teachers[1].id);
      if (res.sections[0] && !sectionId) setSectionId(res.sections[0].id);
      if (res.subjects[0] && !subjectId) setSubjectId(res.subjects[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [absentTeacherId, substituteTeacherId, sectionId, subjectId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const decideLessonPlan = async (id: string, decision: 'APPROVED' | 'RETURNED') => {
    setNotice('');
    setError('');
    try {
      await apiFetch(`/academic-affairs/lesson-plans/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          comment: decision === 'APPROVED' ? 'Approved for instruction.' : 'Please attach formative quiz rubric and resubmit.',
        }),
      });
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const assignSubstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/academic-affairs/substitutions', {
        method: 'POST',
        body: JSON.stringify({
          absentTeacherId,
          substituteTeacherId,
          sectionId,
          subjectId,
          dutyDate,
          periodNumber: Number(periodNumber),
        }),
      });
      setNotice(t('common:createdSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors:CONFLICT'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.academic-affairs')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('operations:aaSubtitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2.5 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <div className="executive-card p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900">{t('operations:aaLessonQueueTitle')}</h2>
              {data.lessonPlans.length === 0 ? <EmptyState message={t('operations:aaNoLessonPlans')} /> : (
                <div className="space-y-2.5 text-xs">
                  {data.lessonPlans.map((lp) => (
                    <div key={lp.id} className="rounded-xl border border-slate-100 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{lp.unit_title} — {lp.lesson_topic}</span>
                          <StatusBadge status={lp.status} />
                        </div>
                        <div className="text-slate-500 mt-0.5">{lp.teacher_name} • {lp.section_name} • {lp.subject_name} • {lp.ethiopian_week}</div>
                      </div>
                      {canManage && lp.status === 'SUBMITTED' && (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => decideLessonPlan(lp.id, 'APPROVED')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700">{t('common:approve')}</button>
                          <button type="button" onClick={() => decideLessonPlan(lp.id, 'RETURNED')} className="px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 font-semibold hover:bg-amber-200">{t('operations:aaReturnBtn')}</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canManage && (
              <form onSubmit={assignSubstitution} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('operations:aaAssignSubTitle')}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <select value={absentTeacherId} onChange={(e) => setAbsentTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs">
                    {data.teachers.map((tr) => <option key={tr.id} value={tr.id}>{t('operations:aaAbsentPrefix')} {tr.full_name}</option>)}
                  </select>
                  <select value={substituteTeacherId} onChange={(e) => setSubstituteTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs">
                    {data.teachers.map((tr) => <option key={tr.id} value={tr.id}>{t('operations:aaSubPrefix')} {tr.full_name}</option>)}
                  </select>
                  <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs">
                    {data.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs">
                    {data.subjects.map((sub) => <option key={sub.id} value={sub.id}>{sub.name} (G{sub.grade_level})</option>)}
                  </select>
                  <input type="date" value={dutyDate} onChange={(e) => setDutyDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                  <div className="flex gap-2">
                    <input type="number" min={1} max={8} value={periodNumber} onChange={(e) => setPeriodNumber(Number(e.target.value))} className="w-16 rounded-xl border border-slate-200 px-2 py-2 text-xs" />
                    <button type="submit" className="flex-1 rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('operations:aaAssignBtn')}</button>
                  </div>
                </div>
                {data.substitutions.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-1.5">
                    {data.substitutions.map((s) => (
                      <div key={s.id} className="flex justify-between items-center rounded-lg bg-slate-50 px-3 py-2">
                        <span><strong>{s.ethiopian_date}</strong> (P{s.period_number}) • {s.section_name} {s.subject_name}: {s.substitute_teacher_name} covering {s.absent_teacher_name}</span>
                        <StatusBadge status={s.status} />
                      </div>
                    ))}
                  </div>
                )}
              </form>
            )}

            <WorkflowInboxPanel defaultWorkflowType="DEPT_HEAD_TO_DIRECTOR" workflowLabel={t('operations:aaEscalateDirector')} />
          </div>
        )}
      </div>
    </PortalShell>
  );
}
