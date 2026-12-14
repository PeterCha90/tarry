import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

export type BrowserTarget =
  | { browser: 'ego'; spaceId: number; page: string; frame?: string }
  | { browser: 'aside'; targetId: string; frame?: string };

export type BrowserStep = 'spawn' | 'timeout' | 'not_found' | 'failed' | 'aside_no_stdin' | 'origin';

export class BrowserDriverError extends Error {
  constructor(
    readonly step: BrowserStep,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserDriverError';
  }
}

export interface BrowserDriver {
  fill(target: BrowserTarget, selector: string, value: string): Promise<void>;
  screenshotElement(target: BrowserTarget, selector: string): Promise<Uint8Array>;
}

export type Runner = (
  bin: string,
  args: string[],
  stdin: string,
  timeoutMs: number,
) => Promise<{ code: number; stdout: string; stderr: string }>;

const frameField = z.string().min(1).max(200).optional();
export const BrowserTargetSchema = z.union([
  z.object({
    browser: z.literal('ego'),
    spaceId: z.number().int().nonnegative(),
    page: z.string().min(1).max(100),
    frame: frameField,
  }),
  z.object({
    browser: z.literal('aside'),
    targetId: z.string().min(1).max(200),
    frame: frameField,
  }),
]) as z.ZodType<BrowserTarget>;

const MAX_PNG_BYTES = 200 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const KILL_GRACE_MS = 2000;

export const defaultRunner: Runner = (bin, args, stdin, timeoutMs) =>
  new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      reject(new BrowserDriverError('spawn', '브라우저를 실행하지 못했어요'));
      return;
    }
    let stdout = '';
    let stderr = '';
    let size = 0;
    let settled = false;
    let timedOut = false;
    let graceTimer: NodeJS.Timeout | undefined;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      fn();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      graceTimer = setTimeout(() => {
        child.kill('SIGKILL');
        settle(() => reject(new BrowserDriverError('timeout', '브라우저 응답이 너무 늦어요')));
      }, KILL_GRACE_MS);
    }, timeoutMs);
    const onData = (which: 'out' | 'err') => (d: Buffer) => {
      if (settled) return;
      size += d.length;
      if (size > MAX_OUTPUT_BYTES) {
        child.kill('SIGKILL');
        settle(() => reject(new BrowserDriverError('failed', '브라우저 출력이 너무 커요')));
        return;
      }
      if (which === 'out') stdout += d.toString('utf8');
      else stderr += d.toString('utf8');
    };
    child.stdout.on('data', onData('out'));
    child.stderr.on('data', onData('err'));
    child.on('error', () =>
      settle(() => reject(new BrowserDriverError('spawn', '브라우저를 실행하지 못했어요'))),
    );
    child.on('close', (code) =>
      settle(() => {
        if (timedOut) reject(new BrowserDriverError('timeout', '브라우저 응답이 너무 늦어요'));
        else resolve({ code: code ?? 1, stdout, stderr });
      }),
    );
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin);
  });

// Page-side code, kept as plain source text so it can be embedded in the
// script and evaluated in the page. It only ever sees the JSON args.
// The gov.kr check guards against a wrong page or a model mistake. It runs in the page's own
// world, so a hostile page could defeat it; it is not a defence against a malicious site.
const FILL_FN = `function (a) {
  var doc = document;
  if (a.FRAME) {
    var f = document.querySelector(a.FRAME);
    if (!f || !f.contentDocument) return 'nf';
    doc = f.contentDocument;
  }
  var dv = doc.defaultView;
  if (!dv || !/(^|\\.)gov\\.kr$/.test(dv.location.hostname)) return 'origin';
  var el = doc.querySelector(a.SEL);
  if (!el) return 'nf';
  var win = dv;
  if (el.tagName === 'SELECT') {
    var found = false;
    for (var i = 0; i < el.options.length; i++) {
      if (el.options[i].value === a.VAL) { el.selectedIndex = i; found = true; break; }
    }
    if (!found) return 'nf';
  } else {
    var proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, a.VAL);
  }
  var names = el.tagName === 'SELECT' ? ['input', 'change', 'blur'] : ['input', 'change', 'keyup', 'blur'];
  for (var j = 0; j < names.length; j++) el.dispatchEvent(new win.Event(names[j], { bubbles: true }));
  return 'ok';
}`;

const RECT_FN = `function (a) {
  var doc = document, ox = 0, oy = 0;
  if (a.FRAME) {
    var f = document.querySelector(a.FRAME);
    if (!f || !f.contentDocument) return null;
    var fr = f.getBoundingClientRect();
    ox = fr.left; oy = fr.top;
    doc = f.contentDocument;
  }
  var el = doc.querySelector(a.SEL);
  if (!el) return null;
  var r = el.getBoundingClientRect();
  return { x: r.left + ox + window.scrollX, y: r.top + oy + window.scrollY, width: r.width, height: r.height };
}`;

function lit(name: string, v: unknown): string {
  return `const ${name} = ${JSON.stringify(v)};`;
}

function egoPrelude(t: Extract<BrowserTarget, { browser: 'ego' }>): string {
  return `${lit('SPACE_ID', t.spaceId)}\n${lit('PAGE_LABEL', t.page)}\nconst task = await taskSpace(SPACE_ID);\nconst page = task.page(PAGE_LABEL);`;
}

