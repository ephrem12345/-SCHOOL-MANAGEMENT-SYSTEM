'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { ApiError, apiFetch, setMemoryCsrfToken } from '@/lib/api';
import {
  CORE_LANGUAGES,
  type LanguageCode,
  type LanguageMeta,
  applyServerTranslationOverrides,
  changeI18nLanguage,
  getCurrentLanguage,
  normalizeFrontendLang,
  setRegisteredLanguages,
  useTranslation,
} from '@/lib/i18n';

const STORAGE_LANG_KEY = 'amhsms_preferred_language';
const STORAGE_PRELOGIN_CHOICE_KEY = 'amhsms_prelogin_lang_choice';
const STORAGE_CALENDAR_KEY = 'amhsms_calendar_mode';

export interface AuthUser {
  id: string;
  schoolId: string;
  username: string;
  fullName: string;
  email: string;
  roleCode: string;
  roleName: string;
  approvalLimitEtb: number;
  dataClassificationCeiling: string;
  assignedAcademicYear: string;
  preferredLanguage: LanguageCode;
  mfaEnabled: boolean;
}

interface PortalContextValue {
  user: AuthUser | null;
  permissions: string[];
  loading: boolean;
  language: LanguageCode;
  availableLanguages: LanguageMeta[];
  setLanguage: (lang: LanguageCode) => Promise<void>;
  reloadLanguages: () => Promise<void>;
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN';
  setCalendarMode: (mode: 'ETHIOPIAN' | 'GREGORIAN') => void;
  pendingCount: number;
  unreadNotifications: number;
  setBadgeCounts: (approvals: number, notifications: number) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  requestStepUp: (onSuccess?: () => Promise<void> | void) => void;
  hasPermission: (perm: string) => boolean;
}

const PortalContext = createContext<PortalContextValue | null>(null);

