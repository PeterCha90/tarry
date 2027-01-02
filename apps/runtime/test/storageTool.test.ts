import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isSecretFile, zipFolder } from '../src/storage/zip.js';
import type { StorageUploader } from '../src/storage/relay.js';
import { callTool } from '../src/tools/handlers.js';
import { FakeSupabase } from './helpers/fake-supabase.js';
import { makeToolContext, USER } from './helpers/tool-context.js';

const TID = '77777777-7777-4777-8777-777777777777';
const parse = (r: { text: string }) => JSON.parse(r.text);

/** Reads a zip back (local headers only, enough for what zipFolder writes): name -> text. */
function unzipText(bytes: Uint8Array): Map<string, string> {
  const b = Buffer.from(bytes);
  const out = new Map<string, string>();
  let at = 0;
  while (b.readUInt32LE(at) === 0x04034b50) {
    const method = b.readUInt16LE(at + 8);
    const csize = b.readUInt32LE(at + 18);
    const nlen = b.readUInt16LE(at + 26);
    const xlen = b.readUInt16LE(at + 28);
    const name = b.subarray(at + 30, at + 30 + nlen).toString('utf8');
    const data = b.subarray(at + 30 + nlen + xlen, at + 30 + nlen + xlen + csize);
    out.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
    at += 30 + nlen + xlen + csize;
  }
  return out;
}

function project(root: string) {
  const p = join(root, '할일앱');
  mkdirSync(join(p, 'src'), { recursive: true });
  mkdirSync(join(p, 'node_modules', 'react'), { recursive: true });
  mkdirSync(join(p, '.git'), { recursive: true });
  writeFileSync(join(p, 'package.json'), '{"name":"todo"}');
  writeFileSync(join(p, 'src', 'index.ts'), 'console.log("안녕");\n'.repeat(50));
  writeFileSync(join(p, 'node_modules', 'react', 'index.js'), 'big');
  writeFileSync(join(p, '.git', 'HEAD'), 'ref');
  writeFileSync(join(p, '.env'), 'API_KEY=secret');
  writeFileSync(join(p, '.env.example'), 'API_KEY=');
  writeFileSync(join(p, 'server.pem'), 'key');
  return p;
}

function setup(over: { storage?: StorageUploader | null; workDir?: string | null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tarry-store-'));
  const work = join(root, 'work');
  const att = join(root, 'att');
  mkdirSync(work);
  mkdirSync(att);
  project(work);
  writeFileSync(join(work, 'memo.md'), '# 메모');
  writeFileSync(join(root, 'outside.txt'), 'not yours');
  const uploads: { bytes: Uint8Array; name: string; mime: string | null }[] = [];
  const removed: string[] = [];
  const uploader: StorageUploader = {
    async upload(bytes, name, mime) {
      uploads.push({ bytes, name, mime });
      return TID;
    },
    async remove(id) {
      removed.push(id);
    },
  };
  const db = new FakeSupabase();
  const storage = over.storage === null ? {} : { storage: over.storage ?? uploader };
  const workDir = over.workDir === null ? {} : { workDir: over.workDir ?? work };
  const t = makeToolContext(db, { attachmentsDir: att, ...storage, ...workDir });
  return { ...t, root, work, att, uploads, removed };
}

describe('isSecretFile', () => {
  it('knows keys and env files, and lets examples through', () => {
    for (const n of ['.env', '.env.local', '.env.production', 'server.pem', 'AuthKey_ABC.p8', 'id_ed25519', 'service-account.json', 'GoogleService-Info.plist', '.npmrc']) expect(isSecretFile(n)).toBe(true);
    for (const n of ['.env.example', 'index.ts', 'README.md', 'package.json', 'keys.ts']) expect(isSecretFile(n)).toBe(false);
  });
});

describe('zipFolder', () => {
  it('keeps the project under one top folder, leaves out dependencies, history and secrets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tarry-zip-'));
    const p = project(root);
    symlinkSync(join(p, 'package.json'), join(p, 'link.json'));
    const z = await zipFolder(p, '할일앱', { maxFiles: 100, maxBytes: 1_000_000 });
    const files = unzipText(z.bytes);
    expect([...files.keys()].sort()).toEqual(['할일앱/.env.example', '할일앱/package.json', '할일앱/src/index.ts']);
    expect(files.get('할일앱/src/index.ts')).toBe('console.log("안녕");\n'.repeat(50));
    expect(z.files).toBe(3);
    expect(z.skipped.sort()).toEqual(['.env', 'link.json', 'server.pem']);
    // a real unzip agrees, where there is one
    if (existsSync('/usr/bin/unzip')) {
      const f = join(root, 'p.zip');
      writeFileSync(f, z.bytes);
      expect(execFileSync('/usr/bin/unzip', ['-t', f]).toString()).toContain('No errors detected');
    }
  });

  it('stops at the file and size limits', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tarry-zip-'));
    const p = project(root);
    await expect(zipFolder(p, 'x', { maxFiles: 2, maxBytes: 1_000_000 })).rejects.toMatchObject({ reason: 'too_many_files' });
    await expect(zipFolder(p, 'x', { maxFiles: 100, maxBytes: 10 })).rejects.toMatchObject({ reason: 'too_large' });
  });
});

