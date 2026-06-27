import { Request, Response, NextFunction } from 'express';
import { RateLimiter, Strategy } from './RateLimiter';
import { Redis } from 'ioredis';

export interface MiddlewareOptions {
  redis: Redis;
  strategy: Strategy;
  limit: number;
  windowMs: number;
  keyPrefix?: string;
  keyGenerator?: (req: Request) => string;
  onRejected?: (req: Request, res: Response) => void;
}

export function createRateLimitMiddleware(opts: MiddlewareOptions) {
  const limiter = new RateLimiter({
    redis: opts.redis,
    strategy: opts.strategy,
    limit: opts.limit,
    windowMs: opts.windowMs,
    keyPrefix: opts.keyPrefix,
  });

  const keyGen = opts.keyGenerator ?? ((req: Request) => req.ip ?? 'unknown');

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identifier = keyGen(req);
    const result = await limiter.check(identifier);

    res.setHeader('X-RateLimit-Limit', result.limit);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetMs / 1000));
    res.setHeader('X-RateLimit-Strategy', opts.strategy);

    if (!result.allowed) {
      res.setHeader('Retry-After', Math.ceil((result.resetMs - Date.now()) / 1000));
      if (opts.onRejected) {
        opts.onRejected(req, res);
        return;
      }
      res.status(429).json({
        error: 'Too Many Requests',
        retryAfter: Math.ceil((result.resetMs - Date.now()) / 1000),
        strategy: opts.strategy,
      });
      return;
    }

    next();
  };
}
