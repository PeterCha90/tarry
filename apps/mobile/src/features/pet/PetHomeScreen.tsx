/** Development only for now (see app/pet.tsx): the puppy's home, a preview whose state lasts as long as the screen. */
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { useTr } from '@/i18n';
import { setPetWalks, useAppState } from '@/state/app';
import { useTheme } from '@/theme';
import { AppText, Button, Card, Icon, IconButton, Screen, ScreenHeader } from '@/ui/primitives';
import type { Command, Step } from './dogShow';
import { feed, giveTreat, play, START } from './homeRules';
import { Pet3DGLView } from './Pet3DGLView';

/** What the dog does after a tap, in seconds; then it is back on its own. A spin takes 2.9 s to come round. */
type Acts = readonly (readonly [Step, number])[];
const PETTED: Acts = [['happy', 2.5]];
const FED: Acts = [['sit', 1.8], ['happy', 2.2]];
const PLAYED: Acts = [['spin', 3.2]];

/** The room's share of the window's height: with it, the buttons stay on screen with the dog. */
const ROOM = 0.4;

export function PetHomeScreen() {
  const t = useTheme();
  const tr = useTr();
  const { height } = useWindowDimensions();
  const { petWalks } = useAppState();
  const [home, setHome] = useState(START);
  const [command, setCommand] = useState<Command>('auto');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const act = ([first, ...rest]: Acts) => {
    clearTimeout(timer.current);
    if (!first) return setCommand('auto');
    setCommand(first[0]);
    timer.current = setTimeout(() => act(rest), first[1] * 1000);
  };

  const bar = (name: 'fullness' | 'mood') => {
    const value = home[name];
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

  // three across: the padding is narrowed so that no label wraps
  const button = { paddingHorizontal: t.spacing.xs };
  return (
    <Screen edges={['top', 'bottom']} testID="pet-screen">
      <ScreenHeader title={tr('pet.title')} left={<IconButton name="chevron-back" label={tr('common.back')} onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: t.spacing.lg, gap: t.spacing.md }}>
        <Card padded={false} style={{ height: Math.round(height * ROOM), overflow: 'hidden' }}>
          <View style={[styles.floor, { backgroundColor: t.colors.surfaceSunken, borderColor: t.colors.border }]} />
          <Pressable testID="pet-room" accessibilityRole="button" accessibilityLabel={tr('pet.petDog')} onPress={() => act(PETTED)} style={StyleSheet.absoluteFill}>
            {/* the GL view must not take the tap */}
            <View pointerEvents="none" style={styles.fill}>
              <Pet3DGLView model="v2" command={command} style={styles.fill} />
            </View>
          </Pressable>
        </Card>

        <Card style={{ gap: t.spacing.md }}>
          {bar('fullness')}
          {bar('mood')}
        </Card>

        <Card style={{ gap: t.spacing.sm }}>
          {check('feed', home.fed)}
          {check('play', home.played)}
          <AppText variant="label" tone="muted">
            {tr('pet.treats', { count: home.treats })}
          </AppText>
        </Card>

        <View style={[styles.buttons, { gap: t.spacing.sm }]}>
          <View style={styles.button}>
            <Button
              testID="pet-feed"
              label={tr('pet.feed')}
              disabled={home.fed}
              style={button}
              onPress={() => {
                setHome(feed);
                act(FED);
              }}
            />
          </View>
          <View style={styles.button}>
            <Button
              testID="pet-treat"
              label={tr('pet.treat')}
              variant="secondary"
              disabled={home.treats === 0}
              style={button}
              onPress={() => {
                setHome(giveTreat);
                act(PETTED);
              }}
            />
          </View>
          <View style={styles.button}>
            <Button
              testID="pet-play"
              label={tr('pet.play')}
              variant="secondary"
              style={button}
              onPress={() => {
                setHome(play);
                act(PLAYED);
              }}
            />
          </View>
        </View>

        <Card style={styles.setting}>
          <AppText style={{ flex: 1 }}>{tr('pet.walkTabs')}</AppText>
          <Switch
            testID="pet-walk-switch"
            accessibilityLabel={tr('pet.walkTabs')}
            value={petWalks}
            onValueChange={setPetWalks}
            trackColor={{ true: t.colors.primary }}
          />
        </Card>

        <AppText weight="semibold" style={styles.center}>
          {tr('pet.careDays', { count: home.careDays })}
        </AppText>
        <AppText variant="caption" tone="muted" style={styles.center}>
          {tr('pet.preview')}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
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
