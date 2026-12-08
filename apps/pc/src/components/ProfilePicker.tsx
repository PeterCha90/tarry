import { useTranslation } from 'react-i18next';
import { DOG_PRESETS } from '../assets/dogs';
import { useProfile } from '../data/hooks';
import { dogLabel } from '../i18n/sharedText';
import { Icon } from './Icon';
import { Avatar } from './ui';

/** The 10 dog presets (PROF-1). Used by onboarding and settings. */
export function ProfilePicker() {
  const { t } = useTranslation();
  const { profile, setPreset } = useProfile();

  return (
    <div className="stack">
      <div className="dog-grid" role="radiogroup" aria-label={t('profile.image')}>
        {DOG_PRESETS.map((d) => {
          const active = profile?.agent.preset_id === d.id;
          return (
            <button key={d.id} type="button" role="radio" aria-checked={active} aria-label={dogLabel(d.id, d.label)} title={dogLabel(d.id, d.label)} className={`dog-option${active ? ' dog-active' : ''}`} onClick={() => void setPreset(d.id)}>
              <Avatar presetId={d.id} size={72} />
              <span className="small">{dogLabel(d.id, d.label)}</span>
              {active && <span className="dog-check"><Icon name="check" size={12} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
