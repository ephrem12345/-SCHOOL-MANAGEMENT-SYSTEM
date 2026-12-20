'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  Infinity as InfinityIcon,
  Globe,
  Copy,
  Download,
  Printer,
  ChevronDown,
  ChevronUp,
  Smartphone,
} from 'lucide-react';
import { ApiError, apiFetch, setMemoryCsrfToken } from '@/lib/api';
import { type LanguageCode, useTranslation } from '@/lib/i18n';
import { usePortal } from '@/components/PortalContext';
import { getPortalHomePath } from '@/lib/navigation';

type LoginStep =
  | { stage: 'PASSWORD' }
  | {
      stage: 'MFA_CHALLENGE';
      challengeToken: string;
      riskScore: number;
      riskSignals: string[];
    }
  | {
      stage: 'MFA_ENROLL';
      challengeToken: string;
      qrDataUrl: string;
      manualSecret: string;
      issuer: string;
      username: string;
    }
  | {
      stage: 'RECOVERY_CODES_DISPLAY';
      codes: string[];
      redirectPath: string;
      username: string;
    };

export default function DirectorLoginPage() {
  const router = useRouter();
  const { language, availableLanguages, setLanguage, refreshSession } = usePortal();
  const { t: tr } = useTranslation('auth');
  const mfaEnrollSteps = [
    tr('mfaEnrollStep1'),
    tr('mfaEnrollStep2'),
    tr('mfaEnrollStep3'),
    tr('mfaEnrollStep4'),
    tr('mfaEnrollStep5'),
    tr('mfaEnrollStep6'),
    tr('mfaEnrollStep7'),
  ];

  const [step, setStep] = useState<LoginStep>({ stage: 'PASSWORD' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [showManualSetup, setShowManualSetup] = useState(false);
  const [copiedManualKey, setCopiedManualKey] = useState(false);
  const [copiedRecoveryCodes, setCopiedRecoveryCodes] = useState(false);
  const [acknowledgedSaved, setAcknowledgedSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        status: string;
        challengeToken?: string;
        riskScore?: number;
        riskSignals?: string[];
        qrDataUrl?: string;
        manualSecret?: string;
        issuer?: string;
        username?: string;
        csrfToken?: string;
        permissions?: string[];
        user?: { roleCode?: string };
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });

      if (res.status === 'MFA_REQUIRED' && res.challengeToken) {
        setPassword('');
        setMfaCode('');
        setUseRecoveryCode(false);
        setStep({
          stage: 'MFA_CHALLENGE',
          challengeToken: res.challengeToken,
          riskScore: res.riskScore ?? 0,
          riskSignals: res.riskSignals ?? [],
        });
      } else if (
        res.status === 'MFA_ENROLLMENT_REQUIRED' &&
        res.challengeToken &&
        res.qrDataUrl &&
        res.manualSecret
      ) {
        setPassword('');
        setMfaCode('');
        setUseRecoveryCode(false);
        setShowManualSetup(false);
        setCopiedManualKey(false);
        setStep({
          stage: 'MFA_ENROLL',
          challengeToken: res.challengeToken,
          qrDataUrl: res.qrDataUrl,
          manualSecret: res.manualSecret,
          issuer: res.issuer || 'AMHSMS Director Portal',
          username: res.username || username.trim(),
        });
      } else if (res.status === 'AUTHENTICATED' && res.csrfToken) {
        setPassword('');
        setMemoryCsrfToken(res.csrfToken);
        await refreshSession();
        const perms = res.permissions ?? [];
        const roleCode = res.user?.roleCode;
        router.replace(getPortalHomePath(perms, roleCode));
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to reach authentication server.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step.stage !== 'MFA_CHALLENGE') return;
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        csrfToken: string;
        permissions?: string[];
        user?: { roleCode?: string };
      }>('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeToken: step.challengeToken,
          code: mfaCode.trim(),
          isRecoveryCode: useRecoveryCode,
        }),
      });
      setMfaCode('');
      setMemoryCsrfToken(res.csrfToken);
      await refreshSession();
      const perms = res.permissions ?? [];
      const roleCode = res.user?.roleCode;
      router.replace(getPortalHomePath(perms, roleCode));
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'MFA verification failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleMfaEnrollConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step.stage !== 'MFA_ENROLL') return;
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        csrfToken: string;
        recoveryCodes: string[];
        permissions?: string[];
        user?: { roleCode?: string; username?: string };
      }>('/auth/mfa/enroll/confirm', {
        method: 'POST',
        body: JSON.stringify({
          challengeToken: step.challengeToken,
          code: mfaCode.replace(/\s+/g, ''),
        }),
      });
      const redirectPath = getPortalHomePath(
        res.permissions ?? [],
        res.user?.roleCode
      );
      const enrolledUsername = res.user?.username || step.username;
      setMfaCode('');
      setMemoryCsrfToken(res.csrfToken);
      await refreshSession();
      setCopiedRecoveryCodes(false);
      setAcknowledgedSaved(false);
      setStep({
        stage: 'RECOVERY_CODES_DISPLAY',
        codes: res.recoveryCodes,
        redirectPath,
        username: enrolledUsername,
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'MFA enrollment confirmation failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopyManualKey = async () => {
    if (step.stage !== 'MFA_ENROLL') return;
    try {
      await navigator.clipboard.writeText(step.manualSecret);
      setCopiedManualKey(true);
    } catch {
      setError('Clipboard access denied. Copy the manual key from the box below.');
    }
  };

  const formatRecoveryCodesDocument = (codes: string[], acct: string) => {
    return [
      'AMHSMS — Aykel Mesenado High School Management System',
      `Account: ${acct}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'SINGLE-USE MFA RECOVERY CODES (STORE OFFLINE IN A SECURE LOCATION)',
      '- Each recovery code can only be used ONCE.',
      '- Never store this file in browser storage or unencrypted shared folders.',
      '- These codes will NOT be displayed again.',
      '',
      ...codes.map((code, idx) => `${String(idx + 1).padStart(2, '0')}. ${code}`),
      '',
    ].join('\n');
  };

  const handleCopyRecoveryCodes = async () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    try {
      await navigator.clipboard.writeText(step.codes.join('\n'));
      setCopiedRecoveryCodes(true);
    } catch {
      setError('Clipboard copy failed. Use Download (.txt) or Print.');
    }
  };

  const handleDownloadRecoveryCodes = () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    const text = formatRecoveryCodesDocument(step.codes, step.username);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `amhsms-${step.username}-recovery-codes.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const handlePrintRecoveryCodes = () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    window.print();
  };

  const handleFinishRecoveryDisplay = () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    const target = step.redirectPath;
    // Clear one-time recovery codes from component memory immediately upon leaving screen
    setStep({ stage: 'PASSWORD' });
    router.replace(target);
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
      {/* Left Executive Branding Column */}
      <div className="lg:w-[44%] sidebar-gradient text-white p-8 lg:p-14 flex flex-col justify-between print:hidden">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center shadow-lg">
                <InfinityIcon className="w-6 h-6 text-white" />
              </div>
              <div>
                <div className="text-lg font-bold tracking-tight">AMHSMS</div>
                <div className="text-xs text-slate-400">
                  Aykel Mesenado High School
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLanguage(language === 'am' ? 'en' : 'am')}
                className="px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-indigo-100 transition"
              >
                {language === 'am' ? 'English' : 'አማርኛ'}
              </button>
              <div className="flex items-center gap-1.5 bg-white/10 rounded-full px-3 py-1.5">
                <Globe className="w-3.5 h-3.5 text-indigo-300" />
                <select
                  aria-label={tr('common:language')}
                  value={language}
                  onChange={(e) => void setLanguage(e.target.value as LanguageCode)}
                  className="bg-transparent text-xs font-medium text-white outline-none cursor-pointer"
                >
                  {availableLanguages.map((l) => (
                    <option key={l.code} value={l.code} className="bg-slate-900">
                      {l.nativeName} ({l.label})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="mt-14 max-w-md">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium mb-4">
              <ShieldCheck className="w-3.5 h-3.5" /> {tr('common:brandTitle')}
            </span>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight">
              {tr('common:brandFull')}
            </h1>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              {tr('public:heroSubtitle')}
            </p>
          </div>
        </div>

        <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
          {[
            'Argon2id + MFA',
            'RBAC + ABAC + RLS',
            '15-Min Session Idle',
            tr('operations:auditChainTitle'),
          ].map((item) => (
            <div
              key={item}
              className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Right Authentication Form */}
      <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-lg executive-card p-8 print:shadow-none print:border-slate-300">
          {step.stage === 'PASSWORD' && (
            <>
              <div className="mb-6">
                <div className="h-11 w-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                  <Lock className="w-5 h-5" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  {tr('schoolHeadSignIn')}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {tr('loginSubtitle')}
                </p>
              </div>

              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {tr('username')}
                  </label>
                  <input
                    id="login-username"
                    name="username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={tr('usernamePlaceholder')}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {tr('password')}
                  </label>
                  <input
                    id="login-password"
                    name="password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tr('passwordPlaceholder')}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                {error && (
                  <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60"
                >
                  {busy ? tr('signingIn') : tr('signInBtn')}
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-400">{tr('httpOnlySessionNote')}</span>
                <Link
                  href="/recovery"
                  className="font-medium text-indigo-600 hover:text-indigo-700"
                >
                  {tr('verifiedRecoveryLink')}
                </Link>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-center">
                <Link
                  href="/apply"
                  className="inline-flex items-center justify-center w-full py-2 px-3 rounded-xl border border-indigo-200 bg-indigo-50/70 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 transition"
                >
                  {tr('publicAdmissionsLink')} →
                </Link>
                <div className="flex items-center justify-center gap-4 text-[11px] font-medium text-slate-500 pt-1">
                  <Link href="/home" className="hover:text-indigo-600">{tr('publicHome')}</Link>
                  <span>•</span>
                  <Link href="/about" className="hover:text-indigo-600">{tr('publicAbout')}</Link>
                  <span>•</span>
                  <Link href="/contact" className="hover:text-indigo-600">{tr('publicContact')}</Link>
                </div>
              </div>
            </>
          )}

          {step.stage === 'MFA_CHALLENGE' && (
            <>
              <div className="mb-5">
                <div className="h-11 w-11 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mb-3">
                  <KeyRound className="w-5 h-5" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  {tr('mfaTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {tr('mfaVerifySubtitle')}
                </p>
              </div>

              {step.riskScore >= 40 && (
                <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                  <strong>{tr('common:severity')}:</strong> ({step.riskSignals.join(', ')})
                </div>
              )}

              <form onSubmit={handleMfaVerify} className="space-y-4">
                <div>
                  <label htmlFor="login-mfa-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {useRecoveryCode ? tr('mfaRecoveryCode') : tr('mfaCode')}
                  </label>
                  <input
                    id="login-mfa-code"
                    name="mfaCode"
                    type="text"
                    required
                    autoFocus
                    inputMode={useRecoveryCode ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder={
                      useRecoveryCode ? 'AMHS-XXXXX-XXXXX' : '000000'
                    }
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono tracking-wider outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                {error && (
                  <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition disabled:opacity-60"
                >
                  {busy ? tr('verifying') : tr('verifyBtn')}
                </button>
              </form>

              <div className="mt-4 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setMfaCode('');
                    setError('');
                  }}
                  className="text-indigo-600 font-medium hover:underline"
                >
                  {useRecoveryCode ? tr('useTotpCode') : tr('useRecoveryCode')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep({ stage: 'PASSWORD' });
                    setMfaCode('');
                    setUseRecoveryCode(false);
                    setError('');
                  }}
                  className="text-slate-500 hover:text-slate-700"
                >
                  {tr('common:back')}
                </button>
              </div>
            </>
          )}

          {step.stage === 'MFA_ENROLL' && (
            <>
              <div className="mb-4">
                <div className="flex items-center gap-2.5 mb-2">
                  <div className="h-10 w-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {tr('mfaEnrollTitle')}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {tr('mfaEnrollSubtitle')}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center bg-slate-50 rounded-2xl p-4 border border-slate-200 mb-4">
                <div className="flex flex-col items-center">
                  <img
                    src={step.qrDataUrl}
                    alt="AMHSMS TOTP QR Code"
                    className="w-44 h-44 rounded-xl bg-white p-2 border border-slate-200 shadow-sm"
                  />
                  <span className="mt-2 text-[11px] font-medium text-slate-500">
                    {step.issuer} ({step.username})
                  </span>
                </div>

                <div>
                  <h3 className="text-xs font-bold text-slate-800 mb-2">
                    {tr('mfaScanPrompt')}
                  </h3>
                  <ol className="list-decimal list-inside space-y-1 text-xs text-slate-700">
                    {mfaEnrollSteps.map((instruction) => (
                      <li key={instruction}>{instruction}</li>
                    ))}
                  </ol>
                </div>
              </div>

              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => setShowManualSetup((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  {showManualSetup ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      {tr('common:close')}
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      {tr('mfaManualSetupTitle')}
                    </>
                  )}
                </button>

                {showManualSetup && (
                  <div className="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2 text-xs">
                    <div className="text-[11px] text-slate-500">
                      {tr('username')}: <strong className="text-slate-800">{step.username}</strong> • {tr('mfaIssuerLabel')}:{' '}
                      <strong className="text-slate-800">{step.issuer}</strong>
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2">
                      <code className="font-mono text-xs text-slate-900 break-all">
                        {step.manualSecret}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyManualKey}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedManualKey ? tr('common:copied') : tr('common:copy')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <form onSubmit={handleMfaEnrollConfirm} className="space-y-3">
                <div>
                  <label htmlFor="login-mfa-enroll-code" className="block text-xs font-semibold text-slate-700 mb-1">
                    {tr('mfaCode')}
                  </label>
                  <input
                    id="login-mfa-enroll-code"
                    name="mfaEnrollCode"
                    type="text"
                    required
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="000000"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono tracking-wider outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                {error && (
                  <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStep({ stage: 'PASSWORD' });
                      setMfaCode('');
                      setError('');
                    }}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    {tr('common:back')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {busy ? tr('verifying') : tr('mfaConfirmEnrollBtn')}
                  </button>
                </div>
              </form>
            </>
          )}

          {step.stage === 'RECOVERY_CODES_DISPLAY' && (
            <>
              <div className="mb-3">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold mb-2">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {tr('common:verified')}
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  {tr('recoveryCodesTitle')}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {tr('recoveryCodesSubtitle')}
                </p>
              </div>

              <div className="mb-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                {tr('recoveryCodesWarning')}
              </div>

              <div className="grid grid-cols-2 gap-2 bg-slate-900 text-emerald-300 p-4 rounded-xl font-mono text-xs mb-4 print:bg-white print:text-slate-900 print:border print:border-slate-400">
                {step.codes.map((c, idx) => (
                  <div key={c}>
                    <span className="text-slate-500 mr-1.5 print:text-slate-600">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    {c}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2 mb-4 print:hidden">
                <button
                  type="button"
                  onClick={handleCopyRecoveryCodes}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedRecoveryCodes ? tr('copiedCodes') : tr('copyCodes')}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRecoveryCodes}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  {tr('downloadCodes')}
                </button>
                <button
                  type="button"
                  onClick={handlePrintRecoveryCodes}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr('printCodes')}
                </button>
              </div>

              {error && (
                <div className="mb-3 flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 print:hidden">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-slate-700 mb-4 cursor-pointer print:hidden">
                <input
                  type="checkbox"
                  checked={acknowledgedSaved}
                  onChange={(e) => setAcknowledgedSaved(e.target.checked)}
                  className="mt-0.5"
                />
                <span>{tr('recoveryCodesWarning')}</span>
              </label>

              <button
                type="button"
                disabled={!acknowledgedSaved}
                onClick={handleFinishRecoveryDisplay}
                className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-45 print:hidden"
              >
                {tr('continueToPortal')}
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
