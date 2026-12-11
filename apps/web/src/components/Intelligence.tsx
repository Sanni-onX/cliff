import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtAge, fmtPct, fmtUsd, THRESHOLDS, type InsiderGroup, type InsidersResponse, type SmartFlowResponse, type SmartFlowRow, type TokenVerdict, type VerdictPoint } from '@cliff/core';
import { api } from '../lib/api';
import { Address, CgAttribution, ErrorState, riskColor, Section, Skeleton } from './ui';
import { Icon } from './Icon';

// Verdict and insiders share the risk query's key prefix, so finishing a scan (which invalidates
// ['risk', mint]) refreshes them too.
export const useVerdict = (mint: string | undefined) =>
  useQuery({ queryKey: ['risk', mint, 'verdict'], queryFn: () => api<TokenVerdict>(`/api/token/${mint}/verdict`), enabled: !!mint, staleTime: 60_000 });
export const useInsiders = (mint: string | undefined) =>
  useQuery({ queryKey: ['risk', mint, 'insiders'], queryFn: () => api<InsidersResponse>(`/api/token/${mint}/insiders`), enabled: !!mint, staleTime: 60_000 });
export const useSmartFlow = (hours = THRESHOLDS.smartFlow.windowHours) =>
  useQuery({ queryKey: ['smart-flow', hours], queryFn: () => api<SmartFlowResponse>(`/api/smart-money/flow?hours=${hours}`), refetchInterval: 60_000, staleTime: 30_000 });

function Evidence({ p, onShow }: { p: VerdictPoint; onShow?: (p: VerdictPoint) => void }) {
  return (
    <div className="mt-2 ml-4 space-y-1.5 text-xs">
      {p.signatures.length ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 items-center">
          <span className="text-ink3">Transactions</span>
          {p.signatures.slice(0, 8).map((s) => (
            <Address key={s} address={s} kind="tx" to={`/tx/${s}`} />
          ))}
          {p.signatures.length > 8 ? <span className="text-ink3">+{p.signatures.length - 8}</span> : null}
        </div>
      ) : null}
      {p.accounts.length ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 items-center">
          <span className="text-ink3">Wallets</span>
          {p.accounts.slice(0, 8).map((a) => (
            <Address key={a} address={a} to={`/wallet/${a}`} />
          ))}
          {p.accounts.length > 8 ? <span className="text-ink3">+{p.accounts.length - 8}</span> : null}
        </div>
      ) : null}
      <div className="flex gap-3">
        {onShow && p.nodeIds.length > 1 ? (
          <button className="text-accent hover:underline" onClick={() => onShow(p)}>
            Highlight on canvas
          </button>
        ) : null}
        <Link to={`/methodology#${p.ruleId}`} className="text-ink3 hover:text-accent">
          Rule {p.ruleId}
        </Link>
      </div>
    </div>
  );
}

