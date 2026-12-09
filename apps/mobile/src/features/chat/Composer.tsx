import { useEffect, useState } from 'react';
import { filterSlashItems, slashQuery, type AgentCatalog } from '@tarry/shared';
import { StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTr } from '@/i18n';
import type { OutgoingAttachment } from '@/data/ports';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { AppText, Icon, IconButton, ListRow, PressableScale, Separator } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { formatBytes, pickDocument, pickImage, takePhoto } from '@/native/filePicker';
import { haptic } from '@/native/haptics';
import { SlashMenu } from './SlashMenu';
import { getDraft, setDraft } from './drafts';

export function Composer({ onSend, placeholder, bottomInset = false, slashCatalog, draftKey }: { onSend: (text: string, attachments: OutgoingAttachment[]) => void; placeholder?: string; bottomInset?: boolean; slashCatalog?: AgentCatalog | null; /** Conversation id: the typed text and picked files are kept under it. The caller also passes it as `key`, so a new conversation starts a fresh Composer. */ draftKey?: string }) {
  const t = useTheme();
  const tr = useTr();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [text, setText] = useState(() => getDraft(draftKey).text);
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>(() => getDraft(draftKey).attachments);
  // keeps the stored draft in step, including the empty one after a send
  useEffect(() => setDraft(draftKey, { text, attachments }), [draftKey, text, attachments]);
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>(undefined);
  const [sheet, setSheet] = useState(false);

  const query = slashCatalog ? slashQuery(text) : null;
  const slashItems = query === null ? [] : filterSlashItems(slashCatalog ?? null, query);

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
      <SlashMenu items={slashItems} onPick={(item) => {
          const next = `/${item.name} `;
          setText(next);
          // controlled for this one update so the cursor lands after the inserted text on both platforms
          setSelection({ start: next.length, end: next.length });
        }} />
      {attachments.length > 0 ? (
        <View style={styles.attachRow}>
          {attachments.map((a, i) => (
            <View key={`${a.uri}-${i}`} style={[styles.attachChip, { backgroundColor: t.colors.primarySubtle, borderRadius: t.radius.full }]}>
              <Icon name={a.kind === 'image' ? 'image-outline' : 'document-outline'} size={14} color={t.colors.primary} />
              <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ color: t.colors.primary, maxWidth: 140 }}>
                {a.name} {a.size ? `· ${formatBytes(a.size)}` : ''}
              </AppText>
              <PressableScale accessibilityRole="button" accessibilityLabel={tr('chat.attachCancel', { name: a.name })} hitSlop={8} onPress={() => setAttachments((l) => l.filter((_, j) => j !== i))}>
                <Icon name="close" size={14} color={t.colors.primary} />
              </PressableScale>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        <IconButton name="add" label={tr('chat.attachFile')} tone="filled" onPress={() => setSheet(true)} testID="attach-button" />
        <View style={[styles.inputWrap, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: 22 }]}>
          <TextInput
            testID="composer-input"
            accessibilityLabel={tr('chat.messageInput')}
            value={text}
            onChangeText={(v) => {
              setSelection(undefined);
              setText(v);
            }}
            selection={selection}
            onSelectionChange={() => setSelection(undefined)}
            placeholder={placeholder ?? tr('chat.placeholder')}
            placeholderTextColor={t.colors.textMuted}
            selectionColor={t.colors.primary}
            multiline
            maxLength={4000}
            style={[styles.input, { color: t.colors.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }]}
          />
        </View>
        <IconButton name="arrow-up" label={tr('chat.send')} tone={canSend ? 'primary' : 'filled'} color={canSend ? undefined : t.colors.textMuted} onPress={send} testID="send-button" />
      </View>

      <Sheet visible={sheet} onClose={() => setSheet(false)} title={tr('chat.attach')}>
        <ListRow icon="images-outline" title={tr('chat.photoLibrary')} onPress={() => pick(pickImage)} testID="attach-photo" />
        <Separator />
        <ListRow icon="camera-outline" title={tr('chat.takePhoto')} onPress={() => pick(takePhoto)} testID="attach-camera" />
        <Separator />
        <ListRow icon="document-outline" title={tr('chat.chooseFile')} subtitle={tr('chat.maxSize')} onPress={() => pick(pickDocument)} testID="attach-file" />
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
