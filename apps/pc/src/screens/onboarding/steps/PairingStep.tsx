import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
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
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(t('pairing.timeout'))), REQUEST_TIMEOUT_MS)),
        ]);
        if (id !== latest.current) return;
        setPairing(p);
        setRemaining(Date.parse(p.expiresAt) - now());
      } catch (e) {
        if (id === latest.current) setError(errMessage(e, t('pairing.failed')));
      }
    });
    return queue.current;
  }, [core.createPairingCode, now, t]);

  useEffect(() => {
    void issue();
  }, [issue]);

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setRemaining(Date.parse(pairing.expiresAt) - now()), 1000);
    return () => clearInterval(timer);
  }, [pairing, now]);

  const expired = !!pairing && remaining <= 0;

  return (
    <div className="pairing">
      <div className={`qr-box${expired ? ' qr-expired' : ''}`}>
        {pairing ? <QRCodeSVG value={pairing.qrPayload} size={188} marginSize={1} bgColor="#ffffff" fgColor="#2a2622" level="M" title={t('pairing.qrTitle')} /> : <Spinner size={28} />}
        {expired && <div className="qr-overlay">{t('pairing.expired')}</div>}
      </div>
      <div className="pairing-side">
        <p className="muted small">{t('pairing.orEnter')}</p>
        <div className="pairing-code" aria-label={t('pairing.code')} data-testid="pairing-code">
          {pairing ? `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}` : '--- ---'}
        </div>
        <div className="row">
          {expired ? <span className="field-error">{t('pairing.codeExpired')}</span> : <span className="muted" data-testid="pairing-countdown">{pairing ? t('pairing.expiresIn', { time: formatCountdown(remaining) }) : ' '}</span>}
          <Button size="sm" variant={expired ? 'primary' : 'ghost'} icon="refresh" onClick={() => void issue()}>{t('pairing.newCode')}</Button>
        </div>
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
      </div>
    </div>
  );
}

export function PairingStep({ finish, finishing }: StepProps & { finish: () => void; finishing: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="step-body">
      <h1>{t('pairing.title')}</h1>
      <p className="muted">{t('pairing.intro')}</p>
      <PairingPanel />
      <ol className="how-to small muted">
        <li><Trans i18nKey="pairing.how1" components={{ b: <strong /> }} /></li>
        <li><Trans i18nKey="pairing.how2" components={{ b: <strong /> }} /></li>
        <li>{t('pairing.how3')}</li>
      </ol>
      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" loading={finishing} onClick={finish}>{t('pairing.finish')}</Button>
      </div>
    </div>
  );
}
