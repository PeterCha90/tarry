/** The signed-in account's puppy, over `@tarry/client`'s keeper. */
import { createPetKeeper, describeError, TarryError, type PetKeeper, type PetVault, type TarryClient } from '@tarry/client';
import { AppState } from 'react-native';
import { currentLanguage, t } from '@/i18n';
import type { PetPort, PetState, Store } from './ports';
import { createStore } from './store';

/** How soon a record that could not be fetched is asked for again, while someone is looking. */
const RETRY_MS = 15_000;
const NOTHING: PetState = { record: null, online: true };

/** The server is not to be called while the record is not yet kept there: it may not have the table. */
export const petKeeperFor = (client: TarryClient, vault: PetVault): PetKeeper =>
  createPetKeeper({ vault, server: client.flags.petSync ? client.pet : null });

/** The record is read only while somebody looks, and never shown to another account than its own. */
export function createPetPort({ keeper, userId }: { keeper: PetKeeper; userId: Store<string | null> }): PetPort {
  const kept = createStore<{ owner: string | null; state: PetState }>({ owner: null, state: NOTHING });
  let watchers = 0;
  let asked: string | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let unfollow: () => void = () => undefined;

  /** What went wrong, in the app's language. */
  const said = (e: unknown) => describeError(e, currentLanguage());

  const read = () => {
    const { owner, state } = kept.getSnapshot();
    return owner === userId.getSnapshot() ? state : NOTHING;
  };

  const put = (owner: string, state: PetState) => {
    if (userId.getSnapshot() !== owner) return;
    kept.set({ owner, state });
    clearTimeout(retry);
    if (!state.online) later();
  };

  const later = () => {
    clearTimeout(retry);
    if (watchers > 0) retry = setTimeout(load, RETRY_MS);
  };

  function load() {
    const id = (asked = userId.getSnapshot());
    if (!id) return;
    keeper.load(id).then(
      (snapshot) => put(id, snapshot),
      // an unreadable vault leaves nothing to show
      () => {
        if (userId.getSnapshot() === id) later();
      },
    );
  }

  /** Signing in, out or over to another account. */
  const follow = () => {
    if (userId.getSnapshot() === asked) return;
    clearTimeout(retry);
    kept.set({ owner: null, state: NOTHING });
    load();
  };

  return {
    state: {
      getSnapshot: read,
      subscribe(listener) {
        const off = kept.subscribe(listener);
        if (watchers++ === 0) {
          const offUser = userId.subscribe(follow);
          const front = AppState.addEventListener('change', (next) => {
            if (next === 'active') load();
          });
          unfollow = () => {
            offUser();
            front.remove();
          };
          load();
        }
        return () => {
          off();
          if (--watchers > 0) return;
          unfollow();
          clearTimeout(retry);
        };
      },
    },

    async care(action) {
      const id = userId.getSnapshot();
      if (!id) return { ok: false, error: said(new TarryError('not_authenticated')) };
      try {
        put(id, await keeper.care(id, action));
        return { ok: true, value: undefined };
      } catch (e) {
        if (!(e instanceof TarryError && e.code === 'pet_offline')) return { ok: false, error: said(e) };
        put(id, { record: read().record, online: false });
        return { ok: false, error: t('pet.offline') };
      }
    },

    async forget() {
      const id = userId.getSnapshot();
      if (!id) return;
      clearTimeout(retry);
      // a copy that cannot be removed must not stop the account from being deleted
      await keeper.forget(id).catch(() => undefined);
      put(id, NOTHING);
    },
  };
}
