import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import * as Popover from '@radix-ui/react-popover';
import {
  CATEGORY_LABEL,
  fmtAge,
  fmtNum,
  fmtPct,
  fmtUsd,
  THRESHOLDS,
  type DeployerSummary,
  type ExecutionResponse,
  type HoldersResponse,
  type RiskReport,
  type TokenDossier,
} from '@cliff/core';
import { api } from '../lib/api';
import { useAutoRun, useJob } from '../lib/useJob';
import { useBundles, useDeployer, useHolders, useHoldersChart, useOhlcv, useTraders, useTrades } from '../lib/queries';
import { DistributionBar, HoldersLine, ImpactChart, OutcomeBar, PriceChart, ScoreRing, type ChartMarker } from './charts';
import { Icon } from './Icon';
import { Address, AsOf, Banner, CgAttribution, Empty, ErrorState, LabelChip, Notes, Progress, RiskChip, Section, SeverityChip, Skeleton, Stat, TokenLogo } from './ui';

/** `compact` lays the stats out for a narrow panel (the canvas inspector) regardless of screen width. */
export function DossierHeader({ d, onInvestigate, compact }: { d: TokenDossier; onInvestigate?: () => void; compact?: boolean }) {
  const ageS = d.createdAt ? Date.parse(d.createdAt) / 1000 : null;
  return (
    <div className="card p-4">
      <div className="flex items-start gap-3">
        <TokenLogo src={d.imageUrl} symbol={d.symbol} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className={`${compact ? 'text-md' : 'text-lg'} font-semibold truncate`}>{d.name}</h1>
            <span className="text-ink3 mono">{d.symbol}</span>
            <span className="chip border-line-strong text-ink2" title={d.assetClassReason}>
              {d.assetClass === 'tokenized_asset' ? 'Tokenized asset' : 'Crypto asset'}
            </span>
            {d.gt.verified ? (
              <span className="chip border-risk-low/50 text-risk-low">
                <Icon name="check" size={11} /> Verified
              </span>
            ) : null}
          </div>
          <Address address={d.mint} className="text-ink2 mt-0.5" head={6} tail={6} />
        </div>
        <Popover.Root>
          <Popover.Trigger asChild>
            <button className="shrink-0" aria-label="GeckoTerminal score breakdown">
              <ScoreRing score={d.gt.score} />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content sideOffset={6} className="z-50 card p-3 w-64 text-sm shadow-xl">
              <div className="font-medium mb-2">GeckoTerminal score</div>
              {d.gt.details ? (
                Object.entries(d.gt.details).map(([k, v]) => (
                  <div key={k} className="flex justify-between py-0.5">
                    <span className="capitalize text-ink2">{k}</span>
                    <span className="mono">{v === null ? '—' : v.toFixed(0)}</span>
                  </div>
                ))
              ) : (
                <div className="text-ink3">No breakdown available.</div>
              )}
              <CgAttribution className="block mt-2" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <div className={`grid ${compact ? 'grid-cols-3 gap-x-3 gap-y-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4'} mt-4`}>
        <Stat label="Price" value={fmtUsd(d.priceUsd)} sub={d.priceChange24hPct !== null ? <span style={{ color: d.priceChange24hPct >= 0 ? 'var(--risk-low)' : 'var(--risk-critical)' }}>{d.priceChange24hPct >= 0 ? '+' : ''}{fmtPct(d.priceChange24hPct, 2)} 24h</span> : null} />
        <Stat label="FDV" value={fmtUsd(d.fdvUsd)} />
        <Stat label="Market cap" value={fmtUsd(d.marketCapUsd)} />
        <Stat label="Liquidity" value={fmtUsd(d.liquidityUsd)} />
        <Stat label="Volume 24h" value={fmtUsd(d.volume24hUsd)} />
        <Stat label="Age" value={fmtAge(ageS)} sub={`${fmtNum(d.holders.count, 0)} holders`} />
      </div>
      <div className="flex items-center justify-between mt-3">
        <CgAttribution />
        <div className="flex gap-2">
          {onInvestigate ? (
            <button className="btn-primary" onClick={onInvestigate}>
              <Icon name="graph" size={14} /> Investigate on canvas
            </button>
          ) : null}
        </div>
      </div>
      <div className="mt-3">
        <Notes notes={d.notes} />
      </div>
    </div>
  );
}

