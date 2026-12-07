import Bottleneck from 'bottleneck';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { z, ZodTypeAny } from 'zod';
import { log } from '../log';

const background = new AsyncLocalStorage<true>();
/**
 * Run work (crawls, polls) whose provider requests must wait behind anything a user is waiting on.
 * Bottleneck serves lower priority numbers first; user requests use the default 5.
 */
export const inBackground = <T>(fn: () => Promise<T>): Promise<T> => background.run(true, fn);

export type ProviderName = 'coingecko' | 'helius' | 'alchemy' | 'jupiter';

export class ProviderError extends Error {
  constructor(
    public provider: ProviderName,
    public status: number,
    message: string,
    public retryAfterS?: number,
  ) {
    super(`${provider} ${status}: ${message}`);
  }
  get isRateLimit() {
    return this.status === 429;
  }
  get isNotFound() {
    return this.status === 404;
  }
}

export interface Queue {
  limiter: Bottleneck;
  name: ProviderName;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export function makeQueue(name: ProviderName, rps: number): Queue {
  const minTime = Math.ceil(1000 / Math.max(rps, 0.1));
  return {
    name,
    limiter: new Bottleneck({ minTime, maxConcurrent: Math.max(1, Math.ceil(rps)) }),
    lastLatencyMs: null,
    lastError: null,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RequestOpts {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  /** Label used in logs; must not contain secrets. */
  endpoint: string;
  retries?: number;
  timeoutMs?: number;
}

/** Rate-limited, retried JSON request. Retries 429/5xx with exponential backoff. */
export async function requestJson<S extends ZodTypeAny>(q: Queue, url: string, schema: S, opts: RequestOpts): Promise<z.infer<S>> {
  const retries = opts.retries ?? 3;
  let attempt = 0;
  for (;;) {
    const started = Date.now();
    try {
      const res = await q.limiter.schedule({ priority: background.getStore() ? 9 : 5 }, () =>
        fetch(url, {
          method: opts.method ?? 'GET',
          headers: { accept: 'application/json', ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers },
          body: opts.body ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
        }),
      );
      const latency = Date.now() - started;
      q.lastLatencyMs = latency;
      if (!res.ok) {
        const text = (await res.text()).slice(0, 300);
        const ra = Number(res.headers.get('retry-after') ?? res.headers.get('x-ratelimit-reset') ?? '');
        throw new ProviderError(q.name, res.status, text, Number.isFinite(ra) ? ra : undefined);
      }
      const json: unknown = await res.json();
      const parsed = schema.safeParse(json);
      log.info('provider.request', { provider: q.name, endpoint: opts.endpoint, status: res.status, latencyMs: latency, attempt });
      if (!parsed.success) {
        log.warn('provider.schema_mismatch', {
          provider: q.name,
          endpoint: opts.endpoint,
          issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`),
        });
        throw new ProviderError(q.name, 502, `unexpected response shape from ${opts.endpoint}`);
      }
      q.lastError = null;
      return parsed.data as z.infer<S>;
    } catch (err) {
      const pe = err instanceof ProviderError ? err : new ProviderError(q.name, 0, (err as Error).message);
      const retryable = pe.status === 429 || pe.status >= 500 || pe.status === 0;
      q.lastError = pe.message.slice(0, 200);
      log.warn('provider.error', { provider: q.name, endpoint: opts.endpoint, status: pe.status, attempt });
      if (!retryable || attempt >= retries || pe.status === 502) throw pe;
      const backoff = Math.min(15_000, 500 * 2 ** attempt + Math.random() * 250);
      await sleep(pe.retryAfterS && pe.retryAfterS < 30 ? pe.retryAfterS * 1000 : backoff);
      attempt++;
    }
  }
}
