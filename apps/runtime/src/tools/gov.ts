// 정부24 tools: the guide, a sealed identity/captcha card, and typing the sealed values into the browser.
// The model only ever gets a `secret_ref`; values go vault -> driver (stdin) and are never returned, logged or rendered.
import { z } from 'zod';
import { BrowserDriverError, BrowserTargetSchema } from '../browser/driver.js';
import { govPlaybook } from '../gov/playbook.js';
import { lastMethod, rememberMethod } from '../gov/prefs.js';
import { rt } from '../i18n.js';
import type { GovField, SecretWait } from '../secrets/vault.js';
import { defineTool, fail, ok, type ToolContext, type ToolResult } from './types.js';

/** How long request_identity / request_captcha wait for the user. */
export const GOV_INPUT_WAIT_MS = 600_000;

const json = (v: unknown) => JSON.stringify(v);

const IDENTITY_FIELDS = ['name', 'birthdate', 'phone', 'carrier'] as const;
const GOV_FIELDS = ['name', 'birthdate', 'phone', 'carrier', 'captcha'] as const;
const FORMATS = ['phone_prefix', 'phone_rest', 'carrier_code_gov24'] as const;
type Format = (typeof FORMATS)[number];

const FORMAT_FIELD: Record<Format, GovField> = {
  phone_prefix: 'phone',
  phone_rest: 'phone',
  carrier_code_gov24: 'carrier',
};

const CARRIER_CODES: Record<string, string> = {
  SKT: 'S',
  KT: 'K',
  'LG U+': 'L',
  '알뜰폰 SKT': 'SA',
  '알뜰폰 KT': 'KA',
  '알뜰폰 LG U+': 'LA',
};

/** Turns a stored value into what the site wants; null when it does not fit. */
function formatValue(format: Format, value: string): string | null {
  if (format === 'carrier_code_gov24') return CARRIER_CODES[value.trim()] ?? null;
  const digits = value.replace(/\D/g, '');
  if (!/^01[016789]\d{8}$/.test(digits)) return null; // prefix is always a select option, rest is always 8 digits
  return format === 'phone_prefix' ? digits.slice(0, 3) : digits.slice(3);
}

/** The privacy policy's section on this feature takes effect 2026-12-21 (Asia/Seoul), 7 days after it was posted. */
export const GOV_OPENS_AT = Date.parse('2026-12-21T00:00:00+09:00');

function notOpenYet(ctx: ToolContext): ToolResult | null {
  return ctx.now().getTime() < (ctx.govOpensAt ?? GOV_OPENS_AT) ? fail(rt(ctx.lang, 'govNotOpenYet')) : null;
}

function needsBrowser(ctx: ToolContext): ToolResult | null {
  return !ctx.vault || !ctx.driver ? fail(rt(ctx.lang, 'govUnavailable')) : null;
}

/** Maps what the vault woke up with to a tool result (submitted is handled by the caller). */
function notSubmitted(ctx: ToolContext, w: Exclude<SecretWait, { kind: 'submitted' }>): ToolResult {
  if (w.kind === 'invalid') return fail(rt(ctx.lang, 'govInvalidInput'));
  return fail(json({ decision: w.kind }));
}

const govDocGuide = defineTool({
  name: 'gov_doc_guide',
  description:
    '공공기관 서류(주민등록등본 등)를 떼 달라고 할 때 가장 먼저 호출한다. 그 사이트의 진행 안내문과 이 PC에서 쓸 수 있는 브라우저({ browser: "ego" | "aside" | null })를 돌려준다. null이면 ego lite 설치를 권하고 멈춘다.',
  schema: z.object({ site: z.literal('gov24') }),
  async handler(ctx, a) {
    const closed = notOpenYet(ctx);
    if (closed) return closed;
    const browser = ctx.browser ?? null;
    return ok(`${json({ browser })}\n\n${govPlaybook(a.site, ctx.lang ?? 'ko', browser)}`);
  },
});

const requestIdentity = defineTool({
  name: 'request_identity',
  description:
    '사용자에게 본인 확인 정보(이름, 생년월일, 휴대폰, 통신사)와 인증 방법을 묻는 보안 카드를 보여 주고 기다린다(최대 10분). ' +
    '값은 모델에게 오지 않는다. 결과는 { secret_ref, method, fields }이고, 값은 browser_fill_secret으로만 채운다. 취소/시간 초과면 { decision }.',
  schema: z.object({
    site: z.literal('gov24'),
    document: z.string().trim().min(1).max(100),
    methods: z.array(z.object({ id: z.string().trim().min(1).max(100), label: z.string().trim().min(1).max(100) })).min(1).max(20),
    fields: z
      .array(z.enum(IDENTITY_FIELDS))
      .min(1)
      .max(4)
      .refine((f) => new Set(f).size === f.length, 'fields must not repeat'),
  }),
  async handler(ctx, a) {
    const closed = notOpenYet(ctx);
    if (closed) return closed;
    const unavailable = needsBrowser(ctx);
    if (unavailable) return unavailable;
    const vault = ctx.vault!;
    const last = ctx.stateDir ? await lastMethod(ctx.stateDir) : null;
    const recommended = last !== null && a.methods.some((m) => m.id === last) ? last : undefined;
    const ordered = recommended ? [...a.methods.filter((m) => m.id === recommended), ...a.methods.filter((m) => m.id !== recommended)] : a.methods;
    const methods = ordered.slice(0, 12); // the card takes at most 12; the remembered one is already first
    const { surfaceId, result } = ctx.render.secureSurface({
      component: 'IdentityRequest',
      title: rt(ctx.lang, 'govIdentityTitle'),
      site: a.site,
      document: a.document,
      methods,
      ...(recommended ? { recommended } : {}),
      fields: a.fields,
    });
    if (result.isError) return fail(rt(ctx.lang, 'govCardFailed', { error: result.text }));
    const w = await vault.wait(surfaceId, ctx.runId, ctx.govWaitMs ?? GOV_INPUT_WAIT_MS, ctx.signal);
    if (w.kind !== 'submitted') return notSubmitted(ctx, w);
    const { ref, method, fields } = w.entry;
    const offered = method !== null && methods.some((m) => m.id === method) ? method : null;
    if (ctx.stateDir && offered) {
      await rememberMethod(ctx.stateDir, offered).catch(() => undefined); // a preference, not worth failing the request
    }
    return ok(json({ secret_ref: ref, method: offered, fields }));
  },
});

