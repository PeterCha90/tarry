import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button, Switch } from '../../components/ui';
import { useStore } from '../../data/hooks';
import { petSwitch } from '../../pet/petSwitch';

/** The puppy on the desktop: the switch, and the way to its home. */
export function PetSection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const on = useStore(petSwitch);
  return (
    <div className="stack">
      <div className="setting-row">
        <div className="grow">
          <strong>{t('settings.pet.show')}</strong>
          <p className="muted small">{t('settings.pet.hint')}</p>
        </div>
        <Switch label={t('settings.pet.show')} checked={on} onChange={petSwitch.set} />
      </div>
      <div className="row">
        <Button variant="secondary" onClick={() => void navigate('/pet')}>{t('settings.pet.openHome')}</Button>
      </div>
    </div>
  );
}
