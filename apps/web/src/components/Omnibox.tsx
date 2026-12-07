import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import * as Dialog from '@radix-ui/react-dialog';
import { classifyInput, fmtUsd, shortAddr, type ResolveResult, type SearchCandidate } from '@cliff/core';
import { api } from '../lib/api';
import { Icon } from './Icon';
import { CgAttribution, TokenLogo } from './ui';
import { create } from 'zustand';

export const useOmnibox = create<{ open: boolean; setOpen: (o: boolean) => void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));

export function useResolveAndGo() {
  const nav = useNavigate();
  return async (q: string, mode: 'investigate' | 'page' = 'investigate'): Promise<ResolveResult> => {
    const r = await api<ResolveResult>(`/api/resolve?q=${encodeURIComponent(q)}`);
    const go = (kind: string, id: string) => {
      if (mode === 'page' || kind === 'transaction') nav(kind === 'token' ? `/token/${id}` : kind === 'transaction' ? `/tx/${id}` : `/wallet/${id}`);
      else nav(`/investigate?seed=${kind}:${id}`);
    };
    if (r.kind === 'token' || r.kind === 'wallet' || r.kind === 'transaction') go(r.kind, r.id);
    else if (r.kind === 'pool' && r.tokenMint) go('token', r.tokenMint);
    else if (r.kind === 'program') nav(`/wallet/${r.id}`);
    return r;
  };
}

const HINT: Record<string, string> = { signature: 'Transaction signature', address: 'Solana address — token, wallet or pool', text: 'Search by name or ticker' };

export function OmniboxInput({ autoFocus, large, onDone }: { autoFocus?: boolean; large?: boolean; onDone?: () => void }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cands, setCands] = useState<SearchCandidate[] | null>(null);
  const resolveAndGo = useResolveAndGo();
  const nav = useNavigate();
  const shape = q.trim() ? classifyInput(q) : null;

  const submit = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await resolveAndGo(q.trim());
      if (r.kind === 'search') setCands(r.candidates);
      else if (r.kind === 'unknown') setErr(r.reason);
      else onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Command shouldFilter={false} className="w-full" label="Search">
      <div className={`flex items-center gap-2 rounded-card border border-line-strong bg-s1 focus-within:border-accent px-3 ${large ? 'h-14' : 'h-11'}`}>
        <Icon name="search" size={large ? 20 : 16} className="text-ink3" />
        <Command.Input
          autoFocus={autoFocus}
          value={q}
          onValueChange={(v) => {
            setQ(v);
            setCands(null);
            setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !cands?.length) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="Paste a mint, wallet, signature, or type a name…"
          className={`flex-1 bg-transparent outline-none placeholder:text-ink3 ${large ? 'text-md' : 'text-base'}`}
        />
        {busy ? <span className="text-xs text-ink3">Resolving…</span> : shape ? <span className="text-xs text-ink3 hidden sm:inline">{HINT[shape]}</span> : null}
      </div>
      {err ? <div className="mt-2 text-sm text-risk-high">{err}</div> : null}
      {cands ? (
        <Command.List className="mt-2 card max-h-80 overflow-auto p-1">
          {cands.length === 0 ? <Command.Empty className="p-3 text-sm text-ink3">No Solana tokens match “{q}”.</Command.Empty> : null}
          {cands.map((c) => (
            <Command.Item
              key={c.mint}
              value={c.mint}
              onSelect={() => {
                nav(`/investigate?seed=token:${c.mint}`);
                onDone?.();
              }}
              className="flex items-center gap-3 rounded-ctl px-2 py-2 cursor-pointer data-[selected=true]:bg-s3"
            >
              <TokenLogo src={c.imageUrl} symbol={c.symbol} size={24} />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-ink1 truncate">
                  {c.name} <span className="text-ink3">{c.symbol}</span>
                </div>
                <div className="mono text-xs text-ink3">{shortAddr(c.mint, 6, 6)}</div>
              </div>
              <div className="text-right">
                <div className="mono text-xs text-ink2">{fmtUsd(c.liquidityUsd)} liq</div>
                <div className="text-xs text-ink3">{c.assetClass === 'tokenized_asset' ? 'Tokenized asset' : 'Crypto'}</div>
              </div>
            </Command.Item>
          ))}
          <div className="px-2 py-1 text-right">
            <CgAttribution />
          </div>
        </Command.List>
      ) : null}
    </Command>
  );
}

export function OmniboxDialog() {
  const { open, setOpen } = useOmnibox();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useOmnibox.getState().open);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [setOpen]);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/60 z-40" />
        <Dialog.Content className="fixed left-1/2 top-[14vh] -translate-x-1/2 z-50 w-[min(640px,92vw)]">
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <OmniboxInput autoFocus onDone={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
