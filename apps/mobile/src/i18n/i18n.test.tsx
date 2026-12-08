import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import SignIn from '@/app/(auth)/sign-in';
import SettingsTab from '@/app/(tabs)/settings';
import TodoTab from '@/app/(tabs)/todo';
import ChatTab from '@/app/(tabs)/index';
import CalendarTab from '@/app/(tabs)/calendar';
import { formatAgo, formatDateShort, formatDue, formatEventRange, formatMonth, formatTime, formatWhen } from '@/lib/format';
import { describeWorkSteps } from '@/lib/workSteps';
import { planMessage } from '@/lib/planMessage';
import { hourLabel, weekRangeLabel } from '@/features/calendar/calendarLogic';
import { subscriptionLabel } from '@/features/settings/subscription';
import { renderScreen } from '@/test/utils';
import { agentName, i18n, resolveLanguage, t } from '@/i18n';
import ko from '@/i18n/ko';
import en from '@/i18n/en';
import { durationText, reminderOffsetLabel, remainingFor, remainingText } from '@/i18n/sharedText';
import {
  bootstrapLanguage,
  reconcileLanguage,
  resetLanguageState,
  setAppLanguage,
  setLanguagePort,
  syncLanguageWithAccount,
  readLanguageCache,
  type LanguagePort,
} from '@/i18n/language';

const useEnglish = () => act(() => i18n.changeLanguage('en'));

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[prefix + k] = v;
    else Object.assign(out, flatten(v as Record<string, unknown>, `${prefix}${k}.`));
  }
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

beforeEach(() => resetLanguageState('ko'));

describe('resources', () => {
  it('en has every ko key with the same placeholders', () => {
    const k = flatten(ko);
    const e = flatten(en);
    expect(Object.keys(e).sort()).toEqual(Object.keys(k).sort());
    for (const key of Object.keys(k)) expect(`${key}:${placeholders(e[key]!)}`).toBe(`${key}:${placeholders(k[key]!)}`);
  });

  it('english copy contains no Hangul except the language names', () => {
    const leaks = Object.entries(flatten(en)).filter(([key, v]) => /[가-힣]/.test(v) && !key.startsWith('settings.language'));
    expect(leaks).toEqual([]);
  });
});

describe('language resolution', () => {
  it('uses a saved value, else the device language (ko* -> ko, anything else -> en)', () => {
    expect(resolveLanguage('en', ['ko-KR'])).toBe('en');
    expect(resolveLanguage('ko', ['en-US'])).toBe('ko');
    expect(resolveLanguage(null, ['ko-KR'])).toBe('ko');
    expect(resolveLanguage(undefined, ['ja-JP'])).toBe('en');
    expect(resolveLanguage('fr', ['fr-FR'])).toBe('en');
    expect(resolveLanguage(null, [])).toBe('ko');
  });

  it('reconciles the local cache with the account value', () => {
    // unsynced user choice always wins and is pushed
    expect(reconcileLanguage({ lang: 'en', source: 'user', synced: false }, 'ko', 'ko')).toMatchObject({ lang: 'en', push: true });
    // first run on an English phone, account still at its default 'ko': keep English and push it
    expect(reconcileLanguage(null, 'ko', 'en')).toMatchObject({ lang: 'en', push: true });
    // first run on a Korean phone, account says English: adopt the account
    expect(reconcileLanguage(null, 'en', 'ko')).toMatchObject({ lang: 'en', push: false });
    // a synced choice follows the account (changed on the PC)
    expect(reconcileLanguage({ lang: 'ko', source: 'user', synced: true }, 'en', 'ko')).toMatchObject({ lang: 'en', push: false });
    // no account value: keep the cache
    expect(reconcileLanguage({ lang: 'en', source: 'user', synced: true }, null, 'ko')).toMatchObject({ lang: 'en', push: false });
  });
});

