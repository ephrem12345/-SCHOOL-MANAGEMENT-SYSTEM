'use client';

import React from 'react';
import Link from 'next/link';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { usePortal } from '@/components/PortalContext';
import { getPortalHomePath } from '@/lib/navigation';
import { useTranslation } from '@/lib/i18n';

export default function AccessDeniedPage() {
  const { user, permissions } = usePortal();
  const { t } = useTranslation('common');
  const homePath = user ? getPortalHomePath(permissions, user.roleCode) : '/login';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f6fc] p-6">
      <div className="max-w-md w-full executive-card p-8 text-center space-y-4">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">{t('accessDeniedTitle')}</h1>
        <p className="text-xs text-slate-600 leading-relaxed">
          {t('accessDeniedBody')} ({user?.roleCode || 'Guest'})
        </p>
        <Link
          href={homePath}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold px-5 py-2.5 hover:bg-indigo-700"
        >
          <ArrowLeft className="w-4 h-4" /> {t('returnHome')}
        </Link>
      </div>
    </div>
  );
}
