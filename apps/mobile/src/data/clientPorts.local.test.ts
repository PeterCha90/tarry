/** @jest-environment node */
/**
 * Integration test of the `@tarry/client` backed ports against the LOCAL Supabase stack.
 * Runs only when `TARRY_TEST_SERVICE_ROLE_KEY` and `TARRY_TEST_ANON_KEY` are set (and the stack answers):
 *
 *   eval "$(supabase status -o env | sed 's/^/export /')"
 *   TARRY_TEST_ANON_KEY=$ANON_KEY TARRY_TEST_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY pnpm --filter @tarry/mobile test clientPorts.local
 *
 * It creates a throw-away confirmed user per run (admin API) and deletes it afterwards.
 */
import { createClient } from '@supabase/supabase-js';
import { createTarryClient, type DeviceKeyRecord, type TarryClient } from '@tarry/client';
import { createTarryQueryClient } from '@tarry/client/react';
import { verifyJobSignature } from '@tarry/shared';
import { createClientPorts } from './clientPorts';

// undici reports resource timing through `performance`, which the React Native jest preset replaces
(globalThis.performance as unknown as { markResourceTiming?: () => void }).markResourceTiming ??= () => undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetch: nodeFetch } = require('undici') as typeof import('undici');
import type { TarryPorts } from './ports';

const URL_ = process.env.TARRY_TEST_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON = process.env.TARRY_TEST_ANON_KEY ?? '';
const SERVICE = process.env.TARRY_TEST_SERVICE_ROLE_KEY ?? '';
const enabled = ANON !== '' && SERVICE !== '';
const suite = enabled ? describe : describe.skip;

