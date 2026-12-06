import { useMemo, useState, type FormEvent } from 'react';
import type { Bookmark } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, Input, Modal, PageHeader, SearchInput, Segmented, Select, Tabs, errMessage, useToast } from '../../components/ui';
import { useBookmarks } from '../../data/hooks';

type ReadFilter = 'all' | 'unread' | 'read';

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function filterBookmarks(list: Bookmark[], opts: { tab: string; query: string; read: ReadFilter }): Bookmark[] {
  const q = opts.query.trim().toLowerCase();
  return list.filter((b) => {
    if (opts.tab === 'none' ? b.category_id !== null : opts.tab !== 'all' && b.category_id !== opts.tab) return false;
    if (opts.read === 'unread' && b.is_read) return false;
    if (opts.read === 'read' && !b.is_read) return false;
    if (!q) return true;
    return `${b.title ?? ''} ${b.description ?? ''} ${b.url}`.toLowerCase().includes(q);
  });
}

export function BookmarkScreen() {
  const bm = useBookmarks();
  const toast = useToast();
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [read, setRead] = useState<ReadFilter>('all');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Bookmark | null>(null);

  const visible = useMemo(() => filterBookmarks(bm.bookmarks, { tab, query, read }), [bm.bookmarks, tab, query, read]);
  const uncategorized = bm.bookmarks.filter((b) => b.category_id === null).length;
  const tabs = [
    { id: 'all', label: '전체', count: bm.bookmarks.length },
    ...bm.categories.map((c) => ({ id: c.id, label: c.name, count: bm.bookmarks.filter((b) => b.category_id === c.id).length })),
    ...(uncategorized > 0 ? [{ id: 'none', label: '미분류', count: uncategorized }] : []),
  ];

  async function add(e: FormEvent) {
    e.preventDefault();
    let value = url.trim();
    if (!value) return;
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    try {
      new URL(value);
    } catch {
      return setAddError('올바른 링크가 아니에요');
    }
    setAdding(true);
    setAddError(null);
    try {
      await bm.create(value);
      setUrl('');
      toast.show('북마크에 저장했어요');
    } catch (err) {
      setAddError(errMessage(err));
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="page">
      <PageHeader title="Bookmark" subtitle="나중에 볼 링크를 태리가 정리해 둬요" actions={<Button icon="folder" onClick={() => setCatsOpen(true)}>카테고리</Button>} />

      <div className="toolbar">
        <div className="grow"><Tabs label="북마크 카테고리" items={tabs} value={tab} onChange={setTab} /></div>
      </div>
      <div className="toolbar">
        <div className="grow"><SearchInput value={query} onChange={setQuery} placeholder="제목, 설명, 링크 검색" label="북마크 검색" /></div>
        <Segmented label="읽음 상태" value={read} onChange={setRead} items={[{ id: 'all', label: '전체' }, { id: 'unread', label: '안 읽음' }, { id: 'read', label: '읽음' }]} />
      </div>

      <div className="page-scroll">
        <form className="quick-add" onSubmit={(e) => void add(e)}>
          <Icon name="link" size={18} />
          <input aria-label="링크 추가" placeholder="링크를 붙여 넣고 Enter" value={url} onChange={(e) => { setUrl(e.target.value); setAddError(null); }} disabled={adding} />
          {adding && <span className="spinner" style={{ width: 16, height: 16 }} />}
        </form>
        {addError && <p className="field-error" role="alert" style={{ marginBottom: 12 }}>{addError}</p>}

        {visible.length === 0 ? (
          <EmptyState icon="bookmark" title={bm.bookmarks.length === 0 ? '저장한 링크가 없어요' : '조건에 맞는 북마크가 없어요'} hint="채팅에 링크를 보내면 태리가 제목과 카테고리를 알아서 정리해 줘요." />
        ) : (
          <ul className="bm-grid">
            {visible.map((b) => {
              const cat = bm.categories.find((c) => c.id === b.category_id);
              return (
                <li key={b.id} className={`bm-card card${b.is_read ? ' bm-read' : ''}`}>
                  <a className="bm-thumb" href={b.url} target="_blank" rel="noreferrer noopener" aria-label={`${b.title ?? b.url} 열기`}>
                    {b.thumbnail ? <img src={b.thumbnail} alt="" loading="lazy" /> : <span className="bm-thumb-ph"><Icon name="link" size={28} /></span>}
                  </a>
                  <div className="bm-body">
                    <div className="row">
                      {cat ? <Badge>{cat.name}</Badge> : <Badge tone="warning">미분류</Badge>}
                      {!b.is_read && <Badge tone="info">안 읽음</Badge>}
                    </div>
                    <h3 className="bm-title">{b.title ?? hostOf(b.url)}</h3>
                    {b.description && <p className="muted small bm-desc">{b.description}</p>}
                    <p className="muted small truncate">{hostOf(b.url)}</p>
                  </div>
                  <div className="bm-actions">
                    <Select aria-label={`${b.title ?? b.url} 카테고리`} className="bm-move" value={b.category_id ?? ''} onChange={(e) => void bm.move(b.id, e.target.value || null)}>
                      <option value="">미분류</option>
                      {bm.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                    <IconButton icon={b.is_read ? 'book-open' : 'eye'} label={b.is_read ? '안 읽음으로 표시' : '읽음으로 표시'} onClick={() => void bm.setRead(b.id, !b.is_read)} />
                    <IconButton icon="trash" label={`${b.title ?? b.url} 삭제`} onClick={() => setToDelete(b)} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <BookmarkCategories open={catsOpen} onClose={() => setCatsOpen(false)} />
      <ConfirmDialog open={!!toDelete} title="북마크를 삭제할까요?" message={toDelete?.title ?? toDelete?.url ?? ''} confirmLabel="삭제" onClose={() => setToDelete(null)} onConfirm={async () => { if (toDelete) await bm.remove(toDelete.id); }} />
    </div>
  );
}

function BookmarkCategories({ open, onClose }: { open: boolean; onClose: () => void }) {
  const bm = useBookmarks();
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [mergeId, setMergeId] = useState<string | null>(null);
  const [mergeInto, setMergeInto] = useState('');

  return (
    <Modal open={open} title="북마크 카테고리" onClose={onClose} width={460}>
      <div className="row">
        <Input aria-label="새 카테고리 이름" placeholder="새 카테고리" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        <Button icon="plus" disabled={!name.trim()} onClick={async () => { await bm.createCategory(name); setName(''); }}>추가</Button>
      </div>
      <ul className="cat-list">
        {bm.categories.map((c) => (
          <li key={c.id} className="cat-row">
            {editId === c.id ? (
              <>
                <Input aria-label="카테고리 이름 수정" autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} />
                <Button size="sm" variant="primary" onClick={async () => { if (editName.trim()) await bm.renameCategory(c.id, editName); setEditId(null); }}>저장</Button>
              </>
            ) : mergeId === c.id ? (
              <>
                <Select aria-label={`${c.name}을(를) 합칠 카테고리`} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
                  <option value="">합칠 곳 선택</option>
                  {bm.categories.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
                <Button size="sm" variant="primary" disabled={!mergeInto} onClick={async () => { await bm.mergeCategories(c.id, mergeInto); setMergeId(null); setMergeInto(''); }}>합치기</Button>
                <Button size="sm" variant="ghost" onClick={() => setMergeId(null)}>취소</Button>
              </>
            ) : (
              <>
                <span className="grow">{c.name} <span className="muted small">{bm.bookmarks.filter((b) => b.category_id === c.id).length}개</span></span>
                <IconButton icon="edit" label={`${c.name} 이름 바꾸기`} onClick={() => { setEditId(c.id); setEditName(c.name); }} />
                <Button size="sm" variant="ghost" disabled={bm.categories.length < 2} onClick={() => setMergeId(c.id)}>합치기</Button>
                <IconButton icon="trash" label={`${c.name} 삭제`} onClick={() => void bm.removeCategory(c.id)} />
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="field-hint">카테고리를 지우면 그 안의 북마크는 '미분류'가 돼요.</p>
    </Modal>
  );
}
