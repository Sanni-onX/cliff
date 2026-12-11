import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtAge, fmtPct, fmtUsd, THRESHOLDS } from '@cliff/core';
import { api } from '../lib/api';
import { Address, CgAttribution, Empty, ErrorState, Section, Skeleton, Stat } from '../components/ui';
import { SmartFlowSection } from '../components/Intelligence';

interface Board {
  wallets: { address: string; tokensTraded: number; realizedPnlUsd: number; winRate: number; sampleSize: number; lastActive: number; isSmartMoney: boolean }[];
  buying: { mint: string; symbol: string | null; wallets: number; balanceUsdProxy: number }[];
  trackedWallets: number;
  tokensObserved: number;
}

export function SmartMoneyPage() {
  const [minTokens, setMinTokens] = useState(2);
  const [smartOnly, setSmartOnly] = useState(false);
  const q = useQuery({ queryKey: ['smart', minTokens, smartOnly], queryFn: () => api<Board>(`/api/smart-money?minTokens=${minTokens}&smartOnly=${smartOnly}`) });
  const S = THRESHOLDS.smartMoney;
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-6xl mx-auto w-full space-y-3">
        <div className="card p-4 flex flex-wrap items-end gap-6">
          <div className="flex-1 min-w-[260px]">
            <h1 className="text-lg font-semibold">Smart Money Board</h1>
            <p className="text-sm text-ink2">
              Wallets ranked by realized PnL across every token Cliff has analyzed plus a background crawl of trending Solana tokens. Smart money needs ≥{S.minTokensTraded} tokens, ≥{Math.round(S.minWinRate * 100)}% win rate and ≥{fmtUsd(S.minRealizedPnlUsd)} realized. <Link to="/methodology#label.smart_money" className="text-accent">Method</Link>
            </p>
          </div>
          <Stat label="Tracked wallets" value={q.data?.trackedWallets ?? '—'} />
          <Stat label="Tokens observed" value={q.data?.tokensObserved ?? '—'} />
          <label className="text-sm text-ink2 flex items-center gap-2">
            Min tokens
            <input type="number" min={1} className="input w-16 mono" value={minTokens} onChange={(e) => setMinTokens(Math.max(1, Number(e.target.value)))} />
          </label>
          <label className="text-sm text-ink2 flex items-center gap-2">
            <input type="checkbox" checked={smartOnly} onChange={(e) => setSmartOnly(e.target.checked)} /> Smart money only
          </label>
        </div>
        <SmartFlowSection />
        <div className="grid lg:grid-cols-[1fr_320px] gap-3 items-start">
          <Section title="Wallets" right={<CgAttribution />}>
            {q.isLoading ? <Skeleton className="h-80" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
            {q.data ? (
              q.data.wallets.length === 0 ? (
                <Empty>No wallets meet the filter yet. The board fills as tokens are analyzed and the crawler runs.</Empty>
              ) : (
                <div className="overflow-auto max-h-[70vh]">
                  <table className="table-dense w-full">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Wallet</th>
                        <th className="text-right">Realized PnL</th>
                        <th className="text-right">Win rate</th>
                        <th className="text-right">Tokens</th>
                        <th className="text-right">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {q.data.wallets.map((w, i) => (
                        <tr key={w.address}>
                          <td className="mono text-ink3">{i + 1}</td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <Address address={w.address} to={`/wallet/${w.address}`} />
                              {w.isSmartMoney ? <span className="chip border-accent/50 text-accent">smart money</span> : null}
                            </div>
                          </td>
                          <td className="mono text-right" style={{ color: w.realizedPnlUsd >= 0 ? 'var(--risk-low)' : 'var(--risk-critical)' }}>{fmtUsd(w.realizedPnlUsd)}</td>
                          <td className="mono text-right">{fmtPct(w.winRate * 100, 0)}</td>
                          <td className="mono text-right">{w.tokensTraded}</td>
                          <td className="mono text-right text-ink2">{w.lastActive ? fmtAge(w.lastActive / 1000) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}
          </Section>
          <Section title="Net positions" right={<CgAttribution />}>
            {q.data?.buying.length ? (
              <ul className="space-y-2">
                {q.data.buying.map((b) => (
                  <li key={b.mint} className="flex items-center justify-between text-sm">
                    <Link to={`/token/${b.mint}`} className="hover:text-accent">
                      {b.symbol ?? b.mint.slice(0, 6)}
                    </Link>
                    <span className="mono text-xs text-ink2">
                      {b.wallets} wallets · net {fmtUsd(b.balanceUsdProxy)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No smart-money positions observed yet.</Empty>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
