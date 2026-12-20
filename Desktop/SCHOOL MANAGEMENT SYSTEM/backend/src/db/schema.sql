-- AMHSMS (Aykel Mesenado High School Management System) PostgreSQL Schema
-- Authoritative Phase 0 / Phase 2 Database Architecture
-- Relies on PostgreSQL 13+ built-in gen_random_uuid() (no extension required)

-- 1. INSTITUTION & ACADEMIC STRUCTURE
CREATE TABLE IF NOT EXISTS schools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  region VARCHAR(100) NOT NULL,
  zone VARCHAR(100) NOT NULL,
  woreda VARCHAR(100) NOT NULL,
  motto TEXT NOT NULL,
  mission TEXT NOT NULL,
  vision TEXT NOT NULL,
  established_year INTEGER NOT NULL,
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) NOT NULL,
  address TEXT NOT NULL,
  current_academic_year VARCHAR(40) NOT NULL,
  current_term VARCHAR(60) NOT NULL,
  calendar_mode VARCHAR(20) NOT NULL DEFAULT 'ETHIOPIAN' CHECK (calendar_mode IN ('ETHIOPIAN', 'GREGORIAN')),
  timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Addis_Ababa',
  principal_name VARCHAR(160) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS academic_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(40) NOT NULL,
  gregorian_span VARCHAR(40) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  current_term VARCHAR(60) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(120) NOT NULL,
  head_name VARCHAR(120) NOT NULL,
  staff_count INTEGER NOT NULL DEFAULT 0 CHECK (staff_count >= 0),
  performance_score NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (performance_score >= 0 AND performance_score <= 100),
  budget_allocated_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (budget_allocated_etb >= 0),
  budget_utilized_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (budget_utilized_etb >= 0),
  status VARCHAR(30) NOT NULL DEFAULT 'OPERATIONAL',
  summary TEXT NOT NULL DEFAULT '',
  UNIQUE (school_id, code)
);

CREATE TABLE IF NOT EXISTS grades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK (level BETWEEN 9 AND 12),
  name VARCHAR(60) NOT NULL,
  stream VARCHAR(40) NOT NULL DEFAULT 'General',
  sections_count INTEGER NOT NULL DEFAULT 0,
  target_pass_rate NUMERIC(5,2) NOT NULL DEFAULT 85.00,
  avg_score NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  UNIQUE (school_id, level, stream)
);

-- 2. RBAC & ABAC AUTHORIZATION MODEL
CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  is_privileged BOOLEAN NOT NULL DEFAULT FALSE,
  max_approval_limit_etb NUMERIC(14,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(80) NOT NULL UNIQUE,
  category VARCHAR(60) NOT NULL,
  description TEXT NOT NULL,
  requires_step_up BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  max_classification VARCHAR(32) NOT NULL DEFAULT 'RESTRICTED' CHECK (max_classification IN ('PUBLIC', 'INTERNAL', 'RESTRICTED', 'CONFIDENTIAL', 'TOP_SECRET_SAFEGUARDING')),
  scope_rule JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  username VARCHAR(80) NOT NULL UNIQUE,
  email VARCHAR(160) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  role_id UUID NOT NULL REFERENCES roles(id),
  department_id UUID REFERENCES departments(id),
  password_hash TEXT NOT NULL,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_enrolled_at TIMESTAMPTZ,
  mfa_secret_encrypted TEXT,
  mfa_last_used_step BIGINT,
  account_status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE', 'DISABLED', 'LOCKED_TEMP', 'PENDING_RECOVERY')),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ,
  approval_limit_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (approval_limit_etb >= 0),
  data_classification_ceiling VARCHAR(32) NOT NULL DEFAULT 'RESTRICTED' CHECK (data_classification_ceiling IN ('PUBLIC', 'INTERNAL', 'RESTRICTED', 'CONFIDENTIAL', 'TOP_SECRET_SAFEGUARDING')),
  assigned_academic_year VARCHAR(40) NOT NULL DEFAULT '2018 E.C.',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  preferred_language VARCHAR(10) NOT NULL DEFAULT 'en',
  provisioned_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_permission_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  effect VARCHAR(10) NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
  school_id UUID REFERENCES schools(id),
  department_id UUID REFERENCES departments(id),
  academic_year VARCHAR(40),
  expires_at TIMESTAMPTZ,
  granted_by UUID REFERENCES users(id),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delegated_authorities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  grantor_id UUID NOT NULL REFERENCES users(id),
  delegate_id UUID NOT NULL REFERENCES users(id),
  permission_codes TEXT[] NOT NULL,
  approval_limit_etb NUMERIC(14,2) NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (grantor_id <> delegate_id)
);

