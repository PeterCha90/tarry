import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StorageFolder } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Button, Input, Modal, errMessage } from '../../components/ui';
import { folderTree } from './storageLogic';

/** Enter confirms, but not while a Korean IME is still composing the last syllable. */
const composing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

interface NameDialogProps {
  title: string;
  label: string;
  initial?: string;
  confirmLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}

/** One text field in a dialog. Mount it only while it is open, so every opening starts from `initial`. */
export function NameDialog({ title, label, initial = '', confirmLabel, onSubmit, onClose }: NameDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blank = name.trim().length === 0;
  const submit = async () => {
    if (blank || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (e) {
      // validation messages (taken name, too deep) are already localized by the server layer
      setError(errMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      width={400}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={blank} onClick={() => void submit()}>{confirmLabel}</Button>
        </>
      }
    >
      <Input
        aria-label={label}
        value={name}
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || composing(e)) return;
          e.preventDefault();
          void submit();
        }}
      />
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}

/** Pick the folder a file goes to: the top level or any folder, shown as an indented tree. */
export function MoveDialog({ fileName, currentFolderId, folders, onPick, onClose }: { fileName: string; currentFolderId: string | null | undefined; folders: readonly StorageFolder[]; onPick: (folderId: string | null) => Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async (id: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(id);
      onClose();
    } catch (e) {
      setError(errMessage(e));
      setBusy(false);
    }
  };
  const row = (id: string | null, label: string, depth: number) => {
    const here = id === currentFolderId;
    return (
      <li key={id ?? 'root'}>
        <button type="button" className="move-row" style={{ paddingLeft: 10 + depth * 18 }} disabled={busy || here} onClick={() => void pick(id)}>
          <Icon name="folder" size={16} />
          <span className="move-name">{label}</span>
          {here && <span className="muted small">{t('storage.moveCurrent')}</span>}
        </button>
      </li>
    );
  };
  return (
    <Modal open title={t('storage.moveTitle', { name: fileName })} onClose={onClose} width={400} footer={<Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>}>
      <ul className="move-list" aria-label={t('storage.moveTitle', { name: fileName })}>
        {row(null, t('storage.moveRoot'), 0)}
        {folderTree(folders).map(({ folder, depth }) => row(folder.id, folder.name, depth))}
      </ul>
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}
