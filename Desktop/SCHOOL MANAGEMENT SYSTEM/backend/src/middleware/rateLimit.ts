import type { Request, Response, NextFunction } from 'express';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
  message?: string;
}) {
  const buckets = new Map<string, Bucket>();

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : `${req.ip ?? 'unknown'}:${req.path}`;

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      if (req.db) {
        recordSecurityEvent(req.db, {
          eventCode: 'RATE_LIMIT_EXCEEDED',
          category: 'NETWORK',
          severity: 'MEDIUM',
          detectionSource: 'RATE_LIMITER',
          sourceIp: String(req.ip || req.socket.remoteAddress || '127.0.0.1'),
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 429,
          userAgent: String(req.headers['user-agent'] || 'Unknown'),
          summary: `Rate limit exceeded on ${req.method} ${req.originalUrl}.`,
        }).catch(() => undefined);
      }
      res.status(429).json({
        error: options.message ?? 'Too many authentication attempts. Please try again later.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: Math.max(1, retryAfterSec),
      });
      return;
    }

    existing.count += 1;
    next();
  };

  return Object.assign(middleware, {
    resetAll: () => buckets.clear(),
  });
}
