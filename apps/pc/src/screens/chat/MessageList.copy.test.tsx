import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../data/ports';
import { createMockClient } from '../../data/mock/client';
import { renderWithProviders } from '../../test/render';
import { MessageList } from './MessageList';

const NOW = new Date(Date.now()).toISOString();
function msg(id: string, role: 'user' | 'agent', content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, user_id: 'u', conversation_id: 'c', role, content, engine: null, device_id: null, run_id: null,
    status: 'complete', surface_ids: [], attachment_transfer_ids: [], created_at: NOW, updated_at: NOW, edited_at: null,
    toolCalls: [], attachments: [], ...extra,
  } as unknown as ChatMessage;
}

function setup(messages: ChatMessage[]) {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
  return renderWithProviders(<MessageList messages={messages} agentName="태리" />, { client });
}

const ANSWER = '내일 **오후 3시**에\n치과 예약이 있어요.';

describe('copy an answer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a finished answer has the button on its top line; a streaming answer has it switched off, the user bubble has none', () => {
    const { container } = setup([
      msg('a1', 'agent', ANSWER),
      msg('u1', 'user', '고마워'),
      msg('a2', 'agent', '쓰는 중', { status: 'streaming' }),
    ]);
    const buttons = screen.getAllByRole('button', { name: '답변 복사' });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toBeEnabled();
    expect(buttons[1]).toBeDisabled();
    expect(container.querySelector('.msg-user .bubble-copy-btn')).toBeNull();
    // inside the bubble, as the first thing in it
    const first = container.querySelector('.bubble-agent')!.firstElementChild!;
    expect(first.className).toBe('bubble-actions');
    expect(first.querySelector('.bubble-copy-btn')).not.toBeNull();
  });

  it('copies the text as the agent wrote it, shows a check, then goes back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup([msg('a1', 'agent', ANSWER)]);
    // the render helper puts user-event's clipboard on the page: watch that one
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '답변 복사' }));
    });
    expect(writeText).toHaveBeenCalledWith(ANSWER);
    expect(await navigator.clipboard.readText()).toBe(ANSWER);
    expect(screen.getByRole('button', { name: '복사됨' })).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(1600);
    });
    expect(screen.getByRole('button', { name: '답변 복사' })).toBeInTheDocument();
  });

  it('says so when the clipboard refuses', async () => {
    setup([msg('a1', 'agent', ANSWER)]);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '답변 복사' }));
    });
    expect(await screen.findByText('복사하지 못했어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '복사됨' })).toBeNull();
  });
});
