// The one thing remembered between 정부24 requests: the id of the last-used 간편인증 provider (never any identity value).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const file = (stateDir: string) => join(stateDir, 'gov.json');

/** Missing or corrupt file: null. */
export async function lastMethod(stateDir: string): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file(stateDir), 'utf8'));
    const v = (parsed as { lastMethod?: unknown } | null)?.lastMethod;
    return typeof v === 'string' && v !== '' ? v : null;
  } catch {
    return null;
  }
}

export async function rememberMethod(stateDir: string, id: string): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  await writeFile(file(stateDir), JSON.stringify({ lastMethod: id }), 'utf8');
}
