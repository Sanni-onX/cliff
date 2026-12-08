import { useEffect, useRef } from 'react';
import { createChart, ColorType, type IChartApi, type SeriesMarker, type Time, type UTCTimestamp } from 'lightweight-charts';
import { fmtUsd, type ImpactRung } from '@cliff/core';
import type { Candle, HolderPoint } from '../lib/queries';

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export interface ChartMarker {
  time: number;
  kind: 'smart_entry' | 'smart_exit' | 'deployer_sell' | 'bundle_sell';
  text: string;
}

export function PriceChart({ candles, markers = [], height = 260 }: { candles: Candle[]; markers?: ChartMarker[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      height,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: css('--ink-3'), fontFamily: 'JetBrains Mono', fontSize: 11 },
      grid: { vertLines: { color: css('--border') + '55' }, horzLines: { color: css('--border') + '55' } },
      rightPriceScale: { borderColor: css('--border') },
      timeScale: { borderColor: css('--border'), timeVisible: true },
      crosshair: { mode: 0 },
      autoSize: true,
    });
    chartRef.current = chart;
    const s = chart.addCandlestickSeries({
      upColor: css('--risk-low'),
      downColor: css('--risk-critical'),
      wickUpColor: css('--risk-low'),
      wickDownColor: css('--risk-critical'),
      borderVisible: false,
      priceFormat: { type: 'price', precision: 8, minMove: 0.00000001 },
    });
    const data = candles.filter((c) => c.t).map((c) => ({ time: c.t as UTCTimestamp, open: c.o, high: c.h, low: c.l, close: c.c }));
    s.setData(data);
    const vol = chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, color: css('--surface-3') });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    vol.setData(candles.map((c) => ({ time: c.t as UTCTimestamp, value: c.v, color: c.c >= c.o ? css('--risk-low') + '44' : css('--risk-critical') + '44' })));
    if (markers.length && data.length) {
      const t0 = data[0]!.time as number;
      const ms: SeriesMarker<Time>[] = markers
        .filter((m) => m.time >= t0)
        .sort((a, b) => a.time - b.time)
        .map((m) => ({
          time: (data.reduce((best, d) => (Math.abs((d.time as number) - m.time) < Math.abs((best as number) - m.time) ? (d.time as number) : (best as number)), t0)) as UTCTimestamp,
          position: m.kind === 'smart_entry' ? 'belowBar' : 'aboveBar',
          color: m.kind === 'smart_entry' ? css('--accent') : m.kind === 'smart_exit' ? css('--risk-medium') : css('--risk-critical'),
          shape: m.kind === 'smart_entry' ? 'arrowUp' : 'arrowDown',
          text: m.text,
        }));
      s.setMarkers(ms);
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, markers, height]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}

/** Holder count over time, one point per CoinGecko sample. */
export function HoldersLine({ points, height = 140 }: { points: HolderPoint[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      height,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: css('--ink-3'), fontFamily: 'JetBrains Mono', fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: css('--border') + '55' } },
      rightPriceScale: { borderColor: css('--border') },
      timeScale: { borderColor: css('--border') },
      handleScroll: false,
      handleScale: false,
      autoSize: true,
    });
    const s = chart.addLineSeries({ color: css('--accent'), lineWidth: 2, priceFormat: { type: 'volume' }, lastValueVisible: true, priceLineVisible: false });
    const seen = new Set<number>();
    const data = points
      .map(([iso, n]) => ({ time: Math.floor(Date.parse(iso) / 1000) as UTCTimestamp, value: n }))
      .filter((p) => Number.isFinite(p.time) && !seen.has(p.time) && seen.add(p.time))
      .sort((a, b) => a.time - b.time);
    s.setData(data);
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, height]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}

