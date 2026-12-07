import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtPct, fmtUsd, THRESHOLDS, type TokenizedAssetRow } from '@cliff/core';
import { api } from '../lib/api';
import { CgAttribution, Empty, ErrorState, Notes, Section, Skeleton, TokenLogo } from '../components/ui';

export function TokenizedPage() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['tokenized'], queryFn: () => api<{ rows: TokenizedAssetRow[]; categories: string[]; notes: string[] }>('/api/tokenized-assets'), staleTime: 300_000 });
  const T = THRESHOLDS.tokenized;
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-6xl mx-auto w-full space-y-3">
        <div className="card p-4">
          <h1 className="text-lg font-semibold">Tokenized assets on Solana</h1>
          <p className="text-sm text-ink2 mt-1">
            Tokenized stocks, ETFs and similar instruments, discovered from CoinGecko categories{q.data?.categories.length ? ` (${q.data.categories.join(', ')})` : ''}. Dispersion compares the on-chain pool price with CoinGecko's aggregated price across venues — no underlying reference price is invented.
          </p>
        </div>
        <Section title="Instruments" right={<CgAttribution />}>
          {q.isLoading ? <Skeleton className="h-96" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
          {q.data ? (
            q.data.rows.length === 0 ? (
              <Empty>No tokenized assets with a Solana deployment were found.</Empty>
            ) : (
              <div className="overflow-auto">
                <table className="table-dense w-full">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Category</th>
                      <th className="text-right">Aggregated price</th>
                      <th className="text-right">On-chain price</th>
                      <th className="text-right">Dispersion</th>
                      <th className="text-right">On-chain liquidity</th>
                      <th className="text-right">Market cap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.rows.map((r) => {
                      const sev = r.dispersionPct === null ? null : r.dispersionPct >= T.priceDispersionHighPct ? 'var(--risk-high)' : r.dispersionPct >= T.priceDispersionMediumPct ? 'var(--risk-medium)' : 'var(--risk-low)';
                      return (
                        <tr key={r.coinId} className="cursor-pointer" onClick={() => r.mint && nav(`/token/${r.mint}`)}>
                          <td>
                            <div className="flex items-center gap-2">
                              <TokenLogo src={r.imageUrl} symbol={r.symbol} size={22} />
                              <div>
                                <div className="text-sm">{r.name}</div>
                                <div className="text-xs text-ink3 mono">{r.symbol}</div>
                              </div>
                            </div>
                          </td>
                          <td className="text-ink2 text-xs">{r.category}</td>
                          <td className="mono text-right">{fmtUsd(r.priceUsd)}</td>
                          <td className="mono text-right">{fmtUsd(r.onchainPriceUsd)}</td>
                          <td className="mono text-right" style={{ color: sev ?? undefined }}>{fmtPct(r.dispersionPct, 2)}</td>
                          <td className="mono text-right">{fmtUsd(r.liquidityUsd)}</td>
                          <td className="mono text-right">{fmtUsd(r.marketCapUsd)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
          <div className="mt-2">
            <Notes notes={q.data?.notes} />
          </div>
        </Section>
      </div>
    </div>
  );
}
