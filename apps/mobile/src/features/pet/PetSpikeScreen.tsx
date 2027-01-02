/** Development only (see app/pet-spike.tsx): the puppy walking in place, with its growth stages and the frame rate; or the 3D puppy. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PetLoadError, PetPlayer } from '@tarry/pet';
import skeleton from '@tarry/pet/assets/puppy.json';
import { useTheme } from '@/theme';
import { loadAtlas } from './assets';
import { COMMANDS, type Command } from './dogShow';
import type { DogModel } from './loadDog';
import { Pet3DGLView, type Dog3DStats } from './Pet3DGLView';
import { PetGLView } from './PetGLView';

const STAGES = [0, 0.25, 0.5, 0.75, 1];
const VIEWS = ['2d', '3d'] as const;
const MODELS: readonly DogModel[] = ['v2', 'v1'];

export function PetSpikeScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  // `?growth=0.5` picks the stage shown first; `?view=3d` the 3D puppy, with `&dog=v1`, `&action=sit` and `&msaa=4`.
  const params = useLocalSearchParams<{ growth?: string; view?: string; dog?: string; action?: string; msaa?: string }>();
  const [model, setModel] = useState<DogModel>(params.dog === 'v1' ? 'v1' : 'v2');
  const [command, setCommand] = useState<Command>(() => COMMANDS.find((name) => name === params.action) ?? 'auto');
  const [view, setView] = useState<(typeof VIEWS)[number]>(params.view === '3d' ? '3d' : '2d');
  const [stats, setStats] = useState<Dog3DStats | null>(null);
  const [growth, setGrowth] = useState(() => Number(params.growth ?? 1));
  const [player, setPlayer] = useState<PetPlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const size = width - 32;

  useEffect(() => {
    let gone = false;
    void loadAtlas()
      .then((atlas) => {
        if (gone) return;
        const loaded = PetPlayer.load({ skeleton: JSON.stringify(skeleton), atlas }, { skin: 'dog-03', growth: 1 });
        loaded.play('walk', true);
        setPlayer(loaded);
      })
      .catch((e: unknown) => {
        if (!gone) setError(e instanceof PetLoadError ? `${e.part}: ${e.message}` : (e as Error).message);
      });
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => player?.setGrowth(growth), [player, growth]);

  const text = { color: t.colors.text };
  const choice = (key: string, label: string, selected: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.button, { borderColor: t.colors.text, borderWidth: selected ? 2 : StyleSheet.hairlineWidth }]}
    >
      <Text style={text}>{label}</Text>
    </Pressable>
  );
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: t.colors.bg }]}>
      <View style={styles.row}>
        {VIEWS.map((name) => choice(name, name.toUpperCase(), name === view, () => setView(name)))}
        {view === '3d' ? MODELS.map((name) => choice(name, name, name === model, () => setModel(name))) : null}
      </View>
      <View style={styles.middle}>
        {view === '3d' ? (
          <Pet3DGLView
            // another model is another context
            key={model}
            model={model}
            command={command}
            msaaSamples={Number(params.msaa ?? 0)}
            style={{ width: size, height: size }}
            onStats={setStats}
          />
        ) : (
          <>
            {error ? <Text style={text}>{error}</Text> : null}
            {player ? <PetGLView player={player} style={{ width: size, height: size }} onFps={setFps} /> : null}
          </>
        )}
      </View>
      <Text style={[styles.fps, text]}>
        {view === '3d'
          ? stats
            ? `${stats.fps} FPS · ${stats.frameMs.toFixed(1)} ms · load ${Math.round(stats.loadMs)} ms`
            : '- FPS'
          : `${fps === null ? '-' : fps} FPS`}
      </Text>
      <View style={styles.row}>
        {view === '2d'
          ? STAGES.map((stage) => choice(String(stage), `${stage * 100}%`, stage === growth, () => setGrowth(stage)))
          : COMMANDS.map((name) => choice(name, name, name === command, () => setCommand(name)))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fps: { textAlign: 'center', marginBottom: 12, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexGrow: 1, flexBasis: 60, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
