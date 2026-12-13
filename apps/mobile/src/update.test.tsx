import { Linking } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import SettingsTab from '@/app/(tabs)/settings';
import { UpdateNotice } from '@/features/update/UpdateNotice';
import {
  CHECK_EVERY_MS,
  VERSION_MANIFEST_URL,
  appUpdate,
  compareVersions,
  createUpdateChecker,
  lookupCountries,
  parseAppStoreLookup,
  parseVersionManifest,
  updateToOffer,
  type UpdateDeps,
} from '@/features/update/appUpdate';
import { renderScreen } from '@/test/utils';

const storeAnswer = (version: string, notes?: string) => ({
  resultCount: 1,
  results: [{ version, trackId: 6700000001, trackViewUrl: 'https://apps.apple.com/kr/app/tarry/id6700000001', releaseNotes: notes }],
});

function makeChecker(over: Partial<UpdateDeps> = {}) {
  let now = 1_000_000;
  let stored: string | null = null;
  const asked: string[] = [];
  const answers: { body: unknown }[] = [];
  const deps: UpdateDeps = {
    platform: 'ios',
    current: '0.1.0',
    language: () => 'ko',
    localeTag: () => 'ko-KR',
    fetchJson: async (url) => {
      asked.push(url);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (!next) throw new Error('offline');
      return next.body;
    },
    now: () => now,
    readSkipped: async () => stored,
    writeSkipped: async (v) => {
      stored = v;
    },
    ...over,
  };
  return {
    checker: createUpdateChecker(deps),
    asked,
    answer: (body: unknown) => answers.push({ body }),
    /** from now on the store gives this answer */
    now: (body: unknown) => {
      answers.splice(0, answers.length, { body });
    },
    wait: (ms: number) => {
      now += ms;
    },
    stored: () => stored,
    store: (v: string) => {
      stored = v;
    },
  };
}

describe('comparing versions', () => {
  it('orders by number, not by text', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
  });
});

describe('reading the stores', () => {
  it('takes the version, the notes and the store page from an App Store answer', () => {
    expect(parseAppStoreLookup(storeAnswer('0.2.0', '  버그를 고쳤어요  '))).toEqual({
      version: '0.2.0',
      notes: '버그를 고쳤어요',
      storeUrl: 'itms-apps://apps.apple.com/app/id6700000001',
      webUrl: 'https://apps.apple.com/kr/app/tarry/id6700000001',
    });
  });

  it('finds nothing when the app is not in the store, or the answer is not a version', () => {
    expect(parseAppStoreLookup({ resultCount: 0, results: [] })).toBeNull();
    expect(parseAppStoreLookup(storeAnswer('soon'))).toBeNull();
    expect(parseAppStoreLookup(null)).toBeNull();
  });

  it('reads the Android entry of the homepage file, with notes in the app language', () => {
    const body = { android: { version: '0.3.0', notes: { ko: '새 기능', en: 'New things' } } };
    expect(parseVersionManifest(body, 'en')).toEqual({
      version: '0.3.0',
      notes: 'New things',
      storeUrl: 'market://details?id=app.tarry.mobile',
      webUrl: 'https://play.google.com/store/apps/details?id=app.tarry.mobile',
    });
    expect(parseVersionManifest({ android: { version: '0.3.0' } }, 'ko')?.notes).toBeNull();
    expect(parseVersionManifest({ ios: { version: '0.3.0' } }, 'ko')).toBeNull();
  });

  it("asks the phone's own store first, then Korea, then the default", () => {
    expect(lookupCountries('en-US')).toEqual(['us', 'kr', null]);
    expect(lookupCountries('ko-KR')).toEqual(['kr', null]);
    expect(lookupCountries(null)).toEqual(['kr', null]);
  });
});

describe('the update checker', () => {
  it('reports a newer version and stays quiet about the same or an older one', async () => {
    const newer = makeChecker();
    newer.answer(storeAnswer('0.2.0'));
    expect((await newer.checker.check()).available?.version).toBe('0.2.0');

    const same = makeChecker();
    same.answer(storeAnswer('0.1.0'));
    expect(await same.checker.check()).toMatchObject({ available: null, status: 'ok' });
  });

  it('tries the next store when the first has no such app', async () => {
    const c = makeChecker({ localeTag: () => 'en-US' });
    c.answer({ resultCount: 0, results: [] });
    c.answer(storeAnswer('0.2.0'));
    expect((await c.checker.check()).available?.version).toBe('0.2.0');
    expect(c.asked).toEqual([
      'https://itunes.apple.com/lookup?bundleId=app.tarry.mobile&country=us',
      'https://itunes.apple.com/lookup?bundleId=app.tarry.mobile&country=kr',
    ]);
  });

  it('reads the homepage file on Android', async () => {
    const c = makeChecker({ platform: 'android' });
    c.answer({ android: { version: '0.2.0' } });
    expect((await c.checker.check()).available?.version).toBe('0.2.0');
    expect(c.asked).toEqual([VERSION_MANIFEST_URL]);
  });

  it('asks again only after six hours, unless forced', async () => {
    const c = makeChecker();
    c.answer(storeAnswer('0.2.0'));
    await c.checker.check();
    await c.checker.check();
    expect(c.asked).toHaveLength(1);
    await c.checker.check(true);
    expect(c.asked).toHaveLength(2);
    c.wait(CHECK_EVERY_MS);
    await c.checker.check();
    expect(c.asked).toHaveLength(3);
  });

  it('keeps a known update when a later check fails, and says nothing when the first one does', async () => {
    const silent = makeChecker();
    expect(await silent.checker.check()).toMatchObject({ available: null, status: 'failed' });

    const c = makeChecker();
    c.answer(storeAnswer('0.2.0'));
    await c.checker.check();
    const offline = makeChecker({ fetchJson: async () => Promise.reject(new Error('offline')) });
    expect((await offline.checker.check()).status).toBe('failed');
    expect(c.checker.state.getSnapshot().available?.version).toBe('0.2.0');
  });

  it('does not offer a version again after "later", on this run or the next', async () => {
    const c = makeChecker();
    c.answer(storeAnswer('0.2.0'));
    expect(updateToOffer(await c.checker.check())?.version).toBe('0.2.0');
    c.checker.skip('0.2.0');
    expect(updateToOffer(c.checker.state.getSnapshot())).toBeNull();
    expect(c.stored()).toBe('0.2.0');

    const next = makeChecker();
    next.store('0.2.0');
    next.answer(storeAnswer('0.2.0'));
    const state = await next.checker.check();
    expect(updateToOffer(state)).toBeNull();
    expect(state.available?.version).toBe('0.2.0'); // Settings still shows it

    // a newer one than the skipped version is offered again
    next.now(storeAnswer('0.3.0'));
    expect(updateToOffer(await next.checker.check(true))?.version).toBe('0.3.0');
  });
});

