import { useState } from 'react';
import { useNavigate } from 'react-router';
import { isOnboardingInProgress, setOnboardingInProgress } from '../../app/onboardingFlag';
import { Icon } from '../../components/Icon';
import { Avatar, Card } from '../../components/ui';
import { useAuth, useCoreStatus, useProfile } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { EnginesStep } from './steps/EnginesStep';
import { PairingStep } from './steps/PairingStep';
import { ProfileStep } from './steps/ProfileStep';
import { RecoveryStep } from './steps/RecoveryStep';
import { RegisterStep } from './steps/RegisterStep';
import { WelcomeStep } from './steps/WelcomeStep';

export const STEPS = [
  { id: 'welcome', label: '시작' },
  { id: 'register', label: 'Core 등록' },
  { id: 'engines', label: 'AI 도구' },
  { id: 'recovery', label: '복구 키' },
  { id: 'profile', label: '프로필' },
  { id: 'pairing', label: '모바일 연동' },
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
  const native = useNative();
  const { state } = useAuth();
  const { profile } = useProfile();
  const navigate = useNavigate();
  const [index, setIndex] = useState(() => (core.registered && isOnboardingInProgress() ? 2 : 0));
  const [finishing, setFinishing] = useState(false);

  const step = STEPS[index]!;
  const next = () => setIndex((i) => Math.min(i + 1, STEPS.length - 1));
  const back = () => setIndex((i) => Math.max(i - 1, 0));

  async function finish() {
    setFinishing(true);
    try {
      // Start the (placeholder, for now) runtime sidecar for the Core Device. Failure is not fatal.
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
      <aside className="onboard-rail">
        <div className="onboard-brand">
          <Avatar presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} size={44} />
          <div>
            <strong>Tarry 설정</strong>
            <p className="muted small">약 3분이면 끝나요</p>
          </div>
        </div>
        <ol className="stepper" aria-label="진행 단계">
          {STEPS.map((s, i) => (
            <li key={s.id} className={`step${i === index ? ' step-current' : ''}${i < index ? ' step-done' : ''}`} aria-current={i === index ? 'step' : undefined}>
              <span className="step-num">{i < index ? <Icon name="check" size={14} /> : i + 1}</span>
              <span>{s.label}</span>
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
