import { describe, expect, it } from 'vitest';
import { TarryError, createLanguageStore, describeError, tr } from '../../src/index.js';
import { confirmationText, reminderPresets } from '../../src/reminders.js';
import { createProfileApi } from '../../src/profile.js';
import { validateCategoryName } from '../../src/todos.js';
import { planReminders } from '@tarry/shared';
import { fakeSupabase, makeCtx } from '../helpers/fake-supabase.js';

function memStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
    removeItem: async (k: string) => void data.delete(k),
  };
}

describe('language store', () => {
  it('starts from the device language, not explicit', () => {
    expect(createLanguageStore({ deviceLocales: () => ['ko-KR'] }).get()).toBe('ko');
    const en = createLanguageStore({ deviceLocales: () => ['en-US'] });
    expect(en.get()).toBe('en');
    expect(en.isExplicit()).toBe(false);
    expect(createLanguageStore({ deviceLocales: () => ['fr-FR'] }).get()).toBe('en');
  });

  it('hydrates the cached choice (sign-in screens before login) and persists changes', async () => {
    const storage = memStorage({ 'tarry.language': 'en' });
    const s = createLanguageStore({ storage, deviceLocales: () => ['ko-KR'] });
    expect(s.get()).toBe('ko');
    expect(await s.hydrate()).toBe('en');
    expect(s.isExplicit()).toBe(true);
    s.set('ko');
    await Promise.resolve();
    expect(storage.data.get('tarry.language')).toBe('ko');
  });

  it('notifies subscribers only on change', () => {
    const s = createLanguageStore({ deviceLocales: () => ['ko'] });
    let n = 0;
    const off = s.subscribe(() => n++);
    s.set('ko', { persist: false });
    expect(n).toBe(1); // became explicit
    s.set('ko');
    expect(n).toBe(1);
    s.set('en');
    expect(n).toBe(2);
    off();
    s.set('ko');
    expect(n).toBe(2);
  });

  it('a choice made while hydrating wins over the stale cache', async () => {
    const s = createLanguageStore({ storage: memStorage({ 'tarry.language': 'en' }), deviceLocales: () => ['ko'] });
    const p = s.hydrate();
    s.set('ko');
    expect(await p).toBe('ko');
  });
});

describe('client text follows the language', () => {
  it('describeError', () => {
    const err = new TarryError('core_offline');
    expect(describeError(err)).toBe('PC가 오프라인이에요');
    expect(describeError(err, 'en')).toBe('Your PC is offline');
    expect(describeError(new Error('x'), 'en')).toBe('Something went wrong. Please try again in a moment');
  });

  it('tr fills placeholders', () => {
    expect(tr('en', 'skippedReminders', { remaining: 'Due in 1 hour', n: 2 })).toBe(
      'Due in 1 hour · skipped 2 reminder(s) that already passed',
    );
    expect(tr('ko', 'skippedReminders', { remaining: '1시간 뒤 마감이에요', n: 1 })).toBe('1시간 뒤 마감이에요 · 이미 지난 알림 1개는 건너뛰었어요');
  });

  it('validation errors, reminder confirmation and presets', () => {
    expect(() => validateCategoryName('', 'en')).toThrow('Category names must be 1-40 characters');
    expect(() => validateCategoryName('전체')).toThrow('기본 탭');
    expect(() => validateCategoryName('All', 'en')).toThrow('default tab');
    const now = '2026-12-07T00:00:00Z';
    const plan = planReminders({ targetAt: '2026-12-07T01:00:00Z', offsetsMin: [120], now, lang: 'en' });
    expect(confirmationText(plan, 'en')).toBe('Due in 1 hour · skipped 1 reminder(s) that already passed');
    expect(reminderPresets('en')[0]?.label).toBe('At time');
    expect(reminderPresets()[4]?.label).toBe('2시간 전');
  });
});

describe('profile language api', () => {
  it('setLanguage is optimistic, writes profiles.locale and reverts on failure', async () => {
    const writes: unknown[] = [];
    let fail = false;
    const fake = fakeSupabase((c) => {
      const upd = c.ops.find((o) => o.m === 'update');
      if (c.name === 'profiles' && upd) {
        writes.push(upd.a[0]);
        return fail ? { error: { message: 'boom' } } : { data: null };
      }
      return { data: null };
    });
    const ctx = makeCtx(fake);
    const api = createProfileApi(ctx);
    await api.setLanguage('en');
    expect(writes).toEqual([{ locale: 'en' }]);
    expect(ctx.language()).toBe('en');
    fail = true;
    await expect(api.setLanguage('ko')).rejects.toBeInstanceOf(TarryError);
    expect(ctx.language()).toBe('en');
  });

  it('getLanguage: stored value wins, NULL follows the device, a pre-login choice is adopted', async () => {
    let locale: string | null = 'en';
    const writes: unknown[] = [];
    const fake = fakeSupabase((c) => {
      const upd = c.ops.find((o) => o.m === 'update');
      if (c.name === 'profiles' && upd) {
        writes.push(upd.a[0]);
        return { data: null };
      }
      return { data: { locale } };
    });
    const ctx = makeCtx(fake);
    const api = createProfileApi(ctx);
    expect(await api.getLanguage()).toBe('en');
    expect(ctx.language()).toBe('en');
    expect(ctx.languageStore.isExplicit()).toBe(true);

    locale = null;
    const store2 = createLanguageStore({ deviceLocales: () => ['en-GB'] });
    const ctx2 = makeCtx(fake, { deviceLocales: () => ['en-GB'], languageStore: store2, language: () => store2.get() });
    expect(await createProfileApi(ctx2).getLanguage()).toBe('en');
    expect(ctx2.languageStore.isExplicit()).toBe(false);

    ctx2.languageStore.set('ko'); // picked on the login screen
    expect(await createProfileApi(ctx2).getLanguage()).toBe('ko');
    expect(writes).toEqual([{ locale: 'ko' }]);
  });

  it('the default agent name follows the language until renamed', async () => {
    const fake = fakeSupabase(() => ({ data: { user_id: 'user-1', name: '태리', image_url: null, preset_id: 'dog-01', updated_at: 'x' } }));
    const ctx = makeCtx(fake);
    const api = createProfileApi(ctx);
    expect((await api.get()).name).toBe('태리');
    ctx.languageStore.set('en');
    expect((await api.get()).name).toBe('Tarry');
    const custom = fakeSupabase(() => ({ data: { user_id: 'user-1', name: '뭉치', image_url: null, preset_id: 'dog-01', updated_at: 'x' } }));
    expect((await createProfileApi(makeCtx(custom, { language: () => 'en' })).get()).name).toBe('뭉치');
  });
});
