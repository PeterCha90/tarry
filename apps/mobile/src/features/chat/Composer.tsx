import { useEffect, useRef, useState, type ElementRef } from 'react';
import { filterSlashItems, slashQuery, type AgentCatalog } from '@tarry/shared';
import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTr } from '@/i18n';
import type { OutgoingAttachment } from '@/data/ports';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { AppText, Icon, IconButton, ListRow, PressableScale, Separator } from '@/ui/primitives';
import { Sheet, afterSheetsClose } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { formatBytes, pickDocument, pickImage, takePhoto } from '@/native/filePicker';
import { haptic } from '@/native/haptics';
import { SlashMenu } from './SlashMenu';
import { MarkdownPreview } from '@/ui/MarkdownPreview';
import { getDraft, setDraft, setReplyTarget } from './drafts';

/**
 * What the 댓글 banner shows: whose bubble it is (the agent's name, or null for the user's own message) and the
 * quoted bubble's text as it was written, Markdown included (null when that bubble is not loaded).
 */
export interface ReplyBanner {
  id: string;
  name: string | null;
  text: string | null;
}

/** The user's own message being edited in the input: its text, and a note for the banner (null in 보관소). */
export interface EditTarget {
  id: string;
  text: string;
  note: string | null;
}

export function Composer({ onSend, placeholder, bottomInset = false, slashCatalog, draftKey, replyTo, editing = null, onSaveEdit, onCancelEdit }: { /** Set while one of the user's messages is being edited: the input holds that text instead of the draft, which comes back untouched afterwards. */ editing?: EditTarget | null; /** Resolves true once the edit is over (saved, or nothing changed). */ onSaveEdit?: (text: string) => Promise<boolean>; onCancelEdit?: () => void; onSend: (text: string, attachments: OutgoingAttachment[], replyToId?: string) => void; /** The agent bubble being commented on; the target itself lives in the draft (see drafts.ts), this is only how to draw it. */ replyTo?: ReplyBanner | null; placeholder?: string; bottomInset?: boolean; slashCatalog?: AgentCatalog | null; /** Conversation id: the typed text and picked files are kept under it. The caller also passes it as `key`, so a new conversation starts a fresh Composer. */ draftKey?: string }) {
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
  const inputRef = useRef<ElementRef<typeof TextInput>>(null);
  // Editing a sent message: its text is typed in a copy of its own, so the draft (text, files, 댓글 target) is not
  // touched and is back as it was when the edit ends. Kept in step with the prop while rendering, so the input never
  // shows the draft for a frame.
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const editId = editing?.id ?? null;
  if (editId !== (edit?.id ?? null)) setEdit(editing ? { id: editing.id, text: editing.text } : null);
  const [saving, setSaving] = useState(false);
  // the cursor goes into the input once the menu the edit came from has left (see Sheet)
  useEffect(() => {
    if (editId === null) return;
    let cancel = () => {};
    const id = setTimeout(() => {
      cancel = afterSheetsClose(() => inputRef.current?.focus());
    }, 0);
    return () => {
      clearTimeout(id);
      cancel();
    };
  }, [editId]);
  // a taller input for long text, opened with the chevron above it
  const [expanded, setExpanded] = useState(false);
  const { height: windowHeight } = useWindowDimensions();
  const expandedHeight = Math.min(160, Math.round(windowHeight * 0.17));
  // React Native on iOS sizes a multiline input one value late when the value is set from code (clearing after a send,
  // starting or ending an edit, picking a command): it is measured with the text it had before, so the box keeps the
  // old height until the next key. Touching the input in a later commit makes it measure again with the new text.
  const shown = edit ? edit.text : text;
  const measuredFor = useRef(shown);
  const [remeasure, setRemeasure] = useState(false);
  useEffect(() => {
    if (measuredFor.current === shown) return;
    measuredFor.current = shown;
    setRemeasure((v) => !v);
  }, [shown]);
  // The chevron only shows once the text runs to a second line (typed or wrapped). The input reports its content
  // height; the shortest one seen is a single line. It stays while expanded, so there is always a way back.
  const oneLineHeight = useRef<number | null>(null);
  const [wrapped, setWrapped] = useState(false);
  const showExpand = expanded || wrapped || shown.includes('\n');
  // picking a bubble to comment on puts the cursor in the input; a target restored with the draft must not pop the keyboard
  const lastReplyId = useRef(replyTo?.id ?? null);
  useEffect(() => {
    const id = replyTo?.id ?? null;
    if (id !== null && id !== lastReplyId.current) inputRef.current?.focus();
    lastReplyId.current = id;
  }, [replyTo?.id]);

  const query = slashCatalog && !edit ? slashQuery(text) : null;
  const slashItems = query === null ? [] : filterSlashItems(slashCatalog ?? null, query);

  const canSend = edit ? edit.text.trim().length > 0 && !saving : text.trim().length > 0 || attachments.length > 0;

  const send = () => {
    if (!canSend) return;
    haptic.light();
    onSend(text, attachments, replyTo?.id);
    setReplyTarget(draftKey, null);
    setText('');
    setAttachments([]);
    setExpanded(false);
  };

  const saveEdit = async () => {
    if (!edit || !onSaveEdit || !canSend) return;
    setSaving(true);
    const ok = await onSaveEdit(edit.text);
    setSaving(false);
    if (!ok) return;
    setExpanded(false);
    inputRef.current?.blur();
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
    <View style={[styles.wrap, { backgroundColor: t.colors.bg, borderTopColor: t.colors.border, paddingTop: showExpand ? 4 : 8, paddingBottom: bottomInset ? insets.bottom + 8 : 8 }]}>
      <SlashMenu items={slashItems} onPick={(item) => {
          const next = `/${item.name} `;
          setText(next);
          // controlled for this one update so the cursor lands after the inserted text on both platforms
          setSelection({ start: next.length, end: next.length });
        }} />
      {attachments.length > 0 && !edit ? (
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
      {replyTo && !edit ? (
        <Animated.View
          testID="reply-banner"
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(120)}
          style={[styles.replyBanner, { backgroundColor: t.colors.surfaceSunken, borderLeftColor: t.colors.primary, borderRadius: t.radius.md }]}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ color: t.colors.primary }}>
              {replyTo.name === null ? tr('chat.replyingToMine') : tr('chat.replyingTo', { name: replyTo.name })}
            </AppText>
            {replyTo.text === null ? (
              <AppText variant="caption" tone="muted" numberOfLines={1} testID="reply-banner-text">
                {tr('chat.replyOriginal')}
              </AppText>
            ) : (
              <MarkdownPreview content={replyTo.text} variant="caption" tone="muted" numberOfLines={1} testID="reply-banner-text" />
            )}
          </View>
          <PressableScale testID="reply-cancel" accessibilityRole="button" accessibilityLabel={tr('chat.replyCancel')} hitSlop={12} onPress={() => setReplyTarget(draftKey, null)} style={styles.replyCancel}>
            <Icon name="close" size={16} color={t.colors.textMuted} />
          </PressableScale>
        </Animated.View>
      ) : null}
      {edit ? (
        <Animated.View
          testID="edit-banner"
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(120)}
          style={[styles.replyBanner, { backgroundColor: t.colors.surfaceSunken, borderLeftColor: t.colors.primary, borderRadius: t.radius.md }]}
        >
          <Icon name="create-outline" size={16} color={t.colors.primary} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="caption" weight="semibold" numberOfLines={1} style={{ color: t.colors.primary }}>
              {tr('chat.editingTitle')}
            </AppText>
            {editing?.note ? (
              <AppText variant="caption" tone="muted" numberOfLines={1}>
                {editing.note}
              </AppText>
            ) : null}
          </View>
          <PressableScale testID="message-edit-cancel" accessibilityRole="button" accessibilityLabel={tr('chat.editCancel')} hitSlop={12} onPress={onCancelEdit} style={styles.replyCancel}>
            <Icon name="close" size={16} color={t.colors.textMuted} />
          </PressableScale>
        </Animated.View>
      ) : null}
      {showExpand ? (
        <PressableScale
          testID="composer-expand"
          accessibilityRole="button"
          accessibilityLabel={tr(expanded ? 'chat.collapseInput' : 'chat.expandInput')}
          accessibilityState={{ expanded }}
          hitSlop={{ top: 10, bottom: 6, left: 28, right: 28 }}
          onPress={() => setExpanded((v) => !v)}
          style={styles.expand}
        >
          <Icon name={expanded ? 'chevron-down' : 'chevron-up'} size={18} color={t.colors.textMuted} />
        </PressableScale>
      ) : null}
      <View style={styles.row}>
        {edit ? null : <IconButton name="add" label={tr('chat.attachFile')} tone="filled" onPress={() => setSheet(true)} testID="attach-button" />}
        <View style={[styles.inputWrap, { backgroundColor: t.colors.surface, borderColor: t.colors.border, borderRadius: 22 }, expanded ? { maxHeight: expandedHeight } : null]}>
          <TextInput
            ref={inputRef}
            testID="composer-input"
            accessibilityLabel={tr(edit ? 'chat.editInput' : 'chat.messageInput')}
            value={shown}
            onChangeText={(v) => {
              measuredFor.current = v; // typed text is measured as it is typed
              setSelection(undefined);
              if (edit) setEdit({ id: edit.id, text: v });
              else setText(v);
            }}
            selection={selection}
            onSelectionChange={() => setSelection(undefined)}
            onContentSizeChange={(e) => {
              const h = e.nativeEvent.contentSize.height;
              if (oneLineHeight.current === null || h < oneLineHeight.current) oneLineHeight.current = h;
              setWrapped(h > oneLineHeight.current + 8);
            }}
            placeholder={placeholder ?? tr('chat.placeholder')}
            placeholderTextColor={t.colors.textMuted}
            selectionColor={t.colors.primary}
            multiline
            maxLength={4000}
            style={[styles.input, { color: t.colors.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }, expanded ? { minHeight: expandedHeight - 2, maxHeight: expandedHeight - 2, textAlignVertical: 'top' } : null, remeasure ? styles.remeasure : null]}
          />
        </View>
        {edit ? (
          <IconButton name="checkmark" label={tr('chat.editSave')} tone={canSend ? 'primary' : 'filled'} color={canSend ? undefined : t.colors.textMuted} onPress={() => void saveEdit()} disabled={!canSend} testID="message-edit-save" />
        ) : (
          <IconButton name="arrow-up" label={tr('chat.send')} tone={canSend ? 'primary' : 'filled'} color={canSend ? undefined : t.colors.textMuted} onPress={send} testID="send-button" />
        )}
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
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  expand: { alignSelf: 'center', width: 44, height: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  inputWrap: { flex: 1, borderWidth: 1, paddingHorizontal: 14, minHeight: 40, maxHeight: 130, justifyContent: 'center' },
  input: { paddingTop: 9, paddingBottom: 9, maxHeight: 120 },
  // changes nothing on screen; switching it on and off is what makes the input measure again
  remeasure: { minWidth: 0 },
  replyBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, paddingLeft: 10, paddingRight: 6, paddingVertical: 6, borderLeftWidth: 3 },
  replyCancel: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  attachChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6 },
});
