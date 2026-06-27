import express from 'express';
import Redis from 'ioredis';
import { createRateLimitMiddleware } from '../src/middleware';
import { RateLimiter } from '../src/RateLimiter';

const app = express();
app.use(express.json());

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
});

redis.on('error', (err) => console.error('[Redis]', err.message));

// --- Strategy-specific endpoints ---

app.use('/api/fixed-window', createRateLimitMiddleware({
  redis,
  strategy: 'fixed-window',
  limit: 10,
  windowMs: 10_000,
  keyPrefix: 'demo',
}));

app.use('/api/sliding-log', createRateLimitMiddleware({
  redis,
  strategy: 'sliding-window-log',
  limit: 10,
  windowMs: 10_000,
  keyPrefix: 'demo',
}));

app.use('/api/sliding-counter', createRateLimitMiddleware({
  redis,
  strategy: 'sliding-window-counter',
  limit: 10,
  windowMs: 10_000,
  keyPrefix: 'demo',
}));

app.use('/api/token-bucket', createRateLimitMiddleware({
  redis,
  strategy: 'token-bucket',
  limit: 10,
  windowMs: 10_000,
  keyPrefix: 'demo',
}));

// --- Routes ---

app.get('/api/fixed-window', (_, res) => res.json({ strategy: 'fixed-window', ts: Date.now() }));
app.get('/api/sliding-log', (_, res) => res.json({ strategy: 'sliding-window-log', ts: Date.now() }));
app.get('/api/sliding-counter', (_, res) => res.json({ strategy: 'sliding-window-counter', ts: Date.now() }));
app.get('/api/token-bucket', (_, res) => res.json({ strategy: 'token-bucket', ts: Date.now() }));

// Health check — no rate limiting
app.get('/health', (_, res) => res.json({ status: 'ok', redis: redis.status }));

// Dynamic strategy check endpoint
app.post('/check', async (req, res) => {
  const { strategy = 'sliding-window-counter', identifier = 'test', limit = 100, windowMs = 60000 } = req.body;
  const limiter = new RateLimiter({ redis, strategy, limit, windowMs });
  const result = await limiter.check(identifier);
  res.json(result);
});

const PORT = Number(process.env.PORT ?? 3000);
app.listen(PORT, () => {
  console.log(`Demo server running on http://localhost:${PORT}`);
  console.log('Endpoints:');
  console.log('  GET  /api/fixed-window        (10 req / 10s)');
  console.log('  GET  /api/sliding-log          (10 req / 10s)');
  console.log('  GET  /api/sliding-counter      (10 req / 10s)');
  console.log('  GET  /api/token-bucket         (10 req / 10s)');
  console.log('  GET  /health');
  console.log('  POST /check   { strategy, identifier, limit, windowMs }');
});
