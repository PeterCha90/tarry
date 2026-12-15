/**
 * Sample surfaces for the playground: one per catalog component (the type forces full coverage),
 * plus a few composite demos. All are plain A2UI JSON, validated by @tarry/a2ui when loaded.
 */
import type { ComponentName } from '@tarry/a2ui';

export type Comp = { id: string; component: string } & Record<string, unknown>;
export interface Sample {
  /** Components; the one with id `root` is the entry point. */
  components: Comp[];
  /** Initial data model. */
  data?: unknown;
}

const HOUR = 3600_000;
const now = Date.now();
export const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
const day = (offset: number) => new Date(now + offset * 24 * HOUR).toISOString().slice(0, 10);
export const TODAY = day(0);
export const THIS_MONTH = TODAY.slice(0, 7);

const send = (context?: Record<string, unknown>) => ({ event: { name: 'agent.send', ...(context ? { context } : {}) } });
const opts = [
  { label: '사과', value: 'apple' },
  { label: '배', value: 'pear' },
  { label: '포도', value: 'grape' },
];
const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
const weekly = weekdays.map((k, i) => ({ day: k, done: [3, 5, 2, 6, 4, 1, 2][i], planned: [4, 5, 4, 6, 5, 2, 3][i] }));
const activity = Array.from({ length: 70 }, (_, i) => ({ date: day(-i), count: (i * 7 + (i % 5) * 3) % 9 }));
const todoSeries = [{ key: 'done', label: '완료' }];

/** Single-component sample with optional helper components. */
const one = (name: string, props: Record<string, unknown>, extra: Comp[] = [], data?: unknown): Sample => ({
  components: [{ id: 'root', component: name, ...props }, ...extra],
  ...(data !== undefined ? { data } : {}),
});
const leaf = (id: string, text: string): Comp => ({ id, component: 'Text', text });
/** Cards `c0..cN` each wrapping a Text `t0..tN`. */
const titledCards = (titles: string[], suffix: string): Comp[] =>
  titles.flatMap((title, i) => [
    { id: `c${i}`, component: 'Card', child: `t${i}`, title },
    { id: `t${i}`, component: 'Text', text: `${title}${suffix}` },
  ]);
const btn = (id: string, label: string, variant = 'secondary'): Comp => ({ id, component: 'Button', label, variant, action: send({ clicked: id }) });

