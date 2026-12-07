import { nanoid } from 'nanoid';
import { eq } from 'drizzle-orm';
import type { JobState } from '@cliff/core';
import { db, schema } from './db';
import { log } from './log';

export interface JobCtx {
  progress(stage: string, pct: number, partial?: unknown): void;
}

type Listener = (s: JobState) => void;
const jobs = new Map<string, JobState>();
const listeners = new Map<string, Set<Listener>>();
const byKey = new Map<string, string>();

function emit(id: string) {
  const s = jobs.get(id);
  if (!s) return;
  for (const l of listeners.get(id) ?? []) l(s);
}

/** Start (or join an identical running) background job. */
export function startJob<T>(kind: string, params: unknown, fn: (ctx: JobCtx) => Promise<T>): string {
  const key = `${kind}:${JSON.stringify(params)}`;
  const existing = byKey.get(key);
  if (existing) {
    const s = jobs.get(existing);
    if (s && (s.status === 'running' || s.status === 'queued')) return existing;
  }
  const id = nanoid(12);
  const state: JobState<T> = { id, kind, status: 'running', stage: 'Starting', pct: 0 };
  jobs.set(id, state);
  byKey.set(key, id);
  const now = Date.now();
  void db.insert(schema.jobs).values({ id, kind, paramsJson: JSON.stringify(params), status: 'running', stage: 'Starting', progress: 0, createdAt: now, updatedAt: now }).catch(() => {});
  const ctx: JobCtx = {
    progress(stage, pct, partial) {
      state.stage = stage;
      state.pct = Math.max(state.pct, Math.min(99, pct));
      if (partial !== undefined) state.partial = partial;
      emit(id);
    },
  };
  void (async () => {
    try {
      const result = await fn(ctx);
      state.status = 'done';
      state.pct = 100;
      state.stage = 'Done';
      state.result = result;
      state.partial = undefined;
    } catch (err) {
      state.status = 'error';
      state.error = (err as Error).message;
      log.error('job.failed', { id, kind, error: state.error });
    }
    emit(id);
    await db
      .update(schema.jobs)
      .set({ status: state.status, stage: state.stage, progress: state.pct, resultJson: state.result ? JSON.stringify(state.result) : null, error: state.error ?? null, updatedAt: Date.now() })
      .where(eq(schema.jobs.id, id))
      .catch(() => {});
    // keep finished jobs in memory for 15 minutes for late SSE subscribers
    setTimeout(() => {
      jobs.delete(id);
      listeners.delete(id);
      if (byKey.get(key) === id) byKey.delete(key);
    }, 15 * 60_000).unref();
  })();
  return id;
}

export async function getJob(id: string): Promise<JobState | undefined> {
  const s = jobs.get(id);
  if (s) return s;
  const rows = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).limit(1);
  const r = rows[0];
  if (!r) return undefined;
  return {
    id: r.id,
    kind: r.kind ?? '',
    status: (r.status as JobState['status']) ?? 'error',
    stage: r.stage ?? '',
    pct: r.progress ?? 0,
    result: r.resultJson ? JSON.parse(r.resultJson) : undefined,
    error: r.error ?? (r.status === 'running' ? 'Job was interrupted by a server restart' : undefined),
  };
}

export function subscribe(id: string, l: Listener): () => void {
  let set = listeners.get(id);
  if (!set) listeners.set(id, (set = new Set()));
  set.add(l);
  return () => set!.delete(l);
}
