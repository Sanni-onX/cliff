import { fmtUsd, THRESHOLDS, WELL_KNOWN_MINTS, type ExecutionResponse, type ImpactRung, type TokenDossier } from '@cliff/core';
import { quote, type JupOrder } from '../providers/jupiter';
import * as cg from '../providers/coingecko';
import { put, peek, TTL } from '../cache';
import { describeErr } from './util';

const USDC = WELL_KNOWN_MINTS.USDC;

/** Pure: impact % from a Jupiter v2 order (abs of priceImpact, falling back to deprecated priceImpactPct). */
export function impactOf(o: JupOrder): number | null {
  if (typeof o.priceImpact === 'number') return Math.abs(o.priceImpact);
  if (o.priceImpactPct != null && o.priceImpactPct !== '') {
    const n = Number(o.priceImpactPct);
    if (Number.isFinite(n)) return Math.abs(n * 100);
  }
  return null;
}
const routeOf = (o: JupOrder) => [...new Set((o.routePlan ?? []).map((r) => r.swapInfo?.label ?? 'unknown'))];

/** Pure: realized daily volatility (%) from hourly closes. */
export function realizedVol(closes: number[]): number | null {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1]! > 0 && closes[i]! > 0) rets.push(Math.log(closes[i]! / closes[i - 1]!));
  if (rets.length < 12) return null;
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
  const v = rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v) * Math.sqrt(24) * 100;
}

export function summarizeLadder(rungs: ImpactRung[]): Pick<ExecutionResponse, 'maxSizeUnder1Pct' | 'maxSizeUnder5Pct' | 'exitAsymmetry' | 'summary'> {
  const ok = (r: ImpactRung, lim: number) => r.buyImpactPct !== null && r.sellImpactPct !== null && r.buyImpactPct < lim && r.sellImpactPct < lim;
  const under = (lim: number) => rungs.filter((r) => ok(r, lim)).reduce<number | null>((m, r) => (m === null || r.sizeUsd > m ? r.sizeUsd : m), null);
  const ref = rungs.find((r) => r.sizeUsd === 10_000 && r.buyImpactPct !== null && r.sellImpactPct !== null) ?? [...rungs].reverse().find((r) => r.buyImpactPct !== null && r.sellImpactPct !== null);
  let exitAsymmetry: number | null = null;
  let summary = 'No executable quotes were returned for this token.';
  if (ref && ref.buyImpactPct !== null && ref.sellImpactPct !== null) {
    exitAsymmetry = ref.buyImpactPct > 0.01 ? ref.sellImpactPct / ref.buyImpactPct : null;
    const thin = exitAsymmetry !== null && exitAsymmetry >= THRESHOLDS.execution.asymmetryRatioHigh;
    summary = `A ${fmtUsd(ref.sizeUsd)} buy moves price ${ref.buyImpactPct.toFixed(2)}%; selling the same size back costs ${ref.sellImpactPct.toFixed(2)}%${thin ? ' — exit liquidity is thin.' : '.'}`;
  }
  return { maxSizeUnder1Pct: under(1), maxSizeUnder5Pct: under(5), exitAsymmetry, summary };
}

export const cachedExecution = (mint: string) => peek<ExecutionResponse>(`engine:execution:${mint}`);

export async function executionLadder(d: TokenDossier, sizes: number[]): Promise<ExecutionResponse> {
  const notes: string[] = [];
  if (d.mint === USDC) throw new Error('Execution ladder is quoted against USDC; pick a different token.');
  if (!d.priceUsd || d.decimals === null) {
    notes.push('Token price or decimals unknown — sell-side sizing is not possible.');
  }
  const rungs: ImpactRung[] = [];
  for (const size of sizes) {
    const rung: ImpactRung = { sizeUsd: size, buyImpactPct: null, sellImpactPct: null, buyRoute: [], sellRoute: [], buyHops: null, sellHops: null };
    try {
      const b = await quote(USDC, d.mint, String(Math.round(size * 1e6)));
      if (b.errorMessage || b.error) rung.error = b.errorMessage ?? b.error ?? undefined;
      rung.buyImpactPct = impactOf(b);
      rung.buyRoute = routeOf(b);
      rung.buyHops = b.routePlan?.length ?? null;
    } catch (e) {
      rung.error = describeErr(e);
    }
    if (d.priceUsd && d.decimals !== null) {
      try {
        const raw = BigInt(Math.floor((size / d.priceUsd) * 10 ** Math.min(d.decimals, 12))) * 10n ** BigInt(Math.max(0, d.decimals - 12));
        const s = await quote(d.mint, USDC, raw.toString());
        if (s.errorMessage || s.error) rung.error = s.errorMessage ?? s.error ?? undefined;
        rung.sellImpactPct = impactOf(s);
        rung.sellRoute = routeOf(s);
        rung.sellHops = s.routePlan?.length ?? null;
      } catch (e) {
        rung.error = describeErr(e);
      }
    }
    rungs.push(rung);
  }
  let vol: number | null = null;
  if (d.primaryPool) {
    try {
      vol = realizedVol((await cg.poolOhlcv(d.primaryPool, 'hour', 1, 168)).value.map((r) => r[4] ?? 0).reverse());
    } catch (e) {
      notes.push(`Volatility: ${describeErr(e)}`);
    }
  }
  const res: ExecutionResponse = {
    mint: d.mint,
    rungs,
    realizedVolatilityPct: vol,
    ...summarizeLadder(rungs),
    degraded: notes.length > 0 || rungs.some((r) => r.error),
    notes,
    asOf: Date.now(),
  };
  await put(`engine:execution:${d.mint}`, 'jupiter', TTL.ENGINE, res);
  return res;
}
