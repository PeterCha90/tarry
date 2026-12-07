import { afterEach, describe, expect, it } from 'vitest';
import { formatDate, formatHour, formatTime, lastSeenText, relativeDay, weekdayName } from '../lib/format';
import { toolStepsView } from '../lib/toolSteps';
import { decideLanguage } from './LanguageProvider';
import { applyLanguage, defaultAgentName, i18n, intlLocale, resolveDeviceLanguage, t } from './index';
import { en } from './en';
import { ko } from './ko';
import { dogLabel, offsetLabel, remainingText } from './sharedText';

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') out[prefix + k] = v;
    else Object.assign(out, flatten(v, `${prefix}${k}.`));
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort();
const tags = (s: string) => [...s.matchAll(/<\/?(\w+)\s*\/?>/g)].map((m) => m[1]).sort();

afterEach(async () => {
  await applyLanguage('ko', false);
});

describe('resources', () => {
  const k = flatten(ko as Tree);
  const e = flatten(en as Tree);

  it('English has exactly the Korean keys', () => {
    expect(Object.keys(e).sort()).toEqual(Object.keys(k).sort());
  });

  it('keeps interpolation variables and markup tags in step', () => {
    for (const key of Object.keys(k)) {
      expect(placeholders(e[key]!), key).toEqual(placeholders(k[key]!));
      expect(tags(e[key]!), key).toEqual(tags(k[key]!));
    }
  });

  it('English values contain no Hangul (except where Korean is the point)', () => {
    const allowed = new Set<string>();
    for (const [key, v] of Object.entries(e)) {
      if (allowed.has(key)) continue;
      expect(/[가-힣]/.test(v), `${key}: ${v}`).toBe(false);
    }
  });
});

describe('language resolution', () => {
  it('maps the device language: ko* -> ko, anything else -> en', () => {
    const set = (langs: string[]) => {
      Object.defineProperty(window.navigator, 'languages', { value: langs, configurable: true });
      Object.defineProperty(window.navigator, 'language', { value: langs[0], configurable: true });
    };
    set(['ko-KR']);
    expect(resolveDeviceLanguage()).toBe('ko');
    set(['en-US', 'ko']);
    expect(resolveDeviceLanguage()).toBe('en');
    set(['ja-JP']);
    expect(resolveDeviceLanguage()).toBe('en');
    set(['ko-KR', 'ko']);
  });

  it('decides between cache, account and device language', () => {
    // an unsynced local choice is pushed
    expect(decideLanguage({ remote: 'ko', cached: 'en', pending: true, device: 'ko' })).toEqual({ apply: 'en', push: true });
    // another device changed it: the account wins over the cache
    expect(decideLanguage({ remote: 'en', cached: 'ko', pending: false, device: 'ko' })).toEqual({ apply: 'en', push: false });
    // first run on an English device: the column default 'ko' is ambiguous, device language decides and is stored
    expect(decideLanguage({ remote: 'ko', cached: null, pending: false, device: 'en' })).toEqual({ apply: 'en', push: true });
    expect(decideLanguage({ remote: 'ko', cached: null, pending: false, device: 'ko' })).toEqual({ apply: 'ko', push: false });
    expect(decideLanguage({ remote: 'en', cached: null, pending: false, device: 'ko' })).toEqual({ apply: 'en', push: false });
    // offline / unknown account value
    expect(decideLanguage({ remote: null, cached: null, pending: false, device: 'en' })).toEqual({ apply: 'en', push: false });
    expect(decideLanguage({ remote: null, cached: 'ko', pending: false, device: 'en' })).toEqual({ apply: 'ko', push: false });
  });
});

describe('localized helpers', () => {
  const d = new Date(2026, 11, 5, 15, 5); // Saturday 5 Dec 2026, 15:05

  it('formats dates and times per language', async () => {
    expect(formatTime(d)).toBe('오후 3:05');
    expect(formatDate(d)).toBe('12월 5일 (토)');
    expect(weekdayName(0)).toBe('일');
    expect(formatHour(15)).toBe('오후 3시');
    await applyLanguage('en', false);
    expect(intlLocale()).toBe('en-US');
    expect(formatTime(d)).toMatch(/^3:05\sPM$/);
    expect(formatDate(d)).toBe('Sat, Dec 5');
    expect(formatDate(d, false)).toBe('Dec 5');
    expect(weekdayName(0)).toBe('Sun');
    expect(formatHour(15)).toMatch(/^3\sPM$/);
  });

  it('relative day and last seen text', async () => {
    const now = new Date(2026, 11, 5, 12, 0);
    expect(relativeDay(now, now)).toBe('오늘');
    expect(lastSeenText(new Date(now.getTime() - 5 * 60_000).toISOString(), now)).toBe('5분 전');
    await applyLanguage('en', false);
    expect(relativeDay(now, now)).toBe('Today');
    expect(relativeDay(new Date(2026, 11, 6), now)).toBe('Tomorrow');
    expect(lastSeenText(null)).toBe('Never connected');
    expect(lastSeenText(new Date(now.getTime() - 1 * 60 * 60_000 - 5000).toISOString(), now)).toBe('1 hour ago');
    expect(lastSeenText(new Date(now.getTime() - 3 * 60 * 60_000).toISOString(), now)).toBe('3 hours ago');
  });

  it('tool steps label uses plural forms in English', async () => {
    const calls = (n: number, errors = 0) =>
      Array.from({ length: n }, (_, i) => ({ id: String(i), name: 'x', summary: 's', status: i < errors ? ('error' as const) : ('done' as const) }));
    expect(toolStepsView({ toolCalls: calls(3, 1), content: 'a', status: 'complete' }).label).toBe('작업 내역 3개 · 오류 1개');
    await applyLanguage('en', false);
    expect(toolStepsView({ toolCalls: calls(1), content: 'a', status: 'complete' }).label).toBe('1 step');
    expect(toolStepsView({ toolCalls: calls(3, 1), content: 'a', status: 'complete' }).label).toBe('3 steps · 1 failed');
  });

  it('shared text wrapper: Korean from @tarry/shared, English locally', async () => {
    expect(remainingText(90 * 60_000, 'due')).toBe('1시간 30분 뒤 마감이에요');
    expect(offsetLabel(0)).toBe('정각');
    expect(offsetLabel(120)).toBe('2시간 전');
    await applyLanguage('en', false);
    expect(remainingText(90 * 60_000, 'due')).toBe('Due in 1 hr 30 min');
    expect(remainingText(30 * 60_000, 'start')).toBe('Starts in 30 min');
    expect(remainingText(0, 'due')).toBe('Already past due');
    expect(offsetLabel(0)).toBe('At time');
    expect(offsetLabel(1440)).toBe('1 day before');
    expect(dogLabel('dog-01', '시바')).toBe('Shiba Inu');
  });

  it('default agent name only differs by language', async () => {
    expect(defaultAgentName()).toBe('태리');
    await applyLanguage('en', false);
    expect(defaultAgentName()).toBe('Tarry');
    expect(t('nav.settings')).toBe('Settings');
    expect(i18n.language).toBe('en');
  });
});
