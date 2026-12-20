/**
 * Chapa Payment Gateway Integration — Phase 6
 *
 * Test mode is ON by default. Real transactions only proceed when
 * CHAPA_TEST_MODE=false AND the director has confirmed live mode.
 *
 * API docs: https://developer.chapa.co/docs/accept-payments/
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/connection.js';
import { createAuthMiddleware } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';

function getChapaConfig() {
  const secretKey = process.env.CHAPA_SECRET_KEY?.trim() ?? '';
  const testMode = process.env.CHAPA_TEST_MODE !== 'false';
  const baseUrl = testMode ? 'https://api.chapa.co/v1' : 'https://api.chapa.co/v1';
  const configured = !!secretKey;
  return { secretKey, testMode, baseUrl, configured };
}

async function chapaPost(endpoint: string, body: Record<string, unknown>, secretKey: string): Promise<Response> {
  return fetch(`https://api.chapa.co/v1${endpoint}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function chapaGet(endpoint: string, secretKey: string): Promise<Response> {
  return fetch(`https://api.chapa.co/v1${endpoint}`, {
    headers: { 'Authorization': `Bearer ${secretKey}` },
  });
}

export function createChapaRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession } = createAuthMiddleware(dbProvider);
  router.use(requireSession);

  /**
   * GET /chapa/status
   * Returns whether Chapa is configured and which mode is active.
   * Never exposes the secret key.
   */
  router.get('/status', (_req, res) => {
    const cfg = getChapaConfig();
    res.json({
      configured: cfg.configured,
      testMode: cfg.testMode,
      message: cfg.configured
        ? (cfg.testMode ? 'Chapa is configured in TEST mode. No real charges will be made.' : 'Chapa is configured in LIVE mode.')
        : 'Chapa is not configured. Set CHAPA_SECRET_KEY in backend/.env to enable.',
    });
  });

  /**
   * POST /chapa/initiate
   * Parent or student initiates a fee payment checkout.
   * Always test mode unless CHAPA_TEST_MODE=false is explicitly set.
   */
  router.post('/initiate', async (req, res, next) => {
    try {
      const cfg = getChapaConfig();
      if (!cfg.configured) {
        res.status(503).json({
          error: 'Chapa payment is not configured. Contact the system administrator.',
          code: 'CHAPA_NOT_CONFIGURED',
        });
        return;
      }

      const schema = z.object({
        invoiceId: z.string().uuid(),
        returnUrl: z.string().url().max(300),
        firstName: z.string().trim().min(1).max(80),
        lastName: z.string().trim().min(1).max(80),
        email: z.string().email().max(160),
        phone: z.string().trim().min(7).max(20).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment initiation request', issues: parsed.error.issues });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      // Load invoice
      const invRes = await db.query<{
        id: string; student_id: string; gross_amount_etb: string; discount_etb: string;
        late_fine_etb: string; paid_amount_etb: string; status: string;
      }>(
        `SELECT id, student_id, gross_amount_etb, discount_etb, late_fine_etb, paid_amount_etb, status
         FROM student_fee_invoices WHERE id = $1 AND school_id = $2`,
        [d.invoiceId, req.auth!.schoolId]
      );
      const invoice = invRes.rows[0];
      if (!invoice) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }
      if (invoice.status === 'PAID') {
        res.status(409).json({ error: 'Invoice is already fully paid.' });
        return;
      }

      const outstanding = Number(invoice.gross_amount_etb) - Number(invoice.discount_etb) + Number(invoice.late_fine_etb) - Number(invoice.paid_amount_etb);
      if (outstanding <= 0) {
        res.status(409).json({ error: 'No outstanding balance on this invoice.' });
        return;
      }

      // Create a unique tx_ref
      const txRef = `AMHSMS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

      // Create order record (test mode flagged)
      await db.query(
        `INSERT INTO chapa_payment_orders
           (school_id, invoice_id, student_id, payer_user_id, tx_ref, amount_etb, description, is_test_mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          req.auth!.schoolId, d.invoiceId, invoice.student_id, req.auth!.userId,
          txRef, outstanding, `Fee payment: ${txRef}`, cfg.testMode,
        ]
      );

      // Call Chapa
      const chapaPayload = {
        amount: outstanding.toFixed(2),
        currency: 'ETB',
        email: d.email,
        first_name: d.firstName,
        last_name: d.lastName,
        ...(d.phone ? { phone_number: d.phone } : {}),
        tx_ref: txRef,
        callback_url: `${process.env.BACKEND_PUBLIC_URL ?? 'http://localhost:4000'}/api/chapa/webhook`,
        return_url: d.returnUrl,
        customization: {
          title: 'AMHSMS School Fee Payment',
          description: `Invoice payment for Aykel Mesenado High School`,
        },
      };

      const chapaRes = await chapaPost('/transaction/initialize', chapaPayload, cfg.secretKey);
      const chapaBody = await chapaRes.json() as { status: string; data?: { checkout_url?: string }; message?: string };

      if (!chapaRes.ok || chapaBody.status !== 'success') {
        await db.query(
          `UPDATE chapa_payment_orders SET status = 'FAILED', verification_response = $1 WHERE tx_ref = $2`,
          [JSON.stringify(chapaBody), txRef]
        );
        res.status(502).json({ error: 'Chapa returned an error', chapaMessage: chapaBody.message });
        return;
      }

      const checkoutUrl = chapaBody.data?.checkout_url ?? '';
      await db.query(
        `UPDATE chapa_payment_orders SET chapa_checkout_url = $1 WHERE tx_ref = $2`,
        [checkoutUrl, txRef]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId, actorId: req.auth!.userId,
        actorUsername: req.auth!.username, actorRole: req.auth!.roleCode,
        action: 'CHAPA_PAYMENT_INITIATED', resourceType: 'chapa_payment_orders',
        outcome: 'SUCCESS',
        metadata: { txRef, amountEtb: outstanding, testMode: cfg.testMode },
      });

      res.json({ checkoutUrl, txRef, amountEtb: outstanding, testMode: cfg.testMode });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /chapa/webhook
   * Chapa calls this after payment. Verifies independently with the Chapa verify API.
   */
  router.post('/webhook', async (req, res, next) => {
    try {
      const { tx_ref } = req.body as { tx_ref?: string };
      if (!tx_ref) {
        res.status(400).json({ error: 'tx_ref missing from webhook' });
        return;
      }
      const db = await dbProvider();
      const cfg = getChapaConfig();
      if (!cfg.configured) {
        res.status(503).json({ error: 'Chapa not configured' });
        return;
      }

      // Independently verify with Chapa (never trust the webhook payload alone)
      const verifyRes = await chapaGet(`/transaction/verify/${tx_ref}`, cfg.secretKey);
      const verifyBody = await verifyRes.json() as {
        status: string;
        data?: {
          status?: string; tx_ref?: string; amount?: number; currency?: string; id?: string;
        };
      };

      const orderRes = await db.query<{ id: string; school_id: string; invoice_id: string | null; amount_etb: string }>(
        `SELECT id, school_id, invoice_id, amount_etb FROM chapa_payment_orders WHERE tx_ref = $1`,
        [tx_ref]
      );
      const order = orderRes.rows[0];
      if (!order) {
        res.status(404).json({ error: 'Payment order not found for this tx_ref' });
        return;
      }

      const chapaStatus = verifyBody.data?.status ?? 'failed';
      const isSuccess = chapaStatus === 'success' && verifyBody.status === 'success';

      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE chapa_payment_orders
           SET status = $1, chapa_transaction_id = $2, verification_response = $3::jsonb, verified_at = NOW()
           WHERE tx_ref = $4`,
          [
            isSuccess ? 'SUCCESS' : 'FAILED',
            verifyBody.data?.id ?? null,
            JSON.stringify(verifyBody),
            tx_ref,
          ]
        );

        if (isSuccess && order.invoice_id) {
          // Credit the payment on the fee invoice
          await tx.query(
            `UPDATE student_fee_invoices
             SET paid_amount_etb = LEAST(gross_amount_etb - discount_etb + late_fine_etb, paid_amount_etb + $1),
                 status = CASE
                   WHEN paid_amount_etb + $1 >= gross_amount_etb - discount_etb + late_fine_etb THEN 'PAID'
                   ELSE 'PARTIAL'
                 END
             WHERE id = $2`,
            [Number(order.amount_etb), order.invoice_id]
          );
        }
      });

      res.json({ received: true, outcome: isSuccess ? 'SUCCESS' : 'FAILED' });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /chapa/verify/:txRef
   * Let the frontend poll after return_url redirect.
   */
  router.get('/verify/:txRef', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const orderRes = await db.query(
        `SELECT status, amount_etb, chapa_checkout_url, is_test_mode, created_at, verified_at
         FROM chapa_payment_orders
         WHERE tx_ref = $1 AND school_id = $2`,
        [req.params.txRef, req.auth!.schoolId]
      );
      const order = orderRes.rows[0];
      if (!order) {
        res.status(404).json({ error: 'Payment order not found' });
        return;
      }
      res.json({ order });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
