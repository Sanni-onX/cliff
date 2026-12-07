import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { METHODOLOGY, THRESHOLDS } from '@cliff/core';

export function MethodologyPage() {
  const loc = useLocation();
  useEffect(() => {
    if (loc.hash) document.getElementById(decodeURIComponent(loc.hash.slice(1)))?.scrollIntoView({ block: 'start' });
  }, [loc.hash]);
  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 max-w-4xl mx-auto w-full space-y-4">
        <div className="card p-5">
          <h1 className="text-lg font-semibold">Methodology</h1>
          <p className="text-sm text-ink2 mt-2">
            Every heuristic Cliff uses, in plain language. Findings and labels link here. Inferred relationships (siblings, clusters, bundles) carry a confidence and are drawn dashed on the canvas. Grades are always the worst finding in a category — no hidden weighting — and a category with no analyzed data is shown as Unknown, never as safe.
          </p>
        </div>
        {METHODOLOGY.map((r) => {
          const active = loc.hash.slice(1) === r.id;
          return (
            <section key={r.id} id={r.id} className={`card p-4 scroll-mt-4 ${active ? 'border-accent' : ''}`}>
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-md font-medium">{r.title}</h2>
                <code className="text-xs text-ink3">{r.id}</code>
              </div>
              <div className="label-meta mt-1">{r.appliesTo}</div>
              <p className="text-sm text-ink1 mt-2">{r.rule}</p>
              <div className="text-xs text-ink3 mt-2">Sources: {r.sources.join(' · ')}</div>
              {r.limitations ? <div className="text-xs text-risk-medium mt-1">Limitations: {r.limitations}</div> : null}
            </section>
          );
        })}
        <section className="card p-4">
          <h2 className="text-md font-medium mb-2">All thresholds</h2>
          <pre className="mono text-xs text-ink2 overflow-auto">{JSON.stringify(THRESHOLDS, null, 2)}</pre>
        </section>
      </div>
    </div>
  );
}
