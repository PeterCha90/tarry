import { Trans, useTranslation } from 'react-i18next';
import { DOG_PRESETS } from '../../../assets/dogs';
import { Icon, type IconName } from '../../../components/Icon';
import { Avatar, Button } from '../../../components/ui';
import { useAuth } from '../../../data/hooks';
import type { StepProps } from '../Onboarding';

const POINTS: { icon: IconName; title: 'onboarding.welcome.p1Title' | 'onboarding.welcome.p2Title' | 'onboarding.welcome.p3Title'; text: 'onboarding.welcome.p1Text' | 'onboarding.welcome.p2Text' | 'onboarding.welcome.p3Text' }[] = [
  { icon: 'device', title: 'onboarding.welcome.p1Title', text: 'onboarding.welcome.p1Text' },
  { icon: 'key', title: 'onboarding.welcome.p2Title', text: 'onboarding.welcome.p2Text' },
  { icon: 'phone', title: 'onboarding.welcome.p3Title', text: 'onboarding.welcome.p3Text' },
];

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
      <ul className="point-list">
        {POINTS.map((p) => (
          <li key={p.icon}>
            <span className="point-icon"><Icon name={p.icon} size={20} /></span>
            <div>
              <strong>{t(p.title)}</strong>
              <p className="muted small">{t(p.text)}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" onClick={next}>{t('onboarding.welcome.start')}</Button>
      </div>
    </div>
  );
}
