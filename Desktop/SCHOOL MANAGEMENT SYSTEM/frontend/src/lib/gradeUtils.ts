/**
 * Shared grade utilities – used by GradeReviewPanel, SemesterMarksView, HeadPortal.
 * Centralised here to eliminate duplicate functions across those files.
 */

export type GradeStatus = 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'RETURNED' | 'ENDORSED';

/** Ethiopian MoE letter grade from a 0-100 total */
export function gradeLabel(total: number | null | undefined): string {
  if (total == null) return '—';
  if (total >= 90) return 'A+';
  if (total >= 85) return 'A';
  if (total >= 80) return 'B+';
  if (total >= 75) return 'B';
  if (total >= 65) return 'C';
  if (total >= 50) return 'D';
  return 'F';
}

/** Tailwind classes + display label for a grade sheet status value */
export function sheetStatusStyle(status: string): { bg: string; text: string; label: string } {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    DRAFT:        { bg: 'bg-slate-100',   text: 'text-slate-600',   label: 'Draft' },
    SUBMITTED:    { bg: 'bg-blue-100',    text: 'text-blue-700',    label: 'Submitted' },
    UNDER_REVIEW: { bg: 'bg-amber-100',   text: 'text-amber-700',   label: 'Under Review' },
    ENDORSED:     { bg: 'bg-violet-100',  text: 'text-violet-700',  label: 'Endorsed' },
    APPROVED:     { bg: 'bg-emerald-100', text: 'text-emerald-700', label: 'Approved' },
    RETURNED:     { bg: 'bg-rose-100',    text: 'text-rose-700',    label: 'Returned' },
  };
  return map[status] ?? map['DRAFT']!;
}

/** Inline React-renderable status badge (no JSX import needed from caller) */
export function statusBadgeClasses(status: string): string {
  const { bg, text } = sheetStatusStyle(status);
  return `inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${bg} ${text}`;
}

/** Score-to-colour for student totals */
export function scoreColor(total: number | null): string {
  if (total == null) return 'text-slate-400';
  if (total >= 85) return 'text-emerald-600';
  if (total >= 65) return 'text-blue-600';
  if (total >= 50) return 'text-amber-600';
  return 'text-rose-600';
}
