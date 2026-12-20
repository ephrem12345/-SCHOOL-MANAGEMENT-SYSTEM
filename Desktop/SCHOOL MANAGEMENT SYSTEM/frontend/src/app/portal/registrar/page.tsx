'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Users, ArrowUpRight, FileBadge, CheckCircle2, Clock } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface SectionRow {
  id: string;
  name: string;
  grade_id: string;
  grade_name: string;
  capacity: number;
  enrolled_count: number;
  homeroom_teacher: string;
}

interface OverviewRes {
  studentSummary: {
    active_students: number;
    new_admissions: number;
    transferred_in: number;
    transferred_out: number;
    graduated: number;
  };
  applicationSummary: {
    submitted: number;
    under_review: number;
    waitlisted: number;
    enrolled: number;
  };
  grades: Array<{ id: string; level: number; name: string; stream: string }>;
  sections: SectionRow[];
}

interface ApplicationRow {
  id: string;
  application_code: string;
  applicant_full_name: string;
  gender: string;
  dob: string;
  grade_name: string;
  applying_grade_id: string;
  preferred_stream: string;
  shift_preference: string;
  medium: string;
  previous_school: string | null;
  previous_avg_score: string | null;
  fayda_id_masked: string | null;
  guardian_name: string;
  guardian_phone: string;
  status: string;
  section_name: string | null;
  review_notes: string | null;
}

interface StudentRow {
  id: string;
  student_code: string;
  full_name: string;
  gender: string;
  grade_id: string;
  grade_name: string;
  section_id: string;
  section_name: string;
  enrollment_status: string;
  academic_year: string;
  attendance_rate: string;
  gpa_avg: string;
  shift_type: string;
  medium: string;
  guardian_name: string;
  guardian_phone: string;
  sibling_discount_pct: string;
}

interface AlumniRow {
  id: string;
  student_code: string;
  full_name: string;
  graduation_year_ec: string;
  stream: string;
  destination: string;
  contact_info: string;
}

