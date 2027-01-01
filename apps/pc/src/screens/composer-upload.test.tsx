import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../data/mock/client';
import type { AttachmentRef, SendInput } from '../data/ports';
import { renderApp } from '../test/render';

const drag = (files: File[] = []) => ({ dataTransfer: { types: ['Files'], files } });

/**
 * Drags files over the chat. The pane listens from an effect, which may not have run when the box first shows, and an
 * event sent before that is lost. Repeating until the overlay appears cannot count twice: a lost event leaves no trace.
 */
async function dragOverChat(): Promise<Element> {
  const pane = (await screen.findByLabelText('메시지 입력')).closest('.chat-pane')!;
  await waitFor(() => {
    fireEvent.dragEnter(pane, drag());
    expect(screen.getByTestId('drop-overlay')).toBeInTheDocument();
  });
  return pane;
}

describe('composer drag and drop', () => {
  it('shows a drop overlay while dragging files over the chat and hides it on leave', async () => {
    renderApp({ route: '/chat' });
    await screen.findByLabelText('메시지 입력');
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
    const pane = await dragOverChat();
    expect(screen.getByTestId('drop-overlay')).toHaveTextContent('파일을 여기에 놓으면 첨부돼요');
    fireEvent.dragLeave(pane, drag());
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });

  it('ignores drags that carry no files (text selection)', async () => {
    renderApp({ route: '/chat' });
    // first a file drag, so that the pane is known to be listening
    const pane = await dragOverChat();
    fireEvent.dragLeave(pane, drag());
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });

  it('dropping files attaches them like the attach button, with the same size limit', async () => {
    renderApp({ route: '/chat' });
    const pane = await dragOverChat();
    const big = new File(['x'], 'big.bin');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    fireEvent.drop(pane, drag([new File(['hello'], 'dropped.txt', { type: 'text/plain' }), big]));
    expect(await screen.findByText('dropped.txt')).toBeInTheDocument();
    expect(await screen.findByText(/big\.bin은\(는\) 100MB를 넘어서/)).toBeInTheDocument();
    expect(screen.queryByText('big.bin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drop-overlay')).not.toBeInTheDocument();
  });
});

