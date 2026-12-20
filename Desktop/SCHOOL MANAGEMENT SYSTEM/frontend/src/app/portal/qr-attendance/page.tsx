'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QrCode, Camera, CheckCircle2, XCircle, Users, RefreshCw } from 'lucide-react';
import Image from 'next/image';
import { PortalShell } from '@/components/PortalShell';
import { LoadingState, ErrorState } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';

interface Section { id: string; name: string; }
interface ScanEntry { scanned_at: string; student_name: string; student_code: string; }
interface SessionStatus {
  token: { id: string; valid_from: string; valid_until: string; scans_count: number; max_scans: number } | null;
  scans: ScanEntry[];
  totalStudents: number;
  isExpired: boolean;
}

export default function QrAttendancePage() {
  const { hasPermission, user } = usePortal();
  const canTeach = hasPermission('academics.attendance.mark');
  const isStudent = user?.roleCode === 'STUDENT';

  const [sections, setSections] = useState<Section[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [attendanceDate, setAttendanceDate] = useState(() => new Date().toISOString().split('T')[0]!);
  const [windowMinutes, setWindowMinutes] = useState(20);

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [sessionStatus, setSessionStatus] = useState<SessionStatus | null>(null);

  const [generating, setGenerating] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [rawQrInput, setRawQrInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const statusPollRef = useRef<NodeJS.Timeout | null>(null);

  // Load sections for teacher
  const loadSections = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ sections?: Section[]; meta?: { sections?: Section[] } }>('/academics/meta');
      const secs: Section[] = res.sections ?? (res.meta as { sections?: Section[] })?.sections ?? [];
      setSections(secs);
      if (secs[0] && !sectionId) setSectionId(secs[0].id);
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, [sectionId]);

  useEffect(() => {
    if (canTeach) loadSections();
    else setLoading(false);
  }, [canTeach, loadSections]);

  // Poll session status every 5s when QR is active
  const loadStatus = useCallback(async (sid: string, date: string) => {
    try {
      const res = await apiFetch<SessionStatus>(`/qr-attendance/session-status?sectionId=${sid}&attendanceDate=${date}`);
      setSessionStatus(res);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    if (qrDataUrl && sectionId && attendanceDate) {
      loadStatus(sectionId, attendanceDate);
      statusPollRef.current = setInterval(() => loadStatus(sectionId, attendanceDate), 5000);
    }
    return () => { if (statusPollRef.current) clearInterval(statusPollRef.current); };
  }, [qrDataUrl, sectionId, attendanceDate, loadStatus]);

  const generateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError('');
    setQrDataUrl('');
    setSessionStatus(null);
    try {
      const res = await apiFetch<{ qrDataUrl: string; validUntil: string }>('/qr-attendance/generate', {
        method: 'POST',
        body: JSON.stringify({ sectionId, attendanceDate, windowMinutes, maxScans: 60 }),
      });
      setQrDataUrl(res.qrDataUrl);
      setValidUntil(res.validUntil);
      setNotice(`QR code active for ${windowMinutes} minutes. Display this to students.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to generate QR code.');
    } finally {
      setGenerating(false);
    }
  };

  const revokeQr = async () => {
    if (!sessionStatus?.token) return;
    try {
      await apiFetch(`/qr-attendance/tokens/${sessionStatus.token.id}/revoke`, { method: 'POST' });
      setQrDataUrl('');
      setSessionStatus(null);
      setNotice('QR code revoked.');
      if (statusPollRef.current) clearInterval(statusPollRef.current);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke.');
    }
  };

  // Student: submit scanned QR payload manually (or from device camera via text input)
  const submitScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setScanning(true);
    setScanResult(null);
    setError('');
    try {
      const payload = JSON.parse(rawQrInput) as { t?: string; s?: string; d?: string };
      if (!payload.t || !payload.s || !payload.d) {
        setScanResult({ ok: false, message: 'Invalid QR payload. Scan the correct code from your teacher.' });
        return;
      }
      const res = await apiFetch<{ ok: boolean; message: string; studentName?: string }>('/qr-attendance/scan', {
        method: 'POST',
        body: JSON.stringify({ token: payload.t, sectionId: payload.s, attendanceDate: payload.d }),
      });
      setScanResult({ ok: true, message: res.message ?? 'Attendance marked PRESENT.' });
      setRawQrInput('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Scan failed.';
      setScanResult({ ok: false, message: msg });
    } finally {
      setScanning(false);
    }
  };

  if (loading) return <PortalShell><LoadingState /></PortalShell>;

  return (
    <PortalShell>
      <div className="max-w-4xl mx-auto p-4 space-y-6">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <QrCode className="text-blue-600" />QR Code Attendance
        </h1>

        {notice && <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">{notice}</div>}
        {error && <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-sm">{error}</div>}

        {/* ── TEACHER: generate QR ── */}
        {canTeach && (
          <section className="bg-white rounded-xl border shadow-sm p-5">
            <h2 className="font-semibold text-lg mb-4">Generate Session QR Code</h2>
            <form onSubmit={generateQr} className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Section *</label>
                <select value={sectionId} onChange={e => setSectionId(e.target.value)} required className="border rounded px-3 py-1.5 w-full text-sm">
                  {sections.length === 0 && <option value="">No sections</option>}
                  {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Date *</label>
                <input type="date" value={attendanceDate} onChange={e => setAttendanceDate(e.target.value)} required className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Window (minutes)</label>
                <input type="number" min={5} max={90} value={windowMinutes} onChange={e => setWindowMinutes(Number(e.target.value))} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div className="sm:col-span-3 flex gap-2">
                <button type="submit" disabled={generating || !sectionId} className="bg-blue-600 text-white rounded-lg px-5 py-2 text-sm disabled:opacity-50 flex items-center gap-2">
                  {generating ? <><RefreshCw className="w-4 h-4 animate-spin" />Generating…</> : <><QrCode className="w-4 h-4" />Generate QR</>}
                </button>
                {qrDataUrl && (
                  <button type="button" onClick={revokeQr} className="border border-red-300 text-red-600 rounded-lg px-4 py-2 text-sm flex items-center gap-1">
                    <XCircle className="w-4 h-4" />Revoke
                  </button>
                )}
              </div>
            </form>

            {qrDataUrl && (
              <div className="flex flex-col sm:flex-row gap-6 items-start">
                <div className="bg-white border-2 border-blue-200 rounded-xl p-3 flex-shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrDataUrl} alt="QR Code for attendance" width={260} height={260} className="rounded" />
                  <p className="text-xs text-center text-gray-500 mt-1">Valid until {new Date(validUntil).toLocaleTimeString()}</p>
                </div>

                {sessionStatus && (
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-3">
                      <Users className="w-5 h-5 text-blue-500" />
                      <span className="font-semibold">
                        {sessionStatus.scans.length} / {sessionStatus.totalStudents} scanned
                      </span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${sessionStatus.isExpired ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                        {sessionStatus.isExpired ? 'Expired' : 'Active'}
                      </span>
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-1">
                      {sessionStatus.scans.map((s, i) => (
                        <div key={i} className="flex items-center gap-2 text-sm bg-green-50 border border-green-100 rounded p-2">
                          <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
                          <span>{s.student_name}</span>
                          <span className="text-xs text-gray-400 ml-auto">{new Date(s.scanned_at).toLocaleTimeString()}</span>
                        </div>
                      ))}
                      {sessionStatus.scans.length === 0 && (
                        <p className="text-sm text-gray-400 text-center py-4">Waiting for students to scan…</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* ── STUDENT: scan QR ── */}
        {isStudent && (
          <section className="bg-white rounded-xl border shadow-sm p-5">
            <h2 className="font-semibold text-lg mb-2 flex items-center gap-2"><Camera className="w-5 h-5" />Mark My Attendance</h2>
            <p className="text-sm text-gray-500 mb-4">
              Scan the QR code displayed by your teacher with your device camera, then paste the text content below, or type the JSON manually.
            </p>

            {scanResult && (
              <div className={`flex items-start gap-2 p-3 rounded-lg mb-4 text-sm ${scanResult.ok ? 'bg-green-50 border border-green-200 text-green-800' : 'bg-red-50 border border-red-200 text-red-800'}`}>
                {scanResult.ok ? <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5" /> : <XCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />}
                {scanResult.message}
              </div>
            )}

            <form onSubmit={submitScan} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">QR Code Content (JSON) *</label>
                <textarea
                  required
                  rows={3}
                  value={rawQrInput}
                  onChange={e => setRawQrInput(e.target.value)}
                  placeholder={'{"t":"token...","s":"section-uuid","d":"2024-01-15"}'}
                  className="border rounded px-3 py-2 w-full text-sm font-mono"
                />
                <p className="text-xs text-gray-400 mt-1">Your teacher&apos;s QR code contains this JSON. Scan it with any QR reader app, copy the text, and paste it here.</p>
              </div>
              <button type="submit" disabled={scanning || !rawQrInput.trim()} className="bg-blue-600 text-white rounded-lg px-5 py-2 text-sm disabled:opacity-50 flex items-center gap-2">
                {scanning ? <><RefreshCw className="w-4 h-4 animate-spin" />Submitting…</> : <><CheckCircle2 className="w-4 h-4" />Mark Present</>}
              </button>
            </form>
          </section>
        )}

        {!canTeach && !isStudent && (
          <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 rounded-lg p-4 text-sm">
            QR attendance is available to teachers (generate codes) and students (scan to mark present).
          </div>
        )}
      </div>
    </PortalShell>
  );
}
