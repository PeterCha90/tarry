import { act, fireEvent, screen } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import ChatTab from '@/app/(tabs)/index';
import { Composer } from '@/features/chat/Composer';
import { setActiveConversation } from '@/state/app';
import { renderScreen } from '@/test/utils';

describe('composer drafts belong to their conversation', () => {
  it('keeps one draft per conversation and restores it on return', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = (await screen.findByTestId('composer-input')) && ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.changeText(screen.getByTestId('composer-input'), '채팅 초안');

    const other = await act(() => ports.chat.createConversation());
    await act(async () => setActiveConversation(other.id));
    expect(screen.getByTestId('composer-input').props.value).toBe('');

    await act(async () => setActiveConversation(chatId));
    expect(screen.getByTestId('composer-input').props.value).toBe('채팅 초안');
  });

  it('sending clears that conversation draft for good', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '보낼 말');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    const other = await act(() => ports.chat.createConversation());
    await act(async () => setActiveConversation(other.id));
    await act(async () => setActiveConversation(chatId));
    expect(screen.getByTestId('composer-input').props.value).toBe('');
  });

  it('still works bare, without a draft key', async () => {
    await renderScreen(<Composer onSend={() => undefined} bottomInset />);
    await fireEvent.changeText(screen.getByTestId('composer-input'), 'hi');
    expect(screen.getByTestId('composer-input').props.value).toBe('hi');
  });
});

describe('보관소 is not a chat', () => {
  it('shows an ordinary chat even when 보관소 is the conversation picked', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notesId = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
    const kept = ports.chat.messages(notesId).getSnapshot();
    expect(kept.length).toBeGreaterThan(0);
    await act(async () => setActiveConversation(notesId));
    // what is typed here goes to a chat, and 보관소 keeps only what it had
    await fireEvent.changeText(screen.getByTestId('composer-input'), '채팅으로 가는 말');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(await screen.findByText('채팅으로 가는 말')).toBeTruthy();
    expect(ports.chat.messages(notesId).getSnapshot()).toEqual(kept);
    expect(screen.getByTestId('chat-title')).not.toHaveTextContent('보관소');
    expect(screen.queryByTestId('notes-tab-notepad')).toBeNull();
    expect(screen.queryByTestId('notes-tab-storage')).toBeNull();
    expect(screen.queryByTestId('notepad-view')).toBeNull();
    expect(screen.queryByTestId('storage-view')).toBeNull();
  });
});

describe('jump to latest', () => {
  it('shows after scrolling up, hides near the bottom, and scrolls to offset 0', async () => {
    const spy = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => undefined);
    await renderScreen(<ChatTab />);
    const list = await screen.findByTestId('message-list');
    expect(screen.queryByTestId('jump-to-latest')).toBeNull();

    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 600 } } });
    const button = await screen.findByTestId('jump-to-latest');
    expect(button.props.accessibilityLabel).toBe('맨 아래로');

    await fireEvent.press(button);
    expect(spy).toHaveBeenCalledWith({ offset: 0, animated: true });

    await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    expect(screen.queryByTestId('jump-to-latest')).toBeNull();
    spy.mockRestore();
  });
});
