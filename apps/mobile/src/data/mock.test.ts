import { createMockPorts } from './mock';

const NOW = Date.parse('2026-12-05T09:00:00.000Z');
const HOUR = 3_600_000;

function make(opts: Parameters<typeof createMockPorts>[0] = {}) {
  return createMockPorts({ now: () => NOW, streamDelayMs: 0, latencyMs: 0, signedIn: true, ...opts });
}

describe('mock adapter: auth', () => {
  it('signs in with a valid password and rejects short ones', async () => {
    const { ports } = make({ signedIn: false });
    expect(ports.auth.state.getSnapshot().status).toBe('signedOut');
    const bad = await ports.auth.signInWithPassword('a@b.co', 'short');
    expect(bad.ok).toBe(false);
    const ok = await ports.auth.signInWithPassword('a@b.co', 'longenough');
    expect(ok.ok).toBe(true);
    expect(ports.auth.state.getSnapshot().session?.email).toBe('a@b.co');
  });

  it('verifies the email OTP', async () => {
    const { ports } = make({ signedIn: false });
    expect((await ports.auth.verifyEmailOtp('a@b.co', '000000')).ok).toBe(false);
    expect((await ports.auth.verifyEmailOtp('a@b.co', '123456')).ok).toBe(true);
    expect(ports.auth.state.getSnapshot().status).toBe('signedIn');
  });
});

describe('mock adapter: todo order', () => {
  it('seeds a sort_order, puts a new task on top and reorder() rewrites the places of the named ones', async () => {
    const { ports } = make();
    const todos = () => ports.todos.state.getSnapshot().todos;
    expect(todos().every((x) => typeof x.sort_order === 'number')).toBe(true);
    const manual = () =>
      todos()
        .filter((x) => !x.done)
        .sort((a, b) => a.sort_order! - b.sort_order!)
        .map((x) => x.id);
    const [first, second, third, fourth] = manual();
    await ports.todos.createTodo({ title: '새 할 일', categoryId: null, dueAt: null });
    const created = todos().find((x) => x.title === '새 할 일')!;
    expect(manual()[0]).toBe(created.id);
    // swap the first two seeded tasks only: the others keep their places
    const before = new Map(todos().map((x) => [x.id, x.sort_order]));
    const res = await ports.todos.reorder([second!, first!]);
    expect(res.ok).toBe(true);
    expect(manual()).toEqual([created.id, second, first, third, fourth]);
    expect(todos().find((x) => x.id === second)!.sort_order).toBe(before.get(first!));
    expect(todos().find((x) => x.id === third)!.sort_order).toBe(before.get(third!));
  });
});

describe('mock adapter: todos + reminders (NOTI-9)', () => {
  it('plans default 2h reminder for a due date far away', async () => {
    const { ports } = make();
    const res = await ports.todos.createTodo({ title: '보고서', categoryId: null, dueAt: new Date(NOW + 26 * HOUR).toISOString() });
    expect(res.ok && res.value.plan?.schedule).toHaveLength(1);
    expect(res.ok && res.value.plan?.skippedCount).toBe(0);
  });

  it('skips a reminder that is already past and reports remaining time', async () => {
    const { ports } = make();
    const res = await ports.todos.createTodo({ title: '곧 마감', categoryId: null, dueAt: new Date(NOW + HOUR).toISOString() });
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.plan?.skippedCount).toBe(1);
    expect(res.value.plan?.schedule).toHaveLength(0);
    expect(res.value.plan?.remainingText).toBe('1시간 뒤 마감이에요');
  });

  it('keeps the still-future reminders when only some are past', async () => {
    const { ports } = make();
    const res = await ports.todos.createTodo({ title: 'x', categoryId: null, dueAt: new Date(NOW + 90 * 60_000).toISOString(), reminderOffsetsMin: [1440, 120, 10] });
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.plan?.skippedCount).toBe(2);
    expect(res.value.plan?.schedule.map((s) => s.offset_min)).toEqual([10]);
  });

  it('has no plan without a due date', async () => {
    const { ports } = make();
    const res = await ports.todos.createTodo({ title: '메모', categoryId: null, dueAt: null });
    expect(res.ok && res.value.plan).toBeNull();
  });

  it('rejects more than 5 default reminders', async () => {
    const { ports } = make();
    expect((await ports.reminders.setDefaults([1, 2, 3, 4, 5, 6])).ok).toBe(false);
    expect((await ports.reminders.setDefaults([10, 120])).ok).toBe(true);
    expect(ports.reminders.state.getSnapshot().defaults).toEqual([120, 10]);
  });

  it('toggles, deletes and restores', async () => {
    const { ports } = make();
    const todo = ports.todos.state.getSnapshot().todos[0]!;
    await ports.todos.setDone(todo.id, true);
    expect(ports.todos.state.getSnapshot().todos.find((t) => t.id === todo.id)?.done).toBe(true);
    await ports.todos.deleteTodo(todo.id);
    expect(ports.todos.state.getSnapshot().todos.some((t) => t.id === todo.id)).toBe(false);
    await ports.todos.restoreTodo(todo);
    expect(ports.todos.state.getSnapshot().todos.some((t) => t.id === todo.id)).toBe(true);
  });

  it('deleting a category keeps its todos uncategorized', async () => {
    const { ports } = make();
    const cat = ports.todos.state.getSnapshot().categories[0]!;
    await ports.todos.deleteCategory(cat.id);
    const s = ports.todos.state.getSnapshot();
    expect(s.categories.some((c) => c.id === cat.id)).toBe(false);
    expect(s.todos.some((t) => t.category_id === cat.id)).toBe(false);
  });
});

