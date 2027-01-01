import { useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { parseWebLink, type Bookmark } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, Input, Modal, PageHeader, SearchInput, Segmented, Select, errMessage, useToast } from '../../components/ui';
import { useBookmarks, useCoreStatus } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { usePersistentString } from '../../lib/usePersistentString';
import { CategoryTree } from './CategoryTree';
import { UNCATEGORIZED } from './categoryTree.logic';

type ReadFilter = 'all' | 'unread' | 'read';

// the list options the user last picked, remembered on this machine
export const BOOKMARK_TAB_KEY = 'tarry.pc.bookmarkTab';
export const BOOKMARK_READ_KEY = 'tarry.pc.bookmarkRead';
const READ_FILTERS: readonly ReadFilter[] = ['all', 'unread', 'read'];

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** `checked` holds category ids (and `UNCATEGORIZED`); nothing checked means every bookmark. */
export function filterBookmarks(list: Bookmark[], opts: { checked: ReadonlySet<string>; query: string; read: ReadFilter }): Bookmark[] {
  const q = opts.query.trim().toLowerCase();
  return list.filter((b) => {
    if (opts.checked.size > 0 && !opts.checked.has(b.category_id ?? UNCATEGORIZED)) return false;
    if (opts.read === 'unread' && b.is_read) return false;
    if (opts.read === 'read' && !b.is_read) return false;
    if (!q) return true;
    return `${b.title ?? ''} ${b.description ?? ''} ${b.url}`.toLowerCase().includes(q);
  });
}

