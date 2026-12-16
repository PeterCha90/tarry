import type { z } from 'zod';
import type { Sb } from '../supabase.js';
import type { OgMetadata } from '../net/og.js';
import type { ConfirmBroker, RenderSession } from './render.js';
import type { Language } from '@tarry/shared';
import type { Catalog } from '../catalog/registry.js';
import type { WikiService } from '../wiki/service.js';
import type { GmailService } from '../gmail/service.js';
import type { StorageUploader } from '../storage/relay.js';
import type { BrowserKind } from '../browser/detect.js';
import type { BrowserDriver } from '../browser/driver.js';
import type { SecretVault } from '../secrets/vault.js';

export interface ToolResult {
  text: string;
  isError?: boolean;
}

/** Everything a tool handler may touch for one run (built per job; the MCP bearer token maps to it). */
export interface ToolContext {
  userId: string;
  deviceId: string;
  sb: Sb;
  timezone: string;
  now(): Date;
  conversationId: string | null;
  runId: string;
  signal: AbortSignal;
  render: RenderSession;
  confirm: ConfirmBroker;
  /** OG metadata fetcher (SSRF-guarded in production, injectable for tests). */
  fetchOg(url: string): Promise<OgMetadata & { ok: boolean }>;
  /** How long confirm_action waits for the user. */
  confirmTimeoutMs: number;
  catalog: Catalog;
  /** The user's language: user-visible tool text and new category names follow it. Default Korean. */
  lang?: Language;
  /** The wiki on this PC (search_wiki, read_wiki_page). Missing or off: those tools say so. */
  wiki?: WikiService;
  /** The user's Gmail connection on this PC (gmail_* tools). Missing: they say Gmail is not connected. */
  gmail?: GmailService;
  /** Where the PC keeps files that came with messages (a stored file's text is read from here). */
  attachmentsDir?: string;
  /** The run's working folder (the chosen workspace, or the private assistant folder): save_to_storage takes files from here and from `folders`. */
  workDir?: string;
  /** Other folders the user allowed in Settings (real paths). */
  folders?: string[];
  /** Puts files on the relay for 저장소 (save_to_storage). Missing when no relay is configured. */
  storage?: StorageUploader;
  /** Where the PC app saves stored files (default `~/Downloads/Tarry`). */
  downloadsDir?: string;
  /** Which browser this PC can drive for public-document tasks (ego lite first, then Aside); null/missing: none. */
  browser?: BrowserKind | null;
  /** Types sealed values into the browser (browser_fill_secret). */
  driver?: BrowserDriver;
  /** Holds the identity values the user submitted (never given to the model). */
  vault?: SecretVault;
  /** Where small PC state files live (gov.json). */
  stateDir?: string;
  /** How long request_identity / request_captcha wait for the user (default 10 minutes). */
  govWaitMs?: number;
  /** When the 정부24 tools open (ms since epoch). Default GOV_OPENS_AT: the privacy policy section takes effect then. */
  govOpensAt?: number;
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** Override for the advertised JSON Schema (render_ui uses a compact one). */
  jsonSchema?: Record<string, unknown>;
  handler(ctx: ToolContext, args: z.infer<S>): Promise<ToolResult>;
}

export const ok = (text: string): ToolResult => ({ text });
export const fail = (text: string): ToolResult => ({ text, isError: true });

/** Identity helper so each tool's handler gets its args type inferred from the schema. */
export function defineTool<S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> {
  return def;
}
