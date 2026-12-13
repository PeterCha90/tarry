import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import type { SearchHit, TarryClient } from '../../data/ports';
import { renderApp } from '../../test/render';
import { snippetParts } from './searchText';

const mock = () => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
const field = () => screen.getByRole('searchbox', { name: '대화 내용 검색' });

describe('snippetParts', () => {
  it('marks every match, case-insensitively, and cuts around the first one', () => {
    const text = `${'x'.repeat(80)} Budget review and budget plan ${'y'.repeat(200)}`;
    const parts = snippetParts(text, 'budget');
    expect(parts.filter((p) => p.match).map((p) => p.text)).toEqual(['Budget', 'budget']);
    expect(parts[0]!.text.startsWith('…')).toBe(true);
    expect(parts.map((p) => p.text).join('').length).toBeLessThan(160);
  });

  it('treats the keyword as plain text, not a pattern', () => {
    expect(snippetParts('1+1=2 (a.b)', '(a.b)').filter((p) => p.match)).toEqual([{ text: '(a.b)', match: true }]);
    expect(snippetParts('no hit here', 'zzz').some((p) => p.match)).toBe(false);
  });
});

describe('conversation search', () => {
  it('shows results with the keyword marked, and clearing restores the list', async () => {
    const { user } = renderApp({ route: '/chat', client: mock() });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    await user.type(field(), '정리');
    const results = await screen.findByRole('list', { name: '대화 내용 검색' });
    const rows = within(results).getAllByRole('button');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]).toHaveTextContent('이번 주 계획 세우기');
    const marks = results.querySelectorAll('mark');
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect([...marks].every((m) => m.textContent === '정리')).toBe(true);
    expect(screen.getByText(/^검색 결과 \d+개$/)).toHaveAttribute('aria-live', 'polite');
    // the conversation list is replaced
    expect(screen.queryByRole('button', { name: /React 19 마이그레이션/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: '검색어 지우기' }));
    expect(field()).toHaveValue('');
    expect(screen.getAllByRole('button', { name: /React 19 마이그레이션/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('list', { name: '대화 내용 검색' })).toBeNull();
  });

  it('Escape clears the field', async () => {
    const { user } = renderApp({ route: '/chat', client: mock() });
    await user.type(field(), 'abc{Escape}');
    expect(field()).toHaveValue('');
  });

  it('says so when nothing matches', async () => {
    const { user } = renderApp({ route: '/chat', client: mock() });
    await user.type(field(), 'qqqzzz');
    expect((await screen.findAllByText('검색 결과가 없어요')).length).toBeGreaterThan(0);
  });

  it('shows one readable line when the search fails', async () => {
    const client = mock();
    const failing: TarryClient = { ...client, chat: { ...client.chat, search: () => Promise.reject(new Error('boom')) } };
    const { user } = renderApp({ route: '/chat', client: failing });
    await user.type(field(), 'abc');
    expect((await screen.findAllByText(/검색하지 못했어요/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('boom')).toBeNull();
  });

  it('ignores an answer that arrives after a newer keyword was typed', async () => {
    const client = mock();
    const pending = new Map<string, (hits: SearchHit[]) => void>();
    const search = vi.fn((kw: string) => new Promise<SearchHit[]>((resolve) => void pending.set(kw, resolve)));
    const slow: TarryClient = { ...client, chat: { ...client.chat, search } };
    const { user } = renderApp({ route: '/chat', client: slow });
    const hit = (id: string, text: string): SearchHit => ({ messageId: id, conversationId: 'nope', role: 'user', text, createdAt: new Date().toISOString() });
    await user.type(field(), 'ab');
    await waitFor(() => expect(search).toHaveBeenCalledWith('ab'));
    await user.type(field(), 'c');
    await waitFor(() => expect(search).toHaveBeenCalledWith('abc'));
    await act(async () => pending.get('abc')!([hit('2', 'the abc answer')]));
    expect(await screen.findByText(/the/)).toBeInTheDocument();
    await act(async () => pending.get('ab')!([hit('1', 'only the OLD answer')]));
    expect(screen.queryByText(/OLD/)).toBeNull();
    expect(screen.getByText(/answer/)).toHaveTextContent('the abc answer');
  });

  it('leaves out hits inside 보관소, which has no message view to show them in', async () => {
    const client = mock();
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await client.chat.send(notes.id, { text: '정리할 영수증 메모', engine: null });
    const chat = client.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    await client.chat.send(chat.id, { text: '영수증 사진 보냈어요', engine: null });
    const { user } = renderApp({ route: '/chat', client });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    await user.type(field(), '영수증');
    const results = await screen.findByRole('list', { name: '대화 내용 검색' });
    expect(within(results).getAllByRole('button')).toHaveLength(2);
    expect(within(results).queryByText(/정리할 영수증 메모/)).not.toBeInTheDocument();
    expect(within(results).queryByRole('button', { name: /^보관소/ })).not.toBeInTheDocument();
  });

  it('works for a result in the conversation that is already open', async () => {
    const { user } = renderApp({ route: '/chat', client: mock() });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    await user.type(field(), '해야 할 일');
    const row = await screen.findByRole('button', { name: /이번 주 계획 세우기/ });
    await user.click(row);
    await waitFor(() => expect(screen.getByText('이번 주에 해야 할 일 정리해줘', { selector: '.bubble' }).closest('.msg')).toHaveClass('msg-hit'));
  });
});
