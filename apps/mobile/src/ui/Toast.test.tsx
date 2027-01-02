import { act, fireEvent, screen } from '@testing-library/react-native';
import { Button, StyleSheet } from 'react-native';
import { renderScreen } from '@/test/utils';
import { toastFloor, useToast } from './Toast';

function Say() {
  const toast = useToast();
  return <Button title="say" onPress={() => toast.show({ message: 'hello' })} />;
}
/** How high the toast stands: the bottom of the view it is in. */
const bottom = () => {
  for (let node = screen.getByText('hello').parent; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style) as { bottom?: number } | undefined;
    if (style?.bottom !== undefined) return style.bottom;
  }
  return undefined;
};

afterEach(() => toastFloor.set(0));

test('a toast stands above the dog\'s floor while there is one', async () => {
  await renderScreen(<Say />);
  await fireEvent.press(screen.getByText('say'));
  const without = bottom()!;
  await act(async () => toastFloor.set(72));
  expect(bottom()).toBe(without + 72);
});
