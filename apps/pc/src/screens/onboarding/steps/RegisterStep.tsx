import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setOnboardingInProgress } from '../../../app/onboardingFlag';
import { Banner, Button, Field, Input, errMessage } from '../../../components/ui';
import { useCoreStatus } from '../../../data/hooks';
import { useNative } from '../../../data/provider';
import type { StepProps } from '../Onboarding';

/** Short, human-checkable fingerprint of the public key. */
function fingerprint(pub: string): string {
  const clean = pub.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return (clean.slice(0, 16).match(/.{1,4}/g) ?? []).join(' ');
}

export function RegisterStep({ next }: StepProps) {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const native = useNative();
  const [name, setName] = useState(t('onboarding.register.defaultName'));
  const [pub, setPub] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void native.platform().then((p) => setName(p === 'macos' ? t('onboarding.register.macName') : t('onboarding.register.winName')));
  }, [native]);

  async function register() {
    // already registered (the wizard was reopened): the server refuses a second Core, so just move on
    if (core.isThisDeviceCore) {
      setOnboardingInProgress(true);
      next();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Rust creates the Ed25519 key pair and stores the private key in the OS keychain.
      const key = await native.devicePublicKey();
      setPub(key);
      await core.registerThisDevice({ name: name.trim() || t('onboarding.register.defaultName') });
      setOnboardingInProgress(true);
      next();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="step-body">
      <h1>{t('onboarding.register.title')}</h1>
      <p className="muted">{t('onboarding.register.intro')}</p>

      <Field label={t('onboarding.register.deviceName')} htmlFor="device-name" hint={t('onboarding.register.deviceNameHint')}>
        <Input id="device-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </Field>

      <div className="keybox">
        <div className="keybox-head">
          <strong>{t('onboarding.register.keyTitle')}</strong>
          <span className="muted small">Ed25519</span>
        </div>
        <p className="muted small">
          {t('onboarding.register.keyBody')}
        </p>
        {pub && <code className="mono keybox-fp">{fingerprint(pub)}</code>}
      </div>

      {error && <Banner tone="danger" icon="alert" title={t('onboarding.register.failed')}>{error}</Banner>}

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" loading={busy} onClick={() => void register()}>{t('onboarding.register.submit')}</Button>
      </div>
    </div>
  );
}
