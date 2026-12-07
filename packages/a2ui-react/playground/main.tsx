import { StrictMode, useCallback, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SurfaceStore, TARRY_CATALOG_ID, type ComponentName } from '@tarry/a2ui';
import { A2uiSurface, type ActionHandler, type ThemeSetting } from '../src/index.js';
import '../src/styles.css';
import './playground.css';
import { createPlaygroundData } from './provider.js';
import { componentSamples, groups, type Sample } from './surfaces.js';

function buildStore(id: string, sample: Sample): SurfaceStore {
  const store = new SurfaceStore();
  const result = store.process([
    { version: 'v0.9.1', createSurface: { surfaceId: id, catalogId: TARRY_CATALOG_ID } },
    { version: 'v0.9.1', updateComponents: { surfaceId: id, components: sample.components } },
    ...(sample.data !== undefined ? [{ version: 'v0.9.1', updateDataModel: { surfaceId: id, path: '/', value: sample.data } }] : []),
  ]);
  if (!result.ok) console.error(`sample ${id} is invalid`, result.errors);
  return store;
}

interface LogEntry {
  n: number;
  text: string;
}

function App() {
  const language = new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'ko';
  const [theme, setTheme] = useState<ThemeSetting>('system');
  const [log, setLog] = useState<LogEntry[]>([]);
  const data = useMemo(() => createPlaygroundData(), []);
  const stores = useMemo(() => {
    const map = new Map<ComponentName, SurfaceStore>();
    for (const name of Object.keys(componentSamples) as ComponentName[]) map.set(name, buildStore(`s-${name}`, componentSamples[name]));
    return map;
  }, []);

  const onAction: ActionHandler = useCallback(
    (action, event) => {
      if (event.classification.target === 'local') data.applyLocal(action.event.name, event.context);
      setLog((l) => [{ n: (l[0]?.n ?? 0) + 1, text: `${action.event.name} [${event.classification.target}] ${JSON.stringify(event.agentPayload?.context ?? event.context)}` }, ...l].slice(0, 6));
    },
    [data],
  );

  const resolved = theme === 'system' ? undefined : theme;
  return (
    <div className="pg" data-pg-theme={resolved}>
      <header className="pg-head">
        <h1>Tarry A2UI 렌더러 플레이그라운드</h1>
        <p>카탈로그의 모든 컴포넌트 ({stores.size}개)를 샘플 JSON으로 그립니다. 버튼을 누르면 아래 로그에 액션이 찍혀요.</p>
        <div className="pg-theme" role="group" aria-label="테마">
          {(['system', 'light', 'dark'] as const).map((t) => (
            <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>
              {t === 'system' ? '시스템' : t === 'light' ? '라이트' : '다크'}
            </button>
          ))}
        </div>
        <nav aria-label="분류" className="pg-nav">
          {groups.map((g) => (
            <a key={g.title} href={`#g-${g.title}`}>
              {g.title}
            </a>
          ))}
        </nav>
      </header>
      <main>
        {groups.map((g) => (
          <section key={g.title} id={`g-${g.title}`} className="pg-group">
            <h2>{g.title}</h2>
            <div className="pg-grid">
              {g.names.map((name) => (
                <article key={name} className={`pg-cell${['LineChart', 'AreaChart', 'BarChart', 'PieChart', 'ScatterChart', 'ComboChart', 'VegaChart', 'CalendarHeatmap', 'TimelineChart', 'Histogram', 'Table', 'Markdown'].includes(name) ? ' pg-wide' : ''}`}>
                  <h3>{name}</h3>
                  <A2uiSurface store={stores.get(name)!} surfaceId={`s-${name}`} provider={data.provider} onAction={onAction} theme={theme} language={language} />
                </article>
              ))}
            </div>
          </section>
        ))}
      </main>
      <aside className="pg-log" aria-label="액션 로그" aria-live="polite">
        <strong>액션 로그</strong>
        {log.length === 0 ? <span>아직 없어요</span> : log.map((l) => <code key={l.n}>{l.text}</code>)}
      </aside>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
