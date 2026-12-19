import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { EngineSchema } from '@tarry/shared';

/**
 * Runtime configuration. Delivered as JSON on stdin or via `--config <path>`.
 * Secrets (tokens, keys) never come from env or argv.
 */
export const ConfigSchema = z.object({
  supabase: z.object({
    url: z.url(),
    anonKey: z.string().min(1),
  }),
  /** The signed-in user's session (the runtime acts as the user, RLS applies). */
  session: z.object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
  }),
  device: z.object({
    id: z.guid(),
    /** Ed25519 secret key (base64). Used to sanity-check against devices.public_key. */
    privateKey: z.string().min(1).optional(),
  }),
  engines: z
    .object({
      anthropicApiKey: z.string().min(1).optional(),
      openaiApiKey: z.string().min(1).optional(),
      ollamaUrl: z.url().default('http://127.0.0.1:11434'),
      ollamaModel: z.string().min(1).optional(),
      claudeModel: z.string().min(1).optional(),
      /** Model for the short background jobs (wiki, summaries, titles). Default: a small model, see modelFor(). */
      claudeBackgroundModel: z.string().min(1).optional(),
      /** Per-task models. Unset: fall back as described in modelFor(). */
      claudeWikiModel: z.string().min(1).optional(),
      claudeLightModel: z.string().min(1).optional(),
      codexWikiModel: z.string().min(1).optional(),
      codexLightModel: z.string().min(1).optional(),
      /** A chat session whose context grew past this many tokens is not continued: the next message starts a new one. */
      sessionMaxContextTokens: z.number().int().positive().default(80_000),
      codexModel: z.string().min(1).optional(),
      /** How hard the chat model thinks. Unset: the engine's own default. Background jobs never use these. */
      claudeEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
      codexEffort: z.enum(['low', 'medium', 'high']).optional(),
      /** Ollama thinking on or off, for models that can think. Unset: the model's default. */
      ollamaThink: z.boolean().optional(),
      /** Engine used when a job does not name one. */
      defaultEngine: EngineSchema.optional(),
      /** Explicit binary paths (otherwise looked up on PATH). */
      claudePath: z.string().optional(),
      codexPath: z.string().optional(),
      /** Claude Code tool allowlist (headless mode denies everything else). */
      claudeAllowedTools: z.array(z.string()).default(['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch']),
      claudePermissionMode: z.enum(['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan']).optional(),
      codexSandbox: z.enum(['read-only', 'workspace-write']).default('workspace-write'),
      allowWrites: z.boolean().default(true),
      /** Hard wall-clock limit for one run. */
      runTimeoutMs: z.number().int().positive().default(30 * 60_000),
    })
    .default(() => ({
      ollamaUrl: 'http://127.0.0.1:11434',
      claudeAllowedTools: ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
      codexSandbox: 'workspace-write' as const,
      allowWrites: true,
      sessionMaxContextTokens: 80_000,
      runTimeoutMs: 30 * 60_000,
    })),
  memory: z
    .object({
      /** Master switch (MEM-8). */
      enabled: z.boolean().default(true),
      binaryPath: z.string().optional(),
      dataDir: z.string().optional(),
      token: z.string().min(1).optional(),
      /** Fixed port for the ai-memory server; random free port when omitted. */
      port: z.number().int().min(1).max(65535).optional(),
      /** Use an already running ai-memory instead of spawning one. */
      baseUrl: z.url().optional(),
      workspace: z.string().default('tarry'),
      /** Override the ai-memory `serve` arguments ({bind}, {port}, {dataDir} are substituted). */
      serveArgs: z.array(z.string()).optional(),
    })
    .default(() => ({ enabled: true, workspace: 'tarry' })),
  /** Folders engines may use as cwd. Empty = only the private assistant sandbox directory. */
  workspaces: z.array(z.string()).default([]),
  /** Key that seals the Gmail refresh token on disk (base64, 32 bytes). Kept in the OS keychain by the PC app. */
  vault: z.object({ key: z.string().min(1) }).optional(),
  /** Google "Desktop app" OAuth client for the Gmail connection (the secret of an installed app is not confidential). */
  google: z.object({ desktopClientId: z.string().min(1).optional(), desktopClientSecret: z.string().min(1).optional() }).optional(),
  /** Where session ids / revoked markers live. Default `~/.tarry/runtime`. */
  stateDir: z.string().optional(),
  /** The file relay (e.g. https://relay.tarry.here): save_to_storage uploads there. Without it the tool says it can't. */
  relayUrl: z.url().optional(),
  /** Plain copies of chat attachments written by the PC app. Default `~/.tarry/attachments`. */
  attachmentsDir: z.string().optional(),
  /** Skill folders and the registry live here. Default: ~/.tarry/agent. */
  agentDir: z.string().optional(),
  http: z
    .object({
      port: z.number().int().min(0).max(65535).default(0),
      mcpPort: z.number().int().min(0).max(65535).default(0),
      /** Per-launch bearer token. Generated when omitted and announced in the `ready` status line. */
      controlToken: z.string().min(16).optional(),
      /** Extra CORS origins allowed for /events (Tauri webview origins are built in). */
      allowedOrigins: z.array(z.string()).default([]),
    })
    .default(() => ({ port: 0, mcpPort: 0, allowedOrigins: [] })),
  /** Device heartbeat / revocation check period (default 30 s per PRD; lower only in tests). */
  heartbeatMs: z.number().int().min(100).default(30_000),
  /** IANA timezone used to interpret natural-language dates. Default: the system timezone. */
  timezone: z.string().optional(),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type RuntimeConfig = z.infer<typeof ConfigSchema>;
