import type {
  Bookmark,
  BookmarkCategory,
  CalendarEvent,
  GoogleCalendar,
  Device,
  TodoCategory,
  Todo,
} from '@tarry/shared';
import type { MemoryItem } from '../ports';
import { allDayRange, ymdLocal } from '@tarry/shared';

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
    { id: 'c1000000-0000-4000-8000-000000000001', user_id: MOCK_USER_ID, name: '업무', sort_order: 0, created_at: t, updated_at: t },
    { id: 'c1000000-0000-4000-8000-000000000002', user_id: MOCK_USER_ID, name: '집안일', sort_order: 1, created_at: t, updated_at: t },
    { id: 'c1000000-0000-4000-8000-000000000003', user_id: MOCK_USER_ID, name: '공부', sort_order: 2, created_at: t, updated_at: t },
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
    mk(1, '분기 보고서 초안 쓰기', 0, 5),
    mk(2, '팀 회의 자료 정리', 0, 26),
    mk(3, '세탁기 돌리고 건조대에 널기', 1, 2),
    mk(4, '영어 단어 30개 외우기', 2, 50),
    mk(5, '치과 예약 전화하기', null, null),
    mk(6, '지난주 회고 작성', 0, -20, true),
  ];
}

export function seedBookmarkCategories(now: Date): BookmarkCategory[] {
  const t = iso(now);
  return [
    { id: 'b1000000-0000-4000-8000-000000000001', user_id: MOCK_USER_ID, name: '개발', created_at: t, updated_at: t },
    { id: 'b1000000-0000-4000-8000-000000000002', user_id: MOCK_USER_ID, name: '디자인', created_at: t, updated_at: t },
    { id: 'b1000000-0000-4000-8000-000000000003', user_id: MOCK_USER_ID, name: '읽을거리', created_at: t, updated_at: t },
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
    mk(1, 'https://react.dev/blog', 'React 블로그', 'React 팀의 최신 소식과 릴리스 노트', 0, false, 200, 'React'),
    mk(2, 'https://tauri.app', 'Tauri 2.0', '작고 빠른 데스크톱 앱을 Rust와 웹 기술로 만들어요', 0, true, 25, 'Tauri'),
    mk(3, 'https://www.figma.com/blog', 'Figma 블로그', '디자인 시스템과 협업에 관한 글 모음', 1, false, 300, 'Figma'),
    mk(4, 'https://news.hada.io', 'GeekNews', '개발과 스타트업 소식을 한국어로 정리해줘요', 2, false, 150, 'Geek'),
    mk(5, 'https://example.com/long-read', '좋은 습관을 만드는 작은 방법', '하루 5분으로 시작하는 습관 설계', null, false, 340, '습관'),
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
    mk(1, '팀 스탠드업', at(0, 10), at(0, 10, 30), { location: '회의실 B' }),
    mk(2, '치과 예약', at(1, 15), at(1, 16), { location: '강남 스마일치과' }),
    mk(3, '점심 약속 (지수)', at(2, 12, 30), at(2, 14)),
    mk(4, '제품 로드맵 리뷰', at(3, 14), at(3, 15, 30), { description: 'Q1 우선순위 논의' }),
    // all-day rows are stored at 00:00 UTC of their date (end exclusive), like real synced rows
    mk(5, '가족 모임', at(5, 0), at(6, 0), { all_day: true, ...allDayRange(ymdLocal(at(5, 0))) }),
    mk(6, '독서 모임', at(-2, 19), at(-2, 21)),
    // other calendars of the account (see seedCalendars)
    mk(7, '디자인 싱크', at(1, 11), at(1, 12), { calendar_id: 'work@group.calendar.google.com' }),
    mk(8, '분기 계획 워크숍', at(4, 10), at(4, 12, 30), { calendar_id: 'work@group.calendar.google.com', location: '본사 3층' }),
    mk(9, '고객사 미팅', at(2, 16), at(2, 17), { calendar_id: 'work@group.calendar.google.com' }),
    mk(10, '크리스마스', at(0, 0), at(1, 0), { calendar_id: 'ko.south_korea#holiday@group.v.calendar.google.com', all_day: true, ...allDayRange(ymdLocal(at(0, 0))) }),
    mk(11, '신정 연휴', at(6, 0), at(7, 0), { calendar_id: 'ko.south_korea#holiday@group.v.calendar.google.com', all_day: true, ...allDayRange(ymdLocal(at(6, 0))) }),
  ];
}