describe('mock adapter: chat and Core offline queue (PRD 4.4)', () => {
  it('queues messages while the Core is offline and drains them in order when it returns', async () => {
    const { ports, controls } = make({ coreOnline: false });
    const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    const store = ports.chat.messages(conv.id);
    await ports.chat.send({ conversationId: conv.id, text: '첫 번째' });
    await ports.chat.send({ conversationId: conv.id, text: '두 번째' });
    const queued = store.getSnapshot().filter((m) => m.role === 'user');
    expect(queued.map((m) => m.delivery)).toEqual(['queued', 'queued']);
    expect(ports.core.state.getSnapshot().queueLength).toBe(2);
    expect(store.getSnapshot().filter((m) => m.role === 'agent')).toHaveLength(1); // only the greeting

    controls.setCoreOnline(true);
    await new Promise((r) => setTimeout(r, 0));
    const after = store.getSnapshot();
    expect(ports.core.state.getSnapshot().queueLength).toBe(0);
    expect(after.filter((m) => m.role === 'user').every((m) => m.delivery === 'sent')).toBe(true);
    const replies = after.filter((m) => m.role === 'agent').slice(1);
    expect(replies).toHaveLength(2);
    expect(replies[0]!.content).toContain('첫 번째');
    expect(replies[1]!.content).toContain('두 번째');
  });

  it('turns a link into a bookmark with a tool-call summary', async () => {
    const { ports } = make();
    const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    const before = ports.bookmarks.state.getSnapshot().bookmarks.length;
    await ports.chat.send({ conversationId: conv.id, text: 'https://example.org/post 나중에 읽기' });
    const reply = ports.chat.messages(conv.id).getSnapshot().at(-1)!;
    expect(reply.toolCalls[0]?.name).toBe('save_bookmark');
    expect(reply.toolCalls[0]?.status).toBe('done');
    expect(ports.bookmarks.state.getSnapshot().bookmarks.length).toBe(before + 1);
  });

  it('streams a reply chunk by chunk when a delay is set', async () => {
    jest.useFakeTimers();
    try {
      const { ports } = createMockPorts({ now: () => NOW, streamDelayMs: 10, latencyMs: 0 });
      const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
      await ports.chat.send({ conversationId: conv.id, text: '안녕' });
      await jest.advanceTimersByTimeAsync(30);
      const mid = ports.chat.messages(conv.id).getSnapshot().at(-1)!;
      expect(mid.status).toBe('streaming');
      await jest.advanceTimersByTimeAsync(2000);
      expect(ports.chat.messages(conv.id).getSnapshot().at(-1)!.status).toBe('complete');
    } finally {
      jest.useRealTimers();
    }
  });

  it('보관소: pinned first, never the default conversation, notes get no reply or queue entry, not deletable', async () => {
    const { ports } = make({ coreOnline: false });
    const list = ports.chat.conversations.getSnapshot();
    expect(list[0]).toMatchObject({ kind: 'notes', title: '보관소' });
    expect((await ports.chat.ensureConversation()).kind).toBe('chat');
    const created = await ports.chat.createConversation();
    expect(ports.chat.conversations.getSnapshot().map((c) => c.id).slice(0, 2)).toEqual([list[0]!.id, created.id]);

    const notes = list[0]!;
    const before = ports.chat.messages(notes.id).getSnapshot().length;
    const sent = await ports.chat.send({ conversationId: notes.id, text: '장보기 메모', engine: 'claude-code' });
    expect(sent.ok).toBe(true);
    const msgs = ports.chat.messages(notes.id).getSnapshot();
    expect(msgs).toHaveLength(before + 1);
    expect(msgs.at(-1)).toMatchObject({ role: 'user', content: '장보기 메모', delivery: 'sent' });
    expect(ports.core.state.getSnapshot().queueLength).toBe(0);

    expect((await ports.chat.deleteConversation(notes.id)).ok).toBe(false);
    expect(ports.chat.conversations.getSnapshot().some((c) => c.kind === 'notes')).toBe(true);
  });

  it('deleteMessage removes one of the user\'s own notes and fails for an unknown id', async () => {
    const { ports } = make();
    const notes = ports.chat.conversations.getSnapshot()[0]!;
    await ports.chat.send({ conversationId: notes.id, text: '지울 메모', engine: 'claude-code' });
    const mine = ports.chat.messages(notes.id).getSnapshot().at(-1)!;
    const before = ports.chat.messages(notes.id).getSnapshot().length;
    expect((await ports.chat.deleteMessage(mine.id)).ok).toBe(true);
    expect(ports.chat.messages(notes.id).getSnapshot()).toHaveLength(before - 1);
    expect((await ports.chat.deleteMessage('missing')).ok).toBe(false);
  });

  it('only lets available engines be selected', async () => {
    const { ports } = make();
    await ports.core.selectEngine('codex');
    expect(ports.core.state.getSnapshot().engine).toBe('codex');
  });
});

