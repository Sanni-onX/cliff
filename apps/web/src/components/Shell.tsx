import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { HealthResponse } from '@cliff/core';
import { api } from '../lib/api';
import { Icon } from './Icon';
import { CgAttribution, Tip } from './ui';
import { OmniboxDialog, useOmnibox } from './Omnibox';

const NAV = [
  { to: '/', icon: 'home', label: 'Home', end: true },
  { to: '/investigate', icon: 'graph', label: 'Investigate' },
  { to: '/tokenized', icon: 'stock', label: 'Tokenized assets' },
  { to: '/smart-money', icon: 'star', label: 'Smart money' },
  { to: '/saved', icon: 'folder', label: 'Saved investigations' },
  { to: '/methodology', icon: 'book', label: 'Methodology' },
];

export function useHealth() {
  return useQuery({ queryKey: ['health'], queryFn: () => api<HealthResponse>('/api/health'), refetchInterval: 60_000, staleTime: 30_000 });
}

function HealthDot() {
  const h = useHealth();
  const providers = h.data ? Object.entries(h.data.providers) : [];
  const anyDown = providers.some(([, p]) => p.reachable === false);
  const anyUnconfigured = providers.some(([, p]) => !p.configured);
  const color = h.isError || anyDown ? 'var(--risk-critical)' : anyUnconfigured ? 'var(--risk-medium)' : h.data ? 'var(--risk-low)' : 'var(--ink-3)';
  return (
    <Tip
      side="bottom"
      content={
        <div className="space-y-1">
          {h.isError ? <div>API unreachable</div> : null}
          {providers.map(([name, p]) => (
            <div key={name} className="flex justify-between gap-4">
              <span className="capitalize">{name}</span>
              <span className="mono text-ink2">{!p.configured ? 'not configured' : p.reachable ? `${p.latencyMs ?? '—'}ms · q${p.queued}` : p.error ?? 'down'}</span>
            </div>
          ))}
        </div>
      }
    >
      <span className="inline-flex items-center gap-1.5 text-xs text-ink3">
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
        <span className="hidden md:inline">{h.isError ? 'API offline' : anyDown ? 'Degraded' : anyUnconfigured ? 'Partial' : 'Live'}</span>
      </span>
    </Tip>
  );
}

/**
 * Slide-out navigation. Opens when the pointer reaches the left edge of the window (or from the menu
 * button), closes when the pointer leaves it, a page is picked, Esc is pressed or the backdrop is clicked.
 */
function NavDrawer({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const loc = useLocation();
  const openTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => onClose(), [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <>
      {/* Edge trigger: a short dwell so a pointer passing by on its way to the window edge doesn't open it. */}
      <div
        className="fixed left-0 top-0 bottom-0 w-2 z-40"
        aria-hidden
        onMouseEnter={() => (openTimer.current = setTimeout(onOpen, 120))}
        onMouseLeave={() => clearTimeout(openTimer.current)}
      />
      <div
        className={`fixed inset-0 z-40 bg-black/25 backdrop-blur-[3px] transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
        aria-hidden
      />
      <nav
        aria-label="Main"
        aria-hidden={!open}
        onMouseLeave={onClose}
        className={`fixed left-0 top-0 bottom-0 z-50 w-60 flex flex-col transition-[transform,opacity] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] ${open ? 'translate-x-0 opacity-100' : '-translate-x-full opacity-0'}`}
        style={{ background: 'rgb(16 19 23 / 0.72)', backdropFilter: 'blur(18px)', boxShadow: open ? '8px 0 32px rgb(0 0 0 / 0.3)' : 'none' }}
      >
        <div className="h-12 flex items-center gap-2 px-5">
          <img src="/favicon.svg" alt="" width={20} height={20} />
          <span className="font-semibold tracking-tight">Cliff</span>
        </div>
        <div className="flex-1 px-3 pt-2 space-y-0.5">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              tabIndex={open ? 0 : -1}
              onClick={onClose}
              className={({ isActive }) => `h-9 px-3 rounded-lg flex items-center gap-3 text-sm transition-colors ${isActive ? 'text-ink1 bg-white/[0.06]' : 'text-ink2 hover:text-ink1 hover:bg-white/[0.04]'}`}
            >
              {({ isActive }) => (
                <>
                  <Icon name={n.icon} size={16} className={isActive ? 'text-accent' : ''} />
                  {n.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
        <div className="px-5 py-4 text-[11px] text-ink3 space-y-1">
          <CgAttribution />
          <div>Transaction history via Helius · RPC via Alchemy · Quotes via Jupiter</div>
        </div>
      </nav>
    </>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const setOpen = useOmnibox((s) => s.setOpen);
  const [navOpen, setNavOpen] = useState(false);
  const closeNav = useCallback(() => setNavOpen(false), []);
  const openNav = useCallback(() => setNavOpen(true), []);
  const isHome = useLocation().pathname === '/';
  return (
    <div className="h-full flex flex-col">
      <header className="h-12 shrink-0 grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[1fr_minmax(0,36rem)_1fr] items-center gap-3 px-3 border-b border-line bg-s1">
        <div className="flex items-center gap-1">
          <button className="btn-ghost h-9 w-9 justify-center px-0" onClick={() => setNavOpen(true)} aria-label="Open menu" aria-expanded={navOpen}>
            <Icon name="menu" size={18} />
          </button>
          <Link to="/" className="flex items-center gap-2" aria-label="Cliff home">
            <img src="/favicon.svg" alt="" width={22} height={22} />
            <span className="font-semibold tracking-tight">Cliff</span>
          </Link>
        </div>
        {/* The home page has its own large search box, so the top bar's is hidden there. */}
        {isHome ? (
          <div />
        ) : (
          <button onClick={() => setOpen(true)} aria-label="Search token, wallet, transaction or asset" className="w-full h-8 flex items-center gap-2 rounded-full border border-line bg-bg px-3 text-sm text-ink3 hover:border-line-strong">
            <Icon name="search" size={14} />
            <span className="truncate"><span className="sm:hidden">Search</span><span className="hidden sm:inline">Search token, wallet, tx or asset…</span></span>
            <kbd className="ml-auto hidden sm:inline mono text-[11px] border border-line rounded px-1">Ctrl K</kbd>
          </button>
        )}
        <div className="flex items-center justify-end gap-3">
          <HealthDot />
        </div>
      </header>
      <NavDrawer open={navOpen} onOpen={openNav} onClose={closeNav} />
      <main className="flex-1 min-w-0 min-h-0 flex flex-col">{children}</main>
      <footer className="h-6 shrink-0 flex items-center gap-3 px-3 border-t border-line bg-s1 text-xs text-ink3 whitespace-nowrap overflow-hidden">
        <CgAttribution />
        <span className="hidden sm:inline">·</span>
        <span className="hidden sm:inline truncate">Transaction history via Helius · RPC via Alchemy · Quotes via Jupiter</span>
        <span className="ml-auto hidden md:inline">Not investment advice.</span>
      </footer>
      <OmniboxDialog />
    </div>
  );
}
