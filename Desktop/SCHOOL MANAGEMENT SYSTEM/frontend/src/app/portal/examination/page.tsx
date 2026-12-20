'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface ExamPortalData {
  examinations: Array<{ id: string; title: string; exam_type: string; grade_name: string; subject_name: string; ethiopian_date: string; scheduled_date: string; status: string; marks_submitted_pct: string }>;
  roomAllocations: Array<{ id: string; exam_title: string; section_name: string; room_code: string; exam_date: string; session_slot: string; invigilator_name: string; seat_capacity: number }>;
  reportCards: Array<{ id: string; student_code: string; student_name: string; section_name: string; avg_score: string; letter_grade: string; rank_in_section: number | null; status: string }>;
  sections: Array<{ id: string; name: string }>;
  teachers: Array<{ id: string; full_name: string }>;
}

export default function ExaminationPortalPage() {
  const { hasPermission, calendarMode, language } = usePortal();
  const { t } = useTranslation('academic');
  const canManageRooms = hasPermission('exams.rooms.manage');

  const [data, setData] = useState<ExamPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [examinationId, setExaminationId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [roomCode, setRoomCode] = useState('HALL-B1');
  const [examDate, setExamDate] = useState(new Date().toISOString().slice(0, 10));
  const [sessionSlot, setSessionSlot] = useState<'MORNING_0830' | 'AFTERNOON_1330'>('MORNING_0830');
  const [invigilatorTeacherId, setInvigilatorTeacherId] = useState('');
  const [seatCapacity, setSeatCapacity] = useState(40);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ExamPortalData>('/exams/portal');
      setData(res);
      if (res.examinations[0] && !examinationId) setExaminationId(res.examinations[0].id);
      if (res.sections[0] && !sectionId) setSectionId(res.sections[0].id);
      if (res.teachers[0] && !invigilatorTeacherId) setInvigilatorTeacherId(res.teachers[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [examinationId, sectionId, invigilatorTeacherId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const allocateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/exams/rooms', {
        method: 'POST',
        body: JSON.stringify({
          examinationId,
          sectionId,
          roomCode,
          examDate,
          sessionSlot,
          invigilatorTeacherId,
          seatCapacity: Number(seatCapacity),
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
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.examination')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('operations:examPortalSubtitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2.5 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManageRooms && (
              <form onSubmit={allocateRoom} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('operations:examAllocateTitle')}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <select value={examinationId} onChange={(e) => setExaminationId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.examinations.map((ex) => <option key={ex.id} value={ex.id}>{ex.title}</option>)}
                  </select>
                  <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <input type="text" required value={roomCode} onChange={(e) => setRoomCode(e.target.value)} placeholder="HALL-B1" className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <select value={invigilatorTeacherId} onChange={(e) => setInvigilatorTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
                  </select>
                  <div className="flex gap-2">
                    <select value={sessionSlot} onChange={(e) => setSessionSlot(e.target.value as typeof sessionSlot)} className="rounded-xl border border-slate-200 px-2 py-2">
                      <option value="MORNING_0830">{t('operations:examMorning')}</option>
                      <option value="AFTERNOON_1330">{t('operations:examAfternoon')}</option>
                    </select>
                    <input type="number" min={10} max={120} value={seatCapacity} onChange={(e) => setSeatCapacity(Number(e.target.value))} className="w-16 rounded-xl border border-slate-200 px-2 py-2" />
                    <button type="submit" className="rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('common:save')}</button>
                  </div>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 overflow-x-auto">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('operations:examHallScheduleTitle')}</h2>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">{t('operations:examHallCol')}</th>
                      <th className="py-2 pr-3">{t('section')}</th>
                      <th className="py-2 pr-3">{t('operations:examInvigilatorCol')}</th>
                      <th className="py-2">{t('operations:examSlotCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.roomAllocations.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 font-mono font-semibold text-indigo-700">{r.room_code}</td>
                        <td className="py-2 pr-3">{r.section_name} ({r.seat_capacity} {t('operations:examSeatsSuffix')})</td>
                        <td className="py-2 pr-3">{r.invigilator_name}</td>
                        <td className="py-2">{formatSchoolDate(r.exam_date, calendarMode, language)} • {r.session_slot}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="executive-card p-6 overflow-x-auto">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('operations:examReportCardsTitle')}</h2>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">{t('fullName')}</th>
                      <th className="py-2 pr-3">{t('section')}</th>
                      <th className="py-2 pr-3">{t('operations:examAvgGradeCol')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.reportCards.slice(0, 12).map((rc) => (
                      <tr key={rc.id}>
                        <td className="py-2 pr-3 font-semibold">{rc.student_name}</td>
                        <td className="py-2 pr-3">{rc.section_name}</td>
                        <td className="py-2 pr-3">{rc.avg_score}% ({rc.letter_grade})</td>
                        <td className="py-2"><StatusBadge status={rc.status} /></td>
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
