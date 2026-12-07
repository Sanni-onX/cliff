import { classifyInput, PROGRAM_IDS, toNum, type ResolveResult, type SearchCandidate } from '@cliff/core';
import * as cg from '../providers/coingecko';
import { getAccountInfo, type ParsedAccount } from '../providers/rpc';
import { ProviderError } from '../providers/http';
import { TOKENIZED_CATEGORY_RE } from './tokenized';

const TOKEN_PROGRAMS = new Set<string>([PROGRAM_IDS.splToken, PROGRAM_IDS.token2022]);

/** Pure: decide account kind from a jsonParsed getAccountInfo value. */
export function accountKind(acct: ParsedAccount | null): 'token' | 'token_account' | 'wallet' | 'program' | 'other' | 'empty' {
  if (!acct) return 'empty';
  if (acct.executable) return 'program';
  if (TOKEN_PROGRAMS.has(acct.owner)) {
    const d = acct.data;
    if (!Array.isArray(d) && typeof d === 'object' && d.parsed && typeof d.parsed === 'object') {
      const t = (d.parsed as { type?: string }).type;
      if (t === 'mint') return 'token';
      if (t === 'account') return 'token_account';
    }
    return 'other';
  }
  if (acct.owner === PROGRAM_IDS.system) return 'wallet';
  return 'other';
}

export async function resolve(qRaw: string): Promise<ResolveResult> {
  const q = qRaw.trim();
  const shape = classifyInput(q);
  if (shape === 'signature') return { kind: 'transaction', id: q };
  if (shape === 'address') {
    let acct: ParsedAccount | null = null;
    try {
      acct = (await getAccountInfo(q)).value;
    } catch (e) {
      // fall through to CoinGecko-based detection
      if (!(e instanceof Error)) throw e;
    }
    const kind = accountKind(acct);
    if (kind === 'token') return { kind: 'token', id: q };
    if (kind === 'wallet' || kind === 'empty') {
      // an unfunded address could still be a token unknown to RPC — check CG quickly only when empty
      if (kind === 'empty') {
        try {
          await cg.tokenInfo(q);
          return { kind: 'token', id: q };
        } catch {
          /* not a token */
        }
      }
      return { kind: 'wallet', id: q };
    }
    if (kind === 'token_account') {
      const owner = (acct!.data as { parsed: { info: { owner: string } } }).parsed.info.owner;
      return { kind: 'wallet', id: owner };
    }
    if (kind === 'program') return { kind: 'program', id: q };
    try {
      const p = (await cg.pool(q)).value;
      return { kind: 'pool', id: q, tokenMint: cg.gtAddr(p.relationships?.base_token?.data?.id) ?? undefined };
    } catch (e) {
      if (e instanceof ProviderError && !e.isNotFound) throw e;
    }
    if (acct === null) {
      // RPC unavailable: try CG token info as a last resort
      try {
        await cg.tokenInfo(q);
        return { kind: 'token', id: q };
      } catch {
        return { kind: 'wallet', id: q };
      }
    }
    return { kind: 'program', id: q };
  }
  if (q.length < 2) return { kind: 'unknown', reason: 'Type at least two characters' };
  const res = (await cg.searchPools(q)).value;
  const included = new Map((res.included ?? []).map((i) => [i.id, i.attributes]));
  const byMint = new Map<string, SearchCandidate>();
  for (const p of res.data) {
    const baseId = p.relationships?.base_token?.data?.id;
    const mint = cg.gtAddr(baseId);
    if (!mint || !baseId) continue;
    const t = included.get(baseId);
    const reserve = toNum(p.attributes.reserve_in_usd);
    const prev = byMint.get(mint);
    if (prev && (prev.liquidityUsd ?? 0) >= (reserve ?? 0)) {
      prev.liquidityUsd = (prev.liquidityUsd ?? 0) + (reserve ?? 0);
      continue;
    }
    byMint.set(mint, {
      kind: 'token',
      mint,
      pool: p.attributes.address,
      name: t?.name ?? p.attributes.name ?? mint,
      symbol: t?.symbol ?? '?',
      imageUrl: t?.image_url && t.image_url !== 'missing.png' ? t.image_url : null,
      liquidityUsd: (prev?.liquidityUsd ?? 0) + (reserve ?? 0),
      volume24hUsd: toNum(p.attributes.volume_usd?.['h24']),
      assetClass: TOKENIZED_CATEGORY_RE.test(`${t?.name ?? ''}`) ? 'tokenized_asset' : 'crypto',
      source: 'coingecko',
    });
  }
  const candidates = [...byMint.values()].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0)).slice(0, 12);
  return { kind: 'search', candidates };
}
