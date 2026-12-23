'use client';

/**
 * Message Inbox — /messages
 *
 * Available to ALL authenticated users with the messaging.use permission.
 * Shows sent + received direct messages; clicking any message opens the thread
 * view with inline reply. Thread replies go to POST /portals/messages/reply.
 * Marks messages as read on thread open via GET /portals/messages/:id/thread.
 *
 * Security:
 *  - Backend enforces that only participants can read a thread.
 *  - Backend enforces that parents can only message teachers / school staff.
 *  - No student or related-student data is exposed beyond what the backend allows.
 */

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { MessageSquare, ArrowLeft, Send, Inbox, Plus, AlertTriangle } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';
import { getPortalHomePath } from '@/lib/navigation';

interface MessageRow {
  id: string;
  sender_user_id?: string;
  recipient_user_id?: string;
  parent_message_id?: string | null;
  subject: string;
  body: string;
  sender_name: string;
  sender_role: string;
  recipient_name: string;
  recipient_role: string;
  student_name: string | null;
  student_code: string | null;
  read_at: string | null;
  created_at: string;
}

interface ThreadMessage {
  id: string;
  subject: string;
  body: string;
  created_at: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  parent_message_id: string | null;
}

interface Contact {
  user_id: string;
  full_name: string;
  role_code: string;
  context: string;
}

interface InboxData {
  messages: MessageRow[];
  contacts: Contact[];
}