describe('persistence and account sync', () => {
  const makePort = (initial: 'ko' | 'en' | null = 'ko', fail = false): LanguagePort & { value: 'ko' | 'en' | null } => {
    const port = {
      value: initial,
      get: async () => port.value,
      set: async (lang: 'ko' | 'en') => {
        if (fail) throw new Error('offline');
        port.value = lang;
      },
    };
    return port;
  };

  it('setAppLanguage switches at once, caches the choice and writes profiles.locale', async () => {
    const port = makePort('ko');
    setLanguagePort(port);
    await act(() => setAppLanguage('en'));
    expect(i18n.language).toBe('en');
    expect(port.value).toBe('en');
    expect(await readLanguageCache()).toEqual({ lang: 'en', source: 'user', synced: true });
  });

  it('keeps the choice unsynced while offline and pushes it after the next sign-in', async () => {
    setLanguagePort(makePort('ko', true));
    await act(() => setAppLanguage('en'));
    expect(await readLanguageCache()).toEqual({ lang: 'en', source: 'user', synced: false });
    const port = makePort('ko');
    await act(async () => void (await syncLanguageWithAccount(port)));
    expect(port.value).toBe('en');
    expect(await readLanguageCache()).toEqual({ lang: 'en', source: 'user', synced: true });
  });

  it('adopts the account language after sign-in and restores the cache at startup', async () => {
    await act(async () => void (await syncLanguageWithAccount(makePort('en'))));
    expect(i18n.language).toBe('en');
    await act(() => i18n.changeLanguage('ko'));
    await act(async () => void (await bootstrapLanguage()));
    expect(i18n.language).toBe('en');
  });
});

