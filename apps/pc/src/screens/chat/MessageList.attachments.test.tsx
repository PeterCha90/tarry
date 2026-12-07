import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AttachmentRef, ChatMessage } from '../../data/ports';
import { createMockClient } from '../../data/mock/client';
import { createBrowserNative } from '../../native/bridge';
import { renderWithProviders } from '../../test/render';
import { MessageList } from './MessageList';

const NOW = Date.now();
function note(content: string, attachments: AttachmentRef[], id = 'm1'): ChatMessage {
  return {
    id, user_id: 'u', conversation_id: 'c', role: 'user', content, engine: null, device_id: null, run_id: null,
    status: 'complete', surface_ids: [], attachment_transfer_ids: attachments.map((a) => a.id),
    created_at: new Date(NOW).toISOString(), updated_at: new Date(NOW).toISOString(), edited_at: null,
    toolCalls: [], attachments,
  } as unknown as ChatMessage;
}
const ref = (id: string, name: string, over: Partial<AttachmentRef> = {}): AttachmentRef => ({
  id, name, size: 2048, mime: 'application/pdf', expiresAt: new Date(NOW + 3600_000).toISOString(), ...over,
});

function setup(messages: ChatMessage[]) {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
  const fetchAttachment = vi.fn(async (a: AttachmentRef) => ({ bytes: new Uint8Array([1, 2, 3]), name: a.name }));
  (client.chat as { fetchAttachment: unknown }).fetchAttachment = fetchAttachment;
  const onDownload = vi.fn();
  const utils = renderWithProviders(<MessageList messages={messages} agentName="Tarry" />, {
    client,
    native: createBrowserNative({ onDownload }),
  });
  return { ...utils, fetchAttachment, onDownload };
}

describe('message attachments', () => {
  it('a message with only files renders no empty bubble, but keeps chips and timestamp', () => {
    const { container } = setup([note('', [ref('t1', 'a.pdf')])]);
    expect(container.querySelector('.bubble')).toBeNull();
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(container.querySelector('.msg-time')).not.toBeNull();
  });

  it('a message with text still renders its bubble', () => {
    const { container } = setup([note('hello', [ref('t1', 'a.pdf')])]);
    expect(container.querySelector('.bubble')).not.toBeNull();
  });

  it('clicking a chip downloads the file and saves it', async () => {
    const { user, fetchAttachment, onDownload } = setup([note('', [ref('t1', 'a.pdf')])]);
    await user.click(screen.getByRole('button', { name: /a\.pdf/ }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1));
    expect(fetchAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(onDownload).toHaveBeenCalledWith('a.pdf', new Uint8Array([1, 2, 3]));
  });

  it('an expired file is not downloadable and says so', async () => {
    const { user, fetchAttachment } = setup([note('', [ref('t1', 'old.pdf', { expiresAt: new Date(NOW - 1000).toISOString() })])]);
    const chip = screen.getByRole('button', { name: /old\.pdf/ });
    expect(chip).toBeDisabled();
    expect(chip).toHaveTextContent('만료');
    await user.click(chip);
    expect(fetchAttachment).not.toHaveBeenCalled();
  });

  it('a failed download shows an error and does not save', async () => {
    const { user, fetchAttachment, onDownload } = setup([note('', [ref('t1', 'a.pdf')])]);
    fetchAttachment.mockRejectedValueOnce(new Error('boom'));
    await user.click(screen.getByRole('button', { name: /a\.pdf/ }));
    expect(await screen.findByText(/boom|받지 못/)).toBeInTheDocument();
    expect(onDownload).not.toHaveBeenCalled();
  });
});
