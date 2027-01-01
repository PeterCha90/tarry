/**
 * In-memory adapter for every data port, so the whole app runs with no backend.
 * Also used by the jest tests. Mock-only affordances (documented in the UI in dev builds):
 *  - pairing code `123456`, email OTP / force-release code `123456`
 *  - passwords need 8+ characters
 *  - `controls.setCoreOnline(false)` simulates the PC going offline (jobs queue up)
 */
import { allDayRange, parseWebLink, type AgentCatalog, isWritableCalendar, planReminders, ymdLocal, type Conversation, type Engine, type Todo, type CalendarEvent, type GoogleCalendar, type Device, type Bookmark, type StorageFile, type StorageFolder } from '@tarry/shared';
import type {
  AuthState,
  BookmarksState,
  CalendarState,
  ChatMessage,
  CoreStatus,
  DevicesState,
  MemoryItem,
  MemoryState,
  ProfileState,
  RemindersState,
  NotepadHead,
  NotepadNote,
  NotepadState,
  Result,
  SearchHit,
  StorageState,
  SupportState,
  TarryPorts,
  TodosState,
  PlanSummary,
  WikiState,
} from './ports';
import { cleanMemo, reorderSlots, NOTEPAD_MAX_CHARS, STORAGE_FILE_NAME_MAX, STORAGE_FOLDER_NAME_MAX, STORAGE_MAX_DEPTH, storageFolderDepth } from '@tarry/client';
import { summarizePlan } from './ports';
import { createStore, uid } from './store';
import { SUPPORT_TIERS } from './supportTiers';
import { MOCK_PICTURE_URI } from './mockImage';
import { seedWiki, type MockWiki } from './mockWiki';
import { currentLanguage, t } from '@/i18n';
import { manualRank } from '@/features/todo/todoLogic';

export interface MockOptions {
  now?: () => number;
  /** Delay between streamed chunks; 0 completes replies synchronously. */
  streamDelayMs?: number;
  /** Simulated latency of jobs / network calls; 0 resolves immediately. */
  latencyMs?: number;
  coreOnline?: boolean;
  signedIn?: boolean;
  paired?: boolean;
  /** false = AI is off: the PC is an ordinary device, not the Core. Default true. */
  ai?: boolean;
  googleConnected?: boolean;
  /** false = the Google connection lacks the calendar-list permission (only 'primary' syncs). Default true. */
  canListCalendars?: boolean;
  /** Seed demo content. */
  seed?: boolean;
  /** Seed two picture messages in the chat (the simulator in mock mode); off in tests, which count the seeded messages. */
  pictures?: boolean;
  /** What the PC would publish; null = nothing published. Default: a small sample. */
  agentCatalog?: AgentCatalog | null;
}

export interface MockControls {
  setCoreOnline(online: boolean): void;
  isCoreOnline(): boolean;
  /** Turns AI on or off, as the PC app would. */
  setAiEnabled(on: boolean): void;
}

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const okVoid = (): Result => ({ ok: true, value: undefined });
const fail = (error: string): Result<never> => ({ ok: false, error });
const cancelled = (): Result<never> => ({ ok: false, error: '', cancelled: true });

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const MOCK_USER_ID = '00000000-0000-4000-8000-000000000001';
const MOCK_CODE = '123456';

/** Demo chat: words that make the mock agent "use" a tool of each kind (search / read / code / think). */
const DEMO_TOOLS: { match: RegExp; name: string; label: string }[] = [
  { match: /(검색|찾아|search|find)/i, name: 'WebSearch', label: '웹 검색' },
  { match: /(읽어|읽고|살펴|read)/i, name: 'Read', label: '파일 읽기' },
  { match: /(코드|코딩|code|script)/i, name: 'Bash', label: '명령 실행' },
];

const SAMPLE_CATALOG: AgentCatalog = {
  v: 1,
  commands: [{ name: 'mcp', description: 'Check connected MCP servers' }],
  skills: [
    { name: 'docx', description: 'Write and edit Word documents', enabled: true },
    { name: 'pdf', description: 'Read and make PDF files', enabled: true },
    { name: 'xlsx', description: 'Work with spreadsheets', enabled: false },
  ],
  mcp: [{ name: 'home-assistant', type: 'http', enabled: true }],
};

