import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { MessageBubble } from '@/features/chat/MessageBubble';
import { fitThumb } from '@/features/chat/PictureThumb';
import { isPreviewableImage, PREVIEW_MAX_BYTES, resetImagePreviewCache, resolveImageUri } from '@/native/imagePreview';
import { listReceivedFiles, receiveTransfer, shareReceivedFile } from '@/native/fileTransfer';
import { renderScreen } from '@/test/utils';
import type { ChatAttachment, ChatMessage } from '@/data/ports';
import type { ClientRuntime } from '@/data/context';

jest.mock('@/native/fileTransfer', () => ({
  listReceivedFiles: jest.fn(() => []),
  receiveTransfer: jest.fn(),
  shareReceivedFile: jest.fn(async () => undefined),
}));

const mockList = listReceivedFiles as jest.Mock;
const mockReceive = receiveTransfer as jest.Mock;
const mockShare = shareReceivedFile as jest.Mock;

const agent = { name: '태리', presetId: null };

const att = (over: Partial<ChatAttachment> = {}): ChatAttachment => ({
  id: 'abcdef12-0000-0000-0000-000000000001',
  name: '거실.png',
  mimeType: 'image/png',
  size: 5_000,
  kind: 'image',
  uri: 'file:///docs/Tarry/abcdef12-거실.png',
  transfer: 'ready',
  ...over,
});

const msg = (attachments: ChatAttachment[], content = ''): ChatMessage => ({
  id: 'm1',
  role: 'user',
  content,
  status: 'complete',
  createdAt: new Date().toISOString(),
  engine: null,
  toolCalls: [],
  attachments,
  surfaceIds: [],
  delivery: 'sent',
});

beforeEach(() => {
  resetImagePreviewCache();
  mockList.mockReset().mockReturnValue([]);
  mockReceive.mockReset();
  mockShare.mockClear();
});

describe('picture attachments in a chat bubble', () => {
  it('shows a picture preview, not a file chip', async () => {
    await renderScreen(<MessageBubble message={msg([att()])} agent={agent} />);
    const thumb = await screen.findByTestId('attachment-abcdef12-0000-0000-0000-000000000001');
    expect(thumb.props.accessibilityRole).toBe('imagebutton');
    expect(thumb.props.accessibilityLabel).toBe('거실.png 크게 보기');
    // the chip has an icon row with the file name as text; the thumbnail has none
    expect(screen.queryByText('거실.png')).toBeNull();
  });

  it('draws a picture-only message of mine without the orange bubble', async () => {
    await renderScreen(<MessageBubble message={msg([att()])} agent={agent} />);
    await screen.findByTestId('files-only');
    expect(screen.queryByTestId('bubble-user')).toBeNull();
  });

  it('keeps the chip for a file that is not a picture', async () => {
    const pdf = att({ id: 'pdf', name: '견적서.pdf', mimeType: 'application/pdf', kind: 'file', uri: 'file:///x.pdf' });
    await renderScreen(<MessageBubble message={msg([pdf])} agent={agent} />);
    const chip = await screen.findByTestId('attachment-pdf');
    expect(chip.props.accessibilityRole).toBe('button');
    expect(screen.getByText('견적서.pdf')).toBeTruthy();
  });

  it('keeps the chip for a picture format the Image cannot draw (HEIC)', async () => {
    const heic = att({ id: 'heic', name: 'IMG_1.heic', mimeType: 'image/heic', uri: null });
    await renderScreen(<MessageBubble message={msg([heic])} agent={agent} />);
    expect((await screen.findByTestId('attachment-heic')).props.accessibilityRole).toBe('button');
  });

  it('falls back to the chip when the picture has no bytes on this phone and none can be fetched', async () => {
    // no relay in mock mode, nothing cached
    const gone = att({ uri: null, transfer: 'expired' });
    await renderScreen(<MessageBubble message={msg([gone])} agent={agent} />);
    const chip = await screen.findByTestId(`attachment-${gone.id}`);
    await waitFor(() => expect(chip.props.accessibilityRole).toBe('button'));
    expect(screen.getByText('파일 만료됨')).toBeTruthy();
  });

  it('falls back to the chip for a ready picture without bytes when there is no relay', async () => {
    const lost = att({ uri: null });
    await renderScreen(<MessageBubble message={msg([lost])} agent={agent} />);
    await waitFor(() => expect(screen.getByTestId(`attachment-${lost.id}`).props.accessibilityRole).toBe('button'));
  });

  it('downloads a picture that is only on the relay and returns the saved file', async () => {
    const a = att({ uri: null });
    let finish: (uri: string) => void = () => undefined;
    mockReceive.mockReturnValue(new Promise<{ uri: string }>((res) => (finish = (uri) => res({ uri }))));
    const runtime = fakeRuntime();
    const pending = resolveImageUri(a, runtime);
    await act(async () => undefined);
    expect(mockReceive).toHaveBeenCalledTimes(1);
    finish('file:///docs/Tarry/abcdef12-거실.png');
    expect(await pending).toBe('file:///docs/Tarry/abcdef12-거실.png');
  });

  it('opens the viewer on tap and closes it with the close button', async () => {
    await renderScreen(<MessageBubble message={msg([att()])} agent={agent} />);
    expect(screen.queryByTestId('image-viewer-close')).toBeNull();
    await fireEvent.press(await screen.findByTestId('attachment-abcdef12-0000-0000-0000-000000000001'));
    const close = await screen.findByTestId('image-viewer-close');
    expect(close.props.accessibilityLabel).toBe('닫기');
    expect(screen.getByTestId('image-viewer-picture')).toBeTruthy();
    await fireEvent.press(close);
    await waitFor(() => expect(screen.queryByTestId('image-viewer-close')).toBeNull());
  });

  it('shares the picture from the viewer through the existing share sheet', async () => {
    const a = att();
    await renderScreen(<MessageBubble message={msg([a])} agent={agent} />);
    await fireEvent.press(await screen.findByTestId(`attachment-${a.id}`));
    await fireEvent.press(await screen.findByTestId('image-viewer-share'));
    expect(mockShare).toHaveBeenCalledWith(a.uri);
  });

  it('keeps the long-press file menu on the thumbnail', async () => {
    const onFileMenu = jest.fn();
    const a = att();
    await renderScreen(<MessageBubble message={msg([a])} agent={agent} onFileMenu={onFileMenu} />);
    await fireEvent(await screen.findByTestId(`attachment-${a.id}`), 'longPress');
    expect(onFileMenu).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('image-viewer-close')).toBeNull();
  });
});

