import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { OutgoingAttachment } from '@/data/ports';
import { useTheme } from '@/theme';
import { AppText, Icon, IconButton, ListRow, PressableScale, Separator } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { formatBytes, pickDocument, pickImage, takePhoto } from '@/native/filePicker';
import { haptic } from '@/native/haptics';

export function Composer({ onSend, placeholder = '태리에게 메시지 보내기', bottomInset = false }: { onSend: (text: string, attachments: OutgoingAttachment[]) => void; placeholder?: string; bottomInset?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [sheet, setSheet] = useState(false);

  const canSend = text.trim().length > 0 || attachments.length > 0;

  const send = () => {
    if (!canSend) return;
    haptic.light();
    onSend(text, attachments);
    setText('');
    setAttachments([]);
  };

  const pick = async (fn: typeof pickImage) => {
    setSheet(false);
    // Let the sheet close before the system picker presents (iOS modal stacking).
    await new Promise((r) => setTimeout(r, 260));
    const res = await fn();
    if (!res.ok) return toast.show({ message: res.error, tone: 'warning' });
    if (res.value) setAttachments((a) => [...a, res.value as OutgoingAttachment]);
  };

  return (
    <View style={[styles.wrap, { backgroundColor: t.colors.bg, borderTopColor: t.colors.border, paddingBottom: bottomInset ? insets.bottom + 8 : 8 }]}>
      {attachments.length > 0 ? (
        <View style={styles.attachRow}>
          {attachments.map((a, i) => (
            <View key={`${a.uri}-${i}`} style={[styles.attachChip, { backgroundColor: t.colors.primarySubtle, borderRadius: t.radius.full }]}>
              <Icon name={a.kind === 'image' ? 'image-outline' : 'document-outline'} size={14} color={t.colors.primary} />
              <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ color: t.colors.primary, maxWidth: 140 }}>
                {a.name} {a.size ? `· ${formatBytes(a.size)}` : ''}
              </AppText>
              <PressableScale accessibilityRole="button" accessibilityLabel={`${a.name} 첨부 취소`} hitSlop={8} onPress={() => setAttachments((l) => l.filter((_, j) => j !== i))}>
                <Icon name="close" size={14} color={t.colors.primary} />
              </PressableScale>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        <IconButton name="add" label="파일 첨부" tone="filled" onPress={() => setSheet(true)} testID="attach-button" />
        <View style={[styles.inputWrap, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: 22 }]}>
          <TextInput
            testID="composer-input"
            accessibilityLabel="메시지 입력"
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={t.colors.textMuted}
            selectionColor={t.colors.primary}
            multiline
            maxLength={4000}
            style={[styles.input, { color: t.colors.text, fontSize: t.type.body.fontSize }]}
          />
        </View>
        <IconButton name="arrow-up" label="보내기" tone={canSend ? 'primary' : 'filled'} color={canSend ? undefined : t.colors.textMuted} onPress={send} testID="send-button" />
      </View>

      <Sheet visible={sheet} onClose={() => setSheet(false)} title="첨부하기">
        <ListRow icon="images-outline" title="사진 보관함" onPress={() => pick(pickImage)} testID="attach-photo" />
        <Separator />
        <ListRow icon="camera-outline" title="사진 찍기" onPress={() => pick(takePhoto)} testID="attach-camera" />
        <Separator />
        <ListRow icon="document-outline" title="파일 선택" subtitle="한 개당 최대 100MB" onPress={() => pick(pickDocument)} testID="attach-file" />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  inputWrap: { flex: 1, borderWidth: 1, paddingHorizontal: 14, minHeight: 40, maxHeight: 130, justifyContent: 'center' },
  input: { paddingTop: 9, paddingBottom: 9, maxHeight: 120 },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  attachChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6 },
});
