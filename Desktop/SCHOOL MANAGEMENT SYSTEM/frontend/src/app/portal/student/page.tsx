'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Calendar, FileDown, CheckCircle2, ClipboardList, MessageSquare, Receipt } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface StudentPortalData {
  student: {
    id: string;
    student_code: string;
    full_name: string;
    grade_name: string;
    section_name: string;
    attendance_rate: string;
    gpa_avg: string;
    academic_year: string;
  };
  timetable: Array<{
    id: string;
    day_of_week: string;
    period_number: number;
    ethiopian_time_label: string;
    subject_name: string;
    teacher_name: string;
    room_code: string;
  }>;
  attendance: Array<{ attendance_date: string; ethiopian_date: string; status: string; remarks: string | null }>;
  assignments: Array<{
    id: string;
    title: string;
    instructions: string;
    subject_name: string;
    teacher_name: string;
    due_date: string;
    max_points: string;
    my_submission_status: string | null;
    my_score: string | null;
    my_feedback: string | null;
  }>;
  materials: Array<{ id: string; title: string; topic: string | null; subject_name: string; material_type: string; content_summary: string }>;
  reportCards: Array<{
    id: string;
    academic_year: string;
    term: string;
    version_no: number;
    avg_score: string;
    letter_grade: string;
    rank_in_section: number | null;
    total_students_in_section: number | null;
    verification_code: string;
    subject_breakdown: Array<{ subject: string; score: number; grade: string }>;
  }>;
  invoices: Array<{
    id: string;
    invoice_number: string;
    fee_title: string | null;
    term_label: string;
    gross_amount_etb: string;
    discount_etb: string;
    paid_amount_etb: string;
    ethiopian_due_date: string;
    status: string;
    latest_receipt_payment_id: string | null;
  }>;
  libraryLoans: Array<{ id: string; book_title: string; isbn: string; borrowed_at: string; due_date: string; status: string }>;
  announcements: Array<{ id: string; title: string; body: string; priority: string; confirmed_read: boolean }>;
}

