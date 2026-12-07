import { useEffect, useMemo, useRef, useState } from 'react';
import type { GraphEdge } from '@cliff/core';
import { EDGE_COLOR } from './edges';
import { edgeTime } from './Canvas';
import { Icon } from '../components/Icon';

/** Horizontal time axis of evented edges; brush to filter, play to animate chronologically. */
export function Timeline({ edges, range, onRange, onCollapse }: { edges: GraphEdge[]; range: [number, number] | null; onRange: (r: [number, number] | null) => void; onCollapse?: () => void }) {
  const events = useMemo(() => edges.map((e) => ({ e, t: edgeTime(e) })).filter((x): x is { e: GraphEdge; t: number } => x.t !== null).sort((a, b) => a.t - b.t), [edges]);
  const ref = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ x0: number; x1: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const W = 1000;
  const H = 20;
  const t0 = events[0]?.t ?? 0;
  const t1 = events[events.length - 1]?.t ?? 1;
  const span = Math.max(1, t1 - t0);
  const X = (t: number) => 20 + ((t - t0) / span) * (W - 40);
  const T = (x: number) => t0 + ((x - 20) / (W - 40)) * span;

  useEffect(() => {
    if (!playing) return;
    let cur = t0;
    const step = span / 80;
    const id = setInterval(() => {
      cur += step;
      if (cur >= t1) {
        onRange(null);
        setPlaying(false);
        return;
      }
      onRange([t0, cur]);
    }, 60);
    return () => clearInterval(id);
  }, [playing, t0, t1, span, onRange]);

  const toSvgX = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * W;
  };

  const collapse = onCollapse ? (
    <button className="btn-ghost h-6 px-1.5 shrink-0" onClick={onCollapse} aria-label="Hide timeline">
      <Icon name="chevronDown" size={12} />
    </button>
  ) : null;

  if (events.length === 0)
    return (
      <div className="h-full flex items-center gap-2 pl-3 pr-1 text-[11px] text-ink3">
        <Icon name="clock" size={12} />
        <span className="flex-1 truncate">No dated events on the canvas yet</span>
        {collapse}
      </div>
    );

  const kinds = [...new Set(events.map((x) => x.e.kind))];
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
  // One slim row: play, count, the dated strip between its first and last day, hide.
  return (
    <div className="h-full flex items-center gap-1.5 pl-1 pr-1 text-[11px]">
      <button className="btn-ghost h-6 w-6 px-0 justify-center shrink-0" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause playback' : 'Play events in order'}>
        <Icon name={playing ? 'pause' : 'play'} size={11} />
      </button>
      {range ? (
        <button className="shrink-0 text-accent hover:underline" onClick={() => onRange(null)}>
          Clear range
        </button>
      ) : (
        <span className="shrink-0 text-ink3 mono" title={kinds.map((k) => k.replace(/_/g, ' ').toLowerCase()).join(', ')}>
          {events.length}
        </span>
      )}
      <span className="shrink-0 mono text-ink3 hidden md:inline">{day(t0)}</span>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="flex-1 min-w-0 h-5 cursor-crosshair select-none"
        onMouseDown={(e) => setDrag({ x0: toSvgX(e.clientX), x1: toSvgX(e.clientX) })}
        onMouseMove={(e) => drag && setDrag({ ...drag, x1: toSvgX(e.clientX) })}
        onMouseUp={() => {
          if (drag) {
            const a = Math.min(drag.x0, drag.x1);
            const b = Math.max(drag.x0, drag.x1);
            onRange(b - a < 4 ? null : [T(a), T(b)]);
          }
          setDrag(null);
        }}
        role="img"
        aria-label="Event timeline: drag to filter by time"
      >
        <line x1={20} x2={W - 20} y1={H / 2} y2={H / 2} stroke="var(--border)" />
        {events.map(({ e, t }, i) => {
          const lane = kinds.indexOf(e.kind) % 3;
          const inRange = !range || (t >= range[0] && t <= range[1]);
          return <circle key={e.id + i} cx={X(t)} cy={H / 2 + (lane - 1) * 5} r={2.2} fill={EDGE_COLOR[e.kind]} opacity={inRange ? 0.95 : 0.15} />;
        })}
        {range ? <rect x={X(range[0])} y={0} width={Math.max(1, X(range[1]) - X(range[0]))} height={H} fill="var(--accent-dim)" stroke="var(--accent)" strokeWidth={0.5} /> : null}
        {drag ? <rect x={Math.min(drag.x0, drag.x1)} y={0} width={Math.abs(drag.x1 - drag.x0)} height={H} fill="var(--accent-dim)" /> : null}
      </svg>
      <span className="shrink-0 mono text-ink3 hidden md:inline">{day(t1)}</span>
      {collapse}
    </div>
  );
}
