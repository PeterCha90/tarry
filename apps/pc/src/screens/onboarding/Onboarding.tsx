import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { setOnboardingInProgress } from '../../app/onboardingFlag';
import { Icon } from '../../components/Icon';
import { Avatar, Card } from '../../components/ui';
import { useProfile } from '../../data/hooks';
import { ProfileStep } from './steps/ProfileStep';
import { WelcomeStep } from './steps/WelcomeStep';

export const STEPS = [
  { id: 'welcome', label: 'onboarding.steps.welcome' },
  { id: 'profile', label: 'onboarding.steps.profile' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];

export interface StepProps {
  /** Move on. */
  next(): void;
  back(): void;
}

/** First run of a PC that was just added to the account. AI is turned on later, from Settings. */
export function Onboarding() {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const step = STEPS[index]!;

  function next() {
    if (index < STEPS.length - 1) return setIndex(index + 1);
    setOnboardingInProgress(false);
    // "/" picks chat or To-do, by whether the account has AI on
    navigate('/', { replace: true });
  }
  const props: StepProps = { next, back: () => setIndex((i) => Math.max(i - 1, 0)) };

  return (
    <div className="onboard">
      <aside className="onboard-rail">
        <div className="onboard-brand">
          <Avatar presetId={profile?.agent.preset_id} size={44} />
          <strong>{t('onboarding.railTitle')}</strong>
        </div>
        <ol className="stepper" aria-label={t('onboarding.progress')}>
          {STEPS.map((s, i) => (
            <li key={s.id} className={`step${i === index ? ' step-current' : ''}${i < index ? ' step-done' : ''}`} aria-current={i === index ? 'step' : undefined}>
              <span className="step-num">{i < index ? <Icon name="check" size={14} /> : i + 1}</span>
              <span>{t(s.label)}</span>
            </li>
          ))}
        </ol>
      </aside>

      <section className="onboard-main">
        <Card className="onboard-card">
          {step.id === 'welcome' && <WelcomeStep {...props} />}
          {step.id === 'profile' && <ProfileStep {...props} />}
        </Card>
      </section>
    </div>
  );
}