export default function MessagesPage() {
  const { user, permissions, calendarMode, language } = usePortal();
  const { t } = useTranslation('operations');

  const [data, setData] = useState<InboxData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [notice, setNotice] = useState('');

  // Compose state
  const [showCompose, setShowCompose] = useState(false);
  const [recipientUserId, setRecipientUserId] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeSending, setComposeSending] = useState(false);

  // Thread view state
  const [thread, setThread] = useState<ThreadMessage[] | null>(null);
  const [threadRootId, setThreadRootId] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setErrorStatus(null);
    try {
      const res = await apiFetch<InboxData>('/portals/messages');
      setData(res);
      if (res.contacts[0]) {
        setRecipientUserId((prev) => prev || res.contacts[0]!.user_id);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorStatus(err.status);
        setError(err.message);
      } else {
        setError(t('common:loadFailed'));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openThread = async (msgId: string) => {
    setThreadLoading(true);
    setError('');
    setErrorStatus(null);
    setNotice('');
    setReplyText('');
    try {
      const res = await apiFetch<{ thread: ThreadMessage[]; rootId: string }>(
        `/portals/messages/${msgId}/thread`
      );
      setThread(res.thread);
      setThreadRootId(res.rootId);
      setShowCompose(false);
      // Refresh inbox to update read status cleanly
      const refreshed = await apiFetch<InboxData>('/portals/messages').catch(() => null);
      if (refreshed) setData(refreshed);
    } catch (err) {
      setThread(null);
      setThreadRootId(null);
      if (err instanceof ApiError) {
        setErrorStatus(err.status);
        setError(err.message);
      } else {
        setError(t('common:loadFailed'));
      }
    } finally {
      setThreadLoading(false);
    }
  };

  const closeThread = () => {
    setThread(null);
    setThreadRootId(null);
    setReplyText('');
    setError('');
    setErrorStatus(null);
  };

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!threadRootId || replyText.trim().length < 2) return;
    setReplySending(true);
    setError('');
    setErrorStatus(null);
    try {
      await apiFetch('/portals/messages/reply', {
        method: 'POST',
        body: JSON.stringify({ parentMessageId: threadRootId, body: replyText.trim() }),
      });
      setNotice(t('common:createdSuccess'));
      setReplyText('');
      await openThread(threadRootId);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorStatus(err.status);
        setError(err.message);
      } else {
        setError(t('common:loadFailed'));
      }
    } finally {
      setReplySending(false);
    }
  };

  const sendNewMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientUserId || composeSubject.trim().length < 2 || composeBody.trim().length < 2) return;
    setComposeSending(true);
    setError('');
    setErrorStatus(null);
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; id: string }>('/portals/messages', {
        method: 'POST',
        body: JSON.stringify({
          recipientUserId,
          subject: composeSubject.trim(),
          body: composeBody.trim(),
        }),
      });
      setComposeSubject('');
      setComposeBody('');
      setShowCompose(false);
      setNotice(t('common:createdSuccess'));
      if (res.id) {
        await openThread(res.id);
      } else {
        await load();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorStatus(err.status);
        setError(err.message);
      } else {
        setError(t('common:loadFailed'));
      }
    } finally {
      setComposeSending(false);
    }
  };

  const portalHome = getPortalHomePath(permissions, user?.roleCode);

  return (
    <PortalShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              {thread ? (
                <>
                  <button
                    type="button"
                    onClick={closeThread}
                    className="inline-flex items-center gap-1 text-sm text-indigo-600 font-semibold hover:underline mr-2"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    {t('inboxBackToList')}
                  </button>
                  <MessageSquare className="w-5 h-5 text-indigo-600" />
                  {t('inboxThreadTitle')}
                </>
              ) : (
                <>
                  <Inbox className="w-5 h-5 text-indigo-600" />
                  {t('inboxTitle')}
                </>
              )}
            </h1>
            <p className="text-xs text-slate-500 mt-1">{t('inboxSubtitle')}</p>
          </div>
          {!thread && data && data.contacts.length > 0 && errorStatus !== 401 && errorStatus !== 403 && (
            <button
              type="button"
              onClick={() => {
                setShowCompose((s) => !s);
                setError('');
                setErrorStatus(null);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('inboxNewConversation')}
            </button>
          )}
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="executive-card p-5 border-rose-200 bg-rose-50/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {errorStatus === 401
                    ? t('inboxErrorSession')
                    : errorStatus === 403
                      ? t('inboxErrorForbidden')
                      : t('common:errorTitle')}
                </div>
                <p className="text-xs text-rose-800 mt-0.5">{error}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {errorStatus === 401 ? (
                <Link
                  href="/login"
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                >
                  {t('auth:signInBtn')}
                </Link>
              ) : (
                <>
                  <Link
                    href={portalHome}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                  >
                    {t('inboxBackToList')}
                  </Link>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    {t('common:retry')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Compose New Conversation */}
        {!thread && showCompose && data && (
          <form onSubmit={sendNewMessage} className="executive-card p-5 space-y-3">
            <div className="text-sm font-bold text-slate-900">{t('inboxNewConversation')}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <select
                value={recipientUserId}
                onChange={(e) => setRecipientUserId(e.target.value)}
                required
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
              >
                <option value="">{t('inboxSelectRecipient')}</option>
                {data.contacts.map((c) => (
                  <option key={c.user_id} value={c.user_id}>
                    {c.full_name} ({c.role_code}) — {c.context}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                minLength={2}
                maxLength={180}
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder={t('inboxSubjectPlaceholder')}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <textarea
              rows={3}
              required
              minLength={2}
              maxLength={2000}
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder={t('inboxBodyPlaceholder')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCompose(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {t('common:cancel')}
              </button>
              <button
                type="submit"
                disabled={composeSending || !recipientUserId}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {composeSending ? t('common:submitting') : t('inboxNewConversation')}
              </button>
            </div>
          </form>
        )}

        {/* Thread view */}
        {thread && (
          <div className="space-y-4">
            {threadLoading ? (
              <LoadingState />
            ) : (
              <>
                <div className="space-y-3">
                  {thread.map((msg) => {
                    const isMe = msg.sender_id === user?.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm ${
                            isMe
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white border border-slate-200 text-slate-900'
                          }`}
                        >
                          <div
                            className={`text-[11px] font-semibold mb-1 ${
                              isMe ? 'text-indigo-200' : 'text-indigo-600'
                            }`}
                          >
                            {msg.sender_name} ({msg.sender_role})
                          </div>
                          <p className="leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                          <div
                            className={`text-[10px] mt-2 ${
                              isMe ? 'text-indigo-300' : 'text-slate-400'
                            }`}
                          >
                            {formatSchoolDate(msg.created_at, calendarMode, language)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Reply form */}
                <form onSubmit={sendReply} className="executive-card p-4 flex gap-3">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={t('inboxReplyPlaceholder')}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    disabled={replySending}
                    minLength={2}
                    maxLength={2000}
                  />
                  <button
                    type="submit"
                    disabled={replySending || replyText.trim().length < 2}
                    className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {t('inboxSendReply')}
                  </button>
                </form>
              </>
            )}
          </div>
        )}

        {/* Inbox list */}
        {!thread && (
          <>
            {loading && <LoadingState />}
            {!loading && !error && data?.messages.length === 0 && (
              <EmptyState message={t('inboxNoMessages')} />
            )}
            {!loading && data && data.messages.length > 0 && (
              <div className="space-y-3">
                {data.messages.map((msg) => {
                  const isFromMe = msg.sender_user_id
                    ? msg.sender_user_id === user?.id
                    : msg.sender_name === user?.fullName;
                  const otherPerson = isFromMe ? msg.recipient_name : msg.sender_name;
                  const otherRole = isFromMe ? msg.recipient_role : msg.sender_role;
                  const isUnread = !msg.read_at && !isFromMe;
                  return (
                    <div
                      key={msg.id}
                      className={`executive-card p-5 hover:border-indigo-300 hover:shadow-md transition ${
                        isUnread ? 'border-l-4 border-indigo-500' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isUnread && (
                              <span className="inline-block w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                            )}
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {msg.subject}
                            </span>
                            <StatusBadge status={isFromMe ? 'SENT' : 'RECEIVED'} />
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {isFromMe ? `${t('common:to')}: ` : `${t('common:from')}: `}
                            <strong>{otherPerson}</strong> ({otherRole})
                            {msg.student_name && (
                              <span className="text-indigo-600 ml-2">
                                re: {msg.student_name} ({msg.student_code})
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 mt-1 line-clamp-2">{msg.body}</p>
                        </div>
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <span className="text-[11px] text-slate-400">
                            {formatSchoolDate(msg.created_at, calendarMode, language)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void openThread(msg.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            {t('inboxOpenReplyBtn')}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}
