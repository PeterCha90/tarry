/** Asks for something again and again, a pause after each answer, but not while the page is hidden. */
export function repeatWhileSeen(ask: () => Promise<void>, pauseMs: () => number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let stopped = false;
  const next = () => {
    clearTimeout(timer);
    if (stopped || busy || document.hidden) return;
    busy = true;
    void ask().finally(() => {
      busy = false;
      if (!stopped && !document.hidden) timer = setTimeout(next, pauseMs());
    });
  };
  document.addEventListener('visibilitychange', next);
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', next);
  };
}
