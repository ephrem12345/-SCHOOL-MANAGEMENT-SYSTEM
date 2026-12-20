'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, RotateCcw } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface BookRow {
  id: string;
  isbn: string;
  title: string;
  author: string;
  category: string;
  grade_level: number | null;
  total_copies: number;
  available_copies: number;
  shelf_code: string;
}

interface LoanRow {
  id: string;
  book_title: string;
  isbn: string;
  student_code: string;
  student_name: string;
  borrowed_at: string;
  due_date: string;
  returned_at: string | null;
  fine_etb: string;
  status: string;
}

interface StudentOption {
  id: string;
  student_code: string;
  full_name: string;
  section_name: string;
}

interface ReservationRow {
  id: string;
  book_title: string;
  isbn: string;
  available_copies: number;
  requester_name: string;
  status: string;
  requested_at: string;
}

export default function LibraryPortalPage() {
  const { hasPermission, calendarMode, language } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('library.manage');

  const [books, setBooks] = useState<BookRow[]>([]);
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Issue Book form
  const [issueBookId, setIssueBookId] = useState('');
  const [issueStudentId, setIssueStudentId] = useState('');
  const [issueDueDate, setIssueDueDate] = useState('2026-12-30');

  // Add Book form
  const [isbn, setIsbn] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('SCIENCE');
  const [copies, setCopies] = useState('15');
  const [shelf, setShelf] = useState('S-12-09');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [booksRes, loansRes, resvRes] = await Promise.all([
        apiFetch<{ books: BookRow[] }>('/portals/library/books'),
        apiFetch<{ loans: LoanRow[] }>('/portals/library/loans').catch(() => ({ loans: [] })),
        apiFetch<{ reservations: ReservationRow[] }>('/library/reservations').catch(() => ({ reservations: [] })),
      ]);
      setBooks(booksRes.books);
      setLoans(loansRes.loans);
      setReservations(resvRes.reservations);
      if (booksRes.books[0] && !issueBookId) setIssueBookId(booksRes.books[0].id);

      if (canManage) {
        const stuRes = await apiFetch<{ students: StudentOption[] }>('/registrar/students').catch(() => ({
          students: [],
        }));
        setStudents(stuRes.students);
        if (stuRes.students[0] && !issueStudentId) setIssueStudentId(stuRes.students[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canManage, issueBookId, issueStudentId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAddBook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/portals/library/books', {
        method: 'POST',
        body: JSON.stringify({
          isbn,
          title,
          author,
          category,
          totalCopies: Number(copies),
          shelfCode: shelf,
        }),
      });
      setIsbn('');
      setTitle('');
      setAuthor('');
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/portals/library/loans/issue', {
        method: 'POST',
        body: JSON.stringify({
          bookId: issueBookId,
          studentId: issueStudentId,
          dueDate: issueDueDate,
        }),
      });
      setNotice(t('common:createdSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleReturn = async (loanId: string, fineEtb: number) => {
    try {
      const res = await apiFetch<{ fineInvoicedEtb: number }>(`/portals/library/loans/${loanId}/return`, {
        method: 'POST',
        body: JSON.stringify({ fineEtb }),
      });
      setNotice(
        res.fineInvoicedEtb > 0
          ? `${t('common:updatedSuccess')} (${formatEtbCurrency(res.fineInvoicedEtb, language)})`
          : t('common:updatedSuccess')
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleReserveBook = async (bookId: string, titleText: string) => {
    try {
      await apiFetch('/library/reservations', {
        method: 'POST',
        body: JSON.stringify({ bookId }),
      });
      setNotice(`${t('reserveBook')}: ${titleText}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleReservationDecision = async (id: string, status: 'FULFILLED' | 'CANCELLED') => {
    try {
      await apiFetch(`/library/reservations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.library')}</h1>
          <p className="text-xs text-slate-500 mt-1">
            {t('libSubtitle')}
          </p>
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && (
          <div className="space-y-6">
            {canManage && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleIssue} className="executive-card p-5 space-y-3 text-xs">
                  <h2 className="text-sm font-bold text-slate-900">{t('libIssueBookTitle')}</h2>
                  <select value={issueBookId} onChange={(e) => setIssueBookId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    {books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} ({b.available_copies}/{b.total_copies} {t('libAvailSuffix')})
                      </option>
                    ))}
                  </select>
                  <select value={issueStudentId} onChange={(e) => setIssueStudentId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.student_code} • {s.section_name})
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <input type="date" value={issueDueDate} onChange={(e) => setIssueDueDate(e.target.value)} className="flex-1 rounded-xl border border-slate-200 px-3 py-2" />
                    <button type="submit" disabled={!issueBookId || !issueStudentId} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('borrowBook')}
                    </button>
                  </div>
                </form>

                <form onSubmit={handleAddBook} className="executive-card p-5 space-y-3 text-xs">
                  <h2 className="text-sm font-bold text-slate-900">{t('libRegisterTitle')}</h2>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" required value={isbn} onChange={(e) => setIsbn(e.target.value)} placeholder={t('libIsbnPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2 font-mono" />
                    <input type="text" required value={shelf} onChange={(e) => setShelf(e.target.value)} placeholder={t('libShelfPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  </div>
                  <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('libBookTitlePlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <div className="grid grid-cols-3 gap-2">
                    <input type="text" required value={author} onChange={(e) => setAuthor(e.target.value)} placeholder={t('libAuthorPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                    <input type="text" required value={category} onChange={(e) => setCategory(e.target.value)} placeholder={t('common:category')} className="rounded-xl border border-slate-200 px-3 py-2" />
                    <input type="number" min={1} required value={copies} onChange={(e) => setCopies(e.target.value)} placeholder={t('libCopiesPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  </div>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800">
                    {t('libAddVolumeBtn')}
                  </button>
                </form>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-indigo-600" /> {t('libHoldingsTitle')} ({books.length})
                </h2>
                <div className="space-y-2">
                  {books.map((b) => (
                    <div key={b.id} className="p-3 rounded-xl bg-slate-50 flex justify-between items-center gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{b.title}</div>
                        <div className="text-slate-500">{t('libIsbnPlaceholder')} {b.isbn} • {b.author} • {t('libShelfPlaceholder')} {b.shelf_code}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold">
                          {b.available_copies} / {b.total_copies}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReserveBook(b.id, b.title)}
                          className="px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 font-semibold hover:bg-indigo-50"
                        >
                          {t('reserveBook')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('libActiveLoansTitle')}</h2>
                {loans.length === 0 ? (
                  <EmptyState message={t('libNoLoans')} />
                ) : (
                  <div className="space-y-2">
                    {loans.map((l) => (
                      <div key={l.id} className="p-3 rounded-xl bg-slate-50 flex flex-wrap justify-between items-center gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{l.book_title}</div>
                          <div className="text-slate-500">{l.student_name} ({l.student_code}) • {t('libDuePrefix')} {formatSchoolDate(l.due_date, calendarMode, language)}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={l.status} />
                          {canManage && l.status !== 'RETURNED' && (
                            <>
                              <button type="button" onClick={() => handleReturn(l.id, 0)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">
                                <RotateCcw className="w-3 h-3" /> {t('returnBook')}
                              </button>
                              <button type="button" onClick={() => handleReturn(l.id, 120)} className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-semibold">
                                {t('libReturnFineBtn')}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">{t('libReservationQueueTitle')} ({reservations.length})</h2>
              {reservations.length === 0 ? (
                <EmptyState message={t('libNoReservations')} />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {reservations.map((r) => (
                    <div key={r.id} className="p-3 rounded-xl bg-slate-50 flex flex-wrap justify-between items-center gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{r.book_title}</div>
                        <div className="text-slate-500">{t('libRequestedByPrefix')} {r.requester_name} • {t('libIsbnPlaceholder')} {r.isbn}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={r.status} />
                        {canManage && r.status === 'QUEUED' && (
                          <>
                            <button type="button" onClick={() => handleReservationDecision(r.id, 'FULFILLED')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">{t('libFulfillBtn')}</button>
                            <button type="button" onClick={() => handleReservationDecision(r.id, 'CANCELLED')} className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 font-semibold">{t('common:cancel')}</button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
