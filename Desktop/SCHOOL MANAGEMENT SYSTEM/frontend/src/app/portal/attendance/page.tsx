'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface AttendanceCmdData {
  date: string;
  ethiopianDate: string;
  staffDirectory: Array<{ id: string; employee_code: string; full_name: string; staff_category: string }>;
  staffAttendance: Array<{ id: string; staff_id: string; full_name: string; status: string }>;
  chronicAbsenceStudents: Array<{ id: string; student_code: string; full_name: string; section_name: string; attendance_rate: string }>;
  unmarkedSections: Array<{ id: string; name: string; grade_name: string; enrolled_count: number }>;
  absentReasons: Array<{ code: string; label: string; excused_default: boolean }>;
}

export default function AttendanceCommandPortalPage() {
  const { hasPermission, calendarMode, language } = usePortal();
  const { t } = useTranslation('operations');
  const canMarkStaff = hasPermission('attendance.staff.manage');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<AttendanceCmdData | null>(null);
  const [staffStatusMap, setStaffStatusMap] = useState<Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'ON_LEAVE'>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<AttendanceCmdData>(`/attendance/command?date=${date}`);
      setData(res);
      const map: Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'ON_LEAVE'> = {};
      for (const s of res.staffDirectory) {
        const existing = res.staffAttendance.find((r) => r.staff_id === s.id);
        map[s.id] = (existing?.status as 'PRESENT' | 'ABSENT' | 'LATE' | 'ON_LEAVE') || 'PRESENT';
      }
      setStaffStatusMap(map);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load attendance portal.');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);

  const submitStaffAttendance = async () => {
    if (!data) return;
    setNotice('');
    setError('');
    try {
      const entries = data.staffDirectory.map((s) => ({
        staffId: s.id,
        status: staffStatusMap[s.id] || 'PRESENT',
        remarks: '',
      }));
      await apiFetch('/attendance/staff', {
        method: 'POST',
        body: JSON.stringify({ attendanceDate: date, entries }),
      });
      setNotice(`Recorded daily attendance for ${entries.length} faculty and staff.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save staff attendance.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.attendance')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {data ? `${formatSchoolDate(data.date, calendarMode, language)} (${data.ethiopianDate})` : t('attSubtitle')}
            </p>
          </div>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs" />
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2.5 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('attMissingRollCall')} ({data.unmarkedSections.length})</h2>
                {data.unmarkedSections.length === 0 ? <EmptyState message={t('attAllSectionsSubmitted')} /> : (
                  <div className="flex flex-wrap gap-2">
                    {data.unmarkedSections.map((sec) => (
                      <span key={sec.id} className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                        {sec.name} ({sec.enrolled_count})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('attChronicWatchlist')}</h2>
                <div className="space-y-2 text-xs max-h-48 overflow-y-auto">
                  {data.chronicAbsenceStudents.map((st) => (
                    <div key={st.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                      <span><strong>{st.full_name}</strong> ({st.section_name})</span>
                      <StatusBadge status={`${st.attendance_rate}%`} />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="executive-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">{t('attStaffSheetTitle')}</h2>
                {canMarkStaff && (
                  <button type="button" onClick={submitStaffAttendance} className="rounded-xl bg-indigo-600 text-white px-4 py-2 text-xs font-semibold hover:bg-indigo-700">
                    {t('attSaveStaffBtn')}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {data.staffDirectory.map((st) => (
                  <div key={st.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{st.full_name}</div>
                      <div className="text-[11px] text-slate-500">{st.employee_code}</div>
                    </div>
                    <select
                      disabled={!canMarkStaff}
                      value={staffStatusMap[st.id] || 'PRESENT'}
                      onChange={(e) => setStaffStatusMap((prev) => ({ ...prev, [st.id]: e.target.value as 'PRESENT' | 'ABSENT' | 'LATE' | 'ON_LEAVE' }))}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                    >
                      <option value="PRESENT">{t('academic:markPresent')}</option>
                      <option value="LATE">{t('academic:markLate')}</option>
                      <option value="ON_LEAVE">{t('attOnLeave')}</option>
                      <option value="ABSENT">{t('academic:markAbsent')}</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
