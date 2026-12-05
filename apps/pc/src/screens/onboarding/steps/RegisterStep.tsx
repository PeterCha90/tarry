import { useEffect, useState } from 'react';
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
  const core = useCoreStatus();
  const native = useNative();
  const [name, setName] = useState('내 PC');
  const [pub, setPub] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void native.platform().then((p) => setName(p === 'macos' ? '내 Mac' : '내 Windows PC'));
  }, [native]);

  async function register() {
    setBusy(true);
    setError(null);
    try {
      // Rust creates the Ed25519 key pair and stores the private key in the OS keychain.
      const key = await native.devicePublicKey();
      setPub(key);
      await core.registerThisDevice({ name: name.trim() || '내 PC' });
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
      <h1>이 PC를 Core Device로 등록해요</h1>
      <p className="muted">계정마다 Core Device는 한 대예요. 다른 기기에서 보낸 AI 요청은 이 PC가 대신 처리해요.</p>

      <Field label="기기 이름" htmlFor="device-name" hint="설정의 기기 목록에 이 이름으로 보여요">
        <Input id="device-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </Field>

      <div className="keybox">
        <div className="keybox-head">
          <strong>기기 인증 키</strong>
          <span className="muted small">Ed25519</span>
        </div>
        <p className="muted small">
          등록하면 이 PC에서 인증 키가 만들어져요. 비공개 키는 운영체제 키체인에만 저장되고, 밖으로 나가지 않아요.
        </p>
        {pub && <code className="mono keybox-fp">{fingerprint(pub)}</code>}
      </div>

      {error && <Banner tone="danger" icon="alert" title="등록하지 못했어요">{error}</Banner>}

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" loading={busy} onClick={() => void register()}>이 PC를 Core로 등록</Button>
      </div>
    </div>
  );
}
