import {
  fmtPct,
  fmtUsd,
  nodeId,
  THRESHOLDS,
  type BundlesResponse,
  type DeployerSummary,
  type HoldersResponse,
  type InsidersResponse,
  type RiskReport,
  type Severity,
  type SmartFlowRow,
  type TokenDossier,
  type TokenVerdict,
  type VerdictPoint,
} from '@cliff/core';

const I = THRESHOLDS.insiders;
const SEV_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const LEVEL_WORD = { critical: 'Critical risk', high: 'High risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Not enough data' } as const;

export interface VerdictInputs {
  dossier: TokenDossier;
  risk: RiskReport;
  insiders: InsidersResponse | null;
  deployer: DeployerSummary | null;
  bundles: BundlesResponse | null;
  holders: HoldersResponse | null;
  /** This token's smart-money trades in the flow window, if any. */
  smart: SmartFlowRow | null;
  /** Holder count at the start and end of the last 7 days (CoinGecko holders chart). */
  holderTrend: { from: number; to: number } | null;
  now?: number;
}

const ago = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * Pure: join the separate analyses into a few ranked statements. Each rule reads more than one input
 * where it can (who holds × how they're linked × whether they're selling × what the pools can absorb).
 */
export function computeVerdict(v: VerdictInputs): TokenVerdict {
  const d = v.dossier;
  const tok = nodeId('token', d.mint);
  const now = v.now ?? Date.now();
  const pts: VerdictPoint[] = [];
  const gaps: string[] = [];
  const add = (p: Omit<VerdictPoint, 'id' | 'signatures' | 'accounts' | 'nodeIds'> & Partial<Pick<VerdictPoint, 'signatures' | 'accounts' | 'nodeIds'>>) =>
    pts.push({ id: `${p.ruleId}.${pts.length}`, accounts: [], nodeIds: [tok], ...p, signatures: [...new Set(p.signatures ?? [])].slice(0, 20) });
  const crypto = d.assetClass === 'crypto';
  const ins = v.insiders;
  const covered = new Set<string>();

  if (crypto) {
    if (!v.deployer?.creator) gaps.push('Deployer not identified');
    else if (!v.deployer.scanned) gaps.push("Deployer's past launches not scanned");
    if (!v.bundles) gaps.push('Launch-window buyers not scanned');
  }
  if (!v.holders?.clustered) gaps.push('Top holders not grouped by funder');

  // ── Insiders: who holds, how they're linked, and whether they are selling ──
  if (ins) {
    const t = ins.totals;
    const insW = ins.wallets.filter((w) => w.group === 'insider');
    const coW = ins.wallets.filter((w) => w.group === 'coordinated');
    const linkedW = [...insW, ...coW];
    const evid = (ws: typeof ins.wallets) => ({ signatures: ws.flatMap((w) => w.signatures), accounts: ws.map((w) => w.address), nodeIds: [tok, ...ws.map((w) => nodeId('wallet', w.address))] });

    // Deployer-linked holdings.
    const ip = t.insider.currentPct;
    if (ip !== null && insW.length) {
      covered.add('risk.concentration');
      const sev: Severity = ip >= I.criticalPct ? 'critical' : ip >= I.highPct ? 'high' : ip >= I.mediumPct ? 'medium' : ip > 0.1 ? 'low' : 'info';
      const self = insW.find((w) => w.address === ins.creator);
      const others = insW.length - (self ? 1 : 0);
      const parts = [self?.currentPct ? `the deployer itself ${fmtPct(self.currentPct, 2)}` : null, others ? `${plural(others, 'wallet')} linked to it by funding` : null].filter(Boolean);
      add({
        severity: sev,
        short: ip > 0.1 ? `deployer-linked wallets hold ${fmtPct(ip, 1)}` : 'deployer-linked wallets hold nothing',
        text: ip > 0.1 ? `Wallets tied to the deployer hold ${fmtPct(ip, 2)} of supply (${parts.join('; ')}).` : `The ${plural(insW.length, 'wallet')} tied to the deployer hold no meaningful supply now.`,
        ruleId: 'insider.supply',
        ...evid(insW),
      });
    }

    // The deployer paying for its own launch-window buys.
    const selfBuyers = insW.filter((w) => w.acquiredPct !== null && w.address !== ins.creator);
    if (selfBuyers.length) {
      const got = selfBuyers.reduce((s, w) => s + (w.acquiredPct ?? 0), 0);
      add({
        severity: got >= 5 ? 'critical' : 'high',
        short: `deployer-linked wallets bought ${fmtPct(got, 1)} at launch`,
        text: `${plural(selfBuyers.length, 'launch-window buyer')} ${selfBuyers.length === 1 ? 'was' : 'were'} funded by the deployer or its funder and took ${fmtPct(got, 2)} of supply in the first slots — the deployer bought its own launch through other wallets.`,
        ruleId: 'label.insider',
        ...evid(selfBuyers),
      });
    }

    // Exit vs overhang, for insider + coordinated launch-window buyers.
    const launchLinked = linkedW.filter((w) => w.acquiredPct !== null && w.currentPct !== null);
    const acq = launchLinked.reduce((s, w) => s + (w.acquiredPct ?? 0), 0);
    const cur = launchLinked.reduce((s, w) => s + (w.currentPct ?? 0), 0);
    if (acq >= 1) {
      const sold = Math.max(0, 1 - cur / acq);
      if (sold >= I.exitedShare)
        add({
          severity: acq >= 5 ? 'high' : 'medium',
          short: `linked launch buyers sold ${Math.round(sold * 100)}% of their buys`,
          text: `Linked launch-window buyers took ${fmtPct(acq, 2)} of supply and now hold ${fmtPct(cur, 2)}: ${Math.round(sold * 100)}% of what they bought has left their wallets.`,
          ruleId: 'insider.exit',
          ...evid(launchLinked),
        });
      else if (1 - sold >= I.overhangShare && cur >= I.mediumPct)
        add({
          severity: cur >= I.highPct ? 'high' : 'medium',
          short: `linked launch buyers still hold ${fmtPct(cur, 1)}`,
          text: `Linked launch-window buyers still hold ${fmtPct(cur, 2)} of supply — almost all of what they bought. That position can be sold into later buyers.`,
          ruleId: 'insider.exit',
          ...evid(launchLinked),
        });
    }

    // Movement since the previous balance check.
    if (ins.previousAt) {
      const moved = linkedW.filter((w) => w.previousPct !== null && w.currentPct !== null && Math.abs(w.currentPct - w.previousPct) >= 0.01);
      const delta = moved.reduce((s, w) => s + (w.currentPct! - w.previousPct!), 0);
      if (Math.abs(delta) >= I.minMovePct) {
        const sellers = moved.filter((w) => w.currentPct! < w.previousPct!);
        add({
          severity: delta < 0 ? (Math.abs(delta) >= 2 ? 'high' : 'medium') : 'low',
          short: delta < 0 ? `linked wallets sold ${fmtPct(-delta, 1)} in ${ago(now - ins.previousAt)}` : `linked wallets added ${fmtPct(delta, 1)}`,
          text:
            delta < 0
              ? `In the last ${ago(now - ins.previousAt)}, ${plural(sellers.length, 'linked wallet')} reduced their holdings by ${fmtPct(-delta, 2)} of supply.`
              : `In the last ${ago(now - ins.previousAt)}, linked wallets added ${fmtPct(delta, 2)} of supply.`,
          ruleId: 'insider.exit',
          ...evid(moved),
        });
      }
    } else if (ins.wallets.length) gaps.push('No earlier balance check yet, so recent insider selling is not measured (it will be on the next check)');

    // Coordinated, not deployer-linked.
    const cp = t.coordinated.currentPct;
    if (cp !== null && cp >= 1 && coW.length >= 2)
      add({
        severity: cp >= I.criticalPct ? 'high' : cp >= I.highPct ? 'medium' : 'low',
        short: `${coW.length} funder-linked wallets hold ${fmtPct(cp, 1)}`,
        text: `${coW.length} wallets that share first funders with each other (but not with the deployer) hold ${fmtPct(cp, 2)} of supply.`,
        ruleId: 'insider.supply',
        ...evid(coW),
      });

    // What the linked position is worth against what the pools can absorb.
    const linkedPct = (t.insider.currentPct ?? 0) + (t.coordinated.currentPct ?? 0);
    const mcap = d.fdvUsd ?? d.marketCapUsd;
    if (linkedPct >= 1 && mcap && d.liquidityUsd && d.liquidityUsd > 0) {
      const value = (linkedPct / 100) * mcap;
      const ratio = value / d.liquidityUsd;
      if (ratio >= 1)
        add({
          severity: ratio >= 3 ? 'high' : 'medium',
          short: `linked holdings are ${ratio.toFixed(1)}× pool liquidity`,
          text: `Linked wallets' tokens are worth about ${fmtUsd(value)}, ${ratio.toFixed(1)}× the ${fmtUsd(d.liquidityUsd)} in the pools. They cannot sell much without moving price sharply, and whatever they sell is absorbed by other buyers.`,
          ruleId: 'insider.supply',
          ...evid(linkedW),
        });
    }

    const snipers = ins.wallets.filter((w) => w.group === 'sniper');
    const sp = ins.totals.sniper.currentPct;
    if (snipers.length && sp !== null && sp >= I.mediumPct)
      add({
        severity: sp >= I.highPct ? 'medium' : 'low',
        short: `unlinked launch snipers hold ${fmtPct(sp, 1)}`,
        text: `${plural(snipers.length, 'launch-window buyer')} with no funding link found still hold ${fmtPct(sp, 2)} of supply.`,
        ruleId: 'bundle.launch',
        ...evid(snipers),
      });
  }

  // ── Concentration: raw vs effective ──
  if (v.holders?.rawTop10Pct != null && !covered.has('risk.concentration')) {
    const raw = v.holders.rawTop10Pct;
    const eff = v.holders.effectiveTop10Pct;
    const val = eff ?? raw;
    const T = THRESHOLDS.distribution;
    if (val >= T.top10MediumPct)
      add({
        severity: val >= T.top10HighPct ? 'high' : 'medium',
        short: `top 10 control ${fmtPct(val, 0)}`,
        text: eff !== null && eff - raw >= 1 ? `The top 10 holders hold ${fmtPct(raw, 1)}; counting wallets with a shared funder as one holder raises that to ${fmtPct(eff, 1)}.` : `The top 10 holders control ${fmtPct(raw, 1)} of supply.`,
        ruleId: eff !== null ? 'cluster.holders' : 'risk.concentration',
        accounts: v.holders.holders.filter((h) => !h.excluded).slice(0, 10).map((h) => h.address),
      });
  }

  // ── Deployer record ──
  const dp = v.deployer;
  if (crypto && dp?.creator && dp.scanned && dp.launches.length > 1) {
    const n = dp.launches.length;
    const bad = dp.outcomes.rugged + dp.outcomes.dead;
    const alive = dp.outcomes.alive + dp.outcomes.graduated;
    const rate = bad / n;
    const T = THRESHOLDS.deployer;
    const sev: Severity = dp.outcomes.rugged >= T.ruggerMinRugged ? 'critical' : n >= T.serialDeployerMinLaunches && rate > 0.7 ? 'high' : n >= T.serialDeployerMinLaunches ? 'medium' : 'low';
    add({
      severity: sev,
      short: `deployer: ${bad} of ${n} launches dead or rugged`,
      text: `This deployer has launched ${n} tokens: ${dp.outcomes.rugged} rugged, ${dp.outcomes.dead} dead, ${alive} still trading${dp.outcomes.unknown ? `, ${dp.outcomes.unknown} too new or unpriced to judge` : ''}${dp.scanState?.truncated ? ' (history truncated, so there may be more)' : ''}.`,
      ruleId: 'launch.outcome',
      signatures: dp.launches.slice(0, 10).map((l) => l.signature),
      accounts: [dp.creator],
      nodeIds: [tok, nodeId('wallet', dp.creator)],
    });
    covered.add('launch.outcome');
  }

  // ── Smart money ──
  if (v.smart && (v.smart.buyers || v.smart.sellers)) {
    const s = v.smart;
    const selling = s.netUsd < 0;
    add({
      severity: selling ? 'medium' : 'info',
      short: selling ? `smart money net sold ${fmtUsd(-s.netUsd)}` : `${plural(s.buyers, 'smart-money wallet')} bought`,
      text: `In the last ${THRESHOLDS.smartFlow.windowHours} h, ${plural(s.buyers, 'smart-money wallet')} bought ${fmtUsd(s.buyUsd)} and ${plural(s.sellers, 'wallet')} sold ${fmtUsd(s.sellUsd)} (net ${fmtUsd(s.netUsd)}).`,
      ruleId: 'smart.flow',
      signatures: s.trades.map((x) => x.signature),
      accounts: [...new Set(s.trades.map((x) => x.wallet))],
      nodeIds: [tok, ...new Set(s.trades.map((x) => nodeId('wallet', x.wallet)))],
    });
  }

  // ── Holder count trend ──
  if (v.holderTrend && v.holderTrend.from > 0) {
    const ch = ((v.holderTrend.to - v.holderTrend.from) / v.holderTrend.from) * 100;
    if (ch <= -THRESHOLDS.holderTrend.dropPct)
      add({
        severity: ch <= -30 ? 'high' : 'medium',
        short: `holder count down ${Math.round(-ch)}% in 7 days`,
        text: `Holder count fell ${Math.round(-ch)}% in 7 days, from ${v.holderTrend.from.toLocaleString('en-US')} to ${v.holderTrend.to.toLocaleString('en-US')}.`,
        ruleId: 'holders.trend',
      });
  }

  // ── Serious findings the rules above don't already express ──
  const skip = new Set(['insider.supply', 'risk.concentration', 'cluster.holders', 'bundle.launch', 'label.smart_money', 'label.serial_deployer', 'label.seed', ...covered]);
  for (const f of v.risk.findings) {
    if (SEV_RANK[f.severity] < SEV_RANK.medium || skip.has(f.ruleId)) continue;
    add({ severity: f.severity, short: f.title.charAt(0).toLowerCase() + f.title.slice(1), text: `${f.title}. ${f.detail}`, ruleId: f.ruleId, signatures: f.signatures ?? [], accounts: f.accounts ?? [], nodeIds: f.evidenceNodeIds });
  }
  if (!v.risk.categories.find((c) => c.category === 'execution')?.analyzed) gaps.push('Buy/sell price impact not quoted');

  pts.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  const serious = pts.filter((p) => SEV_RANK[p.severity] >= SEV_RANK.medium);
  const headline = serious.length
    ? `${LEVEL_WORD[v.risk.overall]}: ${serious.slice(0, 2).map((p) => p.short).join('; ')}.`
    : gaps.length
      ? 'No serious problems in the data checked so far.'
      : 'No serious problems found.';
  return { mint: d.mint, level: v.risk.overall, headline, points: pts.slice(0, 8), gaps, asOf: now };
}
