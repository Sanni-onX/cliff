import type { Context, MiddlewareHandler } from 'hono';
import { env } from './env';

/**
 * Per-visitor request limits. Every API call can spend paid provider credits,
 * so a public deployment caps how fast one address can drive them. Scans and
 * graph expansions (POST) are the expensive ones and get the tighter budget.
 */
const WINDOW_MS = 60_000;
const hits = new Map<string, { reads: number[]; writes: number[] }>();

function clientIp(c: Context): string {
  // Behind a platform proxy the first X-Forwarded-For hop is the visitor.
  const fwd = c.req.header('x-forwarded-for');
  if (env.TRUST_PROXY && fwd) return fwd.split(',')[0]!.trim();
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? 'unknown';
}

export const rateLimit: MiddlewareHandler = async (c, next) => {
  // Job progress streams and polling are free: they read local state only.
  if (c.req.path.startsWith('/api/jobs/')) return next();
  const ip = clientIp(c);
  const now = Date.now();
  const rec = hits.get(ip) ?? { reads: [], writes: [] };
  const isWrite = c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.method !== 'OPTIONS';
  const list = (isWrite ? rec.writes : rec.reads).filter((t) => now - t < WINDOW_MS);
  const max = isWrite ? env.RATE_LIMIT_WRITES_PER_MIN : env.RATE_LIMIT_READS_PER_MIN;
  if (max > 0 && list.length >= max) {
    const retry = Math.ceil((WINDOW_MS - (now - list[0]!)) / 1000);
    c.header('Retry-After', String(retry));
    return c.json({ error: `Too many requests from this address. Try again in ${retry} s.` }, 429);
  }
  list.push(now);
  if (isWrite) rec.writes = list;
  else rec.reads = list;
  hits.set(ip, rec);
  return next();
};

// Drop idle visitors so the map does not grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of hits) {
    if (!r.reads.some((t) => now - t < WINDOW_MS) && !r.writes.some((t) => now - t < WINDOW_MS)) hits.delete(ip);
  }
}, WINDOW_MS).unref();

/** Origins allowed to call the API from a browser: the app itself, plus the Vite dev server locally. */
export function allowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  // PUBLIC_APP_URL is already a bare origin (normalized in env.ts).
  const allowed = new Set([env.PUBLIC_APP_URL, ...env.CORS_EXTRA_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)]);
  if (process.env.NODE_ENV !== 'production') allowed.add('http://localhost:5173');
  return allowed.has(origin) ? origin : null;
}
