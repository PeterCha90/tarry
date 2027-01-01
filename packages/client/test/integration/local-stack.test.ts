import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPair, verifyJobSignature, type AgentJob, type Device } from '@tarry/shared';
import { deriveAiEnabled, TarryError } from '../../src/index.js';
import { adminClient, loadLocalEnv, newClient, uniqueEmail, waitUntil, type LocalEnv } from './env.js';

const env: LocalEnv | null = await loadLocalEnv();
if (!env) console.warn('[integration] local Supabase stack not reachable: skipping @tarry/client integration tests');

const PASSWORD = 'Tarry-test-pass-1';

describe.skipIf(!env)('@tarry/client against the local Supabase stack', () => {
  const e = env as LocalEnv;
  let admin: SupabaseClient;
  const created: string[] = [];
  const emailA = uniqueEmail('a');
  const emailB = uniqueEmail('b');
  let a: ReturnType<typeof newClient>; // user A, the PC (second session)
  let a2: ReturnType<typeof newClient>; // user A, the phone (first session)
  let b: ReturnType<typeof newClient>; // user B (RLS counterpart)
  let userA = '';
  let core: Device;
  let phone: Device;
  const aiEnabled = async (c: ReturnType<typeof newClient>) => deriveAiEnabled(await c.devices.list(), null);

  async function signUpAndIn(client: ReturnType<typeof newClient>, email: string): Promise<string> {
    const res = await client.auth.signUp(email, PASSWORD);
    expect(res.needsEmailConfirmation).toBe(true);
    const id = res.user!.id;
    created.push(id);
    await expect(client.auth.signInWithPassword(email, PASSWORD)).rejects.toBeInstanceOf(TarryError); // not confirmed yet
    const { error } = await admin.auth.admin.updateUserById(id, { email_confirm: true });
    expect(error).toBeNull();
    const session = await client.auth.signInWithPassword(email, PASSWORD);
    expect(session.user.id).toBe(id);
    return id;
  }

  beforeAll(async () => {
    admin = adminClient(e);
    a = newClient(e);
    a2 = newClient(e);
    b = newClient(e);
    userA = await signUpAndIn(a, emailA);
    await signUpAndIn(b, emailB);
  });

  afterAll(async () => {
    await Promise.all([a, a2, b].filter(Boolean).map((c) => c.dispose().catch(() => undefined)));
    for (const id of created) await admin?.auth.admin.deleteUser(id);
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('sign-up bootstraps profile, reminder defaults and the default agent profile', async () => {
    const profile = await a.profile.get();
    expect(profile).toMatchObject({ name: '태리', preset_id: 'dog-01' });
    expect((await a.reminders.getDefaults()).offsets_min).toEqual([120]);
    expect(await a.subscription.getStatus()).toMatchObject({ status: 'none', entitled: true, subscription: null });
  });

  it('email OTP sign-in works through the local inbox (mailpit)', async () => {
    const otp = newClient(e);
    await otp.auth.sendEmailOtp(emailA);
    const code = await waitUntil(async () => {
      const list = (await (await fetch(`${e.mailUrl}/api/v1/search?query=${encodeURIComponent(`to:${emailA}`)}`)).json()) as {
        messages?: { ID: string; Created: string }[];
      };
      const newest = list.messages?.sort((x, y) => y.Created.localeCompare(x.Created))[0];
      if (!newest) return null;
      const msg = (await (await fetch(`${e.mailUrl}/api/v1/message/${newest.ID}`)).json()) as { Text?: string };
      return /\b(\d{6})\b/.exec(msg.Text ?? '')?.[1] ?? null;
    }, 10_000, 500);
    const session = await otp.auth.verifyEmailOtp(emailA, code);
    expect(session.user.id).toBe(userA);
    await otp.auth.signOut();
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('a new account\'s phone registers itself after sign-in; AI is off without a Core', async () => {
    await a2.auth.signInWithPassword(emailA, PASSWORD);
    const first = await a2.devices.ensureRegistered({ type: 'mobile', name: 'Test iPhone', platform: 'ios' });
    phone = first.device;
    expect(first.created).toBe(true);
    expect(phone).toMatchObject({ type: 'mobile', is_core: false, user_id: userA });
    expect(a2.keys.record).toMatchObject({ deviceId: phone.id, publicKey: phone.public_key });
    // a second start of the app registers nothing new
    expect(await a2.devices.ensureRegistered({ type: 'mobile', name: 'Test iPhone', platform: 'ios' })).toMatchObject({ created: false, device: { id: phone.id } });
    expect(await aiEnabled(a2)).toBe(false);
    expect((await a2.devices.getCore()).state).toBe('none');
  });

  it('the PC registers in a second session and turns AI on: the phone sees it and can write a signed job', async () => {
    core = (await a.devices.ensureRegistered({ type: 'pc', name: 'Integration Mac', platform: 'macos' })).device;
    expect(core).toMatchObject({ type: 'pc', is_core: false, name: 'Integration Mac' });
    expect((await a.devices.getThisDevice())?.id).toBe(core.id);
    expect(await aiEnabled(a2)).toBe(false);

    await expect(a.devices.setCore(phone.id, true)).rejects.toMatchObject({ code: 'core_device_must_be_pc' });
    core = await a.devices.setCore(core.id, true);
    expect(core.is_core).toBe(true);
    expect(await aiEnabled(a2)).toBe(true);
    await a.devices.heartbeat();
    expect((await a.devices.getCore()).state).toBe('online');

    const conv = await a2.chat.createConversation('AI 켜기');
    const sent = await a2.chat.sendMessage({ conversationId: conv.id, text: '켜졌어?', engine: 'claude-code' });
    expect(sent.job).toMatchObject({ status: 'queued', requested_by_device_id: phone.id });
    const { id, message_id, kind, payload, signature } = sent.job!;
    expect(verifyJobSignature({ id, message_id: message_id as string, kind, payload }, signature as string, phone.public_key as string)).toBe(true);
    await a.chat.deleteConversation(conv.id);
  });

  it('turning AI off keeps the PC in the device list', async () => {
    await a.devices.setCore(core.id, false);
    expect(await aiEnabled(a2)).toBe(false);
    expect((await a2.devices.list()).map((d) => d.id).sort()).toEqual([core.id, phone.id].sort());
    // back on: the chat and memory tests below need a Core
    core = await a.devices.setCore(core.id, true);
    expect(await aiEnabled(a2)).toBe(true);
  });

  it('apps that still pair by code keep working against the same server (old flow, direct RPCs)', async () => {
    const pcKey = generateKeyPair();
    const pc = await b.supabase.rpc('register_device', { p_device_name: 'Old Mac', p_platform: 'macos', p_public_key: pcKey.publicKey, p_device_type: 'pc' });
    expect(pc.error).toBeNull();
    expect(pc.data).toMatchObject({ is_core: true, type: 'pc' });
    const bound = await b.supabase.rpc('bind_device_session', { p_device_id: (pc.data as Device).id });
    expect(bound.error).toBeNull();

    const pairing = await b.supabase.rpc('create_pairing_code', {});
    expect(pairing.error).toBeNull();
    const code = (pairing.data as { code: string }).code;
    expect(code).toMatch(/^\d{6}$/);

    const oldPhone = newClient(e);
    try {
      await oldPhone.auth.signInWithPassword(emailB, PASSWORD);
      const claimed = await oldPhone.supabase.rpc('claim_pairing_code', {
        p_code: code,
        p_device_name: 'Old iPhone',
        p_device_type: 'mobile',
        p_platform: 'ios',
        p_public_key: generateKeyPair().publicKey,
      });
      expect(claimed.error).toBeNull();
      expect(claimed.data).toMatchObject({ is_core: false, type: 'mobile' });
    } finally {
      await oldPhone.dispose();
    }
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('todo CRUD with categories, sorting, reminders and RLS', async () => {
    const cat = await a.todos.createCategory('업무');
    await expect(a.todos.createCategory('전체')).rejects.toMatchObject({ code: 'validation' });
    await expect(a.todos.createCategory('업무')).rejects.toBeDefined(); // unique per user
    const soon = new Date(Date.now() + 5 * 3_600_000).toISOString();
    const { todo, reminders } = await a.todos.create({ title: '보고서 쓰기', categoryId: cat.id, dueAt: soon });
    // the server attaches the default reminder when the todo is inserted; the client does not duplicate it
    expect(reminders?.all).toHaveLength(1);
    expect(reminders?.all[0]).toMatchObject({ offset_min: 120, is_default: true, target_id: todo.id });
    const later = await a.todos.create({ title: '나중에', dueAt: new Date(Date.now() + 90 * 3_600_000).toISOString() });
    const nodue = await a.todos.create({ title: '기한 없음' });

    // NOTI-9 against the real DB: due in 1 h => default (2 h) reminder skipped, no row created
    const urgent = await a.todos.create({ title: '급함', dueAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(urgent.reminders?.all).toEqual([]);
    expect(urgent.reminders?.confirmation).toMatch(/^(59분|1시간) (뒤 마감이에요)? ?/);
    expect(await a.reminders.list('todo', urgent.todo.id)).toEqual([]);

    const { selectTodos } = await import('../../src/todos.js');
    const all = await a.todos.list();
    expect(selectTodos(all, { sort: 'due' }).map((t) => t.title).slice(0, 3)).toEqual(['급함', '보고서 쓰기', '나중에']);
    expect(selectTodos(all, { category: cat.id }).map((t) => t.id)).toEqual([todo.id]);

    const done = await a.todos.setDone(todo.id, true);
    expect(done).toMatchObject({ done: true });
    expect(done.done_at).not.toBeNull();
    expect(selectTodos(await a.todos.list(), { hideDone: true }).some((t) => t.id === todo.id)).toBe(false);
    expect((await a.todos.update(nodue.todo.id, { title: '수정됨' })).title).toBe('수정됨');

    // RLS: user B sees nothing and cannot touch A's rows
    expect(await b.todos.list()).toEqual([]);
    expect(await b.todos.get(todo.id)).toBeNull();
    await expect(b.todos.setDone(todo.id, false)).rejects.toBeDefined();
    await expect(b.todos.create({ title: 'x', categoryId: cat.id })).rejects.toBeDefined(); // foreign category
    expect((await a.todos.get(todo.id))?.done).toBe(true);

    // reminder cap (client and DB trigger) and cleanup on delete
    const target = { type: 'todo' as const, id: later.todo.id, targetAt: later.todo.due_at as string };
    for (const off of [10, 30, 60, 1440]) await a.reminders.add(target, off);
    expect(await a.reminders.list('todo', later.todo.id)).toHaveLength(5); // default 120 + 4 added
    // a user-added reminder evicts a default one when the cap is full of defaults (server trigger)
    await a.reminders.add(target, 5);
    const afterEvict = await a.reminders.list('todo', later.todo.id);
    expect(afterEvict).toHaveLength(5);
    expect(afterEvict.some((r) => r.offset_min === 120)).toBe(false);
    // with 5 user-set reminders there is no room: client check and DB trigger agree
    await expect(a.reminders.add(target, 7)).rejects.toMatchObject({ code: 'reminder_limit_exceeded' });
    const direct = await a.supabase.from('reminders').insert({ user_id: userA, target_type: 'todo', target_id: later.todo.id, offset_min: 7 });
    expect(direct.error?.message).toContain('reminder_limit_exceeded');

    await a.todos.delete(later.todo.id);
    expect(await a.reminders.list('todo', later.todo.id)).toEqual([]);
    // the order of the categories is the user's: a later one can be moved to the front
    const home = await a.todos.createCategory('집');
    expect((await a.todos.listCategories()).map((c) => c.id)).toEqual([cat.id, home.id]);
    await a.todos.reorderCategories([home.id, cat.id]);
    expect((await a.todos.listCategories()).map((c) => c.id)).toEqual([home.id, cat.id]);
    await a.todos.deleteCategory(cat.id);
    expect((await a.todos.get(todo.id))?.category_id).toBeNull();
  });

  it('bookmarks: categories, search, move, merge, read state', async () => {
    const c1 = await a.bookmarks.createCategory('개발');
    const c2 = await a.bookmarks.createCategory('요리');
    const b1 = await a.bookmarks.create({ url: 'https://example.com/react', title: 'React 100% 가이드', categoryId: c1.id });
    const b2 = await a.bookmarks.create({ url: 'https://example.com/pasta', title: '파스타_레시피', categoryId: c2.id });
    expect((await a.bookmarks.list({ search: '100%' })).map((x) => x.id)).toEqual([b1.id]);
    expect((await a.bookmarks.list({ search: '파스타_' })).map((x) => x.id)).toEqual([b2.id]); // underscore is literal
    expect(await a.bookmarks.list({ search: '파%' })).toEqual([]); // % is literal, not a wildcard
    expect((await a.bookmarks.list({ category: c1.id })).map((x) => x.id)).toEqual([b1.id]);
    expect((await a.bookmarks.setRead(b1.id, true)).is_read).toBe(true);
    expect((await a.bookmarks.list({ unreadOnly: true })).map((x) => x.id)).toEqual([b2.id]);
    expect(await a.bookmarks.mergeCategories(c2.id, c1.id)).toBe(1);
    expect((await a.bookmarks.list({ category: c1.id })).length).toBe(2);
    expect((await a.bookmarks.listCategories()).map((c) => c.id)).toEqual([c1.id]);
    expect((await a.bookmarks.move(b1.id, null)).category_id).toBeNull();
    expect(await b.bookmarks.list()).toEqual([]);
  });

  it('calendar events CRUD, range overlap, default reminders and google status', async () => {
    const start = new Date(Date.now() + 26 * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    const { event, reminders } = await a.calendar.create({ title: '치과', startAt: start.toISOString(), endAt: end.toISOString(), location: '강남' });
    expect(reminders.all).toHaveLength(1);
    const inRange = await a.calendar.list({ from: new Date(start.getTime() - 60_000), to: new Date(start.getTime() + 60_000) });
    expect(inRange.map((x) => x.id)).toContain(event.id);
    expect(await a.calendar.list({ from: new Date(end.getTime() + 60_000), to: new Date(end.getTime() + 120_000) })).toEqual([]);
    expect((await a.calendar.update(event.id, { title: '치과 검진' })).title).toBe('치과 검진');
    expect(await a.calendar.googleStatus()).toEqual({ connected: false, account: null, canListCalendars: false });
    expect(await b.calendar.get(event.id)).toBeNull();
    await a.calendar.delete(event.id);
    expect(await a.calendar.get(event.id)).toBeNull();
    expect(await a.reminders.list('event', event.id)).toEqual([]);
  });

  it('agent profile: name, preset and avatar upload to the avatars bucket', async () => {
    expect((await a.profile.setName('코코')).name).toBe('코코');
    expect(await a.profile.setPreset('dog-05')).toMatchObject({ preset_id: 'dog-05', image_url: null });
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHrEQxwAAAABJRU5ErkJggg==', 'base64'));
    const withImage = await a.profile.uploadAvatar({ data: png, contentType: 'image/png' });
    expect(withImage.preset_id).toBeNull();
    expect(withImage.image_url).toContain(`/avatars/${userA}/`);
    const res = await fetch(withImage.image_url as string);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    expect((await a.profile.get()).image_url).toBe(withImage.image_url);
    // owner-folder policy: user B cannot write into A's folder
    const evil = await b.supabase.storage.from('avatars').upload(`${userA}/hack.png`, png, { contentType: 'image/png' });
    expect(evil.error).not.toBeNull();
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('보관소: get-or-create is race-safe, listed first, takes notes without a job, and cannot be deleted', async () => {
    const [n1, n2, n3] = await Promise.all([
      a.chat.getOrCreateNotesConversation(),
      a2.chat.getOrCreateNotesConversation(),
      a.chat.getOrCreateNotesConversation(),
    ]);
    expect(new Set([n1.id, n2.id, n3.id]).size).toBe(1);
    expect(n1).toMatchObject({ kind: 'notes', title: '보관소' });
    const { count } = await admin.from('conversations').select('*', { count: 'exact', head: true }).eq('user_id', userA).eq('kind', 'notes');
    expect(count).toBe(1);

    await a.chat.createConversation('나중에 만든 대화');
    expect((await a.chat.listConversations())[0]?.id).toBe(n1.id);

    const jobsBefore = (await admin.from('agent_jobs').select('id').eq('conversation_id', n1.id)).data ?? [];
    const sent = await a2.chat.sendMessage({ conversationId: n1.id, text: '장보기 목록', attachmentTransferIds: [crypto.randomUUID()] });
    expect(sent.job).toBeNull();
    expect(sent.message).toMatchObject({ role: 'user', status: 'complete', conversation_id: n1.id });
    expect(sent.message.attachment_transfer_ids).toHaveLength(1);
    const jobsAfter = (await admin.from('agent_jobs').select('id').eq('conversation_id', n1.id)).data ?? [];
    expect(jobsAfter).toHaveLength(jobsBefore.length);

    await expect(a.chat.deleteConversation(n1.id)).rejects.toBeInstanceOf(TarryError);
    // another user has an independent notes conversation
    const other = await b.chat.getOrCreateNotesConversation();
    expect(other.id).not.toBe(n1.id);
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('chat: signed job insert verifies with the registered public key after the jsonb round trip', async () => {
    const conv = await a.chat.createConversation('통합 테스트');
    const sent = await a2.chat.sendMessage({ conversationId: conv.id, text: '내일 3시 치과', engine: 'claude-code', attachmentTransferIds: ['00000000-0000-4000-8000-0000000000a1'] });
    expect(sent.job).toMatchObject({ status: 'queued', kind: 'chat', message_id: sent.message.id });

    // read the job back as the runtime would (jsonb may reorder keys) and verify against devices.public_key
    const { data: row } = await admin.from('agent_jobs').select('*').eq('id', sent.job!.id).single();
    const job = row as AgentJob;
    const { data: dev } = await admin.from('devices').select('public_key').eq('id', job.requested_by_device_id as string).single();
    expect(a2.keys.record?.deviceId).toBe(job.requested_by_device_id);
    expect(
      verifyJobSignature({ id: job.id, message_id: job.message_id as string, kind: job.kind, payload: job.payload }, job.signature as string, (dev as { public_key: string }).public_key),
    ).toBe(true);
    // tampering breaks it
    expect(
      verifyJobSignature({ id: job.id, message_id: job.message_id as string, kind: job.kind, payload: { ...(job.payload as object), prompt: 'rm -rf /' } }, job.signature as string, (dev as { public_key: string }).public_key),
    ).toBe(false);

    // all devices of the account see the same history (CHAT-1), other accounts do not
    const page = await a.chat.listMessages(conv.id);
    expect(page.messages.map((m) => m.content)).toEqual(['내일 3시 치과']);
    expect(await b.chat.listMessages(conv.id)).toMatchObject({ messages: [] });
    expect((await a.jobs.listRecent(conv.id)).map((j) => j.id)).toContain(job.id);
    expect((await a.jobs.listPending({ conversationId: conv.id })).length).toBe(1);

    // pagination
    for (let i = 0; i < 4; i++) await a.chat.sendMessage({ conversationId: conv.id, text: `m${i}` });
    const p1 = await a.chat.listMessages(conv.id, { limit: 3 });
    expect(p1.messages).toHaveLength(3);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await a.chat.listMessages(conv.id, { limit: 3, before: p1.nextCursor });
    expect(p2.messages).toHaveLength(2);
    expect(p2.nextCursor).toBeNull();

    // CHAT-8 deletes: date range then whole conversation
    expect(await a.chat.deleteMessagesBetween({ from: new Date(0), to: new Date(Date.now() - 86_400_000), conversationId: conv.id })).toBe(0);
    expect(await a.chat.deleteMessagesBetween({ from: new Date(0), to: new Date(Date.now() + 60_000), conversationId: conv.id })).toBe(5);
    await a.chat.deleteConversation(conv.id);
    expect((await a.chat.listConversations()).some((c) => c.id === conv.id)).toBe(false);
  });

  it('a signed-out phone can neither submit jobs nor register again', async () => {
    await a.devices.signOutDevice(phone.id);
    await expect(a2.chat.sendMessage({ conversationId: null, text: 'after sign out' })).rejects.toBeInstanceOf(TarryError);
    const err = await a2.devices.ensureRegistered({ type: 'mobile', name: 'Test iPhone', platform: 'ios' }).catch((x: unknown) => x);
    expect(err).toBeInstanceOf(TarryError);
    expect(['device_revoked', 'not_authenticated']).toContain((err as TarryError).code);
    expect((await a.devices.list()).map((d) => d.id)).toEqual([core.id]);
    expect((await a.devices.list({ includeRevoked: true })).length).toBe(2);
  });

  it('an expired subscription blocks AI requests but keeps history readable (SUB-4)', async () => {
    const sentBefore = await a.chat.listMessages(null);
    await admin.from('subscriptions').upsert({ user_id: userA, plan: 'pro', status: 'expired', store: 'web', expires_at: new Date(Date.now() - 1000).toISOString() });
    try {
      const status = await a.subscription.getStatus();
      expect(status).toMatchObject({ status: 'expired', entitled: false });
      await a.devices.heartbeat(); // the Core PC stays registered
      const before = (await a.chat.listMessages(null)).messages.length;
      await expect(a.chat.sendMessage({ conversationId: null, text: '구독 만료 후' })).rejects.toMatchObject({ code: 'subscription_expired' });
      expect((await a.chat.listMessages(null)).messages.length).toBe(before); // rolled back, no orphan message
      expect(sentBefore.messages.length).toBeLessThanOrEqual(before);
    } finally {
      await admin.from('subscriptions').delete().eq('user_id', userA);
    }
    expect((await a.subscription.getStatus()).status).toBe('none');
  });

  it('memory screen ops go through jobs and need the Core online (MEM-7)', async () => {
    // stale core => refuse without queueing
    await admin.from('devices').update({ last_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq('id', core.id);
    await expect(a.memory.list()).rejects.toMatchObject({ code: 'core_offline' });

    await a.devices.heartbeat();
    // emulate the runtime: pick up queued memory jobs, verify, answer
    const runtime = setInterval(async () => {
      const { data } = await admin.from('agent_jobs').select('*').eq('status', 'queued').eq('user_id', userA);
      for (const j of (data ?? []) as AgentJob[]) {
        const result = j.kind === 'memory_delete' ? { deleted: true } : { pages: [{ page_path: 'tarry/assistant/likes.md', title: '취향', snippet: '아침 회의 싫어함' }], cursor: null };
        await admin.from('agent_jobs').update({ status: 'done', result, finished_at: new Date().toISOString() }).eq('id', j.id);
      }
    }, 150);
    try {
      const list = await a.memory.list({ timeoutMs: 8000 });
      expect(list.pages).toEqual([expect.objectContaining({ pagePath: 'tarry/assistant/likes.md', title: '취향' })]);
      const found = await a.memory.search('회의', { timeoutMs: 8000 });
      expect(found).toHaveLength(1);
      await a.memory.delete('tarry/assistant/likes.md', { timeoutMs: 8000 });
    } finally {
      clearInterval(runtime);
    }
    const { data: jobs } = await admin.from('agent_jobs').select('kind,message_id,signature').eq('user_id', userA).in('kind', ['memory_list', 'memory_search', 'memory_delete']);
    expect((jobs ?? []).map((j) => j.kind).sort()).toEqual(['memory_delete', 'memory_list', 'memory_search']);
    expect((jobs ?? []).every((j) => j.message_id === null && typeof j.signature === 'string')).toBe(true);
  });

  it('queued jobs stay queued while the Core is offline and can be awaited with a timeout', async () => {
    const job = await a.chat.sendAgentAction({ conversationId: null, action: { action: 'agent.send', surfaceId: 's', context: {} } });
    await expect(a.jobs.await(job.id, { timeoutMs: 400, pollMs: 100 })).rejects.toMatchObject({ code: 'timeout' });
    await admin.from('agent_jobs').update({ status: 'failed', error: 'no engine' }).eq('id', job.id);
    await expect(a.jobs.await(job.id, { timeoutMs: 2000, pollMs: 100 })).rejects.toMatchObject({ code: 'job_failed', message: 'no engine' });
  });

  // ---------------------------------------------------------------------------------------------------------------
  it('realtime: receives AG-UI broadcasts on user:{uid} and builds the live run; DB changes invalidate', async () => {
    const changes: string[] = [];
    const off = a.realtime.addListener({ onDbChange: (c) => changes.push(`${c.table}:${c.eventType}`) });
    await a.realtime.start();
    await waitUntil(() => a.realtime.status === 'connected', 10_000);

    // the runtime broadcasts on the private channel (here: the same account through a second client)
    const sender = a2.supabase;
    await a2.auth.signInWithPassword(emailA, PASSWORD);
    await sender.realtime.setAuth();
    const ch = sender.channel(`user:${userA}`, { config: { private: true } });
    await new Promise<void>((resolve, reject) => {
      ch.subscribe((s) => {
        if (s === 'SUBSCRIBED') resolve();
        if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') reject(new Error(`sender channel ${s}`));
      });
    });
    const events = [
      { type: 'RUN_STARTED', threadId: 'conv-x', runId: 'run-1' },
      { type: 'TEXT_MESSAGE_START', messageId: 'am1', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'am1', delta: '안녕' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'am1', delta: '하세요' },
      { type: 'TEXT_MESSAGE_END', messageId: 'am1' },
      { type: 'RUN_FINISHED', threadId: 'conv-x', runId: 'run-1' },
    ];
    // send out of order on purpose: the client must reorder by seq
    for (const seq of [0, 1, 3, 2, 4, 5]) {
      const r = await ch.send({ type: 'broadcast', event: 'agui', payload: { runId: 'run-1', seq, event: events[seq] } });
      expect(r).toBe('ok');
    }
    const run = await waitUntil(async () => {
      await a.live.idle();
      const r = a.live.getRun('run-1');
      return r?.status === 'finished' ? r : null;
    }, 10_000);
    expect(run.text).toBe('안녕하세요');
    expect(run.threadId).toBe('conv-x');
    await sender.removeChannel(ch);

    // Postgres Changes
    const t = await a.todos.create({ title: 'realtime 확인' });
    await waitUntil(() => changes.includes('todos:INSERT'), 10_000);
    await a.todos.delete(t.todo.id);
    await waitUntil(() => changes.includes('todos:DELETE'), 10_000);
    off();
    await a.realtime.stop();
  });

  it('language: starts unset, persists to profiles.locale, syncs to the second device, rejects other values', async () => {
    expect((await admin.from('profiles').select('locale').eq('id', userA).single()).data?.locale).toBeNull();
    await a.profile.setLanguage('en');
    expect(a.language.get()).toBe('en');
    expect((await admin.from('profiles').select('locale').eq('id', userA).single()).data?.locale).toBe('en');
    expect(await a2.profile.getLanguage()).toBe('en');
    expect(a2.language.get()).toBe('en');
    expect((await a2.profile.get()).name).toBe('코코'); // renamed earlier: a custom name is shown as-is
    expect(await b.profile.getLanguage()).toBe(b.language.get()); // B untouched by A
    const bad = await a.supabase.from('profiles').update({ locale: 'ja' }).eq('id', userA);
    expect(bad.error).not.toBeNull();
    await a.profile.setLanguage('ko');
    expect((await admin.from('profiles').select('locale').eq('id', userA).single()).data?.locale).toBe('ko');
  });

  it('a user cannot join another user\'s private channel', async () => {
    await b.supabase.realtime.setAuth();
    const ch = b.supabase.channel(`user:${userA}`, { config: { private: true } });
    const status = await new Promise<string>((resolve) => {
      ch.subscribe((s) => {
        if (s !== 'SUBSCRIBED' && s !== 'CLOSED') resolve(s);
        if (s === 'SUBSCRIBED') resolve(s);
      });
      setTimeout(() => resolve('TIMEOUT'), 8000);
    });
    expect(status).not.toBe('SUBSCRIBED');
    await b.supabase.removeChannel(ch);
  });
});
