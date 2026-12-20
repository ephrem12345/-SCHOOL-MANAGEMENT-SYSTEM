'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { AdminLanguageConsole } from '@/components/AdminLanguageConsole';
import { usePortal } from '@/components/PortalContext';
import { API_BASE, ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface SystemOverviewData {
  roles: Array<{ id: string; code: string; name: string; is_privileged: boolean }>;
  users: Array<{ id: string; username: string; full_name: string; email: string; role_code: string; is_privileged: boolean; mfa_enabled: boolean; account_status: string }>;
  departments: Array<{ id: string; code: string; name: string }>;
  contactInquiries: Array<{ id: string; ticket_code: string; sender_name: string; subject: string; status: string }>;
  backupLogs: Array<{ id: string; backup_name: string; verification_status: string; checksum_sha256: string; verified_at: string }>;
}

export default function SystemAdminPortalPage() {
  const { requestStepUp } = usePortal();
  const { t } = useTranslation('common');
  const [data, setData] = useState<SystemOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleCode, setRoleCode] = useState('TEACHER');
  const [password, setPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<SystemOverviewData>('/system/overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const provisionUser = (e: React.FormEvent) => {
    e.preventDefault();
    const run = async () => {
      setNotice('');
      setError('');
      try {
        const res = await apiFetch<{ user: { username: string }; mfaEnrollmentRequired: boolean }>('/system/users', {
          method: 'POST',
          body: JSON.stringify({ username, email, fullName, roleCode, password }),
        });
        setUsername('');
        setEmail('');
        setFullName('');
        setPassword('');
        setNotice(`${res.user.username} — ${t('createdSuccess')}`);
        await load();
      } catch (err) {
        if (err instanceof ApiError && err.status === 428) {
          requestStepUp(run);
        } else {
          setError(err instanceof ApiError ? err.message : t('loadFailed'));
        }
      }
    };
    void run();
  };

  const verifyBackup = () => {
    const run = async () => {
      try {
        await apiFetch('/system/backups/verify', { method: 'POST', body: JSON.stringify({}) });
        setNotice(t('updatedSuccess'));
        await load();
      } catch (err) {
        if (err instanceof ApiError && err.status === 428) {
          requestStepUp(run);
        } else {
          setError(err instanceof ApiError ? err.message : t('loadFailed'));
        }
      }
    };
    void run();
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.system-admin')}</h1>
            <p className="text-xs text-slate-500 mt-1">{t('langAdminSubtitle')}</p>
          </div>
          <div className="flex gap-2 text-xs">
            <Link href="/settings" className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-semibold hover:bg-slate-50">
              {t('navigation:settingsLink')}
            </Link>
            <a href={`${API_BASE}/v1/docs`} target="_blank" rel="noreferrer" className="rounded-xl bg-indigo-600 text-white px-3.5 py-2 font-semibold hover:bg-indigo-700">
              OpenAPI Docs
            </a>
          </div>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {/* Multilingual Governance & Translation Console */}
            <AdminLanguageConsole />

            <form onSubmit={provisionUser} className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">
                {t('create')} — {t('usernameLabel')} ({t('stepUpModalTitle')})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder={t('usernameLabel')} className="rounded-xl border border-slate-200 px-3 py-2" />
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('emailLabel')} className="rounded-xl border border-slate-200 px-3 py-2" />
                <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={t('academic:fullName')} className="rounded-xl border border-slate-200 px-3 py-2" />
                <select value={roleCode} onChange={(e) => setRoleCode(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                  {data.roles.map((r) => <option key={r.id} value={r.code}>{r.code} {r.is_privileged ? '(MFA)' : ''}</option>)}
                </select>
                <div className="flex gap-2">
                  <input type="password" required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('auth:passwordPlaceholder')} className="flex-1 rounded-xl border border-slate-200 px-3 py-2" />
                  <button type="submit" className="rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('create')}</button>
                </div>
              </div>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="executive-card p-6 overflow-x-auto max-h-96 overflow-y-auto">
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  {t('usernameLabel')} ({data.users.length})
                </h2>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">{t('usernameLabel')}</th>
                      <th className="py-2 pr-3">{t('roleLabel')}</th>
                      <th className="py-2 pr-3">{t('mfaStatusLabel')}</th>
                      <th className="py-2">{t('status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-1.5 pr-3 font-mono">{u.username}</td>
                        <td className="py-1.5 pr-3">{u.role_code}</td>
                        <td className="py-1.5 pr-3">{u.mfa_enabled ? t('verified') : u.is_privileged ? t('pending') : t('optional')}</td>
                        <td className="py-1.5"><StatusBadge status={u.account_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="executive-card p-6 space-y-4">
                <div className="flex justify-between items-center">
                  <h2 className="text-base font-bold text-slate-900">{t('operations:backupVerificationTitle')}</h2>
                  <button type="button" onClick={verifyBackup} className="rounded-lg bg-emerald-600 text-white font-semibold px-3 py-1.5 hover:bg-emerald-700">{t('confirm')}</button>
                </div>
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {data.backupLogs.map((b) => (
                    <div key={b.id} className="rounded-xl bg-slate-50 border border-slate-100 p-2.5 flex justify-between items-center">
                      <div>
                        <div className="font-mono font-semibold">{b.backup_name}</div>
                        <div className="text-[10px] text-slate-400">SHA256: {b.checksum_sha256.slice(0, 20)}...</div>
                      </div>
                      <StatusBadge status={b.verification_status} />
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <h3 className="font-bold text-slate-800 mb-2">{t('public:contactTitle')} ({data.contactInquiries.length})</h3>
                  {data.contactInquiries.slice(0, 4).map((inq) => (
                    <div key={inq.id} className="flex justify-between py-1 border-b border-slate-100">
                      <span>{inq.ticket_code}: {inq.subject}</span>
                      <StatusBadge status={inq.status} />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <WorkflowInboxPanel defaultWorkflowType="SYSADMIN_TO_SECURITY_OFFICER" workflowLabel={t('operations:workflowsTitle')} />
          </div>
        )}
      </div>
    </PortalShell>
  );
}
