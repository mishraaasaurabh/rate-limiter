import { Redis } from 'ioredis';
import { RateLimitResult, StrategyOptions } from '../RateLimiter';

// Token bucket: allows bursting up to `limit` tokens, refills at rate=limit/windowMs.
// Best for bursty workloads. Stores {tokens, last_refill} atomically.
const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local tokens_per_ms = capacity / refill_rate

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])

if tokens == nil then
  tokens = capacity
  last_ts = now
end

local elapsed = now - last_ts
local refilled = elapsed * tokens_per_ms
tokens = math.min(capacity, tokens + refilled)
last_ts = now

if tokens < 1 then
  local wait_ms = math.ceil((1 - tokens) / tokens_per_ms)
  redis.call('HMSET', key, 'tokens', tokens, 'ts', last_ts)
  redis.call('PEXPIRE', key, refill_rate * 2)
  return {0, 0, capacity, wait_ms}
end

tokens = tokens - 1
redis.call('HMSET', key, 'tokens', tokens, 'ts', last_ts)
redis.call('PEXPIRE', key, refill_rate * 2)

local refill_in = math.ceil((capacity - tokens) / tokens_per_ms)
return {1, math.floor(tokens), capacity, refill_in}
`;

export class TokenBucket {
  private sha: string | null = null;

  constructor(private redis: Redis) {}

  async init(): Promise<void> {
    this.sha = await this.redis.script('LOAD', TOKEN_BUCKET_SCRIPT) as string;
  }

  async check(key: string, opts: StrategyOptions): Promise<RateLimitResult> {
    const { limit, windowMs } = opts;
    const now = Date.now();

    let result: number[];
    if (this.sha) {
      result = await this.redis.evalsha(this.sha, 1, key, String(limit), String(windowMs), String(now)) as number[];
    } else {
      result = await this.redis.eval(TOKEN_BUCKET_SCRIPT, 1, key, String(limit), String(windowMs), String(now)) as number[];
    }

    const [allowed, remaining, , resetMs] = result;
    return {
      allowed: allowed === 1,
      remaining,
      resetMs: Date.now() + resetMs,
      limit,
      current: limit - remaining,
    };
  }
}
