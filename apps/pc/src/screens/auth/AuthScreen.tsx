import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DOG_PRESETS } from '../../assets/dogs';
import { Icon } from '../../components/Icon';
import { Avatar, Button, Field, Input, Segmented, errMessage } from '../../components/ui';
import { useAuth } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';

type Mode = 'signIn' | 'signUp';
type Method = 'password' | 'otp';
type Provider = 'google' | 'apple';

const RESEND_SECONDS = 30;

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.71v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.61z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.81 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.96 10.71A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.17.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

function AppleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
      <path d="M16.37 1.43c0 1.14-.46 2.22-1.22 3.02-.82.86-2.16 1.52-3.25 1.43-.14-1.1.4-2.26 1.16-3.04.84-.87 2.28-1.5 3.31-1.41zM20.9 17.1c-.55 1.27-.82 1.84-1.52 2.96-.99 1.57-2.38 3.52-4.11 3.54-1.54.02-1.93-1-4.02-.99-2.09.01-2.52 1.01-4.06.99-1.73-.02-3.05-1.78-4.04-3.35C.38 16.02.09 10.9 1.8 8.27c1.21-1.87 3.13-2.96 4.93-2.96 1.83 0 2.98 1.01 4.49 1.01 1.47 0 2.36-1.01 4.47-1.01 1.6 0 3.29.87 4.5 2.38-3.95 2.17-3.31 7.81.71 9.41z" />
    </svg>
  );
}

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
  const [provider, setProvider] = useState<Provider | null>(null);
  const providerRun = useRef(0);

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

  // a newer click supersedes an older wait: only the newest run may touch the screen (the older one ends as cancelled)
  async function signInWith(p: Provider) {
    reset();
    const run = ++providerRun.current;
    setProvider(p);
    try {
      await auth.signInWithProvider(p);
    } catch (e) {
      if (run === providerRun.current) setError(errMessage(e));
    } finally {
      if (run === providerRun.current) setProvider(null);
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

          {!(mode === 'signIn' && method === 'otp' && otpSent) && (
            <>
              <div className="auth-divider" role="separator"><span>{t('auth.or')}</span></div>
              <div className="auth-oauth">
                {(['google', 'apple'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`btn btn-lg btn-oauth btn-oauth-${p}`}
                    aria-busy={provider === p || undefined}
                    onClick={() => void signInWith(p)}
                  >
                    {provider === p ? <span className="spinner" style={{ width: 16, height: 16 }} aria-hidden="true" /> : p === 'google' ? <GoogleLogo /> : <AppleLogo />}
                    {provider === p ? t('auth.continueInBrowser') : p === 'google' ? t('auth.continueGoogle') : t('auth.continueApple')}
                  </button>
                ))}
              </div>
            </>
          )}
        </form>
      </section>
    </div>
  );
}
