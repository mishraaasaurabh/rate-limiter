import { Redis } from 'ioredis';
import { FixedWindow } from './strategies/FixedWindow';
import { SlidingWindowLog } from './strategies/SlidingWindowLog';
import { SlidingWindowCounter } from './strategies/SlidingWindowCounter';
import { TokenBucket } from './strategies/TokenBucket';

export type Strategy = 'fixed-window' | 'sliding-window-log' | 'sliding-window-counter' | 'token-bucket';

export interface StrategyOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetMs: number;
  limit: number;
  current: number;
}

export interface RateLimiterConfig {
  redis: Redis;
  strategy: Strategy;
  limit: number;
  windowMs: number;
  keyPrefix?: string;
}

export class RateLimiter {
  private strategy: FixedWindow | SlidingWindowLog | SlidingWindowCounter | TokenBucket;
  private opts: StrategyOptions;
  private keyPrefix: string;
  private ready = false;

  constructor(private config: RateLimiterConfig) {
    this.opts = { limit: config.limit, windowMs: config.windowMs };
    this.keyPrefix = config.keyPrefix ?? 'rl';

    switch (config.strategy) {
      case 'fixed-window':
        this.strategy = new FixedWindow(config.redis);
        break;
      case 'sliding-window-log':
        this.strategy = new SlidingWindowLog(config.redis);
        break;
      case 'sliding-window-counter':
        this.strategy = new SlidingWindowCounter(config.redis);
        break;
      case 'token-bucket':
        this.strategy = new TokenBucket(config.redis);
        break;
    }
  }

  async init(): Promise<void> {
    await this.strategy.init();
    this.ready = true;
  }

  async check(identifier: string): Promise<RateLimitResult> {
    if (!this.ready) await this.init();
    const key = `${this.keyPrefix}:${this.config.strategy}:${identifier}`;
    return this.strategy.check(key, this.opts);
  }
}
