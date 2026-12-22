'use client';

/**
 * Force-password-change page — /change-password
 *
 * Rendered when the backend returns code: 'MUST_CHANGE_PASSWORD' (HTTP 403)
 * on any authenticated request. PortalContext intercepts this code and
 * redirects here. After a successful POST to /auth/change-password the user
 * is redirected to their portal home.
 *
 * Security:
 *  - The backend route POST /auth/change-password allows sessions with
 *    must_change_password=true specifically so the user can change their password.
 *  - Current password is required to prevent session hijacking attacks.
 *  - Password history of the last 5 passwords is checked server-side.
 *  - After success, must_change_password is cleared and the user continues normally.
 */

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useTranslation('operations');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 10) {
      setError(t('mustChangePasswordNewLabel'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('recoveryMismatch', { defaultValue: 'New passwords do not match.' }));
      return;
    }

    setLoading(true);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setSuccess(true);
      // Brief pause so user sees the success message, then navigate home
      setTimeout(() => router.replace('/'), 1800);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 to-indigo-50 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-100 p-8 space-y-6">
        {/* Icon + heading */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-100 flex items-center justify-center">
            <ShieldCheck className="w-7 h-7 text-indigo-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">{t('mustChangePasswordTitle')}</h1>
          <p className="text-sm text-slate-500">{t('mustChangePasswordNotice')}</p>
        </div>

        {success ? (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-4 text-sm text-emerald-800 text-center font-semibold">
            {t('mustChangePasswordSuccess')}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Current password */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('mustChangePasswordCurrentLabel')}
              </label>
              <div className="relative">
                <input
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  placeholder="••••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle current password visibility"
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* New password */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('mustChangePasswordNewLabel')}
              </label>
              <div className="relative">
                <input
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={10}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  placeholder="••••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle new password visibility"
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Confirm new password */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('auth:confirmPassword')}
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                autoComplete="new-password"
                className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                placeholder="••••••••••"
              />
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700">
                {error}
              </div>
            )}

            {/* Password strength hint */}
            <ul className="text-[11px] text-slate-400 space-y-0.5 list-disc list-inside">
              <li className={newPassword.length >= 10 ? 'text-emerald-600' : ''}>
                At least 10 characters
              </li>
              <li className={/[A-Z]/.test(newPassword) ? 'text-emerald-600' : ''}>
                At least one uppercase letter
              </li>
              <li className={/[0-9]/.test(newPassword) ? 'text-emerald-600' : ''}>
                At least one number
              </li>
              <li className={newPassword === confirmPassword && newPassword.length > 0 ? 'text-emerald-600' : ''}>
                Passwords match
              </li>
            </ul>

            <button
              type="submit"
              disabled={loading || newPassword.length < 10 || newPassword !== confirmPassword}
              className="w-full py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 disabled:opacity-50 transition"
            >
              {loading ? t('common:loading', { defaultValue: 'Please wait…' }) : t('mustChangePasswordBtn')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
