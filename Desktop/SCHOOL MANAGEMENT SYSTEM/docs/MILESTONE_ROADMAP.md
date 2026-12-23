# AMHSMS Development Milestone Roadmap & Commit Progress Tracker

**Repository Target:** 1,200 meaningful, test-verified engineering commits  
**Current Progress:** **37 / 1,200 commits (3.1%)** *(as of Milestone 1 joined Teacher–Head attendance update)*  
**Engineering Rules:**
- Every commit represents real, atomic code, documentation, localization, or test work inside this project.
- No fake, empty, whitespace-only, or CHANGELOG-padding commits.
- Relevant automated tests (`npm --prefix backend test`, `npm --prefix frontend test`, TypeScript checks) must pass before committing.
- Existing commits are preserved monotonically (`no history rewriting`).
- Remote pushes (`origin`) occur only after `.gitignore`, untracked-file, and secret-pattern security verification passes.

---

## Completed Baseline & Recent Milestones (Commits 1–37)

| Range | Commit Count | Milestone Summary | Verification |
| --- | --- | --- | --- |
| Pre-Wave 1 Snapshot (`ea39ef4`) | 1 | Core AMHSMS backend, PostgreSQL/PGlite schemas, MFA/RBAC/ABAC/RLS, 26-portal scaffold, 7-language packs, Ethiopic calendar | Baseline test suite |
| Semester Gradebook & Portal Upgrades (`4591d9f`..`f84fdfe`) | 26 | Wave 2 semester grade sheets migration, Grade Review panel, Student/Parent/Teacher semester views, session hardening, i18n updates | Backend & frontend builds |
| Git Hygiene (`858cf0e`) | 1 | Added `*.tsbuildinfo` and `.env.*` (except `!.env.example`) to `.gitignore`; untracked `frontend/tsconfig.tsbuildinfo` | Verified via `git check-ignore` |
| Wave 1 Foundation & Tests (`f4ffd52`) | 1 | Added `wave1Schema.ts` migration, granted `messaging.use` to `HR_MANAGER`, fixed MFA login flows in `wave1Features.test.ts` & added `wave1Roles.test.ts` | `wave1Roles.test.ts` + `wave1Features.test.ts` |
| Wave 1 UI & i18n Parity (`8683a3b`) | 1 | Added `/change-password`, `/messages`, `/notifications`, aligned i18n keys across `en`/`am`/`om`/`ti`/`so`, pruned orphaned legacy teacher keys, fixed nav/routing tests | `npm --prefix frontend test` (4/4 files, 23/23 tests) |
| Teacher Attendance Overhaul (`13585f3`) | 1 | Enforced Director read-only SoD on `POST /academics/attendance`, added Morning/Afternoon session & Draft/Submit register (`TeacherAttendanceView.tsx`), 50% absence alert, trend & PDF reports | `teacherAttendance.test.ts` |
| Security & Vice Director Portals (`0d06b3e`) | 1 | Fixed `auth.permissions.has(...)` `Map` check, `dbProvider()` usage & `schools` SQL in `GET /portals/security`, wired `/portal/security` & `/portal/vice-director`, verified `portalIntegration.test.ts` | `portalIntegration.test.ts` (24/24) |
| Teacher Account & Security Settings (`1866863`) | 1 | Built `TeacherAccountView.tsx` (real profile updates, active session revocation, password change) with integration suite | `teacherAccount.test.ts` |
| Milestone Roadmap Documentation (`5ff2832`) | 1 | Added `docs/MILESTONE_ROADMAP.md` tracking real progress toward 1,200 meaningful commits | Full suite + security check |
| Joined Attendance Backend & Head Telemetry | 1 | Added shared `attendanceDashboardService.ts`, live Teacher-to-Head submit notifications, `GET /director/attendance-dashboard`, `overview-portal` sync, and joined integration tests | `teacherAttendance.test.ts` (3/3) + backend suite |
| School Head & Teacher Attendance UI Sync | 1 | Built `SchoolHeadAttendanceDashboard.tsx`, integrated into `/portal/director`, `/portal/vice-director`, and `/modules/attendance`, and upgraded Teacher Portal Dashboard & register sync status | `tsc --noEmit` + `npm --prefix frontend test` |
| Roadmap Update (`37 / 1,200`) | 1 | Updated `docs/MILESTONE_ROADMAP.md` progress count after joined Teacher–Head milestone | Full suite + security check |

