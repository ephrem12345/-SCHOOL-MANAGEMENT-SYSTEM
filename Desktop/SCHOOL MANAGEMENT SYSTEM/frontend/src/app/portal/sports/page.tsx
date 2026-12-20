'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Trophy, Users, Calendar, PlusCircle, ChevronDown, ChevronUp,
  BarChart2, Flag, UserPlus, UserMinus,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';

type Gender = 'BOYS' | 'GIRLS' | 'MIXED';
type FixtureType = 'INTER_SCHOOL' | 'INTER_HOUSE' | 'FRIENDLY' | 'LEAGUE' | 'TOURNAMENT';
type Outcome = 'HOME_WIN' | 'AWAY_WIN' | 'DRAW' | 'HOME_WALKOVER' | 'AWAY_WALKOVER';

interface Team {
  id: string; team_code: string; name: string; sport_type: string;
  gender: Gender; coach_name: string | null; member_count: number; status: string;
}
interface Fixture {
  id: string; fixture_code: string; sport_type: string; home_team_name: string | null;
  away_team_name: string; fixture_type: FixtureType; match_date: string;
  match_time: string; venue: string; status: string;
  home_score?: number; away_score?: number; outcome?: Outcome;
}
interface Teacher { id: string; full_name: string; }

interface SportsData { teams: Team[]; fixtures: Fixture[]; teachers: Teacher[]; }

const OUTCOME_LABELS: Record<Outcome, string> = {
  HOME_WIN: 'Home Win', AWAY_WIN: 'Away Win', DRAW: 'Draw',
  HOME_WALKOVER: 'Walkover (Home)', AWAY_WALKOVER: 'Walkover (Away)',
};

