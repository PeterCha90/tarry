import type { McpServerSpec } from '@tarry/shared';

/** Without a parseable URL we cannot tell userinfo from path, so everything up to the last "@" goes. */
function stripUnparseable(url: string): string {
  const noTail = url.split(/[?#]/)[0] ?? url;
  const at = noTail.lastIndexOf('@');
  const scheme = noTail.indexOf('://');
  return at > scheme && scheme >= 0 ? `${noTail.slice(0, scheme + 3)}…@${noTail.slice(at + 1)}` : noTail;
}

export function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return stripUnparseable(url);
  }
}

const SECRET_NAME = /token|key|secret|passw(?:or)?d|pwd|auth|credential|cookie|session|(?:^|[-_.])(?:pat|bearer)(?:$|[-_.])/i;
const HEADER_FLAG = /^--?h(?:eaders?)?$|^--headers?$/i;
const FLAG_ASSIGNMENT = /^(--[A-Za-z][\w.-]*)=([\s\S]*)$/;
const ENV_ASSIGNMENT = /^([A-Z][A-Z0-9_]*)=/;
const ASSIGNMENT = /^([A-Za-z_][\w.-]*)=([\s\S]*)$/;
const HARMLESS_VALUE = /^(?:\d+|true|false|(?:\/|\.\/|\.\.\/|~)\S*)$/i;
// A query, a nested assignment or userinfo can carry a credential inside an otherwise path-looking value.
const CARRIES_SECRET_SHAPE = /[?=@]/;

/** Masks what looks like a credential inside any string that is shown; free-form secrets with no known shape stay. */
function scrub(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, (url) => stripQuery(url))
    .replace(/(authorization\s*:\s*)[^'"]*/gi, '$1…')
    .replace(/\b(Bearer|Basic)\s+[^\s'"]+/gi, '$1 …')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-…')
    .replace(/\b(ghp|gho)_[A-Za-z0-9]{8,}/g, '$1_…')
    .replace(/\bgithub_pat_\w{8,}/g, 'github_pat_…')
    .replace(/\bxox[abp]-[\w-]{8,}/g, (m) => `${m.slice(0, 5)}…`)
    .replace(/\bAKIA[0-9A-Z]{8,}/g, 'AKIA…');
}

const isHeaderFlag = (flag: string) => HEADER_FLAG.test(flag);

function maskHeader(value: string): string {
  const m = /^([^:\s]+)\s*:/.exec(value);
  return m ? `${m[1]}: …` : '…';
}

/** Args are the code that runs, so they are shown, but anything that looks like a secret is masked. */
function maskArgs(args: string[]): string[] {
  let pending: 'secret' | 'header' | null = null;
  return args.map((arg) => {
    if (pending) {
      const out = pending === 'header' ? maskHeader(arg) : '…';
      pending = null;
      return out;
    }
    const env = ENV_ASSIGNMENT.exec(arg);
    if (env) return `${env[1]}=…`;
    const flag = FLAG_ASSIGNMENT.exec(arg);
    if (flag) {
      const [, name = '', value = ''] = flag;
      if (isHeaderFlag(name)) return `${name}=${maskHeader(value)}`;
      const harmless = !SECRET_NAME.test(name) && HARMLESS_VALUE.test(value) && !CARRIES_SECRET_SHAPE.test(value);
      return harmless ? `${name}=${scrub(value)}` : `${name}=…`;
    }
    const assignment = ASSIGNMENT.exec(arg);
    if (assignment && SECRET_NAME.test(assignment[1]!)) return `${assignment[1]}=…`;
    if (arg.startsWith('-')) {
      if (isHeaderFlag(arg)) pending = 'header';
      else if (SECRET_NAME.test(arg)) pending = 'secret';
    }
    return scrub(arg);
  });
}

/** What the user sees for an MCP server: command plus masked args, or the URL without query, userinfo and fragment. */
export function mcpTarget(spec: McpServerSpec): string {
  return spec.type === 'stdio' ? [scrub(spec.command), ...maskArgs(spec.args ?? [])].join(' ') : stripQuery(spec.url);
}

/** Codex has no sse transport. */
export function codexSupports(spec: McpServerSpec): boolean {
  return spec.type === 'stdio' || spec.type === 'http';
}
