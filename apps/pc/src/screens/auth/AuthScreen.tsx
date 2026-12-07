import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DOG_PRESETS } from '../../assets/dogs';
import { Icon } from '../../components/Icon';
import { Avatar, Button, Field, Input, Segmented, errMessage } from '../../components/ui';
import { useAuth } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';

type Mode = 'signIn' | 'signUp';
type Method = 'password' | 'otp';

const RESEND_SECONDS = 30;

export function AuthScreen() {
  const { t } = useTranslation();
  const auth = useAuth();
  const client = useTarryClient();
  const [mode, setMode] = useState<Mode>('signIn');
  const [method, setMethod] = useState<Method>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const reset = () => {
    setError(null);
    setNotice(null);
  };

  async function run(fn: () => Promise<void>) {
    reset();
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const sendOtp = () =>
    run(async () => {
      await auth.requestOtp(email.trim());
      setOtpSent(true);
      setCooldown(RESEND_SECONDS);
      setNotice(t('auth.codeSent', { email: email.trim() }));
    });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'signUp') {
      void run(async () => {
        const r = await auth.signUp(email.trim(), password);
        if (r.needsEmailConfirmation) {
          // the confirmation mail carries a 6-digit code as well: finish sign-up right here
          setMode('signIn');
          setMethod('otp');
          setOtpSent(true);
          setCode('');
          setCooldown(RESEND_SECONDS);
          setNotice(t('auth.finishSignUp', { email: email.trim() }));
        }
      });
    } else if (method === 'password') {
      void run(() => auth.signInWithPassword(email.trim(), password));
    } else if (!otpSent) {
      void sendOtp();
    } else {
      void run(() => auth.verifyOtp(email.trim(), code.trim()));
    }
  }

  const submitLabel = mode === 'signUp' ? t('auth.signUpSubmit') : method === 'password' ? t('auth.signIn') : otpSent ? t('auth.verifyCode') : t('auth.getCode');

  return (
    <div className="auth">
      <section className="auth-hero" aria-hidden="true">
        <div className="auth-hero-dogs">
          {DOG_PRESETS.slice(0, 5).map((d, i) => (
            <Avatar key={d.id} presetId={d.id} size={i === 2 ? 96 : 68} />
          ))}
        </div>
        <h2>{t('auth.heroTitle')}</h2>
        <p>{t('auth.heroLine1')}<br />{t('auth.heroLine2')}</p>
        <ul className="auth-points">
          <li><Icon name="check" size={16} /> {t('auth.point1')}</li>
          <li><Icon name="check" size={16} /> {t('auth.point2')}</li>
          <li><Icon name="check" size={16} /> {t('auth.point3')}</li>
        </ul>
      </section>

      <section className="auth-panel">
        <form className="auth-card" onSubmit={onSubmit} noValidate>
          <div className="auth-title">
            <h1>{mode === 'signIn' ? t('auth.welcomeBack') : t('auth.getStarted')}</h1>
            <p className="muted">{mode === 'signIn' ? t('auth.signInHint') : t('auth.signUpHint')}</p>
          </div>

          <Segmented
            label={t('auth.modeLabel')}
            value={mode}
            onChange={(m) => { setMode(m); setMethod('password'); setOtpSent(false); reset(); }}
            items={[{ id: 'signIn', label: t('auth.signIn') }, { id: 'signUp', label: t('auth.signUp') }]}
          />

          <Field label={t('auth.email')} htmlFor="auth-email">
            <Input id="auth-email" type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>

          {(mode === 'signUp' || method === 'password') && (
            <Field label={t('auth.password')} htmlFor="auth-password" hint={mode === 'signUp' ? t('auth.passwordHint') : undefined}>
              <Input id="auth-password" type="password" autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
          )}

          {mode === 'signIn' && method === 'otp' && otpSent && (
            <Field label={t('auth.code')} htmlFor="auth-code" hint={client.mode === 'mock' ? t('auth.mockCodeHint') : undefined}>
              <Input id="auth-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder={t('auth.codePlaceholder')} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="otp-input" />
            </Field>
          )}

          {error && <p className="form-error" role="alert"><Icon name="alert" size={14} /> {error}</p>}
          {notice && !error && <p className="form-notice" role="status"><Icon name="check" size={14} /> {notice}</p>}

          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!email || (mode === 'signUp' || method === 'password' ? !password : otpSent && code.length !== 6)}>
            {submitLabel}
          </Button>

          {mode === 'signIn' && (
            <div className="auth-alt">
              {method === 'password' ? (
                <button type="button" className="link-btn" onClick={() => { setMethod('otp'); setOtpSent(false); reset(); }}>{t('auth.useEmailCode')}</button>
              ) : (
                <>
                  <button type="button" className="link-btn" onClick={() => { setMethod('password'); reset(); }}>{t('auth.usePassword')}</button>
                  {otpSent && (
                    <button type="button" className="link-btn" disabled={cooldown > 0 || busy} onClick={() => void sendOtp()}>
                      {cooldown > 0 ? t('auth.resendIn', { seconds: cooldown }) : t('auth.resend')}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
