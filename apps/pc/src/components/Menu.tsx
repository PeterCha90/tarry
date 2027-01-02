import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { currentPetFloor } from '../pet/petFloor';
import { Icon, type IconName } from './Icon';
import { IconButton } from './ui';

export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  tone?: 'danger';
  onSelect: () => void;
}

/** Space between the button and its menu, and between the menu and the edge of the window. */
const GAP = 4;
const EDGE = 8;

interface Box {
  top: number;
  bottom: number;
  right: number;
}

/**
 * Where the menu goes, in window coordinates: under the button with the right edges lined up. Pushed back inside
 * the window when that would leave it, and opened upwards when there is no room below.
 */
export function placeMenu(trigger: Box, menu: { width: number; height: number }, viewport: { width: number; height: number }): { top: number; left: number } {
  const left = Math.min(Math.max(trigger.right - menu.width, EDGE), Math.max(EDGE, viewport.width - menu.width - EDGE));
  let top = trigger.bottom + GAP;
  if (top + menu.height > viewport.height - EDGE) {
    const above = trigger.top - GAP - menu.height;
    top = above >= EDGE ? above : Math.max(EDGE, viewport.height - menu.height - EDGE);
  }
  return { top, left };
}

/** The part of the window a menu may use: all of it but the floor of the dog on the desktop. */
export const freeViewport = () => ({ width: window.innerWidth, height: window.innerHeight - currentPetFloor() });

/**
 * A "⋯" button (or another `icon`) with a small action menu (WAI-ARIA menu button): arrows, Home/End and type-less navigation,
 * Esc closes and gives focus back to the button, a click outside closes. `onSelect` runs after the menu has
 * closed and focus is back on the button, so a dialog it opens restores focus to a live element.
 *
 * The menu is drawn on `document.body`, at a fixed place worked out from the button. Inside the tile it was cut off
 * by the scrolling list around it (a tile in the first column lost the left half of its menu).
 */
export function MenuButton({ label, items, className, icon = 'more', size = 16, disabled, busy }: {
  label: string;
  items: MenuItem[];
  className?: string;
  icon?: IconName;
  size?: number;
  disabled?: boolean;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const menuId = useId();

  // measured before the first paint, so the menu never flashes in the wrong spot
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !trigger || !menu) {
      setPlace(null);
      return;
    }
    const size = menu.getBoundingClientRect();
    setPlace(placeMenu(trigger.getBoundingClientRect(), { width: size.width, height: size.height }, freeViewport()));
  }, [open, items.length]);

  const placed = place !== null;
  useEffect(() => {
    if (!open || !placed) return;
    // a hidden menu cannot take focus, so this waits for the placement; no scroll, the menu is already in view
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    // the menu is fixed to the window, so it would be left behind when its tile scrolls or the window changes size
    const dismiss = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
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
        icon={icon}
        size={size}
        label={label}
        disabled={disabled}
        aria-busy={busy || undefined}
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
      {open &&
        createPortal(
          <ul
            ref={menuRef}
            id={menuId}
            className="menu-list"
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKey}
            style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: 'hidden' }}
          >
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
          </ul>,
          document.body,
        )}
    </span>
  );
}
