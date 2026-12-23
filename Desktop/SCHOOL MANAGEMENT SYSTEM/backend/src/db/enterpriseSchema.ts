import { type DbClient } from './connection.js';

export const ENTERPRISE_MIGRATION_ID = '002_enterprise_26_portals';

export const ENTERPRISE_TABLES_IN_DROP_ORDER = [
  'counseling_sessions',
  'health_clinic_visits',
  'student_medical_profiles',
  'student_accommodations',
  'discipline_incidents',
  'qa_corrective_actions',
  'qa_inspections',
  'facility_maintenance_tickets',
  'facility_visitor_logs',
  'transport_assignments',
  'transport_routes',
  'transport_vehicles',
  'club_memberships',
  'clubs_activities',
  'ict_tickets',
  'ict_assets',
  'lab_incidents',
  'lab_bookings',
  'lab_equipment',
  'library_reservations',
  'store_transactions',
  'inventory_items',
  'vendors',
  'budget_vouchers',
  'cashier_shifts',
  'hr_appraisals',
  'staff_contracts',
  'leave_types',
  'alumni_records',
  'staff_attendance_records',
  'absent_reasons',
  'exam_room_allocations',
  'staff_substitutions',
  'lesson_plans',
  'governance_meetings',
  'inter_portal_workflows',
  'stored_files',
  'custom_field_values',
  'custom_fields',
  'user_profiles',
  'contact_inquiries',
  'moe_grade_scales',
  'system_settings',
] as const;

