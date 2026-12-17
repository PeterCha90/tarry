import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bookmark, BookmarkCategory } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { usePersistentString } from '../../lib/usePersistentString';
import { UNCATEGORIZED, buildCategoryTree, checkState, toggleNode, type CategoryNode } from './categoryTree.logic';

export const BOOKMARK_FOLDED_KEY = 'tarry.pc.bookmarkFolded';

interface Props {
  categories: readonly BookmarkCategory[];
  bookmarks: readonly Bookmark[];
  /** Nothing checked means every bookmark is shown. */
  checked: ReadonlySet<string>;
  onChange: (checked: ReadonlySet<string>) => void;
}

/** The categories as a tree to tick: several can be on at once, and a parent stands for all that is under it. */
export function CategoryTree({ categories, bookmarks, checked, onChange }: Props) {
  const { t } = useTranslation();
  const [foldedText, setFoldedText] = usePersistentString<string>(BOOKMARK_FOLDED_KEY, '');
  const folded = useMemo(() => new Set(foldedText.split('\n').filter(Boolean)), [foldedText]);

  const { tree, uncategorized } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of bookmarks) counts.set(b.category_id ?? UNCATEGORIZED, (counts.get(b.category_id ?? UNCATEGORIZED) ?? 0) + 1);
    return { tree: buildCategoryTree(categories, counts), uncategorized: counts.get(UNCATEGORIZED) ?? 0 };
  }, [categories, bookmarks]);

  const fold = (path: string) => {
    const next = new Set(folded);
    if (!next.delete(path)) next.add(path);
    setFoldedText([...next].join('\n'));
  };

  const row = (node: CategoryNode) => {
    const open = !folded.has(node.path);
    const label = t(open ? 'bookmark.foldCategory' : 'bookmark.unfoldCategory', { name: node.name });
    return (
      <li key={node.path}>
        <div className="bm-tree-row">
          {node.children.length > 0 ? (
            <button type="button" className="bm-tree-fold" aria-expanded={open} aria-label={label} title={label} onClick={() => fold(node.path)}>
              <Icon name="chevron-right" size={14} />
            </button>
          ) : (
            <span className="bm-tree-fold" />
          )}
          <TreeCheck name={node.name} title={node.path} count={node.count} state={checkState(checked, node)} onToggle={() => onChange(toggleNode(checked, node))} />
        </div>
        {open && node.children.length > 0 && <ul>{node.children.map(row)}</ul>}
      </li>
    );
  };

  const none = { ids: [UNCATEGORIZED] };
  return (
    <nav className="bm-tree" aria-label={t('bookmark.categoriesLabel')}>
      <ul>
        <li className="bm-tree-row">
          <span className="bm-tree-fold" />
          <TreeCheck name={t('common.all')} count={bookmarks.length} state={checked.size === 0 ? 'on' : 'off'} onToggle={() => onChange(new Set())} />
        </li>
        {tree.map(row)}
        {uncategorized > 0 && (
          <li className="bm-tree-row">
            <span className="bm-tree-fold" />
            <TreeCheck name={t('bookmark.uncategorized')} count={uncategorized} state={checkState(checked, none)} onToggle={() => onChange(toggleNode(checked, none))} />
          </li>
        )}
      </ul>
    </nav>
  );
}

function TreeCheck({ name, title, count, state, onToggle }: { name: string; title?: string; count: number; state: 'on' | 'some' | 'off'; onToggle: () => void }) {
  return (
    <label className="bm-tree-label" title={title ?? name}>
      <input type="checkbox" checked={state === 'on'} ref={(el) => { if (el) el.indeterminate = state === 'some'; }} onChange={onToggle} />
      <span className="bm-tree-name truncate">{name}</span>
      <span className="bm-tree-count">{count}</span>
    </label>
  );
}
