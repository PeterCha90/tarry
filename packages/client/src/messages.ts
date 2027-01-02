import { DEFAULT_LANGUAGE, type Language } from '@tarry/shared';

/** The client's own user-facing strings, per language. Use `tr(lang, key, params)`. */
const MESSAGES = {
  contentRequired: { ko: '내용을 입력해 주세요', en: 'Please enter some text' },
  categoryNameLength: { ko: '카테고리 이름은 1~40자예요', en: 'Category names must be 1-40 characters' },
  categoryAllReserved: {
    ko: '"전체"는 기본 탭 이름이라 쓸 수 없어요',
    en: '"All" is the default tab name, so it can\'t be used',
  },
  todoTitleRequired: { ko: '할 일 제목을 입력해 주세요', en: 'Please enter a title for the to-do' },
  todoNotFound: { ko: '할 일을 찾을 수 없어요', en: 'That to-do could not be found' },
  folderNameLength: { ko: '폴더 이름은 1~60자예요', en: 'Folder names must be 1-60 characters' },
  folderNameTaken: { ko: '같은 이름의 폴더가 이미 있어요.', en: 'A folder with that name already exists.' },
  folderTooDeep: { ko: '폴더는 3단계까지만 만들 수 있어요.', en: 'Folders can be nested up to 3 levels.' },
  fileNameLength: { ko: '파일 이름은 1~255자예요', en: 'File names must be 1-255 characters' },
  invalidTransferId: { ko: '올바른 파일 전송 번호가 아니에요', en: 'That is not a valid file transfer id' },
  invalidFileSize: { ko: '올바른 파일 크기가 아니에요', en: 'That is not a valid file size' },
  sameCategory: { ko: '같은 카테고리예요', en: 'That is the same category' },
  invalidLink: { ko: '올바른 링크가 아니에요', en: 'That is not a valid link' },
  httpLinkOnly: { ko: 'http(s) 링크만 저장할 수 있어요', en: 'Only http(s) links can be saved' },
  sameReminderExists: { ko: '같은 알림이 이미 있어요', en: 'That reminder already exists' },
  searchRequired: { ko: '검색어를 입력해 주세요', en: 'Please enter a search term' },
  invalidDate: { ko: '날짜 형식이 올바르지 않아요', en: 'That date format is not valid' },
  endBeforeStart: { ko: '끝나는 시간이 시작보다 빠를 수 없어요', en: 'The end time cannot be before the start time' },
  eventTitleRequired: { ko: '일정 제목을 입력해 주세요', en: 'Please enter a title for the event' },
  agentNameLength: { ko: '이름은 1~40자로 정해 주세요', en: 'Names must be 1-40 characters' },
  imageTypes: { ko: 'PNG, JPG, WEBP 이미지만 쓸 수 있어요', en: 'Only PNG, JPG and WEBP images are supported' },
  imageSize: { ko: '이미지는 5MB까지 올릴 수 있어요', en: 'Images can be up to 5 MB' },
  todoAdded: { ko: '할 일을 추가했어요', en: 'To-do added' },
  eventAdded: { ko: '일정을 추가했어요', en: 'Event added' },
  eventUpdated: { ko: '일정을 고쳤어요', en: 'Event updated' },
  skippedReminders: {
    ko: '{remaining} · 이미 지난 알림 {n}개는 건너뛰었어요',
    en: '{remaining} · skipped {n} reminder(s) that already passed',
  },
  replyFailed: { ko: '응답을 만들지 못했어요', en: "Couldn't generate a reply" },
  runFailed: { ko: '실행 중 오류가 났어요', en: 'Something went wrong while running' },

  // describeError
  noteTooLong: { ko: '메모는 20만 자까지 쓸 수 있어요', en: 'Notes can be up to 200,000 characters' },
  e_note_not_found: { ko: '메모를 찾을 수 없어요. 다른 기기에서 지워졌을 수 있어요', en: 'That note could not be found. It may have been deleted on another device' },
  e_not_authenticated: { ko: '로그인이 필요해요', en: 'Please sign in' },
  e_reauth_required: {
    ko: '보안을 위해 비밀번호와 이메일 인증 코드를 다시 확인해야 해요',
    en: 'For your security, please confirm your password and email code again',
  },
  e_core_offline: { ko: 'PC가 오프라인이에요', en: 'Your PC is offline' },
  e_core_device_exists: { ko: '이미 Core PC가 등록되어 있어요', en: 'A Core PC is already registered' },
  e_no_core_device: { ko: '등록된 Core PC가 없어요', en: 'No Core PC is registered' },
  e_device_not_active: { ko: '해제된 기기예요', en: 'That device has been removed' },
  e_reminder_limit_exceeded: {
    ko: '알림은 항목당 최대 5개까지 추가할 수 있어요',
    en: 'You can add up to 5 reminders per item',
  },
  e_subscription_expired: {
    ko: '구독이 만료됐어요. 기존 기록은 볼 수 있지만 AI 요청과 파일 공유는 구독이 필요해요',
    en: 'Your subscription has expired. You can still view your records, but AI requests and file sharing need a subscription',
  },
  e_invalid_password: { ko: '비밀번호가 올바르지 않아요', en: 'That password is incorrect' },
  e_invalid_otp: { ko: '인증 코드가 올바르지 않아요', en: 'That verification code is incorrect' },
  e_too_many_attempts: {
    ko: '시도 횟수를 초과했어요. 잠시 후 다시 시도해 주세요',
    en: 'Too many attempts. Please try again in a moment',
  },
  e_timeout: { ko: '응답이 늦어지고 있어요', en: 'This is taking longer than expected' },
  e_provider_disabled: { ko: '이 로그인 방법은 아직 준비 중이에요', en: 'This sign-in method is not available yet' },
  e_file_too_large: { ko: '파일은 100MB까지 보낼 수 있어요', en: 'Files can be up to 100 MB' },
  e_device_limit_reached: {
    ko: '기기는 계정당 10대까지 쓸 수 있어요. 안 쓰는 기기를 로그아웃해 주세요',
    en: 'You can use up to 10 devices per account. Sign out a device you no longer use',
  },
  e_device_revoked: { ko: '로그아웃된 기기예요. 다시 로그인해 주세요', en: 'This device was signed out. Please sign in again' },
  e_pet_offline: {
    ko: '연결이 되면 돌볼 수 있어요',
    en: 'You can care for your puppy once you are connected',
  },
  e_pet_wrong_user: {
    ko: '다른 계정으로 바뀌었어요. 화면을 다시 열어 주세요',
    en: 'You switched accounts. Please open this screen again',
  },
  e_pet_sync_off: {
    ko: '강아지 기록 동기화는 아직 준비 중이에요',
    en: 'Syncing your puppy is not available yet',
  },
  e_invalid_day: {
    ko: '기기의 날짜가 맞지 않아요. 날짜를 확인해 주세요',
    en: "This device's date looks wrong. Please check the date and time",
  },
  e_unknown: {
    ko: '문제가 생겼어요. 잠시 후 다시 시도해 주세요',
    en: 'Something went wrong. Please try again in a moment',
  },
} as const satisfies Record<string, Record<Language, string>>;

export type MessageKey = keyof typeof MESSAGES;

/** Look up a client message in `lang` and fill `{name}` placeholders. */
export function tr(lang: Language | undefined, key: MessageKey, params?: Record<string, string | number>): string {
  const entry = MESSAGES[key];
  let text: string = entry[lang ?? DEFAULT_LANGUAGE] ?? entry[DEFAULT_LANGUAGE];
  if (params) for (const [k, v] of Object.entries(params)) text = text.split(`{${k}}`).join(String(v));
  return text;
}
