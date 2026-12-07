import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Engine } from '@tarry/shared';
import { useNative } from '../data/provider';
import { ENGINE_KEY_HINT } from '../lib/engines';
import { Badge, Button, Input, errMessage, useToast } from './ui';

/**
 * API key entry. The key goes straight to the OS keychain (Rust); the UI only ever learns
 * whether one is stored, never its value.
 */
export function EngineKeyField({ engine, compact = false }: { engine: Engine; compact?: boolean }) {
  const { t } = useTranslation();
  const native = useNative();
  const toast = useToast();
  const [saved, setSaved] = useState<boolean | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void native.engineKeyExists(engine).then((v) => alive && setSaved(v));
    return () => {
      alive = false;
    };
  }, [native, engine]);

  /** The runtime reads the keys from the keychain at start: restart it so a change takes effect. */
  async function applyToRuntime() {
    try {
      if ((await native.runtimeStatus()).running) await native.runtimeRestart();
    } catch {
      /* the Core section in Settings shows runtime problems */
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await native.setEngineKey(engine, value);
      setValue('');
      setSaved(true);
      toast.show(t('engineKey.saved'));
      await applyToRuntime();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await native.deleteEngineKey(engine);
      setSaved(false);
      toast.show(t('engineKey.deleted'));
      await applyToRuntime();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`key-field${compact ? ' key-field-compact' : ''}`}>
      <div className="row">
        <Input
          type="password"
          autoComplete="off"
          aria-label={t('engineKey.label', { engine })}
          placeholder={saved ? t('engineKey.placeholderSaved') : ENGINE_KEY_HINT[engine]}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button size="md" loading={busy} disabled={!value.trim()} onClick={() => void save()}>{t('common.save')}</Button>
        {saved && <Button size="md" variant="ghost" disabled={busy} onClick={() => void remove()}>{t('common.delete')}</Button>}
      </div>
      <div className="row small">
        {saved ? <Badge tone="success" icon="key">{t('engineKey.inKeychain')}</Badge> : <Badge>{t('engineKey.noKey')}</Badge>}
        {error ? <span className="field-error">{error}</span> : <span className="muted">{t('engineKey.localOnly')}</span>}
      </div>
    </div>
  );
}
