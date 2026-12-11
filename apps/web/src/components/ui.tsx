import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import * as Tooltip from '@radix-ui/react-tooltip';
import * as Popover from '@radix-ui/react-popover';
import { shortAddr, type BehaviorLabel, type Evidence, type RiskLevel, type Severity } from '@cliff/core';
import { explorerAccount, explorerTx } from '../lib/config';
import { Icon } from './Icon';

export function Tip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip.Root delayDuration={250}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded-ctl border border-line-strong bg-s3 px-2 py-1 text-xs text-ink1 shadow-lg">
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      className="text-ink3 hover:text-ink1 transition-colors"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard.writeText(text).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1200);
        });
      }}
    >
      <Icon name={ok ? 'check' : 'copy'} size={13} />
    </button>
  );
}

/** Truncated mono address with copy, explorer link, optional internal link and label chip. */
export function Address({ address, kind = 'account', to, label, head = 4, tail = 4, className = '' }: { address: string; kind?: 'account' | 'tx'; to?: string; label?: string | null; head?: number; tail?: number; className?: string }) {
  const short = shortAddr(address, head, tail);
  const text = <span className="mono text-sm">{short}</span>;
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <Tip content={<span className="mono break-all">{address}</span>}>{to ? <Link to={to} className="hover:text-accent">{text}</Link> : text}</Tip>
      {label ? <span className="chip border-entity/40 text-entity">{label}</span> : null}
      <CopyButton text={address} />
      <a href={kind === 'tx' ? explorerTx(address) : explorerAccount(address)} target="_blank" rel="noreferrer" className="text-ink3 hover:text-ink1" aria-label="Open in explorer">
        <Icon name="external" size={13} />
      </a>
    </span>
  );
}

const RISK_ICON: Record<RiskLevel, string> = { low: 'check', medium: 'info', high: 'alert', critical: 'alert', unknown: 'info' };
const RISK_TEXT: Record<RiskLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical', unknown: 'Unknown' };
export const riskColor = (r: RiskLevel | Severity) =>
  r === 'critical' ? 'var(--risk-critical)' : r === 'high' ? 'var(--risk-high)' : r === 'medium' ? 'var(--risk-medium)' : r === 'low' ? 'var(--risk-low)' : r === 'info' ? 'var(--ink-3)' : 'var(--risk-unknown)';

/** Risk is never color-only: icon + text. */
export function RiskChip({ level, label, compact }: { level: RiskLevel; label?: string; compact?: boolean }) {
  const c = riskColor(level);
  return (
    <span className="chip" style={{ borderColor: `${c}66`, color: c, background: `${c}14` }}>
      <Icon name={RISK_ICON[level]} size={11} />
      {label ? <span className="text-ink2">{label}</span> : null}
      {!compact || !label ? <span className="font-medium">{RISK_TEXT[level]}</span> : null}
    </span>
  );
}

export function SeverityChip({ s }: { s: Severity }) {
  const c = riskColor(s);
  return (
    <span className="chip uppercase tracking-wide text-[10px]" style={{ borderColor: `${c}66`, color: c, background: `${c}14` }}>
      <Icon name={s === 'info' || s === 'low' ? 'info' : 'alert'} size={10} />
      {s}
    </span>
  );
}