describe('mock adapter: devices', () => {
  it('pairs with the 6 digit code and registers the device key', async () => {
    const { ports } = make({ paired: false });
    expect(ports.devices.state.getSnapshot().thisDeviceId).toBeNull();
    expect((await ports.devices.pairWithCode('111111', { name: 'iPhone', platform: 'ios', publicKey: 'pk' })).ok).toBe(false);
    const res = await ports.devices.pairWithCode('123456', { name: 'iPhone', platform: 'ios', publicKey: 'pk' });
    expect(res.ok).toBe(true);
    const s = ports.devices.state.getSnapshot();
    expect(s.thisDeviceId).not.toBeNull();
    expect(s.devices.find((d) => d.id === s.thisDeviceId)?.public_key).toBe('pk');
  });

  it('force release needs the password and the email code, then the Core is gone', async () => {
    const { ports } = make();
    expect((await ports.devices.requestForceReleaseCode('short')).ok).toBe(false);
    expect((await ports.devices.requestForceReleaseCode('longenough')).ok).toBe(true);
    expect((await ports.devices.forceReleaseCore({ emailCode: '000000' })).ok).toBe(false);
    expect((await ports.devices.forceReleaseCore({ emailCode: '123456' })).ok).toBe(true);
    expect(ports.devices.state.getSnapshot().devices.some((d) => d.is_core)).toBe(false);
    const core = ports.core.state.getSnapshot();
    expect(core.hasCore).toBe(false);
    expect(core.online).toBe(false);
  });

  it('does not allow revoking the Core PC through the normal path', async () => {
    const { ports } = make();
    const core = ports.devices.state.getSnapshot().devices.find((d) => d.is_core)!;
    expect((await ports.devices.revokeDevice(core.id)).ok).toBe(false);
  });
});