export async function runEnterpriseMigrations(db: DbClient): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id VARCHAR(80) PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 1. SYSTEM SETTINGS, GRADE SCALES, PROFILES, CUSTOM FIELDS & FILES
    CREATE TABLE IF NOT EXISTS system_settings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      setting_key VARCHAR(80) NOT NULL,
      setting_value TEXT NOT NULL,
      category VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
      is_public BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, setting_key)
    );

    CREATE TABLE IF NOT EXISTS moe_grade_scales (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      letter_grade VARCHAR(8) NOT NULL,
      min_score NUMERIC(5,2) NOT NULL CHECK (min_score >= 0 AND min_score <= 100),
      max_score NUMERIC(5,2) NOT NULL CHECK (max_score >= min_score AND max_score <= 100),
      grade_point NUMERIC(3,2) NOT NULL CHECK (grade_point >= 0 AND grade_point <= 4.00),
      description VARCHAR(120) NOT NULL,
      UNIQUE (school_id, letter_grade)
    );

    CREATE TABLE IF NOT EXISTS contact_inquiries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      ticket_code VARCHAR(40) NOT NULL UNIQUE,
      sender_name VARCHAR(160) NOT NULL,
      sender_email VARCHAR(160) NOT NULL,
      sender_phone VARCHAR(40) NOT NULL DEFAULT '',
      subject VARCHAR(180) NOT NULL,
      message TEXT NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
      handled_by UUID REFERENCES users(id) ON DELETE SET NULL,
      resolution_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      emergency_contact_name VARCHAR(160) NOT NULL DEFAULT '',
      emergency_contact_phone VARCHAR(40) NOT NULL DEFAULT '',
      calendar_mode VARCHAR(20) NOT NULL DEFAULT 'ETHIOPIAN' CHECK (calendar_mode IN ('ETHIOPIAN', 'GREGORIAN')),
      bio_note TEXT NOT NULL DEFAULT '',
      notify_in_app BOOLEAN NOT NULL DEFAULT TRUE,
      notify_email BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS custom_fields (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      entity_type VARCHAR(40) NOT NULL CHECK (entity_type IN ('STUDENT', 'STAFF', 'ADMISSION')),
      field_key VARCHAR(64) NOT NULL,
      label VARCHAR(120) NOT NULL,
      field_type VARCHAR(24) NOT NULL CHECK (field_type IN ('TEXT', 'NUMBER', 'DATE', 'SELECT')),
      required BOOLEAN NOT NULL DEFAULT FALSE,
      options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, entity_type, field_key)
    );

    CREATE TABLE IF NOT EXISTS custom_field_values (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      field_id UUID NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
      entity_id UUID NOT NULL,
      value_text TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (field_id, entity_id)
    );

    CREATE TABLE IF NOT EXISTS stored_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_name VARCHAR(255) NOT NULL,
      storage_name VARCHAR(120) NOT NULL UNIQUE,
      mime_type VARCHAR(120) NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 8388608),
      sha256_hex VARCHAR(64) NOT NULL,
      classification VARCHAR(32) NOT NULL DEFAULT 'INTERNAL' CHECK (classification IN ('PUBLIC', 'INTERNAL', 'RESTRICTED', 'CONFIDENTIAL')),
      entity_type VARCHAR(40) NOT NULL,
      entity_id VARCHAR(80) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 2. INTER-PORTAL WORKFLOWS & GOVERNANCE MEETINGS
    CREATE TABLE IF NOT EXISTS inter_portal_workflows (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      workflow_code VARCHAR(40) NOT NULL UNIQUE,
      workflow_type VARCHAR(48) NOT NULL CHECK (workflow_type IN (
        'TEACHER_TO_ACADEMIC_AFFAIRS',
        'TEACHER_TO_PARENT',
        'PARENT_TO_TEACHER',
        'STUDENT_TO_TEACHER',
        'REGISTRAR_TO_ACADEMIC_AFFAIRS',
        'CASHIER_TO_FINANCE',
        'FINANCE_TO_DIRECTOR',
        'DEPT_HEAD_TO_DIRECTOR',
        'DIRECTOR_TO_DEPARTMENT',
        'VICE_DIRECTOR_TO_TEACHER',
        'SYSADMIN_TO_SECURITY_OFFICER'
      )),
      sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_role VARCHAR(40) NOT NULL,
      recipient_role VARCHAR(40) NOT NULL,
      recipient_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      related_student_id UUID REFERENCES students(id) ON DELETE SET NULL,
      related_department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
      title VARCHAR(200) NOT NULL,
      summary TEXT NOT NULL,
      payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      status VARCHAR(30) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'RETURNED', 'REJECTED', 'ACKNOWLEDGED')),
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      review_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS governance_meetings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      meeting_code VARCHAR(40) NOT NULL UNIQUE,
      title VARCHAR(200) NOT NULL,
      meeting_type VARCHAR(40) NOT NULL CHECK (meeting_type IN ('PTSA_BOARD', 'EXECUTIVE_CABINET', 'ACADEMIC_SENATE', 'DISCIPLINE_COMMITTEE')),
      scheduled_date DATE NOT NULL,
      ethiopian_date VARCHAR(40) NOT NULL,
      quorum_present INTEGER NOT NULL DEFAULT 0 CHECK (quorum_present >= 0),
      resolution_summary TEXT NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'HELD', 'RATIFIED', 'ESCALATED')),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 3. LESSON PLANS, SUBSTITUTE COVERAGE, EXAMS, ATTENDANCE & ALUMNI
    CREATE TABLE IF NOT EXISTS lesson_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      unit_title VARCHAR(180) NOT NULL,
      lesson_topic VARCHAR(200) NOT NULL,
      ethiopian_week VARCHAR(40) NOT NULL,
      objectives TEXT NOT NULL,
      activities TEXT NOT NULL,
      homework_notes TEXT NOT NULL DEFAULT '',
      status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'RETURNED')),
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      review_comment TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS staff_substitutions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      absent_teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      substitute_teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      duty_date DATE NOT NULL,
      ethiopian_date VARCHAR(40) NOT NULL,
      period_number INTEGER NOT NULL CHECK (period_number BETWEEN 1 AND 8),
      status VARCHAR(24) NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'COMPLETED', 'CANCELLED')),
      notes TEXT NOT NULL DEFAULT '',
      assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (absent_teacher_id <> substitute_teacher_id),
      UNIQUE (school_id, substitute_teacher_id, duty_date, period_number)
    );

    CREATE TABLE IF NOT EXISTS exam_room_allocations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      room_code VARCHAR(40) NOT NULL,
      exam_date DATE NOT NULL,
      session_slot VARCHAR(32) NOT NULL CHECK (session_slot IN ('MORNING_0830', 'AFTERNOON_1330')),
      invigilator_teacher_id UUID NOT NULL REFERENCES teachers_staff(id),
      seat_capacity INTEGER NOT NULL CHECK (seat_capacity BETWEEN 10 AND 120),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, room_code, exam_date, session_slot),
      UNIQUE (school_id, invigilator_teacher_id, exam_date, session_slot)
    );

    CREATE TABLE IF NOT EXISTS absent_reasons (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      code VARCHAR(32) NOT NULL,
      label VARCHAR(120) NOT NULL,
      excused_default BOOLEAN NOT NULL DEFAULT FALSE,
      UNIQUE (school_id, code)
    );

    CREATE TABLE IF NOT EXISTS staff_attendance_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      staff_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      attendance_date DATE NOT NULL,
      ethiopian_date VARCHAR(40) NOT NULL,
      status VARCHAR(20) NOT NULL CHECK (status IN ('PRESENT', 'ABSENT', 'LATE', 'ON_LEAVE')),
      remarks TEXT NOT NULL DEFAULT '',
      marked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (staff_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS alumni_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      student_id UUID REFERENCES students(id) ON DELETE SET NULL,
      student_code VARCHAR(40) NOT NULL,
      full_name VARCHAR(160) NOT NULL,
      graduation_year_ec VARCHAR(24) NOT NULL,
      stream VARCHAR(40) NOT NULL,
      destination VARCHAR(180) NOT NULL DEFAULT 'University / Career Track',
      contact_info VARCHAR(160) NOT NULL DEFAULT '',
      recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, student_code)
    );

    -- 4. HR, CASHIER, BUDGET VOUCHERS, VENDORS & INVENTORY/STORE
    CREATE TABLE IF NOT EXISTS leave_types (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      code VARCHAR(32) NOT NULL,
      name VARCHAR(100) NOT NULL,
      annual_days INTEGER NOT NULL CHECK (annual_days >= 0 AND annual_days <= 365),
      requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
      UNIQUE (school_id, code)
    );

    CREATE TABLE IF NOT EXISTS staff_contracts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      staff_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      contract_type VARCHAR(40) NOT NULL CHECK (contract_type IN ('PERMANENT_MOE', 'CONTRACT', 'PROBATION')),
      base_salary_etb NUMERIC(12,2) NOT NULL CHECK (base_salary_etb >= 0),
      taxable_allowance_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (taxable_allowance_etb >= 0),
      start_date DATE NOT NULL,
      end_date DATE,
      status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RENEWED', 'ENDED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS hr_appraisals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      staff_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      evaluator_user_id UUID NOT NULL REFERENCES users(id),
      period_label VARCHAR(60) NOT NULL,
      rating_score NUMERIC(3,2) NOT NULL CHECK (rating_score >= 1.00 AND rating_score <= 5.00),
      cpd_hours_completed INTEGER NOT NULL DEFAULT 0 CHECK (cpd_hours_completed >= 0),
      strengths TEXT NOT NULL,
      recommendations TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS cashier_shifts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      cashier_user_id UUID NOT NULL REFERENCES users(id),
      shift_code VARCHAR(40) NOT NULL UNIQUE,
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ,
      opening_cash_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (opening_cash_etb >= 0),
      collected_cash_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (collected_cash_etb >= 0),
      collected_bank_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (collected_bank_etb >= 0),
      closing_cash_counted_etb NUMERIC(12,2),
      variance_etb NUMERIC(12,2) NOT NULL DEFAULT 0,
      status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED_PENDING_FINANCE', 'RECONCILED')),
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS budget_vouchers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      voucher_code VARCHAR(40) NOT NULL UNIQUE,
      account_id UUID NOT NULL REFERENCES financial_accounts(id) ON DELETE CASCADE,
      voucher_type VARCHAR(20) NOT NULL CHECK (voucher_type IN ('INCOME', 'EXPENSE')),
      payee VARCHAR(160) NOT NULL,
      description TEXT NOT NULL,
      amount_etb NUMERIC(14,2) NOT NULL CHECK (amount_etb > 0),
      voucher_date DATE NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'POSTED' CHECK (status IN ('DRAFT', 'POSTED', 'APPROVED', 'VOIDED')),
      created_by UUID NOT NULL REFERENCES users(id),
      approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      vendor_code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(80) NOT NULL,
      tin_number VARCHAR(40) NOT NULL DEFAULT '',
      phone VARCHAR(40) NOT NULL DEFAULT '',
      email VARCHAR(160) NOT NULL DEFAULT '',
      status VARCHAR(24) NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('APPROVED', 'SUSPENDED'))
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      item_code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(80) NOT NULL,
      unit VARCHAR(32) NOT NULL,
      quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
      reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
      unit_cost_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost_etb >= 0),
      location VARCHAR(120) NOT NULL DEFAULT 'Main Store',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS store_transactions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      tx_type VARCHAR(20) NOT NULL CHECK (tx_type IN ('RECEIVE', 'ISSUE', 'ADJUST')),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
      reference_code VARCHAR(40) NOT NULL,
      performed_by UUID NOT NULL REFERENCES users(id),
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 5. LIBRARY RESERVATIONS, SCIENCE LAB, ICT, CLUBS, TRANSPORT & FACILITIES
    CREATE TABLE IF NOT EXISTS library_reservations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      book_id UUID NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id UUID REFERENCES students(id) ON DELETE SET NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'FULFILLED', 'CANCELLED')),
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS lab_equipment (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      lab_name VARCHAR(60) NOT NULL CHECK (lab_name IN ('PHYSICS_LAB', 'CHEMISTRY_LAB', 'BIOLOGY_LAB')),
      asset_code VARCHAR(40) NOT NULL UNIQUE,
      item_name VARCHAR(160) NOT NULL,
      item_type VARCHAR(24) NOT NULL CHECK (item_type IN ('EQUIPMENT', 'CHEMICAL')),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      min_threshold INTEGER NOT NULL DEFAULT 2 CHECK (min_threshold >= 0),
      expiry_date DATE,
      hazard_class VARCHAR(40) NOT NULL DEFAULT 'LOW',
      status VARCHAR(24) NOT NULL DEFAULT 'OPERATIONAL' CHECK (status IN ('OPERATIONAL', 'LOW_STOCK', 'MAINTENANCE', 'EXPIRED'))
    );

    CREATE TABLE IF NOT EXISTS lab_bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      lab_name VARCHAR(60) NOT NULL CHECK (lab_name IN ('PHYSICS_LAB', 'CHEMISTRY_LAB', 'BIOLOGY_LAB')),
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      booking_date DATE NOT NULL,
      period_number INTEGER NOT NULL CHECK (period_number BETWEEN 1 AND 8),
      topic VARCHAR(200) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'COMPLETED', 'CANCELLED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, lab_name, booking_date, period_number)
    );

    CREATE TABLE IF NOT EXISTS lab_incidents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      lab_name VARCHAR(60) NOT NULL,
      severity VARCHAR(24) NOT NULL CHECK (severity IN ('MINOR', 'MODERATE', 'HIGH')),
      description TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      reported_by UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ict_assets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      asset_tag VARCHAR(40) NOT NULL UNIQUE,
      room_name VARCHAR(80) NOT NULL,
      device_type VARCHAR(40) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'OPERATIONAL' CHECK (status IN ('OPERATIONAL', 'DEGRADED', 'OUT_OF_SERVICE')),
      specs VARCHAR(200) NOT NULL DEFAULT '',
      last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ict_tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      ticket_code VARCHAR(40) NOT NULL UNIQUE,
      requester_user_id UUID NOT NULL REFERENCES users(id),
      asset_id UUID REFERENCES ict_assets(id) ON DELETE SET NULL,
      title VARCHAR(180) NOT NULL,
      priority VARCHAR(20) NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
      status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
      resolution TEXT,
      assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS clubs_activities (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      category VARCHAR(40) NOT NULL CHECK (category IN ('SPORTS', 'STEM', 'DEBATE', 'ARTS', 'CIVICS', 'ENVIRONMENT')),
      advisor_teacher_id UUID REFERENCES teachers_staff(id) ON DELETE SET NULL,
      meeting_day VARCHAR(16) NOT NULL,
      meeting_time VARCHAR(40) NOT NULL,
      room_location VARCHAR(80) NOT NULL,
      max_members INTEGER NOT NULL CHECK (max_members BETWEEN 5 AND 200),
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED'))
    );

    CREATE TABLE IF NOT EXISTS club_memberships (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      club_id UUID NOT NULL REFERENCES clubs_activities(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      role_in_club VARCHAR(40) NOT NULL DEFAULT 'MEMBER',
      attendance_pct NUMERIC(5,2) NOT NULL DEFAULT 100.00 CHECK (attendance_pct >= 0 AND attendance_pct <= 100),
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'WITHDRAWN')),
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (club_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS transport_vehicles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      plate_number VARCHAR(40) NOT NULL UNIQUE,
      model VARCHAR(120) NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity BETWEEN 4 AND 90),
      driver_name VARCHAR(160) NOT NULL,
      driver_phone VARCHAR(40) NOT NULL,
      inspection_expires_at DATE NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'RETIRED'))
    );

    CREATE TABLE IF NOT EXISTS transport_routes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      route_code VARCHAR(40) NOT NULL UNIQUE,
      route_name VARCHAR(160) NOT NULL,
      stops_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      departure_time VARCHAR(24) NOT NULL DEFAULT '07:15 EAT',
      vehicle_id UUID REFERENCES transport_vehicles(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS transport_assignments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      route_id UUID NOT NULL REFERENCES transport_routes(id) ON DELETE CASCADE,
      rider_type VARCHAR(16) NOT NULL CHECK (rider_type IN ('STUDENT', 'STAFF')),
      student_id UUID REFERENCES students(id) ON DELETE CASCADE,
      staff_id UUID REFERENCES teachers_staff(id) ON DELETE CASCADE,
      stop_name VARCHAR(120) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS facility_visitor_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      visitor_name VARCHAR(160) NOT NULL,
      id_reference VARCHAR(60) NOT NULL DEFAULT '',
      purpose VARCHAR(200) NOT NULL,
      host_name VARCHAR(160) NOT NULL,
      badge_number VARCHAR(32) NOT NULL,
      checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      checked_out_at TIMESTAMPTZ,
      logged_by UUID NOT NULL REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS facility_maintenance_tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      ticket_code VARCHAR(40) NOT NULL UNIQUE,
      building_area VARCHAR(120) NOT NULL,
      issue_summary TEXT NOT NULL,
      priority VARCHAR(20) NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      estimated_cost_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (estimated_cost_etb >= 0),
      status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'ESCALATED')),
      reported_by UUID NOT NULL REFERENCES users(id),
      resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 6. QUALITY ASSURANCE, DISCIPLINE, HEALTH (RLS) & COUNSELING (RLS)
    CREATE TABLE IF NOT EXISTS qa_inspections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      inspection_code VARCHAR(40) NOT NULL UNIQUE,
      moe_domain VARCHAR(120) NOT NULL,
      department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
      score_level INTEGER NOT NULL CHECK (score_level BETWEEN 1 AND 4),
      findings TEXT NOT NULL,
      inspector_user_id UUID NOT NULL REFERENCES users(id),
      inspected_date DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS qa_corrective_actions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      inspection_id UUID NOT NULL REFERENCES qa_inspections(id) ON DELETE CASCADE,
      action_title VARCHAR(200) NOT NULL,
      owner_department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
      due_date DATE NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'VERIFIED_CLOSED')),
      evidence_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS discipline_incidents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      incident_code VARCHAR(40) NOT NULL UNIQUE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      category VARCHAR(80) NOT NULL,
      severity VARCHAR(24) NOT NULL CHECK (severity IN ('POSITIVE_MERIT', 'MINOR', 'MODERATE', 'MAJOR')),
      description TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      guardian_notified BOOLEAN NOT NULL DEFAULT FALSE,
      referred_to_counselor BOOLEAN NOT NULL DEFAULT FALSE,
      reported_by UUID NOT NULL REFERENCES users(id),
      incident_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS student_accommodations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      category VARCHAR(80) NOT NULL,
      plan_summary VARCHAR(240) NOT NULL,
      accommodations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by UUID NOT NULL REFERENCES users(id),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS student_medical_profiles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      student_id UUID NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
      blood_group VARCHAR(12) NOT NULL DEFAULT 'UNKNOWN',
      allergy_flags VARCHAR(240) NOT NULL DEFAULT 'None reported',
      emergency_contact_phone VARCHAR(40) NOT NULL DEFAULT '',
      immunization_status VARCHAR(60) NOT NULL DEFAULT 'UP_TO_DATE',
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS health_clinic_visits (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      classification VARCHAR(32) NOT NULL DEFAULT 'TOP_SECRET_SAFEGUARDING' CHECK (classification IN ('CONFIDENTIAL', 'TOP_SECRET_SAFEGUARDING')),
      visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
      ethiopian_date VARCHAR(40) NOT NULL,
      chief_complaint VARCHAR(180) NOT NULL,
      clinical_assessment TEXT NOT NULL,
      treatment_given TEXT NOT NULL,
      disposition VARCHAR(40) NOT NULL CHECK (disposition IN ('RETURN_TO_CLASS', 'REST', 'GUARDIAN_PICKUP', 'HOSPITAL_REFERRAL')),
      nurse_user_id UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS counseling_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      classification VARCHAR(32) NOT NULL DEFAULT 'TOP_SECRET_SAFEGUARDING' CHECK (classification IN ('CONFIDENTIAL', 'TOP_SECRET_SAFEGUARDING')),
      session_date DATE NOT NULL DEFAULT CURRENT_DATE,
      ethiopian_date VARCHAR(40) NOT NULL,
      referral_source VARCHAR(80) NOT NULL DEFAULT 'TEACHER_REFERRAL',
      session_notes TEXT NOT NULL,
      follow_up_plan TEXT NOT NULL DEFAULT '',
      counselor_user_id UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Enforce PostgreSQL Row-Level Security on Clinical Health & Counseling tables
    ALTER TABLE health_clinic_visits ENABLE ROW LEVEL SECURITY;
    ALTER TABLE health_clinic_visits FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS health_clinic_visits_isolation_policy ON health_clinic_visits;
    CREATE POLICY health_clinic_visits_isolation_policy ON health_clinic_visits
      USING (current_setting('app.user_role', true) = 'NURSE')
      WITH CHECK (current_setting('app.user_role', true) = 'NURSE');

    ALTER TABLE counseling_sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE counseling_sessions FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS counseling_sessions_isolation_policy ON counseling_sessions;
    CREATE POLICY counseling_sessions_isolation_policy ON counseling_sessions
      USING (current_setting('app.user_role', true) = 'COUNSELOR')
      WITH CHECK (current_setting('app.user_role', true) = 'COUNSELOR');

    -- Update confidential_records policy to allow NURSE read access strictly on HEALTH records
    DROP POLICY IF EXISTS confidential_records_isolation_policy ON confidential_records;
    CREATE POLICY confidential_records_isolation_policy ON confidential_records
      USING (
        (
          current_setting('app.user_role', true) = 'COUNSELOR'
          AND record_domain IN ('HEALTH', 'COUNSELING', 'SAFEGUARDING', 'SENSITIVE_DISCIPLINE')
        )
        OR (
          current_setting('app.user_role', true) = 'NURSE'
          AND record_domain = 'HEALTH'
        )
        OR (
          current_setting('app.user_role', true) = 'FINANCE_OFFICER'
          AND record_domain = 'BANK_SECRET'
        )
        OR EXISTS (
          SELECT 1
          FROM emergency_access_grants eag
          WHERE eag.record_id = confidential_records.id
            AND eag.grantee_id::text = current_setting('app.user_id', true)
            AND eag.revoked_at IS NULL
            AND eag.expires_at > NOW()
        )
      );

    -- Performance indexes for new enterprise portals
    CREATE INDEX IF NOT EXISTS idx_workflows_school_roles ON inter_portal_workflows(school_id, recipient_role, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lesson_plans_section ON lesson_plans(school_id, section_id, status);
    CREATE INDEX IF NOT EXISTS idx_staff_att_date ON staff_attendance_records(school_id, attendance_date DESC);
    CREATE INDEX IF NOT EXISTS idx_store_tx_item ON store_transactions(school_id, item_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_discipline_student ON discipline_incidents(school_id, student_id, incident_date DESC);
    CREATE INDEX IF NOT EXISTS idx_visitor_open ON facility_visitor_logs(school_id, checked_out_at, checked_in_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ict_tickets_status ON ict_tickets(school_id, status, priority);
  `);

  await db.exec(`
    ALTER TABLE inter_portal_workflows
      DROP CONSTRAINT IF EXISTS inter_portal_workflows_workflow_type_check;
    ALTER TABLE inter_portal_workflows
      ADD CONSTRAINT inter_portal_workflows_workflow_type_check
      CHECK (workflow_type IN (
        'TEACHER_TO_ACADEMIC_AFFAIRS',
        'TEACHER_TO_PARENT',
        'PARENT_TO_TEACHER',
        'STUDENT_TO_TEACHER',
        'REGISTRAR_TO_ACADEMIC_AFFAIRS',
        'CASHIER_TO_FINANCE',
        'FINANCE_TO_DIRECTOR',
        'DEPT_HEAD_TO_DIRECTOR',
        'DIRECTOR_TO_DEPARTMENT',
        'VICE_DIRECTOR_TO_TEACHER',
        'SYSADMIN_TO_SECURITY_OFFICER'
      ));
  `);

  await db.query(
    `INSERT INTO schema_migrations (migration_id, description)
     VALUES ($1, $2)
     ON CONFLICT (migration_id) DO NOTHING`,
    [
      ENTERPRISE_MIGRATION_ID,
      'Add normalized tables, RLS isolation, and indexes for all 26 AMHSMS enterprise portals and public pages',
    ]
  );
}

/**
 * Reverses ONLY the tables introduced in 002_enterprise_26_portals without touching
 * the core 70 existing AMHSMS tables or existing records.
 */
export async function rollbackEnterpriseMigrations(db: DbClient): Promise<void> {
  await db.exec(`
    DROP POLICY IF EXISTS confidential_records_isolation_policy ON confidential_records;
    CREATE POLICY confidential_records_isolation_policy ON confidential_records
      USING (
        (
          current_setting('app.user_role', true) = 'COUNSELOR'
          AND record_domain IN ('HEALTH', 'COUNSELING', 'SAFEGUARDING', 'SENSITIVE_DISCIPLINE')
        )
        OR (
          current_setting('app.user_role', true) = 'FINANCE_OFFICER'
          AND record_domain = 'BANK_SECRET'
        )
        OR EXISTS (
          SELECT 1
          FROM emergency_access_grants eag
          WHERE eag.record_id = confidential_records.id
            AND eag.grantee_id::text = current_setting('app.user_id', true)
            AND eag.revoked_at IS NULL
            AND eag.expires_at > NOW()
        )
      );
  `);

  for (const tbl of ENTERPRISE_TABLES_IN_DROP_ORDER) {
    await db.exec(`DROP TABLE IF EXISTS ${tbl} CASCADE;`);
  }

  await db.query(
    `DELETE FROM schema_migrations WHERE migration_id = $1`,
    [ENTERPRISE_MIGRATION_ID]
  );
}

export const I18N_MIGRATION_ID = '003_multilingual_i18n';

export const I18N_TABLES_IN_DROP_ORDER = [
  'system_translations',
  'system_languages',
] as const;

/**
 * Migration 003: Dynamic multilingual language configuration and translation governance tables.
 */
export async function runI18nMigrations(db: DbClient): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS system_languages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      code VARCHAR(16) NOT NULL,
      name VARCHAR(80) NOT NULL,
      native_name VARCHAR(80) NOT NULL,
      locale VARCHAR(24) NOT NULL DEFAULT 'en-ET',
      direction VARCHAR(8) NOT NULL DEFAULT 'ltr' CHECK (direction IN ('ltr', 'rtl')),
      calendar_default VARCHAR(16) NOT NULL DEFAULT 'ETHIOPIAN' CHECK (calendar_default IN ('ETHIOPIAN', 'GREGORIAN')),
      font_family VARCHAR(140) NOT NULL DEFAULT 'Noto Sans Ethiopic, Nyala, Ebrima, Inter, sans-serif',
      is_core BOOLEAN NOT NULL DEFAULT FALSE,
      is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      fallback_code VARCHAR(16) NOT NULL DEFAULT 'en',
      sort_order INTEGER NOT NULL DEFAULT 100,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, code)
    );

    CREATE TABLE IF NOT EXISTS system_translations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      language_code VARCHAR(16) NOT NULL,
      namespace VARCHAR(40) NOT NULL,
      translation_key VARCHAR(160) NOT NULL,
      translation_value TEXT NOT NULL,
      review_status VARCHAR(24) NOT NULL DEFAULT 'APPROVED' CHECK (review_status IN ('APPROVED', 'NEEDS_REVIEW', 'MACHINE_DRAFT')),
      review_note TEXT NOT NULL DEFAULT '',
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (school_id, language_code, namespace, translation_key)
    );

    CREATE INDEX IF NOT EXISTS idx_system_languages_school_active ON system_languages(school_id, is_enabled, sort_order, code);
    CREATE INDEX IF NOT EXISTS idx_system_translations_lookup ON system_translations(school_id, language_code, namespace, review_status);
  `);

  await db.query(
    `INSERT INTO schema_migrations (migration_id, description)
     VALUES ($1, $2)
     ON CONFLICT (migration_id) DO NOTHING`,
    [
      I18N_MIGRATION_ID,
      'Add system_languages and system_translations governance tables for dynamic multilingual management',
    ]
  );
}

export async function rollbackI18nMigrations(db: DbClient): Promise<void> {
  for (const tbl of I18N_TABLES_IN_DROP_ORDER) {
    await db.exec(`DROP TABLE IF EXISTS ${tbl} CASCADE;`);
  }
  await db.query(`DELETE FROM schema_migrations WHERE migration_id = $1`, [I18N_MIGRATION_ID]);
}
