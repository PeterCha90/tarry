import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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

describe('comment on a bubble', () => {
  it('shows the quoted bubble above the words, with the agent name as its label', () => {
    const { container } = setup([
      msg('a1', 'agent', '내일 오후 3시에\n치과 예약이 있어요.'),
      msg('u1', 'user', '이 시간 바꿔줘', { replyToId: 'a1' }),
    ]);
    const quote = container.querySelector('.reply-quote')!;
    expect(quote).not.toBeNull();
    expect(quote.textContent).toContain('태리');
    expect(quote.textContent!.replace(/\s+/g, ' ')).toContain('내일 오후 3시에 치과 예약이 있어요.');
    const userMsg = container.querySelector('.msg-user')!;
    expect(userMsg.querySelector('.reply-quote')).not.toBeNull();
    // the quote comes before the user's own bubble
    expect(quote.compareDocumentPosition(userMsg.querySelector('.bubble-user')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws the Markdown of the quoted bubble instead of showing its marks', () => {
    const { container } = setup([
      msg('a1', 'agent', '## 이번 주\n\n할 일을 **정리**했어요.\n\n- 보고서 `초안`\n- [회의 자료](https://example.com)'),
      msg('u1', 'user', '둘째 거 미뤄줘', { replyToId: 'a1' }),
    ]);
    const text = container.querySelector('.reply-quote-text')!;
    expect(text.textContent).not.toMatch(/[#*`\]]|https:/);
    expect(text.textContent!.replace(/\s+/g, ' ')).toContain('이번 주 할 일을 정리했어요. 보고서 초안 회의 자료');
    expect(text.querySelector('strong')!.textContent).toBe('정리');
    expect(text.querySelector('code')!.textContent).toBe('초안');
    // one running line: no block elements, nothing to click inside the quote
    expect(text.querySelector('p, ul, li, h2, a')).toBeNull();
  });

  it('shows a neutral label when the original is not loaded, and no quote for a normal message', () => {
    const { container } = setup([msg('u1', 'user', '이 부분이요', { replyToId: 'gone' }), msg('u2', 'user', '그냥 말', { replyToId: null })]);
    const quotes = container.querySelectorAll('.reply-quote');
    expect(quotes).toHaveLength(1);
    expect(quotes[0]!.textContent).toBe('원본 메시지');
    expect(quotes[0]!.tagName).toBe('DIV');
  });

  it('the quote of a loaded original is a button that can be clicked', () => {
    const { container } = setup([msg('a1', 'agent', '원본'), msg('u1', 'user', '댓글', { replyToId: 'a1' })]);
    const btn = container.querySelector('button.reply-quote')!;
    expect(btn).not.toBeNull();
    fireEvent.click(btn);
    expect(screen.getByText('댓글')).toBeInTheDocument();
  });
});
