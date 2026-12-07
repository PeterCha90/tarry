import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Banner, Button, Spinner, StatusDot, Switch, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useSettings, useAuth } from '../../data/hooks';
import { useRuntimeView } from '../../data/live/LiveContext';
import { useNative } from '../../data/provider';
import { ENGINE_LABEL } from '../../lib/engines';
import type { EngineInfo, MemorySnapshot, RuntimeSnapshot } from '../../native/bridge';

const RUNTIME_LABEL = {
  revoked: { text: 'runtimeState.revoked', status: 'error' },
  ready: { text: 'runtimeState.ready', status: 'online' },
  starting: { text: 'memoryStatus.starting', status: 'busy' },
  stopped: { text: 'runtimeState.stopped', status: 'offline' },
  error: { text: 'memoryStatus.error', status: 'error' },
} as const satisfies Record<RuntimeSnapshot['state'], { text: string; status: 'online' | 'offline' | 'busy' | 'error' }>;

const MEMORY_LABEL = {
  ready: 'memoryStatus.on',
  starting: 'memoryStatus.starting',
  off: 'memoryStatus.off',
  unavailable: 'memoryStatus.unavailable',
  error: 'memoryStatus.error',
} as const satisfies Record<MemorySnapshot['status'], string>;

/** Runtime sidecar + engine + ai-memory + autostart controls for the Core PC. */
export function CoreSection() {
  const { t } = useTranslation();
  const native = useNative();
  const core = useCoreStatus();
  const settings = useSettings();
  const { state } = useAuth();
  const toast = useToast();
  const [runtime, setRuntime] = useState<RuntimeSnapshot | null>(null);
  const [memory, setMemory] = useState<MemorySnapshot | null>(null);
  const [engines, setEngines] = useState<EngineInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const detect = useCallback(async () => {
    setEngines(null);
    try {
      const list = await native.detectEngines();
      setEngines(list);
      await core.setEngines({ available: list.filter((e) => e.installed).map((e) => e.id), defaultEngine: core.engine });
    } catch (e) {
      setError(errMessage(e));
      setEngines([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native]);

  useEffect(() => {
    let alive = true;
    const offs: (() => void)[] = [];
    void native.runtimeStatus().then((s) => alive && setRuntime(s));
    void native.memoryStatus().then((s) => alive && setMemory(s));
    void native.onRuntimeEvent(() => void native.runtimeStatus().then((s) => alive && setRuntime(s))).then((u) => (alive ? offs.push(u) : u()));
    void native.onMemoryEvent((s) => alive && setMemory(s)).then((u) => (alive ? offs.push(u) : u()));
    void native.autostartEnabled().then((v) => alive && void settings.setAutoStart(v));
    void detect();
    return () => {
      alive = false;
      offs.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native]);

  async function act(name: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(name);
    setError(null);
    try {
      await fn();
      setRuntime(await native.runtimeStatus());
      if (done) toast.show(done);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const view = useRuntimeView();
  const rt = view?.phase === 'revoked' ? RUNTIME_LABEL.revoked : runtime ? RUNTIME_LABEL[runtime.state] : null;
  const memOn = memory?.status === 'ready' || memory?.status === 'starting';
  const userId = state.status === 'signedIn' ? state.user.id : null;

  return (
    <div className="stack">
      {error && <Banner tone="danger" icon="alert">{error}</Banner>}
      {view?.phase === 'revoked' && <Banner tone="warning" icon="alert" title={t('onboarding.revokedTitle')}>{t('core.revokedBody')}</Banner>}
      {view?.phase === 'error' && view.error && <Banner tone="danger" icon="alert" title={t('core.runtimeProblem')}>{view.error}</Banner>}

      <div className="setting-row">
        <div className="grow">
          <div className="row"><strong>{t('core.runtime')}</strong>{rt && <span className="row small"><StatusDot status={rt.status} />{t(rt.text)}</span>}</div>
          <p className="muted small">{t('core.runtimeHint')}</p>
        </div>
        <div className="row">
          {runtime?.running ? (
            <>
              <Button size="sm" loading={busy === 'restart'} onClick={() => void act('restart', () => native.runtimeRestart(), t('core.restarted'))}>{t('core.restart')}</Button>
              <Button size="sm" variant="ghost" loading={busy === 'stop'} onClick={() => void act('stop', () => native.runtimeStop(), t('core.stopped'))}>{t('core.stop')}</Button>
            </>
          ) : (
            <Button size="sm" variant="primary" loading={busy === 'start'} onClick={() => void act('start', () => native.runtimeStart({ userId, engine: core.engine }), t('core.started'))}>{t('core.start')}</Button>
          )}
        </div>
      </div>

      <div className="setting-col">
        <div className="row-between">
          <strong>{t('core.detected')}</strong>
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => void detect()}>{t('onboarding.engines.rescan')}</Button>
        </div>
        {engines === null ? <div className="row muted"><Spinner /> {t('core.searching')}</div> : (
          <ul className="engine-mini">
            {engines.map((e) => (
              <li key={e.id} className="row">
                <span className="grow">{ENGINE_LABEL[e.id]} <span className="muted small">{e.version ?? ''}</span></span>
                <Badge tone={e.installed ? 'success' : 'neutral'}>{e.installed ? t('onboarding.engines.installed') : t('core.absent')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="setting-row">
        <div className="grow">
          <div className="row"><strong>{t('onboarding.engines.memory')}</strong><Badge tone={memory?.status === 'ready' ? 'success' : memory?.status === 'error' ? 'danger' : 'neutral'}>{memory ? t(MEMORY_LABEL[memory.status]) : t('core.checking')}</Badge></div>
          <p className="muted small">{memory?.message ?? t('core.memoryHint')}</p>
        </div>
        <Switch
          label={t('memory.enable')}
          checked={memOn}
          disabled={busy === 'memory'}
          onChange={(v) => void act('memory', async () => {
            const snap = v ? await native.memoryStart() : await native.memoryStop();
            setMemory(snap);
            await core.setMemoryEnabled(snap.status === 'ready' || snap.status === 'starting');
          })}
        />
      </div>

      <div className="setting-row">
        <div className="grow">
          <strong>{t('core.autostart')}</strong>
          <p className="muted small">{t('core.autostartHint')}</p>
        </div>
        <Switch label={t('core.autostartLabel')} checked={settings.autoStartOnLogin} onChange={(v) => void native.setAutostart(v).then(() => settings.setAutoStart(v)).catch((e) => setError(errMessage(e)))} />
      </div>
    </div>
  );
}
