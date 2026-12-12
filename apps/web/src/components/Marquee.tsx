import type { ComponentPropsWithoutRef, CSSProperties, ReactNode } from 'react';

interface MarqueeProps extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  /** Runs right instead of left. */
  reverse?: boolean;
  /** Stops while the pointer is over it, so a dog can be looked at. */
  pauseOnHover?: boolean;
  /** How many times the content is laid end to end. Enough copies must fit to cover the widest screen twice. */
  repeat?: number;
  /** Seconds for one copy to pass. */
  duration?: number;
  /**
   * The content of one copy. Called once per copy with `clone` true for every copy after the first,
   * so the copies can leave out what a screen reader should hear only once.
   */
  children: (clone: boolean) => ReactNode;
}

/**
 * A row that keeps sliding past. Magic UI's Marquee (magicui.design/docs/components/marquee): the content is
 * repeated end to end and every copy slides by its own width plus the gap, so the loop has no seam.
 * The movement is CSS alone (globals.css, `--animate-marquee`); it stands still for people who asked for less motion.
 */
export function Marquee({ className = '', reverse = false, pauseOnHover = false, repeat = 4, duration = 40, children, style, ...props }: MarqueeProps) {
  return (
    <div {...props} style={{ '--duration': `${duration}s`, ...style } as CSSProperties} className={`marquee group flex flex-row gap-(--gap) overflow-hidden [--gap:1.5rem] ${className}`}>
      {Array.from({ length: repeat }, (_, i) => (
        <div
          key={i}
          aria-hidden={i > 0 ? true : undefined}
          className={`marquee-copy flex shrink-0 animate-marquee flex-row justify-around gap-(--gap) ${pauseOnHover ? 'group-hover:[animation-play-state:paused]' : ''} ${
            reverse ? '[animation-direction:reverse]' : ''
          }`}
        >
          {children(i > 0)}
        </div>
      ))}
    </div>
  );
}
