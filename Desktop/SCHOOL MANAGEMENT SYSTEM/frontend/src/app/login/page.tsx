'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck, Lock, KeyRound, AlertCircle, CheckCircle2,
  Infinity as InfinityIcon, Globe, Copy, Download, Printer,
  ChevronDown, ChevronUp, Smartphone, ArrowLeft,
  LayoutDashboard, BookOpenCheck, GraduationCap, Users, UserCheck,
  Briefcase, Landmark, FileSpreadsheet, Compass, Network, Layers,
  ClipboardCheck, CalendarCheck, BookOpen, FlaskConical, Receipt,
  Coins, Award, ShoppingCart, HeartPulse, ShieldPlus, Scale,
  Cpu, Trophy, Bus, ShieldAlert, Eye, EyeOff, CheckCircle, Settings,
  UserPlus, QrCode, BarChart3,
} from 'lucide-react';
import { ApiError, apiFetch, setMemoryCsrfToken } from '@/lib/api';
import { type LanguageCode, useTranslation } from '@/lib/i18n';
import { usePortal } from '@/components/PortalContext';
import { getPortalHomePath } from '@/lib/navigation';

// ─── Portal catalogue ─────────────────────────────────────────────────────────

interface PortalDef {
  id: string;
  label: string;
  subtitle: string;
  icon: React.ElementType;
  color: string;          // Tailwind bg class for icon bubble
  textColor: string;      // Tailwind text class for icon
  group: string;
}

const PORTAL_GROUPS = [
  'Leadership',
  'Academic Staff',
  'Administration',
  'Students & Parents',
  'Support & Operations',
];

