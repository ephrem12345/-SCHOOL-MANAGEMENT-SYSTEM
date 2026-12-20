import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { canAccessStudentRecord, resolveStudentProfile } from '../security/portalAccess.js';
import { appendAuditLog } from '../services/auditService.js';

const labEquipSchema = z.object({
  labName: z.enum(['PHYSICS_LAB', 'CHEMISTRY_LAB', 'BIOLOGY_LAB']),
  assetCode: z.string().trim().min(3).max(40),
  itemName: z.string().trim().min(3).max(160),
  itemType: z.enum(['EQUIPMENT', 'CHEMICAL']),
  quantity: z.number().int().min(0).max(50000),
  minThreshold: z.number().int().min(0).max(5000),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  hazardClass: z.string().trim().max(40).default('LOW'),
});

const labBookingSchema = z.object({
  labName: z.enum(['PHYSICS_LAB', 'CHEMISTRY_LAB', 'BIOLOGY_LAB']),
  sectionId: z.string().uuid(),
  teacherId: z.string().uuid(),
  bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodNumber: z.number().int().min(1).max(8),
  topic: z.string().trim().min(4).max(200),
});

const labIncidentSchema = z.object({
  labName: z.string().trim().min(3).max(60),
  severity: z.enum(['MINOR', 'MODERATE', 'HIGH']),
  description: z.string().trim().min(10).max(1000),
  actionTaken: z.string().trim().min(5).max(1000),
});

const ictTicketSchema = z.object({
  assetId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(5).max(180),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
});

const clubCreateSchema = z.object({
  name: z.string().trim().min(4).max(160),
  category: z.enum(['SPORTS', 'STEM', 'DEBATE', 'ARTS', 'CIVICS', 'ENVIRONMENT']),
  advisorTeacherId: z.string().uuid().optional().nullable(),
  meetingDay: z.string().trim().min(2).max(16),
  meetingTime: z.string().trim().min(3).max(40),
  roomLocation: z.string().trim().min(2).max(80),
  maxMembers: z.number().int().min(5).max(200),
});

