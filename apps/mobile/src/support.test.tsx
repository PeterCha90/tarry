import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import SettingsTab from '@/app/(tabs)/settings';
import SupportScreen from '@/app/support';
import { i18n } from '@/i18n';
import * as Haptics from 'expo-haptics';
import { getMockRouter, renderScreen } from '@/test/utils';

beforeEach(() => {
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
  (Haptics.notificationAsync as jest.Mock).mockClear();
});

const ready = () => waitFor(() => expect(screen.getByTestId('support-coffee').props.accessibilityState.disabled).toBe(false));

describe('support the developer', () => {
  it('opens from a row in settings', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('개발자 응원하기')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('open-support'));
    expect(getMockRouter().push).toHaveBeenCalledWith('/support');
  });

  it('shows the three tiers with the fallback prices in Korean, and the hint and footnote', async () => {
    await renderScreen(<SupportScreen />);
    await ready();
    expect(screen.getAllByText('개발자 응원하기').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('개발자에게 커피 사주기, ₩3,300')).toBeTruthy();
    expect(screen.getByLabelText('개발자에게 밥 사주기, ₩9,900')).toBeTruthy();
    expect(screen.getByLabelText('개발자에게 치킨 사주기, ₩22,000')).toBeTruthy();
    expect(screen.getByText('₩22,000')).toBeTruthy();
    expect(screen.getByText('태리는 무료예요. 마음에 드셨다면 개발자에게 한 끼 사 주세요.')).toBeTruthy();
    expect(screen.getByText('결제는 Apple 또는 Google을 통해 처리되고, 환불은 각 스토어 정책을 따라요.')).toBeTruthy();
  });

  it('shows the other-currency fallback prices in English', async () => {
    await act(() => i18n.changeLanguage('en'));
    await renderScreen(<SupportScreen />);
    await ready();
    expect(screen.getByLabelText('Buy the developer a coffee, $1.99')).toBeTruthy();
    expect(screen.getByText('$12.99')).toBeTruthy();
  });

  it('buys the tapped tier, shows a spinner and disables the others meanwhile, then says thanks', async () => {
    let finish!: (v: { ok: true; value: { outcome: 'purchased' } }) => void;
    const buy = jest.fn(() => new Promise<{ ok: true; value: { outcome: 'purchased' } }>((r) => (finish = r)));
    await renderScreen(<SupportScreen />, {}, (ports) => {
      ports.support.buy = buy;
    });
    await ready();
    await fireEvent.press(screen.getByTestId('support-meal'));
    expect(buy).toHaveBeenCalledWith('meal');
    expect(screen.getByTestId('support-meal-spinner')).toBeTruthy();
    expect(screen.getByTestId('support-coffee').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('support-chicken').props.accessibilityState.disabled).toBe(true);
    await act(async () => finish({ ok: true, value: { outcome: 'purchased' } }));
    expect(screen.getByText('고마워요! 덕분에 태리가 더 오래 달릴 수 있어요.')).toBeTruthy();
    expect(screen.queryByText('태리는 무료예요. 마음에 드셨다면 개발자에게 한 끼 사 주세요.')).toBeNull();
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
    expect(screen.getByTestId('support-coffee').props.accessibilityState.disabled).toBe(false);
  });

  it('buys with the demo port by default', async () => {
    await renderScreen(<SupportScreen />);
    await ready();
    await fireEvent.press(screen.getByTestId('support-chicken'));
    await waitFor(() => expect(screen.getByTestId('support-thanks')).toBeTruthy());
  });

  it('shows nothing when the person cancels', async () => {
    await renderScreen(<SupportScreen />, {}, (ports) => {
      ports.support.buy = async () => ({ ok: true, value: { outcome: 'cancelled' } });
    });
    await ready();
    await fireEvent.press(screen.getByTestId('support-coffee'));
    expect(screen.queryByTestId('support-thanks')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('태리는 무료예요. 마음에 드셨다면 개발자에게 한 끼 사 주세요.')).toBeTruthy();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });

  it('shows a calm note for a pending purchase and no thanks yet', async () => {
    await renderScreen(<SupportScreen />, {}, (ports) => {
      ports.support.buy = async () => ({ ok: true, value: { outcome: 'pending' } });
    });
    await ready();
    await fireEvent.press(screen.getByTestId('support-coffee'));
    expect(screen.getByText('결제가 승인되면 자동으로 마무리돼요. 조금만 기다려 주세요.')).toBeTruthy();
    expect(screen.queryByTestId('support-thanks')).toBeNull();
  });

  it('shows the error when the purchase fails', async () => {
    await renderScreen(<SupportScreen />, {}, (ports) => {
      ports.support.buy = async () => ({ ok: false, error: '결제를 마치지 못했어요. 잠시 후 다시 시도해 주세요.' });
    });
    await ready();
    await fireEvent.press(screen.getByTestId('support-coffee'));
    expect(screen.getByText('결제를 마치지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
    expect(screen.queryByTestId('support-thanks')).toBeNull();
  });

  it('keeps the cards visible but disabled when the store is unavailable', async () => {
    const { ports } = await renderScreen(<SupportScreen />, {}, (ports) => {
      ports.support.load = async () => ports.support.state.getSnapshot() && undefined;
    });
    await act(async () => {
      (ports.support.state as unknown as { set(v: unknown): void }).set({ status: 'unavailable', tiers: [] });
    });
    expect(screen.getByText('지금은 스토어에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
    for (const id of ['coffee', 'meal', 'chicken']) expect(screen.getByTestId(`support-${id}`).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('개발자에게 커피 사주기, ₩3,300')).toBeTruthy();
  });
});
