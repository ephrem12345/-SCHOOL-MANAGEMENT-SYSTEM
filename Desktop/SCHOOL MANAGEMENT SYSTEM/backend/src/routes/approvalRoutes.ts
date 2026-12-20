import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { env } from '../config/env.js';
import { evaluateAbacPolicy, type ClassificationLevel } from '../security/rbacAbac.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

const REQUEST_TYPE_PERMISSION: Record<string, string> = {
  ACADEMIC: 'academic_workflows.review',
  STAFF_LEAVE: 'staff_leave.approve_authorized',
  BUDGET: 'budget.approve_authorized',
  PROCUREMENT: 'procurement.approve_authorized',
  ADMINISTRATIVE: 'academic_workflows.review',
  STUDENT_ESCALATION: 'academic_workflows.review',
  POLICY: 'academic_workflows.review',
  EXAM_RESULTS: 'examination_results.approve_authorized',
};

const decisionSchema = z.object({
  decision: z.enum(['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION']),
  reason: z.string().min(5).max(1000),
});

const amendmentSchema = z.object({
  reason: z.string().min(10).max(1000),
  actionType: z.enum(['AMENDMENT', 'REVERSAL']),
});

export function createApprovalRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  router.get('/', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const status = typeof req.query.status === 'string' ? req.query.status : '';
      const requestType = typeof req.query.type === 'string' ? req.query.type : '';

      const conds = ['ar.school_id = $1'];
      const params: unknown[] = [req.auth!.schoolId];

      if (status) {
        params.push(status);
        conds.push(`ar.status = $${params.length}`);
      }
      if (requestType) {
        params.push(requestType);
        conds.push(`ar.request_type = $${params.length}`);
      }

      const requests = await db.query(
        `SELECT ar.*, d.name AS department_name
         FROM approval_requests ar
         JOIN departments d ON d.id = ar.department_id
         WHERE ${conds.join(' AND ')}
         ORDER BY
           CASE WHEN ar.status IN ('PENDING', 'UNDER_REVIEW') THEN 0 ELSE 1 END,
           ar.submitted_at DESC`,
        params
      );

      const history = await db.query(
        `SELECT ah.*
         FROM approval_history ah
         JOIN approval_requests ar ON ar.id = ah.approval_request_id
         WHERE ar.school_id = $1
         ORDER BY ah.created_at ASC`,
        [req.auth!.schoolId]
      );

      const historyByReq = new Map<string, unknown[]>();
      for (const h of history.rows) {
        const key = String((h as { approval_request_id: string }).approval_request_id);
        const list = historyByReq.get(key) ?? [];
        list.push(h);
        historyByReq.set(key, list);
      }

      const enriched = requests.rows.map((r) => ({
        ...r,
        history: historyByReq.get(String((r as { id: string }).id)) ?? [],
      }));

      res.json({ approvals: enriched });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/decision', async (req, res, next) => {
    try {
      const parsed = decisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Decision and detailed reason (>= 5 chars) are required' });
        return;
      }

      const db = await dbProvider();
      const auth = req.auth!;
      const sessionInfo = req.sessionInfo!;
      const meta = getClientMeta(req);
      const approvalId = String(req.params.id ?? '');

      const reqRes = await db.query<{
        id: string;
        school_id: string;
        request_code: string;
        requester_id: string;
        request_type: string;
        amount_etb: string | null;
        data_classification: ClassificationLevel;
        status: string;
        linked_entity_type: string | null;
        linked_entity_id: string | null;
        department_id: string;
      }>(`SELECT * FROM approval_requests WHERE id = $1`, [approvalId]);

      const approval = reqRes.rows[0];
      if (!approval) {
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'IDOR_PROBE_DETECTED',
          category: 'AUTHZ',
          severity: 'MEDIUM',
          detectionSource: 'APPROVAL_ROUTER',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: `approval_requests:${approvalId}`,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 404,
          userAgent: meta.userAgent,
          summary: `Attempt to access non-existent or out-of-scope approval record '${approvalId}' by ${auth.username}.`,
        });
        res.status(404).json({ error: 'Approval request not found' });
        return;
      }

      const neededPerm =
        REQUEST_TYPE_PERMISSION[approval.request_type] ?? 'academic_workflows.review';
      const amountVal =
        approval.amount_etb !== null ? Number(approval.amount_etb) : undefined;

      const policy = evaluateAbacPolicy(
        auth,
        neededPerm,
        {
          schoolId: approval.school_id,
          classification: approval.data_classification,
          amountEtb: amountVal,
          departmentId: approval.department_id,
          requesterId: approval.requester_id,
        },
        env.approvalStepUpThresholdEtb
      );

      if (!policy.allowed) {
        const isSod = approval.requester_id === auth.userId;
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'APPROVAL_DECISION_DENIED',
          resourceType: 'approval_requests',
          resourceId: approval.id,
          outcome: 'DENIED',
          classification: approval.data_classification,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: policy.reason, requestCode: approval.request_code },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: isSod ? 'SEPARATION_OF_DUTIES_VIOLATION' : 'IDOR_PROBE_DETECTED',
          category: isSod ? 'INSIDER' : 'AUTHZ',
          severity: 'HIGH',
          detectionSource: 'APPROVAL_POLICY_ENGINE',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: approval.request_code,
          targetDomain: approval.request_type,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `${isSod ? 'Separation of Duties violation' : 'Unauthorized approval decision'} by ${auth.username} on ${approval.request_code}.`,
          details: { reason: policy.reason },
        });
        res.status(403).json({
          error: policy.reason,
          code: isSod ? 'SEPARATION_OF_DUTIES_VIOLATION' : 'FORBIDDEN',
        });
        return;
      }

      if (['APPROVED', 'REJECTED', 'CANCELLED'].includes(approval.status)) {
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'FINALIZED_RECORD_MUTATION_ATTEMPT',
          category: 'INSIDER',
          severity: 'HIGH',
          detectionSource: 'APPROVAL_ROUTER',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: approval.request_code,
          targetDomain: approval.request_type,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 409,
          userAgent: meta.userAgent,
          summary: `Attempt to mutate finalized approval ${approval.request_code} (${approval.request_type}) by ${auth.username}.`,
        });
        res.status(409).json({
          error: 'Finalized approvals cannot be silently modified. Use the Amendment/Reversal workflow.',
          code: 'ALREADY_FINALIZED',
        });
        return;
      }

      if (policy.requiresStepUp) {
        const stepUpTs = sessionInfo.stepUpVerifiedAt
          ? new Date(sessionInfo.stepUpVerifiedAt).getTime()
          : 0;
        if (!stepUpTs || Date.now() - stepUpTs > env.stepUpWindowMinutes * 60 * 1000) {
          res.status(428).json({
            error: 'Fresh step-up authentication is required to decide this high-value or examination approval.',
            code: 'STEP_UP_REQUIRED',
          });
          return;
        }
      }

      const newStatus = parsed.data.decision;
      const isTerminal = newStatus === 'APPROVED' || newStatus === 'REJECTED';

      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE approval_requests
           SET status = $1,
               decision = $2,
               decision_reason = $3,
               decided_by = CASE WHEN $4 THEN $5::uuid ELSE decided_by END,
               decided_at = CASE WHEN $4 THEN NOW() ELSE decided_at END,
               current_stage = $6,
               updated_at = NOW()
           WHERE id = $7`,
          [
            newStatus,
            isTerminal ? newStatus : null,
            parsed.data.reason,
            isTerminal,
            auth.userId,
            isTerminal ? 'COMPLETED' : 'UNDER_EXECUTIVE_REVIEW',
            approval.id,
          ]
        );

        await tx.query(
          `INSERT INTO approval_history (
             approval_request_id, actor_id, actor_name, from_status, to_status,
             action, reason, step_up_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            approval.id,
            auth.userId,
            auth.fullName,
            approval.status,
            newStatus,
            newStatus,
            parsed.data.reason,
            policy.requiresStepUp,
          ]
        );

        // Propagate approved/rejected state to linked domain entity
        if (isTerminal && approval.linked_entity_type && approval.linked_entity_id) {
          if (approval.linked_entity_type === 'examinations') {
            await tx.query(
              `UPDATE examinations
               SET status = CASE WHEN $1 = 'APPROVED' THEN 'APPROVED' ELSE 'VERIFIED' END,
                   approved_by = CASE WHEN $1 = 'APPROVED' THEN $2 ELSE NULL END,
                   approved_at = CASE WHEN $1 = 'APPROVED' THEN NOW() ELSE NULL END
               WHERE id = $3`,
              [newStatus, auth.userId, approval.linked_entity_id]
            );
          } else if (approval.linked_entity_type === 'procurement_requests') {
            await tx.query(
              `UPDATE procurement_requests SET status = $1 WHERE id = $2`,
              [newStatus, approval.linked_entity_id]
            );
          } else if (approval.linked_entity_type === 'staff_leave_requests') {
            await tx.query(
              `UPDATE staff_leave_requests SET status = $1 WHERE id = $2`,
              [newStatus, approval.linked_entity_id]
            );
          }
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: `APPROVAL_${newStatus}`,
        resourceType: 'approval_requests',
        resourceId: approval.id,
        outcome: 'SUCCESS',
        classification: approval.data_classification,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          requestCode: approval.request_code,
          reason: parsed.data.reason,
          stepUpVerified: policy.requiresStepUp,
        },
      });

      res.json({ ok: true, status: newStatus, requestCode: approval.request_code });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/amend',
    requirePermission('academic_workflows.review', { forceStepUp: true }),
    async (req, res, next) => {
      try {
        const parsed = amendmentSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Amendment type and justification (>= 10 chars) are required' });
          return;
        }
        const db = await dbProvider();
        const auth = req.auth!;
        const meta = getClientMeta(req);

        const origRes = await db.query<{
          id: string;
          school_id: string;
          request_code: string;
          department_id: string;
          request_type: string;
          title: string;
          amount_etb: string | null;
          status: string;
        }>(`SELECT * FROM approval_requests WHERE id = $1 AND school_id = $2`, [
          req.params.id,
          auth.schoolId,
        ]);

        const orig = origRes.rows[0];
        if (!orig) {
          res.status(404).json({ error: 'Original approval record not found' });
          return;
        }

        const amendCode = `${orig.request_code}-AMD-${Date.now().toString().slice(-4)}`;
        const created = await db.withTransaction(async (tx) => {
          const ins = await tx.query<{ id: string }>(
            `INSERT INTO approval_requests (
               school_id, request_code, requester_id, requester_name, department_id,
               request_type, title, description, amount_etb, data_classification,
               current_stage, status, amendment_of_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'RESTRICTED', 'INDEPENDENT_SECOND_REVIEW', 'PENDING', $10)
             RETURNING id`,
            [
              auth.schoolId,
              amendCode,
              auth.userId,
              auth.fullName,
              orig.department_id,
              orig.request_type,
              `[${parsed.data.actionType}] ${orig.title}`,
              parsed.data.reason,
              orig.amount_etb,
              orig.id,
            ]
          );

          await tx.query(
            `INSERT INTO approval_history (
               approval_request_id, actor_id, actor_name, from_status, to_status,
               action, reason, step_up_verified
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
            [
              orig.id,
              auth.userId,
              auth.fullName,
              orig.status,
              orig.status,
              `${parsed.data.actionType}_REQUESTED`,
              `${parsed.data.actionType} initiated (${amendCode}): ${parsed.data.reason}`,
            ]
          );
          return ins.rows[0]!;
        });

        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: `APPROVAL_${parsed.data.actionType}_INITIATED`,
          resourceType: 'approval_requests',
          resourceId: created.id,
          outcome: 'SUCCESS',
          classification: 'RESTRICTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { originalRequestCode: orig.request_code, amendmentCode: amendCode },
        });

        res.status(201).json({ ok: true, amendmentId: created.id, amendmentCode: amendCode });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
