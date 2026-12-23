'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard, Users, BookOpen, Calendar, FileText, FolderOpen,
  CalendarCheck, Clock, BarChart2, ClipboardEdit, Send, History,
  TrendingUp, BookOpenCheck, Eye, MessageSquare, Bell, Settings,
  User, Briefcase, LogOut, ChevronDown, ChevronRight, Search,
  AlertTriangle, CheckCircle2, Menu, X, GraduationCap,
  Plus, Globe, Award, ClipboardList, Shield, HelpCircle, Lock,
} from 'lucide-react';
import { usePortal } from '@/components/PortalContext';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';
import {
  TeacherAttendanceView,
  type AttReportPeriod,
  type AttReportsPayload,
  type AttSession,
  type AttStatsData,
  type AttStatus,
  type RosterStudentItem,
} from '@/components/teacher/TeacherAttendanceView';
import {
  TeacherAccountView,
  type PersonalTab,
} from '@/components/teacher/TeacherAccountView';
import { SemesterMarksView } from '@/components/teacher/SemesterMarksView';

// ─── Types ───────────────────────────────────────────────────────────────────

interface AssignedClass {
  id: string; section_id: string; section_name: string; grade_name: string;
  grade_level?: number; grade_stream?: string;
  subject_id: string; subject_name: string; subject_code: string;
  subject_stream_label?: string; periods_per_week?: number;
  is_homeroom: boolean; enrolled_count: number;
}
type RosterStudent = RosterStudentItem;
type AttStats = AttStatsData;
interface AssessmentRow {
  id: string; section_id: string; subject_id: string; section_name: string; subject_name: string;
  title: string; assessment_type: string; weight_pct: string; max_score: string; status: string; graded_count: number;
}
interface MarkEntryRow {
  student_id: string; student_code: string; full_name: string;
  score: string | null; teacher_comment: string | null;
}
interface LessonPlanRow {
  id: string; section_name: string; subject_name: string; unit_title: string;
  lesson_topic: string; ethiopian_week: string; objectives: string; status: string; review_comment: string | null;
}
interface MaterialRow {
  id: string; title: string; topic: string | null; material_type: string;
  content_summary: string; resource_url: string | null; grade_name: string;
  subject_name: string; teacher_name: string; created_at: string;
}
interface MetaSubject {
  id: string; code: string; name: string; grade_level: number;
  department_name?: string; stream_category?: string; stream_label?: string; periods_per_week?: number;
}
interface MetaSection {
  id: string; name: string; grade_id: string; grade_name: string;
  level?: number; stream?: string; capacity?: number; enrolled_count?: number; homeroom_teacher_name?: string | null;
}
interface TeacherPortalData {
  teacherProfile: { id: string; employee_code: string; full_name: string } | null;
  assignedClasses: AssignedClass[];
  schoolAcademicSummary?: { totalClasses: number; totalSubjects: number; totalAssignments: number };
  timetable: Array<{ id: string; day_of_week: string; period_number: number; ethiopian_time_label: string; section_name: string; subject_name: string; room_code: string }>;
  assessments: AssessmentRow[];
  assignments: Array<{ id: string; title: string; section_name: string; subject_name: string; due_date: string; max_points: string; submission_count: number }>;
  atRiskStudents: Array<{ id: string; student_code: string; full_name: string; section_name: string; gpa_avg: string; attendance_rate: string; signals: { riskLevel: string; reasons: string[] } }>;
  unreadMessagesCount: number;
}

type NavSection = 'dashboard' | 'teaching' | 'attendance' | 'gradebook' | 'assignments' | 'lesson-plans' | 'early-warning' | 'communication' | 'personal';

// ─── Sidebar nav config ───────────────────────────────────────────────────────

