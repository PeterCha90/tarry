import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import ChatTab from '@/app/(tabs)/index';
import type { ChatMessage } from '@/data/ports';
import { appStateStore, setActiveConversation, setFocusMessage } from '@/state/app';
import { renderScreen } from '@/test/utils';

describe('chat screen brings a searched message into view', () => {
  afterEach(() => jest.restoreAllMocks());

  it('scrolls to it, tints it, and clears the target so it never jumps twice', async () => {
    const spy = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<ChatTab />);
    await screen.findByTestId('message-list');
    const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    const msg = ports.chat.messages(conv.id).getSnapshot()[0]!;
    await act(async () => setFocusMessage({ conversationId: conv.id, messageId: msg.id, createdAt: msg.createdAt }));
    await waitFor(() => expect(appStateStore.getSnapshot().focusMessage).toBeNull());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({ viewPosition: 0.5 });
    expect(await screen.findByTestId('search-highlight')).toBeTruthy();
    // an unrelated re-render does not jump again
    await act(async () => setActiveConversation(conv.id));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('opens 보관소 on its memo tab for a hit there', async () => {
    jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    await fireEvent.press(await screen.findByTestId('notes-tab-storage'));
    expect(screen.queryByTestId('composer-input')).toBeNull();
    const msg = ports.chat.messages(notes.id).getSnapshot()[0]!;
    await act(async () => setFocusMessage({ conversationId: notes.id, messageId: msg.id, createdAt: msg.createdAt }));
    expect(await screen.findByTestId('composer-input')).toBeTruthy();
    await waitFor(() => expect(appStateStore.getSnapshot().focusMessage).toBeNull());
  });

  it('asks for an older message to be loaded, then gives up politely when it is not there', async () => {
    const reveal = jest.fn(async () => ({ ok: true as const, value: undefined }));
    const { ports } = await renderScreen(<ChatTab />, {}, (p) => {
      p.chat.revealMessage = reveal;
    });
    await screen.findByTestId('message-list');
    const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    await act(async () => setFocusMessage({ conversationId: conv.id, messageId: 'ghost', createdAt: '2020-01-01T00:00:00.000Z' }));
    await waitFor(() => expect(reveal).toHaveBeenCalledWith(conv.id, '2020-01-01T00:00:00.000Z'));
    await waitFor(() => expect(appStateStore.getSnapshot().focusMessage).toBeNull());
    expect(await screen.findByText('그 메시지는 더 이상 없어요')).toBeTruthy();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('jumps once the older message has been loaded', async () => {
    const spy = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<ChatTab />);
    await screen.findByTestId('message-list');
    const conv = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    const store = ports.chat.messages(conv.id) as unknown as { update: (fn: (l: ChatMessage[]) => ChatMessage[]) => void; getSnapshot: () => ChatMessage[] };
    // the "older" message appears in the list only when reveal is called, like the real port after its fetch
    const older: ChatMessage = { ...store.getSnapshot()[0]!, id: 'older', content: '아주 옛날 메시지', createdAt: '2020-01-01T00:00:00.000Z' };
    ports.chat.revealMessage = async () => {
      store.update((l) => [older, ...l]);
      return { ok: true, value: undefined };
    };
    await act(async () => setFocusMessage({ conversationId: conv.id, messageId: 'older', createdAt: older.createdAt }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(appStateStore.getSnapshot().focusMessage).toBeNull();
  });
});
