import { useEffect, useState } from 'react';
import type { Engine } from '@tarry/shared';
import { useNative } from '../data/provider';
import { ENGINE_KEY_HINT } from '../lib/engines';
import { Badge, Button, Input, errMessage, useToast } from './ui';

/**
 * API key entry. The key goes straight to the OS keychain (Rust); the UI only ever learns
 * whether one is stored, never its value.
 */
export function EngineKeyField({ engine, compact = false }: { engine: Engine; compact?: boolean }) {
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
      toast.show('API 키를 안전하게 저장했어요');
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
      toast.show('API 키를 삭제했어요');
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
          aria-label={`${engine} API 키`}
          placeholder={saved ? '저장된 키가 있어요 (새로 입력하면 바꿔요)' : ENGINE_KEY_HINT[engine]}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button size="md" loading={busy} disabled={!value.trim()} onClick={() => void save()}>저장</Button>
        {saved && <Button size="md" variant="ghost" disabled={busy} onClick={() => void remove()}>삭제</Button>}
      </div>
      <div className="row small">
        {saved ? <Badge tone="success" icon="key">키체인에 저장됨</Badge> : <Badge>키 없음</Badge>}
        {error ? <span className="field-error">{error}</span> : <span className="muted">키는 이 PC의 키체인에만 저장돼요</span>}
      </div>
    </div>
  );
}
