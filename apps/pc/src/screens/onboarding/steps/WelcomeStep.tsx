import { Trans, useTranslation } from 'react-i18next';
import { DOG_PRESETS } from '../../../assets/dogs';
import { Avatar, Button } from '../../../components/ui';
import { useAuth } from '../../../data/hooks';
import type { StepProps } from '../Onboarding';

export function WelcomeStep({ next }: StepProps) {
  const { t } = useTranslation();
  const { state } = useAuth();
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="step-body">
      <div className="welcome-dogs" aria-hidden="true">
        {DOG_PRESETS.slice(0, 4).map((d) => <Avatar key={d.id} presetId={d.id} size={56} />)}
      </div>
      <h1>{t('onboarding.welcome.title')}</h1>
      <p className="muted"><Trans i18nKey="onboarding.welcome.signedInAs" values={{ email }} components={{ b: <strong /> }} /></p>
      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" onClick={next}>{t('onboarding.welcome.start')}</Button>
      </div>
    </div>
  );
}
