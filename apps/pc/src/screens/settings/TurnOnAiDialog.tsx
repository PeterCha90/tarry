import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { TarryError } from '@tarry/client';
import { Banner, Button, Modal, errMessage } from '../../components/ui';
import { useCoreStatus } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { EnginesStep } from '../onboarding/steps/EnginesStep';
import { RecoveryStep } from '../onboarding/steps/RecoveryStep';

const STEPS = [
  { id: 'engine', label: 'ai.stepEngine' },
  { id: 'recovery', label: 'ai.stepRecovery' },
  { id: 'finish', label: 'ai.stepFinish' },
] as const;

/** Engine, recovery key, then "on". AI is turned on only by the last button; the engine step already saves this PC's memory choice, which stays after a cancel. */
export function TurnOnAiDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  // mounted only while open, so every opening starts at the first step
  return open ? <TurnOnAiFlow onClose={onClose} /> : null;
}

function TurnOnAiFlow({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const native = useNative();
  const navigate = useNavigate();
  const [step, setStep] = useState<(typeof STEPS)[number]['id']>('engine');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const latest = useRef({ onClose, busy, runsHere: core.isThisDeviceCore });
  latest.current = { onClose, busy, runsHere: core.isThisDeviceCore };
  const finished = useRef(false);
  const stepList = useRef<HTMLOListElement>(null);

  // the dialog body keeps its scroll from the previous step, which can hide the new step's title
  useLayoutEffect(() => {
    const body = stepList.current?.closest('.modal-body');
    if (body) body.scrollTop = 0;
  }, [step]);

  // left unfinished: drop the pending key, and stop the memory the engine step may have started
  useEffect(
    () => () => {
      if (finished.current) return;
      void native.recoveryDiscard();
      // a lost answer can leave AI on although the switch reported a failure: its memory stays then
      if (!latest.current.runsHere) void native.memoryStop().catch(() => undefined);
    },
    [native],
  );

  // stable: the modal moves the focus whenever its close handler changes
  const close = useCallback(() => {
    if (!latest.current.busy) latest.current.onClose();
  }, []);

  async function turnOn() {
    setBusy(true);
    setFailure(null);
    try {
      await core.turnOnAi();
      finished.current = true;
      latest.current.onClose();
      navigate('/chat');
    } catch (e) {
      setFailure(e);
      setBusy(false);
    }
  }

  const takenElsewhere = failure instanceof TarryError && failure.code === 'core_device_exists';
  const props = { next: () => setStep(step === 'engine' ? 'recovery' : 'finish'), back: () => setStep('engine') };

  return (
    <Modal open title={t('ai.turnOn')} onClose={close} width={640}>
      <ol ref={stepList} className="ai-steps small muted" aria-label={t('onboarding.progress')}>
        {STEPS.map((s, i) => (
          <li key={s.id} aria-current={s.id === step ? 'step' : undefined}>
            {s.id === step ? <strong>{`${i + 1}. ${t(s.label)}`}</strong> : `${i + 1}. ${t(s.label)}`}
          </li>
        ))}
      </ol>
      {step === 'engine' && <EnginesStep {...props} />}
      {step === 'recovery' && <RecoveryStep {...props} />}
      {step === 'finish' && (
        <div className="step-body">
          <p className="muted">{t('settings.ai.desc')}</p>
          {failure !== null && (takenElsewhere ? (
            <Banner tone="warning" icon="alert">{errMessage(failure)}</Banner>
          ) : (
            <Banner tone="danger" icon="alert" title={t('ai.turnOnFailed')}>{errMessage(failure)}</Banner>
          ))}
          <div className="step-actions">
            <span />
            <Button variant="primary" size="lg" loading={busy} onClick={() => void turnOn()}>{t('ai.stepFinish')}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
