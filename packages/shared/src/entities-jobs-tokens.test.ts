import { describe, expect, it } from 'vitest';
import { AgentJobSchema, ConversationSchema, DeviceSchema, MessageSchema, ReminderSchema, TodoSchema, JobKindSchema, DEVICE_LIMIT, isRetainedTransfer } from './entities.js';
import { JOB_KINDS, JobPayloadSchemas, parseJobPayload } from './jobs.js';
import * as t from './tokens/index.js';

const id = '3f9a1c2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b';
const ts = '2026-12-05T09:00:00.123456+00:00';
const T = { created_at: ts, updated_at: ts };

describe('entities', () => {
  it('parses a todo row with PostgREST timestamps', () => {
    const r = TodoSchema.parse({ id, user_id: id, category_id: null, title: 't', due_at: ts, done: false, done_at: null, ...T });
    expect(r.title).toBe('t');
  });
  it('rejects bad uuid / timestamp', () => {
    expect(TodoSchema.safeParse({ id: 'x', user_id: id, category_id: null, title: 't', due_at: null, done: false }).success).toBe(false);
    expect(TodoSchema.safeParse({ id, user_id: id, category_id: null, title: 't', due_at: 'tomorrow', done: false }).success).toBe(false);
  });
  it('a message row without reply_to_id (database before the migration) still parses; a reference parses too', () => {
    const row = { id, user_id: id, conversation_id: id, role: 'user', content: 'hi', engine: null, device_id: null, run_id: null, status: 'complete', surface_ids: [], attachment_transfer_ids: [], ...T };
    expect(MessageSchema.safeParse(row).success).toBe(true);
    expect(MessageSchema.parse({ ...row, reply_to_id: id }).reply_to_id).toBe(id);
    expect(MessageSchema.parse({ ...row, reply_to_id: null }).reply_to_id).toBeNull();
  });
  it('chat payload keeps reply_to_message_id through parsing (it is signed as parsed)', () => {
    const r = parseJobPayload('chat', { prompt: 'x', reply_to_message_id: id });
    expect((r as { payload: { reply_to_message_id?: string } }).payload.reply_to_message_id).toBe(id);
  });
  it('device / message / reminder', () => {
    expect(
      DeviceSchema.safeParse({
        id, user_id: id, type: 'pc', name: 'Mac', is_core: true, push_token: null, last_seen_at: ts,
        memory_enabled: true, memory_status: 'ready', public_key: 'AAAA', revoked_at: null, platform: 'macos', ...T,
      }).success,
    ).toBe(true);
    expect(
      MessageSchema.safeParse({
        id, user_id: id, conversation_id: id, role: 'agent', content: '', engine: null, device_id: null,
        run_id: null, status: 'streaming', surface_ids: [], attachment_transfer_ids: [], ...T,
      }).success,
    ).toBe(true);
    expect(ConversationSchema.safeParse({ id, user_id: id, title: null, kind: 'notes', ...T }).success).toBe(true);
    expect(ConversationSchema.safeParse({ id, user_id: id, title: null, kind: 'other', ...T }).success).toBe(false);
    expect(ReminderSchema.safeParse({ id, user_id: id, target_type: 'todo', target_id: id, offset_min: -1, is_default: true, created_at: ts }).success).toBe(false);
  });
  it('agent job requires a known kind', () => {
    expect(AgentJobSchema.shape.kind.safeParse('chat').success).toBe(true);
    expect(JobKindSchema.safeParse('format_disk').success).toBe(false);
  });
});

