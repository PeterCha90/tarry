import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { ChatMessage, Result } from '@/data/ports';
import { haptic } from '@/native/haptics';
import { AppText, Button, ListRow, TextField } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';

/** Only the user's own, delivered messages with text can be edited. */
export function canEditMessage(m: ChatMessage): boolean {
  return m.role === 'user' && m.content.trim().length > 0 && m.status !== 'error' && m.delivery !== 'failed' && !m.id.startsWith('local:');
}

/** Long-press menu + edit sheet for the user's own messages (chat and 메모장). */
export function useMessageEditing(editMessage: (id: string, text: string) => Promise<Result>): { onEdit: (m: ChatMessage) => void; element: ReactNode } {
  const toast = useToast();
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const startEdit = (m: ChatMessage) => {
    setMenuFor(null);
    setDraft(m.content);
    setEditing(m);
  };
  const save = async () => {
    if (!editing || saving) return;
    const text = draft.trim();
    if (!text) return;
    if (text === editing.content) {
      setEditing(null);
      return;
    }
    setSaving(true);
    const res = await editMessage(editing.id, text);
    setSaving(false);
    if (res.ok) {
      haptic.success();
      setEditing(null);
    } else {
      haptic.error();
      toast.show({ message: res.error || '수정하지 못했어요', tone: 'danger' });
    }
  };

  const element = (
    <>
      <Sheet visible={menuFor !== null} onClose={() => setMenuFor(null)} testID="message-menu">
        {menuFor ? <ListRow icon="create-outline" title="수정" onPress={() => startEdit(menuFor)} testID="message-menu-edit" /> : null}
      </Sheet>
      <Sheet
        visible={editing !== null}
        onClose={() => setEditing(null)}
        title="메시지 고치기"
        testID="message-edit-sheet"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="취소" variant="secondary" onPress={() => setEditing(null)} testID="message-edit-cancel" />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="저장" onPress={() => void save()} disabled={draft.trim().length === 0} loading={saving} testID="message-edit-save" />
            </View>
          </View>
        }
      >
        <AppText variant="caption" tone="muted" style={{ marginBottom: 8 }}>
          고쳐도 태리의 답변은 그대로예요.
        </AppText>
        <TextField testID="message-edit-input" value={draft} onChangeText={setDraft} multiline autoFocus accessibilityLabel="메시지 내용" />
      </Sheet>
    </>
  );

  return {
    onEdit: (m) => {
      haptic.medium();
      setMenuFor(m);
    },
    element,
  };
}
