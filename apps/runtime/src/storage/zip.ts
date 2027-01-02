// A small ZIP writer (deflate, UTF-8 names) for putting a project folder into 저장소 as one file. Node only.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

/** Folders never worth keeping in a copy of a project: dependencies, history, build output, caches. */
export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.expo', '.turbo', '.cache', '.parcel-cache',
  'target', 'Pods', 'DerivedData', '.gradle', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.idea', 'coverage',
]);

/**
 * Files that hold secrets (keys, tokens, signing material). They are never put into 저장소, alone or inside a zip:
 * any device of the account can ask for a 저장소 file, and a project copy is not where a key should travel.
 */
export function isSecretFile(name: string): boolean {
  const n = name.toLowerCase();
  if (n === '.env' || (n.startsWith('.env.') && !/\.(example|sample|template)$/.test(n))) return true;
  if (/\.(pem|key|p8|p12|pfx|keystore|jks|mobileprovision|kdbx)$/.test(n)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(n)) return true;
  if (/^(credentials|service[-_]?account|google-services|secrets?)([-_.].*)?\.(json|plist|ya?ml|toml)$/.test(n)) return true;
  if (n === 'googleservice-info.plist' || n === '.npmrc' || n === '.netrc' || n === '.pypirc') return true;
  return false;
}

export interface ZipLimits {
  maxFiles: number;
  /** Total of the files before compression. */
  maxBytes: number;
}

export interface ZipResult {
  bytes: Uint8Array;
  files: number;
  /** Relative paths left out on purpose (secrets, links). Skipped folders are not listed file by file. */
  skipped: string[];
}

export class ZipLimitError extends Error {
  constructor(readonly reason: 'too_many_files' | 'too_large') {
    super(reason);
    this.name = 'ZipLimitError';
  }
}

interface Entry {
  name: Buffer;
  crc: number;
  size: number;
  data: Buffer;
  method: 0 | 8;
  dosTime: number;
  dosDate: number;
}

function dos(d: Date): { dosTime: number; dosDate: number } {
  const y = Math.max(1980, d.getFullYear());
  return {
    dosTime: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    dosDate: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Zips `root`'s contents under a top folder named `top` (what the user sees when they unzip it). */
export async function zipFolder(root: string, top: string, limits: ZipLimits): Promise<ZipResult> {
  const entries: Entry[] = [];
  const skipped: string[] = [];
  let total = 0;

  const walk = async (dir: string): Promise<void> => {
    const names = (await readdir(dir)).sort();
    for (const name of names) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      const st = await lstat(full);
      if (st.isSymbolicLink()) {
        skipped.push(rel);
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) await walk(full);
        continue;
      }
      if (!st.isFile()) continue;
      if (name === '.DS_Store' || name === 'Thumbs.db') continue;
      if (isSecretFile(name)) {
        skipped.push(rel);
        continue;
      }
      if (entries.length + 1 > limits.maxFiles) throw new ZipLimitError('too_many_files');
      total += st.size;
      if (total > limits.maxBytes) throw new ZipLimitError('too_large');
      const raw = await readFile(full);
      const deflated = deflateRawSync(raw);
      const method = deflated.length < raw.length ? 8 : 0;
      entries.push({
        name: Buffer.from(`${top}/${rel}`, 'utf8'),
        crc: crc32(raw) >>> 0,
        size: raw.length,
        data: method === 8 ? deflated : raw,
        method,
        ...dos(st.mtime),
      });
    }
  };
  await walk(root);

  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(e.dosTime, 10);
    local.writeUInt16LE(e.dosDate, 12);
    local.writeUInt32LE(e.crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.size, 22);
    local.writeUInt16LE(e.name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, e.name, e.data);

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4); // made by
    c.writeUInt16LE(20, 6); // needed
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(e.method, 10);
    c.writeUInt16LE(e.dosTime, 12);
    c.writeUInt16LE(e.dosDate, 14);
    c.writeUInt32LE(e.crc, 16);
    c.writeUInt32LE(e.data.length, 20);
    c.writeUInt32LE(e.size, 24);
    c.writeUInt16LE(e.name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, e.name);
    offset += 30 + e.name.length + e.data.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return { bytes: new Uint8Array(Buffer.concat([...parts, ...central, end])), files: entries.length, skipped };
}
