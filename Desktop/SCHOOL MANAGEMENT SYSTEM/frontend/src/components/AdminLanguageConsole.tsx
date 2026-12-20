'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Globe2, CheckCircle2, AlertCircle, Plus, RefreshCw } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { usePortal } from '@/components/PortalContext';
import {
  HUMAN_REVIEW_ITEMS,
  I18N_NAMESPACES,
  auditTranslationCoverage,
  loadAllCoreLanguagePacks,
  type I18nNamespace,
  type TranslationCoverageEntry,
  useTranslation,
} from '@/lib/i18n';
import { StatusBadge } from '@/components/StateViews';

interface SystemLanguageRow {
  id: string;
  code: string;
  name: string;
  native_name: string;
  locale: string;
  direction: 'ltr' | 'rtl';
  calendar_default: 'ETHIOPIAN' | 'GREGORIAN';
  font_family: string;
  is_core: boolean;
  is_enabled: boolean;
  is_default: boolean;
  fallback_code: string;
  sort_order: number;
}

interface SystemTranslationRow {
  id: string;
  language_code: string;
  namespace: string;
  translation_key: string;
  translation_value: string;
  review_status: 'APPROVED' | 'NEEDS_REVIEW' | 'MACHINE_DRAFT';
  review_note: string;
  reviewer_username?: string | null;
  updated_at: string;
}

interface LangStatRow {
  language_code: string;
  approved_count: number;
  needs_review_count: number;
  draft_count: number;
}

