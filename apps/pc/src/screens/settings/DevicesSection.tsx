import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isCoreOnline, type Device } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, StatusDot, useToast } from '../../components/ui';
import { useDevices } from '../../data/hooks';
import { lastSeenText } from '../../lib/format';

const PLATFORM_LABEL: Record<string, string> = { macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android' };

export function DevicesSection() {
  const { t } = useTranslation();
  const devices = useDevices();
  const toast = useToast();
  const [toSignOut, setToSignOut] = useState<Device | null>(null);

  return (
    <div className="stack">
      {devices.registration === 'limit' && (
        <Banner tone="warning" icon="alert" title={t('devices.limitTitle')} action={<Button size="sm" onClick={() => void devices.retryRegistration()}>{t('devices.retry')}</Button>}>
          {t('devices.limitBody')}
        </Banner>
      )}
      <ul className="device-list">
        {devices.devices.map((d) => {
          const mine = d.id === devices.thisDeviceId;
          const online = mine || isCoreOnline(d.last_seen_at);
          return (
            <li key={d.id} className="device">
              <span className="device-icon"><Icon name={d.type === 'pc' ? 'device' : 'phone'} size={20} /></span>
              <div className="grow">
                <div className="row">
                  <strong className="truncate">{d.name}</strong>
                  {mine && <Badge tone="success">{t('devices.thisDevice')}</Badge>}
                </div>
                <p className="muted small row">
                  <StatusDot status={online ? 'online' : 'offline'} />
                  {online ? t('devices.online') : t('devices.lastSeen', { when: lastSeenText(d.last_seen_at) })}
                  {d.platform && <span> · {PLATFORM_LABEL[d.platform] ?? d.platform}</span>}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setToSignOut(d)}>{t('devices.signOut')}</Button>
            </li>
          );
        })}
        {devices.devices.length === 0 && <li className="muted small">{t('devices.none')}</li>}
      </ul>

      <ConfirmDialog
        open={!!toSignOut}
        title={t('devices.signOutTitle')}
        message={toSignOut ? t('devices.signOutBody', { name: toSignOut.name }) : ''}
        confirmLabel={t('devices.signOut')}
        onClose={() => setToSignOut(null)}
        onConfirm={async () => {
          if (!toSignOut) return;
          await devices.signOutDevice(toSignOut.id);
          toast.show(t('devices.signedOut'));
        }}
      />
    </div>
  );
}