export const componentSamples: Record<ComponentName, Sample> = {
  // ---- layout
  Column: one('Column', { children: ['a', 'b'], gap: 'md' }, [leaf('a', '첫 번째 줄'), leaf('b', '두 번째 줄')]),
  Row: one('Row', { children: ['a', 'b', 'c'], gap: 'sm', wrap: true }, [btn('a', '하나'), btn('b', '둘'), btn('c', '셋')]),
  Grid: one('Grid', { children: ['c0', 'c1', 'c2', 'c3'], columns: 2 }, titledCards(['가', '나', '다', '라'], '칸의 내용')),
  Card: one('Card', { child: 'a', title: '오늘의 요약', subtitle: '자동으로 만들어졌어요', tone: 'info' }, [leaf('a', '할 일 3개, 일정 2개가 있어요.')]),
  Section: one('Section', { title: '접을 수 있는 섹션', collapsible: true, children: ['a', 'b'] }, [leaf('a', '내용 하나'), leaf('b', '내용 둘')]),
  Divider: one('Column', { children: ['a', 'd', 'b'] }, [leaf('a', '위'), { id: 'd', component: 'Divider', label: '또는' }, leaf('b', '아래')]),
  Tabs: one('Tabs', { tabs: [{ label: '개요', child: 'a' }, { label: '상세', child: 'b' }] }, [leaf('a', '개요 내용'), leaf('b', '상세 내용')]),
  Carousel: one('Carousel', { children: ['c0', 'c1', 'c2'] }, titledCards(['하나', '둘', '셋'], '번 카드')),
  ScrollArea: one('ScrollArea', { child: 'md', maxHeight: 'sm' }, [{ id: 'md', component: 'Markdown', content: Array.from({ length: 14 }, (_, i) => `- 항목 ${i + 1}`).join('\n') }]),

  // ---- content
  Text: one('Column', { children: ['a', 'b', 'c'] }, [
    { id: 'a', component: 'Text', text: '본문 텍스트', variant: 'body' },
    { id: 'b', component: 'Text', text: '캡션 텍스트', variant: 'caption' },
    { id: 'c', component: 'Text', text: '경고 톤 라벨', variant: 'label', tone: 'warning' },
  ]),
  Heading: one('Column', { children: ['h1', 'h2', 'h3'] }, [1, 2, 3].map((l) => ({ id: `h${l}`, component: 'Heading', text: `제목 ${l}`, level: l }))),
  Markdown: one('Markdown', { content: '## 마크다운\n\n**굵게**, *기울임*, `코드`\n\n- 목록 하나\n- 목록 둘\n\n> 인용문\n\n[링크](https://example.com)\n\n| 이름 | 값 |\n|---|---|\n| a | 1 |' }),
  Code: one('Row', { children: ['t', 'c'] }, [leaf('t', '실행:'), { id: 'c', component: 'Code', code: 'pnpm test' }]),
  CodeBlock: one('CodeBlock', { code: "export function add(a: number, b: number) {\n  return a + b;\n}", language: 'ts', filename: 'add.ts' }),
  Image: one('Image', { src: 'https://placehold.co/640x360/E8833A/FFFFFF/png?text=Tarry', alt: '주황색 Tarry 로고 이미지', aspect: '16:9' }),
  Avatar: one('Avatar', { name: '타리' }),
  AvatarGroup: one('AvatarGroup', { people: ['민수', '영희', '철수', '지수', '현우'].map((name) => ({ name })), max: 3 }),
  Badge: one('Row', { children: ['a', 'b', 'c', 'd', 'e'] }, (['neutral', 'info', 'success', 'warning', 'danger'] as const).map((tone, i) => ({ id: 'abcde'[i]!, component: 'Badge', text: tone, tone }))),
  Chip: one('Row', { children: ['a', 'b'] }, [{ id: 'a', component: 'Chip', text: '중요', icon: 'flag' }, { id: 'b', component: 'Chip', text: '지울 수 있음', removable: true }]),
  Icon: one('Row', { children: ['a', 'b', 'c', 'd', 'e', 'f'], gap: 'md' }, (['bell', 'calendar', 'todo', 'bookmark', 'sparkles', 'paw'] as const).map((name, i) => ({ id: 'abcdef'[i]!, component: 'Icon', name }))),
  Link: one('Link', { text: 'Tarry 문서 열기', url: 'https://example.com/docs' }),
  Timestamp: one('Column', { children: ['a', 'b', 'c'] }, (['relative', 'date', 'datetime'] as const).map((format, i) => ({ id: 'abc'[i]!, component: 'Timestamp', value: iso(-3 * HOUR), format }))),
  Quote: one('Quote', { text: '작은 습관이 큰 변화를 만든다.', source: '어느 책에서' }),
  Citation: one('Citation', { title: 'A2UI 프로토콜 소개', url: 'https://example.com/a2ui', snippet: '에이전트가 UI를 선언적으로 그리는 방법' }),
  KeyValue: one('KeyValue', { items: [{ label: '상태', value: '진행 중' }, { label: '담당', value: { path: '/owner' } }, { label: '마감', value: '내일' }] }, [], { owner: '타리' }),
  EmptyState: one('EmptyState', { title: '아직 할 일이 없어요', description: '새 할 일을 추가해 볼까요?', action: 'add' }, [btn('add', '할 일 추가', 'primary')]),
  Kbd: one('Kbd', { keys: ['Cmd', 'K'] }),

  // ---- status & feedback
  Banner: one('Banner', { tone: 'warning', title: 'Core PC가 꺼져 있어요', body: '로컬 작업은 계속 쓸 수 있고, AI 답변은 켜지면 이어서 처리돼요.', action: 'a' }, [btn('a', '자세히')]),
  ProgressBar: one('ProgressBar', { value: 64, label: '업로드 중' }),
  Spinner: one('Spinner', { label: '답변을 만드는 중' }),
  Skeleton: one('Skeleton', { lines: 4 }),
  StatusDot: one('Column', { children: ['a', 'b', 'c', 'd'] }, (['online', 'offline', 'busy', 'error'] as const).map((status, i) => ({ id: 'abcd'[i]!, component: 'StatusDot', status, label: status }))),
  Timer: one('Row', { children: ['a', 'b'], gap: 'lg' }, [{ id: 'a', component: 'Timer', until: iso(25 * 60_000) }, { id: 'b', component: 'Timer', since: iso(-90_000) }]),
  Stepper: one('Stepper', { steps: [{ label: '요청 받음', state: 'done' }, { label: '파일 분석', state: 'current' }, { label: '요약 작성', state: 'todo' }] }),
  InfoTip: one('Row', { children: ['t', 'i'] }, [leaf('t', '재시도 횟수'), { id: 'i', component: 'InfoTip', text: '실패하면 최대 2번까지 다시 시도해요.' }]),

  // ---- inputs & actions
  Button: one('Row', { children: ['a', 'b', 'c', 'd'] }, [btn('a', '기본', 'primary'), btn('b', '보조'), btn('c', '고스트', 'ghost'), btn('d', '위험', 'danger')]),
  ButtonGroup: one('ButtonGroup', { children: ['a', 'b'] }, [btn('a', '예', 'primary'), btn('b', '아니오')]),
  IconButton: one('Row', { children: ['a', 'b'] }, [
    { id: 'a', component: 'IconButton', icon: 'plus', label: '추가', action: send() },
    { id: 'b', component: 'IconButton', icon: 'trash', label: '삭제', action: send() },
  ]),
  SegmentedControl: one('SegmentedControl', { options: [{ label: '일', value: 'day' }, { label: '주', value: 'week' }, { label: '월', value: 'month' }], bind: '/view' }, [], { view: 'week' }),
  TextInput: one('TextInput', { label: '이름', bind: '/form/name', placeholder: '이름을 입력하세요', required: true }),
  TextArea: one('TextArea', { label: '메모', bind: '/form/memo', rows: 3 }),
  NumberInput: one('NumberInput', { label: '수량', bind: '/form/qty', min: 0, max: 99, step: 1 }, [], { form: { qty: 3 } }),
  Checkbox: one('Checkbox', { label: '약관에 동의해요', bind: '/form/agree' }),
  CheckboxList: one('CheckboxList', { options: opts, bind: '/form/fruits' }, [], { form: { fruits: ['apple'] } }),
  Switch: one('Switch', { label: '알림 받기', bind: '/form/notify' }, [], { form: { notify: true } }),
  RadioList: one('RadioList', { options: opts, bind: '/form/radio' }, [], { form: { radio: 'pear' } }),
  Select: one('Select', { label: '과일', options: opts, bind: '/form/select' }),
  MultiSelect: one('MultiSelect', { label: '좋아하는 과일', options: opts, bind: '/form/multi' }, [], { form: { multi: ['grape'] } }),
  Slider: one('Slider', { label: '밝기', bind: '/form/slider', min: 0, max: 100, step: 5 }, [], { form: { slider: 40 } }),
  DateInput: one('DateInput', { label: '날짜', bind: '/form/date' }),
  TimeInput: one('TimeInput', { label: '시간', bind: '/form/time' }),
  DateTimeInput: one('DateTimeInput', { label: '일시', bind: '/form/datetime' }),
  DateRangeInput: one('DateRangeInput', { label: '기간', bind: '/form/range' }),
  FileInput: one('FileInput', { label: '파일 첨부', accept: 'image/*,.pdf', bind: '/form/files' }),
  Form: one('Form', { children: ['name', 'sel'], submit: 'go' }, [
    { id: 'name', component: 'TextInput', label: '이름', bind: '/f/name', required: true },
    { id: 'sel', component: 'Select', label: '과일', options: opts, bind: '/f/fruit' },
    { id: 'go', component: 'Button', label: '제출', variant: 'primary', action: send({ form: 'signup' }) },
  ]),

  // ---- lists & tables
  List: one('List', { items: { path: '/people' }, template: 'row' }, [
    { id: 'row', component: 'Row', children: ['av', 'nm'], align: 'center' },
    { id: 'av', component: 'Avatar', name: '이름' },
    { id: 'nm', component: 'Text', text: { path: 'name' } },
  ], { people: [{ name: '민수' }, { name: '영희' }, { name: '철수' }] }),
  Table: one('Table', {
    columns: [
      { key: 'name', label: '프로젝트' },
      { key: 'budget', label: '예산', format: 'currency' },
      { key: 'rate', label: '진척', format: 'percent' },
      { key: 'status', label: '상태', format: 'badge' },
      { key: 'hours', label: '작업 시간', format: 'bar' },
      { key: 'due', label: '마감', format: 'date' },
    ],
    rows: [
      { name: '웹사이트', budget: 1200000, rate: 80, status: '진행 중', hours: 42, due: iso(5 * 24 * HOUR) },
      { name: '모바일 앱', budget: 3400000, rate: 35, status: '지연', hours: 120, due: iso(20 * 24 * HOUR) },
      { name: '로고', budget: 300000, rate: 100, status: '완료', hours: 8, due: iso(-2 * 24 * HOUR) },
    ],
  }),
  TreeList: one('TreeList', { nodes: [{ label: 'packages', children: [{ label: 'shared' }, { label: 'a2ui', children: [{ label: 'src' }] }] }, { label: 'README.md' }] }),
  Pagination: one('Pagination', { page: { path: '/page' }, total: 12 }, [], { page: 4 }),

  // ---- charts
  StatTile: one('StatTile', { label: '이번 주 완료', value: 12, delta: '+3', deltaTone: 'success', sparkline: [3, 5, 2, 6, 4, 8, 7] }),
  StatGroup: one('StatGroup', { tiles: ['a', 'b', 'c'] }, [
    { id: 'a', component: 'StatTile', label: '완료', value: 12, delta: '+3', deltaTone: 'success' },
    { id: 'b', component: 'StatTile', label: '남음', value: 5, delta: '-2', deltaTone: 'info' },
    { id: 'c', component: 'StatTile', label: '지연', value: 1, delta: '+1', deltaTone: 'danger' },
  ]),
  Sparkline: one('Row', { children: ['t', 's'] }, [leaf('t', '이번 주 추세'), { id: 's', component: 'Sparkline', title: '완료 추세', summary: '주 후반으로 갈수록 늘었어요.', values: [3, 5, 2, 6, 4, 8, 7] }]),
  LineChart: one('LineChart', { title: '요일별 완료 vs 계획', summary: '목요일까지 계획과 비슷하게 진행했고 주말에 줄었어요.', x: 'day', series: [{ key: 'done', label: '완료' }, { key: 'planned', label: '계획' }], data: weekly, curve: 'smooth', unit: '개' }),
  AreaChart: one('AreaChart', { title: '누적 완료', summary: '완료와 계획이 함께 쌓였어요.', x: 'day', series: [{ key: 'done', label: '완료' }, { key: 'planned', label: '계획' }], data: weekly, stacked: true }),
  BarChart: one('BarChart', { title: '카테고리별 남은 할 일', summary: '업무가 7개로 가장 많고, 개인 3개, 공부 2개가 남았어요.', x: 'category', series: [{ key: 'count', label: '남은 개수' }], data: [{ category: '업무', count: 7 }, { category: '개인', count: 3 }, { category: '공부', count: 2 }], unit: '개' }),
  PieChart: one('PieChart', { title: '시간 사용', summary: '업무가 절반 가까이를 차지해요.', label: 'name', value: 'hours', donut: true, centerText: '40시간', data: [{ name: '업무', hours: 18 }, { name: '공부', hours: 8 }, { name: '운동', hours: 5 }, { name: '휴식', hours: 6 }, { name: '기타', hours: 3 }], unit: '시간' }),
  ProgressRing: one('ProgressRing', { title: '주간 목표 달성률', summary: '목표의 72%를 달성했어요.', value: 72, label: '달성' }),
  ScatterChart: one('ScatterChart', { title: '수면과 완료 개수', summary: '잠을 많이 잔 날 더 많이 끝냈어요.', x: 'sleep', y: 'done', group: 'type', data: [{ sleep: 5, done: 2, type: '평일' }, { sleep: 6, done: 4, type: '평일' }, { sleep: 7, done: 6, type: '평일' }, { sleep: 8, done: 7, type: '주말' }, { sleep: 9, done: 5, type: '주말' }] }),
  CalendarHeatmap: one('CalendarHeatmap', { title: '최근 활동', summary: '최근 10주 동안 꾸준히 활동했어요.', date: 'date', value: 'count', range: 'year', data: activity }),
  TimelineChart: one('TimelineChart', { title: '프로젝트 일정', summary: '디자인 후 개발, 마지막에 테스트가 이어져요.', items: [{ label: '디자인', start: iso(-5 * 24 * HOUR), end: iso(2 * 24 * HOUR), group: '기획' }, { label: '개발', start: iso(0), end: iso(12 * 24 * HOUR), group: '구현' }, { label: '테스트', start: iso(10 * 24 * HOUR), end: iso(16 * 24 * HOUR), group: '구현' }] }),
  Histogram: one('Histogram', { title: '작업 시간 분포', summary: '대부분 1~3시간 안에 끝나요.', value: 'hours', bins: 8, data: [0.5, 1, 1, 1.5, 2, 2, 2, 2.5, 3, 3, 4, 6, 8].map((hours) => ({ hours })), unit: '시간' }),
  ComboChart: one('ComboChart', { title: '완료 개수와 달성률', summary: '완료 개수가 늘수록 달성률도 올라가요.', x: 'day', bars: todoSeries, lines: [{ key: 'planned', label: '계획' }], data: weekly }),
  VegaChart: one('VegaChart', {
    title: '고급 차트 (Vega-Lite)',
    summary: '카테고리별 값을 막대로 보여줘요.',
    height: 'md',
    spec: { mark: { type: 'bar', cornerRadiusEnd: 3 }, data: { values: [{ c: 'A', v: 28 }, { c: 'B', v: 55 }, { c: 'C', v: 43 }, { c: 'D', v: 91 }] }, encoding: { x: { field: 'c', type: 'nominal', title: null }, y: { field: 'v', type: 'quantitative', title: null }, color: { field: 'c', type: 'nominal', legend: null } } },
  }),

  // ---- Tarry components (data comes from the provider; ids match playground/provider.ts)
  TodoCard: one('TodoCard', { todoId: 'todo-1' }),
  TodoList: one('TodoList', { filter: 'all', limit: 5 }),
  TodoQuickAdd: one('TodoQuickAdd', { title: '치과 예약하기', dueAt: iso(2 * 24 * HOUR) }),
  BookmarkCard: one('BookmarkCard', { bookmarkId: 'bm-1' }),
  BookmarkList: one('BookmarkList', { unreadOnly: true, limit: 5 }),
  LinkPreview: one('LinkPreview', { url: 'https://example.com/articles/long-title-of-the-article' }),
  EventCard: one('EventCard', { eventId: 'ev-1' }),
  AgendaView: one('AgendaView', { date: TODAY, days: 2 }),
  MiniCalendar: one('MiniCalendar', { month: THIS_MONTH, highlights: [day(0), day(1), day(6)] }),
  FreeSlotPicker: one('FreeSlotPicker', { slots: [{ start: iso(3 * HOUR), end: iso(4 * HOUR) }, { start: iso(5 * HOUR), end: iso(6 * HOUR) }, { start: iso(26 * HOUR), end: iso(27 * HOUR) }], bind: '/slot' }),
  ConflictNotice: one('ConflictNotice', { eventIds: ['ev-1', 'ev-2'] }),
  ReminderEditor: one('ReminderEditor', { targetType: 'event', targetId: 'ev-1' }),
  FileCard: one('FileCard', { transferId: 'file-1' }),
  MemoryCard: one('MemoryCard', { pagePath: 'people/kim.md', excerpt: '김 팀장은 아침 회의를 선호하고 보고서는 한 장으로 받길 원한다.' }),
  HandoffCard: one('HandoffCard', { fromEngine: 'codex', toEngine: 'claude-code', summary: 'Codex 사용량이 한도에 가까워서 Claude Code로 넘겨요.', nextSteps: ['테스트 실행 결과 확인', '실패한 2개 수정', 'PR 설명 작성'] }),
  EngineStatus: one('EngineStatus', {}),
  ToolCallSummary: one('ToolCallSummary', { calls: [{ name: 'list_todos', status: 'done', detail: '5개 조회' }, { name: 'create_event', status: 'done' }, { name: 'save_bookmark', status: 'error', detail: '네트워크 오류' }, { name: 'memory_search', status: 'running' }] }),
  DiffView: one('DiffView', { filename: 'src/add.ts', diff: '@@ -1,3 +1,3 @@\n export function add(a: number, b: number) {\n-  return a - b;\n+  return a + b;\n }' }),
  ConfirmAction: one('ConfirmAction', { title: 'PC에서 명령을 실행할까요?', description: 'rm -rf ./build 를 실행해서 빌드 폴더를 지워요. 되돌릴 수 없어요.', risk: 'high', confirm: '실행', cancel: '취소' }),
  IdentityRequest: one('IdentityRequest', { title: '정부24 본인 확인', site: 'gov24', document: '주민등록등본', methods: [{ id: 'kakao', label: '카카오톡' }, { id: 'naver', label: '네이버' }, { id: 'pass', label: '패스' }], recommended: 'naver', fields: ['name', 'birthdate', 'phone', 'carrier'] }),
  CaptchaRequest: one('CaptchaRequest', { title: '보안문자를 입력해 주세요', image: 'data:image/png;base64,iVBORw0KGgo=' }),
  DailyBriefing: one('DailyBriefing', { date: TODAY }),
};