describe('mock adapter: memory', () => {
  it('reports offline when the Core is offline', async () => {
    const { ports } = make({ coreOnline: false });
    await ports.memory.load();
    expect(ports.memory.state.getSnapshot().status).toBe('offline');
  });

  it('lists, searches and deletes', async () => {
    const { ports } = make();
    await ports.memory.load();
    expect(ports.memory.state.getSnapshot().items.length).toBeGreaterThan(0);
    await ports.memory.load('치과');
    const hits = ports.memory.state.getSnapshot().items;
    expect(hits).toHaveLength(1);
    await ports.memory.remove(hits[0]!.path);
    expect(ports.memory.state.getSnapshot().items).toHaveLength(0);
  });
});

describe('mock adapter: calendar', () => {
  it('is gated until Google is connected (CAL-1)', async () => {
    const { ports } = make();
    expect(ports.calendar.state.getSnapshot().google).toBeNull();
    await ports.calendar.connectGoogle();
    const s = ports.calendar.state.getSnapshot();
    expect(s.google?.google_email).toBeTruthy();
    expect(s.events.length).toBeGreaterThan(0);
  });

  it('validates the time range and plans start reminders', async () => {
    const { ports } = make({ googleConnected: true });
    const bad = await ports.calendar.createEvent({ title: 'x', allDay: false, startAt: new Date(NOW + 2 * HOUR).toISOString(), endAt: new Date(NOW + HOUR).toISOString() });
    expect(bad.ok).toBe(false);
    const good = await ports.calendar.createEvent({ title: '치과', allDay: false, startAt: new Date(NOW + 30 * 60_000).toISOString(), endAt: new Date(NOW + 90 * 60_000).toISOString() });
    if (!good.ok) throw new Error('expected ok');
    expect(good.value.plan?.skippedCount).toBe(1);
    expect(good.value.plan?.remainingText).toBe('30분 뒤 시작해요');
  });
});

describe('mock adapter: storage (저장소)', () => {
  const snap = (p: ReturnType<typeof make>['ports']) => p.storage.state.getSnapshot();

  it('is seeded with nested folders and image and document files', () => {
    const { ports } = make();
    const { folders, files } = snap(ports);
    const byName = (n: string) => folders.find((f) => f.name === n)!;
    expect(byName('영수증').parent_id).toBe(byName('문서').id);
    expect(byName('2026').parent_id).toBe(byName('영수증').id);
    expect(files.some((f) => f.mime_type?.startsWith('image/'))).toBe(true);
    expect(files.some((f) => f.mime_type === 'application/pdf')).toBe(true);
    expect(snap(make({ seed: false }).ports).folders).toEqual([]);
  });

  it('creates, renames and refuses duplicate or too deep folders', async () => {
    const { ports } = make();
    const docs = snap(ports).folders.find((f) => f.name === '문서')!;
    const year = snap(ports).folders.find((f) => f.name === '2026')!;
    const made = await ports.storage.createFolder('  계약서 ', docs.id);
    expect(made.ok && made.value.name).toBe('계약서');
    expect((await ports.storage.createFolder('계약서', docs.id)).ok).toBe(false);
    // the same name is fine under another parent
    expect((await ports.storage.createFolder('계약서', null)).ok).toBe(true);
    const deep = await ports.storage.createFolder('4단계', year.id);
    expect(deep.ok).toBe(false);
    expect((await ports.storage.createFolder('   ', null)).ok).toBe(false);
    expect((await ports.storage.renameFolder(docs.id, '여행')).ok).toBe(false);
    expect((await ports.storage.renameFolder(docs.id, '서류')).ok).toBe(true);
    expect(snap(ports).folders.find((f) => f.id === docs.id)?.name).toBe('서류');
  });

  it('records a restore request on the row and rejects an unknown file', async () => {
    const { ports } = make();
    const file = snap(ports).files[0]!;
    const res = await ports.storage.requestRestore(file.id);
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.restore_requested_at).toEqual(expect.any(String));
    expect(res.value.transfer_id).toBe(file.transfer_id);
    expect(snap(ports).files.find((f) => f.id === file.id)?.restore_requested_at).toBe(res.value.restore_requested_at);
    expect((await ports.storage.requestRestore('nope')).ok).toBe(false);
  });

  it('uploads into a folder, moves, renames and deletes files', async () => {
    const { ports } = make();
    const travel = snap(ports).folders.find((f) => f.name === '여행')!;
    const up = await ports.storage.upload({ name: 'a.png', uri: 'file:///a.png', mimeType: 'image/png', size: 99, kind: 'image' }, travel.id);
    if (!up.ok) throw new Error('expected ok');
    expect(up.value).toMatchObject({ file_name: 'a.png', folder_id: travel.id, size: 99, mime_type: 'image/png' });
    expect(snap(ports).files[0]?.id).toBe(up.value.id);
    await ports.storage.moveFile(up.value.id, null);
    expect(snap(ports).files.find((f) => f.id === up.value.id)?.folder_id).toBeNull();
    expect((await ports.storage.renameFile(up.value.id, '')).ok).toBe(false);
    await ports.storage.renameFile(up.value.id, 'b.png');
    expect(snap(ports).files.find((f) => f.id === up.value.id)?.file_name).toBe('b.png');
    await ports.storage.deleteFile(up.value.id);
    expect(snap(ports).files.some((f) => f.id === up.value.id)).toBe(false);
  });

  it('files an existing transfer without uploading and rejects a transfer that is already stored', async () => {
    const { ports } = make();
    const travel = snap(ports).folders.find((f) => f.name === '여행')!;
    const file = { transferId: 'transfer-1', name: 'memo.pdf', mimeType: null, size: 0 };
    const first = await ports.storage.addExisting(file, travel.id);
    if (!first.ok) throw new Error('expected ok');
    expect(first.value).toMatchObject({ transfer_id: 'transfer-1', file_name: 'memo.pdf', folder_id: travel.id, mime_type: null, size: 0 });
    expect(snap(ports).files[0]?.id).toBe(first.value.id);
    expect((await ports.storage.addExisting(file, null)).ok).toBe(false);
    expect(snap(ports).files.filter((f) => f.transfer_id === 'transfer-1')).toHaveLength(1);
    // after the entry is deleted the transfer can be filed again
    await ports.storage.deleteFile(first.value.id);
    expect((await ports.storage.addExisting(file, null)).ok).toBe(true);
  });

  it('deleting a folder removes its subfolders and moves their files to the top', async () => {
    const { ports } = make();
    const docs = snap(ports).folders.find((f) => f.name === '문서')!;
    await ports.storage.deleteFolder(docs.id);
    expect(snap(ports).folders.map((f) => f.name)).toEqual(['여행']);
    const moved = snap(ports).files.filter((f) => ['이력서.docx', '12월 영수증.pdf', '카페 영수증.png'].includes(f.file_name));
    expect(moved).toHaveLength(3);
    expect(moved.every((f) => f.folder_id === null)).toBe(true);
  });
});

