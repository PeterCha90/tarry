/**
 * Tarry's side of the dog on the desktop. Mounted once, for a signed-in user. It opens the dog's window while the
 * switch is on, tells it how the dog looks, and does what the dog reports. The dog's window reads no data of its own.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { describeError, TarryError } from '@tarry/client';
import { feedChoice, petView, type PetRecord } from '@tarry/shared';
import { useToast } from '../components/ui';
import { usePet, useStore } from '../data/hooks';
import type { AuthState, Store } from '../data/ports';
import { useNative, useTarryClient } from '../data/provider';
import { createStore } from '../data/store';
import { currentLanguage } from '../i18n';
import type { NativeApi } from '../native/bridge';
import { FIRST_LOOK, readDid, type PetDid, type PetLook } from './petMessages';
import { petOut } from './petOut';
import { PET_DEFAULT_ON, petSwitch, setPetDefault } from './petSwitch';

interface Want {
  /** Waited for before the window is opened: the dog must not speak before Tarry listens. */
  listening?: Promise<unknown>;
  opened?(): void;
  failed?(): void;
}

/** The last thing that went wrong, for Settings: a toast is missed while Tarry's window is hidden. */
export type PetTrouble = 'failed' | { care: unknown } | null;

/** What to say when a care could not be counted: never the raw error. */
export const careFailureText = (error: unknown, t: (key: 'pet.offline') => string): string =>
  error instanceof TarryError && error.code === 'pet_offline' ? t('pet.offline') : describeError(error, currentLanguage());

/**
 * Opens and closes the window one call at a time, and only as far as the last wish: a switch flipped back and forth
 * while a call is under way ends as it was left.
 */
function createDogWindow(native: NativeApi) {
  let wanted = false;
  /** null: a window that failed to open may be half there. */
  let open: boolean | null = false;
  let want: Want = {};
  let chain: Promise<void> = Promise.resolve();
  const trouble = createStore<PetTrouble>(null);
  const out = petOut(native);
  /** The dog cannot be had: stored as off, so that nothing tries again until the person does. */
  const giveUp = () => {
    petSwitch.set(false);
    out.set(false);
    trouble.set('failed');
  };
  const settle = async () => {
    if (wanted) await want.listening?.catch(() => undefined);
    if (wanted === open) {
      if (open) {
        out.set(true);
        want.opened?.();
      }
      return;
    }
    if (!wanted) {
      await native.petClose();
      open = false;
      return;
    }
    try {
      await native.petOpen();
    } catch (e) {
      console.error('the dog’s window cannot be opened', e);
      open = null;
      // also when nobody is waiting any more (signed out meanwhile): the next sign-in must not try again
      giveUp();
      if (wanted) want.failed?.();
      return;
    }
    open = true;
    if (!wanted) return;
    out.set(true);
    want.opened?.();
  };
  return {
    trouble,
    giveUp,
    want(on: boolean, next: Want = {}) {
      wanted = on;
      want = next;
      // on its way out, it counts as gone already
      if (!on) out.set(false);
      chain = chain.then(settle).catch((e: unknown) => console.error('the dog’s window', e));
    },
  };
}

/** One for each app (`native` stands for it): it outlives the component, which comes and goes with the switch and the sign-in. */
const windows = new WeakMap<NativeApi, ReturnType<typeof createDogWindow>>();
function dogWindow(native: NativeApi) {
  const known = windows.get(native) ?? createDogWindow(native);
  windows.set(native, known);
  return known;
}

export const petTrouble = (native: NativeApi): Store<PetTrouble> => dogWindow(native).trouble;

const userIdOf = (auth: AuthState): string | null => (auth.status === 'signedIn' ? auth.user.id : null);

const lookOf = (record: PetRecord): PetLook => {
  const view = petView(record, new Date());
  return { scale: view.scale, feed: feedChoice(view), wearing: [] };
};

