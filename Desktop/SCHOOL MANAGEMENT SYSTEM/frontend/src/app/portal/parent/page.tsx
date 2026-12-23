'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Users, FileDown, Wallet, MessageSquare, CheckCircle2, CalendarCheck } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface ChildSummary {
  id: string;
  student_code: string;
  full_name: string;
  grade_name: string;
  section_name: string;
  attendance_rate: string;
  gpa_avg: string;
  relationship: string;
  sibling_discount_pct: string;
}

interface ParentPortalData {
  children: ChildSummary[];
  selectedChild: ChildSummary | null;
  timetable: Array<{ id: string; day_of_week: string; period_number: number; ethiopian_time_label: string; subject_name: string; teacher_name: string }>;
  attendance: Array<{ attendance_date: string; ethiopian_date: string; status: string; remarks: string | null }>;
  assignments: Array<{ id: string; title: string; subject_name: string; due_date: string; submission_status: string | null; score: string | null }>;
  reportCards: Array<{ id: string; academic_year: string; term: string; version_no: number; avg_score: string; letter_grade: string; rank_in_section: number | null; verification_code: string; subject_breakdown: Array<{ subject: string; score: number; grade: string }> }>;
  invoices: Array<{ id: string; invoice_number: string; fee_title: string | null; term_label: string; gross_amount_etb: string; discount_etb: string; paid_amount_etb: string; ethiopian_due_date: string; status: string }>;
  payments: Array<{ id: string; invoice_number: string; receipt_number: string | null; amount_etb: string; payment_method: string; external_reference: string; status: string }>;
  announcements: Array<{ id: string; title: string; body: string; priority: string; confirmed_read: boolean }>;
  childTeachers: Array<{ user_id: string; full_name: string; subject_name: string }>;
}

