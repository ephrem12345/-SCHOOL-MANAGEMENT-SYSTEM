/**
 * Notification management API — Phase 5
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/connection.js';
import { createAuthMiddleware } from '../middleware/authMiddleware.js';
import { sendNotification } from '../services/notificationService.js';

export function createNotificationRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);
  router.use(requireSession);

  /**
   * GET /notifications/my
   * Fetch the current user's in-app notifications (paginated).
   * Includes unread count.
   */
  router.get('/my', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const limit = Math.min(Number(req.query.limit ?? 50), 100);
      const offset = Number(req.query.offset ?? 0);
      const rows = await db.query(
        `SELECT id, subject, body, template_key, status, read_at, created_at
         FROM notification_deliveries
         WHERE school_id = $1 AND recipient_user_id = $2 AND channel = 'IN_APP'
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4`,
        [req.auth!.schoolId, req.auth!.userId, limit, offset]
      );
      const unreadRes = await db.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM notification_deliveries
         WHERE school_id = $1 AND recipient_user_id = $2 AND channel = 'IN_APP' AND read_at IS NULL`,
        [req.auth!.schoolId, req.auth!.userId]
      );
      res.json({ notifications: rows.rows, unreadCount: unreadRes.rows[0]?.c ?? 0 });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /notifications/admin
   * Admin view — all channels, all statuses (system admin only).
   */
  router.get('/admin', requirePermission('portal.system_admin.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : null;
      const params: unknown[] = [req.auth!.schoolId];
      const cond = statusFilter ? `AND status = $2` : '';
      if (statusFilter) params.push(statusFilter);
      const rows = await db.query(
        `SELECT nd.*, u.username AS recipient_username
         FROM notification_deliveries nd
         LEFT JOIN users u ON u.id = nd.recipient_user_id
         WHERE nd.school_id = $1 ${cond}
         ORDER BY nd.created_at DESC LIMIT 100`,
        params
      );
      res.json({ deliveries: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /notifications/send
   * Directly send a notification (admin/director only).
   */
  router.post('/send', requirePermission('announcements.create'), async (req, res, next) => {
    try {
      const schema = z.object({
        recipientUserId: z.string().uuid().optional(),
        recipientEmail: z.string().email().optional(),
        recipientPhone: z.string().min(7).max(20).optional(),
        channel: z.enum(['EMAIL', 'SMS', 'IN_APP']),
        subject: z.string().trim().min(1).max(240).optional(),
        body: z.string().trim().min(1).max(2000),
        templateKey: z.string().trim().max(80).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid notification payload', issues: parsed.error.issues });
        return;
      }
      const db = await dbProvider();
      const result = await sendNotification(db, {
        schoolId: req.auth!.schoolId,
        ...parsed.data,
      });
      res.json({ delivery: result });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /notifications/providers
   * Report which delivery providers are configured (no secrets exposed).
   */
  router.get('/providers', requirePermission('portal.system_admin.view'), async (_req, res) => {
    const smtpConfigured = !!(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
    const atConfigured = !!(process.env.AT_API_KEY?.trim());
    const chapaConfigured = !!(process.env.CHAPA_SECRET_KEY?.trim());
    res.json({
      providers: {
        email: { configured: smtpConfigured, provider: smtpConfigured ? 'SMTP' : 'NOT_CONFIGURED' },
        sms: { configured: atConfigured, provider: atConfigured ? 'AfricasTalking' : 'NOT_CONFIGURED' },
        chapa: { configured: chapaConfigured, testMode: process.env.CHAPA_TEST_MODE !== 'false' },
      },
    });
  });

  /**
   * POST /notifications/:id/read
   * Mark a single in-app notification as read for the current user.
   */
  router.post('/:id/read', async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE notification_deliveries
         SET read_at = NOW()
         WHERE id = $1 AND school_id = $2 AND recipient_user_id = $3 AND channel = 'IN_APP' AND read_at IS NULL`,
        [req.params.id, req.auth!.schoolId, req.auth!.userId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /notifications/read-all
   * Mark all unread in-app notifications as read for the current user.
   */
  router.post('/read-all', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const result = await db.query(
        `UPDATE notification_deliveries
         SET read_at = NOW()
         WHERE school_id = $1 AND recipient_user_id = $2 AND channel = 'IN_APP' AND read_at IS NULL`,
        [req.auth!.schoolId, req.auth!.userId]
      );
      res.json({ ok: true, marked: result.rowCount });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
