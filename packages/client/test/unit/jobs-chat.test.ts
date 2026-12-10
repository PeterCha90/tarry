import { describe, expect, it } from 'vitest';
import { canonicalJson, verifyJobSignature, type AgentJob } from '@tarry/shared';
import { createChatApi, likePattern, MESSAGE_SINCE_MAX, SEARCH_LIMIT } from '../../src/chat.js';
import { TarryError } from '../../src/errors.js';
import { createJobsApi } from '../../src/jobs.js';
import { fakeSupabase, makeCtx, memoryKeyStore, op, registeredKeyStore, type Call } from '../helpers/fake-supabase.js';

const echoInsert = (call: Call) => {
  const row = op(call, 'insert')?.[0] as Record<string, unknown> | undefined;
  return row ? { data: row } : undefined;
};

describe('jobs.submit', () => {
  it('signs the payload with the device key and inserts a queued job', async () => {
    const fake = fakeSupabase(echoInsert);
    const keyStore = registeredKeyStore('dev-9');
    const ctx = makeCtx(fake, { keyStore });
    const jobs = createJobsApi(ctx);
    const job = await jobs.submit({
      kind: 'chat',
      payload: { prompt: '내일 3시 치과', engine: 'claude-code' },
      conversationId: 'conv-1',
      messageId: 'msg-1',
      engine: 'claude-code',
    });
    const row = op(fake.calls[0] as Call, 'insert')?.[0] as Record<string, unknown>;
    expect(row).toMatchObject({
      user_id: 'user-1',
      message_id: 'msg-1',
      conversation_id: 'conv-1',
      requested_by_device_id: 'dev-9',
      kind: 'chat',
      status: 'queued',
    });
    // runtime-side verification with the stored (jsonb-reordered) payload
    const reordered = JSON.parse(canonicalJson(row.payload));
    expect(
      verifyJobSignature(
        { id: job.id, message_id: 'msg-1', kind: 'chat', payload: reordered },
        row.signature as string,
        keyStore.record!.publicKey,
      ),
    ).toBe(true);
  });

  it('signs non-message jobs with message_id "" and stores null', async () => {
    const fake = fakeSupabase(echoInsert);
    const keyStore = registeredKeyStore();
    const jobs = createJobsApi(makeCtx(fake, { keyStore }));
    const job = await jobs.submit({ kind: 'memory_list', payload: { limit: 10 } });
    const row = op(fake.calls[0] as Call, 'insert')?.[0] as Record<string, unknown>;
    expect(row.message_id).toBeNull();
    expect(
      verifyJobSignature(
        { id: job.id, message_id: '', kind: 'memory_list', payload: { limit: 10 } },
        row.signature as string,
        keyStore.record!.publicKey,
      ),
    ).toBe(true);
  });

  it('rejects invalid payloads before touching the network', async () => {
    const fake = fakeSupabase();
    const jobs = createJobsApi(makeCtx(fake));
    await expect(jobs.submit({ kind: 'memory_search', payload: { query: '' } })).rejects.toMatchObject({ code: 'validation' });
    expect(fake.calls).toHaveLength(0);
  });

  it('requires a device key and a registered device', async () => {
    const fake = fakeSupabase();
    await expect(
      createJobsApi(makeCtx(fake, { keyStore: memoryKeyStore(null) })).submit({ kind: 'memory_list', payload: {} }),
    ).rejects.toMatchObject({ code: 'no_device_key' });
    await expect(
      createJobsApi(makeCtx(fake, { keyStore: memoryKeyStore({ deviceId: null, secretKey: 'x', publicKey: 'y' }) })).submit({
        kind: 'memory_list',
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'device_not_registered' });
  });
});

describe('jobs.await', () => {
  const job = (status: string, extra: Partial<AgentJob> = {}) => ({ data: { id: 'j', status, ...extra } });

  it('polls until done', async () => {
    const seq = ['queued', 'running', 'done'];
    const fake = fakeSupabase(() => job(seq.shift() ?? 'done', { result: { ok: true } }));
    const jobs = createJobsApi(makeCtx(fake, { now: () => Date.now() }));
    const done = await jobs.await('j', { pollMs: 1, timeoutMs: 2000 });
    expect(done.status).toBe('done');
    expect(fake.calls).toHaveLength(3);
  });

  it('throws job_failed with the runtime error', async () => {
    const fake = fakeSupabase(() => job('failed', { error: 'boom' }));
    const jobs = createJobsApi(makeCtx(fake, { now: () => Date.now() }));
    await expect(jobs.await('j', { pollMs: 1 })).rejects.toMatchObject({ code: 'job_failed', message: 'boom' });
  });

  it('times out while the job stays queued (Core offline)', async () => {
    const fake = fakeSupabase(() => job('queued'));
    const jobs = createJobsApi(makeCtx(fake, { now: () => Date.now() }));
    await expect(jobs.await('j', { pollMs: 5, timeoutMs: 30 })).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('chat api', () => {
  it('sendMessage inserts the user message, then a job that points at it', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    const { message, job } = await chat.sendMessage({
      conversationId: 'conv-1',
      text: '  안녕  ',
      engine: 'codex',
      attachmentTransferIds: ['t1'],
    });
    expect(fake.calls.map((c) => c.name)).toEqual(['conversations', 'messages', 'agent_jobs']);
    expect(message).toMatchObject({ role: 'user', content: '안녕', conversation_id: 'conv-1', device_id: 'device-1', status: 'complete' });
    expect(job!.message_id).toBe(message.id);
    expect(job!.payload).toEqual({ prompt: '안녕', engine: 'codex', attachment_transfer_ids: ['t1'] });
  });

  it('sendMessage also keeps the file ids on the message row', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const { message } = await createChatApi(ctx, createJobsApi(ctx)).sendMessage({ conversationId: 'conv-1', text: 'hi', attachmentTransferIds: ['t1'] });
    expect(message.attachment_transfer_ids).toEqual(['t1']);
  });

  it('sendMessage with a reply puts the reference on the row and in the job payload', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const { message, job } = await createChatApi(ctx, createJobsApi(ctx)).sendMessage({ conversationId: 'conv-1', text: '이 부분이요', replyToMessageId: 'agent-msg-1' });
    expect(message).toMatchObject({ reply_to_id: 'agent-msg-1' });
    expect(job!.payload).toEqual({ prompt: '이 부분이요', reply_to_message_id: 'agent-msg-1' });
  });

  it('sendMessage without a reply never mentions the reply column or payload key', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const { message, job } = await createChatApi(ctx, createJobsApi(ctx)).sendMessage({ conversationId: 'conv-1', text: '안녕' });
    expect('reply_to_id' in message).toBe(false);
    expect('reply_to_message_id' in (job!.payload as object)).toBe(false);
  });

  it('sendNote ignores a reply', async () => {
    const fake = fakeSupabase((call) => (call.name === 'conversations' ? { data: { kind: 'notes' } } : echoInsert(call)));
    const ctx = makeCtx(fake);
    const { message } = await createChatApi(ctx, createJobsApi(ctx)).sendMessage({ conversationId: 'n1', text: '메모', replyToMessageId: 'x' });
    expect('reply_to_id' in message).toBe(false);
  });

  it('rolls the message back when the job insert fails', async () => {
    const fake = fakeSupabase((call) => {
      if (call.name === 'agent_jobs') return { error: { message: 'new row violates row-level security policy: device_not_active' } };
      return echoInsert(call);
    });
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    await expect(chat.sendMessage({ conversationId: null, text: 'hi' })).rejects.toBeInstanceOf(TarryError);
    const last = fake.calls[fake.calls.length - 1] as Call;
    expect(last.name).toBe('messages');
    expect(op(last, 'delete')).toBeDefined();
  });

  it('rejects empty messages and unregistered devices', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    await expect(chat.sendMessage({ conversationId: null, text: '   ' })).rejects.toMatchObject({ code: 'validation' });
    const ctx2 = makeCtx(fake, { keyStore: memoryKeyStore(null) });
    await expect(createChatApi(ctx2, createJobsApi(ctx2)).sendMessage({ conversationId: null, text: 'x' })).rejects.toMatchObject({
      code: 'device_not_registered',
    });
  });

  it('listMessages pages newest-first and returns oldest-first with a cursor', async () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `m${n - i}`, created_at: `2026-12-05T10:${String(n - i).padStart(2, '0')}:00Z` }));
    const fake = fakeSupabase(() => ({ data: rows(4) })); // limit 3 -> 4 rows => has more
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    const page = await chat.listMessages('conv-1', { limit: 3 });
    expect(page.messages.map((m) => m.id)).toEqual(['m2', 'm3', 'm4']);
    expect(page.nextCursor).toBe('2026-12-05T10:02:00Z');
    const call = fake.calls[0] as Call;
    expect(op(call, 'eq')).toEqual(['conversation_id', 'conv-1']);
    expect(op(call, 'limit')).toEqual([4]);
    await chat.listMessages('conv-1', { limit: 3, before: page.nextCursor });
    expect(op(fake.calls[1] as Call, 'lt')).toEqual(['created_at', '2026-12-05T10:02:00Z']);
  });

  it('listMessages with since asks for everything from that moment, up to the larger cap', async () => {
    const fake = fakeSupabase(() => ({ data: [{ id: 'b', created_at: '2026-12-05T11:00:00Z' }, { id: 'a', created_at: '2026-12-05T10:00:00Z' }] }));
    const ctx = makeCtx(fake);
    const page = await createChatApi(ctx, createJobsApi(ctx)).listMessages('conv-1', { since: '2026-12-05T10:00:00Z' });
    expect(page.messages.map((m) => m.id)).toEqual(['a', 'b']);
    const call = fake.calls[0] as Call;
    expect(op(call, 'gte')).toEqual(['created_at', '2026-12-05T10:00:00Z']);
    expect(op(call, 'limit')).toEqual([MESSAGE_SINCE_MAX + 1]);
  });

  it('searchMessages looks for the keyword anywhere, newest first, with wildcards escaped', async () => {
    const fake = fakeSupabase(() => ({ data: [{ id: 'm1', content: '50% 할인_쿠폰' }] }));
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    const hits = await chat.searchMessages('  50%_\\ ');
    expect(hits.map((m) => m.id)).toEqual(['m1']);
    const call = fake.calls[0] as Call;
    expect(call.name).toBe('messages');
    expect(op(call, 'ilike')).toEqual(['content', '%50\\%\\_\\\\%']);
    expect(op(call, 'order')).toEqual(['created_at', { ascending: false }]);
    expect(op(call, 'limit')).toEqual([SEARCH_LIMIT]);
    expect(likePattern('회의')).toBe('%회의%');
  });

  it('searchMessages with a blank keyword does not ask the server', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    const ctx = makeCtx(fake);
    expect(await createChatApi(ctx, createJobsApi(ctx)).searchMessages('   ')).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it('listMessages without more rows has no cursor; null conversation uses is(null)', async () => {
    const fake = fakeSupabase(() => ({ data: [{ id: 'a', created_at: '2026-12-05T10:00:00Z' }] }));
    const ctx = makeCtx(fake);
    const page = await createChatApi(ctx, createJobsApi(ctx)).listMessages(null);
    expect(page.nextCursor).toBeNull();
    expect(op(fake.calls[0] as Call, 'is')).toEqual(['conversation_id', null]);
  });

  it('delete by conversation and by date range use the RPCs (CHAT-8)', async () => {
    const fake = fakeSupabase((c) => (c.name === 'delete_messages_between' ? { data: 7 } : { data: null }));
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    await chat.deleteConversation('c1');
    expect(op(fake.calls[0] as Call, 'args')).toEqual([{ p_conversation_id: 'c1' }]);
    const n = await chat.deleteMessagesBetween({ from: new Date('2026-12-01T00:00:00Z'), to: '2026-12-02T00:00:00.000Z' });
    expect(n).toBe(7);
    expect(op(fake.calls[1] as Call, 'args')).toEqual([{ p_from: '2026-12-01T00:00:00.000Z', p_to: '2026-12-02T00:00:00.000Z' }]);
    await chat.deleteMessagesBetween({ from: 'a', to: 'b', conversationId: 'c1' });
    expect((op(fake.calls[2] as Call, 'args')?.[0] as Record<string, unknown>).p_conversation_id).toBe('c1');
  });

  it('sendAgentAction and requestEngineSwitch create unsigned-message jobs', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    const a = await chat.sendAgentAction({
      conversationId: 'c1',
      action: { action: 'confirm.approve', surfaceId: 's1', context: { id: 1 } },
    });
    expect(a.kind).toBe('chat');
    expect(a.message_id).toBeNull();
    expect(a.payload).toEqual({ action: { action: 'confirm.approve', surfaceId: 's1', context: { id: 1 } } });
    const h = await chat.requestEngineSwitch({ conversationId: 'c1', from: 'claude-code', to: 'codex' });
    expect(h).toMatchObject({ kind: 'handoff', engine: 'codex', payload: { from_engine: 'claude-code', to_engine: 'codex' } });
    await expect(chat.requestEngineSwitch({ conversationId: 'c1', from: 'codex', to: 'codex' })).rejects.toMatchObject({
      code: 'validation',
    });
  });
});

