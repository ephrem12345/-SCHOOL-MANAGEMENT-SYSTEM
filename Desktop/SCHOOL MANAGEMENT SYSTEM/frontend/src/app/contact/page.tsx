'use client';

import React, { useState } from 'react';
import { Mail, Phone, MapPin, Send, CheckCircle2, AlertCircle } from 'lucide-react';
import { PublicLayout } from '@/components/PublicLayout';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

export default function ContactPage() {
  const { t } = useTranslation('public');
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticketCode, setTicketCode] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setTicketCode('');
    try {
      const res = await apiFetch<{ ticketCode: string }>('/public/contact', {
        method: 'POST',
        body: JSON.stringify({ senderName, senderEmail, senderPhone, subject, message }),
      });
      setTicketCode(res.ticketCode);
      setSenderName('');
      setSenderEmail('');
      setSenderPhone('');
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="executive-card p-6 space-y-4 text-xs">
          <h1 className="text-xl font-bold text-slate-900">{t('contactTitle')}</h1>
          <p className="text-slate-600">{t('contactSubtitle')}</p>
          <div className="space-y-3 pt-2 text-slate-700">
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <span>Aykel Town, Kebele 02, Chilga Woreda, Central Gondar, Amhara Region, Ethiopia</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Phone className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>+251-58-334-0112</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Mail className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>office@aykelmesenado.edu.et</span>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            Working Hours: Monday – Friday, 08:00 – 16:30 EAT (Africa/Addis_Ababa)
          </div>
        </div>

        <div className="lg:col-span-2 executive-card p-6 space-y-4">
          <h2 className="text-lg font-bold text-slate-900">{t('sendInquiryBtn')}</h2>
          {ticketCode && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">{t('inquirySuccess')} ({ticketCode})</div>
                <p className="mt-0.5">{t('common:createdSuccess')}</p>
              </div>
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="contact-name" className="block font-semibold text-slate-700 mb-1">{t('senderName')} *</label>
                <input
                  id="contact-name"
                  name="senderName"
                  type="text"
                  required
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="contact-email" className="block font-semibold text-slate-700 mb-1">{t('senderEmail')} *</label>
                <input
                  id="contact-email"
                  name="senderEmail"
                  type="email"
                  required
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="contact-phone" className="block font-semibold text-slate-700 mb-1">{t('senderPhone')}</label>
                <input
                  id="contact-phone"
                  name="senderPhone"
                  type="text"
                  value={senderPhone}
                  onChange={(e) => setSenderPhone(e.target.value)}
                  placeholder="+251-9XX-XXXXXX"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="contact-subject" className="block font-semibold text-slate-700 mb-1">{t('inquirySubject')} *</label>
                <input
                  id="contact-subject"
                  name="subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="contact-message" className="block font-semibold text-slate-700 mb-1">{t('inquiryMessage')} *</label>
              <textarea
                id="contact-message"
                name="message"
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 text-white px-5 py-2.5 text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              {busy ? t('common:submitting') : t('sendInquiryBtn')}
            </button>
          </form>
        </div>
      </div>
    </PublicLayout>
  );
}
