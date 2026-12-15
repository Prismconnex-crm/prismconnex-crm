#!/usr/bin/env node
// Local scheduler: POSTs the protected dispatch endpoints once a minute while
// the app is running (there is no hosted cron in local/dev setups).
//
//   npm run cron:dispatch                       # sequences + automations (default)
//   npm run cron:dispatch -- --notifications    # also /api/notifications/dispatch
//   npm run cron:dispatch -- --sequences-only   # /api/sequences/dispatch only
//   npm run cron:dispatch -- --automations-only # /api/automations/dispatch only
//   npm run cron:dispatch -- --once             # single tick, then exit
//
// Both run by default because they depend on each other: a sequence reply,
// meeting or completion only *queues* Automation runs, and Automation's
// "enroll in sequence" only queues sequence recipients. (--automations is
// accepted for older instructions and changes nothing.)
//
// Env (.env): CRON_SECRET (required), DISPATCH_BASE_URL or APP_URL
// (default http://localhost:3000). Ticks never overlap: the next one starts
// 60 s after the previous tick finished.
// Node's built-in loader (>= 20.12); dotenv is not a project dependency.
// Variables already set in the environment win over .env.
try {
  process.loadEnvFile('.env');
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const INTERVAL_MS = 60_000;
const TIMEOUT_MS = 130_000; // dispatch routes allow up to 120 s
const args = new Set(process.argv.slice(2));
const secret = process.env.CRON_SECRET?.trim();
const base = (process.env.DISPATCH_BASE_URL || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const paths = args.has('--automations-only') ? ['/api/automations/dispatch']
  : args.has('--sequences-only') ? ['/api/sequences/dispatch']
    : ['/api/sequences/dispatch', '/api/automations/dispatch'];
if (args.has('--notifications')) paths.push('/api/notifications/dispatch');

if (!secret) {
  console.error('[cron] CRON_SECRET is not set in .env — aborting.');
  process.exit(1);
}

const stamp = () => new Date().toISOString().slice(11, 19);

async function hit(path) {
  try {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.text()).slice(0, 300);
    console.log(`[cron ${stamp()}] ${path} -> ${res.status} ${body}`);
  } catch (error) {
    console.error(`[cron ${stamp()}] ${path} failed: ${error?.cause?.code ?? error?.message ?? error}`);
  }
}

async function tick() {
  for (const path of paths) await hit(path);
}

console.log(`[cron] dispatching ${paths.join(', ')} on ${base} every ${INTERVAL_MS / 1000}s`);
await tick();
if (!args.has('--once')) {
  const loop = async () => {
    await tick();
    setTimeout(loop, INTERVAL_MS);
  };
  setTimeout(loop, INTERVAL_MS);
}
