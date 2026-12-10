import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import ChatTab from '@/app/(tabs)/index';
import type { ChatMessage } from '@/data/ports';
import { setActiveConversation } from '@/state/app';
import { setReplyTarget } from '@/features/chat/drafts';
import { renderScreen } from '@/test/utils';

/** The mock's message stores are mutable; the port type only exposes reading. */
const mutable = (s: unknown) => s as { update(fn: (l: ChatMessage[]) => ChatMessage[]): void };

const GREETING = '안녕하세요! 저는 태리예요. 할 일, 북마크, 일정을 편하게 맡겨 주세요.';

describe('comments (댓글) on an agent bubble', () => {
  it('offers the button on a finished agent bubble only', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '안녕');
    await fireEvent.press(screen.getByTestId('send-button'));
    await screen.findByTestId('bubble-user');
    // the greeting is finished: one button, none under the user's own bubble
    expect(screen.getAllByTestId('reply-button').length).toBeGreaterThanOrEqual(1);
    const user = screen.getAllByTestId('bubble-user')[0]!;
    expect(within(user.parent!.parent!).queryByTestId('reply-button')).toBeNull();

    const before = screen.getAllByTestId('reply-button').length;
    await act(async () => {
      mutable(ports.chat.messages(chatId)).update((l) => [...l, { ...l[0]!, id: 'streaming-1', content: '쓰는 중', status: 'streaming' } as ChatMessage]);
    });
    expect(screen.getAllByTestId('reply-button').length).toBe(before);
  });

  it('shows the banner with the quoted text, cancel removes it', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.press((await screen.findAllByTestId('reply-button'))[0]!);
    const banner = await screen.findByTestId('reply-banner');
    expect(within(banner).getByText('태리에게 댓글 다는 중')).toBeTruthy();
    expect(within(banner).getByText(GREETING)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reply-cancel'));
    expect(screen.queryByTestId('reply-banner')).toBeNull();
  });

  it('the long-press menu of an agent bubble starts a comment too', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent(screen.getAllByTestId('bubble-agent')[0]!, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-reply'));
    expect(await screen.findByTestId('reply-banner')).toBeTruthy();
  });

  it('sends the target, clears it, and the sent bubble quotes the original', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.press((await screen.findAllByTestId('reply-button'))[0]!);
    // a comment needs text or a file
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(screen.getByTestId('reply-banner')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('composer-input'), '이 부분 더 알려줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    expect(screen.queryByTestId('reply-banner')).toBeNull();

    const sent = ports.chat.messages(chatId).getSnapshot().find((m) => m.role === 'user')!;
    expect(sent.replyToId).toBeTruthy();
    const bubble = (await screen.findAllByTestId('bubble-user'))[0]!;
    const quote = within(bubble).getByTestId('reply-quote');
    expect(within(quote).getByText(GREETING)).toBeTruthy();

    const spy = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
    await fireEvent.press(quote);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ viewPosition: 0.5 }));
    spy.mockRestore();
  });

  it('keeps the target when leaving the conversation and coming back', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    const notesId = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
    await fireEvent.press((await screen.findAllByTestId('reply-button'))[0]!);
    await act(async () => setActiveConversation(notesId));
    expect(screen.queryByTestId('reply-banner')).toBeNull();
    await act(async () => setActiveConversation(chatId));
    expect(await screen.findByTestId('reply-banner')).toBeTruthy();
  });

  it('shows a neutral label when the original is not loaded', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '오래된 답변에 대해');
    await fireEvent.press(screen.getByTestId('send-button'));
    await screen.findByTestId('bubble-user');
    await act(async () => {
      mutable(ports.chat.messages(chatId)).update((l) => l.map((m) => (m.role === 'user' ? { ...m, replyToId: 'gone' } : m)));
    });
    const quote = await screen.findByTestId('reply-quote');
    expect(within(quote).getByText('원본 메시지')).toBeTruthy();
    const spy = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined);
    await fireEvent.press(quote);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('has no comment button in 보관소', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notesId = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!.id;
    await act(async () => setActiveConversation(notesId));
    await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('reply-button')).toBeNull();
  });
});

describe('comments (댓글) on the user\'s own bubble', () => {
  it('has its own button, and the banner and the quote say whose words they are', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '토요일에 선물 사기');
    await fireEvent.press(screen.getByTestId('send-button'));
    await fireEvent.press(await screen.findByTestId('reply-button-mine'));
    const banner = await screen.findByTestId('reply-banner');
    expect(within(banner).getByText('내 메시지에 댓글 다는 중')).toBeTruthy();
    expect(within(banner).getByText('토요일에 선물 사기')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('composer-input'), '일요일로 바꿔줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    const quote = await screen.findByTestId('reply-quote');
    expect(within(quote).getByText('나')).toBeTruthy();
    expect(within(quote).getByText('토요일에 선물 사기')).toBeTruthy();
    expect(screen.queryByTestId('reply-banner')).toBeNull();
  });
});

describe('Markdown in a comment', () => {
  it('is drawn in the banner and in the quote, not shown as marks', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await screen.findByTestId('composer-input');
    await act(async () => {
      mutable(ports.chat.messages(chatId)).update((l) => [...l, { ...l[0]!, id: 'md-1', content: '## 이번 주\n\n할 일을 **정리**했어요.\n\n- 보고서 `초안`' } as ChatMessage]);
      setReplyTarget(chatId, 'md-1');
    });
    const banner = await screen.findByTestId('reply-banner');
    // the emphasised word is its own run of text; no heading, bold or code marks are left
    expect(within(banner).getByText('정리')).toBeTruthy();
    expect(within(banner).getByText('초안')).toBeTruthy();
    expect(within(banner).queryByText(/##|\*\*|`/)).toBeNull();

    await fireEvent.changeText(screen.getByTestId('composer-input'), '첫째 거 미뤄줘');
    await fireEvent.press(screen.getByTestId('send-button'));
    const quote = await screen.findByTestId('reply-quote');
    expect(within(quote).getByText('정리')).toBeTruthy();
    expect(within(quote).queryByText(/##|\*\*|`/)).toBeNull();
    expect(quote.props.accessibilityLabel).toBe('태리: 이번 주 할 일을 정리했어요. • 보고서 초안');
  });
});
