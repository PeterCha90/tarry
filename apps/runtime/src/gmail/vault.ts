import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** What the sealed file holds. The refresh token is the only secret; it never leaves this PC. */
export interface GmailVaultPayload {
  refreshToken: string;
  email: string;
  scope: string;
  connectedAt: string;
}

/** Decode the base64 vault key; a key that is not exactly 32 bytes is no key. */
export function parseKey(keyB64: string): Buffer | null {
  const key = Buffer.from(keyB64, 'base64');
  return key.length === 32 ? key : null;
}

/** AES-256-GCM seal (random 12-byte IV). Returns the file text `{v:1, iv, tag, data}` (all base64). */
export function seal(keyB64: string, plaintext: string): string {
  const key = parseKey(keyB64);
  if (!key) throw new Error('vault key must be 32 bytes (base64)');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}

/** Opens a sealed blob. Any problem (wrong key, tampering, bad shape) gives null, never a throw. */
export function open(keyB64: string, blob: string): string | null {
  try {
    const key = parseKey(keyB64);
    const j = JSON.parse(blob) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
    if (!key || j.v !== 1 || typeof j.iv !== 'string' || typeof j.tag !== 'string' || typeof j.data !== 'string') return null;
    const iv = Buffer.from(j.iv, 'base64');
    const tag = Buffer.from(j.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function vaultPath(stateDir: string, userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error('invalid user id');
  return join(stateDir, 'gmail', `${userId}.json`);
}

/** The stored connection, or null when there is none or the file cannot be opened. */
export async function readVault(stateDir: string, userId: string, keyB64: string): Promise<GmailVaultPayload | null> {
  let text: string;
  try {
    text = await readFile(vaultPath(stateDir, userId), 'utf8');
  } catch {
    return null;
  }
  const plain = open(keyB64, text);
  if (plain === null) return null;
  try {
    const p = JSON.parse(plain) as Partial<GmailVaultPayload>;
    if (typeof p.refreshToken !== 'string' || !p.refreshToken || typeof p.email !== 'string') return null;
    return { refreshToken: p.refreshToken, email: p.email, scope: String(p.scope ?? ''), connectedAt: String(p.connectedAt ?? '') };
  } catch {
    return null;
  }
}

export async function writeVault(stateDir: string, userId: string, keyB64: string, payload: GmailVaultPayload): Promise<void> {
  const file = vaultPath(stateDir, userId);
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => undefined);
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, seal(keyB64, JSON.stringify(payload)), { mode: 0o600 });
  await chmod(tmp, 0o600).catch(() => undefined);
  await rename(tmp, file);
}

export async function deleteVault(stateDir: string, userId: string): Promise<void> {
  await rm(vaultPath(stateDir, userId), { force: true });
}
