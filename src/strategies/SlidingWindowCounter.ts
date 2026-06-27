import { Redis } from 'ioredis';
import { RateLimitResult, StrategyOptions } from '../RateLimiter';

// Sliding window counter: approximates the sliding window using two fixed-window
// buckets. Memory-efficient (2 keys per identifier) with ~1% error rate vs log.
const SLIDING_COUNTER_SCRIPT = `
local cur_key = KEYS[1]
local prev_key = KEYS[2]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local window_start = math.floor(now / window) * window
local elapsed = now - window_start
local prev_weight = (window - elapsed) / window

local cur_count = tonumber(redis.call('GET', cur_key) or '0')
local prev_count = tonumber(redis.call('GET', prev_key) or '0')

local weighted = prev_count * prev_weight + cur_count

if weighted >= limit then
  local reset_in = window - elapsed
  return {0, math.floor(weighted), limit, math.floor(reset_in)}
end

local new_count = redis.call('INCR', cur_key)
if new_count == 1 then
  redis.call('PEXPIRE', cur_key, window * 2)
end

weighted = prev_count * prev_weight + new_count
local reset_in = window - elapsed

return {1, math.floor(weighted), limit, math.floor(reset_in)}
`;

export class SlidingWindowCounter {
  private sha: string | null = null;

  constructor(private redis: Redis) {}

  async init(): Promise<void> {
    this.sha = await this.redis.script('LOAD', SLIDING_COUNTER_SCRIPT) as string;
  }

  async check(key: string, opts: StrategyOptions): Promise<RateLimitResult> {
    const { limit, windowMs } = opts;
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const curKey = `${key}:${windowStart}`;
    const prevKey = `${key}:${windowStart - windowMs}`;

    let result: number[];
    if (this.sha) {
      result = await this.redis.evalsha(this.sha, 2, curKey, prevKey, String(limit), String(windowMs), String(now)) as number[];
    } else {
      result = await this.redis.eval(SLIDING_COUNTER_SCRIPT, 2, curKey, prevKey, String(limit), String(windowMs), String(now)) as number[];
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
