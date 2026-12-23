import type { DbClient } from '../db/connection.js';

export type HeadSessionFilter = 'ALL' | 'MORNING' | 'AFTERNOON';

export function normalizeHeadSessionFilter(raw: unknown): HeadSessionFilter {
  const s = String(raw ?? 'ALL').trim().toUpperCase();
  if (s === 'MORNING') return 'MORNING';
  if (s === 'AFTERNOON') return 'AFTERNOON';
  return 'ALL';
}

export function getIsoWeekRange(dateStr: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const isoDay = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay(); // Mon=1 .. Sun=7
  const mon = new Date(dt);
  mon.setUTCDate(dt.getUTCDate() - (isoDay - 1));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return {
    weekStart: mon.toISOString().slice(0, 10),
    weekEnd: sun.toISOString().slice(0, 10),
  };
}

function getMonthRange(dateStr: string): { monthStart: string; monthEnd: string } {
  const [y, m] = dateStr.split('-').map(Number);
  const start = new Date(Date.UTC(y!, m! - 1, 1));
  const end = new Date(Date.UTC(y!, m!, 0));
  return {
    monthStart: start.toISOString().slice(0, 10),
    monthEnd: end.toISOString().slice(0, 10),
  };
}

function shiftDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export interface FormattedAttendanceActivity {
  id: string;
  action: string;
  description: string;
  createdAt: string;
}

export function formatAttendanceActivity(
  row: {
    id: string;
    action: string;
    actor_username: string | null;
    resource_id: string | null;
    metadata: Record<string, unknown> | null;
    created_at: string;
  },
  sectionNameById: Map<string, string>
): FormattedAttendanceActivity {
  const md = row.metadata ?? {};
  const mdSecId = typeof md.sectionId === 'string' ? md.sectionId : row.resource_id ?? '';
  const secLabel =
    typeof md.sectionLabel === 'string'
      ? md.sectionLabel
      : sectionNameById.get(mdSecId) ?? (typeof md.sectionName === 'string' ? md.sectionName : 'Class');
  const sessLabel =
    typeof md.session === 'string'
      ? ` (${md.session === 'AFTERNOON' ? 'Afternoon' : 'Morning'})`
      : '';
  const actor = typeof md.actorName === 'string' ? md.actorName : row.actor_username ?? 'Teacher';

  let description = '';
  if (row.action === 'ATTENDANCE_REGISTER_SUBMITTED') {
    description = `Attendance submitted (${secLabel}${sessLabel}) by ${actor}`;
  } else if (row.action === 'ATTENDANCE_DRAFT_SAVED') {
    description = `Attendance draft saved (${secLabel}${sessLabel}) by ${actor}`;
  } else if (row.action === 'ATTENDANCE_50PCT_ALERT_TRIGGERED') {
    const stName = typeof md.studentName === 'string' ? md.studentName : 'Student';
    description = `50% absence alert generated (${stName})`;
  } else if (row.action === 'ATTENDANCE_REPORT_VIEWED') {
    description = `Class report viewed (${secLabel})`;
  } else if (row.action === 'ATTENDANCE_REPORT_EXPORTED') {
    description = `Class report exported to PDF (${secLabel})`;
  } else {
    description = `${row.action} (${secLabel})`;
  }

  return {
    id: row.id,
    action: row.action,
    description,
    createdAt: row.created_at,
  };
}

export interface PeriodAttendanceMetric {
  present: number;
  absent: number;
  late: number;
  excused: number;
  total: number;
  rate: number;
}