export function createMockPorts(opts: MockOptions = {}): { ports: TarryPorts; controls: MockControls } {
  const now = opts.now ?? Date.now;
  const streamDelay = opts.streamDelayMs ?? 30;
  const latency = opts.latencyMs ?? 250;
  const seed = opts.seed ?? true;
  const iso = (ms: number) => new Date(ms).toISOString();
  const wait = (ms = latency) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
  /** Like `wait`, but ends early (resolving) when the signal aborts, so a cancel does not sit out the simulated upload. */
  const waitAbortable = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || signal?.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done);
    });
  // chat sends that are still "uploading", by the id of their local bubble
  const pendingSends = new Map<string, { conversationId: string; controller: AbortController }>();

  const userId = MOCK_USER_ID;
  let coreOnline = opts.coreOnline ?? true;

  // ---- devices ---------------------------------------------------------------
  const ai = opts.ai ?? true;
  const coreDevice: Device = {
    id: uid(),
    user_id: userId,
    type: 'pc',
    name: seed ? '집 맥북 프로' : 'Core PC',
    is_core: ai,
    push_token: null,
    last_seen_at: iso(now()),
    memory_enabled: true,
    memory_status: 'ready',
    public_key: null,
    revoked_at: null,
    platform: 'macos',
    created_at: iso(now() - 30 * DAY),
    updated_at: iso(now()),
  };
  const extraPc: Device = {
    ...coreDevice,
    id: uid(),
    name: '회사 노트북',
    is_core: false,
    platform: 'windows',
    memory_enabled: false,
    memory_status: 'off',
    created_at: iso(now() - 9 * DAY),
  };
  const mobileSelf: Device = {
    ...coreDevice,
    id: uid(),
    type: 'mobile',
    name: '내 iPhone',
    is_core: false,
    platform: 'ios',
    memory_enabled: false,
    memory_status: 'off',
    created_at: iso(now() - 2 * DAY),
  };

  const paired = opts.paired ?? true;
  const devicesStore = createStore<DevicesState>({
    loading: false,
    devices: seed ? (paired ? [coreDevice, extraPc, mobileSelf] : [coreDevice, extraPc]) : paired ? [coreDevice, mobileSelf] : [coreDevice],
    thisDeviceId: paired ? mobileSelf.id : null,
    registration: paired ? 'ready' : 'pending',
  });

  /** The status with a Core PC (AI on) or without one (AI off). */
  const coreStatusFor = (on: boolean): CoreStatus => ({
    online: on && coreOnline,
    hasCore: on,
    aiEnabled: on,
    coreName: on ? coreDevice.name : null,
    engine: on ? 'claude-code' : null,
    availableEngines: on ? ['claude-code', 'codex'] : [],
    queueLength: 0,
    memoryStatus: on ? 'ready' : 'unavailable',
    memoryEnabled: on,
    agentCatalog: !on ? null : opts.agentCatalog === undefined ? SAMPLE_CATALOG : opts.agentCatalog,
    lastSeenAt: on ? iso(now()) : null,
  });
  const coreStore = createStore<CoreStatus>(coreStatusFor(ai));

  // ---- auth ------------------------------------------------------------------
  const authStore = createStore<AuthState>(
    opts.signedIn ?? false
      ? { status: 'signedIn', session: { userId, email: 'peter@example.com' } }
      : { status: 'signedOut', session: null },
  );
  const signIn = (email: string) => authStore.set({ status: 'signedIn', session: { userId, email } });
  const emailOk = (e: string) => /^\S+@\S+\.\S+$/.test(e.trim());

  // ---- profile ---------------------------------------------------------------
  const profileStore = createStore<ProfileState>({
    loading: false,
    profile: {
      id: userId,
      email: 'peter@example.com',
      display_name: seed ? '피터' : null,
      locale: 'ko',
      created_at: iso(now() - 40 * DAY),
      updated_at: iso(now()),
    },
    agent: { user_id: userId, name: '태리', image_url: null, preset_id: 'dog-01', updated_at: iso(now()) },
  });

  // ---- reminders -------------------------------------------------------------
  const remindersStore = createStore<RemindersState>({ defaults: [120], byTarget: {} });
  const offsetsFor = (explicit: number[] | undefined) => explicit ?? remindersStore.getSnapshot().defaults;
  const planFor = (targetAt: string | null, offsets: number[], kind: 'due' | 'start'): PlanSummary | null => {
    if (!targetAt || offsets.length === 0) return null;
    return summarizePlan(planReminders({ targetAt, offsetsMin: offsets, now: now(), kind }));
  };

  // ---- todos -----------------------------------------------------------------
  const t0 = now();
  const catWork = { id: uid(), user_id: userId, name: '업무', sort_order: 0, created_at: iso(t0), updated_at: iso(t0) };
  const catLife = { id: uid(), user_id: userId, name: '개인', sort_order: 1, created_at: iso(t0), updated_at: iso(t0) };
  const catShop = { id: uid(), user_id: userId, name: '장보기', sort_order: 2, created_at: iso(t0), updated_at: iso(t0) };
  const mkTodo = (title: string, categoryId: string | null, dueAt: string | null, done = false, ageMin = 0, memo: string | null = null): Todo => ({
    id: uid(),
    user_id: userId,
    category_id: categoryId,
    title,
    due_at: dueAt,
    memo,
    done,
    done_at: done ? iso(t0 - HOUR) : null,
    // like the database default: minus the creation time, so newer tasks sit higher
    sort_order: -(t0 - ageMin * MIN),
    created_at: iso(t0 - ageMin * MIN),
    updated_at: iso(t0 - ageMin * MIN),
  });
  const todosStore = createStore<TodosState>({
    loading: false,
    categories: seed ? [catWork, catLife, catShop] : [],
    todos: seed
      ? [
          mkTodo('주간 보고서 쓰기', catWork.id, iso(t0 + 26 * HOUR), false, 300),
          mkTodo('디자인 시안 리뷰 답장', catWork.id, iso(t0 + 3 * HOUR), false, 200),
          mkTodo('치과 예약 전화하기', catLife.id, iso(t0 + 2 * DAY), false, 100),
          mkTodo('우유, 계란, 식빵 사기', catShop.id, null, false, 50),
          mkTodo('운동화 세탁', catLife.id, null, true, 400),
        ]
      : [],
  });

  // ---- bookmarks -------------------------------------------------------------
  const bmDev = { id: uid(), user_id: userId, name: '개발', created_at: iso(t0), updated_at: iso(t0) };
  const bmRead = { id: uid(), user_id: userId, name: '읽을거리', created_at: iso(t0), updated_at: iso(t0) };
  const mkBm = (url: string, title: string | null, description: string | null, categoryId: string | null, isRead = false, ageMin = 0, thumbnail: string | null = null): Bookmark => ({
    id: uid(),
    user_id: userId,
    category_id: categoryId,
    url,
    title,
    description,
    thumbnail,
    is_read: isRead,
    created_at: iso(t0 - ageMin * MIN),
    updated_at: iso(t0 - ageMin * MIN),
  });
  const bookmarksStore = createStore<BookmarksState>({
    loading: false,
    categories: seed ? [bmDev, bmRead] : [],
    bookmarks: seed
      ? [
          mkBm('https://react.dev/blog', 'React 블로그', '리액트 팀의 새 소식과 릴리스 노트', bmDev.id, false, 20, 'https://react.dev/images/og/blog.png'),
          mkBm('https://expo.dev/changelog', 'Expo Changelog', 'Expo SDK 업데이트 내역', bmDev.id, true, 700, 'https://static.expo.dev/static/changelog/og-image.png'),
          mkBm('https://developer.apple.com/design/human-interface-guidelines', 'Human Interface Guidelines', '애플이 정리한 앱 디자인 원칙', bmRead.id, false, 1500, 'https://developer.apple.com/tutorials/developer-og.jpg'),
          mkBm('https://github.com', null, null, null, false, 5, 'https://images.ctfassets.net/8aevphvgewt8/76epZKB2wF998m4e4bLLXn/c505f20b00ec70b88b1be5aec42c4be4/OG_image.jpg'),
        ]
      : [],
  });

  // ---- storage (저장소) --------------------------------------------------------
  const mkFolder = (name: string, parentId: string | null, ageMin = 0): StorageFolder => ({ id: uid(), user_id: userId, parent_id: parentId, name, created_at: iso(t0 - ageMin * MIN), updated_at: iso(t0 - ageMin * MIN) });
  const mkFile = (name: string, mimeType: string, size: number, folderId: string | null, ageMin = 0): StorageFile => ({ id: uid(), user_id: userId, folder_id: folderId, transfer_id: uid(), file_name: name, mime_type: mimeType, size, created_at: iso(t0 - ageMin * MIN), updated_at: iso(t0 - ageMin * MIN) });
  const stTravel = mkFolder('여행', null, 3000);
  const stDocs = mkFolder('문서', null, 2900);
  const stReceipts = mkFolder('영수증', stDocs.id, 2800);
  const stYear = mkFolder('2026', stReceipts.id, 2700);
  /** Takes one file out of its message; a message left with no text and no files goes too. */
  const dropAttachment = (messageId: string, attachmentId: string): Result => {
    let found = false;
    for (const store of messageStores.values()) {
      if (!store.getSnapshot().some((m) => m.id === messageId)) continue;
      found = true;
      store.update((l) =>
        l.flatMap((m) => {
          if (m.id !== messageId) return [m];
          const attachments = m.attachments.filter((a) => a.id !== attachmentId);
          return attachments.length === 0 && !m.content.trim() ? [] : [{ ...m, attachments }];
        }),
      );
    }
    return found ? okVoid() : fail(t('errors.messageNotFound'));
  };

  const storageStore = createStore<StorageState>({
    loading: false,
    notFound: [],
    folders: seed ? [stTravel, stDocs, stReceipts, stYear] : [],
    files: seed
      ? [
          mkFile('IMG_0412.jpg', 'image/jpeg', 2_310_000, null, 30),
          mkFile('여행 일정.pdf', 'application/pdf', 480_000, null, 120),
          mkFile('제주 바다.jpg', 'image/jpeg', 3_100_000, stTravel.id, 500),
          mkFile('이력서.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 64_000, stDocs.id, 800),
          mkFile('12월 영수증.pdf', 'application/pdf', 120_000, stReceipts.id, 60),
          mkFile('카페 영수증.png', 'image/png', 410_000, stYear.id, 45),
        ]
      : [],
  });
  const folderNameError = (name: string, parentId: string | null, selfId: string | null): string | null => {
    if (name.length < 1 || name.length > STORAGE_FOLDER_NAME_MAX) return t('errors.folderNameLength');
    const taken = storageStore.getSnapshot().folders.some((f) => f.id !== selfId && f.parent_id === parentId && f.name === name);
    return taken ? t('errors.folderExists') : null;
  };
  /** The folder itself and every folder below it. */
  const folderSubtree = (rootId: string): Set<string> => {
    const all = storageStore.getSnapshot().folders;
    const ids = new Set([rootId]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of all) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
    }
    return ids;
  };

  // ---- notepad (메모장) --------------------------------------------------------
  const NOTE_HEAD_CHARS = 240;
  const notepadBodies = new Map<string, NotepadNote>();
  const toHead = (n: NotepadNote): NotepadHead => ({ id: n.id, head: n.content.slice(0, NOTE_HEAD_CHARS), createdAt: n.createdAt, updatedAt: n.updatedAt });
  const mkNote = (content: string, ageMin = 0): NotepadNote => {
    const at = iso(t0 - ageMin * MIN);
    const n: NotepadNote = { id: uid(), head: content.slice(0, NOTE_HEAD_CHARS), content, createdAt: at, updatedAt: at };
    notepadBodies.set(n.id, n);
    return n;
  };
  const notepadSeed = seed
    ? [
        mkNote('# 이번 주 장보기\n\n- 우유\n- 달걀 한 판\n- 방울토마토\n\n- [ ] 세탁 세제도 확인하기', 40),
        mkNote('# 제주 여행 준비\n\n- 항공권 예약\n- 렌터카 알아보기\n\n- [x] 숙소 정하기\n- [ ] 맛집 목록 정리', 600),
        mkNote('회의 전에 물어볼 것\n\n- 일정이 밀리면 어디부터 줄일지\n- 다음 분기 우선순위', 2000),
      ]
    : [];
  const notepadStore = createStore<NotepadState>({ loading: false, notes: notepadSeed.map(toHead) });
  // updatedAt always moves forward, so "newest first" and "did it change" hold even within one millisecond
  let lastNoteStamp = 0;
  const noteStamp = () => iso((lastNoteStamp = Math.max(now(), lastNoteStamp + 1)));
  const sortNotes = (list: NotepadHead[]) => [...list].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const noteTooLong = (content: string) => [...content].length > NOTEPAD_MAX_CHARS;

  // ---- calendar --------------------------------------------------------------
  const startOfToday = new Date(t0);
  startOfToday.setHours(0, 0, 0, 0);
  const sod = startOfToday.getTime();
  const mkEvent = (title: string, startMs: number, durMin: number, location: string | null = null, allDay = false, calendarId = 'primary'): CalendarEvent => ({
    id: uid(),
    user_id: userId,
    calendar_id: calendarId,
    google_event_id: `g_${uid().slice(0, 8)}`,
    title,
    description: null,
    location,
    all_day: allDay,
    // all-day rows are stored at 00:00 UTC of their date (end exclusive), like real synced rows
    ...(allDay ? allDayRange(ymdLocal(new Date(startMs))) : { start_at: iso(startMs), end_at: iso(startMs + durMin * MIN) }),
    synced_at: iso(t0),
    created_at: iso(t0),
    updated_at: iso(t0),
  });
  const calendarStore = createStore<CalendarState>({
    loading: false,
    google: opts.googleConnected
      ? { user_id: userId, google_email: 'peter@gmail.com', calendar_id: 'primary', channel_expires_at: null, last_synced_at: null, sync_error: null, connected_at: iso(t0), updated_at: iso(t0) }
      : null,
    events: [],
    calendars: [],
    canListCalendars: opts.canListCalendars ?? true,
  });
  const mkCalendar = (calendar_id: string, summary: string, color: string | null, access_role: GoogleCalendar['access_role'], is_primary = false): GoogleCalendar => ({
    user_id: userId,
    calendar_id,
    summary,
    color,
    access_role,
    is_primary,
    selected: true,
    hidden: false,
    last_synced_at: null,
    sync_error: null,
  });
  const demoCalendars = (): GoogleCalendar[] =>
    opts.canListCalendars === false
      ? [mkCalendar('primary', 'peter@gmail.com', null, 'owner', true)]
      : [
          mkCalendar('primary', 'peter@gmail.com', null, 'owner', true),
          mkCalendar('work@group.calendar.google.com', '회사', '#7986cb', 'writer'),
          mkCalendar('ko.south_korea#holiday@group.v.calendar.google.com', '대한민국의 휴일', '#0b8043', 'reader'),
        ];
  // every event of every calendar; the store only shows those of selected calendars
  let allEvents: CalendarEvent[] = [];
  let calendars: GoogleCalendar[] = [];
  const publishCalendar = () => {
    const shown = new Set(calendars.filter((c) => c.selected).map((c) => c.calendar_id));
    // like the server: a deselected primary calendar keeps only its Tarry-only events (no google id)
    const tarryOnly = new Set(calendars.filter((c) => !c.selected && c.is_primary).map((c) => c.calendar_id));
    calendarStore.update((s) => ({
      ...s,
      calendars,
      events: allEvents.filter((e) => shown.has(e.calendar_id) || (tarryOnly.has(e.calendar_id) && e.google_event_id === null)),
    }));
  };
  const demoEvents = (): CalendarEvent[] =>
    seed
      ? [
          mkEvent('팀 스탠드업', sod + 10 * HOUR, 30, '구글 밋'),
          mkEvent('점심 약속', sod + 12.5 * HOUR, 90, '성수동'),
          mkEvent('치과', sod + DAY + 15 * HOUR, 60, '강남 치과'),
          mkEvent('제품 회의', sod + 2 * DAY + 14 * HOUR, 60),
          mkEvent('엄마 생신', sod + 4 * DAY, 24 * 60, null, true),
          ...(opts.canListCalendars === false
            ? []
            : [
                mkEvent('분기 회고', sod + DAY + 11 * HOUR, 60, '회의실 3', false, 'work@group.calendar.google.com'),
                mkEvent('팀 워크숍', sod + 3 * DAY + 10 * HOUR, 120, null, false, 'work@group.calendar.google.com'),
                mkEvent('크리스마스', sod + 5 * DAY, 24 * 60, null, true, 'ko.south_korea#holiday@group.v.calendar.google.com'),
              ]),
        ]
      : [];
  if (opts.googleConnected) {
    allEvents = demoEvents();
    calendars = demoCalendars();
    publishCalendar();
  }

  // ---- memory ----------------------------------------------------------------
  const memoryItems: MemoryItem[] = seed
    ? [
        { path: 'tarry/assistant/preferences', title: '선호하는 응답 스타일', snippet: '짧고 친근한 말투를 좋아함. 목록은 3개 이내로.', project: 'tarry/assistant', kind: 'note', updatedAt: iso(t0 - 2 * DAY) },
        { path: 'tarry/assistant/dentist', title: '치과 정보', snippet: '강남 치과, 정기검진은 6개월마다. 오후 3시 이후 선호.', project: 'tarry/assistant', kind: 'note', updatedAt: iso(t0 - 6 * DAY) },
        { path: 'tarry/tarry-app/decisions', title: 'Tarry 앱 결정사항', snippet: 'Expo + Supabase, Core PC에서만 에이전트 실행.', project: 'tarry/tarry-app', kind: 'note', updatedAt: iso(t0 - 1 * DAY) },
        { path: 'tarry/assistant/conversations/run-1', title: '내일 오전 일정 알려줘', snippet: '오전 10시 팀 회의, 오후 2시 운동 일정이 있어요.', project: 'tarry/assistant', kind: 'conversation', updatedAt: iso(t0 - 3 * HOUR) },
      ]
    : [];
  const memoryStore = createStore<MemoryState>({ status: 'idle', items: [], query: '', error: null });
  const memoryUnavailable = () => ['unavailable', 'off', 'error'].includes(coreStore.getSnapshot().memoryStatus);

  // ---- wiki ------------------------------------------------------------------
  const wiki: MockWiki = seed ? seedWiki(t0) : { nodes: [], edges: [], bodies: {} };
  const wikiStore = createStore<WikiState>({ status: 'idle', nodes: [], edges: [], stats: null, error: null });
  const wikiStats = () => {
    const topics = wiki.nodes.filter((n) => n.kind === 'topic').length;
    return { sources: wiki.nodes.length - topics, topics, pending: 0, syncing: false, lastSyncAt: iso(now()) };
  };
  const wikiPage = (id: string) => {
    const node = wiki.nodes.find((n) => n.id === id);
    if (!node) return null;
    const byId = (ids: string[]) => ids.map((x) => wiki.nodes.find((n) => n.id === x)).filter((n): n is NonNullable<typeof n> => !!n);
    return {
      ...node,
      body: wiki.bodies[id] ?? '',
      links: byId(wiki.edges.filter((e) => e.from === id).map((e) => e.to)),
      backlinks: byId(wiki.edges.filter((e) => e.to === id).map((e) => e.from)),
    };
  };

  // ---- chat ------------------------------------------------------------------
  const conv: Conversation = { id: uid(), user_id: userId, title: '새 대화', kind: 'chat', created_at: iso(t0 - HOUR), updated_at: iso(t0 - HOUR) };
  const notesConv: Conversation = { id: uid(), user_id: userId, title: '보관소', kind: 'notes', created_at: iso(t0 - HOUR), updated_at: iso(t0 - HOUR) };
  const conversationsStore = createStore<Conversation[]>([notesConv, conv]);
  const insertChat = (c: Conversation) =>
    conversationsStore.update((l) => {
      const at = l.findIndex((x) => x.kind !== 'notes');
      return at < 0 ? [...l, c] : [...l.slice(0, at), c, ...l.slice(at)];
    });
  const messageStores = new Map<string, ReturnType<typeof createStore<ChatMessage[]>>>();
  const messagesOf = (id: string) => {
    let s = messageStores.get(id);
    if (!s) {
      s = createStore<ChatMessage[]>([]);
      messageStores.set(id, s);
    }
    return s;
  };
  const mkMsg = (p: Partial<ChatMessage> & Pick<ChatMessage, 'role' | 'content'>): ChatMessage => ({
    id: uid(),
    status: 'complete',
    createdAt: iso(now()),
    engine: null,
    toolCalls: [],
    attachments: [],
    surfaceIds: [],
    delivery: 'sent',
    ...p,
  });
  if (seed) {
    const picture = (name: string): ChatMessage['attachments'][number] => ({ id: uid(), name, mimeType: 'image/png', size: 5_800, kind: 'image', uri: MOCK_PICTURE_URI, transfer: 'ready' });
    messagesOf(conv.id).set([
      mkMsg({ role: 'agent', content: '안녕하세요! 저는 태리예요. 할 일, 북마크, 일정을 편하게 맡겨 주세요.', engine: 'claude-code', createdAt: iso(t0 - HOUR) }),
      ...(opts.pictures ? [
        mkMsg({ role: 'user', content: '', createdAt: iso(t0 - 20 * 60_000), attachments: [picture('거실 사진.png')] }),
        mkMsg({ role: 'user', content: '이 느낌으로 가고 싶어', createdAt: iso(t0 - 10 * 60_000), attachments: [picture('참고 사진.png')] }),
      ] : []),
    ]);
    // 보관소 samples (design work): a text note, a file-only note with a long name, and text + file
    const file = (name: string, mimeType: string, size: number): ChatMessage['attachments'][number] => ({ id: uid(), name, mimeType, size, kind: 'file', uri: null, transfer: 'ready' });
    messagesOf(notesConv.id).set([
      mkMsg({ role: 'user', content: '내일 오전에 은행 들르기', createdAt: iso(t0 - 50 * 60_000) }),
      mkMsg({ role: 'user', content: '', createdAt: iso(t0 - 40 * 60_000), attachments: [file('3대 천사견 vs 3대 악마견 실제 반려인들이 말하는 진짜 성격 차이 정리본 최종.pdf', 'application/pdf', 2_480_000)] }),
      mkMsg({ role: 'user', content: '견적서 받아둔 거', createdAt: iso(t0 - 30 * 60_000), attachments: [file('인테리어 견적서.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 48_200)] }),
    ]);
  }

  const queuedJobs: { conversationId: string; messageId: string; text: string; engine: Engine | null }[] = [];
  const syncQueueLength = () => coreStore.update((c) => ({ ...c, queueLength: queuedJobs.length }));

  function addTodoFromChat(title: string): Todo {
    const todo = mkTodo(title, null, null, false, 0);
    todosStore.update((s) => ({ ...s, todos: [todo, ...s.todos] }));
    return todo;
  }
  function addBookmarkFromChat(url: string): Bookmark {
    const host = url.replace(/^https?:\/\//, '').split('/')[0] ?? url;
    const bm = mkBm(url, host, null, bookmarksStore.getSnapshot().categories[0]?.id ?? null, false, 0);
    bookmarksStore.update((s) => ({ ...s, bookmarks: [bm, ...s.bookmarks] }));
    return bm;
  }

  async function runJob(job: (typeof queuedJobs)[number]) {
    const store = messagesOf(job.conversationId);
    store.update((list) => list.map((m) => (m.id === job.messageId ? { ...m, delivery: 'sent' as const } : m)));
    const url = job.text.match(/https?:\/\/\S+/)?.[0];
    const todoMatch = !url && /(까지|할 일|해야)/.test(job.text);
    const toolId = uid();
    let reply: string;
    let tool: { name: string; label: string } | null = null;
    // demo only: a keyword keeps a matching tool running for a few seconds, so each avatar animation can be seen
    const demo = url || todoMatch ? null : DEMO_TOOLS.find((d) => d.match.test(job.text)) ?? null;
    if (url) {
      const bm = addBookmarkFromChat(url);
      tool = { name: 'save_bookmark', label: `북마크 저장 · ${bm.title ?? url}` };
      reply = '링크를 저장했어요. 나중에 Bookmark 탭에서 볼 수 있어요.';
    } else if (todoMatch) {
      const title = job.text.replace(/(까지|해야 해|해야해)/g, '').trim() || job.text;
      addTodoFromChat(title);
      tool = { name: 'create_todo', label: `할 일 만들기 · ${title}` };
      reply = `"${title}" 할 일에 추가했어요.`;
    } else {
      if (demo) tool = { name: demo.name, label: demo.label };
      reply = `알겠어요! "${job.text}" 에 대해 도와드릴게요. 지금은 목업 응답이라 실제 AI는 연결되지 않았어요.`;
    }
    const agentId = uid();
    const engine = job.engine ?? coreStore.getSnapshot().engine;
    store.update((list) => [
      ...list,
      mkMsg({
        id: agentId,
        role: 'agent',
        content: '',
        status: 'streaming',
        engine,
        toolCalls: tool ? [{ id: toolId, name: tool.name, label: tool.label, status: 'running' }] : [],
      }),
    ]);
    const patch = (fn: (m: ChatMessage) => ChatMessage) => store.update((list) => list.map((m) => (m.id === agentId ? fn(m) : m)));
    if (streamDelay <= 0) {
      patch((m) => ({ ...m, content: reply, status: 'complete', toolCalls: m.toolCalls.map((t) => ({ ...t, status: 'done' as const })) }));
      return;
    }
    // a tool runs briefly; a plain reply is thought over for a moment first
    await wait(streamDelay * (demo ? 110 : tool ? 6 : 40));
    patch((m) => ({ ...m, toolCalls: m.toolCalls.map((t) => ({ ...t, status: 'done' as const })) }));
    const chars = [...reply];
    for (let i = 0; i < chars.length; i += 3) {
      await wait(streamDelay);
      const part = chars.slice(0, i + 3).join('');
      patch((m) => ({ ...m, content: part }));
    }
    patch((m) => ({ ...m, status: 'complete' }));
  }

  function drainQueue() {
    if (!coreOnline) return;
    const jobs = queuedJobs.splice(0, queuedJobs.length);
    syncQueueLength();
    // FIFO, sequential.
    void jobs.reduce((p, j) => p.then(() => runJob(j)), Promise.resolve());
  }

  const supportStore = createStore<SupportState>({ status: 'idle', tiers: SUPPORT_TIERS.map((x) => ({ id: x.id, price: null })) });

  // ---- assemble ports --------------------------------------------------------
  const ports: TarryPorts = {
    auth: {
      state: authStore,
      async signInWithPassword(email, password) {
        await wait();
        if (!emailOk(email)) return fail(t('errors.emailFormat'));
        if (password.length < 8) return fail(t('errors.badCredentials'));
        signIn(email.trim());
        return okVoid();
      },
      async signUp(email, password) {
        await wait();
        if (!emailOk(email)) return fail(t('errors.emailFormat'));
        if (password.length < 8) return fail(t('auth.passwordTooShort'));
        return ok({ needsEmailConfirmation: true });
      },
      async requestEmailOtp(email) {
        await wait();
        return emailOk(email) ? okVoid() : fail(t('errors.emailFormat'));
      },
      async verifyEmailOtp(email, code) {
        await wait();
        if (code !== MOCK_CODE) return fail(t('errors.codeWrong'));
        signIn(email.trim());
        return okVoid();
      },
      async signInWithProvider(provider) {
        await wait();
        signIn(provider === 'apple' ? 'peter@icloud.example' : 'peter@example.com');
        return ok({ cancelled: false });
      },
      async handleAuthCallbackUrl(url) {
        await wait(0);
        if (!url.includes('auth/callback')) return fail(t('errors.unknownLink'));
        signIn('peter@example.com');
        return okVoid();
      },
      async signOut() {
        authStore.set({ status: 'signedOut', session: null });
      },
    },

    devices: {
      state: devicesStore,
      async ensureRegistered() {
        await wait();
        if (authStore.getSnapshot().status !== 'signedIn') return;
        devicesStore.update((s) =>
          s.thisDeviceId
            ? { ...s, registration: 'ready' }
            : { ...s, devices: [...s.devices, mobileSelf], thisDeviceId: mobileSelf.id, registration: 'ready' },
        );
      },
      async signOutDevice(deviceId) {
        await wait();
        const { devices, thisDeviceId } = devicesStore.getSnapshot();
        const target = devices.find((d) => d.id === deviceId);
        if (!target) return fail(t('errors.deviceNotFound'));
        if (target.is_core) setAiEnabled(false);
        const mine = deviceId === thisDeviceId;
        devicesStore.update((s) => ({
          ...s,
          devices: s.devices.filter((d) => d.id !== deviceId),
          ...(mine ? { thisDeviceId: null, registration: 'pending' as const } : {}),
        }));
        if (mine) authStore.set({ status: 'signedOut', session: null });
        return okVoid();
      },
      async pairWithCode(code, device) {
        await wait();
        if (code !== MOCK_CODE) return fail(t('errors.pairCodeWrong'));
        const row: Device = {
          ...mobileSelf,
          id: uid(),
          name: device.name,
          platform: device.platform,
          public_key: device.publicKey ?? 'mock-public-key',
          created_at: iso(now()),
        };
        devicesStore.update((s) => ({ ...s, devices: [...s.devices, row], thisDeviceId: row.id }));
        return ok({ deviceId: row.id });
      },
      async updatePushToken(token) {
        const id = devicesStore.getSnapshot().thisDeviceId;
        if (!id) return;
        devicesStore.update((s) => ({ ...s, devices: s.devices.map((d) => (d.id === id ? { ...d, push_token: token } : d)) }));
      },
      async revokeDevice(deviceId) {
        await wait();
        const target = devicesStore.getSnapshot().devices.find((d) => d.id === deviceId);
        if (!target) return fail(t('errors.deviceNotFound'));
        if (target.is_core) return fail(t('errors.coreCantRevoke'));
        devicesStore.update((s) => ({ ...s, devices: s.devices.filter((d) => d.id !== deviceId) }));
        return okVoid();
      },
      async requestForceReleaseCode(password) {
        await wait();
        if (password.length < 8) return fail(t('errors.passwordWrong'));
        return okVoid();
      },
      async forceReleaseCore({ emailCode }) {
        await wait();
        if (emailCode !== MOCK_CODE) return fail(t('errors.authCodeWrong'));
        devicesStore.update((s) => ({
          ...s,
          devices: s.devices.map((d) => (d.is_core ? { ...d, is_core: false, revoked_at: iso(now()) } : d)).filter((d) => !d.revoked_at),
        }));
        coreOnline = false;
        coreStore.set({ ...coreStore.getSnapshot(), online: false, hasCore: false, aiEnabled: false, coreName: null, engine: null, availableEngines: [], memoryStatus: 'unavailable', memoryEnabled: false, agentCatalog: null });
        return okVoid();
      },
    },

    core: {
      state: coreStore,
      async selectEngine(engine) {
        coreStore.update((c) => (c.availableEngines.includes(engine) ? { ...c, engine } : c));
      },
    },

    chat: {
      conversations: conversationsStore,
      messages: (id) => messagesOf(id),
      async createConversation() {
        const c: Conversation = { id: uid(), user_id: userId, title: '새 대화', kind: 'chat', created_at: iso(now()), updated_at: iso(now()) };
        insertChat(c);
        return c;
      },
      async ensureConversation() {
        const existing = conversationsStore.getSnapshot().find((c) => c.kind !== 'notes');
        if (existing) return existing;
        const c: Conversation = { id: uid(), user_id: userId, title: '새 대화', kind: 'chat', created_at: iso(now()), updated_at: iso(now()) };
        insertChat(c);
        return c;
      },
      async send({ conversationId, text, engine, attachments, replyToId }) {
        const trimmed = text.trim();
        if (!trimmed && !(attachments?.length)) return fail(t('errors.nothingToSend'));
        const toNotes = conversationsStore.getSnapshot().find((c) => c.id === conversationId)?.kind === 'notes';
        const queued = !coreOnline && !toNotes;
        if (attachments?.length && latency > 0) {
          // simulated upload: a local bubble like the real port's, until the time is up or the user cancels
          const pendingId = `local:${uid()}`;
          const controller = new AbortController();
          pendingSends.set(pendingId, { conversationId, controller });
          messagesOf(conversationId).update((l) => [
            ...l,
            mkMsg({
              id: pendingId,
              role: 'user',
              content: trimmed,
              delivery: 'sent',
              ...(replyToId ? { replyToId } : {}),
              attachments: attachments.map((a) => ({ id: `${pendingId}:${a.uri}`, name: a.name, mimeType: a.mimeType, size: a.size, kind: a.kind, uri: a.uri, transfer: 'uploading' as const })),
            }),
          ]);
          await waitAbortable(latency * 6, controller.signal);
          pendingSends.delete(pendingId);
          messagesOf(conversationId).update((l) => l.filter((m) => m.id !== pendingId));
          if (controller.signal.aborted) return cancelled();
        }
        const message = mkMsg({
          role: 'user',
          content: trimmed,
          delivery: queued ? 'queued' : 'sent',
          ...(replyToId ? { replyToId } : {}),
          attachments: (attachments ?? []).map((a) => ({
            id: uid(),
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
            kind: a.kind,
            uri: a.uri,
            transfer: 'ready' as const,
          })),
        });
        messagesOf(conversationId).update((l) => [...l, message]);
        // 보관소: only store the note, the agent never answers
        if (toNotes) {
          return ok({ messageId: message.id });
        }
        const job = { conversationId, messageId: message.id, text: trimmed, engine: engine ?? null };
        if (queued) {
          queuedJobs.push(job);
          syncQueueLength();
        } else {
          void runJob(job);
        }
        return ok({ messageId: message.id });
      },
      cancelSend(pendingMessageId) {
        pendingSends.get(pendingMessageId)?.controller.abort();
      },
      async deleteConversation(id) {
        if (conversationsStore.getSnapshot().find((c) => c.id === id)?.kind === 'notes') return fail(t('errors.notesUndeletable'));
        conversationsStore.update((l) => l.filter((c) => c.id !== id));
        messageStores.delete(id);
        return okVoid();
      },
      async search(keyword) {
        const word = keyword.trim().toLowerCase();
        if (!word) return ok([]);
        const hits: SearchHit[] = [];
        for (const [conversationId, store] of messageStores) {
          for (const m of store.getSnapshot()) {
            if (m.content.toLowerCase().includes(word)) hits.push({ messageId: m.id, conversationId, role: m.role, text: m.content, createdAt: m.createdAt });
          }
        }
        hits.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        return ok(hits.slice(0, 50));
      },
      // every message is already in memory
      async revealMessage() {
        return okVoid();
      },
      async editMessage(id, text) {
        const trimmed = text.trim();
        if (!trimmed) return fail(t('errors.enterContent'));
        let found = false;
        for (const store of messageStores.values()) {
          if (!store.getSnapshot().some((m) => m.id === id && m.role === 'user')) continue;
          found = true;
          store.update((l) => l.map((m) => (m.id === id ? { ...m, content: trimmed, editedAt: iso(now()) } : m)));
        }
        return found ? okVoid() : fail(t('errors.messageNotFound'));
      },
      async deleteMessage(id) {
        let found = false;
        for (const store of messageStores.values()) {
          if (!store.getSnapshot().some((m) => m.id === id && m.role === 'user')) continue;
          found = true;
          store.update((l) => l.filter((m) => m.id !== id));
        }
        return found ? okVoid() : fail(t('errors.messageNotFound'));
      },
      async deleteMessagesBefore(id, before) {
        const cut = Date.parse(before);
        messagesOf(id).update((l) => l.filter((m) => Date.parse(m.createdAt) >= cut));
        return okVoid();
      },
      async deleteAttachment(messageId, attachmentId) {
        return dropAttachment(messageId, attachmentId);
      },
      async hideAttachment(messageId, a, folderId = null) {
        if (!storageStore.getSnapshot().files.some((f) => f.transfer_id === a.id)) {
          const row: StorageFile = { id: uid(), user_id: userId, folder_id: folderId, transfer_id: a.id, file_name: a.name, mime_type: a.mimeType, size: a.size ?? 0, created_at: iso(now()), updated_at: iso(now()) };
          storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
        }
        return dropAttachment(messageId, a.id);
      },
    },

    todos: {
      state: todosStore,
      async createTodo(input) {
        const title = input.title.trim();
        if (!title) return fail(t('errors.enterTodo'));
        const todo = mkTodo(title, input.categoryId, input.dueAt, false, 0, cleanMemo(input.memo));
        todosStore.update((s) => ({ ...s, todos: [todo, ...s.todos] }));
        const offsets = input.dueAt ? offsetsFor(input.reminderOffsetsMin) : [];
        if (input.reminderOffsetsMin) {
          remindersStore.update((s) => ({ ...s, byTarget: { ...s.byTarget, [`todo:${todo.id}`]: input.reminderOffsetsMin! } }));
        }
        return ok({ todo, plan: planFor(input.dueAt, offsets, 'due') });
      },
      async updateTodo(id, patch) {
        const prev = todosStore.getSnapshot().todos.find((t) => t.id === id);
        if (!prev) return fail(t('errors.todoNotFound'));
        const next: Todo = {
          ...prev,
          title: patch.title !== undefined ? patch.title.trim() || prev.title : prev.title,
          category_id: patch.categoryId !== undefined ? patch.categoryId : prev.category_id,
          due_at: patch.dueAt !== undefined ? patch.dueAt : prev.due_at,
          memo: patch.memo !== undefined ? cleanMemo(patch.memo) : (prev.memo ?? null),
          updated_at: iso(now()),
        };
        todosStore.update((s) => ({ ...s, todos: s.todos.map((t) => (t.id === id ? next : t)) }));
        if (patch.reminderOffsetsMin) {
          remindersStore.update((s) => ({ ...s, byTarget: { ...s.byTarget, [`todo:${id}`]: patch.reminderOffsetsMin! } }));
        }
        const offsets = remindersStore.getSnapshot().byTarget[`todo:${id}`];
        return ok({ todo: next, plan: planFor(next.due_at, offsetsFor(offsets), 'due') });
      },
      async setDone(id, done) {
        todosStore.update((s) => ({
          ...s,
          todos: s.todos.map((t) => (t.id === id ? { ...t, done, done_at: done ? iso(now()) : null, updated_at: iso(now()) } : t)),
        }));
        return okVoid();
      },
      async deleteTodo(id) {
        todosStore.update((s) => ({ ...s, todos: s.todos.filter((t) => t.id !== id) }));
        return okVoid();
      },
      async restoreTodo(todo) {
        todosStore.update((s) => (s.todos.some((t) => t.id === todo.id) ? s : { ...s, todos: [todo, ...s.todos] }));
        return okVoid();
      },
      async createCategory(name) {
        const n = name.trim();
        if (!n) return fail(t('errors.enterCategory'));
        if (todosStore.getSnapshot().categories.some((c) => c.name === n)) return fail(t('errors.categoryExists'));
        const row = { id: uid(), user_id: userId, name: n, sort_order: todosStore.getSnapshot().categories.length, created_at: iso(now()), updated_at: iso(now()) };
        todosStore.update((s) => ({ ...s, categories: [...s.categories, row] }));
        return ok(row);
      },
      async renameCategory(id, name) {
        const n = name.trim();
        if (!n) return fail(t('errors.enterCategory'));
        todosStore.update((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? { ...c, name: n } : c)) }));
        return okVoid();
      },
      async reorderCategories(ids) {
        const at = new Map(ids.map((id, i) => [id, i]));
        todosStore.update((s) => ({
          ...s,
          categories: [...s.categories]
            .sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length))
            .map((c, i) => ({ ...c, sort_order: i })),
        }));
        return okVoid();
      },
      async reorder(ids) {
        const writes = new Map(reorderSlots(ids, new Map(todosStore.getSnapshot().todos.map((x) => [x.id, manualRank(x)]))));
        todosStore.update((s) => ({ ...s, todos: s.todos.map((x) => (writes.has(x.id) ? { ...x, sort_order: writes.get(x.id)! } : x)) }));
        return okVoid();
      },
      async deleteCategory(id) {
        todosStore.update((s) => ({
          ...s,
          categories: s.categories.filter((c) => c.id !== id),
          todos: s.todos.map((t) => (t.category_id === id ? { ...t, category_id: null } : t)),
        }));
        return okVoid();
      },
    },

    reminders: {
      state: remindersStore,
      async setDefaults(offsetsMin) {
        if (offsetsMin.length > 5) return fail(t('errors.maxReminders'));
        remindersStore.update((s) => ({ ...s, defaults: [...offsetsMin].sort((a, b) => b - a) }));
        return okVoid();
      },
      async setForTarget(type, id, offsetsMin) {
        if (offsetsMin.length > 5) return fail(t('errors.maxReminders'));
        remindersStore.update((s) => ({ ...s, byTarget: { ...s.byTarget, [`${type}:${id}`]: offsetsMin } }));
        return okVoid();
      },
    },

    bookmarks: {
      state: bookmarksStore,
      async add(url) {
        const u = parseWebLink(url);
        if (!u) return fail(t('errors.badLink'));
        await wait();
        const bm = mkBm(u, u.replace(/^https?:\/\//, '').split('/')[0] ?? u, null, null, false, 0);
        bookmarksStore.update((s) => ({ ...s, bookmarks: [bm, ...s.bookmarks] }));
        return ok(bm);
      },
      async setRead(id, isRead) {
        bookmarksStore.update((s) => ({ ...s, bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, is_read: isRead } : b)) }));
        return okVoid();
      },
      async setCategory(id, categoryId) {
        bookmarksStore.update((s) => ({ ...s, bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, category_id: categoryId } : b)) }));
        return okVoid();
      },
      async remove(id) {
        bookmarksStore.update((s) => ({ ...s, bookmarks: s.bookmarks.filter((b) => b.id !== id) }));
        return okVoid();
      },
      async createCategory(name) {
        const n = name.trim();
        if (!n) return fail(t('errors.enterCategory'));
        const row = { id: uid(), user_id: userId, name: n, created_at: iso(now()), updated_at: iso(now()) };
        bookmarksStore.update((s) => ({ ...s, categories: [...s.categories, row] }));
        return ok(row);
      },
      async renameCategory(id, name) {
        const n = name.trim();
        if (!n) return fail(t('errors.enterCategory'));
        bookmarksStore.update((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? { ...c, name: n } : c)) }));
        return okVoid();
      },
    },

    storage: {
      state: storageStore,
      async usage() {
        await wait();
        return ok({ usedBytes: storageStore.getSnapshot().files.reduce((n, f) => n + f.size, 0), quotaBytes: 1024 ** 3 });
      },
      async createFolder(name, parentId) {
        const n = name.trim();
        const bad = folderNameError(n, parentId, null);
        if (bad) return fail(bad);
        if (storageFolderDepth(storageStore.getSnapshot().folders, parentId) >= STORAGE_MAX_DEPTH) return fail(t('errors.folderTooDeep'));
        const row = mkFolder(n, parentId, 0);
        storageStore.update((s) => ({ ...s, folders: [...s.folders, row] }));
        return ok(row);
      },
      async renameFolder(id, name) {
        const folder = storageStore.getSnapshot().folders.find((f) => f.id === id);
        if (!folder) return okVoid();
        const n = name.trim();
        const bad = folderNameError(n, folder.parent_id, id);
        if (bad) return fail(bad);
        storageStore.update((s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, name: n, updated_at: iso(now()) } : f)) }));
        return okVoid();
      },
      async deleteFolder(id) {
        const gone = folderSubtree(id);
        storageStore.update((s) => ({
          ...s,
          folders: s.folders.filter((f) => !gone.has(f.id)),
          // files of the deleted subtree are kept, at the top level
          files: s.files.map((f) => (f.folder_id && gone.has(f.folder_id) ? { ...f, folder_id: null } : f)),
        }));
        return okVoid();
      },
      async upload(file, folderId, opts) {
        // a stretch long enough to reach the cancel button on the simulator
        await waitAbortable(latency * 6, opts?.signal);
        if (opts?.signal?.aborted) return cancelled();
        const row: StorageFile = { id: uid(), user_id: userId, folder_id: folderId, transfer_id: uid(), file_name: file.name, mime_type: file.mimeType, size: file.size ?? 0, created_at: iso(now()), updated_at: iso(now()) };
        storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
        return ok(row);
      },
      async addExisting(file, folderId) {
        // the real table has a unique constraint on the transfer id
        if (storageStore.getSnapshot().files.some((f) => f.transfer_id === file.transferId)) return fail(t('errors.fileAlreadyStored'));
        const n = file.name.trim();
        if (n.length < 1 || n.length > STORAGE_FILE_NAME_MAX) return fail(t('errors.fileNameLength'));
        const row: StorageFile = { id: uid(), user_id: userId, folder_id: folderId, transfer_id: file.transferId, file_name: n, mime_type: file.mimeType, size: file.size, created_at: iso(now()), updated_at: iso(now()) };
        storageStore.update((s) => ({ ...s, files: [row, ...s.files] }));
        return ok(row);
      },
      async moveFile(id, folderId) {
        storageStore.update((s) => ({ ...s, files: s.files.map((f) => (f.id === id ? { ...f, folder_id: folderId, updated_at: iso(now()) } : f)) }));
        return okVoid();
      },
      async renameFile(id, fileName) {
        const n = fileName.trim();
        if (n.length < 1 || n.length > STORAGE_FILE_NAME_MAX) return fail(t('errors.fileNameLength'));
        storageStore.update((s) => ({ ...s, files: s.files.map((f) => (f.id === id ? { ...f, file_name: n, updated_at: iso(now()) } : f)) }));
        return okVoid();
      },
      async deleteFile(id) {
        storageStore.update((s) => ({ ...s, files: s.files.filter((f) => f.id !== id) }));
        return okVoid();
      },
      async requestRestore(id) {
        // sample data has no Core PC: the request is only recorded, nothing answers it
        const row = storageStore.getSnapshot().files.find((f) => f.id === id);
        if (!row) return fail(t('errors.fileNotFound'));
        const next: StorageFile = { ...row, restore_requested_at: iso(now()) };
        storageStore.update((s) => ({ ...s, files: s.files.map((f) => (f.id === id ? next : f)) }));
        return ok(next);
      },
    },

    notepad: {
      state: notepadStore,
      async get(id) {
        const n = notepadBodies.get(id);
        return ok(n ? { ...n } : null);
      },
      async create(content = '') {
        if (noteTooLong(content)) return { ok: false, error: t('errors.noteTooLong'), reason: 'tooLong' };
        const stamp = noteStamp();
        const n: NotepadNote = { id: uid(), head: content.slice(0, NOTE_HEAD_CHARS), content, createdAt: stamp, updatedAt: stamp };
        notepadBodies.set(n.id, n);
        notepadStore.update((s) => ({ ...s, notes: sortNotes([...s.notes, toHead(n)]) }));
        return { ok: true, value: { ...n } };
      },
      async update(id, content) {
        const prev = notepadBodies.get(id);
        if (!prev) return { ok: false, error: t('errors.noteNotFound'), reason: 'gone' };
        if (noteTooLong(content)) return { ok: false, error: t('errors.noteTooLong'), reason: 'tooLong' };
        const n: NotepadNote = { ...prev, content, head: content.slice(0, NOTE_HEAD_CHARS), updatedAt: noteStamp() };
        notepadBodies.set(id, n);
        notepadStore.update((s) => ({ ...s, notes: sortNotes(s.notes.map((h) => (h.id === id ? toHead(n) : h))) }));
        return { ok: true, value: { ...n } };
      },
      async remove(id) {
        notepadBodies.delete(id);
        notepadStore.update((s) => ({ ...s, notes: s.notes.filter((h) => h.id !== id) }));
        return okVoid();
      },
    },

    calendar: {
      state: calendarStore,
      async connectGoogle() {
        await wait(latency * 2);
        allEvents = demoEvents();
        calendars = demoCalendars();
        calendarStore.set({
          loading: false,
          google: { user_id: userId, google_email: 'peter@gmail.com', calendar_id: 'primary', channel_expires_at: null, last_synced_at: null, sync_error: null, connected_at: iso(now()), updated_at: iso(now()) },
          events: [],
          calendars: [],
          canListCalendars: true,
        });
        publishCalendar();
        return okVoid();
      },
      async createEvent(input) {
        if (!input.title.trim()) return fail(t('errors.enterTitle'));
        if (Date.parse(input.endAt) < Date.parse(input.startAt)) return fail(t('errors.endBeforeStart'));
        const event: CalendarEvent = {
          id: uid(),
          user_id: userId,
          google_event_id: null,
          calendar_id: input.calendarId ?? 'primary',
          title: input.title.trim(),
          description: input.description ?? null,
          location: input.location ?? null,
          all_day: input.allDay,
          start_at: input.startAt,
          end_at: input.endAt,
          synced_at: null,
          created_at: iso(now()),
          updated_at: iso(now()),
        };
        allEvents = [...allEvents, event];
        publishCalendar();
        if (input.reminderOffsetsMin) {
          remindersStore.update((s) => ({ ...s, byTarget: { ...s.byTarget, [`event:${event.id}`]: input.reminderOffsetsMin! } }));
        }
        return ok({ event, plan: planFor(event.start_at, offsetsFor(input.reminderOffsetsMin), 'start') });
      },
      async updateEvent(id, input) {
        const prev = allEvents.find((e) => e.id === id);
        if (!prev) return fail(t('errors.eventNotFound'));
        if (!isWritableCalendar(calendars.find((c) => c.calendar_id === prev.calendar_id) ?? { access_role: 'owner' })) return fail(t('errors.readOnlyCalendar'));
        const next: CalendarEvent = {
          ...prev,
          title: input.title?.trim() || prev.title,
          description: input.description !== undefined ? input.description : prev.description,
          location: input.location !== undefined ? input.location : prev.location,
          all_day: input.allDay ?? prev.all_day,
          start_at: input.startAt ?? prev.start_at,
          end_at: input.endAt ?? prev.end_at,
          updated_at: iso(now()),
        };
        allEvents = allEvents.map((e) => (e.id === id ? next : e));
        publishCalendar();
        if (input.reminderOffsetsMin) {
          remindersStore.update((s) => ({ ...s, byTarget: { ...s.byTarget, [`event:${id}`]: input.reminderOffsetsMin! } }));
        }
        return ok({ event: next, plan: planFor(next.start_at, offsetsFor(remindersStore.getSnapshot().byTarget[`event:${id}`]), 'start') });
      },
      async deleteEvent(id) {
        allEvents = allEvents.filter((e) => e.id !== id);
        publishCalendar();
        return okVoid();
      },
      async setCalendarSelected(calendarId, selected) {
        await wait(latency);
        calendars = calendars.map((c) => (c.calendar_id === calendarId ? { ...c, selected } : c));
        publishCalendar();
        return okVoid();
      },
      async setCalendarHidden(calendarId, hidden) {
        calendars = calendars.map((c) => (c.calendar_id === calendarId ? { ...c, hidden } : c));
        publishCalendar();
        return okVoid();
      },
      async syncNow() {
        await wait(latency);
        calendars = calendars.map((c) => ({ ...c, last_synced_at: iso(now()) }));
        publishCalendar();
        return okVoid();
      },
    },

    memory: {
      state: memoryStore,
      async load(query = '') {
        const q = query.trim();
        if (!coreOnline) {
          memoryStore.set({ status: 'offline', items: [], query: q, error: null });
          return;
        }
        if (memoryUnavailable()) {
          memoryStore.set({ status: 'unavailable', items: [], query: q, error: null });
          return;
        }
        memoryStore.update((s) => ({ ...s, status: 'loading', query: q, error: null }));
        await wait();
        const items = q ? memoryItems.filter((m) => `${m.title} ${m.snippet}`.toLowerCase().includes(q.toLowerCase())) : [...memoryItems];
        memoryStore.set({ status: 'ready', items, query: q, error: null });
      },
      async remove(path) {
        if (!coreOnline) return fail(t('errors.pcOfflineNoDelete'));
        await wait();
        const idx = memoryItems.findIndex((m) => m.path === path);
        if (idx >= 0) memoryItems.splice(idx, 1);
        memoryStore.update((s) => ({ ...s, items: s.items.filter((m) => m.path !== path) }));
        return okVoid();
      },
    },

    wiki: {
      state: wikiStore,
      async load() {
        const prev = wikiStore.getSnapshot();
        if (!coreOnline) {
          wikiStore.set({ ...prev, status: 'offline', error: null });
          return;
        }
        if (!coreStore.getSnapshot().memoryEnabled) {
          wikiStore.set({ status: 'unavailable', nodes: [], edges: [], stats: null, error: null });
          return;
        }
        wikiStore.set({ ...prev, status: 'loading', error: null });
        await wait();
        wikiStore.set({ status: 'ready', nodes: [...wiki.nodes], edges: [...wiki.edges], stats: wikiStats(), error: null });
      },
      async page(id) {
        if (!coreOnline) return fail(t('memory.offlineTitle'));
        await wait();
        const page = wikiPage(id);
        return page ? ok(page) : fail(t('memory.pageError'));
      },
      async search(query) {
        if (!coreOnline) return fail(t('memory.offlineTitle'));
        await wait();
        const q = query.trim().toLowerCase();
        return ok(wiki.nodes.filter((n) => `${n.title} ${n.summary ?? ''} ${wiki.bodies[n.id] ?? ''}`.toLowerCase().includes(q)));
      },
      async forget(id) {
        if (!coreOnline) return fail(t('errors.pcOfflineNoDelete'));
        await wait();
        wiki.nodes = wiki.nodes.filter((n) => n.id !== id);
        wiki.edges = wiki.edges.filter((e) => e.from !== id && e.to !== id);
        wikiStore.update((s) => ({ ...s, nodes: [...wiki.nodes], edges: [...wiki.edges], stats: wikiStats() }));
        return okVoid();
      },
    },

    profile: {
      state: profileStore,
      async updateAgent(input) {
        if (input.name !== undefined && !input.name.trim()) return fail(t('errors.enterName'));
        profileStore.update((s) => ({
          ...s,
          agent: {
            ...s.agent,
            name: input.name !== undefined ? input.name.trim() : s.agent.name,
            preset_id: input.presetId ?? s.agent.preset_id,
            image_url: null,
            updated_at: iso(now()),
          },
        }));
        return okVoid();
      },
      async updateDisplayName(name) {
        profileStore.update((s) => (s.profile ? { ...s, profile: { ...s.profile, display_name: name.trim() || null } } : s));
        return okVoid();
      },
      async deleteAccount(password) {
        await wait();
        if (password.length < 8) return fail(t('errors.passwordWrong'));
        authStore.set({ status: 'signedOut', session: null });
        return okVoid();
      },
    },

    subscription: {
      state: createStore({
        user_id: userId,
        plan: 'pro',
        status: 'trial' as const,
        store: 'apple' as const,
        expires_at: iso(t0 + 12 * DAY),
        created_at: iso(t0 - 2 * DAY),
        updated_at: iso(t0 - 2 * DAY),
      }),
    },

    support: {
      state: supportStore,
      async load() {
        if (supportStore.getSnapshot().status === 'ready') return;
        supportStore.set({ ...supportStore.getSnapshot(), status: 'loading' });
        await wait();
        supportStore.set({ status: 'ready', tiers: SUPPORT_TIERS.map((x) => ({ id: x.id, price: x.fallback[currentLanguage()] })) });
      },
      async buy() {
        await wait();
        return ok({ outcome: 'purchased' as const });
      },
      async release() {
        supportStore.set({ status: 'idle', tiers: SUPPORT_TIERS.map((x) => ({ id: x.id, price: null })) });
      },
    },
  };

  /** Makes the sample PC the Core, or an ordinary device again. */
  function setAiEnabled(on: boolean) {
    devicesStore.update((s) => ({ ...s, devices: s.devices.map((d) => (d.id === coreDevice.id ? { ...d, is_core: on } : d)) }));
    coreStore.set(coreStatusFor(on));
  }

  const controls: MockControls = {
    setAiEnabled,
    isCoreOnline: () => coreOnline,
    setCoreOnline(online) {
      coreOnline = online;
      coreStore.update((c) => (c.hasCore ? { ...c, online, lastSeenAt: online ? iso(now()) : c.lastSeenAt } : c));
      if (online) drainQueue();
    },
  };
  coreStore.update((c) => ({ ...c, online: c.hasCore && coreOnline }));
  return { ports, controls };
}
