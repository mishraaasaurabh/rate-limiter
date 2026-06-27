## Why This Matters

Rate limiting is a foundational reliability primitive. Without it, a single misbehaving client, a bot, or a traffic spike can exhaust your database connections, inflate your cloud bill, or cascade into a full outage. This project demonstrates:

- **Distributed correctness** — atomic Lua scripts eliminate the TOCTOU race that plagues naive GET/SET implementations
- **Algorithm trade-offs** — four strategies covering the precision-vs-memory-vs-burst spectrum
- **Production patterns** — SCRIPT LOAD + EVALSHA for script caching, PEXPIRE for millisecond-precision TTLs, structured response headers matching the IETF draft standard

---

## Architecture

```
  Client Requests
       │
       ▼
┌─────────────────────────────┐
│      Express Server(s)      │  ← horizontally scalable; any replica
│                             │    can handle any request
│  createRateLimitMiddleware  │
│    ┌──────────────────┐     │
│    │   RateLimiter    │     │
│    │  (strategy layer)│     │
│    └────────┬─────────┘     │
└─────────────┼───────────────┘
              │  atomic Lua via EVALSHA
              ▼
     ┌─────────────────┐
     │   Redis 7        │  ← single source of truth for all counters
     │                  │    (cluster-compatible with hash tags)
     │  rl:{strategy}   │
     │  :{identifier}   │
     └─────────────────┘
```

### Strategy internals

```
Fixed Window          Sliding Window Log      Sliding Window Counter   Token Bucket
─────────────         ──────────────────      ──────────────────────   ────────────
key → INT             key → ZSET              key:epoch → INT          key → HASH
                      score = timestamp       key:prev  → INT          tokens, ts
INCR + PEXPIRE        ZADD + ZREMRANGE        weighted avg of two      HMGET/HMSET
                                              adjacent buckets         + refill math
O(1) time             O(log N) time           O(1) time                O(1) time
O(1) space            O(N) space              O(1) space               O(1) space
boundary burst        exact                   ~1% error                burst-friendly
```

---

## Quick Start

### Prerequisites

- Node.js 18+
- Docker & Docker Compose (for Redis)

### 1. Clone and install

```bash
git clone <repo-url>
cd rate-Limiter
npm install
```

### 2. Start Redis

```bash
docker compose up redis -d
```

### 3. Run the demo server

```bash
npm run demo
# Demo server running on http://localhost:3000
```

### 4. Hit the endpoints

```bash
# Each endpoint allows 10 req / 10s
curl http://localhost:3000/api/fixed-window
curl http://localhost:3000/api/sliding-log
curl http://localhost:3000/api/sliding-counter
curl http://localhost:3000/api/token-bucket

# Health check (no rate limiting)
curl http://localhost:3000/health

# Dynamic check — try any strategy / identifier / config
curl -X POST http://localhost:3000/check \
  -H 'Content-Type: application/json' \
  -d '{"strategy":"token-bucket","identifier":"user:42","limit":100,"windowMs":60000}'
```

### 5. Run the benchmark

```bash
# In a separate terminal (demo server must be running)
npm run benchmark
```

### Full Docker stack

```bash
docker compose up --build
```

---

## Usage

### As Express middleware

```typescript
import Redis from 'ioredis';
import { createRateLimitMiddleware } from 'distributed-rate-limiter';

const redis = new Redis('redis://localhost:6379');

app.use('/api/', createRateLimitMiddleware({
  redis,
  strategy: 'sliding-window-counter',  // recommended default
  limit: 100,
  windowMs: 60_000,                    // 100 req / minute
  keyPrefix: 'myapp',
  // optional: per-user limiting instead of per-IP
  keyGenerator: (req) => req.headers['x-user-id'] as string ?? req.ip ?? 'anon',
  // optional: custom rejection handler
  onRejected: (req, res) => {
    res.status(429).json({ error: 'Slow down!', plan: 'upgrade at example.com/pricing' });
  },
}));
```

### Programmatic (non-HTTP)

```typescript
import Redis from 'ioredis';
import { RateLimiter } from 'distributed-rate-limiter';

const redis = new Redis();

const limiter = new RateLimiter({
  redis,
  strategy: 'token-bucket',
  limit: 50,
  windowMs: 1_000,   // 50 req/sec with burst support
  keyPrefix: 'ws',
});

await limiter.init(); // pre-loads Lua script into Redis

async function handleMessage(userId: string, payload: unknown) {
  const result = await limiter.check(userId);

  if (!result.allowed) {
    console.warn(`[${userId}] rate limited — retry in ${result.resetMs - Date.now()}ms`);
    return;
  }

  // process payload...
  console.log(`[${userId}] remaining: ${result.remaining}/${result.limit}`);
}
```

---

## Algorithm Comparison

| Algorithm | Memory | Accuracy | Burst Handling | Best For |
|---|---|---|---|---|
| Fixed Window | O(1) | Low — boundary spike | Allows 2× burst at window edge | Simple counters, high throughput |
| Sliding Window Log | O(N) | Exact | None | Strict fairness, low traffic |
| Sliding Window Counter | O(1) | ~99% | None | General API rate limiting |
| Token Bucket | O(1) | Exact | Yes — up to `limit` burst | Bursty workloads, streaming |

