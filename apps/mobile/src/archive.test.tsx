import { fireEvent, screen } from '@testing-library/react-native';
import ArchiveTab from '@/app/(tabs)/archive';
import { createStore } from '@/data/store';
import { renderScreen } from '@/test/utils';

describe('보관함', () => {
  it('opens on the notepad and switches to the file drawer', async () => {
    await renderScreen(<ArchiveTab />);
    expect(screen.getByText('보관함')).toBeTruthy();
    expect(screen.getByTestId('notepad-view')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('archive-tab-storage'));
    expect(screen.queryByTestId('notepad-view')).toBeNull();
    expect(screen.queryByTestId('archive-loading')).toBeNull();
    expect(screen.getByText('여행')).toBeTruthy();
  });

  it('shows the drawer as loading until the notes conversation is known', async () => {
    await renderScreen(<ArchiveTab />, {}, (ports) => {
      ports.chat.conversations = createStore([]);
    });
    expect(screen.getByTestId('notepad-view')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('archive-tab-storage'));
    expect(screen.getByTestId('archive-loading')).toBeTruthy();
  });
});
