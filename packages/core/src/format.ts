export function fmtUsd(v: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const compact = opts.compact ?? Math.abs(v) >= 100_000;
  if (compact) {
    return '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
  }
  if (Math.abs(v) > 0 && Math.abs(v) < 0.01) {
    return '$' + v.toPrecision(3);
  }
  return '$' + Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(v);
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100_000)
    return Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: digits }).format(v);
  return Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(v);
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}%`;
}

export function fmtAge(fromUnixSeconds: number | null | undefined, now = Date.now() / 1000): string {
  if (!fromUnixSeconds) return '—';
  const s = Math.max(0, now - fromUnixSeconds);
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 365) return `${Math.floor(s / 86400)}d`;
  return `${(s / (86400 * 365)).toFixed(1)}y`;
}

export const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
