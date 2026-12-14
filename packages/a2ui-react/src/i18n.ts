/**
 * UI strings of the React renderer, one dictionary per language. `en` is typed as `typeof ko`
 * (`Dict`), so a key missing from either language is a type error. Agent-provided text from the
 * A2UI JSON is never translated; only built-in labels, fallbacks and formats live here.
 */
import { createContext, useContext } from 'react';
import { formatDurationKo, formatRemaining as formatRemainingKo, reminderOffsetLabel as reminderOffsetLabelKo } from '@tarry/shared';

// shared-candidate: `Language` / `DEFAULT_LANGUAGE` belong in @tarry/shared (declared locally until it exports them).
export type Language = 'ko' | 'en';
export const DEFAULT_LANGUAGE: Language = 'ko';

const ko = {
  // fallbacks (node.tsx)
  fallbackUnknown: '지원하지 않는 항목이라 표시하지 않았어요',
  fallbackMissing: '표시할 항목을 찾을 수 없어요',
  fallbackError: '이 항목을 표시하는 중 문제가 생겼어요',
  fallbackDepth: '너무 깊게 중첩되어 표시하지 않았어요',
  // generic
  loading: '불러오는 중',
  moreInfo: '자세히 보기',
  noData: '표시할 데이터가 없어요',
  other: '기타',
  required: ' (필수)',
  select: '선택',
  selectPlaceholder: '선택하세요',
  start: '시작',
  end: '종료',
  progress: '진행률',
  table: '표',
  // charts
  countWord: '개수',
  countValue: (n: number) => `${n}개`,
  chartTooBig: '명세가 너무 커요',
  chartExternalUrl: '외부 주소에서 데이터를 불러오는 명세는 그리지 않아요',
  chartTooManyRows: (max: number) => `데이터가 ${max}행을 넘어요`,
  chartNotDrawn: (problem: string) => `차트를 그리지 않았어요: ${problem}`,
  chartExternalBlocked: '외부 데이터를 불러올 수 없어요',
  chartFailed: '차트를 그리지 못했어요',
  chartSummaryOnly: '차트를 그리지 못해 요약만 보여드려요',
  weekdaysShort: ['일', '월', '화', '수', '목', '금', '토'] as readonly string[],
  // lists / tables
  moreRows: (n: number) => `외 ${n}행`,
  pageNav: '페이지 이동',
  prevPage: '이전 페이지',
  nextPage: '다음 페이지',
  pageN: (p: number) => `${p}페이지`,
  // content
  code: '코드',
  copyCode: '코드 복사',
  copied: '복사됨',
  copy: '복사',
  imageFailed: '이미지를 불러오지 못했어요',
  peopleCount: (n: number) => `${n}명`,
  removeItem: (text: string) => `${text} 제거`,
  // feedback
  timeUnknown: '시간을 알 수 없어요',
  timerDone: '종료',
  timerLeft: '남음',
  timerElapsed: '경과',
  steps: '진행 단계',
  stepDone: ' (완료)',
  stepCurrent: ' (진행 중)',
  stepUpcoming: ' (예정)',
  // layout
  carousel: '캐러셀',
  slide: '슬라이드',
  prev: '이전',
  next: '다음',
  hScrollList: '가로로 스크롤할 수 있는 목록',
  scrollArea: '스크롤 영역',
  // relative time
  justNow: '방금',
  // tarry cards
  unavailable: (what: string) => `${what} 데이터를 불러올 수 없어요`,
  whatTodo: '할 일',
  whatTodoList: '할 일 목록',
  whatBookmark: '북마크',
  whatBookmarkList: '북마크 목록',
  whatEvent: '일정',
  whatReminder: '알림',
  whatFile: '파일',
  whatEngine: '엔진 상태',
  whatBriefing: '오늘 브리핑',
  todoUndo: '완료 취소',
  todoDone: '완료',
  editDue: (title: string) => `${title} 마감일 수정`,
  todoNotFound: '할 일을 찾을 수 없어요 (삭제되었을 수 있어요)',
  todoNone: '해당하는 할 일이 없어요',
  moreItems: (n: number) => `외 ${n}개`,
  quickTodo: '할 일',
  category: '카테고리',
  none: '없음',
  due: '마감',
  add: '추가',
  addRequested: '추가 요청함',
  addTodoRequested: '할 일 추가를 요청했어요',
  unread: '안 읽음',
  markRead: '읽음으로 표시',
  bookmarkNotFound: '북마크를 찾을 수 없어요',
  bookmarkNone: '북마크가 없어요',
  allDay: '종일',
  edit: '수정',
  eventNotFound: '일정을 찾을 수 없어요',
  eventsView: '일정 보기',
  noEvents: '일정이 없어요',
  monthTitle: (year: number, month: number) => `${year}년 ${month}월`,
  hasEvent: ' (일정 있음)',
  pickFreeSlot: '빈 시간 선택',
  createEventAtSlot: '이 시간으로 일정 만들기',
  conflictTitle: '일정이 겹쳐요',
  conflictBody: (n: number) => `일정 ${n}개가 서로 겹쳐요`,
  remindersTitle: (n: number, max: number) => `알림 (${n}/${max})`,
  remindersNone: '설정된 알림이 없어요',
  removeReminder: (label: string) => `${label} 알림 삭제`,
  interval: '간격',
  unit: '단위',
  unitMinute: '분 전',
  unitHour: '시간 전',
  unitDay: '일 전',
  addReminder: '알림 추가',
  errInvalidTime: '올바른 시간을 입력해 주세요',
  errDuplicateReminder: '이미 있는 알림이에요',
  errMaxReminders: (max: number) => `알림은 최대 ${max}개까지 둘 수 있어요`,
  fileNotFound: '파일을 찾을 수 없어요 (만료되었을 수 있어요)',
  device: '기기',
  unnamedFile: '이름 없는 파일',
  deviceReceiveStatus: '기기별 수신 상태',
  received: '받음',
  waiting: '대기 중',
  expired: '만료되었어요',
  expiresIn: (duration: string) => `${duration} 뒤 만료돼요`,
  corePcOnline: 'Core PC 온라인',
  corePcOffline: 'Core PC 오프라인',
  enginesAvailable: '사용 가능한 엔진',
  unavailableSuffix: ' (사용 불가)',
  memoryRemembered: '이걸 기억했어요',
  forgetRequested: '잊도록 요청했어요',
  forget: '잊기',
  handoff: '인수인계',
  handoffFrom: '에서',
  callPending: '대기',
  callRunning: '실행 중',
  callDone: '완료',
  callError: '실패',
  toolCallsRan: (n: number, failed: number) => `PC에서 ${n}개 작업을 실행했어요${failed > 0 ? ` (실패 ${failed})` : ''}`,
  diffAdded: '추가: ',
  diffRemoved: '삭제: ',
  riskLow: '낮음',
  riskMedium: '보통',
  riskHigh: '높음',
  riskLabel: (risk: string) => `위험도 ${risk}`,
  approved: '승인했어요',
  rejected: '취소했어요',
  secureNote: '서류를 떼는 데만 쓰고 태리는 보관하지 않아요.',
  secureMethod: '인증 방법',
  secureRecent: '최근 사용',
  fieldName: '이름',
  fieldBirthdate: '생년월일 (YYYYMMDD)',
  fieldPhone: '휴대폰 번호',
  fieldCarrier: '통신사',
  captchaInput: '보안문자 입력',
  captchaAlt: '보안문자 이미지',
  secureSend: '보내기',
  secureCancel: '취소',
  secureSent: '보냈어요',
  secureNoSeal: '이 기기에서는 보낼 수 없어요',
  secureFailed: '보내지 못했어요. 다시 시도해 주세요.',
  briefingTitle: (date: string) => `${date} 브리핑`,
  briefEvents: '일정',
  briefTodos: '마감 할 일',
  briefNoTodos: '마감이 임박한 할 일이 없어요',
  briefBookmarks: '안 읽은 북마크',
  briefNoBookmarks: '안 읽은 북마크가 없어요',
};

