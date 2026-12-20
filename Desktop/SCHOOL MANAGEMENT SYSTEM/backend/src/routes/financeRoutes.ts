import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { canAccessStudentRecord, resolveTeacherProfile } from '../security/portalAccess.js';
import { gregorianToEthiopian, formatAddisAbabaTimestamp, formatEtbCurrency } from '../utils/ethiopianCalendar.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import { calculateEthiopianPayrollLine, generateVerificationCode, roundEtb } from '../utils/schoolDomain.js';

const feeStructureSchema = z.object({
  feeCode: z.string().trim().min(3).max(40),
  title: z.string().trim().min(3).max(160),
  feeCategory: z.enum(['TUITION', 'REGISTRATION', 'LAB_ICT', 'EXAM_FEE', 'TRANSPORT', 'LIBRARY_FINE', 'ID_CARD']),
  gradeId: z.string().uuid().optional(),
  amountEtb: z.number().nonnegative().max(250000),
  billingCycle: z.enum(['ONCE', 'MONTHLY', 'TERM', 'ANNUAL']).default('TERM'),
});

const generateInvoiceSchema = z.object({
  feeStructureId: z.string().uuid(),
  termLabel: z.string().trim().min(2).max(40).default('Semester 2'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  studentId: z.string().uuid().optional(),
  gradeId: z.string().uuid().optional(),
});

const collectPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amountEtb: z.number().positive().max(250000),
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'TELEBIRR', 'CBE_BIRR', 'CHAPA', 'AWASH_BIRR']),
  externalReference: z.string().trim().min(3).max(120),
  proofNote: z.string().trim().max(300).optional(),
});

const verifyProofSchema = z.object({
  decision: z.enum(['CONFIRM', 'REJECT']),
  note: z.string().trim().max(300).optional(),
});

const createPayrollRunSchema = z.object({
  ethiopianMonth: z.string().trim().min(3).max(40),
  submitForDirectorApproval: z.boolean().default(true),
});

const submitLeaveSchema = z.object({
  leaveType: z.string().trim().min(3).max(80),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  daysCount: z.number().int().min(1).max(60),
  reason: z.string().trim().min(5).max(500),
});

const leaveDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(300).optional().default('Reviewed by HR / Management'),
});

