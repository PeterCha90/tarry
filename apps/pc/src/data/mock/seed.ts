import { currentLanguage } from '../../i18n';
import type {
  Bookmark,
  BookmarkCategory,
  CalendarEvent,
  GoogleCalendar,
  StorageFile,
  StorageFolder,
  Device,
  TodoCategory,
  Todo,
} from '@tarry/shared';
import type { NotepadNote } from '@tarry/client';
import type { MemoryItem } from '../ports';
import { allDayRange, ymdLocal } from '@tarry/shared';

/** Demo content follows the UI language (Korean stays the default for tests). */
const L = (ko: string, en: string): string => (currentLanguage() === 'en' ? en : ko);

export const MOCK_USER_ID = '00000000-0000-4000-8000-000000000001';
export const THIS_DEVICE_ID = '00000000-0000-4000-8000-0000000000a1';
export const MOBILE_DEVICE_ID = '00000000-0000-4000-8000-0000000000b1';

let counter = 0;
export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

const iso = (d: Date) => d.toISOString();
const addH = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

export function seedTodoCategories(now: Date): TodoCategory[] {
  const t = iso(now);
  return [
    { id: 'c1000000-0000-4000-8000-000000000001', user_id: MOCK_USER_ID, name: L('업무', 'Work'), sort_order: 0, created_at: t, updated_at: t },
    { id: 'c1000000-0000-4000-8000-000000000002', user_id: MOCK_USER_ID, name: L('집안일', 'Chores'), sort_order: 1, created_at: t, updated_at: t },
    { id: 'c1000000-0000-4000-8000-000000000003', user_id: MOCK_USER_ID, name: L('공부', 'Study'), sort_order: 2, created_at: t, updated_at: t },
  ];
}

export function seedTodos(now: Date, cats: TodoCategory[]): Todo[] {
  const t = iso(now);
  const mk = (n: number, title: string, cat: number | null, dueH: number | null, done = false): Todo => ({
    id: `d1000000-0000-4000-8000-00000000000${n}`,
    user_id: MOCK_USER_ID,
    category_id: cat === null ? null : (cats[cat]?.id ?? null),
    title,
    due_at: dueH === null ? null : iso(addH(now, dueH)),
    done,
    done_at: done ? t : null,
    created_at: iso(addH(now, -n)),
    updated_at: t,
  });
  return [
    mk(1, L('분기 보고서 초안 쓰기', 'Write the quarterly report draft'), 0, 5),
    mk(2, L('팀 회의 자료 정리', 'Prepare team meeting materials'), 0, 26),
    mk(3, L('세탁기 돌리고 건조대에 널기', 'Run the washer and hang the laundry'), 1, 2),
    mk(4, L('영어 단어 30개 외우기', 'Memorize 30 English words'), 2, 50),
    mk(5, L('치과 예약 전화하기', 'Call to book the dentist'), null, null),
    mk(6, L('지난주 회고 작성', 'Write last week\'s retrospective'), 0, -20, true),
  ];
}

export function seedBookmarkCategories(now: Date): BookmarkCategory[] {
  const t = iso(now);
  return [
    { id: 'b1000000-0000-4000-8000-000000000001', user_id: MOCK_USER_ID, name: L('개발', 'Development'), created_at: t, updated_at: t },
    { id: 'b1000000-0000-4000-8000-000000000002', user_id: MOCK_USER_ID, name: L('디자인', 'Design'), created_at: t, updated_at: t },
    { id: 'b1000000-0000-4000-8000-000000000003', user_id: MOCK_USER_ID, name: L('읽을거리', 'Reading list'), created_at: t, updated_at: t },
  ];
}

