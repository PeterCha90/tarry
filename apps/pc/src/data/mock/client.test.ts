import { describe, expect, it } from 'vitest';
import { createMockClient } from './client';
import type { ChatState } from '../ports';

const FIXED = new Date('2026-12-05T09:00:00.000Z');
const mk = (o = {}) => createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', now: () => FIXED, ...o });
const waitFor = async (cond: () => boolean, ms = 500) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 2));
  }
};

describe('mock auth', () => {
  it('signs in through a provider after a short delay', async () => {
    const c = createMockClient({ signedIn: false });
    await expect(c.auth.signInWithProvider('google')).resolves.toEqual({ cancelled: false });
    expect(c.auth.getSnapshot().status).toBe('signedIn');
  });

  it('rejects bad credentials and accepts valid ones', async () => {
    const c = mk({ signedIn: false });
    await expect(c.auth.signInWithPassword('nope', 'password1')).rejects.toThrow('이메일 형식');
    await expect(c.auth.signInWithPassword('a@b.co', 'short')).rejects.toThrow();
    await c.auth.signInWithPassword('a@b.co', 'password1');
    expect(c.auth.getSnapshot()).toMatchObject({ status: 'signedIn', user: { email: 'a@b.co' } });
  });

  it('verifies the OTP code', async () => {
    const c = mk({ signedIn: false });
    await c.auth.requestOtp('a@b.co');
    await expect(c.auth.verifyOtp('a@b.co', '000000')).rejects.toThrow('인증 코드');
    await c.auth.verifyOtp('a@b.co', '123456');
    expect(c.auth.getSnapshot().status).toBe('signedIn');
  });
});

describe('todo reorder', () => {
  it('gives the named tasks the places they held, in the new order, and leaves the rest', async () => {
    const c = mk();
    const before = c.todos.getSnapshot().todos;
    const place = (id: string) => c.todos.getSnapshot().todos.find((t) => t.id === id)!.sort_order!;
    const [a, b, e] = ['d1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000005'];
    const slots = [a!, b!, e!].map(place);
    const other = before.find((t) => ![a, b, e].includes(t.id))!;
    await c.todos.reorder([e!, a!, b!]);
    expect([e!, a!, b!].map(place)).toEqual(slots);
    expect(place(e!)).toBeLessThan(place(a!));
    expect(place(a!)).toBeLessThan(place(b!));
    expect(place(other.id)).toBe(other.sort_order);
  });

  it('puts a new task on top', async () => {
    const c = mk();
    const { todo } = await c.todos.create({ title: 'fresh', categoryId: null, dueAt: null });
    const min = Math.min(...c.todos.getSnapshot().todos.filter((t) => t.id !== todo.id).map((t) => t.sort_order!));
    expect(todo.sort_order!).toBeLessThan(min);
  });
});

describe('todos + reminders (NOTI-9)', () => {
  it('skips reminders that are already past and reports the remaining time', async () => {
    const c = mk();
    const due = new Date(FIXED.getTime() + 60 * 60_000).toISOString(); // due in 1h
    const r = await c.todos.create({ title: '곧 마감', categoryId: null, dueAt: due, reminderOffsets: [1440, 120, 10] });
    expect(r.skippedReminders).toBe(2);
    expect(r.remainingText).toBe('1시간 뒤 마감이에요');
    const saved = c.reminders.getSnapshot().reminders.filter((x) => x.target_id === r.todo.id);
    expect(saved.map((x) => x.offset_min)).toEqual([10]);
  });

  it('uses the default 2h reminder when none are given', async () => {
    const c = mk();
    const due = new Date(FIXED.getTime() + 5 * 3_600_000).toISOString();
    const r = await c.todos.create({ title: '여유', categoryId: null, dueAt: due });
    expect(r.skippedReminders).toBe(0);
    expect(c.reminders.getSnapshot().reminders.some((x) => x.target_id === r.todo.id && x.offset_min === 120)).toBe(true);
  });

  it('stores a trimmed memo, and blank memo becomes null', async () => {
    const c = mk();
    const r = await c.todos.create({ title: '메모 있음', categoryId: null, dueAt: null, memo: '  내용  ' });
    expect(r.todo.memo).toBe('내용');
    const r2 = await c.todos.create({ title: '메모 없음', categoryId: null, dueAt: null, memo: '   ' });
    expect(r2.todo.memo).toBeNull();
    await c.todos.update(r2.todo.id, { memo: ' 새 메모 ' });
    expect(c.todos.getSnapshot().todos.find((t) => t.id === r2.todo.id)?.memo).toBe('새 메모');
    await c.todos.update(r2.todo.id, { memo: '' });
    expect(c.todos.getSnapshot().todos.find((t) => t.id === r2.todo.id)?.memo).toBeNull();
    await c.todos.update(r2.todo.id, { title: '제목만' });
    expect(c.todos.getSnapshot().todos.find((t) => t.id === r2.todo.id)?.memo).toBeNull();
  });

  it('caps reminders at 5', async () => {
    const c = mk();
    const t = c.todos.getSnapshot().todos[0]!;
    await expect(c.reminders.setForTarget('todo', t.id, [1, 2, 3, 4, 5, 6])).rejects.toThrow('최대 5개');
  });

  it('removing a category keeps its todos uncategorized', async () => {
    const c = mk();
    const cat = c.todos.getSnapshot().categories[0]!;
    await c.todos.removeCategory(cat.id);
    expect(c.todos.getSnapshot().todos.every((t) => t.category_id !== cat.id)).toBe(true);
  });
});

