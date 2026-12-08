import type { ChatMessage } from '@/data/ports';
import { t } from '@/i18n';
import { latestStep } from '@/lib/workSteps';

export type ActivityKind = 'think' | 'search' | 'read' | 'code' | 'write';

export interface AgentActivity {
  kind: ActivityKind;
  /** Short sentence in the active language, e.g. "검색 중이에요" */
  label: string;
  /** Stable while the same step is running (message id + tool call id or phase); changes when the step changes */
  key: string;
}

const SEARCH = new Set(['websearch', 'webfetch', 'web_search', 'grep', 'glob', 'toolsearch', 'memory_search']);
const READ = new Set(['read', 'notebookread', 'list_todos', 'list_events', 'list_bookmarks', 'memory_list']);
const CODE = new Set(['bash', 'edit', 'multiedit', 'write', 'notebookedit', 'shell', 'exec', 'apply_patch', 'file_change', 'command_execution', 'local_shell', 'str_replace_editor']);

/** Maps a tool name (any engine, with or without an `mcp__<server>__` prefix) to the avatar's activity. */
export function activityKindForTool(name: string): ActivityKind {
  const n = name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').trim().toLowerCase();
  if (SEARCH.has(n) || n.includes('search') || n.includes('fetch')) return 'search';
  if (READ.has(n) || /^(list_|get_|read)/.test(n)) return 'read';
  if (CODE.has(n) || n.includes('shell') || n.includes('exec') || n.includes('patch')) return 'code';
  return 'write';
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

type Phrase = 'think' | 'search' | 'read' | 'code' | 'work' | 'answer';
const VARIANTS = 2;

function phrase(p: Phrase, key: string): string {
  return t(`activity.${p}${(hash(key) % VARIANTS) + 1}` as 'activity.think1');
}

export function describeActivity(messages: ChatMessage[]): AgentActivity | null {
  const last = messages[messages.length - 1];
  if (!last || last.role === 'user') return null;
  const running = last.toolCalls.some((c) => c.status === 'running');
  if (last.status !== 'streaming' && !running) return null;

  const call = running ? latestStep(last.toolCalls) : null;
  if (call) {
    const kind = activityKindForTool(call.name);
    const key = `${last.id}:${call.id}`;
    return { kind, key, label: phrase(kind === 'write' ? 'work' : kind, key) };
  }
  if (last.content.trim().length === 0) {
    const key = `${last.id}:think`;
    return { kind: 'think', key, label: phrase('think', key) };
  }
  const key = `${last.id}:answer`;
  return { kind: 'write', key, label: phrase('answer', key) };
}
