import { useNavigate, useParams } from 'react-router-dom';
import { useRef } from 'react';
import { useDossier, useRisk } from '../lib/queries';
import { BundlesSection, ChartSection, DeployerSection, DistributionSection, DossierHeader, ExecutionSection, FindingsList, PoolsSection, SecuritySection, SmartMoneySection, TradesSection, VerdictStrip } from '../components/Dossier';
import { ErrorState, Section, Skeleton } from '../components/ui';
import { InsidersSection, VerdictCard } from '../components/Intelligence';

export function TokenPage() {
  const { mint } = useParams();
  const nav = useNavigate();
  const d = useDossier(mint);
  const risk = useRisk(mint);
  const findingsRef = useRef<HTMLDivElement>(null);
  if (d.isLoading)
    return (
      <div className="p-4 space-y-3 max-w-6xl mx-auto w-full">
        <Skeleton className="h-44" />
        <Skeleton className="h-14" />
        <div className="grid lg:grid-cols-2 gap-3">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  if (d.isError || !d.data)
    return (
      <div className="p-4 max-w-3xl mx-auto w-full">
        <ErrorState error={d.error} onRetry={() => d.refetch()} />
      </div>
    );
  const dd = d.data;
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 space-y-3 max-w-6xl mx-auto w-full">
        <DossierHeader d={dd} onInvestigate={() => nav(`/investigate?seed=token:${dd.mint}`)} />
        <VerdictCard mint={dd.mint} className="card p-4" />
        <VerdictStrip risk={risk.data} onViewFindings={() => findingsRef.current?.scrollIntoView({ behavior: 'smooth' })} />
        <div className="grid lg:grid-cols-2 gap-3 items-start">
          <SecuritySection d={dd} />
          {dd.assetClass === 'crypto' ? <DeployerSection mint={dd.mint} onExpand={() => nav(`/investigate?seed=token:${dd.mint}&expand=token.deployer`)} /> : <PoolsSection d={dd} />}
        </div>
        <ChartSection d={dd} />
        <div className="grid lg:grid-cols-2 gap-3 items-start">
          <DistributionSection d={dd} />
          <ExecutionSection d={dd} />
        </div>
        <SmartMoneySection mint={dd.mint} />
        {dd.assetClass === 'crypto' ? (
          <div className="grid lg:grid-cols-2 gap-3 items-start">
            <BundlesSection mint={dd.mint} />
            <InsidersSection mint={dd.mint} />
          </div>
        ) : null}
        {dd.assetClass === 'crypto' ? (
          <PoolsSection d={dd} />
        ) : null}
        <TradesSection d={dd} />
        <div ref={findingsRef}>
          <Section title="Findings" help="risk.authorities">
            {risk.isLoading ? <Skeleton className="h-40" /> : risk.isError ? <ErrorState error={risk.error} onRetry={() => risk.refetch()} /> : risk.data ? <FindingsList risk={risk.data} /> : null}
          </Section>
        </div>
      </div>
    </div>
  );
}
