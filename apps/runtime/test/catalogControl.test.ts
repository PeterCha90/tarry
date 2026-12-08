import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Catalog } from '../src/catalog/registry.js';
import { nullLogger } from '../src/log.js';
import { Runtime } from '../src/runtime.js';
import { MemoryStatusEmitter } from '../src/status.js';
import { TOOL_DEFS } from '../src/tools/handlers.js';
import { testConfig } from './helpers/config.js';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'tarry-cc-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function make() {
  const home = tmp();
  const agentDir = join(tmp(), 'agent');
  const stateDir = tmp();
  const catalog = new Catalog({ agentDir, homeDir: home, stateDir, log: nullLogger, pathEnv: '' });
  const rt = new Runtime({
    config: testConfig({ agentDir, stateDir }),
    status: new MemoryStatusEmitter(),
    log: nullLogger,
    onExit: () => undefined,
    catalog,
  });
  return rt;
}

describe('Runtime.control: skills and MCP servers', () => {
  it('mcp_add then catalog_get lists the server without headers, query or env values', async () => {
    const rt = make();
    const added = await rt.control({
      action: 'mcp_add',
      name: 'web',
      server: { type: 'http', url: 'https://a.example/mcp?key=QSECRET', headers: { Authorization: 'Bearer HSECRET' } },
    });
    expect(added).toMatchObject({ mcp: { name: 'web', type: 'http', enabled: true, target: 'https://a.example/mcp' } });
    await rt.control({ action: 'mcp_add', name: 'git', server: { type: 'stdio', command: 'uvx', env: { TOKEN: 'ESECRET' } } });
    const { catalog } = (await rt.control({ action: 'catalog_get' })) as { catalog: { mcp: { name: string }[]; builtin: { name: string; description: string }[] } };
    expect(catalog.mcp.map((m) => m.name).sort()).toEqual(['git', 'web']);
    const text = JSON.stringify(catalog);
    for (const s of ['HSECRET', 'QSECRET', 'ESECRET', 'Authorization']) expect(text).not.toContain(s);
  });

  it('lists the built-in tools with the first sentence of each description', async () => {
    const rt = make();
    const { catalog } = (await rt.control({ action: 'catalog_get' })) as { catalog: { builtin: { name: string; description: string }[] } };
    expect(catalog.builtin.map((b) => b.name)).toEqual(TOOL_DEFS.map((t) => t.name));
    const list = catalog.builtin.find((b) => b.name === 'list_todos');
    expect(list?.description).toBe('할 일 목록을 조회한다.');
    for (const b of catalog.builtin) expect(b.description.length).toBeGreaterThan(0);
  });

  it('removes and toggles servers, with the documented results', async () => {
    const rt = make();
    await rt.control({ action: 'mcp_add', name: 'git', server: { type: 'stdio', command: 'uvx' } });
    expect(await rt.control({ action: 'catalog_set_enabled', kind: 'mcp', name: 'git', enabled: false })).toEqual({ ok: true });
    const { catalog } = (await rt.control({ action: 'catalog_get' })) as { catalog: { mcp: { enabled: boolean }[] } };
    expect(catalog.mcp[0]?.enabled).toBe(false);
    expect(await rt.control({ action: 'mcp_remove', name: 'git' })).toEqual({ removed: 'git' });
  });

  it('skill_remove of an unknown name rejects with the localized not_found message', async () => {
    const rt = make();
    const err = await rt.control({ action: 'skill_remove', name: 'nope' }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('찾을 수 없어요');
    expect((err as Error).message).toContain('nope');
  });

  it('rejects a duplicate mcp_add unless replace is set, and the reserved name', async () => {
    const rt = make();
    const body = { action: 'mcp_add', name: 'git', server: { type: 'stdio', command: 'uvx' } } as const;
    await rt.control(body);
    await expect(rt.control(body)).rejects.toThrow('이미 있어요');
    await expect(rt.control({ ...body, replace: true })).resolves.toMatchObject({ mcp: { name: 'git' } });
    await expect(rt.control({ ...body, name: 'tarry' })).rejects.toThrow('예약');
  });

  it('skill_install from a folder, then remove', async () => {
    const rt = make();
    const src = tmp();
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(join(src, 'hello'));
    writeFileSync(join(src, 'hello', 'SKILL.md'), '---\nname: hello\ndescription: Says hello\n---\nbody\n');
    const r = (await rt.control({ action: 'skill_install', source: join(src, 'hello') })) as { skill: { name: string } };
    expect(r.skill.name).toBe('hello');
    expect(await rt.control({ action: 'skill_remove', name: 'hello' })).toEqual({ removed: 'hello' });
  });
});
