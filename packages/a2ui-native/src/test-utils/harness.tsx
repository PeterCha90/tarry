import { render } from '@testing-library/react-native';
import { SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import type { Bookmark, CalendarEvent, FileTransfer, Reminder, Todo } from '@tarry/shared';
import { A2uiSurface } from '../A2uiSurface.js';
import type { ActionContext, ActionHandler, TarryDataProvider } from '../types.js';
import type { Action } from '@tarry/a2ui';

export const SURFACE = 's1';
const V = 'v0.9.1' as const;

type Raw = Record<string, unknown>;

/** Build a store with one surface. The component with id `root` is the entry point. */
export function makeStore(components: Raw[], data?: unknown): SurfaceStore {
  const store = new SurfaceStore();
  const messages: unknown[] = [
    { version: V, createSurface: { surfaceId: SURFACE, catalogId: TARRY_CATALOG_ID } },
    { version: V, updateComponents: { surfaceId: SURFACE, components } },
  ];
  if (data !== undefined) messages.push({ version: V, updateDataModel: { surfaceId: SURFACE, path: '/', value: data } });
  const res = store.process(messages);
  if (!res.ok) throw new Error(`invalid test surface: ${JSON.stringify(res.errors)}`);
  return store;
}

export interface Harness {
  store: SurfaceStore;
  calls: { action: Action; context: ActionContext }[];
  onAction: jest.Mock;
  unmount: () => Promise<void>;
  rerender: () => Promise<void>;
}

export async function renderSurface(
  components: Raw[],
  opts: {
    data?: unknown;
    provider?: TarryDataProvider;
    handler?: ActionHandler;
    colorScheme?: 'light' | 'dark';
    language?: 'ko' | 'en';
    /** Reuse an existing store (to test remounting). */
    store?: SurfaceStore;
    pickFile?: React.ComponentProps<typeof A2uiSurface>['pickFile'];
    sealSecret?: React.ComponentProps<typeof A2uiSurface>['sealSecret'];
  } = {},
): Promise<Harness> {
  const store = opts.store ?? makeStore(components, opts.data);
  const calls: Harness['calls'] = [];
  const onAction = jest.fn((action: Action, context: ActionContext) => {
    calls.push({ action, context });
    return opts.handler?.(action, context);
  });
  const element = (
    <A2uiSurface
      store={store}
      surfaceId={SURFACE}
      onAction={onAction}
      {...(opts.provider ? { dataProvider: opts.provider } : {})}
      {...(opts.colorScheme ? { colorScheme: opts.colorScheme } : {})}
      {...(opts.language ? { language: opts.language } : {})}
      {...(opts.pickFile ? { pickFile: opts.pickFile } : {})}
      {...(opts.sealSecret ? { sealSecret: opts.sealSecret } : {})}
    />
  );
  const r = await render(element);
  return { store, calls, onAction, unmount: r.unmount, rerender: () => r.rerender(element) };
}

/** Single-component surface. */
export function root(component: string, props: Raw = {}, extra: Raw[] = []): Raw[] {
  return [{ id: 'root', component, ...props }, ...extra];
}

export const text = (id: string, t: string): Raw => ({ id, component: 'Text', text: t });
export const button = (id: string, label: string, name = 'agent.send', context?: Raw): Raw => ({
  id,
  component: 'Button',
  label,
  action: { event: { name, ...(context ? { context } : {}) } },
});

// ---- entity factories -----------------------------------------------------------

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TS = '2026-12-01T00:00:00+09:00';
const base = { user_id: UUID(999), created_at: TS, updated_at: TS };

export function todo(n: number, p: Partial<Todo> = {}): Todo {
  return { id: UUID(n), category_id: null, title: `할 일 ${n}`, due_at: null, done: false, done_at: null, ...base, ...p };
}
export function event(n: number, p: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: UUID(100 + n),
    google_event_id: null,
    calendar_id: 'primary',
    title: `일정 ${n}`,
    description: null,
    location: null,
    all_day: false,
    start_at: '2026-12-05T10:00:00+09:00',
    end_at: '2026-12-05T11:00:00+09:00',
    synced_at: null,
    ...base,
    ...p,
  };
}
export function bookmark(n: number, p: Partial<Bookmark> = {}): Bookmark {
  return {
    id: UUID(200 + n),
    category_id: null,
    url: `https://example.com/${n}`,
    title: `북마크 ${n}`,
    description: null,
    thumbnail: null,
    is_read: false,
    ...base,
    ...p,
  };
}
export function reminder(n: number, targetId: string, offset: number, type: 'todo' | 'event' = 'todo'): Reminder {
  return { id: UUID(300 + n), user_id: UUID(999), target_type: type, target_id: targetId, offset_min: offset, is_default: false, created_at: TS };
}
export function fileTransfer(p: Partial<FileTransfer> = {}): FileTransfer {
  return {
    id: UUID(400),
    r2_key: 'k',
    file_name: '보고서.pdf',
    mime_type: 'application/pdf',
    size: 2_500_000,
    uploader_device_id: null,
    target_device_ids: [UUID(501), UUID(502)],
    acked_device_ids: [UUID(501)],
    expires_at: '2026-12-06T00:00:00+09:00',
    ...base,
    ...p,
  };
}

// ---- mutable in-memory provider --------------------------------------------------------

export interface MemoryProvider extends TarryDataProvider {
  state: {
    todos: Todo[];
    events: CalendarEvent[];
    bookmarks: Bookmark[];
    reminders: Reminder[];
    files: FileTransfer[];
  };
  /** Replace state and notify subscribers. */
  update(mutator: (s: MemoryProvider['state']) => void): void;
  addReminder: jest.Mock;
  removeReminder: jest.Mock;
  updateTodoDue: jest.Mock;
}

export function memoryProvider(init: Partial<MemoryProvider['state']> = {}): MemoryProvider {
  const listeners = new Set<() => void>();
  const state: MemoryProvider['state'] = { todos: [], events: [], bookmarks: [], reminders: [], files: [], ...init };
  const p: MemoryProvider = {
    state,
    update(mutator) {
      mutator(state);
      for (const l of [...listeners]) l();
    },
    getTodo: (id) => state.todos.find((x) => x.id === id) ?? null,
    getEvent: (id) => state.events.find((x) => x.id === id) ?? null,
    getBookmark: (id) => state.bookmarks.find((x) => x.id === id) ?? null,
    subscribe(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    listTodos: () => state.todos,
    listBookmarks: () => state.bookmarks,
    listEvents: () => state.events,
    getCategoryName: (_k, id) => (id === 'cat-work' ? '업무' : undefined),
    getReminders: (type, id) => state.reminders.filter((r) => r.target_type === type && r.target_id === id),
    getFileTransfer: (id) => state.files.find((f) => f.id === id) ?? null,
    getDeviceName: (id) => (id === UUID(501) ? '내 아이폰' : undefined),
    getEngineStatus: () => ({ coreOnline: true, engines: [{ id: 'claude-code', available: true }, { id: 'ollama', available: false }] }),
    getLinkPreview: () => null,
    addReminder: jest.fn(async () => {}),
    removeReminder: jest.fn(async () => {}),
    updateTodoDue: jest.fn(async () => {}),
  };
  return p;
}

export { UUID };