export const WORK_CALENDAR_ID = 'work@group.calendar.google.com';
export const HOLIDAY_CALENDAR_ID = 'ko.south_korea#holiday@group.v.calendar.google.com';

export function seedCalendars(now: Date): GoogleCalendar[] {
  const t = iso(now);
  const base = { user_id: MOCK_USER_ID, last_synced_at: t, sync_error: null, selected: true, hidden: false };
  return [
    { ...base, calendar_id: 'primary', summary: 'peter@gmail.com', color: null, access_role: 'owner', is_primary: true },
    { ...base, calendar_id: WORK_CALENDAR_ID, summary: '회사', color: '#7986cb', access_role: 'writer', is_primary: false },
    { ...base, calendar_id: HOLIDAY_CALENDAR_ID, summary: '대한민국의 휴일', color: '#0b8043', access_role: 'reader', is_primary: false },
  ];
}

export function seedDevices(now: Date, coreIsThis: boolean): Device[] {
  const t = iso(now);
  const base = { user_id: MOCK_USER_ID, push_token: null, memory_enabled: true, memory_status: 'ready', revoked_at: null, created_at: t, updated_at: t };
  return [
    { ...base, id: THIS_DEVICE_ID, type: 'pc', name: 'MacBook Pro (이 PC)', is_core: coreIsThis, last_seen_at: t, public_key: 'PUBKEY-THIS', platform: 'macos' },
    { ...base, id: MOBILE_DEVICE_ID, type: 'mobile', name: 'iPhone 16', is_core: false, last_seen_at: iso(addH(now, -3)), public_key: 'PUBKEY-IOS', platform: 'ios', memory_enabled: false, memory_status: 'off' },
    { ...base, id: '00000000-0000-4000-8000-0000000000c1', type: 'pc', name: '사무실 Windows PC', is_core: !coreIsThis, last_seen_at: iso(addH(now, -52)), public_key: 'PUBKEY-WIN', platform: 'windows', memory_enabled: false, memory_status: 'off' },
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
    mk(1, '아침 회의는 싫어해요', '사용자는 오전 10시 이전 회의를 선호하지 않는다. 일정을 잡을 때 오후를 우선 제안한다.', 'tarry/assistant', 'operator_authored', 30),
    mk(2, '응답은 간결하게', '긴 설명보다 핵심 요약을 먼저 보여주고 필요하면 더 풀어서 설명한다.', 'tarry/assistant', 'operator_authored', 72),
    mk(3, 'tarry 저장소 작업 메모', 'pnpm 워크스페이스. 테스트는 vitest, Rust는 cargo test. 커밋 메시지는 한글 가능.', 'tarry/tarry', 'tool_result', 8),
    mk(4, '북마크 분류 습관', '"React" 관련 링크는 개발 > 프론트엔드 아래에 모은다.', 'tarry/assistant', 'model_generated', 120),
    mk(5, '선호하는 엔진', '코드 리뷰는 Claude Code, 빠른 질문은 Ollama를 즐겨 쓴다.', 'tarry/assistant', 'model_generated', 200),
    mk(6, '내일 오전 일정 알려줘', '내일 오전에는 팀 회의가 10시에 있어요. 그 전에 자료 정리를 끝내면 좋아요.', 'assistant', 'operator_authored', 2, 'conversation'),
  ];
}
