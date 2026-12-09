import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, type IconName } from './Icon';
import { IconButton } from './ui';

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  tone?: 'danger';
  onSelect: () => void;
}

/**
 * A "⋯" button with a small action menu (WAI-ARIA menu button): arrows, Home/End and type-less navigation,
 * Esc closes and gives focus back to the button, a click outside closes. `onSelect` runs after the menu has
 * closed and focus is back on the button, so a dialog it opens restores focus to a live element.
 */
export function MenuButton({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const onMenuKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const nodes = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      nodes[(i + nodes.length) % nodes.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(nodes.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <span ref={rootRef} className={`menu${className ? ` ${className}` : ''}`} data-open={open || undefined}>
      <IconButton
        ref={triggerRef}
        icon="more"
        size={16}
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      {open && (
        <ul id={menuId} className="menu-list" role="menu" aria-label={label} onKeyDown={onMenuKey}>
          {items.map((it) => (
            <li key={it.id} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`menu-item${it.tone === 'danger' ? ' menu-item-danger' : ''}`}
                onClick={() => {
                  close(true);
                  it.onSelect();
                }}
              >
                {it.icon && <Icon name={it.icon} size={15} />}
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
