import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Language } from '@tarry/shared';
import { rt } from '../i18n.js';
import { EngineError } from './types.js';

/**
 * Variables that could switch an engine to a different auth mode, account, config dir, model or
 * billing route; we set exactly what we need. All of CLAUDE_* goes: when Tarry is started from a
 * shell that runs inside another Claude Code session, that session's CLAUDE_CONFIG_DIR,
 * CLAUDE_CODE_ENTRYPOINT, session ids etc. would otherwise make the engine use another profile
 * (its default model, its settings) instead of the user's API key setup.
 */
const STRIPPED_ENV = /^(ANTHROPIC_|OPENAI_|CODEX_|CLAUDE_|CLAUDECODE$|AWS_BEARER|SUPABASE_|TARRY_)/;

export function childEnv(extra: Record<string, string | undefined>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && !STRIPPED_ENV.test(k)) env[k] = v;
  }
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) env[k] = v;
  return env;
}

export async function findOnPath(bin: string, pathVar = process.env.PATH ?? ''): Promise<string | null> {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathVar.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, bin + ext);
      try {
        await access(p, fsConstants.X_OK);
        return p;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

export async function resolveBinary(explicit: string | undefined, name: string): Promise<string | null> {
  if (explicit) {
    try {
      await access(explicit, fsConstants.X_OK);
      return explicit;
    } catch {
      return null;
    }
  }
  return findOnPath(name);
}

export interface RunProcessOptions {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin?: string;
  signal: AbortSignal;
  timeoutMs?: number;
  onLine(line: string): void;
  lang?: Language;
}

export interface RunProcessResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stderrTail: string;
}

/**
 * Spawn a CLI and stream its stdout line by line. Aborting (or timing out) sends SIGTERM, then SIGKILL.
 * Rejects with EngineError('aborted' | 'timeout') in those cases; a non-zero exit is reported in the result.
 */
export function runProcess(o: RunProcessOptions): Promise<RunProcessResult> {
  return new Promise<RunProcessResult>((resolve, reject) => {
    let child;
    try {
      child = spawn(o.cmd, o.args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return reject(new EngineError(rt(o.lang, 'spawnFailed', { error: (e as Error).message }), 'unavailable'));
    }
    let stderr = '';
    let killedBy: 'abort' | 'timeout' | null = null;
    let killTimer: NodeJS.Timeout | undefined;

    const kill = (why: 'abort' | 'timeout') => {
      if (killedBy) return;
      killedBy = why;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    };
    const onAbort = () => kill('abort');
    if (o.signal.aborted) kill('abort');
    else o.signal.addEventListener('abort', onAbort, { once: true });
    const timeout = o.timeoutMs ? setTimeout(() => kill('timeout'), o.timeoutMs) : undefined;

    child.stderr.on('data', (c: Buffer) => {
      stderr = (stderr + c.toString('utf8')).slice(-4000);
    });
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      if (line.trim()) o.onLine(line);
    });
    child.stdin.on('error', () => undefined); // EPIPE when the CLI exits early
    child.once('error', (e: NodeJS.ErrnoException) => {
      cleanup();
      reject(new EngineError(e.code === 'ENOENT' ? rt(o.lang, 'binaryNotFound', { cmd: o.cmd }) : e.message, 'unavailable'));
    });
    child.once('close', (code, sig) => {
      rl.close();
      cleanup();
      if (killedBy === 'abort') return reject(new EngineError(rt(o.lang, 'aborted'), 'aborted'));
      if (killedBy === 'timeout') return reject(new EngineError(rt(o.lang, 'timedOut'), 'timeout'));
      resolve({ code, signal: sig, stderrTail: stderr.trim() });
    });
    function cleanup() {
      o.signal.removeEventListener('abort', onAbort);
      if (timeout) clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
    }
    if (o.stdin !== undefined) child.stdin.end(o.stdin);
    else child.stdin.end();
  });
}

/** Run `<cmd> --version` with a short timeout. */
export function probeVersion(cmd: string, args = ['--version'], timeoutMs = 5000): Promise<string | undefined> {
  return new Promise((resolve) => {
    let out = '';
    const ac = new AbortController();
    runProcess({
      cmd,
      args,
      cwd: process.cwd(),
      env: childEnv({}),
      signal: ac.signal,
      timeoutMs,
      onLine: (l) => {
        if (!out) out = l.trim();
      },
    })
      .then(() => resolve(out || undefined))
      .catch(() => resolve(undefined));
  });
}
