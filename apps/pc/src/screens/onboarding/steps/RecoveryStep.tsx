import { useCallback, useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Banner, Button, Field, Input, Spinner, Textarea, errMessage, useToast } from '../../../components/ui';
import { useNative } from '../../../data/provider';
import type { RecoveryKeyView } from '../../../native/bridge';
import type { StepProps } from '../Onboarding';

type Phase = 'show' | 'confirm' | 'restore';

export function RecoveryStep({ next }: StepProps) {
  const { t } = useTranslation();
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
      toast.show(t('recovery.copied'));
    } catch {
      toast.show(t('recovery.copyFailed'), 'danger');
    }
  }

  async function confirm() {
    if (!view) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await native.recoveryVerify([...view.challenge], answers);
      if (!ok) {
        setError(t('recovery.mismatch'));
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
      toast.show(t('recovery.restored'));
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
        <h1>{t('recovery.haveKey')}</h1>
        <p className="muted">{t('recovery.haveKeyIntro')}</p>
        <Field label={t('recovery.key')} htmlFor="restore-key" hint={t('recovery.keyHint')}>
          <Textarea id="restore-key" className="mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="ABCD EFGH IJKL ..." />
        </Field>
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
        <div className="step-actions">
          <Button variant="ghost" onClick={() => { setPhase('show'); setError(null); }}>{t('recovery.makeNew')}</Button>
          <Button variant="primary" size="lg" loading={busy} disabled={!typed.trim()} onClick={() => void restore()}>{t('recovery.restore')}</Button>
        </div>
      </div>
    );
  }

  if (phase === 'confirm' && view) {
    return (
      <div className="step-body">
        <h1>{t('recovery.confirmTitle')}</h1>
        <p className="muted">{t('recovery.confirmIntro')}</p>
        <div className="confirm-grid">
          {view.challenge.map((idx, n) => (
            <Field key={idx} label={t('recovery.groupN', { n: idx + 1 })} htmlFor={`confirm-${n}`}>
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
          <Button variant="ghost" onClick={() => { setPhase('show'); setError(null); setAnswers(['', '']); }}>{t('recovery.viewAgain')}</Button>
          <Button variant="primary" size="lg" loading={busy} disabled={answers.some((a) => a.trim().length !== 4)} onClick={() => void confirm()}>{t('recovery.confirmed')}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="step-body">
      <h1>{t('recovery.title')}</h1>
      <p className="muted"><Trans i18nKey="recovery.intro" components={{ b: <strong /> }} /></p>

      <div className="recovery-grid" aria-label={t('recovery.key')} data-testid="recovery-key">
        {view ? view.groups.map((g, i) => (
          <div key={i} className="recovery-word">
            <span className="recovery-idx">{i + 1}</span>
            <span className="mono">{g}</span>
          </div>
        )) : <div className="row muted" style={{ gridColumn: '1 / -1', padding: 24 }}><Spinner /> {t('recovery.generating')}</div>}
      </div>

      <div className="row">
        <Button size="sm" icon="copy" onClick={() => void copy()} disabled={!view}>{t('common.copy')}</Button>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => void generate()}>{t('recovery.regenerate')}</Button>
      </div>

      <Banner tone="warning" icon="alert" title={t('recovery.warnTitle')}>
        {t('recovery.warnBody')}
      </Banner>

      {error && <Banner tone="danger" icon="alert">{error}</Banner>}

      <label className="check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>{t('recovery.savedCheck')}</span>
      </label>

      <div className="step-actions">
        <Button variant="ghost" onClick={() => { setPhase('restore'); setError(null); }}>{t('recovery.haveKey')}</Button>
        <Button variant="primary" size="lg" disabled={!saved || !view} onClick={() => setPhase('confirm')}>{t('recovery.nextConfirm')}</Button>
      </div>
    </div>
  );
}
