import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Avatar, Banner, Button, Card, Field, Input, errMessage } from '../../components/ui';
import { useAuth, useCoreStatus, useProfile } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { ForceReleaseDialog } from '../settings/DevicesSection';

/**
 * A second PC of an account whose Core is another PC. It is linked as an extra device with a pairing code made on
 * the Core PC, the way a phone is linked: chat and the Archive work here, and Tarry keeps running on the Core.
 * Leaving this screen is the router's job (`RequireUnlinked`): it reacts to the device list.
 */
export function LinkDeviceScreen() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const native = useNative();
  const { signOut } = useAuth();
  const { profile } = useProfile();
  const [code, setCode] = useState('');
  const [name, setName] = useState(t('onboarding.register.defaultName'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forceOpen, setForceOpen] = useState(false);

  useEffect(() => {
    void native.platform().then((p) => setName(p === 'macos' ? t('onboarding.register.macName') : t('onboarding.register.winName')));
  }, [native]);

  const coreName = core.coreDeviceName ?? 'Core PC';

  async function link() {
    setBusy(true);
    setError(null);
    try {
      await core.linkThisDevice({ code, name: name.trim() || t('onboarding.register.defaultName') });
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="onboard">
      <aside className="onboard-rail">
        <div className="onboard-brand">
          <Avatar presetId={profile?.agent.preset_id} size={44} />
          <div>
            <strong>{t('onboarding.railTitle')}</strong>
            <p className="muted small">{t('link.railHint')}</p>
          </div>
        </div>
      </aside>

      <section className="onboard-main">
        <Card className="onboard-card">
          <form
            className="step-body"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 6 && !busy) void link();
            }}
          >
            <h1>{t('link.title')}</h1>
            <p className="muted">{t('link.intro', { name: coreName })}</p>

            <ol className="how-to small muted">
              <li><Trans i18nKey="link.how1" values={{ name: coreName }} components={{ b: <strong /> }} /></li>
              <li><Trans i18nKey="link.how2" components={{ b: <strong /> }} /></li>
              <li>{t('link.how3')}</li>
            </ol>

            <Field label={t('link.code')} htmlFor="link-code" hint={t('link.codeHint')}>
              <Input
                id="link-code"
                className="mono"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder={t('devices.sixDigits')}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
              />
            </Field>
            <Field label={t('link.deviceName')} htmlFor="link-name" hint={t('onboarding.register.deviceNameHint')}>
              <Input id="link-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            </Field>

            {error && <Banner tone="danger" icon="alert" title={t('link.failed')}>{error}</Banner>}

            <div className="step-actions">
              <Button type="button" variant="ghost" icon="logout" onClick={() => void signOut()}>{t('shell.signOut')}</Button>
              <Button type="submit" variant="primary" size="lg" loading={busy} disabled={code.length !== 6}>{t('link.submit')}</Button>
            </div>

            <Banner tone="warning" icon="alert" title={t('link.lostTitle')} action={<Button type="button" size="sm" onClick={() => setForceOpen(true)}>{t('devices.forceRelease')}</Button>}>
              {t('link.lostBody', { name: coreName })}
            </Banner>
          </form>
        </Card>
      </section>

      <ForceReleaseDialog open={forceOpen} coreName={coreName} onClose={() => setForceOpen(false)} />
    </div>
  );
}
