/** Development only (see app/pet-spike.tsx): the puppy walking in place, with its growth stages and the frame rate; or the 3D puppy. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PetLoadError, PetPlayer } from '@tarry/pet';
import skeleton from '@tarry/pet/assets/puppy.json';
import { useTheme } from '@/theme';
import { loadAtlas } from './assets';
import { Pet3DGLView, type Dog3DStats } from './Pet3DGLView';
import { PetGLView } from './PetGLView';

const STAGES = [0, 0.25, 0.5, 0.75, 1];
const VIEWS = ['2d', '3d'] as const;

export function PetSpikeScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  // `?growth=0.5` picks the stage shown first, `?view=3d` the 3D puppy and `&msaa=4` its smoothing, for screenshots.
  const params = useLocalSearchParams<{ growth?: string; view?: string; msaa?: string }>();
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
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: t.colors.bg }]}>
      <View style={styles.row}>
        {VIEWS.map((name) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityState={{ selected: name === view }}
            onPress={() => setView(name)}
            style={[styles.button, { borderColor: t.colors.text, borderWidth: name === view ? 2 : StyleSheet.hairlineWidth }]}
          >
            <Text style={text}>{name.toUpperCase()}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.middle}>
        {view === '3d' ? (
          <Pet3DGLView msaaSamples={Number(params.msaa ?? 0)} style={{ width: size, height: size }} onStats={setStats} />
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
        {view === '2d' && STAGES.map((stage) => (
          <Pressable
            key={stage}
            accessibilityRole="button"
            accessibilityState={{ selected: stage === growth }}
            onPress={() => setGrowth(stage)}
            style={[styles.button, { borderColor: t.colors.text, borderWidth: stage === growth ? 2 : StyleSheet.hairlineWidth }]}
          >
            <Text style={text}>{stage * 100}%</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16 },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fps: { textAlign: 'center', marginBottom: 12, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 8 },
  button: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
