/** TanStack Query keys. Every key starts with `tarry`; domains share a prefix so realtime can invalidate them at once. */
export const qk = {
  root: ['tarry'] as const,
  session: ['tarry', 'session'] as const,

  devices: ['tarry', 'devices'] as const,
  thisDevice: ['tarry', 'devices', 'this'] as const,
  deviceList: ['tarry', 'devices', 'list'] as const,

  chat: ['tarry', 'chat'] as const,
  conversations: ['tarry', 'chat', 'conversations'] as const,
  messages: (conversationId: string | null) => ['tarry', 'chat', 'messages', conversationId] as const,
  surfaces: (conversationId: string | null, messageIds: string) =>
    ['tarry', 'chat', 'surfaces', conversationId, messageIds] as const,
  surfacesRoot: ['tarry', 'chat', 'surfaces'] as const,

  jobs: ['tarry', 'jobs'] as const,
  jobsFor: (conversationId: string | null) => ['tarry', 'jobs', 'conversation', conversationId] as const,

  todos: ['tarry', 'todos'] as const,
  todoList: ['tarry', 'todos', 'list'] as const,
  todoCategories: ['tarry', 'todos', 'categories'] as const,
  todo: (id: string) => ['tarry', 'todos', 'item', id] as const,

  bookmarks: ['tarry', 'bookmarks'] as const,
  bookmarkList: ['tarry', 'bookmarks', 'list'] as const,
  bookmarkCategories: ['tarry', 'bookmarks', 'categories'] as const,
  bookmark: (id: string) => ['tarry', 'bookmarks', 'item', id] as const,

  storage: ['tarry', 'storage'] as const,
  storageFolders: ['tarry', 'storage', 'folders'] as const,
  storageFiles: ['tarry', 'storage', 'files'] as const,

  notepad: ['tarry', 'notepad'] as const,
  notepadList: ['tarry', 'notepad', 'list'] as const,
  notepadNote: (id: string) => ['tarry', 'notepad', 'item', id] as const,

  calendar: ['tarry', 'calendar'] as const,
  events: (from: string, to: string) => ['tarry', 'calendar', 'range', from, to] as const,
  event: (id: string) => ['tarry', 'calendar', 'item', id] as const,
  google: ['tarry', 'google'] as const,
  /** under qk.calendar: an event change refreshes the calendar list too */
  calendars: ['tarry', 'calendar', 'calendars'] as const,

  reminders: ['tarry', 'reminders'] as const,
  remindersFor: (type: string, id: string) => ['tarry', 'reminders', type, id] as const,
  reminderDefaults: ['tarry', 'reminders', 'defaults'] as const,

  profile: ['tarry', 'profile'] as const,
  language: ['tarry', 'language'] as const,
  subscription: ['tarry', 'subscription'] as const,

  files: ['tarry', 'files'] as const,
  transfer: (id: string) => ['tarry', 'files', 'item', id] as const,

  memory: ['tarry', 'memory'] as const,
  pet: ['tarry', 'pet'] as const,
};

type Key = readonly unknown[];

/** Which cached domains a Postgres Changes event on `table` makes stale. */
export function invalidationKeysFor(table: string): Key[] {
  switch (table) {
    case 'messages':
    case 'conversations':
      return [qk.chat];
    case 'ui_surfaces':
      return [qk.surfacesRoot];
    case 'agent_jobs':
      return [qk.jobs];
    case 'devices':
      return [qk.devices];
    case 'todos':
    case 'todo_categories':
      return [qk.todos];
    case 'bookmarks':
    case 'bookmark_categories':
      return [qk.bookmarks];
    case 'storage_folders':
    case 'storage_files':
      return [qk.storage];
    case 'notepad_notes':
      return [qk.notepad];
    case 'calendar_events':
      return [qk.calendar];
    case 'file_transfers':
      return [qk.files];
    case 'pets':
      return [qk.pet];
    default:
      return [];
  }
}
