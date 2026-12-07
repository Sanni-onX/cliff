import { eq, sql } from 'drizzle-orm';
import { toNum, type LaunchFeedRow } from '@cliff/core';
import * as cg from '../providers/coingecko';
import { db, schema } from '../db';

/** New Solana pools with quick risk chips. Token info is fetched only for the first rows (cached 6h). */
export async function launchFeed(limit = 20): Promise<{ rows: LaunchFeedRow[]; notes: string[] }> {
  const notes: string[] = [];
  const res = (await cg.newPools()).value;
  const inc = new Map((res.included ?? []).map((i) => [i.id, i.attributes]));
  const rows: LaunchFeedRow[] = [];
  for (const p of res.data.slice(0, limit)) {
    const baseId = p.relationships?.base_token?.data?.id;
    const mint = cg.gtAddr(baseId);
    if (!mint || !baseId) continue;
    const t = inc.get(baseId);
    rows.push({
      pool: p.attributes.address,
      mint,
      name: t?.name ?? p.attributes.name ?? mint,
      symbol: t?.symbol ?? '?',
      imageUrl: t?.image_url && t.image_url !== 'missing.png' ? t.image_url : null,
      dex: p.relationships?.dex?.data?.id ?? null,
      createdAt: p.attributes.pool_created_at ?? null,
      reserveUsd: toNum(p.attributes.reserve_in_usd),
      volume24hUsd: toNum(p.attributes.volume_usd?.['h24']),
      fdvUsd: toNum(p.attributes.fdv_usd),
      chips: { mintAuthority: null, freezeAuthority: null, top10Pct: null, launches: null },
    });
  }
  // Enrich the first 8 rows with authority / concentration chips.
  await Promise.all(
    rows.slice(0, 8).map(async (r) => {
      try {
        const info = (await cg.tokenInfo(r.mint)).value;
        r.chips.mintAuthority = info.mint_authority ?? null;
        r.chips.freezeAuthority = info.freeze_authority ?? null;
        r.chips.top10Pct = toNum(info.holders?.distribution_percentage?.['top_10']);
        if (info.developer_address) {
          const n = await db.select({ n: sql<number>`count(*)` }).from(schema.launches).where(eq(schema.launches.creator, info.developer_address));
          r.chips.launches = Number(n[0]?.n ?? 0) || null;
        }
      } catch {
        /* chips stay unknown */
      }
    }),
  );
  return { rows, notes };
}
