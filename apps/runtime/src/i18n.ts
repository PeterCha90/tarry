import { DEFAULT_LANGUAGE, resolveLanguage, type Language } from '@tarry/shared';
import type { Sb } from './supabase.js';

/**
 * Text the runtime itself produces for the user (replies, errors stored on jobs, tool summaries).
 * Model-facing tool descriptions stay as they are; the model answers in the user's language because
 * every system prompt says so (see engines/prompt.ts).
 */
const M = {
  // workspace
  noWorkspaceAllowed: { ko: '허용된 작업 폴더가 없어요', en: 'No workspace folders are allowed' },
  workspaceNotFound: { ko: '작업 폴더를 찾을 수 없어요', en: 'Workspace folder not found' },
  workspaceDenied: { ko: '허용되지 않은 작업 폴더예요', en: 'That workspace folder is not allowed' },

  // processor / jobs
  notesNoAnswer: { ko: '메모장에서는 {agent}가 답하지 않아요', en: '{agent} does not reply in Notes' },
  noEngine: { ko: '사용할 수 있는 AI 엔진이 없어요', en: 'No AI engine is available' },
  engineUnavailableNow: { ko: '{engine} 엔진을 지금 사용할 수 없어요', en: 'The {engine} engine is not available right now' },
  replyNotCreated: { ko: '답변 메시지를 만들지 못했어요: {error}', en: "Couldn't create the reply message: {error}" },
  emptyReply: { ko: '응답을 만들지 못했어요.', en: "Couldn't generate a reply." },
  runtimeAborted: { ko: '런타임이 중단되어 요청을 끝내지 못했어요', en: 'The runtime stopped before the request could finish' },
  interrupted: { ko: 'interrupted: 런타임이 다시 시작되어 중단됐어요', en: 'interrupted: the runtime restarted' },
  handoffTaken: { ko: '{engine}에서 하던 작업을 이어받았어요', en: 'Picked up the work from {engine}' },
  noPriorChat: { ko: '(이전 대화 없음)', en: '(no earlier conversation)' },
  surfaceAction: {
    ko: '[사용자가 화면(surface "{surface}")에서 "{action}" 동작을 실행했어요]\n입력값(JSON): {input}',
    en: '[The user triggered the "{action}" action on a screen (surface "{surface}")]\nInput (JSON): {input}',
  },
  memoryUser: { ko: '사용자', en: 'User' },
  memoryAssistant: { ko: '비서', en: 'Assistant' },

  // job signature verification
  v_wrong_user: { ko: '다른 사용자의 요청이에요', en: "This request belongs to another user" },
  v_unsigned: { ko: '서명이 없는 요청이에요', en: 'This request is not signed' },
  v_unknown_device: { ko: '등록되지 않은 기기의 요청이에요', en: 'This request came from an unregistered device' },
  v_device_revoked: { ko: '해제된 기기의 요청이에요', en: 'This request came from a removed device' },
  v_device_user_mismatch: { ko: '기기와 사용자가 맞지 않아요', en: 'The device does not belong to this user' },
  v_no_public_key: { ko: '기기의 공개 키가 없어요', en: 'The device has no public key' },
  v_bad_signature: { ko: '서명이 올바르지 않아요', en: 'The signature is not valid' },
  v_bad_kind: { ko: '알 수 없는 요청 종류예요', en: 'Unknown request type' },
  v_bad_payload: { ko: '요청 내용이 올바르지 않아요', en: 'The request content is not valid' },
  v_lookup_failed: { ko: '기기 정보를 확인하지 못했어요', en: "Couldn't check the device" },

  // engines
  unknownEngine: { ko: '알 수 없는 엔진: {engine}', en: 'Unknown engine: {engine}' },
  oneShotSystem: {
    ko: '도구를 사용하지 말고 요청한 형식으로만 짧게 답하세요.',
    en: 'Do not use any tools. Reply briefly, only in the requested format.',
  },
  toolError: { ko: '오류: {text}', en: 'Error: {text}' },
  aborted: { ko: '중단됐어요', en: 'Stopped' },
  timedOut: { ko: '시간 제한을 넘겼어요', en: 'Timed out' },
  clipped: { ko: '\n…[{n}자 생략]', en: '\n…[{n} characters omitted]' },
  spawnFailed: { ko: '실행하지 못했어요: {error}', en: "Couldn't start it: {error}" },
  binaryNotFound: { ko: '실행 파일을 찾을 수 없어요: {cmd}', en: 'Executable not found: {cmd}' },
  claudeMissing: { ko: 'Claude Code가 설치돼 있지 않아요', en: 'Claude Code is not installed' },
  anthropicKeyMissing: { ko: 'Anthropic API 키가 설정되지 않았어요', en: 'The Anthropic API key is not set' },
  claudeNoResult: { ko: 'Claude Code가 결과 없이 종료됐어요', en: 'Claude Code exited without a result' },
  codexMissing: { ko: 'Codex가 설치돼 있지 않아요', en: 'Codex is not installed' },
  openaiKeyMissing: { ko: 'OpenAI API 키가 설정되지 않았어요', en: 'The OpenAI API key is not set' },
  codexNoResult: { ko: 'Codex가 결과 없이 종료됐어요 (code {code})', en: 'Codex exited without a result (code {code})' },
  searchDone: { ko: '검색 완료', en: 'Search complete' },
  failedPrefix: { ko: '실패\n{summary}', en: 'Failed\n{summary}' },
  ollamaNoModel: { ko: 'Ollama에 받아둔 모델이 없어요', en: 'Ollama has no downloaded model' },
  toolLoopTooLong: { ko: '도구 호출이 너무 길게 이어졌어요', en: 'The tool calls went on for too long' },
  ollamaConnect: { ko: 'Ollama에 연결하지 못했어요: {error}', en: "Couldn't connect to Ollama: {error}" },
  ollamaHttp: { ko: 'Ollama 오류 {status}: {body}', en: 'Ollama error {status}: {body}' },
  ollamaRead: { ko: 'Ollama 응답을 읽지 못했어요: {error}', en: "Couldn't read Ollama's reply: {error}" },

  // bookmarks (saved replies) and categories
  uncategorized: { ko: '미분류', en: 'Uncategorized' },
  bookmarkDuplicate: { ko: '이미 저장해 둔 링크예요 ({category}).', en: 'You already saved this link ({category}).' },
  bookmarkUncategorized: {
    ko: '미분류로 저장했어요. AI가 연결되면 카테고리를 정해둘게요.',
    en: "Saved as Uncategorized. I'll pick a category once the AI is connected.",
  },
  bookmarkSaved: { ko: '{category} 카테고리에 저장했어요.', en: 'Saved to {category}.' },
  bookmarkFailedOne: { ko: '링크를 저장하지 못했어요. 잠시 뒤 다시 보내주세요.', en: "Couldn't save the link. Please send it again in a moment." },
  bookmarkFailedMany: { ko: '- {url}: 저장하지 못했어요.', en: "- {url}: couldn't save it." },
  bookmarkLimit: { ko: '링크는 한 번에 {max}개까지만 저장해요.', en: 'I can save up to {max} links at a time.' },
  defaultTitle: { ko: '새 대화', en: 'New chat' },

  // tools (user-visible parts)
  confirmApprove: { ko: '승인', en: 'Approve' },
  confirmCancel: { ko: '취소', en: 'Cancel' },
  dateNotUnderstood: { ko: '{field}: 날짜 형식을 이해하지 못했어요 ({value})', en: "{field}: couldn't understand the date ({value})" },
  endBeforeStart: { ko: 'end_at이 start_at보다 빨라요', en: 'end_at is earlier than start_at' },
  todoSaveFailed: { ko: '할 일 저장 실패: {error}', en: "Couldn't save the to-do: {error}" },
  todoReadFailed: { ko: '할 일 조회 실패: {error}', en: "Couldn't read to-dos: {error}" },
  idOrTitleNeeded: { ko: 'id 또는 title 중 하나가 필요해요', en: 'Either id or title is required' },
  noOpenTodoMatches: { ko: '"{title}"에 맞는 미완료 할 일이 없어요', en: 'No open to-do matches "{title}"' },
  manyTodosMatch: { ko: '여러 항목이 맞아요. id로 다시 지정하세요: {list}', en: 'Several items match. Specify one by id: {list}' },
  todoDoneFailed: { ko: '완료 처리 실패: {error}', en: "Couldn't mark it done: {error}" },
  todoNotFound: { ko: '해당 할 일을 찾을 수 없어요', en: 'That to-do was not found' },
  eventSaveFailed: { ko: '일정 저장 실패: {error}', en: "Couldn't save the event: {error}" },
  eventReadFailed: { ko: '일정 조회 실패: {error}', en: "Couldn't read events: {error}" },
  bookmarkReadFailed: { ko: '북마크 조회 실패: {error}', en: "Couldn't read bookmarks: {error}" },
  confirmCardFailed: { ko: '확인 카드를 만들 수 없어요: {error}', en: "Couldn't create the confirmation card: {error}" },
  doNotRun: { ko: '실행하지 마세요.', en: 'Do not run it.' },
  unknownTool: { ko: '알 수 없는 도구: {name}', en: 'Unknown tool: {name}' },
  badArguments: { ko: '인자 오류. 고쳐서 다시 호출하세요:\n{error}', en: 'Invalid arguments. Fix them and call again:\n{error}' },
  toolFailed: { ko: '{name} 실패: {error}', en: '{name} failed: {error}' },
  rendered: { ko: '렌더링했어요: {ids}', en: 'Rendered: {ids}' },

  // /mcp reply and /<skill> rewrite (chat)
  mcpHeader: { ko: 'MCP 서버', en: 'MCP servers' },
  mcpBuiltin: { ko: '- tarry · 기본 제공 · 도구 {n}개', en: '- tarry · built in · {n} tools' },
  mcpBuiltinNoCount: { ko: '- tarry · 기본 제공', en: '- tarry · built in' },
  mcpConnected: { ko: '- {name} · {type} · 연결됨, 도구 {n}개', en: '- {name} · {type} · connected, {n} tools' },
  mcpFailed: { ko: '- {name} · {type} · 실패: {reason}', en: '- {name} · {type} · failed: {reason}' },
  mcpOff: { ko: '- {name} · {type} · 꺼짐', en: '- {name} · {type} · off' },
  mcpPlain: { ko: '- {name} · {type}', en: '- {name} · {type}' },
  mcpReasonTimeout: { ko: '응답이 없어요', en: 'no answer in time' },
  mcpReasonNotFound: { ko: '실행 파일을 찾을 수 없어요', en: 'command not found' },
  mcpReasonNotAllowed: { ko: '실행 권한이 없어요', en: 'not allowed to run' },
  mcpReasonUnreachable: { ko: '연결할 수 없어요', en: 'cannot be reached' },
  mcpReasonHttp: { ko: 'HTTP {status}', en: 'HTTP {status}' },
  mcpReasonExited: { ko: '시작 중에 종료됐어요', en: 'exited while starting' },
  mcpReasonFailed: { ko: '연결하지 못했어요', en: "couldn't connect" },
  mcpNotAvailable: { ko: '사용할 수 없어요', en: 'not available' },
  skillRunOllamaBare: { ko: '다음 스킬 지침을 따라 줘 ({name}):\n\n{body}', en: 'Follow these skill instructions ({name}):\n\n{body}' },
  skillBodyClipped: { ko: '(스킬 지침이 길어서 여기까지만 전달했어요)', en: '(skill instructions cut here because they are long)' },
  skillRunClaude: {
    ko: '`tarry-skills:{name}` 스킬을 Skill 도구로 실행해서 이 요청을 처리해 줘.\n\n{rest}',
    en: 'Use the Skill tool to run the `tarry-skills:{name}` skill for this request.\n\n{rest}',
  },
  skillRunCodex: { ko: '`{name}` 스킬을 써서 이 요청을 처리해 줘.\n\n{rest}', en: 'Use the `{name}` skill for this request.\n\n{rest}' },
  skillRunOllama: {
    ko: '다음 스킬 지침을 따라 줘 ({name}):\n\n{body}\n\n요청:\n{rest}',
    en: 'Follow these skill instructions ({name}):\n\n{body}\n\nRequest:\n{rest}',
  },
} as const satisfies Record<string, Record<Language, string>>;