describe('mock adapter: message search', () => {
  it('finds messages in chats and 보관소, newest first, ignoring case', async () => {
    const { ports } = make();
    const chat = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await ports.chat.send({ conversationId: chat.id, text: 'Buy MILK' });
    const res = await ports.chat.search('milk');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value[0]).toMatchObject({ role: 'user', text: 'Buy MILK', conversationId: chat.id });
    const bank = await ports.chat.search('은행');
    expect(bank.ok && bank.value.map((h) => h.conversationId)).toEqual([notes.id]);
    const times = res.value.map((h) => Date.parse(h.createdAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('finds nothing for a blank or unknown keyword, and reveals at once', async () => {
    const { ports } = make();
    expect(await ports.chat.search('   ')).toEqual({ ok: true, value: [] });
    expect(await ports.chat.search('zzzzqqq')).toEqual({ ok: true, value: [] });
    const chat = ports.chat.conversations.getSnapshot()[0]!;
    expect(await ports.chat.revealMessage(chat.id, '2020-01-01T00:00:00.000Z')).toEqual({ ok: true, value: undefined });
  });
});

describe('mock adapter: notepad (메모장)', () => {
  const snap = (p: ReturnType<typeof make>['ports']) => p.notepad.state.getSnapshot();

  it('is seeded with a few Korean notes, newest first, and empty without the seed', () => {
    const { ports } = make();
    const { notes } = snap(ports);
    expect(notes).toHaveLength(3);
    expect(notes[0]!.head).toContain('장보기');
    expect(notes.map((n) => n.updatedAt)).toEqual([...notes.map((n) => n.updatedAt)].sort().reverse());
    expect(snap(make({ seed: false }).ports).notes).toEqual([]);
  });

  it('creates a note, reads it back whole and lists it first', async () => {
    const { ports } = make();
    const made = await ports.notepad.create('# 새 글\n\n본문');
    if (!made.ok) throw new Error('expected ok');
    expect(snap(ports).notes[0]!.id).toBe(made.value.id);
    const got = await ports.notepad.get(made.value.id);
    expect(got.ok && got.value?.content).toBe('# 새 글\n\n본문');
    expect((await ports.notepad.get('missing')).ok && true).toBe(true);
    expect(await ports.notepad.get('missing')).toEqual({ ok: true, value: null });
  });

  it('an update moves the note to the top with a newer updatedAt, even within one millisecond', async () => {
    const { ports } = make();
    const second = snap(ports).notes[1]!;
    const res = await ports.notepad.update(second.id, '바뀐 글');
    if (!res.ok) throw new Error('expected ok');
    expect(res.value.updatedAt > second.updatedAt).toBe(true);
    expect(snap(ports).notes[0]).toMatchObject({ id: second.id, head: '바뀐 글' });
  });

  it('keeps only the first 240 characters in the list row', async () => {
    const { ports } = make();
    const made = await ports.notepad.create('가'.repeat(1000));
    if (!made.ok) throw new Error('expected ok');
    expect(snap(ports).notes[0]!.head).toHaveLength(240);
    expect(made.value.content).toHaveLength(1000);
  });

  it('tells a deleted note and a too long text apart from other failures', async () => {
    const { ports } = make();
    const id = snap(ports).notes[0]!.id;
    expect((await ports.notepad.remove(id)).ok).toBe(true);
    expect(snap(ports).notes.some((n) => n.id === id)).toBe(false);
    expect(await ports.notepad.update(id, 'x')).toMatchObject({ ok: false, reason: 'gone' });
    const other = snap(ports).notes[0]!.id;
    expect(await ports.notepad.update(other, 'x'.repeat(200_001))).toMatchObject({ ok: false, reason: 'tooLong' });
    expect((await ports.notepad.get(other)).ok).toBe(true);
  });
});

describe('AI as an option', () => {
  it('is on by default', () => {
    const { ports } = createMockPorts({ latencyMs: 0 });
    expect(ports.core.state.getSnapshot()).toMatchObject({ aiEnabled: true, hasCore: true });
  });

  it('can be off, with this phone registered all the same', () => {
    const { ports, controls } = createMockPorts({ latencyMs: 0, ai: false });
    expect(ports.core.state.getSnapshot()).toMatchObject({ aiEnabled: false, hasCore: false, online: false });
    const devices = ports.devices.state.getSnapshot();
    expect(devices.thisDeviceId).not.toBeNull();
    expect(devices.registration).toBe('ready');
    expect(devices.devices.some((d) => d.is_core)).toBe(false);
    controls.setAiEnabled(true);
    expect(ports.core.state.getSnapshot()).toMatchObject({ aiEnabled: true, hasCore: true });
    expect(ports.devices.state.getSnapshot().devices.filter((d) => d.is_core)).toHaveLength(1);
    controls.setAiEnabled(false);
    expect(ports.core.state.getSnapshot().aiEnabled).toBe(false);
  });

  it('signs a device out, and turns AI off with the Core PC', async () => {
    const { ports } = createMockPorts({ latencyMs: 0, signedIn: true });
    const core = ports.devices.state.getSnapshot().devices.find((d) => d.is_core)!;
    expect((await ports.devices.signOutDevice(core.id)).ok).toBe(true);
    expect(ports.core.state.getSnapshot().aiEnabled).toBe(false);
    expect((await ports.devices.signOutDevice(ports.devices.state.getSnapshot().thisDeviceId!)).ok).toBe(true);
    expect(ports.auth.state.getSnapshot().status).toBe('signedOut');
  });

  it('reports storage use and no missing files', async () => {
    const { ports } = createMockPorts({ latencyMs: 0 });
    const files = ports.storage.state.getSnapshot().files;
    expect(ports.storage.state.getSnapshot().notFound).toEqual([]);
    expect(await ports.storage.usage()).toEqual({ ok: true, value: { usedBytes: files.reduce((n, f) => n + f.size, 0), quotaBytes: 1_073_741_824 } });
  });
});