export function BookmarkScreen() {
  const { t } = useTranslation();
  const ai = useCoreStatus().aiEnabled === true;
  const bm = useBookmarks();
  const toast = useToast();
  const native = useNative();
  const [savedCats, setSavedCats] = usePersistentString<string>(BOOKMARK_TAB_KEY, 'all');
  const [query, setQuery] = useState('');
  const [read, setRead] = usePersistentString<ReadFilter>(BOOKMARK_READ_KEY, 'all', READ_FILTERS);
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Bookmark | null>(null);

  const uncategorized = bm.bookmarks.filter((b) => b.category_id === null).length;
  // a remembered category can be gone (deleted, or nothing is uncategorized any more): it no longer counts then
  const checked = useMemo(
    () => new Set(savedCats.split(',').filter((id) => (id === UNCATEGORIZED ? uncategorized > 0 : bm.categories.some((c) => c.id === id)))),
    [savedCats, bm.categories, uncategorized],
  );
  const visible = useMemo(() => filterBookmarks(bm.bookmarks, { checked, query, read }), [bm.bookmarks, checked, query, read]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    const value = parseWebLink(url);
    if (!value) return setAddError(t('bookmark.invalidUrl'));
    setAdding(true);
    setAddError(null);
    try {
      await bm.create(value);
      setUrl('');
      toast.show(t('bookmark.saved'));
    } catch (err) {
      setAddError(errMessage(err));
    } finally {
      setAdding(false);
    }
  }

  // A link with target="_blank" goes nowhere inside the app window: the page is handed to the system browser instead.
  const open = (e: MouseEvent, link: string) => {
    e.preventDefault();
    native.openExternal(link).catch((err: unknown) => toast.show(errMessage(err), 'danger'));
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.show(t('bookmark.linkCopied'));
    } catch {
      toast.show(t('bookmark.copyFailed'), 'danger');
    }
  };

  return (
    <div className="page">
      <PageHeader title={t('nav.bookmark')} actions={<Button icon="folder" onClick={() => setCatsOpen(true)}>{t('common.categories')}</Button>} />

      <div className="toolbar">
        <form className={`bm-add${addError ? ' bm-add-invalid' : ''}`} onSubmit={(e) => void add(e)}>
          <span className="bm-add-icon"><Icon name="link" size={17} /></span>
          <input aria-label={t('bookmark.addLink')} placeholder={t('bookmark.addPlaceholder')} value={url} onChange={(e) => { setUrl(e.target.value); setAddError(null); }} disabled={adding} />
          <button type="submit" className="bm-add-btn" aria-label={t('bookmark.addSubmit')} title={t('bookmark.addSubmit')} disabled={adding || !url.trim()}>
            {adding ? <span className="spinner" style={{ width: 14, height: 14 }} /> : <Icon name="plus" size={17} />}
          </button>
        </form>
        <div className="toolbar-search"><SearchInput value={query} onChange={setQuery} placeholder={t('bookmark.searchPlaceholder')} label={t('bookmark.search')} /></div>
        <Segmented label={t('bookmark.readState')} value={read} onChange={setRead} items={[{ id: 'all', label: t('common.all') }, { id: 'unread', label: t('bookmark.unread') }, { id: 'read', label: t('bookmark.read') }]} />
      </div>

      {addError && <p className="field-error bm-add-error" role="alert">{addError}</p>}

      <div className="bm-layout">
        {bm.categories.length > 0 && (
          <CategoryTree categories={bm.categories} bookmarks={bm.bookmarks} checked={checked} onChange={(ids) => setSavedCats(ids.size > 0 ? [...ids].join(',') : 'all')} />
        )}
        <div className="page-scroll">
          {visible.length === 0 ? (
            <EmptyState icon="bookmark" title={bm.bookmarks.length === 0 ? t('bookmark.emptyNone') : t('bookmark.emptyFiltered')} hint={t(ai ? 'bookmark.emptyHint' : 'bookmark.emptyHintNoAi')} />
          ) : (
            <ul className="bm-grid">
              {visible.map((b) => {
                const cat = bm.categories.find((c) => c.id === b.category_id);
                return (
                  <li key={b.id} className={`bm-card card${b.is_read ? ' bm-read' : ''}`}>
                    <a className="bm-thumb" href={b.url} onClick={(e) => open(e, b.url)} aria-label={t('bookmark.open', { title: b.title ?? b.url })}>
                      {b.thumbnail ? <img src={b.thumbnail} alt="" loading="lazy" /> : <span className="bm-thumb-ph"><Icon name="link" size={28} /></span>}
                    </a>
                    <div className="bm-body">
                      <div className="row">
                        {cat ? <Badge>{cat.name}</Badge> : <Badge tone="warning">{t('bookmark.uncategorized')}</Badge>}
                        {!b.is_read && <Badge tone="info">{t('bookmark.unread')}</Badge>}
                      </div>
                      <h3 className="bm-title"><a href={b.url} onClick={(e) => open(e, b.url)}>{b.title ?? hostOf(b.url)}</a></h3>
                      {b.description && <p className="muted small bm-desc">{b.description}</p>}
                      <p className="muted small truncate">{hostOf(b.url)}</p>
                    </div>
                    <div className="bm-actions">
                      <Select aria-label={t('bookmark.categoryOf', { title: b.title ?? b.url })} className="bm-move" value={b.category_id ?? ''} onChange={(e) => void bm.move(b.id, e.target.value || null)}>
                        <option value="">{t('bookmark.uncategorized')}</option>
                        {bm.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </Select>
                      <IconButton icon="copy" label={t('bookmark.copyLink')} onClick={() => void copyLink(b.url)} />
                      <IconButton icon={b.is_read ? 'book-open' : 'eye'} label={b.is_read ? t('bookmark.markUnread') : t('bookmark.markRead')} onClick={() => void bm.setRead(b.id, !b.is_read)} />
                      <IconButton icon="trash" label={t('bookmark.deleteNamed', { title: b.title ?? b.url })} onClick={() => setToDelete(b)} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <BookmarkCategories open={catsOpen} onClose={() => setCatsOpen(false)} />
      <ConfirmDialog open={!!toDelete} title={t('bookmark.deleteTitle')} message={toDelete?.title ?? toDelete?.url ?? ''} confirmLabel={t('common.delete')} onClose={() => setToDelete(null)} onConfirm={async () => { if (toDelete) await bm.remove(toDelete.id); }} />
    </div>
  );
}

function BookmarkCategories({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const bm = useBookmarks();
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [mergeId, setMergeId] = useState<string | null>(null);
  const [mergeInto, setMergeInto] = useState('');

  return (
    <Modal open={open} title={t('bookmark.categoriesTitle')} onClose={onClose} width={460}>
      <div className="row">
        <Input aria-label={t('categories.newName')} placeholder={t('categories.new')} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        <Button icon="plus" disabled={!name.trim()} onClick={async () => { await bm.createCategory(name); setName(''); }}>{t('common.add')}</Button>
      </div>
      <ul className="cat-list">
        {bm.categories.map((c) => (
          <li key={c.id} className="cat-row">
            {editId === c.id ? (
              <>
                <Input aria-label={t('categories.editName')} autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} />
                <Button size="sm" variant="primary" onClick={async () => { if (editName.trim()) await bm.renameCategory(c.id, editName); setEditId(null); }}>{t('common.save')}</Button>
              </>
            ) : mergeId === c.id ? (
              <>
                <Select aria-label={t('bookmark.mergeTarget', { name: c.name })} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
                  <option value="">{t('bookmark.mergePick')}</option>
                  {bm.categories.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
                <Button size="sm" variant="primary" disabled={!mergeInto} onClick={async () => { await bm.mergeCategories(c.id, mergeInto); setMergeId(null); setMergeInto(''); }}>{t('bookmark.merge')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setMergeId(null)}>{t('common.cancel')}</Button>
              </>
            ) : (
              <>
                <span className="grow">{c.name} <span className="muted small">{t('bookmark.countSuffix', { count: bm.bookmarks.filter((b) => b.category_id === c.id).length })}</span></span>
                <IconButton icon="edit" label={t('categories.rename', { name: c.name })} onClick={() => { setEditId(c.id); setEditName(c.name); }} />
                <Button size="sm" variant="ghost" disabled={bm.categories.length < 2} onClick={() => setMergeId(c.id)}>{t('bookmark.merge')}</Button>
                <IconButton icon="trash" label={t('categories.deleteNamed', { name: c.name })} onClick={() => void bm.removeCategory(c.id)} />
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="field-hint">{t('bookmark.categoryDeleteHint')}</p>
    </Modal>
  );
}
