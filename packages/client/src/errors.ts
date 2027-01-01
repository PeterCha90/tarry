import { DEFAULT_LANGUAGE, type Language } from '@tarry/shared';
import { tr } from './messages.js';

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
  | 'note_not_found'
  | 'reminder_limit_exceeded'
  | 'subscription_expired'
  | 'invalid_password'
  | 'invalid_otp'
  | 'password_required'
  | 'otp_required'
  | 'too_many_attempts'
  | 'core_changed'
  | 'invalid_redirect_uri'
  | 'provider_disabled'
  | 'oauth_cancelled'
  | 'function_unavailable'
  | 'validation'
  | 'timeout'
  | 'job_failed'
  | 'relay_unavailable'
  | 'file_too_large'
  | 'device_limit_reached'
  | 'device_revoked'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'blocked_url'
  | 'invalid_url'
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
  'subscription_expired',
  'device_limit_reached',
  'device_revoked',
];

/** Error type thrown by every @tarry/client API. `code` is stable and safe to branch on. */
export class TarryError extends Error {
  readonly code: TarryErrorCode;
  override readonly cause?: unknown;
  /** Extra fields of an edge-function error body (e.g. `retry_after_seconds`). */
  readonly details: Record<string, unknown>;
  constructor(code: TarryErrorCode, message?: string, cause?: unknown, details: Record<string, unknown> = {}) {
    super(message ?? code);
    this.name = 'TarryError';
    this.code = code;
    this.cause = cause;
    this.details = details;
  }
}

const ALL_CODES: ReadonlySet<string> = new Set<TarryErrorCode>([
  ...SERVER_CODES,
  'reauth_required',
  'invalid_password',
  'invalid_otp',
  'password_required',
  'otp_required',
  'too_many_attempts',
  'core_changed',
  'invalid_redirect_uri',
  'device_not_found',
  'quota_exceeded',
  'rate_limited',
  'blocked_url',
  'invalid_url',
]);

/** Converts a `functions.invoke` error (body `{ error, message, ...extra }`) into a TarryError. */
export async function fromFunctionError(err: unknown): Promise<TarryError> {
  const e = (err ?? {}) as { context?: unknown; name?: string; message?: string };
  const ctx = e.context as { status?: number; clone?: () => { json(): Promise<unknown> }; json?: () => Promise<unknown> } | undefined;
  if (ctx && (typeof ctx.json === 'function' || typeof ctx.clone === 'function')) {
    try {
      const body = (await (ctx.clone ? ctx.clone().json() : (ctx.json as () => Promise<unknown>)())) as Record<string, unknown>;
      if (typeof body?.error === 'string') {
        const { error: code, message, ...rest } = body;
        const known = ALL_CODES.has(code);
        return new TarryError(known ? (code as TarryErrorCode) : 'unknown', typeof message === 'string' ? message : code, err, {
          serverCode: code,
          status: ctx.status,
          ...rest,
        });
      }
    } catch {
      /* body was not JSON: fall through */
    }
    if (ctx.status === 404) return new TarryError('function_unavailable', e.message, err, { status: 404 });
  }
  if (e.name === 'FunctionsFetchError' || e.name === 'FunctionsRelayError') {
    return new TarryError('function_unavailable', e.message, err);
  }
  return toTarryError(err);
}

/** User-facing message for an error, in `lang` (default Korean). */
export function describeError(err: unknown, lang: Language = DEFAULT_LANGUAGE): string {
  const code = err instanceof TarryError ? err.code : 'unknown';
  switch (code) {
    case 'not_authenticated':
    case 'reauth_required':
    case 'core_offline':
    case 'core_device_exists':
    case 'no_core_device':
    case 'invalid_pairing_code':
    case 'pairing_code_expired':
    case 'device_not_active':
    case 'reminder_limit_exceeded':
    case 'subscription_expired':
    case 'invalid_password':
    case 'invalid_otp':
    case 'too_many_attempts':
    case 'timeout':
    case 'file_too_large':
    case 'note_not_found':
    case 'provider_disabled':
    case 'device_limit_reached':
    case 'device_revoked':
    case 'quota_exceeded':
      return tr(lang, `e_${code}`);
    default:
      return tr(lang, 'e_unknown');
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
  // the relay reports a full drawer as a code, not in the message
  if (e.code === 'quota_exceeded') return new TarryError('quota_exceeded', message, err);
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
