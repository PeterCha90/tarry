import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, Spinner, errMessage } from '../../../components/ui';
import { useCoreStatus } from '../../../data/hooks';
import type { PairingCode } from '../../../data/ports';
import type { StepProps } from '../Onboarding';

export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** QR + 6-digit code with a countdown (pairing_codes expire after 5 min). */
const defaultNow = () => Date.now();
const REQUEST_TIMEOUT_MS = 15_000;

export function PairingPanel({ now = defaultNow }: { now?: () => number }) {
  const core = useCoreStatus();
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Each new code deletes the user's earlier unused one on the server. Requests therefore run one after
  // another and only the last one is shown: otherwise two overlapping requests (a double effect run, a quick
  // second click) can leave a code on screen that the server has already removed.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(0);

  const issue = useCallback(() => {
    const id = ++latest.current;
    setError(null);
    setPairing(null);
    queue.current = queue.current.then(async () => {
      if (id !== latest.current) return;
      try {
        // a request that never answers must not hold up every later one
        const p = await Promise.race([
          core.createPairingCode(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('연동 코드를 만드는 데 너무 오래 걸려요. 다시 시도해 주세요')), REQUEST_TIMEOUT_MS)),
        ]);
        if (id !== latest.current) return;
        setPairing(p);
        setRemaining(Date.parse(p.expiresAt) - now());
      } catch (e) {
        if (id === latest.current) setError(errMessage(e, '연동 코드를 만들지 못했어요'));
      }
    });
    return queue.current;
  }, [core.createPairingCode, now]);

  useEffect(() => {
    void issue();
  }, [issue]);

  useEffect(() => {
    if (!pairing) return;
    const t = setInterval(() => setRemaining(Date.parse(pairing.expiresAt) - now()), 1000);
    return () => clearInterval(t);
  }, [pairing, now]);

  const expired = !!pairing && remaining <= 0;

  return (
    <div className="pairing">
      <div className={`qr-box${expired ? ' qr-expired' : ''}`}>
        {pairing ? <QRCodeSVG value={pairing.qrPayload} size={188} marginSize={1} bgColor="#ffffff" fgColor="#2a2622" level="M" title="연동 QR 코드" /> : <Spinner size={28} />}
        {expired && <div className="qr-overlay">만료됐어요</div>}
      </div>
      <div className="pairing-side">
        <p className="muted small">또는 모바일 앱에서 코드를 직접 입력하세요</p>
        <div className="pairing-code" aria-label="연동 코드" data-testid="pairing-code">
          {pairing ? `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}` : '--- ---'}
        </div>
        <div className="row">
          {expired ? <span className="field-error">코드가 만료됐어요</span> : <span className="muted" data-testid="pairing-countdown">{pairing ? `${formatCountdown(remaining)} 뒤 만료` : ' '}</span>}
          <Button size="sm" variant={expired ? 'primary' : 'ghost'} icon="refresh" onClick={() => void issue()}>새 코드</Button>
        </div>
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
      </div>
    </div>
  );
}

export function PairingStep({ finish, finishing }: StepProps & { finish: () => void; finishing: boolean }) {
  return (
    <div className="step-body">
      <h1>모바일 앱을 연결해요</h1>
      <p className="muted">폰에 Tarry 앱을 설치하고 같은 계정으로 로그인한 뒤, 이 QR 코드를 스캔해 주세요.</p>
      <PairingPanel />
      <ol className="how-to small muted">
        <li>모바일 앱에서 <strong>로그인</strong></li>
        <li><strong>기기 연동</strong>에서 QR 스캔 또는 코드 입력</li>
        <li>연동이 끝나면 같은 대화와 할 일을 어디서든 볼 수 있어요</li>
      </ol>
      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" loading={finishing} onClick={finish}>설정 마치기</Button>
      </div>
    </div>
  );
}