describe('chat', () => {
  it('streams an agent reply and records tool calls', async () => {
    const c = mk();
    const conv = await c.chat.createConversation();
    const store = c.chat.messages(conv.id);
    await c.chat.send(conv.id, { text: '금요일까지 보고서 쓰기 할 일 추가해줘', engine: 'claude-code' });
    await waitFor(() => store.getSnapshot().messages.length === 2 && !store.getSnapshot().streaming);
    const agent = store.getSnapshot().messages[1]!;
    expect(agent.role).toBe('agent');
    expect(agent.status).toBe('complete');
    expect(agent.toolCalls[0]).toMatchObject({ name: 'create_todo', status: 'done' });
    expect(c.todos.getSnapshot().todos.some((t) => t.title.includes('보고서'))).toBe(true);
  });

  it('queues requests while the Core is offline and drains them when it returns', async () => {
    const c = mk({ core: 'offline' });
    const conv = await c.chat.createConversation();
    const store = c.chat.messages(conv.id);
    await c.chat.send(conv.id, { text: '안녕', engine: null });
    await c.chat.send(conv.id, { text: '두 번째', engine: null });
    expect(store.getSnapshot().queued).toBe(2);
    expect(c.core.getSnapshot().queueLength).toBe(2);
    expect(store.getSnapshot().messages.filter((m) => m.role === 'agent')).toHaveLength(0);

    c.mockControls?.setCoreOnline(true);
    await waitFor(() => store.getSnapshot().messages.filter((m) => m.role === 'agent' && m.status === 'complete').length === 2);
    expect((store.getSnapshot() as ChatState).queued).toBe(0);
    expect(c.core.getSnapshot().queueLength).toBe(0);
  });

  it('deletes messages older than a cutoff (CHAT-8)', async () => {
    const c = mk();
    const n = await c.chat.deleteBefore(new Date(FIXED.getTime() + 86_400_000));
    expect(n).toBeGreaterThan(0);
  });
});