-- 3. AUTHENTICATION, MFA, SESSIONS, RECOVERY & RISK
CREATE TABLE IF NOT EXISTS mfa_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_token_hash CHAR(64) NOT NULL UNIQUE,
  purpose VARCHAR(24) NOT NULL CHECK (purpose IN ('LOGIN', 'ENROLLMENT', 'RECOVERY')),
  pending_secret_encrypted TEXT,
  ip_address VARCHAR(64) NOT NULL,
  user_agent TEXT NOT NULL,
  risk_score INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  verified_recovery_method VARCHAR(40) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  csrf_token_hash CHAR(64) NOT NULL,
  ip_address VARCHAR(64) NOT NULL,
  user_agent TEXT NOT NULL,
  device_label VARCHAR(120) NOT NULL,
  mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  step_up_verified_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS login_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  username_attempted VARCHAR(80) NOT NULL,
  success BOOLEAN NOT NULL,
  failure_reason VARCHAR(120),
  mfa_used VARCHAR(30),
  ip_address VARCHAR(64) NOT NULL,
  user_agent TEXT NOT NULL,
  risk_score INTEGER NOT NULL DEFAULT 0,
  risk_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  alert_type VARCHAR(60) NOT NULL,
  title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. STAFF, SECTIONS, STUDENTS, ATTENDANCE & ACADEMICS
CREATE TABLE IF NOT EXISTS teachers_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  employee_code VARCHAR(40) NOT NULL UNIQUE,
  user_id UUID REFERENCES users(id),
  full_name VARCHAR(160) NOT NULL,
  gender CHAR(1) NOT NULL CHECK (gender IN ('M', 'F')),
  staff_category VARCHAR(20) NOT NULL CHECK (staff_category IN ('TEACHER', 'ADMIN_STAFF')),
  department_id UUID NOT NULL REFERENCES departments(id),
  qualification VARCHAR(80) NOT NULL,
  weekly_periods INTEGER NOT NULL DEFAULT 0,
  max_weekly_periods INTEGER NOT NULL DEFAULT 24,
  attendance_rate NUMERIC(5,2) NOT NULL DEFAULT 100.00,
  performance_rating NUMERIC(4,2) NOT NULL DEFAULT 4.50,
  training_hours INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'INACTIVE')),
  hire_date DATE NOT NULL
);

CREATE TABLE IF NOT EXISTS sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  grade_id UUID NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
  name VARCHAR(20) NOT NULL,
  homeroom_teacher_id UUID REFERENCES teachers_staff(id),
  capacity INTEGER NOT NULL DEFAULT 50,
  enrolled_count INTEGER NOT NULL DEFAULT 0,
  male_count INTEGER NOT NULL DEFAULT 0,
  female_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (school_id, name)
);

CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(100) NOT NULL,
  department_id UUID NOT NULL REFERENCES departments(id),
  grade_level INTEGER NOT NULL CHECK (grade_level BETWEEN 9 AND 12),
  pass_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  avg_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  continuous_assessment_progress NUMERIC(5,2) NOT NULL DEFAULT 0,
  UNIQUE (school_id, code, grade_level)
);

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_code VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  gender CHAR(1) NOT NULL CHECK (gender IN ('M', 'F')),
  grade_id UUID NOT NULL REFERENCES grades(id),
  section_id UUID NOT NULL REFERENCES sections(id),
  enrollment_status VARCHAR(24) NOT NULL DEFAULT 'ENROLLED' CHECK (enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN', 'TRANSFERRED_OUT', 'WITHDRAWN', 'GRADUATED')),
  academic_year VARCHAR(40) NOT NULL,
  attendance_rate NUMERIC(5,2) NOT NULL DEFAULT 95.00,
  gpa_avg NUMERIC(5,2) NOT NULL DEFAULT 75.00,
  at_academic_risk BOOLEAN NOT NULL DEFAULT FALSE,
  support_required BOOLEAN NOT NULL DEFAULT FALSE,
  conduct_status VARCHAR(40) NOT NULL DEFAULT 'GOOD_STANDING',
  admission_date DATE NOT NULL,
  guardian_name VARCHAR(160) NOT NULL,
  guardian_phone VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_daily_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  stat_date DATE NOT NULL,
  ethiopian_date VARCHAR(40) NOT NULL,
  grade_id UUID REFERENCES grades(id),
  student_present INTEGER NOT NULL,
  student_total INTEGER NOT NULL,
  teacher_present INTEGER NOT NULL,
  teacher_total INTEGER NOT NULL,
  admin_present INTEGER NOT NULL,
  admin_total INTEGER NOT NULL,
  UNIQUE (school_id, stat_date, grade_id)
);

CREATE TABLE IF NOT EXISTS examinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  academic_year VARCHAR(40) NOT NULL,
  term VARCHAR(60) NOT NULL,
  title VARCHAR(180) NOT NULL,
  exam_type VARCHAR(30) NOT NULL CHECK (exam_type IN ('MIDTERM', 'FINAL', 'NATIONAL_MOCK', 'CONTINUOUS')),
  grade_id UUID NOT NULL REFERENCES grades(id),
  subject_id UUID NOT NULL REFERENCES subjects(id),
  scheduled_date DATE NOT NULL,
  ethiopian_date VARCHAR(40) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'MARKS_SUBMITTED', 'VERIFIED', 'APPROVED', 'PUBLISHED')),
  marks_submitted_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  pending_verification_count INTEGER NOT NULL DEFAULT 0,
  pass_rate NUMERIC(5,2),
  avg_score NUMERIC(5,2),
  prepared_by UUID REFERENCES users(id),
  verified_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ
);

-- 5. FINANCE, BUDGET, PROCUREMENT & HR LEAVE
CREATE TABLE IF NOT EXISTS financial_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  academic_year VARCHAR(40) NOT NULL,
  department_id UUID NOT NULL REFERENCES departments(id),
  budget_code VARCHAR(40) NOT NULL,
  category VARCHAR(20) NOT NULL CHECK (category IN ('INCOME', 'EXPENDITURE')),
  subcategory VARCHAR(100) NOT NULL,
  allocated_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (allocated_etb >= 0),
  utilized_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (utilized_etb >= 0),
  committed_etb NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (committed_etb >= 0),
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, academic_year, budget_code)
);

CREATE TABLE IF NOT EXISTS financial_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES financial_accounts(id),
  tx_code VARCHAR(40) NOT NULL UNIQUE,
  tx_type VARCHAR(24) NOT NULL CHECK (tx_type IN ('INCOME', 'EXPENDITURE', 'PROCUREMENT')),
  description TEXT NOT NULL,
  amount_etb NUMERIC(14,2) NOT NULL CHECK (amount_etb > 0),
  tx_date DATE NOT NULL,
  approval_status VARCHAR(24) NOT NULL DEFAULT 'APPROVED',
  created_by UUID REFERENCES users(id),
  approved_by UUID REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS procurement_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id),
  item_summary VARCHAR(200) NOT NULL,
  vendor_name VARCHAR(160) NOT NULL,
  estimated_cost_etb NUMERIC(14,2) NOT NULL CHECK (estimated_cost_etb > 0),
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  requested_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES teachers_staff(id),
  leave_type VARCHAR(40) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days_count INTEGER NOT NULL CHECK (days_count > 0),
  reason TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. GOVERNANCE, OPERATIONS, ASSETS, QA & MEETINGS
