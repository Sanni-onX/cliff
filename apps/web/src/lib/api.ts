import type { ExpandAction, GraphPatch, JobState } from '@cliff/core';

export class ApiError extends Error {
  constructor(public status: number, message: string, public degraded = false) {
    super(message);
  }
}

function ownerId(): string {
  try {
    let id = localStorage.getItem('cliff.owner');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('cliff.owner', id);
    }
    return id;
  } catch {
    return 'anonymous';
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    ...rest,
    method: rest.method ?? (json !== undefined ? 'POST' : 'GET'),
    headers: { 'x-cliff-owner': ownerId(), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(res.status, `Unexpected response from server (${res.status})`);
  }
  if (!res.ok) {
    const b = body as { error?: string; degraded?: boolean } | null;
    throw new ApiError(res.status, b?.error ?? `Request failed (${res.status})`, !!b?.degraded);
  }
  return body as T;
}

/** Follow a background job over SSE until done. */
export function followJob<T>(jobId: string, onProgress?: (s: JobState) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/jobs/${jobId}/stream`);
    const handle = (ev: MessageEvent) => {
      const s = JSON.parse(ev.data) as JobState<T>;
      onProgress?.(s);
      if (s.status === 'done') {
        es.close();
        resolve(s.result as T);
      } else if (s.status === 'error') {
        es.close();
        reject(new ApiError(500, s.error ?? 'Job failed'));
      }
    };
    es.addEventListener('progress', handle as EventListener);
    es.addEventListener('done', handle as EventListener);
    es.addEventListener('error', ((ev: MessageEvent) => {
      if (ev.data) handle(ev);
      else if (es.readyState === EventSource.CLOSED) reject(new ApiError(0, 'Lost connection to job stream'));
    }) as EventListener);
  });
}

export async function startAndFollow<T>(path: string, body: unknown, onProgress?: (s: JobState) => void): Promise<T> {
  const r = await api<{ jobId: string }>(path, { json: body ?? {} });
  return followJob<T>(r.jobId, onProgress);
}

export async function expandNode(
  nodeId: string,
  action: ExpandAction,
  params: { cursor?: string; hops?: number; meta?: Record<string, unknown> },
  onProgress?: (s: JobState) => void,
): Promise<GraphPatch> {
  const r = await api<GraphPatch | { jobId: string }>('/api/graph/expand', { json: { nodeId, action, params } });
  if ('jobId' in r) return followJob<GraphPatch>(r.jobId, onProgress);
  return r;
}
