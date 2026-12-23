import crypto from 'node:crypto';
import { type DbClient } from '../db/connection.js';
import { appendAuditLog } from './auditService.js';

export type WorkflowType =
  | 'TEACHER_TO_ACADEMIC_AFFAIRS'
  | 'TEACHER_TO_PARENT'
  | 'PARENT_TO_TEACHER'
  | 'STUDENT_TO_TEACHER'
  | 'REGISTRAR_TO_ACADEMIC_AFFAIRS'
  | 'CASHIER_TO_FINANCE'
  | 'FINANCE_TO_DIRECTOR'
  | 'DEPT_HEAD_TO_DIRECTOR'
  | 'DIRECTOR_TO_DEPARTMENT'
  | 'VICE_DIRECTOR_TO_TEACHER'
  | 'SYSADMIN_TO_SECURITY_OFFICER';

const WORKFLOW_RULES: Record<
  WorkflowType,
  { allowedSenders: string[]; targetRole: string }
> = {
  TEACHER_TO_ACADEMIC_AFFAIRS: {
    allowedSenders: ['TEACHER', 'DEPARTMENT_HEAD'],
    targetRole: 'ACADEMIC_AFFAIRS',
  },
  TEACHER_TO_PARENT: {
    allowedSenders: ['TEACHER', 'GRADE_HEAD', 'DIRECTOR', 'VICE_DIRECTOR'],
    targetRole: 'PARENT',
  },
  PARENT_TO_TEACHER: {
    allowedSenders: ['PARENT'],
    targetRole: 'TEACHER',
  },
  STUDENT_TO_TEACHER: {
    allowedSenders: ['STUDENT'],
    targetRole: 'TEACHER',
  },
  REGISTRAR_TO_ACADEMIC_AFFAIRS: {
    allowedSenders: ['REGISTRAR'],
    targetRole: 'ACADEMIC_AFFAIRS',
  },
  CASHIER_TO_FINANCE: {
    allowedSenders: ['CASHIER'],
    targetRole: 'FINANCE_OFFICER',
  },
  FINANCE_TO_DIRECTOR: {
    allowedSenders: ['FINANCE_OFFICER'],
    targetRole: 'DIRECTOR',
  },
  DEPT_HEAD_TO_DIRECTOR: {
    allowedSenders: ['DEPARTMENT_HEAD', 'ACADEMIC_AFFAIRS'],
    targetRole: 'DIRECTOR',
  },
  DIRECTOR_TO_DEPARTMENT: {
    allowedSenders: ['DIRECTOR', 'VICE_DIRECTOR'],
    targetRole: 'DEPARTMENT_HEAD',
  },
  VICE_DIRECTOR_TO_TEACHER: {
    allowedSenders: ['DIRECTOR', 'VICE_DIRECTOR'],
    targetRole: 'TEACHER',
  },
  SYSADMIN_TO_SECURITY_OFFICER: {
    allowedSenders: ['SYSTEM_ADMIN', 'ICT_COORDINATOR'],
    targetRole: 'SECURITY_OFFICER',
  },
};

export function getWorkflowRule(type: WorkflowType) {
  return WORKFLOW_RULES[type];
}

export async function createInterPortalWorkflow(
  db: DbClient,
  input: {
    schoolId: string;
    workflowType: WorkflowType;
    senderUserId: string;
    senderUsername: string;
    senderRole: string;
    recipientUserId?: string | null;
    relatedStudentId?: string | null;
    relatedDepartmentId?: string | null;
    title: string;
    summary: string;
    payload?: Record<string, unknown>;
    ipAddress?: string;
    userAgent?: string;
  }
) {
  const rule = WORKFLOW_RULES[input.workflowType];
  const code = `WF-${new Date().getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const created = await db.query<{
    id: string;
    workflow_code: string;
    workflow_type: string;
    recipient_role: string;
    status: string;
    created_at: string;
  }>(
    `INSERT INTO inter_portal_workflows (
       school_id, workflow_code, workflow_type, sender_user_id, sender_role,
       recipient_role, recipient_user_id, related_student_id, related_department_id,
       title, summary, payload_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
     RETURNING id, workflow_code, workflow_type, recipient_role, status, created_at`,
    [
      input.schoolId,
      code,
      input.workflowType,
      input.senderUserId,
      input.senderRole,
      rule.targetRole,
      input.recipientUserId ?? null,
      input.relatedStudentId ?? null,
      input.relatedDepartmentId ?? null,
      input.title,
      input.summary,
      JSON.stringify(input.payload ?? {}),
    ]
  );

  // Notify targeted recipient or all active holders of recipient_role
  if (input.recipientUserId) {
    await db.query(
      `INSERT INTO notifications (school_id, user_id, category, title, message, severity)
       VALUES ($1, $2, 'WORKFLOW', $3, $4, 'INFO')`,
      [input.schoolId, input.recipientUserId, `[${code}] ${input.title}`, input.summary.slice(0, 220)]
    );
  } else {
    const recipients = await db.query<{ id: string }>(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1 AND r.code = $2 AND u.account_status = 'ACTIVE'`,
      [input.schoolId, rule.targetRole]
    );
    for (const r of recipients.rows) {
      await db.query(
        `INSERT INTO notifications (school_id, user_id, category, title, message, severity)
         VALUES ($1, $2, 'WORKFLOW', $3, $4, 'INFO')`,
        [input.schoolId, r.id, `[${code}] ${input.title}`, input.summary.slice(0, 220)]
      );
    }
  }

  await appendAuditLog(db, {
    schoolId: input.schoolId,
    actorId: input.senderUserId,
    actorUsername: input.senderUsername,
    actorRole: input.senderRole,
    action: `WORKFLOW_SUBMITTED:${input.workflowType}`,
    resourceType: 'inter_portal_workflows',
    resourceId: created.rows[0]!.id,
    outcome: 'SUCCESS',
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: { workflowCode: code, recipientRole: rule.targetRole },
  });

  return created.rows[0]!;
}