export interface SchoolHeadAttendanceDashboard {
  date: string;
  session: HeadSessionFilter;
  weekStart: string;
  weekEnd: string;
  periods: {
    daily: PeriodAttendanceMetric;
    weekly: PeriodAttendanceMetric;
    monthly: PeriodAttendanceMetric;
    yearly: PeriodAttendanceMetric;
  };
  classComparison: Array<{
    sectionId: string;
    gradeName: string;
    sectionName: string;
    label: string;
    enrolledCount: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
    rate: number;
    todayRate: number;
    weeklyRate: number;
    submissionStatus: 'SUBMITTED' | 'DRAFT' | 'NOT_MARKED';
    submittedBy: string | null;
    submittedAt: string | null;
  }>;
  alerts: {
    students50PctAbsentCount: number;
    classesPendingSubmissionCount: number;
    repeatedAbsencesCount: number;
    students50PctAbsent: Array<{
      studentId: string;
      studentCode: string;
      fullName: string;
      sectionId: string;
      sectionLabel: string;
      absentSessions: number;
      totalSessions: number;
      absencePct: number;
    }>;
    pendingClasses: Array<{
      sectionId: string;
      gradeName: string;
      sectionName: string;
      label: string;
      enrolledCount: number;
      status: 'DRAFT' | 'NOT_MARKED';
    }>;
    repeatedAbsences: Array<{
      studentId: string;
      studentCode: string;
      fullName: string;
      sectionId: string;
      sectionLabel: string;
      absentCount: number;
      totalSessions: number;
    }>;
  };
  schoolSummary: {
    weekStart: string;
    weekEnd: string;
    totalRecords: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number;
  };
  recentActivities: FormattedAttendanceActivity[];
}

function makeMetric(present: number, absent: number, late: number, excused: number, total: number): PeriodAttendanceMetric {
  return {
    present,
    absent,
    late,
    excused,
    total,
    rate: total > 0 ? Number(((100 * present) / total).toFixed(1)) : 0,
  };
}

/**
 * Builds the School Head Attendance Dashboard payload joined live with Teacher Portal attendance records.
 */