export default function RegistrarPortalPage() {
  const { t } = useTranslation('academic');
  const [tab, setTab] = useState<'applications' | 'students' | 'promote' | 'alumni'>('applications');
  const [overview, setOverview] = useState<OverviewRes | null>(null);
  const [applications, setApplications] = useState<ApplicationRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [alumni, setAlumni] = useState<AlumniRow[]>([]);
  const [alCode, setAlCode] = useState('');
  const [alName, setAlName] = useState('');
  const [alYear, setAlYear] = useState('2017 E.C.');
  const [alStream, setAlStream] = useState('NATURAL_SCIENCE');
  const [alDest, setAlDest] = useState('University / STEM Degree');
  const [alContact, setAlContact] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Application decision controls per row
  const [targetSecByApp, setTargetSecByApp] = useState<Record<string, string>>({});
  const [noteByApp, setNoteByApp] = useState<Record<string, string>>({});

  // Student filters + New Student form
  const [stuSearch, setStuSearch] = useState('');
  const [stuStatus, setStuStatus] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGender, setNewGender] = useState<'M' | 'F'>('M');
  const [newSectionId, setNewSectionId] = useState('');
  const [newGuardian, setNewGuardian] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newDiscount, setNewDiscount] = useState('0');

  // Cohort Promotion state
  const [fromSectionId, setFromSectionId] = useState('');
  const [toSectionId, setToSectionId] = useState('');
  const [targetYear, setTargetYear] = useState('2019 E.C.');
  const [graduateCohort, setGraduateCohort] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (stuSearch.trim()) qs.set('search', stuSearch.trim());
      if (stuStatus) qs.set('status', stuStatus);
      const [ov, apps, stus, alum] = await Promise.all([
        apiFetch<OverviewRes>('/registrar/overview'),
        apiFetch<{ applications: ApplicationRow[] }>('/registrar/applications').catch(() => ({ applications: [] })),
        apiFetch<{ students: StudentRow[] }>(`/registrar/students?${qs.toString()}`),
        apiFetch<{ alumni: AlumniRow[] }>('/registrar/alumni').catch(() => ({ alumni: [] })),
      ]);
      setOverview(ov);
      setApplications(apps.applications);
      setStudents(stus.students);
      setAlumni(alum.alumni);
      if (ov.sections.length > 0) {
        if (!newSectionId) setNewSectionId(ov.sections[0]!.id);
        if (!fromSectionId) setFromSectionId(ov.sections[0]!.id);
        if (!toSectionId && ov.sections[1]) setToSectionId(ov.sections[1]!.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [stuSearch, stuStatus, newSectionId, fromSectionId, toSectionId, t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleDecision = async (app: ApplicationRow, decision: 'UNDER_REVIEW' | 'WAITLISTED' | 'ADMIT_AND_ENROLL' | 'REJECTED') => {
    setError('');
    setNotice('');
    try {
      const chosenSection =
        targetSecByApp[app.id] ||
        overview?.sections.find((s) => s.grade_id === app.applying_grade_id)?.id ||
        overview?.sections[0]?.id;
      const res = await apiFetch<{ ok: boolean; status: string; studentCode?: string }>(
        `/registrar/applications/${app.id}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            sectionId: decision === 'ADMIT_AND_ENROLL' ? chosenSection : undefined,
            reviewNotes: noteByApp[app.id] || `Updated to ${decision} by Registrar`,
          }),
        }
      );
      setNotice(
        res.studentCode
          ? `${t('common:updatedSuccess')} (${res.studentCode})`
          : `${app.application_code} • ${res.status}`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const sec = overview?.sections.find((s) => s.id === newSectionId);
    if (!sec) return;
    try {
      const res = await apiFetch<{ student: { student_code: string } }>('/registrar/students', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newName,
          gender: newGender,
          gradeId: sec.grade_id,
          sectionId: sec.id,
          guardianName: newGuardian,
          guardianPhone: newPhone,
          siblingDiscountPct: Number(newDiscount) || 0,
        }),
      });
      setNotice(`${t('common:createdSuccess')} (${res.student.student_code} • ${sec.name})`);
      setShowAddForm(false);
      setNewName('');
      setNewGuardian('');
      setNewPhone('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleUpdateStudentStatus = async (studentId: string, enrollmentStatus: string) => {
    try {
      await apiFetch(`/registrar/students/${studentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ enrollmentStatus }),
      });
      setNotice(`${t('common:updatedSuccess')} (${enrollmentStatus})`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleDownloadPdf = async (path: string) => {
    try {
      const { blob, filename } = await apiDownloadBlob(path);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ promotedCount: number; targetAcademicYear: string; graduate: boolean }>(
        '/registrar/promote',
        {
          method: 'POST',
          body: JSON.stringify({
            fromSectionId,
            targetSectionId: graduateCohort ? undefined : toSectionId,
            targetAcademicYear: targetYear,
            graduate: graduateCohort,
          }),
        }
      );
      setNotice(
        `${t('common:updatedSuccess')} (${res.promotedCount} • ${res.targetAcademicYear})`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleAddAlumni = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/registrar/alumni', {
        method: 'POST',
        body: JSON.stringify({
          studentCode: alCode,
          fullName: alName,
          graduationYearEc: alYear,
          stream: alStream,
          destination: alDest,
          contactInfo: alContact,
        }),
      });
      setAlCode('');
      setAlName('');
      setAlContact('');
      setNotice(t('common:createdSuccess'));
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.registrar')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('operations:regSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              ['applications', t('operations:regTabApps')],
              ['students', t('operations:regTabStudents')],
              ['promote', t('operations:regTabPromote')],
              ['alumni', t('operations:regTabAlumni')],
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

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={loadAll} />}
        {loading && <LoadingState />}

        {!loading && overview && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                [t('operations:regKpiActive'), overview.studentSummary.active_students],
                [t('operations:regKpiNew'), overview.studentSummary.new_admissions],
                [t('operations:regKpiPendingApps'), overview.applicationSummary.submitted + overview.applicationSummary.under_review],
                [t('operations:regKpiWaitlisted'), overview.applicationSummary.waitlisted],
                [t('operations:regKpiTransfersIn'), overview.studentSummary.transferred_in],
                [t('operations:regKpiGraduated'), overview.studentSummary.graduated],
              ].map(([lbl, val]) => (
                <div key={String(lbl)} className="executive-card p-4">
                  <div className="text-[11px] text-slate-500">{lbl}</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{val}</div>
                </div>
              ))}
            </div>

            {tab === 'applications' && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-indigo-600" />
                    {t('admissionsQueueTitle')}
                  </h2>
                  <span className="text-xs text-slate-500">{applications.length}</span>
                </div>
                {applications.length === 0 ? (
                  <EmptyState message={t('operations:regNoApps')} />
                ) : (
                  <div className="space-y-3">
                    {applications.map((app) => {
                      const matchingSecs = overview.sections.filter((s) => s.grade_id === app.applying_grade_id);
                      const secChoices = matchingSecs.length > 0 ? matchingSecs : overview.sections;
                      const handleAddAlumni = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/registrar/alumni', {
        method: 'POST',
        body: JSON.stringify({
          studentCode: alCode,
          fullName: alName,
          graduationYearEc: alYear,
          stream: alStream,
          destination: alDest,
          contactInfo: alContact,
        }),
      });
      setAlCode('');
      setAlName('');
      setAlContact('');
      setNotice('Alumni graduation & career destination record saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save alumni record.');
    }
  };

  return (
                        <div key={app.id} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-indigo-700">{app.application_code}</span>
                                <StatusBadge status={app.status} />
                              </div>
                              <div className="text-sm font-bold text-slate-900 mt-1">
                                {app.applicant_full_name} ({app.gender}) • {app.grade_name}
                              </div>
                              <div className="text-xs text-slate-600">
                                Prior School: {app.previous_school || '—'} (Avg: {app.previous_avg_score || '—'}%) • Guardian: {app.guardian_name} ({app.guardian_phone})
                              </div>
                            </div>
                            <div className="text-[11px] text-slate-500 text-right">
                              <div>Shift: {app.shift_preference}</div>
                              <div>Medium: {app.medium} • Fayda: {app.fayda_id_masked || 'Not provided'}</div>
                            </div>
                          </div>

                          {app.status !== 'ENROLLED' && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                              <select
                                value={targetSecByApp[app.id] || secChoices[0]?.id || ''}
                                onChange={(e) => setTargetSecByApp((prev) => ({ ...prev, [app.id]: e.target.value }))}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                              >
                                {secChoices.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    Place in {s.name} ({s.enrolled_count}/{s.capacity})
                                  </option>
                                ))}
                              </select>
                                <input
                                type="text"
                                placeholder={t('operations:regReviewNotePlaceholder')}
                                value={noteByApp[app.id] || ''}
                                onChange={(e) => setNoteByApp((prev) => ({ ...prev, [app.id]: e.target.value }))}
                                className="flex-1 min-w-[180px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => handleDecision(app, 'ADMIT_AND_ENROLL')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                              >
                                {t('admitAndEnroll')}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDecision(app, 'WAITLISTED')}
                                className="px-3 py-1.5 rounded-xl bg-amber-100 text-amber-800 text-xs font-semibold hover:bg-amber-200"
                              >
                                {t('waitlist')}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDecision(app, 'REJECTED')}
                                className="px-3 py-1.5 rounded-xl bg-rose-100 text-rose-800 text-xs font-semibold hover:bg-rose-200"
                              >
                                {t('common:reject')}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'students' && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={stuSearch}
                      onChange={(e) => setStuSearch(e.target.value)}
                      placeholder={t('common:searchPlaceholder')}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                    <select
                      value={stuStatus}
                      onChange={(e) => setStuStatus(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    >
                      <option value="">{t('common:all')}</option>
                      <option value="ENROLLED">{t('operations:regStatusEnrolled')}</option>
                      <option value="NEW_ADMISSION">{t('operations:regStatusNewAdmission')}</option>
                      <option value="TRANSFERRED_IN">{t('operations:regStatusTransferredIn')}</option>
                      <option value="TRANSFERRED_OUT">{t('operations:regStatusTransferredOut')}</option>
                      <option value="WITHDRAWN">{t('operations:regStatusWithdrawn')}</option>
                      <option value="GRADUATED">{t('operations:regKpiGraduated')}</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddForm((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {t('operations:regDirectEnrollBtn')}
                  </button>
                </div>

                {showAddForm && (
                  <form onSubmit={handleAddStudent} className="rounded-2xl bg-indigo-50/60 border border-indigo-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder={t('fullName')}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                    <select value={newGender} onChange={(e) => setNewGender(e.target.value as 'M' | 'F')} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                      <option value="M">{t('public:genderMale')}</option>
                      <option value="F">{t('public:genderFemale')}</option>
                    </select>
                    <select value={newSectionId} onChange={(e) => setNewSectionId(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                      {overview.sections.map((s) => (
                        <option key={s.id} value={s.id}>{s.grade_name} • {s.name}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newGuardian}
                      onChange={(e) => setNewGuardian(e.target.value)}
                      placeholder={t('public:guardianName')}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      minLength={7}
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder={t('public:guardianPhone')}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={newDiscount}
                        onChange={(e) => setNewDiscount(e.target.value)}
                        placeholder={t('operations:parSiblingDiscount')}
                        className="w-28 rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                      <button type="submit" className="flex-1 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                        {t('common:save')}
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-2 pr-3">{t('studentCode')}</th>
                        <th className="py-2 pr-3">{t('fullName')}</th>
                        <th className="py-2 pr-3">{t('section')}</th>
                        <th className="py-2 pr-3">{t('public:guardianName')}</th>
                        <th className="py-2 pr-3">{t('common:status')}</th>
                        <th className="py-2">{t('common:actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {students.slice(0, 40).map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 pr-3 font-mono text-indigo-700">{s.student_code}</td>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">{s.full_name}</td>
                          <td className="py-2.5 pr-3">{s.section_name} ({s.grade_name})</td>
                          <td className="py-2.5 pr-3">{s.guardian_name} • {s.guardian_phone}</td>
                          <td className="py-2.5 pr-3"><StatusBadge status={s.enrollment_status} /></td>
                          <td className="py-2.5 flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(`/registrar/students/${s.id}/id-card.pdf`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold"
                            >
                              <FileBadge className="w-3 h-3" /> {t('downloadIdCardPdf')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(`/registrar/students/${s.id}/certificate.pdf`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold"
                            >
                              {t('downloadCertificatePdf')}
                            </button>
                            {s.enrollment_status !== 'TRANSFERRED_OUT' && s.enrollment_status !== 'GRADUATED' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateStudentStatus(s.id, 'TRANSFERRED_OUT')}
                                className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                              >
                                {t('operations:regStatusTransferredOut')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'promote' && (
              <form onSubmit={handlePromote} className="executive-card p-6 space-y-4 max-w-2xl">
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <ArrowUpRight className="w-5 h-5 text-indigo-600" />
                  <span>{t('promoteCohort')}</span>
                </div>
                <p className="text-xs text-slate-500">
                  {t('operations:regPromoteSubtitle')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">{t('operations:regSourceSection')}</label>
                    <select
                      value={fromSectionId}
                      onChange={(e) => setFromSectionId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      {overview.sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.grade_name} • {s.name} ({s.enrolled_count})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">{t('operations:regTargetYear')}</label>
                    <input
                      type="text"
                      value={targetYear}
                      onChange={(e) => setTargetYear(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={graduateCohort}
                    onChange={(e) => setGraduateCohort(e.target.checked)}
                  />
                  {t('operations:regMarkGraduatedCheckbox')}
                </label>
                {!graduateCohort && (
                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">{t('operations:regDestSection')}</label>
                    <select
                      value={toSectionId}
                      onChange={(e) => setToSectionId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      {overview.sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.grade_name} • {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                >
                  <Users className="w-4 h-4" /> {t('operations:regExecutePromoteBtn')}
                </button>
              </form>
            )}

            {tab === 'alumni' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form onSubmit={handleAddAlumni} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('operations:regAddAlumniTitle')}</h2>
                  <input type="text" required value={alCode} onChange={(e) => setAlCode(e.target.value)} placeholder={t('studentCode')} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono" />
                  <input type="text" required value={alName} onChange={(e) => setAlName(e.target.value)} placeholder={t('fullName')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" required value={alYear} onChange={(e) => setAlYear(e.target.value)} placeholder="2017 E.C." className="rounded-xl border border-slate-200 px-3 py-2" />
                    <select value={alStream} onChange={(e) => setAlStream(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                      <option value="NATURAL_SCIENCE">Natural Science</option>
                      <option value="SOCIAL_SCIENCE">Social Science</option>
                    </select>
                  </div>
                  <input type="text" required value={alDest} onChange={(e) => setAlDest(e.target.value)} placeholder={t('operations:regAlDestPlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" value={alContact} onChange={(e) => setAlContact(e.target.value)} placeholder={t('common:phone')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <button type="submit" className="w-full py-2.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    {t('common:save')}
                  </button>
                </form>

                <div className="lg:col-span-2 executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('alumniDirectory')} ({alumni.length})</h2>
                  {alumni.length === 0 ? (
                    <EmptyState message={t('operations:regNoAlumni')} />
                  ) : (
                    <div className="space-y-2">
                      {alumni.map((a) => (
                        <div key={a.id} className="p-3 rounded-xl bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">{a.full_name} <span className="font-mono text-indigo-600">({a.student_code})</span></div>
                            <div className="text-slate-500">Class of {a.graduation_year_ec} • {a.stream} • {a.destination}</div>
                          </div>
                          {a.contact_info && <span className="text-[11px] font-mono text-slate-600">{a.contact_info}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}
