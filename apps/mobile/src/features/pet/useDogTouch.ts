/** Tap and hold on the dog, as `Pressable` props: a tap pets, a second's hold without moving opens the menu. */
import { useCallback, useRef, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { useTr } from '@/i18n';

export const HOLD_MS = 1000;
/** `Pressable` gives up the hold beyond this many points; what is under way is cancelled at the same distance. */
const SLOP = 10;

export function useDogTouch({ onTap, onHold, onDrag }: { onTap: () => void; onHold: () => void; onDrag: () => void }) {
  const tr = useTr();
  const start = useRef<{ x: number; y: number } | null>(null);
  /** This press became a drag: lifted inside the target, it still is no tap. */
  const dragged = useRef(false);
  const [touched, setTouched] = useState(false);
  // after the release, which the same event also carries, has had its `onPress`
  const touchEnded = () => void setTimeout(() => (dragged.current = false), 0);
  // a target removed under the finger (drawing failed) never hears the press end
  const target = useCallback((node: unknown) => {
    if (node) return;
    start.current = null;
    dragged.current = false;
    setTouched(false);
  }, []);
  return {
    /** A finger is on the dog: it stands still for it. */
    touched,
    props: {
      ref: target,
      onTouchEnd: touchEnded,
      onTouchCancel: touchEnded,
      delayLongPress: HOLD_MS,
      onPress: () => {
        if (dragged.current) dragged.current = false;
        else onTap();
      },
      onLongPress: onHold,
      onPressIn: ({ nativeEvent }: GestureResponderEvent) => {
        // also called when a finger comes back onto the dog: a drag stays a drag
        start.current = dragged.current ? null : { x: nativeEvent?.pageX ?? 0, y: nativeEvent?.pageY ?? 0 };
        setTouched(true);
      },
      onPressMove: ({ nativeEvent }: GestureResponderEvent) => {
        const from = start.current;
        if (!from || Math.hypot(nativeEvent.pageX - from.x, nativeEvent.pageY - from.y) <= SLOP) return;
        start.current = null;
        dragged.current = true;
        onDrag();
      },
      onPressOut: () => setTouched(false),
      // a screen reader cannot hold: the menu is also an action of its own
      accessibilityActions: [{ name: 'menu', label: tr('pet.openMenu') }],
      onAccessibilityAction: () => onHold(),
    },
  };
}
