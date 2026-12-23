'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Calendar, Mail, MapPin, Menu, Phone, ShieldCheck, X } from 'lucide-react';
import { usePortal } from './PortalContext';
import { LanguageSwitcher } from './LanguageSwitcher';
import { useTranslation } from '@/lib/i18n';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { getPortalHomePath } from '@/lib/navigation';

function SchoolCrestLogo({ compact = false }: { compact?: boolean }) {
  const dim = compact ? 'h-9 w-9' : 'h-11 w-11';
  return (
    <div
      className={`${dim} shrink-0 rounded-xl bg-gradient-to-br from-[#071c3d] via-[#0f3460] to-[#1d4ed8] border-2 border-[#d4a017] p-1.5 flex items-center justify-center shadow-md`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 36 36" className="w-full h-full" fill="none">
        <path
          d="M18 3L31 7.8V16.8C31 24.9 25.5 31.3 18 33.6C10.5 31.3 5 24.9 5 16.8V7.8L18 3Z"
          fill="#0b254a"
          stroke="#f5c344"
          strokeWidth="1.8"
        />
        <path
          d="M10.5 13.5C13 12.6 15.6 13.1 17.5 14.3V24.5C15.6 23.4 13 23 10.5 23.7V13.5Z"
          fill="#ffffff"
        />
        <path
          d="M25.5 13.5C23 12.6 20.4 13.1 18.5 14.3V24.5C20.4 23.4 23 23 25.5 23.7V13.5Z"
          fill="#f8fafc"
        />
        <circle cx="18" cy="9.6" r="2.1" fill="#f5c344" />
      </svg>
    </div>
  );
}

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { user, permissions, language, calendarMode } = usePortal();
  const { t } = useTranslation('common');
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const navLinks = [
    { href: '/home', label: t('auth:publicHome'), active: pathname === '/home' },
    { href: '/apply', label: t('navigation:nav.admissions'), active: pathname === '/apply' },
    { href: '/apply#application-tracker', label: t('public:navTrackStatus'), active: false },
    { href: '/home#announcements', label: t('public:navAnnouncements'), active: false },
    { href: '/about', label: t('auth:publicAbout'), active: pathname === '/about' },
    { href: '/contact', label: t('auth:publicContact'), active: pathname === '/contact' },
  ];

  const portalCtaHref = user ? getPortalHomePath(permissions, user.roleCode) : '/login';
  const portalCtaLabel = user ? t('returnHome') : t('goToLogin');

  return (
    <div className="min-h-screen flex flex-col bg-[#f3f6fb] text-slate-900">
      {/* Institutional top utility bar */}
      <div className="bg-[#071c3d] text-slate-200 border-b border-[#d4a017]/35">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-[#fde68a] font-medium">
              <MapPin className="w-3.5 h-3.5 shrink-0 text-[#f5c344]" />
              {t('public:schoolLocation')}
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 text-slate-300">
              <Calendar className="w-3.5 h-3.5 shrink-0 text-[#f5c344]" />
              {formatSchoolDate(new Date(), calendarMode, language)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-300">
            <a href="tel:+251583340112" className="inline-flex items-center gap-1 hover:text-white transition">
              <Phone className="w-3 h-3 text-[#f5c344]" /> +251-58-334-0112
            </a>
            <a href="mailto:office@aykelmesenado.edu.et" className="hidden sm:inline-flex items-center gap-1 hover:text-white transition">
              <Mail className="w-3 h-3 text-[#f5c344]" /> office@aykelmesenado.edu.et
            </a>
          </div>
        </div>
      </div>

      {/* Main Blue / White / Gold header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b-2 border-[#d4a017]/75 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-3">
          <Link href="/home" className="flex items-center gap-3 min-w-0 flex-1">
            <SchoolCrestLogo compact />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#0f3460] text-[#f5c344] text-[11px] font-extrabold tracking-wider shrink-0">
                  {t('brandTitle')}
                </span>
                <span className="text-xs sm:text-base font-extrabold text-[#071c3d] leading-snug">
                  {t('brandFull')}
                </span>
              </div>
              <div className="hidden sm:flex text-[11px] text-slate-600 items-center gap-1 mt-0.5">
                <MapPin className="w-3 h-3 text-[#d4a017] shrink-0" />
                <span>{t('public:schoolLocation')}</span>
              </div>
            </div>
          </Link>

          {/* Actions & Mobile Toggle */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden sm:block">
              <LanguageSwitcher compact />
            </div>
            <Link
              href={portalCtaHref}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0f3460] to-[#1d4ed8] text-white border border-[#0a244e] text-xs font-bold px-3 sm:px-4 py-2 shadow-sm hover:brightness-110 transition whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#f5c344] shrink-0" />
              <span className="hidden sm:inline">{portalCtaLabel}</span>
              <span className="sm:hidden">{t('goToLogin')}</span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-expanded={mobileNavOpen}
              aria-label="Toggle navigation menu"
              className="md:hidden inline-flex items-center justify-center h-9 w-9 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition shrink-0"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Dedicated Clean Desktop & Tablet Navigation Row */}
        <div className="hidden md:block border-t border-slate-200/80 bg-[#f8fafd]">
          <nav
            aria-label="Primary navigation"
            className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-1.5 flex flex-wrap items-center gap-1.5"
          >
            {navLinks.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                  item.active
                    ? 'bg-[#0f3460] text-white shadow-2xs border-b-2 border-[#d4a017]'
                    : 'text-slate-700 hover:bg-blue-50 hover:text-[#0f3460]'
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-2.5 shadow-md">
            <div className="grid grid-cols-2 gap-2">
              {navLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileNavOpen(false)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition text-center ${
                    item.active
                      ? 'bg-[#0f3460] text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-blue-50 hover:text-[#0f3460]'
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </div>
            <div className="sm:hidden pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">{t('language')}:</span>
              <LanguageSwitcher compact />
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Clean Navy & Gold Institutional Footer */}
      <footer className="amhsms-footer py-10 px-4 sm:px-6 lg:px-8 mt-8">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 pb-8 border-b border-white/10">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <SchoolCrestLogo compact />
              <div>
                <div className="text-sm font-extrabold text-white">{t('brandFull')}</div>
                <div className="text-xs font-semibold text-[#f5c344]">{t('brandTitle')}</div>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed max-w-sm">
              {t('public:heroSubtitle')}
            </p>
            <div className="text-[11px] text-slate-400">
              {t('navigation:addisClockLabel')} • Ethiopia
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#f5c344]">
              {t('public:quickLinksTitle')}
            </h2>
            <ul className="grid grid-cols-2 gap-2 text-xs">
              <li><Link href="/home" className="hover:text-white transition">{t('auth:publicHome')}</Link></li>
              <li><Link href="/apply" className="hover:text-white transition">{t('navigation:nav.admissions')}</Link></li>
              <li><Link href="/apply#application-tracker" className="hover:text-white transition">{t('public:navTrackStatus')}</Link></li>
              <li><Link href="/home#announcements" className="hover:text-white transition">{t('public:navAnnouncements')}</Link></li>
              <li><Link href="/about" className="hover:text-white transition">{t('auth:publicAbout')}</Link></li>
              <li><Link href="/contact" className="hover:text-white transition">{t('auth:publicContact')}</Link></li>
              <li><Link href="/login" className="text-[#fde68a] hover:text-white font-semibold transition">{t('goToLogin')}</Link></li>
            </ul>
          </div>

          <div className="space-y-3 text-xs">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#f5c344]">
              {t('public:contactInfoTitle')}
            </h2>
            <div className="space-y-2 text-slate-300">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#f5c344] shrink-0 mt-0.5" />
                <span>{t('public:schoolLocation')}</span>
              </div>
              <div className="flex items-center gap-2">
                <Phone className="w-4 h-4 text-[#f5c344] shrink-0" />
                <span>+251-58-334-0112</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#f5c344] shrink-0" />
                <span>office@aykelmesenado.edu.et</span>
              </div>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto pt-5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
          <div>
            © {new Date().getFullYear()} {t('brandFull')} ({t('brandTitle')}).
          </div>
          <div className="inline-flex items-center gap-1.5 text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-[#f5c344]" />
            <span>{t('auth:httpOnlySessionNote')}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
