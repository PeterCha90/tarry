import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import type { ChatAttachment } from '@/data/ports';
import { Icon } from '@/ui/primitives';
import { CancelUploadButton } from './CancelUploadButton';
import { ImageViewer } from './ImageViewer';

export const THUMB_MAX_W = 220;
export const THUMB_MAX_H = 260;

/** Natural sizes learnt this session, so a picture drawn again (list scroll, reopened chat) has its final size at once. */
const naturalSizes = new Map<string, { width: number; height: number }>();

/** Fits a picture into the thumbnail box without changing its aspect ratio. */
export function fitThumb(width: number, height: number, maxW: number = THUMB_MAX_W, maxH: number = THUMB_MAX_H): { width: number; height: number } {
  const k = Math.min(maxW / width, maxH / height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * A picture attachment in the chat: a fixed-size placeholder while the bytes come, then the picture at its own aspect
 * ratio. Tap opens it full screen; long press stays the file menu.
 */
export function PictureThumb({
  a,
  uri,
  maxWidth,
  bare,
  onLongPress,
  onBroken,
  onCancelUpload,
}: {
  a: ChatAttachment;
  /** Local file of the picture; null while it downloads. */
  uri: string | null;
  maxWidth: number;
  bare: boolean;
  onLongPress?: (() => void) | undefined;
  /** The picture could not be drawn: the parent falls back to the file chip. */
  onBroken: () => void;
  /** Set while the picture is still uploading: shows the cancel button in its corner. */
  onCancelUpload?: (() => void) | undefined;
}) {
  const t = useTheme();
  const tr = useTr();
  const [natural, setNatural] = useState(() => naturalSizes.get(a.id) ?? null);
  const [opened, setOpened] = useState(false);
  const [viewing, setViewing] = useState(false);
  const boxW = Math.max(80, Math.min(THUMB_MAX_W, maxWidth));
  const size = natural ? fitThumb(natural.width, natural.height, boxW, THUMB_MAX_H) : { width: boxW, height: Math.round(boxW * 0.75) };
  const radius = t.radius.md;

  const cancel = onCancelUpload ? <CancelUploadButton name={a.name} onPress={onCancelUpload} color="#fff" style={styles.cancel} /> : null;

  if (!uri) {
    return (
      <View testID={`attachment-${a.id}-loading`} accessibilityLabel={tr('chat.imageLoading')} style={[styles.box, size, { borderRadius: radius, backgroundColor: t.colors.surfaceSunken, marginBottom: bare ? 0 : 6 }]}>
        <Icon name="image-outline" size={28} color={t.colors.textMuted} />
        {cancel}
      </View>
    );
  }
  return (
    <>
      <Pressable
        testID={`attachment-${a.id}`}
        accessibilityRole="imagebutton"
        accessibilityLabel={tr('chat.viewImage', { name: a.name })}
        accessibilityHint={onLongPress ? tr('chat.longPressFile') : undefined}
        onPress={() => {
          setOpened(true);
          setViewing(true);
        }}
        onLongPress={onLongPress}
        style={[styles.box, size, { borderRadius: radius, backgroundColor: t.colors.surfaceSunken, marginBottom: bare ? 0 : 6 }, bare ? { borderWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border } : null]}
      >
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          onLoad={(e) => {
            const w = e.source?.width;
            const h = e.source?.height;
            if (!w || !h) return;
            naturalSizes.set(a.id, { width: w, height: h });
            setNatural((cur) => (cur && cur.width === w && cur.height === h ? cur : { width: w, height: h }));
          }}
          onError={onBroken}
        />
        {cancel}
      </Pressable>
      {opened ? <ImageViewer visible={viewing} uri={uri} name={a.name} size={natural} onClose={() => setViewing(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  // over the picture: a dark disc keeps the "x" readable on any image
  cancel: { position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.55)' },
});
