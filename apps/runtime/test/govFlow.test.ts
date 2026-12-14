// 정부24 end to end: a real JobProcessor over a fake Supabase, a fake browser driver, and a scripted "engine" that calls the
// real MCP tools in the order the playbook gives. The point: the four identity values reach the driver exactly, and
// appear nowhere else (message rows, surface records, job results, tool results given back to the engine, logs, prompt).
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { generateKey, keyToBase64Url, sealJson } from '@tarry/relay/client';
import type { Engine } from '@tarry/shared';
import { EventHub } from '../src/agui/hub.js';
import type { BrowserDriver, BrowserTarget } from '../src/browser/driver.js';
import { EngineManager } from '../src/engines/manager.js';
import type { AdapterInput, AdapterSink, EngineAdapter } from '../src/engines/types.js';
import { JobProcessor } from '../src/jobs/processor.js';
import type { VerifiedJob } from '../src/jobs/queue.js';
import type { JobRow } from '../src/jobs/verify.js';
import type { Logger } from '../src/log.js';
import { McpGateway } from '../src/mcp/server.js';
import { MemoryService } from '../src/memory/service.js';
import { SecretVault } from '../src/secrets/vault.js';
import { SessionStore } from '../src/sessions.js';
import type { StorageUploader } from '../src/storage/relay.js';
import { callTool } from '../src/tools/handlers.js';
import { ConfirmBroker } from '../src/tools/render.js';
import type { ToolContext } from '../src/tools/types.js';
import { testConfig } from './helpers/config.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { DEVICE, NOW, USER, makeCatalog } from './helpers/tool-context.js';

const KEY = generateKey();
const VALUES = { name: '김태리', birthdate: '19900101', phone: '01012345678', carrier: 'SKT' };
const TARGET: BrowserTarget = { browser: 'ego', spaceId: 1, page: 'main', frame: 'iframe[src="/simpleCert.html"]' };
const PDF = Buffer.from('%PDF-1.4 fake');
const TID = '77777777-7777-4777-8777-777777777777';
const sig = new AbortController().signal;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** Records every log line in full, so a leak into a log would show. */
function recordingLogger(lines: string[]): Logger {
  const w = (lvl: string) => (msg: string, meta?: unknown) => void lines.push(`${lvl} ${msg} ${JSON.stringify(meta ?? null)}`);
  return { debug: w('debug'), info: w('info'), warn: w('warn'), error: w('error') };
}

type Script = (i: AdapterInput, s: AdapterSink) => Promise<void>;

class ScriptedEngine implements EngineAdapter {
  calls: AdapterInput[] = [];
  supportsResume = true;
  readonly name: Engine = 'claude-code';
  constructor(private script: Script) {}
  async detect() {
    return { engine: this.name, installed: true, available: true };
  }
  async run(input: AdapterInput, sink: AdapterSink) {
    this.calls.push(input);
    await this.script(input, sink);
    return {};
  }
}

const act = (action: string, surfaceId: string, context: Record<string, unknown> = {}) => ({ action: { action, surfaceId, context } });

function makeJob(db: FakeSupabase, payload: Record<string, unknown>, messageId: string | null = randomUUID()): VerifiedJob {
  const row = {
    id: randomUUID(), user_id: USER, message_id: messageId, conversation_id: null, requested_by_device_id: DEVICE,
    engine: null, status: 'running', kind: 'chat', payload, result: null, error: null, signature: 'x',
    created_at: NOW.toISOString(), started_at: null, finished_at: null,
  } as JobRow;
  db.seed('agent_jobs', [row]);
  return { job: row, kind: 'chat', payload, deviceId: DEVICE };
}

