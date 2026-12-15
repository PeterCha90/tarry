import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import ChatTab from '@/app/(tabs)/index';
import { FloatingAgent } from '@/ui/FloatingAgent';
import { renderScreen } from '@/test/utils';

describe('agent activity on the floating avatar', () => {
  it('shows a short status line and a matching prop while the agent works, then clears both', async () => {
    await renderScreen(<ChatTab />, { streamDelayMs: 5 });
    expect(screen.queryByTestId('agent-status')).toBeNull();
    // the header no longer shows "PC 온라인"
    expect(screen.queryByTestId('core-status-text')).toBeNull();
    expect(screen.queryByText('PC 온라인')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('composer-input'), '강아지 간식 검색해 줘');
    await fireEvent.press(screen.getByTestId('send-button'));

    const pill = await screen.findByTestId('agent-status');
    expect(within(pill).getByText(/검색 중이에요|열심히 찾아보고 있어요/)).toBeTruthy();
    expect(screen.getByTestId('agent-prop-search')).toBeTruthy();
    // the old line above the bubble is gone
    expect(screen.queryByText(/웹 검색/)).toBeNull();

    await waitFor(() => expect(screen.queryByTestId('agent-status')).toBeNull(), { timeout: 4000 });
    expect(screen.queryByTestId('agent-prop-search')).toBeNull();
  });

  it.each([
    ['think', '생각 중이에요'],
    ['read', '읽어보고 있어요'],
    ['code', '코드를 만지고 있어요'],
    ['write', '일하고 있어요'],
  ] as const)('draws the %s prop with its line', async (kind, label) => {
    await renderScreen(<FloatingAgent name="태리" presetId="dog-01" activity={{ kind, label, key: `m:${kind}` }} />);
    expect(screen.getByTestId(`agent-prop-${kind}`)).toBeTruthy();
    expect(within(screen.getByTestId('agent-status')).getByText(label)).toBeTruthy();
  });

  it('spins a small spinner in front of the status text', async () => {
    await renderScreen(<FloatingAgent name="태리" presetId="dog-01" activity={{ kind: 'code', label: '코드를 만지고 있어요', key: 'm:code' }} />);
    const pill = screen.getByTestId('agent-status');
    expect(within(pill).getByTestId('agent-status-spinner')).toBeTruthy();
    expect(within(pill).getByText('코드를 만지고 있어요')).toBeTruthy();
  });

  it('is just the face when idle', async () => {
    await renderScreen(<FloatingAgent name="태리" presetId="dog-01" activity={null} />);
    expect(screen.queryByTestId('agent-status')).toBeNull();
    expect(screen.queryByTestId(/^agent-prop-/)).toBeNull();
  });
});
