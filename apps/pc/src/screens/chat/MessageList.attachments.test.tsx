import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentRef, ChatMessage } from '../../data/ports';
import { createMockClient } from '../../data/mock/client';
import { createBrowserNative } from '../../native/bridge';
import { renderWithProviders } from '../../test/render';
import { MessageList, resetAttachmentCache } from './MessageList';

// pdf.js needs a real canvas and a worker: the page drawing is checked in a browser, not here
vi.mock('../storage/PdfPreview', () => ({ default: ({ bytes }: { bytes: Uint8Array }) => <div data-testid="pdf-pages">{bytes.length} bytes</div> }));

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

function setup(messages: ChatMessage[], onDeleteFile?: (id: string, a: AttachmentRef) => Promise<void>, onHideFile?: (id: string, a: AttachmentRef) => Promise<void>) {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
  const fetchAttachment = vi.fn(async (a: AttachmentRef) => ({ bytes: new Uint8Array([1, 2, 3]), name: a.name }));
  (client.chat as { fetchAttachment: unknown }).fetchAttachment = fetchAttachment;
  const onDownload = vi.fn();
  const onReveal = vi.fn();
  const utils = renderWithProviders(<MessageList messages={messages} agentName="Tarry" {...(onDeleteFile ? { onDeleteFile } : {})} {...(onHideFile ? { onHideFile } : {})} />, {
    client,
    native: createBrowserNative({ onDownload, onReveal }),
  });
  return { ...utils, fetchAttachment, onDownload, onReveal };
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

  it('clicking a chip opens the file in the viewer and saves nothing; Download in the viewer saves it', async () => {
    const { user, fetchAttachment, onDownload, onReveal } = setup([note('', [ref('t1', 'a.pdf')])]);
    await user.click(screen.getByRole('button', { name: 'a.pdf 열기' }));
    const dialog = await screen.findByRole('dialog', { name: 'a.pdf' });
    expect(await within(dialog).findByTestId('pdf-pages')).toBeInTheDocument();
    expect(fetchAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), { restore: true });
    expect(onDownload).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '다운로드' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1));
    expect(onDownload).toHaveBeenCalledWith('a.pdf', new Uint8Array([1, 2, 3]));
    // the saved file is shown in Finder so the download is visible
    await waitFor(() => expect(onReveal).toHaveBeenCalledWith('~/Downloads/Tarry/a.pdf'));
  });

  it('an expired file is not downloadable, and a click says the download period is over', async () => {
    const { user, fetchAttachment } = setup([note('', [ref('t1', 'old.pdf', { expiresAt: new Date(NOW - 1000).toISOString() })])]);
    const chip = screen.getByRole('button', { name: /old\.pdf/ });
    expect(chip).toHaveTextContent('만료');
    await user.click(chip);
    expect(await screen.findByText('다운로드 기간이 만료됐어요')).toBeInTheDocument();
    expect(fetchAttachment).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a file the app cannot show opens a viewer that only offers the download, and fetches nothing until then', async () => {
    const { user, fetchAttachment, onDownload } = setup([note('', [ref('t1', '자료.zip', { mime: 'application/zip' })])]);
    await user.click(screen.getByRole('button', { name: '자료.zip 열기' }));
    const dialog = await screen.findByRole('dialog', { name: '자료.zip' });
    expect(within(dialog).getByText(/미리 볼 수 없어요/)).toBeInTheDocument();
    expect(fetchAttachment).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '다운로드' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('자료.zip', new Uint8Array([1, 2, 3])));
  });

  it('a failed download shows an error and does not save', async () => {
    const { user, fetchAttachment, onDownload } = setup([note('', [ref('t1', '자료.zip', { mime: 'application/zip' })])]);
    fetchAttachment.mockRejectedValueOnce(new Error('boom'));
    await user.click(screen.getByRole('button', { name: '자료.zip 열기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '자료.zip' })).getByRole('button', { name: '다운로드' }));
    expect(await screen.findByText(/boom|받지 못/)).toBeInTheDocument();
    expect(onDownload).not.toHaveBeenCalled();
  });

  it('보관소: × deletes my file after a confirmation', async () => {
    const onDeleteFile = vi.fn(async () => undefined);
    const { user } = setup([note('', [ref('t1', 'a.pdf'), ref('t2', 'b.md')])], onDeleteFile);
    await user.click(screen.getByRole('button', { name: 'a.pdf 삭제' }));
    expect(onDeleteFile).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: '삭제' }));
    await waitFor(() => expect(onDeleteFile).toHaveBeenCalledWith('m1', expect.objectContaining({ id: 't1' })));
    expect(await screen.findByText('a.pdf 삭제됨')).toBeInTheDocument();
  });

  it('보관소: the hide button takes my file out of the note at once, with no confirmation', async () => {
    const onHideFile = vi.fn(async () => undefined);
    const { user } = setup([note('', [ref('t1', 'a.pdf')])], vi.fn(async () => undefined), onHideFile);
    await user.click(screen.getByRole('button', { name: 'a.pdf 채팅방에서 숨기기' }));
    await waitFor(() => expect(onHideFile).toHaveBeenCalledWith('m1', expect.objectContaining({ id: 't1' })));
    expect(await screen.findByText(/a\.pdf을\(를\) 채팅방에서 숨겼어요/)).toBeInTheDocument();
  });

  it('the mock client: hiding files the attachment in storage and removes it from the note', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes');
    if (!notes) throw new Error('no notes conversation');
    await client.chat.send(notes.id, { text: '', engine: null, attachments: [new File(['x'], 'memo.txt', { type: 'text/plain' })] });
    const withFile = client.chat.messages(notes.id).getSnapshot().messages.find((m) => m.attachments.some((x) => x.name === 'memo.txt'));
    if (!withFile) throw new Error('no note with a file');
    const a = withFile.attachments[0]!;
    await client.chat.hideAttachment(withFile.id, a);
    expect(client.chat.messages(notes.id).getSnapshot().messages.some((m) => m.attachments.some((x) => x.id === a.id))).toBe(false);
    // it was filed in the personal folder when it was sent, and stays there
    const { files, personalFolderId } = client.storage.getSnapshot();
    expect(files.filter((f) => f.transfer_id === a.id).map((f) => f.folder_id)).toEqual([personalFolderId]);
  });

  it('no × outside 보관소, and never on the agent\'s files', () => {
    setup([note('', [ref('t1', 'a.pdf')])]);
    expect(screen.queryByRole('button', { name: 'a.pdf 삭제' })).toBeNull();
  });

  it('an agent message gets no ×', () => {
    const agentMsg = { ...note('', [ref('t1', 'r.pdf')]), role: 'agent' } as ChatMessage;
    setup([agentMsg], vi.fn(async () => undefined));
    expect(screen.queryByRole('button', { name: 'r.pdf 삭제' })).toBeNull();
  });
});