export default function StudentPortalPage() {
  const { calendarMode, language, hasPermission, user } = usePortal();
  const { t } = useTranslation('academic');
  const [data, setData] = useState<StudentPortalData | null>(null);
  const [tab, setTab] = useState<'overview' | 'assignments' | 'results' | 'fees'>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [semesterResults, setSemesterResults] = useState<Array<{
    semester: string; exam_type: string; academic_year: string;
    subject_name: string; subject_code: string;
    classwork: string | null; homework: string | null; quiz: string | null;
    test: string | null; midterm: string | null; total: string | null;
  }>>([]);
  const [notice, setNotice] = useState('');
  const [subText, setSubText] = useState<Record<string, string>>({});

  const canAccess = hasPermission('portal.student.view') || user?.roleCode === 'STUDENT';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const portalData = await apiFetch<StudentPortalData>('/portals/student');
      setData(portalData);
      // Also load semester marks if student id is known
      if (portalData.student?.id) {
        try {
          const semRes = await apiFetch<{ results: typeof semesterResults }>(
            `/academics/semester-marks/student/${portalData.student.id}`
          );
          setSemesterResults(semRes.results);
        } catch { /* non-critical — no approved marks yet */ }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (canAccess) load();
    else setLoading(false);
  }, [canAccess, load]);

  if (!canAccess) {
    return (
      <div className="flex items-center justify-center min-h-[40vh] text-center px-4">
        <div>
          <p className="text-lg font-semibold text-slate-700">Access Denied</p>
          <p className="text-sm text-slate-500 mt-1">This portal is for students only.</p>
        </div>
      </div>
    );
  }
  const submitWork = async (assignmentId: string) => {
    const text = (subText[assignmentId] || '').trim();
    if (text.length < 3) return;
    try {
      const res = await apiFetch<{ status: string }>(`/academics/assignments/${assignmentId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ submissionText: text }),
      });
      setNotice(`${t('common:submittedSuccess', { defaultValue: t('common:createdSuccess') })} (${res.status})`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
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

  const confirmRead = async (annId: string) => {
    await apiFetch(`/portals/announcements/${annId}/confirm-read`, { method: 'POST' });
    await load();
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.student')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {data ? `${data.student.full_name} (${data.student.student_code}) • ${data.student.grade_name} • ${data.student.section_name}` : t('stuSubtitleDefault')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/messages"
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 inline-flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              {t('operations:inboxOpenReplyBtn')}
            </Link>
            {[
              ['overview', t('stuTabOverview')],
              ['assignments', t('stuTabAssignments')],
              ['results', t('stuTabResults')],
              ['fees', t('stuTabFees')],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k as typeof tab)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  tab === k ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-700'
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
        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('stuCumulativeGpa')}</div>
                <div className="text-xl font-bold text-indigo-700 mt-1">{data.student.gpa_avg}%</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('studentAttendance')}</div>
                <div className="text-xl font-bold text-emerald-700 mt-1">{data.student.attendance_rate}%</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('stuPublishedAssignments')}</div>
                <div className="text-xl font-bold text-slate-900 mt-1">{data.assignments.length}</div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('stuPublishedReports')}</div>
                <div className="text-xl font-bold text-slate-900 mt-1">{data.reportCards.length}</div>
              </div>
            </div>

            {tab === 'overview' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-indigo-600" /> {t('stuWeeklyTimetable')}
                  </h2>
                  {data.timetable.length === 0 ? (
                    <EmptyState message={t('stuNoTimetable')} />
                  ) : (
                    <div className="space-y-2 text-xs">
                      {data.timetable.map((sl) => (
                        <div key={sl.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                          <div>
                            <strong className="text-indigo-700 mr-2">{sl.day_of_week} P{sl.period_number}</strong>
                            <strong className="text-slate-900">{sl.subject_name}</strong>
                            <div className="text-slate-500">{sl.teacher_name} • {t('stuRoomPrefix')} {sl.room_code}</div>
                          </div>
                          <span className="text-slate-600 font-medium">{sl.ethiopian_time_label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">{t('stuAttendanceNotices')}</h2>
                  <div className="space-y-2 text-xs">
                    {data.attendance.slice(0, 8).map((a) => (
                      <div key={a.attendance_date} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50">
                        <span>{formatSchoolDate(a.attendance_date, calendarMode, language)} ({a.ethiopian_date})</span>
                        <StatusBadge status={a.status} />
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    {data.announcements.map((a) => (
                      <div key={a.id} className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-100 text-xs flex justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{a.title}</div>
                          <p className="text-slate-600 mt-0.5">{a.body}</p>
                        </div>
                        {!a.confirmed_read && (
                          <button type="button" onClick={() => confirmRead(a.id)} className="text-indigo-700 font-semibold shrink-0 hover:underline">
                            {t('common:acknowledge')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'assignments' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-indigo-600" /> {t('stuHomeworkSubmissions')}
                  </h2>
                  {data.assignments.map((a) => (
                    <div key={a.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <strong className="text-slate-900">{a.title}</strong>
                        <StatusBadge status={a.my_submission_status || 'PENDING'} />
                      </div>
                      <div className="text-slate-500">{a.subject_name} • {t('operations:libDuePrefix')} {formatSchoolDate(a.due_date, calendarMode, language)} • {t('stuMaxPts')} {a.max_points} {t('stuPtsUnit')}</div>
                      <p className="text-slate-700">{a.instructions}</p>
                      {a.my_score !== null && (
                        <div className="text-emerald-700 font-bold">{t('stuGradeLabel')}: {a.my_score} / {a.max_points} — {a.my_feedback}</div>
                      )}
                      {!a.my_submission_status && (
                        <div className="flex gap-2 pt-1">
                          <input
                            type="text"
                            value={subText[a.id] || ''}
                            onChange={(e) => setSubText((p) => ({ ...p, [a.id]: e.target.value }))}
                            placeholder={t('stuHomeworkPlaceholder')}
                            className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5"
                          />
                          <button type="button" onClick={() => submitWork(a.id)} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold">
                            {t('common:submit')}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-indigo-600" /> {t('stuStudyGuides')}
                  </h2>
                  {data.materials.map((m) => (
                    <div key={m.id} className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                      <div className="font-bold text-slate-900">{m.title}</div>
                      <div className="text-indigo-700">{m.subject_name} • {m.material_type}</div>
                      <p className="text-slate-600">{m.content_summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'results' && (
              <div className="space-y-4">
                {/* Semester component marks */}
                {semesterResults.length > 0 && (() => {
                  // Group by semester + exam_type
                  const groups = new Map<string, typeof semesterResults>();
                  for (const r of semesterResults) {
                    const key = `${r.academic_year} — ${r.semester} (${r.exam_type})`;
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key)!.push(r);
                  }
                  return Array.from(groups.entries()).map(([groupKey, rows]) => (
                    <div key={groupKey} className="executive-card p-6 space-y-4">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                          <svg className="w-5 h-5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                          My Academic Results
                        </h3>
                        <div className="text-xs text-slate-500">
                          {data?.student.full_name} &nbsp;|&nbsp; ID: {data?.student.student_code} &nbsp;|&nbsp; Grade: {data?.student.grade_name}, Section: {data?.student.section_name} &nbsp;|&nbsp; Academic Year: {rows[0]?.academic_year}
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500">
                            <tr>
                              <th className="px-4 py-2 text-left">Subject</th>
                              <th className="px-3 py-2 text-center">Classwork<br/><span className="text-slate-400">(20%)</span></th>
                              <th className="px-3 py-2 text-center">Homework<br/><span className="text-slate-400">(10%)</span></th>
                              <th className="px-3 py-2 text-center">Quiz<br/><span className="text-slate-400">(10%)</span></th>
                              <th className="px-3 py-2 text-center">Test<br/><span className="text-slate-400">(20%)</span></th>
                              <th className="px-3 py-2 text-center">Midterm<br/><span className="text-slate-400">(40%)</span></th>
                              <th className="px-3 py-2 text-center font-bold text-slate-700">Total</th>
                              <th className="px-3 py-2 text-center">Annual Avg</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {rows.map((r) => {
                              const total = parseFloat(r.total ?? '0');
                              return (
                                <tr key={r.subject_name} className="hover:bg-slate-50">
                                  <td className="px-4 py-2.5 font-medium text-slate-900">{r.subject_name}</td>
                                  <td className="px-3 py-2.5 text-center font-mono text-slate-700">{r.classwork ?? '—'}</td>
                                  <td className="px-3 py-2.5 text-center font-mono text-slate-700">{r.homework ?? '—'}</td>
                                  <td className="px-3 py-2.5 text-center font-mono text-slate-700">{r.quiz ?? '—'}</td>
                                  <td className="px-3 py-2.5 text-center font-mono text-slate-700">{r.test ?? '—'}</td>
                                  <td className="px-3 py-2.5 text-center font-mono text-slate-700">{r.midterm ?? '—'}</td>
                                  <td className="px-3 py-2.5 text-center">
                                    <span className={`font-bold ${total >= 85 ? 'text-emerald-600' : total >= 65 ? 'text-blue-600' : 'text-amber-600'}`}>
                                      {r.total ?? '—'}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5 text-center text-slate-500">—</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {/* Performance summary */}
                      {rows.length > 0 && (() => {
                        const avg = rows.reduce((s, r) => s + parseFloat(r.total ?? '0'), 0) / rows.length;
                        const perf = avg >= 85 ? 'Excellent' : avg >= 75 ? 'Very Good' : avg >= 65 ? 'Good' : 'Needs Improvement';
                        return (
                          <div className={`rounded-xl p-4 text-center border ${avg >= 85 ? 'bg-emerald-50 border-emerald-200' : avg >= 65 ? 'bg-blue-50 border-blue-200' : 'bg-amber-50 border-amber-200'}`}>
                            <div className={`text-lg font-bold ${avg >= 85 ? 'text-emerald-700' : avg >= 65 ? 'text-blue-700' : 'text-amber-700'}`}>
                              🏆 Your Performance: {perf}
                            </div>
                            <div className="text-sm text-slate-600 mt-1">Annual Average: {avg.toFixed(0)} / 100</div>
                          </div>
                        );
                      })()}
                      <button
                        type="button"
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                      >
                        <FileDown className="w-4 h-4" /> Download My Report Card
                      </button>
                    </div>
                  ));
                })()}

                {/* Official report cards */}
                {/* Official report cards */}
                {data.reportCards.map((rc) => (
                  <div key={rc.id} className="executive-card p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">
                          {rc.academic_year} — {rc.term} (v{rc.version_no})
                        </h3>
                        <p className="text-xs text-slate-500">
                          {t('stuAvgLabel')}: <strong>{rc.avg_score}% ({rc.letter_grade})</strong> • {t('classRank')}: {rc.rank_in_section}/{rc.total_students_in_section} • {t('stuVerificationLabel')}: <span className="font-mono">{rc.verification_code}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadPdf(`/academics/report-cards/${rc.id}/pdf`)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                      >
                        <FileDown className="w-4 h-4" /> {t('downloadReportCardPdf')}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      {rc.subject_breakdown.map((sb) => (
                        <div key={sb.subject} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                          <div className="text-slate-500">{sb.subject}</div>
                          <div className="text-base font-bold text-slate-900 mt-1">{sb.score}% ({sb.grade})</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'fees' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-indigo-600" /> {t('stuFeesReceiptsTitle')}
                  </h2>
                  {data.invoices.map((inv) => (
                    <div key={inv.id} className="p-3.5 rounded-xl bg-slate-50 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{inv.fee_title || inv.term_label}</div>
                        <div className="text-slate-500">{inv.invoice_number} • {t('operations:libDuePrefix')} {inv.ethiopian_due_date}</div>
                      </div>
                      <div className="text-right space-y-1">
                        <div className="font-bold">{formatEtbCurrency(Number(inv.gross_amount_etb) - Number(inv.discount_etb), language)}</div>
                        <StatusBadge status={inv.status} />
                        {inv.latest_receipt_payment_id && (
                          <button
                            type="button"
                            onClick={() => downloadPdf(`/finance/payments/${inv.latest_receipt_payment_id}/receipt.pdf`)}
                            className="block ml-auto text-indigo-600 font-semibold hover:underline"
                          >
                            {t('operations:downloadReceiptPdf')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('stuBorrowedBooksTitle')}</h2>
                  {data.libraryLoans.length === 0 ? (
                    <EmptyState message={t('stuNoBorrowedBooks')} />
                  ) : (
                    data.libraryLoans.map((l) => (
                      <div key={l.id} className="p-3.5 rounded-xl bg-slate-50 flex justify-between">
                        <div>
                          <div className="font-bold text-slate-900">{l.book_title}</div>
                          <div className="text-slate-500">{t('operations:libIsbnPlaceholder')} {l.isbn} • {t('operations:libDuePrefix')} {formatSchoolDate(l.due_date, calendarMode, language)}</div>
                        </div>
                        <StatusBadge status={l.status} />
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <WorkflowInboxPanel
              defaultWorkflowType="STUDENT_TO_TEACHER"
              workflowLabel={t('studentToTeacher')}
            />
          </>
        )}
      </div>
    </PortalShell>
  );
}
