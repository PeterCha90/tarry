import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '@/theme';
import { dogArtById } from '@/assets/dogArt';
import { currentIconPreset } from '@/native/appIcon';
import { AppText } from './primitives';

/** Shortest time the dog stays up, so a fast start still reads as a deliberate fade instead of a flicker. */
const MIN_VISIBLE_MS = 900;
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

/**
 * Launch screen drawn in JS. The native splash is only the background colour (no image in app.json), so
 * hiding it under this view is seamless; the dog and the wordmark then fade in, and the
 * whole layer fades away once the app is `ready`.
 */
export function LaunchSplash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const art = useMemo(() => dogArtById(currentIconPreset()), []);
  const shownAt = useRef(Date.now());
  const [minElapsed, setMinElapsed] = useState(false);

  const mark = useSharedValue(0);
  const word = useSharedValue(0);
  const layer = useSharedValue(1);

  useEffect(() => {
    mark.value = withTiming(1, { duration: reduced ? 200 : 560, easing: EASE_OUT });
    word.value = withDelay(reduced ? 0 : 160, withTiming(1, { duration: reduced ? 200 : 480, easing: EASE_OUT }));
    const id = setTimeout(() => setMinElapsed(true), MIN_VISIBLE_MS);
    return () => clearTimeout(id);
  }, [mark, word, reduced]);

  useEffect(() => {
    if (!ready || !minElapsed) return;
    layer.value = withTiming(0, { duration: reduced ? 160 : 360, easing: Easing.out(Easing.quad) }, (finished) => {
      if (finished) scheduleOnRN(onDone);
    });
  }, [ready, minElapsed, layer, onDone, reduced]);

  const layerStyle = useAnimatedStyle(() => ({ opacity: layer.value }));
  const markStyle = useAnimatedStyle(() => ({ opacity: mark.value, transform: [{ scale: reduced ? 1 : 0.9 + 0.1 * mark.value }] }));
  const wordStyle = useAnimatedStyle(() => ({ opacity: word.value, transform: [{ translateY: reduced ? 0 : 8 * (1 - word.value) }] }));

  return (
    <Animated.View
      testID="launch-splash"
      pointerEvents={ready ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: t.colors.bg }, layerStyle]}
      // swap the native splash for this view only once it has a frame on screen
      onLayout={() => {
        if (Date.now() - shownAt.current < 5000) void SplashScreen.hideAsync().catch(() => undefined);
      }}
    >
      <Animated.View style={[styles.markShadow, { shadowColor: t.paper.shadow }, markStyle]}>
        <View style={[styles.mark, { backgroundColor: art.bg }]}>
          <Image source={art.source} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityIgnoresInvertColors />
        </View>
      </Animated.View>
      <Animated.View style={wordStyle}>
        <AppText variant="h2" weight="bold" style={{ marginTop: 22, letterSpacing: 0.5 }}>
          Tarry
        </AppText>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', zIndex: 100 },
  markShadow: { shadowOpacity: 0.22, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 8, borderRadius: 32 },
  mark: { width: 128, height: 128, borderRadius: 32, overflow: 'hidden' },
});
