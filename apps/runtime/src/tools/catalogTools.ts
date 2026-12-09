import { z } from 'zod';
import type { McpServerSpec, McpType } from '@tarry/shared';
import { CatalogError } from '../catalog/registry.js';
import { mcpTarget, stripQuery } from '../catalog/target.js';
import { rt } from '../i18n.js';
import { errMessage, createLogger } from '../log.js';
import { askApproval } from './approval.js';
import { defineTool, fail, ok, type ToolContext, type ToolResult } from './types.js';

const json = (v: unknown) => JSON.stringify(v);

const nameField = z.string().trim().min(1).max(64);

const log = createLogger('warn');

const MAX_DESCRIPTION = 300;
// The card is what the user approves, so it shows the whole command or refuses; it never cuts the tail.
const MAX_TARGET_CHARS = 2000;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A throwing cleanup must not hide the install result; the temp folder is the only thing left behind. */
async function safeCleanup(cleanup: () => Promise<void>): Promise<void> {
  try {
    await cleanup();
  } catch (e) {
    log.warn('could not clean up staged skill', { error: errMessage(e) });
  }
}

const visibleOrigin = (origin: string) => (/^https?:\/\//i.test(origin) ? stripQuery(origin) : origin);

function catalogFailure(ctx: ToolContext, e: unknown, name: string): ToolResult {
  if (!(e instanceof CatalogError)) throw e;
  switch (e.code) {
    case 'multiple': {
      const choices = (Array.isArray(e.details) ? e.details : [])
        .map((d: { name?: unknown; path?: unknown }) => `- ${String(d.name)}: ${String(d.path)}`)
        .join('\n');
      return fail(rt(ctx.lang, 'catalogMultiple', { choices }));
    }
    case 'invalid_name':
      return fail(rt(ctx.lang, 'catalogInvalidName'));
    case 'reserved':
      return fail(rt(ctx.lang, 'catalogReserved', { name }));
    case 'exists':
      return fail(rt(ctx.lang, 'catalogExists', { name }));
    case 'not_found':
      return fail(rt(ctx.lang, 'catalogNotFound', { name }));
    case 'bad_skill':
      return fail(rt(ctx.lang, 'catalogBadSkill'));
    case 'too_large':
      return fail(rt(ctx.lang, 'catalogTooLarge'));
    case 'download_failed':
      return fail(rt(ctx.lang, 'catalogDownloadFailed'));
    case 'unsafe_archive':
      return fail(rt(ctx.lang, 'catalogUnsafeArchive'));
    default:
      return fail(rt(ctx.lang, 'catalogFailed'));
  }
}

/** null means approved; anything else is the result to return and nothing may change. */
async function approve(
  ctx: ToolContext,
  card: { title: string; description: string; risk: 'medium' | 'high' },
): Promise<ToolResult | null> {
  const asked = await askApproval(ctx, card);
  if ('error' in asked) return fail(rt(ctx.lang, 'confirmCardFailed', { error: asked.error }));
  if (asked.decision === 'approved') return null;
  return fail(json({ decision: asked.decision, instruction: rt(ctx.lang, 'doNotRun') }));
}

const listCapabilities = defineTool({
  name: 'list_capabilities',
  description:
    'Lists the skills and MCP servers Tarry has installed, plus skills and MCP servers found on this PC (for example from Claude Code) that can be imported. ' +
    'Call it before installing or removing something so you use the exact names.',
  schema: z.object({}),
  async handler(ctx) {
    const c = await ctx.catalog.list();
    return ok(
      json({
        skills: c.skills.map((s) => ({ name: s.name, description: s.description, enabled: s.enabled, source: s.source })),
        mcp: c.mcp.map((m) => ({ name: m.name, type: m.type, enabled: m.enabled, target: m.target })),
        found: {
          skills: c.found.skills.map((s) => ({ name: s.name, description: s.description, from: s.from })),
          mcp: c.found.mcp.map((m) => ({ name: m.name, type: m.type, target: m.target, from: m.from })),
        },
      }),
    );
  },
});

const installSkill = defineTool({
  name: 'install_skill',
  description:
    'Installs an agent skill after the user approves a card. source is a local folder path, or a GitHub URL (repository, or a folder inside it). ' +
    'If the user names a skill without giving a link, search the web for its GitHub URL first. ' +
    'If the repository holds several skills, the result lists them: ask the user which one, then call again with that skill\'s path. ' +
    'Set replace to true only when the user wants to overwrite an installed skill of the same name.',
  schema: z.object({ source: z.string().trim().min(1).max(2000), replace: z.boolean().optional() }),
  async handler(ctx, a) {
    let staged;
    try {
      staged = await ctx.catalog.stageSkill(a.source);
    } catch (e) {
      return catalogFailure(ctx, e, a.source);
    }
    try {
      const exists = (await ctx.catalog.list()).skills.some((s) => s.name === staged.name);
      if (!a.replace && exists) {
        return fail(rt(ctx.lang, 'catalogExists', { name: staged.name }));
      }
      const denied = await approve(ctx, {
        title: rt(ctx.lang, 'catalogInstallTitle', { name: staged.name }),
        description: [
          rt(ctx.lang, 'catalogInstallDesc', {
            description: clip(staged.description, MAX_DESCRIPTION),
            origin: visibleOrigin(staged.origin),
          }),
          ...(a.replace && exists ? [rt(ctx.lang, 'catalogReplaceSkill')] : []),
        ].join('\n'),
        risk: 'high',
      });
      if (denied) return denied;
      await ctx.catalog.commitSkill(staged, { replace: a.replace });
      return ok(rt(ctx.lang, 'catalogInstalled', { name: staged.name }));
    } catch (e) {
      return catalogFailure(ctx, e, staged.name);
    } finally {
      await safeCleanup(() => staged.cleanup());
    }
  },
});

const addMcpServer = defineTool({
  name: 'add_mcp_server',
  description:
    'Adds an MCP server after the user approves a card. For a local program give type "stdio" with command, args and env; for a remote server give type "http" or "sse" with url and headers. ' +
    'To copy a server the user already set up in Claude Code, set import_from_claude_code to true and give only its name (see list_capabilities). ' +
    'If the user names a server without details, search the web for how to run it. Set replace to true only to overwrite one with the same name. ' +
    'Never repeat env or header values back to the user.',
  schema: z.object({
    name: nameField,
    type: z.enum(['stdio', 'http', 'sse']).optional(),
    command: z.string().trim().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    url: z.string().trim().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    import_from_claude_code: z.boolean().optional(),
    replace: z.boolean().optional(),
  }),
  async handler(ctx, a) {
    let spec: McpServerSpec | null = null;
    let type: McpType;
    let target: string;
    const lines: string[] = [];
    if (a.import_from_claude_code) {
      if (a.replace) return fail(rt(ctx.lang, 'catalogImportNoReplace'));
      const hit = (await ctx.catalog.list()).found.mcp.find((m) => m.name === a.name);
      if (!hit) return fail(rt(ctx.lang, 'catalogMcpImportNotFound', { name: a.name }));
      type = hit.type;
      target = hit.target ?? a.name;
    } else {
      type = a.type ?? (a.url && !a.command ? 'http' : 'stdio');
      if (!a.command && !a.url) return fail(rt(ctx.lang, 'catalogMcpNeedsTarget'));
      if (type === 'stdio') {
        if (a.url || a.headers) return fail(rt(ctx.lang, 'catalogMcpConflict'));
        if (!a.command) return fail(rt(ctx.lang, 'catalogMcpNeedsCommand'));
        spec = { type, command: a.command, ...(a.args && { args: a.args }), ...(a.env && { env: a.env }) };
        if (a.env && Object.keys(a.env).length) lines.push(rt(ctx.lang, 'catalogEnvNames', { names: Object.keys(a.env).join(', ') }));
      } else {
        if (a.command || a.args || a.env) return fail(rt(ctx.lang, 'catalogMcpConflict'));
        if (!a.url) return fail(rt(ctx.lang, 'catalogMcpNeedsUrl'));
        spec = { type, url: a.url, ...(a.headers && { headers: a.headers }) };
        if (a.headers && Object.keys(a.headers).length) lines.push(rt(ctx.lang, 'catalogHeaderNames', { names: Object.keys(a.headers).join(', ') }));
      }
      target = mcpTarget(spec);
    }
    target = target.replace(/\s+/g, ' ').trim();
    if (target.length > MAX_TARGET_CHARS) return fail(rt(ctx.lang, 'catalogTargetTooLong', { max: MAX_TARGET_CHARS }));
    try {
      const exists = (await ctx.catalog.list()).mcp.some((m) => m.name === a.name);
      if (!a.replace && exists) return fail(rt(ctx.lang, 'catalogExists', { name: a.name }));
      if (a.replace && exists) lines.push(rt(ctx.lang, 'catalogReplaceMcp'));
      const denied = await approve(ctx, {
        title: rt(ctx.lang, 'catalogAddMcpTitle', { name: a.name }),
        description: [`${type} · ${target}`, ...lines].join('\n'),
        risk: 'high',
      });
      if (denied) return denied;
      if (spec) await ctx.catalog.addMcp(a.name, spec, { replace: a.replace });
      else await ctx.catalog.importFound('mcp', a.name);
      return ok(rt(ctx.lang, 'catalogMcpAdded', { name: a.name }));
    } catch (e) {
      return catalogFailure(ctx, e, a.name);
    }
  },
});

const removeSkill = defineTool({
  name: 'remove_skill',
  description: 'Removes an installed skill after the user approves a card. Use the exact name from list_capabilities.',
  schema: z.object({ name: nameField }),
  async handler(ctx, a) {
    if (!(await ctx.catalog.list()).skills.some((s) => s.name === a.name)) return fail(rt(ctx.lang, 'catalogNotFound', { name: a.name }));
    const denied = await approve(ctx, {
      title: rt(ctx.lang, 'catalogRemoveSkillTitle', { name: a.name }),
      description: rt(ctx.lang, 'catalogRemoveDesc', { name: a.name }),
      risk: 'medium',
    });
    if (denied) return denied;
    try {
      await ctx.catalog.removeSkill(a.name);
      return ok(rt(ctx.lang, 'catalogRemoved', { name: a.name }));
    } catch (e) {
      return catalogFailure(ctx, e, a.name);
    }
  },
});

const removeMcpServer = defineTool({
  name: 'remove_mcp_server',
  description: 'Removes an added MCP server after the user approves a card. Use the exact name from list_capabilities.',
  schema: z.object({ name: nameField }),
  async handler(ctx, a) {
    if (!(await ctx.catalog.list()).mcp.some((m) => m.name === a.name)) return fail(rt(ctx.lang, 'catalogNotFound', { name: a.name }));
    const denied = await approve(ctx, {
      title: rt(ctx.lang, 'catalogRemoveMcpTitle', { name: a.name }),
      description: rt(ctx.lang, 'catalogRemoveDesc', { name: a.name }),
      risk: 'medium',
    });
    if (denied) return denied;
    try {
      await ctx.catalog.removeMcp(a.name);
      return ok(rt(ctx.lang, 'catalogRemoved', { name: a.name }));
    } catch (e) {
      return catalogFailure(ctx, e, a.name);
    }
  },
});

export const catalogTools = [listCapabilities, installSkill, addMcpServer, removeSkill, removeMcpServer];
