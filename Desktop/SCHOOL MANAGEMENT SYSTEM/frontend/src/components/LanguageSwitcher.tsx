'use client';

import React, { useState } from 'react';
import { Globe } from 'lucide-react';
import { usePortal } from '@/components/PortalContext';
import { useTranslation } from '@/lib/i18n';

interface LanguageSwitcherProps {
  compact?: boolean;
  className?: string;
}

export function LanguageSwitcher({ compact = false, className = '' }: LanguageSwitcherProps) {
  const { language, setLanguage, availableLanguages } = usePortal();
  const { t } = useTranslation('common');
  const [busy, setBusy] = useState(false);

  const handleChange = async (nextCode: string) => {
    setBusy(true);
    try {
      await setLanguage(nextCode);
    } finally {
      setBusy(false);
    }
  };

  return (
    <label className={`inline-flex items-center gap-1.5 ${className}`}>
      <Globe className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
      {!compact && (
        <span className="text-xs font-medium text-slate-600 hidden sm:inline">
          {t('language')}:
        </span>
      )}
      <select
        aria-label={t('language')}
        value={language}
        disabled={busy}
        onChange={(e) => void handleChange(e.target.value)}
        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:opacity-60"
      >
        {availableLanguages.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.nativeName} ({lang.label})
          </option>
        ))}
      </select>
    </label>
  );
}