function DogOut() {
  const native = useNative();
  const client = useTarryClient();
  const { view, care } = usePet();
  const toast = useToast();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const counting = useRef<Promise<void>>(Promise.resolve());
  const listening = useRef<Promise<unknown>>(Promise.resolve());

  /** Sends how the dog looks now, from the record itself: what was rendered may be a step behind. */
  const send = () => {
    const { record } = client.pet.getSnapshot();
    // no record (not loaded yet, or another account's is gone): nothing of an earlier look may stay
    const next = record ? lookOf(record) : FIRST_LOOK;
    void native.petLook(next).catch((e: unknown) => console.error('the dog cannot be told', e));
  };

  const sayFailed = () => toast.show(t('settings.pet.failed'), 'danger');

  /** One report after another, each judged by what the one before it left. */
  const count = (action: 'feed' | 'treat' | 'play') => {
    const by = userIdOf(client.auth.getSnapshot());
    counting.current = counting.current
      .then(async () => {
        const { record } = client.pet.getSnapshot();
        const now = record && petView(record, new Date());
        // the dog keeps its look until Tarry answers, so it can report a meal twice
        if (now && ((action === 'feed' && now.fed) || (action === 'treat' && now.treats <= 0))) return send();
        await care(action);
        dogWindow(native).trouble.set(null);
      })
      .catch((e: unknown) => {
        // signed out, or another account, since the care began: not this user's to hear
        if (userIdOf(client.auth.getSnapshot()) !== by) return;
        dogWindow(native).trouble.set({ care: e });
        toast.show(careFailureText(e, t), 'danger');
      });
  };

  const hear = (did: PetDid) => {
    switch (did) {
      case 'ready':
        return send();
      case 'feed':
      case 'treat':
      case 'play':
        return count(did);
      case 'open':
        void native.showMain().catch((e: unknown) => console.error('Tarry cannot be shown', e));
        return void navigate('/pet');
      case 'home':
        return petSwitch.set(false);
      case 'failed':
        dogWindow(native).giveUp();
        return sayFailed();
    }
  };

  // the subscription and the window live as long as this component; what they call is always the latest
  const latest = useRef({ send, sayFailed, hear });
  latest.current = { send, sayFailed, hear };

  useEffect(() => {
    let gone = false;
    const stop = native.onPetDid((value) => {
      const did = readDid(value);
      if (!gone && did) latest.current.hear(did);
    });
    listening.current = stop;
    stop.catch((e: unknown) => console.error('the dog cannot be heard', e));
    return () => {
      gone = true;
      void stop.then((off) => off()).catch(() => undefined);
    };
  }, [native]);

  useEffect(() => {
    const window = dogWindow(native);
    // switched on again: what went wrong before is over
    window.trouble.set(null);
    window.want(true, {
      listening: listening.current,
      // the dog says `ready` only once, which may be too early to be heard
      opened: () => latest.current.send(),
      failed: () => latest.current.sayFailed(),
    });
    return () => window.want(false);
  }, [native]);

  const look = view && { scale: view.scale, feed: feedChoice(view) };
  useEffect(() => latest.current.send(), [look?.scale, look?.feed]);

  return null;
}

export function PetDesktop() {
  const native = useNative();
  const on = useStore(petSwitch);
  const client = useTarryClient();
  const userId = userIdOf(useStore(client.auth));

  useEffect(() => {
    // only the app has a desktop to show the dog on
    if (native.kind !== 'tauri') return;
    let gone = false;
    void native.platform().then(
      (platform) => !gone && setPetDefault(PET_DEFAULT_ON[platform]),
      () => undefined,
    );
    return () => {
      gone = true;
      setPetDefault(false);
    };
  }, [native]);

  // a care that failed was this user's: it does not wait for the next one
  useEffect(
    () => () => {
      const { trouble } = dogWindow(native);
      if (trouble.getSnapshot() !== 'failed') trouble.set(null);
    },
    [native, userId],
  );

  return on ? <DogOut /> : null;
}
