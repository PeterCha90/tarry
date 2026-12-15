import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { TARRY_CATALOG_ID } from '@tarry/a2ui';
import { McpGateway } from '../src/mcp/server.js';
import { nullLogger } from '../src/log.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

let gw: McpGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

async function connect(url: string, token: string) {
  const client = new Client({ name: 'test', version: '0' }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}
const text = (r: any) => r.content[0].text as string;

describe('McpGateway (Streamable HTTP, loopback, per-run bearer)', () => {
  it('lists the Tarry tools with JSON schemas', async () => {
    gw = new McpGateway(nullLogger);
    await gw.listen(0);
    const { ctx } = makeToolContext();
    const h = gw.register(ctx);
    const c = await connect(h.url, h.token);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'add_mcp_server',
        'complete_todo',
        'confirm_action',
        'create_event',
        'create_todo',
        'gmail_draft',
        'gmail_read',
        'gmail_search',
        'gmail_send',
        'browser_fill_secret',
        'gov_doc_guide',
        'install_skill',
        'request_captcha',
        'request_identity',
        'list_bookmarks',
        'list_capabilities',
        'list_events',
        'list_todos',
        'read_archive_item',
        'read_wiki_page',
        'remove_mcp_server',
        'remove_skill',
        'render_ui',
        'save_bookmark',
        'save_note',
        'save_to_storage',
        'search_archive',
        'search_wiki',
        'update_note',
      ].sort(),
    );
    const todo = tools.find((t) => t.name === 'create_todo')!;
    expect(todo.inputSchema.type).toBe('object');
    expect(todo.inputSchema.required).toEqual(['title']);
    expect(tools.find((t) => t.name === 'render_ui')!.description).toContain('ConfirmAction');
    await c.close();
  });

  it('executes tools against the run context and returns validation errors as isError', async () => {
    gw = new McpGateway(nullLogger);
    await gw.listen(0);
    const { ctx, db } = makeToolContext();
    const h = gw.register(ctx);
    const c = await connect(h.url, h.token);

    const ok: any = await c.callTool({ name: 'create_todo', arguments: { title: '우유 사기', due_at: '2026-12-06T18:00:00+09:00' } });
    expect(ok.isError).toBe(false);
    expect(JSON.parse(text(ok)).title).toBe('우유 사기');
    expect(db.tables.todos?.[0]).toMatchObject({ user_id: USER, title: '우유 사기' });

    const bad: any = await c.callTool({ name: 'create_todo', arguments: { title: '' } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('인자 오류');
    await c.close();
  });

  it('render_ui over MCP validates, emits and ends in text fallback after two failures', async () => {
    gw = new McpGateway(nullLogger);
    await gw.listen(0);
    const { ctx, rec, render } = makeToolContext();
    const h = gw.register(ctx);
    const c = await connect(h.url, h.token);
    const good = [
      { version: 'v0.9.1', createSurface: { surfaceId: 's1', catalogId: TARRY_CATALOG_ID } },
      { version: 'v0.9.1', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: '안녕' }] } },
    ];
    const r1: any = await c.callTool({ name: 'render_ui', arguments: { messages: good } });
    expect(r1.isError).toBe(false);
    expect(rec.types()).toEqual(['ACTIVITY_SNAPSHOT']);

    const badMsgs = [{ version: 'v0.9.1', createSurface: { surfaceId: 's2', catalogId: 'nope' } }];
    expect((await c.callTool({ name: 'render_ui', arguments: { messages: badMsgs } }) as any).isError).toBe(true);
    const r3: any = await c.callTool({ name: 'render_ui', arguments: { messages: badMsgs } });
    expect(text(r3)).toContain('텍스트로만 답하세요');
    expect(render.fellBackToText).toBe(true);
    await c.close();
  });

  it('confirm_action blocks the MCP call until the decision arrives', async () => {
    gw = new McpGateway(nullLogger);
    await gw.listen(0);
    const { ctx, rec, confirm } = makeToolContext(undefined, { confirmTimeoutMs: 5000 });
    const h = gw.register(ctx);
    const c = await connect(h.url, h.token);
    const pending = c.callTool({ name: 'confirm_action', arguments: { title: '삭제', description: '정말 지울까요?', risk: 'high' } });
    await new Promise((r) => setTimeout(r, 100));
    const surfaceId = (rec.envelopes.at(-1)!.event as any).content.surfaceId as string;
    expect(confirm.has(surfaceId)).toBe(true);
    confirm.resolve(surfaceId, true);
    const r: any = await pending;
    expect(r.isError).toBe(false);
    expect(JSON.parse(text(r))).toMatchObject({ decision: 'approved' });
    await c.close();
  });

  it('isolates runs by token and refuses unknown, missing or disposed tokens', async () => {
    gw = new McpGateway(nullLogger);
    await gw.listen(0);
    const a = makeToolContext();
    const b = makeToolContext();
    const ha = gw.register(a.ctx);
    const hb = gw.register(b.ctx);
    expect(gw.activeRuns).toBe(2);

    const ca = await connect(ha.url, ha.token);
    await ca.callTool({ name: 'create_todo', arguments: { title: 'A의 일' } });
    expect(a.db.tables.todos).toHaveLength(1);
    expect(b.db.tables.todos ?? []).toHaveLength(0);

    const post = (token?: string) =>
      fetch(ha.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    expect((await post()).status).toBe(401);
    expect((await post('wrong')).status).toBe(401);
    expect((await post(hb.token)).status).toBe(200);
    hb.dispose();
    expect((await post(hb.token)).status).toBe(401);
    expect(gw.activeRuns).toBe(1);

    expect((await fetch(ha.url, { headers: { authorization: `Bearer ${ha.token}` } })).status).toBe(405); // GET (SSE) unsupported: stateless
    expect((await fetch(ha.url.replace('/mcp', '/other'), { method: 'POST', headers: { authorization: `Bearer ${ha.token}` } })).status).toBe(404);
    await ca.close();
  });
});
