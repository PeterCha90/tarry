import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui';
import { StorageBoard } from './StorageBoard';

export function StorageScreen() {
  const { t } = useTranslation();
  return (
    <div className="page">
      <PageHeader title={t('nav.storage')} />
      <StorageBoard />
    </div>
  );
}