---

## Planned Engineering Milestones (Target: 1,200 Commits)

| ID | Milestone Domain | Planned Commits | Completed | Remaining | Core Feature & Hardening Scope |
| --- | --- | --- | --- | --- | --- |
| **M1** | **Core Security, Wave 1 & Teacher Operations** | 100 | **37** | 63 | Auth/MFA/RBAC/RLS baseline, Wave 1 inbox/notifications/password policy, Teacher session attendance (`Morning`/`Afternoon`, `Draft`/`Submit`, >=50% alert, PDF export), live joined School Head Attendance Dashboard, real Teacher Settings, offline queue UI, E2E teacher workflow specs |
| **M2** | **Registrar, Admissions & SIS** | 100 | 0 | 100 | Online admissions validation, transfer workflows, Ethiopian grade promotion rules, class roster batch CSV import/validation, QR student ID generation & tests |
| **M3** | **Examinations, Gradebooks & Report Cards** | 100 | 0 | 100 | Subject/grade CA weighting templates, multi-stage grade approval workflows, signed report card PDF batch generation, QR transcript verification portal |
| **M4** | **Ethiopian Finance, Chapa & Payroll** | 100 | 0 | 100 | Term fee invoicing, Chapa payment webhook idempotency & signature verification tests, cashier shift variance controls, Proclamation 1395/2025 payslip PDFs, procurement 3-way match |
| **M5** | **Timetabling, Exam Seating & Substitutions** | 100 | 0 | 100 | Zero-conflict schedule solver optimization, invigilator room allocation UI, substitute teacher dispatch notifications, Ethiopian calendar holiday exclusions |
| **M6** | **Welfare, RLS Clinic, Counseling & Discipline** | 100 | 0 | 100 | Nurse RLS allergy/immunization alerts, SEN accommodation review schedule, restorative conduct mediation workflows, confidential escalation audit trails |
| **M7** | **Campus Operations (Library, Lab, ICT, Sports, Transport)** | 100 | 0 | 100 | Barcode circulation & fine-to-finance ledger sync, lab chemical inventory expiry checks, ICT helpdesk SLA queues, fleet route manifests, co-curricular club rosters |
| **M8** | **SOC Threat Detection & Internal Audit** | 100 | 0 | 100 | Anomaly correlation rule tuning, dual-control emergency containment playbooks, audit hash-chain CLI verifier, strict CSP/OWASP regression tests |
| **M9** | **7-Language Localization & Accessibility** | 100 | 0 | 100 | Resolve `HUMAN_REVIEW_ITEMS` translations across `am`, `om`, `ti`, `so`, `aa`, `sid`, keyboard-only navigation & WCAG 2.1 AA contrast compliance, Ethiopic print testing |
| **M10** | **Analytics, Governance Board & Executive KPIs** | 100 | 0 | 100 | Cohort retention & pass-rate trend analytics, early-warning intervention tracking, PTSA board resolutions & MoE SIP compliance export bundles |
| **M11** | **Database Scalability, Migrations & CI/CD** | 100 | 0 | 100 | External PostgreSQL connection pooling benchmarks, reversible migration verification, encrypted backup/restore drills, automated CI test & secret-scan workflows |
| **M12** | **Performance, E2E Coverage & v1.0 Release** | 100 | 0 | 100 | Next.js bundle splitting, query index tuning, API v1 OpenAPI contract test parity, rate-limit hardening, production deployment runbooks |
| **Total** | **All AMHSMS Milestones (M1–M12)** | **1,200** | **34** | **1,166** | Full-featured, security-verified school management platform |

---

## Pre-Commit & Pre-Push Verification Gates

1. **Before every backend commit:** `npx --prefix backend vitest run <relevant-test-files>` and `npm --prefix backend run build`.
2. **Before every frontend commit:** `.\frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit` and `npm --prefix frontend test`.
3. **Before any milestone push to GitHub:**
   - Verify no `.env*`, `data/`, `node_modules/`, `.next/`, `dist/`, or private key artifacts are tracked (`git ls-files`).
   - Run secret/credential regex scan across working tree and commit diffs.
   - Run complete `npm --prefix backend test` and `npm --prefix frontend test`.
