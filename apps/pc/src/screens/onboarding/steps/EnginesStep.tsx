import { useCallback, useEffect, useState } from 'react';
import type { Engine } from '@tarry/shared';
import { Banner, Badge, Button, Spinner, errMessage } from '../../../components/ui';
import { EngineKeyField } from '../../../components/EngineKeyField';
import { useCoreStatus } from '../../../data/hooks';
import { useNative } from '../../../data/provider';
import { ENGINE_LABEL, ENGINE_NEEDS_KEY } from '../../../lib/engines';
import type { EngineInfo, MemorySnapshot } from '../../../native/bridge';
import type { StepProps } from '../Onboarding';

const MEMORY_BADGE: Record<MemorySnapshot['status'], { tone: 'success' | 'neutral' | 'warning' | 'danger'; text: string }> = {
  ready: { tone: 'success', text: '켜짐' },
  starting: { tone: 'warning', text: '시작하는 중' },
  off: { tone: 'neutral', text: '꺼짐' },
  unavailable: { tone: 'neutral', text: '사용할 수 없음' },
  error: { tone: 'danger', text: '오류' },
};

export function EnginesStep({ next }: StepProps) {
  const native = useNative();
  const core = useCoreStatus();
  const [engines, setEngines] = useState<EngineInfo[] | null>(null);
  const [selected, setSelected] = useState<Engine | null>(null);
  const [memory, setMemory] = useState<MemorySnapshot | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const detect = useCallback(async () => {
    setEngines(null);
    setError(null);
    try {
      const list = await native.detectEngines();
      setEngines(list);
      setSelected((cur) => (cur && list.find((e) => e.id === cur)?.installed ? cur : (list.find((e) => e.installed)?.id ?? null)));
    } catch (e) {
      setError(errMessage(e, 'AI 도구를 찾지 못했어요'));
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
      const snap = memory?.status === 'ready' || memory?.status === 'starting' ? await native.memoryStop() : await native.memoryStart();
      setMemory(snap);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setMemoryBusy(false);
    }
  }

  async function save() {
    const installed = (engines ?? []).filter((e) => e.installed).map((e) => e.id);
    await core.setEngines({ available: installed, defaultEngine: selected });
    await core.setMemoryEnabled(memory?.status === 'ready' || memory?.status === 'starting');
    next();
  }

  const memOn = memory?.status === 'ready' || memory?.status === 'starting';
  const memBadge = memory ? MEMORY_BADGE[memory.status] : MEMORY_BADGE.off;

  return (
    <div className="step-body">
      <h1>쓸 AI 도구를 골라요</h1>
      <p className="muted">이 PC에 설치된 도구를 자동으로 찾았어요. 기본으로 쓸 엔진을 선택해 주세요.</p>

      {error && <Banner tone="danger" icon="alert">{error}</Banner>}

      <div className="engine-list" role="radiogroup" aria-label="기본 엔진">
        {engines === null && <div className="row muted"><Spinner /> 찾는 중이에요...</div>}
        {engines?.map((e) => (
          <div key={e.id} className={`engine-card${selected === e.id ? ' engine-selected' : ''}${e.installed ? '' : ' engine-missing'}`}>
            <label className="engine-pick">
              <input type="radio" name="engine" disabled={!e.installed} checked={selected === e.id} onChange={() => setSelected(e.id)} />
              <div className="grow">
                <div className="row">
                  <strong>{ENGINE_LABEL[e.id]}</strong>
                  {e.installed ? <Badge tone="success" icon="check">설치됨</Badge> : <Badge>찾지 못했어요</Badge>}
                  {e.id === 'ollama' && e.installed && <Badge tone={e.reachable ? 'success' : 'warning'}>{e.reachable ? '서버 실행 중' : '서버 꺼짐'}</Badge>}
                </div>
                <p className="muted small truncate">{e.installed ? [e.version, e.path].filter(Boolean).join(' · ') : '설치하면 여기에 나타나요'}</p>
              </div>
            </label>
            {e.installed && ENGINE_NEEDS_KEY[e.id] && <EngineKeyField engine={e.id} compact />}
          </div>
        ))}
      </div>
      <div><Button size="sm" variant="ghost" icon="refresh" onClick={() => void detect()}>다시 찾기</Button></div>

      <div className="memory-row">
        <div className="grow">
          <div className="row"><strong>기억 (ai-memory)</strong><Badge tone={memBadge.tone}>{memBadge.text}</Badge></div>
          <p className="muted small">{memory?.message ?? '대화에서 알게 된 취향과 작업 맥락을 이 PC에만 저장해요.'}</p>
        </div>
        <Button size="sm" loading={memoryBusy} variant={memOn ? 'secondary' : 'primary'} onClick={() => void toggleMemory()}>
          {memOn ? '끄기' : '켜기'}
        </Button>
      </div>

      {engines && !engines.some((e) => e.installed) && (
        <Banner tone="warning" icon="alert" title="설치된 AI 도구가 없어요">
          지금은 건너뛰고, 도구를 설치한 뒤 설정에서 다시 찾을 수 있어요.
        </Banner>
      )}

      <div className="step-actions">
        <span />
        <Button variant="primary" size="lg" disabled={engines === null} onClick={() => void save()}>
          {engines?.some((e) => e.installed) ? '다음' : '건너뛰기'}
        </Button>
      </div>
    </div>
  );
}
