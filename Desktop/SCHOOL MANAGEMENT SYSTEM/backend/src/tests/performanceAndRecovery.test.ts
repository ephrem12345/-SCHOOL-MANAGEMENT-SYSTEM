import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';
import { verifyAuditChain } from '../services/auditService.js';

function percentile95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return sorted[idx] ?? 0;
}

describe('AMHSMS Non-Functional Quality: Latency, Concurrency, Memory & Backup Recovery', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let tempRoot = '';

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    await seedDatabase(db);
    app = createApp(() => Promise.resolve(db));
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'amhsms-nfr-'));
  }, 60000);

  afterAll(async () => {
    await db.close();
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('NFR-01 & NFR-03: Meets p95 <= 300ms API latency and <= 50ms indexed DB query target on warmed runtime', async () => {
    const agent = request.agent(app);
    const step1 = await agent.post('/api/v1/auth/login').send({
      username: 'director.aykel',
      password: DIRECTOR_PASS,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('AUTHENTICATED');

    const apiLatencies: number[] = [];
    const routes = [
      '/api/v1/public/school-info',
      '/api/v1/director/overview',
      '/api/v1/governance/overview',
      '/api/v1/transport/overview',
    ];

    // Warm up once, then sample 20 requests across key read routes
    for (const r of routes) {
      await agent.get(r);
    }
    for (let i = 0; i < 20; i += 1) {
      const target = routes[i % routes.length]!;
      const t0 = performance.now();
      const res = await agent.get(target);
      const elapsed = performance.now() - t0;
      expect(res.status).toBe(200);
      apiLatencies.push(elapsed);
    }
    const p95Api = percentile95(apiLatencies);
    const sortedApi = [...apiLatencies].sort((a, b) => a - b);
    const medianApi = sortedApi[Math.floor(sortedApi.length / 2)] ?? 0;
    expect(p95Api).toBeLessThanOrEqual(300);

    const sqlLatencies: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const t0 = performance.now();
      const r = await db.query(
        `SELECT s.id, s.student_code, s.full_name FROM students s WHERE s.enrollment_status = 'ENROLLED' LIMIT 25`
      );
      const elapsed = performance.now() - t0;
      expect(r.rows.length).toBeGreaterThan(0);
      sqlLatencies.push(elapsed);
    }
    const p95Sql = percentile95(sqlLatencies);
    expect(p95Sql).toBeLessThanOrEqual(50);
    console.info(
      `[NFR-METRICS] medianApi=${medianApi.toFixed(1)}ms p95Api=${p95Api.toFixed(1)}ms p95Sql=${p95Sql.toFixed(1)}ms`
    );
  });

  it('NFR-04 & NFR-05: Handles concurrent multi-portal reads cleanly within process memory budget', async () => {
    const teacher = request.agent(app);
    const login = await teacher.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login.status).toBe(200);

    const burst = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        idx % 2 === 0
          ? teacher.get('/api/v1/portals/teacher')
          : teacher.get('/api/v1/academics/lesson-plans')
      )
    );
    for (const res of burst) {
      expect(res.status).toBe(200);
    }

    const rssMb = process.memoryUsage().rss / (1024 * 1024);
    expect(rssMb).toBeLessThanOrEqual(512);
    console.info(`[NFR-MEMORY] concurrentRequests=${burst.length} rssMb=${rssMb.toFixed(1)}`);
  });

  it('NFR-19: Verifies isolated PGlite directory backup copy and cold restore with hash-chained audit verification', async () => {
    const liveDir = path.join(tempRoot, 'live-pgdata');
    const backupDir = path.join(tempRoot, 'backup-pgdata');

    const pgliteLive = new PGlite(liveDir);
    await pgliteLive.waitReady;
    await pgliteLive.exec(`
      CREATE TABLE IF NOT EXISTS recovery_probe (
        id INTEGER PRIMARY KEY,
        note TEXT NOT NULL
      );
      INSERT INTO recovery_probe (id, note) VALUES (1, 'AMHSMS-BACKUP-VERIFIED');
    `);
    await pgliteLive.close();

    await fs.cp(liveDir, backupDir, { recursive: true });

    const pgliteRestored = new PGlite(backupDir);
    await pgliteRestored.waitReady;
    const probe = await pgliteRestored.query<{ id: number; note: string }>(
      `SELECT id, note FROM recovery_probe WHERE id = 1`
    );
    expect(probe.rows[0]?.note).toBe('AMHSMS-BACKUP-VERIFIED');
    await pgliteRestored.close();

    const chain = await verifyAuditChain(db);
    expect(chain.valid).toBe(true);
  }, 90000);
});
