import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProfilePicker } from '../../../components/ProfilePicker';
import { Avatar, Button, Field, Input } from '../../../components/ui';
import { useProfile } from '../../../data/hooks';
import { defaultAgentName } from '../../../i18n';
import type { StepProps } from '../Onboarding';

export function ProfileStep({ next }: StepProps) {
  const { t } = useTranslation();
  const { profile, setAgentName } = useProfile();
  const [name, setName] = useState(profile?.agent.name ?? defaultAgentName());

  async function save() {
    await setAgentName(name);
    next();
  }

  return (
    <div className="step-body">
      <h1>{t('onboarding.profile.title')}</h1>
      <p className="muted">{t('onboarding.profile.intro')}</p>

      <div className="profile-preview">
        <Avatar presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} size={88} alt={t('onboarding.profile.preview')} />
        <Field label={t('onboarding.profile.nameLabel')} htmlFor="agent-name" hint={t('onboarding.profile.nameHint', { name: defaultAgentName() })}>
          <Input id="agent-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>

      <ProfilePicker />

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" disabled={!name.trim()} onClick={() => void save()}>{t('common.next')}</Button>
      </div>
    </div>
  );
}
