import { act, fireEvent, screen, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import ChatTab from '@/app/(tabs)/index';
import type { ChatMessage } from '@/data/ports';
import { renderScreen } from '@/test/utils';

/** The mock's message stores are mutable; the port type only exposes reading. */
const mutable = (s: unknown) => s as { update(fn: (l: ChatMessage[]) => ChatMessage[]): void };

const GREETING = '안녕하세요! 저는 태리예요. 할 일, 북마크, 일정을 편하게 맡겨 주세요.';

describe('copy an answer', () => {
  beforeEach(() => {
    (Clipboard.setStringAsync as jest.Mock).mockClear();
  });

  it('is offered beside a finished agent bubble only', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const chatId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '안녕');
    await fireEvent.press(screen.getByTestId('send-button'));
    const user = await screen.findByTestId('bubble-user');
    expect(screen.getAllByTestId('copy-button').length).toBeGreaterThanOrEqual(1);
    // the button is a sibling of the message column, so look from the row
    expect(within(user.parent!.parent!.parent!).queryByTestId('copy-button')).toBeNull();

    const before = screen.getAllByTestId('copy-button').length;
    await act(async () => {
      mutable(ports.chat.messages(chatId)).update((l) => [...l, { ...l[0]!, id: 'streaming-1', content: '쓰는 중', status: 'streaming' } as ChatMessage]);
    });
    expect(screen.getAllByTestId('copy-button').length).toBe(before);
  });

  it('copies the text of the answer and shows a check for a moment', async () => {
    jest.useFakeTimers();
    try {
      await renderScreen(<ChatTab />);
      const button = (await screen.findAllByTestId('copy-button'))[0]!;
      expect(button.props.accessibilityLabel).toBe('답변 복사');
      await act(async () => {
        fireEvent.press(button);
      });
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(GREETING);
      expect(screen.getAllByTestId('copy-button')[0]!.props.accessibilityLabel).toBe('복사됨');
      await act(async () => {
        jest.advanceTimersByTime(1600);
      });
      expect(screen.getAllByTestId('copy-button')[0]!.props.accessibilityLabel).toBe('답변 복사');
    } finally {
      jest.useRealTimers();
    }
  });
});