describe('the update sheet', () => {
  const openURL = jest.spyOn(Linking, 'openURL');
  beforeEach(() => openURL.mockReset().mockResolvedValue(undefined));

  it('offers the new version once the launch screen is gone and opens the store', async () => {
    const c = makeChecker();
    c.answer(storeAnswer('0.2.0', '사진을 기록에 넣을 수 있어요'));
    const view = await renderScreen(<UpdateNotice enabled={false} checker={c.checker} />);
    expect(c.asked).toHaveLength(0);
    expect(screen.queryByTestId('update-sheet')).toBeNull();

    await act(async () => view.rerender(<UpdateNotice enabled checker={c.checker} />));
    expect(await screen.findByText('새 버전이 나왔어요')).toBeTruthy();
    expect(screen.getByText('지금 0.1.0 버전을 쓰고 있어요. 0.2.0 버전으로 업데이트할 수 있어요.')).toBeTruthy();
    expect(screen.getByTestId('update-notes')).toHaveTextContent('사진을 기록에 넣을 수 있어요');

    await act(async () => fireEvent.press(screen.getByTestId('update-now')));
    expect(openURL).toHaveBeenCalledWith('itms-apps://apps.apple.com/app/id6700000001');
    expect(c.stored()).toBeNull(); // going to the store is not "later"
  });

  it('"later" closes the sheet and remembers the version', async () => {
    const c = makeChecker();
    c.answer(storeAnswer('0.2.0'));
    await renderScreen(<UpdateNotice enabled checker={c.checker} />);
    await act(async () => fireEvent.press(await screen.findByTestId('update-later')));
    expect(c.stored()).toBe('0.2.0');
    expect(openURL).not.toHaveBeenCalled();
  });

  it('stays closed when there is nothing newer', async () => {
    const c = makeChecker();
    c.answer(storeAnswer('0.1.0'));
    await renderScreen(<UpdateNotice enabled checker={c.checker} />);
    await act(async () => undefined);
    expect(c.asked).toHaveLength(1);
    expect(screen.queryByTestId('update-sheet')).toBeNull();
  });

  it('falls back to the web page when the store app does not open', async () => {
    openURL.mockReset().mockRejectedValueOnce(new Error('no store')).mockResolvedValue(undefined);
    const c = makeChecker();
    c.answer(storeAnswer('0.2.0'));
    await renderScreen(<UpdateNotice enabled checker={c.checker} />);
    await act(async () => fireEvent.press(await screen.findByTestId('update-now')));
    expect(openURL).toHaveBeenLastCalledWith('https://apps.apple.com/kr/app/tarry/id6700000001');
  });
});

describe('the version row in Settings', () => {
  afterEach(() => act(async () => appUpdate.state.update((s) => ({ ...s, available: null, status: 'idle' }))));

  it('shows the app version, and the new one when the store has it', async () => {
    await renderScreen(<SettingsTab />);
    expect(screen.getByText('버전 0.1.0')).toBeTruthy();
    expect(screen.getByText('새 버전 확인하기')).toBeTruthy();

    const update = parseAppStoreLookup(storeAnswer('0.2.0'))!;
    await act(async () => appUpdate.state.update((s) => ({ ...s, available: update, status: 'ok' })));
    expect(screen.getByText('0.2.0 버전으로 업데이트할 수 있어요')).toBeTruthy();

    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await act(async () => fireEvent.press(screen.getByTestId('app-version')));
    expect(openURL).toHaveBeenCalledWith('itms-apps://apps.apple.com/app/id6700000001');
  });
});

describe('the privacy policy row in Settings', () => {
  it('opens the policy on the homepage in the app language', async () => {
    const { openBrowserAsync } = jest.requireMock('expo-web-browser') as { openBrowserAsync: jest.Mock };
    await renderScreen(<SettingsTab />);
    await act(async () => fireEvent.press(screen.getByTestId('open-privacy')));
    expect(openBrowserAsync).toHaveBeenCalledWith('https://tarry.here/privacy', expect.any(Object));
  });
});
