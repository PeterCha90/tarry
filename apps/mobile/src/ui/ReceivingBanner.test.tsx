import { act, fireEvent, screen } from '@testing-library/react-native';
import { shareReceivedFile } from '@/native/fileTransfer';
import { receiving } from '@/native/receiving';
import { ReceivingBanner } from '@/ui/ReceivingBanner';
import { renderScreen } from '@/test/utils';

jest.mock('@/native/fileTransfer', () => ({
  ...jest.requireActual('@/native/fileTransfer'),
  shareReceivedFile: jest.fn(async () => undefined),
}));

afterEach(async () => {
  const n = receiving.getNotice();
  if (n) await act(async () => receiving.clearNotice(n.id));
  await act(async () => receiving.end('a'));
  jest.useRealTimers();
});

describe('the top banner', () => {
  it('says a background receive is done at the top, with 열기, and goes away by itself', async () => {
    jest.useFakeTimers();
    await renderScreen(<ReceivingBanner />);
    await act(async () => receiving.notify({ kind: 'done', name: '견적서.pdf', uri: 'file:///doc/Tarry/abcd-견적서.pdf' }));
    expect(screen.getByText('파일을 받았어요 · 견적서.pdf')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('received-notice-open'));
    expect(shareReceivedFile).toHaveBeenCalledWith('file:///doc/Tarry/abcd-견적서.pdf');
    expect(screen.queryByTestId('received-notice')).toBeNull();

    await act(async () => receiving.notify({ kind: 'failed', undecryptable: false }));
    expect(screen.getByText('파일을 받지 못했어요')).toBeTruthy();
    expect(screen.queryByTestId('received-notice-open')).toBeNull();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(screen.queryByTestId('received-notice')).toBeNull();
  });

  it('shows the progress, not an older notice, while a file is coming in', async () => {
    jest.useFakeTimers();
    await renderScreen(<ReceivingBanner />);
    await act(async () => receiving.notify({ kind: 'done', name: 'old.pdf', uri: 'file:///old.pdf' }));
    await act(async () => receiving.start('a', 'new.pdf', 1000));
    expect(screen.queryByTestId('received-notice')).toBeNull();
    await act(async () => jest.advanceTimersByTime(500));
    expect(screen.getByText('파일 받는 중 · new.pdf')).toBeTruthy();
  });
});