export function AdminLanguageConsole() {
  const { requestStepUp, reloadLanguages, hasPermission } = usePortal();
  const { t } = useTranslation('common');
  const canManage = hasPermission('system.settings.manage');

  const [languages, setLanguages] = useState<SystemLanguageRow[]>([]);
  const [stats, setStats] = useState<LangStatRow[]>([]);
  const [translations, setTranslations] = useState<SystemTranslationRow[]>([]);
  const [coverage, setCoverage] = useState<TranslationCoverageEntry[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterLang, setFilterLang] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Add Language form
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newNative, setNewNative] = useState('');
  const [newLocale, setNewLocale] = useState('et-ET');
  const [newCalendar, setNewCalendar] = useState<'ETHIOPIAN' | 'GREGORIAN'>('ETHIOPIAN');
  const [newFallback, setNewFallback] = useState('en');

  // Edit / Upsert translation form
  const [editLang, setEditLang] = useState('om');
  const [editNs, setEditNs] = useState<I18nNamespace>('common');
  const [editKey, setEditKey] = useState('');
  const [editVal, setEditVal] = useState('');
  const [editNote, setEditNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [langRes, transRes, packs] = await Promise.all([
        apiFetch<{ languages: SystemLanguageRow[]; translationStats: LangStatRow[] }>('/system/languages'),
        apiFetch<{ translations: SystemTranslationRow[] }>(
          `/system/translations?${new URLSearchParams({
            ...(filterStatus ? { reviewStatus: filterStatus } : {}),
            ...(filterLang ? { languageCode: filterLang } : {}),
          }).toString()}`
        ),
        loadAllCoreLanguagePacks(),
      ]);
      setLanguages(langRes.languages);
      setStats(langRes.translationStats);
      setTranslations(transRes.translations);
      setCoverage(auditTranslationCoverage(packs));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [filterLang, filterStatus, t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const withStepUp = (fn: () => Promise<void>) => {
    setErr('');
    setMsg('');
    fn().catch((e) => {
      if (e instanceof ApiError && e.status === 428) {
        requestStepUp(async () => {
          await fn();
        });
      } else {
        setErr(e instanceof ApiError ? e.message : t('loadFailed'));
      }
    });
  };

  const handleAddLanguage = (e: React.FormEvent) => {
    e.preventDefault();
    withStepUp(async () => {
      await apiFetch('/system/languages', {
        method: 'POST',
        body: JSON.stringify({
          code: newCode.trim().toLowerCase(),
          name: newName.trim(),
          nativeName: newNative.trim(),
          locale: newLocale.trim(),
          calendarDefault: newCalendar,
          fallbackCode: newFallback.trim().toLowerCase(),
        }),
      });
      setNewCode('');
      setNewName('');
      setNewNative('');
      setMsg(t('createdSuccess'));
      await Promise.all([loadAll(), reloadLanguages()]);
    });
  };

  const handleToggleEnabled = (lang: SystemLanguageRow) => {
    withStepUp(async () => {
      await apiFetch(`/system/languages/${lang.code}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled: !lang.is_enabled }),
      });
      setMsg(t('updatedSuccess'));
      await Promise.all([loadAll(), reloadLanguages()]);
    });
  };

  const handleSetDefault = (lang: SystemLanguageRow) => {
    withStepUp(async () => {
      await apiFetch(`/system/languages/${lang.code}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      });
      setMsg(t('updatedSuccess'));
      await Promise.all([loadAll(), reloadLanguages()]);
    });
  };

  const handleSaveTranslation = (
    payload: {
      languageCode: string;
      namespace: string;
      translationKey: string;
      translationValue: string;
      reviewStatus: 'APPROVED' | 'NEEDS_REVIEW' | 'MACHINE_DRAFT';
      reviewNote: string;
    }
  ) => {
    withStepUp(async () => {
      await apiFetch('/system/translations', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setMsg(t('updatedSuccess'));
      setEditKey('');
      setEditVal('');
      setEditNote('');
      await Promise.all([loadAll(), reloadLanguages()]);
    });
  };

  // Aggregate per-language dictionary coverage
  const langCoverageSummary = Array.from(
    coverage.reduce((map, row) => {
      const prev = map.get(row.languageCode) ?? {
        languageCode: row.languageCode,
        totalRequired: 0,
        translatedDistinct: 0,
        missing: 0,
        needsReview: 0,
      };
      prev.totalRequired += row.totalRequired;
      prev.translatedDistinct += row.translatedDistinctCount;
      prev.missing += row.missingKeys.length;
      prev.needsReview += row.needsReviewCount;
      map.set(row.languageCode, prev);
      return map;
    }, new Map<string, { languageCode: string; totalRequired: number; translatedDistinct: number; missing: number; needsReview: number }>())
      .values()
  );

  return (
    <div className="space-y-6">
      <div className="executive-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Globe2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">{t('langAdminTitle')}</h2>
              <p className="text-xs text-slate-500">{t('langAdminSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('refresh')}
          </button>
        </div>

        {canManage && (
          <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-2 rounded-xl">
            {t('stepUpRequiredHint')}
          </p>
        )}
        {msg && <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl">{msg}</p>}
        {err && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">{err}</p>}

        {/* Coverage Metrics */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-3">{t('coverageTitle')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {langCoverageSummary.map((c) => {
              const dbStat = stats.find((s) => s.language_code === c.languageCode);
              const pct = c.totalRequired > 0 ? Math.round(((c.totalRequired - c.missing) / c.totalRequired) * 100) : 100;
              return (
                <div key={c.languageCode} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold uppercase text-slate-900">{c.languageCode}</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">{pct}%</span>
                  </div>
                  <div className="text-slate-600">
                    {t('approvedStatus')}: <span className="font-semibold text-slate-900">{c.translatedDistinct}/{c.totalRequired}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{t('missingKeysCount')}: {c.missing}</span>
                    <span>{t('needsReviewCount')}: {c.needsReview + (dbStat?.needs_review_count ?? 0)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Registered Languages Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
              <tr>
                <th className="px-3 py-2.5">{t('langCode')}</th>
                <th className="px-3 py-2.5">{t('langName')}</th>
                <th className="px-3 py-2.5">{t('langNativeName')}</th>
                <th className="px-3 py-2.5">{t('langLocale')}</th>
                <th className="px-3 py-2.5">{t('langCalendarDefault')}</th>
                <th className="px-3 py-2.5">{t('status')}</th>
                {canManage && <th className="px-3 py-2.5 text-right">{t('actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {languages.map((lang) => (
                <tr key={lang.id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2.5 font-mono font-bold text-indigo-700">{lang.code}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    {lang.name}{' '}
                    {lang.is_core && (
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-600">
                        {t('coreLangBadge')}
                      </span>
                    )}
                    {lang.is_default && (
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-100 text-[10px] font-semibold text-indigo-700">
                        {t('defaultLangBadge')}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-800">{lang.native_name}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-600">{lang.locale}</td>
                  <td className="px-3 py-2.5 text-slate-600">{lang.calendar_default}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={lang.is_enabled ? 'ACTIVE' : 'DISABLED'} />
                  </td>
                  {canManage && (
                    <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      {!lang.is_default && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(lang)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                        >
                          {t('setDefault')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleEnabled(lang)}
                        className={`px-2.5 py-1 rounded-lg font-semibold ${
                          lang.is_enabled
                            ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                            : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {lang.is_enabled ? t('disable') : t('enable')}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Add Language Pack Form */}
        {canManage && (
          <form onSubmit={handleAddLanguage} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-800 uppercase flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-indigo-600" /> {t('addLanguageTitle')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <input
                type="text"
                required
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="e.g. wal"
                aria-label={t('langCode')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
              />
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('langName')}
                aria-label={t('langName')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
              />
              <input
                type="text"
                required
                value={newNative}
                onChange={(e) => setNewNative(e.target.value)}
                placeholder={t('langNativeName')}
                aria-label={t('langNativeName')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
              />
              <input
                type="text"
                required
                value={newLocale}
                onChange={(e) => setNewLocale(e.target.value)}
                placeholder="wal-ET"
                aria-label={t('langLocale')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
              />
              <select
                value={newCalendar}
                onChange={(e) => setNewCalendar(e.target.value as 'ETHIOPIAN' | 'GREGORIAN')}
                aria-label={t('langCalendarDefault')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none"
              >
                <option value="ETHIOPIAN">{t('ethiopianCal')}</option>
                <option value="GREGORIAN">{t('gregorianCal')}</option>
              </select>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 text-white text-xs font-semibold px-3 py-1.5 hover:bg-indigo-700"
              >
                {t('addLanguageBtn')}
              </button>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <span>{t('langFallbackCode')}:</span>
              <input
                type="text"
                value={newFallback}
                onChange={(e) => setNewFallback(e.target.value)}
                className="w-20 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs"
              />
            </div>
          </form>
        )}
      </div>

      {/* Translation Governance & Human Review Queue */}
      <div className="executive-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t('translationGovernanceTitle')}</h3>
            <p className="text-xs text-slate-500">
              {t('needsReviewCount')}: {HUMAN_REVIEW_ITEMS.length + translations.filter((x) => x.review_status === 'NEEDS_REVIEW').length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterLang}
              onChange={(e) => setFilterLang(e.target.value)}
              aria-label={t('language')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none"
            >
              <option value="">{t('all')}</option>
              {languages.map((l) => (
                <option key={l.code} value={l.code}>{l.code} — {l.name}</option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label={t('reviewQueueFilter')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none"
            >
              <option value="">{t('allStatuses')}</option>
              <option value="NEEDS_REVIEW">{t('needsReview')}</option>
              <option value="APPROVED">{t('approvedStatus')}</option>
              <option value="MACHINE_DRAFT">{t('machineDraft')}</option>
            </select>
          </div>
        </div>

        {/* Live Translation Override Form */}
        {canManage && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
              <select
                value={editLang}
                onChange={(e) => setEditLang(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>{l.code} — {l.native_name}</option>
                ))}
              </select>
              <select
                value={editNs}
                onChange={(e) => setEditNs(e.target.value as I18nNamespace)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              >
                {I18N_NAMESPACES.map((ns) => (
                  <option key={ns} value={ns}>{ns}</option>
                ))}
              </select>
              <input
                type="text"
                value={editKey}
                onChange={(e) => setEditKey(e.target.value)}
                placeholder={t('keyLabel')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                placeholder={t('valueLabel')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs md:col-span-2"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder={t('reviewNoteLabel')}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={!editKey.trim() || !editVal.trim()}
                onClick={() =>
                  handleSaveTranslation({
                    languageCode: editLang,
                    namespace: editNs,
                    translationKey: editKey.trim(),
                    translationValue: editVal.trim(),
                    reviewStatus: 'APPROVED',
                    reviewNote: editNote.trim(),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold px-3 py-1.5 hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {t('approveTranslation')}
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2 max-h-80 overflow-y-auto">
          {translations.map((tr) => (
            <div
              key={tr.id}
              className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-indigo-700">{tr.language_code}</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px]">{tr.namespace}:{tr.translation_key}</span>
                  {tr.review_status === 'NEEDS_REVIEW' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                      <AlertCircle className="w-3 h-3" /> {t('needsReview')}
                    </span>
                  ) : (
                    <StatusBadge status={tr.review_status} />
                  )}
                </div>
                <div className="font-medium text-slate-900">{tr.translation_value}</div>
                {tr.review_note && <div className="text-[11px] text-slate-500">{tr.review_note}</div>}
              </div>
              {canManage && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditLang(tr.language_code);
                      setEditNs(tr.namespace as I18nNamespace);
                      setEditKey(tr.translation_key);
                      setEditVal(tr.translation_value);
                      setEditNote(tr.review_note);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold"
                  >
                    {t('edit')}
                  </button>
                  {tr.review_status !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSaveTranslation({
                          languageCode: tr.language_code,
                          namespace: tr.namespace,
                          translationKey: tr.translation_key,
                          translationValue: tr.translation_value,
                          reviewStatus: 'APPROVED',
                          reviewNote: tr.review_note || 'Approved via AMHSMS Admin Console',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold"
                    >
                      {t('approve')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
