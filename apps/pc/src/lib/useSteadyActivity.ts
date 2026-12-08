import { useEffect, useRef, useState } from 'react';
import type { AgentActivity } from '../lib/agentActivity';

/**
 * Agents hop between steps quickly (read, think, search, think ...). Shown raw, the avatar's prop and the status
 * line would flicker, so each one stays up for at least `dwellMs` before the next replaces it. The first one shows
 * at once and finishing clears at once.
 */
export function useSteadyActivity(next: AgentActivity | null, dwellMs = 700): AgentActivity | null {
  const [shown, setShown] = useState(next);
  const since = useRef(0);
  const nextKind = next?.kind ?? null;
  const nextLabel = next?.label ?? null;
  const same = (shown?.kind ?? null) === nextKind && (shown?.label ?? null) === nextLabel;

  useEffect(() => {
    if (same) return;
    const apply = () => {
      since.current = Date.now();
      setShown(next);
    };
    const wait = next ? Math.max(0, since.current + dwellMs - Date.now()) : 0;
    if (wait === 0) {
      apply();
      return;
    }
    const id = setTimeout(apply, wait);
    return () => clearTimeout(id);
    // `next` is rebuilt on every streamed token; its kind and label are what matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [same, nextKind, nextLabel, dwellMs]);

  return shown;
}