export default function ParentPortalPage() {
  const { calendarMode, language, hasPermission, user } = usePortal();
  const { t } = useTranslation('operations');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [data, setData] = useState<ParentPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canAccess = hasPermission('portal.parent.view') || user?.roleCode === 'PARENT';

  // Proof of Payment form
  const [proofInvoiceId, setProofInvoiceId] = useState('');
  const [proofMethod, setProofMethod] = useState<'TELEBIRR' | 'CBE_BIRR' | 'CHAPA' | 'BANK_TRANSFER'>('TELEBIRR');
  const [proofAmount, setProofAmount] = useState('');
  const [proofRef, setProofRef] = useState('');

  // Direct Message form
  const [msgTeacherId, setMsgTeacherId] = useState('');
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');

  const load = useCallback(async () => {
    if (!canAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = selectedStudentId ? `?studentId=${selectedStudentId}` : '';
      const res = await apiFetch<ParentPortalData>(`/portals/parent${qs}`);
      setData(res);
      if (!selectedStudentId && res.selectedChild) setSelectedStudentId(res.selectedChild.id);
      const firstOpen = res.invoices.find((i) => i.status === 'UNPAID' || i.status === 'OVERDUE' || i.status === 'PARTIAL');
      if (firstOpen) {
        setProofInvoiceId(firstOpen.id);
        setProofAmount(
          String(
            Math.max(
              0,
              Number(firstOpen.gross_amount_etb) - Number(firstOpen.discount_etb) - Number(firstOpen.paid_amount_etb)
            )
          )
        );
      } else {
        setProofInvoiceId('');
      }
      if (res.childTeachers[0] && !msgTeacherId) setMsgTeacherId(res.childTeachers[0].user_id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canAccess, selectedStudentId, msgTeacherId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const submitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/finance/payments/proof', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: proofInvoiceId,
          amountEtb: Number(proofAmount),
          paymentMethod: proofMethod,
          externalReference: proofRef,
          proofNote: `Submitted via AMHSMS Parent Family Portal`,
        }),
      });
      setNotice(t('common:createdSuccess'));
      setProofRef('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.selectedChild) return;
    try {
      await apiFetch('/portals/messages', {
        method: 'POST',
        body: JSON.stringify({
          recipientUserId: msgTeacherId,
          relatedStudentId: data.selectedChild.id,
          subject: msgSubject,
          body: msgBody,
        }),
      });
      setMsgSubject('');
      setMsgBody('');
      setNotice(`${t('common:createdSuccess')} (${data.selectedChild.full_name})`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const confirmRead = async (annId: string) => {
    await apiFetch(`/portals/announcements/${annId}/confirm-read`, { method: 'POST' });
    await load();
  };

  const downloadPdf = async (path: string) => {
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

  const outstandingEtb = (data?.invoices ?? []).reduce(
    (sum, inv) =>
      sum + Math.max(0, Number(inv.gross_amount_etb) - Number(inv.discount_etb) - Number(inv.paid_amount_etb)),
    0
  );

  if (!canAccess) {
    return (
      <PortalShell>
        <div className="flex items-center justify-center min-h-[40vh] text-center px-4">
          <div>
            <p className="text-lg font-semibold text-slate-700">{t('errors:FORBIDDEN')}</p>
            <p className="text-sm text-slate-500 mt-1">{t('common:errorTitle')}</p>
          </div>
        </div>
      </PortalShell>
    );
  }

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.parent')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('parSubtitle')}
            </p>
          </div>
          {data && data.children.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                <Users className="w-4 h-4" /> {t('parMyChildren')}
              </span>
              {data.children.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedStudentId(ch.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                    data.selectedChild?.id === ch.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ch.full_name} ({ch.section_name})
                </button>
              ))}
            </div>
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

        {!loading && data?.selectedChild && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('parChildClassCode')}</div>
                <div className="text-sm font-bold text-slate-900 mt-1">
                  {data.selectedChild.grade_name} • {data.selectedChild.section_name}
                </div>
                <div className="text-[11px] font-mono text-indigo-600">{data.selectedChild.student_code}</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('academic:studentAttendance')}</div>
                <div className="text-xl font-bold text-emerald-700 mt-1">{data.selectedChild.attendance_rate}%</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('academic:academicPerformance')}</div>
                <div className="text-xl font-bold text-indigo-700 mt-1">{data.selectedChild.gpa_avg}%</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('parOutstandingFees')}</div>
                <div className="text-xl font-bold text-rose-600 mt-1">{formatEtbCurrency(outstandingEtb, language)}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Attendance & Assignments */}
              <div className="executive-card p-6 space-y-4">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CalendarCheck className="w-4 h-4 text-indigo-600" /> {t('parAttendanceAssignments')}
                </h2>
                <div className="space-y-2 text-xs">
                  {data.attendance.slice(0, 6).map((a) => (
                    <div key={a.attendance_date} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50">
                      <div>
                        <span className="font-semibold">{formatSchoolDate(a.attendance_date, calendarMode, language)} • {a.ethiopian_date}</span>
                        {a.remarks && <div className="text-[11px] text-rose-700">{a.remarks}</div>}
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                  ))}
                </div>
                <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                  <div className="font-bold text-slate-800">{t('parHomeworkTitle')}</div>
                  {data.assignments.map((asg) => (
                    <div key={asg.id} className="flex justify-between p-2.5 rounded-xl bg-slate-50">
                      <span>{asg.title} ({asg.subject_name})</span>
                      <StatusBadge status={asg.submission_status || 'NOT_SUBMITTED'} />
                    </div>
                  ))}
                </div>
              </div>

              {/* Report Cards */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('parPublishedReports')}</h2>

                {/* Semester component marks */}
                {data.selectedChild && (() => {
                  const childId = data.selectedChild!.id;
                  return (
                    <ChildSemesterResults
                      studentId={childId}
                      studentName={data.selectedChild!.full_name}
                      studentCode={data.selectedChild!.student_code}
                      gradeName={data.selectedChild!.grade_name}
                      sectionName={data.selectedChild!.section_name}
                    />
                  );
                })()}

                {data.reportCards.length === 0 ? (
                  <EmptyState message={t('parNoReports')} />
                ) : (
                  data.reportCards.map((rc) => (
                    <div key={rc.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{rc.academic_year} • {rc.term}</div>
                          <div className="text-slate-600">{t('academic:stuAvgLabel')}: {rc.avg_score}% ({rc.letter_grade}) • #{rc.rank_in_section}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadPdf(`/academics/report-cards/${rc.id}/pdf`)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
                        >
                          <FileDown className="w-3.5 h-3.5" /> PDF
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {rc.subject_breakdown.map((sb) => (
                          <div key={sb.subject} className="bg-white rounded-lg p-2 border border-slate-100 flex justify-between">
                            <span>{sb.subject}</span>
                            <strong>{sb.score}% ({sb.grade})</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Fees & Payment Proof Submission + Direct Messaging */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-4 text-xs">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-600" /> {t('parFeesProofsReceipts')}
                </h2>
                <div className="space-y-2">
                  {data.invoices.map((inv) => (
                    <div key={inv.id} className="p-3 rounded-xl bg-slate-50 flex justify-between items-center">
                      <div>
                        <div className="font-bold text-slate-900">{inv.fee_title || inv.term_label}</div>
                        <div className="text-slate-500">
                          {inv.invoice_number} • {t('libDuePrefix')} {inv.ethiopian_due_date}
                          {Number(inv.discount_etb) > 0 && ` • ${t('parSiblingDiscount')} -${formatEtbCurrency(inv.discount_etb, language)}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold">{formatEtbCurrency(Number(inv.gross_amount_etb) - Number(inv.discount_etb), language)}</div>
                        <StatusBadge status={inv.status} />
                      </div>
                    </div>
                  ))}
                </div>

                {proofInvoiceId && (
                  <form onSubmit={submitProof} className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                    <div className="font-bold text-indigo-950">{t('parSubmitProofTitle')}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <select value={proofMethod} onChange={(e) => setProofMethod(e.target.value as typeof proofMethod)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                        <option value="TELEBIRR">{t('cashierMethodTelebirr')}</option>
                        <option value="CBE_BIRR">{t('cashierMethodCbeBirr')}</option>
                        <option value="CHAPA">{t('parChapaMethod')}</option>
                        <option value="BANK_TRANSFER">{t('parBankSlipMethod')}</option>
                      </select>
                      <input type="number" required value={proofAmount} onChange={(e) => setProofAmount(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5" placeholder={t('parAmountPlaceholder')} />
                    </div>
                    <input type="text" required minLength={3} value={proofRef} onChange={(e) => setProofRef(e.target.value)} placeholder={t('parTxRefPlaceholder')} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono" />
                    <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('parSubmitProofBtn')}
                    </button>
                  </form>
                )}

                {data.payments.some((p) => p.status === 'CONFIRMED') && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <div className="font-bold text-slate-800">{t('parOfficialReceipts')}</div>
                    {data.payments
                      .filter((p) => p.status === 'CONFIRMED')
                      .map((p) => (
                        <div key={p.id} className="flex justify-between items-center p-2 rounded-lg bg-emerald-50/60">
                          <span className="font-mono font-semibold text-emerald-800">
                            {p.receipt_number} ({formatEtbCurrency(p.amount_etb, language)} • {p.payment_method})
                          </span>
                          <button type="button" onClick={() => downloadPdf(`/finance/payments/${p.id}/receipt.pdf`)} className="text-indigo-700 font-semibold hover:underline">
                            {t('downloadReceiptPdf')}
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="executive-card p-6 space-y-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-indigo-600" /> {t('parMessageTeachersTitle')}
                  </h2>
                  <Link
                    href="/messages"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {t('inboxOpenReplyBtn')}
                  </Link>
                </div>
                <form onSubmit={sendMessage} className="space-y-2.5">
                  <select value={msgTeacherId} onChange={(e) => setMsgTeacherId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    {data.childTeachers.map((tr) => (
                      <option key={`${tr.user_id}-${tr.subject_name}`} value={tr.user_id}>
                        {tr.full_name} ({tr.subject_name})
                      </option>
                    ))}
                  </select>
                  <input type="text" required value={msgSubject} onChange={(e) => setMsgSubject(e.target.value)} placeholder={t('academic:subject')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <textarea rows={2} required value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder={t('parMessagePlaceholder')} className="w-full rounded-xl border border-slate-200 p-2.5" />
                  <button type="submit" disabled={!msgTeacherId} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    {t('parSendTeacherMsgBtn')}
                  </button>
                </form>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="font-bold text-slate-800">{t('announcementsTitle')}</div>
                  {data.announcements.map((a) => (
                    <div key={a.id} className="p-3 rounded-xl bg-slate-50 flex justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{a.title}</div>
                        <p className="text-slate-600 mt-0.5">{a.body}</p>
                      </div>
                      {!a.confirmed_read ? (
                        <button type="button" onClick={() => confirmRead(a.id)} className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold h-fit shrink-0">
                          {t('parConfirmReadBtn')}
                        </button>
                      ) : (
                        <span className="text-emerald-700 font-semibold shrink-0">{t('parConfirmedLabel')}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <WorkflowInboxPanel
              defaultWorkflowType="PARENT_TO_TEACHER"
              workflowLabel={t('academic:parentToTeacher')}
              relatedStudentId={data.selectedChild?.id}
            />
          </>
        )}
      </div>
    </PortalShell>
  );
}

// ─── Child Semester Results (parent view) ────────────────────────────────────

interface SemResult {
  semester: string; exam_type: string; academic_year: string;
  subject_name: string; subject_code: string;
  classwork: string | null; homework: string | null; quiz: string | null;
  test: string | null; midterm: string | null; total: string | null;
}

function ChildSemesterResults({
  studentId, studentName, studentCode, gradeName, sectionName,
}: {
  studentId: string; studentName: string; studentCode: string;
  gradeName: string; sectionName: string;
}) {
  const [results, setResults] = useState<SemResult[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!studentId) return;
    apiFetch<{ results: SemResult[] }>(`/academics/semester-marks/student/${studentId}`)
      .then((r) => { setResults(r.results); setLoaded(true); })
      .catch(() => setLoaded(true));
  }, [studentId]);

  if (!loaded || results.length === 0) return null;

  // Group by semester
  const groups = new Map<string, SemResult[]>();
  for (const r of results) {
    const key = `${r.academic_year} — ${r.semester} (${r.exam_type})`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  return (
    <div className="space-y-3">
      {Array.from(groups.entries()).map(([groupKey, rows]) => {
        const avg = rows.reduce((s, r) => s + parseFloat(r.total ?? '0'), 0) / rows.length;
        return (
          <div key={groupKey} className="rounded-xl border border-indigo-100 bg-indigo-50/40 overflow-hidden">
            <div className="px-4 py-2.5 bg-indigo-600 text-white flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="font-bold text-sm">My Child's Academic Results</div>
                <div className="text-[11px] text-indigo-200">
                  {studentName} · {studentCode} · Grade: {gradeName}, Section: {sectionName}
                </div>
              </div>
              <div className="text-xs text-indigo-200">{rows[0]?.academic_year}</div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-white/60 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Subject</th>
                    <th className="px-3 py-2 text-center">First Sem</th>
                    <th className="px-3 py-2 text-center">Second Sem</th>
                    <th className="px-3 py-2 text-center font-bold text-slate-700">Annual Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-indigo-100">
                  {rows.map((r) => {
                    const total = parseFloat(r.total ?? '0');
                    return (
                      <tr key={r.subject_name} className="bg-white/50">
                        <td className="px-3 py-2 font-medium text-slate-900">{r.subject_name}</td>
                        <td className="px-3 py-2 text-center font-mono">{r.semester === 'First Semester' ? r.total ?? '—' : '—'}</td>
                        <td className="px-3 py-2 text-center font-mono">{r.semester === 'Second Semester' ? r.total ?? '—' : '—'}</td>
                        <td className="px-3 py-2 text-center font-bold text-indigo-700">{r.total ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2 bg-white/60 border-t border-indigo-100">
              <div className={`text-xs font-bold ${avg >= 85 ? 'text-emerald-700' : avg >= 65 ? 'text-blue-700' : 'text-amber-700'}`}>
                Your child's results are available. ✓
              </div>
              <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 px-3 py-1.5 rounded-lg hover:bg-indigo-50">
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>
                Print
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
