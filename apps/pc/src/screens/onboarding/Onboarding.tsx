import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { isOnboardingInProgress, setOnboardingInProgress } from '../../app/onboardingFlag';
import { Icon } from '../../components/Icon';
import { Avatar, Banner, Card } from '../../components/ui';
import { useRuntimeView } from '../../data/live/LiveContext';
import { useAuth, useCoreStatus, useProfile } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { EnginesStep } from './steps/EnginesStep';
import { PairingStep } from './steps/PairingStep';
import { ProfileStep } from './steps/ProfileStep';
import { RecoveryStep } from './steps/RecoveryStep';
import { RegisterStep } from './steps/RegisterStep';
import { WelcomeStep } from './steps/WelcomeStep';

export const STEPS = [
  { id: 'welcome', label: 'onboarding.steps.welcome' },
  { id: 'register', label: 'onboarding.steps.register' },
  { id: 'engines', label: 'onboarding.steps.engines' },
  { id: 'recovery', label: 'onboarding.steps.recovery' },
  { id: 'profile', label: 'onboarding.steps.profile' },
  { id: 'pairing', label: 'onboarding.steps.pairing' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];

export interface StepProps {
  /** Move on. */
  next(): void;
  back(): void;
}

/** PRD 8.1 steps 1-6. Resumes at the first unfinished step after a reload. */
export function Onboarding() {
  const core = useCoreStatus();
  // The step to resume at depends on whether this PC is registered. Deciding before the device list has
  // loaded reopens the wizard at its first step, and registering a second time is refused by the server.
  if (core.loading) return <div className="route-loading" role="status" aria-busy="true" />;
  return <OnboardingWizard />;
}

function OnboardingWizard() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const native = useNative();
  const { state } = useAuth();
  const { profile } = useProfile();
  const navigate = useNavigate();
  const runtimeView = useRuntimeView();
  const [index, setIndex] = useState(() => (core.registered && isOnboardingInProgress() ? 2 : 0));
  const [finishing, setFinishing] = useState(false);

  const step = STEPS[index]!;
  const next = () => setIndex((i) => Math.min(i + 1, STEPS.length - 1));
  const back = () => setIndex((i) => Math.max(i - 1, 0));

  async function finish() {
    setFinishing(true);
    try {
      // Start the runtime sidecar for the Core Device (the live client builds its config). Failure is not fatal.
      await native.runtimeStart({
        userId: state.status === 'signedIn' ? state.user.id : null,
        engine: core.engine,
      });
    } catch {
      /* the Core screen in Settings lets the user retry */
    }
    setOnboardingInProgress(false);
    navigate('/chat', { replace: true });
  }

  const props: StepProps = { next, back };

  return (
    <div className="onboard">
      {runtimeView?.phase === 'revoked' && (
        <div className="onboard-notice">
          <Banner tone="warning" icon="alert" title={t('onboarding.revokedTitle')}>
            {t('onboarding.revokedBody')}
          </Banner>
        </div>
      )}
      <aside className="onboard-rail">
        <div className="onboard-brand">
          <Avatar presetId={profile?.agent.preset_id} size={44} />
          <div>
            <strong>{t('onboarding.railTitle')}</strong>
            <p className="muted small">{t('onboarding.railHint')}</p>
          </div>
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
          {step.id === 'register' && <RegisterStep {...props} />}
          {step.id === 'engines' && <EnginesStep {...props} />}
          {step.id === 'recovery' && <RecoveryStep {...props} />}
          {step.id === 'profile' && <ProfileStep {...props} />}
          {step.id === 'pairing' && <PairingStep {...props} finish={finish} finishing={finishing} />}
        </Card>
      </section>
    </div>
  );
}