export type RtKey = keyof typeof M;

/** Runtime text in `lang` (default Korean) with `{name}` placeholders filled. */
export function rt(lang: Language | undefined, key: RtKey, params?: Record<string, string | number>): string {
  const entry = M[key];
  let text: string = entry[lang ?? DEFAULT_LANGUAGE] ?? entry[DEFAULT_LANGUAGE];
  if (params) for (const [k, v] of Object.entries(params)) text = text.split(`{${k}}`).join(String(v));
  return text;
}

/** Both spellings of the "uncategorized" bookmark category (stored per the language at save time). */
export const UNCATEGORIZED_NAMES: readonly string[] = [M.uncategorized.ko, M.uncategorized.en];
export const isUncategorized = (name: string | null | undefined): boolean => !!name && UNCATEGORIZED_NAMES.includes(name);

/** Instruction line added to every engine's system prompt. */
export function languageDirective(lang: Language): string {
  return lang === 'en'
    ? 'Always reply to the user in English, in a short and friendly tone, even if earlier messages, memory or tool output are in Korean (unless the user asks for another language).'
    : '사용자에게는 항상 한국어로 답하세요. 이전 대화, 기억, 도구 출력이 영어여도 마찬가지입니다 (사용자가 다른 언어를 요청하면 따르세요).';
}

