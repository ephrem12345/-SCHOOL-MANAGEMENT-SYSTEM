'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarCheck,
  BookOpenCheck,
  ClipboardEdit,
  AlertTriangle,
  MessageSquare,
  CheckCircle2,
  WifiOff,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface AssignedClass {
  id: string;
  section_id: string;
  section_name: string;
  grade_name: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  is_homeroom: boolean;
  enrolled_count: number;
}

interface RosterStudent {
  student_id: string;
  student_code: string;
  full_name: string;
  gender: string;
  attendance_rate: string;
  marked_status: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' | null;
  remarks: string | null;
}

interface AssessmentRow {
  id: string;
  section_id: string;
  subject_id: string;
  section_name: string;
  subject_name: string;
  title: string;
  assessment_type: string;
  weight_pct: string;
  max_score: string;
  status: string;
  graded_count: number;
}

interface MarkEntryRow {
  student_id: string;
  student_code: string;
  full_name: string;
  score: string | null;
  teacher_comment: string | null;
}

interface TeacherPortalData {
  teacherProfile: { id: string; employee_code: string; full_name: string } | null;
  assignedClasses: AssignedClass[];
  timetable: Array<{
    id: string;
    day_of_week: string;
    period_number: number;
    ethiopian_time_label: string;
    section_name: string;
    subject_name: string;
    room_code: string;
  }>;
  assessments: AssessmentRow[];
  assignments: Array<{
    id: string;
    title: string;
    section_name: string;
    subject_name: string;
    due_date: string;
    max_points: string;
    submission_count: number;
  }>;
  atRiskStudents: Array<{
    id: string;
    student_code: string;
    full_name: string;
    section_name: string;
    gpa_avg: string;
    attendance_rate: string;
    signals: { riskLevel: string; reasons: string[] };
  }>;
  unreadMessagesCount: number;
}

interface LessonPlanRow {
  id: string;
  section_name: string;
  subject_name: string;
  unit_title: string;
  lesson_topic: string;
  ethiopian_week: string;
  objectives: string;
  status: string;
  review_comment: string | null;
}

