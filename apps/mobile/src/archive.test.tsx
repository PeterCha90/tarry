import { screen } from '@testing-library/react-native';
import ArchiveTab from '@/app/(tabs)/archive';
import { renderScreen } from '@/test/utils';

describe('메모장', () => {
  it('shows only the notepad', async () => {
    await renderScreen(<ArchiveTab />);
    expect(screen.getByText('메모장')).toBeTruthy();
    expect(screen.getByTestId('notepad-view')).toBeTruthy();
    expect(screen.queryByTestId('archive-tab-storage')).toBeNull();
    expect(screen.queryByTestId('archive-tab-notepad')).toBeNull();
  });
});
