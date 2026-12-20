'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ShieldAlert, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { useTranslation } from '@/lib/i18n';

export default function AccountRecoveryPage() {
  const { t } = useTranslation('auth');
  const [stage, setStage] = useState<'INITIATE' | 'COMPLETE' | 'DONE'>('INITIATE');
  const [username, setUsername] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleInitiate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{ resetToken: string }>('/auth/recovery/initiate', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          recoveryCode: recoveryCode.trim(),
        }),
      });
      setResetToken(res.resetToken);
      setStage('COMPLETE');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors:INVALID_MFA_CODE'));
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiFetch('/auth/recovery/complete', {
        method: 'POST',
        body: JSON.stringify({ resetToken, newPassword }),
      });
      setStage('DONE');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors:VALIDATION_ERROR'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f6fc] p-6">
      <div className="w-full max-w-md executive-card p-8">
        <div className="flex items-center justify-between gap-2 mb-5">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-600"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {t('common:goToLogin')}
          </Link>
          <LanguageSwitcher compact />
        </div>

        <div className="flex items-center gap-3 mb-5">
          <div className="h-10 w-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {t('recoveryPageTitle')}
            </h1>
            <p className="text-xs text-slate-500">
              {t('recoveryPageSubtitle')}
            </p>
          </div>
        </div>

        {stage === 'INITIATE' && (
          <form onSubmit={handleInitiate} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('username')}
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('usernamePlaceholder')}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('mfaRecoveryCode')}
              </label>
              <input
                type="text"
                required
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                placeholder="AMHS-XXXXX-XXXXX"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono outline-none focus:border-indigo-500"
              />
            </div>
            {error && (
              <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
            >
              {busy ? t('verifying') : t('recoveryStep1')}
            </button>
          </form>
        )}

        {stage === 'COMPLETE' && (
          <form onSubmit={handleComplete} className="space-y-4">
            <p className="text-xs text-slate-600">
              {t('recoveryStep2')}
            </p>
            <input
              type="password"
              required
              minLength={12}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t('newPassword')}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
            {error && (
              <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
            >
              {busy ? t('verifying') : t('resetPasswordBtn')}
            </button>
          </form>
        )}

        {stage === 'DONE' && (
          <div className="text-center space-y-4 py-4">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h2 className="text-base font-bold text-slate-900">
              {t('common:completed')}
            </h2>
            <p className="text-xs text-slate-600">
              {t('recoverySuccess')}
            </p>
            <Link
              href="/login"
              className="inline-block w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
            >
              {t('common:goToLogin')}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
