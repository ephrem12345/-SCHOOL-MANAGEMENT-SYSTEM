import type { DbClient } from './connection.js';

export async function runSchoolModulesMigrations(db: DbClient): Promise<void> {
  const statements: string[] = [
    // Extend students & teachers_staff cleanly without disturbing existing data
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS dob DATE`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS address TEXT`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS previous_school TEXT`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS fayda_id_masked VARCHAR(32)`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS shift_type VARCHAR(30) DEFAULT 'REGULAR_FULL_DAY'`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS medium VARCHAR(30) DEFAULT 'ENGLISH'`,
    `ALTER TABLE students ADD COLUMN IF NOT EXISTS sibling_discount_pct NUMERIC(5,2) DEFAULT 0`,
    `CREATE INDEX IF NOT EXISTS idx_students_user_id ON students(user_id)`,

    `ALTER TABLE teachers_staff ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL`,
    `ALTER TABLE teachers_staff ADD COLUMN IF NOT EXISTS base_salary_etb NUMERIC(12,2) DEFAULT 12500.00`,
    `ALTER TABLE teachers_staff ADD COLUMN IF NOT EXISTS taxable_allowance_etb NUMERIC(12,2) DEFAULT 1500.00`,
    `CREATE INDEX IF NOT EXISTS idx_teachers_staff_user_id ON teachers_staff(user_id)`,

    `ALTER TABLE staff_leave_requests ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id)`,
    `ALTER TABLE staff_leave_requests ADD COLUMN IF NOT EXISTS review_note TEXT`,
    `ALTER TABLE staff_leave_requests ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ`,

    // Identity links for Parents (multi-child) and Teachers (section/subject scope)
    `CREATE TABLE IF NOT EXISTS guardian_student_links (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      guardian_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      relationship VARCHAR(40) NOT NULL DEFAULT 'PARENT',
      is_primary BOOLEAN NOT NULL DEFAULT true,
      can_view_grades BOOLEAN NOT NULL DEFAULT true,
      can_pay_fees BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(guardian_user_id, student_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_guardian_links_user ON guardian_student_links(guardian_user_id)`,

    `CREATE TABLE IF NOT EXISTS teacher_subject_assignments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      is_homeroom BOOLEAN NOT NULL DEFAULT false,
      periods_per_week INT NOT NULL DEFAULT 4,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(academic_year, section_id, subject_id, teacher_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_teacher_assign_teacher ON teacher_subject_assignments(teacher_id)`,

    // Public online admission applications -> Registrar workflow
    `CREATE TABLE IF NOT EXISTS admission_applications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      application_code VARCHAR(40) NOT NULL UNIQUE,
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      applicant_full_name VARCHAR(160) NOT NULL,
      gender VARCHAR(10) NOT NULL,
      dob DATE NOT NULL,
      applying_grade_id UUID NOT NULL REFERENCES grades(id),
      preferred_stream VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
      shift_preference VARCHAR(30) NOT NULL DEFAULT 'REGULAR_FULL_DAY',
      medium VARCHAR(30) NOT NULL DEFAULT 'ENGLISH',
      previous_school VARCHAR(200),
      previous_avg_score NUMERIC(5,2),
      fayda_id_masked VARCHAR(32),
      address TEXT NOT NULL,
      guardian_name VARCHAR(160) NOT NULL,
      guardian_phone VARCHAR(40) NOT NULL,
      guardian_email VARCHAR(160),
      guardian_relationship VARCHAR(40) NOT NULL DEFAULT 'PARENT',
      documents_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(30) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'UNDER_REVIEW', 'WAITLISTED', 'ADMITTED', 'ENROLLED', 'REJECTED')),
      assigned_section_id UUID REFERENCES sections(id),
      created_student_id UUID REFERENCES students(id),
      reviewed_by UUID REFERENCES users(id),
      review_notes TEXT,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ
    )`,
    `CREATE INDEX IF NOT EXISTS idx_admission_apps_status ON admission_applications(school_id, status)`,

    // Timetable slots with unique section/day/period constraint
    `CREATE TABLE IF NOT EXISTS timetable_slots (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id) ON DELETE CASCADE,
      day_of_week VARCHAR(12) NOT NULL CHECK (day_of_week IN ('MON', 'TUE', 'WED', 'THU', 'FRI')),
      period_number INT NOT NULL CHECK (period_number BETWEEN 1 AND 8),
      start_time_gc VARCHAR(10) NOT NULL,
      end_time_gc VARCHAR(10) NOT NULL,
      ethiopian_time_label VARCHAR(40) NOT NULL,
      shift_type VARCHAR(30) NOT NULL DEFAULT 'REGULAR_FULL_DAY',
      room_code VARCHAR(30) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(academic_year, section_id, day_of_week, period_number)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_timetable_teacher_slot ON timetable_slots(academic_year, teacher_id, day_of_week, period_number)`,

    // Per-student daily attendance register (supports Morning & Afternoon sessions + Draft/Submitted states)
    `CREATE TABLE IF NOT EXISTS student_attendance_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      attendance_date DATE NOT NULL,
      ethiopian_date VARCHAR(60) NOT NULL,
      session VARCHAR(16) NOT NULL DEFAULT 'MORNING' CHECK (session IN ('MORNING', 'AFTERNOON')),
      status VARCHAR(20) NOT NULL CHECK (status IN ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED')),
      submission_status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED' CHECK (submission_status IN ('DRAFT', 'SUBMITTED')),
      remarks TEXT,
      recorded_by UUID NOT NULL REFERENCES users(id),
      client_sync_id VARCHAR(80),
      conflict_flagged BOOLEAN NOT NULL DEFAULT false,
      parent_alert_sent BOOLEAN NOT NULL DEFAULT false,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(student_id, attendance_date, session)
    )`,
    `ALTER TABLE student_attendance_records ADD COLUMN IF NOT EXISTS session VARCHAR(16) NOT NULL DEFAULT 'MORNING'`,
    `ALTER TABLE student_attendance_records ADD COLUMN IF NOT EXISTS submission_status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED'`,
    `ALTER TABLE student_attendance_records DROP CONSTRAINT IF EXISTS student_attendance_records_student_id_attendance_date_key`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_stu_att_student_date_session ON student_attendance_records(student_id, attendance_date, session)`,
    `CREATE INDEX IF NOT EXISTS idx_stu_att_section_date ON student_attendance_records(section_id, attendance_date, session)`,

    // Gradebook continuous assessments & marks
    `CREATE TABLE IF NOT EXISTS gradebook_assessments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      term VARCHAR(30) NOT NULL DEFAULT 'Semester 2',
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id),
      title VARCHAR(160) NOT NULL,
      assessment_type VARCHAR(30) NOT NULL CHECK (assessment_type IN ('QUIZ', 'TEST', 'ASSIGNMENT', 'MIDTERM', 'FINAL', 'LAB_PRACTICAL')),
      weight_pct NUMERIC(5,2) NOT NULL CHECK (weight_pct > 0 AND weight_pct <= 100),
      max_score NUMERIC(6,2) NOT NULL CHECK (max_score > 0),
      due_date DATE,
      status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SUBMITTED', 'VERIFIED', 'LOCKED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,

    `CREATE TABLE IF NOT EXISTS student_marks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      assessment_id UUID NOT NULL REFERENCES gradebook_assessments(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      score NUMERIC(6,2) NOT NULL CHECK (score >= 0),
      teacher_comment TEXT,
      recorded_by UUID NOT NULL REFERENCES users(id),
      updated_by UUID REFERENCES users(id),
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(assessment_id, student_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_student_marks_student ON student_marks(student_id)`,

    // Versioned report cards with verification hash/code
    `CREATE TABLE IF NOT EXISTS report_cards (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      term VARCHAR(30) NOT NULL DEFAULT 'Semester 2',
      version_no INT NOT NULL DEFAULT 1,
      total_score NUMERIC(8,2) NOT NULL DEFAULT 0,
      avg_score NUMERIC(5,2) NOT NULL DEFAULT 0,
      letter_grade VARCHAR(8) NOT NULL DEFAULT 'B',
      rank_in_section INT,
      total_students_in_section INT,
      attendance_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
      conduct_rating VARCHAR(40) NOT NULL DEFAULT 'VERY_GOOD',
      subject_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
      teacher_comment TEXT,
      principal_comment TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY_FOR_REVIEW', 'PUBLISHED', 'SUPERSEDED')),
      verification_code VARCHAR(64) NOT NULL UNIQUE,
      published_by UUID REFERENCES users(id),
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_report_cards_student ON report_cards(student_id, status)`,

    // Assignments & learning materials
    `CREATE TABLE IF NOT EXISTS assignments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id),
      title VARCHAR(180) NOT NULL,
      instructions TEXT NOT NULL,
      due_date DATE NOT NULL,
      max_points NUMERIC(6,2) NOT NULL DEFAULT 20,
      status VARCHAR(20) NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,

    `CREATE TABLE IF NOT EXISTS assignment_submissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      submission_text TEXT NOT NULL,
      attachment_ref VARCHAR(260),
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      score NUMERIC(6,2),
      feedback TEXT,
      graded_by UUID REFERENCES users(id),
      graded_at TIMESTAMPTZ,
      status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'LATE', 'GRADED')),
      UNIQUE(assignment_id, student_id)
    )`,

    `CREATE TABLE IF NOT EXISTS learning_materials (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      grade_id UUID NOT NULL REFERENCES grades(id),
      subject_id UUID NOT NULL REFERENCES subjects(id),
      teacher_id UUID NOT NULL REFERENCES teachers_staff(id),
      title VARCHAR(180) NOT NULL,
      topic VARCHAR(120),
      material_type VARCHAR(30) NOT NULL DEFAULT 'LESSON_NOTE',
      content_summary TEXT NOT NULL,
      resource_url VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,

    // Early Warning & Interventions (non-confidential classroom intervention layer)
    `CREATE TABLE IF NOT EXISTS student_interventions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      risk_level VARCHAR(20) NOT NULL CHECK (risk_level IN ('LOW', 'MODERATE', 'HIGH', 'CRITICAL')),
      trigger_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
      action_plan TEXT NOT NULL,
      assigned_to UUID REFERENCES users(id),
      status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
      created_by UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,

    // Fee structures, student invoices, payments & receipts
    `CREATE TABLE IF NOT EXISTS fee_structures (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      fee_code VARCHAR(40) NOT NULL,
      title VARCHAR(160) NOT NULL,
      fee_category VARCHAR(40) NOT NULL,
      grade_id UUID REFERENCES grades(id),
      amount_etb NUMERIC(12,2) NOT NULL CHECK (amount_etb >= 0),
      billing_cycle VARCHAR(30) NOT NULL DEFAULT 'TERM',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(school_id, academic_year, fee_code)
    )`,

    `CREATE TABLE IF NOT EXISTS student_fee_invoices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      invoice_number VARCHAR(50) NOT NULL UNIQUE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      fee_structure_id UUID REFERENCES fee_structures(id),
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      term_label VARCHAR(40) NOT NULL,
      gross_amount_etb NUMERIC(12,2) NOT NULL CHECK (gross_amount_etb >= 0),
      discount_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_etb >= 0),
      late_fine_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (late_fine_etb >= 0),
      paid_amount_etb NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount_etb >= 0),
      due_date DATE NOT NULL,
      ethiopian_due_date VARCHAR(60) NOT NULL,
      status VARCHAR(25) NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PARTIAL', 'PENDING_VERIFICATION', 'PAID', 'OVERDUE', 'WAIVED')),
      created_by UUID REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_stu_invoices_student ON student_fee_invoices(student_id, status)`,

    `CREATE TABLE IF NOT EXISTS fee_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      invoice_id UUID NOT NULL REFERENCES student_fee_invoices(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      receipt_number VARCHAR(60) UNIQUE,
      amount_etb NUMERIC(12,2) NOT NULL CHECK (amount_etb > 0),
      payment_method VARCHAR(30) NOT NULL CHECK (payment_method IN ('CASH', 'BANK_TRANSFER', 'TELEBIRR', 'CBE_BIRR', 'CHAPA', 'AWASH_BIRR')),
      external_reference VARCHAR(120) NOT NULL,
      proof_note TEXT,
      status VARCHAR(25) NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (status IN ('PENDING_VERIFICATION', 'CONFIRMED', 'REJECTED')),
      submitted_by UUID NOT NULL REFERENCES users(id),
      verified_by UUID REFERENCES users(id),
      paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verified_at TIMESTAMPTZ
    )`,

    // Ethiopian Staff Payroll runs & items (Proclamation 1395/2025 + Pension)
    `CREATE TABLE IF NOT EXISTS payroll_runs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      payroll_code VARCHAR(40) NOT NULL UNIQUE,
      academic_year VARCHAR(20) NOT NULL DEFAULT '2018 E.C.',
      ethiopian_month VARCHAR(40) NOT NULL,
      total_gross_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_income_tax_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_emp_pension_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_employer_pension_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_net_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
      status VARCHAR(25) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID')),
      prepared_by UUID NOT NULL REFERENCES users(id),
      approved_by UUID REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      approved_at TIMESTAMPTZ
    )`,

    `CREATE TABLE IF NOT EXISTS payroll_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      payroll_run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
      staff_id UUID NOT NULL REFERENCES teachers_staff(id),
      base_salary_etb NUMERIC(12,2) NOT NULL,
      taxable_allowance_etb NUMERIC(12,2) NOT NULL DEFAULT 0,
      gross_pay_etb NUMERIC(12,2) NOT NULL,
      income_tax_etb NUMERIC(12,2) NOT NULL,
      emp_pension_7_etb NUMERIC(12,2) NOT NULL,
      employer_pension_11_etb NUMERIC(12,2) NOT NULL,
      net_pay_etb NUMERIC(12,2) NOT NULL,
      UNIQUE(payroll_run_id, staff_id)
    )`,

    // Library catalog & book circulation
    `CREATE TABLE IF NOT EXISTS library_books (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      isbn VARCHAR(40) NOT NULL,
      title VARCHAR(200) NOT NULL,
      author VARCHAR(160) NOT NULL,
      category VARCHAR(80) NOT NULL,
      grade_level INT,
      total_copies INT NOT NULL DEFAULT 1 CHECK (total_copies >= 0),
      available_copies INT NOT NULL DEFAULT 1 CHECK (available_copies >= 0),
      shelf_code VARCHAR(40) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(school_id, isbn)
    )`,

    `CREATE TABLE IF NOT EXISTS library_loans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      book_id UUID NOT NULL REFERENCES library_books(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      borrowed_at DATE NOT NULL DEFAULT CURRENT_DATE,
      due_date DATE NOT NULL,
      returned_at DATE,
      fine_etb NUMERIC(8,2) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'BORROWED' CHECK (status IN ('BORROWED', 'RETURNED', 'OVERDUE')),
      issued_by UUID NOT NULL REFERENCES users(id)
    )`,

    // Direct messaging (Teacher <-> Parent/Student/Staff) & Announcement Read Receipts
    `CREATE TABLE IF NOT EXISTS direct_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id),
      sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      related_student_id UUID REFERENCES students(id) ON DELETE SET NULL,
      subject VARCHAR(180) NOT NULL,
      body TEXT NOT NULL,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_direct_messages_recipient ON direct_messages(recipient_user_id, created_at DESC)`,

    `CREATE TABLE IF NOT EXISTS announcement_reads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(announcement_id, user_id)
    )`,
  ];

  for (const sql of statements) {
    await db.query(sql);
  }
}
