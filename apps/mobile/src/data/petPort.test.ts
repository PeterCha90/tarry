import { createPetKeeper, TarryError, type PetVault, type TarryClient } from '@tarry/client';
import { AppState } from 'react-native';
import { i18n } from '@/i18n';
import { petView, SHIPPED_FLAGS } from '@tarry/shared';
import { createMockPorts } from './mock';
import { createPetPort, petKeeperFor } from './petPort';
import { createStore } from './store';

const memory = () => {
  const kept = new Map<string, string>();
  const vault: PetVault = {
    read: async (key) => kept.get(key) ?? null,
    write: async (key, value) => void kept.set(key, value),
    remove: async (key) => void kept.delete(key),
  };
  return { kept, vault };
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  jest.useRealTimers();
});

function setup(vault = memory().vault, first: string | null = 'one') {
  const userId = createStore<string | null>(first);
  const keeper = createPetKeeper({ vault, server: null });
  const port = createPetPort({ keeper, userId });
  const watch = () => offs.push(port.state.subscribe(() => undefined));
  const view = () => {
    const { record } = port.state.getSnapshot();
    return record ? petView(record, new Date()) : null;
  };
  return { userId, keeper, port, watch, view };
}

test('feeding twice quickly counts one meal', async () => {
  const { port, view } = setup();
  const both = await Promise.all([port.care('feed'), port.care('feed')]);
  expect(both.map((r) => r.ok)).toEqual([true, true]);
  expect(view()).toMatchObject({ fed: true, fullness: 100, treats: 3, careDays: 0 });
});

test('another account has its own puppy, and signing back in brings the first one back', async () => {
  const { userId, port, watch, view } = setup();
  watch();
  await port.care('treat');
  userId.set('two');
  // at once, before anything is read: never the previous account's record
  expect(port.state.getSnapshot().record).toBeNull();
  await flush();
  expect(view()?.treats).toBe(3);
  userId.set(null);
  expect(port.state.getSnapshot().record).toBeNull();
  userId.set('one');
  await flush();
  expect(view()?.treats).toBe(2);
});

test('nobody signed in: the keeper is not asked', async () => {
  const userId = createStore<string | null>(null);
  const keeper = { load: jest.fn(), care: jest.fn(), forget: jest.fn() };
  const port = createPetPort({ keeper, userId });
  offs.push(port.state.subscribe(() => undefined));
  expect(await port.care('feed')).toMatchObject({ ok: false });
  await port.forget();
  await flush();
  expect(keeper.load).not.toHaveBeenCalled();
  expect(keeper.care).not.toHaveBeenCalled();
  expect(keeper.forget).not.toHaveBeenCalled();
});

test('an answer that comes after the account changed is dropped', async () => {
  const userId = createStore<string | null>('one');
  const real = createPetKeeper({ vault: memory().vault, server: null });
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const keeper = { ...real, load: async (id: string) => (id === 'one' ? held.then(() => real.load(id)) : real.load(id)) };
  // two is told apart by a treat already given
  await real.care('two', 'treat');
  const port = createPetPort({ keeper, userId });
  offs.push(port.state.subscribe(() => undefined));
  userId.set('two');
  await flush();
  expect(port.state.getSnapshot().record?.treats).toBe(2);
  // one's answer comes late
  release();
  await flush();
  expect(port.state.getSnapshot().record?.treats).toBe(2);
});

test('a lost connection turns care off and says so; it is asked again until it answers', async () => {
  jest.useFakeTimers();
  const userId = createStore<string | null>('one');
  const real = createPetKeeper({ vault: memory().vault, server: null });
  let online = true;
  const load = jest.fn(async (id: string) => ({ ...(await real.load(id)), online }));
  const keeper = {
    load,
    care: async () => {
      online = false;
      throw new TarryError('pet_offline');
    },
    forget: real.forget,
  };
  const port = createPetPort({ keeper, userId });
  offs.push(port.state.subscribe(() => undefined));
  await jest.advanceTimersByTimeAsync(0);
  expect(await port.care('feed')).toEqual({ ok: false, error: '연결되면 돌볼 수 있어요' });
  expect(port.state.getSnapshot()).toMatchObject({ online: false });
  expect(port.state.getSnapshot().record).not.toBeNull();
  online = true;
  await jest.advanceTimersByTimeAsync(15_000);
  expect(port.state.getSnapshot().online).toBe(true);
});

test('a refused date shows the message for it', async () => {
  const userId = createStore<string | null>('one');
  const keeper = { ...createPetKeeper({ vault: memory().vault, server: null }), care: async () => Promise.reject(new TarryError('invalid_day')) };
  const port = createPetPort({ keeper, userId });
  expect(await port.care('feed')).toEqual({ ok: false, error: '기기의 날짜가 맞지 않아요. 날짜를 확인해 주세요' });
});

test('the messages are in the language of the app', async () => {
  await i18n.changeLanguage('en');
  const userId = createStore<string | null>('one');
  const keeper = { ...createPetKeeper({ vault: memory().vault, server: null }), care: async () => Promise.reject(new TarryError('invalid_day')) };
  const port = createPetPort({ keeper, userId });
  expect(await port.care('feed')).toEqual({ ok: false, error: "This device's date looks wrong. Please check the date and time" });
});

test('a record that could not be read is read again on the timer, and on coming to the front', async () => {
  jest.useFakeTimers();
  const heard: ((state: string) => void)[] = [];
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    heard.push(listener);
    return { remove };
  }) as never);
  const real = createPetKeeper({ vault: memory().vault, server: null });
  let broken = true;
  const load = jest.fn(async (id: string) => (broken ? Promise.reject(new Error('keychain locked')) : real.load(id)));
  const port = createPetPort({ keeper: { ...real, load }, userId: createStore<string | null>('one') });
  const off = port.state.subscribe(() => undefined);
  await jest.advanceTimersByTimeAsync(0);
  expect(port.state.getSnapshot().record).toBeNull();
  await jest.advanceTimersByTimeAsync(15_000);
  expect(load).toHaveBeenCalledTimes(2);
  broken = false;
  heard.forEach((each) => each('active'));
  await jest.advanceTimersByTimeAsync(0);
  expect(port.state.getSnapshot().record).not.toBeNull();
  // read: the timer has nothing left to do, and nobody looking means nobody listening
  await jest.advanceTimersByTimeAsync(60_000);
  expect(load).toHaveBeenCalledTimes(3);
  off();
  expect(remove).toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('with petSync off nothing is asked of the server', async () => {
  const pet = { get: jest.fn(), care: jest.fn(), share: jest.fn() };
  const keeper = petKeeperFor({ flags: SHIPPED_FLAGS, pet } as unknown as TarryClient, memory().vault);
  await keeper.load('one');
  await keeper.care('one', 'feed');
  expect(pet.get).not.toHaveBeenCalled();
  expect(pet.care).not.toHaveBeenCalled();
  expect(pet.share).not.toHaveBeenCalled();
});

test('deleting the account takes its puppy off the phone', async () => {
  const { kept, vault } = memory();
  const { ports } = createMockPorts({ signedIn: true, latencyMs: 0, petVault: vault });
  await ports.pet.care('feed');
  expect(kept.size).toBe(1);
  await ports.auth.signOut();
  expect(kept.size).toBe(1);
  await ports.auth.signInWithPassword('a@b.co', 'password1');
  await ports.profile.deleteAccount('password1');
  expect(kept.size).toBe(0);
});