const requestCaptcha = defineTool({
  name: 'request_captcha',
  description:
    '사이트의 보안문자 그림을 찍어 사용자에게 보여 주고 사용자가 입력한 글자를 기다린다(최대 10분). 결과는 { secret_ref, fields: ["captcha"] }이고, 글자는 browser_fill_secret(field "captcha")으로 채운다. 직접 풀지 않는다.',
  schema: z.object({
    target: BrowserTargetSchema,
    image_selector: z.string().trim().min(1).max(300),
  }),
  async handler(ctx, a) {
    const closed = notOpenYet(ctx);
    if (closed) return closed;
    const unavailable = needsBrowser(ctx);
    if (unavailable) return unavailable;
    let png: Uint8Array;
    try {
      png = await ctx.driver!.screenshotElement(a.target, a.image_selector);
    } catch (e) {
      const step = e instanceof BrowserDriverError ? e.step : 'failed';
      return fail(rt(ctx.lang, 'govCaptchaFailed', { step }));
    }
    const image = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    if (image.length > 280_000) return fail(rt(ctx.lang, 'govImageTooLarge'));
    const { surfaceId, result } = ctx.render.secureSurface({
      component: 'CaptchaRequest',
      title: rt(ctx.lang, 'govCaptchaTitle'),
      image,
    });
    if (result.isError) return fail(rt(ctx.lang, 'govCardFailed', { error: result.text }));
    const w = await ctx.vault!.wait(surfaceId, ctx.runId, ctx.govWaitMs ?? GOV_INPUT_WAIT_MS, ctx.signal);
    if (w.kind !== 'submitted') return notSubmitted(ctx, w);
    return ok(json({ secret_ref: w.entry.ref, fields: w.entry.fields }));
  },
});

const browserFillSecret = defineTool({
  name: 'browser_fill_secret',
  description:
    'request_identity/request_captcha로 받은 값을 브라우저 칸에 직접 입력한다. 모델은 값을 보지 못하고 { filled: true }만 받는다. ' +
    'format: phone_prefix(전화번호 앞 3자리), phone_rest(나머지 숫자), carrier_code_gov24(통신사 -> S/K/L/SA/KA/LA).',
  schema: z.object({
    secret_ref: z.string().trim().min(1).max(100),
    field: z.enum(GOV_FIELDS),
    target: BrowserTargetSchema,
    selector: z.string().trim().min(1).max(300),
    format: z.enum(FORMATS).optional(),
  }),
  async handler(ctx, a) {
    const closed = notOpenYet(ctx);
    if (closed) return closed;
    const unavailable = needsBrowser(ctx);
    if (unavailable) return unavailable;
    if (a.format && FORMAT_FIELD[a.format] !== a.field) {
      return fail(rt(ctx.lang, 'govFormatMismatch', { format: a.format, field: a.field }));
    }
    const raw = ctx.vault!.value(a.secret_ref, a.field);
    if (raw === null) return fail(rt(ctx.lang, 'govSecretGone'));
    const value = a.format ? formatValue(a.format, raw) : a.field === 'birthdate' ? (/^\d{8}$/.test(raw) ? raw : null) : raw;
    if (value === null) return fail(rt(ctx.lang, 'govFormatBadValue', { format: a.format ?? 'YYYYMMDD', field: a.field }));
    try {
      await ctx.driver!.fill(a.target, a.selector, value);
    } catch (e) {
      // Report the step only: never the error text, never the value.
      const step = e instanceof BrowserDriverError ? e.step : 'failed';
      if (step === 'origin') return fail(rt(ctx.lang, 'govFillOrigin'));
      return fail(rt(ctx.lang, 'govFillFailed', { step, hint: rt(ctx.lang, step === 'not_found' ? 'govHintNotFound' : step === 'aside_no_stdin' ? 'govHintAsideNoStdin' : 'govHintOther') }));
    }
    return ok(json({ filled: true }));
  },
});

export const govTools = [govDocGuide, requestIdentity, requestCaptcha, browserFillSecret];