function thumb(hue: number, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 78%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 70% 64%)"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><text x="160" y="104" font-family="sans-serif" font-size="44" font-weight="700" fill="white" text-anchor="middle">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function seedBookmarks(now: Date, cats: BookmarkCategory[]): Bookmark[] {
  const mk = (n: number, url: string, title: string, description: string, cat: number | null, read: boolean, hue: number, label: string): Bookmark => ({
    id: `e1000000-0000-4000-8000-00000000000${n}`,
    user_id: MOCK_USER_ID,
    category_id: cat === null ? null : (cats[cat]?.id ?? null),
    url,
    title,
    description,
    thumbnail: thumb(hue, label),
    is_read: read,
    created_at: iso(addH(now, -n * 5)),
    updated_at: iso(now),
  });
  return [
    mk(1, 'https://react.dev/blog', L('React 블로그', 'React Blog'), L('React 팀의 최신 소식과 릴리스 노트', 'Latest news and release notes from the React team'), 0, false, 200, 'React'),
    mk(2, 'https://tauri.app', 'Tauri 2.0', L('작고 빠른 데스크톱 앱을 Rust와 웹 기술로 만들어요', 'Build small, fast desktop apps with Rust and web tech'), 0, true, 25, 'Tauri'),
    mk(3, 'https://www.figma.com/blog', L('Figma 블로그', 'Figma Blog'), L('디자인 시스템과 협업에 관한 글 모음', 'Articles on design systems and collaboration'), 1, false, 300, 'Figma'),
    mk(4, 'https://news.hada.io', 'GeekNews', L('개발과 스타트업 소식을 한국어로 정리해줘요', 'Dev and startup news, curated'), 2, false, 150, 'Geek'),
    mk(5, 'https://example.com/long-read', L('좋은 습관을 만드는 작은 방법', 'Small ways to build good habits'), L('하루 5분으로 시작하는 습관 설계', 'Designing habits, starting with 5 minutes a day'), null, false, 340, L('습관', 'Habit')),
  ];
}