/** Answer-first summary of a token: a headline, then the statements behind it, each openable to its evidence. */
export function VerdictCard({ mint, onShow, className = '' }: { mint: string; onShow?: (p: VerdictPoint) => void; className?: string }) {
  const q = useVerdict(mint);
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading)
    return (
      <div className={`space-y-2 ${className}`}>
        <div className="text-xs text-ink3">Checking insider balances and joining the scans…</div>
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-16" />
      </div>
    );
  if (q.isError) return <div className={className}><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const v = q.data!;
  const c = riskColor(v.level);
  return (
    <section className={className} aria-label="Verdict">
      <div className="pl-3 border-l-2" style={{ borderColor: c }}>
        <div className="label-meta" style={{ color: c }}>
          Verdict
        </div>
        <p className="text-[15px] leading-snug font-semibold text-ink1 mt-0.5">{v.headline}</p>
      </div>
      {v.points.length ? (
        <ol className="mt-3 space-y-2">
          {v.points.map((p) => (
            <li key={p.id} className="text-sm leading-snug">
              <button className="text-left flex gap-2 w-full group" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ background: riskColor(p.severity) }} title={p.severity} />
                <span className="text-ink2 group-hover:text-ink1">{p.text}</span>
              </button>
              {open === p.id ? <Evidence p={p} onShow={onShow} /> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {v.gaps.length ? (
        <p className="mt-3 text-xs text-ink3">
          <span className="text-ink2">Not covered: </span>
          {v.gaps.join(' · ')}.
        </p>
      ) : null}
    </section>
  );
}

const GROUP_LABEL: Record<InsiderGroup, string> = { insider: 'Tied to deployer', coordinated: 'Shared funders', sniper: 'Other launch buyers' };
const GROUP_COLOR: Record<InsiderGroup, string> = { insider: 'var(--risk-critical)', coordinated: 'var(--cluster)', sniper: 'var(--ink-3)' };

function Spark({ points }: { points: { t: number; v: number }[] }) {
  if (points.length < 2) return null;
  const W = 120;
  const H = 28;
  const max = Math.max(...points.map((p) => p.v), 0.01);
  const t0 = points[0]!.t;
  const span = Math.max(1, points[points.length - 1]!.t - t0);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${((p.t - t0) / span) * W},${H - (p.v / max) * (H - 2) - 1}`).join(' ');
  return (
    <svg width={W} height={H} className="shrink-0" aria-label="Linked holdings over time">
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth={1.5} />
    </svg>
  );
}

export function InsidersSection({ mint }: { mint: string }) {
  const q = useInsiders(mint);
  const [showAll, setShowAll] = useState(false);
  const r = q.data;
  const delta = (cur: number | null, prev: number | null) => (cur !== null && prev !== null ? cur - prev : null);
  return (
    <Section title="Who holds what" help="insider.supply" right={r?.history.length && r.history.length > 1 ? <Spark points={r.history.map((h) => ({ t: h.t, v: h.insiderPct + h.coordinatedPct }))} /> : null}>
      {q.isLoading ? <Skeleton className="h-32" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {r ? (
        <div className="space-y-3">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-ink3 text-left">
                <th className="font-normal pb-1">Group</th>
                <th className="font-normal pb-1 text-right">Wallets</th>
                <th className="font-normal pb-1 text-right">Bought at launch</th>
                <th className="font-normal pb-1 text-right">Hold now</th>
                <th className="font-normal pb-1 text-right">Since last check</th>
              </tr>
            </thead>
            <tbody>
              {(['insider', 'coordinated', 'sniper'] as const).map((g) => {
                const t = r.totals[g];
                const dl = delta(t.currentPct, t.previousPct);
                return (
                  <tr key={g} className={t.wallets ? '' : 'text-ink3'}>
                    <td className="py-1">
                      <span className="inline-block h-2 w-2 rounded-full mr-2" style={{ background: GROUP_COLOR[g] }} />
                      {GROUP_LABEL[g]}
                    </td>
                    <td className="mono text-right">{t.wallets}</td>
                    <td className="mono text-right">{t.acquiredPct !== null ? fmtPct(t.acquiredPct, 2) : '—'}</td>
                    <td className="mono text-right text-ink1">{t.currentPct !== null ? fmtPct(t.currentPct, 2) : '—'}</td>
                    <td className="mono text-right" style={{ color: dl === null || Math.abs(dl) < 0.01 ? undefined : dl < 0 ? 'var(--risk-critical)' : 'var(--risk-low)' }}>
                      {dl === null ? '—' : `${dl > 0 ? '+' : ''}${dl.toFixed(2)} pts`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {r.wallets.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {(showAll ? r.wallets : r.wallets.slice(0, 6)).map((w) => (
                <li key={w.address} className="py-2 flex gap-3 items-start">
                  <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ background: GROUP_COLOR[w.group] }} title={GROUP_LABEL[w.group]} />
                  <div className="min-w-0 flex-1">
                    <Address address={w.address} to={`/wallet/${w.address}`} />
                    <div className="text-xs text-ink3 mt-0.5">{w.reasons.join(' · ')}</div>
                  </div>
                  <div className="mono text-sm text-right shrink-0">
                    {w.currentPct !== null ? fmtPct(w.currentPct, 2) : '—'}
                    {w.acquiredPct !== null ? <div className="text-[11px] text-ink3">of {fmtPct(w.acquiredPct, 2)} bought</div> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink3">No linked wallets found in the data collected so far.</p>
          )}
          {r.wallets.length > 6 ? (
            <button className="text-xs text-accent hover:underline" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer wallets' : `Show all ${r.wallets.length} wallets`}
            </button>
          ) : null}
          <p className="text-xs text-ink3">
            {[!r.inputs.deployerKnown && 'deployer unknown', !r.inputs.bundlesScanned && 'launch window not scanned', !r.inputs.holdersClustered && 'holders not grouped by funder'].filter(Boolean).length
              ? `Partial: ${[!r.inputs.deployerKnown && 'deployer unknown', !r.inputs.bundlesScanned && 'launch window not scanned', !r.inputs.holdersClustered && 'holders not grouped by funder'].filter(Boolean).join(', ')}. `
              : ''}
            Balances checked {fmtAge(r.asOf / 1000)} ago{r.previousAt ? `; previous check ${fmtAge(r.previousAt / 1000)} ago` : '; this is the first check'}.
            {r.notes?.length ? ` ${r.notes.join(' ')}` : ''}
          </p>
        </div>
      ) : null}
    </Section>
  );
}

/** Tokens smart-money wallets traded in the window, most distinct buyers first. */
export function SmartFlowList({ rows, limit, compact }: { rows: SmartFlowRow[]; limit?: number; compact?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const conv = THRESHOLDS.smartFlow.convergenceWallets;
  return (
    <ul className="divide-y divide-line">
      {rows.slice(0, limit ?? rows.length).map((r) => (
        <li key={r.mint} className="py-2">
          <div className="flex items-center gap-3">
            <Link to={`/investigate?seed=token:${r.mint}`} className="mono text-sm text-ink1 hover:text-accent w-20 truncate shrink-0">
              {r.symbol ?? r.mint.slice(0, 6)}
            </Link>
            <span className="text-sm text-ink2 flex-1 min-w-0 truncate">
              {r.buyers ? `${r.buyers} bought ${fmtUsd(r.buyUsd)}` : 'no buys'}
              {r.sellers ? ` · ${r.sellers} sold ${fmtUsd(r.sellUsd)}` : ''}
            </span>
            {r.buyers >= conv ? <span className="chip border-[var(--smart)] text-[var(--smart)] shrink-0">{r.buyers} wallets</span> : null}
            <span className="mono text-xs text-ink3 shrink-0 w-12 text-right">{fmtAge(r.lastAt)}</span>
            {!compact ? (
              <button className="btn-ghost h-6 px-1 shrink-0" onClick={() => setOpen(open === r.mint ? null : r.mint)} aria-label="Show trades" aria-expanded={open === r.mint}>
                <Icon name={open === r.mint ? 'chevronDown' : 'chevron'} size={12} />
              </button>
            ) : null}
          </div>
          {open === r.mint ? (
            <ul className="mt-2 ml-[5.75rem] space-y-1 text-xs">
              {r.trades.map((t) => (
                <li key={t.signature + t.wallet} className="flex items-center gap-3">
                  <span style={{ color: t.kind === 'buy' ? 'var(--flow-in)' : 'var(--flow-out)' }} className="w-7">{t.kind}</span>
                  <Address address={t.wallet} to={`/wallet/${t.wallet}`} />
                  <span className="mono text-ink2">{fmtUsd(t.volumeUsd)}</span>
                  <Address address={t.signature} kind="tx" to={`/tx/${t.signature}`} />
                  <span className="mono text-ink3 ml-auto">{fmtAge(t.timestamp)} ago</span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function SmartFlowSection() {
  const q = useSmartFlow();
  const r = q.data;
  return (
    <Section
      title={`Bought by smart money · last ${THRESHOLDS.smartFlow.windowHours} h`}
      help="smart.flow"
      right={r ? <span className="text-xs text-ink3">{r.smartWallets} smart wallets{r.lastPollAt ? ` · ${r.poolsWatched} pools watched` : ""}{r.lastPollAt ? ` · checked ${fmtAge(r.lastPollAt / 1000)} ago` : ''}</span> : null}
    >
      {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {r ? (
        r.rows.length ? (
          <>
            <SmartFlowList rows={r.rows} />
            <CgAttribution className="block mt-2" />
          </>
        ) : (
          <p className="text-sm text-ink3">No smart-money trades seen in the watched pools in the last {r.windowHours} h. {r.notes?.join(' ')}</p>
        )
      ) : null}
    </Section>
  );
}
