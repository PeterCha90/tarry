import type { McpServerSpec } from '@tarry/shared';

export function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}

const SECRET_FLAG = /token|key|secret|password|auth/i;
const ASSIGNMENT = /^(-{0,2}[A-Za-z_][\w.-]*)=/;

/** Args are the code that runs, so they are shown, but anything that looks like a secret value is masked. */
function maskArgs(args: string[]): string[] {
  let afterSecretFlag = false;
  return args.map((arg) => {
    if (afterSecretFlag) {
      afterSecretFlag = false;
      return '…';
    }
    const assign = ASSIGNMENT.exec(arg);
    if (assign) return `${assign[1]}=…`;
    if (/^https?:\/\//i.test(arg)) return stripQuery(arg);
    afterSecretFlag = arg.startsWith('-') && SECRET_FLAG.test(arg);
    return arg;
  });
}

/** What the user sees for an MCP server: command plus masked args, or the URL without query, userinfo and fragment. */
export function mcpTarget(spec: McpServerSpec): string {
  return spec.type === 'stdio' ? [spec.command, ...maskArgs(spec.args ?? [])].join(' ') : stripQuery(spec.url);
}
