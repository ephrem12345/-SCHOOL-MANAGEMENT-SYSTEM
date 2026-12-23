'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  GraduationCap,
  Layers,
  Megaphone,
  Search,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { usePortal } from '@/components/PortalContext';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

export interface PublicSchoolInfo {
  school: {
    code: string;
    name: string;
    region?: string;
    zone?: string;
    woreda?: string;
    motto?: string;
    academicYear: string;
    admissionsOpenFor: string;
    ethiopianDateToday: string;
    stats: {
      students: string;
      teachers: string;
      sections: string;
      departments?: string;
    };
  };
  grades: Array<{
    id: string;
    level: number;
    name: string;
    stream: string;
    sections_count: number;
  }>;
  announcements: Array<{
    id: string;
    title: string;
    body: string;
    priority: string;
    published_at: string | null;
  }>;
}

interface StatusLookupResult {
  applicationCode: string;
  applicantMasked: string;
  applyingGrade: string;
  preferredStream: string;
  assignedSection: string | null;
  status: string;
  submittedAt: string;
  reviewNotes: string | null;
}

interface PublicAdmissionsPortalProps {
  mode?: 'home' | 'apply';
  showGradesOverview?: boolean;
}

export function PublicAdmissionsPortal({
  mode = 'home',
  showGradesOverview = false,
}: PublicAdmissionsPortalProps) {
  const { language, calendarMode } = usePortal();
  const { t } = useTranslation('public');

  const [info, setInfo] = useState<PublicSchoolInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  // Admission Application form state (preserving every PostgreSQL field & backend endpoint)
  const [applicantFullName, setApplicantFullName] = useState('');
  const [gender, setGender] = useState<'M' | 'F'>('F');
  const [dob, setDob] = useState('2011-05-10');
  const [applyingGradeId, setApplyingGradeId] = useState('');
  const [preferredStream, setPreferredStream] = useState<'GENERAL' | 'NATURAL_SCIENCE' | 'SOCIAL_SCIENCE'>('GENERAL');
  const [shiftPreference, setShiftPreference] = useState<'REGULAR_FULL_DAY' | 'MORNING_HALF_DAY' | 'AFTERNOON_HALF_DAY'>('REGULAR_FULL_DAY');
  const [medium, setMedium] = useState<'ENGLISH' | 'AMHARIC' | 'AFAN_OROMO'>('ENGLISH');
  const [previousSchool, setPreviousSchool] = useState('');
  const [previousAvgScore, setPreviousAvgScore] = useState('86');
  const [faydaIdMasked, setFaydaIdMasked] = useState('');
  const [address, setAddress] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [guardianRelationship, setGuardianRelationship] = useState<'PARENT' | 'FATHER' | 'MOTHER' | 'GUARDIAN'>('PARENT');

  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState('');
  const [createdCode, setCreatedCode] = useState('');

  // Separate Application Status Tracker state
  const [trackCode, setTrackCode] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackErr, setTrackErr] = useState('');
  const [trackResult, setTrackResult] = useState<StatusLookupResult | null>(null);

  const loadSchoolInfo = useCallback(async () => {
    setLoading(true);
    setLoadErr('');
    try {
      const res = await apiFetch<PublicSchoolInfo>(`/public/school-info?lang=${encodeURIComponent(language)}`);
      setInfo(res);
      if (res.grades.length > 0) {
        setApplyingGradeId((prev) => prev || res.grades[0]!.id);
      }
    } catch (err) {
      setLoadErr(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [language, t]);

  useEffect(() => {
    void loadSchoolInfo();
  }, [loadSchoolInfo]);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitErr('');
    setCreatedCode('');
    try {
      const res = await apiFetch<{ ok: boolean; applicationCode: string }>('/public/admissions/apply', {
        method: 'POST',
        body: JSON.stringify({
          applicantFullName,
          gender,
          dob,
          applyingGradeId,
          preferredStream,
          shiftPreference,
          medium,
          previousSchool,
          previousAvgScore: Number(previousAvgScore) || undefined,
          faydaIdMasked: faydaIdMasked.trim() || undefined,
          address,
          guardianName,
          guardianPhone,
          guardianEmail: guardianEmail.trim() || '',
          guardianRelationship,
        }),
      });
      setCreatedCode(res.applicationCode);
      setTrackCode(res.applicationCode);
      setApplicantFullName('');
      setAddress('');
      setPreviousSchool('');
      setFaydaIdMasked('');
      setGuardianName('');
      setGuardianPhone('');
      setGuardianEmail('');
    } catch (err) {
      setSubmitErr(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackCode.trim()) return;
    setTrackLoading(true);
    setTrackErr('');
    setTrackResult(null);
    try {
      const res = await apiFetch<StatusLookupResult>(
        `/public/admissions/status/${encodeURIComponent(trackCode.trim())}`
      );
      setTrackResult(res);
    } catch (err) {
      setTrackErr(err instanceof ApiError ? err.message : t('errors:NOT_FOUND'));
    } finally {
      setTrackLoading(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-10">
      {/* 1. School Welcome Banner */}
      <section className="amhsms-hero-banner rounded-3xl text-white p-6 sm:p-10 lg:p-12 overflow-hidden relative">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8 space-y-4">
            <div className="inline-flex flex-wrap items-center gap-2 px-3.5 py-1.5 rounded-full amhsms-badge-gold text-xs font-bold">
              <Calendar className="w-3.5 h-3.5 shrink-0 text-[#f5c344]" />
              <span>{formatSchoolDate(new Date(), calendarMode, language)}</span>
              <span aria-hidden="true">•</span>
              <span>
                {t('common:academicYearLabel')}: {info?.school.academicYear || '2018 E.C.'}
              </span>
              <span aria-hidden="true">•</span>
              <span>
                {info?.school.admissionsOpenFor || '2019 E.C.'} {t('applyTab')}
              </span>
            </div>

            <div className="text-xs font-bold uppercase tracking-widest text-[#f5c344]">
              {t('heroBadge')}
            </div>

            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-white">
              {t('heroTitle')}
            </h1>

            <p className="text-sm sm:text-base text-blue-100 max-w-2xl leading-relaxed">
              {mode === 'home' ? t('heroSubtitle') : t('applySubtitle')}
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <a href="#admission-application" className="amhsms-btn-gold">
                {t('ctaApply')}
                <ArrowRight className="w-4 h-4" />
              </a>
              <a
                href="#application-tracker"
                className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-white/10 border border-[#f5c344]/40 text-white text-sm font-semibold hover:bg-white/20 transition"
              >
                <Search className="w-4 h-4 text-[#f5c344]" />
                {t('ctaTrackApp')}
              </a>
              <Link
                href="/login"
                className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-white text-[#071c3d] text-sm font-bold shadow hover:bg-blue-50 transition"
              >
                {t('ctaPortalLogin')}
              </Link>
              {mode === 'home' && (
                <Link
                  href="/about"
                  className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl border border-white/25 text-blue-100 text-sm font-semibold hover:bg-white/10 transition"
                >
                  {t('ctaAbout')}
                </Link>
              )}
            </div>
          </div>

          {/* Live School Statistics Panel */}
          <div className="lg:col-span-4 grid grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-white/10 border border-[#f5c344]/25 backdrop-blur-sm p-4">
              <GraduationCap className="w-5 h-5 text-[#f5c344] mb-2" />
              <div className="text-2xl font-extrabold text-white">
                {info?.school.stats.students ?? '—'}
              </div>
              <div className="text-xs text-blue-100 mt-0.5">{t('statsStudents')}</div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-[#f5c344]/25 backdrop-blur-sm p-4">
              <Users className="w-5 h-5 text-[#f5c344] mb-2" />
              <div className="text-2xl font-extrabold text-white">
                {info?.school.stats.teachers ?? '—'}
              </div>
              <div className="text-xs text-blue-100 mt-0.5">{t('statsTeachers')}</div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-[#f5c344]/25 backdrop-blur-sm p-4">
              <BookOpen className="w-5 h-5 text-[#f5c344] mb-2" />
              <div className="text-2xl font-extrabold text-white">
                {info?.school.stats.sections ?? '—'}
              </div>
              <div className="text-xs text-blue-100 mt-0.5">{t('statsSections')}</div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-[#f5c344]/25 backdrop-blur-sm p-4">
              <Building2 className="w-5 h-5 text-[#f5c344] mb-2" />
              <div className="text-2xl font-extrabold text-white">
                {info?.school.stats.departments ?? '13'}
              </div>
              <div className="text-xs text-blue-100 mt-0.5">{t('statsDepartments')}</div>
            </div>
          </div>
        </div>
      </section>

      {loading && !info && <LoadingState />}
      {!loading && loadErr && <ErrorState message={loadErr} onRetry={() => void loadSchoolInfo()} />}

      {/* 2. Centered, Responsive Admission Application Card (4 Organized Sections) */}
      <section id="admission-application" className="scroll-mt-24">
        <div className="max-w-4xl mx-auto amhsms-card overflow-hidden">
          <div className="bg-gradient-to-r from-[#071c3d] via-[#0f3460] to-[#16488a] px-6 sm:px-8 py-5 border-b-4 border-[#d4a017] text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-[#f5c344]/15 border border-[#f5c344]/50 flex items-center justify-center shrink-0">
                <GraduationCap className="w-5 h-5 text-[#f5c344]" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight">
                  {t('applyTitle')}
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">{t('applySubtitle')}</p>
              </div>
            </div>
            <span className="inline-flex items-center px-3 py-1 rounded-full amhsms-badge-gold text-[11px] font-bold">
              {info?.school.admissionsOpenFor || '2019 E.C.'}
            </span>
          </div>

          <div className="p-5 sm:p-8 space-y-6">
            {createdCode && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-emerald-900">{t('common:completed')}</div>
                  <div className="text-emerald-800">
                    {t('applicationSubmittedMsg')}{' '}
                    <span className="font-mono font-bold px-2.5 py-0.5 rounded bg-emerald-100 text-emerald-950 border border-emerald-200">
                      {createdCode}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleApply} className="space-y-6">
              {/* Section 1: Personal Information */}
              <fieldset className="amhsms-section-panel space-y-4">
                <legend className="px-2 inline-flex items-center gap-2 text-sm font-extrabold text-[#071c3d]">
                  <span className="inline-flex items-center justify-center h-6 w-6 rounded-lg bg-[#0f3460] text-[#f5c344] text-xs font-extrabold">
                    1
                  </span>
                  <User className="w-4 h-4 text-[#1d4ed8]" />
                  <span>{t('sectionPersonalInfo')}</span>
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="apply-fullname" className="amhsms-label">
                      {t('applicantFullName')} *
                    </label>
                    <input
                      id="apply-fullname"
                      type="text"
                      required
                      minLength={3}
                      value={applicantFullName}
                      onChange={(e) => setApplicantFullName(e.target.value)}
                      placeholder="Lidya Teshome Assefa"
                      className="amhsms-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="apply-gender" className="amhsms-label">
                      {t('gender')} *
                    </label>
                    <select
                      id="apply-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as 'M' | 'F')}
                      className="amhsms-input"
                    >
                      <option value="F">{t('genderFemale')}</option>
                      <option value="M">{t('genderMale')}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="apply-dob" className="amhsms-label">
                      {t('dob')} *
                    </label>
                    <input
                      id="apply-dob"
                      type="date"
                      required
                      value={dob}
                      onChange={(e) => setDob(e.target.value)}
                      className="amhsms-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="apply-fayda" className="amhsms-label">
                      {t('faydaIdMasked')}
                    </label>
                    <input
                      id="apply-fayda"
                      type="text"
                      value={faydaIdMasked}
                      onChange={(e) => setFaydaIdMasked(e.target.value)}
                      placeholder="FAY-****-1234"
                      className="amhsms-input font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor="apply-address" className="amhsms-label">
                      {t('homeAddress')} *
                    </label>
                    <input
                      id="apply-address"
                      type="text"
                      required
                      minLength={3}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Kebele 02, Aykel / Chilga"
                      className="amhsms-input"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 2: Academic Information */}
              <fieldset className="amhsms-section-panel space-y-4">
                <legend className="px-2 inline-flex items-center gap-2 text-sm font-extrabold text-[#071c3d]">
                  <span className="inline-flex items-center justify-center h-6 w-6 rounded-lg bg-[#0f3460] text-[#f5c344] text-xs font-extrabold">
                    2
                  </span>
                  <BookOpen className="w-4 h-4 text-[#1d4ed8]" />
                  <span>{t('sectionAcademicInfo')}</span>
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="apply-grade" className="amhsms-label">
                      {t('applyingGrade')} *
                    </label>
                    <select
                      id="apply-grade"
                      required
                      value={applyingGradeId}
                      onChange={(e) => setApplyingGradeId(e.target.value)}
                      disabled={loading || !(info?.grades.length)}
                      className="amhsms-input"
                    >
                      {(info?.grades ?? []).map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.stream})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="apply-stream" className="amhsms-label">
                      {t('preferredStream')}
                    </label>
                    <select
                      id="apply-stream"
                      value={preferredStream}
                      onChange={(e) => setPreferredStream(e.target.value as typeof preferredStream)}
                      className="amhsms-input"
                    >
                      <option value="GENERAL">Grades 9–10</option>
                      <option value="NATURAL_SCIENCE">Natural Science (11–12)</option>
                      <option value="SOCIAL_SCIENCE">Social Science (11–12)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="apply-shift" className="amhsms-label">
                      {t('shiftPreference')}
                    </label>
                    <select
                      id="apply-shift"
                      value={shiftPreference}
                      onChange={(e) => setShiftPreference(e.target.value as typeof shiftPreference)}
                      className="amhsms-input"
                    >
                      <option value="REGULAR_FULL_DAY">08:00–15:45</option>
                      <option value="MORNING_HALF_DAY">08:00–12:30</option>
                      <option value="AFTERNOON_HALF_DAY">13:00–17:30</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="apply-medium" className="amhsms-label">
                      {t('instructionMedium')}
                    </label>
                    <select
                      id="apply-medium"
                      value={medium}
                      onChange={(e) => setMedium(e.target.value as typeof medium)}
                      className="amhsms-input"
                    >
                      <option value="ENGLISH">English</option>
                      <option value="AMHARIC">አማርኛ</option>
                      <option value="AFAN_OROMO">Afaan Oromoo</option>
                    </select>
                  </div>
                </div>
              </fieldset>

              {/* Section 3: Previous Education */}
              <fieldset className="amhsms-section-panel space-y-4">
                <legend className="px-2 inline-flex items-center gap-2 text-sm font-extrabold text-[#071c3d]">
                  <span className="inline-flex items-center justify-center h-6 w-6 rounded-lg bg-[#0f3460] text-[#f5c344] text-xs font-extrabold">
                    3
                  </span>
                  <Award className="w-4 h-4 text-[#1d4ed8]" />
                  <span>{t('sectionPreviousEducation')}</span>
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="apply-prev-school" className="amhsms-label">
                      {t('previousSchool')} *
                    </label>
                    <input
                      id="apply-prev-school"
                      type="text"
                      required
                      value={previousSchool}
                      onChange={(e) => setPreviousSchool(e.target.value)}
                      placeholder={t('previousSchool')}
                      className="amhsms-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="apply-prev-score" className="amhsms-label">
                      {t('previousAvgScore')}
                    </label>
                    <input
                      id="apply-prev-score"
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={previousAvgScore}
                      onChange={(e) => setPreviousAvgScore(e.target.value)}
                      className="amhsms-input"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 4: Parent/Guardian Information */}
              <fieldset className="amhsms-section-panel space-y-4">
                <legend className="px-2 inline-flex items-center gap-2 text-sm font-extrabold text-[#071c3d]">
                  <span className="inline-flex items-center justify-center h-6 w-6 rounded-lg bg-[#0f3460] text-[#f5c344] text-xs font-extrabold">
                    4
                  </span>
                  <Users className="w-4 h-4 text-[#1d4ed8]" />
                  <span>{t('sectionGuardianInfo')}</span>
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="apply-guardian-name" className="amhsms-label">
                      {t('guardianName')} *
                    </label>
                    <input
                      id="apply-guardian-name"
                      type="text"
                      required
                      minLength={3}
                      value={guardianName}
                      onChange={(e) => setGuardianName(e.target.value)}
                      placeholder="Ato / W/ro ..."
                      className="amhsms-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="apply-guardian-rel" className="amhsms-label">
                      {t('guardianRelationship')}
                    </label>
                    <select
                      id="apply-guardian-rel"
                      value={guardianRelationship}
                      onChange={(e) => setGuardianRelationship(e.target.value as typeof guardianRelationship)}
                      className="amhsms-input"
                    >
                      <option value="PARENT">Parent / Legal Guardian</option>
                      <option value="MOTHER">Mother</option>
                      <option value="FATHER">Father</option>
                      <option value="GUARDIAN">Guardian</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="apply-guardian-phone" className="amhsms-label">
                      {t('guardianPhone')} *
                    </label>
                    <input
                      id="apply-guardian-phone"
                      type="text"
                      required
                      minLength={7}
                      value={guardianPhone}
                      onChange={(e) => setGuardianPhone(e.target.value)}
                      placeholder="+251-918-..."
                      className="amhsms-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="apply-guardian-email" className="amhsms-label">
                      {t('guardianEmail')}
                    </label>
                    <input
                      id="apply-guardian-email"
                      type="email"
                      value={guardianEmail}
                      onChange={(e) => setGuardianEmail(e.target.value)}
                      placeholder="parent@example.et"
                      className="amhsms-input"
                    />
                  </div>
                </div>
              </fieldset>

              {submitErr && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-700">
                  {submitErr}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="inline-flex items-center gap-2 text-xs text-slate-500">
                  <ShieldCheck className="w-4 h-4 text-[#0f3460] shrink-0" />
                  <span>{t('auth:httpOnlySessionNote')}</span>
                </div>
                <button
                  type="submit"
                  disabled={submitting || !applyingGradeId}
                  className="amhsms-btn-primary w-full sm:w-auto px-7"
                >
                  <span>{submitting ? t('common:submitting') : t('submitApplicationBtn')}</span>
                  <ArrowRight className="w-4 h-4 text-[#f5c344]" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>

      {/* 3. Separate Application Tracking Card + Professional School Announcements */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Application Tracking Card */}
        <div
          id="application-tracker"
          className="lg:col-span-5 amhsms-card overflow-hidden scroll-mt-24"
        >
          <div className="bg-gradient-to-r from-[#071c3d] to-[#0f3460] px-6 py-4 border-b-2 border-[#d4a017] text-white flex items-center gap-2.5">
            <Search className="w-5 h-5 text-[#f5c344] shrink-0" />
            <h2 className="text-base font-extrabold">{t('trackTab')}</h2>
          </div>

          <div className="p-6 space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">{t('trackingCodeInput')}</p>

            <form onSubmit={handleTrack} className="space-y-3">
              <div>
                <label htmlFor="track-code-input" className="amhsms-label">
                  {t('trackTab')}
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    id="track-code-input"
                    type="text"
                    value={trackCode}
                    onChange={(e) => setTrackCode(e.target.value)}
                    placeholder="APP-2019-..."
                    className="amhsms-input font-mono flex-1"
                  />
                  <button
                    type="submit"
                    disabled={trackLoading || !trackCode.trim()}
                    className="amhsms-btn-gold shrink-0 px-5"
                  >
                    <Search className="w-4 h-4" />
                    <span>{trackLoading ? '...' : t('checkStatusBtn')}</span>
                  </button>
                </div>
              </div>
            </form>

            {trackErr && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {trackErr}
              </div>
            )}

            {trackResult && (
              <div className="rounded-2xl bg-blue-50/70 border border-blue-200 p-4 text-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-200/70">
                  <span className="font-mono font-extrabold text-[#0f3460] text-sm">
                    {trackResult.applicationCode}
                  </span>
                  <StatusBadge status={trackResult.status} />
                </div>
                <div className="space-y-1.5 text-slate-700">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">{t('applicantFullName')}:</span>
                    <strong className="text-[#071c3d] text-right">{trackResult.applicantMasked}</strong>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">{t('applyingGrade')}:</span>
                    <span className="font-semibold text-right">{trackResult.applyingGrade}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">{t('preferredStream')}:</span>
                    <span className="font-semibold text-right">{trackResult.preferredStream.replace(/_/g, ' ')}</span>
                  </div>
                  {trackResult.assignedSection && (
                    <div className="flex justify-between gap-2 text-emerald-700 font-bold">
                      <span>{t('academic:section')}:</span>
                      <span>{trackResult.assignedSection}</span>
                    </div>
                  )}
                </div>
                {trackResult.reviewNotes && (
                  <div className="pt-2 border-t border-blue-200/70 text-slate-600 italic">
                    {trackResult.reviewNotes}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* School Announcements Card */}
        <div
          id="announcements"
          className="lg:col-span-7 amhsms-card overflow-hidden scroll-mt-24"
        >
          <div className="px-6 py-4 bg-gradient-to-r from-slate-50 to-blue-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#0f3460] text-[#f5c344] flex items-center justify-center">
                <Megaphone className="w-4 h-4" />
              </div>
              <h2 className="text-base font-extrabold text-[#071c3d]">{t('announcementsTitle')}</h2>
            </div>
            <Link
              href="/contact"
              className="text-xs font-bold text-[#0f3460] hover:text-[#1d4ed8] hover:underline"
            >
              {t('ctaContact')} →
            </Link>
          </div>

          <div className="p-6 space-y-3.5">
            {(info?.announcements ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">{t('common:emptyDescription')}</p>
            ) : (
              (info?.announcements ?? []).map((a) => (
                <article
                  key={a.id}
                  className="rounded-xl bg-slate-50/80 border border-slate-200 border-l-4 border-l-[#d4a017] p-4 space-y-2 hover:bg-white hover:border-blue-200 transition"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#071c3d]">{a.title}</h3>
                    <div className="flex items-center gap-2">
                      {a.published_at && (
                        <span className="text-[11px] text-slate-500">
                          {formatSchoolDate(a.published_at, calendarMode, language)}
                        </span>
                      )}
                      <StatusBadge status={a.priority} />
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{a.body}</p>
                </article>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 4. MoE Secondary Streams & Grade Levels Overview (on School Home) */}
      {showGradesOverview && info && (
        <section className="amhsms-card overflow-hidden">
          <div className="px-6 py-4 bg-gradient-to-r from-slate-50 to-blue-50/70 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#0f3460] text-[#f5c344] flex items-center justify-center">
                <Layers className="w-4 h-4" />
              </div>
              <h2 className="text-base font-extrabold text-[#071c3d]">{t('gradesOfferedTitle')}</h2>
            </div>
            <Link
              href="/about"
              className="text-xs font-bold text-[#0f3460] hover:text-[#1d4ed8] hover:underline"
            >
              {t('ctaAbout')} →
            </Link>
          </div>
          <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {info.grades.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200 px-4 py-3.5 text-xs hover:border-blue-300 transition"
              >
                <div>
                  <div className="font-extrabold text-[#071c3d] text-sm">{g.name}</div>
                  <div className="text-slate-500 mt-0.5">{g.stream.replace(/_/g, ' ')}</div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0f3460] font-bold whitespace-nowrap">
                  {g.sections_count} {t('academic:section')}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
