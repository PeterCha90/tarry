import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTr } from '@/i18n';
import { Icon, type IconName } from '@/ui/primitives';
import { haptic } from '@/native/haptics';
import { shareReceivedFile } from '@/native/fileTransfer';

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
/** Past this drag distance (or a quick flick) a swipe down closes the viewer. */
const CLOSE_DISTANCE = 110;
const CLOSE_VELOCITY = 900;
const SPRING = { damping: 26, stiffness: 260 };

interface Props {
  visible: boolean;
  uri: string;
  name: string;
  /** Natural size of the picture when the thumbnail already knows it. */
  size: { width: number; height: number } | null;
  onClose: () => void;
}

/** A round button on the dark backdrop. */
function ChromeButton({ name, label, onPress, testID }: { name: IconName; label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={({ pressed }) => [styles.chrome, { opacity: pressed ? 0.7 : 1 }]}>
      <Icon name={name} size={22} color="#fff" />
    </Pressable>
  );
}

/**
 * Full-screen picture: pinch to zoom, drag to pan while zoomed, double tap to zoom in and out, swipe down to close
 * while not zoomed. Everything runs on the UI thread with shared values; JS only hears about the final close.
 */
export function ImageViewer({ visible, uri, name, size, onClose }: Props) {
  const tr = useTr();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const win = useWindowDimensions();
  const [natural, setNatural] = useState(size);

  // displayed size of the picture at scale 1 (it is drawn "contain"), which decides how far a zoomed picture may pan
  const fitW = useSharedValue(win.width);
  const fitH = useSharedValue(win.height);
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const shade = useSharedValue(1);
  const screenW = useSharedValue(win.width);
  const screenH = useSharedValue(win.height);

  useEffect(() => {
    screenW.value = win.width;
    screenH.value = win.height;
    if (natural && natural.width > 0 && natural.height > 0) {
      const k = Math.min(win.width / natural.width, win.height / natural.height);
      fitW.value = natural.width * k;
      fitH.value = natural.height * k;
    } else {
      fitW.value = win.width;
      fitH.value = win.height;
    }
  }, [natural, win.width, win.height, fitW, fitH, screenW, screenH]);

  // every opening starts from a plain, centred picture
  useEffect(() => {
    if (!visible) return;
    scale.value = 1;
    tx.value = 0;
    ty.value = 0;
    shade.value = 1;
  }, [visible, scale, tx, ty, shade]);

  const close = () => {
    haptic.light();
    onClose();
  };

  const pinch = usePinchGesture({
    onUpdate: (e) => {
      const next = Math.min(MAX_SCALE, Math.max(0.6, scale.value * e.scaleChange));
      const ratio = next / scale.value;
      // keep the point between the fingers where it is on screen
      tx.value += (e.focalX - screenW.value / 2 - tx.value) * (1 - ratio);
      ty.value += (e.focalY - screenH.value / 2 - ty.value) * (1 - ratio);
      scale.value = next;
    },
    onDeactivate: () => {
      if (scale.value <= 1) {
        scale.value = reduced ? 1 : withSpring(1, SPRING);
        tx.value = reduced ? 0 : withSpring(0, SPRING);
        ty.value = reduced ? 0 : withSpring(0, SPRING);
        return;
      }
      const maxX = Math.max(0, (fitW.value * scale.value - screenW.value) / 2);
      const maxY = Math.max(0, (fitH.value * scale.value - screenH.value) / 2);
      tx.value = reduced ? Math.min(maxX, Math.max(-maxX, tx.value)) : withSpring(Math.min(maxX, Math.max(-maxX, tx.value)), SPRING);
      ty.value = reduced ? Math.min(maxY, Math.max(-maxY, ty.value)) : withSpring(Math.min(maxY, Math.max(-maxY, ty.value)), SPRING);
    },
  });

  const pan = usePanGesture({
    maxPointers: 1,
    onUpdate: (e) => {
      if (scale.value > 1.01) {
        tx.value += e.changeX;
        ty.value += e.changeY;
        return;
      }
      // not zoomed: only a vertical drag, which fades the backdrop as it goes
      ty.value += e.changeY;
      shade.value = 1 - Math.min(1, Math.abs(ty.value) / (screenH.value * 0.6)) * 0.85;
    },
    onDeactivate: (e) => {
      if (scale.value > 1.01) {
        const maxX = Math.max(0, (fitW.value * scale.value - screenW.value) / 2);
        const maxY = Math.max(0, (fitH.value * scale.value - screenH.value) / 2);
        const toX = Math.min(maxX, Math.max(-maxX, tx.value));
        const toY = Math.min(maxY, Math.max(-maxY, ty.value));
        tx.value = reduced ? toX : withSpring(toX, SPRING);
        ty.value = reduced ? toY : withSpring(toY, SPRING);
        return;
      }
      if (!e.canceled && (Math.abs(ty.value) > CLOSE_DISTANCE || Math.abs(e.velocityY) > CLOSE_VELOCITY)) {
        scheduleOnRN(close);
        return;
      }
      ty.value = reduced ? 0 : withSpring(0, SPRING);
      shade.value = reduced ? 1 : withSpring(1, SPRING);
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    // a discrete gesture: it activates once the second tap lands
    onActivate: (e) => {
      if (scale.value > 1.01) {
        scale.value = reduced ? 1 : withSpring(1, SPRING);
        tx.value = reduced ? 0 : withSpring(0, SPRING);
        ty.value = reduced ? 0 : withSpring(0, SPRING);
        return;
      }
      // zoom towards the tapped point, but never past the edge of the picture
      const maxX = Math.max(0, (fitW.value * DOUBLE_TAP_SCALE - screenW.value) / 2);
      const maxY = Math.max(0, (fitH.value * DOUBLE_TAP_SCALE - screenH.value) / 2);
      const toX = Math.min(maxX, Math.max(-maxX, (screenW.value / 2 - e.x) * (DOUBLE_TAP_SCALE - 1)));
      const toY = Math.min(maxY, Math.max(-maxY, (screenH.value / 2 - e.y) * (DOUBLE_TAP_SCALE - 1)));
      scale.value = reduced ? DOUBLE_TAP_SCALE : withSpring(DOUBLE_TAP_SCALE, SPRING);
      tx.value = reduced ? toX : withSpring(toX, SPRING);
      ty.value = reduced ? toY : withSpring(toY, SPRING);
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const pictureStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));
  const shadeStyle = useAnimatedStyle(() => ({ opacity: shade.value }));

  return (
    <Modal visible={visible} transparent animationType={reduced ? 'none' : 'fade'} statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View testID="image-viewer-backdrop" style={[StyleSheet.absoluteFill, styles.backdrop, shadeStyle]} />
        <GestureDetector gesture={gesture}>
          <Animated.View style={[styles.fill, pictureStyle]} accessible accessibilityRole="image" accessibilityLabel={name} accessibilityHint={tr('chat.zoomHint')}>
            <Image
              testID="image-viewer-picture"
              source={{ uri }}
              style={styles.fill}
              contentFit="contain"
              onLoad={(e) => {
                const w = e.source?.width;
                const h = e.source?.height;
                if (w && h) setNatural({ width: w, height: h });
              }}
            />
          </Animated.View>
        </GestureDetector>
        <Animated.View pointerEvents="box-none" style={[styles.bar, { paddingTop: insets.top + 8 }, shadeStyle]}>
          <ChromeButton testID="image-viewer-share" name="share-outline" label={tr('chat.shareImage')} onPress={() => void shareReceivedFile(uri)} />
          <View style={{ flex: 1 }} />
          <ChromeButton testID="image-viewer-close" name="close" label={tr('common.close')} onPress={close} />
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: '#000' },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', paddingHorizontal: 16 },
  chrome: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
});
