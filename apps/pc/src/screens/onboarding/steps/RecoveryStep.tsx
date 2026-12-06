import { useCallback, useEffect, useState } from 'react';
import { Banner, Button, Field, Input, Spinner, Textarea, errMessage, useToast } from '../../../components/ui';
import { useNative } from '../../../data/provider';
import type { RecoveryKeyView } from '../../../native/bridge';
import type { StepProps } from '../Onboarding';

type Phase = 'show' | 'confirm' | 'restore';

export function RecoveryStep({ next }: StepProps) {
  const native = useNative();
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>('show');
  const [view, setView] = useState<RecoveryKeyView | null>(null);
  const [saved, setSaved] = useState(false);
  const [answers, setAnswers] = useState<[string, string]>(['', '']);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(async () => {
    setError(null);
    setSaved(false);
    setView(null);
    try {
      setView(await native.recoveryGenerate());
    } catch (e) {
      setError(errMessage(e));
    }
  }, [native]);

  useEffect(() => {
    // StrictMode mounts twice: only the last generated key is kept (calls are ordered).
    let cancelled = false;
    native
      .recoveryGenerate()
      .then((v) => !cancelled && setView(v))
      .catch((e) => !cancelled && setError(errMessage(e)));
    // The pending key must never outlive this step.
    return () => {
      cancelled = true;
      void native.recoveryDiscard();
    };
  }, [native]);

  async function copy() {
    if (!view) return;
    try {
      await navigator.clipboard.writeText(view.groups.join(' '));
      toast.show('복구 키를 복사했어요. 안전한 곳에 붙여 넣어 보관하세요');
    } catch {
      toast.show('복사하지 못했어요. 직접 적어 두세요', 'danger');
    }
  }

  async function confirm() {
    if (!view) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await native.recoveryVerify([...view.challenge], answers);
      if (!ok) {
        setError('입력한 단어가 복구 키와 맞지 않아요. 키를 다시 확인해 주세요.');
        return;
      }
      await native.recoveryCommit();
      setView(null);
      next();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      await native.recoveryRestore(typed);
      await native.recoveryDiscard();
      toast.show('복구 키를 확인했어요. 백업을 복원할 수 있어요');
      next();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'restore') {
    return (
      <div className="step-body">
        <h1>이미 복구 키가 있어요</h1>
        <p className="muted">새 PC로 옮기는 중이라면 이전에 보관한 복구 키를 입력해 주세요. 기억 백업을 복원하는 데 쓰여요.</p>
        <Field label="복구 키" htmlFor="restore-key" hint="띄어쓰기나 줄바꿈이 있어도 괜찮아요">
          <Textarea id="restore-key" className="mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="ABCD EFGH IJKL ..." />
        </Field>
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
        <div className="step-actions">
          <Button variant="ghost" onClick={() => { setPhase('show'); setError(null); }}>새 키 만들기</Button>
          <Button variant="primary" size="lg" loading={busy} disabled={!typed.trim()} onClick={() => void restore()}>복원하기</Button>
        </div>
      </div>
    );
  }

  if (phase === 'confirm' && view) {
    return (
      <div className="step-body">
        <h1>복구 키를 잘 적어 두셨는지 확인해요</h1>
        <p className="muted">아래 두 묶음을 다시 입력해 주세요. 화면에서 키는 이 단계에서 사라져요.</p>
        <div className="confirm-grid">
          {view.challenge.map((idx, n) => (
            <Field key={idx} label={`${idx + 1}번째 묶음`} htmlFor={`confirm-${n}`}>
              <Input
                id={`confirm-${n}`}
                className="mono confirm-input"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={4}
                value={answers[n]}
                onChange={(e) => setAnswers((a) => (n === 0 ? [e.target.value.toUpperCase(), a[1]] : [a[0], e.target.value.toUpperCase()]))}
              />
            </Field>
          ))}
        </div>
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
        <div className="step-actions">
          <Button variant="ghost" onClick={() => { setPhase('show'); setError(null); setAnswers(['', '']); }}>키 다시 보기</Button>
          <Button variant="primary" size="lg" loading={busy} disabled={answers.some((a) => a.trim().length !== 4)} onClick={() => void confirm()}>확인했어요</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="step-body">
      <h1>복구 키를 보관해 주세요</h1>
      <p className="muted">기억 백업은 이 키로 암호화돼요. 서버는 내용을 읽을 수 없고, <strong>이 화면에서 딱 한 번만</strong> 보여드려요.</p>

      <div className="recovery-grid" aria-label="복구 키" data-testid="recovery-key">
        {view ? view.groups.map((g, i) => (
          <div key={i} className="recovery-word">
            <span className="recovery-idx">{i + 1}</span>
            <span className="mono">{g}</span>
          </div>
        )) : <div className="row muted" style={{ gridColumn: '1 / -1', padding: 24 }}><Spinner /> 키를 만드는 중이에요...</div>}
      </div>

      <div className="row">
        <Button size="sm" icon="copy" onClick={() => void copy()} disabled={!view}>복사</Button>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => void generate()}>다시 만들기</Button>
      </div>

      <Banner tone="warning" icon="alert" title="잃어버리면 복구할 수 없어요">
        복구 키와 Core PC를 모두 잃으면 기억은 되살릴 수 없어요. 종이에 적거나 비밀번호 관리자에 보관해 주세요.
      </Banner>

      {error && <Banner tone="danger" icon="alert">{error}</Banner>}

      <label className="check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>복구 키를 안전한 곳에 적어 두었어요</span>
      </label>

      <div className="step-actions">
        <Button variant="ghost" onClick={() => { setPhase('restore'); setError(null); }}>이미 복구 키가 있어요</Button>
        <Button variant="primary" size="lg" disabled={!saved || !view} onClick={() => setPhase('confirm')}>다음: 확인하기</Button>
      </div>
    </div>
  );
}
