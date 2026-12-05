import { randomUUID } from 'node:crypto';
import { RenderSession, ConfirmBroker } from '../../src/tools/render.js';
import type { ToolContext } from '../../src/tools/types.js';
import { FakeSupabase } from './fake-supabase.js';
import { recordingEmitter } from './recording.js';

export const USER = '11111111-1111-4111-8111-111111111111';
export const DEVICE = '22222222-2222-4222-8222-222222222222';
export const NOW = new Date('2026-12-05T01:00:00.000Z'); // 10:00 in Asia/Seoul

export function makeToolContext(db = new FakeSupabase(), over: Partial<ToolContext> = {}) {
  const rec = recordingEmitter();
  const render = new RenderSession(rec.emitter);
  const confirm = new ConfirmBroker();
  const ctx: ToolContext = {
    userId: USER,
    deviceId: DEVICE,
    sb: db.asSb(),
    timezone: 'Asia/Seoul',
    now: () => NOW,
    conversationId: null,
    runId: randomUUID(),
    signal: new AbortController().signal,
    render,
    confirm,
    fetchOg: async (url) => ({ url, title: 'OG 제목', description: 'OG 설명', thumbnail: 'https://example.com/t.png', siteName: null, ok: true }),
    confirmTimeoutMs: 1000,
    ...over,
  };
  return { ctx, db, rec, render, confirm };
}
