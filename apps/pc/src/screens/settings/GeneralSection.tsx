import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StorageUsage } from '@tarry/client';
import { Switch, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useSettings, useStorage } from '../../data/hooks';
import { useNative } from '../../data/provider';
import { formatStorageSize } from '../../lib/format';

/** What every PC has, with AI or without: start at login and the account's storage. */
export function GeneralSection() {
  const { t } = useTranslation();
  const native = useNative();
  const core = useCoreStatus();
  const settings = useSettings();
  const toast = useToast();
  const { usage: askUsage } = useStorage();
  const [usage, setUsage] = useState<StorageUsage | null>(null);

  useEffect(() => {
    let alive = true;
    // the OS is the truth: the switch may have been changed outside the app
    void native.autostartEnabled().then((v) => alive && void settings.setAutoStart(v)).catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native]);

  useEffect(() => {
    let alive = true;
    // an extra: a failed request just leaves the line out
    void askUsage().then((u) => alive && setUsage(u)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [askUsage]);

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
      {usage && <p className="muted small">{t('storage.usage', { used: formatStorageSize(usage.usedBytes), quota: formatStorageSize(usage.quotaBytes) })}</p>}
    </div>
  );
}
