# AMHSMS Enterprise Architecture, API Runbook & Traceability Documentation

**Institution:** Aykel Mesenado High School (`AMHS-ET-01`), Amhara Region, Ethiopia (`Africa/Addis_Ababa`, Grades 9–12, Dual Ethiopian & Gregorian Calendars)  
**Frontend:** Next.js 15.5.29 App Router (`http://localhost:3000`)  
**Backend:** Node.js + TypeScript + Express REST API (`/api/v1/*` and `/api/*`, `http://localhost:4000`)  
**Database Engine:** Embedded PostgreSQL via PGlite (`backend/data/amhsms-pgdata`) or PostgreSQL (`DATABASE_URL`)

---

## 1. Reference Systems & Evidence Scope

Three public school management platforms were analyzed from verifiable public pages and open-source repositories:
1. **Gibbon** (`https://gibbonedu.org/`, `https://github.com/GibbonEdu/core` `v31.0.00`, GPL-3.0) — PHP/MySQL modular architecture (`28` modules, `26` Domain services, `208` SQL tables in `gibbon.sql`). No first-party live demo hosted.
2. **OpenEduCat** (`https://openeducat.org/`, `https://openeducat.org/demo/`, `https://github.com/openeducat/openeducat_erp` `19.0`, LGPL-3.0) — Odoo-based Community modules (`13` core modules) verified; interactive demo (`/demo/`) and commercial Enterprise add-ons (OMR, Face/Biometric attendance, AI generators, Hostel, Convocation) are gated (`NOT ACCESSIBLE IN REFERENCE`).
3. **GegoK12** (`https://gegok12.com/`, `https://gegok12.com/school-software-demo`, `https://github.com/Gego-K12/gegok12` `v2.1.1`, MIT + Pro commercial plugins) — Laravel 12/Vue (`172` migrations, `108` models, `17` route groups) verified; hosted demo (`/school-software-demo/`) requires manual Wufoo form request and `14` commercial Pro plugins reside outside the MIT repository (`NOT ACCESSIBLE IN REFERENCE`).

Modules outside Ethiopian secondary school scope (**Hostel**, **University CBCS/Convocation**, **Twilio Paid SMS**, **SaaS Multi-Tenant Billing**, **Razorpay Gateway**) are explicitly documented as `NOT APPLICABLE TO AMHSMS`.

---

## 2. System & Security Architecture

### 2.1 Frontend (`frontend/src/app/`)
- **Public Website Routes (`PublicLayout`):** `/home` (School landing overview), `/about` (Grades 9–12 streams & academic calendar), `/contact` (public inquiry intake), `/apply` (online admissions & masked status tracker). Root `/` redirects unauthenticated visitors to `/login`.
- **Authentication & Personal Routes:** `/login` (bilingual Argon2id + TOTP QR enrollment + recovery codes), `/recovery`, `/profile` (profile editor + active session viewer & Step-Up revocation), `/settings` (language/calendar preferences + authorized school settings/MoE scale configuration), `/access-denied`.
- **Executive Views (`DIRECTOR` / `VICE_DIRECTOR`):** `/dashboard`, `/academics`, `/students`, `/staff`, `/exams`, `/finance`, `/departments`, `/approvals`, `/announcements`, `/reports`, `/security`, `/modules/[slug]`.
- **All 26 Operational Portal Pages (`frontend/src/app/portal/`):**
  1. Governance (`/portal/governance`)
  2. Executive Director (`/dashboard`)
  3. Academic Affairs (`/portal/academic-affairs`)
  4. Registrar (`/portal/registrar` — includes Alumni Directory tab)
  5. Teacher (`/portal/teacher` — includes Lesson Plans tab & offline attendance queue)
  6. Subject Department (`/portal/department-head`)
  7. Grade & Section (`/portal/grade-section`)
  8. Student (`/portal/student`)
  9. Parent (`/portal/parent`)
  10. Examination (`/portal/examination`)
  11. Attendance (`/portal/attendance`)
  12. Library (`/portal/library` — includes Borrow Reservation Queue)
  13. Science Laboratory (`/portal/laboratory`)
  14. Finance (`/portal/finance`)
  15. Cashier (`/portal/cashier`)
  16. Human Resources (`/portal/hr`)
  17. Procurement & Store (`/portal/procurement`)
  18. Health (`/portal/health` — strict `NURSE` RLS isolation)
  19. Counseling (`/portal/counseling` — strict `COUNSELOR` RLS isolation)
  20. Discipline (`/portal/discipline`)
  21. ICT & Computer Lab (`/portal/ict`)
  22. Sports & Clubs (`/portal/clubs`)
  23. Transport Fleet (`/portal/transport`)
  24. Security & Facilities (`/portal/facilities`)
  25. Quality Assurance (`/portal/quality-assurance`)
  26. System Administration & Security (`/portal/system-admin` + `/security`)