const NAV_GROUPS = [
  {
    key: 'dashboard' as NavSection,
    label: 'Dashboard',
    icon: LayoutDashboard,
    items: [
      { key: 'dashboard', label: 'Teacher Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    key: 'teaching' as NavSection,
    label: 'My Teaching',
    icon: BookOpen,
    items: [
      { key: 'my-classes', label: 'My Classes & Students', icon: Users },
      { key: 'teaching', label: 'My Assigned Subjects', icon: BookOpen },
      { key: 'timetable', label: 'Class Timetable', icon: Calendar },
      { key: 'lesson-plans', label: 'Lesson Plans', icon: FileText },
      { key: 'materials', label: 'Teaching Materials', icon: FolderOpen },
    ],
  },
  {
    key: 'attendance' as NavSection,
    label: 'Attendance Management',
    icon: CalendarCheck,
    items: [
      { key: 'attendance', label: 'Take Class Attendance', icon: CalendarCheck },
      { key: 'att-history', label: 'Attendance History', icon: Clock },
      { key: 'att-reports', label: 'Attendance Reports', icon: BarChart2 },
    ],
  },
  {
    key: 'gradebook' as NavSection,
    label: 'Examination & Assessment',
    icon: ClipboardEdit,
    items: [
      { key: 'semester-marks-1', label: 'First Semester Marks', icon: ClipboardEdit },
      { key: 'semester-marks-2', label: 'Second Semester Marks', icon: ClipboardEdit },
      { key: 'annual-summary',   label: 'Annual Grade Summary',  icon: BarChart2 },
      { key: 'gradebook',        label: 'Continuous Assessment',  icon: ClipboardEdit },
      { key: 'submit-marks',     label: 'Submit Marks to Director', icon: Send },
      { key: 'marks-history',    label: 'Grade Submission History', icon: History },
      { key: 'performance',      label: 'Student Performance',   icon: TrendingUp },
    ],
  },
  {
    key: 'assignments' as NavSection,
    label: 'Homework & Assignments',
    icon: BookOpenCheck,
    items: [
      { key: 'assignments', label: 'Create Homework', icon: Plus },
      { key: 'submissions', label: 'View Submissions', icon: Eye },
    ],
  },
  {
    key: 'early-warning' as NavSection,
    label: 'Student Support',
    icon: Shield,
    items: [
      { key: 'early-warning', label: 'At-Risk Students', icon: AlertTriangle },
      { key: 'behaviour', label: 'Behaviour Reports', icon: ClipboardList },
    ],
  },
  {
    key: 'communication' as NavSection,
    label: 'Communication',
    icon: MessageSquare,
    items: [
      { key: 'messages', label: 'Messages', icon: MessageSquare },
      { key: 'announcements', label: 'Announcements', icon: Bell },
    ],
  },
  {
    key: 'personal' as NavSection,
    label: 'Personal Management',
    icon: User,
    items: [
      { key: 'profile', label: 'My Profile', icon: User },
      { key: 'workload', label: 'My Workload', icon: Briefcase },
      { key: 'settings', label: 'Settings', icon: Settings },
      { key: 'change-password', label: 'Change Password', icon: Lock },
      { key: 'help', label: 'Help & Support', icon: HelpCircle },
    ],
  },
];

// ─── Component ───────────────────────────────────────────────────────────────

export default function TeacherPortalPage() {
  const { calendarMode, language, availableLanguages, user, loading: ctxLoading, logout } = usePortal();
  const { t } = useTranslation('academic');
  const [headerSearch, setHeaderSearch] = useState('');

  // Navigation state
  const [activeTab, setActiveTab] = useState('dashboard');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(['dashboard', 'teaching', 'attendance', 'gradebook']));
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Data state
  const [data, setData] = useState<TeacherPortalData | null>(null);
  const [lessonPlans, setLessonPlans] = useState<LessonPlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Attendance state
  const [attSectionId, setAttSectionId] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attSession, setAttSession] = useState<AttSession>('MORNING');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [attDraft, setAttDraft] = useState<Record<string, AttStatus>>({});
  const [attRemarks, setAttRemarks] = useState<Record<string, string>>({});
  const [attSubmissionStatus, setAttSubmissionStatus] = useState<'NOT_MARKED' | 'DRAFT' | 'SUBMITTED'>('NOT_MARKED');
  const [offlineQueuedCount, setOfflineQueuedCount] = useState(0);
  const [attStats, setAttStats] = useState<AttStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [attReportPeriod, setAttReportPeriod] = useState<AttReportPeriod>('daily');
  const [attReports, setAttReports] = useState<AttReportsPayload | null>(null);
  const [attReportsLoading, setAttReportsLoading] = useState(false);
  const [attSavingMode, setAttSavingMode] = useState<'DRAFT' | 'SUBMITTED' | null>(null);
  const [attExportingPdf, setAttExportingPdf] = useState(false);

  // Gradebook state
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

  // Teaching materials state
  const [materials, setMaterials] = useState<MaterialRow[]>([]);
  const [matGradeId, setMatGradeId] = useState('');
  const [matSubjectId, setMatSubjectId] = useState('');
  const [matTitle, setMatTitle] = useState('');
  const [matTopic, setMatTopic] = useState('');
  const [matType, setMatType] = useState<'LESSON_NOTE' | 'STUDY_GUIDE' | 'WORKSHEET' | 'LAB_MANUAL'>('LESSON_NOTE');
  const [matSummary, setMatSummary] = useState('');
  const [matUrl, setMatUrl] = useState('');
  const [metaSubjects, setMetaSubjects] = useState<MetaSubject[]>([]);
  const [metaSections, setMetaSections] = useState<MetaSection[]>([]);
  const [catalogGradeFilter, setCatalogGradeFilter] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Lesson plan state
  const [lpUnit, setLpUnit] = useState('');
  const [lpTopic, setLpTopic] = useState('');
  const [lpWeek, setLpWeek] = useState('Week 14 (Tahsas)');
  const [lpObjectives, setLpObjectives] = useState('');
  const [lpActivities, setLpActivities] = useState('');
  const [lpHomework, setLpHomework] = useState('');

  // Messaging state
  const [msgContacts, setMsgContacts] = useState<Array<{ user_id: string; full_name: string; role_code: string; context: string }>>([]);
  const [messages, setMessages] = useState<Array<{ id: string; sender_user_id?: string; sender_name: string; sender_role?: string; recipient_name: string; recipient_role?: string; subject: string; body: string; created_at: string }>>([]);
  const [msgTo, setMsgTo] = useState('');
  const [msgSubj, setMsgSubj] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgError, setMsgError] = useState('');
  const [activeThread, setActiveThread] = useState<Array<{ id: string; sender_id: string; sender_name: string; sender_role: string; body: string; created_at: string }> | null>(null);
  const [activeThreadRootId, setActiveThreadRootId] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);

  // ─── Loaders ──────────────────────────────────────────────────────────────

  const loadPortal = useCallback(async () => {
    // Don't fire while PortalContext is still hydrating, or if user is not signed in.
    // PortalContext will redirect to /login when the session is gone.
    if (ctxLoading || !user) return;
    setLoading(true);
    setError('');
    try {
      const [portalRes, msgRes, lpRes, matRes, metaRes] = await Promise.all([
        apiFetch<TeacherPortalData>('/portals/teacher'),
        apiFetch<{ contacts: typeof msgContacts; messages: typeof messages }>('/portals/messages').catch((err) => {
          setMsgError(err instanceof ApiError ? err.message : 'Unable to load messages.');
          return { contacts: [], messages: [] };
        }),
        apiFetch<{ lessonPlans: LessonPlanRow[] }>('/academics/lesson-plans').catch(() => ({ lessonPlans: [] })),
        apiFetch<{ materials: MaterialRow[] }>('/academics/materials').catch(() => ({ materials: [] })),
        apiFetch<{ sections: MetaSection[]; subjects: MetaSubject[] }>('/academics/meta').catch(() => ({ sections: [], subjects: [] })),
      ]);
      setData(portalRes);
      setMsgContacts(msgRes.contacts);
      setMessages(msgRes.messages);
      setLessonPlans(lpRes.lessonPlans);
      setMaterials(matRes.materials);
      setMetaSubjects(metaRes.subjects);
      setMetaSections(metaRes.sections);
      if (msgRes.contacts[0]) setMsgTo((prev) => prev || msgRes.contacts[0]!.user_id);
      if (portalRes.assignedClasses.length > 0) {
        setAttSectionId((prev) => prev || portalRes.assignedClasses[0]!.section_id);
      }
      const queued = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
      setOfflineQueuedCount(Array.isArray(queued) ? queued.length : 0);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Session expired mid-session — PortalContext redirect will handle navigation.
        return;
      }
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [ctxLoading, user, t]);

  useEffect(() => { loadPortal(); }, [loadPortal]);

  const loadRoster = useCallback(async () => {
    if (!attSectionId) return;
    setRosterLoading(true);
    try {
      const rosterRes = await apiFetch<{
        roster: RosterStudent[];
        submissionStatus?: 'NOT_MARKED' | 'DRAFT' | 'SUBMITTED';
      }>(`/academics/attendance?sectionId=${attSectionId}&date=${attDate}&session=${attSession}`);
      setRoster(rosterRes.roster);
      setAttSubmissionStatus(rosterRes.submissionStatus ?? 'NOT_MARKED');
      const initial: Record<string, AttStatus> = {};
      const rem: Record<string, string> = {};
      for (const st of rosterRes.roster) {
        initial[st.student_id] = st.marked_status ?? 'PRESENT';
        if (st.remarks) rem[st.student_id] = st.remarks;
      }
      setAttDraft(initial);
      setAttRemarks(rem);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setRosterLoading(false);
    }
  }, [attSectionId, attDate, attSession, t]);

  const loadStats = useCallback(async () => {
    if (!attSectionId) return;
    setStatsLoading(true);
    try {
      const res = await apiFetch<AttStats>(
        `/academics/attendance/stats?sectionId=${attSectionId}&date=${attDate}&session=${attSession}`
      );
      setAttStats(res);
    } catch {
      // stats are non-critical, fail silently
    } finally {
      setStatsLoading(false);
    }
  }, [attSectionId, attDate, attSession]);

  const loadReports = useCallback(async () => {
    if (!attSectionId) return;
    setAttReportsLoading(true);
    try {
      const res = await apiFetch<AttReportsPayload>(
        `/academics/attendance/reports?sectionId=${attSectionId}&date=${attDate}&session=${attSession}&period=${attReportPeriod}`
      );
      setAttReports(res);
    } catch {
      // reports panel handles empty state cleanly
    } finally {
      setAttReportsLoading(false);
    }
  }, [attSectionId, attDate, attSession, attReportPeriod]);

  useEffect(() => {
    if (attSectionId) {
      void loadRoster();
      void loadStats();
    }
  }, [attSectionId, attDate, attSession, loadRoster, loadStats]);

  useEffect(() => {
    if (attSectionId) {
      void loadReports();
    }
  }, [attSectionId, attDate, attSession, attReportPeriod, loadReports]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const submitAttendance = async (mode: 'DRAFT' | 'SUBMITTED' = 'SUBMITTED') => {
    if (!attSectionId || roster.length === 0) return;
    setError(''); setNotice('');
    setAttSavingMode(mode);
    const payload = {
      sectionId: attSectionId,
      attendanceDate: attDate,
      session: attSession,
      submissionStatus: mode,
      clientSyncId: `web-${Date.now()}`,
      entries: roster.map((r) => ({
        studentId: r.student_id,
        status: attDraft[r.student_id] || 'PRESENT',
        remarks: (attRemarks[r.student_id] ?? '').trim(),
      })),
    };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const q = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
      q.push(payload);
      localStorage.setItem('amhsms_offline_att_queue', JSON.stringify(q));
      setOfflineQueuedCount(q.length);
      setNotice(`Saved offline (${mode === 'DRAFT' ? 'Draft' : 'Pending Submit'}). Will sync when online.`);
      setAttSavingMode(null);
      return;
    }
    try {
      const res = await apiFetch<{
        recorded: number;
        submissionStatus?: string;
        triggeredAlerts?: Array<{ fullName: string; absencePct: number }>;
      }>('/academics/attendance', { method: 'POST', body: JSON.stringify(payload) });
      if (mode === 'DRAFT') {
        setNotice(`Attendance draft saved (${res.recorded} students · ${attSession === 'AFTERNOON' ? 'Afternoon' : 'Morning'}). Submit to Head when ready.`);
      } else if (res.triggeredAlerts && res.triggeredAlerts.length > 0) {
        setNotice(
          `Attendance submitted to School Head (${res.recorded} records) & synced to Head Attendance Dashboard. 50% absence alert sent for ${res.triggeredAlerts.map((a) => a.fullName).join(', ')}.`
        );
      } else {
        setNotice(`Attendance submitted to School Head (${res.recorded} records) — synced live to School Head Attendance Dashboard & Notification Centre.`);
      }
      await Promise.all([loadRoster(), loadStats(), loadReports(), loadPortal()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setAttSavingMode(null);
    }
  };

  const syncOfflineQueue = async () => {
    const q = JSON.parse(localStorage.getItem('amhsms_offline_att_queue') || '[]');
    if (!Array.isArray(q) || q.length === 0) return;
    try {
      for (const batch of q) await apiFetch('/academics/attendance', { method: 'POST', body: JSON.stringify(batch) });
      localStorage.removeItem('amhsms_offline_att_queue');
      setOfflineQueuedCount(0);
      setNotice(`Synced ${q.length} offline batches.`);
      await Promise.all([loadRoster(), loadStats(), loadReports()]);
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const handleViewClassReport = async () => {
    if (!attSectionId) return;
    try {
      await apiFetch('/academics/attendance/report-viewed', {
        method: 'POST',
        body: JSON.stringify({ sectionId: attSectionId, period: attReportPeriod, date: attDate }),
      });
      await loadReports();
    } catch {
      // non-blocking audit log
    }
  };

  const handleExportPdf = async () => {
    if (!attSectionId) return;
    setError('');
    setAttExportingPdf(true);
    try {
      const { blob, filename } = await apiDownloadBlob(
        `/academics/attendance/report.pdf?sectionId=${attSectionId}&date=${attDate}&session=${attSession}&period=${attReportPeriod}`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Exported ${filename}.`);
      await loadReports();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to export attendance PDF.');
    } finally {
      setAttExportingPdf(false);
    }
  };

  const markAllPresent = () => {
    if (roster.length === 0) return;
    const next: Record<string, AttStatus> = {};
    for (const st of roster) next[st.student_id] = 'PRESENT';
    setAttDraft(next);
  };

  const createAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx];
    if (!cls) return;
    setError(''); setNotice('');
    try {
      await apiFetch('/academics/gradebook/assessments', {
        method: 'POST',
        body: JSON.stringify({ sectionId: cls.section_id, subjectId: cls.subject_id, title: caTitle, assessmentType: caType, weightPct: Number(caWeight), maxScore: Number(caMaxScore) }),
      });
      setCaTitle('');
      setNotice(`Assessment created for ${cls.section_name} • ${cls.subject_name}`);
      await loadPortal();
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const openMarksDrawer = async (assess: AssessmentRow) => {
    setActiveAssessment(assess);
    try {
      const res = await apiFetch<{ marks: MarkEntryRow[] }>(`/academics/gradebook/assessments/${assess.id}/marks`);
      setMarksRoster(res.marks);
      const map: Record<string, string> = {};
      for (const m of res.marks) map[m.student_id] = m.score ?? '';
      setScoreInputs(map);
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const saveMarks = async () => {
    if (!activeAssessment) return;
    setError('');
    setNotice('');
    const maxScore = Number(activeAssessment.max_score);
    const entries = marksRoster
      .filter((m) => scoreInputs[m.student_id] !== '' && scoreInputs[m.student_id] !== undefined)
      .map((m) => ({ studentId: m.student_id, fullName: m.full_name, score: Number(scoreInputs[m.student_id]) }));
    if (entries.length === 0) {
      setError('Enter at least one student score before saving.');
      return;
    }
    const invalid = entries.find((e) => !Number.isFinite(e.score) || e.score < 0 || e.score > maxScore);
    if (invalid) {
      setError(`${invalid.fullName}: score must be between 0 and ${maxScore}.`);
      return;
    }
    try {
      const res = await apiFetch<{ recorded: number }>(`/academics/gradebook/assessments/${activeAssessment.id}/marks`, {
        method: 'POST',
        body: JSON.stringify({ entries: entries.map(({ studentId, score }) => ({ studentId, score })) }),
      });
      setNotice(`Marks saved (${res.recorded} entries).`);
      await loadPortal(); await openMarksDrawer(activeAssessment);
    } catch (err) { setError(err instanceof ApiError ? (err.detail || err.message) : t('common:loadFailed')); }
  };

  const createHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx];
    if (!cls) return;
    try {
      await apiFetch('/academics/assignments', { method: 'POST', body: JSON.stringify({ sectionId: cls.section_id, subjectId: cls.subject_id, title: hwTitle, instructions: hwInstructions, dueDate: hwDueDate, maxPoints: Number(hwPoints) }) });
      setHwTitle(''); setHwInstructions('');
      setNotice(`Assignment created for ${cls.section_name}`);
      await loadPortal();
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const loadSubmissions = async (asgId: string) => {
    setSelectedAsgId(asgId);
    try {
      const res = await apiFetch<{ submissions: typeof submissions }>(`/academics/assignments/${asgId}/submissions`);
      setSubmissions(res.submissions);
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsgError('');
    try {
      await apiFetch('/portals/messages', { method: 'POST', body: JSON.stringify({ recipientUserId: msgTo, subject: msgSubj, body: msgBody }) });
      setMsgSubj(''); setMsgBody('');
      setNotice('Message sent.');
      await loadPortal();
    } catch (err) {
      setMsgError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const openMsgThread = async (msgId: string) => {
    setThreadLoading(true);
    setMsgError('');
    setReplyText('');
    try {
      const res = await apiFetch<{ thread: NonNullable<typeof activeThread>; rootId: string }>(
        `/portals/messages/${msgId}/thread`
      );
      setActiveThread(res.thread);
      setActiveThreadRootId(res.rootId);
    } catch (err) {
      setMsgError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setThreadLoading(false);
    }
  };

  const sendMsgReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThreadRootId || replyText.trim().length < 2) return;
    setReplySending(true);
    setMsgError('');
    try {
      await apiFetch('/portals/messages/reply', {
        method: 'POST',
        body: JSON.stringify({ parentMessageId: activeThreadRootId, body: replyText.trim() }),
      });
      setReplyText('');
      setNotice('Reply sent.');
      await openMsgThread(activeThreadRootId);
      await loadPortal();
    } catch (err) {
      setMsgError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setReplySending(false);
    }
  };

  const handleCreateMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setNotice('');
    // Resolve grade_id from selected section (matGradeId holds section_id)
    const section = metaSections.find((s) => s.id === matGradeId);
    const gradeId = section?.grade_id ?? metaSections[0]?.grade_id ?? matGradeId;
    try {
      await apiFetch('/academics/materials', {
        method: 'POST',
        body: JSON.stringify({
          gradeId,
          subjectId: matSubjectId,
          title: matTitle,
          topic: matTopic || undefined,
          materialType: matType,
          contentSummary: matSummary,
          resourceUrl: matUrl || undefined,
        }),
      });
      setMatTitle(''); setMatTopic(''); setMatSummary(''); setMatUrl('');
      setNotice('Teaching material uploaded.');
      await loadPortal();
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const handleCreateLessonPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = data?.assignedClasses[gbClassIdx] ?? data?.assignedClasses[0];
    if (!cls) return;
    try {
      await apiFetch('/academics/lesson-plans', { method: 'POST', body: JSON.stringify({ sectionId: cls.section_id, subjectId: cls.subject_id, unitTitle: lpUnit, lessonTopic: lpTopic, ethiopianWeek: lpWeek, objectives: lpObjectives, activities: lpActivities, homeworkNotes: lpHomework, submitNow: true }) });
      setLpUnit(''); setLpTopic(''); setLpObjectives(''); setLpActivities(''); setLpHomework('');
      setNotice('Lesson plan submitted.');
      await loadPortal();
    } catch (err) { setError(err instanceof ApiError ? err.message : t('common:loadFailed')); }
  };

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  };

  const navigate = (key: string) => {
    setActiveTab(key);
    setSidebarOpen(false);
  };

  const uniqueSections = Array.from(new Map((data?.assignedClasses ?? []).map((c) => [c.section_id, c])).values());
  const todaySchedule = (data?.timetable ?? []).filter((s) => {
    const days = ['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'];
    return s.day_of_week === days[new Date().getDay()];
  });

  // ─── Sidebar ──────────────────────────────────────────────────────────────

  const Sidebar = () => (
    <div className="flex flex-col h-full bg-[#0f172a] text-white w-64 shrink-0">
      {/* Logo */}
      <div className="flex items-center gap-3 px-5 py-5 border-b border-white/10">
        <div className="w-9 h-9 rounded-xl bg-purple-600 flex items-center justify-center font-black text-lg">A</div>
        <div>
          <div className="font-bold text-sm leading-tight">AMHSMS</div>
          <div className="text-[11px] text-white/50">Teacher Portal</div>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
        {NAV_GROUPS.map((group) => {
          const Icon = group.icon;
          const expanded = expandedGroups.has(group.key);
          const isGroupActive = group.items.some((i) => i.key === activeTab);
          return (
            <div key={group.key}>
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isGroupActive ? 'text-white bg-white/10' : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">{group.label}</span>
                {group.items.length > 1 && (expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
              </button>
              {expanded && group.items.length > 1 && (
                <div className="ml-3 mt-0.5 space-y-0.5 border-l border-white/10 pl-3">
                  {group.items.map((item) => {
                    const ItemIcon = item.icon;
                    const active = activeTab === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => navigate(item.key)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs transition-colors ${
                          active ? 'bg-purple-600 text-white font-semibold' : 'text-white/50 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <ItemIcon className="w-3.5 h-3.5 shrink-0" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Profile footer */}
      <div className="px-4 py-4 border-t border-white/10 space-y-2.5">
        <button
          type="button"
          onClick={() => navigate('profile')}
          className="w-full flex items-center gap-3 text-left rounded-lg hover:bg-white/5 p-1 -m-1 transition"
        >
          <div className="w-8 h-8 rounded-full bg-purple-700 flex items-center justify-center text-xs font-bold shrink-0">
            {data?.teacherProfile?.full_name?.charAt(0) ?? 'T'}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold truncate">{data?.teacherProfile?.full_name ?? 'Teacher'}</div>
            <div className="text-[10px] text-white/40 truncate">{data?.teacherProfile?.employee_code ?? ''}</div>
          </div>
        </button>
        <div className="flex items-center justify-between gap-2 text-[11px] text-white/60">
          <button
            type="button"
            onClick={() => navigate('settings')}
            className="inline-flex items-center gap-1 hover:text-white transition"
          >
            <Globe className="w-3 h-3" />
            <span>{availableLanguages.find((l) => l.code === language)?.nativeName ?? language.toUpperCase()}</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200 font-semibold transition"
          >
            <LogOut className="w-3 h-3" />
            <span>Logout</span>
          </button>
        </div>
      </div>
    </div>
  );

  // ─── Main content panels ──────────────────────────────────────────────────

  const renderContent = () => {
    if (ctxLoading || (!user && !error)) return <LoadingState />;
    if (loading) return <LoadingState />;
    if (error) return <ErrorState message={error} onRetry={loadPortal} />;
    if (!data) return <EmptyState message="No data available." />;

    // DASHBOARD
    if (activeTab === 'dashboard' || activeTab === 'timetable' || activeTab === 'my-classes' || activeTab === 'teaching') {
      const totalStudents = uniqueSections.reduce((sum, s) => sum + s.enrolled_count, 0);
      const subjects = Array.from(new Set(data.assignedClasses.map((c) => c.subject_name)));
      return (
        <div className="space-y-6">
          {/* Welcome banner */}
          <div className="relative rounded-2xl overflow-hidden bg-gradient-to-r from-[#1e1b4b] via-[#312e81] to-[#4f46e5] text-white p-6">
            <div className="relative z-10">
              <p className="text-lg font-bold">Welcome back, {data.teacherProfile?.full_name ?? 'Teacher'}!</p>
              <p className="text-sm text-white/70 mt-1">Aykel Mesenado High School</p>
              <p className="text-xs text-white/50 mt-0.5 italic">"Teach. Inspire. Build a better future."</p>
              <div className="mt-3 inline-flex items-center gap-2 bg-white/10 rounded-lg px-3 py-1.5 text-xs">
                <Calendar className="w-3.5 h-3.5" /> Academic Year: 2026/2027
              </div>
            </div>
          </div>

          {/* KPI row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { label: 'My Students', value: totalStudents, sub: `${uniqueSections.length} assigned class${uniqueSections.length !== 1 ? 'es' : ''}`, icon: Users, bg: 'bg-blue-500' },
              {
                label: 'My Classes & Subjects',
                value: data.assignedClasses.length,
                sub: data.schoolAcademicSummary
                  ? `School Total: ${data.schoolAcademicSummary.totalClasses} classes • ${data.schoolAcademicSummary.totalSubjects} MoE subjects`
                  : uniqueSections.map((s) => s.section_name).join(', '),
                icon: GraduationCap,
                bg: 'bg-teal-500',
              },
              { label: 'Pending Tasks', value: (data.assessments.filter((a) => a.status === 'DRAFT').length) + (data.atRiskStudents.length), sub: 'View Details →', icon: Bell, bg: 'bg-purple-600' },
            ].map((kpi) => {
              const K = kpi.icon;
              return (
                <div key={kpi.label} className="rounded-2xl bg-white border border-slate-100 shadow-sm p-4">
                  <div className={`w-10 h-10 rounded-xl ${kpi.bg} flex items-center justify-center mb-3`}>
                    <K className="w-5 h-5 text-white" />
                  </div>
                  <div className="text-xs text-slate-500">{kpi.label}</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{kpi.value}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">{kpi.sub}</div>
                </div>
              );
            })}
          </div>

          {/* Today's schedule + upcoming tasks */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-bold text-slate-900 flex items-center gap-2"><Calendar className="w-4 h-4 text-indigo-600" /> Today's Schedule</h2>
              </div>
              {todaySchedule.length === 0 ? (
                <div className="text-sm text-slate-400 text-center py-6">No classes scheduled today.</div>
              ) : (
                <div className="space-y-3">
                  {todaySchedule.map((s) => (
                    <div key={s.id} className="flex items-center gap-3 p-3 rounded-xl bg-slate-50">
                      <div className="text-xs font-mono text-slate-500 w-24 shrink-0">{s.ethiopian_time_label}</div>
                      <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 text-xs font-semibold">{s.section_name}</span>
                      <span className="text-sm font-medium text-slate-800 flex-1">{s.subject_name}</span>
                      <span className="text-xs text-slate-400">{s.room_code}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5">
              <h2 className="font-bold text-slate-900 flex items-center gap-2 mb-4"><ClipboardList className="w-4 h-4 text-indigo-600" /> Upcoming Tasks</h2>
              <div className="space-y-3">
                {data.assessments.filter((a) => a.status === 'DRAFT').slice(0, 3).map((a) => (
                  <div key={a.id} className="flex items-center gap-3 p-3 rounded-xl bg-rose-50 border border-rose-100">
                    <div className="text-center">
                      <div className="text-xs font-bold text-rose-700">SUBMIT</div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-slate-800 truncate">{a.title} ({a.section_name})</div>
                      <div className="text-xs text-slate-500">Examination Results</div>
                    </div>
                    <span className="text-xs font-bold text-rose-600 bg-rose-100 px-2 py-0.5 rounded-full">High Priority</span>
                  </div>
                ))}
                {data.assignments.slice(0, 2).map((a) => (
                  <div key={a.id} className="flex items-center gap-3 p-3 rounded-xl bg-blue-50 border border-blue-100">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-slate-800 truncate">{a.title}</div>
                      <div className="text-xs text-slate-500">Due {formatSchoolDate(a.due_date, calendarMode, language)}</div>
                    </div>
                    <span className="text-xs font-semibold text-blue-600 bg-blue-100 px-2 py-0.5 rounded-full">Due Today</span>
                  </div>
                ))}
                {data.assessments.filter((a) => a.status === 'DRAFT').length === 0 && data.assignments.length === 0 && (
                  <div className="text-sm text-slate-400 text-center py-4">No pending tasks. 🎉</div>
                )}
              </div>
            </div>
          </div>

          {/* Today's Class Attendance -> School Head Sync */}
          {activeTab === 'dashboard' && uniqueSections.length > 0 && (
            <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="font-bold text-slate-900 flex items-center gap-2">
                  <CalendarCheck className="w-4 h-4 text-emerald-600" />
                  Daily Attendance &amp; School Head Sync ({formatSchoolDate(attDate, calendarMode, language)})
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('attendance')}
                  className="text-xs font-bold text-indigo-700 hover:underline"
                >
                  Open Attendance Register &rarr;
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {uniqueSections.map((sec) => {
                  const isCurrent = sec.section_id === attSectionId;
                  const statusLabel = isCurrent
                    ? attSubmissionStatus === 'SUBMITTED'
                      ? 'Submitted to Head'
                      : attSubmissionStatus === 'DRAFT'
                        ? 'Draft Saved'
                        : 'Pending Submission'
                    : 'Take Attendance';
                  const badgeCls =
                    isCurrent && attSubmissionStatus === 'SUBMITTED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : isCurrent && attSubmissionStatus === 'DRAFT'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-700';
                  return (
                    <div key={sec.section_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 truncate">
                          {sec.grade_name} &ndash; {sec.section_name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {sec.enrolled_count} students &bull;{' '}
                          <span className={`px-1.5 py-0.5 rounded font-semibold ${badgeCls}`}>{statusLabel}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAttSectionId(sec.section_id);
                          navigate('attendance');
                        }}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-[#1d5bd6] hover:bg-[#174ab3] text-white text-xs font-bold transition"
                      >
                        {isCurrent && attSubmissionStatus === 'SUBMITTED' ? 'View' : 'Mark'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Subjects list + School-wide Ethiopian MoE Curriculum & 100-Class Directory */}
          {activeTab === 'teaching' || activeTab === 'my-classes' ? (
            <>
              <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="font-bold text-slate-900 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-indigo-600" />
                    My Assigned Subjects &amp; Classes ({data.assignedClasses.length})
                  </h2>
                  <span className="text-xs text-slate-500">
                    {subjects.length} Ethiopian Curriculum Subject{subjects.length !== 1 ? 's' : ''} &bull; {uniqueSections.length} Section{uniqueSections.length !== 1 ? 's' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {data.assignedClasses.map((c) => (
                    <div key={c.id} className="p-4 rounded-xl bg-slate-50 border border-slate-100 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 text-sm">{c.subject_name}</span>
                          <span className="text-xs text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded-full">{c.subject_code}</span>
                          {c.subject_stream_label && (
                            <span className="text-[10px] font-medium text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                              {c.subject_stream_label}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {c.grade_name} · {c.section_name} · {c.enrolled_count} students{c.periods_per_week ? ` · ${c.periods_per_week} periods/wk` : ''}
                        </div>
                        {c.is_homeroom && <span className="mt-1 inline-block text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">Homeroom</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAttSectionId(c.section_id);
                          navigate('attendance');
                        }}
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold"
                      >
                        Attendance
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {(metaSubjects.length > 0 || metaSections.length > 0) && (
                <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-bold text-slate-900 flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-emerald-600" />
                        Ethiopian MoE Curriculum &amp; School Classes Directory ({metaSections.length} Classes • {metaSubjects.length} Subjects)
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        School-wide Grade 9–12 classes &amp; Ethiopian Ministry of Education subject standards synchronized with School Head Portal
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <input
                        type="text"
                        value={catalogSearch}
                        onChange={(e) => setCatalogSearch(e.target.value)}
                        placeholder="Filter subject or class..."
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={catalogGradeFilter}
                        onChange={(e) => setCatalogGradeFilter(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">All Grades (9–12)</option>
                        <option value="9">Grade 9</option>
                        <option value="10">Grade 10</option>
                        <option value="11">Grade 11</option>
                        <option value="12">Grade 12</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="border border-slate-100 rounded-xl p-3 space-y-2">
                      <div className="text-xs font-bold text-slate-700">
                        Ethiopian Curriculum Subjects
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
                        {metaSubjects
                          .filter((s) => {
                            if (catalogGradeFilter && String(s.grade_level) !== catalogGradeFilter) return false;
                            const q = catalogSearch.trim().toLowerCase();
                            if (q && !s.name.toLowerCase().includes(q) && !s.code.toLowerCase().includes(q)) return false;
                            return true;
                          })
                          .map((s) => (
                            <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-slate-900">{s.name}</span>
                                <span className="ml-2 font-mono text-[11px] text-indigo-700">{s.code}</span>
                              </div>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                {s.stream_label ?? `G${s.grade_level}`}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>

                    <div className="border border-slate-100 rounded-xl p-3 space-y-2">
                      <div className="text-xs font-bold text-slate-700">
                        School Classes / Sections ({metaSections.length})
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
                        {metaSections
                          .filter((sec) => {
                            if (catalogGradeFilter && String(sec.level ?? '') !== catalogGradeFilter && !sec.grade_name.includes(`Grade ${catalogGradeFilter}`)) return false;
                            const q = catalogSearch.trim().toLowerCase();
                            if (q && !sec.name.toLowerCase().includes(q) && !sec.grade_name.toLowerCase().includes(q)) return false;
                            return true;
                          })
                          .map((sec) => (
                            <div key={sec.id} className="py-2 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-indigo-700">{sec.name}</span>
                                <span className="ml-2 text-slate-600">{sec.grade_name}{sec.stream ? ` (${sec.stream})` : ''}</span>
                              </div>
                              <span className="text-[11px] text-slate-500">
                                {sec.homeroom_teacher_name || 'Assigned'}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      );
    }

    // ATTENDANCE
    if (activeTab === 'attendance' || activeTab === 'att-history' || activeTab === 'att-reports') {
      return (
        <TeacherAttendanceView
          activeTab={activeTab}
          onChangeTab={(tab) => navigate(tab)}
          sections={uniqueSections}
          teacherName={data.teacherProfile?.full_name ?? 'Teacher'}
          calendarMode={calendarMode}
          language={language}
          attSectionId={attSectionId}
          onChangeSectionId={setAttSectionId}
          attDate={attDate}
          onChangeDate={setAttDate}
          attSession={attSession}
          onChangeSession={setAttSession}
          roster={roster}
          rosterLoading={rosterLoading}
          attDraft={attDraft}
          onChangeStatus={(studentId, status) => setAttDraft((p) => ({ ...p, [studentId]: status }))}
          attRemarks={attRemarks}
          onChangeRemark={(studentId, remark) => setAttRemarks((p) => ({ ...p, [studentId]: remark }))}
          attSubmissionStatus={attSubmissionStatus}
          attStats={attStats}
          statsLoading={statsLoading}
          attReports={attReports}
          attReportsLoading={attReportsLoading}
          attReportPeriod={attReportPeriod}
          onChangeReportPeriod={setAttReportPeriod}
          offlineQueuedCount={offlineQueuedCount}
          savingMode={attSavingMode}
          exportingPdf={attExportingPdf}
          onLoadStudents={() => {
            void loadRoster();
            void loadStats();
            void loadReports();
          }}
          onSubmitAttendance={(mode) => {
            void submitAttendance(mode);
          }}
          onSyncOffline={() => {
            void syncOfflineQueue();
          }}
          onViewClassReport={() => {
            void handleViewClassReport();
          }}
          onExportPdf={() => {
            void handleExportPdf();
          }}
          onMarkAllPresent={markAllPresent}
        />
      );
    }

    // SEMESTER MARKS (First / Second Semester)
    if (activeTab === 'semester-marks-1' || activeTab === 'semester-marks-2') {
      const defaultSemester = activeTab === 'semester-marks-1' ? 'First Semester' : 'Second Semester';
      return (
        <SemesterMarksView
          key={defaultSemester}
          defaultSemester={defaultSemester}
          assignedClasses={data.assignedClasses}
        />
      );
    }

    // ANNUAL SUMMARY
    if (activeTab === 'annual-summary') {
      return (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-8 text-center">
          <div className="w-16 h-16 bg-indigo-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <BarChart2 className="w-8 h-8 text-indigo-500" />
          </div>
          <h2 className="font-bold text-slate-900 mb-2">Annual Grade Summary</h2>
          <p className="text-sm text-slate-500">View combined first and second semester averages for all students. Available once both semester marks are approved.</p>
        </div>
      );
    }

    // GRADEBOOK / MARKS
    if (activeTab === 'gradebook' || activeTab === 'submit-marks' || activeTab === 'marks-history' || activeTab === 'performance') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-5 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><ClipboardEdit className="w-4 h-4 text-indigo-600" /> New Assessment</h2>
            <form onSubmit={createAssessment} className="space-y-3 text-sm">
              <select value={gbClassIdx} onChange={(e) => setGbClassIdx(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                {data.assignedClasses.map((c, idx) => <option key={c.id} value={idx}>{c.section_name} — {c.subject_name}</option>)}
              </select>
              <input type="text" required minLength={3} value={caTitle} onChange={(e) => setCaTitle(e.target.value)} placeholder="Assessment title" className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              <select value={caType} onChange={(e) => setCaType(e.target.value as typeof caType)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                {['QUIZ','TEST','ASSIGNMENT','LAB_PRACTICAL','MIDTERM','FINAL'].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" min={1} max={100} value={caWeight} onChange={(e) => setCaWeight(e.target.value)} placeholder="Weight %" className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                <input type="number" min={1} max={200} value={caMaxScore} onChange={(e) => setCaMaxScore(e.target.value)} placeholder="Max score" className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">Create Assessment</button>
            </form>
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-bold text-slate-600 uppercase tracking-wide">My Assessments</div>
              {data.assessments.map((a) => (
                <button key={a.id} type="button" onClick={() => openMarksDrawer(a)} className={`w-full text-left p-3 rounded-xl border text-sm transition ${activeAssessment?.id === a.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-slate-50 hover:bg-white'}`}>
                  <div className="font-semibold text-slate-900">{a.title}</div>
                  <div className="text-xs text-slate-500">{a.section_name} · {a.subject_name} · {a.graded_count} graded</div>
                  <StatusBadge status={a.status} />
                </button>
              ))}
            </div>
          </div>
          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-4">
            {!activeAssessment ? (
              <EmptyState message="Select an assessment on the left to enter marks." />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{activeAssessment.title}</h2>
                    <p className="text-sm text-slate-500">{activeAssessment.section_name} · {activeAssessment.subject_name} · Max: {activeAssessment.max_score}</p>
                  </div>
                  <button type="button" onClick={saveMarks} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700">Save Marks</button>
                </div>
                <div className="space-y-2">
                  {marksRoster.map((m) => (
                    <div key={m.student_id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 text-sm">
                      <div><span className="font-mono text-indigo-700 mr-2 text-xs">{m.student_code}</span><strong className="text-slate-900">{m.full_name}</strong></div>
                      <input type="number" min={0} max={Number(activeAssessment.max_score)} step="0.5" value={scoreInputs[m.student_id] ?? ''} onChange={(e) => setScoreInputs((prev) => ({ ...prev, [m.student_id]: e.target.value }))} placeholder={`0–${activeAssessment.max_score}`} className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-right text-sm" />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      );
    }

    // ASSIGNMENTS
    if (activeTab === 'assignments' || activeTab === 'submissions') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={createHomework} className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><BookOpenCheck className="w-4 h-4 text-indigo-600" /> Create Homework / Assignment</h2>
            <select value={gbClassIdx} onChange={(e) => setGbClassIdx(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              {data.assignedClasses.map((c, idx) => <option key={c.id} value={idx}>{c.section_name} — {c.subject_name}</option>)}
            </select>
            <input type="text" required minLength={3} value={hwTitle} onChange={(e) => setHwTitle(e.target.value)} placeholder="Assignment title" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <textarea rows={3} required minLength={5} value={hwInstructions} onChange={(e) => setHwInstructions(e.target.value)} placeholder="Instructions" className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={hwDueDate} onChange={(e) => setHwDueDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              <input type="number" min={1} max={100} value={hwPoints} onChange={(e) => setHwPoints(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" placeholder="Max points" />
            </div>
            <button type="submit" className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700">Publish Assignment</button>
          </form>
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <h2 className="font-bold text-slate-900">Published Assignments</h2>
            {data.assignments.map((a) => (
              <div key={a.id} className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 text-sm">{a.title}</div>
                  <button type="button" onClick={() => loadSubmissions(a.id)} className="text-xs px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold">Review</button>
                </div>
                <div className="text-xs text-slate-500 mt-1">{a.section_name} · {a.subject_name} · Due {formatSchoolDate(a.due_date, calendarMode, language)} · {a.submission_count} submissions</div>
              </div>
            ))}
            {selectedAsgId && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="font-semibold text-sm text-slate-800">Student Submissions</div>
                {submissions.length === 0 ? <p className="text-sm text-slate-400">No submissions yet.</p> : submissions.map((sub) => (
                  <div key={sub.id} className="p-3 rounded-xl bg-white border border-slate-200">
                    <div className="flex justify-between font-semibold text-sm"><span>{sub.full_name}</span><StatusBadge status={sub.status} /></div>
                    <p className="text-sm text-slate-600 mt-1">{sub.submission_text}</p>
                    {sub.score !== null && <div className="text-emerald-700 font-bold text-xs mt-1">Score: {sub.score}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    // LESSON PLANS
    if (activeTab === 'lesson-plans') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleCreateLessonPlan} className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><FileText className="w-4 h-4 text-indigo-600" /> New Lesson Plan</h2>
            <select value={gbClassIdx} onChange={(e) => setGbClassIdx(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              {(data.assignedClasses ?? []).map((c, idx) => <option key={c.id} value={idx}>{c.section_name} · {c.subject_name}</option>)}
            </select>
            {[
              [lpUnit, setLpUnit, 'Unit title'],
              [lpTopic, setLpTopic, 'Lesson topic'],
              [lpWeek, setLpWeek, 'Ethiopian week'],
            ].map(([val, setter, ph], i) => (
              <input key={i} type="text" required minLength={i < 2 ? 4 : 1} value={val as string} onChange={(e) => (setter as (v: string) => void)(e.target.value)} placeholder={ph as string} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            ))}
            <textarea required minLength={10} rows={2} value={lpObjectives} onChange={(e) => setLpObjectives(e.target.value)} placeholder="Learning objectives" className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
            <textarea required minLength={10} rows={2} value={lpActivities} onChange={(e) => setLpActivities(e.target.value)} placeholder="Teaching activities" className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
            <input type="text" value={lpHomework} onChange={(e) => setLpHomework(e.target.value)} placeholder="Homework notes" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700">Submit to Academic Affairs</button>
          </form>
          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <h2 className="font-bold text-slate-900">Submitted Lesson Plans ({lessonPlans.length})</h2>
            {lessonPlans.length === 0 ? <EmptyState message="No lesson plans submitted yet." /> : lessonPlans.map((lp) => (
              <div key={lp.id} className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 text-sm">{lp.unit_title} — {lp.lesson_topic}</div>
                  <StatusBadge status={lp.status} />
                </div>
                <div className="text-xs text-slate-500 mt-1">{lp.section_name} · {lp.subject_name} · {lp.ethiopian_week}</div>
                <p className="text-xs text-slate-600 mt-1">{lp.objectives}</p>
                {lp.review_comment && <p className="text-xs text-indigo-700 mt-1 font-medium">Reviewer note: {lp.review_comment}</p>}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // TEACHING MATERIALS
    if (activeTab === 'materials') {
      // Use meta sections filtered to teacher's assigned sections
      const assignedSectionIds = new Set(data.assignedClasses.map((c) => c.section_id));
      const sectionOptions = metaSections.filter((s) => assignedSectionIds.has(s.id));
      // Fallback: build from assignedClasses if meta didn't load
      const fallbackSections = Array.from(
        new Map(data.assignedClasses.map((c) => [c.section_id, c])).values()
      );
      // Use metaSections when available, else fallback
      const displaySections = sectionOptions.length > 0 ? sectionOptions : fallbackSections.map((c) => ({
        id: c.section_id,
        name: c.section_name,
        grade_id: '', // unknown without meta
        grade_name: c.grade_name,
      }));

      const subjectOptions = metaSubjects.length > 0
        ? metaSubjects
        : data.assignedClasses.map((c) => ({ id: c.subject_id, code: c.subject_code, name: c.subject_name, grade_level: 0 }));

      // On section select, derive gradeId from meta
      const selectedSection = displaySections.find((s) => s.id === matGradeId);
      const resolvedGradeId = selectedSection && 'grade_id' in selectedSection ? (selectedSection as MetaSection).grade_id : matGradeId;

      const MATERIAL_TYPE_LABELS: Record<string, string> = {
        LESSON_NOTE: 'Lesson Note',
        STUDY_GUIDE: 'Study Guide',
        WORKSHEET: 'Worksheet',
        LAB_MANUAL: 'Lab Manual',
      };
      const MATERIAL_TYPE_COLORS: Record<string, string> = {
        LESSON_NOTE: 'bg-blue-100 text-blue-700',
        STUDY_GUIDE: 'bg-emerald-100 text-emerald-700',
        WORKSHEET: 'bg-amber-100 text-amber-700',
        LAB_MANUAL: 'bg-purple-100 text-purple-700',
      };

      return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Upload form */}
          <form onSubmit={handleCreateMaterial} className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-indigo-600" /> Upload Teaching Material
            </h2>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Class / Section</label>
              <select
                required
                value={matGradeId}
                onChange={(e) => setMatGradeId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="">Select class…</option>
                {displaySections.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.grade_name})</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Subject</label>
              <select
                required
                value={matSubjectId}
                onChange={(e) => setMatSubjectId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="">Select subject…</option>
                {subjectOptions.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Material Type</label>
              <select
                value={matType}
                onChange={(e) => setMatType(e.target.value as typeof matType)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="LESSON_NOTE">Lesson Note</option>
                <option value="STUDY_GUIDE">Study Guide</option>
                <option value="WORKSHEET">Worksheet</option>
                <option value="LAB_MANUAL">Lab Manual</option>
              </select>
            </div>

            <input
              type="text"
              required
              minLength={3}
              value={matTitle}
              onChange={(e) => setMatTitle(e.target.value)}
              placeholder="Title (e.g. Chapter 3: Photosynthesis)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />

            <input
              type="text"
              value={matTopic}
              onChange={(e) => setMatTopic(e.target.value)}
              placeholder="Topic / sub-topic (optional)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />

            <textarea
              required
              minLength={10}
              rows={3}
              value={matSummary}
              onChange={(e) => setMatSummary(e.target.value)}
              placeholder="Content summary — describe what this material covers"
              className="w-full rounded-xl border border-slate-200 p-3 text-sm resize-none"
            />

            <input
              type="url"
              value={matUrl}
              onChange={(e) => setMatUrl(e.target.value)}
              placeholder="Resource link (Google Drive, Dropbox…) — optional"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />

            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 transition-colors"
            >
              Upload Material
            </button>
          </form>

          {/* Materials list */}
          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900">Teaching Materials ({materials.length})</h2>
              <div className="flex gap-1.5 flex-wrap">
                {(['LESSON_NOTE', 'STUDY_GUIDE', 'WORKSHEET', 'LAB_MANUAL'] as const).map((t) => (
                  <span key={t} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${MATERIAL_TYPE_COLORS[t]}`}>
                    {MATERIAL_TYPE_LABELS[t]}
                  </span>
                ))}
              </div>
            </div>

            {materials.length === 0 ? (
              <EmptyState message="No teaching materials uploaded yet. Use the form to add your first one." />
            ) : (
              <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                {materials.map((m) => (
                  <div key={m.id} className="p-4 rounded-xl bg-slate-50 border border-slate-100 hover:border-indigo-200 transition-colors">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-900 text-sm">{m.title}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${MATERIAL_TYPE_COLORS[m.material_type] ?? 'bg-slate-100 text-slate-600'}`}>
                            {MATERIAL_TYPE_LABELS[m.material_type] ?? m.material_type}
                          </span>
                        </div>
                        {m.topic && <div className="text-xs text-indigo-600 mt-0.5">{m.topic}</div>}
                        <div className="text-xs text-slate-500 mt-0.5">{m.grade_name} · {m.subject_name} · {m.teacher_name}</div>
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{m.content_summary}</p>
                      </div>
                      {m.resource_url && (
                        <a
                          href={m.resource_url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg transition-colors"
                        >
                          <Globe className="w-3 h-3" /> Open
                        </a>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-2">
                      Added {new Date(m.created_at).toLocaleDateString('en-ET', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    // STUDENT SUPPORT / EARLY WARNING
    if (activeTab === 'early-warning' || activeTab === 'behaviour') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-500" /> At-Risk Students</h2>
            {data.atRiskStudents.length === 0 ? <EmptyState message="No at-risk students identified." /> : data.atRiskStudents.map((st, i) => (
              <div key={`${st.id}-${i}`} className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm text-slate-900">{st.full_name} ({st.section_name})</strong>
                  <StatusBadge status={st.signals.riskLevel} />
                </div>
                <div className="text-xs text-slate-500 mt-1">GPA: {st.gpa_avg}% · Attendance: {st.attendance_rate}%</div>
                <div className="text-xs text-amber-800 mt-1">{st.signals.reasons.join(' · ')}</div>
              </div>
            ))}
          </div>
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><Shield className="w-4 h-4 text-indigo-600" /> Referral Workflow</h2>
            <WorkflowInboxPanel defaultWorkflowType="TEACHER_TO_ACADEMIC_AFFAIRS" workflowLabel="Academic Affairs Referral" />
          </div>
        </div>
      );
    }

    // COMMUNICATION
    if (activeTab === 'messages' || activeTab === 'announcements' || activeTab === 'communication') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={sendMessage} className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><MessageSquare className="w-4 h-4 text-indigo-600" /> Send Message</h2>
            <select value={msgTo} onChange={(e) => setMsgTo(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              {msgContacts.map((c, idx) => <option key={`${c.user_id}-${idx}`} value={c.user_id}>{c.full_name} — {c.context}</option>)}
            </select>
            <input type="text" required value={msgSubj} onChange={(e) => setMsgSubj(e.target.value)} placeholder="Subject" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <textarea rows={4} required value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Message body" className="w-full rounded-xl border border-slate-200 p-3 text-sm" />
            <button type="submit" className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700">Send Message</button>
          </form>
          <div className="rounded-2xl bg-white border border-slate-100 shadow-sm p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900">Message History</h2>
              <a href="/messages" className="text-xs font-semibold text-indigo-600 hover:underline">
                Full Inbox &rarr;
              </a>
            </div>
            {msgError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
                {msgError}
              </div>
            )}
            {activeThread ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => { setActiveThread(null); setActiveThreadRootId(null); setReplyText(''); }}
                    className="text-xs font-semibold text-indigo-600 hover:underline"
                  >
                    &larr; Back to Message History
                  </button>
                  <span className="text-[11px] text-slate-400">{activeThread.length} messages</span>
                </div>
                {threadLoading ? (
                  <LoadingState />
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {activeThread.map((tm) => {
                      const isMe = tm.sender_id === user?.id;
                      return (
                        <div key={tm.id} className={`p-3 rounded-xl text-xs ${isMe ? 'bg-indigo-600 text-white ml-6' : 'bg-slate-50 border border-slate-200 text-slate-900 mr-6'}`}>
                          <div className={`font-semibold mb-1 ${isMe ? 'text-indigo-200' : 'text-indigo-700'}`}>
                            {tm.sender_name} ({tm.sender_role})
                          </div>
                          <p className="whitespace-pre-wrap">{tm.body}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
                <form onSubmit={sendMsgReply} className="flex gap-2 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={2000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write your reply..."
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={replySending || replyText.trim().length < 2}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {replySending ? 'Sending...' : 'Send Reply'}
                  </button>
                </form>
              </div>
            ) : (
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {messages.length === 0 ? <EmptyState message="No messages yet." /> : messages.map((m) => (
                  <div key={m.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-slate-900">{m.subject}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{m.sender_name} → {m.recipient_name}</div>
                      <p className="text-sm text-slate-700 mt-1">{m.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openMsgThread(m.id)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
                    >
                      Open Reply
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    // PERSONAL MANAGEMENT (Profile, Workload, Settings, Change Password, Help)
    if (
      activeTab === 'profile' ||
      activeTab === 'workload' ||
      activeTab === 'settings' ||
      activeTab === 'change-password' ||
      activeTab === 'personal' ||
      activeTab === 'help'
    ) {
      const personalTab: PersonalTab = activeTab === 'personal' ? 'profile' : activeTab;
      return (
        <TeacherAccountView
          activeTab={personalTab}
          onChangeTab={(tab) => navigate(tab)}
          teacherProfile={data.teacherProfile}
          assignedClasses={data.assignedClasses}
          timetable={data.timetable}
          onOpenMessages={() => navigate('messages')}
        />
      );
    }

    return <EmptyState message="Select a section from the sidebar." />;
  };

  // ─── Layout ───────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 print:h-auto print:overflow-visible print:bg-white">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-20 bg-black/50 lg:hidden print:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar — desktop always visible, mobile slide-in */}
      <div className={`fixed inset-y-0 left-0 z-30 transition-transform duration-200 lg:static lg:translate-x-0 print:hidden ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <Sidebar />
      </div>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden print:overflow-visible">
        {/* Top bar */}
        <header className="bg-white border-b border-slate-200 px-4 py-3 flex items-center gap-4 shrink-0 print:hidden">
          <button type="button" onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100">
            <Menu className="w-5 h-5" />
          </button>
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={headerSearch}
              onChange={(e) => setHeaderSearch(e.target.value)}
              placeholder="Search classes, subjects, or portal tabs..."
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
            {headerSearch.trim().length >= 1 && (
              <div className="absolute left-0 right-0 mt-1.5 z-40 rounded-xl bg-white border border-slate-200 shadow-lg max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                {uniqueSections
                  .filter((c) => `${c.grade_name} ${c.section_name} ${c.subject_name}`.toLowerCase().includes(headerSearch.toLowerCase()))
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setAttSectionId(c.section_id);
                        navigate('attendance');
                        setHeaderSearch('');
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-indigo-50 text-xs flex items-center justify-between"
                    >
                      <span className="font-semibold text-slate-800">{c.grade_name} – {c.section_name}</span>
                      <span className="text-indigo-600 font-medium">Take Attendance</span>
                    </button>
                  ))}
                {NAV_GROUPS.flatMap((g) => g.items)
                  .filter((it) => it.label.toLowerCase().includes(headerSearch.toLowerCase()))
                  .slice(0, 6)
                  .map((it) => (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => {
                        navigate(it.key);
                        setHeaderSearch('');
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 text-xs flex items-center justify-between"
                    >
                      <span className="font-medium text-slate-700">{it.label}</span>
                      <span className="text-slate-400">Section</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3">
            {/* Notifications / Messages */}
            <button
              type="button"
              onClick={() => navigate('messages')}
              title="Messages & Alerts"
              className="relative p-2 rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <Bell className="w-5 h-5" />
              {(data?.unreadMessagesCount ?? 0) > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">{data?.unreadMessagesCount}</span>
              )}
            </button>
            {/* User chip & quick actions */}
            <div className="flex items-center gap-2 pl-3 border-l border-slate-200">
              <button
                type="button"
                onClick={() => navigate('settings')}
                title="Settings & Preferences"
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-indigo-600 transition"
              >
                <Settings className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate('change-password')}
                title="Change Password"
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-indigo-600 transition"
              >
                <Lock className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate('profile')}
                className="flex items-center gap-2 rounded-xl hover:bg-slate-50 px-1.5 py-1 transition"
              >
                <div className="w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center text-white text-sm font-bold">
                  {data?.teacherProfile?.full_name?.charAt(0) ?? 'T'}
                </div>
                <div className="hidden sm:block text-right">
                  <div className="text-sm font-semibold text-slate-900 leading-tight">{data?.teacherProfile?.full_name ?? 'Teacher'}</div>
                  <div className="text-xs text-slate-400 leading-tight">Teacher</div>
                </div>
              </button>
            </div>
          </div>
        </header>

        {/* Content */}
        <main className="flex-1 overflow-y-auto p-6">
          {/* Alerts */}
          {notice && (
            <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />{notice}
              <button type="button" onClick={() => setNotice('')} className="ml-auto"><X className="w-4 h-4" /></button>
            </div>
          )}
          {error && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />{error}
              <button type="button" onClick={() => setError('')} className="ml-auto"><X className="w-4 h-4" /></button>
            </div>
          )}
          {renderContent()}
        </main>
      </div>
    </div>
  );
}
