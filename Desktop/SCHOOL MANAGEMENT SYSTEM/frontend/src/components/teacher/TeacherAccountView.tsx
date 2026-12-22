'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Briefcase,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  KeyRound,
  Lock,
  Monitor,
  Phone,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  User,
} from 'lucide-react';
import { usePortal } from '@/components/PortalContext';
import { StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { ApiError, apiFetch } from '@/lib/api';
import type { LanguageCode } from '@/lib/i18n';

export type PersonalTab = 'profile' | 'workload' | 'settings' | 'change-password' | 'help';

interface ProfileApiResponse {
  user: {
    id: string;
    username: string;
    full_name: string;
    email: string;
    phone: string;
    preferred_language: LanguageCode;
    mfa_enabled: boolean;
    data_classification_ceiling: string;
    assigned_academic_year: string;
    account_status: string;
    role_code: string;
    role_name: string;
    department_name: string | null;
  };
  profile: {
    emergency_contact_name: string;
    emergency_contact_phone: string;
    calendar_mode: 'ETHIOPIAN' | 'GREGORIAN';
    bio_note: string;
    notify_in_app: boolean;
    notify_email: boolean;
  } | null;
  sessions: Array<{
    id: string;
    ip_address: string;
    device_label: string;
    mfa_verified: boolean;
    last_activity_at: string;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
  }>;
  currentSessionId: string;
}

interface AssignedClassSummary {
  id: string;
  section_id: string;
  section_name: string;
  grade_name: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  is_homeroom: boolean;
  enrolled_count: number;
}

interface TimetableSlotSummary {
  id: string;
  day_of_week: string;
  period_number: number;
  ethiopian_time_label: string;
  section_name: string;
  subject_name: string;
  room_code: string;
}

interface TeacherAccountViewProps {
  activeTab: PersonalTab;
  onChangeTab: (tab: PersonalTab) => void;
  teacherProfile: { id: string; employee_code: string; full_name: string } | null;
  assignedClasses: AssignedClassSummary[];
  timetable: TimetableSlotSummary[];
  onOpenMessages: () => void;
}

export function TeacherAccountView({
  activeTab,
  onChangeTab,
  teacherProfile,
  assignedClasses,
  timetable,
  onOpenMessages,
}: TeacherAccountViewProps) {
  const {
    language,
    setLanguage,
    availableLanguages,
    calendarMode,
    setCalendarMode,
    refreshSession,
  } = usePortal();

  const [profileData, setProfileData] = useState<ProfileApiResponse | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [localNotice, setLocalNotice] = useState('');
  const [localError, setLocalError] = useState('');

  // Settings form state
  const [phone, setPhone] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<LanguageCode>(language);
  const [calMode, setCalMode] = useState<'ETHIOPIAN' | 'GREGORIAN'>(calendarMode);
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [bioNote, setBioNote] = useState('');
  const [notifyInApp, setNotifyInApp] = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);

  // Change password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const loadAccountProfile = useCallback(async () => {
    setLoadingProfile(true);
    try {
      const res = await apiFetch<ProfileApiResponse>('/profile');
      setProfileData(res);
      setPhone(res.user?.phone ?? '');
      setPreferredLanguage((res.user?.preferred_language as LanguageCode) || 'en');
      setCalMode(res.profile?.calendar_mode || 'ETHIOPIAN');
      setEmergencyContactName(res.profile?.emergency_contact_name ?? '');
      setEmergencyContactPhone(res.profile?.emergency_contact_phone ?? '');
      setBioNote(res.profile?.bio_note ?? '');
      setNotifyInApp(res.profile?.notify_in_app ?? true);
      setNotifyEmail(res.profile?.notify_email ?? true);
    } catch (err) {
      setLocalError(err instanceof ApiError ? err.message : 'Unable to load teacher account details.');
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    void loadAccountProfile();
  }, [loadAccountProfile]);

  const uniqueSections = Array.from(new Map(assignedClasses.map((c) => [c.section_id, c])).values());
  const uniqueSubjects = Array.from(new Set(assignedClasses.map((c) => c.subject_name)));
  const totalStudents = uniqueSections.reduce((sum, s) => sum + s.enrolled_count, 0);

  const pwChecks = {
    minLength: newPassword.length >= 10,
    diversity:
      [
        /[a-z]/.test(newPassword),
        /[A-Z]/.test(newPassword),
        /[0-9]/.test(newPassword),
        /[^a-zA-Z0-9]/.test(newPassword),
      ].filter(Boolean).length >= 3,
    different: newPassword.length > 0 && newPassword !== currentPassword,
    matches: newPassword.length > 0 && newPassword === confirmPassword,
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setLocalNotice('');
    setSavingSettings(true);
    try {
      await apiFetch('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          phone: phone.trim(),
          preferredLanguage,
          calendarMode: calMode,
          emergencyContactName: emergencyContactName.trim(),
          emergencyContactPhone: emergencyContactPhone.trim(),
          bioNote: bioNote.trim(),
          notifyInApp,
          notifyEmail,
        }),
      });
      await setLanguage(preferredLanguage);
      setCalendarMode(calMode);
      await refreshSession();
      await loadAccountProfile();
      setLocalNotice('Teacher settings and preferences saved.');
    } catch (err) {
      setLocalError(err instanceof ApiError ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setLocalError('');
    setLocalNotice('');
    setRevokingSessionId(sessionId);
    try {
      await apiFetch(`/profile/sessions/${sessionId}/revoke`, { method: 'POST' });
      setLocalNotice('Session revoked.');
      await loadAccountProfile();
    } catch (err) {
      setLocalError(err instanceof ApiError ? err.message : 'Failed to revoke session.');
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setLocalNotice('');

    if (!pwChecks.minLength || !pwChecks.diversity) {
      setLocalError(
        'New password must be at least 10 characters and include at least 3 of: uppercase, lowercase, number, and symbol.'
      );
      return;
    }
    if (!pwChecks.different) {
      setLocalError('New password must be different from your current password.');
      return;
    }
    if (!pwChecks.matches) {
      setLocalError('New password and confirmation password do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiFetch<{ ok: boolean; message?: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setLocalNotice(res.message || 'Password updated successfully. Other active sessions were revoked.');
      await loadAccountProfile();
    } catch (err) {
      setLocalError(err instanceof ApiError ? err.message : 'Failed to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const tabs: Array<{ key: PersonalTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'profile', label: 'My Profile', icon: User },
    { key: 'workload', label: 'My Workload', icon: Briefcase },
    { key: 'settings', label: 'Settings', icon: Settings },
    { key: 'change-password', label: 'Change Password', icon: Lock },
    { key: 'help', label: 'Help & Support', icon: HelpCircle },
  ];

  return (
    <div className="space-y-5">
      {/* Sub-navigation banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#1e1b4b] via-[#312e81] to-[#4338ca] text-white px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-bold flex items-center gap-2">
              <User className="w-5 h-5 text-indigo-200" />
              Teacher Account, Settings &amp; Security
            </h1>
            <p className="text-xs text-indigo-100/85 mt-0.5">
              Manage your personal preferences, active sessions, teaching workload, and password.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 bg-white/10 rounded-xl p-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setLocalError('');
                    setLocalNotice('');
                    onChangeTab(tab.key);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    active ? 'bg-white text-indigo-900 shadow-sm' : 'text-white/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {localNotice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{localNotice}</span>
        </div>
      )}
      {localError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
          <span>{localError}</span>
        </div>
      )}

      {/* TAB: MY PROFILE */}
      {activeTab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-bold text-slate-900 flex items-center gap-2">
                <User className="w-4 h-4 text-indigo-600" /> Teacher Identity &amp; Account
              </h2>
              {profileData?.user && <StatusBadge status={profileData.user.account_status} />}
            </div>

            <div className="flex items-center gap-4 pb-3 border-b border-slate-100">
              <div className="w-14 h-14 rounded-full bg-indigo-600 flex items-center justify-center text-white text-xl font-bold shrink-0">
                {(profileData?.user?.full_name || teacherProfile?.full_name || 'T').charAt(0)}
              </div>
              <div className="min-w-0">
                <div className="text-lg font-bold text-slate-900 truncate">
                  {profileData?.user?.full_name ?? teacherProfile?.full_name ?? 'Teacher'}
                </div>
                <div className="text-xs text-slate-500">
                  {teacherProfile?.employee_code ?? 'Staff'} · {profileData?.user?.role_name ?? 'Teacher'}
                </div>
              </div>
            </div>

            {loadingProfile && !profileData ? (
              <div className="text-xs text-slate-400 py-4">Loading account details...</div>
            ) : (
              <div className="space-y-2.5 text-sm">
                {[
                  ['Username', profileData?.user?.username ?? '—'],
                  ['Email', profileData?.user?.email ?? '—'],
                  ['Phone', profileData?.user?.phone || 'Not set'],
                  ['Department', profileData?.user?.department_name || 'Academic Affairs'],
                  ['Academic Year', profileData?.user?.assigned_academic_year || '2026/2027'],
                  ['Data Clearance', profileData?.user?.data_classification_ceiling || 'INTERNAL'],
                  ['Assigned Subjects', uniqueSubjects.join(', ') || 'None'],
                  ['Assigned Sections', `${uniqueSections.length} (${totalStudents} students)`],
                ].map(([label, val]) => (
                  <div key={label} className="flex justify-between gap-4 border-b border-slate-100 pb-1.5">
                    <span className="text-slate-500">{label}</span>
                    <span className="font-semibold text-slate-900 text-right">{val}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => onChangeTab('settings')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition"
              >
                <Settings className="w-3.5 h-3.5" /> Edit Settings &amp; Preferences
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('change-password')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
              >
                <KeyRound className="w-3.5 h-3.5" /> Change Password
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Saved Preferences &amp; Emergency Info
            </h2>
            <div className="space-y-2.5 text-sm">
              {[
                ['Preferred Language', preferredLanguage.toUpperCase()],
                ['Calendar Display', calMode === 'ETHIOPIAN' ? 'Ethiopian (E.C.)' : 'Gregorian (G.C.)'],
                ['Emergency Contact', emergencyContactName || 'Not set'],
                ['Emergency Phone', emergencyContactPhone || 'Not set'],
                ['In-App Alerts', notifyInApp ? 'Enabled' : 'Disabled'],
                ['Email Alerts', notifyEmail ? 'Enabled' : 'Disabled'],
              ].map(([label, val]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-slate-100 pb-1.5">
                  <span className="text-slate-500">{label}</span>
                  <span className="font-semibold text-slate-800 text-right">{val}</span>
                </div>
              ))}
            </div>
            {bioNote && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
                <div className="font-semibold text-slate-500 mb-1">Teacher Bio / Office Hours</div>
                {bioNote}
              </div>
            )}
            <p className="text-xs text-slate-400">
              Official employment classifications and payroll fields are managed by HR. Contact details, language, calendar, notifications, and password can be updated directly here.
            </p>
          </div>
        </div>
      )}

      {/* TAB: SETTINGS & PREFERENCES */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900 flex items-center gap-2">
                <Settings className="w-4 h-4 text-indigo-600" /> Teacher Settings &amp; Preferences
              </h2>
              <button
                type="button"
                onClick={() => onChangeTab('change-password')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold transition"
              >
                <Lock className="w-3.5 h-3.5" /> Change Password
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-slate-400" /> Phone Number
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+251-918-..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 text-slate-400" /> Preferred Language
                </label>
                <select
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value as LanguageCode)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
                >
                  {availableLanguages.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.nativeName} ({lang.label})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" /> Calendar Mode
                </label>
                <select
                  value={calMode}
                  onChange={(e) => setCalMode(e.target.value as 'ETHIOPIAN' | 'GREGORIAN')}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
                >
                  <option value="ETHIOPIAN">Ethiopian Calendar (E.C.)</option>
                  <option value="GREGORIAN">Gregorian Calendar (G.C.)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Emergency Contact Name
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  placeholder="Full name"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Emergency Contact Phone
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  placeholder="+251-..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-slate-400" /> Notification Preferences
              </div>
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={notifyInApp}
                    onChange={(e) => setNotifyInApp(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  In-App Alerts &amp; Notifications
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={notifyEmail}
                    onChange={(e) => setNotifyEmail(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Email Notifications
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bio / Consultation Hours Note
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={bioNote}
                onChange={(e) => setBioNote(e.target.value)}
                placeholder="e.g., Grade 12 Math office hours: Tue & Thu 3:30–4:30 PM"
                className="w-full rounded-xl border border-slate-200 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
              >
                <Save className="w-4 h-4" />
                {savingSettings ? 'Saving Settings...' : 'Save Settings'}
              </button>
              <button
                type="button"
                onClick={() => void loadAccountProfile()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
          </form>

          {/* Active Sessions */}
          <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <Monitor className="w-4 h-4 text-indigo-600" /> Active Sign-In Sessions
            </h2>
            <p className="text-xs text-slate-500">
              Review devices signed into your teacher account and revoke any unrecognized session immediately.
            </p>
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {!profileData || profileData.sessions.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">No active sessions found.</div>
              ) : (
                profileData.sessions.map((s) => {
                  const isCurrent = s.id === profileData.currentSessionId;
                  return (
                    <div
                      key={s.id}
                      className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                        s.revoked_at
                          ? 'bg-slate-50 border-slate-100 opacity-70'
                          : isCurrent
                            ? 'bg-indigo-50/60 border-indigo-200'
                            : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 truncate">
                          {s.device_label || 'Web Session'}
                        </span>
                        {isCurrent ? (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                            Current
                          </span>
                        ) : (
                          <StatusBadge status={s.revoked_at ? 'REVOKED' : 'ACTIVE'} />
                        )}
                      </div>
                      <div className="text-slate-500 font-mono text-[11px]">
                        IP: {s.ip_address || '127.0.0.1'} · MFA: {s.mfa_verified ? 'Verified' : 'Standard'}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-slate-400">
                          Last active: {new Date(s.last_activity_at).toLocaleString()}
                        </span>
                        {!s.revoked_at && !isCurrent && (
                          <button
                            type="button"
                            disabled={revokingSessionId === s.id}
                            onClick={() => void handleRevokeSession(s.id)}
                            className="text-rose-600 hover:text-rose-700 font-bold hover:underline disabled:opacity-50"
                          >
                            {revokingSessionId === s.id ? 'Revoking...' : 'Revoke'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: CHANGE PASSWORD */}
      {activeTab === 'change-password' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleChangePassword}
            className="lg:col-span-6 rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4"
          >
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600" /> Change Account Password
            </h2>
            <p className="text-xs text-slate-500">
              Updating your password verifies your current credentials, enforces password history (last 5 passwords), logs the change to the audit trail, and revokes other active sessions.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Current Password</label>
              <div className="relative">
                <input
                  type={showCurrentPw ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter current password"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle current password visibility"
                >
                  {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">New Password</label>
              <div className="relative">
                <input
                  type={showNewPw ? 'text' : 'password'}
                  required
                  minLength={10}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Enter new strong password"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle new password visibility"
                >
                  {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
              <div className="relative">
                <input
                  type={showConfirmPw ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle confirm password visibility"
                >
                  {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingPassword || !currentPassword || !pwChecks.minLength || !pwChecks.diversity || !pwChecks.matches}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold shadow-sm transition"
            >
              {savingPassword ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>

          <div className="lg:col-span-6 rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Password Security Requirements
            </h3>
            <ul className="space-y-2 text-xs">
              {[
                ['At least 10 characters long', pwChecks.minLength],
                ['Includes at least 3 character types (uppercase, lowercase, number, symbol)', pwChecks.diversity],
                ['Different from your current password and recent 5 passwords', pwChecks.different],
                ['New password and confirmation match', pwChecks.matches],
              ].map(([label, ok]) => (
                <li
                  key={label as string}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2 border ${
                    ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${ok ? 'text-emerald-600' : 'text-slate-300'}`} />
                  <span>{label}</span>
                </li>
              ))}
            </ul>
            <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3.5 text-xs text-indigo-900">
              After saving your new password, use it on your next sign-in. Your current browser session remains active while all other device sessions are automatically signed out.
            </div>
          </div>
        </div>
      )}

      {/* TAB: MY WORKLOAD */}
      {activeTab === 'workload' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Assigned Classes', String(uniqueSections.length)],
              ['Subjects Taught', String(uniqueSubjects.length)],
              ['Total Students', String(totalStudents)],
              ['Weekly Timetable Periods', String(timetable.length)],
            ].map(([label, val]) => (
              <div key={label} className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4">
                <div className="text-xs text-slate-500">{label}</div>
                <div className="text-2xl font-bold text-slate-900 mt-1">{val}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 space-y-3">
              <h2 className="font-bold text-slate-900 text-sm">Assigned Class &amp; Subject Load</h2>
              <div className="space-y-2 text-xs">
                {assignedClasses.map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <div>
                      <div className="font-bold text-slate-900">
                        {c.grade_name} – {c.section_name} · {c.subject_name}
                      </div>
                      <div className="text-slate-500">
                        {c.subject_code} · {c.enrolled_count} enrolled students
                      </div>
                    </div>
                    {c.is_homeroom && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                        Homeroom
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 space-y-3">
              <h2 className="font-bold text-slate-900 text-sm">Weekly Timetable Slots</h2>
              <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
                {timetable.length === 0 ? (
                  <div className="text-slate-400 py-6 text-center">No timetable slots assigned yet.</div>
                ) : (
                  timetable.map((slot) => (
                    <div key={slot.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                      <span className="font-bold text-indigo-700 w-16">{slot.day_of_week} P{slot.period_number}</span>
                      <span className="font-semibold text-slate-800 flex-1">{slot.section_name} · {slot.subject_name}</span>
                      <span className="text-slate-500 font-mono">{slot.room_code}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: HELP & SUPPORT */}
      {activeTab === 'help' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-indigo-600" /> Teacher Portal Support &amp; Guidance
            </h2>
            <div className="space-y-3 text-xs text-slate-600">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="font-bold text-slate-800 mb-1">Attendance &amp; 50% Absence Alerts</div>
                Save Draft records attendance without notifying parents or the School Head. Clicking Submit to Head finalizes the session and automatically alerts the School Head if any student hits ≥50% absence for the week.
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="font-bold text-slate-800 mb-1">Account &amp; Password Security</div>
                Use the Change Password tab to rotate your password anytime. If you suspect unauthorized access, open Settings to revoke active sessions immediately.
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenMessages}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition"
            >
              Contact Administration via Messages
            </button>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-3">
            <h2 className="font-bold text-slate-900 text-sm">Academic Affairs &amp; ICT Support Request</h2>
            <WorkflowInboxPanel
              defaultWorkflowType="TEACHER_TO_ACADEMIC_AFFAIRS"
              workflowLabel="Teacher Support / Academic Affairs Request"
            />
          </div>
        </div>
      )}
    </div>
  );
}