describe('save_to_storage', () => {
  it('zips a project folder into 개발, made on first use, and keeps a copy on this PC', async () => {
    const { ctx, db, uploads, att } = setup();
    const r = await callTool(ctx, 'save_to_storage', { path: '할일앱' });
    expect(r.isError).toBeUndefined();
    expect(parse(r)).toMatchObject({ name: '할일앱.zip', folder: '개발', where: 'PC의 저장소', zipped: true, files: 3 });
    expect(parse(r).skipped.sort()).toEqual(['.env', 'server.pem']);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ name: '할일앱.zip', mime: 'application/zip' });
    expect([...unzipText(uploads[0]!.bytes).values()].join()).not.toContain('secret');
    const folder = db.tables.storage_folders!.find((f: any) => f.name === '개발');
    expect(folder).toMatchObject({ user_id: USER, parent_id: null });
    expect(db.tables.storage_files).toEqual([
      expect.objectContaining({ user_id: USER, folder_id: folder!.id, transfer_id: TID, origin_transfer_id: TID, file_name: '할일앱.zip', mime_type: 'application/zip', size: uploads[0]!.bytes.length }),
    ]);
    expect(readFileSync(join(att, TID, '할일앱.zip')).length).toBe(uploads[0]!.bytes.length);
  });

  it('puts one file in as it is, into an existing folder of another name, any case', async () => {
    const { ctx, db, uploads } = setup();
    db.seed('storage_folders', [{ id: 'f-doc', user_id: USER, name: 'Docs', parent_id: null }]);
    const r = await callTool(ctx, 'save_to_storage', { path: 'memo.md', folder: 'docs', name: '회의.md' });
    expect(parse(r)).toMatchObject({ name: '회의.md', folder: 'Docs' });
    expect(uploads[0]).toMatchObject({ name: '회의.md', mime: 'text/markdown' });
    expect(Buffer.from(uploads[0]!.bytes).toString()).toBe('# 메모');
    expect(db.tables.storage_folders).toHaveLength(1);
    expect(db.tables.storage_files![0]).toMatchObject({ folder_id: 'f-doc' });
  });

  it('fails when the copy on this PC cannot be written: no entry, and the relay blob goes', async () => {
    const { ctx, db, removed, root } = setup();
    // a file where the folder should be
    const r = await callTool({ ...ctx, attachmentsDir: join(root, 'outside.txt') }, 'save_to_storage', { path: 'memo.md' });
    expect(r.isError).toBe(true);
    expect(db.tables.storage_files ?? []).toEqual([]);
    expect(removed).toEqual([TID]);
  });

  it('needs no copy where there is no attachments folder', async () => {
    const { ctx, db, removed } = setup();
    const { attachmentsDir: _, ...bare } = ctx;
    const r = await callTool(bare, 'save_to_storage', { path: 'memo.md' });
    expect(r.isError).toBeUndefined();
    expect(db.tables.storage_files).toHaveLength(1);
    expect(removed).toEqual([]);
  });

  it('reuses 개발 the second time', async () => {
    const { ctx, db } = setup();
    await callTool(ctx, 'save_to_storage', { path: 'memo.md' });
    await callTool(ctx, 'save_to_storage', { path: '할일앱' });
    expect(db.tables.storage_folders!.filter((f: any) => f.name === '개발')).toHaveLength(1);
    expect(db.tables.storage_files).toHaveLength(2);
  });

  it('refuses paths outside the working folder, secrets, and what is not there', async () => {
    const { ctx, uploads } = setup();
    for (const path of ['../outside.txt', '/etc/hosts', '할일앱/.env', '할일앱/server.pem', 'nope.txt']) {
      const r = await callTool(ctx, 'save_to_storage', { path });
      expect(r.isError, path).toBe(true);
    }
    expect((await callTool(ctx, 'save_to_storage', { path: 'memo.md', name: '.env' })).isError).toBe(true);
    expect(uploads).toHaveLength(0);
  });

  it('refuses a link that points out of the working folder', async () => {
    const { ctx, root, work, uploads } = setup();
    symlinkSync(join(root, 'outside.txt'), join(work, 'sneaky.txt'));
    expect((await callTool(ctx, 'save_to_storage', { path: 'sneaky.txt' })).isError).toBe(true);
    expect(uploads).toHaveLength(0);
  });

  it('says so without a relay or a working folder', async () => {
    expect((await callTool(setup({ storage: null }).ctx, 'save_to_storage', { path: 'memo.md' })).isError).toBe(true);
    expect((await callTool(setup({ workDir: null }).ctx, 'save_to_storage', { path: 'memo.md' })).isError).toBe(true);
  });

  it('takes the blob back from the relay when the entry cannot be made', async () => {
    const { ctx, db, removed } = setup();
    db.injectError = (table) => (table === 'storage_files' ? { message: 'down' } : null);
    const r = await callTool(ctx, 'save_to_storage', { path: 'memo.md' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('down');
    expect(removed).toEqual([TID]);
  });
});