const vehicleSchema = z.object({
  plateNumber: z.string().trim().min(4).max(40),
  model: z.string().trim().min(3).max(120),
  capacity: z.number().int().min(4).max(90),
  driverName: z.string().trim().min(3).max(160),
  driverPhone: z.string().trim().min(6).max(40),
  inspectionExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const routeSchema = z.object({
  routeName: z.string().trim().min(4).max(160),
  stops: z.array(z.string().trim().min(2)).min(2).max(20),
  departureTime: z.string().trim().min(3).max(24),
  vehicleId: z.string().uuid().optional().nullable(),
});

const visitorCheckInSchema = z.object({
  visitorName: z.string().trim().min(3).max(160),
  idReference: z.string().trim().max(60).optional().default(''),
  purpose: z.string().trim().min(4).max(200),
  hostName: z.string().trim().min(3).max(160),
  badgeNumber: z.string().trim().min(2).max(32),
});

const maintenanceSchema = z.object({
  buildingArea: z.string().trim().min(3).max(120),
  issueSummary: z.string().trim().min(5).max(1000),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  estimatedCostEtb: z.number().min(0).max(5000000).default(0),
});

export function createCampusOperationsRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(
    ['/library/reservations', '/laboratory', '/ict', '/clubs', '/transport', '/facilities'],
    requireSession
  );

  // ================= 1. LIBRARY BORROW QUEUE EXTENSION =================
  router.get('/library/reservations', requirePermission('library.borrow_view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const isManager = req.auth!.permissions.has('library.manage');
      const cond = isManager ? 'lr.school_id = $1' : 'lr.school_id = $1 AND lr.user_id = $2';
      const params = isManager ? [req.auth!.schoolId] : [req.auth!.schoolId, req.auth!.userId];
      const rows = await db.query(
        `SELECT lr.*, lb.title AS book_title, lb.isbn, lb.available_copies, u.full_name AS requester_name
         FROM library_reservations lr
         JOIN library_books lb ON lb.id = lr.book_id
         JOIN users u ON u.id = lr.user_id
         WHERE ${cond}
         ORDER BY lr.requested_at DESC LIMIT 40`,
        params
      );
      res.json({ reservations: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/library/reservations', requirePermission('library.borrow_view'), async (req, res, next) => {
    try {
      const schema = z.object({ bookId: z.string().uuid() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid bookId required' });
        return;
      }
      const db = await dbProvider();
      const stu = await resolveStudentProfile(db, req.auth!.schoolId, req.auth!.userId);
      const created = await db.query(
        `INSERT INTO library_reservations (school_id, book_id, user_id, student_id)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [req.auth!.schoolId, parsed.data.bookId, req.auth!.userId, stu?.id ?? null]
      );
      res.status(201).json({ reservation: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/library/reservations/:id', requirePermission('library.manage'), async (req, res, next) => {
    try {
      const schema = z.object({ status: z.enum(['FULFILLED', 'CANCELLED']) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid reservation status' });
        return;
      }
      const db = await dbProvider();
      const updated = await db.query(
        `UPDATE library_reservations SET status = $1 WHERE id = $2 AND school_id = $3 RETURNING *`,
        [parsed.data.status, req.params.id, req.auth!.schoolId]
      );
      res.json({ reservation: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 2. SCIENCE LABORATORY PORTAL =================
  router.get('/laboratory/overview', requirePermission('portal.laboratory.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [equipment, bookings, incidents, sections, teachers] = await Promise.all([
        db.query(`SELECT * FROM lab_equipment WHERE school_id = $1 ORDER BY lab_name, asset_code`, [schoolId]),
        db.query(
          `SELECT lb.*, sec.name AS section_name, ts.full_name AS teacher_name
           FROM lab_bookings lb
           JOIN sections sec ON sec.id = lb.section_id
           JOIN teachers_staff ts ON ts.id = lb.teacher_id
           WHERE lb.school_id = $1 ORDER BY lb.booking_date DESC, lb.period_number ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT li.*, u.full_name AS reporter_name
           FROM lab_incidents li JOIN users u ON u.id = li.reported_by
           WHERE li.school_id = $1 ORDER BY li.created_at DESC LIMIT 20`,
          [schoolId]
        ),
        db.query(`SELECT id, name FROM sections WHERE school_id = $1 ORDER BY name`, [schoolId]),
        db.query(`SELECT id, full_name FROM teachers_staff WHERE school_id = $1 AND staff_category = 'TEACHER' ORDER BY full_name`, [schoolId]),
      ]);
      res.json({
        equipment: equipment.rows,
        bookings: bookings.rows,
        incidents: incidents.rows,
        sections: sections.rows,
        teachers: teachers.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/laboratory/equipment', requirePermission('laboratory.manage'), async (req, res, next) => {
    try {
      const parsed = labEquipSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid lab equipment item' });
        return;
      }
      const d = parsed.data;
      const status = d.quantity <= d.minThreshold ? 'LOW_STOCK' : 'OPERATIONAL';
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO lab_equipment (
           school_id, lab_name, asset_code, item_name, item_type, quantity, min_threshold, expiry_date, hazard_class, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10) RETURNING *`,
        [
          req.auth!.schoolId,
          d.labName,
          d.assetCode.toUpperCase(),
          d.itemName,
          d.itemType,
          d.quantity,
          d.minThreshold,
          d.expiryDate ?? null,
          d.hazardClass,
          status,
        ]
      );
      res.status(201).json({ equipment: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/laboratory/bookings', requirePermission('laboratory.manage'), async (req, res, next) => {
    try {
      const parsed = labBookingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid lab practical booking payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const conflict = await db.query(
        `SELECT id FROM lab_bookings
         WHERE school_id = $1 AND lab_name = $2 AND booking_date = $3::date AND period_number = $4 AND status <> 'CANCELLED'`,
        [req.auth!.schoolId, d.labName, d.bookingDate, d.periodNumber]
      );
      if (conflict.rows[0]) {
        res.status(409).json({ error: 'Lab room is already reserved for this date and period.' });
        return;
      }
      const created = await db.query(
        `INSERT INTO lab_bookings (school_id, lab_name, section_id, teacher_id, booking_date, period_number, topic)
         VALUES ($1, $2, $3, $4, $5::date, $6, $7) RETURNING *`,
        [req.auth!.schoolId, d.labName, d.sectionId, d.teacherId, d.bookingDate, d.periodNumber, d.topic]
      );
      res.status(201).json({ booking: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/laboratory/incidents', requirePermission('laboratory.manage'), async (req, res, next) => {
    try {
      const parsed = labIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid safety incident payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO lab_incidents (school_id, lab_name, severity, description, action_taken, reported_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.auth!.schoolId, d.labName, d.severity, d.description, d.actionTaken, req.auth!.userId]
      );
      res.status(201).json({ incident: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 3. ICT & COMPUTER LABORATORY PORTAL =================
  router.get('/ict/overview', requirePermission('portal.ict.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [assets, tickets] = await Promise.all([
        db.query(`SELECT * FROM ict_assets WHERE school_id = $1 ORDER BY room_name, asset_tag`, [schoolId]),
        db.query(
          `SELECT it.*, u.full_name AS requester_name, ia.asset_tag
           FROM ict_tickets it
           JOIN users u ON u.id = it.requester_user_id
           LEFT JOIN ict_assets ia ON ia.id = it.asset_id
           WHERE it.school_id = $1 ORDER BY it.created_at DESC`,
          [schoolId]
        ),
      ]);
      res.json({ assets: assets.rows, tickets: tickets.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ict/tickets', async (req, res, next) => {
    try {
      // Any authenticated staff/teacher/ICT user can report an ICT support ticket
      const parsed = ictTicketSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ICT ticket payload' });
        return;
      }
      const db = await dbProvider();
      const code = `ICT-TK-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO ict_tickets (school_id, ticket_code, requester_user_id, asset_id, title, priority)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.auth!.schoolId, code, req.auth!.userId, parsed.data.assetId ?? null, parsed.data.title, parsed.data.priority]
      );
      res.status(201).json({ ticket: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/ict/tickets/:id', requirePermission('ict.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
        resolution: z.string().trim().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ICT ticket update' });
        return;
      }
      const db = await dbProvider();
      const updated = await db.query(
        `UPDATE ict_tickets
         SET status = $1, resolution = COALESCE($2, resolution), assigned_to = $3, updated_at = NOW()
         WHERE id = $4 AND school_id = $5 RETURNING *`,
        [parsed.data.status, parsed.data.resolution ?? null, req.auth!.userId, req.params.id, req.auth!.schoolId]
      );
      res.json({ ticket: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 4. SPORTS & CO-CURRICULAR CLUBS PORTAL =================
  router.get('/clubs/overview', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const clubs = await db.query(
        `SELECT c.*, ts.full_name AS advisor_name,
                (SELECT COUNT(*)::int FROM club_memberships cm WHERE cm.club_id = c.id AND cm.status = 'ACTIVE') AS active_members
         FROM clubs_activities c
         LEFT JOIN teachers_staff ts ON ts.id = c.advisor_teacher_id
         WHERE c.school_id = $1 ORDER BY c.category, c.name`,
        [schoolId]
      );

      let myMemberships: unknown[] = [];
      const stu = await resolveStudentProfile(db, schoolId, req.auth!.userId);
      if (stu) {
        const mm = await db.query(
          `SELECT cm.*, c.name AS club_name, c.category, c.meeting_day, c.meeting_time
           FROM club_memberships cm JOIN clubs_activities c ON c.id = cm.club_id
           WHERE cm.student_id = $1 AND cm.status = 'ACTIVE'`,
          [stu.id]
        );
        myMemberships = mm.rows;
      }

      const teachers = await db.query(
        `SELECT id, full_name FROM teachers_staff WHERE school_id = $1 AND staff_category = 'TEACHER' ORDER BY full_name`,
        [schoolId]
      );

      res.json({ clubs: clubs.rows, myMemberships, teachers: teachers.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/clubs', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const parsed = clubCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid club specification' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `CLUB-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO clubs_activities (
           school_id, code, name, category, advisor_teacher_id, meeting_day, meeting_time, room_location, max_members
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [
          req.auth!.schoolId,
          code,
          d.name,
          d.category,
          d.advisorTeacherId ?? null,
          d.meetingDay,
          d.meetingTime,
          d.roomLocation,
          d.maxMembers,
        ]
      );
      res.status(201).json({ club: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/clubs/:id/join', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const bodyStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId : '';
      let targetStudentId = bodyStudentId;

      if (auth.roleCode === 'STUDENT') {
        const selfStu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        if (!selfStu) {
          res.status(404).json({ error: 'Student profile missing' });
          return;
        }
        targetStudentId = selfStu.id;
      } else if (!targetStudentId || !auth.permissions.has('clubs.manage')) {
        res.status(403).json({ error: 'Not authorized to enroll students into clubs' });
        return;
      }

      const clubRes = await db.query<{ id: string; max_members: number }>(
        `SELECT id, max_members FROM clubs_activities WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const club = clubRes.rows[0];
      if (!club) {
        res.status(404).json({ error: 'Club not found' });
        return;
      }
      const cntRes = await db.query<{ c: number }>(
        `SELECT COUNT(*)::int AS c FROM club_memberships WHERE club_id = $1 AND status = 'ACTIVE'`,
        [club.id]
      );
      if ((cntRes.rows[0]?.c ?? 0) >= club.max_members) {
        res.status(409).json({ error: 'Club capacity reached.' });
        return;
      }

      const joined = await db.query(
        `INSERT INTO club_memberships (club_id, student_id, status)
         VALUES ($1, $2, 'ACTIVE')
         ON CONFLICT (club_id, student_id) DO UPDATE SET status = 'ACTIVE'
         RETURNING *`,
        [club.id, targetStudentId]
      );
      res.status(201).json({ membership: joined.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 5. TRANSPORT FLEET & ROUTES PORTAL =================
  router.get('/transport/overview', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const canManageOrViewAll =
        auth.permissions.has('portal.transport.view') || auth.permissions.has('transport.view');

      if (!canManageOrViewAll) {
        // Parent or student can inspect routes + their own assigned route
        const requestedStuId = typeof req.query.studentId === 'string' ? req.query.studentId : '';
        let targetStuId = '';
        if (auth.roleCode === 'STUDENT') {
          targetStuId = (await resolveStudentProfile(db, auth.schoolId, auth.userId))?.id ?? '';
        } else if (auth.roleCode === 'PARENT' && requestedStuId) {
          const ok = await canAccessStudentRecord(db, auth, requestedStuId, req, 'transport route');
          if (!ok) {
            res.status(403).json({ error: 'Forbidden transport lookup for unlinked child' });
            return;
          }
          targetStuId = requestedStuId;
        }
        const myAssignments = targetStuId
          ? (
              await db.query(
                `SELECT ta.*, tr.route_code, tr.route_name, tr.departure_time, tv.plate_number
                 FROM transport_assignments ta
                 JOIN transport_routes tr ON tr.id = ta.route_id
                 LEFT JOIN transport_vehicles tv ON tv.id = tr.vehicle_id
                 WHERE ta.student_id = $1 AND ta.status = 'ACTIVE'`,
                [targetStuId]
              )
            ).rows
          : [];
        res.json({ myAssignments });
        return;
      }

      const [vehicles, routes, assignments] = await Promise.all([
        db.query(`SELECT * FROM transport_vehicles WHERE school_id = $1 ORDER BY plate_number`, [auth.schoolId]),
        db.query(
          `SELECT tr.*, tv.plate_number, tv.capacity, tv.driver_name,
                  (SELECT COUNT(*)::int FROM transport_assignments ta WHERE ta.route_id = tr.id AND ta.status = 'ACTIVE') AS assigned_count
           FROM transport_routes tr
           LEFT JOIN transport_vehicles tv ON tv.id = tr.vehicle_id
           WHERE tr.school_id = $1 ORDER BY tr.route_code`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT ta.*, tr.route_code, tr.route_name, st.full_name AS student_name, st.student_code, ts.full_name AS staff_name
           FROM transport_assignments ta
           JOIN transport_routes tr ON tr.id = ta.route_id
           LEFT JOIN students st ON st.id = ta.student_id
           LEFT JOIN teachers_staff ts ON ts.id = ta.staff_id
           WHERE ta.school_id = $1 ORDER BY ta.created_at DESC LIMIT 40`,
          [auth.schoolId]
        ),
      ]);
      res.json({ vehicles: vehicles.rows, routes: routes.rows, assignments: assignments.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/transport/vehicles', requirePermission('transport.manage'), async (req, res, next) => {
    try {
      const parsed = vehicleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid vehicle details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO transport_vehicles (school_id, plate_number, model, capacity, driver_name, driver_phone, inspection_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::date) RETURNING *`,
        [req.auth!.schoolId, d.plateNumber.toUpperCase(), d.model, d.capacity, d.driverName, d.driverPhone, d.inspectionExpiresAt]
      );
      res.status(201).json({ vehicle: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/transport/routes', requirePermission('transport.manage'), async (req, res, next) => {
    try {
      const parsed = routeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid route payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `RTE-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO transport_routes (school_id, route_code, route_name, stops_json, departure_time, vehicle_id)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *`,
        [req.auth!.schoolId, code, d.routeName, JSON.stringify(d.stops), d.departureTime, d.vehicleId ?? null]
      );
      res.status(201).json({ route: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/transport/assignments', requirePermission('transport.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        routeId: z.string().uuid(),
        riderType: z.enum(['STUDENT', 'STAFF']),
        studentId: z.string().uuid().optional().nullable(),
        staffId: z.string().uuid().optional().nullable(),
        stopName: z.string().trim().min(2).max(120),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid transport assignment' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const routeCheck = await db.query<{ capacity: number | null; assigned: number }>(
        `SELECT tv.capacity,
                (SELECT COUNT(*)::int FROM transport_assignments ta WHERE ta.route_id = tr.id AND ta.status = 'ACTIVE') AS assigned
         FROM transport_routes tr
         LEFT JOIN transport_vehicles tv ON tv.id = tr.vehicle_id
         WHERE tr.id = $1 AND tr.school_id = $2`,
        [d.routeId, req.auth!.schoolId]
      );
      const rc = routeCheck.rows[0];
      if (!rc) {
        res.status(404).json({ error: 'Route not found' });
        return;
      }
      if (rc.capacity !== null && rc.assigned >= rc.capacity) {
        res.status(409).json({ error: 'Assigned vehicle capacity reached for this route.' });
        return;
      }

      const created = await db.query(
        `INSERT INTO transport_assignments (school_id, route_id, rider_type, student_id, staff_id, stop_name)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.auth!.schoolId, d.routeId, d.riderType, d.studentId ?? null, d.staffId ?? null, d.stopName]
      );
      res.status(201).json({ assignment: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 6. CAMPUS SECURITY & FACILITIES PORTAL =================
  router.get('/facilities/overview', requirePermission('portal.facilities.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [visitors, maintenance] = await Promise.all([
        db.query(`SELECT * FROM facility_visitor_logs WHERE school_id = $1 ORDER BY checked_in_at DESC LIMIT 40`, [schoolId]),
        db.query(`SELECT * FROM facility_maintenance_tickets WHERE school_id = $1 ORDER BY created_at DESC LIMIT 40`, [schoolId]),
      ]);
      res.json({ visitors: visitors.rows, maintenanceTickets: maintenance.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/facilities/visitors/check-in', requirePermission('facilities.manage'), async (req, res, next) => {
    try {
      const parsed = visitorCheckInSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid visitor check-in details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const created = await db.query(
        `INSERT INTO facility_visitor_logs (school_id, visitor_name, id_reference, purpose, host_name, badge_number, logged_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.auth!.schoolId, d.visitorName, d.idReference, d.purpose, d.hostName, d.badgeNumber, req.auth!.userId]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'FACILITY_VISITOR_CHECKED_IN',
        resourceType: 'facility_visitor_logs',
        resourceId: String(created.rows[0]!.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.status(201).json({ visitor: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/facilities/visitors/:id/check-out', requirePermission('facilities.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const updated = await db.query(
        `UPDATE facility_visitor_logs SET checked_out_at = NOW()
         WHERE id = $1 AND school_id = $2 AND checked_out_at IS NULL RETURNING *`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!updated.rows[0]) {
        res.status(404).json({ error: 'Open visitor badge record not found' });
        return;
      }
      res.json({ visitor: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/facilities/maintenance', requirePermission('facilities.manage'), async (req, res, next) => {
    try {
      const parsed = maintenanceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid maintenance ticket payload' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `FAC-MT-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO facility_maintenance_tickets (
           school_id, ticket_code, building_area, issue_summary, priority, estimated_cost_etb, reported_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.auth!.schoolId, code, d.buildingArea, d.issueSummary, d.priority, d.estimatedCostEtb, req.auth!.userId]
      );
      res.status(201).json({ ticket: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
