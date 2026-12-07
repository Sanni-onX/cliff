import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fmtAge } from '@cliff/core';
import { api } from '../lib/api';
import { Empty, ErrorState, Section, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';

interface Row {
  id: string;
  slug: string;
  title: string;
  updatedAt: number;
  nodeCount: number;
  edgeCount: number;
  isPublic: boolean;
}

export function SavedPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['investigations'], queryFn: () => api<Row[]>('/api/investigations') });
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-4xl mx-auto w-full">
        <Section title="Saved investigations">
          {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
          {q.data?.length === 0 ? <Empty>Nothing saved yet. Save an investigation from the canvas toolbar.</Empty> : null}
          <ul className="divide-y divide-line">
            {q.data?.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <Link to={`/investigate/${r.id}`} className="flex-1 hover:text-accent">
                  <div className="text-sm">{r.title}</div>
                  <div className="text-xs text-ink3 mono">
                    {r.nodeCount} nodes · {r.edgeCount} edges · updated {fmtAge(r.updatedAt / 1000)} ago
                  </div>
                </Link>
                {r.isPublic ? (
                  <a className="btn-ghost" href={`/s/${r.slug}`} target="_blank" rel="noreferrer">
                    <Icon name="share" size={14} /> Public link
                  </a>
                ) : null}
                <button
                  className="btn-ghost"
                  aria-label="Delete"
                  onClick={async () => {
                    if (!confirm(`Delete “${r.title}”? This cannot be undone.`)) return;
                    await api(`/api/investigations/${r.id}`, { method: 'DELETE' });
                    void qc.invalidateQueries({ queryKey: ['investigations'] });
                  }}
                >
                  <Icon name="trash" size={14} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