### 2.2 Backend Modular Architecture (`backend/src/`)
- **Route Modules (`backend/src/routes/`):** `authRoutes.ts`, `directorRoutes.ts`, `registrarRoutes.ts`, `academicsRoutes.ts`, `financeRoutes.ts`, `portalsRoutes.ts`, `approvalRoutes.ts`, `reportRoutes.ts`, `securityRoutes.ts`, `socRoutes.ts`, `confidentialRoutes.ts`, `governanceAcademicRoutes.ts`, `hrProcurementCashierRoutes.ts`, `campusOperationsRoutes.ts`, `welfareRoutes.ts`, `workflowCommsSystemRoutes.ts`.
- **Versioned API & OpenAPI Docs:** All route modules mount on both `/api/v1/*` (versioned) and `/api/*` (legacy compatibility). Interactive schema documentation is served at `GET /api/v1/docs.json` and `GET /api/v1/docs`.
- **Security Controls Preserved & Extended:**
  - Argon2id password hashing + breached password checks (`passwordPolicy.ts`).
  - AES-256-GCM encrypted TOTP secrets (`MFA_ENCRYPTION_KEY` required non-default in `NODE_ENV=production`), `5`-step lockout, replay blocking (`mfa_last_used_step`), scrypt hashed single-use recovery codes.
  - Mandatory `is_privileged = true` first-time TOTP enrollment on sensitive roles (`DIRECTOR`, `VICE_DIRECTOR`, `GOVERNANCE`, `ACADEMIC_AFFAIRS`, `FINANCE_OFFICER`, `CASHIER`, `PROCUREMENT_OFFICER`, `NURSE`, `COUNSELOR`, `SYSTEM_ADMIN`, `SECURITY_OFFICER`, `AUDITOR`).
  - CSRF tokens (`x-csrf-token`), HttpOnly cookies, default-deny RBAC, object-level ABAC (`canAccessStudentRecord`, `canTeacherManageClass`, `department_id`, `grade_id`), SoD (`requester_id !== actor_id`, `SYSTEM_ADMIN` excluded from `security_reports.view_authorized`), magic-byte + MIME file upload guard (`fileService.ts`), PostgreSQL forced RLS on `confidential_records`, `health_clinic_visits`, and `counseling_sessions`, and SHA-256 hash-chained `audit_logs` with `UPDATE`/`DELETE` immutability triggers.

---

## 3. Database Architecture, Migrations & Backup Runbook

- **Live Schema Expansion:** Forward migration `002_enterprise_26_portals` (`backend/src/db/enterpriseSchema.ts`) expands the PostgreSQL/PGlite database non-destructively alongside core `schema.sql` and `schoolModulesSchema.ts` tables, reaching **114 tables**, **29 roles**, and **125 permissions**.
- **Pre-Migration Backup Strategy:**
  1. Stop running backend Node processes before copying PGlite storage files (`backend/data/amhsms-pgdata`).
  2. Copy `backend/data/amhsms-pgdata` to `backend/data/backups/<timestamp>`.
  3. Verify backup integrity in isolation by opening a copy or running read queries + `verifyAuditChain(db)`.
- **Safe Rollback Procedure:**
  - `rollbackEnterpriseMigrations(db)` drops only tables added in `002_enterprise_26_portals` and cleans the `schema_migrations` ledger row while preserving all `160` student records, core institutional data, and user MFA/audit tables.

---

## 4. Inter-Portal Workflows (`inter_portal_workflows`)

Typed, permission-checked handoffs enforce portal boundaries (`SUBMITTED` -> `ACKNOWLEDGED` / `APPROVED` / `RETURNED` / `REJECTED`):
- `TEACHER_TO_ACADEMIC_AFFAIRS` (lesson plans & instructional reports)
- `TEACHER_TO_PARENT` (scoped student progress updates)
- `PARENT_TO_TEACHER` (linked-child inquiries via `guardian_student_links`)
- `STUDENT_TO_TEACHER` (student academic Q&A)
- `REGISTRAR_TO_ACADEMIC_AFFAIRS` (admissions & cohort rollover summaries)
- `CASHIER_TO_FINANCE` (shift cash drawer reconciliations)
- `FINANCE_TO_DIRECTOR` (payroll & budget approval submissions)
- `DEPT_HEAD_TO_DIRECTOR` (departmental performance scorecards)
- `SYSADMIN_TO_SECURITY_OFFICER` (technical & security incident escalation)

---

## 5. Application Startup & Verification Commands

```bash
# Run migrations and idempotent seeds (with backend stopped)
npm --prefix backend run db:migrate
npm --prefix backend run db:seed

# Run automated test suites (backend + frontend)
npm test

# Build backend & frontend
npm --prefix backend run build
npm --prefix frontend run build

# Start servers
npm --prefix backend run dev
npm --prefix frontend run dev
```

- **Frontend URL:** `http://localhost:3000`
- **Backend URL:** `http://localhost:4000` (API base `/api/v1` and `/api`, OpenAPI docs `/api/v1/docs`)
