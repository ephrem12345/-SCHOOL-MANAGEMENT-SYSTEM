'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface HealthData {
  visits: Array<{ id: string; student_code: string; student_name: string; ethiopian_date: string; chief_complaint: string; clinical_assessment: string; treatment_given: string; disposition: string }>;
  medicalProfiles: Array<{ id: string; student_code: string; student_name: string; blood_group: string; allergy_flags: string; immunization_status: string }>;
  students: Array<{ id: string; student_code: string; full_name: string }>;
}

export default function HealthPortalPage() {
  const { t } = useTranslation('operations');
  const [data, setData] = useState<HealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [studentId, setStudentId] = useState('');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [clinicalAssessment, setClinicalAssessment] = useState('');
  const [treatmentGiven, setTreatmentGiven] = useState('');
  const [disposition, setDisposition] = useState<'RETURN_TO_CLASS' | 'REST' | 'GUARDIAN_PICKUP' | 'HOSPITAL_REFERRAL'>('RETURN_TO_CLASS');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<HealthData>('/health/overview');
      setData(res);
      if (res.students[0] && !studentId) setStudentId(res.students[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('healthLoadError'));
    } finally {
      setLoading(false);
    }
  }, [studentId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const logVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/health/visits', {
        method: 'POST',
        body: JSON.stringify({ studentId, chiefComplaint, clinicalAssessment, treatmentGiven, disposition }),
      });
      setChiefComplaint('');
      setClinicalAssessment('');
      setTreatmentGiven('');
      setNotice(t('healthVisitSaved'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('healthVisitSaveFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.health')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('healthPortalSubtitle')}</p>
          <p className="text-[11px] font-medium text-emerald-700 mt-1">{t('medical.rlsBanner')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <form onSubmit={logVisit} className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">{t('recordClinicVisit')}</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                  {data.students.map((st) => <option key={st.id} value={st.id}>{st.student_code} — {st.full_name}</option>)}
                </select>
                <input type="text" required value={chiefComplaint} onChange={(e) => setChiefComplaint(e.target.value)} placeholder={t('medical.chiefComplaint')} className="rounded-xl border border-slate-200 px-3 py-2" />
                <select value={disposition} onChange={(e) => setDisposition(e.target.value as typeof disposition)} className="rounded-xl border border-slate-200 px-3 py-2">
                  <option value="RETURN_TO_CLASS">{t('healthDispositionReturn')}</option>
                  <option value="REST">{t('healthDispositionRest')}</option>
                  <option value="GUARDIAN_PICKUP">{t('healthDispositionPickup')}</option>
                  <option value="HOSPITAL_REFERRAL">{t('healthDispositionHospital')}</option>
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input type="text" required value={clinicalAssessment} onChange={(e) => setClinicalAssessment(e.target.value)} placeholder={t('healthClinicalAssessmentPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                <input type="text" required value={treatmentGiven} onChange={(e) => setTreatmentGiven(e.target.value)} placeholder={t('healthTreatmentPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('common:save')}</button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('healthVisitsTitle')} ({data.visits.length})</h2>
                {data.visits.map((v) => (
                  <div key={v.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1">
                    <div className="flex justify-between">
                      <strong>{v.student_name} ({v.student_code})</strong>
                      <StatusBadge status={v.disposition} />
                    </div>
                    <div className="text-slate-600">{v.chief_complaint} — {v.treatment_given}</div>
                    <div className="text-[11px] text-slate-400">{v.ethiopian_date}</div>
                  </div>
                ))}
              </div>
              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('studentMedicalProfile')}</h2>
                {data.medicalProfiles.map((mp) => (
                  <div key={mp.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <div>
                      <div className="font-bold">{mp.student_name} ({mp.blood_group})</div>
                      <div className="text-slate-600">{t('healthAllergiesPrefix')} {mp.allergy_flags}</div>
                    </div>
                    <StatusBadge status={mp.immunization_status} />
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