describe('보관소 (notes conversation)', () => {
  const conv = (kind: 'chat' | 'notes', id = kind === 'notes' ? 'n1' : 'c1') => ({ id, kind, title: null, updated_at: '2026-12-05T10:00:00Z' });

  it('listConversations puts the notes conversation first', async () => {
    const fake = fakeSupabase(() => ({ data: [conv('chat', 'c2'), conv('chat', 'c1'), conv('notes')] }));
    const ctx = makeCtx(fake);
    const list = await createChatApi(ctx, createJobsApi(ctx)).listConversations();
    expect(list.map((c) => c.id)).toEqual(['n1', 'c2', 'c1']);
  });

  it('getOrCreateNotesConversation returns the existing one without inserting', async () => {
    const fake = fakeSupabase(() => ({ data: conv('notes') }));
    const ctx = makeCtx(fake);
    const c = await createChatApi(ctx, createJobsApi(ctx)).getOrCreateNotesConversation();
    expect(c.id).toBe('n1');
    expect(fake.calls).toHaveLength(1);
    expect(op(fake.calls[0] as Call, 'eq')).toEqual(['kind', 'notes']);
  });

  it('getOrCreateNotesConversation creates it when missing', async () => {
    const fake = fakeSupabase((call) => (op(call, 'insert') ? echoInsert(call) : { data: null }));
    const ctx = makeCtx(fake);
    const c = await createChatApi(ctx, createJobsApi(ctx)).getOrCreateNotesConversation();
    expect(c).toMatchObject({ user_id: 'user-1', kind: 'notes', title: '보관소' });
  });

  it('getOrCreateNotesConversation re-reads the winner when the unique index rejects the insert (race)', async () => {
    let reads = 0;
    const fake = fakeSupabase((call) => {
      if (op(call, 'insert')) return { error: { message: 'duplicate key value violates unique constraint "conversations_one_notes_per_user"', code: '23505' } };
      return reads++ === 0 ? { data: null } : { data: conv('notes', 'winner') };
    });
    const ctx = makeCtx(fake);
    const c = await createChatApi(ctx, createJobsApi(ctx)).getOrCreateNotesConversation();
    expect(c.id).toBe('winner');
  });

  it('getOrCreateNotesConversation surfaces other insert errors', async () => {
    const fake = fakeSupabase((call) => (op(call, 'insert') ? { error: { message: 'boom', code: '42501' } } : { data: null }));
    const ctx = makeCtx(fake);
    await expect(createChatApi(ctx, createJobsApi(ctx)).getOrCreateNotesConversation()).rejects.toBeInstanceOf(TarryError);
  });

  it('sendMessage into a notes conversation stores the message with its files and submits no job', async () => {
    const fake = fakeSupabase((call) => (call.name === 'conversations' ? { data: { kind: 'notes' } } : echoInsert(call)));
    const ctx = makeCtx(fake);
    const { message, job } = await createChatApi(ctx, createJobsApi(ctx)).sendMessage({
      conversationId: 'n1',
      text: ' 메모 ',
      engine: 'codex',
      attachmentTransferIds: ['t1'],
    });
    expect(fake.calls.map((c) => c.name)).toEqual(['conversations', 'messages']);
    expect(message).toMatchObject({
      role: 'user',
      status: 'complete',
      content: '메모',
      conversation_id: 'n1',
      engine: null,
      attachment_transfer_ids: ['t1'],
    });
    expect(job).toBeNull();
  });

  it('sendNote inserts directly and rejects empty notes', async () => {
    const fake = fakeSupabase(echoInsert);
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    await expect(chat.sendNote({ conversationId: 'n1', text: '  ' })).rejects.toMatchObject({ code: 'validation' });
    const r = await chat.sendNote({ conversationId: 'n1', text: '', attachmentTransferIds: ['t1', 't2'] });
    expect(fake.calls.map((c) => c.name)).toEqual(['messages']);
    expect(r.message.attachment_transfer_ids).toEqual(['t1', 't2']);
    expect(r.job).toBeNull();
  });

  it('removeAttachment drops one file from a note and deletes a note left empty', async () => {
    const rows: Record<string, { id: string; content: string; attachment_transfer_ids: string[] }> = {
      m1: { id: 'm1', content: '메모', attachment_transfer_ids: ['t1', 't2'] },
      m2: { id: 'm2', content: '', attachment_transfer_ids: ['t3'] },
    };
    const fake = fakeSupabase((c) => {
      const id = c.ops.find((o) => o.m === 'eq' && o.a[0] === 'id')?.a[1] as string;
      const patch = op(c, 'update')?.[0] as object | undefined;
      if (patch) return { data: { ...rows[id], ...patch } };
      if (op(c, 'delete')) return { data: null };
      return { data: rows[id] };
    });
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));

    const kept = await chat.removeAttachment('m1', 't1');
    expect(op(fake.calls[1] as Call, 'update')?.[0]).toEqual({ attachment_transfer_ids: ['t2'] });
    expect(kept?.attachment_transfer_ids).toEqual(['t2']);

    expect(await chat.removeAttachment('m2', 't3')).toBeNull();
    expect(op(fake.calls[3] as Call, 'delete')).toBeTruthy();
  });

  it('editMessage updates only the text of the user\'s own message and rejects empty text', async () => {
    const fake = fakeSupabase(() => ({ data: { id: 'm1', role: 'user', content: '고친 문장', edited_at: '2026-12-07T09:00:00Z' } }));
    const ctx = makeCtx(fake);
    const chat = createChatApi(ctx, createJobsApi(ctx));
    await expect(chat.editMessage('m1', '   ')).rejects.toMatchObject({ code: 'validation' });
    expect(fake.calls).toHaveLength(0);
    const m = await chat.editMessage('m1', '  고친 문장 ');
    const call = fake.calls[0] as Call;
    expect(call.name).toBe('messages');
    expect(op(call, 'update')?.[0]).toEqual({ content: '고친 문장' });
    expect(call.ops.filter((o) => o.m === 'eq').map((o) => o.a)).toEqual([['id', 'm1'], ['role', 'user']]);
    expect(m.edited_at).toBe('2026-12-07T09:00:00Z');
  });

  it('deleteMessage deletes the row of the user\'s own message only', async () => {
    const fake = fakeSupabase(() => ({ data: null }));
    const ctx = makeCtx(fake);
    await createChatApi(ctx, createJobsApi(ctx)).deleteMessage('m1');
    const call = fake.calls[0] as Call;
    expect(call.name).toBe('messages');
    expect(op(call, 'delete')).toBeTruthy();
    expect(call.ops.filter((o) => o.m === 'eq').map((o) => o.a)).toEqual([['id', 'm1'], ['role', 'user']]);
  });
});