describe('정부24 flow', () => {
  it('guide, identity card, four fills, approval, storage: values reach the driver and nothing else', async () => {
    const db = new FakeSupabase();
    (db as unknown as { auth: unknown }).auth = {
      getUser: async () => ({ data: { user: { id: USER, user_metadata: { file_key: keyToBase64Url(KEY) } } }, error: null }),
      updateUser: async () => ({ error: null }),
    };
    const stateDir = mkdtempSync(join(tmpdir(), 'tarry-flow-'));
    const config = testConfig({ stateDir });
    const logs: string[] = [];
    const log = recordingLogger(logs);

    const fills: Array<{ target: BrowserTarget; selector: string; value: string }> = [];
    const driver: BrowserDriver = {
      async fill(target, selector, value) {
        fills.push({ target, selector, value });
      },
      async screenshotElement() {
        return new Uint8Array([1]);
      },
    };
    const uploads: Array<{ bytes: Uint8Array; name: string; mime: string | null }> = [];
    const uploader: StorageUploader = {
      async upload(bytes, name, mime) {
        uploads.push({ bytes, name, mime });
        return TID;
      },
      async remove() {},
    };

    const toolResults: Array<{ name: string; text: string; isError?: boolean }> = [];
    let ctxSeen: ToolContext | null = null;
    let secretRef = '';
    let hooks: { sendCard: (action: string, surfaceId: string, context?: Record<string, unknown>) => Promise<unknown> } = null as never;

    const surface = async (ctx: ToolContext, n: number) => {
      for (let i = 0; i < 400 && ctx.render.surfaceIds().length < n; i++) await tick();
      return ctx.render.surfaceIds()[n - 1]!;
    };

    const engine = new ScriptedEngine(async (i, s) => {
      const base = i.tools!;
      ctxSeen = base;
      const ctx: ToolContext = { ...base, storage: uploader };
      const call = async (name: string, args: unknown) => {
        const r = await callTool(ctx, name, args);
        toolResults.push({ name, text: r.text, ...(r.isError ? { isError: true } : {}) });
        return r;
      };

      // 1. guide
      const guide = await call('gov_doc_guide', { site: 'gov24' });
      expect(guide.text.split('\n')[0]).toBe(JSON.stringify({ browser: 'ego' }));

      // 2. identity card; the "phone" submits the sealed answer as a secure.submit job
      const asked = call('request_identity', {
        site: 'gov24',
        document: '주민등록표 등본',
        methods: [{ id: 'kakao', label: '카카오톡' }, { id: 'naver', label: '네이버' }],
        fields: ['name', 'birthdate', 'phone', 'carrier'],
      });
      const idCard = await surface(ctx, 1);
      expect(idCard.startsWith('secure-')).toBe(true);
      const sealed = await sealJson(KEY, { method: 'kakao', values: VALUES });
      await hooks.sendCard('secure.submit', idCard, { sealed });
      const identity = JSON.parse((await asked).text) as { secret_ref: string; method: string; fields: string[] };
      expect(identity).toMatchObject({ method: 'kakao', fields: ['name', 'birthdate', 'phone', 'carrier'] });
      secretRef = identity.secret_ref;

      // 3. four fills
      const fill = (field: string, selector: string, format?: string) =>
        call('browser_fill_secret', { secret_ref: secretRef, field, target: TARGET, selector, ...(format ? { format } : {}) });
      for (const r of [
        await fill('name', '#oacx_name'),
        await fill('birthdate', '#oacx_birth'),
        await fill('phone', 'select[data-id=oacx_phone1]', 'phone_prefix'),
        await fill('phone', '#oacx_phone2', 'phone_rest'),
      ]) {
        expect(JSON.parse(r.text)).toEqual({ filled: true });
      }

      // 4. approval of the issuance
      const approving = call('confirm_action', { title: '발급 신청', description: '주민등록표 등본을 신청할까요?', risk: 'medium', timeout_sec: 300 });
      const approvalCard = await surface(ctx, 2);
      await hooks.sendCard('confirm.approve', approvalCard);
      expect(JSON.parse((await approving).text)).toMatchObject({ decision: 'approved' });

      // 5. the issued PDF goes into 저장소 "서류"
      writeFileSync(join(ctx.workDir!, '등본.pdf'), PDF);
      const saved = await call('save_to_storage', { path: '등본.pdf', folder: '서류' });
      expect(JSON.parse(saved.text)).toMatchObject({ name: '등본.pdf', folder: '서류' });
      s.appendText('등본을 저장소 서류 폴더에 넣었어요.');
    });

    const manager = new EngineManager(() => config, log, [engine]);
    await manager.detect();
    const vault = new SecretVault();
    const proc = new JobProcessor({
      sb: db.asSb(),
      userId: USER,
      deviceId: DEVICE,
      getConfig: () => config,
      log,
      hub: new EventHub(null, log),
      engines: manager,
      mcp: new McpGateway(log),
      memory: new MemoryService({
        getConfig: () => config,
        log,
        onStatus: () => {},
        transportFactory: () => ({ listTools: async () => [], callTool: async () => ({ text: '{}', isError: false }), close: async () => {} }),
      }),
      sessions: SessionStore.at(stateDir),
      confirm: new ConfirmBroker(),
      vault,
      probeBrowser: vi.fn(async () => ({ browser: 'ego' as const, driver })),
      catalog: makeCatalog(),
      now: () => NOW,
      fetchOg: async (url) => ({ url, title: 't', description: 'd', thumbnail: null, siteName: null, ok: true }),
    });

    const jobResults: unknown[] = [];
    hooks = {
      sendCard: async (action, surfaceId, context = {}) => {
        const out = await proc.handle(makeJob(db, act(action, surfaceId, context)), sig);
        jobResults.push(out.result);
        expect(out.result).toMatchObject({ resolved: true, stale: false });
        return out.result;
      },
    };

    const chat = await proc.handle(makeJob(db, { prompt: '주민등록등본 떼줘' }), sig);
    jobResults.push(chat.result);

    // the driver got exactly the four transformed values, at the playbook's selectors
    expect(fills.map((f) => [f.selector, f.value])).toEqual([
      ['#oacx_name', '김태리'],
      ['#oacx_birth', '19900101'],
      ['select[data-id=oacx_phone1]', '010'],
      ['#oacx_phone2', '12345678'],
    ]);
    for (const f of fills) expect(f.target).toEqual(TARGET);

    // the PDF reached the fake uploader and 저장소 got a "서류" folder with the file
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ name: '등본.pdf', mime: 'application/pdf' });
    expect(Buffer.from(uploads[0]!.bytes).equals(PDF)).toBe(true);
    const folder = db.tables.storage_folders!.find((f: any) => f.name === '서류');
    expect(folder).toBeTruthy();
    expect(db.tables.storage_files).toEqual([expect.objectContaining({ folder_id: folder!.id, transfer_id: TID, file_name: '등본.pdf' })]);

    // the run has ended: the vault no longer holds any of it
    expect(secretRef).not.toBe('');
    for (const field of ['name', 'birthdate', 'phone', 'carrier']) expect(vault.value(secretRef, field as 'name')).toBeNull();

    // no value anywhere: rows (the seal itself is ciphertext and is the one thing allowed in agent_jobs), surfaces,
    // job results, tool results handed back to the engine, the engine's prompt, and logs
    const sealedStrings = db.tables.agent_jobs!
      .map((j: any) => j.payload?.action?.context?.sealed)
      .filter((x: unknown): x is string => typeof x === 'string');
    expect(sealedStrings).toHaveLength(1);
    let rows = JSON.stringify(db.tables);
    for (const s of sealedStrings) rows = rows.split(s).join('<sealed>');
    expect(rows).toContain('<sealed>');
    expect(ctxSeen).not.toBeNull();
    const surfaces = JSON.stringify((ctxSeen as unknown as ToolContext).render.records());
    expect(surfaces).toContain('IdentityRequest');
    const haystacks = {
      rows,
      surfaces,
      jobResults: JSON.stringify(jobResults),
      toolResults: JSON.stringify(toolResults),
      prompts: JSON.stringify(engine.calls.map((c) => [c.prompt, c.systemPrompt, c.history])),
      logs: logs.join('\n'),
    };
    const needles = [VALUES.name, VALUES.birthdate, VALUES.phone, '12345678', '1234-5678'];
    for (const [where, text] of Object.entries(haystacks)) {
      for (const n of needles) expect(text, `${where} leaks ${n}`).not.toContain(n);
    }
    // the final reply row is the agent's own words
    expect(db.tables.messages!.find((m: any) => m.id === (chat.result as { message_id: string }).message_id)).toMatchObject({ status: 'complete', content: '등본을 저장소 서류 폴더에 넣었어요.' });
    expect(toolResults.map((t) => t.name)).toEqual([
      'gov_doc_guide', 'request_identity', 'browser_fill_secret', 'browser_fill_secret', 'browser_fill_secret', 'browser_fill_secret', 'confirm_action', 'save_to_storage',
    ]);
    expect(toolResults.some((t) => t.isError)).toBe(false);
  });
});