// ---- the user's language (profiles.locale), cached --------------------------------------------------

export const LANGUAGE_CACHE_MS = 3 * 60_000;

function systemLocales(): string[] {
  try {
    return [new Intl.DateTimeFormat().resolvedOptions().locale];
  } catch {
    return [];
  }
}

/**
 * Reads `profiles.locale` for the user and caches it for a few minutes. A missing row or a read error keeps the
 * last known value (Korean at first). A NULL locale (never chosen in the app) follows this PC's language.
 */
export class LanguageResolver {
  private cached: { lang: Language; at: number } | null = null;
  private inflight: Promise<Language> | null = null;

  constructor(
    private readonly sb: Sb,
    private readonly userId: string,
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = LANGUAGE_CACHE_MS,
    private readonly devices: () => string[] = systemLocales,
  ) {}

  async get(): Promise<Language> {
    const c = this.cached;
    if (c && this.now() - c.at < this.ttlMs) return c.lang;
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** Drop the cache (e.g. after a settings change is known). */
  invalidate(): void {
    this.cached = null;
  }

  private async load(): Promise<Language> {
    const fallback = this.cached?.lang ?? DEFAULT_LANGUAGE;
    try {
      const { data, error } = await this.sb.from('profiles').select('locale').eq('id', this.userId).maybeSingle();
      if (error || !data) {
        this.cached = { lang: fallback, at: this.now() };
        return fallback;
      }
      const lang = resolveLanguage((data as { locale?: string | null }).locale ?? null, this.devices());
      this.cached = { lang, at: this.now() };
      return lang;
    } catch {
      this.cached = { lang: fallback, at: this.now() };
      return fallback;
    }
  }
}
