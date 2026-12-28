import { useCallback, useEffect, useRef, useState } from 'react';

import { type Giveaway, contracts, isMissing, loadGiveaway } from './chain';

const EVERY = 3000;

/** The newest state of a giveaway. It looks again every few seconds, so a draw appears by itself. */
export function useGiveaway(id: string | undefined) {
  const [giveaway, setGiveaway] = useState<Giveaway | null>(null);
  const [problem, setProblem] = useState<'' | 'missing' | 'offline'>('');
  const look = useRef(() => {});

  useEffect(() => {
    if (id === undefined || !contracts) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let left = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      clearTimeout(timer);
      try {
        const found = await loadGiveaway(BigInt(id));
        if (left) return;
        setGiveaway(found);
        setProblem('');
      } catch (error) {
        if (!left) setProblem(isMissing(error) ? 'missing' : 'offline');
      }
      busy = false;
      // Nobody looks at a hidden page. It continues when the page is open again.
      if (!left && !document.hidden) timer = setTimeout(() => void load(), EVERY);
    };
    const visible = () => {
      if (!document.hidden) void load();
    };
    look.current = () => void load();
    void load();
    document.addEventListener('visibilitychange', visible);
    return () => {
      left = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [id]);

  return { giveaway, problem, refresh: useCallback(() => look.current(), []) };
}
