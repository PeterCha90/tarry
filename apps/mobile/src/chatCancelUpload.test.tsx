import { SHIPPED_FLAGS } from '@tarry/shared';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';
import type { TarryClient } from '@tarry/client';
import { MessageBubble } from '@/features/chat/MessageBubble';
import { createClientPorts } from '@/data/clientPorts';
import { renderScreen } from '@/test/utils';
import type { ChatAttachment, ChatMessage, OutgoingAttachment } from '@/data/ports';

jest.mock('@/native/fileTransfer', () => ({
  ...jest.requireActual('@/native/fileTransfer'),
  readLocalFile: jest.fn(async () => new Uint8Array([1, 2, 3])),
}));

const agent = { name: '태리', presetId: null };

const uploading = (over: Partial<ChatAttachment> = {}): ChatAttachment => ({
  id: 'local:1:file:///a.pdf',
  name: '견적서.pdf',
  mimeType: 'application/pdf',
  size: 10,
  kind: 'file',
  uri: 'file:///a.pdf',
  transfer: 'uploading',
  ...over,
});

const msg = (id: string, attachments: ChatAttachment[]): ChatMessage => ({
  id,
  role: 'user',
  content: '',
  status: 'complete',
  createdAt: new Date().toISOString(),
  engine: null,
  toolCalls: [],
  attachments,
  surfaceIds: [],
  delivery: 'sent',
});

const pdf = (name: string): OutgoingAttachment => ({ name, uri: `file:///${name}`, mimeType: 'application/pdf', size: 3, kind: 'file' });

describe('cancel button on an uploading attachment', () => {
  it('shows an x with the file name for a pending bubble and reports the message', async () => {
    const onCancelUpload = jest.fn();
    const m = msg('local:1', [uploading()]);
    await renderScreen(<MessageBubble message={m} agent={agent} onCancelUpload={onCancelUpload} />);
    const x = await screen.findByLabelText('견적서.pdf 업로드 취소');
    await fireEvent.press(x);
    expect(onCancelUpload).toHaveBeenCalledWith(m);
  });

  it('has none on a file that is already sent', async () => {
    await renderScreen(<MessageBubble message={msg('m1', [uploading({ transfer: 'ready' })])} agent={agent} onCancelUpload={jest.fn()} />);
    expect(screen.queryByTestId('attachment-cancel-upload')).toBeNull();
  });

  it('has none when nobody listens', async () => {
    await renderScreen(<MessageBubble message={msg('local:1', [uploading()])} agent={agent} />);
    expect(screen.queryByTestId('attachment-cancel-upload')).toBeNull();
  });
});

describe('mock port: cancelling a send that is uploading', () => {
  it('removes the pending bubble, creates no message and answers "cancelled"', async () => {
    const { ports } = await renderScreen(<MessageBubble message={msg('x', [])} agent={agent} />, { latencyMs: 5 });
    const conv = await ports.chat.ensureConversation();
    const store = ports.chat.messages(conv.id);
    const before = store.getSnapshot().length;
    const sending = ports.chat.send({ conversationId: conv.id, text: '', attachments: [pdf('a.pdf')] });
    const pending = store.getSnapshot().find((m) => m.id.startsWith('local:'));
    expect(pending?.attachments[0]?.transfer).toBe('uploading');
    ports.chat.cancelSend(pending!.id);
    const res = await sending;
    expect(res).toMatchObject({ ok: false, cancelled: true });
    expect(store.getSnapshot()).toHaveLength(before);
  });
});

const clients: QueryClient[] = [];
afterEach(() => clients.splice(0).forEach((c) => c.clear()));

/** The real port on a stubbed client: only what `send` touches is real. */
function realPorts(files: { send: jest.Mock }, chat: { sendMessage: jest.Mock; sendNote: jest.Mock }, deleteRelayFile: jest.Mock) {
  // any other namespace of the client answers every call with an empty list
  const namespace = (own: object = {}) => new Proxy(own, { get: (t, k) => (k in t ? (t as never)[k] : () => Promise.resolve([])) });
  const client = {
    ctx: { newId: () => 'id1', userId: async () => 'u1' },
    files: namespace(files),
    chat: namespace(chat),
    auth: { getSession: () => Promise.resolve(null), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
    live: { getSnapshot: () => ({ shared: {}, runs: {}, order: [] }), subscribe: () => () => undefined },
    keyStore: { getDeviceKey: () => Promise.resolve(null) },
    realtime: { addListener: () => () => undefined },
    supabase: {},
    flags: SHIPPED_FLAGS,
    devices: namespace(),
    todos: namespace(),
    bookmarks: namespace(),
    storage: namespace(),
    notepad: namespace(),
    jobs: namespace(),
    calendar: namespace(),
    reminders: namespace(),
    profile: namespace(),
    subscription: namespace(),
  } as unknown as TarryClient;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(qc);
  return createClientPorts({ client, queryClient: qc, initialDeviceId: null, deleteRelayFile });
}

describe('real port: cancelling a send that is uploading', () => {
  it('stops between files, deletes what already landed, creates no message and is not an error', async () => {
    let releaseSecond: () => void = () => undefined;
    const send = jest.fn(async (input: { fileName: string; signal?: AbortSignal }) => {
      if (input.fileName === 'a.pdf') return { transferId: 't-a' };
      // the second file is mid-upload when the user cancels; aborting rejects it like the relay client does
      return new Promise<{ transferId: string }>((_res, rej) => {
        releaseSecond = () => rej(new Error('aborted'));
        input.signal?.addEventListener('abort', () => rej(new Error('aborted')));
      });
    });
    const sendMessage = jest.fn();
    const sendNote = jest.fn();
    const deleteRelayFile = jest.fn(async () => undefined);
    const ports = realPorts({ send }, { sendMessage, sendNote }, deleteRelayFile);
    const store = ports.chat.messages('c1');
    const off = store.subscribe(() => undefined);

    const sending = ports.chat.send({ conversationId: 'c1', text: '둘 다', attachments: [pdf('a.pdf'), pdf('b.pdf')] });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const pending = store.getSnapshot().find((m) => m.id.startsWith('local:'));
    expect(pending?.attachments).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(2);

    await act(async () => ports.chat.cancelSend(pending!.id));
    expect(store.getSnapshot().some((m) => m.id.startsWith('local:'))).toBe(false);
    const res = await sending;
    expect(res).toMatchObject({ ok: false, cancelled: true });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(sendNote).not.toHaveBeenCalled();
    expect(deleteRelayFile).toHaveBeenCalledWith('t-a');
    expect(deleteRelayFile).toHaveBeenCalledTimes(1);
    releaseSecond();
    off();
  });

  it('a cancel for an id nobody is sending is ignored', () => {
    const ports = realPorts({ send: jest.fn() }, { sendMessage: jest.fn(), sendNote: jest.fn() }, jest.fn());
    expect(() => ports.chat.cancelSend('local:nope')).not.toThrow();
  });
});
