import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Sheet } from '@/ui/Sheet';
import { renderScreen } from '@/test/utils';

/** A menu sheet whose row opens a second sheet, like the message menu opening the edit sheet. */
function Chain() {
  const [step, setStep] = useState<'menu' | 'edit' | 'none'>('menu');
  return (
    <>
      <Sheet visible={step === 'menu'} onClose={() => setStep('none')} testID="menu-sheet">
        <Pressable testID="go-edit" onPress={() => setStep('edit')}>
          <Text>edit</Text>
        </Pressable>
      </Sheet>
      <Sheet visible={step === 'edit'} onClose={() => setStep('none')} testID="edit-sheet">
        <Text>editing</Text>
      </Sheet>
    </>
  );
}

describe('Sheet', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens a sheet from another sheet only after the first one is gone (iOS refuses two at once)', async () => {
    jest.useFakeTimers();
    await renderScreen(<Chain />);
    expect(screen.getByTestId('menu-sheet')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('go-edit'));
    // the menu is sliding out: the edit sheet must not ask to be shown yet
    expect(screen.queryByText('editing')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.queryByText('editing')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(screen.getByText('editing')).toBeTruthy();
    expect(screen.queryByTestId('menu-sheet')).toBeNull();
  });

  it('opens at once when no other sheet is closing', async () => {
    jest.useFakeTimers();
    function Single() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Pressable testID="open" onPress={() => setOpen(true)}>
            <Text>open</Text>
          </Pressable>
          <Sheet visible={open} onClose={() => setOpen(false)} testID="single-sheet">
            <Text>content</Text>
          </Sheet>
        </>
      );
    }
    await renderScreen(<Single />);
    await fireEvent.press(screen.getByTestId('open'));
    expect(screen.getByText('content')).toBeTruthy();
  });
});
