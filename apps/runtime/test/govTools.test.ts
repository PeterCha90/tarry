import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserDriverError, type BrowserDriver, type BrowserTarget } from '../src/browser/driver.js';
import { govPlaybook } from '../src/gov/playbook.js';
import { lastMethod, rememberMethod } from '../src/gov/prefs.js';
import { SecretVault } from '../src/secrets/vault.js';
import { callTool } from '../src/tools/handlers.js';
import { makeToolContext } from './helpers/tool-context.js';

const parse = (r: { text: string }) => JSON.parse(r.text);
const tick = () => new Promise((r) => setTimeout(r, 10));
const TARGET: BrowserTarget = { browser: 'ego', spaceId: 1, page: 'main', frame: 'iframe[src="/simpleCert.html"]' };
const ID_ARGS = {
  site: 'gov24',
  document: '주민등록표 등본',
  methods: [
    { id: 'kakao', label: '카카오톡' },
    { id: 'naver', label: '네이버' },
    { id: 'toss', label: '토스' },
  ],
  fields: ['name', 'phone'],
};
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function fakeDriver(over: Partial<BrowserDriver> = {}) {
  const fills: Array<{ target: BrowserTarget; selector: string; value: string }> = [];
  const driver: BrowserDriver = {
    async fill(target, selector, value) {
      fills.push({ target, selector, value });
    },
    async screenshotElement() {
      return PNG;
    },
    ...over,
  };
  return { driver, fills };
}

function setup(over: Record<string, unknown> = {}) {
  const vault = new SecretVault();
  const { driver, fills } = fakeDriver();
  const stateDir = mkdtempSync(join(tmpdir(), 'tarry-gov-'));
  const t = makeToolContext(undefined, { vault, driver, stateDir, browser: 'ego', ...over });
  return { ...t, vault, fills, stateDir };
}

const surfaceOf = (render: { records(): Array<{ surfaceId: string; operations: unknown[] }> }) => {
  const rec = render.records().at(-1)!;
  const comp = (rec.operations[1] as any).updateComponents.components[0];
  return { surfaceId: rec.surfaceId, comp };
};

afterEach(() => vi.useRealTimers());

describe('gov_doc_guide', () => {
  it('without a browser: install notice and { browser: null }', async () => {
    const { ctx } = setup({ browser: null });
    const r = await callTool(ctx, 'gov_doc_guide', { site: 'gov24' });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain('ego lite');
    expect(r.text.split('\n')[0]).toBe(JSON.stringify({ browser: null }));
    expect(r.text).not.toContain('browser_fill_secret');
  });

  it('with ego: the playbook names the tools, folder and the spike facts', async () => {
    const { ctx } = setup();
    const r = await callTool(ctx, 'gov_doc_guide', { site: 'gov24' });
    expect(r.text.split('\n')[0]).toBe(JSON.stringify({ browser: 'ego' }));
    for (const s of [
      'browser_fill_secret',
      'request_captcha',
      'request_identity',
      'save_to_storage',
      '서류',
      'https://plus.gov.kr',
      '/simpleCert.html',
      '#oacx_name',
      '#oacx_birth',
      'select[data-id=oacx_phone1]',
      '#oacx_phone2',
      'select[data-id=oacx_phone0]',
      'phone_prefix',
      'phone_rest',
      'carrier_code_gov24',
      '#totalAgree',
      '#oacx-request-btn-pc',
      'button.basic.sky.w70',
      'timeout_sec: 300',
      '신한인증서',
      '우리인증서',
    ]) {
      expect(r.text, s).toContain(s);
    }
  });

  it('English playbook uses "Documents" and the Aside target shape', () => {
    const en = govPlaybook('gov24', 'en', 'aside');
    expect(en).toContain('Documents');
    expect(en).toContain('targetId');
    expect(en).toContain('timeout_sec: 300');
    expect(en).toContain('browser_fill_secret');
  });
});