CREATE TABLE IF NOT EXISTS governance_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  domain VARCHAR(40) NOT NULL CHECK (domain IN (
    'GOVERNANCE', 'STRATEGIC_PLAN', 'LIBRARY', 'LABORATORY', 'INVENTORY_ASSET',
    'ICT', 'TRANSPORT', 'FACILITY_SECURITY', 'QUALITY_ASSURANCE',
    'COMPLIANCE', 'MEETING_ACTION', 'WELFARE_SUMMARY', 'DISCIPLINE_SUMMARY',
    'PARENT_ENGAGEMENT'
  )),
  code VARCHAR(40) NOT NULL,
  title VARCHAR(180) NOT NULL,
  owner_department VARCHAR(80) NOT NULL,
  status VARCHAR(40) NOT NULL,
  metric_label VARCHAR(80) NOT NULL,
  metric_value VARCHAR(80) NOT NULL,
  due_or_updated_date DATE NOT NULL,
  details TEXT NOT NULL,
  UNIQUE (school_id, domain, code)
);

-- 7. CONFIDENTIAL DATA & POSTGRESQL ROW-LEVEL SECURITY (SECTION 8)
CREATE TABLE IF NOT EXISTS confidential_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  subject_student_id UUID REFERENCES students(id) ON DELETE SET NULL,
  record_domain VARCHAR(40) NOT NULL CHECK (record_domain IN ('HEALTH', 'COUNSELING', 'SAFEGUARDING', 'SENSITIVE_DISCIPLINE', 'BANK_SECRET')),
  classification VARCHAR(32) NOT NULL CHECK (classification IN ('CONFIDENTIAL', 'TOP_SECRET_SAFEGUARDING')),
  title VARCHAR(180) NOT NULL,
  restricted_payload TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS emergency_access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  grantee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_id UUID NOT NULL REFERENCES confidential_records(id) ON DELETE CASCADE,
  justification TEXT NOT NULL,
  approved_by UUID NOT NULL REFERENCES users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (approved_by <> grantee_id)
);

-- Enable PostgreSQL Row-Level Security on confidential_records
ALTER TABLE confidential_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE confidential_records FORCE ROW LEVEL SECURITY;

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

-- 8. TRACEABLE APPROVAL WORKFLOWS (SECTION 9)
CREATE TABLE IF NOT EXISTS approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  request_code VARCHAR(40) NOT NULL UNIQUE,
  requester_id UUID NOT NULL REFERENCES users(id),
  requester_name VARCHAR(160) NOT NULL,
  department_id UUID NOT NULL REFERENCES departments(id),
  request_type VARCHAR(40) NOT NULL CHECK (request_type IN (
    'ACADEMIC', 'STAFF_LEAVE', 'BUDGET', 'PROCUREMENT',
    'ADMINISTRATIVE', 'STUDENT_ESCALATION', 'POLICY', 'EXAM_RESULTS'
  )),
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  amount_etb NUMERIC(14,2),
  linked_entity_type VARCHAR(60),
  linked_entity_id UUID,
  data_classification VARCHAR(32) NOT NULL DEFAULT 'INTERNAL',
  supporting_docs JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_stage VARCHAR(60) NOT NULL DEFAULT 'DIRECTOR_REVIEW',
  assigned_reviewer_id UUID REFERENCES users(id),
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'CANCELLED'
  )),
  decision VARCHAR(32),
  decision_reason TEXT,
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  amendment_of_id UUID REFERENCES approval_requests(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (decided_by IS NULL OR decided_by <> requester_id)
);