export function VerdictStrip({ risk, onViewFindings, compact }: { risk: RiskReport | undefined; onViewFindings?: () => void; compact?: boolean }) {
  if (!risk) return <Skeleton className="h-16" />;
  return (
    <div className={`card p-3 flex flex-wrap items-center ${compact ? 'gap-2' : 'gap-3'}`}>
      <div className={`flex items-center gap-2 ${compact ? 'w-full' : ''}`}>
        <span className="label-meta">Overall risk</span>
        <RiskChip level={risk.overall} />
      </div>
      {!compact ? <div className="h-5 w-px bg-line" /> : null}
      <div className="flex flex-wrap gap-1.5 flex-1">
        {risk.categories.map((c) => (
          <span key={c.category} title={c.analyzed ? `${c.findingIds.length} findings` : c.missingReason ?? 'Not analyzed yet'}>
            <RiskChip level={c.level} label={CATEGORY_LABEL[c.category]} compact />
          </span>
        ))}
      </div>
      {onViewFindings ? (
        <button className="btn" onClick={onViewFindings}>
          View {risk.findings.length} findings
        </button>
      ) : null}
    </div>
  );
}

export function FindingsList({ risk, onSelect, activeId }: { risk: RiskReport; onSelect?: (id: string) => void; activeId?: string | null }) {
  const by = risk.categories.filter((c) => c.findingIds.length);
  return (
    <div className="space-y-4">
      {by.map((c) => (
        <div key={c.category}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="label-meta">{CATEGORY_LABEL[c.category]}</span>
            <RiskChip level={c.level} />
          </div>
          <ul className="space-y-1.5">
            {risk.findings
              .filter((f) => f.category === c.category)
              .map((f) => (
                <li key={f.id}>
                  <button
                    onClick={() => onSelect?.(f.id)}
                    className={`w-full text-left rounded-ctl border px-2.5 py-2 transition-colors ${activeId === f.id ? 'border-accent bg-accent-dim' : 'border-line bg-s1 hover:bg-s3'}`}
                  >
                    <div className="flex items-start gap-2">
                      <SeverityChip s={f.severity} />
                      <span className="text-sm text-ink1 flex-1">{f.title}</span>
                    </div>
                    <div className="text-xs text-ink3 mt-1">{f.detail}</div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-ink3">
                      <span className="uppercase">{f.source}</span>
                      <Link to={`/methodology#${f.ruleId}`} onClick={(e) => e.stopPropagation()} className="hover:text-accent">
                        rule {f.ruleId}
                      </Link>
                      {f.signatures?.length ? <span>{f.signatures.length} tx</span> : null}
                    </div>
                  </button>
                </li>
              ))}
          </ul>
        </div>
      ))}
      {risk.categories.some((c) => !c.analyzed) ? (
        <div className="text-xs text-ink3">
          Not yet analyzed: {risk.categories.filter((c) => !c.analyzed).map((c) => `${CATEGORY_LABEL[c.category]}${c.missingReason ? ` (${c.missingReason})` : ''}`).join(' · ')}
        </div>
      ) : null}
    </div>
  );
}

function SecRow({ ok, title, meaning, value }: { ok: boolean | null; title: string; meaning: string; value?: string | null }) {
  const color = ok === null ? 'var(--risk-unknown)' : ok ? 'var(--risk-low)' : 'var(--risk-high)';
  return (
    <div className="flex items-start gap-3 py-2 border-b border-line last:border-0">
      <span style={{ color }} className="mt-0.5">
        <Icon name={ok === null ? 'info' : ok ? 'check' : 'alert'} size={15} />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm text-ink1">{title}</div>
        <div className="text-xs text-ink3">{meaning}</div>
      </div>
      {value ? <span className="mono text-xs text-ink2 truncate max-w-[40%]">{value}</span> : null}
    </div>
  );
}