describe('prefs', () => {
  it('round-trips, creates the dir, tolerates missing and corrupt files', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'tarry-gov-')), 'nested', 'state');
    expect(await lastMethod(dir)).toBeNull();
    await rememberMethod(dir, 'naver');
    expect(JSON.parse(readFileSync(join(dir, 'gov.json'), 'utf8'))).toEqual({ lastMethod: 'naver' });
    expect(await lastMethod(dir)).toBe('naver');
    writeFileSync(join(dir, 'gov.json'), '{not json');
    expect(await lastMethod(dir)).toBeNull();
    writeFileSync(join(dir, 'gov.json'), '{"lastMethod": 5}');
    expect(await lastMethod(dir)).toBeNull();
  });
});

describe('request_identity', () => {
  it('puts the remembered method first, returns only ref/method/fields, remembers the pick', async () => {
    const { ctx, render, vault, stateDir } = setup();
    await rememberMethod(stateDir, 'naver');
    const p = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    const { surfaceId, comp } = surfaceOf(render);
    expect(surfaceId.startsWith('secure-')).toBe(true);
    expect(comp.component).toBe('IdentityRequest');
    expect(comp.methods.map((m: { id: string }) => m.id)).toEqual(['naver', 'kakao', 'toss']);
    expect(comp.recommended).toBe('naver');
    expect(comp.fields).toEqual(['name', 'phone']);
    expect(comp.site).toBe('gov24');

    expect(vault.submit(surfaceId, { method: 'kakao', values: { name: '김태리', phone: '01012345678' } })).toBe(true);
    const r = await p;
    expect(r.isError).toBeUndefined();
    const out = parse(r);
    expect(out).toEqual({ secret_ref: expect.any(String), method: 'kakao', fields: ['name', 'phone'] });
    expect(r.text).not.toContain('김태리');
    expect(r.text).not.toContain('0101');
    expect(JSON.stringify(render.records())).not.toContain('김태리');
    expect(JSON.stringify(render.records())).not.toContain('01012345678');
    expect(await lastMethod(stateDir)).toBe('kakao');
  });

  it('without a remembered method there is no recommendation', async () => {
    const { ctx, render, vault } = setup();
    const p = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    const { surfaceId, comp } = surfaceOf(render);
    expect(comp.recommended).toBeUndefined();
    expect(comp.methods[0].id).toBe('kakao');
    vault.cancel(surfaceId);
    await p;
  });

  it('trims 13 offered methods to 12 with the remembered one first; unoffered method comes back null', async () => {
    const { ctx, render, vault, stateDir } = setup();
    const methods = Array.from({ length: 13 }, (_, i) => ({ id: `m${i}`, label: `방법${i}` }));
    await rememberMethod(stateDir, 'm12');
    const p = callTool(ctx, 'request_identity', { ...ID_ARGS, methods });
    await tick();
    const { surfaceId, comp } = surfaceOf(render);
    expect(comp.methods).toHaveLength(12);
    expect(comp.methods[0].id).toBe('m12');
    vault.submit(surfaceId, { method: 'm11', values: { name: '김태리' } }); // trimmed away: not offered
    expect(parse(await p).method).toBeNull();
    expect(await lastMethod(stateDir)).toBe('m12');
  });

  it('ignores a remembered method the page does not offer', async () => {
    const { ctx, render, vault, stateDir } = setup();
    await rememberMethod(stateDir, 'gone');
    const p = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    const { surfaceId, comp } = surfaceOf(render);
    expect(comp.recommended).toBeUndefined();
    vault.cancel(surfaceId);
    await p;
  });

  it('timeout, cancel and invalid are reported without a ref', async () => {
    const { ctx, render, vault } = setup({ govWaitMs: 30 });
    const t = await callTool(ctx, 'request_identity', ID_ARGS);
    expect(t.isError).toBe(true);
    expect(parse(t)).toEqual({ decision: 'timeout' });

    const p = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    vault.cancel(surfaceOf(render).surfaceId);
    expect(parse(await p)).toEqual({ decision: 'cancelled' });

    const q = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    vault.invalid(surfaceOf(render).surfaceId);
    const inv = await q;
    expect(inv.isError).toBe(true);
    expect(inv.text).toContain('다시 입력');
  });

  it('a run ending aborts the wait', async () => {
    const ac = new AbortController();
    const { ctx } = setup({ signal: ac.signal });
    const p = callTool(ctx, 'request_identity', ID_ARGS);
    await tick();
    ac.abort();
    expect(parse(await p)).toEqual({ decision: 'aborted' });
  });

  it('errors when there is no vault or driver, and rejects unknown fields', async () => {
    const { ctx } = makeToolContext(undefined, { browser: null });
    const r = await callTool(ctx, 'request_identity', ID_ARGS);
    expect(r.isError).toBe(true);
    const s = setup();
    const bad = await callTool(s.ctx, 'request_identity', { ...ID_ARGS, fields: ['rrn_back'] });
    expect(bad.isError).toBe(true);
  });
});

