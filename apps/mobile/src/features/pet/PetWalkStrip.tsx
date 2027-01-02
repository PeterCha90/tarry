/**
 * Development only for now (see app/(tabs)/_layout.tsx): the puppy walks along the top edge of the tab bar.
 * Only the dog takes touches; the rest of the strip lets them through to the tab's content. Holding the dog opens
 * its menu, and play mode makes the same picture taller (there is never a second one).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, AppState, Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTr } from '@/i18n';
import { setPetCovers, useAppState } from '@/state/app';
import { useTheme } from '@/theme';
import type { Command } from './dogShow';
import { createStripStage, STRIP } from './dogStage';
import { Pet3DGLView } from './Pet3DGLView';
import { menuLeft, PetMenu } from './PetMenu';
import { PlaySurface } from './PlaySurface';
import { useDogTouch } from './useDogTouch';
import { usePetDay } from './usePetDay';
import { usePetPlay } from './usePetPlay';

// `index` is the chat: the dog stays off it, as it would stand over the composer
const TABS = new Set(['todo', 'bookmark', 'calendar', 'archive']);
/** The dog's touch target, in points. */
export const TARGET = 72;
/** How long a tap keeps it happy, as on the puppy home. */
const HAPPY_MS = 2500;
/** Play mode's share of the window's height, above the tab bar. */
export const PLAY_SHARE = 0.45;

interface Props {
  /** The route name of the tab in front. */
  tab: string;
  /** False while another screen is over the tabs: it may have a dog of its own, and two must never draw. */
  focused: boolean;
}

/** Nothing is drawn, and so no frame loop runs, whenever the dog cannot be seen. */
export function PetWalkStrip({ tab, focused }: Props) {
  const { petWalks } = useAppState();
  usePetDay();
  const keyboard = useKeyboardShown();
  const background = useSyncExternalStore(watchAppState, () => AppState.currentState === 'background');
  if (!petWalks || !focused || keyboard || background || !TABS.has(tab)) return null;
  return (
    // no height of its own: it marks the tab bar's top edge, and the strip stands on it
    <View pointerEvents="box-none" style={styles.edge}>
      <WalkingDog tab={tab} />
    </View>
  );
}

/** Around each tab's screen: a screen reader stays out of it while the dog's menu or play mode is over it. */
export function PetScene({ children }: { children: ReactNode }) {
  const { petCovers } = useAppState();
  return (
    // never flattened: the screen must not be put together anew when this changes
    <View collapsable={false} style={styles.fill} accessibilityElementsHidden={petCovers} importantForAccessibility={petCovers ? 'no-hide-descendants' : 'auto'}>
      {children}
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

function WalkingDog({ tab }: { tab: string }) {
  const t = useTheme();
  const tr = useTr();
  const { width, height } = useWindowDimensions();
  const [command, setCommand] = useState<Command>('auto');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { dog, drawn, mode, menu, attach, onEvent, openMenu, closeMenu, toss, startPlay, stopPlay, cancel, interrupt } = usePetPlay();
  // the target is moved without rendering again
  const [left] = useState(() => new Animated.Value((width - TARGET) / 2));
  const across = useRef(width / 2);
  const follow = useCallback(
    (at: number) => {
      across.current = at * width;
      left.setValue(at * width - TARGET / 2);
    },
    [left, width],
  );

  useEffect(() => () => clearTimeout(timer.current), []);

  // another tab in front ends whatever was going on with the dog
  const shown = useRef(tab);
  useEffect(() => {
    if (shown.current === tab) return;
    shown.current = tab;
    interrupt();
  }, [tab, interrupt]);

  const covers = menu !== null || mode === 'on';
  useEffect(() => {
    setPetCovers(covers);
    return () => setPetCovers(false);
  }, [covers]);

  const pet = () => {
    clearTimeout(timer.current);
    setCommand('happy');
    timer.current = setTimeout(() => setCommand('auto'), HAPPY_MS);
  };
  const touch = useDogTouch({ onTap: pet, onHold: () => openMenu(across.current), onDrag: cancel });

  const playing = mode !== 'off';
  const playHeight = Math.round(height * PLAY_SHARE);

  return (
    <View testID="pet-walk" pointerEvents="box-none" style={[styles.strip, playing && { height: playHeight }]}>
      {mode === 'on' ? (
        // what is behind is out of reach until play mode closes; the tab bar is not covered
        <Pressable
          testID="pet-scrim"
          accessible={false}
          onPress={() => stopPlay()}
          style={[styles.scrim, { height, backgroundColor: t.isDark ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.08)' }]}
        />
      ) : null}
      {/* the GL view must take no touches */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {/* a new width needs a new picture */}
        <Pet3DGLView
          key={width}
          command={touch.touched || menu !== null ? 'idle' : command}
          stage={createStripStage}
          onMove={follow}
          onPlay={attach}
          onPlayEvent={onEvent}
          height={playing ? playHeight : STRIP.height}
          style={styles.fill}
        />
      </View>
      {mode === 'on' ? <PlaySurface dog={dog} onClose={() => stopPlay()} /> : null}
      {/* no dog on the screen, no target: it would take taps meant for the list behind */}
      {drawn && !playing ? (
        <Animated.View testID="pet-walk-target" pointerEvents="box-none" style={[styles.target, { transform: [{ translateX: left }] }]}>
          <Pressable testID="pet-walk-dog" accessibilityRole="button" accessibilityLabel={tr('pet.puppy')} {...touch.props} style={styles.fill} />
        </Animated.View>
      ) : null}
      {menu !== null ? (
        <PetMenu
          place={{ left: menuLeft(menu, width), bottom: TARGET + 4 }}
          outside={{ left: 0, right: 0, bottom: OVERLAP, height }}
          onFeed={() => toss()}
          onPlay={startPlay}
          onClose={closeMenu}
        />
      ) : null}
    </View>
  );
}

/** How far the strip reaches down over the bar: paws nearer the viewer are drawn a little under the floor's line. */
const OVERLAP = 2;

const styles = StyleSheet.create({
  // drawn over the tab bar, which comes after it
  edge: { zIndex: 1 },
  strip: { position: 'absolute', left: 0, right: 0, bottom: -OVERLAP, height: STRIP.height },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: OVERLAP },
  fill: { flex: 1 },
  target: { position: 'absolute', left: 0, bottom: 0, width: TARGET, height: TARGET },
});
