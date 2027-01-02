import { act, fireEvent, screen } from '@testing-library/react-native';
import { NOTICES } from '@tarry/pet/notices';
import SettingsTab from '@/app/(tabs)/settings';
import NoticesScreen from '@/app/notices';
import { i18n } from '@/i18n';
import { getMockRouter, renderScreen } from '@/test/utils';

beforeEach(() => {
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
});

/** The licence as shown: the file's hard line breaks inside a paragraph are spaces, so it wraps to the phone. */
const shown = (text: string) => text.replace(/(?<!\n)\n(?!\n)/g, ' ');

describe('open source notice', () => {
  it('opens from a row in settings', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('오픈소스 라이선스')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('open-notices'));
    expect(getMockRouter().push).toHaveBeenCalledWith('/notices');
  });

  it('shows three.js with its whole licence, and that the dog artwork is not under it', async () => {
    await renderScreen(<NoticesScreen />);
    expect(screen.getByRole('header', { name: '오픈소스 라이선스' })).toBeTruthy();
    expect(screen.getByText(/^three\.js/)).toBeTruthy();
    expect(screen.getByText(/MIT License/)).toBeTruthy();
    for (const notice of NOTICES) expect(screen.getByText(shown(notice.text))).toHaveProp('selectable', true);
    expect(screen.getByText('강아지 그림과 3D 모델은 MIT 라이선스가 아니에요.')).toBeTruthy();
  });

  it('says it in English too, with the licence unchanged', async () => {
    await act(() => i18n.changeLanguage('en'));
    await renderScreen(<NoticesScreen />);
    expect(screen.getByRole('header', { name: 'Open source licenses' })).toBeTruthy();
    expect(screen.getByText('The dog artwork and 3D models are not under the MIT license.')).toBeTruthy();
    expect(screen.getByText(/The above copyright notice and this permission notice shall be included in all copies/)).toBeTruthy();
  });

  it('goes back', async () => {
    await renderScreen(<NoticesScreen />);
    await fireEvent.press(screen.getByLabelText('뒤로'));
    expect(getMockRouter().back).toHaveBeenCalled();
  });
});