describe('request_captcha', () => {
  it('shows the element screenshot as a data URL and returns only the ref', async () => {
    const { ctx, render, vault } = setup();
    const p = callTool(ctx, 'request_captcha', { target: TARGET, image_selector: '#captcha' });
    await tick();
    const { surfaceId, comp } = surfaceOf(render);
    expect(comp.component).toBe('CaptchaRequest');
    expect(comp.image).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    vault.submit(surfaceId, { values: { captcha: 'a1b2c3' } });
    const r = await p;
    expect(parse(r)).toEqual({ secret_ref: expect.any(String), fields: ['captcha'] });
    expect(r.text).not.toContain('a1b2c3');
    expect(JSON.stringify(render.records())).not.toContain('a1b2c3');
  });

  it('driver failure reports the step; no vault means an error', async () => {
    const { driver } = fakeDriver({
      async screenshotElement() {
        throw new BrowserDriverError('not_found', 'x');
      },
    });
    const { ctx } = setup({ driver });
    const r = await callTool(ctx, 'request_captcha', { target: TARGET, image_selector: '#c' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('not_found');
    const none = makeToolContext();
    expect((await callTool(none.ctx, 'request_captcha', { target: TARGET, image_selector: '#c' })).isError).toBe(true);
  });

  it('an oversize image is refused before any card', async () => {
    const { driver } = fakeDriver({ screenshotElement: async () => new Uint8Array(250_000) });
    const { ctx, render } = setup({ driver });
    const r = await callTool(ctx, 'request_captcha', { target: TARGET, image_selector: '#c' });
    expect(r.isError).toBe(true);
    expect(render.records()).toHaveLength(0);
  });
});

describe('browser_fill_secret', () => {
  async function submitted(s: ReturnType<typeof setup>, values: Record<string, string>) {
    const p = callTool(s.ctx, 'request_identity', ID_ARGS);
    await tick();
    s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values });
    return parse(await p).secret_ref as string;
  }
  const fill = (s: ReturnType<typeof setup>, secret_ref: string, field: string, selector: string, format?: string) =>
    callTool(s.ctx, 'browser_fill_secret', { secret_ref, field, target: TARGET, selector, ...(format ? { format } : {}) });

  it('fills the stored value through the driver and answers { filled: true }', async () => {
    const s = setup();
    const ref = await submitted(s, { name: '김태리', phone: '01012345678' });
    const r = await fill(s, ref, 'name', '#name');
    expect(parse(r)).toEqual({ filled: true });
    expect(r.text).not.toContain('김태리');
    expect(s.fills).toEqual([{ target: TARGET, selector: '#name', value: '김태리' }]);
  });

  it('formats: phone_prefix, phone_rest, carrier_code_gov24', async () => {
    const s = setup();
    const ref = await submitted(s, { phone: '010-1234-5678', carrier: 'LG U+' });
    await fill(s, ref, 'phone', '#p1', 'phone_prefix');
    await fill(s, ref, 'phone', '#p2', 'phone_rest');
    await fill(s, ref, 'carrier', '#c', 'carrier_code_gov24');
    expect(s.fills.map((f) => f.value)).toEqual(['010', '12345678', 'L']);
  });

  it.each([
    ['SKT', 'S'],
    ['KT', 'K'],
    ['LG U+', 'L'],
    ['알뜰폰 SKT', 'SA'],
    ['알뜰폰 KT', 'KA'],
    ['알뜰폰 LG U+', 'LA'],
  ])('carrier %s -> %s', async (carrier, code) => {
    const s = setup();
    const p = callTool(s.ctx, 'request_identity', { ...ID_ARGS, fields: ['carrier'] });
    await tick();
    s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values: { carrier } });
    const ref = parse(await p).secret_ref;
    await fill(s, ref, 'carrier', '#c', 'carrier_code_gov24');
    expect(s.fills[0]!.value).toBe(code);
  });

  it('a format that does not fit the field is an error with no driver call', async () => {
    const s = setup();
    const ref = await submitted(s, { name: '김태리', phone: '01012345678' });
    for (const [field, format] of [
      ['name', 'phone_prefix'],
      ['name', 'carrier_code_gov24'],
      ['phone', 'carrier_code_gov24'],
    ] as const) {
      const r = await fill(s, ref, field, '#x', format);
      expect(r.isError, `${field}/${format}`).toBe(true);
    }
    expect(s.fills).toHaveLength(0);
  });

  it('phones must be 01[016789] + 8 digits; birthdate without format must be 8 digits', async () => {
    for (const phone of ['0101234567', '821012345678', '010123456789', '01212345678']) {
      const s = setup();
      const p = callTool(s.ctx, 'request_identity', { ...ID_ARGS, fields: ['phone'] });
      await tick();
      s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values: { phone } });
      const ref = parse(await p).secret_ref;
      expect((await fill(s, ref, 'phone', '#a', 'phone_prefix')).isError, phone).toBe(true);
      expect((await fill(s, ref, 'phone', '#b', 'phone_rest')).isError, phone).toBe(true);
      expect(s.fills).toHaveLength(0);
    }
    const s = setup();
    const p = callTool(s.ctx, 'request_identity', { ...ID_ARGS, fields: ['birthdate'] });
    await tick();
    s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values: { birthdate: '1990-01-01' } });
    const ref = parse(await p).secret_ref;
    expect((await fill(s, ref, 'birthdate', '#bd')).isError).toBe(true);
    expect(s.fills).toHaveLength(0);
    const g = setup();
    const q = callTool(g.ctx, 'request_identity', { ...ID_ARGS, fields: ['birthdate'] });
    await tick();
    g.vault.submit(surfaceOf(g.render).surfaceId, { method: 'kakao', values: { birthdate: '19900101' } });
    await fill(g, parse(await q).secret_ref, 'birthdate', '#bd');
    expect(g.fills[0]!.value).toBe('19900101');
  });

  it('aside_no_stdin gets its own hint', async () => {
    const { driver } = fakeDriver({
      async fill() {
        throw new BrowserDriverError('aside_no_stdin', 'x');
      },
    });
    const s = setup({ driver });
    const p = callTool(s.ctx, 'request_identity', ID_ARGS);
    await tick();
    s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values: { name: '김태리' } });
    const r = await fill(s, parse(await p).secret_ref, 'name', '#n');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('ego lite');
  });

  it('a stored value that does not fit the format is an error with no driver call', async () => {
    const s = setup();
    const p = callTool(s.ctx, 'request_identity', { ...ID_ARGS, fields: ['phone', 'carrier'] });
    await tick();
    s.vault.submit(surfaceOf(s.render).surfaceId, { method: 'kakao', values: { phone: '123', carrier: '모름' } });
    const ref = parse(await p).secret_ref;
    expect((await fill(s, ref, 'phone', '#a', 'phone_rest')).isError).toBe(true);
    expect((await fill(s, ref, 'carrier', '#b', 'carrier_code_gov24')).isError).toBe(true);
    expect(s.fills).toHaveLength(0);
  });

  it('unknown or expired refs, and fields not submitted, are errors with no driver call', async () => {
    const s = setup();
    const ref = await submitted(s, { name: '김태리' });
    const unknown = await fill(s, 'nope', 'name', '#name');
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('request_identity');
    expect((await fill(s, ref, 'birthdate', '#b')).isError).toBe(true);
    s.vault.wipe(ref);
    expect((await fill(s, ref, 'name', '#name')).isError).toBe(true);
    expect(s.fills).toHaveLength(0);
  });

  it('driver failure: the error names the step only, never the value', async () => {
    for (const step of ['not_found', 'timeout'] as const) {
      const { driver } = fakeDriver({
        async fill() {
          throw new BrowserDriverError(step, '김태리 못 찾음');
        },
      });
      const s = setup({ driver });
      const ref = await submitted(s, { name: '김태리' });
      const r = await fill(s, ref, 'name', '#name');
      expect(r.isError).toBe(true);
      expect(r.text).toContain(step);
      expect(r.text).not.toContain('김태리');
    }
    const { driver } = fakeDriver({
      async fill() {
        throw new Error('김태리 boom');
      },
    });
    const s = setup({ driver });
    const ref = await submitted(s, { name: '김태리' });
    const r = await fill(s, ref, 'name', '#name');
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain('김태리');
  });

  it('a page off gov.kr is a plain refusal that echoes nothing', async () => {
    const { driver } = fakeDriver({
      async fill() {
        throw new BrowserDriverError('origin', '김태리 evil.com');
      },
    });
    const s = setup({ driver });
    const ref = await submitted(s, { name: '김태리' });
    const r = await fill(s, ref, 'name', '#name');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('gov.kr');
    expect(r.text).not.toContain('김태리');
    expect(r.text).not.toContain('evil.com');
    expect(r.text).not.toContain('#name');
  });

  it('without a driver it is an error', async () => {
    const { ctx } = makeToolContext(undefined, { vault: new SecretVault() });
    const r = await callTool(ctx, 'browser_fill_secret', { secret_ref: 'x', field: 'name', target: TARGET, selector: '#n' });
    expect(r.isError).toBe(true);
  });
});

