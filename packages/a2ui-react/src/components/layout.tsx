import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ComponentOf } from '@tarry/a2ui';
import { Children, Node } from '../node.js';
import { Icon } from '../icons.js';
import { UiCard, UiCollapsible, UiDivider } from '../ui.js';
import { useI18n } from '../i18n.js';

const alignClass = (a: string | undefined, fallback: string) => `a2-align-${a ?? fallback}`;
const gapClass = (g: string | undefined) => `a2-gap-${g ?? 'md'}`;

export function Column({ c }: { c: ComponentOf<'Column'> }) {
  return (
    <div className={`a2-col ${gapClass(c.gap)} ${alignClass(c.align, 'stretch')}`}>
      <Children ids={c.children} />
    </div>
  );
}

export function Row({ c }: { c: ComponentOf<'Row'> }) {
  return (
    <div className={`a2-row ${gapClass(c.gap)} ${alignClass(c.align, 'center')}${c.wrap ? ' a2-wrap' : ''}`}>
      <Children ids={c.children} />
    </div>
  );
}

export function Grid({ c }: { c: ComponentOf<'Grid'> }) {
  const cols = c.columns ?? 2;
  return (
    <div className="a2-grid" data-cols={cols}>
      <Children ids={c.children} />
    </div>
  );
}

export function Card({ c }: { c: ComponentOf<'Card'> }) {
  const titleId = useId();
  return (
    <section className="a2-card" {...(c.title ? { 'aria-labelledby': titleId } : {})}>
      <UiCard tone={c.tone ?? 'neutral'}>
        <div className="a2-col a2-gap-md">
          {(c.title || c.subtitle) && (
            <header className="a2-card-head">
              {c.title && (
                <h3 id={titleId} className="a2-card-title">
                  {c.title}
                </h3>
              )}
              {c.subtitle && <p className="a2-muted a2-caption">{c.subtitle}</p>}
            </header>
          )}
          <Node id={c.child} />
        </div>
      </UiCard>
    </section>
  );
}

export function Section({ c }: { c: ComponentOf<'Section'> }) {
  const body = (
    <div className="a2-col a2-gap-md">
      <Children ids={c.children} />
    </div>
  );
  if (c.collapsible) {
    return (
      <section className="a2-section">
        <UiCollapsible trigger={<span className="a2-section-title">{c.title}</span>}>{body}</UiCollapsible>
      </section>
    );
  }
  return (
    <section className="a2-section a2-col a2-gap-md">
      <h3 className="a2-section-title">{c.title}</h3>
      {body}
    </section>
  );
}

export function Divider({ c }: { c: ComponentOf<'Divider'> }) {
  return <UiDivider label={c.label} />;
}

export function Tabs({ c }: { c: ComponentOf<'Tabs'> }) {
  const base = useId();
  const [active, setActive] = useState(0);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const count = c.tabs.length;
  const current = Math.min(active, count - 1);

  const onKey = (e: KeyboardEvent) => {
    let next = current;
    if (e.key === 'ArrowRight') next = (current + 1) % count;
    else if (e.key === 'ArrowLeft') next = (current - 1 + count) % count;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = count - 1;
    else return;
    e.preventDefault();
    setActive(next);
    refs.current[next]?.focus();
  };

  const tab = c.tabs[current];
  return (
    <div className="a2-tabs">
      <div role="tablist" className="a2-tablist" onKeyDown={onKey}>
        {c.tabs.map((t, i) => (
          <button
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${i}`}
            aria-selected={i === current}
            aria-controls={`${base}-panel-${i}`}
            tabIndex={i === current ? 0 : -1}
            className="a2-tab"
            onClick={() => setActive(i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab && (
        <div role="tabpanel" id={`${base}-panel-${current}`} aria-labelledby={`${base}-tab-${current}`} className="a2-tabpanel">
          <Node id={tab.child} />
        </div>
      )}
    </div>
  );
}

export function Carousel({ c }: { c: ComponentOf<'Carousel'> }) {
  const { tx } = useI18n();
  const track = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };
  return (
    <div className="a2-carousel" role="group" aria-roledescription={tx.carousel}>
      <button type="button" className="a2-carousel-btn a2-carousel-prev" aria-label={tx.prev} onClick={() => scrollBy(-1)}>
        <Icon name="chevron-left" />
      </button>
      <div className="a2-carousel-track" ref={track} tabIndex={0} aria-label={tx.hScrollList}>
        {c.children.map((id, i) => (
          <div key={`${id}:${i}`} className="a2-carousel-item" role="group" aria-roledescription={tx.slide} aria-label={`${i + 1} / ${c.children.length}`}>
            <Node id={id} />
          </div>
        ))}
      </div>
      <button type="button" className="a2-carousel-btn a2-carousel-next" aria-label={tx.next} onClick={() => scrollBy(1)}>
        <Icon name="chevron-right" />
      </button>
    </div>
  );
}

export function ScrollArea({ c }: { c: ComponentOf<'ScrollArea'> }) {
  const { tx } = useI18n();
  return (
    <div className="a2-scroll" style={{ maxHeight: `var(--a2-scroll-${c.maxHeight ?? 'md'})` }} role="region" aria-label={tx.scrollArea} tabIndex={0}>
      <Node id={c.child} />
    </div>
  );
}
