import type { Bookmark, CalendarEvent, Device, FileTransfer, Reminder, Todo } from '@tarry/shared';
import { createMemoryProvider, type TarryDataProvider } from '../src/index.js';

const HOUR = 3600_000;
const now = Date.now();
const iso = (ms: number) => new Date(now + ms).toISOString();
const U = '00000000-0000-4000-8000-000000000000';
const meta = { user_id: U, created_at: iso(-48 * HOUR), updated_at: iso(-48 * HOUR) };

const todos: Todo[] = [
  { ...meta, id: 'todo-1', category_id: 'cat-work', title: '주간 보고서 제출', due_at: iso(5 * HOUR), done: false, done_at: null },
  { ...meta, id: 'todo-2', category_id: 'cat-life', title: '우체국 택배 찾기', due_at: iso(-20 * HOUR), done: false, done_at: null },
  { ...meta, id: 'todo-3', category_id: 'cat-study', title: '영어 단어 30개', due_at: iso(30 * HOUR), done: false, done_at: null },
  { ...meta, id: 'todo-4', category_id: 'cat-work', title: '회의록 정리', due_at: iso(-30 * HOUR), done: true, done_at: iso(-28 * HOUR) },
  { ...meta, id: 'todo-5', category_id: null, title: '언젠가 책장 정리', due_at: null, done: false, done_at: null },
];

const events: CalendarEvent[] = [
  { ...meta, id: 'ev-1', google_event_id: null, calendar_id: 'primary', title: '팀 주간 회의', description: null, location: '3층 회의실', all_day: false, start_at: iso(2 * HOUR), end_at: iso(3 * HOUR), synced_at: null },
  { ...meta, id: 'ev-2', google_event_id: null, calendar_id: 'primary', title: '고객사 미팅', description: null, location: '온라인', all_day: false, start_at: iso(2.5 * HOUR), end_at: iso(4 * HOUR), synced_at: null },
  { ...meta, id: 'ev-3', google_event_id: null, calendar_id: 'primary', title: '치과', description: null, location: '역삼역 근처', all_day: false, start_at: iso(27 * HOUR), end_at: iso(28 * HOUR), synced_at: null },
];

const bookmarks: Bookmark[] = [
  { ...meta, id: 'bm-1', category_id: 'bcat-1', url: 'https://example.com/articles/designing-for-agents', title: '에이전트를 위한 UI를 설계하는 법', description: null, thumbnail: null, is_read: false },
  { ...meta, id: 'bm-2', category_id: 'bcat-1', url: 'https://example.org/notes/typescript-tips', title: 'TypeScript 실전 팁 모음', description: null, thumbnail: null, is_read: false },
  { ...meta, id: 'bm-3', category_id: null, url: 'https://news.example.net/today', title: '오늘의 뉴스', description: null, thumbnail: null, is_read: true },
];

const devices: Device[] = [
  { ...meta, id: 'dev-pc', type: 'pc', name: '집 맥북', is_core: true, push_token: null, last_seen_at: iso(-10_000), memory_enabled: true, memory_status: 'ready', public_key: null, revoked_at: null, platform: 'macos' },
  { ...meta, id: 'dev-phone', type: 'mobile', name: '내 아이폰', is_core: false, push_token: null, last_seen_at: iso(-60_000), memory_enabled: false, memory_status: 'off', public_key: null, revoked_at: null, platform: 'ios' },
];

const files: FileTransfer[] = [
  { ...meta, id: 'file-1', r2_key: 'k', file_name: '여행 계획.pdf', mime_type: 'application/pdf', size: 2_400_000, uploader_device_id: 'dev-pc', target_device_ids: ['dev-phone'], acked_device_ids: [], expires_at: iso(50 * HOUR) },
];

const reminders: Reminder[] = [
  { id: 'rem-1', user_id: U, target_type: 'event', target_id: 'ev-1', offset_min: 120, is_default: true, created_at: iso(-HOUR) },
  { id: 'rem-2', user_id: U, target_type: 'event', target_id: 'ev-1', offset_min: 10, is_default: false, created_at: iso(-HOUR) },
];

export interface PlaygroundData {
  provider: TarryDataProvider;
  /** Apply a local action the way the real app would (toggle a todo, mark a bookmark read...). */
  applyLocal(name: string, context: Record<string, unknown>): void;
}

/** Live in-memory data, so the playground cards react to clicks like the real app. */
export function createPlaygroundData(): PlaygroundData {
  let state = {
    todos,
    events,
    bookmarks,
    devices,
    files,
    reminders,
    categories: [
      { ...meta, id: 'cat-work', name: '업무', sort_order: 0 },
      { ...meta, id: 'cat-life', name: '개인', sort_order: 1 },
      { ...meta, id: 'cat-study', name: '공부', sort_order: 2 },
    ],
    bookmarkCategories: [{ ...meta, id: 'bcat-1', name: '읽을거리' }],
    engineStatus: {
      coreOnline: true,
      engines: [
        { id: 'claude-code' as const, available: true },
        { id: 'codex' as const, available: true },
        { id: 'ollama' as const, available: false },
      ],
    },
  };
  const base = createMemoryProvider(state);
  const update = (next: Partial<typeof state>) => {
    state = { ...state, ...next };
    base.set(state);
  };
  const provider: TarryDataProvider = {
    ...base,
    setTodoDueAt: (id, dueAt) => update({ todos: state.todos.map((t) => (t.id === id ? { ...t, due_at: dueAt } : t)) }),
    addReminder: (type, id, offset) =>
      update({ reminders: [...state.reminders, { id: `rem-${Math.random().toString(36).slice(2, 7)}`, user_id: U, target_type: type, target_id: id, offset_min: offset, is_default: false, created_at: iso(0) }] }),
    removeReminder: (id) => update({ reminders: state.reminders.filter((r) => r.id !== id) }),
  };
  return {
    provider,
    applyLocal(name, ctx) {
      if (name === 'todo.toggle') {
        update({ todos: state.todos.map((t) => (t.id === ctx.todoId ? { ...t, done: !t.done, done_at: t.done ? null : iso(0) } : t)) });
      } else if (name === 'bookmark.markRead') {
        update({ bookmarks: state.bookmarks.map((b) => (b.id === ctx.bookmarkId ? { ...b, is_read: true } : b)) });
      } else if (name === 'todo.create') {
        update({
          todos: [...state.todos, { ...meta, id: `todo-${state.todos.length + 1}`, category_id: (ctx.categoryId as string) ?? null, title: String(ctx.title), due_at: (ctx.dueAt as string) ?? null, done: false, done_at: null }],
        });
      }
    },
  };
}
