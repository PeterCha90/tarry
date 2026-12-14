import { describe, expect, it } from 'vitest';
import {
  ACTION_NAMES,
  ACTION_REQUIRED_CONTEXT,
  ActionSchema,
  buildAgentActionPayload,
  classifyAction,
  isLocalAction,
  resolveActionContext,
  type Action,
} from './actions.js';
import { catalogJsonSchema, catalogOutline, renderUiInputSchema } from './json-schema.js';
import { COMPONENT_NAMES } from './components.js';

describe('classifyAction', () => {
  it.each([
    ['todo.toggle', 'local'],
    ['todo.create', 'local'],
    ['event.create', 'local'],
    ['event.update', 'local'],
    ['bookmark.markRead', 'local'],
    ['open.url', 'local'],
    ['open.screen', 'local'],
    ['agent.send', 'agent'],
    ['confirm.approve', 'agent'],
    ['confirm.reject', 'agent'],
    ['memory.forget', 'agent'],
  ] as const)('%s -> %s', (name, target) => {
    expect(classifyAction(name).target).toBe(target);
    expect(isLocalAction({ event: { name } })).toBe(target === 'local');
  });
  it('memory.forget becomes a memory_delete job, others chat', () => {
    expect(classifyAction('memory.forget')).toEqual({ target: 'agent', jobKind: 'memory_delete' });
    expect(classifyAction('agent.send')).toEqual({ target: 'agent', jobKind: 'chat' });
  });
  it('every action name is classified', () => {
    for (const n of ACTION_NAMES) expect(['local', 'agent']).toContain(classifyAction(n).target);
  });
});

describe('action payloads', () => {
  const action: Action = { event: { name: 'agent.send', context: { fixed: 'x', typed: { path: '/form/q' }, rel: { path: 'id' } } } };
  const model = { form: { q: '내일 일정' } };
  it('resolves context bindings', () => {
    expect(resolveActionContext(action, model, { id: 7 })).toEqual({ fixed: 'x', typed: '내일 일정', rel: 7 });
  });
  it('agent.send carries the data model', () => {
    expect(buildAgentActionPayload(action, 's1', model)).toEqual({
      action: 'agent.send',
      surfaceId: 's1',
      context: { fixed: 'x', typed: '내일 일정', rel: undefined, dataModel: model },
    });
  });
  it('confirm.approve does not include the data model', () => {
    const p = buildAgentActionPayload({ event: { name: 'confirm.approve', context: { id: 'c1' } } }, 's1', model);
    expect(p.context).toEqual({ id: 'c1' });
  });
  it('ActionSchema rejects unknown names and bad context', () => {
    expect(ActionSchema.safeParse({ event: { name: 'x' } }).success).toBe(false);
    expect(ActionSchema.safeParse({ event: { name: 'agent.send', context: { a: { nested: 1 } } } }).success).toBe(false);
    expect(ActionSchema.safeParse({ event: { name: 'agent.send' }, extra: 1 }).success).toBe(false);
  });
});

describe('JSON Schema export', () => {
  const schema = catalogJsonSchema();
  const text = JSON.stringify(schema);
  it('is a JSON array schema that mentions every component', () => {
    expect(schema.type).toBe('array');
    for (const n of COMPONENT_NAMES) expect(text).toContain(`"${n}"`);
  });
  it('contains no color props and the 500 row limit', () => {
    expect(text).not.toMatch(/"(color|backgroundColor|fill|stroke)"\s*:/);
    expect(text).toContain('"maxItems":500');
  });
  it('is serializable', () => {
    expect(() => JSON.parse(text)).not.toThrow();
  });
  it('wraps messages for a tool inputSchema', () => {
    const s = renderUiInputSchema();
    expect(s.required).toEqual(['messages']);
    expect(s.properties.messages.type).toBe('array');
  });
  it('outline lists one line per component and marks required props', () => {
    const o = catalogOutline();
    expect(o.split('\n').length).toBe(COMPONENT_NAMES.length + 2);
    expect(o).toMatch(/^BarChart\{title:string, summary:string, unit\?:string/m);
    expect(o).toMatch(/^Image\{src:string, alt:string, aspect\?:"1:1"\|"4:3"\|"16:9"\}/m);
  });
});

describe('secure actions', () => {
  it('secure.submit / secure.cancel go to the agent as chat', () => {
    expect(classifyAction('secure.submit')).toEqual({ target: 'agent', jobKind: 'chat' });
    expect(classifyAction('secure.cancel')).toEqual({ target: 'agent', jobKind: 'chat' });
    expect(ACTION_REQUIRED_CONTEXT['secure.submit']).toEqual(['sealed']);
    expect(ACTION_REQUIRED_CONTEXT['secure.cancel']).toBeUndefined();
  });
});
