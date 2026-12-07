import { describe, expect, it } from 'vitest';
import type { ToolCallSummary } from '../data/ports';
import { toolStepsView } from './toolSteps';

const c = (id: string, status: ToolCallSummary['status'], summary = `s${id}`): ToolCallSummary => ({ id, name: 'x', summary, status });

describe('toolStepsView', () => {
  it('is empty without tool calls', () => {
    expect(toolStepsView({ toolCalls: [], content: 'hi', status: 'complete' }).mode).toBe('none');
  });
  it('shows a live line while streaming without text', () => {
    const v = toolStepsView({ toolCalls: [c('1', 'done'), c('2', 'running', 'Read: a.ts')], content: '', status: 'streaming' });
    expect(v.mode).toBe('live');
    expect(v.latest).toBe('Read: a.ts');
    expect(v.defaultOpen).toBe(false);
  });
  it('falls back to the last step when none is running', () => {
    expect(toolStepsView({ toolCalls: [c('1', 'done'), c('2', 'done')], content: '', status: 'streaming' }).latest).toBe('s2');
  });
  it('collapses into the accordion once text has started', () => {
    const v = toolStepsView({ toolCalls: [c('1', 'done'), c('2', 'error')], content: '답', status: 'streaming' });
    expect(v.mode).toBe('accordion');
    expect(v.label).toBe('작업 내역 2개 · 오류 1개');
    expect(v.defaultOpen).toBe(false);
  });
  it('opens by default for a finished run without text that had an error', () => {
    const v = toolStepsView({ toolCalls: [c('1', 'error')], content: '  ', status: 'error' });
    expect(v.mode).toBe('accordion');
    expect(v.defaultOpen).toBe(true);
  });
  it('stays closed for a finished run without text and without errors', () => {
    expect(toolStepsView({ toolCalls: [c('1', 'done')], content: '', status: 'complete' }).defaultOpen).toBe(false);
  });
});
