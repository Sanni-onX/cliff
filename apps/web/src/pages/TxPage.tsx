import { useNavigate, useParams } from 'react-router-dom';
import { fmtNum, type TxView } from '@cliff/core';
import { useTx } from '../lib/queries';
import { Address, ErrorState, Section, Skeleton, Stat } from '../components/ui';
import { Icon } from '../components/Icon';

export function TxBody({ t }: { t: TxView }) {
  return (
    <div className="space-y-3">
      <Section title="Participants">
        <div className="flex flex-wrap gap-2">
          {t.participants.map((p) => (
            <span key={p} className="rounded-ctl border border-line px-2 py-1">
              <Address address={p} to={`/wallet/${p}`} />
            </span>
          ))}
        </div>
      </Section>
      <Section title="Balance changes">
        <table className="table-dense w-full">
          <thead>
            <tr>
              <th>Account</th>
              <th>Asset</th>
              <th className="text-right">Change</th>
            </tr>
          </thead>
          <tbody>
            {t.balanceChanges.map((b, i) => (
              <tr key={i}>
                <td>
                  <Address address={b.account} to={`/wallet/${b.account}`} />
                </td>
                <td>{b.mint ? <Address address={b.mint} to={`/token/${b.mint}`} label={b.unit} /> : <span className="text-ink2">SOL</span>}</td>
                <td className="mono text-right" style={{ color: b.delta >= 0 ? 'var(--flow-in)' : 'var(--flow-out)' }}>
                  {b.delta >= 0 ? '+' : ''}
                  {fmtNum(b.delta, 6)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Instructions">
        <ol className="space-y-1">
          {t.instructions.map((ix, i) => (
            <li key={i} className="text-sm flex gap-2">
              <span className="mono text-ink3 w-6 text-right">{i + 1}</span>
              <span className="text-ink1">{ix.program}</span>
              <span className="mono text-ink2">{ix.type}</span>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

export function TxPage() {
  const { sig } = useParams();
  const nav = useNavigate();
  const q = useTx(sig);
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-5xl mx-auto w-full space-y-3">
        {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
        {q.data ? (
          <>
            <div className="card p-4 space-y-3">
              <div className="flex items-start gap-3">
                <Icon name="tx" size={26} className="text-ink2 mt-1" />
                <div className="flex-1 min-w-0">
                  <div className="text-md text-ink1">{q.data.summary}</div>
                  <Address address={q.data.signature} kind="tx" head={10} tail={10} className="text-ink2" />
                </div>
                <button className="btn-primary" onClick={() => nav(`/investigate?seed=transaction:${q.data!.signature}&expand=tx.participants`)}>
                  <Icon name="graph" size={14} /> Investigate
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Status" value={q.data.success === null ? '—' : q.data.success ? 'Success' : 'Failed'} />
                <Stat label="Slot" value={q.data.slot ?? '—'} />
                <Stat label="Time" value={q.data.timestamp ? new Date(q.data.timestamp * 1000).toISOString().replace('T', ' ').slice(0, 19) : '—'} />
                <Stat label="Programs" value={q.data.programs.length} sub={q.data.programs.join(', ')} />
              </div>
            </div>
            <TxBody t={q.data} />
          </>
        ) : null}
      </div>
    </div>
  );
}