const PORTALS: PortalDef[] = [
  // Leadership
  { id: 'director',          label: 'School Director',         subtitle: 'Executive dashboard & approvals',    icon: LayoutDashboard,  color: 'bg-indigo-100',  textColor: 'text-indigo-700',  group: 'Leadership' },
  { id: 'vice-director',     label: 'Vice Director',           subtitle: 'Academic oversight & reporting',     icon: Briefcase,        color: 'bg-violet-100',  textColor: 'text-violet-700',  group: 'Leadership' },
  { id: 'governance',        label: 'Governance',              subtitle: 'Board & policy management',          icon: Landmark,         color: 'bg-slate-100',   textColor: 'text-slate-700',   group: 'Leadership' },
  { id: 'academic-affairs',  label: 'Academic Affairs',        subtitle: 'Curriculum & academic planning',     icon: Compass,          color: 'bg-teal-100',    textColor: 'text-teal-700',    group: 'Leadership' },

  // Academic Staff
  { id: 'teacher',           label: 'Teacher',                 subtitle: 'Classes, attendance & gradebook',    icon: BookOpenCheck,    color: 'bg-purple-100',  textColor: 'text-purple-700',  group: 'Academic Staff' },
  { id: 'department-head',   label: 'Department Head',         subtitle: 'Subject dept. supervision',          icon: Network,          color: 'bg-blue-100',    textColor: 'text-blue-700',    group: 'Academic Staff' },
  { id: 'grade-section',     label: 'Grade / Section Head',    subtitle: 'Section & homeroom management',      icon: Layers,           color: 'bg-cyan-100',    textColor: 'text-cyan-700',    group: 'Academic Staff' },
  { id: 'examination',       label: 'Exam Coordinator',        subtitle: 'Exams, marks & report cards',        icon: ClipboardCheck,   color: 'bg-orange-100',  textColor: 'text-orange-700',  group: 'Academic Staff' },
  { id: 'attendance',        label: 'Attendance Officer',      subtitle: 'School-wide attendance control',     icon: CalendarCheck,    color: 'bg-emerald-100', textColor: 'text-emerald-700', group: 'Academic Staff' },

  // Administration
  { id: 'registrar',         label: 'Registrar',               subtitle: 'Admissions & student records',       icon: FileSpreadsheet,  color: 'bg-sky-100',     textColor: 'text-sky-700',     group: 'Administration' },
  { id: 'finance',           label: 'Finance Officer',         subtitle: 'Fees, payroll & financial reports',  icon: Receipt,          color: 'bg-green-100',   textColor: 'text-green-700',   group: 'Administration' },
  { id: 'cashier',           label: 'Cashier',                 subtitle: 'Payment collection & receipts',      icon: Coins,            color: 'bg-lime-100',    textColor: 'text-lime-700',    group: 'Administration' },
  { id: 'hr',                label: 'Human Resources',         subtitle: 'Staff records & payroll admin',      icon: Award,            color: 'bg-pink-100',    textColor: 'text-pink-700',    group: 'Administration' },
  { id: 'procurement',       label: 'Procurement',             subtitle: 'Purchase orders & inventory',        icon: ShoppingCart,     color: 'bg-amber-100',   textColor: 'text-amber-700',   group: 'Administration' },
  { id: 'system-admin',      label: 'System Administrator',    subtitle: 'System settings & user accounts',    icon: Settings,         color: 'bg-red-100',     textColor: 'text-red-700',     group: 'Administration' },

  // Students & Parents
  { id: 'student',           label: 'Student',                 subtitle: 'Grades, timetable & assignments',    icon: GraduationCap,    color: 'bg-blue-100',    textColor: 'text-blue-700',    group: 'Students & Parents' },
  { id: 'parent',            label: 'Parent / Guardian',       subtitle: 'Child progress, attendance & fees',  icon: Users,            color: 'bg-rose-100',    textColor: 'text-rose-700',    group: 'Students & Parents' },

  // Support & Operations
  { id: 'library',           label: 'Librarian',               subtitle: 'Book circulation & catalogue',       icon: BookOpen,         color: 'bg-yellow-100',  textColor: 'text-yellow-700',  group: 'Support & Operations' },
  { id: 'laboratory',        label: 'Lab Technician',          subtitle: 'Equipment & lab sessions',           icon: FlaskConical,     color: 'bg-teal-100',    textColor: 'text-teal-700',    group: 'Support & Operations' },
  { id: 'health',            label: 'School Nurse',            subtitle: 'Health clinic & medical records',    icon: HeartPulse,       color: 'bg-red-100',     textColor: 'text-red-700',     group: 'Support & Operations' },
  { id: 'counseling',        label: 'School Counselor',        subtitle: 'Student welfare & counseling',       icon: ShieldPlus,       color: 'bg-indigo-100',  textColor: 'text-indigo-700',  group: 'Support & Operations' },
  { id: 'discipline',        label: 'Discipline Officer',      subtitle: 'Conduct records & sanctions',        icon: Scale,            color: 'bg-orange-100',  textColor: 'text-orange-700',  group: 'Support & Operations' },
  { id: 'ict',               label: 'ICT Coordinator',         subtitle: 'Computer lab & tech management',     icon: Cpu,              color: 'bg-cyan-100',    textColor: 'text-cyan-700',    group: 'Support & Operations' },
  { id: 'clubs',             label: 'Sports & Clubs',          subtitle: 'Teams, fixtures & results',          icon: Trophy,           color: 'bg-amber-100',   textColor: 'text-amber-700',   group: 'Support & Operations' },
  { id: 'transport',         label: 'Transport Coordinator',   subtitle: 'Bus routes & fleet',                 icon: Bus,              color: 'bg-slate-100',   textColor: 'text-slate-700',   group: 'Support & Operations' },
  { id: 'facilities',        label: 'Facilities & Security',   subtitle: 'Campus security & infrastructure',   icon: ShieldAlert,      color: 'bg-purple-100',  textColor: 'text-purple-700',  group: 'Support & Operations' },
  { id: 'quality-assurance', label: 'Quality Assurance',       subtitle: 'Standards & compliance audits',      icon: CheckCircle,      color: 'bg-emerald-100', textColor: 'text-emerald-700', group: 'Support & Operations' },
  { id: 'security',          label: 'Security / Auditor',      subtitle: 'SOC, audit & security logs',         icon: Eye,              color: 'bg-gray-100',    textColor: 'text-gray-700',    group: 'Support & Operations' },
];

// ─── Auth types ───────────────────────────────────────────────────────────────