export default function SportsPortalPage() {
  const { hasPermission } = usePortal();
  const canManage = hasPermission('clubs.manage');

  const [data, setData] = useState<SportsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Team form
  const [showTeamForm, setShowTeamForm] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [sportType, setSportType] = useState('Football');
  const [gender, setGender] = useState<Gender>('BOYS');
  const [coachId, setCoachId] = useState('');

  // Fixture form
  const [showFixForm, setShowFixForm] = useState(false);
  const [fixSport, setFixSport] = useState('Football');
  const [fixHomeTeam, setFixHomeTeam] = useState('');
  const [fixAway, setFixAway] = useState('');
  const [fixType, setFixType] = useState<FixtureType>('INTER_SCHOOL');
  const [fixDate, setFixDate] = useState('');
  const [fixTime, setFixTime] = useState('10:00 EAT');
  const [fixVenue, setFixVenue] = useState('School Grounds');

  // Result form
  const [showResultFor, setShowResultFor] = useState<string | null>(null);
  const [homeScore, setHomeScore] = useState(0);
  const [awayScore, setAwayScore] = useState(0);
  const [outcome, setOutcome] = useState<Outcome>('HOME_WIN');
  const [matchReport, setMatchReport] = useState('');

  // Team roster view
  const [viewTeamId, setViewTeamId] = useState<string | null>(null);
  const [teamMembers, setTeamMembers] = useState<{ id: string; student_name: string; student_code: string; jersey_number: string | null; position_role: string }[]>([]);
  const [availableStudents, setAvailableStudents] = useState<{ id: string; full_name: string; student_code: string }[]>([]);
  const [addStudentId, setAddStudentId] = useState('');
  const [jerseyNo, setJerseyNo] = useState('');

  // Season report
  const [reportTeamId, setReportTeamId] = useState<string | null>(null);
  const [report, setReport] = useState<null | {
    team: Team & { coach_name: string };
    summary: { played: number; wins: number; draws: number; losses: number };
    fixtures: Fixture[];
    topScorers: { student_name: string; goals: number; assists: number }[];
  }>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SportsData>('/sports/overview');
      setData(res);
      if (res.teachers[0] && !coachId) setCoachId(res.teachers[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Sports portal.');
    } finally {
      setLoading(false);
    }
  }, [coachId]);

  useEffect(() => { load(); }, [load]);

  const loadTeamRoster = async (teamId: string) => {
    try {
      const res = await apiFetch<{ members: typeof teamMembers; availableStudents: typeof availableStudents }>(`/sports/teams/${teamId}/members`);
      setTeamMembers(res.members);
      setAvailableStudents(res.availableStudents);
      if (res.availableStudents[0]) setAddStudentId(res.availableStudents[0].id);
      setViewTeamId(teamId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load roster.');
    }
  };

  const loadReport = async (teamId: string) => {
    try {
      const res = await apiFetch<typeof report>(`/sports/teams/${teamId}/report`);
      setReport(res);
      setReportTeamId(teamId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load report.');
    }
  };

  const createTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/sports/teams', {
        method: 'POST',
        body: JSON.stringify({ name: teamName, sportType, gender, coachId: coachId || null }),
      });
      setTeamName(''); setNotice('Team created successfully.');
      setShowTeamForm(false);
      await load();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed to create team.'); }
  };

  const scheduleFixture = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/sports/fixtures', {
        method: 'POST',
        body: JSON.stringify({
          sportType: fixSport, homeTeamId: fixHomeTeam || null, awayTeamName: fixAway,
          fixtureType: fixType, matchDate: fixDate, matchTime: fixTime, venue: fixVenue,
        }),
      });
      setFixDate(''); setFixAway(''); setNotice('Fixture scheduled.');
      setShowFixForm(false);
      await load();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed to schedule fixture.'); }
  };

  const recordResult = async (fixtureId: string, e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch(`/sports/fixtures/${fixtureId}/result`, {
        method: 'POST',
        body: JSON.stringify({ homeScore, awayScore, outcome, matchReport }),
      });
      setShowResultFor(null); setMatchReport(''); setNotice('Match result recorded.');
      await load();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed to record result.'); }
  };

  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewTeamId) return;
    try {
      await apiFetch(`/sports/teams/${viewTeamId}/members`, {
        method: 'POST',
        body: JSON.stringify({ studentId: addStudentId, jerseyNumber: jerseyNo || null }),
      });
      setJerseyNo(''); setNotice('Player added to roster.');
      await loadTeamRoster(viewTeamId);
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed to add player.'); }
  };

  const removeMember = async (studentId: string) => {
    if (!viewTeamId) return;
    try {
      await apiFetch(`/sports/teams/${viewTeamId}/members/${studentId}`, { method: 'DELETE' });
      await loadTeamRoster(viewTeamId);
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Failed to remove player.'); }
  };

  if (loading) return <PortalShell><LoadingState /></PortalShell>;
  if (error && !data) return <PortalShell><ErrorState message={error} onRetry={load} /></PortalShell>;

  const upcoming = data?.fixtures.filter(f => f.status === 'SCHEDULED') ?? [];
  const completed = data?.fixtures.filter(f => f.status === 'COMPLETED') ?? [];

  return (
    <PortalShell>
      <div className="max-w-6xl mx-auto p-4 space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold flex items-center gap-2"><Trophy className="text-yellow-500" />Sports &amp; Athletics Portal</h1>
        </div>

        {notice && <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">{notice}</div>}
        {error && <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-sm">{error}</div>}

        {/* Season Report Modal */}
        {report && reportTeamId && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => { setReport(null); setReportTeamId(null); }}>
            <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-xl font-bold">{report.team.name} — Season Report</h2>
                <button onClick={() => { setReport(null); setReportTeamId(null); }} className="text-gray-400 hover:text-gray-600">✕</button>
              </div>
              <div className="grid grid-cols-4 gap-3 mb-4">
                {Object.entries(report.summary).map(([k, v]) => (
                  <div key={k} className="bg-gray-50 rounded-lg p-3 text-center">
                    <div className="text-2xl font-bold">{v}</div>
                    <div className="text-xs text-gray-500 capitalize">{k}</div>
                  </div>
                ))}
              </div>
              {report.topScorers.length > 0 && (
                <div className="mb-4">
                  <h3 className="font-semibold mb-2">Top Scorers</h3>
                  <table className="w-full text-sm">
                    <thead><tr className="bg-gray-50"><th className="p-2 text-left">Player</th><th className="p-2">Goals</th><th className="p-2">Assists</th></tr></thead>
                    <tbody>{report.topScorers.map((s, i) => (
                      <tr key={i} className="border-t"><td className="p-2">{s.student_name}</td><td className="p-2 text-center">{s.goals}</td><td className="p-2 text-center">{s.assists}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              <h3 className="font-semibold mb-2">Match History</h3>
              {report.fixtures.map(f => (
                <div key={f.id} className="flex items-center justify-between p-2 border-b text-sm">
                  <span>{f.match_date} — {f.away_team_name || 'Unknown'}</span>
                  <span className="font-mono">{f.home_score ?? '–'}:{f.away_score ?? '–'}</span>
                  <StatusBadge status={f.outcome ?? f.status} />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Team Roster Modal */}
        {viewTeamId && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setViewTeamId(null)}>
            <div className="bg-white rounded-xl shadow-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-xl font-bold">Team Roster</h2>
                <button onClick={() => setViewTeamId(null)} className="text-gray-400 hover:text-gray-600">✕</button>
              </div>
              {canManage && availableStudents.length > 0 && (
                <form onSubmit={addMember} className="flex gap-2 mb-4">
                  <select value={addStudentId} onChange={e => setAddStudentId(e.target.value)} className="border rounded px-2 py-1 flex-1 text-sm">
                    {availableStudents.map(s => <option key={s.id} value={s.id}>{s.full_name} ({s.student_code})</option>)}
                  </select>
                  <input type="text" placeholder="Jersey #" value={jerseyNo} onChange={e => setJerseyNo(e.target.value)} className="border rounded px-2 py-1 w-20 text-sm" />
                  <button type="submit" className="bg-blue-600 text-white rounded px-3 py-1 text-sm flex items-center gap-1"><UserPlus className="w-4 h-4" />Add</button>
                </form>
              )}
              <table className="w-full text-sm">
                <thead><tr className="bg-gray-50"><th className="p-2 text-left">#</th><th className="p-2 text-left">Player</th><th className="p-2">Position</th>{canManage && <th className="p-2">Remove</th>}</tr></thead>
                <tbody>
                  {teamMembers.length === 0 && <tr><td colSpan={4} className="text-center p-4 text-gray-400">No players yet.</td></tr>}
                  {teamMembers.map(m => (
                    <tr key={m.id} className="border-t">
                      <td className="p-2 font-mono">{m.jersey_number ?? '–'}</td>
                      <td className="p-2">{m.student_name}<div className="text-xs text-gray-400">{m.student_code}</div></td>
                      <td className="p-2 text-center capitalize">{m.position_role.toLowerCase()}</td>
                      {canManage && <td className="p-2 text-center"><button onClick={() => removeMember(m.student_code)} className="text-red-500 hover:text-red-700"><UserMinus className="w-4 h-4" /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Teams */}
        <section className="bg-white rounded-xl border shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-lg flex items-center gap-2"><Users className="w-5 h-5" />Teams ({data?.teams.length ?? 0})</h2>
            {canManage && (
              <button onClick={() => setShowTeamForm(v => !v)} className="flex items-center gap-1 text-sm bg-blue-600 text-white rounded-lg px-3 py-1.5">
                <PlusCircle className="w-4 h-4" />{showTeamForm ? 'Hide' : 'New Team'}
              </button>
            )}
          </div>

          {showTeamForm && canManage && (
            <form onSubmit={createTeam} className="grid grid-cols-2 gap-3 p-3 bg-gray-50 rounded-lg mb-3">
              <div className="col-span-2 md:col-span-1">
                <label className="text-xs font-medium text-gray-600 block mb-1">Team Name *</label>
                <input required value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="e.g. Aykel FC" className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Sport *</label>
                <input value={sportType} onChange={e => setSportType(e.target.value)} placeholder="Football, Basketball…" className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Gender</label>
                <select value={gender} onChange={e => setGender(e.target.value as Gender)} className="border rounded px-3 py-1.5 w-full text-sm">
                  <option value="BOYS">Boys</option><option value="GIRLS">Girls</option><option value="MIXED">Mixed</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Coach</label>
                <select value={coachId} onChange={e => setCoachId(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm">
                  <option value="">— None —</option>
                  {data?.teachers.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
                </select>
              </div>
              <div className="col-span-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowTeamForm(false)} className="border rounded px-3 py-1.5 text-sm">Cancel</button>
                <button type="submit" className="bg-blue-600 text-white rounded px-4 py-1.5 text-sm">Create Team</button>
              </div>
            </form>
          )}

          {(!data || data.teams.length === 0) ? <EmptyState message="No sports teams yet." /> : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.teams.map(t => (
                <div key={t.id} className="border rounded-lg p-3 hover:shadow-sm transition-shadow">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-semibold">{t.name}</div>
                      <div className="text-xs text-gray-500">{t.sport_type} · {t.gender}</div>
                      {t.coach_name && <div className="text-xs text-gray-400 mt-0.5">Coach: {t.coach_name}</div>}
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold text-blue-600">{t.member_count}</div>
                      <div className="text-xs text-gray-400">players</div>
                    </div>
                  </div>
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => loadTeamRoster(t.id)} className="text-xs bg-gray-100 hover:bg-gray-200 rounded px-2 py-1 flex items-center gap-1"><Users className="w-3 h-3" />Roster</button>
                    <button onClick={() => loadReport(t.id)} className="text-xs bg-gray-100 hover:bg-gray-200 rounded px-2 py-1 flex items-center gap-1"><BarChart2 className="w-3 h-3" />Report</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Fixtures */}
        <section className="bg-white rounded-xl border shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-lg flex items-center gap-2"><Calendar className="w-5 h-5" />Fixtures ({data?.fixtures.length ?? 0})</h2>
            {canManage && (
              <button onClick={() => setShowFixForm(v => !v)} className="flex items-center gap-1 text-sm bg-green-600 text-white rounded-lg px-3 py-1.5">
                <PlusCircle className="w-4 h-4" />{showFixForm ? 'Hide' : 'Schedule Match'}
              </button>
            )}
          </div>

          {showFixForm && canManage && (
            <form onSubmit={scheduleFixture} className="grid grid-cols-2 gap-3 p-3 bg-gray-50 rounded-lg mb-3">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Sport</label>
                <input value={fixSport} onChange={e => setFixSport(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Type</label>
                <select value={fixType} onChange={e => setFixType(e.target.value as FixtureType)} className="border rounded px-3 py-1.5 w-full text-sm">
                  <option value="INTER_SCHOOL">Inter-School</option><option value="INTER_HOUSE">Inter-House</option>
                  <option value="FRIENDLY">Friendly</option><option value="LEAGUE">League</option><option value="TOURNAMENT">Tournament</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Home Team</label>
                <select value={fixHomeTeam} onChange={e => setFixHomeTeam(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm">
                  <option value="">— None —</option>
                  {data?.teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Away Team Name *</label>
                <input required value={fixAway} onChange={e => setFixAway(e.target.value)} placeholder="Opponent school or team" className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Date *</label>
                <input required type="date" value={fixDate} onChange={e => setFixDate(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Time</label>
                <input value={fixTime} onChange={e => setFixTime(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div className="col-span-2">
                <label className="text-xs font-medium text-gray-600 block mb-1">Venue</label>
                <input value={fixVenue} onChange={e => setFixVenue(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div className="col-span-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowFixForm(false)} className="border rounded px-3 py-1.5 text-sm">Cancel</button>
                <button type="submit" className="bg-green-600 text-white rounded px-4 py-1.5 text-sm">Schedule</button>
              </div>
            </form>
          )}

          {/* Upcoming */}
          {upcoming.length > 0 && (
            <div className="mb-4">
              <h3 className="text-sm font-medium text-gray-500 mb-2 flex items-center gap-1"><Flag className="w-4 h-4" />Upcoming ({upcoming.length})</h3>
              <div className="space-y-2">
                {upcoming.map(f => (
                  <div key={f.id} className="flex items-center justify-between p-3 border rounded-lg hover:bg-gray-50">
                    <div>
                      <div className="font-medium text-sm">{f.home_team_name ?? 'TBD'} vs {f.away_team_name}</div>
                      <div className="text-xs text-gray-500">{f.sport_type} · {f.fixture_type.replace('_', ' ')} · {f.match_date} at {f.match_time}</div>
                      <div className="text-xs text-gray-400">{f.venue}</div>
                    </div>
                    {canManage && (
                      <button onClick={() => setShowResultFor(f.id)} className="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded px-2 py-1">
                        Record Result
                      </button>
                    )}
                    {showResultFor === f.id && (
                      <form onSubmit={(e) => recordResult(f.id, e)} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={e => { if (e.target === e.currentTarget) setShowResultFor(null); }}>
                        <div className="bg-white rounded-xl p-6 w-full max-w-md space-y-3" onClick={e => e.stopPropagation()}>
                          <h3 className="font-bold text-lg">Record Result — {f.home_team_name ?? 'Home'} vs {f.away_team_name}</h3>
                          <div className="flex gap-3">
                            <div className="flex-1">
                              <label className="text-xs text-gray-500 block mb-1">Home Score</label>
                              <input type="number" min={0} max={99} value={homeScore} onChange={e => setHomeScore(Number(e.target.value))} className="border rounded px-3 py-1.5 w-full" />
                            </div>
                            <div className="flex-1">
                              <label className="text-xs text-gray-500 block mb-1">Away Score</label>
                              <input type="number" min={0} max={99} value={awayScore} onChange={e => setAwayScore(Number(e.target.value))} className="border rounded px-3 py-1.5 w-full" />
                            </div>
                          </div>
                          <div>
                            <label className="text-xs text-gray-500 block mb-1">Outcome</label>
                            <select value={outcome} onChange={e => setOutcome(e.target.value as Outcome)} className="border rounded px-3 py-1.5 w-full">
                              {Object.entries(OUTCOME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className="text-xs text-gray-500 block mb-1">Match Report (optional)</label>
                            <textarea rows={3} value={matchReport} onChange={e => setMatchReport(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" placeholder="Summary of the match..." />
                          </div>
                          <div className="flex gap-2 justify-end">
                            <button type="button" onClick={() => setShowResultFor(null)} className="border rounded px-3 py-1.5 text-sm">Cancel</button>
                            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-1.5 text-sm">Save Result</button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Results */}
          {completed.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-500 mb-2 flex items-center gap-1"><Trophy className="w-4 h-4 text-yellow-500" />Results ({completed.length})</h3>
              <div className="space-y-2">
                {completed.map(f => (
                  <div key={f.id} className="flex items-center justify-between p-3 border rounded-lg bg-gray-50">
                    <div>
                      <div className="font-medium text-sm">{f.home_team_name ?? 'Home'} vs {f.away_team_name}</div>
                      <div className="text-xs text-gray-500">{f.sport_type} · {f.match_date}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-lg font-bold">{f.home_score ?? 0} : {f.away_score ?? 0}</span>
                      <StatusBadge status={f.outcome ?? 'COMPLETED'} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(!data || data.fixtures.length === 0) && <EmptyState message="No fixtures scheduled yet." />}
        </section>
      </div>
    </PortalShell>
  );
}