describe('보관소 (notes conversation)', () => {
  it('exists first in the list, is never opened by ensureConversation and cannot be deleted', async () => {
    const c = mk();
    const list = c.chat.conversations.getSnapshot();
    expect(list[0]).toMatchObject({ kind: 'notes', title: '보관소' });
    const opened = await c.chat.ensureConversation();
    expect(opened.kind).toBe('chat');
    const created = await c.chat.createConversation();
    expect(c.chat.conversations.getSnapshot()[0]!.kind).toBe('notes');
    expect(c.chat.conversations.getSnapshot()[1]!.id).toBe(created.id);
    await expect(c.chat.deleteConversation(list[0]!.id)).rejects.toThrow('보관소');
    expect(c.chat.conversations.getSnapshot().some((x) => x.kind === 'notes')).toBe(true);
  });

  it('deleteMessage removes one user message and leaves the others', async () => {
    const c = mk({ demo: false });
    const notes = c.chat.conversations.getSnapshot()[0]!;
    await c.chat.send(notes.id, { text: '하나', engine: null });
    await c.chat.send(notes.id, { text: '둘', engine: null });
    const [first, second] = c.chat.messages(notes.id).getSnapshot().messages;
    await c.chat.deleteMessage(first!.id);
    expect(c.chat.messages(notes.id).getSnapshot().messages.map((m) => m.id)).toEqual([second!.id]);
  });

  it('ensureConversation creates a chat (not a second notes) when only 보관소 exists', async () => {
    const c = mk({ demo: false });
    expect(c.chat.conversations.getSnapshot().map((x) => x.kind)).toEqual(['notes']);
    const a = await c.chat.ensureConversation();
    const b = await c.chat.ensureConversation();
    expect(a.kind).toBe('chat');
    expect(b.id).toBe(a.id);
    expect(c.chat.conversations.getSnapshot().filter((x) => x.kind === 'notes')).toHaveLength(1);
  });

  it('stores notes without any agent reply, queue entry or retitle', async () => {
    const c = mk();
    const notes = c.chat.conversations.getSnapshot()[0]!;
    const store = c.chat.messages(notes.id);
    await c.chat.send(notes.id, { text: '메모 하나', engine: 'claude-code' });
    await new Promise((r) => setTimeout(r, 30));
    expect(store.getSnapshot().messages.map((m) => m.role)).toEqual(['user']);
    expect(store.getSnapshot().streaming).toBe(false);
    expect(c.chat.conversations.getSnapshot()[0]!.title).toBe('보관소');
  });
});

describe('devices', () => {
  it('force release needs a valid re-auth and unregisters the Core', async () => {
    const c = mk({ password: 'password1' });
    await expect(c.devices.forceReleaseCore({ password: 'wrongpass1', code: '123456' })).rejects.toThrow();
    expect(c.core.getSnapshot().registered).toBe(true);
    await c.devices.forceReleaseCore({ password: 'password1', code: '123456' });
    expect(c.core.getSnapshot().registered).toBe(false);
    expect(c.devices.getSnapshot().devices.some((d) => d.is_core)).toBe(false);
  });

  it('revoking a device removes it from the list', async () => {
    const c = mk();
    const other = c.devices.getSnapshot().devices.find((d) => d.type === 'mobile')!;
    await c.devices.revoke(other.id);
    expect(c.devices.getSnapshot().devices.find((d) => d.id === other.id)).toBeUndefined();
  });
});