export function SecuritySection({ d }: { d: TokenDossier }) {
  const s = d.security;
  const tk = d.assetClass === 'tokenized_asset';
  return (
    <Section title="Security" help="risk.authorities" right={<span className="text-xs text-ink3">{s.source}</span>}>
      <SecRow
        ok={s.mintAuthorityActive === null ? null : tk ? true : !s.mintAuthorityActive}
        title={s.mintAuthorityActive === null ? 'Mint authority unknown' : s.mintAuthorityActive ? 'Mint authority active' : 'Mint authority renounced'}
        meaning={tk ? 'For tokenized instruments the issuer is expected to control minting against the underlying.' : s.mintAuthorityActive ? 'New supply can be minted at any time.' : 'Supply is fixed.'}
        value={s.mintAuthority}
      />
      <SecRow
        ok={s.freezeAuthorityActive === null ? null : tk ? true : !s.freezeAuthorityActive}
        title={s.freezeAuthorityActive === null ? 'Freeze authority unknown' : s.freezeAuthorityActive ? 'Freeze authority active' : 'Freeze authority renounced'}
        meaning={tk ? 'Usually required for issuer compliance — informational, not a red flag for a known issuer.' : s.freezeAuthorityActive ? 'Holder accounts can be frozen, blocking sales.' : 'Holders cannot be frozen.'}
        value={s.freezeAuthority}
      />
      <SecRow
        ok={s.isHoneypot === true ? false : s.isHoneypot === false ? true : null}
        title={s.isHoneypot === true ? 'Honeypot flagged' : s.isHoneypot === false ? 'Not flagged as honeypot' : 'Honeypot status unknown'}
        meaning="CoinGecko honeypot detection. Unknown is a data gap, not a pass."
      />
      <SecRow
        ok={s.extensions.some((e) => ['permanentDelegate', 'transferHook', 'transferFeeConfig', 'nonTransferable'].includes(e)) ? (tk ? true : false) : s.tokenProgram ? true : null}
        title={s.tokenProgram === 'token2022' ? `Token-2022 · ${s.extensions.length ? s.extensions.join(', ') : 'no extensions'}` : s.tokenProgram === 'spl' ? 'Standard SPL token (no extensions)' : 'Token program unknown'}
        meaning="Extensions such as permanent delegate or transfer hooks change who can move tokens."
      />
    </Section>
  );
}

