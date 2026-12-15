import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  defaultAgentName,
  dogLabel,
  DOG_PRESET_META,
  formatDuration,
  formatDurationKo,
  formatRemaining,
  intlLocale,
  isLanguage,
  notesTitle,
  planReminders,
  reminderOffsetLabel,
  resolveLanguage,
} from './index.js';

describe('resolveLanguage', () => {
  it('constants', () => {
    expect(LANGUAGES).toEqual(['ko', 'en']);
    expect(DEFAULT_LANGUAGE).toBe('ko');
    expect(isLanguage('en')).toBe(true);
    expect(isLanguage('ja')).toBe(false);
  });
  it('a stored choice wins over the device', () => {
    expect(resolveLanguage('en', ['ko-KR'])).toBe('en');
    expect(resolveLanguage('ko', ['en-US'])).toBe('ko');
    expect(resolveLanguage(' EN ', [])).toBe('en');
  });
  it('device language when nothing was chosen', () => {
    expect(resolveLanguage(null, ['ko-KR'])).toBe('ko');
    expect(resolveLanguage(undefined, ['ko'])).toBe('ko');
    expect(resolveLanguage(undefined, ['en-US'])).toBe('en');
    expect(resolveLanguage(undefined, ['ja-JP', 'ko-KR'])).toBe('en'); // first device language decides
    expect(resolveLanguage('fr', ['de-DE'])).toBe('en');
  });
  it('defaults to ko with no information', () => {
    expect(resolveLanguage()).toBe('ko');
    expect(resolveLanguage('', [])).toBe('ko');
  });
});

describe('localized helpers', () => {
  it('intlLocale / names', () => {
    expect(intlLocale('en')).toBe('en-US');
    expect(intlLocale()).toBe('ko-KR');
    expect(defaultAgentName()).toBe('태리');
    expect(defaultAgentName('en')).toBe('Tarry');
    expect(notesTitle('ko')).toBe('보관소');
    expect(notesTitle('en')).toBe('Archive');
  });
  it('formatDuration', () => {
    expect(formatDuration(90, 'ko')).toBe('1시간 30분');
    expect(formatDuration(90, 'en')).toBe('1 hour 30 minutes');
    expect(formatDuration(1500, 'en')).toBe('1 day 1 hour');
    expect(formatDuration(2 * 1440 + 180, 'en')).toBe('2 days 3 hours');
    expect(formatDuration(1, 'en')).toBe('1 minute');
    expect(formatDuration(0, 'en')).toBe('0 minutes');
    expect(formatDurationKo(120)).toBe('2시간');
    expect(formatDurationKo(120, 'en')).toBe('2 hours');
  });
  it('formatRemaining en', () => {
    const m = (n: number) => n * 60_000;
    expect(formatRemaining(m(60), 'due', 'en')).toBe('Due in 1 hour');
    expect(formatRemaining(m(30), 'start', 'en')).toBe('Starts in 30 minutes');
    expect(formatRemaining(30_000, 'due', 'en')).toBe('Due any moment now');
    expect(formatRemaining(30_000, 'start', 'en')).toBe('Starting any moment now');
    expect(formatRemaining(-1, 'due', 'en')).toBe('Already past due');
    expect(formatRemaining(-1, 'start', 'en')).toBe('Already started');
  });
  it('formatRemaining ko stays the default', () => {
    expect(formatRemaining(60 * 60_000)).toBe('1시간 뒤 마감이에요');
    expect(formatRemaining(60 * 60_000, 'start', 'ko')).toBe('1시간 뒤 시작해요');
  });
  it('reminderOffsetLabel', () => {
    expect(reminderOffsetLabel(0)).toBe('정각');
    expect(reminderOffsetLabel(0, 'en')).toBe('At time');
    expect(reminderOffsetLabel(120)).toBe('2시간 전');
    expect(reminderOffsetLabel(120, 'en')).toBe('2 hours before');
    expect(reminderOffsetLabel(1440, 'en')).toBe('1 day before');
  });
  it('planReminders remainingText follows lang', () => {
    const now = '2026-12-07T00:00:00Z';
    const target = '2026-12-07T01:00:00Z';
    expect(planReminders({ targetAt: target, now }).remainingText).toBe('1시간 뒤 마감이에요');
    expect(planReminders({ targetAt: target, now, lang: 'en' }).remainingText).toBe('Due in 1 hour');
    expect(planReminders({ targetAt: target, now, kind: 'start', lang: 'en' }).remainingText).toBe('Starts in 1 hour');
  });
  it('dog labels', () => {
    for (const d of DOG_PRESET_META) {
      expect(dogLabel(d, 'en')).toMatch(/^[A-Za-z ]+$/);
      expect(dogLabel(d)).toBe(d.label);
    }
  });
});
