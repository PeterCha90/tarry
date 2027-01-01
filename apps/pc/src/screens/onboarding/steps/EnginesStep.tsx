import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { t as tr } from '../../../i18n';
import type { Engine } from '@tarry/shared';
import { Banner, Badge, Button, Spinner, errMessage } from '../../../components/ui';
import { EngineKeyField } from '../../../components/EngineKeyField';
import { useCoreStatus, useDevices } from '../../../data/hooks';
import { useNative } from '../../../data/provider';
import { ENGINE_LABEL, ENGINE_NEEDS_KEY } from '../../../lib/engines';
import type { EngineInfo, MemorySnapshot } from '../../../native/bridge';
import type { StepProps } from '../Onboarding';

const MEMORY_BADGE: Record<MemorySnapshot['status'], { tone: 'success' | 'neutral' | 'warning' | 'danger'; text: 'memoryStatus.on' | 'memoryStatus.starting' | 'memoryStatus.off' | 'memoryStatus.unavailable' | 'memoryStatus.error' }> = {
  ready: { tone: 'success', text: 'memoryStatus.on' },
  starting: { tone: 'warning', text: 'memoryStatus.starting' },
  off: { tone: 'neutral', text: 'memoryStatus.off' },
  unavailable: { tone: 'neutral', text: 'memoryStatus.unavailable' },
  error: { tone: 'danger', text: 'memoryStatus.error' },
};

export function EnginesStep({ next }: StepProps) {
  const { t } = useTranslation();
  const native = useNative();
  const core = useCoreStatus();
  const [engines, setEngines] = useState<EngineInfo[] | null>(null);
  const [selected, setSelected] = useState<Engine | null>(null);
  const [memory, setMemory] = useState<MemorySnapshot | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { devices, thisDeviceId } = useDevices();
  const remembered = devices.find((d) => d.id === thisDeviceId)?.memory_enabled === true;
  const restored = useRef(false);
  const turnedOff = useRef(false);

  // turning AI off stopped ai-memory: bring back what this PC had on, once
  useEffect(() => {
    if (restored.current || !memory) return;
    restored.current = true;
    if (remembered && memory.status === 'off') void native.memoryStart().then(setMemory).catch((e) => setError(errMessage(e)));
  }, [memory, remembered, native]);

  const detect = useCallback(async () => {
    setEngines(null);
    setError(null);
    try {
      const list = await native.detectEngines();
      setEngines(list);
      setSelected((cur) => (cur && list.find((e) => e.id === cur)?.installed ? cur : (list.find((e) => e.installed)?.id ?? null)));
    } catch (e) {
      setError(errMessage(e, tr('onboarding.engines.detectFailed')));
      setEngines([]);
    }
  }, [native]);

  useEffect(() => {
    void detect();
    void native.memoryStatus().then(setMemory);
    let off: (() => void) | undefined;
    let alive = true;
    void native.onMemoryEvent(setMemory).then((u) => (alive ? (off = u) : u()));
    return () => {
      alive = false;
      off?.();
    };
  }, [detect, native]);

  async function toggleMemory() {
    setMemoryBusy(true);
    try {
      const on = memory?.status === 'ready' || memory?.status === 'starting';
      turnedOff.current = on;
      const snap = on ? await native.memoryStop() : await native.memoryStart();
      setMemory(snap);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setMemoryBusy(false);
    }
  }

  async function save() {
    const installed = (engines ?? []).filter((e) => e.installed).map((e) => e.id);
    const on = memory?.status === 'ready' || memory?.status === 'starting';
    try {
      await core.setEngines({ available: installed, defaultEngine: selected });
      // a memory that only failed to start keeps the saved choice
      if (on || turnedOff.current) await core.setMemoryEnabled(on);
      next();
    } catch (e) {
      setError(errMessage(e));
    }
  }

  const memOn = memory?.status === 'ready' || memory?.status === 'starting';
  const memBadge = memory ? MEMORY_BADGE[memory.status] : MEMORY_BADGE.off;
  const anyInstalled = !!engines?.some((e) => e.installed);

  return (
    <div className="step-body">
      <h1>{t('onboarding.engines.title')}</h1>
      <p className="muted">{t('onboarding.engines.intro')}</p>

      {error && <Banner tone="danger" icon="alert">{error}</Banner>}

      <div className="engine-list" role="radiogroup" aria-label={t('onboarding.engines.defaultEngine')}>
        {engines === null && <div className="row muted"><Spinner /> {t('onboarding.engines.searching')}</div>}
        {engines?.map((e) => (
          <div key={e.id} className={`engine-card${selected === e.id ? ' engine-selected' : ''}${e.installed ? '' : ' engine-missing'}`}>
            <label className="engine-pick">
              <input type="radio" name="engine" disabled={!e.installed} checked={selected === e.id} onChange={() => setSelected(e.id)} />
              <div className="grow">
                <div className="row">
                  <strong>{ENGINE_LABEL[e.id]}</strong>
                  {e.installed ? <Badge tone="success" icon="check">{t('onboarding.engines.installed')}</Badge> : <Badge>{t('onboarding.engines.notFound')}</Badge>}
                </div>
                <p className="muted small truncate">{e.installed ? [e.version, e.path].filter(Boolean).join(' · ') : t('onboarding.engines.appearsHere')}</p>
              </div>
            </label>
            {e.installed && ENGINE_NEEDS_KEY[e.id] && <EngineKeyField engine={e.id} compact />}
          </div>
        ))}
      </div>
      {engines?.some((e) => e.installed && ENGINE_NEEDS_KEY[e.id]) && <p className="muted small">{t('ai.keyOptional')}</p>}
      <div><Button size="sm" variant="ghost" icon="refresh" onClick={() => void detect()}>{t('ai.recheck')}</Button></div>

      <div className="memory-row">
        <div className="grow">
          <div className="row"><strong>{t('onboarding.engines.memory')}</strong><Badge tone={memBadge.tone}>{t(memBadge.text)}</Badge></div>
          <p className="muted small">{memory?.message ?? t('onboarding.engines.memoryHint')}</p>
        </div>
        <Button size="sm" loading={memoryBusy} variant={memOn ? 'secondary' : 'primary'} onClick={() => void toggleMemory()}>
          {memOn ? t('common.turnOff') : t('common.turnOn')}
        </Button>
      </div>

      {engines && !anyInstalled && (
        <Banner tone="warning" icon="alert" title={t('onboarding.engines.noneTitle')}>
          {t('ai.installHint')}
        </Banner>
      )}

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" disabled={!anyInstalled} onClick={() => void save()}>
          {t('common.next')}
        </Button>
      </div>
    </div>
  );
}
