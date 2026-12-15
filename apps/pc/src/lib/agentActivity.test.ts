import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatMessage, ToolCallSummary } from '../data/ports';
import { activityKindForTool, describeActivity } from './agentActivity';
import { applyLanguage } from '../i18n';

const call = (id: string, name: string, status: ToolCallSummary['status'] = 'running'): ToolCallSummary => ({ id, name, summary: name, status });
const agent = (over: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: 'm1', role: 'agent', content: '', status: 'streaming', createdAt: '', engine: null, toolCalls: [], attachments: [], surfaceIds: [], delivery: null, ...over }) as ChatMessage;
const user = (over: Partial<ChatMessage> = {}): ChatMessage => agent({ id: 'u1', role: 'user', status: 'complete', ...over });

beforeEach(() => applyLanguage('ko', false));

describe('describeActivity', () => {
  it('is idle without messages, after a finished answer, or for a queued user message', () => {
    expect(describeActivity([])).toBeNull();
    expect(describeActivity([user(), agent({ status: 'complete', content: 'hi', toolCalls: [call('a', 'Bash', 'done')] })])).toBeNull();
    expect(describeActivity([agent({ status: 'complete' }), user({ delivery: 'queued' })])).toBeNull();
  });
  it('only the last message matters', () => {
    expect(describeActivity([agent({ toolCalls: [call('a', 'Bash')] }), user()])).toBeNull();
  });
  it('thinks before any text, answers once text streams', () => {
    expect(describeActivity([agent()])).toMatchObject({ kind: 'think', key: 'm1:think' });
    const a = describeActivity([agent({ content: '안녕' })]);
    expect(a).toMatchObject({ kind: 'write', key: 'm1:answer' });
    expect(['답을 쓰고 있어요', '답을 정리하고 있어요']).toContain(a!.label);
  });
  it('maps tool families', () => {
    const kind = (name: string) => describeActivity([agent({ toolCalls: [call('t', name)] })])!.kind;
    for (const n of ['WebSearch', 'WebFetch', 'web_search', 'Grep', 'Glob', 'ToolSearch', 'memory_search']) expect(kind(n)).toBe('search');
    for (const n of ['Read', 'NotebookRead', 'list_todos', 'list_events', 'list_bookmarks', 'memory_list']) expect(kind(n)).toBe('read');
    for (const n of ['Bash', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'shell', 'apply_patch', 'file_change']) expect(kind(n)).toBe('code');
    for (const n of ['create_todo', 'update_event', 'save_bookmark', 'memory_add', 'memory_delete', 'render_ui', 'TodoWrite', 'SomethingNew']) expect(kind(n)).toBe('write');
  });
  it('strips mcp prefixes and ignores case', () => {
    expect(activityKindForTool('mcp__tarry__list_todos')).toBe('read');
    expect(activityKindForTool('mcp__tarry__memory_search')).toBe('search');
    expect(activityKindForTool('mcp__tarry__create_todo')).toBe('write');
    expect(activityKindForTool('WEBSEARCH')).toBe('search');
  });
  it('the latest running tool wins and the key follows the step', () => {
    const msg = (calls: ToolCallSummary[]) => agent({ toolCalls: calls });
    const a = describeActivity([msg([call('a', 'Read'), call('b', 'Bash'), call('c', 'Grep', 'done')])])!;
    expect(a).toMatchObject({ kind: 'code', key: 'm1:b' });
    const b = describeActivity([msg([call('a', 'Read', 'done'), call('b', 'Bash', 'done'), call('c', 'Grep')])])!;
    expect(b).toMatchObject({ kind: 'search', key: 'm1:c' });
    expect(describeActivity([msg([call('a', 'Read'), call('b', 'Bash', 'done')])])!.key).toBe('m1:a');
  });
  it('a running tool keeps the activity even when the message is no longer streaming', () => {
    expect(describeActivity([agent({ status: 'complete', toolCalls: [call('a', 'Read')] })])?.kind).toBe('read');
  });
  it('picks the label deterministically from the key and varies across keys', () => {
    const m = [agent({ toolCalls: [call('a', 'WebSearch')] })];
    expect(describeActivity(m)!.label).toBe(describeActivity(m)!.label);
    const labels = new Set(Array.from({ length: 12 }, (_, i) => describeActivity([agent({ id: `x${i}`, toolCalls: [call('a', 'WebSearch')] })])!.label));
    expect(labels.size).toBe(2);
    for (const l of labels) expect(['검색 중이에요', '열심히 찾아보고 있어요']).toContain(l);
  });
  it('speaks the active language', async () => {
    await applyLanguage('en', false);
    expect(['Searching', 'Looking it up']).toContain(describeActivity([agent({ toolCalls: [call('a', 'Grep')] })])!.label);
    expect(['Thinking', 'Thinking it over']).toContain(describeActivity([agent()])!.label);
  });
});
