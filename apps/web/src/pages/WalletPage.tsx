import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fmtAge, fmtNum, fmtPct, fmtUsd, type DeployerSummary, type FundingHop, type WalletProfile } from '@cliff/core';
import { api } from '../lib/api';
import { useAutoRun, useJob } from '../lib/useJob';
import { useWallet } from '../lib/queries';
import { Address, Banner, CgAttribution, Empty, ErrorState, LabelChip, Notes, Progress, RiskChip, Section, Skeleton, Stat } from '../components/ui';
import { OutcomeBar } from '../components/charts';
import { Icon } from '../components/Icon';

/** `auto` (the canvas inspector) runs the funding trace and launch scan by itself and drops their buttons. */
/** `summary` keeps only what no canvas toggle shows: labels, basic stats and trading record. */
export function WalletBody({ w, compact, auto, summary }: { w: WalletProfile; compact?: boolean; auto?: boolean; summary?: boolean }) {
  const launches = useQuery({ queryKey: ['launches', w.address], queryFn: () => api<DeployerSummary>(`/api/wallet/${w.address}/launches`), staleTime: 300_000 });
  const qc = useQueryClient();
  const scan = useJob<DeployerSummary>();
  const trace = useJob<FundingHop[]>();
  const l = scan.result ?? launches.data;
  const runTrace = () => void trace.run(`/api/wallet/${w.address}/funding/trace`, { hops: 3 });
  const runScan = async () => {
    const r = await scan.run(`/api/wallet/${w.address}/launches/scan`);
    if (r) void qc.invalidateQueries({ queryKey: ['wallet', w.address] });
  };
  const isWallet = w.accountType === 'wallet';
  useAutoRun(!summary && !!auto && isWallet && !!w.funder && !trace.running && !trace.result && !trace.error, runTrace);
  useAutoRun(!summary && !!auto && isWallet && !launches.isLoading && !l?.scanned && !scan.running && !scan.result && !scan.error, runScan, 1200);
  return (
    <div className="space-y-3">
      <Section title="Behavior" help="label.seed">
        <div className="flex flex-wrap gap-1.5">
          {w.labels.length ? w.labels.map((x) => <LabelChip key={x.id} l={x} />) : <span className="text-sm text-ink3">No behavioral labels yet.</span>}
          {w.accountType !== 'wallet' ? <span className="chip border-line text-ink2">{w.accountType}</span> : null}
        </div>
        <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'} gap-3 mt-3`}>
          <Stat label="SOL balance" value={fmtNum(w.solBalance, 3)} />
          <Stat label="First seen" value={w.firstSeen ? `${fmtAge(w.firstSeen)} ago` : '—'} sub={w.firstSeenSignature ? <Address address={w.firstSeenSignature} kind="tx" to={`/tx/${w.firstSeenSignature}`} /> : null} />
          <Stat label="Launches" value={w.launchCount ?? (l?.scanned ? l.launches.length : '—')} />
          <Stat label="Holdings" value={w.holdings.length} />
        </div>
      </Section>
      {summary ? null : <Section title="Funding" help="funding.first">
        {w.funder ? (
          <div className="text-sm space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              First funded by <Address address={w.funder.funder!} to={`/wallet/${w.funder.funder}`} label={w.funder.funderLabel} /> with <span className="mono">{w.funder.amountSol?.toFixed(3)} SOL</span>
            </div>
            {w.funder.signature ? <Address address={w.funder.signature} kind="tx" to={`/tx/${w.funder.signature}`} head={8} tail={8} /> : null}
          </div>
        ) : (
          <div className="text-sm text-ink3">No qualifying inbound SOL funding found in the earliest history.</div>
        )}
        {trace.running ? <div className="mt-2"><Progress stage={trace.stage} pct={trace.pct} /></div> : null}
        {trace.result ? (
          <ol className="mt-3 space-y-1 text-sm">
            {trace.result.map((h, i) => (
              <li key={i} className="flex items-center gap-2 flex-wrap">
                <span className="mono text-ink3">hop {i + 1}</span>
                <Address address={h.wallet} to={`/wallet/${h.wallet}`} />
                <Icon name="chevron" size={12} className="text-ink3 rotate-180" />
                {h.funder ? <Address address={h.funder} to={`/wallet/${h.funder}`} label={h.funderLabel} /> : <span className="text-ink3">no funder</span>}
                {h.amountSol !== null ? <span className="mono text-xs text-ink2">{h.amountSol.toFixed(3)} SOL</span> : null}
                {h.stopReason ? <span className="chip border-line text-ink3">stop: {h.stopReason}</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
        {trace.error ? <Banner tone="error" onRetry={runTrace}>Funding trace failed: {trace.error}</Banner> : null}
        {!auto ? (
          <button className="btn mt-3" disabled={trace.running} onClick={runTrace}>
            <Icon name="route" size={14} /> Trace funding back 3 hops
          </button>
        ) : null}
      </Section>}
      {w.performance ? (
        <Section title="Trading performance" help="label.smart_money" right={<CgAttribution />}>
          <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'} gap-3`}>
            <Stat label="Realized PnL" value={fmtUsd(w.performance.realizedPnlUsd)} />
            <Stat label="Win rate" value={fmtPct(w.performance.winRate * 100, 0)} />
            <Stat label="Tokens traded" value={w.performance.tokensTraded} sub="sample size" />
            <Stat label="Smart money" value={w.performance.isSmartMoney ? 'Yes' : 'No'} />
          </div>
        </Section>
      ) : null}
      {summary ? null : (
      <>
      <Section title="Tokens launched" help="launch.detect" right={l?.scanned ? <CgAttribution price /> : null}>
        {l?.scanned ? (
          <>
            <OutcomeBar outcomes={l.outcomes} />
            <div className="mt-2 max-h-56 overflow-auto">
              {l.launches.length === 0 ? <Empty>No token launches found{l.scanState?.truncated ? ' in the scanned history' : ''}.</Empty> : null}
              {l.launches.slice(0, 100).map((x) => (
                <div key={x.mint} className="flex items-center justify-between py-1 border-b border-line text-sm">
                  <Address address={x.mint} to={`/token/${x.mint}`} label={x.symbol} />
                  <span title={x.outcomeReason}>
                    <RiskChip level={x.outcome === 'rugged' ? 'critical' : x.outcome === 'dead' ? 'high' : x.outcome === 'unknown' ? 'unknown' : 'low'} label={x.outcome} compact />
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="text-sm text-ink3">{scan.running ? "Reading this wallet's history oldest-first for token creations…" : "Not scanned. A scan reads this wallet's full history oldest-first to find token creations."}</div>
        )}
        {scan.running ? <div className="mt-2"><Progress stage={scan.stage} pct={scan.pct} /></div> : null}
        {scan.error ? <Banner tone="error" onRetry={() => void runScan()}>Launch scan failed: {scan.error}</Banner> : null}
        {!auto ? (
          <button className="btn mt-3" disabled={scan.running} onClick={() => void runScan()}>
            <Icon name="clock" size={14} /> {l?.scanned ? 'Rescan for tokens this wallet created' : 'Find tokens this wallet created'}
          </button>
        ) : null}
      </Section>
      {!compact || auto ? (
        <Section title="Holdings" right={<CgAttribution price />}>
          {w.holdings.length === 0 ? (
            <Empty>No token holdings.</Empty>
          ) : (
            <table className="table-dense w-full">
              <thead>
                <tr>
                  <th>Token</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {w.holdings.map((h) => (
                  <tr key={h.mint}>
                    <td>
                      <Address address={h.mint} to={`/token/${h.mint}`} />
                    </td>
                    <td className="mono text-right">{fmtNum(h.amount)}</td>
                    <td className="mono text-right">{fmtUsd(h.valueUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      ) : null}
      </>
      )}
      <Notes notes={w.notes} />
    </div>
  );
}

export function WalletPage() {
  const { addr } = useParams();
  const nav = useNavigate();
  const q = useWallet(addr);
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-5xl mx-auto w-full space-y-3">
        <div className="card p-4 flex items-center gap-3">
          <Icon name="wallet" size={28} className="text-wallet" />
          <div className="flex-1 min-w-0">
            <div className="label-meta">Wallet</div>
            {addr ? <Address address={addr} head={8} tail={8} /> : null}
          </div>
          <button className="btn-primary" onClick={() => nav(`/investigate?seed=wallet:${addr}`)}>
            <Icon name="graph" size={14} /> Investigate on canvas
          </button>
        </div>
        {q.isLoading ? <Skeleton className="h-64" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data ? <WalletBody w={q.data} /> : null}
        <div className="text-xs text-ink3">
          Labels are behavioral and evidence-backed. See <Link className="text-accent" to="/methodology">methodology</Link>.
        </div>
      </div>
    </div>
  );
}
