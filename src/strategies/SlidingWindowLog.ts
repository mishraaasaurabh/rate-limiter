import { Redis } from 'ioredis';
import { RateLimitResult, StrategyOptions } from '../RateLimiter';

// Sliding window log: stores exact timestamps of each request.
// Most accurate but highest memory cost — O(requests) per key.
const SLIDING_LOG_SCRIPT = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cutoff = now - window

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = tonumber(redis.call('ZCARD', key))

if count >= limit then
  local oldest = tonumber(redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')[2] or now)
  local resetIn = (oldest + window) - now
  return {0, count, limit, resetIn}
end

redis.call('ZADD', key, now, now .. '-' .. math.random(1000000))
redis.call('PEXPIRE', key, window)
count = count + 1

return {1, count, limit, window}
`;

export class SlidingWindowLog {
  private sha: string | null = null;

  constructor(private redis: Redis) {}

  async init(): Promise<void> {
    this.sha = await this.redis.script('LOAD', SLIDING_LOG_SCRIPT) as string;
  }

  async check(key: string, opts: StrategyOptions): Promise<RateLimitResult> {
    const { limit, windowMs } = opts;
    const now = Date.now();

    let result: number[];
    if (this.sha) {
      result = await this.redis.evalsha(this.sha, 1, key, String(limit), String(windowMs), String(now)) as number[];
    } else {
      result = await this.redis.eval(SLIDING_LOG_SCRIPT, 1, key, String(limit), String(windowMs), String(now)) as number[];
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
