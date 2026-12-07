import type { AssetClass, RiskLevel } from './graph';

export type RiskCategory =
  | 'contract'
  | 'deployer'
  | 'distribution'
  | 'liquidity'
  | 'activity'
  | 'execution'
  | 'data_quality'
  | 'issuer'
  | 'price_integrity'
  | 'holder_structure';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export interface Finding {
  id: string;
  category: RiskCategory;
  severity: Severity;
  title: string;
  detail: string;
  evidenceNodeIds: string[];
  evidenceEdgeIds: string[];
  /** Raw data points behind the finding, shown in the evidence popover. */
  dataPoints?: Record<string, number | string>;
  /** Links to explorer/API data points (tx signatures or account addresses). */
  signatures?: string[];
  accounts?: string[];
  source: 'coingecko' | 'helius' | 'rpc' | 'jupiter' | 'derived';
  ruleId: string;
}

export interface CategoryGrade {
  category: RiskCategory;
  level: RiskLevel;
  findingIds: string[];
  /** Whether the inputs for this category were actually available. */
  analyzed: boolean;
  missingReason?: string;
}

export interface RiskReport {
  assetClass: AssetClass;
  model: 'crypto_v1' | 'tokenized_v1';
  overall: RiskLevel;
  categories: CategoryGrade[];
  findings: Finding[];
  computedAt: number;
}

export const CATEGORY_LABEL: Record<RiskCategory, string> = {
  contract: 'Contract',
  deployer: 'Deployer',
  distribution: 'Distribution',
  liquidity: 'Liquidity',
  activity: 'Activity',
  execution: 'Execution',
  data_quality: 'Data quality',
  issuer: 'Issuer & structure',
  price_integrity: 'Price integrity',
  holder_structure: 'Holder structure',
};

export const CRYPTO_CATEGORIES: RiskCategory[] = [
  'contract',
  'deployer',
  'distribution',
  'liquidity',
  'activity',
  'execution',
  'data_quality',
];
export const TOKENIZED_CATEGORIES: RiskCategory[] = [
  'issuer',
  'price_integrity',
  'liquidity',
  'execution',
  'holder_structure',
  'activity',
  'data_quality',
];

const SEV_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function severityToLevel(s: Severity | null): RiskLevel {
  if (s === null) return 'low';
  if (s === 'critical') return 'critical';
  if (s === 'high') return 'high';
  if (s === 'medium') return 'medium';
  return 'low';
}

export function maxSeverity(findings: Finding[]): Severity | null {
  let best: Severity | null = null;
  for (const f of findings) if (best === null || SEV_RANK[f.severity] > SEV_RANK[best]) best = f.severity;
  return best;
}

/** Overall = worst analyzed category, but a single 'high' needs corroboration to escalate. Fully decomposable. */
export function gradeReport(
  assetClass: AssetClass,
  findings: Finding[],
  analyzed: Partial<Record<RiskCategory, { analyzed: boolean; reason?: string }>>,
): Omit<RiskReport, 'computedAt'> {
  const cats = assetClass === 'crypto' ? CRYPTO_CATEGORIES : TOKENIZED_CATEGORIES;
  const categories: CategoryGrade[] = cats.map((c) => {
    const fs = findings.filter((f) => f.category === c);
    const a = analyzed[c] ?? { analyzed: fs.length > 0 };
    return {
      category: c,
      level: a.analyzed ? severityToLevel(maxSeverity(fs)) : 'unknown',
      findingIds: fs.map((f) => f.id),
      analyzed: a.analyzed,
      missingReason: a.reason,
    };
  });
  const order: RiskLevel[] = ['unknown', 'low', 'medium', 'high', 'critical'];
  const analyzedCats = categories.filter((c) => c.analyzed);
  let overall: RiskLevel = 'unknown';
  if (analyzedCats.length > 0) {
    overall = analyzedCats.reduce<RiskLevel>(
      (acc, c) => (order.indexOf(c.level) > order.indexOf(acc) ? c.level : acc),
      'low',
    );
  }
  return { assetClass, model: assetClass === 'crypto' ? 'crypto_v1' : 'tokenized_v1', overall, categories, findings };
}