export type RuntimeConfigInput = z.input<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function parseConfig(raw: unknown): RuntimeConfig {
  const r = ConfigSchema.safeParse(raw);
  if (!r.success) throw new ConfigError(z.prettifyError(r.error));
  return r.data;
}

export function resolveStateDir(config: RuntimeConfig): string {
  return config.stateDir ?? join(homedir(), '.tarry', 'runtime');
}

export function resolveAttachmentsDir(config: RuntimeConfig): string {
  return config.attachmentsDir ?? join(homedir(), '.tarry', 'attachments');
}

/** Deep merge for `reload_config` patches (arrays are replaced). */
export function mergeConfig(base: unknown, patch: unknown): unknown {
  if (isObj(base) && isObj(patch)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(patch)) {
      // null takes a setting back to its default (JSON has no undefined)
      if (v === null) delete out[k];
      else out[k] = k in base ? mergeConfig(base[k], v) : v;
    }
    return out;
  }
  return patch === undefined ? base : patch;
}
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface CliArgs {
  configPath?: string;
}

export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') out.configPath = argv[++i];
    else if (a?.startsWith('--config=')) out.configPath = a.slice('--config='.length);
  }
  return out;
}

/**
 * Read one JSON document from stdin. Returns as soon as the buffer parses as complete JSON (so the host
 * may keep the pipe open and use its closing as the "parent died" signal), otherwise at EOF.
 */
export async function readStdin(stream: NodeJS.ReadableStream = process.stdin, maxBytes = 1_000_000): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let text = '';
    let n = 0;
    const finish = (err?: Error) => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onErr);
      if (err) reject(err);
      else resolve(text);
    };
    const onData = (c: Buffer | string) => {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
      n += b.length;
      if (n > maxBytes) return finish(new ConfigError('config on stdin is too large'));
      text += b.toString('utf8');
      try {
        JSON.parse(text);
        finish();
      } catch {
        /* incomplete: keep reading */
      }
    };
    const onEnd = () => finish();
    const onErr = (e: Error) => finish(e);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onErr);
  });
}

/** Load config from `--config <path>` or, when absent, from stdin (JSON until EOF). */
export async function loadRawConfig(args: CliArgs, stdin?: NodeJS.ReadableStream): Promise<unknown> {
  const text = args.configPath ? await readFile(args.configPath, 'utf8') : await readStdin(stdin);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`config is not valid JSON: ${(e as Error).message}`);
  }
}