export default function TeacherPortalPage() {
  const { calendarMode, language } = usePortal();
  const { t } = useTranslation('academic');
  const [tab, setTab] = useState<'attendance' | 'gradebook' | 'assignments' | 'lesson-plans' | 'early-warning'>('attendance');
  const [data, setData] = useState<TeacherPortalData | null>(null);
  const [lessonPlans, setLessonPlans] = useState<LessonPlanRow[]>([]);
  const [lpUnit, setLpUnit] = useState('');
  const [lpTopic, setLpTopic] = useState('');
  const [lpWeek, setLpWeek] = useState('Week 14 (Tahsas)');
  const [lpObjectives, setLpObjectives] = useState('');
  const [lpActivities, setLpActivities] = useState('');
  const [lpHomework, setLpHomework] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Attendance register state
  const [attSectionId, setAttSectionId] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [attDraft, setAttDraft] = useState<Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED'>>({});
  const [attRemarks, setAttRemarks] = useState<Record<string, string>>({});
  const [offlineQueuedCount, setOfflineQueuedCount] = useState(0);

  // Gradebook & marks state
  const [gbClassIdx, setGbClassIdx] = useState(0);
  const [caTitle, setCaTitle] = useState('');
  const [caType, setCaType] = useState<'QUIZ' | 'TEST' | 'ASSIGNMENT' | 'MIDTERM' | 'FINAL' | 'LAB_PRACTICAL'>('QUIZ');
  const [caWeight, setCaWeight] = useState('15');
  const [caMaxScore, setCaMaxScore] = useState('15');
  const [activeAssessment, setActiveAssessment] = useState<AssessmentRow | null>(null);
  const [marksRoster, setMarksRoster] = useState<MarkEntryRow[]>([]);
  const [scoreInputs, setScoreInputs] = useState<Record<string, string>>({});

  // Homework state
  const [hwTitle, setHwTitle] = useState('');
  const [hwInstructions, setHwInstructions] = useState('');
  const [hwDueDate, setHwDueDate] = useState('2026-12-28');
  const [hwPoints, setHwPoints] = useState('20');
  const [selectedAsgId, setSelectedAsgId] = useState<string | null>(null);
  const [submissions, setSubmissions] = useState<Array<{ id: string; student_id: string; student_code: string; full_name: string; submission_text: string; score: string | null; status: string }>>([]);

  // Early Warning & Messaging
  const [msgContacts, setMsgContacts] = useState<Array<{ user_id: string; full_name: string; role_code: string; context: string }>>([]);
  const [messages, setMessages] = useState<Array<{ id: string; sender_name: string; recipient_name: string; subject: string; body: string; created_at: string }>>([]);
  const [msgTo, setMsgTo] = useState('');
  const [msgSubj, setMsgSubj] = useState('');
  const [msgBody, setMsgBody] = useState('');

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [portalRes, msgRes, lpRes] = await Promise.all([
        apiFetch<TeacherPortalData>('/portals/teacher'),
        apiFetch<{ contacts: typeof msgContacts; messages: typeof messages }>('/portals/messages').catch(() => ({
          contacts: [],
          messages: [],
        })),
        apiFetch<{ lessonPlans: LessonPlanRow[] }>('/academics/lesson-plans').catch(() => ({ lessonPlans: [] })),
      ]);
      setData(portalRes);
      setMsgContacts(msgRes.contacts);
      setMessages(msgRes.messages);
      setLessonPlans(lpRes.lessonPlans);
      if (msgRes.contacts[0] && !msgTo) setMsgTo(msgRes.contacts[0].user_id);
      if (portalRes.assignedClasses.length > 0 && !attSectionId) {
        setAttSectionId(portalRes.assignedClasses[0]!.section_id);
      }
      const queued = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
      setOfflineQueuedCount(Array.isArray(queued) ? queued.length : 0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [msgTo, attSectionId, t]);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  const loadRoster = useCallback(async () => {
    if (!attSectionId) return;
    try {
      const res = await apiFetch<{ roster: RosterStudent[] }>(
        `/academics/attendance?sectionId=${attSectionId}&date=${attDate}`
      );
      setRoster(res.roster);
      const initial: Record<string, 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED'> = {};
      const rem: Record<string, string> = {};
      for (const st of res.roster) {
        initial[st.student_id] = st.marked_status ?? 'PRESENT';
        if (st.remarks) rem[st.student_id] = st.remarks;
      }
      setAttDraft(initial);
      setAttRemarks(rem);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  }, [attSectionId, attDate, t]);

  useEffect(() => {
    if (attSectionId) loadRoster();
  }, [attSectionId, attDate, loadRoster]);

  const submitAttendance = async () => {
    if (!attSectionId || roster.length === 0) return;
    setError('');
    setNotice('');
    const payload = {
      sectionId: attSectionId,
      attendanceDate: attDate,
      clientSyncId: `web-${Date.now()}`,
      entries: roster.map((r) => ({
        studentId: r.student_id,
        status: attDraft[r.student_id] || 'PRESENT',
        remarks: attRemarks[r.student_id] || undefined,
      })),
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const q = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
      q.push(payload);
      localStorage.setItem('amhsms_offline_att_queue', JSON.stringify(q));
      setOfflineQueuedCount(q.length);
      setNotice(t('common:updatedSuccess'));
      return;
    }

    try {
      const res = await apiFetch<{ recorded: number; absentNotifications: number }>('/academics/attendance', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setNotice(
        `${t('common:createdSuccess')} (${res.recorded})`
      );
      await loadRoster();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const syncOfflineQueue = async () => {
    const q = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
    if (!Array.isArray(q) || q.length === 0) return;
    try {
      for (const batch of q) {
        await apiFetch('/academics/attendance', { method: 'POST', body: JSON.stringify(batch) });
      }
      localStorage.removeItem('amhsms_offline_att_queue');
      setOfflineQueuedCount(0);
      setNotice(`${t('common:updatedSuccess')} (${q.length})`);
      await loadRoster();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const createAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx];
    if (!cls) return;
    setError('');
    setNotice('');
    try {
      await apiFetch('/academics/gradebook/assessments', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: cls.section_id,
          subjectId: cls.subject_id,
          title: caTitle,
          assessmentType: caType,
          weightPct: Number(caWeight),
          maxScore: Number(caMaxScore),
        }),
      });
      setCaTitle('');
      setNotice(`${t('common:createdSuccess')} (${cls.section_name} • ${cls.subject_name})`);
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const openMarksDrawer = async (assess: AssessmentRow) => {
    setActiveAssessment(assess);
    try {
      const res = await apiFetch<{ marks: MarkEntryRow[] }>(`/academics/gradebook/assessments/${assess.id}/marks`);
      setMarksRoster(res.marks);
      const map: Record<string, string> = {};
      for (const m of res.marks) map[m.student_id] = m.score ?? '';
      setScoreInputs(map);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const saveMarks = async () => {
    if (!activeAssessment) return;
    const entries = marksRoster
      .filter((m) => scoreInputs[m.student_id] !== '' && scoreInputs[m.student_id] !== undefined)
      .map((m) => ({
        studentId: m.student_id,
        score: Number(scoreInputs[m.student_id]),
      }));
    if (entries.length === 0) return;
    try {
      const res = await apiFetch<{ recorded: number }>(`/academics/gradebook/assessments/${activeAssessment.id}/marks`, {
        method: 'POST',
        body: JSON.stringify({ entries }),
      });
      setNotice(`${t('common:createdSuccess')} (${res.recorded})`);
      await loadPortal();
      await openMarksDrawer(activeAssessment);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const createHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx];
    if (!cls) return;
    try {
      await apiFetch('/academics/assignments', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: cls.section_id,
          subjectId: cls.subject_id,
          title: hwTitle,
          instructions: hwInstructions,
          dueDate: hwDueDate,
          maxPoints: Number(hwPoints),
        }),
      });
      setHwTitle('');
      setHwInstructions('');
      setNotice(`${t('common:createdSuccess')} (${cls.section_name})`);
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const loadSubmissions = async (asgId: string) => {
    setSelectedAsgId(asgId);
    try {
      const res = await apiFetch<{ submissions: typeof submissions }>(`/academics/assignments/${asgId}/submissions`);
      setSubmissions(res.submissions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/portals/messages', {
        method: 'POST',
        body: JSON.stringify({ recipientUserId: msgTo, subject: msgSubj, body: msgBody }),
      });
      setMsgSubj('');
      setMsgBody('');
      setNotice(t('common:createdSuccess'));
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleCreateLessonPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx] ?? data?.assignedClasses[0];
    if (!cls) return;
    try {
      await apiFetch('/academics/lesson-plans', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: cls.section_id,
          subjectId: cls.subject_id,
          unitTitle: lpUnit,
          lessonTopic: lpTopic,
          ethiopianWeek: lpWeek,
          objectives: lpObjectives,
          activities: lpActivities,
          homeworkNotes: lpHomework,
          submitNow: true,
        }),
      });
      setLpUnit('');
      setLpTopic('');
      setLpObjectives('');
      setLpActivities('');
      setLpHomework('');
      setNotice(t('common:createdSuccess'));
      await loadPortal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const uniqueSections = Array.from(
    new Map((data?.assignedClasses ?? []).map((c) => [c.section_id, c])).values()
  );

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.teacher')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {data?.teacherProfile
                ? `${data.teacherProfile.full_name} (${data.teacherProfile.employee_code})`
                : t('teaSubtitleDefault')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              ['attendance', t('teaTabAttendance')],
              ['gradebook', t('teaTabGradebook')],
              ['assignments', t('teaTabAssignments')],
              ['lesson-plans', t('teaTabLessonPlans')],
              ['early-warning', `${t('teaTabEarlyWarning')} (${data?.unreadMessagesCount ?? 0})`],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k as typeof tab)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  tab === k ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {offlineQueuedCount > 0 && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-center justify-between">
            <span className="flex items-center gap-2 font-semibold">
              <WifiOff className="w-4 h-4" />
              {offlineQueuedCount} {t('teaOfflineQueuedSuffix')}
            </span>
            <button
              type="button"
              onClick={syncOfflineQueue}
              className="px-3 py-1 rounded-lg bg-amber-600 text-white font-semibold"
            >
              {t('teaSyncNowBtn')}
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={loadPortal} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <>
            {tab === 'attendance' && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={attSectionId}
                      onChange={(e) => setAttSectionId(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                    >
                      {uniqueSections.map((c) => (
                        <option key={c.section_id} value={c.section_id}>
                          {c.grade_name} • {c.section_name} ({c.enrolled_count})
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={attDate}
                      onChange={(e) => setAttDate(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={submitAttendance}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                  >
                    <CalendarCheck className="w-4 h-4" /> {t('teaSubmitRegisterBtn')}
                  </button>
                </div>

                {roster.length === 0 ? (
                  <EmptyState message={t('teaNoRoster')} />
                ) : (
                  <div className="space-y-2">
                    {roster.map((st) => {
                      const current = attDraft[st.student_id] || 'PRESENT';
                      return (
                        <div key={st.student_id} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900">{st.full_name}</div>
                            <div className="text-slate-500">{st.student_code} • {t('attendancePct')}: {st.attendance_rate}%</div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {([
                              ['PRESENT', t('markPresent')],
                              ['ABSENT', t('markAbsent')],
                              ['LATE', t('markLate')],
                              ['EXCUSED', t('markExcused')],
                            ] as const).map(([code, lbl]) => (
                              <button
                                key={code}
                                type="button"
                                onClick={() => setAttDraft((prev) => ({ ...prev, [st.student_id]: code }))}
                                className={`px-2.5 py-1 rounded-lg font-bold transition ${
                                  current === code
                                    ? code === 'ABSENT'
                                      ? 'bg-rose-600 text-white'
                                      : code === 'LATE'
                                        ? 'bg-amber-500 text-white'
                                        : 'bg-emerald-600 text-white'
                                    : 'bg-white border border-slate-200 text-slate-600'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                            <input
                              type="text"
                              placeholder={t('teaRemarkPlaceholder')}
                              value={attRemarks[st.student_id] || ''}
                              onChange={(e) => setAttRemarks((prev) => ({ ...prev, [st.student_id]: e.target.value }))}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 w-36"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'gradebook' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="executive-card p-5 space-y-4">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ClipboardEdit className="w-4 h-4 text-indigo-600" />
                    {t('teaAddAssessmentTitle')}
                  </h2>
                  <form onSubmit={createAssessment} className="space-y-3 text-xs">
                    <select
                      value={gbClassIdx}
                      onChange={(e) => setGbClassIdx(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      {data.assignedClasses.map((c, idx) => (
                        <option key={c.id} value={idx}>
                          {c.section_name} — {c.subject_name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={caTitle}
                      onChange={(e) => setCaTitle(e.target.value)}
                      placeholder={t('teaAssessmentPlaceholder')}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                    <select
                      value={caType}
                      onChange={(e) => setCaType(e.target.value as typeof caType)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      <option value="QUIZ">{t('teaQuiz')}</option>
                      <option value="TEST">{t('teaTest')}</option>
                      <option value="ASSIGNMENT">{t('teaAssignment')}</option>
                      <option value="LAB_PRACTICAL">{t('teaLabPractical')}</option>
                      <option value="MIDTERM">{t('teaMidterm')}</option>
                      <option value="FINAL">{t('teaFinal')}</option>
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] text-slate-500">{t('teaWeightPct')}</label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={caWeight}
                          onChange={(e) => setCaWeight(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-500">{t('teaMaxScore')}</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={caMaxScore}
                          onChange={(e) => setCaMaxScore(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2"
                        />
                      </div>
                    </div>
                    <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('teaCreateCompBtn')}
                    </button>
                  </form>

                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-xs font-bold text-slate-800">{t('teaMyAssessments')}</div>
                    {data.assessments.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => openMarksDrawer(a)}
                        className={`w-full text-left p-3 rounded-xl border text-xs transition ${
                          activeAssessment?.id === a.id
                            ? 'border-indigo-500 bg-indigo-50'
                            : 'border-slate-200 bg-slate-50 hover:bg-white'
                        }`}
                      >
                        <div className="font-bold text-slate-900">{a.title}</div>
                        <div className="text-slate-500">
                          {a.section_name} • {a.subject_name} • {a.weight_pct}% / {a.max_score} ({a.graded_count} {t('teaGradedSuffix')})
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-2 executive-card p-6 space-y-4">
                  {!activeAssessment ? (
                    <EmptyState message={t('teaSelectAssessmentHint')} />
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-base font-bold text-slate-900">{activeAssessment.title}</h2>
                          <p className="text-xs text-slate-500">
                            {activeAssessment.section_name} • {activeAssessment.subject_name} • {t('stuMaxPts')} {activeAssessment.max_score} {t('stuPtsUnit')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={saveMarks}
                          className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                        >
                          {t('teaSaveMarksBtn')}
                        </button>
                      </div>
                      <div className="space-y-2">
                        {marksRoster.map((m) => (
                          <div key={m.student_id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 text-xs">
                            <div>
                              <span className="font-mono text-indigo-700 mr-2">{m.student_code}</span>
                              <strong className="text-slate-900">{m.full_name}</strong>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={Number(activeAssessment.max_score)}
                              step="0.5"
                              value={scoreInputs[m.student_id] ?? ''}
                              onChange={(e) => setScoreInputs((prev) => ({ ...prev, [m.student_id]: e.target.value }))}
                              placeholder={`0 - ${activeAssessment.max_score}`}
                              className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-right"
                            />
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {tab === 'assignments' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={createHomework} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <BookOpenCheck className="w-4 h-4 text-indigo-600" />
                    {t('teaPublishHomeworkTitle')}
                  </h2>
                  <select
                    value={gbClassIdx}
                    onChange={(e) => setGbClassIdx(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  >
                    {data.assignedClasses.map((c, idx) => (
                      <option key={c.id} value={idx}>
                        {c.section_name} — {c.subject_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={hwTitle}
                    onChange={(e) => setHwTitle(e.target.value)}
                    placeholder={t('teaHomeworkTitlePlaceholder')}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                  <textarea
                    rows={3}
                    required
                    minLength={5}
                    value={hwInstructions}
                    onChange={(e) => setHwInstructions(e.target.value)}
                    placeholder={t('teaHomeworkInstrPlaceholder')}
                    className="w-full rounded-xl border border-slate-200 p-3"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" value={hwDueDate} onChange={(e) => setHwDueDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                    <input type="number" min={1} max={100} value={hwPoints} onChange={(e) => setHwPoints(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" placeholder={t('teaMaxScore')} />
                  </div>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    {t('teaPublishHomeworkBtn')}
                  </button>
                </form>

                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('teaPublishedAssignmentsTitle')}</h2>
                  {data.assignments.map((a) => (
                    <div key={a.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-bold text-slate-900">{a.title}</div>
                        <div className="text-slate-500">
                          {a.section_name} • {a.subject_name} • {t('operations:libDuePrefix')} {formatSchoolDate(a.due_date, calendarMode, language)} • {a.submission_count} {t('teaSubmissionsSuffix')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadSubmissions(a.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                      >
                        {t('teaReviewSubsBtn')}
                      </button>
                    </div>
                  ))}
                  {selectedAsgId && (
                    <div className="pt-3 border-t border-slate-200 space-y-2">
                      <div className="font-bold text-slate-800">{t('teaStudentSubsTitle')}</div>
                      {submissions.length === 0 ? (
                        <p className="text-slate-500">{t('teaNoSubs')}</p>
                      ) : (
                        submissions.map((sub) => (
                          <div key={sub.id} className="p-3 rounded-xl bg-white border border-slate-200 space-y-1">
                            <div className="flex justify-between font-semibold">
                              <span>{sub.full_name} ({sub.student_code})</span>
                              <StatusBadge status={sub.status} />
                            </div>
                            <p className="text-slate-600">{sub.submission_text}</p>
                            {sub.score !== null && <div className="text-emerald-700 font-bold">{t('totalScore')}: {sub.score}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'early-warning' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    {t('teaAtRiskTitle')}
                  </h2>
                  {data.atRiskStudents.length === 0 ? (
                    <EmptyState message={t('teaNoAtRisk')} />
                  ) : (
                    data.atRiskStudents.map((st, idx) => (
                      <div key={`${st.id}-${idx}`} className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200 space-y-1">
                        <div className="flex justify-between">
                          <strong>{st.full_name} ({st.section_name})</strong>
                          <StatusBadge status={st.signals.riskLevel} />
                        </div>
                        <div className="text-slate-600">{t('gpa')}: {st.gpa_avg}% • {t('attendancePct')}: {st.attendance_rate}%</div>
                        <div className="text-[11px] text-amber-900">{st.signals.reasons.join(' • ')}</div>
                      </div>
                    ))
                  )}
                </div>

                <div className="executive-card p-6 space-y-4 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-indigo-600" />
                    {t('teaDirectMsgTitle')}
                  </h2>
                  <form onSubmit={sendMessage} className="space-y-2.5">
                    <select
                      value={msgTo}
                      onChange={(e) => setMsgTo(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      {msgContacts.map((c, idx) => (
                        <option key={`${c.user_id}-${c.context}-${idx}`} value={c.user_id}>
                          {c.full_name} — {c.context}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={msgSubj}
                      onChange={(e) => setMsgSubj(e.target.value)}
                      placeholder={t('teaMsgSubjPlaceholder')}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                    <textarea
                      rows={2}
                      required
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      placeholder={t('teaMsgBodyPlaceholder')}
                      className="w-full rounded-xl border border-slate-200 p-2.5"
                    />
                    <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('teaSendMsgBtn')}
                    </button>
                  </form>
                  <div className="space-y-2 pt-2 border-t border-slate-100 max-h-60 overflow-y-auto">
                    {messages.map((m) => (
                      <div key={m.id} className="p-3 rounded-xl bg-slate-50">
                        <div className="font-bold text-slate-900">{m.subject}</div>
                        <div className="text-[11px] text-slate-500">{m.sender_name} → {m.recipient_name}</div>
                        <p className="text-slate-700 mt-1">{m.body}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'lesson-plans' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form onSubmit={handleCreateLessonPlan} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('teaSubmitLessonPlanTitle')}</h2>
                  <select value={gbClassIdx} onChange={(e) => setGbClassIdx(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    {(data.assignedClasses ?? []).map((c, idx) => (
                      <option key={c.id} value={idx}>{c.section_name} • {c.subject_name}</option>
                    ))}
                  </select>
                  <input type="text" required minLength={4} value={lpUnit} onChange={(e) => setLpUnit(e.target.value)} placeholder={t('unitTitle')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required minLength={4} value={lpTopic} onChange={(e) => setLpTopic(e.target.value)} placeholder={t('lessonTopic')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={lpWeek} onChange={(e) => setLpWeek(e.target.value)} placeholder={t('ethiopianWeek')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <textarea required minLength={10} rows={2} value={lpObjectives} onChange={(e) => setLpObjectives(e.target.value)} placeholder={t('objectives')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <textarea required minLength={10} rows={2} value={lpActivities} onChange={(e) => setLpActivities(e.target.value)} placeholder={t('activities')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" value={lpHomework} onChange={(e) => setLpHomework(e.target.value)} placeholder={t('homeworkNotes')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    {t('teaSubmitAcademicAffairsBtn')}
                  </button>
                </form>

                <div className="lg:col-span-2 executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('teaSubmittedLessonPlansTitle')} ({lessonPlans.length})</h2>
                  {lessonPlans.length === 0 ? (
                    <EmptyState message={t('operations:aaNoLessonPlans')} />
                  ) : (
                    <div className="space-y-2.5">
                      {lessonPlans.map((lp) => (
                        <div key={lp.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-bold text-slate-900">{lp.unit_title} — {lp.lesson_topic}</div>
                            <StatusBadge status={lp.status} />
                          </div>
                          <div className="text-slate-500">{lp.section_name} • {lp.subject_name} • {lp.ethiopian_week}</div>
                          <div className="text-slate-600">{lp.objectives}</div>
                          {lp.review_comment && <div className="text-[11px] text-indigo-700">{t('teaReviewerNotePrefix')} {lp.review_comment}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <WorkflowInboxPanel
              defaultWorkflowType="TEACHER_TO_ACADEMIC_AFFAIRS"
              workflowLabel={t('teacherToAcademicAffairs')}
            />
          </>
        )}
      </div>
    </PortalShell>
  );
}
