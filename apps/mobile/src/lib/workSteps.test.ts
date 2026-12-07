import { describeWorkSteps, latestStep, stepsLabel } from './workSteps';
import type { ToolCallSummary } from '@/data/ports';

const c = (id: string, status: ToolCallSummary['status'], label = id): ToolCallSummary => ({ id, name: id, label, status });
const msg = (toolCalls: ToolCallSummary[], content: string, status: 'streaming' | 'done' | 'error' = 'done') => ({ toolCalls, content, status }) as Parameters<typeof describeWorkSteps>[0];

describe('workSteps', () => {
  it('labels counts and errors', () => {
    expect(stepsLabel(3, 0)).toBe('작업 내역 3개');
    expect(stepsLabel(3, 1)).toBe('작업 내역 3개 · 오류 1개');
  });
  it('picks the latest running step, else the last', () => {
    expect(latestStep([c('a', 'running'), c('b', 'done'), c('c', 'running')])?.id).toBe('c');
    expect(latestStep([c('a', 'done'), c('b', 'done')])?.id).toBe('b');
    expect(latestStep([])).toBeNull();
  });
  it('has no view without tool calls', () => {
    expect(describeWorkSteps(msg([], 'hi')).mode).toBe('none');
  });
  it('shows a live line while working with no text', () => {
    const v = describeWorkSteps(msg([c('a', 'done', '파일 읽기'), c('b', 'running', '파일 쓰기')], '', 'streaming'));
    expect(v.mode).toBe('live');
    expect(v.liveLabel).toBe('작업 중이에요 · 파일 쓰기');
  });
  it('collapses under the answer once text exists', () => {
    const v = describeWorkSteps(msg([c('a', 'running'), c('b', 'error')], '답변', 'streaming'));
    expect(v.mode).toBe('accordion');
    expect(v.defaultOpen).toBe(false);
    expect(v.label).toBe('작업 내역 2개 · 오류 1개');
  });
  it('opens by default for a text-less failed run, stays closed without errors', () => {
    expect(describeWorkSteps(msg([c('a', 'error')], '', 'error')).defaultOpen).toBe(true);
    expect(describeWorkSteps(msg([c('a', 'done')], '', 'done')).defaultOpen).toBe(false);
  });
});
