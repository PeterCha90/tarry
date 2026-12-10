import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Device } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, Field, Input, Modal, StatusDot, errMessage, useToast } from '../../components/ui';
import { useDevices } from '../../data/hooks';
import { isCoreOnline } from '@tarry/shared';
import { lastSeenText } from '../../lib/format';
import { PairingPanel } from '../onboarding/steps/PairingStep';

const PLATFORM_LABEL: Record<string, string> = { macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android' };

export function DevicesSection() {
  const { t } = useTranslation();
  const devices = useDevices();
  const toast = useToast();
  const [toRevoke, setToRevoke] = useState<Device | null>(null);
  const [forceOpen, setForceOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const core = devices.devices.find((d) => d.is_core);
  const coreIsElsewhere = !!core && core.id !== devices.thisDeviceId;
  // pairing codes are made by the Core PC only (the server refuses any other device)
  const coreIsThis = !!core && core.id === devices.thisDeviceId;

  return (
    <div className="stack">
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
                  {d.is_core && <Badge tone="info" icon="sparkle">Core</Badge>}
                  {mine && <Badge tone="success">{t('devices.thisDevice')}</Badge>}
                </div>
                <p className="muted small row">
                  <StatusDot status={online ? 'online' : 'offline'} />
                  {online ? t('devices.online') : t('devices.lastSeen', { when: lastSeenText(d.last_seen_at) })}
                  {d.platform && <span> · {PLATFORM_LABEL[d.platform] ?? d.platform}</span>}
                </p>
              </div>
              {!d.is_core && !mine && <Button size="sm" variant="ghost" onClick={() => setToRevoke(d)}>{t('devices.unlink')}</Button>}
              {d.is_core && mine && <Button size="sm" variant="ghost" onClick={() => setReleaseOpen(true)}>{t('devices.releaseCore')}</Button>}
            </li>
          );
        })}
        {devices.devices.length === 0 && <li className="muted small">{t('devices.none')}</li>}
      </ul>

      {coreIsThis && (
        <div className="row">
          <Button size="sm" icon="plus" onClick={() => setAddOpen(true)}>{t('devices.add')}</Button>
        </div>
      )}

      {coreIsElsewhere && (
        <Banner tone="warning" icon="alert" title={t('devices.stuckTitle')} action={<Button size="sm" onClick={() => setForceOpen(true)}>{t('devices.forceRelease')}</Button>}>
          {t('devices.stuckBody')}
        </Banner>
      )}

      <ConfirmDialog
        open={!!toRevoke}
        title={t('devices.unlinkTitle')}
        message={toRevoke ? t('devices.unlinkBody', { name: toRevoke.name }) : ''}
        confirmLabel={t('devices.release')}
        onClose={() => setToRevoke(null)}
        onConfirm={async () => {
          if (!toRevoke) return;
          await devices.revoke(toRevoke.id);
          toast.show(t('devices.unlinked'));
        }}
      />
      <Modal open={addOpen} title={t('devices.addTitle')} onClose={() => setAddOpen(false)} width={560} footer={<Button variant="primary" onClick={() => setAddOpen(false)}>{t('common.close')}</Button>}>
        <p className="muted">{t('devices.addBody')}</p>
        {/* mounted only while open: a code is made when the panel appears, and each new code cancels the last */}
        {addOpen && <PairingPanel />}
      </Modal>
      <ReleaseCoreDialog open={releaseOpen} onClose={() => setReleaseOpen(false)} />
      <ForceReleaseDialog open={forceOpen} coreName={core?.name ?? 'Core PC'} onClose={() => setForceOpen(false)} />
    </div>
  );
}

function ReleaseCoreDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const devices = useDevices();
  const toast = useToast();
  const [deleteMemory, setDeleteMemory] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      title={t('devices.releaseTitle')}
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={async () => {
            setBusy(true);
            try { await devices.releaseThisCore({ deleteMemory }); toast.show(t('devices.released')); onClose(); }
            finally { setBusy(false); }
          }}>{t('devices.release')}</Button>
        </>
      }
    >
      <p className="muted">{t('devices.releaseBody')}</p>
      <label className="check-row">
        <input type="checkbox" checked={deleteMemory} onChange={(e) => setDeleteMemory(e.target.checked)} />
        <span>{t('devices.deleteMemory')}</span>
      </label>
      <p className="field-hint">{t('devices.deleteMemoryHint')}</p>
    </Modal>
  );
}

export function ForceReleaseDialog({ open, coreName, onClose }: { open: boolean; coreName: string; onClose: () => void }) {
  const { t } = useTranslation();
  const devices = useDevices();
  const toast = useToast();
  const [sent, setSent] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setSent(false); setPassword(''); setCode(''); setError(null); }
  }, [open]);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try { await devices.requestReauthCode(password); setSent(true); }
    catch (e) { setError(errMessage(e)); }
    finally { setBusy(false); }
  }

  async function release() {
    setBusy(true);
    setError(null);
    try {
      await devices.forceReleaseCore({ password, code });
      toast.show(t('devices.forceReleased', { name: coreName }));
      onClose();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={t('devices.forceTitle')}
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} disabled={!sent || !password || code.length !== 6} onClick={() => void release()}>{t('devices.forceRelease')}</Button>
        </>
      }
    >
      <Banner tone="warning" icon="alert">{t('devices.forceWarn', { name: coreName })}</Banner>
      <p className="muted small">{t('devices.reauth')}</p>
      <Field label={t('auth.password')} htmlFor="reauth-pw">
        <Input id="reauth-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div className="grow">
          <Field label={t('devices.emailCode')} htmlFor="reauth-code" error={error}>
            <Input id="reauth-code" inputMode="numeric" maxLength={6} placeholder={t('devices.sixDigits')} disabled={!sent} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>
        <Button loading={busy && !sent} disabled={!password} onClick={() => void sendCode()}>{sent ? t('devices.resend') : t('devices.getCode')}</Button>
      </div>
    </Modal>
  );
}