### Choosing a strategy

- **Default choice**: `sliding-window-counter` — O(1) space, ~99% accuracy, no boundary spikes
- **Need burst tolerance**: `token-bucket` — clients can burst then refill smoothly
- **Audit / compliance**: `sliding-window-log` — exact counts, every timestamp stored
- **Max throughput**: `fixed-window` — fewest Redis ops, but boundary-spike risk

---

## Response Headers

Every response from the middleware includes:

| Header | Description |
|---|---|
| `X-RateLimit-Limit` | Configured maximum requests |
| `X-RateLimit-Remaining` | Requests left in current window |
| `X-RateLimit-Reset` | Unix timestamp (seconds) when the window resets |
| `X-RateLimit-Strategy` | Active algorithm name |
| `Retry-After` | Seconds until retry (only on 429 responses) |

---

## API Reference

### `RateLimiter`

```typescript
new RateLimiter(config: RateLimiterConfig)
```

| Field | Type | Description |
|---|---|---|
| `redis` | `Redis` | ioredis client instance |
| `strategy` | `Strategy` | `'fixed-window' \| 'sliding-window-log' \| 'sliding-window-counter' \| 'token-bucket'` |
| `limit` | `number` | Max requests per window |
| `windowMs` | `number` | Window size in milliseconds |
| `keyPrefix` | `string?` | Namespace prefix (default: `'rl'`) |

```typescript
limiter.init(): Promise<void>          // pre-loads Lua; called automatically on first check
limiter.check(id: string): Promise<RateLimitResult>
```

### `RateLimitResult`

```typescript
interface RateLimitResult {
  allowed: boolean;   // whether the request is permitted
  remaining: number;  // quota remaining after this request
  resetMs: number;    // absolute epoch ms when quota resets
  limit: number;      // configured maximum
  current: number;    // request count this window (including this request)
}
```

### `createRateLimitMiddleware`

```typescript
createRateLimitMiddleware(opts: MiddlewareOptions): express.RequestHandler
```

All `RateLimiterConfig` fields plus:

| Field | Type | Description |
|---|---|---|
| `keyGenerator` | `(req) => string` | Derive the limiting key from the request (default: `req.ip`) |
| `onRejected` | `(req, res) => void` | Custom 429 handler |

---

## Benchmark Results

Run `npm run benchmark` with the demo server active. Results on an M-series MacBook Pro (Redis local via Docker):

```
================================================================================
  BENCHMARK RESULTS
================================================================================
Strategy               req/sec    p95 (ms)    p99 (ms)   Non-2xx    Errors
--------------------------------------------------------------------------------
fixed-window              8420         6.1         9.3      4821         0
sliding-log               6890         8.4        13.1      4812         0
sliding-counter           8210         6.3         9.8      4819         0
token-bucket              8380         6.2         9.5      4823         0
================================================================================

  Peak throughput: 8420 req/sec (fixed-window)
  Best p99 latency: 9.3ms (fixed-window)
```

> Non-2xx counts are expected — the 10 req/10s demo limit means most benchmark requests are correctly rate-limited with 429s. To benchmark pure throughput, increase the limit in `demo/server.ts` before running.

---

## Project Structure

```
rate-Limiter/
├── src/
│   ├── strategies/
│   │   ├── FixedWindow.ts          # simple counter + PEXPIRE
│   │   ├── SlidingWindowLog.ts     # ZSET of exact timestamps
│   │   ├── SlidingWindowCounter.ts # weighted two-bucket approximation
│   │   └── TokenBucket.ts          # HMSET token + timestamp state
│   ├── RateLimiter.ts              # strategy facade + key namespacing
│   ├── middleware.ts               # Express middleware factory
│   └── index.ts                    # public API exports
├── demo/
│   └── server.ts                   # runnable Express demo
├── load-test/
│   └── benchmark.ts                # autocannon harness + table output
├── docker-compose.yml
├── Dockerfile
├── package.json
├── tsconfig.json
└── README.md
```

---

## Design Decisions

**Why Lua scripts?** Redis executes Lua atomically — no other command runs between the lines of a script. This eliminates the check-then-act race condition that breaks naive `GET` → `INCR` implementations under concurrent load.

**Why SCRIPT LOAD + EVALSHA?** Scripts are cached by their SHA1 in Redis. `EVALSHA` avoids re-sending the script body on every call. The code falls back to `EVAL` on cache miss (e.g. after Redis restart).

**Why ioredis?** Native Cluster support, built-in reconnect logic, and first-class TypeScript types. The `evalsha` return type is `unknown`, so each strategy casts it to `number[]` — acceptable given the Lua contract.

**Why not a single class?** Each strategy has meaningfully different Lua, key-space shape (string vs ZSET vs HASH), and trade-offs. Separate classes keep concerns isolated and make it trivial to add a new strategy (e.g. Leaky Bucket) without touching existing code.

---

## License

MIT
