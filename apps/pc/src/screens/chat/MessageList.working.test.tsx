import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ChatMessage, ToolCallSummary } from '../../data/ports';
import { createMockClient } from '../../data/mock/client';
import { renderWithProviders } from '../../test/render';
import { MessageList } from './MessageList';

const NOW = new Date().toISOString();
function reply(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'a1', user_id: 'u', conversation_id: 'c', role: 'assistant', content: '', engine: null, device_id: null, run_id: null,
    status: 'streaming', surface_ids: [], attachment_transfer_ids: [], created_at: NOW, updated_at: NOW, edited_at: null,
    toolCalls: [], attachments: [], ...over,
  } as unknown as ChatMessage;
}
const step = (status: ToolCallSummary['status']): ToolCallSummary => ({ id: 't1', name: 'Bash', summary: 'Bash', status });
const setup = (m: ChatMessage) => renderWithProviders(<MessageList messages={[m]} agentName="봄이" />, { client: createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' }) });

describe('a reply that is still being worked on', () => {
  it('shows only the typing bubble: no spinner line above it (the avatar carries the status)', () => {
    const { container } = setup(reply({ toolCalls: [step('running')] }));
    expect(container.querySelector('.work-live')).toBeNull();
    expect(container.querySelector('.msg .spinner')).toBeNull();
    expect(screen.queryByText(/Bash/)).toBeNull();
    expect(container.querySelector('.bubble .typing')).not.toBeNull();
  });

  it('does not list the steps under the finished answer', () => {
    const { container } = setup(reply({ status: 'complete', content: '끝났어요.', toolCalls: [step('done')] }));
    expect(screen.getByText('끝났어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { expanded: false })).toBeNull();
    expect(container.querySelector('.work-steps')).toBeNull();
  });
});
