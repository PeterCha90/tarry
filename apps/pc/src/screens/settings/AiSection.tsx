import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ConfirmDialog, Spinner } from '../../components/ui';
import { useCoreStatus } from '../../data/hooks';
import { TurnOnAiDialog } from './TurnOnAiDialog';

/** Whether AI runs for this account, and where. Only the PC that runs it (or none yet) gets a switch. */
export function AiSection() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const [turningOn, setTurningOn] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  return (
    <>
      {core.aiEnabled === null ? (
        <div className="row muted"><Spinner /> {t('common.loading')}</div>
      ) : !core.aiEnabled ? (
        <div className="setting-row">
          <div className="grow"><strong>{t('ai.off')}</strong></div>
          <Button variant="primary" icon="sparkle" onClick={() => setTurningOn(true)}>{t('ai.turnOn')}</Button>
        </div>
      ) : (
        <div className="setting-row">
          <div className="grow"><strong>{t('ai.runsOn', { name: core.coreDeviceName ?? '' })}</strong></div>
          {core.isThisDeviceCore && <Button variant="danger" onClick={() => setTurningOff(true)}>{t('ai.turnOff')}</Button>}
        </div>
      )}
      {/* outside the branches: the dialogs outlive the switch they flip */}
      <TurnOnAiDialog open={turningOn} onClose={() => setTurningOn(false)} />
      <ConfirmDialog
        open={turningOff}
        title={t('ai.turnOffTitle')}
        message={t('ai.turnOffBody')}
        confirmLabel={t('ai.turnOff')}
        onClose={() => setTurningOff(false)}
        onConfirm={async () => {
          try {
            await core.turnOffAi();
          } catch {
            throw new Error(t('ai.turnOffFailed'));
          }
        }}
      />
    </>
  );
}
