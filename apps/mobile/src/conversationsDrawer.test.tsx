import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import Conversations from '@/app/conversations';
import { getMockRouter, renderScreen } from '@/test/utils';
import { appStateStore } from '@/state/app';

beforeEach(() => {
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
});

describe('conversation drawer', () => {
  it('puts a 🗄️ before the 보관소 title, hidden from screen readers, with the label unchanged', async () => {
    await renderScreen(<Conversations />);
    const row = await screen.findByTestId('notes-conversation');
    expect(row.props.accessibilityLabel).toBe('보관소, 나만 보는 공간');
    const emoji = within(row).getByTestId('notes-emoji', { includeHiddenElements: true });
    expect(within(emoji).getByText('🗄️', { includeHiddenElements: true })).toBeTruthy();
    expect(emoji.props.accessibilityElementsHidden).toBe(true);
    expect(emoji.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(within(row).getByText('보관소')).toBeTruthy();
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
    await renderScreen(<Conversations />);
    await fireEvent.press(await screen.findByTestId('notes-conversation'));
    await fireEvent.press(screen.getByTestId('close-conversations'));
    expect(appStateStore.getSnapshot().activeConversationId).toBeTruthy();
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 300));
    // the second close while sliding away is ignored
    expect(getMockRouter().back).toHaveBeenCalledTimes(1);
  });
});
