import type { ComponentType, ReactElement, ReactNode } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { useTheme } from '@/theme';

// the package's class typings predate React 19's JSX types
const MaskedView = RNMaskedView as unknown as ComponentType<ViewProps & { maskElement: ReactElement; children?: ReactNode }>;

/**
 * Same shape as the PC band (`.chat-fade`): solid for the first 30%, gone by 88%. Shorter than the PC's 104pt
 * because the avatar sits half on the header here, so only its lower half and the status line cover the list.
 */
export const CHAT_FADE_HEIGHT = 68;

/**
 * Top of the chat: messages scrolling up blur and fade out under the floating avatar, like the PC.
 * A blur plus an 80% background tint, masked by a top-to-bottom gradient. Touches pass through.
 * On Android BlurView is only a translucent tint, so there it is a plain fade.
 */
export function ChatTopFade() {
  const t = useTheme();
  return (
    <View pointerEvents="none" style={styles.band} testID="chat-top-fade">
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={<LinearGradient colors={['#000', '#000', 'rgba(0,0,0,0)']} locations={[0, 0.3, 0.88]} style={StyleSheet.absoluteFill} />}
      >
        <BlurView intensity={30} tint={t.isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.bg, opacity: 0.8 }]} />
      </MaskedView>
    </View>
  );
}

const styles = StyleSheet.create({
  band: { position: 'absolute', top: 0, left: 0, right: 0, height: CHAT_FADE_HEIGHT },
});