export function LabelChip({ l }: { l: BehaviorLabel }) {
  const color =
    l.id === 'rugger' ? 'var(--risk-critical)' : l.id === 'smart_money' ? 'var(--accent)' : l.id === 'serial_deployer' || l.id === 'deployer' ? 'var(--entity)' : l.id === 'bundler' || l.id === 'sniper' || l.id === 'insider' ? 'var(--risk-high)' : l.id === 'whale' ? 'var(--token)' : 'var(--ink-2)';
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="chip hover:brightness-125" style={{ borderColor: `${color}55`, color }}>
          {l.text}
          {l.confidence < 1 ? <span className="text-ink3">{Math.round(l.confidence * 100)}%</span> : null}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={6} className="z-50 w-80 card p-3 shadow-xl text-sm">
          <div className="font-medium mb-1">{l.text}</div>
          <div className="text-xs text-ink3 mb-2">
            Rule <Link className="text-accent hover:underline" to={`/methodology#${l.ruleId}`}>{l.ruleId}</Link> · confidence {Math.round(l.confidence * 100)}%
          </div>
          <EvidenceList evidence={l.evidence} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function EvidenceList({ evidence }: { evidence: Evidence[] }) {
  if (evidence.length === 0) return <div className="text-xs text-ink3">No evidence attached.</div>;
  return (
    <ul className="space-y-2">
      {evidence.map((e, i) => (
        <li key={i} className="text-xs">
          <div className="text-ink1">{e.explanation}</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-ink3">
            <span className="uppercase">{e.source}</span>
            {e.confidence < 1 ? <span>confidence {Math.round(e.confidence * 100)}%</span> : null}
            {e.timestamp ? <span className="mono">{new Date(e.timestamp * 1000).toISOString().replace('T', ' ').slice(0, 16)}</span> : null}
            {e.slot ? <span className="mono">slot {e.slot}</span> : null}
          </div>
          {e.signatures.length ? (
            <div className="mt-1 flex flex-col gap-0.5">
              {e.signatures.slice(0, 6).map((s) => (
                <Address key={s} address={s} kind="tx" to={`/tx/${s}`} head={6} tail={6} />
              ))}
              {e.signatures.length > 6 ? <span className="text-ink3">+{e.signatures.length - 6} more</span> : null}
            </div>
          ) : e.dataRef ? (
            <div className="mono text-ink3 mt-1 break-all">{e.dataRef}</div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function Banner({ tone = 'warn', children, onRetry }: { tone?: 'warn' | 'error' | 'info'; children: ReactNode; onRetry?: () => void }) {
  const c = tone === 'error' ? 'var(--risk-critical)' : tone === 'warn' ? 'var(--risk-medium)' : 'var(--ink-3)';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className="flex items-start gap-2 rounded-ctl border px-3 py-2 text-sm" style={{ borderColor: `${c}55`, background: `${c}10` }}>
      <span style={{ color: c }} className="mt-0.5">
        <Icon name={tone === 'info' ? 'info' : 'alert'} size={14} />
      </span>
      <div className="flex-1 text-ink2">{children}</div>
      {onRetry ? (
        <button className="btn" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function Notes({ notes }: { notes?: string[] }) {
  if (!notes || notes.length === 0) return null;
  return (
    <Banner tone="warn">
      <span className="font-medium text-ink1">Some data is missing or delayed.</span> {notes.join(' · ')}
    </Banner>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <Banner tone="error" onRetry={onRetry}>
      {(error as Error)?.message ?? 'Something went wrong.'}
    </Banner>
  );
}

export function Section({ title, right, children, id, help }: { title: string; right?: ReactNode; children: ReactNode; id?: string; help?: string }) {
  return (
    <section id={id} className="card p-4">
      <header className="flex items-center justify-between mb-3 gap-2">
        <h2 className="text-sm font-semibold text-ink1 flex items-center gap-1.5">
          {title}
          {help ? (
            <Link to={`/methodology#${help}`} className="text-ink3 hover:text-accent" aria-label="Methodology">
              <Icon name="info" size={13} />
            </Link>
          ) : null}
        </h2>
        {right}
      </header>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="label-meta truncate">{label}</div>
      <div className="mono text-md text-ink1 truncate">{value}</div>
      {sub ? <div className="text-xs text-ink3">{sub}</div> : null}
    </div>
  );
}

/**
 * Credit shown beside every data set that comes from CoinGecko. The wording is
 * taken from brand.coingecko.com/resources/attribution-guide: "Powered by
 * Coingecko API" covers market and on-chain DEX data; use `price` where only
 * the dollar values are theirs (e.g. balances read over RPC).
 */
export function CgAttribution({ className = '', price = false }: { className?: string; price?: boolean }) {
  return (
    <a href="https://www.coingecko.com/en/api?utm_source=cliff&utm_medium=referral" target="_blank" rel="noreferrer" className={`text-xs text-ink3 hover:text-ink2 whitespace-nowrap ${className}`}>
      {price ? 'Price data by Coingecko' : 'Powered by Coingecko API'}
    </a>
  );
}

export function TokenLogo({ src, symbol, size = 28 }: { src?: string | null; symbol?: string | null; size?: number }) {
  const [bad, setBad] = useState(false);
  if (!src || bad)
    return (
      <span className="inline-flex items-center justify-center rounded-full bg-s3 text-ink2 mono font-medium shrink-0" style={{ width: size, height: size, fontSize: size * 0.36 }}>
        {(symbol ?? '?').slice(0, 3).toUpperCase()}
      </span>
    );
  return <img src={src} alt="" width={size} height={size} onError={() => setBad(true)} className="rounded-full shrink-0 bg-s3" style={{ width: size, height: size }} />;
}

export function AsOf({ ts }: { ts?: number }) {
  if (!ts) return null;
  return <span className="text-xs text-ink3 mono">as of {new Date(ts).toLocaleTimeString()}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-sm text-ink3 py-6 text-center">{children}</div>;
}

export function Progress({ stage, pct }: { stage: string; pct: number }) {
  return (
    <div className="space-y-1.5" role="status" aria-live="polite">
      <div className="flex justify-between text-xs">
        <span className="text-ink2">{stage}</span>
        <span className="mono text-ink3">{Math.round(pct)}%</span>
      </div>
      <div className="h-1 rounded-full bg-s3 overflow-hidden">
        <div className="h-full bg-accent transition-all duration-200" style={{ width: `${Math.max(3, pct)}%` }} />
      </div>
    </div>
  );
}
