export type TarryErrorCode =
  | 'not_authenticated'
  | 'reauth_required'
  | 'core_offline'
  | 'no_device_key'
  | 'device_not_registered'
  | 'core_device_exists'
  | 'core_device_must_be_pc'
  | 'no_core_device'
  | 'not_core_device'
  | 'invalid_pairing_code'
  | 'pairing_code_expired'
  | 'core_device_unavailable'
  | 'invalid_device_type'
  | 'device_not_active'
  | 'device_not_found'
  | 'conversation_not_found'
  | 'reminder_limit_exceeded'
  | 'validation'
  | 'timeout'
  | 'job_failed'
  | 'relay_unavailable'
  | 'file_too_large'
  | 'unsupported'
  | 'unknown';

const SERVER_CODES: readonly TarryErrorCode[] = [
  'not_authenticated',
  'core_device_exists',
  'core_device_must_be_pc',
  'no_core_device',
  'not_core_device',
  'invalid_pairing_code',
  'pairing_code_expired',
  'core_device_unavailable',
  'invalid_device_type',
  'device_not_active',
  'device_not_found',
  'conversation_not_found',
  'reminder_limit_exceeded',
];

/** Error type thrown by every @tarry/client API. `code` is stable and safe to branch on. */
export class TarryError extends Error {
  readonly code: TarryErrorCode;
  override readonly cause?: unknown;
  constructor(code: TarryErrorCode, message?: string, cause?: unknown) {
    super(message ?? code);
    this.name = 'TarryError';
    this.code = code;
    this.cause = cause;
  }
}

/** Korean, user-facing message for an error code. */
export function describeError(err: unknown): string {
  const code = err instanceof TarryError ? err.code : 'unknown';
  switch (code) {
    case 'not_authenticated':
      return '로그인이 필요해요';
    case 'reauth_required':
      return '보안을 위해 비밀번호와 이메일 인증 코드를 다시 확인해야 해요';
    case 'core_offline':
      return 'PC가 오프라인이에요';
    case 'core_device_exists':
      return '이미 Core PC가 등록되어 있어요';
    case 'no_core_device':
      return '등록된 Core PC가 없어요';
    case 'invalid_pairing_code':
      return '연동 코드가 올바르지 않아요';
    case 'pairing_code_expired':
      return '연동 코드가 만료됐어요. 새 코드를 만들어 주세요';
    case 'device_not_active':
      return '해제된 기기예요';
    case 'reminder_limit_exceeded':
      return '알림은 항목당 최대 5개까지 추가할 수 있어요';
    case 'timeout':
      return '응답이 늦어지고 있어요';
    case 'file_too_large':
      return '파일은 100MB까지 보낼 수 있어요';
    default:
      return '문제가 생겼어요. 잠시 후 다시 시도해 주세요';
  }
}

interface ErrorLike {
  message?: string;
  code?: string;
  details?: string | null;
  status?: number;
  name?: string;
}

/** Normalize a PostgREST / GoTrue / functions error into a TarryError. */
export function toTarryError(err: unknown): TarryError {
  if (err instanceof TarryError) return err;
  const e = (err ?? {}) as ErrorLike;
  const message = typeof e.message === 'string' ? e.message : String(err);
  const found = SERVER_CODES.find((c) => message.includes(c));
  if (found) return new TarryError(found, message, err);
  if (message.includes('JWT') || e.status === 401) return new TarryError('not_authenticated', message, err);
  return new TarryError('unknown', message, err);
}

/** Unwrap a `{ data, error }` supabase result. */
export function unwrap<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw toTarryError(res.error);
  if (res.data === null) throw new TarryError('unknown', 'empty response');
  return res.data;
}

/** Unwrap a result that may legitimately be empty. */
export function unwrapMaybe<T>(res: { data: T | null; error: unknown }): T | null {
  if (res.error) throw toTarryError(res.error);
  return res.data;
}

/** Unwrap a result with no data (deletes, updates without returning). */
export function unwrapVoid(res: { error: unknown }): void {
  if (res.error) throw toTarryError(res.error);
}
