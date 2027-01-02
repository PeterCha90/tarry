/** The puppy's home. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Pressable, ScrollView, StyleSheet, Switch, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { usePet } from '@/data/hooks';
import { useTr } from '@/i18n';
import { useAppState } from '@/state/app';
import { useTheme } from '@/theme';
import { useToast } from '@/ui/Toast';
import { AppText, Button, Card, Icon, IconButton, Screen, ScreenHeader } from '@/ui/primitives';
import type { Command, Step } from './dogShow';
import { Pet3DGLView } from './Pet3DGLView';
import { menuLeft, PetMenu } from './PetMenu';
import { usePetPrefs } from './petPrefs';
import { switchPet } from './switchPet';
import { PlaySurface } from './PlaySurface';
import { useDogTouch } from './useDogTouch';
import { usePetPlay } from './usePetPlay';
import type { PetAction } from '@tarry/shared';

/** What the dog does after a tap, in seconds; then it is back on its own. A spin takes 2.9 s to come round. */
type Acts = readonly (readonly [Step, number])[];
const PETTED: Acts = [['happy', 2.5]];

/** The room's share of the window's height: with it, the buttons stay on screen with the dog. */
const ROOM = 0.4;
/** The dog's touch target in the room, in points. */
const DOG = 180;

export function PetHomeScreen() {
  const t = useTheme();
  const tr = useTr();
  const { height } = useWindowDimensions();
  const { view, online, care } = usePet();
  const toast = useToast();
  const { petFailed } = useAppState();
  const { shown, stopped } = usePetPrefs();
  /** A new number is a new view: a dog that could not be drawn is tried again. */
  const [tries, setTries] = useState(0);
  const { dog, drawn, mode, menu, attach, onEvent, openMenu, closeMenu, toss, startPlay, stopPlay, cancel, interrupt } = usePetPlay();
  const [command, setCommand] = useState<Command>('auto');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  // out of sight, nothing keeps being thrown
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) interrupt(true);
  }, [focused, interrupt]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') interrupt(true);
    });
    return () => subscription.remove();
  }, [interrupt]);

  // the dog's target follows it across the room, without rendering again
  const [roomWidth, setRoomWidth] = useState(0);
  const across = useRef(0.5);
  const [left] = useState(() => new Animated.Value(0));
  const follow = useCallback(
    (at: number) => {
      across.current = at;
      left.setValue(at * roomWidth - DOG / 2);
    },
    [left, roomWidth],
  );
  useEffect(() => follow(across.current), [follow]);
  const scroll = useRef<ScrollViewInstance>(null);

  const act = ([first, ...rest]: Acts) => {
    clearTimeout(timer.current);
    if (!first) return setCommand('auto');
    setCommand(first[0]);
    timer.current = setTimeout(() => act(rest), first[1] * 1000);
  };

  const bar = (name: 'fullness' | 'mood', value: number) => {
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={tr(`pet.${name}`)}
        accessibilityValue={{ min: 0, max: 100, now: value }}
        testID={`pet-${name}`}
        style={{ gap: t.spacing.xs }}
      >
        <View style={styles.between}>
          <AppText variant="label" weight="semibold">
            {tr(`pet.${name}`)}
          </AppText>
          <AppText variant="label" tone="muted">
            {value}
          </AppText>
        </View>
        <View style={[styles.track, { backgroundColor: t.colors.surfaceSunken }]}>
          <View style={[styles.track, { width: `${value}%`, backgroundColor: t.colors.primary }]} />
        </View>
      </View>
    );
  };

  const check = (name: 'feed' | 'play', done: boolean) => {
    const state = tr(done ? 'pet.done' : 'pet.notDone');
    return (
      <View accessible accessibilityLabel={`${tr(`pet.${name}`)}, ${state}`} testID={`pet-check-${name}`} style={[styles.check, { gap: t.spacing.sm }]}>
        <Icon name={done ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={done ? t.tones.success.solid : t.colors.textMuted} />
        <AppText style={{ flex: 1 }}>{tr(`pet.${name}`)}</AppText>
        <AppText variant="label" tone={done ? 'success' : 'muted'}>
          {state}
        </AppText>
      </View>
    );
  };

  const pet = () => act(PETTED);
  const touch = useDogTouch({ onTap: pet, onDrag: cancel, onHold: () => {
    // the menu stands at the top of the page, over the room
    scroll.current?.scrollTo({ y: 0, animated: false });
    openMenu(across.current * roomWidth);
  } });
  const roomHeight = Math.round(height * ROOM);
  // a dog that cannot be had takes no treat and fetches nothing: the buttons count the care themselves, one at a time
  const blind = !drawn && (petFailed || !!stopped);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const count = async (action: PetAction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    const res = await care(action);
    inFlight.current = false;
    setSending(false);
    if (!res.ok) toast.show({ message: res.error, tone: 'warning' });
  };
  const ready = (drawn || blind) && !sending && online;
  /** A treat or the meal from the buttons below: play mode is over first. */
  const serve = (choice: 'feed' | 'treat') => {
    if (blind) return void count(choice);
    if (mode !== 'off') stopPlay(true);
    toss(choice);
  };
  const playHere = () => {
    if (blind) return void count('play');
    // the room is at the top, and must be in sight
    scroll.current?.scrollTo({ y: 0, animated: true });
    startPlay();
  };

  const playing = mode !== 'off';
  /** Hidden from a screen reader, on both platforms. */
  const behind = (hidden: boolean) =>
    ({ collapsable: false, accessibilityElementsHidden: hidden, importantForAccessibility: hidden ? 'no-hide-descendants' : 'auto' }) as const;

  // three across: the padding is narrowed so that no label wraps
  const button = { paddingHorizontal: t.spacing.xs };
  return (
    <Screen edges={['top', 'bottom']} testID="pet-screen">
      <ScreenHeader title={tr('pet.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView
        ref={scroll}
        scrollEnabled={mode === 'off' && menu === null}
        onScrollBeginDrag={cancel}
        contentContainerStyle={{ padding: t.spacing.lg }}
      >
        <View {...behind(menu !== null)} style={{ gap: t.spacing.md }}>
        <Card padded={false} style={{ height: roomHeight, overflow: 'hidden' }}>
          <View style={[styles.floor, { backgroundColor: t.colors.surfaceSunken, borderColor: t.colors.border }]} />
          <Pressable testID="pet-room" accessibilityRole="button" accessibilityLabel={tr(petFailed ? 'pet.failed' : 'pet.petDog')} onPress={pet} {...behind(playing)} style={StyleSheet.absoluteFill}>
            {/* the GL view must not take the tap */}
            <View pointerEvents="none" onLayout={({ nativeEvent }) => setRoomWidth(nativeEvent.layout.width)} style={styles.fill}>
              {stopped ? (
                <AppText variant="label" tone="muted" style={[styles.center, { padding: t.spacing.lg }]}>
                  {tr('pet.stopped')}
                </AppText>
              ) : (
                <Pet3DGLView
                  key={tries}
                  command={touch.touched || menu !== null ? 'idle' : command}
                  scale={view?.scale}
                  onMove={follow}
                  onPlay={attach}
                  onPlayEvent={onEvent}
                  style={styles.fill}
                />
              )}
            </View>
          </Pressable>
          {drawn && !playing ? (
            <Animated.View pointerEvents="box-none" style={[styles.target, { top: (roomHeight - DOG) / 2, transform: [{ translateX: left }] }]}>
              <Pressable testID="pet-dog" accessibilityRole="button" accessibilityLabel={tr('pet.puppy')} {...touch.props} style={styles.fill} />
            </Animated.View>
          ) : null}
          {mode === 'on' ? <PlaySurface dog={dog} onClose={() => stopPlay()} /> : null}
        </Card>

        <View {...behind(menu !== null || playing)} style={{ gap: t.spacing.md }}>
        {view ? (
          <>
            <Card style={{ gap: t.spacing.md }}>
              {bar('fullness', view.fullness)}
              {bar('mood', view.mood)}
            </Card>

            <Card style={{ gap: t.spacing.sm }}>
              {check('feed', view.fed)}
              {check('play', view.played)}
              <AppText variant="label" tone="muted">
                {tr('pet.treats', { count: view.treats })}
              </AppText>
            </Card>
          </>
        ) : null}

        {!online ? (
          <AppText testID="pet-offline" variant="label" tone="muted" style={styles.center}>
            {tr('pet.offline')}
          </AppText>
        ) : null}

        <View style={[styles.buttons, { gap: t.spacing.sm }]}>
          <View style={styles.button}>
            <Button
              testID="pet-feed"
              label={tr('pet.feed')}
              disabled={!ready || !view || view.fed}
              style={button}
              onPress={() => serve('feed')}
            />
          </View>
          <View style={styles.button}>
            <Button
              testID="pet-treat"
              label={tr('pet.treat')}
              variant="secondary"
              disabled={!ready || !view || view.treats === 0}
              style={button}
              onPress={() => serve('treat')}
            />
          </View>
          <View style={styles.button}>
            <Button
              testID="pet-play"
              label={tr('pet.play')}
              variant="secondary"
              disabled={!ready || playing}
              style={button}
              onPress={playHere}
            />
          </View>
        </View>

        <Card style={styles.setting}>
          <AppText style={{ flex: 1 }}>{tr('pet.walkTabs')}</AppText>
          <Switch
            testID="pet-walk-switch"
            accessibilityLabel={tr('pet.walkTabs')}
            value={shown}
            onValueChange={(on) => {
              if (on && petFailed) setTries((n) => n + 1);
              switchPet(on);
            }}
            trackColor={{ true: t.colors.primary }}
          />
        </Card>

        {view ? (
          <AppText weight="semibold" style={styles.center}>
            {tr('pet.careDays', { count: view.careDays })}
          </AppText>
        ) : null}
        </View>
        </View>

        {menu !== null ? (
          // over everything on the page, so that a tap anywhere else closes it
          <PetMenu
            place={{ left: t.spacing.lg + menuLeft(menu, roomWidth), top: t.spacing.lg + 8 }}
            outside={{ top: 0, bottom: 0, left: 0, right: 0 }}
            onFeed={() => toss()}
            onPlay={playHere}
            onClose={closeMenu}
          />
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  target: { position: 'absolute', left: 0, width: DOG, height: DOG },
  // under the paws: the camera puts them about three quarters down the picture
  floor: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%', borderTopWidth: StyleSheet.hairlineWidth },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  check: { flexDirection: 'row', alignItems: 'center' },
  buttons: { flexDirection: 'row' },
  button: { flex: 1 },
  center: { textAlign: 'center' },
  setting: { flexDirection: 'row', alignItems: 'center' },
});
