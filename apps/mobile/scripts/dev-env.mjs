#!/usr/bin/env node
/**
 * Writes apps/mobile/.env.local from the running local Supabase stack (`supabase status -o env`).
 *
 *   node scripts/dev-env.mjs                  # LAN IP of this Mac: works on a physical phone and the simulator
 *   node scripts/dev-env.mjs --host ios       # localhost (iOS simulator shares the Mac's network)
 *   node scripts/dev-env.mjs --host android   # 10.0.2.2 (Android emulator -> host loopback)
 *   node scripts/dev-env.mjs --host 192.168.0.5
 *   node scripts/dev-env.mjs --relay http://127.0.0.1:8787   # relay URL (default: <host>:8787, `wrangler dev`)
 *   node scripts/dev-env.mjs --workdir /path/to/repo         # where `supabase status` runs (default: repo root)
 *
 * The anon key is public by design (RLS protects the data); the service role key is never written.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import lib from './dev-env-lib.cjs';

const { resolveHost, parseStatusEnv, buildEnvFile } = lib;

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main() {
  const host = resolveHost(arg('host'));
  const workdir = resolve(arg('workdir') ?? process.env.SUPABASE_WORKDIR ?? resolve(appDir, '../..'));
  let raw;
  try {
    raw = execFileSync('supabase', ['status', '-o', 'env'], { cwd: workdir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    console.error('`supabase status -o env` failed. Is the local stack running (supabase start)?');
    console.error(String(e.stderr ?? e.message));
    process.exit(1);
  }
  const status = parseStatusEnv(raw);
  const anonKey = status.ANON_KEY ?? status.PUBLISHABLE_KEY;
  if (!status.API_URL || !anonKey) {
    console.error('API_URL / ANON_KEY missing from `supabase status` output.');
    process.exit(1);
  }
  const relayUrl = arg('relay') ?? `http://${host}:8787`;
  const file = buildEnvFile({ apiUrl: status.API_URL, anonKey, relayUrl, host });
  const target = resolve(appDir, '.env.local');
  writeFileSync(target, file);
  console.log(`wrote ${target}`);
  console.log(file.split('\n').filter((l) => !l.startsWith('#') && !l.includes('ANON_KEY')).join('\n'));
}

main();
