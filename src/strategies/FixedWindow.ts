import { Redis } from 'ioredis';
import { RateLimitResult, StrategyOptions } from '../RateLimiter';

const FIXED_WINDOW_SCRIPT = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local current = tonumber(redis.call('GET', key) or '0')

if current >= limit then
  local ttl = redis.call('TTL', key)
  return {0, current, limit, ttl * 1000}
end

local count = redis.call('INCR', key)
if count == 1 then
  redis.call('PEXPIRE', key, window)
end

local ttl = redis.call('PTTL', key)
return {1, count, limit, ttl}
`;

export class FixedWindow {
  private sha: string | null = null;

  constructor(private redis: Redis) {}

  async init(): Promise<void> {
    this.sha = await this.redis.script('LOAD', FIXED_WINDOW_SCRIPT) as string;
  }

  async check(key: string, opts: StrategyOptions): Promise<RateLimitResult> {
    const { limit, windowMs } = opts;
    const now = Date.now();

    let result: number[];
    if (this.sha) {
      result = await this.redis.evalsha(this.sha, 1, key, String(limit), String(windowMs), String(now)) as number[];
    } else {
      result = await this.redis.eval(FIXED_WINDOW_SCRIPT, 1, key, String(limit), String(windowMs), String(now)) as number[];
    }

    const [allowed, current, , resetMs] = result;
    return {
      allowed: allowed === 1,
      remaining: Math.max(0, limit - current),
      resetMs: Date.now() + resetMs,
      limit,
      current,
    };
  }
}
