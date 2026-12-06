import { useCallback, useEffect, useState } from 'react';
import type { Engine } from '@tarry/shared';
import { Badge, Banner, Button, Select, Spinner, StatusDot, Switch, errMessage, useToast } from '../../components/ui';
import { useCoreStatus, useSettings, useAuth } from '../../data/hooks';
import { useRuntimeView } from '../../data/live/LiveContext';
import { useNative } from '../../data/provider';
import { ENGINE_LABEL } from '../../lib/engines';
import type { EngineInfo, MemorySnapshot, RuntimeSnapshot } from '../../native/bridge';

const RUNTIME_LABEL: Record<RuntimeSnapshot['state'], { text: string; status: 'online' | 'offline' | 'busy' | 'error' }> = {
  revoked: { text: '해제됨', status: 'error' },
  ready: { text: '실행 중', status: 'online' },
  starting: { text: '시작하는 중', status: 'busy' },
  stopped: { text: '멈춤', status: 'offline' },
  error: { text: '오류', status: 'error' },
};

const MEMORY_LABEL: Record<MemorySnapshot['status'], string> = {
  ready: '켜짐',
  starting: '시작하는 중',
  off: '꺼짐',
  unavailable: '사용할 수 없음',
  error: '오류',
};

/** Runtime sidecar + engine + ai-memory + autostart controls for the Core PC. */
export function CoreSection() {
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
      {view?.phase === 'revoked' && <Banner tone="warning" icon="alert" title="이 PC는 Core에서 해제됐어요">다른 기기에서 Core를 강제로 해제해서 런타임이 멈췄어요. 이 PC를 다시 Core로 쓰려면 설정을 처음부터 진행해 주세요.</Banner>}
      {view?.phase === 'error' && view.error && <Banner tone="danger" icon="alert" title="런타임에 문제가 생겼어요">{view.error}</Banner>}

      <div className="setting-row">
        <div className="grow">
          <div className="row"><strong>에이전트 런타임</strong>{rt && <span className="row small"><StatusDot status={rt.status} />{rt.text}</span>}</div>
          <p className="muted small">AI 요청을 받아 엔진을 실행하는 프로그램이에요. Core PC에서만 돌아가요.</p>
        </div>
        <div className="row">
          {runtime?.running ? (
            <>
              <Button size="sm" loading={busy === 'restart'} onClick={() => void act('restart', () => native.runtimeRestart(), '런타임을 다시 시작했어요')}>다시 시작</Button>
              <Button size="sm" variant="ghost" loading={busy === 'stop'} onClick={() => void act('stop', () => native.runtimeStop(), '런타임을 멈췄어요')}>멈추기</Button>
            </>
          ) : (
            <Button size="sm" variant="primary" loading={busy === 'start'} onClick={() => void act('start', () => native.runtimeStart({ userId, engine: core.engine }), '런타임을 시작했어요')}>시작</Button>
          )}
        </div>
      </div>

      <div className="setting-row">
        <div className="grow">
          <strong>기본 엔진</strong>
          <p className="muted small">채팅에서 따로 고르지 않으면 이 엔진을 써요.</p>
        </div>
        <Select aria-label="기본 엔진" className="select-w" value={core.engine ?? ''} disabled={core.availableEngines.length === 0} onChange={(e) => void core.selectEngine(e.target.value as Engine)}>
          {core.availableEngines.length === 0 && <option value="">설치된 엔진 없음</option>}
          {core.availableEngines.map((e) => <option key={e} value={e}>{ENGINE_LABEL[e]}</option>)}
        </Select>
      </div>

      <div className="setting-col">
        <div className="row-between">
          <strong>감지된 AI 도구</strong>
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => void detect()}>다시 찾기</Button>
        </div>
        {engines === null ? <div className="row muted"><Spinner /> 찾는 중...</div> : (
          <ul className="engine-mini">
            {engines.map((e) => (
              <li key={e.id} className="row">
                <span className="grow">{ENGINE_LABEL[e.id]} <span className="muted small">{e.version ?? ''}</span></span>
                <Badge tone={e.installed ? 'success' : 'neutral'}>{e.installed ? '설치됨' : '없음'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="setting-row">
        <div className="grow">
          <div className="row"><strong>기억 (ai-memory)</strong><Badge tone={memory?.status === 'ready' ? 'success' : memory?.status === 'error' ? 'danger' : 'neutral'}>{memory ? MEMORY_LABEL[memory.status] : '확인 중'}</Badge></div>
          <p className="muted small">{memory?.message ?? '127.0.0.1에서만 열리고, 토큰으로 보호돼요.'}</p>
        </div>
        <Switch
          label="기억 켜기"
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
          <strong>로그인할 때 자동으로 시작</strong>
          <p className="muted small">PC를 켜면 Tarry가 트레이에서 조용히 시작돼요. Core가 꺼져 있지 않게 해 줘요.</p>
        </div>
        <Switch label="자동 시작" checked={settings.autoStartOnLogin} onChange={(v) => void native.setAutostart(v).then(() => settings.setAutoStart(v)).catch((e) => setError(errMessage(e)))} />
      </div>
    </div>
  );
}
