import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useSettings } from '../../data/hooks';
import { useNative } from '../../data/provider';

/** What every PC has, with AI or without: start at login. */
export function GeneralSection() {
  const { t } = useTranslation();
  const native = useNative();
  const core = useCoreStatus();
  const settings = useSettings();
  const toast = useToast();
  useEffect(() => {
    let alive = true;
    // the OS is the truth: the switch may have been changed outside the app
    void native.autostartEnabled().then((v) => alive && void settings.setAutoStart(v)).catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native]);

  return (
    <div className="stack">
      <div className="setting-row">
        <div className="grow">
          <strong>{t('core.autostart')}</strong>
          {core.isThisDeviceCore && <p className="muted small">{t('core.autostartHint')}</p>}
        </div>
        <Switch
          label={t('core.autostartLabel')}
          checked={settings.autoStartOnLogin}
          onChange={(v) => void native.setAutostart(v).then(() => settings.setAutoStart(v)).catch((e) => toast.show(errMessage(e), 'danger'))}
        />
      </div>
    </div>
  );
}
