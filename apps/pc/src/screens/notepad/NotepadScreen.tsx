import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui';
import { NotepadView } from './NotepadView';

export function NotepadScreen() {
  const { t } = useTranslation();
  return (
    <div className="page">
      <PageHeader title={t('nav.notepad')} />
      <NotepadView />
    </div>
  );
}
