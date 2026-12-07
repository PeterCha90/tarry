import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../data/mock/client';
import type { SendInput } from '../data/ports';
import { renderApp } from '../test/render';

const dropFiles = (target: Element, files: File[]) => {
  fireEvent.dragEnter(target, { dataTransfer: { types: ['Files'], files } });
  fireEvent.drop(target, { dataTransfer: { types: ['Files'], files } });
};

describe('composer drag and drop', () => {
  it('shows a drop overlay while dragging files over the chat and hides it on leave', async () => {
    renderApp({ route: '/chat' });
    const pane = (await screen.findByLabelText('메시지 입력')).closest('.chat-pane')!;
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['Files'], files: [] } });
    expect(await screen.findByTestId('drop-overlay')).toHaveTextContent('파일을 여기에 놓으면 첨부돼요');
    fireEvent.dragLeave(pane, { dataTransfer: { types: ['Files'], files: [] } });
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });

  it('ignores drags that carry no files (text selection)', async () => {
    renderApp({ route: '/chat' });
    const pane = (await screen.findByLabelText('메시지 입력')).closest('.chat-pane')!;
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });

  it('dropping files attaches them like the attach button, with the same size limit', async () => {
    renderApp({ route: '/chat' });
    const pane = (await screen.findByLabelText('메시지 입력')).closest('.chat-pane')!;
    const big = new File(['x'], 'big.bin');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    dropFiles(pane, [new File(['hello'], 'dropped.txt', { type: 'text/plain' }), big]);
    expect(await screen.findByText('dropped.txt')).toBeInTheDocument();
    expect(await screen.findByText(/big\.bin은\(는\) 100MB를 넘어서/)).toBeInTheDocument();
    expect(screen.queryByText('big.bin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });
});

describe('composer upload progress', () => {
  function setup(sendImpl: (input: SendInput) => Promise<void>) {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true });
    const send = vi.fn(async (_id: string, input: SendInput) => sendImpl(input));
    client.chat.send = send;
    return { ...renderApp({ route: '/chat', client }), send };
  }

  it('shows a per-file progress bar with a percentage while uploading, then clears it', async () => {
    let finish!: () => void;
    let report!: NonNullable<SendInput['onUploadProgress']>;
    const { user } = setup(
      (input) =>
        new Promise<void>((resolve) => {
          report = input.onUploadProgress!;
          finish = resolve;
        }),
    );
    const input = (await screen.findByTestId('attach-input')) as HTMLInputElement;
    await user.upload(input, new File(['hello'], 'a.txt'));
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '보내기' }));

    const bar = await screen.findByRole('progressbar', { name: /a\.txt/ });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    act(() => report({ index: 0, sent: 25, total: 100 }));
    expect(screen.getByRole('progressbar', { name: /a\.txt/ })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();

    act(() => report({ index: 0, sent: 100, total: 100 }));
    expect(screen.getByText('100%')).toBeInTheDocument();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();
  });

  it('on a failed upload the bar disappears and the attachment stays for a retry', async () => {
    const { user } = setup(async () => {
      throw new Error('boom');
    });
    const input = (await screen.findByTestId('attach-input')) as HTMLInputElement;
    await user.upload(input, new File(['hello'], 'a.txt'));
    await user.type(screen.getByLabelText('메시지 입력'), '메모');
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(await screen.findByText(/boom/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(screen.getByLabelText('메시지 입력')).toHaveValue('메모');
    expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  });

  it('text-only sends still clear the box immediately', async () => {
    const { user, send } = setup(async () => undefined);
    const box = await screen.findByLabelText('메시지 입력');
    await user.type(box, '안녕{Enter}');
    expect(box).toHaveValue('');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
