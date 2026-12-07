import { useCallback, useEffect, useRef, useState } from 'react';
import type { JobState } from '@cliff/core';
import { startAndFollow } from './api';

export function useJob<T>() {
  const [state, setState] = useState<{ running: boolean; stage: string; pct: number; error: string | null; result: T | null }>({ running: false, stage: '', pct: 0, error: null, result: null });
  const run = useCallback(async (path: string, body?: unknown): Promise<T | null> => {
    setState({ running: true, stage: 'Starting', pct: 0, error: null, result: null });
    try {
      const result = await startAndFollow<T>(path, body ?? {}, (s: JobState) => setState((p) => ({ ...p, stage: s.stage, pct: s.pct })));
      setState({ running: false, stage: 'Done', pct: 100, error: null, result });
      return result;
    } catch (e) {
      setState((p) => ({ ...p, running: false, error: (e as Error).message }));
      return null;
    }
  }, []);
  return { ...state, run };
}

/**
 * Start a job by itself once the view has been open for a moment. Selecting a node is the request;
 * the delay keeps quick clicks across the canvas from queueing scans nobody reads.
 */
export function useAutoRun(when: boolean, start: () => void, delayMs = 800) {
  const fn = useRef(start);
  fn.current = start;
  useEffect(() => {
    if (!when) return;
    const t = setTimeout(() => fn.current(), delayMs);
    return () => clearTimeout(t);
  }, [when, delayMs]);
}
