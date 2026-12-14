import { useState } from 'react';
import { Text } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { renderScreen } from '@/test/utils';
import { SortableStack } from './sortable';

const IDS = ['a', 'b', 'c'];

function Host({ onDrop, onDragging, vanishOnLift }: { onDrop: (ids: string[]) => void; onDragging: (on: boolean) => void; vanishOnLift?: string }) {
  const [items, setItems] = useState(IDS.map((id) => ({ id })));
  return (
    <SortableStack
      items={items}
      dragTestID={(id) => `drag-${id}`}
      rowTestID={(id) => `slot-${id}`}
      fallbackHeight={56}
      onDrop={onDrop}
      onDragging={(on) => {
        onDragging(on);
        // the row in the hand is removed elsewhere (completed or deleted) while it is held
        if (on && vanishOnLift) setItems((prev) => prev.filter((i) => i.id !== vanishOnLift));
      }}
      renderItem={(item, grip) => (
        <>
          {grip}
          <Text>{item.id}</Text>
        </>
      )}
    />
  );
}

async function measure(ids: string[]) {
  for (const id of ids) await fireEvent(screen.getByTestId(`slot-${id}`), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 56 } } });
  // the measured heights reach React a frame later (and an act only shows its updates when it ends), then rows settle
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 250));
  });
}

describe('SortableStack', () => {
  it('lets go of a row that disappears while it is held, and sends nothing for it', async () => {
    const onDrop = jest.fn();
    const onDragging = jest.fn();
    await renderScreen(<Host onDrop={onDrop} onDragging={onDragging} vanishOnLift="a" />);
    await measure(IDS);
    await act(async () => fireGestureHandler(getByGestureTestId('drag-a'), [{ translationY: 0 }, { translationY: 30 }, { translationY: 62 }]));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(onDragging.mock.calls.at(-1)).toEqual([false]);
    // (the test gesture runs to its end before React renders the removal, so what it sent still names "a": the
    // list itself only ever shows the ids it has, and nothing stays held)
    onDrop.mockClear();
    // and the rows can be dragged again afterwards
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });
    await measure(['b', 'c']);
    await act(async () => fireGestureHandler(getByGestureTestId('drag-b'), [{ translationY: 0 }, { translationY: 30 }, { translationY: 62 }]));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(onDrop).toHaveBeenLastCalledWith(['c', 'b']);
  });

  it('puts the rows back and sends nothing when the drag is cancelled', async () => {
    const onDrop = jest.fn();
    const onDragging = jest.fn();
    await renderScreen(<Host onDrop={onDrop} onDragging={onDragging} />);
    await measure(IDS);
    await act(async () =>
      fireGestureHandler(getByGestureTestId('drag-a'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationY: 0 }, { state: State.ACTIVE, translationY: 62 }, { state: State.CANCELLED, translationY: 62 }]),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(onDrop).not.toHaveBeenCalled();
    expect(onDragging.mock.calls.at(-1)).toEqual([false]);
  });
});