const email = `ports-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
const password = 'ports-test-pass-1';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

async function until<T>(read: () => T | undefined | false, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = read();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

suite('client backed ports (local stack)', () => {
  let client: TarryClient;
  let ports: TarryPorts;
  let userId = '';
  let key: DeviceKeyRecord | null = null;
  const realFetch = nodeFetch as unknown as typeof fetch; // the React Native jest preset replaces the global fetch
  const admin = enabled ? createClient(URL_, SERVICE, { auth: { persistSession: false }, global: { fetch: realFetch } }) : (null as never);
  const unsubs: (() => void)[] = [];

  beforeAll(async () => {
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    client = createTarryClient({
      supabaseUrl: URL_,
      anonKey: ANON,
      storage: memoryStorage(),
      keyStore: {
        getDeviceKey: async () => key,
        setDeviceKey: async (r) => void (key = r),
      },
      relayUrl: '',
      fetch: realFetch,
    });
    ports = createClientPorts({ client, queryClient: createTarryQueryClient() });
  });

  afterAll(async () => {
    unsubs.forEach((u) => u());
    await client?.dispose();
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it('rejects a wrong password with a Korean message and signs in with the right one', async () => {
    const bad = await ports.auth.signInWithPassword(email, 'not-the-password');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/[가-힣]/);
    const good = await ports.auth.signInWithPassword(email, password);
    expect(good.ok).toBe(true);
    await until(() => ports.auth.state.getSnapshot().status === 'signedIn');
    expect(ports.auth.state.getSnapshot().session).toEqual({ userId, email });
  });

  it('starts without a Core: unpaired phone, no Core PC', async () => {
    unsubs.push(ports.devices.state.subscribe(() => undefined), ports.core.state.subscribe(() => undefined));
    const devices = await until(() => !ports.devices.state.getSnapshot().loading && ports.devices.state.getSnapshot());
    expect(devices.thisDeviceId).toBeNull();
    expect(ports.core.state.getSnapshot().hasCore).toBe(false);
  });

  it('todos: create with a due date (server default reminders), toggle, delete', async () => {
    unsubs.push(ports.todos.state.subscribe(() => undefined), ports.reminders.state.subscribe(() => undefined));
    const due = new Date(Date.now() + 26 * 3_600_000).toISOString();
    const res = await ports.todos.createTodo({ title: '보고서 쓰기', categoryId: null, dueAt: due });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.plan).not.toBeNull();
    const id = res.value.todo.id;
    await until(() => ports.todos.state.getSnapshot().todos.some((t) => t.id === id));
    await until(() => (ports.reminders.state.getSnapshot().byTarget[`todo:${id}`]?.length ?? 0) > 0);
    expect((await ports.todos.setDone(id, true)).ok).toBe(true);
    await until(() => ports.todos.state.getSnapshot().todos.find((t) => t.id === id)?.done === true);
    const upd = await ports.todos.updateTodo(id, { reminderOffsetsMin: [30, 60] });
    expect(upd).toEqual({ ok: true, value: expect.anything() });
    await until(() => ports.reminders.state.getSnapshot().byTarget[`todo:${id}`]?.join() === '60,30');
    expect((await ports.todos.deleteTodo(id)).ok).toBe(true);
    await until(() => !ports.todos.state.getSnapshot().todos.some((t) => t.id === id));
  });

  it('bookmarks: add, mark read, remove', async () => {
    unsubs.push(ports.bookmarks.state.subscribe(() => undefined));
    expect((await ports.bookmarks.add('ftp://nope')).ok).toBe(false);
    const res = await ports.bookmarks.add('https://react.dev/blog');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    await until(() => ports.bookmarks.state.getSnapshot().bookmarks.some((b) => b.id === res.value.id));
    expect((await ports.bookmarks.setRead(res.value.id, true)).ok).toBe(true);
    await until(() => ports.bookmarks.state.getSnapshot().bookmarks.find((b) => b.id === res.value.id)?.is_read === true);
    expect((await ports.bookmarks.remove(res.value.id)).ok).toBe(true);
  });

  it('chat: ensureConversation is idempotent, a sent message is signed and shows as queued while the Core is away', async () => {
    unsubs.push(ports.chat.conversations.subscribe(() => undefined));
    const [a, b] = await Promise.all([ports.chat.ensureConversation(), ports.chat.ensureConversation()]);
    expect(a.id).toBe(b.id);
    expect((await ports.chat.ensureConversation()).id).toBe(a.id);

    // this test client acts as a registered device so that it can sign jobs
    const { device } = await client.devices.ensureRegistered({ type: 'pc', name: 'Test Mac', platform: 'macos' });
    expect(key?.deviceId).toBe(device.id);
    expect((await client.devices.setCore(device.id, true)).is_core).toBe(true);

    const store = ports.chat.messages(a.id);
    unsubs.push(store.subscribe(() => undefined));
    const sent = await ports.chat.send({ conversationId: a.id, text: '내일 오후 3시에 치과 일정 잡아줘' });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    const mine = await until(() => store.getSnapshot().find((m) => m.id === sent.value.messageId && m.delivery === 'queued'));
    expect(mine.content).toBe('내일 오후 3시에 치과 일정 잡아줘');
    expect(mine.role).toBe('user');

    const { data: jobs } = await admin.from('agent_jobs').select('*').eq('message_id', sent.value.messageId);
    expect(jobs).toHaveLength(1);
    const job = jobs?.[0];
    expect(job?.status).toBe('queued');
    expect(verifyJobSignature({ id: job?.id, message_id: job?.message_id ?? '', kind: job?.kind, payload: job?.payload }, job?.signature ?? '', key?.publicKey ?? '')).toBe(true);

    expect((await ports.chat.send({ conversationId: a.id, text: '   ' })).ok).toBe(false);
    expect((await ports.chat.deleteConversation(a.id)).ok).toBe(true);
  });

  it('보관소: listed first, ensureConversation skips it, notes are stored without a job and it cannot be deleted', async () => {
    const conversations = await until(() => {
      const l = ports.chat.conversations.getSnapshot();
      return l.some((c) => c.kind === 'notes') ? l : null;
    }) as ReturnType<typeof ports.chat.conversations.getSnapshot>;
    expect(conversations[0]?.kind).toBe('notes');
    const notes = conversations[0]!;
    expect((await ports.chat.ensureConversation()).kind).toBe('chat');
    expect(conversations.filter((c) => c.kind === 'notes')).toHaveLength(1);

    const sent = await ports.chat.send({ conversationId: notes.id, text: '메모 하나' });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    const { data: jobs } = await admin.from('agent_jobs').select('id').eq('message_id', sent.value.messageId);
    expect(jobs).toHaveLength(0);
    const store = ports.chat.messages(notes.id);
    unsubs.push(store.subscribe(() => undefined));
    const mine = await until(() => store.getSnapshot().find((m) => m.id === sent.value.messageId));
    expect(mine).toMatchObject({ role: 'user', content: '메모 하나' });
    expect((await ports.chat.deleteConversation(notes.id)).ok).toBe(false);
  });

  it('memory: reports offline instead of queueing jobs while the Core is away', async () => {
    await ports.memory.load('치과');
    expect(ports.memory.state.getSnapshot().status).toBe('offline');
  });

  it('profile and agent: rename, pick a preset', async () => {
    unsubs.push(ports.profile.state.subscribe(() => undefined));
    expect((await ports.profile.updateAgent({ name: '몽이', presetId: 'dog-03' })).ok).toBe(true);
    await until(() => ports.profile.state.getSnapshot().agent.name === '몽이' && ports.profile.state.getSnapshot().agent.preset_id === 'dog-03');
  });

  it('signs out', async () => {
    await ports.auth.signOut();
    expect(ports.auth.state.getSnapshot().status).toBe('signedOut');
  });
});
