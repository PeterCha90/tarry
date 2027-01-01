/**
 * Development only for now (see app/(tabs)/_layout.tsx): the puppy walks along the top edge of the tab bar.
 * Only the dog takes touches; the rest of the strip lets them through to the tab's content.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, AppState, Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTr } from '@/i18n';
import { useAppState } from '@/state/app';
import type { Command } from './dogShow';
import { createStripStage, STRIP } from './dogStage';
import { Pet3DGLView } from './Pet3DGLView';

const TABS = new Set(['index', 'bookmark', 'calendar', 'archive']);
/** The dog's touch target, in points. */
export const TARGET = 72;
/** How long a tap keeps it happy, as on the puppy home. */
const HAPPY_MS = 2500;

interface Props {
  /** The route name of the tab in front. */
  tab: string;
  /** False while another screen is over the tabs: it may have a dog of its own, and two must never draw. */
  focused: boolean;
}

/** Nothing is drawn, and so no frame loop runs, whenever the dog cannot be seen. */
export function PetWalkStrip({ tab, focused }: Props) {
  const { petWalks } = useAppState();
  const keyboard = useKeyboardShown();
  const background = useSyncExternalStore(watchAppState, () => AppState.currentState === 'background');
  if (!petWalks || !focused || keyboard || background || !TABS.has(tab)) return null;
  return (
    // no height of its own: it marks the tab bar's top edge, and the strip stands on it
    <View pointerEvents="box-none" style={styles.edge}>
      <WalkingDog />
    </View>
  );
}

function watchAppState(changed: () => void) {
  const subscription = AppState.addEventListener('change', changed);
  return () => subscription.remove();
}

function useKeyboardShown() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Android has no "will" events
    const when = Platform.OS === 'ios' ? 'Will' : 'Did';
    const subscriptions = [
      Keyboard.addListener(`keyboard${when}Show`, () => setShown(true)),
      Keyboard.addListener(`keyboard${when}Hide`, () => setShown(false)),
    ];
    return () => subscriptions.forEach((s) => s.remove());
  }, []);
  return shown;
}

function WalkingDog() {
  const tr = useTr();
  const { width } = useWindowDimensions();
  const [command, setCommand] = useState<Command>('auto');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // the target is moved without rendering again
  const [left] = useState(() => new Animated.Value((width - TARGET) / 2));
  const follow = useCallback((at: number) => left.setValue(at * width - TARGET / 2), [left, width]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const pet = () => {
    clearTimeout(timer.current);
    setCommand('happy');
    timer.current = setTimeout(() => setCommand('auto'), HAPPY_MS);
  };

  return (
    <View testID="pet-walk" pointerEvents="box-none" style={styles.strip}>
      {/* the GL view must take no touches */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {/* a new width needs a new picture */}
        <Pet3DGLView key={width} command={command} stage={createStripStage} onMove={follow} style={styles.fill} />
      </View>
      <Animated.View testID="pet-walk-target" pointerEvents="box-none" style={[styles.target, { transform: [{ translateX: left }] }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={tr('pet.puppy')} onPress={pet} style={styles.fill} />
      </Animated.View>
    </View>
  );
}

/** How far the strip reaches down over the bar: paws nearer the viewer are drawn a little under the floor's line. */
const OVERLAP = 2;

const styles = StyleSheet.create({
  // drawn over the tab bar, which comes after it
  edge: { zIndex: 1 },
  strip: { position: 'absolute', left: 0, right: 0, bottom: -OVERLAP, height: STRIP.height },
  fill: { flex: 1 },
  target: { position: 'absolute', left: 0, bottom: 0, width: TARGET, height: TARGET },
});
