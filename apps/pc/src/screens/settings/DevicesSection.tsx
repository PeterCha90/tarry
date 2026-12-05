import { useEffect, useState } from 'react';
import type { Device } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, Field, Input, Modal, StatusDot, errMessage, useToast } from '../../components/ui';
import { useDevices } from '../../data/hooks';
import { isCoreOnline } from '@tarry/shared';
import { lastSeenText } from '../../lib/format';

const PLATFORM_LABEL: Record<string, string> = { macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android' };

export function DevicesSection() {
  const devices = useDevices();
  const toast = useToast();
  const [toRevoke, setToRevoke] = useState<Device | null>(null);
  const [forceOpen, setForceOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);

  const core = devices.devices.find((d) => d.is_core);
  const coreIsElsewhere = !!core && core.id !== devices.thisDeviceId;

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
                  {mine && <Badge tone="success">이 기기</Badge>}
                </div>
                <p className="muted small row">
                  <StatusDot status={online ? 'online' : 'offline'} />
                  {online ? '온라인' : `마지막 접속 ${lastSeenText(d.last_seen_at)}`}
                  {d.platform && <span> · {PLATFORM_LABEL[d.platform] ?? d.platform}</span>}
                </p>
              </div>
              {!d.is_core && !mine && <Button size="sm" variant="ghost" onClick={() => setToRevoke(d)}>연동 해제</Button>}
              {d.is_core && mine && <Button size="sm" variant="ghost" onClick={() => setReleaseOpen(true)}>Core 해제</Button>}
            </li>
          );
        })}
        {devices.devices.length === 0 && <li className="muted small">연동된 기기가 없어요</li>}
      </ul>

      {coreIsElsewhere && (
        <Banner tone="warning" icon="alert" title="Core PC를 쓸 수 없나요?" action={<Button size="sm" onClick={() => setForceOpen(true)}>강제 해제</Button>}>
          Core PC가 고장 났다면 비밀번호와 이메일 인증으로 이 기기에서 해제할 수 있어요.
        </Banner>
      )}

      <ConfirmDialog
        open={!!toRevoke}
        title="기기 연동을 해제할까요?"
        message={toRevoke ? `${toRevoke.name}에서는 더 이상 Tarry를 쓸 수 없어요.` : ''}
        confirmLabel="해제"
        onClose={() => setToRevoke(null)}
        onConfirm={async () => {
          if (!toRevoke) return;
          await devices.revoke(toRevoke.id);
          toast.show('기기 연동을 해제했어요');
        }}
      />
      <ReleaseCoreDialog open={releaseOpen} onClose={() => setReleaseOpen(false)} />
      <ForceReleaseDialog open={forceOpen} coreName={core?.name ?? 'Core PC'} onClose={() => setForceOpen(false)} />
    </div>
  );
}

function ReleaseCoreDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const devices = useDevices();
  const toast = useToast();
  const [deleteMemory, setDeleteMemory] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      title="이 PC의 Core 역할을 해제할까요?"
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>취소</Button>
          <Button variant="danger" loading={busy} onClick={async () => {
            setBusy(true);
            try { await devices.releaseThisCore({ deleteMemory }); toast.show('Core를 해제했어요. 새 PC에서 등록해 주세요'); onClose(); }
            finally { setBusy(false); }
          }}>해제</Button>
        </>
      }
    >
      <p className="muted">해제하면 AI 요청을 처리할 PC가 없어져요. 새 PC에 Tarry를 설치하고 Core로 등록해 주세요.</p>
      <label className="check-row">
        <input type="checkbox" checked={deleteMemory} onChange={(e) => setDeleteMemory(e.target.checked)} />
        <span>이 PC에 저장된 기억 데이터도 삭제해요</span>
      </label>
      <p className="field-hint">삭제하지 않으면 복구 키로 새 PC에서 백업을 복원할 수 있어요.</p>
    </Modal>
  );
}

function ForceReleaseDialog({ open, coreName, onClose }: { open: boolean; coreName: string; onClose: () => void }) {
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
      toast.show(`${coreName}을(를) 해제했어요`);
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
      title="Core PC 강제 해제"
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>취소</Button>
          <Button variant="danger" loading={busy} disabled={!sent || !password || code.length !== 6} onClick={() => void release()}>강제 해제</Button>
        </>
      }
    >
      <Banner tone="warning" icon="alert">{coreName}은(는) 다시 켜져도 요청을 받지 못하고, 토큰이 폐기돼요.</Banner>
      <p className="muted small">안전을 위해 비밀번호와 이메일 인증 코드를 다시 확인해요.</p>
      <Field label="비밀번호" htmlFor="reauth-pw">
        <Input id="reauth-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div className="grow">
          <Field label="이메일 인증 코드" htmlFor="reauth-code" error={error}>
            <Input id="reauth-code" inputMode="numeric" maxLength={6} placeholder="6자리" disabled={!sent} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>
        <Button loading={busy && !sent} disabled={!password} onClick={() => void sendCode()}>{sent ? '다시 보내기' : '코드 받기'}</Button>
      </div>
    </Modal>
  );
}
