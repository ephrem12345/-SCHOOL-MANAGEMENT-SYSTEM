'use client';

import React from 'react';
import Link from 'next/link';
import { Infinity as InfinityIcon, ShieldCheck } from 'lucide-react';
import { usePortal } from './PortalContext';
import { LanguageSwitcher } from './LanguageSwitcher';
import { useTranslation } from '@/lib/i18n';
import { getPortalHomePath } from '@/lib/navigation';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user, permissions } = usePortal();
  const { t } = useTranslation('common');

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f6fc] text-slate-900">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <Link href="/home" className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow">
              <InfinityIcon className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">{t('brandTitle')}</div>
              <div className="text-[11px] text-slate-500">{t('brandFull')}</div>
            </div>
          </Link>

          <nav className="flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-700">
            <Link href="/home" className="hover:text-indigo-600">{t('auth:publicHome')}</Link>
            <Link href="/about" className="hover:text-indigo-600">{t('auth:publicAbout')}</Link>
            <Link href="/apply" className="hover:text-indigo-600">{t('navigation:nav.admissions')}</Link>
            <Link href="/contact" className="hover:text-indigo-600">{t('auth:publicContact')}</Link>
          </nav>

          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            {user ? (
              <Link
                href={getPortalHomePath(permissions, user.roleCode)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold px-3.5 py-2 hover:bg-indigo-700"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> {t('returnHome')}
              </Link>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold px-3.5 py-2 hover:bg-indigo-700"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> {t('goToLogin')}
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 py-8 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs">
          <div>
            <div className="font-bold text-white">{t('brandFull')} ({t('brandTitle')})</div>
            <div className="text-slate-400 mt-1">{t('navigation:addisClockLabel')} • Ethiopia</div>
          </div>
          <div className="flex gap-4">
            <Link href="/home" className="hover:text-white">{t('auth:publicHome')}</Link>
            <Link href="/about" className="hover:text-white">{t('auth:publicAbout')}</Link>
            <Link href="/apply" className="hover:text-white">{t('navigation:nav.admissions')}</Link>
            <Link href="/contact" className="hover:text-white">{t('auth:publicContact')}</Link>
            <Link href="/login" className="hover:text-white">{t('goToLogin')}</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
