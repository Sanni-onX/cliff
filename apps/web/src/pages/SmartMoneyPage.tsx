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
              Wallets with a proven trading record, found by reading the top traders of Solana tokens. A wallet counts as smart money after trading at least {S.minTokensTraded} tokens with a win rate of {Math.round(S.minWinRate * 100)}% or more and {fmtUsd(S.minRealizedPnlUsd)} or more in profit already taken. <Link to="/methodology#label.smart_money" className="text-accent">How this is worked out</Link>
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
          <Section title="Wallets by profit taken" right={<CgAttribution />}>
            <p className="text-xs text-ink3 mb-2">Profit is what each wallet made on tokens it sold, across every token Cliff has read. Win rate is the share of those tokens it sold at a profit.</p>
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
                        <th className="!text-right">Profit taken</th>
                        <th className="!text-right">Win rate</th>
                        <th className="!text-right">Tokens traded</th>
                        <th className="!text-right">Last active</th>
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
                          <td className="mono text-right text-ink2">{w.lastActive ? `${fmtAge(w.lastActive / 1000)} ago` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}
          </Section>
          <Section title="Smart money is net in" right={<CgAttribution />}>
            <p className="text-xs text-ink3 mb-2">Tokens where smart wallets have spent more than they have sold so far.</p>
            {q.data?.buying.length ? (
              <ul className="space-y-2">
                {q.data.buying.map((b) => (
                  <li key={b.mint} className="flex items-center justify-between text-sm">
                    <Link to={`/token/${b.mint}`} className="hover:text-accent">
                      {b.symbol ?? b.mint.slice(0, 6)}
                    </Link>
                    <span className="mono text-xs text-ink2">
                      {b.wallets} {b.wallets === 1 ? 'wallet' : 'wallets'} · {fmtUsd(b.balanceUsdProxy)} in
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
