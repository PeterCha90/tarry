import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeQueryOptions } from '../src/engines/claude.js';
import { codexArgs } from '../src/engines/codex.js';
import { openFolderCommands } from '../src/engines/openFolder.js';
import { turnContextBlock } from '../src/engines/prompt.js';
import { resolveFolders } from '../src/workspace.js';
import { testConfig } from './helpers/config.js';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'tarry-folders-')));
const input = (over = {}) => ({ prompt: 'p', systemPrompt: '', cwd: '/u/assistant', tools: null, mcp: null, signal: new AbortController().signal, ...over });

describe('resolveFolders', () => {
  it('keeps folders that exist as real paths, once, without nested ones', async () => {
    const root = tmp();
    const other = tmp();
    mkdirSync(join(root, 'in'));
    symlinkSync(other, join(root, 'link'));
    writeFileSync(join(root, 'file'), '');
    const r = await resolveFolders([root, `${root}/`, join(root, 'in'), join(root, 'link'), join(root, 'file'), join(root, 'gone'), '/']);
    expect(r.folders).toEqual([root, other]);
    expect(r.missing).toEqual([join(root, 'file'), join(root, 'gone'), '/']);
  });

  it('reads ~ as the home folder', async () => {
    expect((await resolveFolders(['~'])).folders).toEqual([realpathSync(homedir())]);
  });
});

describe('openFolderCommands', () => {
  it('lists whole commands only, with the ~ form under home', () => {
    expect(openFolderCommands(['/h/me/.tarry/runtime/assistant'], '/h/me')).toEqual([
      'open /h/me/.tarry/runtime/assistant',
      'open ~/.tarry/runtime/assistant',
      'open "/h/me/.tarry/runtime/assistant"',
    ]);
    expect(openFolderCommands(['/h/me/내 문서'], '/h/me')).toEqual(['open "/h/me/내 문서"']);
  });

  it('leaves out programs and paths a shell or a rule could read as more', () => {
    expect(openFolderCommands(['/a/Evil.app', '/a/*', '/a/$(x)', '/a/b;c', '/a/"b', '/a/(b)', '-a'], '/h')).toEqual([]);
  });
});

describe('engines get the allowed folders', () => {
  it('Claude may read and write them and open exactly the work folders', () => {
    const run = (allowWrites: boolean, platform: NodeJS.Platform = 'darwin') =>
      claudeQueryOptions(testConfig({ engines: { allowWrites } }), input({ folders: ['/u/docs'] }), '/bin/claude', new AbortController(), platform);
    const o = run(true);
    expect(o.additionalDirectories).toEqual(['/u/docs']);
    expect(o.sandbox?.filesystem).toEqual({ allowWrite: ['/u/docs'] });
    expect(o.sandbox?.excludedCommands).toEqual(['open /u/assistant', 'open "/u/assistant"', 'open /u/docs', 'open "/u/docs"']);
    expect(o.allowedTools).toEqual(expect.arrayContaining(['Bash(open /u/assistant)', 'Bash(open /u/docs)']));
    expect(o.allowedTools?.some((t) => /^Bash\(open.*\*/.test(t))).toBe(false);
    const readOnly = run(false);
    expect(readOnly.additionalDirectories).toEqual(['/u/docs']);
    expect(readOnly).not.toHaveProperty('sandbox');
    expect(run(true, 'linux').sandbox).not.toHaveProperty('excludedCommands');
  });

  it('Codex gets them as writable roots, only when it may write', () => {
    const args = (allowWrites: boolean) => codexArgs(testConfig({ engines: { allowWrites } }), input({ folders: ['/u/a', '/u/내 문서'] }));
    expect(args(true)).toContain('sandbox_workspace_write.writable_roots=["/u/a", "/u/내 문서"]');
    expect(args(false).join(' ')).not.toContain('writable_roots');
  });

  it('every turn names them, so a resumed chat learns about a new folder', () => {
    const base = { agentName: '태리', now: new Date(0), timezone: 'Asia/Seoul' };
    const on = turnContextBlock({ ...base, folders: ['/u/docs'], canWrite: true, openDir: '/u/assistant' });
    expect(on).toContain('"/u/docs"');
    expect(on).toContain('읽고 쓸 수 있습니다');
    expect(on).toContain('open "/u/assistant"');
    expect(turnContextBlock({ ...base, folders: ['/u/docs'], canWrite: false, lang: 'en' })).toContain('you may read files there');
    expect(turnContextBlock(base)).not.toContain('허용한 폴더');
  });
});
