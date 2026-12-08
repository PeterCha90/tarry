import { useEffect, useRef } from 'react';
import type { SlashItem } from '@tarry/shared';

export const slashOptionId = (listId: string, index: number): string => `${listId}-opt-${index}`;

export function SlashMenu({
  id,
  label,
  items,
  activeIndex,
  onHover,
  onPick,
}: {
  id: string;
  label: string;
  items: SlashItem[];
  activeIndex: number;
  onHover: (index: number) => void;
  onPick: (item: SlashItem) => void;
}) {
  const activeRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <ul className="slash-menu" role="listbox" id={id} aria-label={label}>
      {items.map((item, i) => (
        <li
          key={`${item.kind}-${item.name}`}
          ref={i === activeIndex ? activeRef : undefined}
          id={slashOptionId(id, i)}
          role="option"
          aria-selected={i === activeIndex}
          className="slash-option"
          // mousemove, not mouseenter: scrolling the list under a resting pointer must not steal the active row
          onMouseMove={() => i !== activeIndex && onHover(i)}
          // keeps focus in the textarea so the caret and IME state survive the click
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(item)}
        >
          <span className="slash-name">/{item.name}</span>
          <span className="slash-desc muted">{item.description}</span>
        </li>
      ))}
    </ul>
  );
}
