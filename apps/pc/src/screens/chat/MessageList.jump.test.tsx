import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../data/ports';
import { createMockClient } from '../../data/mock/client';
import { renderWithProviders } from '../../test/render';
import { MessageList } from './MessageList';

const NOW = new Date().toISOString();
const msg = (i: number): ChatMessage =>
  ({
    id: `m${i}`, user_id: 'u', conversation_id: 'c', role: 'user', content: `hi ${i}`, engine: null, device_id: null, run_id: null,
    status: 'complete', surface_ids: [], attachment_transfer_ids: [], created_at: NOW, updated_at: NOW, edited_at: null,
    toolCalls: [], attachments: [],
  }) as unknown as ChatMessage;

function setup() {
  const utils = renderWithProviders(<MessageList messages={[msg(1), msg(2)]} agentName="봄이" />, {
    client: createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' }),
  });
  const el = screen.getByRole('log');
  const geo = { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 };
  for (const k of Object.keys(geo) as (keyof typeof geo)[]) Object.defineProperty(el, k, { configurable: true, get: () => geo[k], set: (v: number) => void (geo[k] = v) });
  const scrollTo = vi.fn();
  el.scrollTo = scrollTo as unknown as typeof el.scrollTo;
  const scrollTo2 = (top: number) => {
    geo.scrollTop = top;
    act(() => void fireEvent.scroll(el));
  };
  return { ...utils, scrollTo, scrollTo2 };
}

describe('jump to latest', () => {
  it('is hidden at the bottom, shows when scrolled up and scrolls down smoothly on click', () => {
    const { scrollTo, scrollTo2 } = setup();
    scrollTo2(1350);
    expect(screen.queryByRole('button', { name: '맨 아래로' })).toBeNull();
    scrollTo2(500);
    const btn = screen.getByRole('button', { name: '맨 아래로' });
    fireEvent.click(btn);
    expect(scrollTo).toHaveBeenCalledWith({ top: 2000, behavior: 'smooth' });
    scrollTo2(1400);
    expect(screen.queryByRole('button', { name: '맨 아래로' })).toBeNull();
  });

  it('scrolls instantly under reduced motion', () => {
    const { scrollTo, scrollTo2 } = setup();
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ matches: q.includes('reduce'), media: q }) as MediaQueryList);
    scrollTo2(100);
    fireEvent.click(screen.getByRole('button', { name: '맨 아래로' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 2000, behavior: 'auto' });
    vi.restoreAllMocks();
  });
});