CREATE TABLE IF NOT EXISTS approval_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_request_id UUID NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  actor_name VARCHAR(160) NOT NULL,
  from_status VARCHAR(32),
  to_status VARCHAR(32) NOT NULL,
  action VARCHAR(40) NOT NULL,
  reason TEXT NOT NULL,
  step_up_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. ANNOUNCEMENTS, NOTIFICATIONS & IMMUTABLE HASH-CHAINED AUDIT LOGS
CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  audience VARCHAR(40) NOT NULL CHECK (audience IN ('ALL_SCHOOL', 'STAFF', 'TEACHERS', 'PARENTS', 'STUDENTS', 'LEADERSHIP')),
  priority VARCHAR(20) NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  created_by UUID NOT NULL REFERENCES users(id),
  published_by UUID REFERENCES users(id),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(40) NOT NULL,
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'ALERT')),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_num BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  school_id UUID REFERENCES schools(id),
  actor_id UUID REFERENCES users(id),
  actor_username VARCHAR(80),
  actor_role VARCHAR(40),
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(60) NOT NULL,
  resource_id VARCHAR(100),
  outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'FAILURE')),
  classification VARCHAR(32) NOT NULL DEFAULT 'INTERNAL',
  ip_address VARCHAR(64),
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION prevent_audit_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are tamper-resistant and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_modification();

-- 10. INDEXES FOR PERFORMANCE & SECURITY LOOKUPS
CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_login_events_user_time ON login_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_students_school_grade_status ON students(school_id, grade_id, enrollment_status);
CREATE INDEX IF NOT EXISTS idx_attendance_school_date ON attendance_daily_stats(school_id, stat_date DESC);
CREATE INDEX IF NOT EXISTS idx_exams_school_status ON examinations(school_id, status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_approvals_school_status ON approval_requests(school_id, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_school_seq ON audit_logs(school_id, seq_num DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, read_at, created_at DESC);

-- ============================================================================
-- 11. HEAD OF SCHOOL CYBERSECURITY MONITORING & THREAT INTELLIGENCE (SOC)
-- ============================================================================

ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS event_id UUID;
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS category VARCHAR(40) NOT NULL DEFAULT 'AUTH';
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS source VARCHAR(80) NOT NULL DEFAULT 'AUTH_ENGINE';
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS rule_code VARCHAR(80);
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS fingerprint VARCHAR(160);
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS occurrence_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'OPEN';
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS incident_id UUID;
ALTER TABLE security_alerts ADD COLUMN IF NOT EXISTS recommended_action TEXT;

CREATE TABLE IF NOT EXISTS security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  event_code VARCHAR(80) NOT NULL,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'AUTH', 'AUTHZ', 'APP', 'DB', 'INSIDER', 'NETWORK', 'DATA_PROTECTION', 'ENDPOINT', 'SYSTEM'
  )),
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  detection_source VARCHAR(80) NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_username VARCHAR(80),
  actor_role VARCHAR(40),
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_resource VARCHAR(160),
  target_domain VARCHAR(60),
  source_ip VARCHAR(64),
  request_origin TEXT,
  http_method VARCHAR(16),
  request_path VARCHAR(255),
  http_status INTEGER,
  user_agent TEXT,
  geo_country VARCHAR(80),
  geo_city VARCHAR(80),
  correlation_key VARCHAR(160),
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  retention_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '365 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS detection_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  rule_code VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'AUTH', 'AUTHZ', 'APP', 'DB', 'INSIDER', 'DATA_PROTECTION', 'NETWORK'
  )),
  description TEXT NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  threshold_count INTEGER NOT NULL DEFAULT 1 CHECK (threshold_count >= 1),
  window_seconds INTEGER NOT NULL DEFAULT 600 CHECK (window_seconds >= 10),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_create_incident BOOLEAN NOT NULL DEFAULT FALSE,
  notify_channels TEXT[] NOT NULL DEFAULT ARRAY['IN_APP']::TEXT[],
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, rule_code)
);

