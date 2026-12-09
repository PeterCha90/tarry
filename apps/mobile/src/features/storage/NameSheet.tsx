import { useEffect, useState } from 'react';
import { Button, TextField } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useTr } from '@/i18n';
import type { Result } from '@/data/ports';

/**
 * One short text prompt in a sheet (new folder, rename): the same field + button the category manager uses.
 * A rejected name keeps the sheet open and shows the message under the field.
 */
export function NameSheet({
  visible,
  title,
  label,
  initial,
  submitLabel,
  onSubmit,
  onClose,
  testID,
}: {
  visible: boolean;
  title: string;
  label: string;
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<Result<unknown>>;
  onClose: () => void;
  testID?: string;
}) {
  const tr = useTr();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // a fresh prompt every time the sheet opens
  useEffect(() => {
    if (!visible) return;
    setName(initial);
    setError(null);
    setBusy(false);
  }, [visible, initial]);

  const submit = async () => {
    const value = name.trim();
    if (!value || busy) return;
    setBusy(true);
    const res = await onSubmit(value);
    setBusy(false);
    if (!res.ok) setError(res.error);
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      testID={testID}
      footer={<Button label={submitLabel} onPress={() => void submit()} disabled={!name.trim()} loading={busy} testID="storage-name-submit" />}
    >
      <TextField
        label={label}
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
        error={error}
        accessibilityLabel={label || tr('storage.fileName')}
        testID="storage-name-input"
      />
    </Sheet>
  );
}
