import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env } from '../config/env.js';
import { runSchoolModulesMigrations } from './schoolModulesSchema.js';
import { runEnterpriseMigrations, runI18nMigrations } from './enterpriseSchema.js';
import { runPhase2Migrations } from './phase2Schema.js';
import { runWave1Migrations } from './wave1Schema.js';
import { runWave2Migrations } from './wave2Schema.js';

export interface QueryResult<T extends QueryResultRow = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbExecutor {
  query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

export interface DbClient extends DbExecutor {
  exec(sql: string): Promise<void>;
  withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  withRlsContext<T>(
    ctx: { userId: string; userRole: string },
    fn: (tx: DbExecutor) => Promise<T>
  ): Promise<T>;
  close(): Promise<void>;
  readonly engine: 'pg' | 'pglite';
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

class PgAdapter implements DbClient {
  readonly engine = 'pg' as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    const res = await this.pool.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx: DbExecutor = {
        async query<R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) {
          const res = await client.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
        },
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async withRlsContext<T>(
    ctx: { userId: string; userRole: string },
    fn: (tx: DbExecutor) => Promise<T>
  ): Promise<T> {
    return this.withTransaction(async (tx) => {
      await tx.query(
        `SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)`,
        [ctx.userId, ctx.userRole]
      );
      // Enforce non-superuser RLS role when present
      await tx.query(
        `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amhsms_app') THEN EXECUTE 'SET LOCAL ROLE amhsms_app'; END IF; END $$;`
      );
      return fn(tx);
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PgliteAdapter implements DbClient {
  readonly engine = 'pglite' as const;
  private db: PGlite;
  private txChain: Promise<void> = Promise.resolve();

  constructor(dataDir?: string) {
    this.db = dataDir ? new PGlite(dataDir) : new PGlite();
  }

  async ready(): Promise<void> {
    await this.db.waitReady;
  }

  async query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    const res = await this.db.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }

  async withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    // Serialize transactions on PGlite single connection to avoid nested BEGIN
    const previous = this.txChain;
    let release!: () => void;
    this.txChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      await this.db.exec('BEGIN');
      const tx: DbExecutor = {
        query: async <R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await this.db.query<R>(sql, params);
          return {
            rows: res.rows,
            rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
          };
        },
      };
      const result = await fn(tx);
      await this.db.exec('COMMIT');
      return result;
    } catch (error) {
      await this.db.exec('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      release();
    }
  }

  async withRlsContext<T>(
    ctx: { userId: string; userRole: string },
    fn: (tx: DbExecutor) => Promise<T>
  ): Promise<T> {
    return this.withTransaction(async (tx) => {
      await tx.query(
        `SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)`,
        [ctx.userId, ctx.userRole]
      );
      await tx.query(
        `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amhsms_app') THEN EXECUTE 'SET LOCAL ROLE amhsms_app'; END IF; END $$;`
      );
      return fn(tx);
    });
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

let singletonDb: DbClient | null = null;

export async function createDbClient(options?: {
  databaseUrl?: string;
  pgliteDir?: string;
  inMemory?: boolean;
}): Promise<DbClient> {
  const url = options?.databaseUrl ?? env.databaseUrl;
  if (url) {
    const adapter = new PgAdapter(url);
    await adapter.query('SELECT 1');
    return adapter;
  }

  if (options?.inMemory) {
    const adapter = new PgliteAdapter();
    await adapter.ready();
    return adapter;
  }

  const dataDir = path.resolve(options?.pgliteDir ?? env.pgliteDataDir);
  await fs.mkdir(dataDir, { recursive: true });
  // Clear stale lock files left behind by abrupt process termination
  for (const lockFile of ['postmaster.pid', '.s.PGSQL.5432.lock', '.s.PGSQL.5432.lock.out']) {
    await fs.rm(path.join(dataDir, lockFile), { force: true }).catch(() => undefined);
  }
  try {
    const adapter = new PgliteAdapter(dataDir);
    await adapter.ready();
    return adapter;
  } catch (err) {
    console.warn(
      '[DB] Local PGlite data directory failed unclean recovery; reinitializing fresh local PostgreSQL store:',
      err instanceof Error ? err.message : String(err)
    );
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.mkdir(dataDir, { recursive: true });
    const freshAdapter = new PgliteAdapter(dataDir);
    await freshAdapter.ready();
    return freshAdapter;
  }
}

export async function getDb(): Promise<DbClient> {
  if (!singletonDb) {
    singletonDb = await createDbClient();
  }
  return singletonDb;
}

export async function closeDb(): Promise<void> {
  if (singletonDb) {
    await singletonDb.close();
    singletonDb = null;
  }
}

export async function runMigrations(db: DbClient): Promise<void> {
  let schemaPath = path.join(__dirname, 'schema.sql');
  try {
    await fs.access(schemaPath);
  } catch {
    schemaPath = path.resolve(__dirname, '../../src/db/schema.sql');
  }
  const schemaSql = await fs.readFile(schemaPath, 'utf8');
  await db.exec(schemaSql);
  await runSchoolModulesMigrations(db);
  await runEnterpriseMigrations(db);
  await runI18nMigrations(db);
  await runPhase2Migrations(db);
  await runWave1Migrations(db);
  await runWave2Migrations(db);

  // Create non-superuser RLS enforcement role when supported
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amhsms_app') THEN
        CREATE ROLE amhsms_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOLOGIN;
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END $$;
    DO $$
    BEGIN
      GRANT USAGE ON SCHEMA public TO amhsms_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO amhsms_app;
      REVOKE UPDATE, DELETE ON audit_logs FROM amhsms_app;
    EXCEPTION WHEN undefined_object OR insufficient_privilege THEN
      NULL;
    END $$;
  `);
}
