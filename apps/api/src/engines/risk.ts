import {
  fmtPct,
  fmtUsd,
  gradeReport,
  nodeId,
  THRESHOLDS,
  type BundlesResponse,
  type DeployerSummary,
  type ExecutionResponse,
  type Finding,
  type HoldersResponse,
  type InsidersResponse,
  type RiskCategory,
  type RiskReport,
  type Severity,
  type TokenDossier,
  type TradersResponse,
  type WashReport,
} from '@cliff/core';
import { dispersionSeverity } from './tokenized';
import { washSeverity } from './wash';

export interface RiskInputs {
  dossier: TokenDossier;
  holders: HoldersResponse | null;
  deployer: DeployerSummary | null;
  bundles: BundlesResponse | null;
  execution: ExecutionResponse | null;
  traders: TradersResponse | null;
  aggregatedPriceUsd: number | null;
  insiders?: InsidersResponse | null;
  wash?: WashReport | null;
}

type Analyzed = Partial<Record<RiskCategory, { analyzed: boolean; reason?: string }>>;

/** Pure: produce class-aware, evidence-linked findings. Every grade decomposes into these. */
export function computeRisk(i: RiskInputs): RiskReport {
  const d = i.dossier;
  const tok = nodeId('token', d.mint);
  const fs: Finding[] = [];
  const an: Analyzed = {};
  const add = (f: Omit<Finding, 'id' | 'evidenceNodeIds' | 'evidenceEdgeIds'> & Partial<Pick<Finding, 'evidenceNodeIds' | 'evidenceEdgeIds'>>) =>
    fs.push({ id: `${f.category}.${f.ruleId}.${fs.length}`, evidenceNodeIds: [tok], evidenceEdgeIds: [], ...f });
  const tokenized = d.assetClass === 'tokenized_asset';
  const sec = d.security;
  const T = THRESHOLDS;

  // ── Contract / issuer ──
  const contractCat: RiskCategory = tokenized ? 'issuer' : 'contract';
  an[contractCat] = { analyzed: sec.mintAuthorityActive !== null || sec.isHoneypot !== null };
  if (sec.isHoneypot === true)
    add({ category: contractCat, severity: 'critical', title: 'Flagged as a honeypot', detail: 'CoinGecko reports this token as a honeypot: sells may be blocked or heavily taxed.', source: 'coingecko', ruleId: 'risk.honeypot', dataPoints: { is_honeypot: 'true' } });
  else if (sec.isHoneypot === 'unknown' && !tokenized)
    add({ category: 'data_quality', severity: 'info', title: 'Honeypot status unknown', detail: 'CoinGecko could not determine honeypot status; treat as unverified, not as safe.', source: 'coingecko', ruleId: 'risk.honeypot' });
  const authSev = (active: boolean | null, kind: 'mint' | 'freeze'): Severity | null => {
    if (!active) return null;
    if (tokenized) return d.gt.verified ? 'info' : 'low';
    return 'high';
  };
  const mSev = authSev(sec.mintAuthorityActive, 'mint');
  if (mSev)
    add({
      category: contractCat,
      severity: mSev,
      title: tokenized ? 'Issuer retains mint authority' : 'Mint authority is active',
      detail: tokenized
        ? 'Expected for tokenized instruments: the issuer mints and burns supply against the underlying.'
        : 'The authority can mint unlimited new supply, diluting holders.',
      source: 'rpc',
      ruleId: 'risk.authorities',
      accounts: sec.mintAuthority && sec.mintAuthority.length > 30 ? [sec.mintAuthority] : [],
      dataPoints: { mint_authority: sec.mintAuthority ?? 'unknown', source: sec.source },
    });
  const fSev = authSev(sec.freezeAuthorityActive, 'freeze');
  if (fSev)
    add({
      category: contractCat,
      severity: fSev,
      title: tokenized ? 'Issuer retains freeze authority' : 'Freeze authority is active',
      detail: tokenized ? 'Usually required for issuer compliance (sanctions, court orders).' : 'The authority can freeze any holder\'s tokens, blocking sales.',
      source: 'rpc',
      ruleId: 'risk.authorities',
      accounts: sec.freezeAuthority && sec.freezeAuthority.length > 30 ? [sec.freezeAuthority] : [],
      dataPoints: { freeze_authority: sec.freezeAuthority ?? 'unknown', source: sec.source },
    });
  if (sec.mintAuthorityActive === false && sec.freezeAuthorityActive === false && !tokenized)
    add({ category: 'contract', severity: 'info', title: 'Mint and freeze authorities renounced', detail: 'Supply is fixed and holders cannot be frozen.', source: 'rpc', ruleId: 'risk.authorities' });
  for (const ext of sec.extensions) {
    const sev: Severity | null = ext === 'permanentDelegate' ? 'high' : ext === 'transferFeeConfig' || ext === 'transferHook' ? 'medium' : ext === 'nonTransferable' || ext === 'defaultAccountState' ? (tokenized ? 'info' : 'high') : null;
    if (sev)
      add({ category: contractCat, severity: tokenized && sev !== 'high' ? 'info' : sev, title: `Token-2022 extension: ${ext}`, detail: ext === 'permanentDelegate' ? 'A delegate can transfer or burn tokens from any account.' : ext === 'transferFeeConfig' ? 'Transfers pay a protocol fee to an authority.' : ext === 'transferHook' ? 'Every transfer calls an external program that can block it.' : 'Accounts may be restricted from transferring.', source: 'rpc', ruleId: 'risk.token2022' });
  }
  if (tokenized && !d.gt.verified)
    add({ category: 'issuer', severity: 'medium', title: 'Issuer metadata not verified', detail: 'GeckoTerminal has not verified this token\'s metadata; confirm the issuer before relying on authorities being benign.', source: 'coingecko', ruleId: 'risk.authorities' });

  // ── Deployer ──
  if (!tokenized) {
    if (i.deployer?.creator) {
      const dp = i.deployer;
      const dn = nodeId('wallet', dp.creator!);
      an.deployer = { analyzed: dp.scanned, reason: dp.scanned ? undefined : 'Deployer history not scanned yet' };
      if (dp.scanned) {
        const n = dp.launches.length;
        const bad = dp.outcomes.rugged + dp.outcomes.dead;
        const rate = n ? bad / n : 0;
        const sev: Severity = dp.outcomes.rugged >= T.deployer.ruggerMinRugged ? 'critical' : n >= T.deployer.serialDeployerMinLaunches && rate > 0.7 ? 'high' : n >= T.deployer.serialDeployerMinLaunches ? 'medium' : 'info';
        add({
          category: 'deployer',
          severity: sev,
          title: `Deployer has launched ${n} token${n === 1 ? '' : 's'}; ${bad} are dead or rugged`,
          detail: `${dp.outcomes.rugged} rugged, ${dp.outcomes.dead} dead, ${dp.outcomes.alive} alive, ${dp.outcomes.graduated} graduated${dp.scanState?.truncated ? ' (history truncated — more launches may exist)' : ''}.`,
          source: 'helius',
          ruleId: 'launch.outcome',
          evidenceNodeIds: [tok, dn],
          evidenceEdgeIds: [`DEPLOYED:${dn}->${tok}`],
          signatures: dp.launches.slice(0, 10).map((l) => l.signature),
          accounts: [dp.creator!],
          dataPoints: { launches: n, rugged: dp.outcomes.rugged, dead: dp.outcomes.dead },
        });
        if (dp.launchesLast30d >= 10)
          add({ category: 'deployer', severity: 'medium', title: `${dp.launchesLast30d} launches in the last 30 days`, detail: 'High launch cadence is typical of serial memecoin deployers.', source: 'helius', ruleId: 'label.serial_deployer', evidenceNodeIds: [dn], accounts: [dp.creator!] });
      }
      if (d.developerHoldingPct !== null && d.developerHoldingPct > 5)
        add({ category: 'deployer', severity: d.developerHoldingPct > 20 ? 'high' : 'medium', title: `Developer holds ${fmtPct(d.developerHoldingPct)} of supply`, detail: 'A large developer position can be sold into buyers.', source: 'coingecko', ruleId: 'risk.concentration', evidenceNodeIds: [dn], accounts: [dp.creator!] });
    } else an.deployer = { analyzed: false, reason: 'Deployer not identified' };
  }

  // ── Distribution / holder structure ──
  const distCat: RiskCategory = tokenized ? 'holder_structure' : 'distribution';
  const raw = i.holders?.rawTop10Pct ?? d.holders.distribution?.['top_10'] ?? null;
  const eff = i.holders?.effectiveTop10Pct ?? null;
  an[distCat] = { analyzed: raw !== null };
  if (raw !== null) {
    const v = eff ?? raw;
    const sev: Severity = v >= T.distribution.top10HighPct ? 'high' : v >= T.distribution.top10MediumPct ? 'medium' : 'low';
    const clusterNodes = (i.holders?.clusters ?? []).map((c) => nodeId('cluster', `${d.mint}:${c.id}`));
    add({
      category: distCat,
      severity: tokenized ? (sev === 'high' ? 'medium' : 'info') : sev,
      title: eff !== null && i.holders!.clusters.length
        ? `Top 10 holders control ${fmtPct(raw)}; after merging ${i.holders!.clusters.length} linked cluster${i.holders!.clusters.length === 1 ? '' : 's'}, effective control is ${fmtPct(eff)}`
        : `Top 10 holders control ${fmtPct(raw)} of supply`,
      detail: eff === null ? 'Holder clustering has not been run; effective concentration may be higher.' : 'Effective concentration merges holders sharing a first funder.',
      source: eff !== null ? 'derived' : 'coingecko',
      ruleId: eff !== null ? 'cluster.holders' : 'risk.concentration',
      evidenceNodeIds: [tok, ...clusterNodes],
      accounts: (i.holders?.holders ?? []).filter((h) => !h.excluded).slice(0, 10).map((h) => h.address),
      dataPoints: { raw_top10_pct: raw.toFixed(2), ...(eff !== null ? { effective_top10_pct: eff.toFixed(2) } : {}) },
    });
  }
  if (i.bundles && i.bundles.launchWindowSupplyPct !== null && !tokenized) {
    const b = i.bundles;
    // Tokens received in the creation transaction are the initial allocation, not launch-window buying.
    const market = b.groups.flatMap((g) => g.buyers).filter((x) => x.signature !== b.creationSignature && x.pctSupply !== null);
    const pct = market.reduce((s, x) => s + x.pctSupply!, 0);
    const heldPct = market.reduce((s, x) => s + (x.pctSupply! * (x.stillHeldPct ?? 0)) / 100, 0);
    const held = pct > 0 && market.every((x) => x.stillHeldPct !== null) ? (heldPct / pct) * 100 : null;
    if (pct > 1) {
      add({
        category: 'distribution',
        severity: pct > 20 && (held ?? 0) > 50 ? 'high' : pct > 10 ? 'medium' : 'low',
        title: `Launch-window buyers took ${fmtPct(pct)} of supply; ${held === null ? 'unknown' : fmtPct(held)} still held`,
        detail: `${market.length} wallets bought within ${T.bundles.launchWindowSlots} slots of the first acquisition, across ${b.groups.length} slot group(s).`,
        source: 'helius',
        ruleId: 'bundle.launch',
        evidenceNodeIds: [tok, ...b.groups.flatMap((g) => g.buyers.map((x) => nodeId('wallet', x.wallet)))],
        signatures: b.groups.flatMap((g) => g.buyers.map((x) => x.signature)).slice(0, 20),
      });
    }
  }

  // ── Insider supply (deployer-linked wallets, live balances) ──
  const ins = i.insiders;
  if (ins && !tokenized && ins.totals.insider.currentPct !== null && ins.totals.insider.wallets > 0) {
    const p = ins.totals.insider.currentPct;
    const IT = T.insiders;
    const ws = ins.wallets.filter((w) => w.group === 'insider');
    if (p >= IT.mediumPct)
      add({
        category: 'distribution',
        severity: p >= IT.criticalPct ? 'critical' : p >= IT.highPct ? 'high' : 'medium',
        title: `Deployer-linked wallets hold ${fmtPct(p)} of supply`,
        detail: `${ws.length} wallet(s): the deployer and wallets linked to it by funding. Balances checked live.`,
        source: 'derived',
        ruleId: 'insider.supply',
        evidenceNodeIds: [tok, ...ws.map((w) => nodeId('wallet', w.address))],
        signatures: ws.flatMap((w) => w.signatures).slice(0, 20),
        accounts: ws.map((w) => w.address),
        dataPoints: { insider_pct: p.toFixed(2) },
      });
  }

  // ── Liquidity ──
  an.liquidity = { analyzed: d.liquidityUsd !== null };
  if (d.liquidityUsd !== null) {
    const L = T.liquidity;
    const sev: Severity = d.liquidityUsd < L.criticalLiquidityUsd ? 'critical' : d.liquidityUsd < L.lowLiquidityUsd ? 'high' : 'info';
    add({
      category: 'liquidity',
      severity: sev,
      title: `${fmtUsd(d.liquidityUsd)} liquidity across ${d.pools.length} pool${d.pools.length === 1 ? '' : 's'}`,
      detail: sev === 'info' ? 'Pool reserves are above the low-liquidity threshold.' : 'Thin reserves: modest orders will move price sharply.',
      source: 'coingecko',
      ruleId: 'risk.liquidity',
      evidenceNodeIds: [tok, ...d.pools.slice(0, 5).map((p) => nodeId('pool', p.address))],
      accounts: d.pools.slice(0, 5).map((p) => p.address),
    });
    if (d.fdvUsd && d.fdvUsd > 0) {
      const ratio = (d.liquidityUsd / d.fdvUsd) * 100;
      if (ratio < L.liqToFdvLowPct)
        add({ category: 'liquidity', severity: 'medium', title: `Liquidity is ${ratio.toFixed(2)}% of FDV`, detail: 'Valuation is large relative to exit liquidity.', source: 'coingecko', ruleId: 'risk.liquidity', dataPoints: { liquidity_usd: d.liquidityUsd, fdv_usd: d.fdvUsd } });
    }
  }

  // ── Activity ──
  const p0 = d.pools[0];
  an.activity = { analyzed: !!p0 };
  if (p0?.txns24h) {
    const { buys, sells } = p0.txns24h;
    const total = buys + sells;
    if (total < 10) add({ category: 'activity', severity: 'medium', title: `Only ${total} trade${total === 1 ? "" : "s"} in 24h on the main pool`, detail: 'Low activity: price may be stale or easily moved.', source: 'coingecko', ruleId: 'risk.liquidity', evidenceNodeIds: [nodeId('pool', p0.address)] });
    else add({ category: 'activity', severity: 'info', title: `${buys} buys / ${sells} sells in 24h on the main pool`, detail: `Volume ${fmtUsd(p0.volume24hUsd)}.`, source: 'coingecko', ruleId: 'risk.liquidity', evidenceNodeIds: [nodeId('pool', p0.address)] });
  }
  if (i.traders?.smartMoneyNetFlowUsd != null) {
    const nf = i.traders.smartMoneyNetFlowUsd;
    const sm = i.traders.traders.filter((t) => t.isSmartMoney);
    add({ category: 'activity', severity: nf < 0 ? 'medium' : 'info', title: `${sm.length} smart-money wallet${sm.length === 1 ? '' : 's'} traded this token; net flow ${fmtUsd(nf)}`, detail: nf < 0 ? 'Tracked profitable wallets are net sellers.' : 'Tracked profitable wallets are net buyers.', source: 'coingecko', ruleId: 'label.smart_money', evidenceNodeIds: [tok, ...sm.map((t) => nodeId('wallet', t.address))], accounts: sm.map((t) => t.address) });
  }

  const w = i.wash;
  if (w?.enoughData) {
    const sev = washSeverity(w.washSharePct);
    const span = w.windowMinutes >= 120 ? `${Math.round(w.windowMinutes / 60)} h` : `${w.windowMinutes} min`;
    if (sev)
      add({
        category: 'activity',
        severity: sev,
        title: `${fmtPct(w.washSharePct, 0)} of recent volume came from wallets that bought and sold the same amount`,
        detail: `In the last ${w.tradesSampled} trades on the main pool (${span}, ${fmtUsd(w.sampleVolumeUsd)}), ${w.wallets.length === 10 ? '10+' : w.wallets.length} wallet${w.wallets.length === 1 ? '' : 's'} traded both sides and ended roughly flat: ${fmtUsd(w.washVolumeUsd)} of volume that did not change who holds the token. Reported volume overstates real demand.`,
        source: 'coingecko',
        ruleId: 'risk.wash',
        evidenceNodeIds: [tok, nodeId('pool', w.pool), ...w.wallets.map((x) => nodeId('wallet', x.address))],
        accounts: w.wallets.map((x) => x.address),
        signatures: w.wallets.flatMap((x) => x.signatures.slice(0, 2)).slice(0, 12),
        dataPoints: { trades_sampled: w.tradesSampled, unique_wallets: w.uniqueWallets, wash_share_pct: Number((w.washSharePct ?? 0).toFixed(1)), top3_share_pct: Number((w.top3SharePct ?? 0).toFixed(1)) },
      });
    else if ((w.top3SharePct ?? 0) >= 60)
      add({ category: 'activity', severity: 'low', title: `3 wallets made ${fmtPct(w.top3SharePct, 0)} of recent volume`, detail: `Across the last ${w.tradesSampled} trades on the main pool, volume is concentrated in a handful of traders.`, source: 'coingecko', ruleId: 'risk.wash', evidenceNodeIds: [tok, nodeId('pool', w.pool)] });
  }

  // ── Execution ──
  an.execution = { analyzed: !!i.execution, reason: i.execution ? undefined : 'Execution ladder not run (on demand)' };
  if (i.execution) {
    const r1k = i.execution.rungs.find((r) => r.sizeUsd === 1000) ?? i.execution.rungs[0];
    const E = T.execution;
    if (r1k && (r1k.buyImpactPct !== null || r1k.sellImpactPct !== null)) {
      const worst = Math.max(r1k.buyImpactPct ?? 0, r1k.sellImpactPct ?? 0);
      add({ category: 'execution', severity: worst >= E.highImpactPct ? 'high' : worst >= E.mediumImpactPct ? 'medium' : 'info', title: i.execution.summary.replace(/\.$/, ''), detail: `At ${fmtUsd(r1k.sizeUsd)}: buy impact ${fmtPct(r1k.buyImpactPct, 2)}, sell impact ${fmtPct(r1k.sellImpactPct, 2)}.`, source: 'jupiter', ruleId: 'risk.execution', dataPoints: { max_size_under_1pct: i.execution.maxSizeUnder1Pct ?? 'none' } });
    }
    if (i.execution.exitAsymmetry !== null && i.execution.exitAsymmetry >= E.asymmetryRatioHigh)
      add({ category: 'execution', severity: 'high', title: `Exit costs ${i.execution.exitAsymmetry.toFixed(1)}× more than entry`, detail: 'Selling suffers far more price impact than buying the same size.', source: 'jupiter', ruleId: 'risk.execution' });
  }

  // ── Price integrity (tokenized) ──
  if (tokenized) {
    an.price_integrity = { analyzed: i.aggregatedPriceUsd !== null && d.priceUsd !== null, reason: 'No aggregated CoinGecko price for comparison' };
    if (i.aggregatedPriceUsd && d.priceUsd) {
      const disp = (Math.abs(d.priceUsd - i.aggregatedPriceUsd) / i.aggregatedPriceUsd) * 100;
      add({ category: 'price_integrity', severity: dispersionSeverity(disp), title: `On-chain price differs ${disp.toFixed(2)}% from CoinGecko aggregate`, detail: `Pool price ${fmtUsd(d.priceUsd)} vs aggregated ${fmtUsd(i.aggregatedPriceUsd)} across venues.`, source: 'coingecko', ruleId: 'tokenized.dispersion', dataPoints: { onchain: d.priceUsd, aggregated: i.aggregatedPriceUsd } });
    }
  }

  // ── Data quality ──
  an.data_quality = { analyzed: true };
  if (d.gt.score !== null)
    add({ category: 'data_quality', severity: d.gt.score < 30 ? 'medium' : 'info', title: `GeckoTerminal score ${d.gt.score.toFixed(0)}/100${d.gt.verified ? ' · verified' : ''}`, detail: d.gt.details ? Object.entries(d.gt.details).map(([k, v]) => `${k} ${v ?? '—'}`).join(', ') : 'No component breakdown.', source: 'coingecko', ruleId: 'label.seed' });
  if (d.degraded) add({ category: 'data_quality', severity: 'low', title: 'Some sources were unavailable', detail: (d.notes ?? []).join(' · '), source: 'derived', ruleId: 'label.seed' });

  return { ...gradeReport(d.assetClass, fs, an), computedAt: Date.now() };
}