export interface Group {
  title: string;
  names: ComponentName[];
}

export const groups: Group[] = [
  { title: '레이아웃', names: ['Column', 'Row', 'Grid', 'Card', 'Section', 'Divider', 'Tabs', 'Carousel', 'ScrollArea'] },
  { title: '콘텐츠', names: ['Text', 'Heading', 'Markdown', 'Code', 'CodeBlock', 'Image', 'Avatar', 'AvatarGroup', 'Badge', 'Chip', 'Icon', 'Link', 'Timestamp', 'Quote', 'Citation', 'KeyValue', 'EmptyState', 'Kbd'] },
  { title: '상태 & 피드백', names: ['Banner', 'ProgressBar', 'Spinner', 'Skeleton', 'StatusDot', 'Timer', 'Stepper', 'InfoTip'] },
  { title: '입력 & 액션', names: ['Button', 'ButtonGroup', 'IconButton', 'SegmentedControl', 'TextInput', 'TextArea', 'NumberInput', 'Checkbox', 'CheckboxList', 'Switch', 'RadioList', 'Select', 'MultiSelect', 'Slider', 'DateInput', 'TimeInput', 'DateTimeInput', 'DateRangeInput', 'FileInput', 'Form'] },
  { title: '목록 & 표', names: ['List', 'Table', 'TreeList', 'Pagination'] },
  { title: '차트 & 그래프', names: ['StatTile', 'StatGroup', 'Sparkline', 'LineChart', 'AreaChart', 'BarChart', 'PieChart', 'ProgressRing', 'ScatterChart', 'CalendarHeatmap', 'TimelineChart', 'Histogram', 'ComboChart', 'VegaChart'] },
  { title: 'Tarry 전용', names: ['TodoCard', 'TodoList', 'TodoQuickAdd', 'BookmarkCard', 'BookmarkList', 'LinkPreview', 'EventCard', 'AgendaView', 'MiniCalendar', 'FreeSlotPicker', 'ConflictNotice', 'ReminderEditor', 'FileCard', 'MemoryCard', 'HandoffCard', 'EngineStatus', 'ToolCallSummary', 'DiffView', 'ConfirmAction', 'IdentityRequest', 'CaptchaRequest', 'DailyBriefing'] },
];