describe('English formatting', () => {
  const NOW = new Date(2026, 11, 5, 12, 0).getTime();
  beforeEach(async () => {
    await useEnglish();
  });

  it('formats times, dates and relative labels', () => {
    expect(formatTime(new Date(2026, 11, 5, 0, 5))).toBe('12:05 AM');
    expect(formatTime(new Date(2026, 11, 5, 15, 30))).toBe('3:30 PM');
    expect(formatDateShort(new Date(2026, 11, 8))).toBe('Tue, Dec 8');
    expect(formatMonth(new Date(2026, 11, 8))).toBe('December 2026');
    expect(formatDue(new Date(2026, 11, 5, 15, 0).toISOString(), NOW)).toBe('Today 3:00 PM');
    expect(formatDue(new Date(2026, 11, 6, 9, 0).toISOString(), NOW)).toBe('Tomorrow 9:00 AM');
    expect(formatDue(new Date(2026, 11, 9, 9, 0).toISOString(), NOW)).toBe('Wed, Dec 9 9:00 AM');
    expect(formatEventRange(new Date(2026, 11, 5, 10, 0).toISOString(), new Date(2026, 11, 5, 11, 0).toISOString(), false)).toBe('10:00 AM - 11:00 AM');
    expect(formatEventRange('2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z', true)).toBe('All day');
    expect(formatAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5m ago');
    expect(formatAgo(new Date(NOW - 20_000).toISOString(), NOW)).toBe('Just now');
    expect(formatAgo(new Date(NOW - 30 * 86_400_000).toISOString(), NOW)).toBe('Nov 5');
    expect(formatWhen(new Date(2026, 11, 5, 8, 15).toISOString(), NOW)).toBe('Today 8:15 AM');
    expect(formatWhen(new Date(2025, 11, 31, 9, 0).toISOString(), NOW)).toBe('Wed, Dec 31, 2025');
  });

  it('formats week ranges and hour labels', () => {
    expect(weekRangeLabel(new Date(2026, 4, 5))).toBe('May 3 – 9, 2026');
    expect(weekRangeLabel(new Date(2026, 5, 1))).toBe('May 31 – Jun 6');
    expect([0, 7, 12, 15].map(hourLabel)).toEqual(['', '7 AM', '12 PM', '3 PM']);
  });

  it('builds reminder text (the shared-text wrapper)', () => {
    expect(durationText(90)).toBe('1h 30m');
    expect(durationText(1500)).toBe('1d 1h');
    expect(reminderOffsetLabel(0)).toBe('At time');
    expect(reminderOffsetLabel(120)).toBe('2h before');
    expect(remainingFor(3_600_000, 'due')).toBe('Due in 1h');
    expect(remainingFor(30 * 60_000, 'start')).toBe('Starts in 30m');
    expect(remainingFor(0, 'due')).toBe('Already past due');
    expect(remainingText({ remainingMs: 5_400_000, remainingText: '1시간 30분 뒤 시작해요' })).toBe('Starts in 1h 30m');
  });

  it('builds plan, work-step and subscription text', () => {
    const plan = { schedule: [], skippedCount: 1, remainingText: '1시간 뒤 마감이에요', remainingMs: 3_600_000, targetPassed: false };
    expect(planMessage('Todo added', plan)).toBe('Due in 1h · 1 reminder has already passed and was skipped.');
    expect(planMessage('Todo added', { ...plan, skippedCount: 0, schedule: [{ offset_min: 120, fire_at: 'x' }] })).toBe('Todo added · 1 reminder scheduled');
    const call = (status: 'running' | 'done' | 'error') => ({ id: status, name: 'create_todo', label: 'Creating a todo', status });
    const view = describeWorkSteps({ toolCalls: [call('done'), call('error')], content: 'ok', status: 'complete' });
    expect(view.label).toBe('2 steps · 1 error');
    expect(describeWorkSteps({ toolCalls: [call('running')], content: '', status: 'streaming' }).mode).toBe('live');
    expect(subscriptionLabel(null)).toMatchObject({ label: 'None', detail: 'No subscription info' });
  });

  it('shows the default agent as Tarry but keeps a custom name', () => {
    expect(agentName('태리')).toBe('Tarry');
    expect(agentName('보리')).toBe('보리');
    expect(t('tabs.settings')).toBe('Settings');
  });
});

describe('screens in English', () => {
  it('settings: picking English switches the whole screen at once and syncs the account', async () => {
    const port: LanguagePort & { value: string } = { value: 'ko', get: async () => 'ko', set: async (l) => void (port.value = l) };
    setLanguagePort(port);
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('설정')).toBeTruthy();
    expect(screen.getByText('언어 / Language')).toBeTruthy();
    expect(screen.getByTestId('language-ko').props.accessibilityRole).toBe('radio');
    expect(screen.getByTestId('language-ko').props.accessibilityState?.checked).toBe(true);
    expect(screen.getByTestId('language-en').props.accessibilityState?.checked).toBe(false);
    await fireEvent.press(screen.getByTestId('language-en'));
    expect(await screen.findByText('Settings')).toBeTruthy();
    expect(screen.getByTestId('language-en').props.accessibilityState?.checked).toBe(true);
    expect(screen.getByText('Sign out')).toBeTruthy();
    expect(screen.getByText('Default reminders')).toBeTruthy();
    await waitFor(() => expect(port.value).toBe('en'));
    await fireEvent.press(screen.getByTestId('language-ko'));
    expect(await screen.findByText('설정')).toBeTruthy();
  });

  it('sign-in uses the active language before any account exists', async () => {
    await useEnglish();
    await renderScreen(<SignIn />, { signedIn: false });
    expect(screen.getByText('Welcome back')).toBeTruthy();
    expect(screen.getByText('Sign in with email code')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('email-input'), 'me@example.com');
    await fireEvent.changeText(screen.getByTestId('password-input'), 'short');
    await fireEvent.press(screen.getByTestId('sign-in-button'));
    expect(await screen.findByText('Wrong email or password')).toBeTruthy();
  });

  it('todo tab: header, empty state, toasts and sort chips are English', async () => {
    await useEnglish();
    await renderScreen(<TodoTab />, { seed: false });
    expect(screen.getByText('No todos yet')).toBeTruthy();
    expect(screen.getByPlaceholderText('Type a todo and press return')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('quick-add-input'), 'Write report');
    await fireEvent.press(screen.getByLabelText('Add'));
    expect(await screen.findByText('Todo added')).toBeTruthy();
    expect(screen.getByText('By due date')).toBeTruthy();
  });

  it('chat tab shows the default agent as Tarry', async () => {
    await useEnglish();
    await renderScreen(<ChatTab />);
    expect((await screen.findAllByText('Tarry')).length).toBeGreaterThan(0);
    expect(screen.queryByText('태리')).toBeNull();
    expect(screen.getByPlaceholderText('Message Tarry')).toBeTruthy();
  });

  it('calendar tab month grid uses English weekday names', async () => {
    await useEnglish();
    await renderScreen(<CalendarTab />, { googleConnected: true });
    expect(await screen.findByText('Sun')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
  });
});