describe('wiki', () => {
  it('is unreadable while the Core is offline', async () => {
    const c = mk({ core: 'offline' });
    await expect(c.wiki.graph()).rejects.toThrow('오프라인');
  });

  it('serves a linked graph, pages with backlinks, search and forget', async () => {
    const c = mk();
    const g = await c.wiki.graph();
    expect(g.nodes.length).toBeGreaterThanOrEqual(24);
    expect(new Set(g.nodes.map((n) => n.kind))).toEqual(new Set(['topic', 'memo', 'journal', 'file', 'chat']));
    const ids = new Set(g.nodes.map((n) => n.id));
    expect(g.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
    const page = await c.wiki.page('topics/tokyo-trip');
    expect(page.backlinks.length).toBeGreaterThan(3);
    expect((await c.wiki.search('도쿄')).length).toBeGreaterThan(1);
    await c.wiki.forget('topics/tokyo-trip');
    const after = await c.wiki.graph();
    expect(after.nodes.some((n) => n.id === 'topics/tokyo-trip')).toBe(false);
    expect(after.edges.some((e) => e.to === 'topics/tokyo-trip')).toBe(false);
  });

  it('starts empty without demo data', async () => {
    const g = await mk({ demo: false }).wiki.graph();
    expect(g.nodes).toEqual([]);
    expect(g.stats.lastSyncAt).toBeNull();
  });
});

describe('bookmarks', () => {
  it('saves uncategorized while the Core is offline (BM-7) and merges categories', async () => {
    const c = mk({ core: 'offline' });
    const b = await c.bookmarks.create('https://example.org/a');
    expect(b.category_id).toBeNull();
    const [a, z] = c.bookmarks.getSnapshot().categories;
    await c.bookmarks.mergeCategories(a!.id, z!.id);
    const s = c.bookmarks.getSnapshot();
    expect(s.categories.find((x) => x.id === a!.id)).toBeUndefined();
    expect(s.bookmarks.some((x) => x.category_id === a!.id)).toBe(false);
  });
});

describe('mock settings and catalog', () => {
  it('setAllowWrites updates the settings snapshot', async () => {
    const c = mk();
    expect(c.settings.getSnapshot().allowWrites).toBe(true);
    await c.settings.setAllowWrites(false);
    expect(c.settings.getSnapshot().allowWrites).toBe(false);
  });

  it('keeps a catalog with items in every group and applies changes', async () => {
    const c = mk();
    const v = await c.catalog.get();
    expect(v.builtin.length).toBeGreaterThan(0);
    expect(v.skills.length).toBeGreaterThan(0);
    expect(v.mcp.length).toBeGreaterThan(0);
    expect(v.found.skills.length + v.found.mcp.length).toBeGreaterThan(0);
    await c.catalog.setEnabled('mcp', 'ha', false);
    expect((await c.catalog.get()).mcp.find((m) => m.name === 'ha')?.enabled).toBe(false);
    await c.catalog.addMcp('docs', { type: 'http', url: 'https://x.test/mcp', headers: { A: 'b' } });
    const added = (await c.catalog.get()).mcp.find((m) => m.name === 'docs');
    expect(added).toMatchObject({ type: 'http', target: 'https://x.test/mcp' });
    expect(JSON.stringify(await c.catalog.get())).not.toContain('"b"');
    await expect(c.catalog.addMcp('docs', { type: 'http', url: 'https://y.test' })).rejects.toThrow();
    await c.catalog.importFound('mcp', 'github');
    expect((await c.catalog.get()).found.mcp.some((m) => m.name === 'github')).toBe(false);
  });
});

describe('message search', () => {
  it('finds messages in every conversation and the notes, newest first, case-insensitively', async () => {
    const c = mk();
    const notes = c.chat.conversations.getSnapshot().find((x) => x.kind === 'notes')!;
    await c.chat.send(notes.id, { text: 'Remember the PASSPORT', engine: null });
    const hits = await c.chat.search('passport');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ conversationId: notes.id, role: 'user', text: 'Remember the PASSPORT' });
    const wide = await c.chat.search('정리');
    expect(wide.length).toBeGreaterThanOrEqual(2);
    expect(wide.map((h) => h.createdAt)).toEqual([...wide.map((h) => h.createdAt)].sort().reverse());
    expect(wide.some((h) => h.role === 'agent')).toBe(true);
  });

  it('returns nothing for a blank keyword and resolves revealMessage at once', async () => {
    const c = mk();
    await expect(c.chat.search('   ')).resolves.toEqual([]);
    await expect(c.chat.revealMessage('any', new Date().toISOString())).resolves.toBeUndefined();
  });
});

describe('mock AI switch', () => {
  it('starts off without a Core and keeps the devices when switched', async () => {
    const c = mk({ core: 'none' });
    const count = c.devices.getSnapshot().devices.length;
    expect(count).toBeGreaterThan(0);
    expect(c.core.getSnapshot()).toMatchObject({ aiEnabled: false, registered: false, thisDeviceLinked: true });
    await c.core.turnOnAi();
    expect(c.core.getSnapshot()).toMatchObject({ aiEnabled: true, isThisDeviceCore: true, coreOnline: true });
    await c.core.turnOffAi();
    expect(c.core.getSnapshot()).toMatchObject({ aiEnabled: false, registered: false });
    expect(c.devices.getSnapshot().devices).toHaveLength(count);
  });

  it('is on for an account with a Core', () => {
    expect(mk({ core: 'online' }).core.getSnapshot().aiEnabled).toBe(true);
    expect(mk({ core: 'elsewhere' }).core.getSnapshot().aiEnabled).toBe(true);
  });

  it('signs out another device, or this PC itself', async () => {
    const c = mk();
    const other = c.devices.getSnapshot().devices.find((d) => d.id !== c.devices.getSnapshot().thisDeviceId)!;
    await c.devices.signOutDevice(other.id);
    expect(c.devices.getSnapshot().devices.map((d) => d.id)).not.toContain(other.id);
    await c.devices.signOutDevice(c.devices.getSnapshot().thisDeviceId!);
    expect(c.auth.getSnapshot().status).toBe('signedOut');
  });
});
