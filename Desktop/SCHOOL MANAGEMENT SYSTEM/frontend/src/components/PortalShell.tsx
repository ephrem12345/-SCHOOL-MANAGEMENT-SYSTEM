'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as Icons from 'lucide-react';
import {
  ALL_NAV_ITEMS,
  getLocalizedGroupLabel,
  getLocalizedNavLabel,
  getPortalHomePath,
  type NavItem,
} from '@/lib/navigation';
import { useTranslation } from '@/lib/i18n';
import { formatAddisTime, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { apiFetch } from '@/lib/api';
import { usePortal } from './PortalContext';

function DynamicIcon({ name, className }: { name: string; className?: string }) {
  const IconComp =
    (Icons as unknown as Record<string, React.ComponentType<{ className?: string }>>)[
      name
    ] || Icons.Circle;
  return <IconComp className={className} />;
}

export function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t: tr } = useTranslation('common');
  const {
    user,
    permissions,
    loading,
    language,
    availableLanguages,
    setLanguage,
    calendarMode,
    setCalendarMode,
    pendingCount,
    unreadNotifications,
    hasPermission,
    logout,
  } = usePortal();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    Executive: true,
    'Academics & Students': true,
    'Finance & Resources': true,
    'Operations & Facilities': false,
    'Assurance & Approvals': true,
    'Account & Security': true,
    'Operational Portals': true,
  });

  // Ctrl+K Global Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ id: string; code: string; title: string; kind: string }>
  >([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [nowDate, setNowDate] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNowDate(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!hasPermission('dashboard.view') || searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const handle = setTimeout(async () => {
      try {
        const res = await apiFetch<{
          results: Array<{ id: string; code: string; title: string; kind: string }>;
        }>(`/director/search?q=${encodeURIComponent(searchQuery.trim())}`);
        setSearchResults(res.results);
      } catch {
        setSearchResults([]);
      }
    }, 220);
    return () => clearTimeout(handle);
  }, [searchQuery, hasPermission]);

  const authorizedItems = useMemo(
    () => ALL_NAV_ITEMS.filter((item) => hasPermission(item.permission)),
    [hasPermission]
  );

  const groupedItems = useMemo(() => {
    const groups = new Map<string, NavItem[]>();
    for (const item of authorizedItems) {
      const list = groups.get(item.group) ?? [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, [authorizedItems]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f4f6fc]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-indigo-600 animate-pulse" />
          <p className="text-sm font-medium text-slate-600">{tr('loading')}</p>
        </div>
      </div>
    );
  }

  const navigateFromSearch = (kind: string) => {
    setSearchOpen(false);
    setSearchQuery('');
    if (kind === 'STUDENT') router.push('/students');
    else if (kind === 'STAFF') router.push('/staff');
    else if (kind === 'APPROVAL') router.push('/approvals');
    else if (kind === 'DEPARTMENT') router.push('/departments');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full text-slate-200 select-none">
      {/* Brand Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
        <Link href={getPortalHomePath(permissions, user.roleCode)} className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 shrink-0 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center shadow-lg shadow-indigo-500/30">
            <Icons.Infinity className="w-6 h-6 text-white" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-white truncate">
                {tr('brandTitle')}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {tr('executiveSubtitle')}
              </div>
            </div>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden lg:flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white transition"
          aria-label={tr('navigation:sidebarTitle')}
        >
          {collapsed ? (
            <Icons.PanelLeftOpen className="w-4 h-4" />
          ) : (
            <Icons.PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Authorized Navigation */}
      <nav className="flex-1 overflow-y-auto sidebar-scroll px-3 py-4 space-y-4">
        {groupedItems.map(([groupName, items]) => {
          const isOpen = collapsed ? true : (openGroups[groupName] ?? true);
          const groupDisplay = getLocalizedGroupLabel(groupName, tr);
          return (
            <div key={groupName}>
              {!collapsed && (
                <button
                  type="button"
                  onClick={() =>
                    setOpenGroups((prev) => ({
                      ...prev,
                      [groupName]: !isOpen,
                    }))
                  }
                  className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200"
                >
                  <span>{groupDisplay}</span>
                  <Icons.ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      isOpen ? '' : '-rotate-90'
                    }`}
                  />
                </button>
              )}
              {isOpen && (
                <div className="mt-1 space-y-1">
                  {items.map((item) => {
                    const active = pathname === item.href;
                    const itemDisplay = getLocalizedNavLabel(item, tr);
                    const badge =
                      item.badgeKey === 'approvals'
                        ? pendingCount
                        : item.badgeKey === 'notifications'
                          ? unreadNotifications
                          : 0;
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        title={collapsed ? itemDisplay : undefined}
                        className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition ${
                          active
                            ? 'active-nav-pill text-white'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <DynamicIcon
                            name={item.iconName}
                            className="w-4 h-4 shrink-0"
                          />
                          {!collapsed && (
                            <span className="truncate">{itemDisplay}</span>
                          )}
                        </div>
                        {!collapsed && badge > 0 && (
                          <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-400/20 text-amber-300">
                            {badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Language Switcher */}
      <div className="p-3 border-t border-white/10">
        <div className="flex items-center gap-2 bg-white/5 rounded-xl px-2.5 py-2">
          <Icons.Globe className="w-4 h-4 text-indigo-300 shrink-0" />
          {!collapsed && (
            <select
              aria-label={tr('language')}
              value={language}
              onChange={(e) => void setLanguage(e.target.value)}
              className="w-full bg-transparent text-xs font-medium text-slate-200 outline-none cursor-pointer"
            >
              {availableLanguages.map((l) => (
                <option key={l.code} value={l.code} className="bg-slate-900 text-white">
                  {l.nativeName} ({l.label})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f4f6fc]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sidebar-gradient sticky top-0 h-screen transition-all duration-200 ${
          collapsed ? 'w-[76px]' : 'w-[272px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full sidebar-gradient z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Executive Header */}
        <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-[#e6ebf5] px-4 lg:px-8 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-1 max-w-xl">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                aria-label={tr('navigation:menuOpen')}
              >
                <Icons.Menu className="w-5 h-5" />
              </button>

              <div className="relative flex-1">
                <Icons.Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder={tr('searchPlaceholder')}
                  className="w-full pl-10 pr-4 py-2 rounded-full bg-[#f4f6fc] border border-[#e6ebf5] text-sm text-slate-700 placeholder:text-slate-400 outline-none focus:bg-white focus:border-indigo-400 transition"
                />

                {searchOpen && searchResults.length > 0 && (
                  <div className="absolute left-0 right-0 mt-2 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-50">
                    {searchResults.map((res) => (
                      <button
                        key={`${res.kind}-${res.id}`}
                        type="button"
                        onClick={() => navigateFromSearch(res.kind)}
                        className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-indigo-50/70 transition"
                      >
                        <div>
                          <div className="text-sm font-medium text-slate-800">
                            {res.title}
                          </div>
                          <div className="text-xs text-slate-500">{res.code}</div>
                        </div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600">
                          {res.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2.5">
              {/* Ethiopian / Gregorian Calendar Pill */}
              <div className="hidden md:flex items-center gap-1.5 bg-[#f4f6fc] border border-[#e6ebf5] rounded-full px-3 py-1.5 text-xs font-medium text-slate-700">
                <Icons.Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span>{formatSchoolDate(nowDate, calendarMode, language)}</span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-500">{formatAddisTime(nowDate)}</span>
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMode(
                      calendarMode === 'ETHIOPIAN' ? 'GREGORIAN' : 'ETHIOPIAN'
                    )
                  }
                  className="ml-1 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-semibold hover:bg-indigo-700"
                >
                  {calendarMode === 'ETHIOPIAN' ? 'ET' : 'GC'}
                </button>
              </div>

              <Link
                href="/modules/notifications"
                className="relative p-2 rounded-full border border-[#e6ebf5] text-slate-600 hover:bg-slate-50 transition"
                aria-label={tr('notificationsTitle')}
              >
                <Icons.Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadNotifications}
                  </span>
                )}
              </Link>

              {/* Profile Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((o) => !o)}
                  className="flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full border border-[#e6ebf5] bg-white hover:bg-slate-50 transition"
                >
                  <div className="h-7 w-7 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white text-xs font-bold flex items-center justify-center">
                    {user.fullName
                      .split(' ')
                      .slice(-2)
                      .map((p) => p[0])
                      .join('')}
                  </div>
                  <div className="hidden sm:block text-left">
                    <div className="text-xs font-semibold text-slate-800 leading-tight">
                      {user.fullName}
                    </div>
                    <div className="text-[10px] text-slate-500 leading-tight">
                      {user.roleName}
                    </div>
                  </div>
                  <Icons.ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white shadow-xl border border-slate-200 py-2 z-50">
                    <div className="px-4 py-2 border-b border-slate-100">
                      <div className="text-xs font-semibold text-slate-900">
                        {user.fullName}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {user.email}
                      </div>
                    </div>
                    <Link
                      href="/profile"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Icons.User className="w-3.5 h-3.5" /> {tr('navigation:myProfile')}
                    </Link>
                    <Link
                      href="/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Icons.SlidersHorizontal className="w-3.5 h-3.5" /> {tr('navigation:settingsLink')}
                    </Link>
                    {(hasPermission('security_reports.view_authorized') || hasPermission('security_soc.overview.view')) && (
                      <Link
                        href="/security"
                        onClick={() => setProfileMenuOpen(false)}
                        className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        <Icons.ShieldCheck className="w-3.5 h-3.5" /> {tr('navigation:securityCenter')}
                      </Link>
                    )}
                    <Link
                      href="/home"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Icons.Globe className="w-3.5 h-3.5" /> {tr('navigation:publicSiteLink')}
                    </Link>
                    <button
                      type="button"
                      onClick={logout}
                      className="w-full flex items-center gap-2 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50"
                    >
                      <Icons.LogOut className="w-3.5 h-3.5" /> {tr('navigation:signOut')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Page Main */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