CREATE TABLE IF NOT EXISTS security_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  incident_code VARCHAR(40) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(40) NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  detection_source VARCHAR(80) NOT NULL,
  first_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  affected_account VARCHAR(120),
  affected_system VARCHAR(120),
  evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  assigned_officer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'NEW' CHECK (status IN (
    'NEW', 'INVESTIGATING', 'CONTAINED', 'MITIGATED', 'RESOLVED', 'CLOSED', 'REOPENED'
  )),
  investigation_notes TEXT NOT NULL DEFAULT '',
  response_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolution_summary TEXT NOT NULL DEFAULT '',
  closure_approved_by UUID REFERENCES users(id),
  closure_approved_at TIMESTAMPTZ,
  sla_due_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_incident_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id),
  actor_name VARCHAR(160) NOT NULL,
  actor_role VARCHAR(40) NOT NULL,
  action VARCHAR(60) NOT NULL,
  from_status VARCHAR(24),
  to_status VARCHAR(24),
  note TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_security_incident_history_immutable ON security_incident_history;
CREATE TRIGGER trg_security_incident_history_immutable
  BEFORE UPDATE OR DELETE ON security_incident_history
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_modification();

CREATE TABLE IF NOT EXISTS threat_indicators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  indicator VARCHAR(255) NOT NULL,
  indicator_type VARCHAR(24) NOT NULL CHECK (indicator_type IN ('IP', 'DOMAIN', 'URL', 'HASH')),
  provider VARCHAR(40) NOT NULL CHECK (provider IN (
    'ABUSEIPDB', 'ALIENVAULT_OTX', 'VIRUSTOTAL', 'OPENCTI', 'MISP', 'INTERNAL'
  )),
  confidence_score INTEGER NOT NULL CHECK (confidence_score BETWEEN 0 AND 100),
  threat_type VARCHAR(80) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  false_positive BOOLEAN NOT NULL DEFAULT FALSE,
  false_positive_reason TEXT,
  manual_review_status VARCHAR(24) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (
    manual_review_status IN ('PENDING_REVIEW', 'REVIEWED_SAFE', 'APPROVED_FOR_BLOCK')
  ),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  matched_count INTEGER NOT NULL DEFAULT 0,
  last_matched_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, indicator, provider)
);

CREATE TABLE IF NOT EXISTS security_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL,
  category VARCHAR(32) NOT NULL CHECK (category IN ('THREAT_INTEL', 'NOTIFICATION')),
  display_name VARCHAR(120) NOT NULL,
  endpoint_url VARCHAR(255) NOT NULL DEFAULT '',
  api_key_encrypted TEXT,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_sync_at TIMESTAMPTZ,
  last_status VARCHAR(40) NOT NULL DEFAULT 'UNCONFIGURED',
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, provider)
);

CREATE TABLE IF NOT EXISTS security_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  request_code VARCHAR(40) NOT NULL UNIQUE,
  action_type VARCHAR(50) NOT NULL CHECK (action_type IN (
    'REVOKE_SESSIONS', 'SUSPEND_ACCOUNT', 'FORCE_PASSWORD_RESET', 'REQUIRE_MFA_REENROLL',
    'BLOCK_IP', 'DISABLE_API_CREDENTIAL', 'ESCALATE_INCIDENT', 'BREAK_GLASS_EMERGENCY',
    'CLOSE_CRITICAL_INCIDENT'
  )),
  target_type VARCHAR(40) NOT NULL,
  target_id VARCHAR(120),
  target_label VARCHAR(200) NOT NULL,
  reason TEXT NOT NULL,
  incident_id UUID REFERENCES security_incidents(id) ON DELETE SET NULL,
  requested_by UUID NOT NULL REFERENCES users(id),
  requested_by_name VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED')
  ),
  approved_by UUID REFERENCES users(id),
  approved_by_name VARCHAR(160),
  decision_reason TEXT,
  step_up_verified BOOLEAN NOT NULL DEFAULT FALSE,
  decided_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  execution_outcome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
);