describe('mock client deleteAttachment', () => {
  it('drops the file and removes a note left empty', async () => {
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const notesId = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
    const file = (name: string) => new File(['x'], name);
    await client.chat.send(notesId, { text: '', engine: null, attachments: [file('a.pdf'), file('b.md')] });
    const store = client.chat.messages(notesId);
    const msg = store.getSnapshot().messages.at(-1)!;
    await client.chat.deleteAttachment(msg.id, msg.attachments[0]!);
    expect(store.getSnapshot().messages.at(-1)!.attachments.map((a) => a.name)).toEqual(['b.md']);
    await client.chat.deleteAttachment(msg.id, msg.attachments[1]!);
    expect(store.getSnapshot().messages.find((m) => m.id === msg.id)).toBeUndefined();
  });
});

describe('image attachments', () => {
  const PNG = new Uint8Array([137, 80, 78, 71]);
  const mk = (id: string, name: string, over: Partial<AttachmentRef> = {}) => ref(id, name, { mime: 'image/png', ...over });

  beforeEach(() => {
    resetAttachmentCache();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:thumb'), revokeObjectURL: vi.fn() }));
  });

  function setupLocal(messages: ChatMessage[], keep: Record<string, string> = {}) {
    const native = createBrowserNative();
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const fetchAttachment = vi.fn(async () => {
      throw new Error('gone');
    });
    (client.chat as { fetchAttachment: unknown }).fetchAttachment = fetchAttachment;
    const utils = renderWithProviders(<MessageList messages={messages} agentName="Tarry" />, { client, native });
    return { ...utils, native, fetchAttachment, keep };
  }

  it('shows an image with a local copy as a thumbnail and a pdf as a chip', async () => {
    const native = createBrowserNative();
    await native.saveAttachment('i1', 'shot.png', PNG);
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    renderWithProviders(<MessageList messages={[note('', [mk('i1', 'shot.png'), ref('p1', 'a.pdf')])]} agentName="Tarry" />, { client, native });
    const img = await screen.findByRole('img', { name: 'shot.png' });
    expect(img).toHaveAttribute('src', 'blob:thumb');
    expect(screen.getByRole('button', { name: /a\.pdf/ })).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('falls back to the chip when no bytes can be had anywhere', async () => {
    const { fetchAttachment } = setupLocal([note('', [mk('i2', 'lost.png')])]);
    expect(await screen.findByRole('button', { name: /lost\.png/ })).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    expect(fetchAttachment).toHaveBeenCalled();
  });

  it('never asks the relay for an expired image without a local copy', async () => {
    const { fetchAttachment } = setupLocal([note('', [mk('i3', 'old.png', { expiresAt: new Date(NOW - 1000).toISOString() })])]);
    const chip = await screen.findByRole('button', { name: /old\.png/ });
    expect(chip).toHaveTextContent('만료');
    expect(fetchAttachment).not.toHaveBeenCalled();
  });

  it('an expired transfer with a local copy is still clickable and opens from the local bytes', async () => {
    const native = createBrowserNative({ onDownload: vi.fn() });
    await native.saveAttachment('p9', 'old.pdf', new Uint8Array([7]));
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    const fetchAttachment = vi.fn(async (a: AttachmentRef) => ({ bytes: new Uint8Array([7]), name: a.name }));
    (client.chat as { fetchAttachment: unknown }).fetchAttachment = fetchAttachment;
    const { user } = renderWithProviders(
      <MessageList messages={[note('', [ref('p9', 'old.pdf', { expiresAt: new Date(NOW - 1000).toISOString() })])]} agentName="Tarry" />,
      { client, native },
    );
    const chip = screen.getByRole('button', { name: /old\.pdf/ });
    await waitFor(() => expect(chip).not.toHaveTextContent('만료'));
    await user.click(chip);
    await waitFor(() => expect(fetchAttachment).toHaveBeenCalled());
    expect(await screen.findByRole('dialog', { name: 'old.pdf' })).toBeInTheDocument();
  });

  it('a transfer the app has no row for takes its name from the local copy', async () => {
    const native = createBrowserNative();
    await native.saveAttachment('u1', 'notes.txt', new Uint8Array([1]));
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    renderWithProviders(<MessageList messages={[note('', [{ id: 'u1', name: '첨부 파일', size: 0, mime: null }])]} agentName="Tarry" />, { client, native });
    expect(await screen.findByRole('button', { name: /notes\.txt/ })).toBeInTheDocument();
  });

  it('보관소: an image note keeps its × next to the thumbnail', async () => {
    const native = createBrowserNative();
    await native.saveAttachment('i5', 'pic.png', PNG);
    const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online' });
    renderWithProviders(<MessageList messages={[note('', [mk('i5', 'pic.png')])]} agentName="Tarry" onDeleteFile={async () => undefined} />, { client, native });
    await screen.findByRole('img', { name: 'pic.png' });
    expect(screen.getByRole('button', { name: 'pic.png 삭제' })).toBeInTheDocument();
  });
});