export type Dict = typeof ko;

const en: Dict = {
  fallbackUnknown: 'This item is not supported, so it was not shown',
  fallbackMissing: 'Could not find the item to show',
  fallbackError: 'Something went wrong while showing this item',
  fallbackDepth: 'Nested too deeply, so it was not shown',
  loading: 'Loading',
  moreInfo: 'More info',
  noData: 'No data to show',
  other: 'Other',
  required: ' (required)',
  select: 'Select',
  selectPlaceholder: 'Select an option',
  start: 'Start',
  end: 'End',
  progress: 'Progress',
  table: 'Table',
  countWord: 'Count',
  countValue: (n) => `${n}`,
  chartTooBig: 'The spec is too large',
  chartExternalUrl: 'Specs that load data from external URLs are not drawn',
  chartTooManyRows: (max) => `More than ${max} rows of data`,
  chartNotDrawn: (problem) => `Chart not drawn: ${problem}`,
  chartExternalBlocked: 'External data cannot be loaded',
  chartFailed: 'Could not draw the chart',
  chartSummaryOnly: 'Could not draw the chart, so only the summary is shown',
  weekdaysShort: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
  moreRows: (n) => `+${n} more rows`,
  pageNav: 'Pagination',
  prevPage: 'Previous page',
  nextPage: 'Next page',
  pageN: (p) => `Page ${p}`,
  code: 'Code',
  copyCode: 'Copy code',
  copied: 'Copied',
  copy: 'Copy',
  imageFailed: 'Could not load the image',
  peopleCount: (n) => (n === 1 ? '1 person' : `${n} people`),
  removeItem: (text) => `Remove ${text}`,
  timeUnknown: 'Time unknown',
  timerDone: 'Done',
  timerLeft: 'left',
  timerElapsed: 'elapsed',
  steps: 'Progress steps',
  stepDone: ' (done)',
  stepCurrent: ' (in progress)',
  stepUpcoming: ' (upcoming)',
  carousel: 'carousel',
  slide: 'slide',
  prev: 'Previous',
  next: 'Next',
  hScrollList: 'Horizontally scrollable list',
  scrollArea: 'Scroll area',
  justNow: 'just now',
  unavailable: (what) => `Can't load ${what} data`,
  whatTodo: 'to-do',
  whatTodoList: 'to-do list',
  whatBookmark: 'bookmark',
  whatBookmarkList: 'bookmark list',
  whatEvent: 'event',
  whatReminder: 'reminder',
  whatFile: 'file',
  whatEngine: 'engine status',
  whatBriefing: "today's briefing",
  todoUndo: 'mark not done',
  todoDone: 'mark done',
  editDue: (title) => `Edit due date for ${title}`,
  todoNotFound: "Can't find this to-do (it may have been deleted)",
  todoNone: 'No matching to-dos',
  moreItems: (n) => `+${n} more`,
  quickTodo: 'To-do',
  category: 'Category',
  none: 'None',
  due: 'Due',
  add: 'Add',
  addRequested: 'Requested',
  addTodoRequested: 'Asked to add the to-do',
  unread: 'Unread',
  markRead: 'Mark as read',
  bookmarkNotFound: "Can't find this bookmark",
  bookmarkNone: 'No bookmarks',
  allDay: 'All day',
  edit: 'Edit',
  eventNotFound: "Can't find this event",
  eventsView: 'Agenda',
  noEvents: 'No events',
  monthTitle: (year, month) => new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
  hasEvent: ' (has events)',
  pickFreeSlot: 'Pick a free time',
  createEventAtSlot: 'Create an event at this time',
  conflictTitle: 'Events overlap',
  conflictBody: (n) => `${n} events overlap`,
  remindersTitle: (n, max) => `Reminders (${n}/${max})`,
  remindersNone: 'No reminders set',
  removeReminder: (label) => `Remove ${label} reminder`,
  interval: 'Amount',
  unit: 'Unit',
  unitMinute: 'min before',
  unitHour: 'hr before',
  unitDay: 'days before',
  addReminder: 'Add reminder',
  errInvalidTime: 'Enter a valid time',
  errDuplicateReminder: 'That reminder already exists',
  errMaxReminders: (max) => `You can set up to ${max} reminders`,
  fileNotFound: "Can't find this file (it may have expired)",
  device: 'Device',
  unnamedFile: 'Untitled file',
  deviceReceiveStatus: 'Delivery status by device',
  received: 'Received',
  waiting: 'Waiting',
  expired: 'Expired',
  expiresIn: (duration) => `Expires in ${duration}`,
  corePcOnline: 'Core PC online',
  corePcOffline: 'Core PC offline',
  enginesAvailable: 'Available engines',
  unavailableSuffix: ' (unavailable)',
  memoryRemembered: 'I remembered this',
  forgetRequested: 'Asked to forget this',
  forget: 'Forget',
  handoff: 'Handoff',
  handoffFrom: 'to',
  callPending: 'Pending',
  callRunning: 'Running',
  callDone: 'Done',
  callError: 'Failed',
  toolCallsRan: (n, failed) => `Ran ${n} ${n === 1 ? 'task' : 'tasks'} on your PC${failed > 0 ? ` (${failed} failed)` : ''}`,
  diffAdded: 'Added: ',
  diffRemoved: 'Removed: ',
  riskLow: 'Low',
  riskMedium: 'Medium',
  riskHigh: 'High',
  riskLabel: (risk) => `${risk} risk`,
  approved: 'Approved',
  rejected: 'Cancelled',
  secureNote: 'Used only to get your document. Tarry does not keep it.',
  secureMethod: 'Sign-in method',
  secureRecent: 'Last used',
  fieldName: 'Name',
  fieldBirthdate: 'Date of birth (YYYYMMDD)',
  fieldPhone: 'Mobile number',
  fieldCarrier: 'Carrier',
  captchaInput: 'Type the security code',
  captchaAlt: 'Security code image',
  secureSend: 'Send',
  secureCancel: 'Cancel',
  secureSent: 'Sent',
  secureNoSeal: 'This device cannot send it',
  secureFailed: 'Could not send it. Please try again.',
  briefingTitle: (date) => `Briefing for ${date}`,
  briefEvents: 'Events',
  briefTodos: 'Due to-dos',
  briefNoTodos: 'No to-dos due soon',
  briefBookmarks: 'Unread bookmarks',
  briefNoBookmarks: 'No unread bookmarks',
};

