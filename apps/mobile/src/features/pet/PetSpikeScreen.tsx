/** Development only (see app/pet-spike.tsx): the puppy walking in place, with its growth stages and the frame rate. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PetLoadError, PetPlayer } from '@tarry/pet';
import skeleton from '@tarry/pet/assets/puppy.json';
import { useTheme } from '@/theme';
import { loadAtlas } from './assets';
import { PetGLView } from './PetGLView';

const STAGES = [0, 0.25, 0.5, 0.75, 1];

export function PetSpikeScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  // `?growth=0.5` picks the stage shown first, for screenshots.
  const params = useLocalSearchParams<{ growth?: string }>();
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
      <View style={styles.middle}>
        {error ? <Text style={text}>{error}</Text> : null}
        {player ? <PetGLView player={player} style={{ width: size, height: size }} onFps={setFps} /> : null}
      </View>
      <Text style={[styles.fps, text]}>{fps === null ? '-' : fps} FPS</Text>
      <View style={styles.row}>
        {STAGES.map((stage) => (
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