describe('picture cache and download', () => {
  it('uses the saved copy without touching the relay', async () => {
    const a = att({ uri: null });
    mockList.mockReturnValue([{ name: '거실.png', uri: 'file:///docs/Tarry/abcdef12-거실.png', size: 5 }]);
    expect(await resolveImageUri(a, fakeRuntime())).toBe('file:///docs/Tarry/abcdef12-거실.png');
    expect(mockReceive).not.toHaveBeenCalled();
  });

  it('downloads once and then answers from the cache', async () => {
    const a = att({ uri: null });
    mockReceive.mockResolvedValue({ uri: 'file:///docs/Tarry/abcdef12-거실.png' });
    const runtime = fakeRuntime();
    const [one, two] = await Promise.all([resolveImageUri(a, runtime), resolveImageUri(a, runtime)]);
    expect(one).toBe(two);
    await resolveImageUri(a, runtime);
    expect(mockReceive).toHaveBeenCalledTimes(1);
  });

  it('does not download a picture above the automatic limit', async () => {
    const runtime = fakeRuntime();
    expect(await resolveImageUri(att({ uri: null, size: PREVIEW_MAX_BYTES + 1 }), runtime)).toBeNull();
    // the size is also checked against the relay row when the message did not know it
    expect(await resolveImageUri(att({ uri: null, size: null, id: 'big-0000-0000' }), fakeRuntime({ size: PREVIEW_MAX_BYTES + 1 }))).toBeNull();
    expect(mockReceive).not.toHaveBeenCalled();
  });

  it('gives up quietly when the transfer is gone or the download fails', async () => {
    expect(await resolveImageUri(att({ uri: null }), fakeRuntime({ row: null }))).toBeNull();
    expect(await resolveImageUri(att({ uri: null, id: 'old-0000-0000' }), fakeRuntime({ expiresAt: new Date(Date.now() - 1000).toISOString() }))).toBeNull();
    mockReceive.mockRejectedValue(new Error('offline'));
    expect(await resolveImageUri(att({ uri: null, id: 'bad-0000-0000' }), fakeRuntime())).toBeNull();
  });

  it('knows which names and types are drawn', () => {
    const base = { mimeType: null, uri: null, kind: 'file' as const };
    for (const name of ['a.png', 'a.JPG', 'a.jpeg', 'a.gif', 'a.webp']) expect(isPreviewableImage({ ...base, name })).toBe(true);
    expect(isPreviewableImage({ ...base, name: 'noext', mimeType: 'image/webp' })).toBe(true);
    for (const name of ['a.heic', 'a.pdf', 'a.svg']) expect(isPreviewableImage({ ...base, name })).toBe(false);
  });

  it('fits a picture into the thumbnail box and keeps its aspect ratio', () => {
    expect(fitThumb(2000, 1000)).toEqual({ width: 220, height: 110 });
    expect(fitThumb(1000, 4000)).toEqual({ width: 65, height: 260 });
  });
});

function fakeRuntime(over: { row?: null; size?: number; expiresAt?: string } = {}): ClientRuntime {
  const row = over.row === null ? null : { id: 'abcdef12-0000-0000-0000-000000000001', size: over.size ?? 5_000, expires_at: over.expiresAt ?? new Date(Date.now() + 3_600_000).toISOString() };
  return {
    relay: {} as never,
    fileKey: async () => new Uint8Array(32),
    client: { files: { getTransfer: jest.fn(async () => row) } },
  } as unknown as ClientRuntime;
}
