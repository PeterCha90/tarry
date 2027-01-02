import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import Conversations from '@/app/conversations';
import { getMockRouter, renderScreen } from '@/test/utils';
import { appStateStore } from '@/state/app';

beforeEach(() => {
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
});

describe('conversation drawer', () => {
  it('lists chats only: 보관소 is on its own tab', async () => {
    const { ports } = await renderScreen(<Conversations />);
    const all = ports.chat.conversations.getSnapshot();
    expect(all.some((c) => c.kind === 'notes')).toBe(true);
    expect(screen.queryByTestId('notes-conversation')).toBeNull();
    expect(screen.queryByText('보관소')).toBeNull();
    expect(screen.getAllByLabelText('대화 삭제')).toHaveLength(all.filter((c) => c.kind !== 'notes').length);
  });

  it('takes 90% of the width and closes from the blurred strip', async () => {
    await renderScreen(<Conversations />);
    const drawer = screen.getByTestId('conversations-drawer');
    const flat = [drawer.props.style].flat(Infinity).reduce((a: Record<string, unknown>, s: unknown) => ({ ...a, ...(s as object) }), {});
    // jest's window is 750 wide
    expect(flat.width).toBe(Math.round(750 * 0.9));
    expect(getMockRouter().back).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('conversations-backdrop'));
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalledTimes(1));
  });

  it('switches conversation and slides away once', async () => {
    const { ports } = await renderScreen(<Conversations />);
    const chat = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!;
    await fireEvent.press(screen.getByText(chat.title ?? '새 대화'));
    await fireEvent.press(screen.getByTestId('close-conversations'));
    expect(appStateStore.getSnapshot().activeConversationId).toBe(chat.id);
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 300));
    // the second close while sliding away is ignored
    expect(getMockRouter().back).toHaveBeenCalledTimes(1);
  });
});
