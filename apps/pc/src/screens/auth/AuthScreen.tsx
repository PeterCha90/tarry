import { useEffect, useState, type FormEvent } from 'react';
import { DOG_PRESETS } from '../../assets/dogs';
import { Icon } from '../../components/Icon';
import { Avatar, Button, Field, Input, Segmented, errMessage } from '../../components/ui';
import { useAuth } from '../../data/hooks';
import { useTarryClient } from '../../data/provider';

type Mode = 'signIn' | 'signUp';
type Method = 'password' | 'otp';

const RESEND_SECONDS = 30;

export function AuthScreen() {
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
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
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
      setNotice(`${email.trim()}로 6자리 코드를 보냈어요`);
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
          setNotice(`${email.trim()}로 보낸 메일의 6자리 코드를 입력해 가입을 마쳐 주세요`);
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

  const submitLabel = mode === 'signUp' ? '가입하기' : method === 'password' ? '로그인' : otpSent ? '코드 확인' : '인증 코드 받기';

  return (
    <div className="auth">
      <section className="auth-hero" aria-hidden="true">
        <div className="auth-hero-dogs">
          {DOG_PRESETS.slice(0, 5).map((d, i) => (
            <Avatar key={d.id} presetId={d.id} size={i === 2 ? 96 : 68} />
          ))}
        </div>
        <h2>안녕하세요, 태리예요</h2>
        <p>할 일, 북마크, 일정을 대신 챙기고<br />내 PC의 AI에게 일을 맡겨 주는 나만의 비서예요.</p>
        <ul className="auth-points">
          <li><Icon name="check" size={16} /> 모든 기기에서 같은 대화를 이어가요</li>
          <li><Icon name="check" size={16} /> 기억은 내 PC에만 저장돼요</li>
          <li><Icon name="check" size={16} /> PC가 꺼져 있어도 요청은 쌓아 둬요</li>
        </ul>
      </section>

      <section className="auth-panel">
        <form className="auth-card" onSubmit={onSubmit} noValidate>
          <div className="auth-title">
            <h1>{mode === 'signIn' ? '다시 만나서 반가워요' : '태리와 시작해요'}</h1>
            <p className="muted">{mode === 'signIn' ? '계정으로 로그인해 주세요' : '이메일로 계정을 만들어요'}</p>
          </div>

          <Segmented
            label="로그인 또는 가입"
            value={mode}
            onChange={(m) => { setMode(m); setMethod('password'); setOtpSent(false); reset(); }}
            items={[{ id: 'signIn', label: '로그인' }, { id: 'signUp', label: '회원가입' }]}
          />

          <Field label="이메일" htmlFor="auth-email">
            <Input id="auth-email" type="email" autoComplete="email" inputMode="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>

          {(mode === 'signUp' || method === 'password') && (
            <Field label="비밀번호" htmlFor="auth-password" hint={mode === 'signUp' ? '8자 이상으로 만들어 주세요' : undefined}>
              <Input id="auth-password" type="password" autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
          )}

          {mode === 'signIn' && method === 'otp' && otpSent && (
            <Field label="인증 코드" htmlFor="auth-code" hint={client.mode === 'mock' ? '미리보기 모드에서는 123456을 입력하세요' : undefined}>
              <Input id="auth-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6자리 숫자" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="otp-input" />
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
                <button type="button" className="link-btn" onClick={() => { setMethod('otp'); setOtpSent(false); reset(); }}>이메일 코드로 로그인</button>
              ) : (
                <>
                  <button type="button" className="link-btn" onClick={() => { setMethod('password'); reset(); }}>비밀번호로 로그인</button>
                  {otpSent && (
                    <button type="button" className="link-btn" disabled={cooldown > 0 || busy} onClick={() => void sendOtp()}>
                      {cooldown > 0 ? `${cooldown}초 뒤 다시 받기` : '코드 다시 받기'}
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
