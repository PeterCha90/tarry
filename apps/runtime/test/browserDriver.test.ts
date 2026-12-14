import { describe, expect, it } from 'vitest';
import { browserBinary, detectBrowser } from '../src/browser/detect.js';
import {
  BrowserDriverError,
  BrowserTargetSchema,
  createBrowserDriver,
  type Runner,
} from '../src/browser/driver.js';

interface Call {
  bin: string;
  args: string[];
  stdin: string;
}

function fake(result: { code?: number; stdout?: string; stderr?: string }): {
  run: Runner;
  calls: Call[];
} {
  const calls: Call[] = [];
  const run: Runner = async (bin, args, stdin) => {
    calls.push({ bin, args, stdin });
    return { code: result.code ?? 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
  return { run, calls };
}

const ego = { browser: 'ego', spaceId: 7, page: 'p1' } as const;
const aside = { browser: 'aside', targetId: 'T-1' } as const;

describe('detectBrowser', () => {
  const only = (paths: string[]) => async (p: string) => paths.includes(p);
  it('prefers ego when installed', async () => {
    expect(
      await detectBrowser({
        egoInstalled: true,
        pathEnv: '/bin',
        home: '/h',
        exists: only(['/bin/aside']),
      }),
    ).toBe('ego');
  });
  it('falls back to aside in ~/.local/bin', async () => {
    expect(
      await detectBrowser({
        egoInstalled: false,
        pathEnv: '/bin',
        home: '/h',
        exists: only(['/h/.local/bin/aside']),
      }),
    ).toBe('aside');
  });
  it('returns null when neither exists', async () => {
    expect(
      await detectBrowser({ egoInstalled: false, pathEnv: '/bin', home: '/h', exists: only([]) }),
    ).toBeNull();
  });
  it('browserBinary finds ego on PATH', async () => {
    expect(
      await browserBinary('ego', { pathEnv: '/a:/b', home: '/h', exists: only(['/b/ego-browser']) }),
    ).toBe('/b/ego-browser');
  });
});

describe('ego driver', () => {
  const value = 'O\'Brien "김"\\\n${x}';

  it('fills via nodejs stdin; value only in stdin as JSON literal', async () => {
    const { run, calls } = fake({ stdout: 'TARRY_FILLED\n' });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    await d.fill(ego, '#name', value);
    expect(calls[0]!.bin).toBe('/e');
    expect(calls[0]!.args).toEqual(['nodejs']);
    expect(calls[0]!.args.join(' ')).not.toContain('Brien');
    const s = calls[0]!.stdin;
    expect(s).toContain('taskSpace(SPACE_ID)');
    expect(s).toContain('const SPACE_ID = 7;');
    expect(s).toContain(`const PAGE_LABEL = ${JSON.stringify('p1')};`);
    expect(s).toContain(JSON.stringify('#name'));
    const line = s.split('\n').find((l) => l.startsWith('const VAL = '))!;
    expect(JSON.parse(line.slice('const VAL = '.length, -1))).toBe(value);
  });

  it('puts the frame selector in the script as a JSON literal', async () => {
    const { run, calls } = fake({ stdout: 'TARRY_FILLED' });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    const frame = 'iframe[src="/simpleCert.html"]';
    await d.fill({ ...ego, frame }, '#oacx_name', 'v');
    expect(calls[0]!.stdin).toContain(JSON.stringify(frame));
    expect(calls[0]!.stdin).toContain('contentDocument');
    expect(calls[0]!.stdin).toContain('getOwnPropertyDescriptor');
  });

  it('fails without the success marker, and the message has no value', async () => {
    const { run } = fake({ stdout: '' });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    const err = await d.fill(ego, '#a', 'SECRET-123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BrowserDriverError);
    expect((err as BrowserDriverError).step).toBe('failed');
    expect((err as Error).message).not.toContain('SECRET-123');
  });

  it('fails on non-zero exit without leaking the value', async () => {
    const { run } = fake({ code: 1, stdout: 'TARRY_FILLED', stderr: 'boom SECRET-123' });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    const err = (await d.fill(ego, '#a', 'SECRET-123').catch((e: unknown) => e)) as BrowserDriverError;
    expect(err.step).toBe('failed');
    expect(err.message).not.toContain('SECRET-123');
  });

  it('maps a not-found marker to not_found', async () => {
    const { run } = fake({ stdout: 'TARRY_NOT_FOUND\n' });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    const err = (await d.fill(ego, '#a', 'SECRET-123').catch((e: unknown) => e)) as BrowserDriverError;
    expect(err.step).toBe('not_found');
    expect(err.message).not.toContain('SECRET-123');
  });

  it('passes a runner timeout through as step timeout', async () => {
    const run: Runner = async () => {
      throw new BrowserDriverError('timeout', 'slow');
    };
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    await expect(d.fill(ego, '#a', 'v')).rejects.toMatchObject({ step: 'timeout' });
  });

  it('throws spawn when the binary is missing', async () => {
    const d = createBrowserDriver({ egoBin: null, asideBin: null, run: fake({}).run });
    await expect(d.fill(ego, '#a', 'v')).rejects.toMatchObject({ step: 'spawn' });
  });

  it('screenshotElement returns PNG bytes and honours frame', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const { run, calls } = fake({ stdout: `log\nTARRY_PNG:${png.toString('base64')}\n` });
    const d = createBrowserDriver({ egoBin: '/e', asideBin: null, run });
    const out = await d.screenshotElement({ ...ego, frame: 'iframe#f' }, '#cap');
    expect(Buffer.from(out).equals(png)).toBe(true);
    expect(calls[0]!.stdin).toContain(JSON.stringify('iframe#f'));
    expect(calls[0]!.stdin).toContain('captureScreenshot');
  });

  it('rejects screenshots over 200KB', async () => {
    const big = Buffer.alloc(200 * 1024 + 1, 1).toString('base64');
    const d = createBrowserDriver({
      egoBin: '/e',
      asideBin: null,
      run: fake({ stdout: `TARRY_PNG:${big}\n` }).run,
    });
    await expect(d.screenshotElement(ego, '#cap')).rejects.toMatchObject({ step: 'failed' });
  });
});

describe('aside driver', () => {
  it('uses repl with attachBrowserTab on stdin', async () => {
    const { run, calls } = fake({ stdout: 'TARRY_FILLED' });
    const d = createBrowserDriver({ egoBin: null, asideBin: '/a', run });
    await d.fill(aside, '#x', 'v');
    expect(calls[0]!.args).toEqual(['repl']);
    expect(calls[0]!.stdin).toContain(`attachBrowserTab(${JSON.stringify('T-1')})`);
  });

  it('maps the daemon-unreachable message to a spawn error', async () => {
    const { run } = fake({
      code: 1,
      stderr: 'Aside daemon is not reachable — make sure Aside Browser is running',
    });
    const d = createBrowserDriver({ egoBin: null, asideBin: '/a', run });
    await expect(d.fill(aside, '#x', 'v')).rejects.toMatchObject({
      step: 'spawn',
      message: 'Aside Browser가 실행 중이어야 해요',
    });
  });
});

describe('BrowserTargetSchema', () => {
  it('accepts valid targets', () => {
    expect(BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: 7, page: 'p1' }).success).toBe(true);
    expect(
      BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: 7, page: 'p1', frame: 'iframe#a' }).success,
    ).toBe(true);
    expect(BrowserTargetSchema.safeParse({ browser: 'aside', targetId: 'T' }).success).toBe(true);
  });
  it('rejects bad targets', () => {
    expect(BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: -1, page: 'p1' }).success).toBe(false);
    expect(BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: 7, page: '' }).success).toBe(false);
    expect(BrowserTargetSchema.safeParse({ browser: 'chrome', targetId: 'x' }).success).toBe(false);
    expect(
      BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: 7, page: 'p', frame: '' }).success,
    ).toBe(false);
    expect(
      BrowserTargetSchema.safeParse({ browser: 'ego', spaceId: 7, page: 'p', frame: 'x'.repeat(201) })
        .success,
    ).toBe(false);
  });
});