export function createFinanceRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  router.get('/overview', requirePermission('portal.finance.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;

      const [invSummary, pendingProofs, accountsRes, gradesRes] = await Promise.all([
        db.query(
          `SELECT
             COALESCE(SUM(gross_amount_etb - discount_etb + late_fine_etb), 0)::numeric(14,2)::text AS total_billed_etb,
             COALESCE(SUM(paid_amount_etb), 0)::numeric(14,2)::text AS total_collected_etb,
             COUNT(*) FILTER (WHERE status = 'OVERDUE')::int AS overdue_count,
             COUNT(*) FILTER (WHERE status = 'PENDING_VERIFICATION')::int AS pending_verification_count
           FROM student_fee_invoices WHERE school_id = $1`,
          [schoolId]
        ),
        db.query(
          `SELECT fp.*, s.student_code, s.full_name AS student_name, inv.invoice_number
           FROM fee_payments fp
           JOIN students s ON s.id = fp.student_id
           JOIN student_fee_invoices inv ON inv.id = fp.invoice_id
           WHERE fp.school_id = $1 AND fp.status = 'PENDING_VERIFICATION'
           ORDER BY fp.paid_at ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT id, budget_code, category, subcategory, allocated_etb, utilized_etb, committed_etb
           FROM financial_accounts WHERE school_id = $1 ORDER BY budget_code`,
          [schoolId]
        ),
        db.query(`SELECT id, name, level FROM grades WHERE school_id = $1 ORDER BY level, name`, [schoolId]),
      ]);

      res.json({
        summary: invSummary.rows[0],
        pendingProofs: pendingProofs.rows,
        accounts: accountsRes.rows,
        grades: gradesRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/fee-structures', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT fs.*, g.name AS grade_name
         FROM fee_structures fs
         LEFT JOIN grades g ON g.id = fs.grade_id
         WHERE fs.school_id = $1 ORDER BY fs.created_at DESC`,
        [req.auth!.schoolId]
      );
      res.json({ feeStructures: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/fee-structures', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const parsed = feeStructureSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid fee structure fields' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const d = parsed.data;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO fee_structures (
           school_id, academic_year, fee_code, title, fee_category, grade_id, amount_etb, billing_cycle
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7)
         ON CONFLICT (school_id, academic_year, fee_code)
         DO UPDATE SET title = EXCLUDED.title, amount_etb = EXCLUDED.amount_etb, is_active = true
         RETURNING id`,
        [auth.schoolId, d.feeCode.toUpperCase(), d.title, d.feeCategory, d.gradeId ?? null, d.amountEtb, d.billingCycle]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.get('/invoices', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const params: unknown[] = [req.auth!.schoolId];
      let filter = '';
      if (status) {
        params.push(status);
        filter = ` AND inv.status = $2`;
      }
      const rows = await db.query(
        `SELECT inv.*, s.student_code, s.full_name AS student_name, g.name AS grade_name, sec.name AS section_name,
                fs.title AS fee_title
         FROM student_fee_invoices inv
         JOIN students s ON s.id = inv.student_id
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         LEFT JOIN fee_structures fs ON fs.id = inv.fee_structure_id
         WHERE inv.school_id = $1${filter}
         ORDER BY inv.created_at DESC LIMIT 120`,
        params
      );
      res.json({ invoices: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/invoices/generate', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const parsed = generateInvoiceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid invoice generation request' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { feeStructureId, termLabel, dueDate, studentId, gradeId } = parsed.data;

      const feeRes = await db.query<{ id: string; fee_code: string; amount_etb: string; grade_id: string | null }>(
        `SELECT id, fee_code, amount_etb, grade_id FROM fee_structures WHERE id = $1 AND school_id = $2`,
        [feeStructureId, auth.schoolId]
      );
      const fee = feeRes.rows[0];
      if (!fee) {
        res.status(404).json({ error: 'Fee structure not found' });
        return;
      }

      const params: unknown[] = [auth.schoolId];
      let stuWhere = `WHERE school_id = $1 AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')`;
      if (studentId) {
        params.push(studentId);
        stuWhere += ` AND id = $${params.length}`;
      } else if (gradeId || fee.grade_id) {
        params.push(gradeId || fee.grade_id);
        stuWhere += ` AND grade_id = $${params.length}`;
      }

      const studentsRes = await db.query<{ id: string; student_code: string; sibling_discount_pct: string }>(
        `SELECT id, student_code, COALESCE(sibling_discount_pct, 0)::text AS sibling_discount_pct
         FROM students ${stuWhere} LIMIT 200`,
        params
      );
      if (studentsRes.rows.length === 0) {
        res.status(404).json({ error: 'No eligible active students matched invoice filter' });
        return;
      }

      const ethDue = gregorianToEthiopian(dueDate).formatted;
      const gross = Number(fee.amount_etb);
      let createdCount = 0;

      await db.withTransaction(async (tx) => {
        for (const st of studentsRes.rows) {
          const discPct = Number(st.sibling_discount_pct || 0);
          const discount = roundEtb((gross * discPct) / 100);
          const invNum = `INV-${fee.fee_code.slice(-4)}-${st.student_code.slice(-4)}-${Date.now().toString().slice(-4)}`;
          await tx.query(
            `INSERT INTO student_fee_invoices (
               school_id, invoice_number, student_id, fee_structure_id, academic_year,
               term_label, gross_amount_etb, discount_etb, paid_amount_etb,
               due_date, ethiopian_due_date, status, created_by
             ) VALUES ($1, $2, $3, $4, '2018 E.C.', $5, $6, $7, 0, $8, $9, 'UNPAID', $10)`,
            [auth.schoolId, invNum, st.id, fee.id, termLabel, gross, discount, dueDate, ethDue, auth.userId]
          );
          createdCount++;
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'FEE_INVOICES_GENERATED',
        resourceType: 'fee_structures',
        resourceId: fee.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { feeCode: fee.fee_code, createdCount, termLabel },
      });

      res.status(201).json({ ok: true, createdCount });
    } catch (err) {
      next(err);
    }
  });

  // Cashier / Finance Officer direct confirmed collection
  router.post('/payments/collect', requirePermission('finance.payments.collect'), async (req, res, next) => {
    try {
      const parsed = collectPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment collection details' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { invoiceId, amountEtb, paymentMethod, externalReference, proofNote } = parsed.data;

      const invRes = await db.query<{
        id: string;
        invoice_number: string;
        student_id: string;
        gross_amount_etb: string;
        discount_etb: string;
        late_fine_etb: string;
        paid_amount_etb: string;
        status: string;
      }>(`SELECT * FROM student_fee_invoices WHERE id = $1 AND school_id = $2`, [invoiceId, auth.schoolId]);
      const inv = invRes.rows[0];
      if (!inv) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }

      const netDue = roundEtb(Number(inv.gross_amount_etb) - Number(inv.discount_etb) + Number(inv.late_fine_etb));
      const newPaid = roundEtb(Number(inv.paid_amount_etb) + amountEtb);
      if (newPaid > netDue + 0.01) {
        res.status(400).json({ error: `Payment exceeds remaining invoice balance (${roundEtb(netDue - Number(inv.paid_amount_etb))} ETB)` });
        return;
      }

      const nextStatus = newPaid >= netDue - 0.01 ? 'PAID' : 'PARTIAL';
      const receiptNo = generateVerificationCode('RCPT');

      const paymentId = await db.withTransaction(async (tx) => {
        const payIns = await tx.query<{ id: string }>(
          `INSERT INTO fee_payments (
             school_id, invoice_id, student_id, receipt_number, amount_etb,
             payment_method, external_reference, proof_note, status, submitted_by, verified_by, verified_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CONFIRMED', $9, $9, NOW()) RETURNING id`,
          [
            auth.schoolId,
            inv.id,
            inv.student_id,
            receiptNo,
            amountEtb,
            paymentMethod,
            externalReference,
            proofNote ?? `Direct settlement via ${paymentMethod}`,
            auth.userId,
          ]
        );

        await tx.query(
          `UPDATE student_fee_invoices SET paid_amount_etb = $1, status = $2 WHERE id = $3`,
          [newPaid, nextStatus, inv.id]
        );

        const accRes = await tx.query<{ id: string }>(
          `SELECT id FROM financial_accounts WHERE school_id = $1 AND category = 'INCOME' ORDER BY budget_code DESC LIMIT 1`,
          [auth.schoolId]
        );
        if (accRes.rows[0]) {
          await tx.query(
            `UPDATE financial_accounts SET utilized_etb = utilized_etb + $1 WHERE id = $2`,
            [amountEtb, accRes.rows[0].id]
          );
          await tx.query(
            `INSERT INTO financial_transactions (
               school_id, account_id, tx_code, tx_type, description, amount_etb, tx_date, created_by, approved_by
             ) VALUES ($1, $2, $3, 'INCOME', $4, $5, CURRENT_DATE, $6, $6)`,
            [
              auth.schoolId,
              accRes.rows[0].id,
              receiptNo.slice(0, 28),
              `Student Fee Receipt ${receiptNo} (${paymentMethod} • ${inv.invoice_number})`,
              amountEtb,
              auth.userId,
            ]
          );
        }
        return payIns.rows[0]!.id;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'FEE_PAYMENT_COLLECTED',
        resourceType: 'fee_payments',
        resourceId: paymentId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { receiptNo, invoiceNumber: inv.invoice_number, amountEtb, paymentMethod },
      });

      res.status(201).json({ ok: true, paymentId, receiptNumber: receiptNo, invoiceStatus: nextStatus });
    } catch (err) {
      next(err);
    }
  });

  // Parent proof-of-payment / mobile wallet reference submission (strictly child-scoped!)
  router.post('/payments/proof', requirePermission('finance.payments.submit_proof'), async (req, res, next) => {
    try {
      const parsed = collectPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment proof submission' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { invoiceId, amountEtb, paymentMethod, externalReference, proofNote } = parsed.data;

      const invRes = await db.query<{
        id: string;
        student_id: string;
        invoice_number: string;
        gross_amount_etb: string;
        discount_etb: string;
        late_fine_etb: string;
        paid_amount_etb: string;
        status: string;
      }>(`SELECT * FROM student_fee_invoices WHERE id = $1 AND school_id = $2`, [invoiceId, auth.schoolId]);
      const inv = invRes.rows[0];
      if (!inv) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }

      const allowed = await canAccessStudentRecord(db, auth, inv.student_id, req, 'fee payment proof');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to submit payment for an unlinked student' });
        return;
      }

      const netDue = roundEtb(Number(inv.gross_amount_etb) - Number(inv.discount_etb) + Number(inv.late_fine_etb));
      const remaining = roundEtb(netDue - Number(inv.paid_amount_etb));
      if (amountEtb > remaining + 0.01) {
        res.status(400).json({ error: `Submitted amount exceeds remaining invoice balance (${remaining} ETB)` });
        return;
      }

      const payId = await db.withTransaction(async (tx) => {
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO fee_payments (
             school_id, invoice_id, student_id, receipt_number, amount_etb,
             payment_method, external_reference, proof_note, status, submitted_by
           ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, 'PENDING_VERIFICATION', $8) RETURNING id`,
          [
            auth.schoolId,
            inv.id,
            inv.student_id,
            amountEtb,
            paymentMethod,
            externalReference,
            proofNote ?? `Guardian ${paymentMethod} confirmation reference`,
            auth.userId,
          ]
        );
        await tx.query(`UPDATE student_fee_invoices SET status = 'PENDING_VERIFICATION' WHERE id = $1`, [inv.id]);
        return ins.rows[0]!.id;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'PARENT_PAYMENT_PROOF_SUBMITTED',
        resourceType: 'fee_payments',
        resourceId: payId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { invoiceNumber: inv.invoice_number, amountEtb, paymentMethod, externalReference },
      });

      res.status(201).json({ ok: true, paymentId: payId, status: 'PENDING_VERIFICATION' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payments/:id/verify', requirePermission('finance.payments.collect'), async (req, res, next) => {
    try {
      const parsed = verifyProofSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification decision' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const payRes = await db.query<{
        id: string;
        invoice_id: string;
        student_id: string;
        amount_etb: string;
        payment_method: string;
        status: string;
      }>(`SELECT * FROM fee_payments WHERE id = $1 AND school_id = $2`, [req.params.id, auth.schoolId]);
      const pay = payRes.rows[0];
      if (!pay) {
        res.status(404).json({ error: 'Payment record not found' });
        return;
      }
      if (pay.status !== 'PENDING_VERIFICATION') {
        res.status(409).json({ error: 'Payment proof has already been processed' });
        return;
      }

      if (parsed.data.decision === 'REJECT') {
        await db.withTransaction(async (tx) => {
          await tx.query(
            `UPDATE fee_payments SET status = 'REJECTED', verified_by = $1, verified_at = NOW(), proof_note = COALESCE($2, proof_note) WHERE id = $3`,
            [auth.userId, parsed.data.note ?? null, pay.id]
          );
          await tx.query(
            `UPDATE student_fee_invoices
             SET status = CASE WHEN paid_amount_etb > 0 THEN 'PARTIAL' ELSE 'UNPAID' END
             WHERE id = $1`,
            [pay.invoice_id]
          );
        });
        res.json({ ok: true, status: 'REJECTED' });
        return;
      }

      const receiptNo = generateVerificationCode('RCPT');
      await db.withTransaction(async (tx) => {
        const invRes = await tx.query<{
          invoice_number: string;
          gross_amount_etb: string;
          discount_etb: string;
          late_fine_etb: string;
          paid_amount_etb: string;
        }>(`SELECT invoice_number, gross_amount_etb, discount_etb, late_fine_etb, paid_amount_etb FROM student_fee_invoices WHERE id = $1`, [
          pay.invoice_id,
        ]);
        const inv = invRes.rows[0]!;
        const netDue = roundEtb(Number(inv.gross_amount_etb) - Number(inv.discount_etb) + Number(inv.late_fine_etb));
        const newPaid = roundEtb(Number(inv.paid_amount_etb) + Number(pay.amount_etb));
        const nextStatus = newPaid >= netDue - 0.01 ? 'PAID' : 'PARTIAL';

        await tx.query(
          `UPDATE fee_payments SET status = 'CONFIRMED', receipt_number = $1, verified_by = $2, verified_at = NOW() WHERE id = $3`,
          [receiptNo, auth.userId, pay.id]
        );
        await tx.query(`UPDATE student_fee_invoices SET paid_amount_etb = $1, status = $2 WHERE id = $3`, [
          newPaid,
          nextStatus,
          pay.invoice_id,
        ]);

        const accRes = await tx.query<{ id: string }>(
          `SELECT id FROM financial_accounts WHERE school_id = $1 AND category = 'INCOME' ORDER BY budget_code DESC LIMIT 1`,
          [auth.schoolId]
        );
        if (accRes.rows[0]) {
          await tx.query(`UPDATE financial_accounts SET utilized_etb = utilized_etb + $1 WHERE id = $2`, [
            Number(pay.amount_etb),
            accRes.rows[0].id,
          ]);
          await tx.query(
            `INSERT INTO financial_transactions (
               school_id, account_id, tx_code, tx_type, description, amount_etb, tx_date, created_by, approved_by
             ) VALUES ($1, $2, $3, 'INCOME', $4, $5, CURRENT_DATE, $6, $6)`,
            [
              auth.schoolId,
              accRes.rows[0].id,
              receiptNo.slice(0, 28),
              `Verified Family Payment ${receiptNo} (${pay.payment_method} • ${inv.invoice_number})`,
              Number(pay.amount_etb),
              auth.userId,
            ]
          );
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'PARENT_PAYMENT_CONFIRMED',
        resourceType: 'fee_payments',
        resourceId: pay.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { receiptNo },
      });

      res.json({ ok: true, status: 'CONFIRMED', receiptNumber: receiptNo });
    } catch (err) {
      next(err);
    }
  });

  router.get('/payments/:id/receipt.pdf', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const payRes = await db.query<{
        id: string;
        student_id: string;
        student_code: string;
        student_name: string;
        invoice_number: string;
        receipt_number: string | null;
        amount_etb: string;
        payment_method: string;
        external_reference: string;
        status: string;
        paid_at: string;
      }>(
        `SELECT fp.*, s.student_code, s.full_name AS student_name, inv.invoice_number
         FROM fee_payments fp
         JOIN students s ON s.id = fp.student_id
         JOIN student_fee_invoices inv ON inv.id = fp.invoice_id
         WHERE fp.id = $1 AND fp.school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const pay = payRes.rows[0];
      if (!pay) {
        res.status(404).json({ error: 'Payment record not found' });
        return;
      }
      const allowed = await canAccessStudentRecord(db, auth, pay.student_id, req, 'fee receipt');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to download receipt for this student' });
        return;
      }
      if (pay.status !== 'CONFIRMED' || !pay.receipt_number) {
        res.status(409).json({ error: 'Official receipt is generated only after Finance confirms settlement' });
        return;
      }

      const reqLang = resolveRequestLang(req);
      const pdfLabels = getPdfLabels(reqLang);
      const qrPng = await QRCode.toBuffer(
        `AMHSMS|RECEIPT|${pay.receipt_number}|${pay.student_code}|ETB=${pay.amount_etb}`,
        { width: 92, margin: 1 }
      );
      const ts = formatAddisAbabaTimestamp(new Date(), reqLang);

      const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
        const doc = new PDFDocument({ margin: 44, size: 'A5' });
        configureEthiopicPdfDocument(doc);
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.fontSize(13).fillColor('#0f172a').text(pdfLabels.feeReceiptTitle, { align: 'center' });
        doc.fontSize(9).fillColor('#475569').text(`${pdfLabels.receiptNo}: ${pay.receipt_number} | ${pdfLabels.invoiceNo}: ${pay.invoice_number}`, { align: 'center' });
        doc.moveDown(1);
        doc.fontSize(10).fillColor('#0f172a');
        doc.text(`${pdfLabels.studentLabel}: ${pay.student_name} (${pay.student_code})`);
        doc.text(`${pdfLabels.amountPaid}: ${formatEtbCurrency(pay.amount_etb, reqLang)}`);
        doc.text(`${pdfLabels.paymentChannel}: ${pay.payment_method}`);
        doc.text(`${pdfLabels.txReference}: ${pay.external_reference}`);
        doc.text(`${pdfLabels.issuedLabel} (E.C.): ${ts.ethiopian} (${ts.gregorian})`);
        doc.image(qrPng, 310, 120, { width: 85 });
        doc.end();
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${pay.receipt_number}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  // ----------------- ETHIOPIAN PAYROLL (PROCLAMATION 1395/2025 + PENSION) -----------------
  router.get('/payroll', requirePermission('finance.payroll.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const runsRes = await db.query(
        `SELECT * FROM payroll_runs WHERE school_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [req.auth!.schoolId]
      );
      const latestRun = runsRes.rows[0];
      let items: unknown[] = [];
      if (latestRun) {
        const itemsRes = await db.query(
          `SELECT pi.*, ts.employee_code, ts.full_name, ts.staff_category
           FROM payroll_items pi
           JOIN teachers_staff ts ON ts.id = pi.staff_id
           WHERE pi.payroll_run_id = $1
           ORDER BY ts.full_name`,
          [latestRun.id]
        );
        items = itemsRes.rows;
      }
      res.json({ runs: runsRes.rows, latestItems: items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payroll/runs', requirePermission('finance.payroll.manage'), async (req, res, next) => {
    try {
      const parsed = createPayrollRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'ethiopianMonth is required' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const staffRes = await db.query<{
        id: string;
        base_salary_etb: string | null;
        taxable_allowance_etb: string | null;
      }>(
        `SELECT id, COALESCE(base_salary_etb, 12500)::text AS base_salary_etb,
                COALESCE(taxable_allowance_etb, 1500)::text AS taxable_allowance_etb
         FROM teachers_staff WHERE school_id = $1 AND status = 'ACTIVE'`,
        [auth.schoolId]
      );
      if (staffRes.rows.length === 0) {
        res.status(400).json({ error: 'No active staff members found for payroll calculation' });
        return;
      }

      let totGross = 0;
      let totTax = 0;
      let totEmpP = 0;
      let totEmprP = 0;
      let totNet = 0;
      const computedLines = staffRes.rows.map((st) => {
        const line = calculateEthiopianPayrollLine(Number(st.base_salary_etb), Number(st.taxable_allowance_etb));
        totGross += line.grossPayEtb;
        totTax += line.incomeTaxEtb;
        totEmpP += line.empPension7Etb;
        totEmprP += line.employerPension11Etb;
        totNet += line.netPayEtb;
        return { staffId: st.id, line };
      });

      const payrollCode = generateVerificationCode('PAY');
      const runId = await db.withTransaction(async (tx) => {
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO payroll_runs (
             school_id, payroll_code, academic_year, ethiopian_month,
             total_gross_etb, total_income_tax_etb, total_emp_pension_etb,
             total_employer_pension_etb, total_net_etb, status, prepared_by
           ) VALUES ($1, $2, '2018 E.C.', $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [
            auth.schoolId,
            payrollCode,
            parsed.data.ethiopianMonth,
            roundEtb(totGross),
            roundEtb(totTax),
            roundEtb(totEmpP),
            roundEtb(totEmprP),
            roundEtb(totNet),
            parsed.data.submitForDirectorApproval ? 'SUBMITTED' : 'DRAFT',
            auth.userId,
          ]
        );
        const createdRunId = ins.rows[0]!.id;
        for (const item of computedLines) {
          await tx.query(
            `INSERT INTO payroll_items (
               payroll_run_id, staff_id, base_salary_etb, taxable_allowance_etb,
               gross_pay_etb, income_tax_etb, emp_pension_7_etb, employer_pension_11_etb, net_pay_etb
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              createdRunId,
              item.staffId,
              item.line.baseSalaryEtb,
              item.line.taxableAllowanceEtb,
              item.line.grossPayEtb,
              item.line.incomeTaxEtb,
              item.line.empPension7Etb,
              item.line.employerPension11Etb,
              item.line.netPayEtb,
            ]
          );
        }

        if (parsed.data.submitForDirectorApproval) {
          const deptRes = await tx.query<{ id: string }>(
            `SELECT id FROM departments WHERE school_id = $1 AND code = 'FINANCE' LIMIT 1`,
            [auth.schoolId]
          );
          const dirRes = await tx.query<{ id: string }>(
            `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.school_id = $1 AND r.code = 'DIRECTOR' LIMIT 1`,
            [auth.schoolId]
          );
          if (deptRes.rows[0] && dirRes.rows[0]) {
            await tx.query(
              `INSERT INTO approval_requests (
                 school_id, request_code, requester_id, requester_name, department_id,
                 request_type, title, description, amount_etb, linked_entity_type, linked_entity_id,
                 data_classification, current_stage, assigned_reviewer_id, status
               ) VALUES ($1, $2, $3, $4, $5, 'BUDGET', $6, $7, $8, 'payroll_runs', $9, 'RESTRICTED', 'DIRECTOR_FINAL_APPROVAL', $10, 'PENDING')`,
              [
                auth.schoolId,
                `APR-${payrollCode.slice(-8)}`,
                auth.userId,
                auth.fullName,
                deptRes.rows[0].id,
                `Monthly Staff Payroll — ${parsed.data.ethiopianMonth}`,
                `Proclamation 1395/2025 tax & 7%/11% pension computed for ${computedLines.length} active staff members.`,
                roundEtb(totGross),
                createdRunId,
                dirRes.rows[0].id,
              ]
            );
          }
        }
        return createdRunId;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'ETHIOPIAN_PAYROLL_GENERATED',
        resourceType: 'payroll_runs',
        resourceId: runId,
        outcome: 'SUCCESS',
        classification: 'RESTRICTED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { payrollCode, staffCount: computedLines.length, totalGrossEtb: roundEtb(totGross) },
      });

      res.status(201).json({ ok: true, id: runId, payrollCode, staffCount: computedLines.length, totalNetEtb: roundEtb(totNet) });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- STAFF LEAVE WORKFLOWS -----------------
  router.get('/leaves', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      let where = 'WHERE sl.school_id = $1';
      const params: unknown[] = [auth.schoolId];
      if (!auth.permissions.has('staff.leave.manage')) {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (!tch) {
          res.status(403).json({ error: 'Not authorized to inspect staff leave requests' });
          return;
        }
        params.push(tch.id);
        where += ` AND sl.staff_id = $2`;
      }
      const rows = await db.query(
        `SELECT sl.*, ts.employee_code, ts.full_name AS staff_name, d.name AS department_name
         FROM staff_leave_requests sl
         JOIN teachers_staff ts ON ts.id = sl.staff_id
         LEFT JOIN departments d ON d.id = ts.department_id
         ${where}
         ORDER BY sl.created_at DESC LIMIT 60`,
        params
      );
      res.json({ leaves: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/leaves', async (req, res, next) => {
    try {
      const parsed = submitLeaveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff leave request payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      if (!tch) {
        res.status(403).json({ error: 'No linked staff profile found for submitting leave' });
        return;
      }
      const d = parsed.data;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO staff_leave_requests (
           school_id, staff_id, leave_type, start_date, end_date, days_count, reason, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING') RETURNING id`,
        [auth.schoolId, tch.id, d.leaveType, d.startDate, d.endDate, d.daysCount, d.reason]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.post('/leaves/:id/decision', requirePermission('staff.leave.manage'), async (req, res, next) => {
    try {
      const parsed = leaveDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid leave decision' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const upd = await db.query<{ id: string; staff_id: string }>(
        `UPDATE staff_leave_requests
         SET status = $1, reviewed_by = $2, review_note = $3, reviewed_at = NOW()
         WHERE id = $4 AND school_id = $5 RETURNING id, staff_id`,
        [parsed.data.decision, auth.userId, parsed.data.reviewNote, req.params.id, auth.schoolId]
      );
      if (!upd.rows[0]) {
        res.status(404).json({ error: 'Leave request not found' });
        return;
      }
      if (parsed.data.decision === 'APPROVED') {
        await db.query(`UPDATE teachers_staff SET status = 'ON_LEAVE' WHERE id = $1`, [upd.rows[0].staff_id]);
      }
      res.json({ ok: true, status: parsed.data.decision });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
