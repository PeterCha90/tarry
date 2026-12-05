import type { MouseEvent, ReactNode } from 'react';
import { useEnv, useFireAction } from './env.js';

/**
 * Link to an external page. With an `onAction` handler the click is raised as the local action
 * `open.url` (the desktop/mobile shell opens the system browser); without one it is a plain link.
 * Only http(s) urls are ever linked.
 */
export function ExternalLink({ url, className, children, label }: { url: string; className?: string; children: ReactNode; label?: string }) {
  const env = useEnv();
  const fire = useFireAction();
  if (!/^https?:\/\//i.test(url)) return <span className={className}>{children}</span>;
  const onClick = (e: MouseEvent) => {
    if (!env.onAction) return;
    e.preventDefault();
    fire({ event: { name: 'open.url', context: { url } } });
  };
  return (
    <a
      className={className}
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={onClick}
      {...(label ? { 'aria-label': label } : {})}
    >
      {children}
    </a>
  );
}