/** Buy vs sell price-impact ladder (log-x). */
export function ImpactChart({ rungs, height = 180 }: { rungs: ImpactRung[]; height?: number }) {
  const W = 520;
  const H = height;
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  const xs = rungs.map((r) => r.sizeUsd);
  const ys = rungs.flatMap((r) => [r.buyImpactPct ?? 0, r.sellImpactPct ?? 0]);
  const maxY = Math.max(1, ...ys) * 1.15;
  const lx = (v: number) => Math.log10(v);
  const minX = lx(Math.min(...xs));
  const maxX = lx(Math.max(...xs));
  const X = (v: number) => pad.l + ((lx(v) - minX) / Math.max(0.0001, maxX - minX)) * (W - pad.l - pad.r);
  const Y = (v: number) => H - pad.b - (v / maxY) * (H - pad.t - pad.b);
  const line = (key: 'buyImpactPct' | 'sellImpactPct') =>
    rungs
      .filter((r) => r[key] !== null)
      .map((r, i) => `${i ? 'L' : 'M'}${X(r.sizeUsd)},${Y(r[key]!)}`)
      .join(' ');
  const ticks = [0, maxY / 2, maxY];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Price impact by trade size">
      {[1, 5].filter((t) => t < maxY).map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={Y(t)} y2={Y(t)} stroke="var(--border-strong)" strokeDasharray="3 3" />
          <text x={W - pad.r} y={Y(t) - 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily="JetBrains Mono">{t}%</text>
        </g>
      ))}
      {ticks.map((t) => (
        <text key={t} x={pad.l - 6} y={Y(t) + 3} textAnchor="end" fontSize="10" fill="var(--ink-3)" fontFamily="JetBrains Mono">{t.toFixed(1)}%</text>
      ))}
      {rungs.map((r) => (
        <text key={r.sizeUsd} x={X(r.sizeUsd)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--ink-3)" fontFamily="JetBrains Mono">{fmtUsd(r.sizeUsd, { compact: true })}</text>
      ))}
      <path d={line('buyImpactPct')} fill="none" stroke="var(--flow-in)" strokeWidth={2} />
      <path d={line('sellImpactPct')} fill="none" stroke="var(--flow-out)" strokeWidth={2} strokeDasharray="5 3" />
      {rungs.map((r) => (
        <g key={`p${r.sizeUsd}`}>
          {r.buyImpactPct !== null ? <circle cx={X(r.sizeUsd)} cy={Y(r.buyImpactPct)} r={3} fill="var(--flow-in)" /> : null}
          {r.sellImpactPct !== null ? <rect x={X(r.sizeUsd) - 3} y={Y(r.sellImpactPct) - 3} width={6} height={6} fill="var(--flow-out)" /> : null}
        </g>
      ))}
    </svg>
  );
}

const BUCKET_LABEL: Record<string, string> = { top_10: 'Top 10', '11_20': '11–20', '21_40': '21–40', '11_30': '11–30', '31_50': '31–50', rest: 'Rest' };
const BUCKET_COLOR = ['var(--token)', '#5a7cc4', '#41598f', 'var(--surface-3)'];

export function DistributionBar({ dist }: { dist: Record<string, number> }) {
  const entries = Object.entries(dist);
  const total = entries.reduce((s, [, v]) => s + v, 0) || 100;
  return (
    <div>
      <div className="flex h-3 rounded-full overflow-hidden border border-line">
        {entries.map(([k, v], i) => (
          <div key={k} style={{ width: `${(v / total) * 100}%`, background: BUCKET_COLOR[i] ?? 'var(--surface-3)' }} title={`${BUCKET_LABEL[k] ?? k}: ${v.toFixed(1)}%`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
        {entries.map(([k, v], i) => (
          <span key={k} className="flex items-center gap-1.5 text-xs text-ink2">
            <span className="h-2 w-2 rounded-sm" style={{ background: BUCKET_COLOR[i] ?? 'var(--surface-3)' }} />
            {BUCKET_LABEL[k] ?? k} <span className="mono text-ink1">{v.toFixed(1)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function ScoreRing({ score, size = 44 }: { score: number | null; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  const v = score ?? 0;
  const color = score === null ? 'var(--risk-unknown)' : v >= 70 ? 'var(--risk-low)' : v >= 40 ? 'var(--risk-medium)' : 'var(--risk-high)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`GeckoTerminal score ${score ?? 'unknown'}`}>
      <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--surface-3)" strokeWidth={4} fill="none" />
      <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={4} fill="none" strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeLinecap="round" />
      <text x="50%" y="54%" textAnchor="middle" dominantBaseline="middle" fontSize={size * 0.3} fill="var(--ink-1)" fontFamily="JetBrains Mono">
        {score === null ? '—' : Math.round(v)}
      </text>
    </svg>
  );
}

export function OutcomeBar({ outcomes }: { outcomes: Record<string, number> }) {
  const order: [string, string][] = [
    ['rugged', 'var(--risk-critical)'],
    ['dead', 'var(--risk-high)'],
    ['alive', 'var(--risk-low)'],
    ['graduated', 'var(--accent)'],
    ['unknown', 'var(--risk-unknown)'],
  ];
  const total = order.reduce((s, [k]) => s + (outcomes[k] ?? 0), 0);
  if (!total) return null;
  return (
    <div>
      <div className="flex h-2.5 rounded-full overflow-hidden">
        {order.map(([k, c]) => (outcomes[k] ? <div key={k} style={{ width: `${(outcomes[k]! / total) * 100}%`, background: c }} /> : null))}
      </div>
      <div className="flex flex-wrap gap-x-3 mt-1.5 text-xs text-ink2">
        {order.map(([k, c]) => (
          <span key={k} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm" style={{ background: c }} />
            {k} <span className="mono text-ink1">{outcomes[k] ?? 0}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
