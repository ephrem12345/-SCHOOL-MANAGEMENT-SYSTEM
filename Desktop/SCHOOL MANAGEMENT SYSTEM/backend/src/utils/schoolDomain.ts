/**
 * Pure domain helpers for Ethiopian secondary school operations:
 * - Ethiopian Income Tax (Amendment) Proclamation No. 1395/2025 + Pension
 * - Ethiopian MoE secondary grading scale
 * - Multi-signal Student Early Warning risk computation
 * - Ethiopian clock period schedule defaults
 */

export interface PayrollCalculationResult {
  baseSalaryEtb: number;
  taxableAllowanceEtb: number;
  grossPayEtb: number;
  incomeTaxEtb: number;
  empPension7Etb: number;
  employerPension11Etb: number;
  netPayEtb: number;
  bracketLabel: string;
}

export function roundEtb(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Computes monthly PAYE and pension contributions per Ethiopian
 * Income Tax (Amendment) Proclamation No. 1395/2025 (effective July 2025).
 */
export function calculateEthiopianPayrollLine(
  baseSalaryEtb: number,
  taxableAllowanceEtb = 0
): PayrollCalculationResult {
  const base = Math.max(0, roundEtb(baseSalaryEtb));
  const allowance = Math.max(0, roundEtb(taxableAllowanceEtb));
  const gross = roundEtb(base + allowance);

  let rate = 0;
  let deduction = 0;
  let bracketLabel = '0 - 2,000 ETB (0%)';

  if (gross > 14000) {
    rate = 0.35;
    deduction = 2050;
    bracketLabel = 'Over 14,000 ETB (35%)';
  } else if (gross > 10000) {
    rate = 0.3;
    deduction = 1350;
    bracketLabel = '10,001 - 14,000 ETB (30%)';
  } else if (gross > 7000) {
    rate = 0.25;
    deduction = 850;
    bracketLabel = '7,001 - 10,000 ETB (25%)';
  } else if (gross > 4000) {
    rate = 0.2;
    deduction = 500;
    bracketLabel = '4,001 - 7,000 ETB (20%)';
  } else if (gross > 2000) {
    rate = 0.15;
    deduction = 300;
    bracketLabel = '2,001 - 4,000 ETB (15%)';
  }

  const incomeTaxEtb = Math.max(0, roundEtb(gross * rate - deduction));
  const empPension7Etb = roundEtb(base * 0.07);
  const employerPension11Etb = roundEtb(base * 0.11);
  const netPayEtb = Math.max(0, roundEtb(gross - incomeTaxEtb - empPension7Etb));

  return {
    baseSalaryEtb: base,
    taxableAllowanceEtb: allowance,
    grossPayEtb: gross,
    incomeTaxEtb,
    empPension7Etb,
    employerPension11Etb,
    netPayEtb,
    bracketLabel,
  };
}

export function computeMoeLetterGrade(scorePct: number): string {
  if (scorePct >= 90) return 'A+';
  if (scorePct >= 85) return 'A';
  if (scorePct >= 80) return 'A-';
  if (scorePct >= 75) return 'B+';
  if (scorePct >= 70) return 'B';
  if (scorePct >= 65) return 'B-';
  if (scorePct >= 60) return 'C+';
  if (scorePct >= 50) return 'C';
  if (scorePct >= 40) return 'D';
  return 'F';
}

export interface EarlyWarningAssessment {
  riskLevel: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  atAcademicRisk: boolean;
  supportRequired: boolean;
  reasons: string[];
}

export function computeEarlyWarningSignals(
  gpaAvg: number,
  attendanceRate: number,
  missedAssignmentsCount = 0
): EarlyWarningAssessment {
  const reasons: string[] = [];
  let severityPoints = 0;

  if (gpaAvg < 50) {
    severityPoints += 3;
    reasons.push(`GPA below passing threshold (${gpaAvg.toFixed(1)}%)`);
  } else if (gpaAvg < 62) {
    severityPoints += 2;
    reasons.push(`Low academic average (${gpaAvg.toFixed(1)}%)`);
  } else if (gpaAvg < 68) {
    severityPoints += 1;
    reasons.push(`Borderline GPA requiring reinforcement (${gpaAvg.toFixed(1)}%)`);
  }

  if (attendanceRate < 75) {
    severityPoints += 3;
    reasons.push(`Chronic absenteeism (${attendanceRate.toFixed(1)}% attendance)`);
  } else if (attendanceRate < 85) {
    severityPoints += 2;
    reasons.push(`Attendance below 85% target (${attendanceRate.toFixed(1)}%)`);
  }

  if (missedAssignmentsCount >= 3) {
    severityPoints += 2;
    reasons.push(`${missedAssignmentsCount} overdue/missing assignments`);
  } else if (missedAssignmentsCount >= 1) {
    severityPoints += 1;
    reasons.push(`${missedAssignmentsCount} pending missed assignment`);
  }

  let riskLevel: EarlyWarningAssessment['riskLevel'] = 'LOW';
  if (severityPoints >= 5) riskLevel = 'CRITICAL';
  else if (severityPoints >= 3) riskLevel = 'HIGH';
  else if (severityPoints >= 1) riskLevel = 'MODERATE';

  return {
    riskLevel,
    atAcademicRisk: severityPoints >= 2,
    supportRequired: severityPoints >= 1,
    reasons,
  };
}

export const ETHIOPIAN_PERIOD_TIMES: Record<
  number,
  { startGc: string; endGc: string; ethLabel: string }
> = {
  1: { startGc: '08:00', endGc: '08:45', ethLabel: '2:00 ጠዋት (8:00 AM)' },
  2: { startGc: '08:45', endGc: '09:30', ethLabel: '2:45 ጠዋት (8:45 AM)' },
  3: { startGc: '09:45', endGc: '10:30', ethLabel: '3:45 ጠዋት (9:45 AM)' },
  4: { startGc: '10:30', endGc: '11:15', ethLabel: '4:30 ጠዋት (10:30 AM)' },
  5: { startGc: '11:15', endGc: '12:00', ethLabel: '5:15 ጠዋት (11:15 AM)' },
  6: { startGc: '13:30', endGc: '14:15', ethLabel: '7:30 ከሰዓት (1:30 PM)' },
  7: { startGc: '14:15', endGc: '15:00', ethLabel: '8:15 ከሰዓት (2:15 PM)' },
  8: { startGc: '15:00', endGc: '15:45', ethLabel: '9:00 ከሰዓት (3:00 PM)' },
};

export function generateVerificationCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}