export async function buildSchoolHeadAttendanceDashboard(
  db: DbClient,
  schoolId: string,
  dateStr: string,
  session: HeadSessionFilter = 'ALL'
): Promise<SchoolHeadAttendanceDashboard> {
  const { weekStart, weekEnd } = getIsoWeekRange(dateStr);
  const { monthStart, monthEnd } = getMonthRange(dateStr);
  const yearStart = `${dateStr.slice(0, 4)}-01-01`;
  const yearEnd = `${dateStr.slice(0, 4)}-12-31`;
  const rolling30Start = shiftDays(dateStr, -30);

  const sessionClause = session === 'ALL' ? '' : ' AND ar.session = $3';
  const secDayParams: unknown[] = session === 'ALL' ? [schoolId, dateStr] : [schoolId, dateStr, session];

  const [
    sectionsRes,
    dayBySecRes,
    weekBySecRes,
    submittedDatesYearRes,
    dailyStatsFallbackRes,
    alerts50Res,
    repeatedRes,
    recentAuditRes,
  ] = await Promise.all([
    db.query<{
      id: string;
      name: string;
      grade_name: string;
      enrolled_count: number;
    }>(
      `SELECT sec.id, sec.name, g.name AS grade_name,
              (SELECT COUNT(*)::int FROM students s
               WHERE s.school_id = $1 AND s.section_id = sec.id
                 AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')) AS enrolled_count
       FROM sections sec
       JOIN grades g ON g.id = sec.grade_id
       WHERE sec.school_id = $1
       ORDER BY g.level ASC, sec.name ASC`,
      [schoolId]
    ),
    db.query<{
      section_id: string;
      sub_total: string;
      sub_present: string;
      sub_absent: string;
      sub_late: string;
      sub_excused: string;
      draft_total: string;
      submitted_by: string | null;
      submitted_at: string | null;
    }>(
      `SELECT ar.section_id,
              COUNT(*) FILTER (WHERE ar.submission_status = 'SUBMITTED')::text AS sub_total,
              COUNT(*) FILTER (WHERE ar.submission_status = 'SUBMITTED' AND ar.status = 'PRESENT')::text AS sub_present,
              COUNT(*) FILTER (WHERE ar.submission_status = 'SUBMITTED' AND ar.status = 'ABSENT')::text AS sub_absent,
              COUNT(*) FILTER (WHERE ar.submission_status = 'SUBMITTED' AND ar.status = 'LATE')::text AS sub_late,
              COUNT(*) FILTER (WHERE ar.submission_status = 'SUBMITTED' AND ar.status = 'EXCUSED')::text AS sub_excused,
              COUNT(*) FILTER (WHERE ar.submission_status = 'DRAFT')::text AS draft_total,
              MAX(CASE WHEN ar.submission_status = 'SUBMITTED' THEN u.full_name END) AS submitted_by,
              MAX(CASE WHEN ar.submission_status = 'SUBMITTED' THEN ar.recorded_at::text END) AS submitted_at
       FROM student_attendance_records ar
       LEFT JOIN users u ON u.id = ar.recorded_by
       WHERE ar.school_id = $1 AND ar.attendance_date = $2::date${sessionClause}
       GROUP BY ar.section_id`,
      secDayParams
    ),
    db.query<{
      section_id: string;
      total: string;
      present: string;
      absent: string;
      late: string;
      excused: string;
    }>(
      `SELECT ar.section_id,
              COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE ar.status = 'PRESENT')::text AS present,
              COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent,
              COUNT(*) FILTER (WHERE ar.status = 'LATE')::text AS late,
              COUNT(*) FILTER (WHERE ar.status = 'EXCUSED')::text AS excused
       FROM student_attendance_records ar
       WHERE ar.school_id = $1
         AND ar.submission_status = 'SUBMITTED'
         AND ar.attendance_date >= $2::date
         AND ar.attendance_date <= $3::date
       GROUP BY ar.section_id`,
      [schoolId, weekStart, weekEnd]
    ),
    db.query<{
      attendance_date: string;
      total: string;
      present: string;
      absent: string;
      late: string;
      excused: string;
    }>(
      `SELECT ar.attendance_date::text,
              COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE ar.status = 'PRESENT')::text AS present,
              COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent,
              COUNT(*) FILTER (WHERE ar.status = 'LATE')::text AS late,
              COUNT(*) FILTER (WHERE ar.status = 'EXCUSED')::text AS excused
       FROM student_attendance_records ar
       WHERE ar.school_id = $1
         AND ar.submission_status = 'SUBMITTED'
         AND ar.attendance_date >= $2::date
         AND ar.attendance_date <= $3::date
       GROUP BY ar.attendance_date`,
      [schoolId, yearStart, yearEnd]
    ),
    db.query<{
      stat_date: string;
      student_present: number;
      student_total: number;
    }>(
      `SELECT stat_date::text, student_present, student_total
       FROM attendance_daily_stats
       WHERE school_id = $1 AND grade_id IS NULL
         AND stat_date >= $2::date AND stat_date <= $3::date`,
      [schoolId, yearStart, yearEnd]
    ),
    db.query<{
      student_id: string;
      student_code: string;
      full_name: string;
      section_id: string;
      section_name: string;
      grade_name: string;
      absent_sessions: string;
      total_sessions: string;
    }>(
      `SELECT s.id AS student_id, s.student_code, s.full_name, s.section_id,
              sec.name AS section_name, g.name AS grade_name,
              COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent_sessions,
              COUNT(*)::text AS total_sessions
       FROM students s
       JOIN sections sec ON sec.id = s.section_id
       JOIN grades g ON g.id = sec.grade_id
       JOIN student_attendance_records ar ON ar.student_id = s.id
       WHERE s.school_id = $1
         AND ar.submission_status = 'SUBMITTED'
         AND ar.attendance_date >= $2::date
         AND ar.attendance_date <= $3::date
       GROUP BY s.id, s.student_code, s.full_name, s.section_id, sec.name, g.name
       HAVING COUNT(*) > 0
          AND ROUND(100.0 * COUNT(*) FILTER (WHERE ar.status = 'ABSENT') / COUNT(*)) >= 50
       ORDER BY ROUND(100.0 * COUNT(*) FILTER (WHERE ar.status = 'ABSENT') / COUNT(*)) DESC, s.full_name ASC`,
      [schoolId, weekStart, weekEnd]
    ),
    db.query<{
      student_id: string;
      student_code: string;
      full_name: string;
      section_id: string;
      section_name: string;
      grade_name: string;
      absent_count: string;
      total_sessions: string;
    }>(
      `SELECT s.id AS student_id, s.student_code, s.full_name, s.section_id,
              sec.name AS section_name, g.name AS grade_name,
              COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent_count,
              COUNT(*)::text AS total_sessions
       FROM students s
       JOIN sections sec ON sec.id = s.section_id
       JOIN grades g ON g.id = sec.grade_id
       JOIN student_attendance_records ar ON ar.student_id = s.id
       WHERE s.school_id = $1
         AND ar.submission_status = 'SUBMITTED'
         AND ar.attendance_date >= $2::date
         AND ar.attendance_date <= $3::date
       GROUP BY s.id, s.student_code, s.full_name, s.section_id, sec.name, g.name
       HAVING COUNT(*) FILTER (WHERE ar.status = 'ABSENT') >= 2
       ORDER BY COUNT(*) FILTER (WHERE ar.status = 'ABSENT') DESC, s.full_name ASC
       LIMIT 20`,
      [schoolId, rolling30Start, dateStr]
    ),
    db.query<{
      id: string;
      action: string;
      actor_username: string | null;
      resource_id: string | null;
      metadata: Record<string, unknown> | null;
      created_at: string;
    }>(
      `SELECT id, action, actor_username, resource_id, metadata, created_at::text
       FROM audit_logs
       WHERE school_id = $1
         AND action IN (
           'ATTENDANCE_REGISTER_SUBMITTED',
           'ATTENDANCE_DRAFT_SAVED',
           'ATTENDANCE_50PCT_ALERT_TRIGGERED',
           'ATTENDANCE_REPORT_VIEWED',
           'ATTENDANCE_REPORT_EXPORTED'
         )
       ORDER BY seq_num DESC
       LIMIT 12`,
      [schoolId]
    ),
  ]);

  const dayMap = new Map(dayBySecRes.rows.map((r) => [r.section_id, r]));
  const weekSecMap = new Map(weekBySecRes.rows.map((r) => [r.section_id, r]));

  let dailySubPresent = 0;
  let dailySubAbsent = 0;
  let dailySubLate = 0;
  let dailySubExcused = 0;
  let dailySubTotal = 0;

  const classComparison: SchoolHeadAttendanceDashboard['classComparison'] = [];
  const pendingClasses: SchoolHeadAttendanceDashboard['alerts']['pendingClasses'] = [];
  const sectionNameById = new Map<string, string>();

  for (const sec of sectionsRes.rows) {
    const label = `${sec.grade_name} – ${sec.name}`;
    sectionNameById.set(sec.id, label);
    const d = dayMap.get(sec.id);
    const w = weekSecMap.get(sec.id);

    const subTotal = Number(d?.sub_total ?? 0);
    const subPresent = Number(d?.sub_present ?? 0);
    const subAbsent = Number(d?.sub_absent ?? 0);
    const subLate = Number(d?.sub_late ?? 0);
    const subExcused = Number(d?.sub_excused ?? 0);
    const draftTotal = Number(d?.draft_total ?? 0);

    dailySubTotal += subTotal;
    dailySubPresent += subPresent;
    dailySubAbsent += subAbsent;
    dailySubLate += subLate;
    dailySubExcused += subExcused;

    const todayRate = subTotal > 0 ? Number(((100 * subPresent) / subTotal).toFixed(1)) : 0;
    const wkTotal = Number(w?.total ?? 0);
    const wkPresent = Number(w?.present ?? 0);
    const weeklyRate = wkTotal > 0 ? Number(((100 * wkPresent) / wkTotal).toFixed(1)) : 0;

    const submissionStatus: 'SUBMITTED' | 'DRAFT' | 'NOT_MARKED' =
      subTotal > 0 ? 'SUBMITTED' : draftTotal > 0 ? 'DRAFT' : 'NOT_MARKED';

    if (submissionStatus !== 'SUBMITTED') {
      pendingClasses.push({
        sectionId: sec.id,
        gradeName: sec.grade_name,
        sectionName: sec.name,
        label,
        enrolledCount: sec.enrolled_count,
        status: submissionStatus,
      });
    }

    classComparison.push({
      sectionId: sec.id,
      gradeName: sec.grade_name,
      sectionName: sec.name,
      label,
      enrolledCount: sec.enrolled_count,
      present: subTotal > 0 ? subPresent : wkPresent,
      absent: subTotal > 0 ? subAbsent : Number(w?.absent ?? 0),
      late: subTotal > 0 ? subLate : Number(w?.late ?? 0),
      excused: subTotal > 0 ? subExcused : Number(w?.excused ?? 0),
      total: subTotal > 0 ? subTotal : wkTotal,
      rate: subTotal > 0 ? todayRate : weeklyRate,
      todayRate,
      weeklyRate,
      submissionStatus,
      submittedBy: d?.submitted_by ?? null,
      submittedAt: d?.submitted_at ?? null,
    });
  }

  // Populate rowDatesSet before range aggregations so historical daily_stats don't double-count row-level dates
  const rowDatesSet = new Set<string>(
    submittedDatesYearRes.rows.map((r) => r.attendance_date.slice(0, 10))
  );
  const aggRange = (start: string, end: string): PeriodAttendanceMetric => {
    let p = 0;
    let a = 0;
    let l = 0;
    let ex = 0;
    let tot = 0;
    for (const r of submittedDatesYearRes.rows) {
      const dStr = r.attendance_date.slice(0, 10);
      if (dStr >= start && dStr <= end) {
        p += Number(r.present);
        a += Number(r.absent);
        l += Number(r.late);
        ex += Number(r.excused);
        tot += Number(r.total);
      }
    }
    for (const f of dailyStatsFallbackRes.rows) {
      const dStr = f.stat_date.slice(0, 10);
      if (!rowDatesSet.has(dStr) && dStr >= start && dStr <= end) {
        p += Number(f.student_present);
        tot += Number(f.student_total);
        a += Math.max(0, Number(f.student_total) - Number(f.student_present));
      }
    }
    return makeMetric(p, a, l, ex, tot);
  };

  // Daily uses live selected date & session when submitted; falls back cleanly to daily_stats if session='ALL' & no row records exist
  let dailyMetric = makeMetric(dailySubPresent, dailySubAbsent, dailySubLate, dailySubExcused, dailySubTotal);
  if (dailySubTotal === 0 && session === 'ALL') {
    const fallbackToday = dailyStatsFallbackRes.rows.find((f) => f.stat_date.slice(0, 10) === dateStr);
    if (fallbackToday) {
      dailyMetric = makeMetric(
        fallbackToday.student_present,
        Math.max(0, fallbackToday.student_total - fallbackToday.student_present),
        0,
        0,
        fallbackToday.student_total
      );
    }
  }

  let wkSumP = 0;
  let wkSumA = 0;
  let wkSumL = 0;
  let wkSumEx = 0;
  let wkSumTot = 0;
  for (const w of weekBySecRes.rows) {
    wkSumP += Number(w.present);
    wkSumA += Number(w.absent);
    wkSumL += Number(w.late);
    wkSumEx += Number(w.excused);
    wkSumTot += Number(w.total);
  }

  const weeklyPeriod = aggRange(weekStart, weekEnd);
  const monthlyPeriod = aggRange(monthStart, monthEnd);
  const yearlyPeriod = aggRange(yearStart, yearEnd);

  const students50PctAbsent = alerts50Res.rows.map((al) => {
    const absentSessions = Number(al.absent_sessions);
    const totalSessions = Number(al.total_sessions);
    return {
      studentId: al.student_id,
      studentCode: al.student_code,
      fullName: al.full_name,
      sectionId: al.section_id,
      sectionLabel: `${al.grade_name} – ${al.section_name}`,
      absentSessions,
      totalSessions,
      absencePct: totalSessions > 0 ? Math.round((100 * absentSessions) / totalSessions) : 0,
    };
  });

  const repeatedAbsences = repeatedRes.rows.map((r) => ({
    studentId: r.student_id,
    studentCode: r.student_code,
    fullName: r.full_name,
    sectionId: r.section_id,
    sectionLabel: `${r.grade_name} – ${r.section_name}`,
    absentCount: Number(r.absent_count),
    totalSessions: Number(r.total_sessions),
  }));

  return {
    date: dateStr,
    session,
    weekStart,
    weekEnd,
    periods: {
      daily: dailyMetric,
      weekly: weeklyPeriod,
      monthly: monthlyPeriod,
      yearly: yearlyPeriod,
    },
    classComparison,
    alerts: {
      students50PctAbsentCount: students50PctAbsent.length,
      classesPendingSubmissionCount: pendingClasses.length,
      repeatedAbsencesCount: repeatedAbsences.length,
      students50PctAbsent,
      pendingClasses,
      repeatedAbsences,
    },
    schoolSummary: {
      weekStart,
      weekEnd,
      totalRecords: wkSumTot,
      present: wkSumP,
      absent: wkSumA,
      late: wkSumL,
      excused: wkSumEx,
      attendanceRate: wkSumTot > 0 ? Number(((100 * wkSumP) / wkSumTot).toFixed(1)) : 0,
    },
    recentActivities: recentAuditRes.rows.map((r) => formatAttendanceActivity(r, sectionNameById)),
  };
}
