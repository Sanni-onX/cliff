import { NotConfiguredError } from '../env';
import { ProviderError } from '../providers/http';

export function describeErr(e: unknown): string {
  if (e instanceof NotConfiguredError) return e.message;
  if (e instanceof ProviderError) {
    if (e.isRateLimit) return `${e.provider} rate-limited — data delayed`;
    if (e.status === 401 || e.status === 403) return `${e.provider} rejected the key or plan does not include this endpoint`;
    if (e.isNotFound) return `${e.provider} has no data for this address`;
    return `${e.provider} error (${e.status})`;
  }
  return (e as Error)?.message ?? String(e);
}

export async function settle<T>(p: Promise<T>, notes: string[], label: string): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    notes.push(`${label}: ${describeErr(e)}`);
    return null;
  }
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Union-find over string ids. */
export class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    let p = this.parent.get(x) ?? x;
    if (p !== x) {
      p = this.find(p);
      this.parent.set(x, p);
    }
    return p;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
  groups(ids: string[]): Map<string, string[]> {
    const g = new Map<string, string[]>();
    for (const id of ids) {
      const r = this.find(id);
      const arr = g.get(r) ?? [];
      arr.push(id);
      g.set(r, arr);
    }
    return g;
  }
}
