import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { createInterPortalWorkflow } from '../services/workflowService.js';

const contractSchema = z.object({
  staffId: z.string().uuid(),
  contractType: z.enum(['PERMANENT_MOE', 'CONTRACT', 'PROBATION']),
  baseSalaryEtb: z.number().min(0).max(500000),
  taxableAllowanceEtb: z.number().min(0).max(100000).default(0),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

const appraisalSchema = z.object({
  staffId: z.string().uuid(),
  periodLabel: z.string().trim().min(3).max(60),
  ratingScore: z.number().min(1).max(5),
  cpdHoursCompleted: z.number().int().min(0).max(500),
  strengths: z.string().trim().min(5).max(1000),
  recommendations: z.string().trim().max(1000).optional().default(''),
});

const openShiftSchema = z.object({
  openingCashEtb: z.number().min(0).max(500000),
  notes: z.string().trim().max(400).optional().default(''),
});

const closeShiftSchema = z.object({
  closingCashCountedEtb: z.number().min(0).max(10000000),
  notes: z.string().trim().max(400).optional().default(''),
});

const vendorSchema = z.object({
  name: z.string().trim().min(3).max(160),
  category: z.string().trim().min(2).max(80),
  tinNumber: z.string().trim().max(40).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().email().optional().or(z.literal('')).default(''),
});

const itemSchema = z.object({
  itemCode: z.string().trim().min(3).max(40),
  name: z.string().trim().min(3).max(160),
  category: z.string().trim().min(2).max(80),
  unit: z.string().trim().min(1).max(32),
  quantityOnHand: z.number().int().min(0).max(100000),
  reorderLevel: z.number().int().min(0).max(10000),
  unitCostEtb: z.number().min(0).max(500000),
  location: z.string().trim().min(2).max(120),
});

const storeTxSchema = z.object({
  itemId: z.string().uuid(),
  txType: z.enum(['RECEIVE', 'ISSUE', 'ADJUST']),
  quantity: z.number().int().min(1).max(50000),
  departmentId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(400).optional().default(''),
});

const procurementReqSchema = z.object({
  itemSummary: z.string().trim().min(5).max(200),
  vendorName: z.string().trim().min(3).max(160),
  departmentId: z.string().uuid(),
  estimatedCostEtb: z.number().min(1).max(5000000),
  justification: z.string().trim().min(10).max(1000),
});

const voucherSchema = z.object({
  accountId: z.string().uuid(),
  voucherType: z.enum(['INCOME', 'EXPENSE']),
  payee: z.string().trim().min(3).max(160),
  description: z.string().trim().min(5).max(600),
  amountEtb: z.number().min(1).max(5000000),
  voucherDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export function createHrProcurementCashierRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(['/hr', '/cashier', '/procurement', '/vouchers'], requireSession);

  // ================= 1. HUMAN RESOURCES PORTAL =================
  router.get('/hr/overview', requirePermission('portal.hr.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [staff, contracts, appraisals, leaveTypes, leaveRequests] = await Promise.all([
        db.query(
          `SELECT ts.*, d.name AS department_name
           FROM teachers_staff ts
           JOIN departments d ON d.id = ts.department_id
           WHERE ts.school_id = $1 ORDER BY ts.employee_code`,
          [schoolId]
        ),
        db.query(
          `SELECT sc.*, ts.full_name, ts.employee_code
           FROM staff_contracts sc
           JOIN teachers_staff ts ON ts.id = sc.staff_id
           WHERE sc.school_id = $1 ORDER BY sc.start_date DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT ha.*, ts.full_name AS staff_name, u.full_name AS evaluator_name
           FROM hr_appraisals ha
           JOIN teachers_staff ts ON ts.id = ha.staff_id
           JOIN users u ON u.id = ha.evaluator_user_id
           WHERE ha.school_id = $1 ORDER BY ha.created_at DESC`,
          [schoolId]
        ),
        db.query(`SELECT * FROM leave_types WHERE school_id = $1 ORDER BY code`, [schoolId]),
        db.query(
          `SELECT slr.*, ts.full_name AS staff_name, ts.user_id AS requester_user_id, d.name AS department_name
           FROM staff_leave_requests slr
           JOIN teachers_staff ts ON ts.id = slr.staff_id
           JOIN departments d ON d.id = ts.department_id
           WHERE slr.school_id = $1 ORDER BY slr.created_at DESC`,
          [schoolId]
        ),
      ]);

      res.json({
        staff: staff.rows,
        contracts: contracts.rows,
        appraisals: appraisals.rows,
        leaveTypes: leaveTypes.rows,
        leaveRequests: leaveRequests.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/hr/contracts', requirePermission('hr.records.manage'), async (req, res, next) => {
    try {
      const parsed = contractSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff contract data', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO staff_contracts (
           school_id, staff_id, contract_type, base_salary_etb, taxable_allowance_etb, start_date, end_date
         ) VALUES ($1, $2, $3, $4, $5, $6::date, $7::date) RETURNING *`,
        [
          req.auth!.schoolId,
          d.staffId,
          d.contractType,
          d.baseSalaryEtb,
          d.taxableAllowanceEtb,
          d.startDate,
          d.endDate ?? null,
        ]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'HR_CONTRACT_CREATED',
        resourceType: 'staff_contracts',
        resourceId: String(created.rows[0]!.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.status(201).json({ contract: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/hr/appraisals', requirePermission('hr.records.manage'), async (req, res, next) => {
    try {
      const parsed = appraisalSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid appraisal payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.withTransaction(async (tx) => {
        const resA = await tx.query(
          `INSERT INTO hr_appraisals (
             school_id, staff_id, evaluator_user_id, period_label, rating_score, cpd_hours_completed, strengths, recommendations
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
          [
            req.auth!.schoolId,
            d.staffId,
            req.auth!.userId,
            d.periodLabel,
            d.ratingScore,
            d.cpdHoursCompleted,
            d.strengths,
            d.recommendations,
          ]
        );
        await tx.query(
          `UPDATE teachers_staff
           SET performance_rating = $1, training_hours = training_hours + $2
           WHERE id = $3 AND school_id = $4`,
          [d.ratingScore, d.cpdHoursCompleted, d.staffId, req.auth!.schoolId]
        );
        return resA.rows[0];
      });
      res.status(201).json({ appraisal: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/hr/leaves/:id/decision', requirePermission('staff.leave.manage'), async (req, res, next) => {
    try {
      const schema = z.object({ decision: z.enum(['APPROVED', 'REJECTED']) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid leave decision' });
        return;
      }
      const db = await dbProvider();
      const leaveRes = await db.query<{ id: string; staff_id: string; user_id: string | null }>(
        `SELECT slr.id, slr.staff_id, ts.user_id
         FROM staff_leave_requests slr
         JOIN teachers_staff ts ON ts.id = slr.staff_id
         WHERE slr.id = $1 AND slr.school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!leaveRes.rows[0]) {
        res.status(404).json({ error: 'Leave request not found' });
        return;
      }
      // Separation of duties: cannot approve own leave request
      if (leaveRes.rows[0].user_id && leaveRes.rows[0].user_id === req.auth!.userId) {
        res.status(403).json({ error: 'Separation of duties prohibits approving your own leave request.' });
        return;
      }

      const updated = await db.query(
        `UPDATE staff_leave_requests SET status = $1 WHERE id = $2 AND school_id = $3 RETURNING *`,
        [parsed.data.decision, req.params.id, req.auth!.schoolId]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: `HR_LEAVE_${parsed.data.decision}`,
        resourceType: 'staff_leave_requests',
        resourceId: String(req.params.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.json({ leaveRequest: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 2. CASHIER DESK PORTAL =================
  router.get('/cashier/overview', requirePermission('portal.cashier.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [shifts, pendingProofs, unpaidInvoices, recentReceipts] = await Promise.all([
        db.query(
          `SELECT cs.*, u.full_name AS cashier_name
           FROM cashier_shifts cs JOIN users u ON u.id = cs.cashier_user_id
           WHERE cs.school_id = $1 ORDER BY cs.opened_at DESC LIMIT 15`,
          [schoolId]
        ),
        db.query(
          `SELECT fp.*, st.full_name AS student_name, st.student_code, inv.invoice_number
           FROM fee_payments fp
           JOIN students st ON st.id = fp.student_id
           JOIN student_fee_invoices inv ON inv.id = fp.invoice_id
           WHERE fp.school_id = $1 AND fp.status = 'PENDING_VERIFICATION'
           ORDER BY fp.paid_at DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT inv.*, st.full_name AS student_name, st.student_code, fs.title AS fee_title
           FROM student_fee_invoices inv
           JOIN students st ON st.id = inv.student_id
           LEFT JOIN fee_structures fs ON fs.id = inv.fee_structure_id
           WHERE inv.school_id = $1 AND inv.status IN ('UNPAID', 'PARTIAL', 'PENDING_VERIFICATION', 'OVERDUE')
           ORDER BY inv.due_date ASC LIMIT 40`,
          [schoolId]
        ),
        db.query(
          `SELECT fp.*, st.full_name AS student_name, st.student_code, inv.invoice_number
           FROM fee_payments fp
           JOIN students st ON st.id = fp.student_id
           JOIN student_fee_invoices inv ON inv.id = fp.invoice_id
           WHERE fp.school_id = $1 AND fp.status = 'CONFIRMED'
           ORDER BY fp.paid_at DESC LIMIT 25`,
          [schoolId]
        ),
      ]);

      res.json({
        shifts: shifts.rows,
        pendingProofs: pendingProofs.rows,
        unpaidInvoices: unpaidInvoices.rows,
        recentReceipts: recentReceipts.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cashier/shifts/open', requirePermission('cashier.shift.manage'), async (req, res, next) => {
    try {
      const parsed = openShiftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid opening cash count' });
        return;
      }
      const db = await dbProvider();
      const existingOpen = await db.query(
        `SELECT id FROM cashier_shifts WHERE school_id = $1 AND cashier_user_id = $2 AND status = 'OPEN'`,
        [req.auth!.schoolId, req.auth!.userId]
      );
      if (existingOpen.rows[0]) {
        res.status(409).json({ error: 'You already have an open cashier drawer shift.' });
        return;
      }
      const code = `CSH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const shift = await db.query(
        `INSERT INTO cashier_shifts (school_id, cashier_user_id, shift_code, opening_cash_etb, notes)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [req.auth!.schoolId, req.auth!.userId, code, parsed.data.openingCashEtb, parsed.data.notes]
      );
      res.status(201).json({ shift: shift.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cashier/shifts/:id/close', requirePermission('cashier.shift.manage'), async (req, res, next) => {
    try {
      const parsed = closeShiftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid closing cash amount' });
        return;
      }
      const db = await dbProvider();
      const shiftRes = await db.query<{
        id: string;
        shift_code: string;
        cashier_user_id: string;
        opening_cash_etb: string;
        opened_at: string;
        status: string;
      }>(
        `SELECT * FROM cashier_shifts WHERE id = $1 AND school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      const shift = shiftRes.rows[0];
      if (!shift || shift.status !== 'OPEN') {
        res.status(404).json({ error: 'Open cashier shift not found' });
        return;
      }
      if (shift.cashier_user_id !== req.auth!.userId && req.auth!.roleCode !== 'FINANCE_OFFICER') {
        res.status(403).json({ error: 'Cannot close another cashier shift' });
        return;
      }

      const totals = await db.query<{ cash_sum: string; bank_sum: string }>(
        `SELECT
           COALESCE(SUM(amount_etb) FILTER (WHERE payment_method = 'CASH'), 0)::text AS cash_sum,
           COALESCE(SUM(amount_etb) FILTER (WHERE payment_method <> 'CASH'), 0)::text AS bank_sum
         FROM fee_payments
         WHERE school_id = $1 AND status = 'CONFIRMED' AND paid_at >= $2::timestamptz`,
        [req.auth!.schoolId, shift.opened_at]
      );
      const cashSum = Number(totals.rows[0]?.cash_sum ?? 0);
      const bankSum = Number(totals.rows[0]?.bank_sum ?? 0);
      const expectedCash = Number(shift.opening_cash_etb) + cashSum;
      const variance = Math.round((parsed.data.closingCashCountedEtb - expectedCash) * 100) / 100;

      const updated = await db.query(
        `UPDATE cashier_shifts
         SET closed_at = NOW(),
             collected_cash_etb = $1,
             collected_bank_etb = $2,
             closing_cash_counted_etb = $3,
             variance_etb = $4,
             status = 'CLOSED_PENDING_FINANCE',
             notes = CASE WHEN $5 <> '' THEN $5 ELSE notes END
         WHERE id = $6 RETURNING *`,
        [cashSum, bankSum, parsed.data.closingCashCountedEtb, variance, parsed.data.notes, shift.id]
      );

      if (req.auth!.roleCode === 'CASHIER') {
        await createInterPortalWorkflow(db, {
          schoolId: req.auth!.schoolId,
          workflowType: 'CASHIER_TO_FINANCE',
          senderUserId: req.auth!.userId,
          senderUsername: req.auth!.username,
          senderRole: req.auth!.roleCode,
          title: `Daily Shift Close ${shift.shift_code} (${expectedCash.toFixed(2)} ETB expected cash)`,
          summary: `Cashier collected ${cashSum.toFixed(2)} ETB cash and ${bankSum.toFixed(2)} ETB bank/mobile. Counted: ${parsed.data.closingCashCountedEtb.toFixed(2)} ETB (variance ${variance.toFixed(2)} ETB).`,
          payload: { shiftId: shift.id, variance, cashSum, bankSum },
          ipAddress: getClientMeta(req).ipAddress,
          userAgent: getClientMeta(req).userAgent,
        });
      }

      res.json({ shift: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 3. PROCUREMENT & STORE PORTAL =================
  router.get('/procurement/overview', requirePermission('portal.procurement.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [vendors, items, transactions, requests, departments] = await Promise.all([
        db.query(`SELECT * FROM vendors WHERE school_id = $1 ORDER BY name`, [schoolId]),
        db.query(`SELECT * FROM inventory_items WHERE school_id = $1 ORDER BY item_code`, [schoolId]),
        db.query(
          `SELECT st.*, ii.name AS item_name, ii.item_code, d.name AS department_name, u.full_name AS performed_by_name
           FROM store_transactions st
           JOIN inventory_items ii ON ii.id = st.item_id
           LEFT JOIN departments d ON d.id = st.department_id
           JOIN users u ON u.id = st.performed_by
           WHERE st.school_id = $1 ORDER BY st.created_at DESC LIMIT 30`,
          [schoolId]
        ),
        db.query(
          `SELECT pr.*, d.name AS department_name
           FROM procurement_requests pr
           JOIN departments d ON d.id = pr.department_id
           WHERE pr.school_id = $1 ORDER BY pr.created_at DESC`,
          [schoolId]
        ),
        db.query(`SELECT id, name FROM departments WHERE school_id = $1 ORDER BY name`, [schoolId]),
      ]);
      res.json({
        vendors: vendors.rows,
        inventoryItems: items.rows,
        storeTransactions: transactions.rows,
        procurementRequests: requests.rows,
        departments: departments.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/procurement/vendors', requirePermission('procurement.manage'), async (req, res, next) => {
    try {
      const parsed = vendorSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid vendor profile' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `VEND-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO vendors (school_id, vendor_code, name, category, tin_number, phone, email)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.auth!.schoolId, code, d.name, d.category, d.tinNumber, d.phone, d.email]
      );
      res.status(201).json({ vendor: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/procurement/items', requirePermission('procurement.manage'), async (req, res, next) => {
    try {
      const parsed = itemSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid inventory item specification' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO inventory_items (school_id, item_code, name, category, unit, quantity_on_hand, reorder_level, unit_cost_etb, location)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [
          req.auth!.schoolId,
          d.itemCode.toUpperCase(),
          d.name,
          d.category,
          d.unit,
          d.quantityOnHand,
          d.reorderLevel,
          d.unitCostEtb,
          d.location,
        ]
      );
      res.status(201).json({ item: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/procurement/store-transactions', requirePermission('procurement.manage'), async (req, res, next) => {
    try {
      const parsed = storeTxSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid store transaction payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const result = await db.withTransaction(async (tx) => {
        const itemRes = await tx.query<{ id: string; quantity_on_hand: number; name: string }>(
          `SELECT id, quantity_on_hand, name FROM inventory_items WHERE id = $1 AND school_id = $2`,
          [d.itemId, req.auth!.schoolId]
        );
        const item = itemRes.rows[0];
        if (!item) return { error: 'NOT_FOUND' as const };

        const newQty =
          d.txType === 'RECEIVE'
            ? item.quantity_on_hand + d.quantity
            : d.txType === 'ISSUE'
              ? item.quantity_on_hand - d.quantity
              : d.quantity;

        if (newQty < 0) {
          return { error: 'INSUFFICIENT_STOCK' as const, available: item.quantity_on_hand };
        }

        await tx.query(
          `UPDATE inventory_items SET quantity_on_hand = $1, updated_at = NOW() WHERE id = $2`,
          [newQty, item.id]
        );
        const refCode = `STX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const inserted = await tx.query(
          `INSERT INTO store_transactions (school_id, item_id, tx_type, quantity, department_id, reference_code, performed_by, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
          [
            req.auth!.schoolId,
            item.id,
            d.txType,
            d.quantity,
            d.departmentId ?? null,
            refCode,
            req.auth!.userId,
            d.notes,
          ]
        );
        return { error: null, transaction: inserted.rows[0], newQuantity: newQty };
      });

      if (result.error === 'NOT_FOUND') {
        res.status(404).json({ error: 'Inventory item not found' });
        return;
      }
      if (result.error === 'INSUFFICIENT_STOCK') {
        res.status(409).json({
          error: `Insufficient stock in store (available: ${result.available}).`,
          code: 'INSUFFICIENT_STOCK',
        });
        return;
      }

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/procurement/requests', requirePermission('procurement.manage'), async (req, res, next) => {
    try {
      const parsed = procurementReqSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid procurement request details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const created = await db.withTransaction(async (tx) => {
        const pr = await tx.query<{ id: string }>(
          `INSERT INTO procurement_requests (school_id, department_id, item_summary, vendor_name, estimated_cost_etb, status, requested_by)
           VALUES ($1, $2, $3, $4, $5, 'PENDING', $6) RETURNING *`,
          [req.auth!.schoolId, d.departmentId, d.itemSummary, d.vendorName, d.estimatedCostEtb, req.auth!.userId]
        );
        const aprCode = `APR-PR-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await tx.query(
          `INSERT INTO approval_requests (
             school_id, request_code, request_type, title, description, department_id,
             requester_id, requester_name, amount_etb, data_classification, status
           ) VALUES ($1, $2, 'PROCUREMENT', $3, $4, $5, $6, $7, $8, 'RESTRICTED', 'PENDING')`,
          [
            req.auth!.schoolId,
            aprCode,
            `Procurement: ${d.itemSummary} (${d.vendorName})`,
            d.justification,
            d.departmentId,
            req.auth!.userId,
            req.auth!.fullName,
            d.estimatedCostEtb,
          ]
        );
        return pr.rows[0];
      });

      res.status(201).json({ procurementRequest: created });
    } catch (err) {
      next(err);
    }
  });

  // ================= 4. FINANCE VOUCHERS & DIRECTOR SUMMARY ESCALATION =================
  router.get('/vouchers', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [vouchers, accounts] = await Promise.all([
        db.query(
          `SELECT bv.*, fa.budget_code, fa.subcategory, u.full_name AS created_by_name
           FROM budget_vouchers bv
           JOIN financial_accounts fa ON fa.id = bv.account_id
           JOIN users u ON u.id = bv.created_by
           WHERE bv.school_id = $1 ORDER BY bv.voucher_date DESC, bv.created_at DESC LIMIT 40`,
          [req.auth!.schoolId]
        ),
        db.query(`SELECT id, budget_code, category, subcategory FROM financial_accounts WHERE school_id = $1 ORDER BY budget_code`, [req.auth!.schoolId]),
      ]);
      res.json({ vouchers: vouchers.rows, accounts: accounts.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vouchers', requirePermission('finance.fees.manage'), async (req, res, next) => {
    try {
      const parsed = voucherSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid budget voucher details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const vCode = `VCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const created = await db.withTransaction(async (tx) => {
        const resV = await tx.query(
          `INSERT INTO budget_vouchers (
             school_id, voucher_code, account_id, voucher_type, payee, description, amount_etb, voucher_date, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9) RETURNING *`,
          [
            req.auth!.schoolId,
            vCode,
            d.accountId,
            d.voucherType,
            d.payee,
            d.description,
            d.amountEtb,
            d.voucherDate,
            req.auth!.userId,
          ]
        );
        await tx.query(
          `INSERT INTO financial_transactions (school_id, account_id, tx_code, tx_type, description, amount_etb, tx_date, approval_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7::date, 'APPROVED')`,
          [
            req.auth!.schoolId,
            d.accountId,
            vCode,
            d.voucherType === 'INCOME' ? 'INCOME' : 'EXPENDITURE',
            `${d.payee}: ${d.description}`,
            d.amountEtb,
            d.voucherDate,
          ]
        );
        await tx.query(
          `UPDATE financial_accounts SET utilized_etb = utilized_etb + $1 WHERE id = $2`,
          [d.amountEtb, d.accountId]
        );
        return resV.rows[0];
      });

      res.status(201).json({ voucher: created });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
