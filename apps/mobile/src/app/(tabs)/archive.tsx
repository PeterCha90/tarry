import { useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useIsFocused } from 'expo-router';
import { useTr } from '@/i18n';
import { useConversations } from '@/data/hooks';
import { useTheme } from '@/theme';
import { Screen, ScreenHeader } from '@/ui/primitives';
import { Segmented } from '@/ui/Segmented';
import { NotepadView } from '@/features/notepad/NotepadView';
import { StorageView } from '@/features/storage/StorageView';

type ArchiveTab = 'notepad' | 'storage';

/** The file drawer is off while files stay on the user's devices; kept for when it comes back. */
const SHOW_STORAGE: boolean = false;

/** 메모장. With the drawer shown: the notepad and the file drawer, one at a time. */
export default function ArchiveTab() {
  const t = useTheme();
  const tr = useTr();
  const focused = useIsFocused();
  const [tab, setTab] = useState<ArchiveTab>('notepad');
  // files of old memos live on the messages of the notes conversation
  const { conversations } = useConversations();
  const notesId = conversations.find((c) => c.kind === 'notes')?.id;
  return (
    <Screen edges={['top']} testID="archive-screen">
      {/* the notepad's editor is an in-flow child: it has to end above the keyboard */}
      <KeyboardAvoidingView testID="archive-keyboard" style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScreenHeader title={tr('archive.title')} />
        {SHOW_STORAGE ? (
          <View style={{ paddingHorizontal: t.spacing.lg, paddingBottom: t.spacing.sm }}>
            <Segmented<ArchiveTab>
              kind="tab"
              label={tr('storage.tabsLabel')}
              value={tab}
              onChange={setTab}
              items={[
                { id: 'notepad', label: tr('storage.tabNotepad'), testID: 'archive-tab-notepad' },
                { id: 'storage', label: tr('storage.tabStorage'), testID: 'archive-tab-storage' },
              ]}
            />
          </View>
        ) : null}
        {tab === 'notepad' ? (
          <NotepadView />
        ) : notesId ? (
          <StorageView conversationId={notesId} active={focused} />
        ) : (
          <View testID="archive-loading" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={t.colors.primary} />
          </View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}
