import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateKeyPair, signJob, type KeyPair } from '@tarry/shared';
import { eraseSealedContext, JobFailure, JobQueue, type VerifiedJob } from '../src/jobs/queue.js';
import { verifyJob, type JobRow } from '../src/jobs/verify.js';
import { nullLogger } from '../src/log.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { DEVICE, USER } from './helpers/tool-context.js';

const OTHER_USER = '99999999-9999-4999-8999-999999999999';
const keys = generateKeyPair();
const otherKeys = generateKeyPair();

function dbWithDevice(over: Record<string, unknown> = {}) {
  return new FakeSupabase().seed('devices', [{ id: DEVICE, user_id: USER, public_key: keys.publicKey, revoked_at: null, is_core: true, ...over }]);
}

function signedJob(db: FakeSupabase, o: { kind?: string; payload?: unknown; k?: KeyPair; created?: string; user?: string; device?: string | null; messageId?: string | null; signature?: string | null; id?: string } = {}): JobRow {
  const id = o.id ?? randomUUID();
  const kind = o.kind ?? 'chat';
  const payload = o.payload ?? { prompt: '안녕' };
  const message_id = o.messageId === undefined ? randomUUID() : o.messageId;
  const sig = o.signature === undefined ? signJob({ id, message_id: message_id ?? '', kind, payload }, (o.k ?? keys).secretKey) : o.signature;
  const row = {
    id,
    user_id: o.user ?? USER,
    message_id,
    conversation_id: null,
    requested_by_device_id: o.device === undefined ? DEVICE : o.device,
    engine: null,
    status: 'queued',
    kind,
    payload,
    result: null,
    error: null,
    signature: sig,
    created_at: o.created ?? new Date().toISOString(),
    started_at: null,
    finished_at: null,
  } as JobRow;
  db.seed('agent_jobs', [row]);
  return row;
}

describe('verifyJob (PRD 7.1)', () => {
  it('accepts a correctly signed job from an active device of the same user', async () => {
    const db = dbWithDevice();
    const job = signedJob(db);
    const r = await verifyJob(job, db.asSb(), USER);
    expect(r).toMatchObject({ ok: true, kind: 'chat', deviceId: DEVICE });
  });

  it('is not fooled by jsonb key reordering (canonical payload hash)', async () => {
    const db = dbWithDevice();
    const payload = { prompt: 'hi', engine: 'ollama', action: { action: 'agent.send', surfaceId: 's', context: { b: 1, a: 2 } } };
    const job = signedJob(db, { payload });
    // what Postgres jsonb hands back: same data, different key order
    const reordered = { action: { context: { a: 2, b: 1 }, surfaceId: 's', action: 'agent.send' }, engine: 'ollama', prompt: 'hi' };
    expect((await verifyJob({ ...job, payload: reordered }, db.asSb(), USER)).ok).toBe(true);
  });

  it('signs null message ids as the empty string', async () => {
    const db = dbWithDevice();
    const job = signedJob(db, { kind: 'memory_list', payload: {}, messageId: null });
    expect((await verifyJob(job, db.asSb(), USER)).ok).toBe(true);
  });

  const cases: Array<[string, (db: FakeSupabase) => JobRow | Promise<JobRow>, string]> = [
    ['tampered payload', (db) => ({ ...signedJob(db), payload: { prompt: 'rm -rf /' } }), 'bad_signature'],
    ['tampered kind', (db) => ({ ...signedJob(db), kind: 'memory_delete', payload: { page_path: 'x' } }), 'bad_signature'],
    ['signed with a different key', (db) => signedJob(db, { k: otherKeys }), 'bad_signature'],
    ['garbage signature', (db) => signedJob(db, { signature: 'AAAA' }), 'bad_signature'],
    ['no signature', (db) => signedJob(db, { signature: null }), 'unsigned'],
    ['no requesting device', (db) => signedJob(db, { device: null }), 'unsigned'],
    ['unknown device', (db) => signedJob(db, { device: randomUUID() }), 'unknown_device'],
    ['job of another user', (db) => signedJob(db, { user: OTHER_USER }), 'wrong_user'],
    ['unknown kind', (db) => signedJob(db, { kind: 'shell', payload: {} }), 'bad_kind'],
    ['invalid payload for kind', (db) => signedJob(db, { kind: 'memory_search', payload: { query: '' } }), 'bad_payload'],
  ];
  it.each(cases)('rejects: %s', async (_n, make, code) => {
    const db = dbWithDevice();
    const r = await verifyJob(await make(db), db.asSb(), USER);
    expect(r).toMatchObject({ ok: false, code });
  });

  it('rejects jobs signed by a revoked device, even with a valid signature', async () => {
    const db = dbWithDevice({ revoked_at: '2026-12-01T00:00:00Z' });
    expect(await verifyJob(signedJob(db), db.asSb(), USER)).toMatchObject({ ok: false, code: 'device_revoked' });
  });

  it('rejects a device that belongs to a different user', async () => {
    const db = dbWithDevice({ user_id: OTHER_USER });
    expect(await verifyJob(signedJob(db), db.asSb(), USER)).toMatchObject({ ok: false, code: 'device_user_mismatch' });
  });

  it('rejects a device without a public key', async () => {
    const db = dbWithDevice({ public_key: null });
    expect(await verifyJob(signedJob(db), db.asSb(), USER)).toMatchObject({ ok: false, code: 'no_public_key' });
  });

  it('reads the device row fresh each time (revocation applies immediately)', async () => {
    const db = dbWithDevice();
    const job = signedJob(db);
    expect((await verifyJob(job, db.asSb(), USER)).ok).toBe(true);
    db.tables.devices![0]!.revoked_at = '2026-12-05T00:00:00Z';
    expect(await verifyJob(job, db.asSb(), USER)).toMatchObject({ ok: false, code: 'device_revoked' });
  });
});

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for condition');
    await tick(5);
  }
}
const status = (db: FakeSupabase, id: string) => db.tables.agent_jobs!.find((j) => j.id === id)!;