export function PortalProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { t: tr } = useTranslation('common');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [language, setLanguageState] = useState<LanguageCode>(() => getCurrentLanguage());
  const [availableLanguages, setAvailableLanguages] = useState<LanguageMeta[]>(CORE_LANGUAGES);
  const [calendarMode, setCalendarModeState] = useState<'ETHIOPIAN' | 'GREGORIAN'>('ETHIOPIAN');
  const [pendingCount, setPendingCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  // Step-Up Reauthentication Modal State
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpCallback, setStepUpCallback] = useState<(() => Promise<void> | void) | null>(null);
  const [stepUpMode, setStepUpMode] = useState<'totp' | 'password'>('password');
  const [stepUpInput, setStepUpInput] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);

  const applyActiveLanguage = useCallback(async (rawCode: string, persistStorage = true) => {
    const normalized = await changeI18nLanguage(normalizeFrontendLang(rawCode));
    setLanguageState(normalized);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = normalized;
    }
    if (persistStorage && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_LANG_KEY, normalized);
      } catch {
        // ignore storage restrictions
      }
    }
    return normalized;
  }, []);

  const reloadLanguages = useCallback(async () => {
    try {
      const pub = await apiFetch<{
        defaultLanguage: string;
        languages: LanguageMeta[];
        overrides: Record<string, Record<string, Record<string, string>>>;
      }>('/public/languages');
      if (Array.isArray(pub.languages) && pub.languages.length > 0) {
        setAvailableLanguages(pub.languages);
        setRegisteredLanguages(pub.languages, pub.defaultLanguage);
      }
      if (pub.overrides) {
        applyServerTranslationOverrides(pub.overrides);
      }
      if (typeof window !== 'undefined') {
        const stored = window.localStorage.getItem(STORAGE_LANG_KEY);
        if (!stored && pub.defaultLanguage) {
          await applyActiveLanguage(pub.defaultLanguage, false);
        }
      }
    } catch {
      // Fall back cleanly to built-in CORE_LANGUAGES when offline/booting
    }
  }, [applyActiveLanguage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedLang = window.localStorage.getItem(STORAGE_LANG_KEY);
      if (savedLang) {
        void applyActiveLanguage(savedLang, false);
      }
      const savedCal = window.localStorage.getItem(STORAGE_CALENDAR_KEY);
      if (savedCal === 'ETHIOPIAN' || savedCal === 'GREGORIAN') {
        setCalendarModeState(savedCal);
      }
    } catch {
      // ignore storage errors
    }
    void reloadLanguages();
  }, [applyActiveLanguage, reloadLanguages]);

  const setCalendarMode = useCallback((mode: 'ETHIOPIAN' | 'GREGORIAN') => {
    setCalendarModeState(mode);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_CALENDAR_KEY, mode);
      } catch {
        // ignore
      }
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiFetch<{
        csrfToken: string;
        user: AuthUser;
        permissions: string[];
      }>('/auth/me');
      setMemoryCsrfToken(data.csrfToken);
      setUser(data.user);
      setPermissions(data.permissions);

      let chosen = data.user.preferredLanguage || 'en';
      if (typeof window !== 'undefined') {
        const preloginChoice = window.localStorage.getItem(STORAGE_PRELOGIN_CHOICE_KEY);
        if (preloginChoice) {
          chosen = preloginChoice;
          window.localStorage.removeItem(STORAGE_PRELOGIN_CHOICE_KEY);
          if (preloginChoice !== data.user.preferredLanguage) {
            void apiFetch('/profile', {
              method: 'PATCH',
              body: JSON.stringify({ preferredLanguage: preloginChoice }),
            }).catch(() => undefined);
          }
        }
      }
      await applyActiveLanguage(chosen, true);
    } catch {
      setUser(null);
      setPermissions([]);
      setMemoryCsrfToken('');
    } finally {
      setLoading(false);
    }
  }, [applyActiveLanguage]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUnauthorized = () => {
      setUser(null);
      setPermissions([]);
      setMemoryCsrfToken('');
    };
    window.addEventListener('amhsms:unauthorized', onUnauthorized);
    return () => window.removeEventListener('amhsms:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    const publicPaths = ['/login', '/recovery', '/apply', '/home', '/about', '/contact', '/access-denied', '/change-password'];
    if (!loading && !user && !publicPaths.includes(pathname)) {
      router.replace('/login');
    }
  }, [loading, user, pathname, router]);

  const setLanguage = useCallback(
    async (nextCode: LanguageCode) => {
      const normalized = await applyActiveLanguage(nextCode, true);
      if (typeof window !== 'undefined' && !user) {
        try {
          window.localStorage.setItem(STORAGE_PRELOGIN_CHOICE_KEY, normalized);
        } catch {
          // ignore
        }
      }
      if (user) {
        setUser((prev) => (prev ? { ...prev, preferredLanguage: normalized } : prev));
        try {
          await apiFetch('/profile', {
            method: 'PATCH',
            body: JSON.stringify({ preferredLanguage: normalized }),
          });
        } catch {
          // UI language still remains persisted locally if profile sync rejects/offline
        }
      }
    },
    [applyActiveLanguage, user]
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // ignore if already expired
    } finally {
      setUser(null);
      setPermissions([]);
      setMemoryCsrfToken('');
      router.replace('/login');
    }
  }, [router]);

  const setBadgeCounts = useCallback((approvals: number, notifications: number) => {
    setPendingCount(approvals);
    setUnreadNotifications(notifications);
  }, []);

  const hasPermission = useCallback(
    (perm: string) => permissions.includes(perm),
    [permissions]
  );

  const requestStepUp = useCallback((onSuccess?: () => Promise<void> | void) => {
    setStepUpError('');
    setStepUpInput('');
    setStepUpCallback(() => onSuccess ?? null);
    setStepUpOpen(true);
  }, []);

  const submitStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setStepUpBusy(true);
    setStepUpError('');
    try {
      await apiFetch('/auth/step-up', {
        method: 'POST',
        body: JSON.stringify(
          stepUpMode === 'totp'
            ? { totpCode: stepUpInput.trim() }
            : { password: stepUpInput }
        ),
      });
      setStepUpOpen(false);
      setStepUpInput('');
      if (stepUpCallback) {
        await stepUpCallback();
      }
    } catch (err) {
      setStepUpError(
        err instanceof ApiError ? err.message : tr('errors:STEP_UP_REQUIRED')
      );
    } finally {
      setStepUpBusy(false);
    }
  };

  return (
    <PortalContext.Provider
      value={{
        user,
        permissions,
        loading,
        language,
        availableLanguages,
        setLanguage,
        reloadLanguages,
        calendarMode,
        setCalendarMode,
        pendingCount,
        unreadNotifications,
        setBadgeCounts,
        refreshSession,
        logout,
        requestStepUp,
        hasPermission,
      }}
    >
      {children}

      {stepUpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-3 mb-3">
              <div className="h-10 w-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
                MFA
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {tr('stepUpModalTitle')}
                </h3>
                <p className="text-xs text-slate-500">{tr('stepUpModalBody')}</p>
              </div>
            </div>

            <div className="flex gap-2 mb-4 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setStepUpMode('password');
                  setStepUpInput('');
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition ${
                  stepUpMode === 'password'
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                {tr('stepUpPasswordLabel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStepUpMode('totp');
                  setStepUpInput('');
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition ${
                  stepUpMode === 'totp'
                    ? 'bg-white text-indigo-600 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                {tr('auth:mfaCode')}
              </button>
            </div>

            <form onSubmit={submitStepUp} className="space-y-4">
              <input
                type={stepUpMode === 'password' ? 'password' : 'text'}
                required
                autoFocus
                value={stepUpInput}
                onChange={(e) => setStepUpInput(e.target.value)}
                placeholder={
                  stepUpMode === 'totp'
                    ? tr('auth:mfaCode')
                    : tr('stepUpPasswordLabel')
                }
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              />
              {stepUpError && (
                <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">
                  {stepUpError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStepUpOpen(false)}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100"
                >
                  {tr('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={stepUpBusy}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60"
                >
                  {stepUpBusy ? tr('auth:verifying') : tr('stepUpConfirmBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalContext.Provider>
  );
}

export function usePortal() {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error('usePortal must be used inside PortalProvider');
  return ctx;
}