export function seedEvents(now: Date): CalendarEvent[] {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const at = (dOff: number, h: number, m = 0) => {
    const d = new Date(day);
    d.setDate(d.getDate() + dOff);
    d.setHours(h, m, 0, 0);
    return d;
  };
  const t = iso(now);
  const mk = (n: number, title: string, s: Date, e: Date, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: `f1000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    user_id: MOCK_USER_ID,
    google_event_id: `g-${n}`,
    calendar_id: 'primary',
    title,
    description: null,
    location: null,
    all_day: false,
    start_at: iso(s),
    end_at: iso(e),
    synced_at: t,
    created_at: t,
    updated_at: t,
    ...extra,
  });
  return [
    mk(1, L('팀 스탠드업', 'Team standup'), at(0, 10), at(0, 10, 30), { location: L('회의실 B', 'Meeting room B') }),
    mk(2, L('치과 예약', 'Dentist appointment'), at(1, 15), at(1, 16), { location: L('강남 스마일치과', 'Smile Dental Clinic') }),
    mk(3, L('점심 약속 (지수)', 'Lunch with Jisu'), at(2, 12, 30), at(2, 14)),
    mk(4, L('제품 로드맵 리뷰', 'Product roadmap review'), at(3, 14), at(3, 15, 30), { description: L('Q1 우선순위 논의', 'Discuss Q1 priorities') }),
    // all-day rows are stored at 00:00 UTC of their date (end exclusive), like real synced rows
    mk(5, L('가족 모임', 'Family gathering'), at(5, 0), at(6, 0), { all_day: true, ...allDayRange(ymdLocal(at(5, 0))) }),
    mk(6, L('독서 모임', 'Book club'), at(-2, 19), at(-2, 21)),
    // other calendars of the account (see seedCalendars)
    mk(7, L('디자인 싱크', 'Design sync'), at(1, 11), at(1, 12), { calendar_id: 'work@group.calendar.google.com' }),
    mk(8, L('분기 계획 워크숍', 'Quarterly planning workshop'), at(4, 10), at(4, 12, 30), { calendar_id: 'work@group.calendar.google.com', location: L('본사 3층', 'HQ, 3rd floor') }),
    mk(9, L('고객사 미팅', 'Client meeting'), at(2, 16), at(2, 17), { calendar_id: 'work@group.calendar.google.com' }),
    mk(10, L('크리스마스', 'Christmas Day'), at(0, 0), at(1, 0), { calendar_id: 'ko.south_korea#holiday@group.v.calendar.google.com', all_day: true, ...allDayRange(ymdLocal(at(0, 0))) }),
    mk(11, L('신정 연휴', 'New Year holiday'), at(6, 0), at(7, 0), { calendar_id: 'ko.south_korea#holiday@group.v.calendar.google.com', all_day: true, ...allDayRange(ymdLocal(at(6, 0))) }),
  ];
}

export const WORK_CALENDAR_ID = 'work@group.calendar.google.com';
export const HOLIDAY_CALENDAR_ID = 'ko.south_korea#holiday@group.v.calendar.google.com';

export function seedCalendars(now: Date): GoogleCalendar[] {
  const t = iso(now);
  const base = { user_id: MOCK_USER_ID, last_synced_at: t, sync_error: null, selected: true, hidden: false };
  return [
    { ...base, calendar_id: 'primary', summary: 'peter@gmail.com', color: null, access_role: 'owner', is_primary: true },
    { ...base, calendar_id: WORK_CALENDAR_ID, summary: L('회사', 'Company'), color: '#7986cb', access_role: 'writer', is_primary: false },
    { ...base, calendar_id: HOLIDAY_CALENDAR_ID, summary: L('대한민국의 휴일', 'Holidays in South Korea'), color: '#0b8043', access_role: 'reader', is_primary: false },
  ];
}

export function seedDevices(now: Date, coreIsThis: boolean): Device[] {
  const t = iso(now);
  const base = { user_id: MOCK_USER_ID, push_token: null, memory_enabled: true, memory_status: 'ready', revoked_at: null, created_at: t, updated_at: t };
  return [
    { ...base, id: THIS_DEVICE_ID, type: 'pc', name: L('MacBook Pro (이 PC)', 'MacBook Pro (this PC)'), is_core: coreIsThis, last_seen_at: t, public_key: 'PUBKEY-THIS', platform: 'macos' },
    { ...base, id: MOBILE_DEVICE_ID, type: 'mobile', name: 'iPhone 16', is_core: false, last_seen_at: iso(addH(now, -3)), public_key: 'PUBKEY-IOS', platform: 'ios', memory_enabled: false, memory_status: 'off' },
    { ...base, id: '00000000-0000-4000-8000-0000000000c1', type: 'pc', name: L('사무실 Windows PC', 'Office Windows PC'), is_core: !coreIsThis, last_seen_at: iso(addH(now, -52)), public_key: 'PUBKEY-WIN', platform: 'windows', memory_enabled: false, memory_status: 'off' },
  ];
}

export function seedMemories(now: Date): MemoryItem[] {
  const mk = (n: number, title: string, content: string, project: string, trust: MemoryItem['trust'], hAgo: number, kind: MemoryItem['kind'] = 'note'): MemoryItem => ({
    id: `m-${n}`,
    title,
    content,
    project,
    kind,
    trust,
    updatedAt: iso(addH(now, -hAgo)),
  });
  return [
    mk(1, L('아침 회의는 싫어해요', 'Dislikes morning meetings'), L('사용자는 오전 10시 이전 회의를 선호하지 않는다. 일정을 잡을 때 오후를 우선 제안한다.', 'The user prefers no meetings before 10 AM. When scheduling, suggest afternoons first.'), 'tarry/assistant', 'operator_authored', 30),
    mk(2, L('응답은 간결하게', 'Keep replies concise'), L('긴 설명보다 핵심 요약을 먼저 보여주고 필요하면 더 풀어서 설명한다.', 'Show a short summary first rather than a long explanation, and elaborate only if needed.'), 'tarry/assistant', 'operator_authored', 72),
    mk(3, L('tarry 저장소 작업 메모', 'Notes on working in the tarry repo'), L('pnpm 워크스페이스. 테스트는 vitest, Rust는 cargo test. 커밋 메시지는 한글 가능.', 'pnpm workspace. Tests use vitest, Rust uses cargo test. Commit messages may be in Korean.'), 'tarry/tarry', 'tool_result', 8),
    mk(4, L('북마크 분류 습관', 'Bookmark sorting habit'), L('"React" 관련 링크는 개발 > 프론트엔드 아래에 모은다.', 'Links about "React" are grouped under Development > Frontend.'), 'tarry/assistant', 'model_generated', 120),
    mk(5, L('선호하는 엔진', 'Preferred engines'), L('코드 리뷰는 Claude Code, 빠른 질문은 Ollama를 즐겨 쓴다.', 'Uses Claude Code for code review and Ollama for quick questions.'), 'tarry/assistant', 'model_generated', 200),
    mk(6, L('내일 오전 일정 알려줘', 'What is on tomorrow morning?'), L('내일 오전에는 팀 회의가 10시에 있어요. 그 전에 자료 정리를 끝내면 좋아요.', 'You have a team meeting at 10 tomorrow morning. Finish sorting the materials before it.'), 'assistant', 'operator_authored', 2, 'conversation'),
  ];
}

const F = (n: number) => `f5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SF = (n: number) => `f6000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Demo 저장소: one branch nested three levels (여행 > 도쿄 > 영수증), two flat folders. */
export function seedStorageFolders(now: Date): StorageFolder[] {
  const mk = (n: number, parent: number | null, name: string, hAgo: number): StorageFolder => ({
    id: F(n), user_id: MOCK_USER_ID, parent_id: parent === null ? null : F(parent), name,
    created_at: iso(addH(now, -hAgo)), updated_at: iso(addH(now, -hAgo)),
  });
  return [
    mk(1, null, L('여행', 'Trips'), 240),
    mk(2, 1, L('도쿄 2026', 'Tokyo 2026'), 200),
    mk(3, 2, L('영수증', 'Receipts'), 150),
    mk(4, null, L('문서', 'Documents'), 300),
    mk(5, null, L('사진', 'Photos'), 280),
  ];
}

export function seedStorageFiles(now: Date): StorageFile[] {
  const mk = (n: number, folder: number | null, name: string, mime: string, size: number, hAgo: number): StorageFile => ({
    id: SF(n), user_id: MOCK_USER_ID, folder_id: folder === null ? null : F(folder),
    transfer_id: `f7000000-0000-4000-8000-${String(n).padStart(12, '0')}`, file_name: name, mime_type: mime, size,
    created_at: iso(addH(now, -hAgo)), updated_at: iso(addH(now, -hAgo)),
  });
  // newest first, as the server returns them
  return [
    mk(1, null, L('계약서 초안.pdf', 'Contract draft.pdf'), 'application/pdf', 482_000, 5),
    mk(2, 5, 'IMG_2041.jpg', 'image/jpeg', 2_480_000, 30),
    mk(3, 5, L('화면 캡처.png', 'Screenshot.png'), 'image/png', 912_000, 48),
    mk(4, 5, 'poster.webp', 'image/webp', 310_000, 60),
    mk(5, 2, L('항공권.pdf', 'Flight ticket.pdf'), 'application/pdf', 220_000, 100),
    mk(6, 2, L('숙소 사진.png', 'Hotel room.png'), 'image/png', 1_540_000, 110),
    mk(7, 3, L('영수증 1.jpg', 'Receipt 1.jpg'), 'image/jpeg', 640_000, 120),
    mk(8, 4, L('회의록.txt', 'Minutes.txt'), 'text/plain', 3_200, 150),
    mk(9, null, L('가계부.xlsx', 'Budget.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 58_000, 200),
  ];
}

/** Notepad notes, newest updated first: a plan with a heading, bullets and a checkbox, a list and a free-form one. */
export function seedNotepadNotes(now: Date): NotepadNote[] {
  const mk = (n: number, hAgo: number, content: string): NotepadNote => ({
    id: `a7000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    head: content.slice(0, 240),
    content,
    createdAt: iso(addH(now, -hAgo - 48)),
    updatedAt: iso(addH(now, -hAgo)),
  });
  return [
    mk(1, 2, L('# 이번 주 계획\n\n- 기획안 초안 마무리하기\n- 팀 회의 자료 준비\n- 운동 3번 가기\n\n- [ ] 월요일 아침에 치과 예약 전화', '# This week\n\n- Finish the proposal draft\n- Prepare the team meeting notes\n- Work out three times\n\n- [ ] Call the dentist on Monday morning')),
    mk(2, 26, L('# 장 볼 것\n\n- 우유\n- 달걀 한 판\n- 방울토마토\n- 현미밥 재료', '# Groceries\n\n- Milk\n- A tray of eggs\n- Cherry tomatoes\n- Brown rice')),
    mk(3, 100, L('오늘 읽은 글에서 기억하고 싶은 문장\n\n좋은 습관은 의지가 아니라 환경이 만든다.', 'A line from today\'s reading worth remembering\n\nGood habits come from the environment, not from willpower.')),
  ];
}
