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
const signed = (v: number) => (Math.abs(v) < 0.5 ? '$0' : `${v > 0 ? '+' : '−'}${fmtUsd(Math.abs(v))}`);
const flowColor = (v: number) => (Math.abs(v) < 0.5 ? 'var(--ink-3)' : v > 0 ? 'var(--flow-in)' : 'var(--flow-out)');
const trades = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');

/** Tokens smart wallets traded, one row each; opening a row lists each wallet once with its totals. */
export function SmartFlowList({ rows, limit }: { rows: SmartFlowRow[]; limit?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const conv = THRESHOLDS.smartFlow.convergenceWallets;
  return (
    <div className="overflow-x-auto">
      <table className="table-dense w-full">
        <thead>
          <tr>
            <th>Token</th>
            <th>Smart wallets</th>
            <th className="!text-right">They bought</th>
            <th className="!text-right">They sold</th>
            <th className="!text-right" title="Bought minus sold. Positive means smart wallets put more money in than they took out.">Net</th>
            <th className="!text-right">Last trade</th>
            <th aria-label="Details" />
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit ?? rows.length).map((r) => {
            const isOpen = open === r.mint;
            const n = r.wallets.length;
            return [
              <tr key={r.mint} className="cursor-pointer" onClick={() => setOpen(isOpen ? null : r.mint)}>
                <td>
                  <Link to={`/token/${r.mint}`} onClick={(e) => e.stopPropagation()} className="mono text-ink1 hover:text-accent">
                    {r.symbol ?? r.mint.slice(0, 6)}
                  </Link>
                </td>
                <td className="text-ink2 whitespace-nowrap">
                  {n} {n === 1 ? 'wallet' : 'wallets'}
                  <span className="text-ink3">
                    {' · '}
                    {r.buyers} buying{r.sellers ? `, ${r.sellers} selling` : ''}
                  </span>
                  {r.buyers >= conv ? <span className="chip ml-2 border-[var(--smart)] text-[var(--smart)]" title={`${conv} or more smart wallets bought this token`}>several buying</span> : null}
                </td>
                <td className="mono text-right">{r.buyUsd ? fmtUsd(r.buyUsd) : '—'}</td>
                <td className="mono text-right">{r.sellUsd ? fmtUsd(r.sellUsd) : '—'}</td>
                <td className="mono text-right" style={{ color: flowColor(r.netUsd) }}>{signed(r.netUsd)}</td>
                <td className="mono text-right text-ink3 whitespace-nowrap">{fmtAge(r.lastAt)} ago</td>
                <td className="w-6">
                  <button className="btn-ghost h-6 px-1" onClick={(e) => (e.stopPropagation(), setOpen(isOpen ? null : r.mint))} aria-label={`${isOpen ? 'Hide' : 'Show'} wallets that traded ${r.symbol ?? 'this token'}`} aria-expanded={isOpen}>
                    <Icon name={isOpen ? 'chevronDown' : 'chevron'} size={12} />
                  </button>
                </td>
              </tr>,
              isOpen ? (
                <tr key={r.mint + ':open'}>
                  <td colSpan={7} className="bg-s2 !py-2">
                    <FlowWallets row={r} />
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

function FlowWallets({ row }: { row: SmartFlowRow }) {
  return (
    <div>
      <p className="text-xs text-ink3 mb-1.5">
        Each smart wallet that traded {row.symbol ?? 'this token'} in the window, once, with all its trades added up.
      </p>
      <table className="table-dense w-full text-xs">
        <thead>
          <tr>
            <th>Wallet</th>
            <th>Its record</th>
            <th className="!text-right">Bought</th>
            <th className="!text-right">Sold</th>
            <th className="!text-right">Net</th>
            <th className="!text-right">Latest trade</th>
          </tr>
        </thead>
        <tbody>
          {row.wallets.map((w) => (
            <tr key={w.wallet}>
              <td>
                <Address address={w.wallet} to={`/wallet/${w.wallet}`} />
              </td>
              <td className="text-ink2 whitespace-nowrap">
                {w.realizedPnlUsd !== null ? `${fmtUsd(w.realizedPnlUsd)} profit` : '—'}
                {w.winRate !== null ? ` · ${fmtPct(w.winRate * 100, 0)} wins` : ''}
                {w.tokensTraded ? ` · ${w.tokensTraded} tokens` : ''}
              </td>
              <td className="mono text-right">
                {w.buys ? fmtUsd(w.buyUsd) : '—'}
                <span className="text-ink3 font-sans"> {trades(w.buys, 'buy')}</span>
              </td>
              <td className="mono text-right">
                {w.sells ? fmtUsd(w.sellUsd) : '—'}
                <span className="text-ink3 font-sans"> {trades(w.sells, 'sell')}</span>
              </td>
              <td className="mono text-right" style={{ color: flowColor(w.buyUsd - w.sellUsd) }}>{signed(w.buyUsd - w.sellUsd)}</td>
              <td className="text-right whitespace-nowrap">
                <Link to={`/tx/${w.lastSignature}`} className="mono text-ink2 hover:text-accent">
                  {fmtAge(w.lastAt)} ago
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SmartFlowSection() {
  const q = useSmartFlow();
  const r = q.data;
  return (
    <Section
      title={`What smart money traded · last ${THRESHOLDS.smartFlow.windowHours} h`}
      help="smart.flow"
      right={r ? <span className="text-xs text-ink3">{r.smartWallets} smart wallets{r.lastPollAt ? ` · ${r.poolsWatched} pools watched` : ""}{r.lastPollAt ? ` · checked ${fmtAge(r.lastPollAt / 1000)} ago` : ''}</span> : null}
    >
      {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {r ? (
        r.rows.length ? (
          <>
            <p className="text-xs text-ink3 mb-2">
              Tokens that smart-money wallets traded in the last {r.windowHours} hours. Amounts are dollar totals of all their trades in that token. Click a row to see each wallet.
            </p>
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
