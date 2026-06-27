import autocannon from 'autocannon';
import { spawn, ChildProcess } from 'child_process';

const STRATEGIES = [
  'fixed-window',
  'sliding-log',
  'sliding-counter',
  'token-bucket',
] as const;

interface BenchmarkResult {
  strategy: string;
  reqPerSec: number;
  p99LatencyMs: number;
  p95LatencyMs: number;
  totalRequests: number;
  errors: number;
  non2xx: number;
}

async function runBenchmark(url: string, label: string): Promise<BenchmarkResult> {
  return new Promise((resolve, reject) => {
    const instance = autocannon(
      {
        url,
        connections: 50,
        duration: 10,
        pipelining: 1,
        title: label,
      },
      (err, result) => {
        if (err) return reject(err);
        resolve({
          strategy: label,
          reqPerSec: result.requests.mean,
          p99LatencyMs: (result.latency as unknown as Record<string, number>)['p99'] ?? result.latency.mean,
          p95LatencyMs: (result.latency as unknown as Record<string, number>)['p95'] ?? result.latency.mean,
          totalRequests: result.requests.total,
          errors: result.errors,
          non2xx: result.non2xx,
        });
      }
    );

    autocannon.track(instance, { renderProgressBar: true });
  });
}

function printTable(results: BenchmarkResult[]): void {
  console.log('\n' + '='.repeat(80));
  console.log('  BENCHMARK RESULTS');
  console.log('='.repeat(80));
  console.log(
    'Strategy'.padEnd(24) +
    'req/sec'.padStart(10) +
    'p95 (ms)'.padStart(12) +
    'p99 (ms)'.padStart(12) +
    'Non-2xx'.padStart(10) +
    'Errors'.padStart(10)
  );
  console.log('-'.repeat(80));

  for (const r of results) {
    console.log(
      r.strategy.padEnd(24) +
      r.reqPerSec.toFixed(0).padStart(10) +
      r.p95LatencyMs.toFixed(1).padStart(12) +
      r.p99LatencyMs.toFixed(1).padStart(12) +
      r.non2xx.toString().padStart(10) +
      r.errors.toString().padStart(10)
    );
  }
  console.log('='.repeat(80));

  const best = results.reduce((a, b) => a.reqPerSec > b.reqPerSec ? a : b);
  console.log(`\n  Peak throughput: ${best.reqPerSec.toFixed(0)} req/sec (${best.strategy})`);
  const lowest99 = results.reduce((a, b) => a.p99LatencyMs < b.p99LatencyMs ? a : b);
  console.log(`  Best p99 latency: ${lowest99.p99LatencyMs.toFixed(1)}ms (${lowest99.strategy})`);
}

async function waitForServer(url: string, retries = 10): Promise<void> {
  const http = await import('http');
  for (let i = 0; i < retries; i++) {
    try {
      await new Promise<void>((resolve, reject) => {
        http.get(url, (res) => { res.resume(); resolve(); }).on('error', reject);
      });
      return;
    } catch {
      await new Promise(r => setTimeout(r, 500));
    }
  }
  throw new Error('Server did not start in time');
}

async function main(): Promise<void> {
  const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

  console.log(`\nBenchmarking against ${BASE}`);
  console.log('Connections: 50 | Duration: 10s per strategy\n');

  try {
    await waitForServer(`${BASE}/health`);
  } catch {
    console.error('Could not reach server. Start it with: npm run demo');
    process.exit(1);
  }

  const results: BenchmarkResult[] = [];

  for (const strategy of STRATEGIES) {
    console.log(`\n--- Benchmarking: ${strategy} ---`);
    const result = await runBenchmark(`${BASE}/api/${strategy}`, strategy);
    results.push(result);
    // Cool-down between runs
    await new Promise(r => setTimeout(r, 2000));
  }

  printTable(results);
}

main().catch(console.error);
