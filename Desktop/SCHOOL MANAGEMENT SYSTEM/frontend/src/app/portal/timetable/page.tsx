'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface TimetableSlot {
  id: string;
  section_id: string;
  section_name: string;
  grade_name: string;
  subject_name: string;
  subject_code: string;
  teacher_name: string;
  day_of_week: 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI';
  period_number: number;
  ethiopian_time_label: string;
  shift_type: string;
  room_code: string;
}

interface MetaData {
  sections: Array<{ id: string; name: string; grade_name: string }>;
  subjects: Array<{ id: string; code: string; name: string; grade_level: number }>;
  teachers: Array<{ id: string; employee_code: string; full_name: string }>;
}

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;

export default function TimetablePortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('academic');
  const canManage = hasPermission('academics.timetable.manage');

  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [meta, setMeta] = useState<MetaData | null>(null);
  const [sectionFilter, setSectionFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create form state
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [dayOfWeek, setDayOfWeek] = useState<'MON' | 'TUE' | 'WED' | 'THU' | 'FRI'>('MON');
  const [periodNumber, setPeriodNumber] = useState('4');
  const [shiftType, setShiftType] = useState<'REGULAR_FULL_DAY' | 'MORNING_HALF_DAY' | 'AFTERNOON_HALF_DAY'>('REGULAR_FULL_DAY');
  const [roomCode, setRoomCode] = useState('B1-R204');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = sectionFilter ? `?sectionId=${sectionFilter}` : '';
      const [slotsRes, metaRes] = await Promise.all([
        apiFetch<{ slots: TimetableSlot[] }>(`/academics/timetable${qs}`),
        apiFetch<MetaData>('/academics/meta'),
      ]);
      setSlots(slotsRes.slots);
      setMeta(metaRes);
      if (metaRes.sections[0] && !sectionId) setSectionId(metaRes.sections[0].id);
      if (metaRes.subjects[0] && !subjectId) setSubjectId(metaRes.subjects[0].id);
      if (metaRes.teachers[0] && !teacherId) setTeacherId(metaRes.teachers[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [sectionFilter, t]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/academics/timetable', {
        method: 'POST',
        body: JSON.stringify({
          sectionId,
          subjectId,
          teacherId,
          dayOfWeek,
          periodNumber: Number(periodNumber),
          shiftType,
          roomCode,
        }),
      });
      setNotice(t('common:createdSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors:CONFLICT'));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/academics/timetable/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.timetable')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('operations:timetableSubtitle')}
            </p>
          </div>
          {meta && (
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold"
            >
              <option value="">{t('operations:timetableAllSchedules')}</option>
              {meta.sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.grade_name} • {s.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && canManage && meta && (
          <form onSubmit={handleAddSlot} className="executive-card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="sm:col-span-2 lg:col-span-4 font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-indigo-600" /> {t('operations:timetableAddSlotTitle')}
            </div>
            <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
              {meta.sections.map((s) => <option key={s.id} value={s.id}>{s.grade_name} • {s.name}</option>)}
            </select>
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
              {meta.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
              {meta.teachers.map((tr) => <option key={tr.id} value={tr.id}>{tr.full_name}</option>)}
            </select>
            <div className="flex gap-2">
              <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value as typeof dayOfWeek)} className="rounded-xl border border-slate-200 px-3 py-2">
                {DAYS.map((d) => <option key={d} value={d}>{t(`operations:day${d}`)}</option>)}
              </select>
              <select value={periodNumber} onChange={(e) => setPeriodNumber(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => <option key={p} value={String(p)}>{t('operations:timetablePeriodPrefix')} {p}</option>)}
              </select>
            </div>
            <select value={shiftType} onChange={(e) => setShiftType(e.target.value as typeof shiftType)} className="rounded-xl border border-slate-200 px-3 py-2">
              <option value="REGULAR_FULL_DAY">{t('operations:timetableFullDay')}</option>
              <option value="MORNING_HALF_DAY">{t('operations:timetableMorningShift')}</option>
              <option value="AFTERNOON_HALF_DAY">{t('operations:timetableAfternoonShift')}</option>
            </select>
            <input type="text" required value={roomCode} onChange={(e) => setRoomCode(e.target.value)} placeholder={t('operations:timetableRoomPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2 font-mono" />
            <button type="submit" className="sm:col-span-2 rounded-xl bg-indigo-600 text-white font-semibold py-2 hover:bg-indigo-700">
              {t('operations:timetableValidateAddBtn')}
            </button>
          </form>
        )}

        {!loading && (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            {DAYS.map((day) => {
              const daySlots = slots.filter((s) => s.day_of_week === day);
              return (
                <div key={day} className="executive-card p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-sm font-bold text-indigo-700 flex items-center gap-1.5">
                      <CalendarDays className="w-4 h-4" /> {t(`operations:day${day}`)}
                    </span>
                    <span className="text-[11px] text-slate-500">{daySlots.length} {t('operations:timetablePeriodsCountSuffix')}</span>
                  </div>
                  {daySlots.length === 0 ? (
                    <EmptyState message={t('operations:timetableNoPeriods')} />
                  ) : (
                    <div className="space-y-2">
                      {daySlots.map((sl) => (
                        <div key={sl.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                          <div className="flex justify-between font-bold text-slate-900">
                            <span>P{sl.period_number} • {sl.section_name}</span>
                            {canManage && (
                              <button type="button" onClick={() => handleDelete(sl.id)} className="text-slate-400 hover:text-rose-600">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="font-semibold text-indigo-700">{sl.subject_name}</div>
                          <div className="text-slate-600">{sl.teacher_name}</div>
                          <div className="text-[11px] text-slate-500">{sl.ethiopian_time_label} • {sl.room_code}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
