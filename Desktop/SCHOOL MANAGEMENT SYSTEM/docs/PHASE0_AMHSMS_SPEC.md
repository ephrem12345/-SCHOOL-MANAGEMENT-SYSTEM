# Phase 0 Authoritative Architecture & Requirements Specification
**System:** Aykel Mesenado High School Management System (AMHSMS)  
**Institution:** Aykel Mesenado High School, Chilga / Aykel, Amhara Region, Ethiopia  
**Module:** School Head / Director Executive Portal  
**Timezone:** `Africa/Addis_Ababa` (UTC+03:00)  
**Calendars:** Ethiopian Calendar (primary institutional display) & Gregorian Calendar (dual support)  
**Supported Languages:** English (`en`), Amharic (`am`), Afaan Oromo (`om`), Tigrinya (`ti`), Somali (`so`), Afar (`aa`), Sidama (`sid`)

---

## 1. System Topology (Matching Visual Architecture Blueprint)
- **Frontend (`frontend/`):** Next.js (App Router, React, TypeScript, Tailwind CSS) serving the executive dashboard, 38-item permission-filtered responsive sidebar, approval workflows, reporting/analytics, security center, and multilingual UI.
- **Backend (`backend/`):** Node.js + Express (TypeScript) REST API implementing strict input validation (`zod`), Argon2id password hashing, RFC 6238 TOTP MFA + hashed single-use recovery codes, opaque server-side sessions (`HttpOnly` cookie + SHA-256 DB lookup), CSRF protection, RBAC + ABAC policy engine, step-up reauthentication, tamper-evident hash-chained audit logging, and real PDF/Excel report generation.
- **Database (`backend/src/db/`):** PostgreSQL as the single source of truth (`pg` for external/production PostgreSQL via `DATABASE_URL`, with `@electric-sql/pglite` real PostgreSQL WASM engine for local zero-dependency runtime & isolated integration tests). Enforces foreign keys, check constraints, transactions, indexes, audit immutability triggers, and Row-Level Security (RLS) on classified records.

---

## 2. Institutional Profile & Academic Structure
- **School Code:** `AMHS-ET-01`
- **Academic Year:** `2018 E.C.` (`2025/2026 G.C.`), Active Term: `Semester 2`
- **Grades:** Grade 9, Grade 10, Grade 11 (Natural & Social streams), Grade 12 (Natural & Social streams)
- **Sections:** 24 active sections (`9A–9F`, `10A–10F`, `11N-A–11N-C`, `11S-A–11S-C`, `12N-A–12N-C`, `12S-A–12S-C`)
- **13 Core Operational Departments:**
  1. Academic Affairs
  2. Registrar
  3. Examination
  4. Attendance
  5. Finance
  6. Human Resources (HR)
  7. Library
  8. Laboratory
  9. ICT
  10. Student Welfare
  11. Procurement
  12. Facilities
  13. Quality Assurance

---

## 3. RBAC + ABAC Authorization Matrix

### Roles
- `DIRECTOR`: School Head / Director (provisioned solely by audited administration; cannot self-register or self-escalate).
- `VICE_DIRECTOR`: Academic / Administrative Vice Director.
- `FINANCE_OFFICER`: School Finance & Budget Officer.
- `HR_MANAGER`: Human Resources Manager.
- `EXAM_COORDINATOR`: Examination & Assessment Coordinator.
- `REGISTRAR`: Student Records & Admissions Registrar.
- `TEACHER`: Classroom Instructor.
- `COUNSELOR`: Student Counseling & Safeguarding Specialist (holds access to classified welfare records denied to Director by default).
- `SYSTEM_ADMIN`: Infrastructure administrator (denied access to classified health/counseling/safeguarding/financial secret records by RLS).

### Director Permissions & ABAC Guardrails
Every API endpoint enforces **Permission (RBAC)** + **Context Policy (ABAC)**:
- `school_id` binding (`AMHS-ET-01` assignment)
- `academic_year_id` scoping
- `department_id` responsibility scope
- `data_classification` ceiling: Director default ceiling is `RESTRICTED`; `CONFIDENTIAL` and `TOP_SECRET_SAFEGUARDING` records (raw medical/health files, counseling notes, safeguarding investigation files, raw staff/school bank routing secrets) are **blocked** unless an explicit, time-limited, justified `emergency_access_grants` row exists and is logged.
- `approval_limit_etb`: Director standard limit `250,000.00 ETB`; transactions above `50,000.00 ETB` require **Step-Up Authentication**.
- `separation_of_duties`: No actor (`requester_id === actor_id`) may approve, verify, or reverse their own submitted request.

---

## 4. Security & Authentication Policy
- **Passwords:** >= 12 characters, breached/common password rejection, username/name exclusion, Argon2id hashing.
- **MFA:** Mandatory TOTP (RFC 6238, SHA-1 6-digit 30s period, +/-1 step tolerance) with AES-256-GCM encrypted secret at rest, replay protection (`mfa_last_used_step`), and 10 hashed single-use recovery codes.
- **Sessions:** 32-byte random opaque ID stored as SHA-256 hash in PostgreSQL, delivered via `HttpOnly` cookie (`amhsms_sid`), `SameSite=Lax`, `Secure` in production. 15-minute idle timeout, 8-hour absolute lifetime, concurrent session limit (max 3 active sessions), rotation on login/MFA/step-up/password change.
- **CSRF:** Per-session synchronizer token verified on all state-changing HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`).
- **Step-Up Reauthentication:** Required within 5 minutes for password change, MFA/recovery change, high-value approvals (> 50,000 ETB), examination result final approvals, restricted data exports, delegated authority changes, and session/account revocations.
- **Audit Trail:** Append-only `audit_logs` protected by PostgreSQL trigger rejecting `UPDATE`/`DELETE` + SHA-256 hash chain (`prev_hash` -> `entry_hash`).