export function DeployerSection({ mint, onExpand, auto }: { mint: string; onExpand?: () => void; auto?: boolean }) {
  const q = useDeployer(mint);
  const qc = useQueryClient();
  const job = useJob<DeployerSummary>();
  const d = job.result ?? q.data;
  const scan = async () => {
    const r = await job.run(`/api/token/${mint}/deployer/scan`);
    if (r) {
      qc.setQueryData(['deployer', mint], r);
      void qc.invalidateQueries({ queryKey: ['risk', mint] });
    }
  };
  useAutoRun(!!auto && !!d?.creator && !d.scanned && !job.running && !job.result && !job.error, scan);
  return (
    <Section title="Deployer" help="launch.detect" right={d ? <AsOf ts={d.asOf} /> : null}>
      {q.isLoading ? <Skeleton className="h-20" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {d ? (
        d.creator ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Address address={d.creator} to={`/wallet/${d.creator}`} />
              <span className="text-xs text-ink3">{d.creatorSource === 'coingecko' ? 'via CoinGecko developer_address' : 'fee payer of the creation tx'}</span>
              {d.labels.map((l) => (
                <LabelChip key={l.id} l={l} />
              ))}
            </div>
            {d.scanned ? (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <Stat label="Launches" value={d.launches.length} sub={d.scanState?.truncated ? 'history truncated' : 'full history'} />
                  <Stat label="Last 30d" value={d.launchesLast30d} />
                  <Stat label="Median lifespan" value={d.medianLifespanHours !== null ? `${d.medianLifespanHours.toFixed(0)}h` : '—'} sub="of dead/rugged" />
                </div>
                <OutcomeBar outcomes={d.outcomes} />
                <CgAttribution price className="block" />
                <SharedFunderNote d={d} />
                {d.launches.length > 0 ? (
                  <div className="max-h-56 overflow-auto border border-line rounded-ctl">
                    <table className="table-dense w-full">
                      <thead>
                        <tr>
                          <th>Token</th>
                          <th>Platform</th>
                          <th>Launched</th>
                          <th>Outcome</th>
                          <th className="text-right">Liquidity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.launches.slice(0, 100).map((l) => (
                          <tr key={l.mint}>
                            <td>
                              <Address address={l.mint} to={`/token/${l.mint}`} label={l.symbol} />
                            </td>
                            <td className="text-ink2">{l.platform}</td>
                            <td className="mono text-ink2">{l.timestamp ? fmtAge(l.timestamp) + ' ago' : '—'}</td>
                            <td title={l.outcomeReason}>
                              <RiskChip level={l.outcome === 'rugged' ? 'critical' : l.outcome === 'dead' ? 'high' : l.outcome === 'unknown' ? 'unknown' : 'low'} label={l.outcome} compact />
                            </td>
                            <td className="mono text-right">{fmtUsd(l.liquidityUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="text-sm text-ink2">{job.running ? "Reading the deployer's transactions oldest-first to find every token it created…" : "History not scanned yet. A scan reads the deployer's transactions oldest-first (Helius) to find every token it created."}</div>
            )}
            {job.running ? <Progress stage={job.stage} pct={job.pct} /> : null}
            {job.error ? <Banner tone="error" onRetry={scan}>Deployer history scan failed: {job.error}</Banner> : null}
            <div className={`flex gap-2 ${auto ? 'hidden' : ''}`}>
              <button className="btn" disabled={job.running} onClick={scan}>
                <Icon name="clock" size={14} /> {d.scanned ? 'Rescan deployer history' : "Scan deployer's past launches"}
              </button>
              {onExpand ? (
                <button className="btn" onClick={onExpand}>
                  <Icon name="graph" size={14} /> Expand on canvas
                </button>
              ) : null}
            </div>
            <Notes notes={d.notes} />
          </div>
        ) : (
          <Empty>Creator could not be identified. {d.notes?.join(' · ')}</Empty>
        )
      ) : null}
    </Section>
  );
}

const HOLDER_RANGES = [['7', '7d'], ['30', '30d'], ['max', 'All']] as const;

/** Holder count over time. Hidden when CoinGecko has no history for the token. */
function HolderTrend({ mint }: { mint: string }) {
  const [days, setDays] = useState<'7' | '30' | 'max'>('30');
  const q = useHoldersChart(mint, days);
  const pts = q.data?.points ?? [];
  if (q.isError || (q.isSuccess && pts.length < 2 && days === '30')) return null;
  const first = pts[0]?.[1];
  const last = pts[pts.length - 1]?.[1];
  const change = first && last != null ? ((last - first) / first) * 100 : null;
  return (
    <div className="mt-4">
      <div className="flex items-baseline gap-3 mb-1">
        <div className="label-meta">Holders over time</div>
        {last != null ? (
          <div className="mono text-sm">
            {last.toLocaleString()}
            {change != null ? (
              <span className="ml-2 text-xs" style={{ color: change >= 0 ? 'var(--risk-low)' : 'var(--risk-critical)' }}>
                {change >= 0 ? '+' : ''}
                {change.toFixed(1)}% over {days === 'max' ? 'the full history' : `${days} days`}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="ml-auto flex rounded-ctl border border-line overflow-hidden" role="group" aria-label="Holder history range">
          {HOLDER_RANGES.map(([v, l]) => (
            <button key={v} onClick={() => setDays(v)} aria-pressed={days === v} className={`px-2 h-6 text-xs mono ${days === v ? 'bg-s3 text-ink1' : 'text-ink3 hover:text-ink1'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {q.isLoading ? <Skeleton className="h-[140px]" /> : pts.length >= 2 ? <HoldersLine points={pts} /> : <div className="text-xs text-ink3 py-6">Not enough history for this range yet.</div>}
    </div>
  );
}

function SharedFunderNote({ d }: { d: DeployerSummary }) {
  const s = d.sharedFunder;
  if (!s) return null;
  if (s.funderIsHub)
    return (
      <div className="text-xs text-ink3">
        First funded from {s.funderLabel ?? 'a high-activity hub'} (<Address address={s.funder} to={`/wallet/${s.funder}`} />), so shared funding with other deployers is not meaningful.
      </div>
    );
  if (!s.otherDeployers.length)
    return (
      <div className="text-xs text-ink3">
        First funded by <Address address={s.funder} to={`/wallet/${s.funder}`} />. No other deployer scanned in Cliff shares this funder.
      </div>
    );
  const launches = s.otherDeployers.reduce((a, x) => a + x.launches, 0);
  const rugged = s.otherDeployers.reduce((a, x) => a + x.rugged, 0);
  return (
    <div className="rounded-ctl border p-3 space-y-2" style={{ borderColor: 'var(--cluster)' }}>
      <div className="text-sm">
        The funder <Address address={s.funder} to={`/wallet/${s.funder}`} /> also funded {s.otherDeployers.length} other deployer{s.otherDeployers.length === 1 ? '' : 's'}: {launches} launch{launches === 1 ? '' : 'es'}, {rugged} rugged.
        <Link to="/methodology#deployer.shared_funder" className="ml-2 text-xs text-ink3 hover:text-accent">How this is found</Link>
      </div>
      <ul className="text-xs space-y-1">
        {s.otherDeployers.slice(0, 8).map((o) => (
          <li key={o.creator} className="flex items-center gap-2">
            <Address address={o.creator} to={`/wallet/${o.creator}`} />
            <span className="text-ink3">
              {o.launches} launch{o.launches === 1 ? '' : 'es'} · {o.rugged} rugged · {o.dead} dead
            </span>
            <Link className="ml-auto mono text-ink3 hover:text-ink1" to={`/tx/${o.fundingSignature}`}>
              funding tx
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DistributionSection({ d, onCluster, auto }: { d: TokenDossier; onCluster?: (h: HoldersResponse) => void; auto?: boolean }) {
  const q = useHolders(d.mint);
  const qc = useQueryClient();
  const job = useJob<HoldersResponse>();
  const h = job.result ?? q.data;
  const cluster = async () => {
    const r = await job.run(`/api/token/${d.mint}/holders/cluster`);
    if (r) {
      qc.setQueryData(['holders', d.mint], r);
      void qc.invalidateQueries({ queryKey: ['risk', d.mint] });
      onCluster?.(r);
    }
  };
  useAutoRun(!!auto && !!h && !h.clustered && h.holders.length > 0 && !job.running && !job.result && !job.error, cluster);
  return (
    <Section title="Distribution" help="cluster.holders" right={<CgAttribution />}>
      {d.holders.distribution ? <DistributionBar dist={d.holders.distribution} /> : <div className="text-sm text-ink3">Holder distribution not available from CoinGecko.</div>}
      <HolderTrend mint={d.mint} />
      <div className="grid grid-cols-2 gap-3 mt-4">
        <div className="rounded-ctl border border-line p-3">
          <div className="label-meta">Raw top-10</div>
          <div className="mono text-xl">{fmtPct(h?.rawTop10Pct ?? d.holders.distribution?.['top_10'] ?? null)}</div>
          <div className="text-xs text-ink3">excludes pools, programs, burn</div>
        </div>
        <div className="rounded-ctl border p-3" style={{ borderColor: h?.clustered ? 'var(--cluster)' : 'var(--border)' }}>
          <div className="label-meta">Effective top-10</div>
          <div className="mono text-xl" style={{ color: h?.clustered ? 'var(--cluster)' : undefined }}>{h?.clustered ? fmtPct(h.effectiveTop10Pct) : '—'}</div>
          <div className="text-xs text-ink3">{h?.clustered ? `${h.clusters.length} linked cluster${h.clusters.length === 1 ? '' : 's'} merged` : job.running ? 'tracing who funded each holder…' : 'needs holder clustering'}</div>
        </div>
      </div>
      {job.running ? (
        <div className="mt-3">
          <Progress stage={job.stage} pct={job.pct} />
        </div>
      ) : null}
      {job.error ? <div className="mt-3"><Banner tone="error" onRetry={cluster}>Holder clustering failed: {job.error}</Banner></div> : null}
      {!h?.clustered && !auto ? (
        <button className="btn mt-3" disabled={job.running} onClick={cluster}>
          <Icon name="cluster" size={14} /> Cluster holders by funding
        </button>
      ) : null}
      {q.isLoading ? <Skeleton className="h-40 mt-3" /> : q.isError ? <div className="mt-3"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : null}
      {h ? (
        <div className="mt-3 max-h-72 overflow-auto border border-line rounded-ctl">
          <table className="table-dense w-full">
            <thead>
              <tr>
                <th>#</th>
                <th>Holder</th>
                <th className="text-right">% supply</th>
                <th className="text-right">Value</th>
                <th>Cluster</th>
              </tr>
            </thead>
            <tbody>
              {h.holders.map((r) => (
                <tr key={r.address} className={r.excluded ? 'opacity-60' : ''}>
                  <td className="mono text-ink3">{r.rank}</td>
                  <td>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Address address={r.address} to={`/wallet/${r.address}`} label={r.label} />
                      {r.excluded ? <span className="chip border-line text-ink3">{r.excluded}</span> : null}
                      {r.labels.map((l) => (
                        <LabelChip key={l.id} l={l} />
                      ))}
                    </div>
                  </td>
                  <td className="mono text-right">{fmtPct(r.pct, 2)}</td>
                  <td className="mono text-right">{fmtUsd(r.valueUsd)}</td>
                  <td>{r.clusterId ? <span className="chip border-cluster/50 text-cluster">{r.clusterId.toUpperCase()}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="mt-2"><Notes notes={h?.notes} /></div>
    </Section>
  );
}

export function SmartMoneySection({ mint }: { mint: string }) {
  const q = useTraders(mint);
  return (
    <Section title="Top traders & smart money" help="label.smart_money" right={<CgAttribution />}>
      {q.isLoading ? <Skeleton className="h-32" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {q.data ? (
        q.data.traders.length === 0 ? (
          <Empty>No top-trader data for this token yet — it may be too new, or CoinGecko does not support it.</Empty>
        ) : (
          <>
            <div className="flex gap-6 mb-3">
              <Stat label="Smart-money wallets" value={q.data.traders.filter((t) => t.isSmartMoney).length} />
              <Stat label="Smart-money net flow" value={fmtUsd(q.data.smartMoneyNetFlowUsd)} />
            </div>
            <div className="max-h-64 overflow-auto border border-line rounded-ctl">
              <table className="table-dense w-full">
                <thead>
                  <tr>
                    <th>Trader</th>
                    <th className="text-right">Realized PnL</th>
                    <th className="text-right">Unrealized</th>
                    <th className="text-right">Bought</th>
                    <th className="text-right">Sold</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.traders.map((t) => (
                    <tr key={t.address}>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <Address address={t.address} to={`/wallet/${t.address}`} label={t.label ?? t.name} />
                          {t.isSmartMoney ? <span className="chip border-accent/50 text-accent">smart money</span> : null}
                        </div>
                      </td>
                      <td className="mono text-right" style={{ color: (t.realizedPnlUsd ?? 0) >= 0 ? 'var(--risk-low)' : 'var(--risk-critical)' }}>{fmtUsd(t.realizedPnlUsd)}</td>
                      <td className="mono text-right text-ink2">{fmtUsd(t.unrealizedPnlUsd)}</td>
                      <td className="mono text-right">{fmtUsd(t.totalBuyUsd)}</td>
                      <td className="mono text-right">{fmtUsd(t.totalSellUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}
    </Section>
  );
}

const TFS = ['5m', '15m', '1h', '4h', '1d'];
export function ChartSection({ d }: { d: TokenDossier }) {
  const [tf, setTf] = useState('1h');
  const [pool, setPool] = useState<string | null>(d.primaryPool);
  const q = useOhlcv(d.mint, pool, tf);
  const trades = useTrades(d.mint, pool);
  const traders = useTraders(d.mint);
  const deployer = useDeployer(d.mint, d.assetClass === 'crypto');
  const markers = useMemo<ChartMarker[]>(() => {
    const out: ChartMarker[] = [];
    const sm = new Set(traders.data?.traders.filter((t) => t.isSmartMoney).map((t) => t.address) ?? []);
    const dev = deployer.data?.creator;
    for (const t of trades.data?.trades ?? []) {
      if (!t.wallet) continue;
      if (sm.has(t.wallet)) out.push({ time: t.timestamp, kind: t.kind === 'buy' ? 'smart_entry' : 'smart_exit', text: t.kind === 'buy' ? 'SM buy' : 'SM sell' });
      else if (dev && t.wallet === dev && t.kind === 'sell') out.push({ time: t.timestamp, kind: 'deployer_sell', text: 'Deployer sell' });
    }
    return out;
  }, [trades.data, traders.data, deployer.data]);
  return (
    <Section
      title="Price"
      right={
        <div className="flex items-center gap-2">
          {d.pools.length > 1 ? (
            <select className="input h-7 text-xs" value={pool ?? ''} onChange={(e) => setPool(e.target.value)} aria-label="Pool">
              {d.pools.slice(0, 10).map((p) => (
                <option key={p.address} value={p.address}>
                  {p.name} · {fmtUsd(p.reserveUsd)}
                </option>
              ))}
            </select>
          ) : null}
          <div className="flex rounded-ctl border border-line overflow-hidden">
            {TFS.map((t) => (
              <button key={t} onClick={() => setTf(t)} className={`px-2 h-7 text-xs mono ${tf === t ? 'bg-s3 text-ink1' : 'text-ink3 hover:text-ink1'}`}>
                {t}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {!pool ? <Empty>No pool to chart.</Empty> : q.isLoading ? <Skeleton className="h-64" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data?.candles.length ? <PriceChart candles={q.data.candles} markers={markers} /> : <Empty>No candles for this timeframe.</Empty>}
      <div className="flex items-center justify-between mt-2 text-xs text-ink3">
        <span>Markers: smart-money entries/exits and deployer sells from the pool's recent trades.</span>
        <CgAttribution />
      </div>
    </Section>
  );
}

export function ExecutionSection({ d }: { d: TokenDossier }) {
  const [sizes, setSizes] = useState(THRESHOLDS.execution.defaultSizesUsd.join(', '));
  const [data, setData] = useState<ExecutionResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const qc = useQueryClient();
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = sizes.split(/[,\s]+/).map(Number).filter((n) => n > 0).join(',');
      setData(await api<ExecutionResponse>(`/api/token/${d.mint}/execution?sizes=${s}`));
      void qc.invalidateQueries({ queryKey: ['risk', d.mint] });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Execution risk" help="risk.execution" right={data ? <AsOf ts={data.asOf} /> : null}>
      <div className="flex items-center gap-2 mb-3">
        <label className="text-xs text-ink3" htmlFor="sizes">
          Sizes (USD)
        </label>
        <input id="sizes" className="input flex-1 mono" value={sizes} onChange={(e) => setSizes(e.target.value)} />
        <button className="btn-primary" onClick={run} disabled={busy}>
          {busy ? 'Quoting…' : data ? 'Re-quote sizes' : 'Quote buy & sell'}
        </button>
      </div>
      {busy ? <Progress stage="Requesting Jupiter buy & sell quotes for each size (≈1 req/s)" pct={40} /> : null}
      {err ? <Banner tone="error">{err}</Banner> : null}
      {!data && !busy ? <div className="text-sm text-ink3">Quotes are fetched on demand from Jupiter (buy USDC→token, sell token→USDC) and cached for 30s.</div> : null}
      {data ? (
        <div className="space-y-3">
          <div className="text-sm text-ink1">{data.summary}</div>
          <div className="flex gap-4 text-xs">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: 'var(--flow-in)' }} /> Buy impact</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: 'var(--flow-out)' }} /> Sell impact</span>
          </div>
          <ImpactChart rungs={data.rungs} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label="Max size <1%" value={data.maxSizeUnder1Pct ? fmtUsd(data.maxSizeUnder1Pct) : 'none'} />
            <Stat label="Max size <5%" value={data.maxSizeUnder5Pct ? fmtUsd(data.maxSizeUnder5Pct) : 'none'} />
            <Stat label="Exit asymmetry" value={data.exitAsymmetry !== null ? `${data.exitAsymmetry.toFixed(2)}×` : '—'} />
            <Stat label="Realized vol (1d)" value={fmtPct(data.realizedVolatilityPct)} />
          </div>
          <table className="table-dense w-full">
            <thead>
              <tr>
                <th>Size</th>
                <th className="text-right">Buy impact</th>
                <th className="text-right">Sell impact</th>
                <th>Route</th>
              </tr>
            </thead>
            <tbody>
              {data.rungs.map((r) => (
                <tr key={r.sizeUsd}>
                  <td className="mono">{fmtUsd(r.sizeUsd)}</td>
                  <td className="mono text-right">{fmtPct(r.buyImpactPct, 2)}</td>
                  <td className="mono text-right">{fmtPct(r.sellImpactPct, 2)}</td>
                  <td className="text-xs text-ink2">{r.error ? <span className="text-risk-high">{r.error}</span> : [...new Set([...r.buyRoute, ...r.sellRoute])].join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Notes notes={data.notes} />
        </div>
      ) : null}
    </Section>
  );
}

export function PoolsSection({ d }: { d: TokenDossier }) {
  return (
    <Section title="Pools" right={<CgAttribution />}>
      {d.pools.length === 0 ? (
        <Empty>No pools found.</Empty>
      ) : (
        <div className="max-h-64 overflow-auto">
          <table className="table-dense w-full">
            <thead>
              <tr>
                <th>Pool</th>
                <th>Venue</th>
                <th className="text-right">Liquidity</th>
                <th className="text-right">Vol 24h</th>
                <th className="text-right">Age</th>
              </tr>
            </thead>
            <tbody>
              {d.pools.map((p) => (
                <tr key={p.address}>
                  <td>
                    <div className="text-sm">{p.name}</div>
                    <Address address={p.address} />
                  </td>
                  <td className="text-ink2">{p.dex ?? '—'}</td>
                  <td className="mono text-right">{fmtUsd(p.reserveUsd)}</td>
                  <td className="mono text-right">{fmtUsd(p.volume24hUsd)}</td>
                  <td className="mono text-right text-ink2">{p.createdAt ? fmtAge(Date.parse(p.createdAt) / 1000) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

export function TradesSection({ d }: { d: TokenDossier }) {
  const q = useTrades(d.mint, d.primaryPool);
  return (
    <Section title="Recent trades" right={<CgAttribution />}>
      {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {q.data ? (
        q.data.trades.length === 0 ? (
          <Empty>No trades in the last 24h.</Empty>
        ) : (
          <div className="max-h-72 overflow-auto">
            <table className="table-dense w-full">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Side</th>
                  <th>Wallet</th>
                  <th className="text-right">USD</th>
                  <th>Tx</th>
                </tr>
              </thead>
              <tbody>
                {q.data.trades.slice(0, 100).map((t) => (
                  <tr key={t.signature + t.wallet}>
                    <td className="mono text-ink2">{fmtAge(t.timestamp)}</td>
                    <td style={{ color: t.kind === 'buy' ? 'var(--risk-low)' : 'var(--risk-critical)' }}>{t.kind}</td>
                    <td>{t.wallet ? <Address address={t.wallet} to={`/wallet/${t.wallet}`} /> : '—'}</td>
                    <td className="mono text-right">{fmtUsd(t.volumeUsd)}</td>
                    <td>
                      <Address address={t.signature} kind="tx" to={`/tx/${t.signature}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </Section>
  );
}

export function BundlesSection({ mint, auto }: { mint: string; auto?: boolean }) {
  const q = useBundles(mint);
  const qc = useQueryClient();
  const job = useJob<import('@cliff/core').BundlesResponse>();
  const b = job.result ?? (q.data && !('pending' in q.data) ? q.data : null);
  const scan = async () => {
    const r = await job.run(`/api/token/${mint}/bundles/scan`);
    if (r) {
      qc.setQueryData(['bundles', mint], r);
      void qc.invalidateQueries({ queryKey: ['risk', mint] });
    }
  };
  useAutoRun(!!auto && !q.isLoading && !b && !job.running && !job.error, scan);
  return (
    <Section title="Launch bundles & snipers" help="bundle.launch" right={b ? <AsOf ts={b.asOf} /> : null}>
      {b ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Launch-window supply" value={fmtPct(b.launchWindowSupplyPct)} />
            <Stat label="Still held" value={fmtPct(b.launchWindowStillHeldPct)} />
            <Stat label="Slot groups" value={b.groups.length} sub={`${b.txsScanned} early txs scanned`} />
          </div>
          {b.groups.length === 0 ? <Empty>No launch-window buyers found.</Empty> : null}
          {b.groups.map((g) => (
            <div key={g.id} className="rounded-ctl border border-line p-2">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="mono text-ink2">slot {g.slot} · {g.buyers.length} buyer{g.buyers.length === 1 ? '' : 's'}</span>
                <span className="mono">{fmtPct(g.pctSupply, 2)} supply · {fmtPct(g.stillHeldPct, 0)} held{g.sharedFunder ? ' · shared funder' : ''}</span>
              </div>
              {g.buyers.map((x) => (
                <div key={x.wallet} className="flex items-center justify-between text-sm py-0.5">
                  <Address address={x.wallet} to={`/wallet/${x.wallet}`} />
                  <span className="mono text-xs text-ink2">{fmtPct(x.pctSupply, 2)} · <Address address={x.signature} kind="tx" to={`/tx/${x.signature}`} /></span>
                </div>
              ))}
            </div>
          ))}
          <Notes notes={b.notes} />
        </div>
      ) : (
        <div className="text-sm text-ink3 mb-3">Reads the mint's earliest transactions to find wallets that bought in the launch window.</div>
      )}
      {job.running ? <Progress stage={job.stage} pct={job.pct} /> : null}
      {job.error ? <Banner tone="error" onRetry={scan}>Launch scan failed: {job.error}</Banner> : null}
      {!auto ? (
        <button className="btn mt-3" disabled={job.running} onClick={scan}>
          <Icon name="search" size={14} /> {b ? 'Re-scan launch window' : 'Scan launch-window buyers'}
        </button>
      ) : null}
    </Section>
  );
}
