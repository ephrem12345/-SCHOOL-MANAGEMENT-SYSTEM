# AMHSMS — Aykel Mesenado High School Management System (School Head / Director Portal)

Production-ready full-stack School Head / Director executive portal for **Aykel Mesenado High School, Ethiopia**.

## Architecture
- **Frontend (`frontend/`):** Next.js (App Router, TypeScript, Tailwind CSS) — Executive design system with collapsible 38-module permission-filtered sidebar, global search (`Ctrl+K`), spline attendance/performance analytics, Approval Center, Security Center, Reports/PDF/Excel exports, 7-language localization (`en`, `am`, `om`, `ti`, `so`, `aa`, `sid`), and Ethiopian/Gregorian dual calendars (`Africa/Addis_Ababa`).
- **Backend (`backend/`):** Node.js + Express + TypeScript — Argon2id password hashing, mandatory RFC 6238 TOTP MFA + AES-256-GCM encrypted secrets + hashed single-use recovery codes, opaque server-side sessions (`HttpOnly` cookies, 15-min idle timeout, CSRF protection, rotation), RBAC + ABAC authorization engine, step-up authentication, and tamper-resistant SHA-256 hash-chained audit logging.
- **Database (`backend/src/db/`):** PostgreSQL schema (`schema.sql`) with relational constraints, indexes, immutable audit triggers, and **PostgreSQL Row-Level Security (RLS)** on confidential counseling, health, safeguarding, and bank secret tables (`pg` for external PostgreSQL via `DATABASE_URL`, or `@electric-sql/pglite` real embedded PostgreSQL when `DATABASE_URL` is unset).

## Quick Start
1. Install dependencies:
   ```bash
   npm run install:all
   ```
2. Migrate & seed PostgreSQL (uses `DATABASE_URL` if set, or local `./data/amhsms-pgdata` PostgreSQL storage):
   ```bash
   npm --prefix backend run db:migrate
   npm --prefix backend run db:seed
   ```
3. Run development servers:
   ```bash
   npm run dev:backend
   npm run dev:frontend
   ```
4. Run automated security, integration, and frontend tests:
   ```bash
   npm test
   ```
5. Build production artifacts:
   ```bash
   npm run build
   ```
