'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { GraduationCap, CheckCircle2, Search, Calendar, ShieldCheck, ArrowRight, Megaphone } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { usePortal } from '@/components/PortalContext';
import { useTranslation } from '@/lib/i18n';

interface PublicSchoolInfo {
  school: {
    code: string;
    name: string;
    academicYear: string;
    admissionsOpenFor: string;
    ethiopianDateToday: string;
    stats: { students: string; teachers: string; sections: string };
  };
  grades: Array<{ id: string; level: number; name: string; stream: string; sections_count: number }>;
  announcements: Array<{ id: string; title: string; body: string; priority: string; published_at: string | null }>;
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

export default function PublicAdmissionsPage() {
  const [info, setInfo] = useState<PublicSchoolInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  // Admission Application state
  const [applicantFullName, setApplicantFullName] = useState('');
  const [gender, setGender] = useState<'M' | 'F'>('F');
  const [dob, setDob] = useState('2011-05-10');
  const [applyingGradeId, setApplyingGradeId] = useState('');
  const { language } = usePortal();
  const { t } = useTranslation('public');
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

  // Status Tracker state
  const [trackCode, setTrackCode] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackErr, setTrackErr] = useState('');
  const [trackResult, setTrackResult] = useState<StatusLookupResult | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await apiFetch<PublicSchoolInfo>(`/public/school-info?lang=${encodeURIComponent(language)}`);
        setInfo(res);
        if (res.grades.length > 0) setApplyingGradeId(res.grades[0]!.id);
      } catch (err) {
        setLoadErr(err instanceof ApiError ? err.message : t('common:loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, [language, t]);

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
      setGuardianName('');
      setGuardianPhone('');
      setGuardianEmail('');
    } catch (err) {
      setSubmitErr(err instanceof ApiError ? err.message : 'Submission failed.');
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
      setTrackErr(err instanceof ApiError ? err.message : 'Application code not found.');
    } finally {
      setTrackLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Hero */}
      <header className="bg-gradient-to-br from-indigo-950 via-indigo-900 to-slate-900 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
                <GraduationCap className="w-6 h-6 text-indigo-200" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">{t('common:brandFull')} ({t('common:brandTitle')})</h1>
                <p className="text-xs text-indigo-200">
                  {info?.school.ethiopianDateToday || 'Aykel, Ethiopia'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <LanguageSwitcher compact className="bg-white/95 rounded-xl px-2 py-0.5 text-slate-900" />
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-indigo-950 text-xs font-bold hover:bg-indigo-50 transition"
              >
                {t('ctaPortalLogin')}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-8 pb-4 items-center">
            <div className="lg:col-span-2 space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-semibold">
                <Calendar className="w-3.5 h-3.5" />
                {info?.school.admissionsOpenFor || '2019 E.C.'} {t('applyTitle')}
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                {t('heroTitle')}
              </h2>
              <p className="text-sm text-indigo-100/90 max-w-2xl">
                {t('applySubtitle')}
              </p>
            </div>
            {info && (
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-white/10 backdrop-blur p-3.5 border border-white/10">
                  <div className="text-[11px] text-indigo-200">{t('statsStudents')}</div>
                  <div className="text-xl font-bold mt-0.5">{info.school.stats.students}</div>
                </div>
                <div className="rounded-2xl bg-white/10 backdrop-blur p-3.5 border border-white/10">
                  <div className="text-[11px] text-indigo-200">{t('statsTeachers')}</div>
                  <div className="text-xl font-bold mt-0.5">{info.school.stats.teachers}</div>
                </div>
                <div className="rounded-2xl bg-white/10 backdrop-blur p-3.5 border border-white/10">
                  <div className="text-[11px] text-indigo-200">{t('statsSections')}</div>
                  <div className="text-xl font-bold mt-0.5">{info.school.stats.sections}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 cols: Public Online Application Form */}
        <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <h3 className="text-lg font-bold text-slate-900">{t('applyTitle')}</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-5">
            {t('applySubtitle')}
          </p>

          {loadErr && (
            <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{loadErr}</div>
          )}

          {createdCode && (
            <div className="mb-6 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-bold text-emerald-900">{t('common:completed')}</div>
                <div className="text-emerald-800">
                  {t('applicationSubmittedMsg')}{' '}
                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-emerald-100">{createdCode}</span>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleApply} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('applicantFullName')} *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={applicantFullName}
                  onChange={(e) => setApplicantFullName(e.target.value)}
                  placeholder="Lidya Teshome Assefa"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t('gender')} *</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'M' | 'F')}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="F">{t('genderFemale')}</option>
                    <option value="M">{t('genderMale')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t('dob')} *</label>
                  <input
                    type="date"
                    required
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('applyingGrade')} *</label>
                <select
                  required
                  value={applyingGradeId}
                  onChange={(e) => setApplyingGradeId(e.target.value)}
                  disabled={loading}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {(info?.grades ?? []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.stream})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('preferredStream')}</label>
                <select
                  value={preferredStream}
                  onChange={(e) => setPreferredStream(e.target.value as typeof preferredStream)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="GENERAL">Grades 9–10</option>
                  <option value="NATURAL_SCIENCE">Natural Science (11–12)</option>
                  <option value="SOCIAL_SCIENCE">Social Science (11–12)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('shiftPreference')}</label>
                <select
                  value={shiftPreference}
                  onChange={(e) => setShiftPreference(e.target.value as typeof shiftPreference)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="REGULAR_FULL_DAY">08:00–15:45</option>
                  <option value="MORNING_HALF_DAY">08:00–12:30</option>
                  <option value="AFTERNOON_HALF_DAY">13:00–17:30</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('instructionMedium')}</label>
                <select
                  value={medium}
                  onChange={(e) => setMedium(e.target.value as typeof medium)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="ENGLISH">English</option>
                  <option value="AMHARIC">አማርኛ</option>
                  <option value="AFAN_OROMO">Afaan Oromoo</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('previousSchool')}</label>
                <input
                  type="text"
                  required
                  value={previousSchool}
                  onChange={(e) => setPreviousSchool(e.target.value)}
                  placeholder={t('previousSchool')}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t('previousAvgScore')}</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={previousAvgScore}
                    onChange={(e) => setPreviousAvgScore(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{t('faydaIdMasked')}</label>
                  <input
                    type="text"
                    value={faydaIdMasked}
                    onChange={(e) => setFaydaIdMasked(e.target.value)}
                    placeholder="FAY-****-1234"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('homeAddress')} *</label>
              <input
                type="text"
                required
                minLength={3}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Kebele 02, Aykel / Chilga"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-500"
              />
            </div>

            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('guardianName')} *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  placeholder="Ato / W/ro ..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('guardianRelationship')}</label>
                <select
                  value={guardianRelationship}
                  onChange={(e) => setGuardianRelationship(e.target.value as typeof guardianRelationship)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="PARENT">Parent / Legal Guardian</option>
                  <option value="MOTHER">Mother</option>
                  <option value="FATHER">Father</option>
                  <option value="GUARDIAN">Guardian</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('guardianPhone')} *</label>
                <input
                  type="text"
                  required
                  minLength={7}
                  value={guardianPhone}
                  onChange={(e) => setGuardianPhone(e.target.value)}
                  placeholder="+251-918-..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('guardianEmail')}</label>
                <input
                  type="email"
                  value={guardianEmail}
                  onChange={(e) => setGuardianEmail(e.target.value)}
                  placeholder="parent@example.et"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {submitErr && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">{submitErr}</div>
            )}

            <button
              type="submit"
              disabled={submitting || !applyingGradeId}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? t('common:submitting') : t('submitApplicationBtn')}
            </button>
          </form>
        </section>

        {/* Right Col: Application Tracker + Public Notices */}
        <aside className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Search className="w-4 h-4 text-indigo-600" />
              <span>{t('trackTab')}</span>
            </div>
            <p className="text-xs text-slate-500">
              {t('trackingCodeInput')}
            </p>
            <form onSubmit={handleTrack} className="flex gap-2">
              <input
                type="text"
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder="APP-2019-..."
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={trackLoading}
                className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                {trackLoading ? '...' : t('checkStatusBtn')}
              </button>
            </form>
            {trackErr && <div className="text-xs text-rose-600">{trackErr}</div>}
            {trackResult && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-indigo-700">{trackResult.applicationCode}</span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold text-[11px]">
                    {trackResult.status}
                  </span>
                </div>
                <div className="text-slate-700">{t('applicantFullName')}: <strong>{trackResult.applicantMasked}</strong></div>
                <div className="text-slate-600">{t('applyingGrade')}: {trackResult.applyingGrade}</div>
                {trackResult.assignedSection && (
                  <div className="text-emerald-700 font-semibold">{t('academic:section')}: {trackResult.assignedSection}</div>
                )}
                {trackResult.reviewNotes && <div className="text-slate-500 italic">{trackResult.reviewNotes}</div>}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Megaphone className="w-4 h-4 text-indigo-600" />
              <span>{t('announcementsTitle')}</span>
            </div>
            {(info?.announcements ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">{t('common:emptyDescription')}</p>
            ) : (
              <div className="space-y-3">
                {(info?.announcements ?? []).map((a) => (
                  <div key={a.id} className="rounded-xl bg-slate-50 p-3 border border-slate-100">
                    <div className="text-xs font-bold text-slate-900">{a.title}</div>
                    <p className="text-[11px] text-slate-600 mt-1 line-clamp-3">{a.body}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{t('auth:httpOnlySessionNote')}</span>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}