describe('composer paste', () => {
  const paste = (el: Element, files: File[], text: Record<string, string> = {}) =>
    fireEvent.paste(el, {
      clipboardData: { files, items: [], types: [...Object.keys(text), ...(files.length > 0 ? ['Files'] : [])], getData: (type: string) => text[type] ?? '' },
    });

  it('pasting a screen capture attaches it under a name of its own, with the same size limit', async () => {
    renderApp({ route: '/chat' });
    const box = await screen.findByLabelText('메시지 입력');
    const big = new File(['x'], 'big.bin');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    // not cancelled = the box would take it as text; cancelled = the composer took the files
    expect(paste(box, [new File(['png'], 'image.png', { type: 'image/png' }), big])).toBe(false);
    expect(await screen.findByTitle(/^붙여넣은 이미지 \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}\.png$/)).toBeInTheDocument();
    expect(await screen.findByText(/big\.bin은\(는\) 100MB를 넘어서/)).toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('pasting text is left to the box', async () => {
    renderApp({ route: '/chat' });
    const box = await screen.findByLabelText('메시지 입력');
    expect(paste(box, [], { 'text/plain': '안녕' })).toBe(true);
    // cells copied from a spreadsheet bring a picture of themselves: still text
    expect(paste(box, [new File(['png'], 'image.png', { type: 'image/png' })], { 'text/plain': '1\t2', 'text/html': '<table></table>' })).toBe(true);
    expect(document.querySelector('.composer-files')).toBeNull();
  });
});

describe('composer early upload', () => {
  type Upload = (id: string, file: File, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal) => Promise<AttachmentRef>;
  const refOf = (file: File, n = 1): AttachmentRef => ({ id: `up-${n}`, name: file.name, size: file.size, mime: file.type || null });

  function setup(uploadImpl?: Upload) {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true });
    const send = vi.fn(async (_id: string, _input: SendInput) => undefined);
    client.chat.send = send;
    const upload = vi.fn<Upload>(uploadImpl ?? (async (_id, file) => refOf(file)));
    client.chat.uploadAttachment = upload;
    const discard = vi.fn(async () => undefined);
    client.chat.discardAttachment = discard;
    return { ...renderApp({ route: '/chat', client }), send, upload, discard };
  }

  it('starts uploading the moment a file is attached and shows its progress; sending then needs no upload', async () => {
    let finish!: (a: AttachmentRef) => void;
    let report!: (sent: number, total: number) => void;
    const { user, send, upload } = setup(
      (_id, file, onProgress) =>
        new Promise<AttachmentRef>((resolve) => {
          report = onProgress!;
          finish = () => resolve(refOf(file));
        }),
    );
    const input = (await screen.findByTestId('attach-input')) as HTMLInputElement;
    await user.upload(input, new File(['hello'], 'a.txt'));
    // nothing was sent yet, the upload is already running
    const bar = await screen.findByRole('progressbar', { name: /a\.txt/ });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(upload).toHaveBeenCalledTimes(1);
    act(() => report(25, 100));
    expect(screen.getByRole('progressbar', { name: /a\.txt/ })).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('25%')).toBeInTheDocument();
    await act(async () => finish(refOf(new File([], 'a.txt'))));
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.getByText('a.txt')).toBeInTheDocument();

    await user.type(screen.getByLabelText('메시지 입력'), '이거 봐{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![1]).toMatchObject({ text: '이거 봐', attachments: [], uploaded: [{ id: 'up-1', name: 'a.txt' }] });
    expect(upload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('a.txt')).not.toBeInTheDocument());
    expect(screen.getByLabelText('메시지 입력')).toHaveValue('');
  });

  it('Enter before the upload has landed waits for it, then sends', async () => {
    let finish!: () => void;
    const { user, send } = setup((_id, file) => new Promise<AttachmentRef>((resolve) => (finish = () => resolve(refOf(file)))));
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    await user.type(screen.getByLabelText('메시지 입력'), '메모{Enter}');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![1].uploaded).toHaveLength(1);
  });

  it('a picture shows as a thumbnail right away', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() }));
    const { user } = setup(() => new Promise<AttachmentRef>(() => undefined));
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['png'], '스크린샷.png', { type: 'image/png' }));
    expect(await screen.findByRole('img', { name: '스크린샷.png' })).toHaveAttribute('src', 'blob:local');
    expect(screen.getByRole('progressbar', { name: /스크린샷\.png/ })).toBeInTheDocument();
  });

  it('taking a file off the box again takes its upload back', async () => {
    const { user, discard, send } = setup();
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'a.txt 첨부 취소' }));
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();
    await waitFor(() => expect(discard).toHaveBeenCalledWith(expect.objectContaining({ id: 'up-1' })));
    expect(send).not.toHaveBeenCalled();
  });

  it('a failed upload says so on the chip; sending tries it again and keeps everything when it fails again', async () => {
    const { user, send, upload } = setup(async () => {
      throw new Error('boom');
    });
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    expect(await screen.findByText('올리지 못함')).toBeInTheDocument();
    await user.type(screen.getByLabelText('메시지 입력'), '메모');
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(await screen.findByText(/boom/)).toBeInTheDocument();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(screen.getByLabelText('메시지 입력')).toHaveValue('메모');
    await waitFor(() => expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled());
  });

  it('when the message itself fails, the uploaded file stays and is not uploaded again', async () => {
    const { user, send, upload } = setup();
    send.mockRejectedValueOnce(new Error('offline'));
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(await screen.findByText(/offline/)).toBeInTheDocument();
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(upload).toHaveBeenCalledTimes(1);
  });

  // an upload that never lands by itself and rejects when its signal is aborted, like the relay client
  const untilCancelled: Upload = (_id, _file, _onProgress, signal) =>
    new Promise<AttachmentRef>((_resolve, reject) => signal!.addEventListener('abort', () => reject(new Error('upload aborted'))));

  it('an upload in progress can be cancelled from its chip: it stops, and nothing is taken back or reported', async () => {
    const { user, upload, discard, send } = setup(untilCancelled);
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    await screen.findByRole('progressbar', { name: /a\.txt/ });
    await user.click(screen.getByRole('button', { name: 'a.txt 업로드 취소' }));
    expect(upload.mock.calls[0]![3]!.aborted).toBe(true);
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();
    expect(screen.queryByText(/upload aborted/)).not.toBeInTheDocument();
    expect(discard).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('cancelling an upload after Enter calls the send off and keeps the text', async () => {
    const { user, send } = setup(untilCancelled);
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'a.txt'));
    await user.type(screen.getByLabelText('메시지 입력'), '메모{Enter}');
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'a.txt 업로드 취소' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled());
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByText(/upload aborted/)).not.toBeInTheDocument();
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();
    expect(screen.getByLabelText('메시지 입력')).toHaveValue('메모');
  });

  it('text-only sends still clear the box immediately', async () => {
    const { user, send } = setup();
    const box = await screen.findByLabelText('메시지 입력');
    await user.type(box, '안녕{Enter}');
    expect(box).toHaveValue('');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('a sent message with files', () => {
  it("shows the user's files above their words", async () => {
    const { user } = renderApp({ route: '/chat' });
    await user.upload((await screen.findByTestId('attach-input')) as HTMLInputElement, new File(['hello'], 'report.txt'));
    await user.type(screen.getByLabelText('메시지 입력'), '첨부 봐줘{Enter}');
    const words = await screen.findByText('첨부 봐줘', { selector: '.bubble-user' });
    const file = within(words.closest('.msg') as HTMLElement).getByRole('button', { name: /report\.txt/ });
    expect(file.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