describe('confirm_action timeout_sec', () => {
  it('waits timeout_sec seconds, then reports timeout', async () => {
    vi.useFakeTimers();
    const { ctx } = makeToolContext(undefined, { confirmTimeoutMs: 1000 });
    let done = false;
    const p = callTool(ctx, 'confirm_action', { title: 't', description: 'd', timeout_sec: 300 }).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(299_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    const r = await p;
    expect(r.isError).toBe(true);
    expect(parse(r).decision).toBe('timeout');
  });

  it('rejects timeout_sec outside 30..600', async () => {
    const { ctx } = makeToolContext();
    for (const timeout_sec of [10, 601, 45.5]) {
      const r = await callTool(ctx, 'confirm_action', { title: 't', description: 'd', timeout_sec });
      expect(r.isError, String(timeout_sec)).toBe(true);
    }
  });
});

describe('opening date', () => {
  it('every 정부24 tool says when it opens before 2026-12-21 (Seoul)', async () => {
    const { GOV_OPENS_AT } = await import('../src/tools/gov.js');
    expect(new Date(GOV_OPENS_AT).toISOString()).toBe('2026-12-20T15:00:00.000Z');
    const { ctx } = makeToolContext(undefined, { govOpensAt: undefined, now: () => new Date('2026-12-20T14:59:59Z'), vault: new SecretVault() });
    const target = { browser: 'ego', spaceId: 1, page: 'p1' };
    const calls: [string, Record<string, unknown>][] = [
      ['gov_doc_guide', { site: 'gov24' }],
      ['request_identity', { site: 'gov24', document: '주민등록등본', methods: [{ id: 'kakao', label: '카카오톡' }], fields: ['name'] }],
      ['request_captcha', { target, image_selector: '#cap' }],
      ['browser_fill_secret', { secret_ref: 'x', field: 'name', target, selector: '#oacx_name' }],
    ];
    for (const [name, args] of calls) {
      const r = await callTool(ctx, name, args);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toContain('12월 21일');
    }
  });
});

describe('secure cards after render_ui was switched off', () => {
  const badUi = { messages: [{ version: 'v0.9.1', createSurface: { surfaceId: 'x', catalogId: 'https://wrong' } }] };

  it('request_identity and request_captcha still show their cards', async () => {
    const s = setup();
    await callTool(s.ctx, 'render_ui', badUi);
    await callTool(s.ctx, 'render_ui', badUi);
    expect(s.render.fellBackToText).toBe(true);

    const p = callTool(s.ctx, 'request_identity', ID_ARGS);
    await tick();
    const id = surfaceOf(s.render);
    expect(id.comp.component).toBe('IdentityRequest');
    expect(s.vault.submit(id.surfaceId, { method: 'kakao', values: { name: '김태리', phone: '01012345678' } })).toBe(true);
    const r = await p;
    expect(r.isError).toBeUndefined();
    expect(parse(r).secret_ref).toEqual(expect.any(String));

    const c = callTool(s.ctx, 'request_captcha', { target: TARGET, image_selector: '#cap' });
    await tick();
    const cap = surfaceOf(s.render);
    expect(cap.comp.component).toBe('CaptchaRequest');
    expect(s.vault.submit(cap.surfaceId, { values: { captcha: 'AB12' } })).toBe(true);
    expect((await c).isError).toBeUndefined();
    // the model's render budget is untouched by the runtime's own cards
    expect(s.render.failureCount).toBe(2);
  });

  it('if a card still cannot be built, the error says hand over and never ask in chat (ko and en)', async () => {
    for (const lang of ['ko', 'en'] as const) {
      const s = setup({ lang });
      vi.spyOn(s.render, 'secureSurface').mockReturnValue({ surfaceId: 'secure-x', result: { isError: true, text: 'bad card' } });
      const r = await callTool(s.ctx, 'request_identity', ID_ARGS);
      expect(r.isError).toBe(true);
      expect(r.text).toContain(lang === 'ko' ? '대화로 묻지 말고' : 'Never ask for identity details or the security characters in chat');
      expect(r.text).toContain(lang === 'ko' ? '브라우저를 넘겨' : 'hand the browser over');
    }
  });
});

describe('playbook keeps filled values out of the model', () => {
  it('forbids reading the 간편인증 window once a field is filled (ko and en)', () => {
    expect(govPlaybook('gov24', 'ko', 'ego')).toContain('칸을 하나라도 채운 뒤에는 그 화면');
    expect(govPlaybook('gov24', 'en', 'ego')).toContain('Once any field has been filled, never read that screen');
  });

  it("never reads the site's error after a fill: close the modal by selector and ask again, max 2 (ko and en)", () => {
    const ko = govPlaybook('gov24', 'ko', 'ego');
    const en = govPlaybook('gov24', 'en', 'ego');
    for (const text of [ko, en]) {
      expect(text).toContain('button.popup-close');
      expect(text).not.toContain('오류 문구를 읽고');
      expect(text).not.toContain('read its message');
    }
    expect(ko).toContain('알림이 오지 않았다고');
    expect(ko).toContain('최대 2번');
    expect(en).toContain('no push arrived');
    expect(en).toContain('At most 2 times');
    // Step 8 points at the retry rule instead of handing over on the first miss.
    expect(ko).toContain('"다시 묻기"를 따른다');
    expect(en).toContain('follow "ask again"');
  });

  it('checks the window only by existence, reads the screen after it closed, and reopens 간편인증 on a retry (ko and en)', () => {
    const ko = govPlaybook('gov24', 'ko', 'ego');
    const en = govPlaybook('gov24', 'en', 'ego');
    expect(ko).toContain('true/false');
    expect(en).toContain('true/false');
    expect(ko).toContain('닫힌 뒤에만 화면을 읽어');
    expect(en).toContain('only after it has closed, read the screen');
    expect(ko).toContain('4번(제공자 클릭)부터 새 ref로 채운다');
    expect(en).toContain('fill again from step 4 (click the provider) with the new ref');
    expect(ko).not.toContain('셀렉터 확인에서 입력 폼');
    expect(en).not.toContain('selector check shows the form');
  });

  it('never opens the issued document, downloads by button selector only (ko and en)', () => {
    expect(govPlaybook('gov24', 'ko', 'ego')).toContain('발급된 서류의 내용은 열거나 읽지 않는다');
    expect(govPlaybook('gov24', 'en', 'ego')).toContain('Never open or read the content of the issued document');
  });

  it('method id is the visible provider name so the last-used memory matches (ko and en)', () => {
    expect(govPlaybook('gov24', 'ko', 'aside')).toContain('id와 label 모두 화면에 보이는 제공자 이름 그대로');
    expect(govPlaybook('gov24', 'en', 'aside')).toContain("Use the provider's visible name on the site as both id and label");
  });
});