type LoginStep =
  | { stage: 'SELECT_PORTAL' }
  | { stage: 'PASSWORD'; portalId: string }
  | { stage: 'MFA_CHALLENGE'; challengeToken: string; riskScore: number; riskSignals: string[] }
  | { stage: 'MFA_ENROLL'; challengeToken: string; qrDataUrl: string; manualSecret: string; issuer: string; username: string }
  | { stage: 'RECOVERY_CODES_DISPLAY'; codes: string[]; redirectPath: string; username: string };

// ─── Component ────────────────────────────────────────────────────────────────

export default function LoginPage() {
  const router = useRouter();
  const { language, availableLanguages, setLanguage, refreshSession } = usePortal();
  const { t: tr } = useTranslation('auth');
  const mfaEnrollSteps = [
    tr('mfaEnrollStep1'), tr('mfaEnrollStep2'), tr('mfaEnrollStep3'),
    tr('mfaEnrollStep4'), tr('mfaEnrollStep5'), tr('mfaEnrollStep6'), tr('mfaEnrollStep7'),
  ];

  const [step, setStep] = useState<LoginStep>({ stage: 'SELECT_PORTAL' });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [showManualSetup, setShowManualSetup] = useState(false);
  const [copiedManualKey, setCopiedManualKey] = useState(false);
  const [copiedRecoveryCodes, setCopiedRecoveryCodes] = useState(false);
  const [acknowledgedSaved, setAcknowledgedSaved] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedPortal = step.stage !== 'SELECT_PORTAL'
    ? PORTALS.find((p) => p.id === (step as { portalId?: string }).portalId)
    : null;

  const filteredPortals = PORTAL_GROUPS.map((group) => ({
    group,
    items: PORTALS.filter((p) => {
      if (p.group !== group) return false;
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return p.label.toLowerCase().includes(q) || p.subtitle.toLowerCase().includes(q);
    }),
  })).filter((g) => g.items.length > 0);

  // ─── Auth handlers ──────────────────────────────────────────────────────────

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        status: string; challengeToken?: string; riskScore?: number; riskSignals?: string[];
        qrDataUrl?: string; manualSecret?: string; issuer?: string; username?: string;
        csrfToken?: string; permissions?: string[]; user?: { roleCode?: string };
      }>('/auth/login', { method: 'POST', body: JSON.stringify({ username: username.trim(), password }) });

      if (res.status === 'MFA_REQUIRED' && res.challengeToken) {
        setPassword(''); setMfaCode(''); setUseRecoveryCode(false);
        setStep({ stage: 'MFA_CHALLENGE', challengeToken: res.challengeToken, riskScore: res.riskScore ?? 0, riskSignals: res.riskSignals ?? [] });
      } else if (res.status === 'MFA_ENROLLMENT_REQUIRED' && res.challengeToken && res.qrDataUrl && res.manualSecret) {
        setPassword(''); setMfaCode(''); setUseRecoveryCode(false); setShowManualSetup(false); setCopiedManualKey(false);
        setStep({ stage: 'MFA_ENROLL', challengeToken: res.challengeToken, qrDataUrl: res.qrDataUrl, manualSecret: res.manualSecret, issuer: res.issuer || 'AMHSMS', username: res.username || username.trim() });
      } else if (res.status === 'AUTHENTICATED' && res.csrfToken) {
        setPassword('');
        setMemoryCsrfToken(res.csrfToken);
        await refreshSession();
        router.replace(getPortalHomePath(res.permissions ?? [], res.user?.roleCode));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reach authentication server.');
    } finally { setBusy(false); }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step.stage !== 'MFA_CHALLENGE') return;
    setError(''); setBusy(true);
    try {
      const res = await apiFetch<{ csrfToken: string; permissions?: string[]; user?: { roleCode?: string } }>('/auth/mfa/verify', {
        method: 'POST', body: JSON.stringify({ challengeToken: step.challengeToken, code: mfaCode.trim(), isRecoveryCode: useRecoveryCode }),
      });
      setMfaCode(''); setMemoryCsrfToken(res.csrfToken);
      await refreshSession();
      router.replace(getPortalHomePath(res.permissions ?? [], res.user?.roleCode));
    } catch (err) { setError(err instanceof ApiError ? err.message : 'MFA verification failed.'); }
    finally { setBusy(false); }
  };

  const handleMfaEnrollConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step.stage !== 'MFA_ENROLL') return;
    setError(''); setBusy(true);
    try {
      const res = await apiFetch<{ csrfToken: string; recoveryCodes: string[]; permissions?: string[]; user?: { roleCode?: string; username?: string } }>('/auth/mfa/enroll/confirm', {
        method: 'POST', body: JSON.stringify({ challengeToken: step.challengeToken, code: mfaCode.replace(/\s+/g, '') }),
      });
      const redirectPath = getPortalHomePath(res.permissions ?? [], res.user?.roleCode);
      const enrolledUsername = res.user?.username || step.username;
      setMfaCode(''); setMemoryCsrfToken(res.csrfToken);
      await refreshSession();
      setCopiedRecoveryCodes(false); setAcknowledgedSaved(false);
      setStep({ stage: 'RECOVERY_CODES_DISPLAY', codes: res.recoveryCodes, redirectPath, username: enrolledUsername });
    } catch (err) { setError(err instanceof ApiError ? err.message : 'MFA enrollment failed.'); }
    finally { setBusy(false); }
  };

  const handleCopyManualKey = async () => {
    if (step.stage !== 'MFA_ENROLL') return;
    try { await navigator.clipboard.writeText(step.manualSecret); setCopiedManualKey(true); }
    catch { setError('Clipboard access denied.'); }
  };

  const handleCopyRecoveryCodes = async () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    try { await navigator.clipboard.writeText(step.codes.join('\n')); setCopiedRecoveryCodes(true); }
    catch { setError('Clipboard copy failed.'); }
  };

  const handleDownloadRecoveryCodes = () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    const lines = ['AMHSMS — Aykel Mesenado High School', `Account: ${step.username}`, `Generated: ${new Date().toISOString()}`, '', 'SINGLE-USE MFA RECOVERY CODES', ...step.codes.map((c, i) => `${String(i + 1).padStart(2, '0')}. ${c}`), ''].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines], { type: 'text/plain;charset=utf-8' }));
    a.download = `amhsms-${step.username}-recovery-codes.txt`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  const handleFinishRecoveryDisplay = () => {
    if (step.stage !== 'RECOVERY_CODES_DISPLAY') return;
    const target = step.redirectPath;
    setStep({ stage: 'SELECT_PORTAL' });
    router.replace(target);
  };

  const goBack = () => {
    setError(''); setMfaCode(''); setUseRecoveryCode(false);
    if (step.stage === 'PASSWORD') { setStep({ stage: 'SELECT_PORTAL' }); setUsername(''); setPassword(''); setShowPassword(false); }
    else if (step.stage === 'MFA_CHALLENGE' || step.stage === 'MFA_ENROLL') {
      const pid = (step as unknown as { portalId?: string }).portalId;
      setStep({ stage: 'PASSWORD', portalId: pid ?? '' });
    }
  };

  // ─── Shared sidebar ─────────────────────────────────────────────────────────

  const Sidebar = () => (
    <div className="lg:w-[42%] sidebar-gradient text-white p-8 lg:p-12 flex flex-col justify-between print:hidden">
      <div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center shadow-lg">
              <InfinityIcon className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight">AMHSMS</div>
              <div className="text-xs text-slate-400">Aykel Mesenado High School</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setLanguage(language === 'am' ? 'en' : 'am')}
              className="px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-indigo-100 transition">
              {language === 'am' ? 'English' : 'አማርኛ'}
            </button>
            <div className="flex items-center gap-1.5 bg-white/10 rounded-full px-3 py-1.5">
              <Globe className="w-3.5 h-3.5 text-indigo-300" />
              <select aria-label="Language" value={language} onChange={(e) => void setLanguage(e.target.value as LanguageCode)}
                className="bg-transparent text-xs font-medium text-white outline-none cursor-pointer">
                {availableLanguages.map((l) => (
                  <option key={l.code} value={l.code} className="bg-slate-900">{l.nativeName} ({l.label})</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="mt-10 max-w-sm">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium mb-4">
            <ShieldCheck className="w-3.5 h-3.5" /> School Management Platform
          </span>
          <h1 className="text-3xl lg:text-4xl font-bold leading-tight">
            Aykel Mesenado<br />High School
          </h1>
          <p className="mt-3 text-sm text-slate-300 leading-relaxed">
            One unified platform for every role — from director to student. Sign in to your portal.
          </p>
        </div>

        {/* Show selected portal highlight when signing in */}
        {selectedPortal && step.stage !== 'SELECT_PORTAL' && (
          <div className="mt-8 p-4 bg-white/10 border border-white/20 rounded-2xl">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl ${selectedPortal.color} ${selectedPortal.textColor} flex items-center justify-center`}>
                <selectedPortal.icon className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-white">{selectedPortal.label}</div>
                <div className="text-xs text-white/60">{selectedPortal.subtitle}</div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
        {['Argon2id + MFA', 'RBAC + ABAC + RLS', '15-Min Session Idle', 'Hash-Chained Audit Log'].map((item) => (
          <div key={item} className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{item}</span>
          </div>
        ))}
      </div>
    </div>
  );

  // ─── STAGE: Portal selection ─────────────────────────────────────────────────

  if (step.stage === 'SELECT_PORTAL') {
    return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
        <Sidebar />

        <main className="flex-1 overflow-y-auto p-6 lg:p-10">
          <div className="max-w-3xl mx-auto">
            {/* Header */}
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-slate-900">Select Your Portal</h2>
              <p className="text-sm text-slate-500 mt-1">Choose your role to continue to your personalised dashboard.</p>
            </div>

            {/* Search */}
            <div className="relative mb-6">
              <input
                type="text"
                placeholder="Search portal… (e.g. teacher, finance, nurse)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 pl-10 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 shadow-sm"
              />
              <ShieldCheck className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            </div>

            {/* Portal grid by group */}
            <div className="space-y-6">
              {filteredPortals.map(({ group, items }) => (
                <div key={group}>
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3">{group}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {items.map((portal) => {
                      const Icon = portal.icon;
                      return (
                        <button
                          key={portal.id}
                          type="button"
                          onClick={() => {
                            setStep({ stage: 'PASSWORD', portalId: portal.id });
                            setUsername(''); setPassword(''); setShowPassword(false); setError('');
                          }}
                          className="group flex items-start gap-3 p-4 rounded-2xl bg-white border border-slate-200 hover:border-indigo-400 hover:shadow-md transition text-left"
                        >
                          <div className={`w-10 h-10 rounded-xl shrink-0 flex items-center justify-center ${portal.color} ${portal.textColor} group-hover:scale-105 transition-transform`}>
                            <Icon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">{portal.label}</div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">{portal.subtitle}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {filteredPortals.length === 0 && (
                <div className="text-center py-16 text-slate-400">
                  <ShieldCheck className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="text-sm">No portal matched "{searchQuery}".</p>
                  <button type="button" onClick={() => setSearchQuery('')} className="mt-2 text-xs text-indigo-500 hover:underline">Clear search</button>
                </div>
              )}
            </div>

            {/* Footer links */}
            <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <div className="flex items-center gap-4">
                <Link href="/home" className="hover:text-indigo-600">Home</Link>
                <span>•</span>
                <Link href="/about" className="hover:text-indigo-600">About</Link>
                <span>•</span>
                <Link href="/contact" className="hover:text-indigo-600">Contact</Link>
              </div>
              <Link href="/apply" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100 transition">
                <UserPlus className="w-3.5 h-3.5" /> Apply for Admission →
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ─── STAGE: Password form ────────────────────────────────────────────────────

  if (step.stage === 'PASSWORD') {
    return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
        <Sidebar />
        <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-md executive-card p-8">
            {/* Back link */}
            <button type="button" onClick={goBack}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-indigo-600 mb-6 font-medium transition">
              <ArrowLeft className="w-3.5 h-3.5" /> All portals
            </button>

            {/* Portal badge */}
            {selectedPortal && (
              <div className="flex items-center gap-3 mb-6 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${selectedPortal.color} ${selectedPortal.textColor}`}>
                  <selectedPortal.icon className="w-4.5 h-4.5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-800">{selectedPortal.label}</div>
                  <div className="text-[11px] text-slate-500">{selectedPortal.subtitle}</div>
                </div>
              </div>
            )}

            <div className="mb-5">
              <div className="h-10 w-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
                <Lock className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-slate-900">Sign in</h2>
              <p className="text-xs text-slate-500 mt-1">Enter your credentials to access {selectedPortal?.label ?? 'your portal'}.</p>
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {tr('username')}
                </label>
                <input id="login-username" name="username" type="text" required autoFocus autoComplete="username"
                  value={username} onChange={(e) => setUsername(e.target.value)} placeholder={tr('usernamePlaceholder')}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
              </div>
              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {tr('password')}
                </label>
                <div className="relative">
                  <input id="login-password" name="password" type={showPassword ? 'text' : 'password'} required autoComplete="current-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tr('passwordPlaceholder')}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
                  <button type="button" tabIndex={-1} onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition">
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span>
                </div>
              )}

              <button type="submit" disabled={busy}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60">
                {busy ? tr('signingIn') : tr('signInBtn')}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-400">{tr('httpOnlySessionNote')}</span>
              <Link href="/recovery" className="font-medium text-indigo-600 hover:text-indigo-700">{tr('verifiedRecoveryLink')}</Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ─── STAGE: MFA challenge ────────────────────────────────────────────────────

  if (step.stage === 'MFA_CHALLENGE') {
    return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
        <Sidebar />
        <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-md executive-card p-8">
            <div className="mb-5">
              <div className="h-10 w-10 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mb-3">
                <KeyRound className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-slate-900">{tr('mfaTitle')}</h2>
              <p className="text-xs text-slate-500 mt-1">{tr('mfaVerifySubtitle')}</p>
            </div>

            {step.riskScore >= 40 && (
              <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                <strong>Risk signals:</strong> {step.riskSignals.join(', ')}
              </div>
            )}

            <form onSubmit={handleMfaVerify} className="space-y-4">
              <div>
                <label htmlFor="login-mfa-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {useRecoveryCode ? tr('mfaRecoveryCode') : tr('mfaCode')}
                </label>
                <input id="login-mfa-code" name="mfaCode" type="text" required autoFocus
                  inputMode={useRecoveryCode ? 'text' : 'numeric'} autoComplete="one-time-code"
                  value={mfaCode} onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={useRecoveryCode ? 'AMHS-XXXXX-XXXXX' : '000000'}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono tracking-wider outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span>
                </div>
              )}

              <button type="submit" disabled={busy}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition disabled:opacity-60">
                {busy ? tr('verifying') : tr('verifyBtn')}
              </button>
            </form>

            <div className="mt-4 flex items-center justify-between text-xs">
              <button type="button" onClick={() => { setUseRecoveryCode((v) => !v); setMfaCode(''); setError(''); }}
                className="text-indigo-600 font-medium hover:underline">
                {useRecoveryCode ? tr('useTotpCode') : tr('useRecoveryCode')}
              </button>
              <button type="button" onClick={goBack} className="text-slate-500 hover:text-slate-700">
                {tr('common:back')}
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ─── STAGE: MFA enroll ───────────────────────────────────────────────────────

  if (step.stage === 'MFA_ENROLL') {
    return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
        <Sidebar />
        <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-md executive-card p-8">
            <div className="flex items-center gap-2.5 mb-4">
              <div className="h-10 w-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">{tr('mfaEnrollTitle')}</h2>
                <p className="text-xs text-slate-500">{tr('mfaEnrollSubtitle')}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center bg-slate-50 rounded-2xl p-4 border border-slate-200 mb-4">
              <div className="flex flex-col items-center">
                <img src={step.qrDataUrl} alt="TOTP QR Code" className="w-44 h-44 rounded-xl bg-white p-2 border border-slate-200 shadow-sm" />
                <span className="mt-2 text-[11px] font-medium text-slate-500">{step.issuer} ({step.username})</span>
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-800 mb-2">{tr('mfaScanPrompt')}</h3>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-700">
                  {mfaEnrollSteps.map((s) => <li key={s}>{s}</li>)}
                </ol>
              </div>
            </div>

            <div className="mb-4">
              <button type="button" onClick={() => setShowManualSetup((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700">
                {showManualSetup ? <><ChevronUp className="w-3.5 h-3.5" /> {tr('common:close')}</> : <><ChevronDown className="w-3.5 h-3.5" /> {tr('mfaManualSetupTitle')}</>}
              </button>
              {showManualSetup && (
                <div className="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2 text-xs">
                  <div className="text-[11px] text-slate-500">
                    {tr('username')}: <strong>{step.username}</strong> • Issuer: <strong>{step.issuer}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2">
                    <code className="font-mono text-xs text-slate-900 break-all">{step.manualSecret}</code>
                    <button type="button" onClick={handleCopyManualKey}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100">
                      <Copy className="w-3 h-3" /> {copiedManualKey ? tr('common:copied') : tr('common:copy')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleMfaEnrollConfirm} className="space-y-3">
              <div>
                <label htmlFor="login-mfa-enroll-code" className="block text-xs font-semibold text-slate-700 mb-1">{tr('mfaCode')}</label>
                <input id="login-mfa-enroll-code" name="mfaEnrollCode" type="text" required autoFocus inputMode="numeric" autoComplete="one-time-code"
                  value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="000000"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono tracking-wider outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
              </div>
              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <button type="button" onClick={goBack}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                  {tr('common:back')}
                </button>
                <button type="submit" disabled={busy}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60">
                  {busy ? tr('verifying') : tr('mfaConfirmEnrollBtn')}
                </button>
              </div>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // ─── STAGE: Recovery codes display ──────────────────────────────────────────

  if (step.stage === 'RECOVERY_CODES_DISPLAY') {
    return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f6fc]">
        <Sidebar />
        <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-md executive-card p-8 print:shadow-none print:border-slate-300">
            <div className="mb-3">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold mb-2">
                <CheckCircle2 className="w-3.5 h-3.5" /> {tr('common:verified')}
              </div>
              <h2 className="text-lg font-bold text-slate-900">{tr('recoveryCodesTitle')}</h2>
              <p className="text-xs text-slate-600 mt-1">{tr('recoveryCodesSubtitle')}</p>
            </div>

            <div className="mb-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">{tr('recoveryCodesWarning')}</div>

            <div className="grid grid-cols-2 gap-2 bg-slate-900 text-emerald-300 p-4 rounded-xl font-mono text-xs mb-4 print:bg-white print:text-slate-900 print:border print:border-slate-400">
              {step.codes.map((c, idx) => (
                <div key={c}><span className="text-slate-500 mr-1.5">{String(idx + 1).padStart(2, '0')}.</span>{c}</div>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2 mb-4 print:hidden">
              <button type="button" onClick={handleCopyRecoveryCodes}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
                <Copy className="w-3.5 h-3.5" /> {copiedRecoveryCodes ? tr('copiedCodes') : tr('copyCodes')}
              </button>
              <button type="button" onClick={handleDownloadRecoveryCodes}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
                <Download className="w-3.5 h-3.5" /> {tr('downloadCodes')}
              </button>
              <button type="button" onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
                <Printer className="w-3.5 h-3.5" /> {tr('printCodes')}
              </button>
            </div>

            {error && (
              <div className="mb-3 flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 print:hidden">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-slate-700 mb-4 cursor-pointer print:hidden">
              <input type="checkbox" checked={acknowledgedSaved} onChange={(e) => setAcknowledgedSaved(e.target.checked)} className="mt-0.5" />
              <span>{tr('recoveryCodesWarning')}</span>
            </label>

            <button type="button" disabled={!acknowledgedSaved} onClick={handleFinishRecoveryDisplay}
              className="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-40 print:hidden">
              {tr('proceedBtn')}
            </button>
          </div>
        </main>
      </div>
    );
  }

  return null;
}
