import { DEFAULT_LANGUAGE, type BuiltinTool, type Language } from '@tarry/shared';
import { rt, type RtKey } from '../i18n.js';
import type { ControlCommand } from '../http/server.js';
import { TOOL_DEFS } from '../tools/handlers.js';
import { CatalogError, type Catalog } from './registry.js';
import type { CatalogErrorCode } from './types.js';

const CATALOG_ACTIONS = ['catalog_get', 'skill_install', 'skill_remove', 'mcp_add', 'mcp_remove', 'catalog_set_enabled', 'catalog_import'] as const;
type CatalogCommand = Extract<ControlCommand, { action: (typeof CATALOG_ACTIONS)[number] }>;

export const isCatalogCommand = (cmd: ControlCommand): cmd is CatalogCommand => (CATALOG_ACTIONS as readonly string[]).includes(cmd.action);

// Typed so a new CatalogErrorCode cannot compile without a message.
const ERROR_KEYS: Record<CatalogErrorCode, RtKey> = {
  invalid_name: 'catalogErr_invalid_name',
  reserved: 'catalogErr_reserved',
  exists: 'catalogErr_exists',
  not_found: 'catalogErr_not_found',
  bad_skill: 'catalogErr_bad_skill',
  too_large: 'catalogErr_too_large',
  multiple: 'catalogErr_multiple',
  download_failed: 'catalogErr_download_failed',
  unsafe_archive: 'catalogErr_unsafe_archive',
};

/** A skill source may be a URL with credentials; messages go back over HTTP, so drop userinfo, query and fragment. */
export function scrubUrls(text: string): string {
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, (raw) => {
    try {
      const u = new URL(raw);
      u.username = '';
      u.password = '';
      u.search = '';
      u.hash = '';
      return u.toString();
    } catch {
      return '[url]';
    }
  });
}

/** First sentence of a tool description, for the Settings list. */
export function builtinTools(): BuiltinTool[] {
  return TOOL_DEFS.map((t) => ({
    name: t.name,
    description: /^[\s\S]*?[.!?。](?=\s|$)/.exec(t.description)?.[0].trim() ?? t.description.trim(),
  }));
}

/** Runs a catalog command. A CatalogError is rethrown as a plain Error in the user's language. */
export async function catalogControl(catalog: Catalog, cmd: CatalogCommand, lang: Language = DEFAULT_LANGUAGE): Promise<Record<string, unknown>> {
  try {
    switch (cmd.action) {
      case 'catalog_get':
        return { catalog: { ...(await catalog.list()), builtin: builtinTools() } };
      case 'skill_install':
        return { skill: await catalog.installSkill(cmd.source, { replace: cmd.replace }) };
      case 'skill_remove':
        await catalog.removeSkill(cmd.name);
        return { removed: cmd.name };
      case 'mcp_add':
        return { mcp: await catalog.addMcp(cmd.name, cmd.server, { replace: cmd.replace }) };
      case 'mcp_remove':
        await catalog.removeMcp(cmd.name);
        return { removed: cmd.name };
      case 'catalog_set_enabled':
        await catalog.setEnabled(cmd.kind, cmd.name, cmd.enabled);
        return { ok: true };
      case 'catalog_import': {
        const r = await catalog.importFound(cmd.kind, cmd.name);
        return cmd.kind === 'skill' ? { skill: r } : { mcp: r };
      }
    }
  } catch (e) {
    if (e instanceof CatalogError) throw new Error(rt(lang, ERROR_KEYS[e.code] ?? 'catalogErr_unknown', { detail: scrubUrls(e.message) }));
    throw e;
  }
}
