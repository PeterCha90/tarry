// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Todo } from '@tarry/shared';
import { createTarryClient, type TarryClient } from '../../src/index.js';
import {
  createTarryDataProvider,
  invalidationKeysFor,
  qk,
  TarryProvider,
  useChat,
  useCoreStatus,
  useBookmarks,
  useSession,
  useTodos,
  useToggleTodo,
  type TarryDataProvider,
  useLanguage,
} from '../../src/react/index.js';
import { fakeSupabase, op, registeredKeyStore, type Call, type FakeSupabase, type Handler } from '../helpers/fake-supabase.js';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  user_id: 'user-1',
  category_id: null,
  title: id,
  due_at: null,
  done: false,
  done_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
});

function setup(handler: Handler) {
  const fake: FakeSupabase = fakeSupabase(handler);
  const client = createTarryClient({
    supabaseUrl: 'http://x',
    anonKey: 'k',
    storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    keyStore: registeredKeyStore(),
    relayUrl: '',
    supabase: fake.client,
    now: () => NOW,
    language: 'ko',
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(TarryProvider, { client, queryClient: qc, realtime: false, children });
  return { fake, client, qc, wrapper };
}

describe('invalidation mapping', () => {
  it('maps tables to cache domains', () => {
    expect(invalidationKeysFor('todos')).toEqual([qk.todos]);
    expect(invalidationKeysFor('todo_categories')).toEqual([qk.todos]);
    expect(invalidationKeysFor('messages')).toEqual([qk.chat]);
    expect(invalidationKeysFor('agent_jobs')).toEqual([qk.jobs]);
    expect(invalidationKeysFor('devices')).toEqual([qk.devices]);
    expect(invalidationKeysFor('calendar_events')).toEqual([qk.calendar]);
    expect(invalidationKeysFor('storage_files')).toEqual([qk.storage]);
    expect(invalidationKeysFor('storage_folders')).toEqual([qk.storage]);
    expect(invalidationKeysFor('whatever')).toEqual([]);
  });
});

describe('useSession', () => {
  it('reports signedIn / signedOut from the stored session', async () => {
    const a = setup(() => undefined);
    const { result } = renderHook(() => useSession(), { wrapper: a.wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('signedIn'));
    expect(result.current.userId).toBe('user-1');
  });
});

describe('todos hooks', () => {
  const rows = [todo('a', { due_at: '2026-12-07T00:00:00Z' }), todo('b', { done: true }), todo('c', { category_id: 'cat1' })];

  it('useTodos filters and sorts through selectTodos', async () => {
    const { wrapper } = setup((c) => (c.name === 'todos' ? { data: rows } : undefined));
    const { result, rerender } = renderHook((p: { hideDone: boolean }) => useTodos({ hideDone: p.hideDone, sort: 'due' }), {
      wrapper,
      initialProps: { hideDone: false },
    });
    await waitFor(() => expect(result.current.todos.length).toBe(3));
    expect(result.current.todos[0]?.id).toBe('a');
    rerender({ hideDone: true });
    expect(result.current.todos.map((t) => t.id)).toEqual(['a', 'c']);
    expect(result.current.all).toHaveLength(3);
  });

  it('useToggleTodo flips the cache before the server answers (GUI-10) and keeps the saved row', async () => {
    const server = [...rows];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { wrapper, qc, fake } = setup(async (c) => {
      if (c.name === 'todos' && op(c, 'update')) {
        await gate;
        server[0] = todo('a', { due_at: '2026-12-07T00:00:00Z', done: true, done_at: new Date(NOW).toISOString() });
        return { data: server[0] };
      }
      if (c.name === 'todos') return { data: server };
      return undefined;
    });
    const list = renderHook(() => useTodos(), { wrapper });
    await waitFor(() => expect(list.result.current.all).toHaveLength(3));
    const toggle = renderHook(() => useToggleTodo(), { wrapper });
    let pending!: Promise<unknown>;
    act(() => {
      pending = toggle.result.current.mutateAsync({ id: 'a', done: true });
    });
    await waitFor(() => expect(list.result.current.all.find((t) => t.id === 'a')?.done).toBe(true));
    expect(toggle.result.current.isPending).toBe(true);
    release();
    await act(async () => {
      await pending;
    });
    expect(qc.getQueryData<Todo[]>(qk.todoList)?.find((t) => t.id === 'a')?.done_at).toBe(new Date(NOW).toISOString());
    expect(op(fake.calls.find((c) => c.name === 'todos' && op(c, 'update')) as Call, 'update')?.[0]).toMatchObject({ done: true });
  });

  it('useToggleTodo rolls back when the save fails', async () => {
    const { wrapper } = setup((c) => {
      if (c.name === 'todos' && op(c, 'update')) return { error: { message: 'network down' } };
      if (c.name === 'todos') return { data: rows };
      return undefined;
    });
    const list = renderHook(() => useTodos(), { wrapper });
    await waitFor(() => expect(list.result.current.all).toHaveLength(3));
    const toggle = renderHook(() => useToggleTodo(), { wrapper });
    await act(async () => {
      await expect(toggle.result.current.mutateAsync({ id: 'a', done: true })).rejects.toBeDefined();
    });
    expect(list.result.current.all.find((t) => t.id === 'a')?.done).toBe(false);
  });
});

describe('useBookmarks', () => {
  it('searches the cached list', async () => {
    const mk = (id: string, title: string) => ({ id, title, url: `https://x.test/${id}`, description: null, category_id: null, is_read: false, created_at: '2026-12-01T00:00:00Z' });
    const { wrapper } = setup((c) => (c.name === 'bookmarks' ? { data: [mk('1', 'Realtime 가이드'), mk('2', '요리')] } : undefined));
    const { result } = renderHook(() => useBookmarks({ search: 'realtime' }), { wrapper });
    await waitFor(() => expect(result.current.bookmarks).toHaveLength(1));
    expect(result.current.bookmarks[0]?.id).toBe('1');
  });
});

describe('useCoreStatus', () => {
  const dev = (seen: string | null) => ({ id: 'd', is_core: true, type: 'pc', revoked_at: null, last_seen_at: seen });
  it('is online within 90 s and carries the runtime shared state', async () => {
    const { wrapper, client } = setup((c) => (c.name === 'devices' ? { data: [dev(new Date(NOW - 30_000).toISOString())] } : undefined));
    const { result } = renderHook(() => useCoreStatus(), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('online'));
    client.live.ingest({ runId: 'r', seq: 0, event: { type: 'RUN_STARTED', threadId: 't', runId: 'r' } });
    client.live.ingest({ runId: 'r', seq: 1, event: { type: 'STATE_SNAPSHOT', snapshot: { engine: 'ollama', availableEngines: ['ollama'] } } });
    await act(async () => {
      await client.live.idle();
    });
    expect(result.current.shared).toMatchObject({ engine: 'ollama', availableEngines: ['ollama'] });
  });
  it('is offline when the heartbeat is stale', async () => {
    const { wrapper } = setup((c) => (c.name === 'devices' ? { data: [dev(new Date(NOW - 120_000).toISOString())] } : undefined));
    const { result } = renderHook(() => useCoreStatus(), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('offline'));
    expect(result.current.online).toBe(false);
  });
});

describe('useChat', () => {
  const m = (id: string, role: 'user' | 'agent', content: string, extra: Record<string, unknown> = {}) => ({
    id,
    role,
    content,
    conversation_id: 'conv-1',
    run_id: null,
    status: 'complete',
    surface_ids: [],
    created_at: `2026-12-05T10:0${id.length}:00Z`,
    ...extra,
  });

  it('merges persisted rows, queued job state and the live stream', async () => {
    const { wrapper, client } = setup((c) => {
      if (c.name === 'messages') return { data: [m('u1', 'user', '안녕')] };
      if (c.name === 'agent_jobs') return { data: [{ id: 'j1', message_id: 'u1', status: 'running', kind: 'chat' }] };
      if (c.name === 'devices') return { data: [{ id: 'd', is_core: true, type: 'pc', revoked_at: null, last_seen_at: new Date(NOW).toISOString() }] };
      return undefined;
    });
    const { result } = renderHook(() => useChat('conv-1'), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0]).toMatchObject({ role: 'user', delivery: 'running' });

    const events = [
      { type: 'RUN_STARTED', threadId: 'conv-1', runId: 'r1' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: '반가워요' },
    ];
    events.forEach((event, seq) => client.live.ingest({ runId: 'r1', seq, event }));
    await act(async () => {
      await client.live.idle();
    });
    expect(result.current.items.map((i) => i.key)).toEqual(['u1', 'run:r1']);
    expect(result.current.items[1]).toMatchObject({ text: '반가워요', live: true });
    expect(result.current.busy).toBe(true);

    // a run of another conversation is not shown here
    [{ type: 'RUN_STARTED', threadId: 'other', runId: 'r2' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'z', delta: 'x' }].forEach((event, seq) =>
      client.live.ingest({ runId: 'r2', seq, event }),
    );
    await act(async () => {
      await client.live.idle();
    });
    expect(result.current.items).toHaveLength(2);
  });

  it('shows the offline notice for queued jobs while the Core is offline', async () => {
    const { wrapper } = setup((c) => {
      if (c.name === 'messages') return { data: [m('u1', 'user', '해줘')] };
      if (c.name === 'agent_jobs') return { data: [{ id: 'j1', message_id: 'u1', status: 'queued', kind: 'chat' }] };
      if (c.name === 'devices') return { data: [{ id: 'd', is_core: true, type: 'pc', revoked_at: null, last_seen_at: new Date(NOW - 600_000).toISOString() }] };
      return undefined;
    });
    const { result } = renderHook(() => useChat('conv-1'), { wrapper });
    await waitFor(() => expect(result.current.queue.offlineNotice).toBe(true));
    expect(result.current.items[0]?.delivery).toBe('queued');
  });

  it('send inserts message + job and refreshes', async () => {
    const { wrapper, fake } = setup((c) => {
      if (op(c, 'insert')) return { data: { id: 'x', ...(op(c, 'insert')![0] as object) } };
      if (c.name === 'messages' || c.name === 'agent_jobs' || c.name === 'devices') return { data: [] };
      return undefined;
    });
    const { result } = renderHook(() => useChat('conv-1'), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await result.current.send({ text: '메시지' });
    });
    expect(fake.calls.filter((c) => op(c, 'insert')).map((c) => c.name)).toEqual(['messages', 'agent_jobs']);
  });
});

describe('TarryDataProvider', () => {
  const make = (handler: Handler) => {
    const s = setup(handler);
    const openUrl = vi.fn();
    const openScreen = vi.fn();
    const provider: TarryDataProvider = createTarryDataProvider({ client: s.client, queryClient: s.qc, openUrl, openScreen });
    return { ...s, provider, openUrl, openScreen };
  };

  it('entity handles load, expose stable snapshots and notify on change', async () => {
    const { provider, qc } = make((c) => (c.name === 'todos' ? { data: todo('t1', { title: '카드' }) } : undefined));
    const h = provider.todo('t1');
    expect(h).toBe(provider.todo('t1'));
    const first = h.getSnapshot();
    expect(first.status).toBe('loading');
    expect(h.getSnapshot()).toBe(first);
    const changed = vi.fn();
    const off = h.subscribe(changed);
    await waitFor(() => expect(h.getSnapshot().status).toBe('ready'));
    expect(h.getSnapshot().data?.title).toBe('카드');
    expect(h.getSnapshot()).toBe(h.getSnapshot());
    qc.setQueryData(qk.todo('t1'), todo('t1', { title: '바뀜' }));
    await waitFor(() => expect(h.getSnapshot().data?.title).toBe('바뀜'));
    expect(changed).toHaveBeenCalled();
    off();
  });

  it('a deleted entity reads as missing', async () => {
    const { provider } = make(() => ({ data: null }));
    const h = provider.bookmark('gone');
    h.subscribe(() => undefined);
    await waitFor(() => expect(h.getSnapshot().status).toBe('missing'));
  });

  it('todoList applies the TodoList filter (today / overdue / week) to the shared cache', async () => {
    const rows = [
      todo('overdue', { due_at: '2026-12-04T00:00:00Z' }),
      todo('later-today', { due_at: new Date(NOW + 3_600_000).toISOString() }),
      todo('next-week', { due_at: new Date(NOW + 5 * 86_400_000).toISOString() }),
      todo('far', { due_at: new Date(NOW + 30 * 86_400_000).toISOString() }),
      todo('done', { done: true, due_at: new Date(NOW + 3_600_000).toISOString() }),
    ];
    const { provider } = make((c) => (c.name === 'todos' ? { data: rows } : undefined));
    const ids = async (filter: 'today' | 'overdue' | 'week' | 'all') => {
      const h = provider.todoList({ filter });
      h.subscribe(() => undefined);
      await waitFor(() => expect(h.getSnapshot().status).toBe('ready'));
      return h.getSnapshot().data!.map((t) => t.id);
    };
    expect(await ids('overdue')).toEqual(['overdue']);
    expect(await ids('week')).toEqual(expect.arrayContaining(['later-today', 'next-week']));
    expect(await ids('week')).not.toContain('far');
    expect(await ids('all')).not.toContain('done');
  });

  const action = (name: string, context?: Record<string, unknown>) => ({ event: { name, ...(context ? { context } : {}) } }) as never;

  it('todo.toggle runs locally (no agent job) and inverts the current value', async () => {
    const { provider, fake } = make((c) => {
      if (c.name === 'todos' && op(c, 'update')) return { data: todo('t1', { done: true }) };
      if (c.name === 'todos') return { data: todo('t1') };
      return undefined;
    });
    const res = await provider.dispatchAction({ action: action('todo.toggle', { todoId: 't1' }), surfaceId: 's', conversationId: 'c' });
    expect(res).toEqual({ ok: true, target: 'local' });
    expect(fake.calls.some((c) => c.name === 'agent_jobs')).toBe(false);
    const upd = fake.calls.find((c) => op(c, 'update')) as Call;
    expect(op(upd, 'update')?.[0]).toMatchObject({ done: true });
  });

  it('todo.create returns the NOTI-9 confirmation text', async () => {
    const { provider } = make((c) => {
      if (c.name === 'reminder_defaults') return { data: { offsets_min: [120] } };
      if (c.name === 'reminders') return { data: [] };
      if (op(c, 'insert')) return { data: { id: 'new', due_at: new Date(NOW + 3_600_000).toISOString(), ...(op(c, 'insert')![0] as object) } };
      return undefined;
    });
    const res = await provider.dispatchAction({
      action: action('todo.create', { title: '급한 일', dueAt: new Date(NOW + 3_600_000).toISOString() }),
      surfaceId: 's',
      conversationId: 'c',
    });
    expect(res).toMatchObject({ ok: true, target: 'local' });
    expect((res as { message?: string }).message).toContain('1시간 뒤 마감이에요');
  });

  it('open.url only opens https; open.screen navigates', async () => {
    const { provider, openUrl, openScreen } = make(() => undefined);
    expect((await provider.dispatchAction({ action: action('open.url', { url: 'http://x.test' }), surfaceId: 's', conversationId: null })).ok).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
    expect((await provider.dispatchAction({ action: action('open.url', { url: 'https://x.test' }), surfaceId: 's', conversationId: null })).ok).toBe(true);
    expect(openUrl).toHaveBeenCalledWith('https://x.test');
    await provider.dispatchAction({ action: action('open.screen', { screen: 'todo', filter: 'today' }), surfaceId: 's', conversationId: null });
    expect(openScreen).toHaveBeenCalledWith('todo', { filter: 'today' });
  });

  it('agent actions become a signed job carrying the surface data model', async () => {
    const { provider, fake } = make((c) => (op(c, 'insert') ? { data: { id: 'job-1', ...(op(c, 'insert')![0] as object) } } : undefined));
    const res = await provider.dispatchAction({
      action: action('agent.send', { q: { path: '/q' } }),
      surfaceId: 's1',
      dataModel: { q: '질문' },
      conversationId: 'conv-1',
    });
    expect(res).toEqual({ ok: true, target: 'agent', jobId: expect.any(String) });
    const row = op(fake.calls.find((c) => c.name === 'agent_jobs') as Call, 'insert')?.[0] as Record<string, unknown>;
    expect(row).toMatchObject({ kind: 'chat', conversation_id: 'conv-1' });
    expect(row.signature).toEqual(expect.any(String));
    expect(row.payload).toEqual({ action: { action: 'agent.send', surfaceId: 's1', context: { q: '질문', dataModel: { q: '질문' } } } });
  });

  it('agent actions report failures instead of throwing', async () => {
    const { provider } = make((c) => (op(c, 'insert') ? { error: { message: 'device_not_active' } } : undefined));
    const res = await provider.dispatchAction({ action: action('confirm.approve'), surfaceId: 's', conversationId: null });
    expect(res).toMatchObject({ ok: false, target: 'agent' });
  });

  it('memory.forget deletes through a memory_delete job and refuses when the Core is offline', async () => {
    const { provider } = make((c) => (c.name === 'devices' ? { data: { last_seen_at: '2026-12-05T00:00:00Z' } } : undefined));
    const res = await provider.dispatchAction({ action: action('memory.forget', { pagePath: 'a.md' }), surfaceId: 's', conversationId: null });
    expect(res).toEqual({ ok: false, target: 'agent', error: 'PC가 오프라인이에요' });
  });
});

describe('TarryClient', () => {
  it('createTarryClient wires every module', () => {
    const { client } = setup(() => undefined) as { client: TarryClient };
    for (const k of ['auth', 'devices', 'jobs', 'chat', 'todos', 'bookmarks', 'calendar', 'reminders', 'profile', 'memory', 'subscription', 'files', 'realtime', 'live'] as const) {
      expect(client[k]).toBeDefined();
    }
  });
});

describe('useLanguage', () => {
  it('shows the language, switches optimistically and writes profiles.locale', async () => {
    const writes: unknown[] = [];
    let stored = 'ko'; // the fake server keeps what was written
    const { client, wrapper } = setup((c) => {
      const upd = c.ops.find((o) => o.m === 'update');
      if (c.name === 'profiles' && upd) {
        writes.push(upd.a[0]);
        stored = (upd.a[0] as { locale: string }).locale;
        return { data: null };
      }
      if (c.name === 'profiles') return { data: { locale: stored } };
      return undefined;
    }) as { client: TarryClient; wrapper: (p: { children: ReactNode }) => ReactNode };
    const { result } = renderHook(() => useLanguage(), { wrapper });
    expect(result.current.language).toBe('ko');
    await act(async () => {
      await result.current.setLanguage('en');
    });
    expect(result.current.language).toBe('en');
    expect(client.language.get()).toBe('en');
    expect(writes).toEqual([{ locale: 'en' }]);
  });
});
