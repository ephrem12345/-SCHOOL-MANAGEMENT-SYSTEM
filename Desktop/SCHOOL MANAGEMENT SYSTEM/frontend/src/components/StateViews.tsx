'use client';

import React from 'react';
import { AlertTriangle, RefreshCw, Inbox } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';

export function LoadingState({ message }: { message?: string }) {
  const { t } = useTranslation('common');
  return (
    <div className="executive-card p-10 flex flex-col items-center justify-center gap-3">
      <div className="h-8 w-8 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin" />
      <p className="text-sm text-slate-500 font-medium">{message ?? t('loading')}</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation('common');
  return (
    <div className="executive-card p-8 border-rose-200 bg-rose-50/40 flex flex-col items-center justify-center text-center gap-3">
      <div className="h-11 w-11 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center">
        <AlertTriangle className="w-5 h-5" />
      </div>
      <div>
        <h4 className="text-sm font-semibold text-slate-900">{t('errorTitle')}</h4>
        <p className="text-xs text-slate-600 mt-1">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" /> {t('retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ message }: { message?: string }) {
  const { t } = useTranslation('common');
  return (
    <div className="executive-card p-10 flex flex-col items-center justify-center text-center gap-2">
      <Inbox className="w-8 h-8 text-slate-300" />
      <p className="text-sm font-medium text-slate-700">{t('emptyTitle')}</p>
      <p className="text-xs text-slate-500">{message ?? t('emptyDescription')}</p>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation('common');
  const s = (status || '').toUpperCase();
  let cls = 'bg-slate-100 text-slate-700';
  let label = status.replace(/_/g, ' ');
  if (
    ['APPROVED', 'ACTIVE', 'PUBLISHED', 'SUCCESS', 'OPERATIONAL', 'HEALTHY', 'SECURE', 'COMPLIANT', 'PASS', 'LEVEL_3_PLUS', 'COMPLETED', 'ON_TRACK'].includes(s)
  ) {
    cls = 'bg-emerald-50 text-emerald-700 border border-emerald-200';
    if (s === 'APPROVED') label = t('approved');
    else if (s === 'ACTIVE') label = t('active');
    else if (s === 'PUBLISHED') label = t('published');
    else if (s === 'COMPLETED') label = t('completed');
    else if (s === 'VERIFIED') label = t('verified');
  } else if (
    ['PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'SCHEDULED', 'ATTENTION', 'VERIFIED', 'MARKS_SUBMITTED', 'RETURNED_FOR_CORRECTION', 'WARNING'].includes(s)
  ) {
    cls = 'bg-amber-50 text-amber-700 border border-amber-200';
    if (s === 'PENDING') label = t('pending');
    else if (s === 'VERIFIED') label = t('verified');
  } else if (
    ['REJECTED', 'DENIED', 'FAILURE', 'DISABLED', 'LOCKED_TEMP', 'CRITICAL', 'HIGH', 'WITHDRAWN'].includes(s)
  ) {
    cls = 'bg-rose-50 text-rose-700 border border-rose-200';
    if (s === 'REJECTED') label = t('rejected');
  } else if (s === 'DRAFT') {
    label = t('draft');
  }
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${cls}`}>
      {label}
    </span>
  );
}