export const dictionaries: Record<Language, Dict> = { ko, en };

export const LanguageContext = createContext<Language>(DEFAULT_LANGUAGE);

export function useLanguage(): Language {
  return useContext(LanguageContext);
}

/** Dictionary + language for the surface being rendered. */
export function useI18n(): { lang: Language; tx: Dict } {
  const lang = useContext(LanguageContext);
  return { lang, tx: dictionaries[lang] };
}

export function intlLocale(lang: Language): 'ko-KR' | 'en-US' {
  return lang === 'en' ? 'en-US' : 'ko-KR';
}

// ---- localized shared-style helpers
// shared-candidate: @tarry/shared will take a `lang` argument on these; swap these wrappers for it then.

/** 90 -> "1시간 30분" / "1 hr 30 min". Max two units. */
export function durationLabel(totalMinutes: number, lang: Language): string {
  if (lang === 'ko') return formatDurationKo(totalMinutes);
  const m = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    if (hours > 0) parts.push(`${hours} hr`);
  } else if (hours > 0) {
    parts.push(`${hours} hr`);
    if (mins > 0) parts.push(`${mins} min`);
  } else {
    parts.push(`${mins} min`);
  }
  return parts.join(' ');
}

/** 120 -> "2시간 전" / "2 hr before"; 0 -> "정각" / "On time". */
export function offsetLabel(offsetMin: number, lang: Language): string {
  if (lang === 'ko') return reminderOffsetLabelKo(offsetMin);
  return offsetMin === 0 ? 'On time' : `${durationLabel(offsetMin, 'en')} before`;
}

/** "남은 시간" sentence ("1시간 뒤 마감이에요" / "Due in 1 hr"). */
export function remainingLabel(remainingMs: number, kind: 'due' | 'start', lang: Language): string {
  if (lang === 'ko') return formatRemainingKo(remainingMs, kind);
  if (remainingMs <= 0) return kind === 'due' ? 'Overdue' : 'Already started';
  const totalMin = Math.floor(remainingMs / 60_000);
  if (totalMin < 1) return kind === 'due' ? 'Due soon' : 'Starting soon';
  return `${kind === 'due' ? 'Due' : 'Starts'} in ${durationLabel(totalMin, 'en')}`;
}