function asidePrelude(t: Extract<BrowserTarget, { browser: 'aside' }>): string {
  return `const tab = await attachBrowserTab(${JSON.stringify(t.targetId)});`;
}

function fillScript(t: BrowserTarget, selector: string, value: string, nonce: string): string {
  const args = `${lit('NONCE', nonce)}\n${lit('SEL', selector)}\n${lit('VAL', value)}\n${lit('FRAME', t.frame ?? null)}`;
  const fn = `const fillFn = ${FILL_FN};`;
  const done = `console.log(res === "ok" ? "TARRY_FILLED:" + NONCE : res === "origin" ? "TARRY_ORIGIN:" + NONCE : "TARRY_NOT_FOUND:" + NONCE);`;
  if (t.browser === 'ego') {
    return `${egoPrelude(t)}\n${args}\n${fn}\nconst res = await page.evaluate(fillFn, { SEL, VAL, FRAME });\n${done}\n`;
  }
  return `${asidePrelude(t)}\n${args}\n${fn}\nconst res = await tab.evaluate("(" + fillFn + ")(" + JSON.stringify({ SEL, VAL, FRAME }) + ")");\n${done}\n`;
}

function shotScript(t: BrowserTarget, selector: string, nonce: string): string {
  const args = `${lit('NONCE', nonce)}\n${lit('SEL', selector)}\n${lit('FRAME', t.frame ?? null)}`;
  const fn = `const rectFn = ${RECT_FN};`;
  if (t.browser === 'ego') {
    return `${egoPrelude(t)}\n${args}\n${fn}
const rect = await page.evaluate(rectFn, { SEL, FRAME });
if (!rect) { console.log("TARRY_NOT_FOUND:" + NONCE); } else {
  const shot = await page.cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...rect, scale: 1 } });
  console.log("TARRY_PNG:" + NONCE + ":" + shot.data);
}
`;
  }
  return `${asidePrelude(t)}\n${args}\n${fn}
const rect = await tab.evaluate("(" + rectFn + ")(" + JSON.stringify({ SEL, FRAME }) + ")");
if (!rect) { console.log("TARRY_NOT_FOUND:" + NONCE); } else {
  const shot = await tab.screenshot({ clip: rect });
  console.log("TARRY_PNG:" + NONCE + ":" + (typeof shot === "string" ? shot : Buffer.from(shot).toString("base64")));
}
`;
}

export function createBrowserDriver(o: {
  egoBin: string | null;
  asideBin: string | null;
  run?: Runner;
  timeoutMs?: number;
}): BrowserDriver {
  const run = o.run ?? defaultRunner;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function exec(
    target: BrowserTarget,
    script: (nonce: string) => string,
  ): Promise<{ stdout: string; nonce: string }> {
    const nonce = randomBytes(12).toString('hex');
    const bin = target.browser === 'ego' ? o.egoBin : o.asideBin;
    if (!bin) {
      throw new BrowserDriverError(
        'spawn',
        target.browser === 'ego' ? 'ego lite를 찾지 못했어요' : 'Aside Browser를 찾지 못했어요',
      );
    }
    const args = target.browser === 'ego' ? ['nodejs'] : ['repl'];
    let r: { code: number; stdout: string; stderr: string };
    try {
      r = await run(bin, args, script(nonce), timeoutMs);
    } catch (e) {
      if (e instanceof BrowserDriverError) throw e;
      throw new BrowserDriverError('spawn', '브라우저를 실행하지 못했어요');
    }
    if (/daemon is not reachable/i.test(r.stdout + r.stderr)) {
      throw new BrowserDriverError('spawn', 'Aside Browser가 실행 중이어야 해요');
    }
    if (r.stdout.includes(`TARRY_ORIGIN:${nonce}`)) {
      throw new BrowserDriverError('origin', '정부24(gov.kr) 화면이 아니라서 입력하지 않았어요');
    }
    if (r.stdout.includes(`TARRY_NOT_FOUND:${nonce}`)) {
      throw new BrowserDriverError('not_found', '화면에서 입력칸을 찾지 못했어요');
    }
    if (r.code !== 0) {
      throw new BrowserDriverError('failed', `브라우저 작업이 실패했어요 (코드 ${r.code})`);
    }
    return { stdout: r.stdout, nonce };
  }

  return {
    async fill(target, selector, value) {
      const { stdout, nonce } = await exec(target, (n) => fillScript(target, selector, value, n));
      if (!stdout.includes(`TARRY_FILLED:${nonce}`)) {
        throw new BrowserDriverError('failed', '입력이 끝났는지 확인하지 못했어요');
      }
    },
    async screenshotElement(target, selector) {
      const { stdout, nonce } = await exec(target, (n) => shotScript(target, selector, n));
      const m = new RegExp(`^TARRY_PNG:${nonce}:([A-Za-z0-9+/=]+)\\s*$`, 'm').exec(stdout);
      if (!m) throw new BrowserDriverError('failed', '화면을 캡처하지 못했어요');
      const bytes = Buffer.from(m[1]!, 'base64');
      if (bytes.length > MAX_PNG_BYTES) {
        throw new BrowserDriverError('failed', '캡처 이미지가 너무 커요');
      }
      return new Uint8Array(bytes);
    },
  };
}
