import { useContext, useEffect, useState } from 'react';
import { resolveDyn } from '@tarry/a2ui';
import { DataModelContext, ScopeContext } from './context.js';

/** Current time, refreshed every `intervalMs` (null = never refresh). */
export function useNow(intervalMs: number | null): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (intervalMs === null) return undefined;
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Resolver for several Dyn values of one component (e.g. every KeyValue item). */
export function useResolver(): (value: unknown) => unknown {
  const dm = useContext(DataModelContext);
  const scope = useContext(ScopeContext);
  return (value) => resolveDyn(value, dm, scope.item);
}

export function isHttps(url: string | undefined | null): url is string {
  return typeof url === 'string' && /^https:\/\/\S+$/i.test(url);
}

export function hostOf(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url);
  return m ? (m[1] as string).replace(/^www\./, '') : url;
}