describe('JobQueue', () => {
  it('drains the offline backlog FIFO and records status transitions', async () => {
    const db = dbWithDevice();
    const t = (n: number) => new Date(Date.UTC(2026, 11, 5, 0, 0, n)).toISOString();
    // inserted out of order, must run by created_at
    const c = signedJob(db, { created: t(3), payload: { prompt: 'c' } });
    const a = signedJob(db, { created: t(1), payload: { prompt: 'a' } });
    const b = signedJob(db, { created: t(2), payload: { prompt: 'b' } });
    const order: string[] = [];
    const lengths: number[] = [];
    const q = new JobQueue({
      sb: db.asSb(),
      userId: USER,
      log: nullLogger,
      onQueueLength: (n) => lengths.push(n),
      handle: async (v) => {
        order.push((v.payload as { prompt: string }).prompt);
        expect(status(db, v.job.id).status).toBe('running'); // claimed before running
        expect(status(db, v.job.id).started_at).toBeTruthy();
        return { result: { ok: v.job.id } };
      },
    });
    await q.start();
    await waitFor(() => order.length === 3);
    await q.stop();
    expect(order).toEqual(['a', 'b', 'c']);
    for (const j of [a, b, c]) expect(status(db, j.id)).toMatchObject({ status: 'done', result: { ok: j.id }, error: null });
    expect(status(db, a.id).finished_at).toBeTruthy();
    expect(Math.max(...lengths)).toBe(2); // waiting jobs (the running one is not counted)
    expect(lengths.at(-1)).toBe(0);
  });

  it('rejects unverifiable jobs without running them and marks them failed', async () => {
    const db = dbWithDevice();
    const bad = signedJob(db, { signature: 'AAAA', payload: { prompt: 'evil' } });
    const good = signedJob(db, { payload: { prompt: 'fine' } });
    const ran: string[] = [];
    const q = new JobQueue({ sb: db.asSb(), userId: USER, log: nullLogger, handle: async (v) => (ran.push(v.job.id), {}) });
    await q.start();
    await waitFor(() => status(db, good.id).status === 'done');
    await q.stop();
    expect(ran).toEqual([good.id]);
    expect(status(db, bad.id)).toMatchObject({ status: 'failed' });
    expect(status(db, bad.id).error).toContain('bad_signature');
  });

  it('erases the sealed context of a secure.submit rejected at verification, logging only the id', async () => {
    const db = dbWithDevice();
    const sealed = { v: 1, iv: 'IV-SEALED', ct: 'CIPHERTEXT-SEALED' };
    const payload = { prompt: '', action: { action: 'secure.submit', surfaceId: 's1', context: { sealed } } };
    const bad = signedJob(db, { signature: 'AAAA', payload });
    const crashed = signedJob(db, { payload });
    const other = signedJob(db, { signature: 'AAAA', payload: { prompt: 'keep', action: { action: 'agent.send', surfaceId: 's2', context: { a: 1 } } } });
    const logs: unknown[] = [];
    const log = { ...nullLogger, warn: (...a: unknown[]) => logs.push(a), error: (...a: unknown[]) => logs.push(a) };
    const verify = async (j: JobRow) => {
      if (j.id === crashed.id) throw new Error('lookup exploded');
      return verifyJob(j, db.asSb(), USER);
    };
    const q = new JobQueue({ sb: db.asSb(), userId: USER, log, verify, handle: async () => ({}) });
    await q.start();
    await waitFor(() => [bad, crashed, other].every((j) => status(db, j.id).status === 'failed'));
    await waitFor(() => JSON.stringify(status(db, crashed.id).payload).includes('"context":{}'));
    await q.stop();
    for (const j of [bad, crashed]) {
      const row = status(db, j.id);
      expect(row.payload).toEqual({ prompt: '', action: { action: 'secure.submit', surfaceId: 's1', context: {} } });
      expect(JSON.stringify(row)).not.toContain('CIPHERTEXT-SEALED');
    }
    expect(status(db, other.id).payload).toEqual({ prompt: 'keep', action: { action: 'agent.send', surfaceId: 's2', context: { a: 1 } } });
    expect(JSON.stringify(logs)).not.toContain('CIPHERTEXT-SEALED');
  });

  it('logs only the id when a rejected seal cannot be erased', async () => {
    const db = dbWithDevice();
    const sb = db.asSb();
    const warns: unknown[] = [];
    const log = { ...nullLogger, warn: (...a: unknown[]) => warns.push(a) };
    const failing = { from: () => ({ update: () => ({ eq: async () => ({ error: { message: 'CIPHERTEXT-SEALED nope' } }) }) }) } as unknown as typeof sb;
    await eraseSealedContext(failing, log, 'job-1', { action: { action: 'secure.submit', context: { sealed: 'CIPHERTEXT-SEALED' } } });
    expect(warns).toEqual([['could not erase a sealed submission', { id: 'job-1' }]]);
  });

  it('marks a throwing handler failed and keeps going', async () => {
    const db = dbWithDevice();
    const t = (n: number) => new Date(Date.UTC(2026, 11, 5, 0, 0, n)).toISOString();
    const first = signedJob(db, { created: t(1) });
    const second = signedJob(db, { created: t(2) });
    const q = new JobQueue({
      sb: db.asSb(),
      userId: USER,
      log: nullLogger,
      handle: async (v) => {
        if (v.job.id === first.id) throw new JobFailure('엔진이 죽었어요', 'engine_down');
        return { result: { fine: true } };
      },
    });
    await q.start();
    await waitFor(() => status(db, second.id).status === 'done');
    await q.stop();
    expect(status(db, first.id)).toMatchObject({ status: 'failed', error: '엔진이 죽었어요' });
  });

  it('does not run a job another runner already claimed', async () => {
    const db = dbWithDevice();
    const job = signedJob(db);
    db.tables.agent_jobs!.find((j) => j.id === job.id)!.status = 'running';
    const ran: string[] = [];
    const q = new JobQueue({ sb: db.asSb(), userId: USER, log: nullLogger, handle: async (v) => (ran.push(v.job.id), {}) });
    await q.start();
    q.enqueue({ ...job, status: 'queued' } as JobRow); // stale realtime copy
    await tick(50);
    await q.stop();
    expect(ran).toEqual([]);
  });

  it('picks up jobs inserted while running (Realtime INSERT)', async () => {
    const db = dbWithDevice();
    const handled: string[] = [];
    const q = new JobQueue({ sb: db.asSb(), userId: USER, log: nullLogger, handle: async (v) => (handled.push(v.job.id), {}) });
    await q.start();
    const live = signedJob(db);
    db.emitInsert('agent_jobs', live);
    await waitFor(() => handled.length === 1);
    db.emitInsert('agent_jobs', live); // duplicate delivery
    await tick(30);
    await q.stop();
    expect(handled).toEqual([live.id]);
  });

  it('runs fast-lane jobs (confirm.approve) while a long job is active instead of deadlocking', async () => {
    const db = dbWithDevice();
    const t = (n: number) => new Date(Date.UTC(2026, 11, 5, 0, 0, n)).toISOString();
    const long = signedJob(db, { created: t(1), payload: { prompt: 'long' } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const events: string[] = [];
    const q = new JobQueue({
      sb: db.asSb(),
      userId: USER,
      log: nullLogger,
      isFastLane: (j) => (j.payload as any)?.action?.action === 'confirm.approve',
      handle: async (v: VerifiedJob) => {
        if ((v.payload as any).action) {
          events.push('approve');
          release();
        } else {
          events.push('long:start');
          await gate; // waits for the approval job, like confirm_action does
          events.push('long:end');
        }
        return {};
      },
    });
    await q.start();
    await waitFor(() => events.includes('long:start'));
    const approve = signedJob(db, { created: t(2), payload: { action: { action: 'confirm.approve', surfaceId: 'confirm-1', context: {} } } });
    db.emitInsert('agent_jobs', approve);
    await waitFor(() => events.includes('long:end'));
    await q.stop();
    expect(events).toEqual(['long:start', 'approve', 'long:end']);
    expect(status(db, approve.id).status).toBe('done');
    expect(status(db, long.id).status).toBe('done');
  });

  it('stop() aborts the signal handed to the active handler', async () => {
    const db = dbWithDevice();
    signedJob(db);
    let sawAbort = false;
    const q = new JobQueue({
      sb: db.asSb(),
      userId: USER,
      log: nullLogger,
      handle: (_v, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => ((sawAbort = true), resolve({})));
        }),
    });
    await q.start();
    await tick(30);
    await q.stop();
    expect(sawAbort).toBe(true);
  });
});
