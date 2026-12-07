import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtAge, fmtPct, fmtUsd, type LaunchFeedRow, type TokenizedAssetRow } from '@cliff/core';
import { api } from '../lib/api';
import { OmniboxInput } from '../components/Omnibox';
import { CgAttribution, ErrorState, Skeleton, TokenLogo, Tip } from '../components/ui';
import { Icon } from '../components/Icon';
import { SmartFlowList, useSmartFlow } from '../components/Intelligence';

// Static examples are real, long-lived mints; dynamic examples come from live CoinGecko data.
// Each one is phrased as the question it answers, and the link says what opens.
const STATIC_EXAMPLES = [
  { title: 'BONK', question: 'How concentrated is supply once wallets funded by the same source are counted as one holder?', action: 'Open BONK holder map', seed: 'token:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { title: 'WIF', question: "Which of dogwifhat's top traders are still holding, and has any of them been profitable elsewhere?", action: 'Open WIF trader map', seed: 'token:EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
];

function Chip({ ok, label, value }: { ok: boolean | null; label: string; value?: string }) {
  const c = ok === null ? 'var(--risk-unknown)' : ok ? 'var(--risk-low)' : 'var(--risk-high)';
  return (
    <span className="chip" style={{ borderColor: `${c}55`, color: c }}>
      <Icon name={ok === null ? 'info' : ok ? 'check' : 'alert'} size={10} />
      <span className="text-ink2">{label}</span>
      {value ? <span className="mono">{value}</span> : null}
    </span>
  );
}
const authOk = (v: string | null) => (v === null ? null : ['no', 'none', 'false'].includes(v.toLowerCase()));

function LiveFeed() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['feed'], queryFn: () => api<{ rows: LaunchFeedRow[]; asOf: number }>('/api/feed/launches'), refetchInterval: 30_000 });
  return (
    <section className="rounded-card bg-s1 overflow-hidden flex-1 lg:flex-none min-h-0 flex flex-col">
      <header className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-line">
        <h2 className="text-sm font-semibold flex items-center gap-2 whitespace-nowrap min-w-0">
          Newest Solana pools <span className="hidden xl:inline text-xs font-normal text-ink3">· updates every 30s</span>
        </h2>
        <CgAttribution />
      </header>
      {q.isLoading ? (
        <div className="p-4 space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : q.isError ? (
        <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
      ) : (
        <ul className="flex-1 min-h-0 divide-y divide-line overflow-auto">
          {q.data!.rows.map((r) => (
            <li key={r.pool}>
              <button onClick={() => nav(`/investigate?seed=token:${r.mint}`)} className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-s3 transition-colors">
                <TokenLogo src={r.imageUrl} symbol={r.symbol} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm truncate">{r.name}</span>
                    <span className="text-xs text-ink3 mono">{r.symbol}</span>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    <Chip ok={authOk(r.chips.mintAuthority)} label="mint" />
                    <Chip ok={authOk(r.chips.freezeAuthority)} label="freeze" />
                    <Chip ok={r.chips.top10Pct === null ? null : r.chips.top10Pct < 30} label="top10" value={r.chips.top10Pct !== null ? fmtPct(r.chips.top10Pct, 0) : undefined} />
                    {r.chips.launches ? <Chip ok={r.chips.launches < 5} label="dev launches" value={String(r.chips.launches)} /> : null}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="mono text-sm">{fmtUsd(r.reserveUsd)}</div>
                  <div className="text-xs text-ink3 mono">{r.createdAt ? fmtAge(Date.parse(r.createdAt) / 1000) : '—'} · {r.dex ?? ''}</div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Examples() {
  const nav = useNavigate();
  const feed = useQuery({ queryKey: ['feed'], queryFn: () => api<{ rows: LaunchFeedRow[] }>('/api/feed/launches'), staleTime: 30_000 });
  const tk = useQuery({ queryKey: ['tokenized'], queryFn: () => api<{ rows: TokenizedAssetRow[] }>('/api/tokenized-assets'), staleTime: 300_000 });
  const fresh = feed.data?.rows.find((r) => (r.reserveUsd ?? 0) > 0);
  const tok = tk.data?.rows.find((r) => r.mint);
  const rows = [
    ...STATIC_EXAMPLES,
    ...(fresh ? [{ title: fresh.symbol, question: `${fresh.name} launched ${fresh.createdAt ? fmtAge(Date.parse(fresh.createdAt) / 1000) + ' ago' : 'recently'}. Has its deployer launched and abandoned tokens before?`, action: `Check ${fresh.symbol}'s deployer`, seed: `token:${fresh.mint}` }] : []),
    ...(tok ? [{ title: tok.symbol ?? tok.name, question: `Does ${tok.name}'s on-chain price track the reference price, and who can freeze or mint it?`, action: `Open ${tok.symbol ?? tok.name} issuer controls`, seed: `token:${tok.mint}` }] : []),
  ];
  return (
    <ol className="divide-y divide-line border-y border-line">
      {rows.map((r) => (
        <li key={r.seed}>
          <button onClick={() => nav(`/investigate?seed=${r.seed}`)} className="group w-full text-left py-3 grid grid-cols-[4.5rem_1fr] gap-x-3 items-baseline">
            <span className="mono text-sm text-ink1 truncate">{r.title}</span>
            <span className="text-sm text-ink2 group-hover:text-ink1 transition-colors">{r.question}</span>
            <span />
            <span className="text-xs text-accent mt-1 group-hover:underline">{r.action} →</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Shown only when there is something to show: tokens smart-money wallets bought in the last day. */
function SmartBuying() {
  const q = useSmartFlow();
  const rows = (q.data?.rows ?? []).filter((r) => r.buyers > 0);
  if (!rows.length) return null;
  return (
    <section>
      <div className="flex items-baseline justify-between mb-1">
        <h2 className="label-meta">Smart money bought · 24 h</h2>
        <Link to="/smart-money" className="text-xs text-ink3 hover:text-accent">All →</Link>
      </div>
      <SmartFlowList rows={rows} limit={4} compact />
    </section>
  );
}

function Recent() {
  const q = useQuery({ queryKey: ['investigations'], queryFn: () => api<{ id: string; title: string; updatedAt: number; nodeCount: number }[]>('/api/investigations') });
  if (!q.data?.length) return null;
  return (
    <section>
      <h2 className="label-meta mb-2">Your investigations</h2>
      <div className="card divide-y divide-line">
        {q.data.slice(0, 5).map((i) => (
          <Link key={i.id} to={`/investigate/${i.id}`} className="flex items-center justify-between px-4 py-2.5 hover:bg-s3">
            <span className="text-sm">{i.title}</span>
            <span className="text-xs text-ink3 mono">
              {i.nodeCount} nodes · {fmtAge(i.updatedAt / 1000)} ago
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// The landing page never scrolls: it is a fixed-height column, and only the live feed list
// (and the examples column on short screens) scrolls inside its own box.
export function HomePage() {
  return (
    <div className="flex-1 min-h-0 overflow-hidden">
      <div className="h-full max-w-6xl mx-auto w-full px-4 py-[clamp(12px,3vh,40px)] flex flex-col gap-[clamp(12px,3vh,32px)]">
        <div className="shrink-0 max-w-2xl w-full mx-auto text-center space-y-[clamp(6px,1.5vh,16px)]">
          <OmniboxInput large autoFocus />
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-ink3">
            <Tip content="44-char base58 token address"><span>Mint</span></Tip>
            <span>·</span>
            <span>Wallet</span>
            <span>·</span>
            <span>Transaction signature</span>
            <span>·</span>
            <span>Name or ticker</span>
          </div>
        </div>
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1fr_1.1fr] gap-4 lg:gap-6">
          <div className="hidden sm:block shrink-0 max-h-[45%] lg:max-h-none min-h-0 overflow-auto space-y-4 pr-1">
            <section>
              <h2 className="label-meta mb-1">Examples</h2>
              <Examples />
            </section>
            <SmartBuying />
            <Recent />
          </div>
          <LiveFeed />
        </div>
      </div>
    </div>
  );
}
