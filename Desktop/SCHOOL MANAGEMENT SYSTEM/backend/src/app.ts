import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { type DbClient, getDb } from './db/connection.js';
import { env } from './config/env.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createDirectorRouter } from './routes/directorRoutes.js';
import { createApprovalRouter } from './routes/approvalRoutes.js';
import { createReportRouter } from './routes/reportRoutes.js';
import { createSecurityRouter } from './routes/securityRoutes.js';
import { createConfidentialRouter } from './routes/confidentialRoutes.js';
import { createSocRouter } from './routes/socRoutes.js';
import { createPublicRouter, createRegistrarRouter } from './routes/registrarRoutes.js';
import { createAcademicsRouter } from './routes/academicsRoutes.js';
import { createFinanceRouter } from './routes/financeRoutes.js';
import { createPortalsRouter } from './routes/portalsRoutes.js';
import { createGovernanceAcademicRouter } from './routes/governanceAcademicRoutes.js';
import { createHrProcurementCashierRouter } from './routes/hrProcurementCashierRoutes.js';
import { createCampusOperationsRouter } from './routes/campusOperationsRoutes.js';
import { createWelfareRouter } from './routes/welfareRoutes.js';
import { createWorkflowCommsSystemRouter } from './routes/workflowCommsSystemRoutes.js';
import { createSportsRouter } from './routes/sportsRoutes.js';
import { createQrAttendanceRouter } from './routes/qrAttendanceRoutes.js';
import { createNotificationRouter } from './routes/notificationRoutes.js';
import { createChapaRouter } from './routes/chapaRoutes.js';
import { createSocRequestGuard } from './middleware/socMiddleware.js';
import { createResponseLocalizerMiddleware } from './utils/errorLocalization.js';

function mountVersionedApiRoutes(
  app: express.Express,
  prefix: '/api' | '/api/v1',
  dbProvider: () => Promise<DbClient>
) {
  app.get(`${prefix}/health`, async (_req, res) => {
    try {
      const db = await dbProvider();
      await db.query('SELECT 1');
      res.json({
        status: 'ok',
        service: 'AMHSMS Portal API',
        version: 'v1',
        databaseEngine: db.engine,
        timezone: env.schoolTimezone,
      });
    } catch {
      res.status(503).json({ status: 'degraded', error: 'Database unavailable' });
    }
  });

  app.use(prefix, createResponseLocalizerMiddleware());
  app.use(prefix, createSocRequestGuard(dbProvider));

  app.use(`${prefix}/auth`, createAuthRouter(dbProvider));
  app.use(`${prefix}/public`, createPublicRouter(dbProvider));
  app.use(`${prefix}/registrar`, createRegistrarRouter(dbProvider));
  app.use(`${prefix}/academics`, createAcademicsRouter(dbProvider));
  app.use(`${prefix}/finance`, createFinanceRouter(dbProvider));
  app.use(`${prefix}/portals`, createPortalsRouter(dbProvider));
  app.use(`${prefix}/director`, createDirectorRouter(dbProvider));
  app.use(`${prefix}/approvals`, createApprovalRouter(dbProvider));
  app.use(`${prefix}/reports`, createReportRouter(dbProvider));
  app.use(`${prefix}/security/soc`, createSocRouter(dbProvider));
  app.use(`${prefix}/security`, createSecurityRouter(dbProvider));
  app.use(`${prefix}/confidential`, createConfidentialRouter(dbProvider));
  app.use(prefix, createGovernanceAcademicRouter(dbProvider));
  app.use(prefix, createHrProcurementCashierRouter(dbProvider));
  app.use(prefix, createCampusOperationsRouter(dbProvider));
  app.use(prefix, createWelfareRouter(dbProvider));
  app.use(prefix, createWorkflowCommsSystemRouter(dbProvider));
  app.use(`${prefix}/sports`, createSportsRouter(dbProvider));
  app.use(`${prefix}/qr-attendance`, createQrAttendanceRouter(dbProvider));
  app.use(`${prefix}/notifications`, createNotificationRouter(dbProvider));
  app.use(`${prefix}/chapa`, createChapaRouter(dbProvider));
}

export function createApp(dbProvider: () => Promise<DbClient> = getDb) {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: env.frontendOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-csrf-token', 'x-amhsms-lang', 'Accept-Language'],
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '8mb' }));

  mountVersionedApiRoutes(app, '/api/v1', dbProvider);
  mountVersionedApiRoutes(app, '/api', dbProvider);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message =
      err instanceof Error && !env.isProduction
        ? err.message
        : 'Internal server error';
    if (!env.isProduction) {
      console.error('[API Error]', err instanceof Error ? err.message : 'Unknown error');
    }
    res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
  });

  return app;
}
