/** The two things to do with the dog, beside it. */
import { useEffect, useRef } from 'react';
import { t } from '../i18n';
import { MENU } from './stage';

const STYLE = `
.pet-menu { position: fixed; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 5px;
  border-radius: 12px; background: #fffdf9; border: 1px solid #e3dacb;
  font: 600 13px/1 -apple-system, BlinkMacSystemFont, sans-serif; }
.pet-menu button { flex: 1; border: 0; border-radius: 8px; background: transparent; color: #2d2419; font: inherit;
  text-align: left; padding: 0 10px; cursor: pointer; }
.pet-menu button:hover, .pet-menu button:focus-visible { background: #f1e8d8; outline: none; }
@media (prefers-color-scheme: dark) {
  .pet-menu { background: #26221d; border-color: #453e35; }
  .pet-menu button { color: #f3ede3; }
  .pet-menu button:hover, .pet-menu button:focus-visible { background: #3a342c; }
}`;

export function PetMenu({ left, bottom, onFeed, onPlay }: { left: number; bottom: number; onFeed: () => void; onPlay: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  return (
    <div
      className="pet-menu"
      role="menu"
      aria-label={t('pet.menu')}
      style={{ left, bottom, width: MENU.width, height: MENU.height }}
      // What happens in the menu is not a press on the dog.
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...e.currentTarget.querySelectorAll('button')];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }}
    >
      <style>{STYLE}</style>
      <button type="button" role="menuitem" ref={first} onClick={onFeed}>
        {t('pet.feed')}
      </button>
      <button type="button" role="menuitem" onClick={onPlay}>
        {t('pet.play')}
      </button>
    </div>
  );
}