describe('job payloads', () => {
  it('has a schema for every kind', () => {
    expect(Object.keys(JobPayloadSchemas).sort()).toEqual([...JOB_KINDS].sort());
  });
  it('chat needs prompt or action', () => {
    expect(parseJobPayload('chat', { prompt: 'hi' }).ok).toBe(true);
    expect(parseJobPayload('chat', { action: { action: 'agent.send', surfaceId: 's' } }).ok).toBe(true);
    expect(parseJobPayload('chat', {}).ok).toBe(false);
  });
  it('other kinds', () => {
    expect(parseJobPayload('memory_search', { query: '' }).ok).toBe(false);
    expect(parseJobPayload('memory_search', { query: 'dog' }).ok).toBe(true);
    expect(parseJobPayload('memory_delete', { page_path: 'a/b.md' }).ok).toBe(true);
    expect(parseJobPayload('handoff', { from_engine: 'codex', to_engine: 'ollama' }).ok).toBe(true);
    expect(parseJobPayload('handoff', { from_engine: 'x', to_engine: 'ollama' }).ok).toBe(false);
    expect(parseJobPayload('memory_list', {}).ok).toBe(true);
  });
});

describe('tokens', () => {
  const hex = /^#[0-9A-Fa-f]{6}$/;
  it('10 categorical colors per theme, unique', () => {
    for (const list of [t.categoricalLight, t.categoricalDark]) {
      expect(list).toHaveLength(10);
      expect(new Set(list).size).toBe(10);
      list.forEach((c) => expect(c).toMatch(hex));
    }
  });
  it('9 sequential ramps x 5 steps per theme', () => {
    for (const set of [t.sequentialLight, t.sequentialDark]) {
      expect(Object.keys(set)).toHaveLength(9);
      for (const ramp of Object.values(set)) {
        expect(ramp).toHaveLength(5);
        ramp.forEach((c) => expect(c).toMatch(hex));
      }
    }
  });
  it('light ramps get darker, dark ramps get lighter', () => {
    const lum = (c: string) => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16);
    for (const r of Object.values(t.sequentialLight)) expect(lum(r[0])).toBeGreaterThan(lum(r[4]));
    for (const r of Object.values(t.sequentialDark)) expect(lum(r[0])).toBeLessThan(lum(r[4]));
  });
  it('categoricalColor wraps; sequentialStep clamps', () => {
    expect(t.categoricalColor(10)).toBe(t.categoricalLight[0]);
    expect(t.categoricalColor(-1)).toBe(t.categoricalLight[9]);
    expect(t.sequentialStep(-5, 0, 10)).toBe(t.sequentialLight.orange[0]);
    expect(t.sequentialStep(99, 0, 10)).toBe(t.sequentialLight.orange[4]);
    expect(t.sequentialStep(1, 5, 5)).toBe(t.sequentialLight.orange[0]);
  });
  it('light and dark themes define identical keys; tones cover all', () => {
    expect(Object.keys(t.lightColors)).toEqual(Object.keys(t.darkColors));
    expect(Object.keys(t.lightTones)).toEqual([...t.TONES]);
    expect(Object.keys(t.darkTones)).toEqual([...t.TONES]);
    expect(t.divergingLight).toHaveLength(7);
  });
});

describe('fix-ups', () => {
  it('accepts linux devices', async () => {
    const { DevicePlatformSchema } = await import('./entities.js');
    expect(DevicePlatformSchema.parse('linux')).toBe('linux');
  });
  it('chat payload carries an optional workspace', () => {
    const r = parseJobPayload('chat', { prompt: 'hi', workspace: 'tarry' });
    expect(r).toMatchObject({ ok: true, payload: { workspace: 'tarry' } });
    expect(parseJobPayload('chat', { prompt: 'hi', workspace: 5 }).ok).toBe(false);
  });
});

describe('kept files and devices', () => {
  it('a far-future expiry means kept until deleted', () => {
    expect(isRetainedTransfer({ expires_at: '9999-12-31T00:00:00.000Z' })).toBe(true);
    expect(isRetainedTransfer({ expires_at: new Date(Date.now() + 48 * 3_600_000).toISOString() })).toBe(false);
    expect(DEVICE_LIMIT).toBe(10);
  });
});
