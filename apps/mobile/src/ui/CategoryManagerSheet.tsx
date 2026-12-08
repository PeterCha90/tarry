import { useState } from 'react';
import { Alert, TextInput, View } from 'react-native';
import { useTr } from '@/i18n';
import type { Result } from '@/data/ports';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { AppText, Button, Icon, IconButton, TextField } from './primitives';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

export interface CategoryLike {
  id: string;
  name: string;
}

/** Add / rename / (optionally) delete categories (TODO-2, BM-4). */
export function CategoryManagerSheet({
  visible,
  onClose,
  title,
  categories,
  onCreate,
  onRename,
  onDelete,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  categories: CategoryLike[];
  onCreate: (name: string) => Promise<Result<unknown>>;
  onRename: (id: string, name: string) => Promise<Result>;
  onDelete?: (id: string) => Promise<Result>;
}) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    const res = await onCreate(name);
    if (!res.ok) return setError(res.error);
    setName('');
    setError(null);
  };

  const confirmDelete = (c: CategoryLike) => {
    Alert.alert(tr('categories.deleteTitle', { name: c.name }), tr('categories.deleteBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          const res = await onDelete?.(c.id);
          if (res && !res.ok) toast.show({ message: res.error, tone: 'danger' });
        },
      },
    ]);
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID="category-sheet">
      <View style={{ gap: t.spacing.sm, paddingBottom: t.spacing.lg }}>
        {categories.map((c) => (
          <RenameRow key={c.id} category={c} onRename={onRename} onDelete={onDelete ? () => confirmDelete(c) : undefined} />
        ))}
        <View style={{ flexDirection: 'row', gap: t.spacing.sm, alignItems: 'flex-start', marginTop: t.spacing.sm }}>
          <TextField containerStyle={{ flex: 1 }} value={name} onChangeText={setName} placeholder={tr('categories.newName')} returnKeyType="done" onSubmitEditing={create} error={error} testID="new-category-input" />
          <Button label={tr('common.add')} onPress={create} fullWidth={false} disabled={!name.trim()} testID="add-category" style={{ minHeight: 50 }} />
        </View>
      </View>
    </Sheet>
  );
}

function RenameRow({ category, onRename, onDelete }: { category: CategoryLike; onRename: (id: string, name: string) => Promise<Result>; onDelete?: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const [value, setValue] = useState(category.name);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.sm, backgroundColor: t.colors.surface, borderRadius: t.radius.md, borderWidth: 1, borderColor: t.colors.border, paddingHorizontal: 12 }}>
      <Icon name="folder-outline" size={18} color={t.colors.textMuted} />
      <TextInput
        value={value}
        onChangeText={setValue}
        onEndEditing={() => {
          const v = value.trim();
          if (v && v !== category.name) void onRename(category.id, v);
          else setValue(category.name);
        }}
        accessibilityLabel={tr('categories.rename', { name: category.name })}
        style={{ flex: 1, paddingVertical: 12, color: t.colors.text, fontFamily: sans.regular, fontSize: t.type.body.fontSize }}
        selectionColor={t.colors.primary}
      />
      {onDelete ? <IconButton name="trash-outline" label={tr('categories.deleteLabel', { name: category.name })} size={18} color={t.tones.danger.solid} onPress={onDelete} /> : <AppText variant="caption" tone="muted" />}
    </View>
  );
}