CREATE TABLE IF NOT EXISTS security_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(50) NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  dedup_key VARCHAR(160),
  group_count INTEGER NOT NULL DEFAULT 1,
  channel VARCHAR(24) NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'EMAIL', 'SMS')),
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'DELIVERED',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blocked_ips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  ip_address VARCHAR(64) NOT NULL,
  reason TEXT NOT NULL,
  indicator_id UUID REFERENCES threat_indicators(id) ON DELETE SET NULL,
  approval_id UUID REFERENCES security_approvals(id) ON DELETE SET NULL,
  blocked_by UUID REFERENCES users(id),
  expires_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, ip_address)
);

CREATE TABLE IF NOT EXISTS api_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  key_prefix VARCHAR(24) NOT NULL,
  key_hash CHAR(64) NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED', 'REVOKED')),
  created_by UUID REFERENCES users(id),
  last_used_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ,
  disabled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_vulnerabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  vuln_code VARCHAR(40) NOT NULL,
  title VARCHAR(200) NOT NULL,
  component VARCHAR(120) NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  cvss_score NUMERIC(3,1),
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REMEDIATION', 'MITIGATED', 'RESOLVED', 'ACCEPTED')),
  remediation_plan TEXT NOT NULL DEFAULT '',
  detected_source VARCHAR(80) NOT NULL DEFAULT 'POSTURE_SCAN',
  due_date DATE,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, vuln_code)
);

CREATE TABLE IF NOT EXISTS backup_recovery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  backup_code VARCHAR(40) NOT NULL UNIQUE,
  backup_type VARCHAR(40) NOT NULL CHECK (backup_type IN ('FULL_SNAPSHOT', 'INTEGRITY_VERIFY', 'AUDIT_EXPORT', 'RESTORE_TEST')),
  storage_engine VARCHAR(40) NOT NULL,
  checksum_sha256 CHAR(64),
  records_verified INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL CHECK (status IN ('HEALTHY', 'WARNING', 'FAILED')),
  details TEXT NOT NULL DEFAULT '',
  initiated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS endpoint_security_telemetry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  host_name VARCHAR(120) NOT NULL,
  device_role VARCHAR(60) NOT NULL,
  os_platform VARCHAR(80) NOT NULL,
  sensor_status VARCHAR(24) NOT NULL DEFAULT 'UNCONNECTED' CHECK (sensor_status IN ('ONLINE', 'DEGRADED', 'OFFLINE', 'UNCONNECTED')),
  malware_alerts_count INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, host_name)
);

CREATE TABLE IF NOT EXISTS security_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  policy_code VARCHAR(40) NOT NULL,
  title VARCHAR(160) NOT NULL,
  category VARCHAR(40) NOT NULL,
  enforcement_mode VARCHAR(32) NOT NULL DEFAULT 'ENFORCED' CHECK (enforcement_mode IN ('ENFORCED', 'AUDIT_ONLY', 'APPROVAL_REQUIRED')),
  summary TEXT NOT NULL,
  owner_role VARCHAR(40) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, policy_code)
);

CREATE INDEX IF NOT EXISTS idx_security_events_school_time ON security_events(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_cat_sev ON security_events(school_id, category, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_ip ON security_events(source_ip, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_corr ON security_events(correlation_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_alerts_fp ON security_alerts(school_id, fingerprint, status);
CREATE INDEX IF NOT EXISTS idx_security_incidents_status ON security_incidents(school_id, status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_notifications_dedup ON security_notifications(school_id, dedup_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_blocked_ips_lookup ON blocked_ips(school_id, ip_address, active);
CREATE INDEX IF NOT EXISTS idx_threat_indicators_lookup ON threat_indicators(school_id, indicator, false_positive, expires_at);
